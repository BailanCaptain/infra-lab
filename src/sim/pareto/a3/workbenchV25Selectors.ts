import type { CompiledLayerSlice, CompiledStepClock, CompiledStepOperation } from "./stepLayerClock";
import type {
  InstanceId,
  KvBlockAllocationRecord,
  LaneIndexDescriptor,
  LaneKey,
  LaneKvBlockGridSnapshot,
  LaneResourceSnapshot,
  LaneStepFact,
  ObservationIntent,
  PdGateFact,
  PdReservationFact,
  PlaybackIndexBundle,
  PoolRole,
  RequestId,
  RequestLifecycleV2,
  RequestPhaseV2,
} from "./workbenchContracts";
import { laneKeyString } from "./workbenchV2Ledger";
import type { WorkbenchPlayableSource } from "./workbenchV2Query";
import * as v2Query from "./workbenchV2Query";
import type {
  ScoreActiveHandoffV25,
  ScoreCrossRowTransitionV25,
  ScoreFocusedOutputEventV25,
  ScoreFocusedPhaseSegmentV25,
  ScoreFocusedRequestPathV25,
  ScoreHandoffWaitBreakdownV25,
  ScoreInstanceStateV25,
  ScoreKvBreakdownV25,
  ScoreLayerLensTargetV25,
  ScoreMetricsSoFarV25,
  ScoreQueueSummaryV25,
  ScoreRowV25,
  ScoreSnapshotV25,
  ScoreTimelineSegmentKindV25,
  ScoreTimelineSegmentV25,
  TimeRange,
} from "./workbenchV25Contracts";

/* ==========================================================================
   V25 Score Query Options & Auxiliary Inspector Types (§1.1–§1.3, §6.1)
   Pure TypeScript only: zero React / DOM / Worker / URL dependencies.
   ========================================================================== */

export interface QueryScoreOptionsV25 {
  readonly pointId?: string;
  readonly mode?: "fleet" | "follow" | "isolatedCompare";
  readonly viewRangeMs?: TimeRange;
  readonly focusedReqId?: RequestId | null;
  readonly focusedInstanceId?: InstanceId | null;
  readonly focusedLane?: LaneKey | null;
  readonly selectedRank?: number | null;
  readonly layerLensTarget?: ScoreLayerLensTargetV25 | null;
  readonly isolatedBaselineSource?: WorkbenchPlayableSource | null;
  readonly subPixelThresholdMs?: number;
}

export interface LaneKvStateCountsV25 {
  readonly activeBlocks: number;
  readonly heldBlocks: number;
  readonly receivingBlocks: number;
  readonly growthReservedBlocks: number;
  readonly usedBlocks: number;
  readonly totalBlocks: number;
  readonly freeBlocks: number;
  readonly breakdownCollected: boolean;
}

export interface StepBatchCompositionV25 {
  readonly lane: LaneKey;
  readonly stepIndex: number;
  readonly startMs: number;
  readonly computeEndMs: number;
  readonly frameEndMs: number;
  readonly scheduledTokens: number;
  readonly tokenBudget: number;
  readonly decodeCount: number;
  readonly prefillCount: number;
  readonly rebuildCount: number;
  readonly decodeTokens: number;
  readonly prefillTokens: number;
  readonly rebuildTokens: number;
  readonly members: readonly {
    readonly reqId: RequestId;
    readonly label: string;
    readonly phase: "prefill" | "rebuild" | "decode";
    readonly scheduledPositions: number;
    readonly prefixBefore: number;
    readonly processedAfter: number;
    readonly blocksDuring: number;
  }[];
  readonly summaryText: string;
}

export interface StepLayerLensDetailV25 {
  readonly lane: LaneKey;
  readonly stepIndex: number;
  readonly batch: StepBatchCompositionV25;
  readonly clock: CompiledStepClock | null;
  readonly selectedLayer: CompiledLayerSlice | null;
  readonly operations: readonly CompiledStepOperation[];
}

export interface GatewayDecodeDivergenceV25 {
  readonly timeMs: number;
  readonly timeMsA: number;
  readonly timeMsB: number;
  readonly reqId: RequestId;
  readonly reqLabel: string;
  readonly decodeInstanceA: InstanceId;
  readonly decodeInstanceB: InstanceId;
}

export interface GatewayRoutingDivergenceV25 {
  readonly timeMs: number;
  readonly ordinal: number;
  readonly reqId: RequestId;
  readonly reqLabel: string;
  readonly prefillInstanceA: InstanceId;
  readonly prefillInstanceB: InstanceId;
  readonly decodeInstanceA: InstanceId | null;
  readonly decodeInstanceB: InstanceId | null;
  readonly prefillDecisionTimeMsA?: number;
  readonly prefillDecisionTimeMsB?: number;
  readonly decodeDecisionTimeMsA?: number | null;
  readonly decodeDecisionTimeMsB?: number | null;
  readonly decodeDivergence?: GatewayDecodeDivergenceV25 | null;
}

export const HANDOFF_WAIT_REASON_BIT = Object.freeze({
  BEHIND_OTHER_HEADS: 1,
  LINK_BUSY_BY_OTHERS: 2,
  BLOCKED_AT_HEAD_BY_TARGET: 4,
} as const);

export interface HandoffWaitIntervalSpan {
  readonly start: number;
  readonly end: number;
}

function subtractIntervalSpans(
  spans: readonly HandoffWaitIntervalSpan[],
  subtrahends: readonly HandoffWaitIntervalSpan[],
): readonly HandoffWaitIntervalSpan[] {
  if (spans.length === 0 || subtrahends.length === 0) return spans;
  let current = spans.slice();
  for (const cut of subtrahends) {
    const next: HandoffWaitIntervalSpan[] = [];
    for (const s of current) {
      if (cut.end <= s.start || cut.start >= s.end) {
        next.push(s);
      } else {
        if (cut.start > s.start) next.push({ start: s.start, end: cut.start });
        if (cut.end < s.end) next.push({ start: cut.end, end: s.end });
      }
    }
    current = next;
    if (current.length === 0) break;
  }
  return current;
}

/**
 * General endpoint-slicing partitioner for handoff wait reasons (P1-06).
 * Independently sets each reason bit with ZERO `if/else` masking so arbitrary
 * overlapping scenarios produce exact per-reason durations, union, and `overlapMask`.
 */
export function partitionHandoffWaitIntervals(
  winStart: number,
  winEnd: number,
  spans: {
    readonly behindOtherHeadSpans: readonly HandoffWaitIntervalSpan[];
    readonly otherPayloadSpans: readonly HandoffWaitIntervalSpan[];
    readonly blockedAtHeadSpans: readonly HandoffWaitIntervalSpan[];
  },
  isSettled: boolean,
): ScoreHandoffWaitBreakdownV25 {
  const totalWaitMs = Math.max(0, winEnd - winStart);
  if (totalWaitMs <= 0) {
    return Object.freeze({
      totalWaitMs: 0,
      behindOtherHeadsMs: 0,
      linkBusyByOthersMs: 0,
      blockedAtHeadByTargetMs: 0,
      overlapUnionMs: 0,
      uncoveredMs: 0,
      overlapMask: 0,
      isSettled,
    });
  }

  const endpointSet = new Set<number>([winStart, winEnd]);
  const clip = (list: readonly HandoffWaitIntervalSpan[]): HandoffWaitIntervalSpan[] => {
    const out: HandoffWaitIntervalSpan[] = [];
    for (const s of list) {
      const cs = Math.max(winStart, s.start);
      const ce = Math.min(winEnd, s.end);
      if (ce > cs) {
        out.push({ start: cs, end: ce });
        endpointSet.add(cs);
        endpointSet.add(ce);
      }
    }
    return out;
  };

  const behind = clip(spans.behindOtherHeadSpans);
  const payloads = clip(spans.otherPayloadSpans);
  const blocked = clip(spans.blockedAtHeadSpans);
  const endpoints = [...endpointSet].sort((a, b) => a - b);

  const covers = (list: readonly HandoffWaitIntervalSpan[], t: number): boolean => {
    for (const s of list) {
      if (s.start <= t && t < s.end) return true;
    }
    return false;
  };

  let behindOtherHeadsMs = 0;
  let linkBusyByOthersMs = 0;
  let blockedAtHeadByTargetMs = 0;
  let overlapUnionMs = 0;
  let uncoveredMs = 0;
  let overlapMask = 0;

  for (let i = 0; i < endpoints.length - 1; i++) {
    const a = endpoints[i]!;
    const b = endpoints[i + 1]!;
    const dt = b - a;
    if (!(dt > 0)) continue;
    const mid = a + dt * 0.5;

    const behindOtherHead = covers(behind, mid);
    const otherPayloadActive = covers(payloads, mid);
    const blockedAtHead = covers(blocked, mid);

    const segMask =
      (behindOtherHead ? HANDOFF_WAIT_REASON_BIT.BEHIND_OTHER_HEADS : 0) |
      (otherPayloadActive ? HANDOFF_WAIT_REASON_BIT.LINK_BUSY_BY_OTHERS : 0) |
      (blockedAtHead ? HANDOFF_WAIT_REASON_BIT.BLOCKED_AT_HEAD_BY_TARGET : 0);

    if (segMask === 0) {
      uncoveredMs += dt;
    } else {
      overlapUnionMs += dt;
      const bitCount =
        ((segMask & 1) !== 0 ? 1 : 0) + ((segMask & 2) !== 0 ? 1 : 0) + ((segMask & 4) !== 0 ? 1 : 0);
      if (bitCount > 1) {
        overlapMask |= segMask;
      }
      if ((segMask & HANDOFF_WAIT_REASON_BIT.BEHIND_OTHER_HEADS) !== 0) behindOtherHeadsMs += dt;
      if ((segMask & HANDOFF_WAIT_REASON_BIT.LINK_BUSY_BY_OTHERS) !== 0) linkBusyByOthersMs += dt;
      if ((segMask & HANDOFF_WAIT_REASON_BIT.BLOCKED_AT_HEAD_BY_TARGET) !== 0) {
        blockedAtHeadByTargetMs += dt;
      }
    }
  }

  return Object.freeze({
    totalWaitMs,
    behindOtherHeadsMs,
    linkBusyByOthersMs,
    blockedAtHeadByTargetMs,
    overlapUnionMs,
    uncoveredMs,
    overlapMask,
    isSettled,
  });
}

export function formatReqLabelV25(reqId: RequestId): string {
  return `#${String(reqId + 1).padStart(2, "0")}`;
}

export function computeSubPixelZoomRange(
  startMs: number,
  endMs: number,
  parentRangeMs: TimeRange,
  minWindowMs = 1,
): TimeRange {
  const safeStart = Math.min(startMs, endMs);
  const safeEnd = Math.max(startMs, endMs);
  const dur = Math.max(0, safeEnd - safeStart);
  const pad = dur * 0.25;
  let lo = safeStart - pad;
  let hi = safeEnd + pad;
  if (hi - lo < minWindowMs) {
    const mid = (safeStart + safeEnd) / 2;
    lo = mid - minWindowMs / 2;
    hi = mid + minWindowMs / 2;
  }
  const parentStart = parentRangeMs[0];
  const parentEnd = Math.max(parentStart, parentRangeMs[1]);
  if (lo < parentStart) {
    hi = Math.min(parentEnd, hi + (parentStart - lo));
    lo = parentStart;
  }
  if (hi > parentEnd) {
    lo = Math.max(parentStart, lo - (hi - parentEnd));
    hi = parentEnd;
  }
  return [lo, Math.max(lo, hi)] as const;
}

/* ==========================================================================
   1. Hot-Path Incremental KV Block State Index (Zero 448-Slot Grid Build)
   ========================================================================== */

