import type { BenchmarkCorpus, BenchmarkSeries, MetricVector } from "../../src/sim/pareto/a3/benchmarks";
import { trialGrid } from "../../src/sim/pareto/a3/curve";
import { type Clock, type Job, type Limits, simulate } from "../../src/sim/pareto/a3/events";
import { operatorClock } from "../../src/sim/pareto/a3/operatorClock";
import { anchorSets } from "./holdout";
import { pairedInputs } from "./pairedInputs";
import { matrixInput, timingSetup } from "./profileTransfer";
import { bestSharedClock, type Constraint, residual, statisticBasis, type Vector } from "./timeBounds";

// No external arrivals or absolute feedback. Scaling whole synchronized
// steps preserves their order, the DP barrier, admission and release.
export function closedBasis(
  limits: Limits,
  jobs: readonly Job[],
  clock: Clock,
  cap: number,
  prequeue: boolean,
) {
  if (!jobs.length || jobs.some((j) => j.arrivalMs !== 0 || j.output < 2))
    throw Error("分阶段校准仅适用于定并发、同时到达且至少输出两字的请求");
  let prefill = 0,
    decode = 0,
    steps = 0;
  const ends = new Map<number, Vector>([[0, [0, 0, 0]]]);
  const sim = simulate(limits, jobs, clock, {
    clientConcurrency: cap,
    prequeue,
    onStep(step) {
      if (step.prefillTokens > 0) prefill += step.endMs - step.startMs;
      else decode += step.endMs - step.startMs;
      ends.set(step.endMs, [prefill, decode, ++steps]);
    },
  });
  function delta(start: number, end: number, n: number): Vector {
    const a = ends.get(start),
      b = ends.get(end);
    if (!a || !b) throw Error("请求计时没有对齐同步执行步");
    return [(b[0] - a[0]) / n, (b[1] - a[1]) / n, (b[2] - a[2]) / n];
  }
  return {
    output: jobs.reduce((s, j) => s + j.output, 0),
    elapsed: delta(0, sim.elapsedMs, 1),
    completed: sim.requests
      .map((r) => r.endMs)
      .sort((a, b) => a - b)
      .map((t) => delta(0, t, 1)),
    ttft: sim.requests.map((r) => delta(r.arrivalMs, r.firstMs, 1)),
    tpot: sim.requests.map((r) => delta(r.firstMs, r.endMs, r.output - 1)),
  };
}

type Basis = ReturnType<typeof closedBasis>;
type Load = { index: number; rows: Constraint[] };
function load(
  index: number,
  label: string,
  b: Basis,
  actual: MetricVector,
  stat: "mean" | "p95/mean" | "p50",
): Load {
  const rows: Constraint[] = [
    {
      load: label,
      metric: "ttftMs",
      basis: statisticBasis(b.ttft, stat === "mean" ? "mean" : stat === "p50" ? 0.5 : 0.95),
      observedMs: actual.ttftMs,
    },
    { load: label, metric: "outputTps", basis: b.elapsed, observedMs: (b.output * 1000) / actual.outputTps },
  ];
  // #22911 P50 TPOT positions can change when step costs change. Omitting
  // that constraint gives a valid lower bound, not a three-metric pass.
  if (stat !== "p50")
    rows.push({
      load: label,
      metric: "tpotMs",
      basis: statisticBasis(b.tpot, "mean"),
      observedMs: actual.tpotMs,
    });
  return { index, rows };
}
function repeated(s: BenchmarkSeries, limits: Limits, clock: Clock) {
  const grid = trialGrid(s);
  const eager = s.id === "qwen3-4b-baseline";
  if (
    !grid ||
    grid.rounds !== (eager ? 2 : 3) ||
    !s.input ||
    !s.output ||
    s.statistic !== (eager ? "p95/mean" : "mean")
  )
    throw Error("需要已核对的同配置复测");
  const { input, output } = s;
  return grid.points.map((p) => {
    const { requests, concurrency: c } = p;
    if (!requests) throw Error("缺少请求数");
    const jobs = Array.from({ length: requests }, () => ({ input, output, arrivalMs: 0 }));
    const b = closedBasis(limits, jobs, clock, c, !eager);
    return load(eager ? c : input, eager ? "C" + c : input / 1024 + "K", b, p, eager ? "p95/mean" : "mean");
  });
}

