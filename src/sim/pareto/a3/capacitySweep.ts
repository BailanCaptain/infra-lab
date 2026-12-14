import type { DeployPlanReport } from "../../modelspec/deployCalculator";
import { replicaPlacement } from "../../modelspec/placement";
import type { StartupPool } from "../../modelspec/startupCapacity";
import { type Execution, sameExecution, snapshotExecution, unsupportedExecution } from "./clockSupport";
import type { Job } from "./events";
import { simulateFleet } from "./fleet";
import { type Arrival, type Demand, latencyWindow, scoreService } from "./serviceWindow";

type Range = { low: number; high: number };
type Fleet = ReturnType<typeof simulateFleet>;
type Band = Range & { point: number };
type Coverage = { low: number; high: number | null };
const contains = (r: Coverage, n: number) => r.low <= n && (r.high === null || n <= r.high);

/** Partition by scheduler branches, not by interpolating endpoints.
 * Every skipped integer MUST be covered by an identical decision path
 * for both fleets. Never assume monotonicity of latency or throughput. */
export function exploreBlocks<T extends { stableBlocks: Coverage }>(
  band: Band,
  limit: number,
  run: (n: number) => T,
) {
  const { low, high, point } = band;
  if (
    ![low, high, point, limit].every((x) => Number.isSafeInteger(x) && x > 0) ||
    point < low ||
    point > high
  )
    throw Error("KV 容量扫描范围无效");
  const rows: (Range & { blocks: number; result: T })[] = [];
  const missing: Range[] = [{ low, high }];
  while (missing.length && rows.length < limit) {
    const rank = (r: Range) => (r.low === low ? 2 : r.high === high ? 1 : 0);
    missing.sort((a, b) => rank(b) - rank(a) || b.high - b.low - (a.high - a.low));
    const gap = missing.shift()!;
    const n =
      rows.length === 0
        ? point
        : gap.low === low
          ? low
          : gap.high === high
            ? high
            : gap.low + Math.floor((gap.high - gap.low) / 2);
    const result = run(n);
    const stable = result.stableBlocks;
    if (!contains(stable, n)) throw Error("调度范围未覆盖当前块数");
    const left = Math.max(gap.low, stable.low),
      right = Math.min(gap.high, stable.high ?? Infinity);
    rows.push({ low: left, high: right, blocks: n, result });
    if (left > gap.low) missing.push({ low: gap.low, high: left - 1 });
    if (right < gap.high) missing.push({ low: right + 1, high: gap.high });
  }
  const order = (a: Range, b: Range) => a.low - b.low;
  return { rows: rows.sort(order), missing: missing.sort(order) };
}