interface LaneKvDeltaTimeline {
  readonly times: Float64Array;
  /** Stride 4: [active, held, receiving, reserved] after each timestamp. */
  readonly counts: Int32Array;
}

interface SourceKvDeltaCacheEntry {
  readonly runId: string;
  readonly allocCount: number;
  readonly hasBreakdown: boolean;
  readonly lanes: readonly LaneKvDeltaTimeline[];
}

const sourceKvDeltaCache = new WeakMap<PlaybackIndexBundle, SourceKvDeltaCacheEntry>();

interface RawKvDeltaEvent {
  readonly t: number;
  readonly dActive: number;
  readonly dHeld: number;
  readonly dReceiving: number;
  readonly dReserved: number;
}

function pushIntervalDelta(
  events: RawKvDeltaEvent[],
  start: number,
  end: number,
  dActive: number,
  dHeld: number,
  dReceiving: number,
  dReserved: number,
): void {
  if (!(end > start)) return;
  if (dActive === 0 && dHeld === 0 && dReceiving === 0 && dReserved === 0) return;
  events.push({ t: start, dActive, dHeld, dReceiving, dReserved });
  events.push({
    t: end,
    dActive: -dActive,
    dHeld: -dHeld,
    dReceiving: -dReceiving,
    dReserved: -dReserved,
  });
}

function buildLaneKvDeltaTimeline(
  records: readonly KvBlockAllocationRecord[],
  role: PoolRole,
  pdByReq: ReadonlyMap<number, PdReservationFact> | null,
): LaneKvDeltaTimeline {
  const raw: RawKvDeltaEvent[] = [];

  for (const rec of records) {
    const n = rec.blockIds.length;
    const a = rec.allocMs;
    const b = rec.freeMs;
    if (n <= 0 || !(b > a)) continue;

    const rv = pdByReq?.get(rec.reqId);
    if (role === "decode" && rv) {
      const xferEnd = rv.transferEndMs ?? Number.NEGATIVE_INFINITY;
      const xferStart = rv.transferStartMs ?? rv.targetReserveMs ?? xferEnd;
      const payloadLimit = rv.payloadTargetBlocks ?? rv.sourceBlocks;
      const logicalStart = rec.firstLogicalBlock;
      const payloadInChunk = Math.max(0, Math.min(logicalStart + n, payloadLimit) - logicalStart);
      const growthInChunk = n - payloadInChunk;

      // [a, min(b, xferStart)): all n blocks are reserved before RDMA READ begins
      const rEnd = Math.min(b, xferStart);
      pushIntervalDelta(raw, a, rEnd, 0, 0, 0, n);

      // [max(a, xferStart), min(b, xferEnd)): payload blocks receiving, growth blocks reserved
      const xA = Math.max(a, xferStart);
      const xB = Math.min(b, xferEnd);
      pushIntervalDelta(raw, xA, xB, 0, 0, payloadInChunk, growthInChunk);

      // [max(a, xferEnd), b): live decode blocks (active)
      const dA = Math.max(a, xferEnd);
      pushIntervalDelta(raw, dA, b, n, 0, 0, 0);
    } else if (role === "prefill" && rv) {
      // [a, min(b, prefillStartMs)): reserved locally before prefill compute
      pushIntervalDelta(raw, a, Math.min(b, rv.prefillStartMs), 0, 0, 0, n);
      // [max(a, prefillStartMs), min(b, prefillEndMs)): active prefill blocks
      pushIntervalDelta(raw, Math.max(a, rv.prefillStartMs), Math.min(b, rv.prefillEndMs), n, 0, 0, 0);
      // [max(a, prefillEndMs), b): held on source P awaiting D ACK
      pushIntervalDelta(raw, Math.max(a, rv.prefillEndMs), b, 0, n, 0, 0);
    } else {
      // Mixed mode (or unmatched record): every active allocation is computing (prefill/decode)
      pushIntervalDelta(raw, a, b, n, 0, 0, 0);
    }
  }

  if (raw.length === 0) {
    return Object.freeze({
      times: new Float64Array(0),
      counts: new Int32Array(0),
    });
  }

  raw.sort((x, y) => x.t - y.t);

  // Merge coincident timestamps and compute running prefix sums
  const mergedTimes: number[] = [];
  const mergedCounts: number[] = [];
  let active = 0;
  let held = 0;
  let receiving = 0;
  let reserved = 0;

  for (let i = 0; i < raw.length; ) {
    const t = raw[i]!.t;
    while (i < raw.length && raw[i]!.t === t) {
      const ev = raw[i]!;
      active += ev.dActive;
      held += ev.dHeld;
      receiving += ev.dReceiving;
      reserved += ev.dReserved;
      i++;
    }
    mergedTimes.push(t);
    mergedCounts.push(active, held, receiving, reserved);
  }

  return Object.freeze({
    times: Float64Array.from(mergedTimes),
    counts: Int32Array.from(mergedCounts),
  });
}

function getOrBuildSourceKvDeltaCache(src: WorkbenchPlayableSource): SourceKvDeltaCacheEntry {
  const existing = sourceKvDeltaCache.get(src.bundle);
  if (
    existing &&
    existing.runId === src.identity.runId &&
    existing.allocCount === src.kvBlockAllocations.length
  ) {
    return existing;
  }

  const laneCount = src.bundle.lanes.length;
  const hasBreakdown = src.kvBlockAllocations.length > 0;
  const byLane: KvBlockAllocationRecord[][] = Array.from({ length: laneCount }, () => []);
  for (const rec of src.kvBlockAllocations) {
    byLane[rec.flatLaneIndex]?.push(rec);
  }

  const pdByReq = src.topology === "pd" ? new Map(src.pdReservations.map((rv) => [rv.reqId, rv])) : null;

  const lanes = src.bundle.lanes.map((ld) =>
    buildLaneKvDeltaTimeline(byLane[ld.flatLaneIndex] ?? [], ld.role, pdByReq),
  );

  const entry: SourceKvDeltaCacheEntry = Object.freeze({
    runId: src.identity.runId,
    allocCount: src.kvBlockAllocations.length,
    hasBreakdown,
    lanes: Object.freeze(lanes),
  });
  sourceKvDeltaCache.set(src.bundle, entry);
  return entry;
}

export function queryLaneKvStateCountsAt(
  src: WorkbenchPlayableSource,
  t: number,
  resources?: readonly LaneResourceSnapshot[],
): readonly LaneKvStateCountsV25[] {
  const cache = getOrBuildSourceKvDeltaCache(src);
  const resList = resources ?? v2Query.queryLaneResourcesAt(src, t);

  return Object.freeze(
    src.bundle.lanes.map((ld, li): LaneKvStateCountsV25 => {
      const totalBlocks = ld.totalBlocks;
      if (!cache.hasBreakdown) {
        const res = resList[li];
        const usedBlocks = res?.usedBlocks ?? 0;
        return Object.freeze({
          activeBlocks: 0,
          heldBlocks: 0,
          receivingBlocks: 0,
          growthReservedBlocks: 0,
          usedBlocks,
          totalBlocks,
          freeBlocks: Math.max(0, totalBlocks - usedBlocks),
          breakdownCollected: false,
        });
      }

      const tl = cache.lanes[li]!;
      const idx = v2Query.upperBoundStridedFloat64(tl.times, 0, tl.times.length, 1, 0, t);
      let activeBlocks = 0;
      let heldBlocks = 0;
      let receivingBlocks = 0;
      let growthReservedBlocks = 0;
      if (idx > 0) {
        const base = (idx - 1) * 4;
        activeBlocks = tl.counts[base]!;
        heldBlocks = tl.counts[base + 1]!;
        receivingBlocks = tl.counts[base + 2]!;
        growthReservedBlocks = tl.counts[base + 3]!;
      }
      const usedBlocks = activeBlocks + heldBlocks + receivingBlocks + growthReservedBlocks;
      if (
        activeBlocks < 0 ||
        heldBlocks < 0 ||
        receivingBlocks < 0 ||
        growthReservedBlocks < 0 ||
        usedBlocks > totalBlocks
      ) {
        throw new Error(
          `KV block conservation error on ${ld.lane.instanceId}#${ld.lane.laneIndex} at ${t}ms: ` +
            `active=${activeBlocks}, held=${heldBlocks}, receiving=${receivingBlocks}, reserved=${growthReservedBlocks}, total=${totalBlocks}`,
        );
      }

      return Object.freeze({
        activeBlocks,
        heldBlocks,
        receivingBlocks,
        growthReservedBlocks,
        usedBlocks,
        totalBlocks,
        freeBlocks: totalBlocks - usedBlocks,
        breakdownCollected: true,
      });
    }),
  );
}

/* ==========================================================================
   2. Handoff Wait 3-Segment Partitioning & Active Handoff Facts (§1.1)
   ========================================================================== */

function getDecodeQueueOrdinalMap(src: WorkbenchPlayableSource): ReadonlyMap<number, number> | null {
  if (!src.pdGateway) return null;
  const map = new Map<number, number>();
  for (const d of src.pdGateway.decisions) {
    if (d.phase === "decode") map.set(d.requestId, d.ordinal);
  }
  return map;
}

/**
 * Exact endpoint-partitioned handoff wait breakdown over `[prefillEndMs, winEnd)` (§1.1).
 *
 * - Settled (`clockMs >= networkStartMs`): partitions `[prefillEndMs, networkStartMs)`.
 * - In-progress (`clockMs < networkStartMs`): partitions `[prefillEndMs, clamp(clockMs, prefillEndMs, networkStartMs))`
 *   and sets `isSettled = false` so future settled values NEVER leak into an in-progress timer.
 */
