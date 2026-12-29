import { evaluateDeployPlan } from "../../src/sim/modelspec/deployCalculator";
import { startupPool } from "../../src/sim/modelspec/startupCapacity";
import { parseAscendStartupLog } from "../../src/sim/modelspec/startupLogParser";
import type { BenchmarkCorpus, BenchmarkSeries, MetricVector } from "../../src/sim/pareto/a3/benchmarks";
import { resolveCalibrationModelInput } from "../../src/sim/pareto/a3/calibrationFixtures";
import { type CurveStatistic, trialGrid } from "../../src/sim/pareto/a3/curve";
import { type Clock, type Limits, limitsFromPlan, simulate } from "../../src/sim/pareto/a3/events";
import { operatorClock } from "../../src/sim/pareto/a3/operatorClock";
import { profileEvidence } from "../../src/sim/pareto/a3/publishedReports";
import type { MeasuredHistoricalVersion } from "../../src/sim/rules/types";
import { resolveHistoricalReplayVersion } from "../../src/sim/rules/versionNormalization";
import { decodeTransfer, printDecodeTransfer } from "./decodeTransfer";
import { peakRoute } from "./expertOccupancy";
import { groupRepeated, scoreRepeated } from "./repeatedLoads";
import { type ShapePolicy, sparseShapeStudy, sparseStudyClock } from "./sparseStudy";

import { earlier16k, projectedPools, startupPlan, studyRevision } from "./startupEvidence";

const { pilot, eager } = profileEvidence;
const HISTORICAL_PLANNER_VERSION: MeasuredHistoricalVersion = "v0.30.0";
const series = (d: BenchmarkCorpus, id: string) => {
  const s = d.series.find((x) => x.id === id);
  if (!s) throw Error("缺少公开实验 " + id);
  return s;
};

export function timingSetup(s: BenchmarkSeries, useProxies: boolean) {
  const q = s.id === "qwen3-4b-baseline";
  const l = s.launch,
    shape = s.deployment.mixed;
  if (
    !l?.maxLength ||
    !l.maxTokens ||
    !l.maxSeqs ||
    !l.utilization ||
    !shape?.tp ||
    !shape.dp ||
    s.cards !== (q ? 1 : 8) ||
    s.platform !== "A3" ||
    shape.draft ||
    s.engine !== "vllm-ascend" ||
    s.quant !== (q ? "BF16" : "W8A8") ||
    s.prefix !== "disabled" ||
    s.inputKind !== "fixed" ||
    s.window !== "full" ||
    s.statistic !== (q ? "p95/mean" : "mean")
  )
    throw Error("启动条件不匹配 " + s.id);
  const plan = evaluateDeployPlan({
    model: resolveCalibrationModelInput(s.model),
    cardId: "a3-die64g",
    // Active baseline planner (v0.34.0 via historical replay mapping). The GLM source ran 0.24.0.
    version: resolveHistoricalReplayVersion(HISTORICAL_PLANNER_VERSION),
    weightPrecision: q ? "bf16" : "w8a8_dynamic",
    tpSize: shape.tp,
    dpSize: shape.dp,
    enableEp: !!shape.ep,
    enableEplb: false,
    maxModelLen: l.maxLength,
    maxNumSeqs: l.maxSeqs,
    maxNumBatchedTokens: l.maxTokens,
    cudagraphMode: q ? "NONE" : "FULL_DECODE_ONLY",
    enforceEager: q,
    gpuMemoryUtilization: l.utilization,
    kvCacheDtype: "auto",
  });
  const limits = limitsFromPlan(plan);
  if (limits.cards !== s.cards || l.graph !== plan.inputSummary.cudagraphMode)
    throw Error("图模式或物理卡数不一致 " + s.id);
  return { plan, limits, clock: operatorClock(plan, { useProxies }) };
}

type Load = { input: number; output: number; requests: number; concurrency: number };
type Variant = { factor: number; gapMs: number };
const baseline: Variant = { factor: 1, gapMs: 0 };
function replay(
  clock: Clock,
  limits: Limits,
  load: Load,
  prequeue: boolean,
  v = baseline,
  clientTurnaroundMs = 0,
) {
  const { input, output, requests, concurrency } = load;
  const r = simulate(
    limits,
    Array.from({ length: requests }, () => ({ input, output, arrivalMs: 0 })),
    (...args) => ({ ms: clock(...args).ms * v.factor + v.gapMs }),
    { prequeue, clientConcurrency: concurrency, clientTurnaroundMs },
  );
  return {
    load,
    blocks: limits.blocks,
    preemptions: r.preemptions,
    deferred: r.deferredRequests,
    steps: r.steps,
    durationMs: r.elapsedMs,
    ttft: r.ttftMs,
    tpot: r.tpotMs!,
    outputTps: r.outputPerSecond,
    queueMs: r.queueMs,
  };
}
type Trace = ReturnType<typeof replay>;
type Case = { s: BenchmarkSeries; t: Trace };