export function compareCapacity(
  plan: DeployPlanReport,
  base: Fleet,
  jobs: readonly Job[],
  concurrency: number,
  options: {
    exclusive: boolean;
    fromArrival: boolean;
    execution?: Execution;
    conditional?: boolean;
    startup?: StartupPool;
    maxSamples?: number;
  },
) {
  const { exclusive, fromArrival, execution: rawOptExec, conditional, startup: source, maxSamples } = options;
  const rawBaseExec = base.execution;
  const rawCriticalExec = base.critical.execution;
  const criticalExec = snapshotExecution(rawCriticalExec);
  const baseExec = rawBaseExec === undefined ? criticalExec : snapshotExecution(rawBaseExec);
  if (!sameExecution(baseExec, criticalExec)) throw Error("基准副本执行配置不一致");
  const exec = rawOptExec === undefined ? baseExec : snapshotExecution(rawOptExec);
  if (!sameExecution(exec, baseExec)) throw Error("容量对照与基准执行配置不一致");
  const execReason = unsupportedExecution(plan, exec);
  if (execReason) throw Error(execReason);
  const q = plan.fourQuestions.q2Capacity;
  if (source && source.kind !== "bounded") throw Error(source.reason);
  const prior = source ?? {
    low: q.usableBlocksRange[0],
    high: q.usableBlocksRange[1],
    point: q.usableBlocksPoint,
  };
  const { low, high, point } = prior;
  const minimum = q.blocksPerMaxSeq;
  const feasible = Math.max(low, minimum);
  const startupRisk = low < minimum;
  if (high < minimum) throw Error("整个区间都放不下一条满长请求，请先核对模型长度与日志");
  function sample(fleet: Fleet) {
    const placement = replicaPlacement(plan, fleet.instances, exclusive);
    return {
      instances: fleet.instances,
      cards: fleet.cards,
      nodes: placement.nodes,
      stableBlocks: fleet.stableBlocks,
      preemptions: fleet.replicas.reduce((n, r) => n + r.preemptions, 0),
      deferred: fleet.replicas.reduce((n, r) => n + r.deferredRequests, 0),
      qps: fleet.qps,
      outputPerCard: fleet.outputPerCard,
      profile: latencyWindow(fleet, fromArrival),
    };
  }
  const primary = sample(base);
  const offsets = source?.perDp?.map((n) => n - point);
  // A uniform schedule cannot certify a skewed pool, even if the
  // smallest lane agrees exactly with the prior.
  const cache = offsets?.some((n) => n !== 0) ? [] : [primary];
  function probe(instances: number, blocks: number) {
    const hit = cache.find((c) => c.instances === instances && contains(c.stableBlocks, blocks));
    if (hit) return hit;
    const item = sample(
      simulateFleet(plan, instances, jobs, concurrency, exec, {
        blocks,
        offsets,
        conditional,
      }),
    );
    cache.push(item);
    return item;
  }
  // At most ~32 MiB of paired timings for realistic traces. The base is
  // reused wherever possible. Boundaries outside these runs remain unknown.
  const cap = Math.min(4096, Math.floor(1048576 / jobs.length));
  const limit = maxSamples ?? Math.min(9, cap);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > cap)
    throw Error("本轮 KV 采样上限为 " + cap + "，可减少请求数后重试");
  const { rows, missing } = exploreBlocks(
    { low: feasible, high, point: Math.max(feasible, point) },
    limit,
    (n) => {
      const current = probe(base.instances, n);
      const expanded = base.instances < 100000 ? probe(base.instances + 1, n) : undefined;
      const upper = Math.min(current.stableBlocks.high ?? Infinity, expanded?.stableBlocks.high ?? Infinity);
      const stableBlocks = {
        low: Math.max(current.stableBlocks.low, expanded?.stableBlocks.low ?? 0),
        high: Number.isFinite(upper) ? upper : null,
      };
      return { current, expanded, stableBlocks };
    },
  );
  return {
    basis: source?.basis ?? "plan",
    conditional: !!conditional,
    assumedDp: !!source && plan.inputSummary.dpSize > 1 && !source.perDp,
    ...(source?.perDp ? { perDp: source.perDp } : {}),
    ...(source?.observedDp !== undefined ? { observedDp: source.observedDp } : {}),
    primary,
    low,
    high,
    point,
    minimum,
    startupRisk,
    missing,
    groups: rows.map(({ blocks, low, high, result }) => ({
      blocks,
      low,
      high,
      current: result.current,
      expanded: result.expanded,
    })),
  };
}

export type CapacitySweep = ReturnType<typeof compareCapacity>;

export function assessCapacity(sweep: CapacitySweep, goals: Demand, arrival: Arrival) {
  const required = arrival === "burst" ? goals.qps / (1 - goals.reserve / 100) : null;
  function assess(r: CapacitySweep["primary"]) {
    const score = scoreService(r.profile, goals);
    const withinBudget = r.nodes <= goals.budget;
    const rateMet =
      required === null ? score.pass === score.total : score.goodQps >= required * (1 - 8 * Number.EPSILON);
    return {
      instances: r.instances,
      nodes: r.nodes,
      cards: r.cards,
      qps: r.qps,
      outputPerCard: r.outputPerCard,
      preemptions: r.preemptions,
      deferred: r.deferred,
      score,
      withinBudget,
      rateMet,
      fits: withinBudget && score.meetsLatency && score.pass > 0 && rateMet,
    };
  }
  const scenarios = sweep.groups.map(({ blocks, low, high, current, expanded }) => {
    const main = assess(current),
      more = expanded && assess(expanded);
    const action = !main.withinBudget
      ? "over-budget"
      : main.fits
        ? "keep"
        : !more || !more.withinBudget
          ? "no-room"
          : more.fits
            ? "expand"
            : "both-miss";
    return { blocks, low, high, main, more, action } as const;
  });
  const changes = scenarios.some((x) => x.action !== scenarios[0]!.action);
  const complete = !sweep.missing.length;
  const stable = complete && !sweep.startupRisk && !changes && !sweep.conditional && !sweep.assumedDp;
  return {
    required,
    scenarios,
    complete,
    changes,
    stable,
    decision: stable ? scenarios[0]!.action : null,
    covered: scenarios.reduce((n, r) => n + r.high - r.low + 1, 0),
  };
}