export function computeHandoffWaitBreakdown(
  src: WorkbenchPlayableSource,
  rv: PdReservationFact,
  clockMs: number,
): ScoreHandoffWaitBreakdownV25 {
  const winStart = rv.prefillEndMs;
  const settledEnd = rv.targetReserveMs ?? rv.transferStartMs ?? null;
  const isSettled = settledEnd !== null && clockMs >= settledEnd;
  const winEnd = isSettled
    ? settledEnd
    : settledEnd !== null
      ? Math.max(winStart, Math.min(clockMs, settledEnd))
      : Math.max(winStart, clockMs);

  const totalWaitMs = Math.max(0, winEnd - winStart);
  if (totalWaitMs <= 0) {
    return Object.freeze({
      totalWaitMs: 0,
      behindOtherHeadsMs: 0,
      linkBusyByOthersMs: 0,
      blockedAtHeadByTargetMs: 0,
      overlapUnionMs: 0,
      uncoveredMs: 0,
      overlapMask: 0,
      isSettled,
    });
  }

  const targetInstanceId = rv.targetLane?.instanceId ?? null;
  const targetLaneKey = rv.targetLane ? laneKeyString(rv.targetLane) : null;
  const isGatewayMode = src.pdGateway !== null;
  const decodeOrdMap = getDecodeQueueOrdinalMap(src);
  const rvOrd = decodeOrdMap?.get(rv.reqId) ?? Number.MAX_SAFE_INTEGER;

  // Relevant peers sharing the same D handoff queue & link (or cluster-wide in legacy greedy mode)
  const peers = src.pdReservations.filter((o) => {
    if (o.reqId === rv.reqId) return false;
    if (!isGatewayMode) return true;
    return targetInstanceId !== null && o.targetLane?.instanceId === targetInstanceId;
  });

  // Collect other payload intervals on the same D link clipped to [winStart, winEnd)
  const otherPayloads: { readonly start: number; readonly end: number }[] = [];
  // Collect waiting intervals of peers strictly ahead of rv in handoff queue order
  const aheadWaits: { readonly start: number; readonly end: number }[] = [];

  const endpointSet = new Set<number>([winStart, winEnd]);

  const clipPush = (
    target: { readonly start: number; readonly end: number }[],
    s: number,
    e: number,
  ): void => {
    const cs = Math.max(winStart, s);
    const ce = Math.min(winEnd, e);
    if (ce > cs) {
      target.push({ start: cs, end: ce });
      endpointSet.add(cs);
      endpointSet.add(ce);
    }
  };

  for (const o of peers) {
    const pStart = o.payloadStartMs ?? o.transferStartMs;
    const pEnd = o.payloadEndMs ?? o.transferEndMs;
    if (pStart !== null && pEnd !== null && pEnd > pStart) {
      clipPush(otherPayloads, pStart, pEnd);
    }

    const sameQueue =
      !isGatewayMode || (o.targetLane !== null && targetLaneKey === laneKeyString(o.targetLane));
    if (sameQueue) {
      const oOrd = decodeOrdMap?.get(o.reqId) ?? Number.MAX_SAFE_INTEGER;
      const isAhead = isGatewayMode
        ? oOrd < rvOrd ||
          (oOrd === rvOrd &&
            (o.prefillEndMs < rv.prefillEndMs || (o.prefillEndMs === rv.prefillEndMs && o.reqId < rv.reqId)))
        : (o.targetReserveMs ?? Number.POSITIVE_INFINITY) <
            (rv.targetReserveMs ?? Number.POSITIVE_INFINITY) ||
          ((o.targetReserveMs ?? Number.POSITIVE_INFINITY) ===
            (rv.targetReserveMs ?? Number.POSITIVE_INFINITY) &&
            (o.prefillEndMs < rv.prefillEndMs || (o.prefillEndMs === rv.prefillEndMs && o.reqId < rv.reqId)));
      if (isAhead) {
        const waitEnd = o.targetReserveMs ?? o.transferStartMs ?? src.playbackEndMs;
        if (waitEnd > o.prefillEndMs) {
          clipPush(aheadWaits, o.prefillEndMs, waitEnd);
        }
      }
    }
  }

  // Also include target-lane resource transition points so head-blocking spans are exact
  const targetLaneDesc = rv.targetLane
    ? (src.bundle.lanes.find((ld) => laneKeyString(ld.lane) === targetLaneKey) ?? null)
    : null;
  if (targetLaneDesc) {
    for (let i = 0; i < targetLaneDesc.resourceCount; i++) {
      const rt = src.bundle.resourceEventTimes[targetLaneDesc.resourceOffset + i]!;
      if (rt > winStart && rt < winEnd) endpointSet.add(rt);
    }
  }

  const endpoints = [...endpointSet].sort((a, b) => a - b);

  // Build explicit gate-hold spans for `behindOtherHeads` and `blockedAtHeadByTarget`:
  // On a serialized D link, gate admission holds suspend while `otherPayloads` is active on the link.
  const behindOtherHeadSpans = subtractIntervalSpans(aheadWaits, otherPayloads);
  const blockedAtHeadSpans: HandoffWaitIntervalSpan[] = [];

  if (targetLaneDesc) {
    for (let i = 0; i < endpoints.length - 1; i++) {
      const a = endpoints[i]!;
      const b = endpoints[i + 1]!;
      const dt = b - a;
      if (!(dt > 0)) continue;
      const mid = a + dt * 0.5;

      let behindRawAhead = false;
      for (const w of aheadWaits) {
        if (w.start <= mid && mid < w.end) {
          behindRawAhead = true;
          break;
        }
      }
      if (behindRawAhead) continue;

      let linkBusy = false;
      for (const p of otherPayloads) {
        if (p.start <= mid && mid < p.end) {
          linkBusy = true;
          break;
        }
      }
      if (linkBusy) continue;

      const rCount = v2Query.upperBoundStridedFloat64(
        src.bundle.resourceEventTimes,
        targetLaneDesc.resourceOffset,
        targetLaneDesc.resourceCount,
        1,
        0,
        mid,
      );
      let usedBlocks = 0;
      let usedSeqs = 0;
      let usedState = 0;
      if (rCount > 0) {
        const pb = (targetLaneDesc.resourceOffset + rCount - 1) * 4;
        usedBlocks = src.bundle.resourcePrefixSums[pb]!;
        usedSeqs = src.bundle.resourcePrefixSums[pb + 1]!;
        usedState = src.bundle.resourcePrefixSums[pb + 3]!;
      }
      const seqFull = usedSeqs >= targetLaneDesc.maxSeqs;
      const kvShort = usedBlocks + rv.targetBlocks > targetLaneDesc.totalBlocks;
      const stateFull =
        targetLaneDesc.totalStateSlots !== null && usedState >= targetLaneDesc.totalStateSlots;
      if (seqFull || kvShort || stateFull) {
        blockedAtHeadSpans.push({ start: a, end: b });
      }
    }
  }

  return partitionHandoffWaitIntervals(
    winStart,
    winEnd,
    {
      behindOtherHeadSpans,
      otherPayloadSpans: otherPayloads,
      blockedAtHeadSpans,
    },
    isSettled,
  );
}

function buildActiveHandoffV25(
  src: WorkbenchPlayableSource,
  t: number,
  pdGate: PdGateFact | null,
  activeTransfer: PdReservationFact | null,
  focusedReqId: RequestId | null,
): ScoreActiveHandoffV25 | null {
  if (src.topology !== "pd") return null;

  const pdByReq = new Map(src.pdReservations.map((rv) => [rv.reqId, rv]));
  const focusedRv = focusedReqId !== null ? (pdByReq.get(focusedReqId) ?? null) : null;
  const gateHeadRv =
    pdGate?.headReqId !== null && pdGate?.headReqId !== undefined
      ? (pdByReq.get(pdGate.headReqId) ?? null)
      : null;

  // Prefer active transfer if focused request matches or no focused request is waiting/completed handoff
  let rv: PdReservationFact | null = null;
  if (focusedRv && focusedRv.prefillEndMs <= t) {
    rv = focusedRv;
  } else if (activeTransfer) {
    rv = activeTransfer;
  } else if (gateHeadRv) {
    rv = gateHeadRv;
  } else if (focusedRv) {
    rv = focusedRv;
  }
  if (!rv) return null;

  const linkCapacityGiBps = src.pdGateway?.payloadGiBps ?? src.deployment.effectiveConfig.payloadGiBps;
  const readIssuedMs = rv.readIssuedMs ?? rv.transferStartMs ?? rv.targetReserveMs;
  const payloadStartMs = rv.payloadStartMs ?? rv.transferStartMs;
  const payloadEndMs = rv.payloadEndMs ?? rv.transferEndMs;
  const ackDoneMs = rv.ackDoneMs ?? rv.transferEndMs;

  // Strictly active ONLY when payloadStartMs <= t < payloadEndMs (0 purple pixels at 13669ms!)
  const isPayloadActiveAtClock =
    payloadStartMs !== null && payloadEndMs !== null && payloadStartMs <= t && t < payloadEndMs;

  // Also check if ANY other request has active payload on this D instance at clock t
  let anyActiveOnLink = isPayloadActiveAtClock;
  if (!anyActiveOnLink) {
    for (const o of src.pdReservations) {
      if (rv.targetLane && o.targetLane?.instanceId !== rv.targetLane.instanceId) continue;
      const ps = o.payloadStartMs ?? o.transferStartMs;
      const pe = o.payloadEndMs ?? o.transferEndMs;
      if (ps !== null && pe !== null && ps <= t && t < pe) {
        anyActiveOnLink = true;
        break;
      }
    }
  }

  const payloadTargetBlocks = rv.payloadTargetBlocks ?? Math.min(rv.targetBlocks, rv.sourceBlocks);
  const growthReservedBlocks = rv.growthReservedBlocks ?? Math.max(0, rv.targetBlocks - payloadTargetBlocks);

  const waitBreakdown = rv.prefillEndMs <= t ? computeHandoffWaitBreakdown(src, rv, t) : null;

  // Determine earliest releaser on rv's target decode instance
  const matchingGate =
    pdGate?.decodeGatesByInstance?.find(
      (g) => rv.targetLane !== null && g.instanceId === rv.targetLane.instanceId,
    ) ?? null;
  const nextReleaserReqId = matchingGate?.earliestReleaserReqId ?? pdGate?.earliestReleaseReqId ?? null;
  const nextReleaserMs = matchingGate?.earliestReleaseMs ?? pdGate?.earliestReleaseMs ?? null;

  return Object.freeze({
    reqId: rv.reqId,
    sourceInstanceId: rv.sourceLane.instanceId,
    targetInstanceId: rv.targetLane?.instanceId ?? null,
    transferId: rv.transferId ?? null,
    sourceBlocks: rv.sourceBlocks,
    targetBlocks: rv.targetBlocks,
    payloadTargetBlocks,
    growthReservedBlocks,
    payloadBytes: rv.payloadBytes,
    linkActiveGiBps: anyActiveOnLink ? linkCapacityGiBps : 0,
    linkCapacityGiBps,
    readIssuedMs,
    payloadStartMs,
    payloadEndMs,
    ackDoneMs,
    isPayloadActiveAtClock,
    nextReleaserReqId,
    nextReleaserMs,
    waitBreakdown,
  });
}

function aggregateInstanceKvBreakdown(
  lanes: readonly LaneIndexDescriptor[],
  laneCounts: readonly LaneKvStateCountsV25[],
  focusedLane: LaneKey | null,
): ScoreKvBreakdownV25 {
  let usedBlocks = 0;
  let totalBlocks = 0;
  let activeBlocks = 0;
  let heldBlocks = 0;
  let receivingBlocks = 0;
  let growthReservedBlocks = 0;
  let breakdownCollected = lanes.length > 0;

  let tightestRatio = -1;
  let tightestLaneUsedBlocks: number | null = null;
  let tightestLaneTotalBlocks: number | null = null;
  let focusedLaneIndex: number | null = null;
  let focusedLaneUsedBlocks: number | null = null;
  let focusedLaneTotalBlocks: number | null = null;

  for (const ld of lanes) {
    const c = laneCounts[ld.flatLaneIndex]!;
    usedBlocks += c.usedBlocks;
    totalBlocks += c.totalBlocks;
    if (!c.breakdownCollected) breakdownCollected = false;
    activeBlocks += c.activeBlocks;
    heldBlocks += c.heldBlocks;
    receivingBlocks += c.receivingBlocks;
    growthReservedBlocks += c.growthReservedBlocks;

    const ratio = c.totalBlocks > 0 ? c.usedBlocks / c.totalBlocks : 0;
    if (ratio > tightestRatio) {
      tightestRatio = ratio;
      tightestLaneUsedBlocks = c.usedBlocks;
      tightestLaneTotalBlocks = c.totalBlocks;
    }

    if (
      focusedLane &&
      focusedLane.instanceId === ld.lane.instanceId &&
      focusedLane.laneIndex === ld.lane.laneIndex
    ) {
      focusedLaneIndex = ld.lane.laneIndex;
      focusedLaneUsedBlocks = c.usedBlocks;
      focusedLaneTotalBlocks = c.totalBlocks;
    }
  }

  return Object.freeze({
    usedBlocks,
    totalBlocks,
    activeBlocks: breakdownCollected ? activeBlocks : null,
    heldBlocks: breakdownCollected ? heldBlocks : null,
    receivingBlocks: breakdownCollected ? receivingBlocks : null,
    growthReservedBlocks: breakdownCollected ? growthReservedBlocks : null,
    freeBlocks: Math.max(0, totalBlocks - usedBlocks),
    breakdownCollected,
    tightestLaneUsedBlocks,
    tightestLaneTotalBlocks,
    focusedLaneIndex,
    focusedLaneUsedBlocks,
    focusedLaneTotalBlocks,
  });
}