// A single global time change is exact for an all-at-once, closed-loop
// trace. It leaves lane ordering, admission and the limiting cost intact.
// Never apply this shortcut to timestamped arrivals or per-step gaps.
function scaled(t: Trace, stat: CurveStatistic, factor: number): MetricVector {
  const k = stat === "p95/mean" ? "p95" : stat === "mean" ? "mean" : stat === "p99" ? "p99" : undefined;
  if (!k) throw Error("当前实验没有该统计口径");
  return {
    ttftMs: t.ttft[k] * factor,
    tpotMs: t.tpot[stat === "p95/mean" ? "mean" : k] * factor,
    outputTps: t.outputTps / factor,
  };
}

type Correction = { factor: number; anchors: (number | string)[] };
function score(cases: Case[], name: string, stat: CurveStatistic, calibrate: (x: Case) => Correction) {
  const rows = cases.map((x) => {
    const { factor, anchors } = calibrate(x);
    return {
      ...scoreRepeated({ s: x.s, n: x.t.load.concurrency, stat }, scaled(x.t, stat, factor), anchors),
      factor,
      trace: x.t,
    };
  });
  return { ...groupRepeated(name, stat, cases.length, rows), rows };
}
const raw = () => ({ factor: 1, anchors: [] });
const level = ({ s, t }: Case) => {
  const p = trialGrid(s)?.points.find((x) => x.concurrency === t.load.concurrency);
  if (!p) throw Error("缺少复测 " + s.id);
  return t.outputTps / p.outputTps;
};
// Use only the three other throughput medians. Target latencies, output
// speed, and individual repeats are never used to set the time scale.
function leaveOut(cases: Case[], stat: CurveStatistic) {
  return score(cases, "three-other-loads", stat, (target) => {
    const train = cases.filter((x) => x !== target);
    if (train.length !== 3) throw Error("需要三个独立负载");
    return {
      factor: train.map(level).sort((a, b) => a - b)[1]!,
      anchors: train.map((x) => x.s.id + "/" + x.t.load.concurrency),
    };
  });
}

function eagerStudy(data: BenchmarkCorpus, proxies: boolean) {
  const s = series(data, "qwen3-4b-baseline");
  const { plan, limits, clock } = timingSetup(s, proxies);
  const profile = replay(
    clock,
    limits,
    { input: eager.input, output: eager.output, concurrency: 1, requests: 1 },
    false,
  );
  if (
    eager.attentionCalls !== profile.steps * plan.spec.layers.length ||
    profile.steps !== eager.output ||
    eager.spanMs <= eager.kernelMs
  )
    throw Error("单请求注意力调用数或采样跨度不符");
  const gapMs = (eager.spanMs - eager.kernelMs) / profile.steps;
  const device = eager.kernelMs / profile.durationMs;
  const variants = {
    uncalibrated: baseline,
    gap: { factor: 1, gapMs },
    residual: { factor: 1, gapMs: (eager.spanMs - profile.durationMs) / profile.steps },
    split: { factor: device, gapMs },
  };
  const tests = Object.entries(variants).map(([name, v]) => {
    const cases = [1, 4, 8, 16].map((concurrency) => {
      const load = { input: 512, output: 128, requests: 24, concurrency };
      if (
        s.input !== load.input ||
        s.output !== load.output ||
        s.points.some((p) => p.requests !== load.requests)
      )
        throw Error("普通解码服务负载变化");
      return { s, t: replay(clock, limits, load, false, v) };
    });
    return {
      ...score(cases, name, "p95/mean", () => ({
        factor: 1,
        anchors: name === "uncalibrated" ? [] : ["profile-11-32"],
      })),
      variant: v,
    };
  });
  return {
    profile,
    conditions: { version: "0.30.0", enforceEager: true, prequeue: false },
    tests,
    leaveOut: leaveOut(
      tests[0]!.rows.map((x) => ({ s, t: x.trace })),
      "p95/mean",
    ),
  };
}

