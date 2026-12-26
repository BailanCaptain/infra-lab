import { clientSamplesFromPlayableSource, evaluateSampleSlo } from "./aisBenchMetrics";
import type { AisBenchPerfReport } from "./aisBenchTypes";
import type { RequestLifecycleV2 } from "./workbenchContracts";
import { decodeLaneStepFact, type WorkbenchPlayableSource } from "./workbenchV2Query";
import type { SweepInput } from "./workbenchV25Contracts";
import { generateUnitRateGammaIntervals } from "./workloadSweepEngine";

export interface ComparisonRun {
  src: WorkbenchPlayableSource;
  series: Pick<SweepInput, "jobs" | "slo">;
  report: AisBenchPerfReport;
}

export function tokenGoodput({ src, series, report }: ComparisonRun) {
  const duration = report.window.durationMs;
  if (!duration || report.totals.Goodput.scalar.value === null) return null;
  const samples = clientSamplesFromPlayableSource(
    src,
    series.jobs.map((j) => j.sourceKey),
  );
  return (
    (samples.reduce(
      (sum, s) => sum + (evaluateSampleSlo(s, series.slo).verdict === "pass" ? (s.outputTokens ?? 0) : 0),
      0,
    ) *
      1000) /
    duration
  );
}

// Replayable open-loop workload. Calibrate the *input* arrival rate from the
// first eight seeded gaps. No decision, output latency or lane is injected.
export function budgetExample() {
  const gaps = generateUnitRateGammaIntervals(42, 1, 72);
  const qps = gaps.slice(0, 8).reduce((n, v) => n + v, 0) / 2.84;
  const jobs = Array.from({ length: 72 }, (_, i) => ({
    arrivalMs: 0,
    input: i < 8 ? 256 : i === 8 ? 6144 : i % 7 === 5 ? 18432 : [1024, 3072, 512, 6144, 2048][i % 5]!,
    output: i < 8 ? 16 : 128,
    sourceKey: `budget:${i}`,
  }));
  return { jobs, qps };
}

/** Short prompts expose the Decode bottleneck on four fixed A3 nodes. */
export function topologyExample() {
  return Array.from({ length: 96 }, (_, i) => ({
    arrivalMs: 0,
    input: [256, 384, 512, 768, 640][i % 5]!,
    output: 128,
    sourceKey: `ratio:${i}`,
  }));
}
export function waitingForDecode(src: WorkbenchPlayableSource, t: number) {
  return src.pdReservations.filter((r) => r.prefillEndMs <= t && (r.targetReserveMs ?? Infinity) > t);
}
// Choose the largest drop in waiting requests while A is at slot capacity.
// Only compare simultaneous instants, never two separate best frames.
export function bottleneckClock(a: WorkbenchPlayableSource, b: WorkbenchPlayableSource) {
  const cap = (s: WorkbenchPlayableSource) =>
    s.deployment.roles
      .filter((r) => r.role === "decode")
      .reduce((sum, r) => sum + r.maxNumSeqs * r.instanceCount * r.dpSize, 0);
  const maxA = cap(a),
    maxB = cap(b);
  if (!maxA || !maxB) return null;
  const occupied = (s: WorkbenchPlayableSource, t: number) =>
    s.slotLeases.filter((l) => l.startMs <= t && l.endMs > t).length;
  let time: number | null = null,
    advantage = -Infinity;
  for (const p of [...a.pdReservations, ...b.pdReservations]) {
    for (const t of [p.prefillEndMs, p.targetReserveMs, p.transferEndMs]) {
      if (t == null || t >= Math.min(a.playbackEndMs, b.playbackEndMs) || occupied(a, t) < maxA) continue;
      const score =
        waitingForDecode(a, t).length - waitingForDecode(b, t).length + (occupied(b, t) < maxB ? 0.5 : 0);
      if (score > advantage) {
        advantage = score;
        time = t;
      }
    }
  }
  return time;
}

interface Decision {
  at: number;
  action: string;
  lane: string;
  tokens: number | null;
  remaining: number | undefined;
}
export interface Pair {
  sourceKey: string;
  a: RequestLifecycleV2;
  b: RequestLifecycleV2;
  delta: number;
  outcome: "improved" | "unchanged" | "regressed";
}

function uniqueKeys(run: ComparisonRun) {
  const keys = new Map<string, RequestLifecycleV2 | null>();
  for (const r of run.src.requests) {
    const k = run.series.jobs[r.id]?.sourceKey;
    if (k) keys.set(k, keys.has(k) ? null : r);
  }
  return keys;
}

/** Identity precedes ordinals. Exclude duplicates, different prompts and
 * unfinished requests. A change inside ±1% (at least 1 ms) is a tie. */