function formatInstanceHardwareLabel(
  src: WorkbenchPlayableSource,
  instanceId: InstanceId,
  selectedRank: number | null,
): string {
  const bindings = src.deployment.rankBindings.filter((b) => b.instanceId === instanceId);
  if (bindings.length > 0) {
    if (selectedRank !== null) {
      const match = bindings.find((b) => b.rank === selectedRank);
      if (match) return `卡${match.cardIndex}·D${match.dieIndex}`;
    }
    const minCard = bindings.reduce((m, b) => Math.min(m, b.cardIndex), Infinity);
    const maxCard = bindings.reduce((m, b) => Math.max(m, b.cardIndex), -Infinity);
    if (Number.isFinite(minCard) && Number.isFinite(maxCard)) {
      return minCard === maxCard ? `卡${minCard}` : `卡${minCard}–${maxCard}`;
    }
  }
  const cards = Math.max(1, src.deployment.hardware.totalPhysicalCards);
  return cards === 1 ? "卡0" : `卡0–${cards - 1}`;
}

/* ==========================================================================
   3. Focused Request Path, Timeline Segments & Diagnosis Headlines (§1.1–§1.3)
   ========================================================================== */

function countTimestampsUpTo(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid]! <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function phaseToRowId(src: WorkbenchPlayableSource, phase: RequestPhaseV2, lane: LaneKey | null): string {
  if (lane) return `inst:${lane.instanceId}`;
  if (phase === "ingress-waiting" || phase === "preempted") return "row:ingress";
  if (phase === "waiting-handoff" || phase === "transferring") {
    return src.topology === "pd" ? "row:handoff" : "row:ingress";
  }
  if (phase === "completed") return "row:output";
  return "row:ingress";
}

function buildFocusedRequestPathV25(
  src: WorkbenchPlayableSource,
  req: RequestLifecycleV2,
  t: number,
  pdGate: PdGateFact | null,
  activeStepsByLane: ReadonlyMap<string, LaneStepFact>,
  mode: "fleet" | "follow" | "isolatedCompare",
): ScoreFocusedRequestPathV25 {
  const sentMs = req.arrivalMs;
  const hasReachedFirstToken = t >= req.firstTokenMs;
  const hasCompleted = t >= req.endMs;

  const firstTokenMs = hasReachedFirstToken ? req.firstTokenMs : null;
  const completedMs = hasCompleted ? req.endMs : null;

  const ttftMsSoFar =
    t < sentMs ? null : hasReachedFirstToken ? req.firstTokenMs - sentMs : Math.max(0, t - sentMs);
  const e2elMsSoFar = t < sentMs ? null : hasCompleted ? req.endMs - sentMs : Math.max(0, t - sentMs);

  // Build visible output events up to t (never leak future tokens!)
  const visibleCount = countTimestampsUpTo(req.writeTimestampsMs, t);
  const outputEvents: ScoreFocusedOutputEventV25[] = [];
  for (let j = 0; j < visibleCount; j++) {
    const timeMs = req.writeTimestampsMs[j]!;
    const prevMs = j > 0 ? req.writeTimestampsMs[j - 1]! : null;
    outputEvents.push(
      Object.freeze({
        eventId: `tok:${req.id}:${j}`,
        timeMs,
        tokenCount: j + 1,
        intervalIndex: j > 0 ? j - 1 : null,
        itlMs: prevMs !== null ? timeMs - prevMs : null,
      }),
    );
  }

  // TPOT so far: strictly requires >= 2 visible output tokens (§1.3)
  let tpotMsSoFar: number | null = null;
  let tpotFinal = false;
  if (hasCompleted && req.outputTokens > 1) {
    tpotMsSoFar =
      req.tpotMs !== null && Number.isFinite(req.tpotMs)
        ? req.tpotMs
        : (req.endMs - req.firstTokenMs) / (req.outputTokens - 1);
    tpotFinal = true;
  } else if (visibleCount >= 2) {
    const lastVisibleMs = req.writeTimestampsMs[visibleCount - 1]!;
    tpotMsSoFar = (lastVisibleMs - req.firstTokenMs) / (visibleCount - 1);
    tpotFinal = false;
  }

  // Phase segments strictly clipped to [sentMs, min(t, endMs)] and excluding `unarrived` (P1-07)
  const phaseSegments: ScoreFocusedPhaseSegmentV25[] = [];
  if (t > sentMs) {
    const capMs = Math.min(t, req.endMs);
    for (let i = 0; i < req.spans.length; i++) {
      const sp = req.spans[i]!;
      if (sp.phase === "unarrived") continue;
      if (sp.startMs >= capMs) break;
      const clippedStart = Math.max(sp.startMs, sentMs);
      const clippedEnd = Math.min(sp.endMs, capMs);
      if (!(clippedEnd > clippedStart)) continue;
      phaseSegments.push(
        Object.freeze({
          eventId: `span:${req.id}:${i}:${sp.phase}`,
          phase: sp.phase,
          rowId: phaseToRowId(src, sp.phase, sp.lane),
          startMs: clippedStart,
          endMs: clippedEnd,
          lane: sp.lane,
          stepIndex: sp.stepIndex,
        }),
      );
    }
  }

  // Cross-row transitions: only connect at real handoff / route events (§1.2)
  const crossRowTransitions: ScoreCrossRowTransitionV25[] = [];
  if (src.topology === "pd") {
    const rv = src.pdReservations.find((r) => r.reqId === req.id);
    if (rv && rv.targetLane) {
      const pRow = `inst:${rv.sourceLane.instanceId}`;
      const dRow = `inst:${rv.targetLane.instanceId}`;
      const readMs = rv.readIssuedMs ?? rv.transferStartMs ?? rv.targetReserveMs;
      const pStart = rv.payloadStartMs ?? rv.transferStartMs;
      const pEnd = rv.payloadEndMs ?? rv.transferEndMs;
      const ackMs = rv.ackDoneMs ?? rv.transferEndMs;
      if (readMs !== null && readMs <= t) {
        crossRowTransitions.push(
          Object.freeze({
            eventId: `handoff-read:${req.id}`,
            fromRowId: dRow,
            toRowId: pRow,
            startMs: readMs,
            endMs: readMs,
            kind: "handoff-read",
          }),
        );
      }
      if (pStart !== null && pEnd !== null && pStart <= t) {
        crossRowTransitions.push(
          Object.freeze({
            eventId: `handoff-payload:${req.id}`,
            fromRowId: pRow,
            toRowId: dRow,
            startMs: pStart,
            endMs: Math.min(pEnd, t),
            kind: "handoff-payload",
          }),
        );
      }
      if (ackMs !== null && ackMs <= t) {
        crossRowTransitions.push(
          Object.freeze({
            eventId: `handoff-ack:${req.id}`,
            fromRowId: dRow,
            toRowId: pRow,
            startMs: ackMs,
            endMs: ackMs,
            kind: "handoff-ack",
          }),
        );
      }
    }
  }

  // Contention summary (co-batch members, slot holder, or handoff queue position)
  let contentionSummary: string | null = null;
  const label = formatReqLabelV25(req.id);
  const reqPhase = v2Query.resolveRequestPhaseAtClock(src.bundle, req, t);
  if (reqPhase === "waiting-handoff" && pdGate) {
    const heldEntry = pdGate.heldRequests.find((h) => h.reqId === req.id);
    if (heldEntry?.state === "waiting-predecessor" && heldEntry.predecessorReqId !== null) {
      contentionSummary = `${label} 排在 ${formatReqLabelV25(heldEntry.predecessorReqId)} 之后等待交接`;
    } else if (heldEntry?.earliestReleaseReqId !== null && heldEntry?.earliestReleaseReqId !== undefined) {
      contentionSummary = `${label} 为交接队首，等待 ${formatReqLabelV25(heldEntry.earliestReleaseReqId)} 释放槽位`;
    }
  } else {
    for (const st of activeStepsByLane.values()) {
      const me = st.members.find((m) => m.reqId === req.id);
      if (me && st.members.length > 1) {
        const others = st.members.filter((m) => m.reqId !== req.id);
        const prefillPeers = others.filter((m) => m.phase === "prefill" || m.phase === "rebuild");
        if (me.phase === "decode" && prefillPeers.length > 0) {
          contentionSummary = `同批 ${prefillPeers.length} 条预填充（${prefillPeers
            .slice(0, 4)
            .map((m) => formatReqLabelV25(m.reqId))
            .join("、")}）共占 ${st.scheduledTokens}/${st.tokenBudget} token 预算`;
        } else {
          contentionSummary = `与 ${others.length} 条请求共批执行（${st.scheduledTokens}/${st.tokenBudget} tokens）`;
        }
        break;
      }
    }
  }
  if (mode === "follow") {
    contentionSummary = contentionSummary ? `原负载内追踪 · ${contentionSummary}` : "原负载内追踪";
  }

  return Object.freeze({
    reqId: req.id,
    sourceKey: `req:${req.id}`,
    label,
    sentMs,
    firstTokenMs,
    completedMs,
    ttftMsSoFar,
    ttftFinal: hasReachedFirstToken,
    e2elMsSoFar,
    e2elFinal: hasCompleted,
    tpotMsSoFar,
    tpotFinal,
    outputEvents: Object.freeze(outputEvents),
    phaseSegments: Object.freeze(phaseSegments),
    crossRowTransitions: Object.freeze(crossRowTransitions),
    contentionSummary,
  });
}

function buildInstanceTimelineSegments(
  src: WorkbenchPlayableSource,
  instanceLanes: readonly LaneIndexDescriptor[],
  viewRangeMs: TimeRange,
  subPixelThresholdMs: number,
): readonly ScoreTimelineSegmentV25[] {
  const [vStart, vEnd] = viewRangeMs;
  const { bundle } = src;
  const segments: ScoreTimelineSegmentV25[] = [];
  const instanceId = instanceLanes[0]?.lane.instanceId ?? "";
  const role = instanceLanes[0]?.role ?? "mixed";

  for (const ld of instanceLanes) {
    if (ld.stepCount === 0) continue;
    // Binary search first step with frameEndMs > vStart
    let lo = 0;
    let hi = ld.stepCount;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (bundle.stepTimes[(ld.stepOffset + mid) * 4 + 2]! > vStart) hi = mid;
      else lo = mid + 1;
    }

    for (let rel = lo; rel < ld.stepCount; rel++) {
      const flatIdx = ld.stepOffset + rel;
      const startMs = bundle.stepTimes[flatIdx * 4]!;
      const computeEndMs = bundle.stepTimes[flatIdx * 4 + 1]!;
      const frameEndMs = bundle.stepTimes[flatIdx * 4 + 2]!;
      if (startMs >= vEnd) break;
      const stepIndex = bundle.stepMeta[flatIdx * 5]!;
      const schedToks = bundle.stepMeta[flatIdx * 5 + 1]!;
      if (schedToks <= 0 || !(computeEndMs > startMs)) continue;

      const memberStart = bundle.stepOffsets[flatIdx * 4]!;
      const memberCount = bundle.stepOffsets[flatIdx * 4 + 1]!;
      let hasPrefill = false;
      let hasDecode = false;
      const reqIds: number[] = [];
      for (let mi = 0; mi < memberCount; mi++) {
        const base = (memberStart + mi) * 10;
        reqIds.push(bundle.stepMemberInts[base]!);
        const phaseCode = bundle.stepMemberInts[base + 1]!;
        if (phaseCode === 2) hasDecode = true;
        else hasPrefill = true;
      }

      const kind: ScoreTimelineSegmentKindV25 =
        hasPrefill && hasDecode ? "compute-mixed" : hasDecode ? "compute-decode" : "compute-prefill";

      const dur = computeEndMs - startMs;
      segments.push(
        Object.freeze({
          eventId: `step:${instanceId}:L${ld.lane.laneIndex}:S${stepIndex}`,
          kind,
          startMs,
          endMs: computeEndMs,
          reqId: reqIds.length === 1 ? reqIds[0]! : null,
          reqIds: Object.freeze(reqIds),
          lane: ld.lane,
          stepIndex,
          isSubPixelPoint: dur < subPixelThresholdMs,
          label: `${schedToks} tok`,
        }),
      );

      if (frameEndMs > computeEndMs + 1e-9) {
        segments.push(
          Object.freeze({
            eventId: `peer-wait:${instanceId}:L${ld.lane.laneIndex}:S${stepIndex}`,
            kind: "wait",
            startMs: computeEndMs,
            endMs: frameEndMs,
            reqId: null,
            reqIds: Object.freeze(reqIds),
            lane: ld.lane,
            stepIndex,
            isSubPixelPoint: frameEndMs - computeEndMs < subPixelThresholdMs,
            label: "DP 同步等待",
          }),
        );
      }
    }
  }

  // Add source-side KV hold bands on prefill instances
  if (role === "prefill" && src.topology === "pd") {
    for (const rv of src.pdReservations) {
      if (rv.sourceLane.instanceId !== instanceId) continue;
      if (rv.sourceKvReleaseMs <= vStart || rv.prefillEndMs >= vEnd) continue;
      if (!(rv.sourceKvReleaseMs > rv.prefillEndMs)) continue;
      segments.push(
        Object.freeze({
          eventId: `kv-hold:${instanceId}:R${rv.reqId}`,
          kind: "kv-hold",
          startMs: rv.prefillEndMs,
          endMs: rv.sourceKvReleaseMs,
          reqId: rv.reqId,
          reqIds: Object.freeze([rv.reqId]),
          lane: rv.sourceLane,
          stepIndex: null,
          isSubPixelPoint: rv.sourceKvReleaseMs - rv.prefillEndMs < subPixelThresholdMs,
          label: `${formatReqLabelV25(rv.reqId)} 押留 ${rv.sourceBlocks} 块`,
        }),
      );
    }
  }

  return Object.freeze(segments);
}