export function matrixInput(data: BenchmarkCorpus, proxies: boolean) {
  const targets = [1, 4, 16, 64].map((i) => series(data, "glm52-matrix-" + i + "k"));
  const { plan, clock, limits } = timingSetup(targets[0]!, proxies);
  const q = plan.fourQuestions.q2Capacity;
  const pool = startupPool(parseAscendStartupLog(pilot.capacity), limits.maxLength, q.blocksPerMaxSeq);
  if (pool.kind !== "bounded") throw Error(pool.reason);
  if (pool.high - pool.low > 32) throw Error("启动日志的块数范围过宽");
  const control = targets[0]!;
  for (const s of targets) {
    if (
      JSON.stringify(s.launch) !== JSON.stringify(control.launch) ||
      JSON.stringify(s.deployment) !== JSON.stringify(control.deployment) ||
      s.cards !== control.cards ||
      s.model !== control.model ||
      s.quant !== control.quant ||
      s.core !== control.core ||
      s.statistic !== "mean" ||
      s.output !== pilot.output ||
      s.points.some((p) => p.requests !== pilot.requests || p.concurrency !== pilot.concurrency)
    )
      throw Error("GLM 同一服务配置或请求数不符");
  }
  return { plan, clock, limits, targets, pool, q, control };
}
/** Reuse only the earlier, separate 16K deployment. The subsequent
 * pilot's printed concurrency AND duration are excluded. Replay every
 * integer combination, with neither averaging nor pooling DP capacity. */
function earlierStudy(
  targets: BenchmarkSeries[],
  clocks: Clock[],
  limits: Limits,
  bytesPerBlock: number,
  proxies: boolean,
) {
  const prior = startupPlan(0, 0.97);
  if (
    limits.dp !== 2 ||
    limits.blockSize !== 128 ||
    limits.maxLength !== 67000 ||
    bytesPerBlock !== prior.fourQuestions.q2Capacity.kvBytesPerBlock ||
    targets.some(
      (s) =>
        s.launch?.utilization !== 0.95 ||
        s.launch.maxTokens !== 4096 ||
        s.launch.maxSeqs !== 48 ||
        s.deployment.mixed?.tp !== 8 ||
        !s.deployment.mixed.ep ||
        s.model !== "GLM-5.2" ||
        s.core !== "0.24.0",
    )
  )
    throw Error("早期归档与目标布局不匹配");
  function layout(pair: readonly number[], base: Limits): Limits {
    const blocks = Math.min(...pair);
    return { ...base, blocks, blockOffsets: pair.map((x) => x - blocks) };
  }
  const { input, output, requests, concurrency, seconds, perDp } = earlier16k;
  const anchor = replay(
    operatorClock(prior, { useProxies: proxies }),
    limitsFromPlan(prior, perDp),
    { input, output, requests, concurrency },
    true,
  );
  const factor = (1000 * seconds) / anchor.durationMs;
  const scale = () => ({ factor, anchors: ["003-16k"] });
  const [left, right] = projectedPools(bytesPerBlock);
  const tests = [];
  if (!left || !right || left.high - left.low > 3 || right.high - right.low > 3)
    throw Error("早期容量区间过宽");
  for (let a = left.low; a <= left.high; a++)
    for (let b = right.low; b <= right.high; b++) {
      const pools = [a, b];
      const l = layout(pools, limits);
      const cases = targets.map((s, i) => ({
        s,
        t: replay(clocks[i]!, l, { input: s.input!, output, requests, concurrency }, true),
      }));
      tests.push({
        pools,
        cold: score(cases, "early-unscaled", "mean", raw),
        full: score(cases, "early-16k", "mean", scale),
        cross: score(
          cases.filter((x) => x.t.load.input !== input),
          "early-new-lengths",
          "mean",
          scale,
        ),
      });
    }
  return { anchor, factor, tests };
}
/** Keep the cold start experiment separate from telemetry-based transfer.
 * Derive BOTH KV pools from the public recipe and visible HBM assumption.
 * The warm variant additionally reads one prior wall time, never its pages
 * or a target latency. All 4 matrix timings remain evaluation data. */
function mappedStudy(targets: BenchmarkSeries[], proxies: boolean) {
  const prior = startupPlan(0, 0.97, 96, true);
  const current = startupPlan(0, 0.95, 96, true, 67000);
  const load = (input: number) => ({
    input,
    output: earlier16k.output,
    requests: earlier16k.requests,
    concurrency: earlier16k.concurrency,
  });
  const anchor = replay(
    operatorClock(prior, { useProxies: proxies }),
    limitsFromPlan(prior, "conditional"),
    load(earlier16k.input),
    true,
  );
  const factor = (1000 * earlier16k.seconds) / anchor.durationMs;
  const limits = limitsFromPlan(current, "conditional");
  const cases = targets.map((s) => ({
    s,
    t: replay(operatorClock(current, { useProxies: proxies }), limits, load(s.input!), true),
  }));
  const calibrated = () => ({ factor, anchors: ["003-16k-time"] });
  return {
    revision: studyRevision,
    usage: 0.95,
    hbm: 61.27,
    blocks: limits.blocks,
    status: current.fourQuestions.q2Capacity.oomStatus,
    anchor,
    factor,
    cold: score(cases, "mapped-cold", "mean", raw),
    full: score(cases, "mapped-early", "mean", calibrated),
    cross: score(
      cases.filter((c) => c.t.load.input !== earlier16k.input),
      "mapped-new-lengths",
      "mean",
      calibrated,
    ),
    tail: score(cases, "mapped-early-p99", "p99", calibrated),
  };
}

