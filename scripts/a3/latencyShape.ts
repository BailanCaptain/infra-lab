import type { BenchmarkCorpus, MetricVector } from "../../src/sim/pareto/a3/benchmarks";
import { simulate } from "../../src/sim/pareto/a3/events";
import { percentageError } from "../../src/sim/pareto/a3/forecast";
import { operatorClock } from "../../src/sim/pareto/a3/operatorClock";
import { pairedInputs } from "./pairedInputs";

// A diagnostic only. With identical work, latency × output rate is invariant
// to a common time dilation. It compares latency as a fraction of the whole
// measurement window without assuming equal time per request or Little's law.
export function shapeGap(estimate: MetricVector, actual: MetricVector) {
  const raw = percentageError(estimate, actual);
  const rate = estimate.outputTps / actual.outputTps;
  const ttft = (estimate.ttftMs / actual.ttftMs) * rate;
  const tpot = (estimate.tpotMs / actual.tpotMs) * rate;
  const lo = Math.min(ttft, tpot),
    hi = Math.max(ttft, tpot);
  if (!(lo > 0 && Number.isFinite(hi))) throw Error("无法比较耗时比例");
  // For relative tolerance e<1, a single additional factor x gives latency
  // ratios x*lo, x*hi and rate ratio 1/x. Feasible iff the latency interval
  // [(1-e)/lo,(1+e)/hi] intersects [1/(1+e),1/(1-e)].
  // For e>=1 only sqrt(hi)-1 can bind. Even a different factor per row
  // cannot repair a larger shape mismatch without changing relative costs.
  const minimumPercent = 100 * Math.max((hi - lo) / (hi + lo), 1 - Math.sqrt(lo), Math.sqrt(hi) - 1);
  return { raw, ttftPercent: 100 * (ttft - 1), tpotPercent: 100 * (tpot - 1), minimumPercent };
}

type Scenario = { firstSpacingMs: number; turnaroundMs: number; prequeue: boolean };
function run(
  data: BenchmarkCorpus,
  useProxies: boolean,
  { firstSpacingMs, turnaroundMs, prequeue }: Scenario,
) {
  const rows = [];
  for (const { key, arms, plan, c, n, input, limits, jobs, mode } of pairedInputs(
    data,
    useProxies,
    "reference",
  )) {
    // Only spread the first wave. All later clients refill a freed slot,
    // with the wait before submission excluded from their service latency.
    const requests = jobs.map((j, i) => ({ ...j, arrivalMs: Math.min(i, c - 1) * firstSpacingMs }));
    const { ttftMs, tpotMs, outputPerSecond, queueMs, steps } = simulate(
      limits,
      requests,
      operatorClock(plan, mode),
      {
        clientConcurrency: c,
        prequeue,
        clientTurnaroundMs: turnaroundMs,
      },
    );
    if (!tpotMs) throw Error("需要多 token 请求");
    const estimate = { ttftMs, tpotMs, outputTps: outputPerSecond };
    for (const { id, actual } of arms) {
      if (!actual.p95) throw Error("缺少同一负载的 P95 " + id);
      const compare = (p: "p50" | "p95", ref: MetricVector) =>
        shapeGap({ ttftMs: ttftMs[p], tpotMs: tpotMs[p], outputTps: outputPerSecond }, ref);
      rows.push({
        key,
        id,
        c,
        n,
        input,
        steps,
        queue: queueMs,
        estimate,
        actual,
        p50: compare("p50", actual),
        p95: compare("p95", { ...actual.p95, outputTps: actual.outputTps }),
      });
    }
  }
  return rows;
}
type Row = ReturnType<typeof run>[number];
function summarize(rows: Row[]) {
  const n = rows.length;
  if (!n) throw Error("缺少延迟诊断样本");
  const mean = (f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0) / n;
  const report = (p: "p50" | "p95") => ({
    rawTtft: mean((r) => r[p].raw.ttftMs),
    rawTpot: mean((r) => r[p].raw.tpotMs),
    shapeTtft: mean((r) => Math.abs(r[p].ttftPercent)),
    shapeTpot: mean((r) => Math.abs(r[p].tpotPercent)),
    impossible: rows.filter((r) => r[p].minimumPercent > 3 + 1e-9).length,
  });
  return { n, rawOutput: mean((r) => r.p50.raw.outputTps), p50: report("p50"), p95: report("p95") };
}
export function latencyShapeAudit(data: BenchmarkCorpus, useProxies = true) {
  const result = [];
  for (const prequeue of [false, true])
    for (const firstSpacingMs of [0, 1])
      for (const turnaroundMs of [0, 1]) {
        const scenario = { firstSpacingMs, turnaroundMs, prequeue };
        const rows = run(data, useProxies, scenario);
        const groups = {
          all: summarize(rows),
          short: summarize(rows.filter((r) => r.input === 8192)),
          long: summarize(rows.filter((r) => r.input === 131072)),
          qwen: summarize(rows.filter((r) => r.key === "qwen")),
          glm: summarize(rows.filter((r) => r.key === "glm")),
        };
        result.push({ ...scenario, groups, rows });
      }
  return result;
}
export function printLatencyShape(audit: ReturnType<typeof latencyShapeAudit>) {
  console.log("#22911 · 分析时延占总时长的比例。使用实测吞吐归一化，只做诊断，不进入预测。");
  for (const p of ["p50", "p95"] as const) {
    console.log(p.toUpperCase() + " · 误差 %，末列为逐行任取一个统一时间倍率，三项仍无法同时达到 3% 的行数");
    console.table(
      audit.map(({ prequeue, firstSpacingMs, turnaroundMs, groups: { all: g } }) => {
        const t = g[p];
        return {
          提前一批: prequeue,
          首轮间隔ms: firstSpacingMs,
          补位等待ms: turnaroundMs,
          TTFT: t.rawTtft.toFixed(2),
          TPOT: t.rawTpot.toFixed(2),
          每卡输出: g.rawOutput.toFixed(2),
          首字占比误差: t.shapeTtft.toFixed(2),
          逐字占比误差: t.shapeTpot.toFixed(2),
          无法达到: t.impossible + "/" + g.n,
        };
      }),
    );
  }
}