function buildHandoffTimelineSegments(
  src: WorkbenchPlayableSource,
  viewRangeMs: TimeRange,
  subPixelThresholdMs: number,
  clockMs: number,
): readonly ScoreTimelineSegmentV25[] {
  const [vStart, vEnd] = viewRangeMs;
  const segments: ScoreTimelineSegmentV25[] = [];
  for (const rv of src.pdReservations) {
    const pStart = rv.payloadStartMs ?? rv.transferStartMs;
    const pEnd = rv.payloadEndMs ?? rv.transferEndMs;
    const readMs = rv.readIssuedMs ?? rv.transferStartMs ?? rv.targetReserveMs;
    const ackMs = rv.ackDoneMs ?? rv.transferEndMs;

    if (rv.prefillEndMs < vEnd && (pStart ?? src.playbackEndMs) > vStart) {
      const waitEnd = pStart ?? src.playbackEndMs;
      if (waitEnd > rv.prefillEndMs) {
        segments.push(
          Object.freeze({
            eventId: `handoff-wait:R${rv.reqId}`,
            kind: "wait",
            startMs: rv.prefillEndMs,
            endMs: waitEnd,
            reqId: rv.reqId,
            reqIds: Object.freeze([rv.reqId]),
            lane: rv.targetLane,
            stepIndex: null,
            isSubPixelPoint: waitEnd - rv.prefillEndMs < subPixelThresholdMs,
            label: `${formatReqLabelV25(rv.reqId)} 交接等待`,
          }),
        );
      }
    }

    if (readMs !== null && readMs >= vStart && readMs <= vEnd) {
      segments.push(
        Object.freeze({
          eventId: `handoff-read:R${rv.reqId}`,
          kind: "control-event",
          startMs: readMs,
          endMs: readMs,
          reqId: rv.reqId,
          reqIds: Object.freeze([rv.reqId]),
          lane: rv.targetLane,
          stepIndex: null,
          isSubPixelPoint: true,
          label: `D→P READ ${formatReqLabelV25(rv.reqId)}`,
        }),
      );
    }

    if (pStart !== null && pEnd !== null && pEnd > vStart && pStart < vEnd && pEnd > pStart) {
      const dur = pEnd - pStart;
      // Never leak settled transfer duration before `clockMs >= pEnd` (P1-06)
      const payloadLabel =
        clockMs >= pEnd
          ? `P⇒D KV ${formatReqLabelV25(rv.reqId)} (${dur.toFixed(3)} ms)`
          : clockMs >= pStart
            ? `P⇒D KV ${formatReqLabelV25(rv.reqId)}（已传 ${(clockMs - pStart).toFixed(2)} ms）`
            : `P⇒D KV ${formatReqLabelV25(rv.reqId)}（待搬运）`;
      segments.push(
        Object.freeze({
          eventId: `handoff-payload:R${rv.reqId}`,
          kind: "transfer-payload",
          startMs: pStart,
          endMs: pEnd,
          reqId: rv.reqId,
          reqIds: Object.freeze([rv.reqId]),
          lane: rv.targetLane,
          stepIndex: null,
          isSubPixelPoint: dur < subPixelThresholdMs,
          label: payloadLabel,
        }),
      );
    }

    if (ackMs !== null && ackMs >= vStart && ackMs <= vEnd) {
      segments.push(
        Object.freeze({
          eventId: `handoff-ack:R${rv.reqId}`,
          kind: "control-event",
          startMs: ackMs,
          endMs: ackMs,
          reqId: rv.reqId,
          reqIds: Object.freeze([rv.reqId]),
          lane: rv.sourceLane,
          stepIndex: null,
          isSubPixelPoint: true,
          label: `D→P ACK ${formatReqLabelV25(rv.reqId)}`,
        }),
      );
    }
  }
  return Object.freeze(segments);
}

function buildOutputTimelineSegments(
  src: WorkbenchPlayableSource,
  viewRangeMs: TimeRange,
  focusedReqId: RequestId | null,
): readonly ScoreTimelineSegmentV25[] {
  const [vStart, vEnd] = viewRangeMs;
  const { bundle } = src;
  const n = bundle.writeTimes.length;
  const fromIdx = v2Query.upperBoundStridedFloat64(bundle.writeTimes, 0, n, 1, 0, vStart - 1e-12);
  const toIdx = v2Query.upperBoundStridedFloat64(bundle.writeTimes, 0, n, 1, 0, vEnd);
  const segments: ScoreTimelineSegmentV25[] = [];
  // Cap dense fleet tick objects if thousands exist, always retaining focused request ticks
  const stride = toIdx - fromIdx > 600 ? Math.ceil((toIdx - fromIdx) / 600) : 1;
  for (let i = fromIdx; i < toIdx; i++) {
    const reqId = bundle.writeRequestIds[i]!;
    if (stride > 1 && reqId !== focusedReqId && (i - fromIdx) % stride !== 0) continue;
    const tMs = bundle.writeTimes[i]!;
    const ord = bundle.writeOrdinals[i]!;
    const flatLane = bundle.writeMeta[i * 3]!;
    const stepIndex = bundle.writeMeta[i * 3 + 1]!;
    segments.push(
      Object.freeze({
        eventId: `out:${i}:R${reqId}:T${ord}`,
        kind: "output-token",
        startMs: tMs,
        endMs: tMs,
        reqId,
        reqIds: Object.freeze([reqId]),
        lane: bundle.lanes[flatLane]?.lane ?? null,
        stepIndex,
        isSubPixelPoint: true,
        label: ord === 1 ? `${formatReqLabelV25(reqId)} 首词` : `${formatReqLabelV25(reqId)} #${ord}`,
      }),
    );
  }
  return Object.freeze(segments);
}

function buildScoreHeadline(params: {
  readonly src: WorkbenchPlayableSource;
  readonly t: number;
  readonly mode: "fleet" | "follow" | "isolatedCompare";
  readonly focusedReqId: RequestId | null;
  readonly activeHandoff: ScoreActiveHandoffV25 | null;
  readonly pdGate: PdGateFact | null;
  readonly rows: readonly ScoreRowV25[];
  readonly activeStepsByLane: ReadonlyMap<string, LaneStepFact>;
  readonly requestPhases: readonly RequestPhaseV2[];
}): { readonly headline: string; readonly headlineReadings: string } {
  const { src, t, mode, focusedReqId, activeHandoff, pdGate, rows, activeStepsByLane, requestPhases } =
    params;
  const followTag = mode === "follow" ? " · 原负载内追踪" : "";

  if (src.topology === "pd") {
    const targetId = activeHandoff?.targetInstanceId ?? pdGate?.selectedTargetLane?.instanceId ?? "D01";
    const targetRow = rows.find((r) => r.instanceId === targetId);
    const seqStr =
      targetRow && targetRow.usedSeqs !== null && targetRow.maxSeqs !== null
        ? `槽 ${targetRow.usedSeqs}/${targetRow.maxSeqs}`
        : "槽 —";
    const kvStr = targetRow?.kv ? `KV ${targetRow.kv.usedBlocks}/${targetRow.kv.totalBlocks}` : "KV —";
    const capGiBps = activeHandoff?.linkCapacityGiBps ?? src.deployment.effectiveConfig.payloadGiBps;
    const actGiBps = activeHandoff?.linkActiveGiBps ?? 0;
    const linkStr = `链路 ${actGiBps}/${capGiBps} GiB/s`;
    const readings = `${seqStr}　${kvStr}　${linkStr}`;

    if (activeHandoff) {
      const rLabel = formatReqLabelV25(activeHandoff.reqId);
      const rPhase = requestPhases[activeHandoff.reqId];
      if (activeHandoff.isPayloadActiveAtClock) {
        return {
          headline: `${rLabel} 正在从 ${activeHandoff.sourceInstanceId} 向 ${targetId} 搬运 ${activeHandoff.payloadTargetBlocks} 块 KV 载荷${followTag}`,
          headlineReadings: readings,
        };
      }
      if (rPhase === "waiting-handoff") {
        const heldEntry = pdGate?.heldRequests.find((h) => h.reqId === activeHandoff.reqId);
        if (heldEntry?.state === "waiting-predecessor" && heldEntry.predecessorReqId !== null) {
          return {
            headline: `${rLabel} 在 ${activeHandoff.sourceInstanceId} 排在 ${formatReqLabelV25(heldEntry.predecessorReqId)} 后等 ${targetId} 交接${followTag}`,
            headlineReadings: readings,
          };
        }
        return {
          headline: `${rLabel} 在 ${activeHandoff.sourceInstanceId} 等 ${targetId} 空出序列槽${followTag}`,
          headlineReadings: readings,
        };
      }
      if (rPhase === "decode-reserved") {
        return {
          headline: `${rLabel} 已完成搬运与 ACK，在 ${targetId} 等待首步解码${followTag}`,
          headlineReadings: readings,
        };
      }
      if (rPhase === "decode") {
        return {
          headline: `${rLabel} 正在 ${targetId} 解码生成输出${followTag}`,
          headlineReadings: readings,
        };
      }
      if (rPhase === "completed") {
        return {
          headline: `${rLabel} 已在 ${targetId} 完成全部输出${followTag}`,
          headlineReadings: readings,
        };
      }
    }

    if (pdGate?.state === "blocked" && pdGate.headReqId !== null && pdGate.sourceLane) {
      return {
        headline: `${formatReqLabelV25(pdGate.headReqId)} 在 ${pdGate.sourceLane.instanceId} 等 ${targetId} 空出序列槽${followTag}`,
        headlineReadings: readings,
      };
    }

    return {
      headline: `P/D 分离运行现场 · 当前时钟 ${(t / 1000).toFixed(3)} s${followTag}`,
      headlineReadings: readings,
    };
  }

  // Mixed mode headline
  const primaryRow = rows.find((r) => r.kind === "mixedInstance");
  const seqStr =
    primaryRow && primaryRow.usedSeqs !== null && primaryRow.maxSeqs !== null
      ? `槽 ${primaryRow.usedSeqs}/${primaryRow.maxSeqs}`
      : "槽 —";
  const kvStr = primaryRow?.kv ? `KV ${primaryRow.kv.usedBlocks}/${primaryRow.kv.totalBlocks}` : "KV —";

  // Check active mixed step for focused request or primary lane
  let targetStep: LaneStepFact | null = null;
  if (focusedReqId !== null) {
    for (const st of activeStepsByLane.values()) {
      if (st.members.some((m) => m.reqId === focusedReqId)) {
        targetStep = st;
        break;
      }
    }
  }
  if (!targetStep) {
    targetStep = [...activeStepsByLane.values()][0] ?? null;
  }

  const budgetStr = targetStep ? `批预算 ${targetStep.scheduledTokens}/${targetStep.tokenBudget}` : "空闲";
  const readings = `${seqStr}　${kvStr}　${budgetStr}`;

  if (targetStep) {
    const decodeMembers = targetStep.members.filter((m) => m.phase === "decode");
    const prefillMembers = targetStep.members.filter((m) => m.phase === "prefill" || m.phase === "rebuild");
    const focusDecode =
      (focusedReqId !== null ? decodeMembers.find((m) => m.reqId === focusedReqId) : undefined) ??
      decodeMembers[0];
    if (focusDecode && prefillMembers.length > 0) {
      const stepSec = ((targetStep.frameEndMs - targetStep.startMs) / 1000).toFixed(3);
      const otherDecodeCount = decodeMembers.length - 1;
      const extraDecodeSuffix = otherDecodeCount > 0 ? `、${otherDecodeCount} 条其他解码` : "";
      return {
        headline: `${formatReqLabelV25(focusDecode.reqId)} 的 ${focusDecode.scheduledPositions} 个 Decode token 与 ${prefillMembers.length} 条预填充${extraDecodeSuffix}共用本步 · ITL ${stepSec} s${followTag}`,
        headlineReadings: readings,
      };
    }
    if (prefillMembers.length > 0) {
      return {
        headline: `${targetStep.lane.instanceId} 正在执行 ${prefillMembers.length} 条预填充（${targetStep.scheduledTokens}/${targetStep.tokenBudget} tok）${followTag}`,
        headlineReadings: readings,
      };
    }
    if (decodeMembers.length > 0) {
      return {
        headline: `${targetStep.lane.instanceId} 正在并发解码 ${decodeMembers.length} 条请求${followTag}`,
        headlineReadings: readings,
      };
    }
  }

  if (focusedReqId !== null) {
    const rLabel = formatReqLabelV25(focusedReqId);
    const rPhase = requestPhases[focusedReqId];
    return {
      headline: `${rLabel} 当前处于 ${rPhase === "completed" ? "已完成" : rPhase === "ingress-waiting" ? "入口排队" : "等待"} 状态${followTag}`,
      headlineReadings: readings,
    };
  }

  return {
    headline: `混部运行现场 · 当前时钟 ${(t / 1000).toFixed(3)} s${followTag}`,
    headlineReadings: readings,
  };
}