export function clockAudit(name: string, loads: Load[], paired = false) {
  const grid = loads.map((x) => x.index);
  if (new Set(grid).size !== grid.length || grid.length < 4) throw Error("重复或缺少校准负载");
  const all = loads.flatMap((x) => x.rows);
  const groups = paired
    ? [3, 4, 5].flatMap((n) => anchorSets(grid, n as 3 | 4 | 5, "all"))
    : grid.map((i) => grid.filter((k) => k !== i));
  const full = bestSharedClock(all, "phasesGap");
  const folds = groups.map((anchors) => {
    const train = loads.filter((x) => anchors.includes(x.index));
    const fit = bestSharedClock(
      train.flatMap((x) => x.rows),
      "phasesGap",
    );
    const tests = loads
      .filter((x) => !anchors.includes(x.index))
      .map((x) => {
        const errors = x.rows.map((r) => ({ metric: r.metric, signed: residual(r, fit.scale) }));
        return { target: x.index, errors, within: errors.every((e) => Math.abs(e.signed) <= 3) };
      });
    return { anchors, fit, tests };
  });
  return {
    name,
    metrics: loads[0]!.rows.map((r) => r.metric),
    loads,
    global: bestSharedClock(all, "global"),
    phases: bestSharedClock(all, "phases"),
    sharedGap: bestSharedClock(all, "sharedGap"),
    full,
    throughput: bestSharedClock(
      all.filter((r) => r.metric === "outputTps"),
      "phasesGap",
    ),
    folds,
  };
}

export function clockFeasibility(data: BenchmarkCorpus, useProxies = true) {
  const q = data.series.find((s) => s.id === "qwen3-4b-baseline");
  if (!q) throw Error("缺少普通解码对照");
  const eager = timingSetup(q, useProxies);
  const g = matrixInput(data, useProxies);
  const glm = (blocks: number) =>
    clockAudit(
      "GLM-5.2 · " + blocks + " 块",
      g.targets.flatMap((s) => repeated(s, { ...g.limits, blocks }, g.clock)),
    );
  const paired = new Map<string, Load[]>();
  for (const { arms, plan, limits, jobs, c, mode, input } of pairedInputs(data, useProxies, "reference")) {
    if (input !== 8192) continue;
    const b = closedBasis(limits, jobs, operatorClock(plan, mode), c, !!mode.prequeue);
    for (const { id, actual } of arms) {
      const rows = paired.get(id) ?? [];
      rows.push(load(c, "C" + c, b, actual, "p50"));
      paired.set(id, rows);
    }
  }
  return {
    useProxies,
    pool: g.pool,
    repeated: [
      clockAudit("Qwen3-4B · eager", repeated(q, eager.limits, eager.clock)),
      glm(g.pool.point),
      glm(g.limits.blocks),
    ],
    paired: [...paired].map(([id, rows]) => clockAudit(id, rows, true)),
  };
}

export function printClockBounds(r: ReturnType<typeof clockFeasibility>) {
  console.log("在固定执行步序列上使用全部观测，求最小的最坏相对误差 (%)。这些下界仅针对当前时钟族。");
  console.log("复测按档内中位数，约束三项。#22911 假设请求均分，只约束 P50 TTFT 和吞吐，未约束 TPOT。");
  console.table(
    [...r.repeated, ...r.paired].map((x) => ({
      数据: x.name,
      统一: x.global.worst.toFixed(3),
      分阶段: x.phases.worst.toFixed(3),
      统一加固定: x.sharedGap.worst.toFixed(3),
      分阶段加固定: x.full.worst.toFixed(3),
      仅吞吐: x.throughput.worst.toFixed(3),
      校准集可行: x.folds.filter((f) => f.fit.meets3).length + "/" + x.folds.length,
      "留出≤3%":
        x.folds.flatMap((f) => f.tests).filter((t) => t.within).length +
        "/" +
        x.folds.flatMap((f) => f.tests).length,
    })),
  );
  console.log("最后两列单独留出负载。不同切分可能复用同一目标。加固定表示每个同步执行步加相同非负开销。");
}