export function pairedRequests(a: ComparisonRun, b: ComparisonRun): Pair[] {
  const byKey = uniqueKeys(b),
    pairs: Pair[] = [];
  for (const [sourceKey, r] of uniqueKeys(a)) {
    const s = byKey.get(sourceKey);
    if (!r || !s || r.inputTokens !== s.inputTokens || r.outputTokens !== s.outputTokens) continue;
    const ttft = r.firstTokenMs - r.arrivalMs,
      next = s.firstTokenMs - s.arrivalMs;
    if (
      ![ttft, next, r.endMs, s.endMs].every((v) => Number.isFinite(v) && v >= 0) ||
      r.endMs < r.firstTokenMs ||
      s.endMs < s.firstTokenMs
    )
      continue;
    const delta = next - ttft;
    pairs.push({
      sourceKey,
      a: r,
      b: s,
      delta,
      outcome:
        Math.abs(delta) <= Math.max(1, ttft * 0.01) ? "unchanged" : delta < 0 ? "improved" : "regressed",
    });
  }
  return pairs;
}

function events({ src, series }: ComparisonRun) {
  const byKey = new Map<string, Decision[]>();
  function record(
    id: number,
    at: number,
    action: string,
    lane: string,
    tokens: number | null = null,
    remaining?: number,
  ) {
    const key = series.jobs[id]?.sourceKey;
    if (!key || !Number.isFinite(at)) return;
    let row = byKey.get(key);
    if (!row) {
      row = [];
      byKey.set(key, row);
    }
    row.push({ at, action, lane, tokens, remaining });
  }
  for (const d of src.pdGateway?.decisions ?? [])
    record(d.requestId, d.timeMs, d.phase === "prefill" ? "选路" : "选 D", d.selectedLaneId);
  for (const r of src.pdReservations) {
    if (r.targetReserveMs != null && r.targetLane)
      record(r.reqId, r.targetReserveMs, "预留", r.targetLane.instanceId);
    if (r.transferStartMs != null && r.targetLane)
      record(r.reqId, r.transferStartMs, "交接", r.targetLane.instanceId);
  }
  for (const p of src.preemptions)
    record(p.event.evictedReqId, p.timeMs, "抢占", src.bundle.lanes[p.flatLaneIndex]!.lane.instanceId);
  for (const ld of src.bundle.lanes) {
    for (let i = ld.stepOffset; i < ld.stepOffset + ld.stepCount; i++) {
      const step = decodeLaneStepFact(src, ld, i);
      for (const m of step.members)
        record(
          m.reqId,
          step.startMs,
          m.phase,
          `${ld.lane.instanceId}·L${ld.lane.laneIndex}`,
          m.scheduledPositions,
          m.phase === "prefill"
            ? Math.max(0, src.requests[m.reqId]!.inputTokens - m.processedAfter)
            : undefined,
        );
    }
  }
  for (const row of byKey.values()) row.sort((l, r) => l.at - r.at);
  return byKey;
}

export interface Divergence {
  at: number;
  sourceKey: string;
  id: number;
  a: Decision | undefined;
  b: Decision | undefined;
}

/** Compare real scheduling decisions, not config, planned budget or end times. */
export function firstSchedulingDivergence(a: ComparisonRun, b: ComparisonRun): Divergence | null {
  const left = events(a),
    right = events(b);
  let first: Divergence | null = null;
  for (const { sourceKey, a: r } of pairedRequests(a, b)) {
    const aa = left.get(sourceKey) ?? [],
      bb = right.get(sourceKey) ?? [];
    for (let i = 0; i < Math.max(aa.length, bb.length); i++) {
      const x = aa[i],
        y = bb[i];
      const at = Math.min(x?.at ?? Infinity, y?.at ?? Infinity);
      if (first && at >= first.at) break;
      if (
        !x ||
        !y ||
        Math.abs(x.at - y.at) > 1e-6 ||
        x.action !== y.action ||
        x.lane !== y.lane ||
        x.tokens !== y.tokens
      ) {
        first = { at, sourceKey, id: r.id, a: x, b: y };
        break;
      }
    }
  }
  return first;
}

export function comparisonSnapshot(a: ComparisonRun, b: ComparisonRun) {
  const pairs = pairedRequests(a, b);
  const regressed = pairs.filter((p) => p.outcome === "regressed").sort((x, y) => y.delta - x.delta);
  const improved = pairs.filter((p) => p.outcome === "improved").length;
  return {
    pairs,
    improved,
    regressed,
    unchanged: pairs.length - regressed.length - improved,
    first: firstSchedulingDivergence(a, b),
  };
}
export type ABComparisonSnapshot = ReturnType<typeof comparisonSnapshot>;