/* ==========================================================================
   4. Hot-Path `queryScoreAt` & On-Demand Inspectors (§1.1–§1.3, §6.1)
   ========================================================================== */

function resolveInstanceState(params: {
  readonly role: PoolRole;
  readonly activeSteps: readonly LaneStepFact[];
  readonly kv: ScoreKvBreakdownV25;
  readonly isTransferring: boolean;
}): { readonly state: ScoreInstanceStateV25; readonly label: string } {
  const { activeSteps, kv, isTransferring } = params;
  const computingSteps = activeSteps.filter((st) => st.scheduledTokens > 0);
  if (computingSteps.length > 0) {
    let hasPrefill = false;
    let hasDecode = false;
    for (const st of computingSteps) {
      for (const m of st.members) {
        if (m.phase === "decode") hasDecode = true;
        else hasPrefill = true;
      }
    }
    if (hasPrefill && hasDecode) return { state: "mixed", label: "混批" };
    if (hasDecode) return { state: "decode", label: "解码" };
    return { state: "prefill", label: "预填" };
  }
  if (isTransferring) return { state: "transferring", label: "搬运" };
  if ((kv.heldBlocks ?? 0) > 0) return { state: "holding", label: "押留" };
  return { state: "idle", label: "空闲" };
}

function buildQueueSummariesV25(
  src: WorkbenchPlayableSource,
  t: number,
  queues: readonly ReturnType<typeof v2Query.queryQueuesAtClock>[number][],
  pdGate: PdGateFact | null,
): readonly ScoreQueueSummaryV25[] {
  const summaries: ScoreQueueSummaryV25[] = [];

  if (src.topology === "pd") {
    const ingressQ = queues.find((q) => q.lane.instanceId === "P-INGRESS");
    const ingressIds = ingressQ ? ingressQ.actualWaiting.map((w) => w.reqId) : [];
    // Include P-local waiting (dispatched to P, waiting for P admission) in ingress queue summary if any
    const pLocalIds: number[] = [];
    if (src.pdGateway) {
      const pdByReq = new Map(src.pdReservations.map((r) => [r.reqId, r]));
      for (const d of src.pdGateway.decisions) {
        if (d.phase !== "prefill" || d.timeMs > t) continue;
        const admitMs = pdByReq.get(d.requestId)?.sourceReserveMs ?? Number.POSITIVE_INFINITY;
        if (admitMs > t && !ingressIds.includes(d.requestId)) {
          pLocalIds.push(d.requestId);
        }
      }
    }
    const allIngress = [...ingressIds, ...pLocalIds];
    summaries.push(
      Object.freeze({
        queueId: "queue:ingress",
        kind: "ingress",
        instanceId: null,
        totalCount: allIngress.length,
        headReqId: allIngress[0] ?? null,
        nextReqId: allIngress[1] ?? null,
        remainingCount: Math.max(0, allIngress.length - 2),
        allReqIds: Object.freeze(allIngress),
      }),
    );

    const handoffIds = pdGate?.orderedHeldReqIds ?? [];
    summaries.push(
      Object.freeze({
        queueId: "queue:handoff",
        kind: "handoff",
        instanceId: pdGate?.selectedTargetLane?.instanceId ?? null,
        totalCount: handoffIds.length,
        headReqId: handoffIds[0] ?? null,
        nextReqId: handoffIds[1] ?? null,
        remainingCount: Math.max(0, handoffIds.length - 2),
        allReqIds: Object.freeze([...handoffIds]),
      }),
    );
  } else {
    const allWaiting: number[] = [];
    const seen = new Set<number>();
    for (const q of queues) {
      for (const entry of q.actualWaiting) {
        if (!seen.has(entry.reqId)) {
          seen.add(entry.reqId);
          allWaiting.push(entry.reqId);
        }
      }
    }
    summaries.push(
      Object.freeze({
        queueId: "queue:ingress",
        kind: "ingress",
        instanceId: null,
        totalCount: allWaiting.length,
        headReqId: allWaiting[0] ?? null,
        nextReqId: allWaiting[1] ?? null,
        remainingCount: Math.max(0, allWaiting.length - 2),
        allReqIds: Object.freeze(allWaiting),
      }),
    );
  }

  return Object.freeze(summaries);
}

function computeMetricsSoFarV25(
  src: WorkbenchPlayableSource,
  t: number,
  requestPhases: readonly RequestPhaseV2[],
  focusedPath: ScoreFocusedRequestPathV25 | null,
): ScoreMetricsSoFarV25 {
  const firstArrivalMs = src.requests.reduce(
    (mn, r) => Math.min(mn, r.arrivalMs),
    src.requests.length > 0 ? Number.POSITIVE_INFINITY : 0,
  );
  const emittedTokens = v2Query.upperBoundStridedFloat64(
    src.bundle.writeTimes,
    0,
    src.bundle.writeTimes.length,
    1,
    0,
    t,
  );
  // §2.1: t <= firstArrivalMs => rate is null
  const outputTokPerSec =
    t <= firstArrivalMs || !Number.isFinite(firstArrivalMs)
      ? null
      : emittedTokens / ((t - firstArrivalMs) / 1000);

  let completedCount = 0;
  let inFlightCount = 0;
  for (const ph of requestPhases) {
    if (ph === "completed") completedCount++;
    else if (ph !== "unarrived") inFlightCount++;
  }

  let focusedCurrentItlMs: number | null = null;
  if (focusedPath && focusedPath.outputEvents.length >= 2) {
    focusedCurrentItlMs = focusedPath.outputEvents[focusedPath.outputEvents.length - 1]!.itlMs;
  }

  return Object.freeze({
    clockMs: t,
    outputTokPerSec,
    completedCount,
    inFlightCount,
    totalRequests: src.requests.length,
    focusedTtftMs: focusedPath?.ttftMsSoFar ?? null,
    focusedCurrentItlMs,
  });
}

function buildIngressTimelineSegments(
  src: WorkbenchPlayableSource,
  viewRangeMs: TimeRange,
  subPixelThresholdMs: number,
): readonly ScoreTimelineSegmentV25[] {
  const [vStart, vEnd] = viewRangeMs;
  const out: ScoreTimelineSegmentV25[] = [];
  for (const req of src.requests) {
    for (let i = 0; i < req.spans.length; i++) {
      const sp = req.spans[i]!;
      if (sp.phase !== "ingress-waiting" && sp.phase !== "preempted") continue;
      if (sp.endMs <= vStart || sp.startMs >= vEnd) continue;
      out.push(
        Object.freeze({
          eventId: `ingress:R${req.id}:${i}`,
          kind: "wait",
          startMs: sp.startMs,
          endMs: sp.endMs,
          reqId: req.id,
          reqIds: Object.freeze([req.id]),
          lane: sp.lane,
          stepIndex: null,
          isSubPixelPoint: sp.endMs - sp.startMs < subPixelThresholdMs,
          label: `${formatReqLabelV25(req.id)} 排队`,
        }),
      );
    }
  }
  return Object.freeze(out);
}

/**
 * Hot-path Stage 02 live score snapshot query (§6.1, §1.1–§1.3).
 *
 * Strictly NEVER calls `queryKvBlockGridsAt` (zero 448-slot grid builds per frame).
 * Mutually-exclusive KV block counts come from the per-run/per-lane incremental binary-search index.
 */
