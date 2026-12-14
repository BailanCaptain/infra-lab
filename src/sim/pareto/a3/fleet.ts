import type { DeployPlanReport } from "../../modelspec/deployCalculator";
import { type Execution, snapshotExecution } from "./clockSupport";
import { bases, emptyTimes, sumOperators, sumSemanticOps } from "./costBasis";
import { describe, type Job, limitsFromPlan } from "./events";
import { pricingAssumptions } from "./operatorClock";
import { type OperatorReport, replayOperators } from "./simulatePlan";

/** Round-robin client slots across identical independent instances. Each
 * replica runs its own scheduler. Per-client quotas stay on that replica
 * throughout the run. Do not multiply the throughput of a full batch when
 * there are fewer requests than slots or when window lengths differ. */
export function simulateFleet(
  plan: DeployPlanReport,
  instances: number,
  jobs: readonly Job[],
  concurrency: number,
  execution: Execution = {},
  kv: { blocks?: number; offsets?: readonly number[] | undefined; conditional?: boolean | undefined } = {},
) {
  if (!jobs.length || ![instances, concurrency].every((x) => Number.isSafeInteger(x) && x >= 1))
    throw Error("副本数或并发无效");
  const exec = snapshotExecution(execution);
  const limits = limitsFromPlan(plan, kv.conditional === true ? "conditional" : undefined);
  if (kv.blocks !== undefined) limits.blocks = kv.blocks;
  if (kv.offsets) limits.blockOffsets = kv.offsets;
  let low = 1,
    high = Infinity;
  const clients = Math.min(jobs.length, concurrency);
  const active = Math.min(clients, instances);
  const groups = Array.from({ length: active }, (_, id) => ({
    quota: Math.floor(clients / instances) + Number(id < clients % instances),
    jobs: [] as Job[],
    ids: [] as number[],
  }));
  const order = jobs.map((job, id) => ({ job, id })).sort((a, b) => a.job.arrivalMs - b.job.arrivalMs);
  for (const [idx, { job, id }] of order.entries()) {
    const group = groups[(idx % clients) % active]!;
    group.jobs.push(job);
    group.ids.push(id);
  }
  const origin = order[0]!.job.arrivalMs;
  let end = origin;
  let critical: OperatorReport | undefined;
  let criticalIndex = 0;
  const requests: OperatorReport["requests"] = [];
  const replicas = [];
  let time = 0;
  const charges = emptyTimes();
  const operators = sumOperators();
  const semantic = sumSemanticOps();
  const chargedAssumptions = new Set<string>();
  const cache = new Map<string, OperatorReport>();
  for (const [i, group] of groups.entries()) {
    const first = group.jobs[0]!;
    const homogeneous = group.jobs.every(
      (j) =>
        j.arrivalMs === first.arrivalMs &&
        j.input === first.input &&
        j.output === first.output &&
        j.cachedTokens === first.cachedTokens,
    );
    const key = JSON.stringify([group.jobs.length, group.quota, first]);
    const report =
      homogeneous && cache.has(key)
        ? cache.get(key)!
        : replayOperators(plan, limits, group.jobs, group.quota, exec);
    low = Math.max(low, report.stableBlocks.low);
    high = Math.min(high, report.stableBlocks.high ?? Infinity);
    if (homogeneous) cache.set(key, report);
    const finish = first.arrivalMs + report.elapsedMs;
    if (finish > end) {
      end = finish;
      critical = report;
      criticalIndex = i;
    }
    for (const r of report.requests) requests.push({ ...r, id: group.ids[r.id]! });
    for (const note of report.assumptions) chargedAssumptions.add(note);
    for (const basis of bases) charges[basis] += report.basisMs[basis];
    operators.add(report.operatorTimes);
    semantic.add(report.semanticTimes);
    time += report.elapsedMs * report.busyFraction;
    replicas.push({
      index: i,
      clients: group.quota,
      requests: group.jobs.length,
      finishMs: finish,
      deferredRequests: report.deferredRequests,
      preemptions: report.preemptions,
      peakLaneBlocks: report.peakLaneBlocks,
    });
  }
  const elapsedMs = end - origin;
  const cards = instances * plan.placement.cards;
  const outputPerSecond = (1000 * jobs.reduce((n, x) => n + x.output, 0)) / elapsedMs;
  return {
    kind: "fleet-simulation" as const,
    execution: exec,
    assumptions: [...chargedAssumptions],
    planAssumptions: pricingAssumptions(plan),
    instances,
    cards,
    stableBlocks: { low, high: Number.isFinite(high) ? high : null },
    replicas,
    critical: critical!,
    criticalIndex,
    requests: requests.sort((a, b) => a.id - b.id),
    elapsedMs,
    busyFraction: time / elapsedMs / instances,
    qps: (1000 * jobs.length) / elapsedMs,
    outputPerSecond,
    outputPerCard: outputPerSecond / cards,
    basisMs: charges,
    operatorTimes: operators.items(),
    semanticTimes: semantic.items(),
    queueMs: describe(requests.map((r) => r.queueMs))!,
    ttftMs: describe(requests.map((r) => r.ttftMs))!,
    tpotMs: describe(requests.flatMap((r) => (r.tpotMs === null ? [] : [r.tpotMs]))),
  };
}