function matrixStudy(data: BenchmarkCorpus, proxies: boolean) {
  const { plan, clock, limits, targets, pool, q, control } = matrixInput(data, proxies);
  const clocks = targets.map((_, i) => (i ? operatorClock(plan, { useProxies: proxies }) : clock));
  function experiment(blocks: number) {
    const l = { ...limits, blocks };
    const run = (input: number, i: number) =>
      replay(
        clocks[i]!,
        l,
        { input, output: pilot.output, requests: pilot.requests, concurrency: pilot.concurrency },
        true,
      );
    const cases = targets.map((s, i) => ({ s, t: run(s.input!, i) }));
    const reference = cases.find((x) => x.t.load.input === pilot.prompt)?.t;
    if (!reference) throw Error("缺少独立试跑对应的输入形状");
    const factor = (1000 * pilot.seconds) / reference.durationMs;
    const calibrated = () => ({ factor, anchors: ["pilot-64k"] });
    const cross = cases.filter((x) => x.t.load.input !== pilot.prompt);
    return {
      blocks,
      factor,
      cold: score(cases, "unscaled", "mean", raw),
      pilot: score(cases, "pilot", "mean", calibrated),
      cross: score(cross, "pilot-new-lengths", "mean", calibrated),
      tail: score(cases, "pilot-tail", "p99", calibrated),
      leaveOut: leaveOut(cases, "mean"),
    };
  }
  const band = Array.from({ length: pool.high - pool.low + 1 }, (_, i) => experiment(pool.low + i));
  return {
    conditions: {
      sourceVersion: control.core,
      plannerVersion: plan.version,
      prequeue: true,
      blockSize: limits.blockSize,
      blocksPerMaxSeq: q.blocksPerMaxSeq,
      bytesPerBlock: q.kvBytesPerBlock,
    },
    pool,
    planned: experiment(limits.blocks),
    band,
    midpoint: pool.point - pool.low,
    earlier: earlierStudy(targets, clocks, limits, q.kvBytesPerBlock, proxies),
    mapped: mappedStudy(targets, proxies),
  };
}

export function profileTransfer(data: BenchmarkCorpus, proxies = true) {
  return {
    anchors: profileEvidence,
    useProxies: proxies,
    decode: decodeTransfer(data, proxies),
    eager: eagerStudy(data, proxies),
    glm: matrixStudy(data, proxies),
  };
}
export function printProfileTransfer(result: ReturnType<typeof profileTransfer>) {
  printDecodeTransfer(result.decode);
  const { eager: q, glm: g } = result;
  const print = (key: string, t: ReturnType<typeof score>) => {
    const s = t.summary!;
    console.log(
      key,
      t.name,
      t.stat,
      [s.ttftMs, s.tpotMs, s.outputTps].map((x) => x.mean.toFixed(2)).join(" / "),
      "三项 ≤3%",
      s.pass + "/" + s.rows,
      "各轮均达标",
      t.all + "/" + s.rows,
    );
  };
  console.log("MAPE (%) · TTFT / TPOT / 每物理卡输出");
  for (const t of [...q.tests, q.leaveOut]) print("Qwen3-4B", t);
  console.log(
    "GLM-5.2 试跑与验证复用同一引擎，0.24.0 以",
    g.conditions.plannerVersion,
    "规则近似。单副本可用块",
    g.pool.low,
    "–",
    g.pool.high,
  );
  const ref = g.band[g.midpoint]!;
  for (const x of [g.planned, ref]) {
    for (const t of [x.cold, x.pilot, x.cross, x.leaveOut, x.tail]) print("GLM-5.2 / " + x.blocks, t);
  }
  for (const t of g.earlier.tests) print("早期 16K → 三档新长度 / DP " + t.pools.join("+"), t.cross);
  console.log(
    "同名 W8A8 权重假设",
    g.mapped.revision.slice(0, 8),
    "启动可用块仅按参数推算",
    g.mapped.anchor.blocks,
    "→",
    g.mapped.blocks,
    "条件回放",
    g.mapped.status,
  );
  for (const row of [g.mapped.cold, g.mapped.full, g.mapped.cross, g.mapped.tail])
    print("GLM-5.2 / W8A8", row);
  for (const r of ref.pilot.rows) {
    console.log(
      "  " + r.input + " tokens",
      r.input === pilot.prompt ? "同长度复测" : "跨长度",
      Object.values(r.errors)
        .map((n) => n.toFixed(2))
        .join(" / "),
      "逐轮",
      r.allPass ? "通过" : "未通过",
    );
  }
}