export function queryScoreAt(
  src: WorkbenchPlayableSource,
  clockMs: number,
  options: QueryScoreOptionsV25 = {},
): ScoreSnapshotV25 {
  const t = Number.isFinite(clockMs) ? Math.max(0, clockMs) : 0;
  const mode = options.mode ?? "fleet";
  const viewRangeMs: TimeRange = options.viewRangeMs ?? [0, Math.max(1, src.playbackEndMs)];
  const spanMs = Math.max(1e-6, viewRangeMs[1] - viewRangeMs[0]);
  // Default sub-pixel threshold ~ 1.5px / 920px of view range
  const subPixelThresholdMs = options.subPixelThresholdMs ?? (spanMs * 1.5) / 920;

  const { bundle, requests } = src;
  const requestPhases: RequestPhaseV2[] = requests.map((r) =>
    v2Query.resolveRequestPhaseAtClock(bundle, r, t),
  );

  // Active steps per lane via O(log S) binary search
  const activeFlatSteps: (number | null)[] = bundle.lanes.map((ld) =>
    v2Query.findActiveFlatStepAt(bundle, ld, t),
  );
  const activeStepsByLane = new Map<string, LaneStepFact>();
  for (let li = 0; li < bundle.lanes.length; li++) {
    const flatIdx = activeFlatSteps[li]!;
    if (flatIdx !== null) {
      const ld = bundle.lanes[li]!;
      activeStepsByLane.set(laneKeyString(ld.lane), v2Query.decodeLaneStepFact(src, ld, flatIdx));
    }
  }

  // Resources, incremental KV counts (ZERO queryKvBlockGridsAt!), queues & P/D gate
  const resources = v2Query.queryLaneResourcesAt(src, t);
  const laneKvCounts = queryLaneKvStateCountsAt(src, t, resources);
  const queuesV2 = v2Query.queryQueuesAtClock(src, t, activeFlatSteps, activeStepsByLane, requestPhases);

  // Resolve focused request ID (in 1 Req mode without explicit selection, pick earliest sent request per §1.3)
  let focusedReqId: RequestId | null =
    options.focusedReqId !== undefined && options.focusedReqId !== null
      ? options.focusedReqId >= 0 && options.focusedReqId < requests.length
        ? options.focusedReqId
        : null
      : null;
  if (focusedReqId === null && (mode === "follow" || mode === "isolatedCompare") && requests.length > 0) {
    let earliest = requests[0]!;
    for (const r of requests) {
      if (r.arrivalMs < earliest.arrivalMs || (r.arrivalMs === earliest.arrivalMs && r.id < earliest.id)) {
        earliest = r;
      }
    }
    focusedReqId = earliest.id;
  }

  const obsIntent: ObservationIntent = Object.freeze({
    scope: options.focusedLane
      ? "lane"
      : options.focusedInstanceId
        ? "host"
        : focusedReqId !== null
          ? "request"
          : "global",
    reqId: focusedReqId,
    instanceId: options.focusedInstanceId ?? null,
    lane: options.focusedLane ?? null,
  });

  const { pdGate, activeTransfer } = v2Query.queryPdGateAndTransferAt(src, t, resources, obsIntent);
  const activeHandoff = buildActiveHandoffV25(src, t, pdGate, activeTransfer, focusedReqId);

  const focusedReq = focusedReqId !== null ? (requests[focusedReqId] ?? null) : null;
  const focusedRequestPath = focusedReq
    ? buildFocusedRequestPathV25(src, focusedReq, t, pdGate, activeStepsByLane, mode)
    : null;

  // Isolated single-request baseline path (same ms/px comparison when available)
  let isolatedBaselinePath: ScoreFocusedRequestPathV25 | null = null;
  if (mode === "isolatedCompare" && options.isolatedBaselineSource && focusedReq) {
    const isoSrc = options.isolatedBaselineSource;
    const isoReq = isoSrc.requests[0] ?? null;
    if (isoReq) {
      const relElapsed = Math.max(0, t - focusedReq.arrivalMs);
      const isoClock = isoReq.arrivalMs + relElapsed;
      isolatedBaselinePath = buildFocusedRequestPathV25(
        isoSrc,
        isoReq,
        isoClock,
        null,
        new Map(),
        "isolatedCompare",
      );
    }
  }

  // Group lanes by instanceId preserving canonical pool ordering (P01..Pm, D01..Dn or A01..An)
  const lanesByInstance = new Map<InstanceId, LaneIndexDescriptor[]>();
  const instanceOrder: InstanceId[] = [];
  for (const ld of bundle.lanes) {
    let list = lanesByInstance.get(ld.lane.instanceId);
    if (!list) {
      list = [];
      lanesByInstance.set(ld.lane.instanceId, list);
      instanceOrder.push(ld.lane.instanceId);
    }
    list.push(ld);
  }

  // Separate traversedInstances (for 1 Req follow row selection) from currentlyOwningInstances
  // and reservedTargetInstances (so future decode targets NEVER light up before `t >= targetReserveMs`, P1-07)
  const traversedInstances = new Set<InstanceId>();
  const currentlyOwningInstances = new Set<InstanceId>();
  const reservedTargetInstances = new Set<InstanceId>();

  if (focusedReq) {
    if (focusedReq.assignedInstanceId) traversedInstances.add(focusedReq.assignedInstanceId);
    if (focusedReq.decodeInstanceId) traversedInstances.add(focusedReq.decodeInstanceId);
    for (const sp of focusedReq.spans) {
      if (sp.lane) traversedInstances.add(sp.lane.instanceId);
      if (sp.phase !== "unarrived" && sp.lane && sp.startMs <= t && t < sp.endMs) {
        currentlyOwningInstances.add(sp.lane.instanceId);
      }
    }
    if (src.topology === "pd") {
      const rv = src.pdReservations.find((r) => r.reqId === focusedReq.id);
      if (rv) {
        traversedInstances.add(rv.sourceLane.instanceId);
        if (rv.targetLane) traversedInstances.add(rv.targetLane.instanceId);

        // Source P owns focused request from sourceReserveMs (or prefill dispatch at arrival) until sourceKvReleaseMs
        const pDecisionMs =
          src.pdGateway?.decisions.find((d) => d.phase === "prefill" && d.requestId === focusedReq.id)
            ?.timeMs ?? rv.sourceReserveMs;
        const pOwnStart = Math.min(rv.sourceReserveMs, pDecisionMs);
        if (t >= pOwnStart && t < rv.sourceKvReleaseMs) {
          currentlyOwningInstances.add(rv.sourceLane.instanceId);
        }

        // Target D is ONLY owned/reserved once `t >= targetReserveMs` (never lit prematurely at 13669ms or 68ms!)
        if (rv.targetLane && rv.targetReserveMs !== null && t >= rv.targetReserveMs) {
          const dEnd = rv.decodeEndMs ?? focusedReq.endMs;
          if (t < dEnd || t <= focusedReq.endMs) {
            reservedTargetInstances.add(rv.targetLane.instanceId);
          }
        }
      }
    } else if (focusedReq.assignedInstanceId && t >= focusedReq.arrivalMs && t <= focusedReq.endMs) {
      currentlyOwningInstances.add(focusedReq.assignedInstanceId);
    }
  }

  const activeTransferInstances = new Set<InstanceId>();
  if (src.topology === "pd") {
    for (const rv of src.pdReservations) {
      const ps = rv.payloadStartMs ?? rv.transferStartMs;
      const pe = rv.payloadEndMs ?? rv.transferEndMs;
      if (ps !== null && pe !== null && ps <= t && t < pe) {
        activeTransferInstances.add(rv.sourceLane.instanceId);
        if (rv.targetLane) activeTransferInstances.add(rv.targetLane.instanceId);
      }
    }
  }

  const buildInstanceRow = (instanceId: InstanceId): ScoreRowV25 => {
    const instLanes = lanesByInstance.get(instanceId)!;
    const role = instLanes[0]!.role;
    const kv = aggregateInstanceKvBreakdown(instLanes, laneKvCounts, options.focusedLane ?? null);
    let usedSeqs = 0;
    let maxSeqs = 0;
    let heldSeqs = 0;
    let usedStateSlots = 0;
    let totalStateSlots = 0;
    let hasStateSlots = false;
    const instSteps: LaneStepFact[] = [];
    for (const ld of instLanes) {
      const r = resources[ld.flatLaneIndex]!;
      usedSeqs += r.usedSeqs;
      maxSeqs += r.maxSeqs;
      heldSeqs += r.heldSeqs;
      if (r.totalStateSlots !== null) {
        hasStateSlots = true;
        usedStateSlots += r.usedStateSlots ?? 0;
        totalStateSlots += r.totalStateSlots;
      }
      const st = activeStepsByLane.get(laneKeyString(ld.lane));
      if (st) instSteps.push(st);
    }
    const { state, label: stateLabel } = resolveInstanceState({
      role,
      activeSteps: instSteps,
      kv,
      isTransferring: activeTransferInstances.has(instanceId),
    });
    const isFocusedRow =
      options.focusedInstanceId === instanceId ||
      options.focusedLane?.instanceId === instanceId ||
      currentlyOwningInstances.has(instanceId) ||
      reservedTargetInstances.has(instanceId);

    return Object.freeze({
      rowId: `inst:${instanceId}`,
      kind: role === "prefill" ? "prefillInstance" : role === "decode" ? "decodeInstance" : "mixedInstance",
      label: instanceId,
      instanceId,
      pool: role,
      hardwareAddressLabel: formatInstanceHardwareLabel(src, instanceId, options.selectedRank ?? null),
      state,
      stateLabel,
      usedSeqs,
      maxSeqs,
      heldSeqs,
      usedStateSlots: hasStateSlots ? usedStateSlots : null,
      totalStateSlots: hasStateSlots ? totalStateSlots : null,
      kv,
      isFocusedRow,
      isCompressedSummary: false,
      segments: buildInstanceTimelineSegments(src, instLanes, viewRangeMs, subPixelThresholdMs),
    });
  };

  const prefillIds = instanceOrder.filter((id) => lanesByInstance.get(id)![0]!.role === "prefill");
  const decodeIds = instanceOrder.filter((id) => lanesByInstance.get(id)![0]!.role === "decode");
  const mixedIds = instanceOrder.filter((id) => lanesByInstance.get(id)![0]!.role === "mixed");

  const filterForMode = (ids: readonly InstanceId[]): readonly InstanceId[] => {
    if ((mode === "follow" || mode === "isolatedCompare") && traversedInstances.size > 0) {
      const filtered = ids.filter((id) => traversedInstances.has(id));
      return filtered.length > 0 ? filtered.slice(0, 3) : ids.slice(0, 1);
    }
    return ids;
  };

  const rows: ScoreRowV25[] = [];
  // 1. Ingress queue row
  rows.push(
    Object.freeze({
      rowId: "row:ingress",
      kind: "ingressQueue",
      label: "入口队列",
      instanceId: null,
      pool: null,
      hardwareAddressLabel: null,
      state: null,
      stateLabel: null,
      usedSeqs: null,
      maxSeqs: null,
      heldSeqs: null,
      usedStateSlots: null,
      totalStateSlots: null,
      kv: null,
      isFocusedRow: false,
      isCompressedSummary: false,
      segments: buildIngressTimelineSegments(src, viewRangeMs, subPixelThresholdMs),
    }),
  );

  // 2. Machine rows + handoff row (P/D vs Mixed)
  if (src.topology === "pd") {
    for (const pid of filterForMode(prefillIds)) rows.push(buildInstanceRow(pid));
    rows.push(
      Object.freeze({
        rowId: "row:handoff",
        kind: "handoff",
        label: "P/D 交接",
        instanceId: null,
        pool: null,
        hardwareAddressLabel: null,
        state: activeHandoff?.isPayloadActiveAtClock ? "transferring" : "idle",
        stateLabel: activeHandoff?.isPayloadActiveAtClock ? "搬运" : "空闲",
        usedSeqs: null,
        maxSeqs: null,
        heldSeqs: null,
        usedStateSlots: null,
        totalStateSlots: null,
        kv: null,
        isFocusedRow: focusedReqId !== null,
        isCompressedSummary: false,
        segments: buildHandoffTimelineSegments(src, viewRangeMs, subPixelThresholdMs, t),
      }),
    );
    for (const did of filterForMode(decodeIds)) rows.push(buildInstanceRow(did));
  } else {
    for (const mid of filterForMode(mixedIds)) rows.push(buildInstanceRow(mid));
  }

  // 3. Output stream row
  rows.push(
    Object.freeze({
      rowId: "row:output",
      kind: "outputStream",
      label: "输出流",
      instanceId: null,
      pool: null,
      hardwareAddressLabel: null,
      state: null,
      stateLabel: null,
      usedSeqs: null,
      maxSeqs: null,
      heldSeqs: null,
      usedStateSlots: null,
      totalStateSlots: null,
      kv: null,
      isFocusedRow: false,
      isCompressedSummary: false,
      segments: buildOutputTimelineSegments(src, viewRangeMs, focusedReqId),
    }),
  );

  // 4. Request ruler row
  rows.push(
    Object.freeze({
      rowId: "row:ruler",
      kind: "requestRuler",
      label: focusedRequestPath ? `${focusedRequestPath.label} 请求尺` : "请求耗时尺",
      instanceId: null,
      pool: null,
      hardwareAddressLabel: null,
      state: null,
      stateLabel: null,
      usedSeqs: null,
      maxSeqs: null,
      heldSeqs: null,
      usedStateSlots: null,
      totalStateSlots: null,
      kv: null,
      isFocusedRow: focusedRequestPath !== null,
      isCompressedSummary: false,
      segments: Object.freeze([]),
    }),
  );

  const queues = buildQueueSummariesV25(src, t, queuesV2, pdGate);
  const { headline, headlineReadings } = buildScoreHeadline({
    src,
    t,
    mode,
    focusedReqId,
    activeHandoff,
    pdGate,
    rows,
    activeStepsByLane,
    requestPhases,
  });

  // Active slot leases at clock t (half-open [startMs, endMs))
  const activeSlotLeases = src.slotLeases
    .filter((lease) => lease.startMs <= t && t < lease.endMs)
    .sort(
      (a, b) =>
        a.lane.instanceId.localeCompare(b.lane.instanceId) ||
        a.lane.laneIndex - b.lane.laneIndex ||
        a.slotIndex - b.slotIndex,
    );

  const metricsSoFar = computeMetricsSoFarV25(src, t, requestPhases, focusedRequestPath);

  return Object.freeze({
    runId: src.identity.runId,
    pointId: options.pointId ?? `point:${src.identity.runId}`,
    clockMs: t,
    viewRangeMs,
    headline,
    headlineReadings,
    rows: Object.freeze(rows),
    queues,
    focusedRequestPath,
    isolatedBaselinePath,
    activeHandoff,
    slotLeases: Object.freeze(activeSlotLeases),
    metricsSoFar,
    layerLensTarget: options.layerLensTarget ?? null,
  });
}

