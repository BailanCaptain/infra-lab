import type { DeployPlanReport } from "../../modelspec/deployCalculator";
import { replicaPlacement } from "../../modelspec/placement";
import { type Execution, sameExecution, snapshotExecution, unsupportedExecution } from "./clockSupport";
import { type Clock, limitsFromPlan, type StepTime, simulate } from "./events";
import { clockExecution, operatorClock } from "./operatorClock";
import { requestLimits, serviceMargin } from "./serviceMargin";
import { countLatency, type Demand, latencyWindow, scoreWindow } from "./serviceWindow";

export type Burst = Demand & {
  input: number;
  output: number;
  concurrency: number;
  isolated: boolean;
  waves: number;
};
type Run = { count: number; times: number[] };

/** Linear-interpolated quantile of one or two sorted vectors with integer
 * multiplicities. Percentiles are not additive across replicas. */
export function fleetQuantile(runs: Run[], q: number) {
  const n = runs.reduce((sum, r) => sum + r.count * r.times.length, 0);
  if (n === 0) return null;
  if (!Number.isSafeInteger(n) || q < 0 || q > 1 || !Number.isFinite(q) || runs.length > 2)
    throw Error("无效的副本分位数");
  const pos = q * (n - 1);
  const lower = Math.floor(pos),
    upper = Math.ceil(pos);
  const a = runs[0]!,
    b = runs[1];
  let lo: number | undefined;
  if (!b) {
    lo = a.times[Math.floor(lower / a.count)]!;
    return lo + (a.times[Math.floor(upper / a.count)]! - lo) * (pos - lower);
  }
  let i = 0,
    j = 0,
    total = 0;
  while (total < n) {
    const left = (a.times[i] ?? Infinity) <= (b.times[j] ?? Infinity);
    const t = left ? a.times[i++]! : b.times[j++]!;
    total += left ? a.count : b.count;
    if (total > lower) lo ??= t;
    if (total > upper) return lo! + (t - lo!) * (pos - lower);
  }
  throw Error("缺少分位时延样本");
}

/** Fixed-shape, all-at-once bursts ONLY. Matching simulateFleet's sticky
 * client slots gives at most two distinct quotas. With a whole number of
 * waves every slot receives exactly the same number of requests. */
export function prepareClosedFleet(
  plan: DeployPlanReport,
  g: Burst,
  execution: Execution = {},
  clock?: Clock<StepTime & { assumptions?: readonly string[] }>,
) {
  const exec = snapshotExecution(execution);
  const execReason = unsupportedExecution(plan, exec);
  if (execReason) throw Error(execReason);
  if (clock) {
    const cExec = clockExecution(clock);
    if (cExec && !sameExecution(cExec, exec)) throw Error("注入时钟与执行配置不一致");
  }
  const stepClock: Clock<StepTime & { assumptions?: readonly string[] }> = clock ?? operatorClock(plan, exec);
  const limits = limitsFromPlan(plan);
  const raw = plan.fourQuestions.q2Capacity;
  function simulateQuota(quota: number) {
    const jobs = Array.from({ length: g.waves * quota }, () => ({
      arrivalMs: 0,
      input: g.input,
      output: g.output,
    }));
    const assumptions = new Set<string>();
    const r = simulate(limits, jobs, stepClock, {
      clientConcurrency: quota,
      prequeue: !!exec.prequeue,
      reserveFullInput: exec.reserveFullInput !== false,
      onCriticalCost: (cost) => {
        for (const note of cost.assumptions ?? []) assumptions.add(note);
      },
    });
    const { timings } = latencyWindow(r, false);
    return {
      assumptions: [...assumptions],
      timings: countLatency(timings, g.first, g.next),
      limits: requestLimits(timings, g),
      first: r.requests.map((t) => t.ttftMs).sort((a, b) => a - b),
      next: r.requests.flatMap((t) => (t.tpotMs === null ? [] : [t.tpotMs])).sort((a, b) => a - b),
      elapsedMs: r.elapsedMs,
      preemptions: r.preemptions,
      deferred: r.deferredRequests,
      peak: r.peakLaneBlocks,
      stable: r.stableBlocks,
    };
  }
  const cache = new Map<number, ReturnType<typeof simulateQuota>>();
  let retained = 0;
  function group(quota: number, count: number) {
    let data = cache.get(quota);
    if (!data) {
      data = simulateQuota(quota);
      if (retained + data.first.length > 1048576) {
        cache.clear();
        retained = 0;
      }
      retained += data.first.length;
      cache.set(quota, data);
    }
    return { count, data };
  }
  return function fleet(instances: number, concurrency = g.concurrency) {
    if (
      ![instances, concurrency, g.waves].every((n) => Number.isSafeInteger(n) && n >= 1) ||
      concurrency * g.waves > 262144
    )
      throw Error("闭环副本数、并发或请求轮数无效");
    const active = Math.min(instances, concurrency);
    const small = Math.floor(concurrency / active),
      large = concurrency % active;
    const parts = [group(small, active - large)];
    if (large) parts.push(group(small + 1, large));
    const elapsedMs = Math.max(...parts.map((p) => p.data.elapsedMs));
    const quantile = (key: "first" | "next") =>
      fleetQuantile(
        parts.map((p) => ({ count: p.count, times: p.data[key] })),
        g.percentile === "P95" ? 0.95 : 0.5,
      );
    const counts = { total: 0, pass: 0, firstOnly: 0, nextOnly: 0, both: 0 };
    for (const { count, data } of parts) {
      for (const k of Object.keys(counts) as (keyof typeof counts)[]) counts[k] += count * data.timings[k];
    }
    const scope = replicaPlacement(plan, instances, g.isolated);
    const score = scoreWindow(counts, quantile("first")!, quantile("next"), elapsedMs, g);
    const [a, b] = parts.map(({ count, data }) => ({ count, limits: data.limits }));
    const margin = serviceMargin(elapsedMs, score, g, a!, b);
    const qps = (counts.total * 1000) / elapsedMs;
    const outputPerSecond = (counts.total * g.output * 1000) / elapsedMs;
    const low = Math.max(...parts.map((p) => p.data.stable.low));
    const high = Math.min(...parts.map((p) => p.data.stable.high ?? Infinity));
    const [min, max] = raw.usableBlocksRange;
    return {
      mode: "mixed" as const,
      clockAssumptions: [...new Set(parts.flatMap((p) => p.data.assumptions))],
      instances,
      concurrency,
      active,
      nodes: scope.nodes,
      cards: scope.cards,
      quotas: parts.map(({ count, data }) => ({ instances: count, clients: data.first.length / g.waves })),
      qps,
      outputPerSecond,
      outputPerCard: outputPerSecond / scope.cards,
      score,
      margin,
      preemptions: parts.reduce((n, p) => n + p.count * p.data.preemptions, 0),
      deferred: parts.reduce((n, p) => n + p.count * p.data.deferred, 0),
      peakLaneBlocks: Math.max(...parts.map((p) => p.data.peak)),
      stableBlocks: { low, high: Number.isFinite(high) ? high : null },
      kvStable: min >= raw.blocksPerMaxSeq && min >= low && max <= high,
    };
  };
}
