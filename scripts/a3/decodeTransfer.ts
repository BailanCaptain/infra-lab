import { evaluateDeployPlan } from "../../src/sim/modelspec/deployCalculator";
import type { BenchmarkCorpus, BenchmarkSeries, MetricVector } from "../../src/sim/pareto/a3/benchmarks";
import { resolveCalibrationModelInput } from "../../src/sim/pareto/a3/calibrationFixtures";
import { sample } from "../../src/sim/pareto/a3/curve";
import { limitsFromPlan, simulate } from "../../src/sim/pareto/a3/events";
import { repeatFloor } from "../../src/sim/pareto/a3/forecast";
import { operatorClock } from "../../src/sim/pareto/a3/operatorClock";
import type { MeasuredHistoricalVersion } from "../../src/sim/rules/types";
import { resolveHistoricalReplayVersion } from "../../src/sim/rules/versionNormalization";
import { decodeJobs } from "./qwen35Lab";
import { scoreRepeated } from "./repeatedLoads";

const HISTORICAL_MEASURED_VERSION: MeasuredHistoricalVersion = "v0.30.0";
const planningVersion = resolveHistoricalReplayVersion(HISTORICAL_MEASURED_VERSION);
const key = "qwen35-4b-vllm-rc2";
function compatible(s: BenchmarkSeries) {
  const l = s.launch;
  if (
    s.source !== "qwen35-paper" ||
    s.model !== "Qwen3.5-4B" ||
    s.engine !== "vllm-ascend" ||
    s.core !== "0.30.0+empty" ||
    s.platform !== "A3" ||
    s.quant !== "BF16" ||
    s.cards !== 1 ||
    s.deployment.mixed?.ranks !== 1 ||
    s.deployment.mixed.tp !== 1 ||
    s.deployment.mixed.dp !== 1 ||
    s.deployment.mixed.draft !== 0 ||
    s.prefix !== "disabled" ||
    s.statistic !== "mean" ||
    s.input !== 2034 ||
    s.inputKind !== "approximate" ||
    s.output !== 2048 ||
    s.window !== "full" ||
    l?.graph !== "FULL_DECODE_ONLY" ||
    !l.utilization ||
    !l.maxTokens ||
    !l.maxSeqs ||
    !l.maxLength ||
    s.points.length !== 3 ||
    s.points.some((p) => p.concurrency !== 16 || p.requests !== 48)
  )
    throw Error("解码对照条件不匹配");
  return l;
}
type Scale = { prefill: number; decode: number };

/** The first repeat alone provides the optional time correction. Every
 * variant is fixed up front. Rerun the clock because feedback in absolute
 * time can change which requests arrive before the next submission. */
export function decodeTransfer(data: BenchmarkCorpus, proxies = true) {
  const s = data.series.find((x) => x.id === key);
  if (!s) throw Error("缺少 4B 解码实验");
  const l = compatible(s);
  const train = s.points.find((p) => p.repeat === 1)!;
  const held = { ...s, points: s.points.filter((p) => p.repeat === 2 || p.repeat === 3) };
  if (!train || held.points.length !== 2 || new Set(held.points.map((p) => p.repeat)).size !== 2)
    throw Error("复测批次不完整");
  const plan = evaluateDeployPlan({
    model: resolveCalibrationModelInput(s.model),
    cardId: "a3-die64g",
    version: planningVersion,
    weightPrecision: "bf16",
    tpSize: 1,
    dpSize: 1,
    enableEp: false,
    maxModelLen: l.maxLength!,
    maxNumSeqs: l.maxSeqs!,
    maxNumBatchedTokens: l.maxTokens!,
    cudagraphMode: "FULL_DECODE_ONLY",
    gpuMemoryUtilization: l.utilization!,
    kvCacheDtype: "auto",
  });
  const limits = limitsFromPlan(plan);
  if (limits.cards !== 1) throw Error("回放需要 1 张物理卡");
  const clock = operatorClock(plan, { useProxies: proxies });
  function scenario(staggerMs: number, feedbackMs: number, prequeue: boolean) {
    const jobs = decodeJobs().map((j, i) => ({ ...j, arrivalMs: Math.min(i, 15) * staggerMs }));
    function run(scale: Scale, anchor: boolean) {
      const chunks: number[] = [];
      const cost = { decodeOnlyMs: 0, withPromptMs: 0, estimateMs: 0, proxyMs: 0 };
      const trace = simulate(
        limits,
        jobs,
        (batch, ...rest) => {
          const r = clock(batch, ...rest);
          const prompt = batch.chunks.length > 0;
          const k = prompt ? scale.prefill : scale.decode;
          if (prompt) {
            cost.withPromptMs += k * r.ms;
            chunks.push(batch.logits - batch.contexts.length);
          } else cost.decodeOnlyMs += k * r.ms;
          cost.estimateMs += (k * r.basisUs.estimate) / 1000;
          cost.proxyMs += (k * r.basisUs.proxy) / 1000;
          return { ms: k * r.ms };
        },
        { prequeue, clientConcurrency: 16, clientTurnaroundMs: feedbackMs },
      );
      const evaluate = (stat: "mean" | "p95") => {
        const predicted = {
          ttftMs: trace.ttftMs[stat],
          tpotMs: trace.tpotMs![stat],
          outputTps: trace.outputPerCard,
        };
        return scoreRepeated({ s: held, n: 16, stat }, predicted, anchor ? ["repeat-1"] : []);
      };
      return { scale, cost, chunks, steps: trace.steps, mean: evaluate("mean"), p95: evaluate("p95") };
    }
    const raw = run({ prefill: 1, decode: 1 }, false);
    const base = raw.mean.estimate;
    const factor = base.outputTps / train.outputTps;
    const global = run({ prefill: factor, decode: factor }, true);
    const phases = run({ prefill: train.ttftMs / base.ttftMs, decode: train.tpotMs / base.tpotMs }, true);
    return { staggerMs, feedbackMs, prequeue, raw, global, phases };
  }
  const conditions = [
    scenario(0, 0, false),
    scenario(0, 0, true),
    scenario(0, 1, true),
    scenario(1, 0, true),
    scenario(1, 1, true),
  ];
  const controls = data.series
    .filter((x) => x.source === "qwen35-paper" || x.source === "qwen35-sglang")
    .map((x) => {
      const floor = (stat: "mean" | "p95") => repeatFloor(x.points.map((p) => sample(p, stat, x.statistic)));
      return { id: x.id, mean: floor("mean"), p95: floor("p95") };
    });
  return {
    reference: key,
    measuredCore: s.core,
    planningVersion,
    trainingRepeat: 1,
    heldRepeats: [2, 3],
    controls,
    conditions,
  };
}

export function printDecodeTransfer(d: ReturnType<typeof decodeTransfer>) {
  const triple = (v: MetricVector) => [v.ttftMs, v.tpotMs, v.outputTps].map((k) => k.toFixed(2)).join(" / ");
  console.log("Qwen3.5-4B · 同负载复测 2、3，校准仅用第 1 轮。TTFT / TPOT / 每物理卡输出的误差 (%)");
  console.table(
    d.conditions.flatMap((r) =>
      (["raw", "global", "phases"] as const).map((k) => ({
        提前提交: r.prequeue,
        首批间隔: r.staggerMs,
        补发等待: r.feedbackMs,
        时钟: k,
        均值: triple(r[k].mean.errors),
        P95: triple(r[k].p95.errors),
        均值两轮均通过: r[k].mean.allPass,
        P95两轮均通过: r[k].p95.allPass,
      })),
    ),
  );
}