/* ==========================================================================
   5. On-Demand Step/Layer Lens, Physical Block Drawer & S4 A/B Divergence
   ========================================================================== */

export function inspectStepBatchComposition(
  src: WorkbenchPlayableSource,
  lane: LaneKey,
  stepIndex: number,
): StepBatchCompositionV25 | null {
  const ld = src.bundle.lanes.find(
    (l) => l.lane.instanceId === lane.instanceId && l.lane.laneIndex === lane.laneIndex,
  );
  if (!ld || ld.stepCount === 0) return null;

  // Binary search stepIndex inside lane's steps (stepMeta stride 5, field 0 = stepIndex)
  let lo = 0;
  let hi = ld.stepCount - 1;
  let foundFlat = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const flatIdx = ld.stepOffset + mid;
    const si = src.bundle.stepMeta[flatIdx * 5]!;
    if (si === stepIndex) {
      foundFlat = flatIdx;
      break;
    }
    if (si < stepIndex) lo = mid + 1;
    else hi = mid - 1;
  }
  if (foundFlat < 0) return null;

  const fact = v2Query.decodeLaneStepFact(src, ld, foundFlat);
  let decodeCount = 0;
  let prefillCount = 0;
  let rebuildCount = 0;
  let decodeTokens = 0;
  let prefillTokens = 0;
  let rebuildTokens = 0;

  const members = fact.members.map((m) => {
    if (m.phase === "decode") {
      decodeCount++;
      decodeTokens += m.scheduledPositions;
    } else if (m.phase === "prefill") {
      prefillCount++;
      prefillTokens += m.scheduledPositions;
    } else {
      rebuildCount++;
      rebuildTokens += m.scheduledPositions;
    }
    return Object.freeze({
      reqId: m.reqId,
      label: formatReqLabelV25(m.reqId),
      phase: m.phase,
      scheduledPositions: m.scheduledPositions,
      prefixBefore: m.prefixBefore,
      processedAfter: m.processedAfter,
      blocksDuring: m.blocksDuring,
    });
  });

  const parts: string[] = [];
  if (decodeCount > 0) {
    const dLabels = members.filter((m) => m.phase === "decode").map((m) => m.label);
    const head = dLabels.length <= 2 ? dLabels.join("、") : `${dLabels[0]}..${dLabels[dLabels.length - 1]}`;
    parts.push(`${head} Decode ×${decodeTokens}`);
  }
  if (prefillCount > 0) {
    const pLabels = members.filter((m) => m.phase === "prefill").map((m) => m.label);
    const head = pLabels.length <= 2 ? pLabels.join("、") : `${pLabels[0]}..${pLabels[pLabels.length - 1]}`;
    parts.push(`${head} Prefill ×${prefillTokens}`);
  }
  if (rebuildCount > 0) {
    parts.push(`Rebuild ×${rebuildTokens}`);
  }
  const summaryText = `${parts.join(" + ")} = ${fact.scheduledTokens}/${fact.tokenBudget}`;

  return Object.freeze({
    lane: fact.lane,
    stepIndex: fact.stepIndex,
    startMs: fact.startMs,
    computeEndMs: fact.computeEndMs,
    frameEndMs: fact.frameEndMs,
    scheduledTokens: fact.scheduledTokens,
    tokenBudget: fact.tokenBudget,
    decodeCount,
    prefillCount,
    rebuildCount,
    decodeTokens,
    prefillTokens,
    rebuildTokens,
    members: Object.freeze(members),
    summaryText,
  });
}

/** Find the longest/first compute step overlapping a request's ITL interval `[u[k], u[k+1])`. */
export function findStepForItlInterval(
  src: WorkbenchPlayableSource,
  reqId: RequestId,
  intervalIndex: number,
): StepBatchCompositionV25 | null {
  const req = src.requests[reqId];
  if (!req || intervalIndex < 0 || intervalIndex + 1 >= req.writeTimestampsMs.length) return null;
  const intStart = req.writeTimestampsMs[intervalIndex]!;
  const intEnd = req.writeTimestampsMs[intervalIndex + 1]!;
  const mid = (intStart + intEnd) / 2;

  for (const ld of src.bundle.lanes) {
    const flatIdx = v2Query.findActiveFlatStepAt(src.bundle, ld, mid);
    if (flatIdx === null) continue;
    const fact = v2Query.decodeLaneStepFact(src, ld, flatIdx);
    if (fact.members.some((m) => m.reqId === reqId)) {
      return inspectStepBatchComposition(src, ld.lane, fact.stepIndex);
    }
  }
  return null;
}

/** On-demand compilation of a selected step's layer/operator chain for `InPlaceLayerLens`. */
export function inspectStepLayerLens(
  src: WorkbenchPlayableSource,
  lane: LaneKey,
  stepIndex: number,
  layerIndex?: number | null,
): StepLayerLensDetailV25 | null {
  const batch = inspectStepBatchComposition(src, lane, stepIndex);
  if (!batch) return null;
  const clock = src.resolveCompiledClock(lane, stepIndex);
  let selectedLayer: CompiledLayerSlice | null = null;
  if (clock && clock.layers.length > 0) {
    if (layerIndex !== null && layerIndex !== undefined) {
      selectedLayer = clock.layers.find((l) => l.layerIndex === layerIndex) ?? null;
    }
    if (!selectedLayer) {
      // Default to a representative MoE layer (e.g. L33 when available) or middle layer
      selectedLayer =
        clock.layers.find((l) => l.layerIndex === 33) ??
        clock.layers.find((l) => l.mlpKind === "moe") ??
        clock.layers[Math.floor(clock.layers.length / 2)] ??
        clock.layers[0]!;
    }
  }
  return Object.freeze({
    lane,
    stepIndex,
    batch,
    clock,
    selectedLayer,
    operations: selectedLayer ? selectedLayer.operations : Object.freeze([]),
  });
}

/**
 * Explicit on-demand physical KV block address lookup (§6.1).
 * ONLY call when the user clicks "查看物理块区间" in `ScoreDetailPopover`.
 */
export function queryPhysicalBlockDetailsAt(
  src: WorkbenchPlayableSource,
  clockMs: number,
  instanceId?: InstanceId | null,
): readonly LaneKvBlockGridSnapshot[] {
  const t = Number.isFinite(clockMs) ? Math.max(0, clockMs) : 0;
  const phases = src.requests.map((r) => v2Query.resolveRequestPhaseAtClock(src.bundle, r, t));
  const grids = v2Query.queryKvBlockGridsAt(src, t, phases);
  if (!instanceId) return grids;
  return Object.freeze(grids.filter((g) => g.instanceId === instanceId));
}

/**
 * Locate the first gateway routing divergence between A (e.g. Round-Robin Proxy)
 * and B (e.g. KV-Aware Teaching Model) ordered by decision time & ordinal (§7.1 S4).
 */
export function findFirstGatewayRoutingDivergence(
  sourceA: WorkbenchPlayableSource,
  sourceB: WorkbenchPlayableSource,
): GatewayRoutingDivergenceV25 | null {
  const decPrefillA = (sourceA.pdGateway?.decisions ?? [])
    .filter((d) => d.phase === "prefill")
    .slice()
    .sort((x, y) => x.timeMs - y.timeMs || x.ordinal - y.ordinal || x.requestId - y.requestId);
  const decPrefillBByReq = new Map(
    (sourceB.pdGateway?.decisions ?? []).filter((d) => d.phase === "prefill").map((d) => [d.requestId, d]),
  );

  const decDecodeAByReq = new Map(
    (sourceA.pdGateway?.decisions ?? []).filter((d) => d.phase === "decode").map((d) => [d.requestId, d]),
  );
  const decDecodeBByReq = new Map(
    (sourceB.pdGateway?.decisions ?? []).filter((d) => d.phase === "decode").map((d) => [d.requestId, d]),
  );

  for (const a of decPrefillA) {
    const b = decPrefillBByReq.get(a.requestId);
    if (!b) continue;
    if (a.selectedInstanceId !== b.selectedInstanceId) {
      const dA = decDecodeAByReq.get(a.requestId) ?? null;
      const dB = decDecodeBByReq.get(a.requestId) ?? null;
      const rvA = sourceA.pdReservations.find((r) => r.reqId === a.requestId);
      const rvB = sourceB.pdReservations.find((r) => r.reqId === a.requestId);
      const decodeInstanceA = dA?.selectedInstanceId ?? rvA?.targetLane?.instanceId ?? null;
      const decodeInstanceB = dB?.selectedInstanceId ?? rvB?.targetLane?.instanceId ?? null;
      const decodeDecisionTimeMsA = dA?.timeMs ?? rvA?.prefillEndMs ?? null;
      const decodeDecisionTimeMsB = dB?.timeMs ?? rvB?.prefillEndMs ?? null;

      const decodeDivergence: GatewayDecodeDivergenceV25 | null =
        decodeInstanceA !== null &&
        decodeInstanceB !== null &&
        decodeInstanceA !== decodeInstanceB &&
        decodeDecisionTimeMsA !== null &&
        decodeDecisionTimeMsB !== null
          ? Object.freeze({
              timeMs: Math.min(decodeDecisionTimeMsA, decodeDecisionTimeMsB),
              timeMsA: decodeDecisionTimeMsA,
              timeMsB: decodeDecisionTimeMsB,
              reqId: a.requestId,
              reqLabel: formatReqLabelV25(a.requestId),
              decodeInstanceA,
              decodeInstanceB,
            })
          : null;

      return Object.freeze({
        timeMs: a.timeMs,
        ordinal: a.ordinal,
        reqId: a.requestId,
        reqLabel: formatReqLabelV25(a.requestId),
        prefillInstanceA: a.selectedInstanceId,
        prefillInstanceB: b.selectedInstanceId,
        decodeInstanceA,
        decodeInstanceB,
        prefillDecisionTimeMsA: a.timeMs,
        prefillDecisionTimeMsB: b.timeMs,
        decodeDecisionTimeMsA,
        decodeDecisionTimeMsB,
        decodeDivergence,
      });
    }
  }
  return null;
}
