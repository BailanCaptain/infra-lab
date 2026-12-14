import { getCatalogModel } from "../../src/sim/modelspec/catalog";
import { evaluateDeployPlan } from "../../src/sim/modelspec/deployCalculator";
import { bindCheckpoint, checkpoints } from "../../src/sim/modelspec/modelslim";
import type { BenchmarkCorpus } from "../../src/sim/pareto/a3/benchmarks";
import type { Execution } from "../../src/sim/pareto/a3/clockSupport";
// Pre-declare the primary comparison. The source names the two Qwen
// features, but does not report the overlap or the exact batch boundaries.
// Keep all counterfactuals out of the primary metric.
export const scenarios = [
  "reference",
  "ordinary",
  "spOnly",
  "overlap",
  "prequeue",
  "stagger",
  "prequeueStagger",
  "publicWeights",
  "oldGlmWeights",
  "graphPadding",
] as const;
export type Scenario = (typeof scenarios)[number];
function execution(qwen: boolean, useProxies: boolean, scenario: Scenario): Execution {
  const prequeue = scenario === "prequeue" || scenario === "prequeueStagger";
  const base = { useProxies, prequeue, ...(scenario === "graphPadding" ? { graphPadding: true } : {}) };
  if (!qwen || scenario === "ordinary") return base;
  if (scenario === "spOnly") return { ...base, flashComm1: true };
  return { ...base, flashComm1: true, fusedMc2: scenario === "overlap" ? "overlap" : "serial" };
}
export function* pairedInputs(corpus: BenchmarkCorpus, useProxies: boolean, scenario: Scenario) {
  for (const key of ["glm", "qwen"] as const) {
    const q = key === "qwen";
    const dp = q ? 2 : 1;
    const mode = execution(q, useProxies, scenario);
    const stagger = scenario === "stagger" || scenario === "prequeueStagger";
    // The benchmark does not pin the weight revision. Evaluate compatible
    // public layouts as counterfactuals only, never using their scores to choose one.
    const base = getCatalogModel(q ? "qwen3.5-397b-a17b" : "glm-5-3-flash")!;
    const tag = q ? "e6bb7715" : scenario === "oldGlmWeights" ? "9e55cbc8" : "3121f187";
    const matches = checkpoints(base).filter((x) => x.revision.startsWith(tag));
    if (matches.length !== 1) throw Error("量化权重缺失或歧义 " + tag);
    const bound =
      scenario === "publicWeights" || scenario === "oldGlmWeights"
        ? bindCheckpoint(base, matches[0]!.revision)
        : undefined;
    const plan = evaluateDeployPlan({
      quantPrecisionMap: bound?.source.quantPrecisionMap,
      model: q ? "Qwen3.5-397B-A17B" : "GLM-5.3-Flash",
      cardId: "a3-die64g",
      version: "v0.34.0",
      weightPrecision: q ? "w4a8" : "w8a8_dynamic",
      tpSize: q ? 4 : 16,
      dpSize: dp,
      enableEp: true,
      enableEplb: true,
      numRedundantExperts: q ? 16 : 0,
      maxModelLen: q ? 262144 : 131328,
      maxNumSeqs: 64,
      maxNumBatchedTokens: 8192,
      cudagraphMode: "FULL_DECODE_ONLY",
      gpuMemoryUtilization: 0.9,
      kvCacheDtype: q ? "auto" : "int8",
    });
    for (const input of [8192, 131072] as const) {
      const maxLength = input + 256;
      // Keep the paired count from the source, infer equal request
      // counts for replay only. No per-arm latency enters the clock.
      const control = corpus.series.find((s) => s.id === key + "-base-" + input / 1024 + "k");
      if (!control?.points.length) throw Error("缺少基线请求数");
      for (const { concurrency: c, pairedRequests } of control.points) {
        if (!pairedRequests || pairedRequests % 2) throw Error("两版合计请求数无法等分");
        const n = pairedRequests / 2;
        const jobs = Array.from({ length: n }, (_, i) => ({
          input,
          output: 256,
          arrivalMs: stagger && i > 0 ? 0.001 : 0,
        }));
        const limits = {
          dp,
          cards: plan.placement.cards,
          budget: 8192,
          maxSeqs: 64,
          blockSize: 128,
          blocks: 64 * Math.ceil(maxLength / 128),
          maxLength,
        };
        const arms = (["base", "fused"] as const).map((arm) => {
          const id = key + "-" + arm + "-" + input / 1024 + "k";
          const s = corpus.series.find((x) => x.id === id);
          const actual = s?.points.find((p) => p.concurrency === c);
          if (
            !s ||
            !s.cards ||
            !actual ||
            actual.pairedRequests !== pairedRequests ||
            s.cards !== plan.placement.cards ||
            s.model !== plan.spec.name ||
            s.input !== input ||
            s.output !== 256 ||
            s.launch?.maxTokens !== 8192 ||
            (q && (!s.launch.flashComm1 || !s.launch.fusedMc2)) ||
            s.deployment.mixed?.dp !== dp ||
            s.deployment.mixed.tp !== plan.inputSummary.tpSize
          )
            throw Error("配置与基准不一致 " + id);
          return { id, actual, cards: s.cards };
        });
        yield {
          arms,
          key,
          plan,
          limits,
          input,
          c,
          n,
          jobs,
          mode,
          stagger,
          weightRevision: bound?.quant?.revision ?? null,
        };
      }
    }
  }
}