/** Standalone sensitivity matrix. Obtain a single time multiplier from
 * the earlier 64K pilot using the unchanged prior. Apply it to each step
 * before scheduling so a 1 ms client delay really remains 1 ms. */
export function sparseTransfer(data: BenchmarkCorpus) {
  const { plan, limits, targets, pool } = matrixInput(data, true);
  const { numHeads, kvLoraRank, sparseTopK } = plan.spec.layers[0]!.attention;
  const heads = numHeads / plan.inputSummary.tpSize;
  if (
    !kvLoraRank ||
    !sparseTopK ||
    !plan.spec.layers.every(
      ({ attention: a }) =>
        a.kind === "dsa" &&
        a.kvLoraRank === kvLoraRank &&
        a.numHeads === numHeads &&
        a.sparseTopK === sparseTopK,
    )
  )
    throw Error("实验需要同构的稀疏注意力层");
  const l = { ...limits, blocks: pool.point };
  const input = (n: number) => ({
    input: n,
    output: pilot.output,
    requests: pilot.requests,
    concurrency: pilot.concurrency,
  });
  const arms = targets.map(() => ({ avg: operatorClock(plan), max: operatorClock(plan, {}, peakRoute()) }));
  const probe = replay(arms.at(-1)!.avg, l, input(pilot.prompt), true);
  const factor = (1000 * pilot.seconds) / probe.durationMs;
  const calibration = () => ({ factor: 1, anchors: ["pilot-64k"] });
  function run(shape: ShapePolicy, turnaroundMs: number, rank: "avg" | "max") {
    const name = [shape, turnaroundMs, rank].join("/");
    const cases = targets.map((s, i) => {
      const step = sparseStudyClock(arms[i]![rank], shape, heads, kvLoraRank!, sparseTopK!);
      return { s, t: replay(step, l, input(s.input!), true, { factor, gapMs: 0 }, turnaroundMs) };
    });
    const held = cases.filter((x) => x.t.load.input !== pilot.prompt);
    return {
      name,
      shape,
      turnaroundMs,
      rank,
      mean: score(held, name, "mean", calibration),
      tail: score(held, name, "p99", calibration),
      repeat: score(
        cases.filter((x) => !held.includes(x)),
        name,
        "mean",
        calibration,
      ),
    };
  }
  const scenarios = [];
  for (const shape of ["packed", "same-batch", "sum", "capped"] as const)
    for (const feedback of [0, 1])
      for (const rank of ["avg", "max"] as const) scenarios.push(run(shape, feedback, rank));
  return {
    operator: sparseShapeStudy(),
    setup: { heads, width: kvLoraRank, k: sparseTopK, prequeue: true, blocks: l.blocks, factor, pilot },
    scenarios,
  };
}
export function printSparseTransfer(data: ReturnType<typeof sparseTransfer>) {
  const { operator, setup, scenarios } = data;
  console.log("SFA 分组代理，共", operator.total, "个独立形状，按相同数据源、头数与稀疏预算对照");
  console.table(
    ["common", "short", "eight"].flatMap((key) =>
      operator[key as "common" | "short" | "eight"].map((r) => ({ key, ...r })),
    ),
  );
  console.log("GLM-5.2 · 固定 64K 试跑倍率", setup.factor.toFixed(5), "可用块", setup.blocks);
  console.log("跨长度留出 · 1K/4K/16K · 各指标为平均绝对百分比误差。64K 同负载复测另列于 JSON。");
  console.table(
    scenarios.map(({ name, mean, tail }) => {
      const r = mean.summary!;
      return {
        假设: name,
        TTFT: r.ttftMs.mean.toFixed(2),
        TPOT: r.tpotMs.mean.toFixed(2),
        每卡吞吐: r.outputTps.mean.toFixed(2),
        "三项≤3%": r.pass + "/3",
        逐轮均通过: mean.all + "/3",
        P99通过: tail.summary!.pass + "/3",
      };
    }),
  );
}
