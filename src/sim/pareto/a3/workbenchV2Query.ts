import { mlaSlotBytes } from "../../modelspec/analyze";
import { kvDtypeBytes } from "../../modelspec/precisions";
import { getPerRankKvHeadLayout } from "../../modelspec/rankProjections";
import { classifyWaitingQueuePriority, type MixedPreemptionEvent, projectWaitingQueueOrder } from "./events";
import { causalPairs } from "./operatorClock";
import {
  type PdGatewayBlockReason,
  type PdHandoffWaitKind,
  type PdHandoffWaitSpan,
  scorePdGatewayCandidate,
} from "./pdEvents";
import {
  type CompiledStepClock,
  emptyStepFamilyTotals,
  locateStepOperationAt,
  STEP_OP_FAMILIES,
  type StepOpFamily,
} from "./stepLayerClock";
import type { WorkbenchDeploymentReport, WorkbenchSimulationRun } from "./trace/types";
import {
  type ActivityWindow,
  type BatchMemberFact,
  type EvidenceKind,
  type FocusReason,
  type KvBlockAllocationRecord,
  type KvBlockState,
  type LaneIndexDescriptor,
  type LaneKey,
  type LaneKvBlockGridSnapshot,
  type LaneResourceSnapshot,
  type LaneStepFact,
  type ObservationIntent,
  type OperationDetail,
  PD_REASON_MASK,
  type PdActiveTransferAtClock,
  type PdBlockReason,
  type PdDecodeInstanceGateAtClock,
  type PdGateFact,
  type PdGateState,
  type PdGatewayCandidate,
  type PdGatewayDecision,
  type PdGatewaySnapshotAtClock,
  type PdGatewayTrace,
  type PdHeldRequestGateFact,
  type PdIdleCorridorPair,
  type PdLaneEvidence,
  type PdPeakHeldFrame,
  type PdReservationFact,
  type PdShowcaseAnchors,
  type PdShowcaseFrame,
  type PdTransferPhase,
  type PdTransferRecord,
  type PdTransferShowcaseFrame,
  type PlaybackIndexBundle,
  type PlaybackQuery,
  type QueueAtClock,
  type RequestKvBlockSpan,
  type RequestLifecycleV2,
  type RequestPhaseV2,
  type ResolvedObservation,
  type RunIdentity,
  type SlotLease,
  type StagePopulationV2,
  type StageSnapshotV2,
  type TensorWorkloadFact,
  type TensorWorkloadRequestSlice,
  type TokenWriteEvent,
  type WaitingEntry,
  type WorkbenchPreemptionRecord,
  type WorkbenchRunSummary,
} from "./workbenchContracts";
import {
  ADMISSION_KINDS,
  buildPdTransferIdMap,
  COMPUTE_PHASES,
  getOrBuildWorkbenchV2Ledger,
  laneKeyString,
  REQUEST_PHASES_V2,
  type WorkbenchV2Ledger,
} from "./workbenchV2Ledger";

export interface WorkbenchPlayableSource {
  readonly identity: RunIdentity;
  readonly deployment: WorkbenchDeploymentReport;
  readonly topology: "mixed" | "pd";
  readonly elapsedMs: number;
  readonly playbackEndMs: number;
  readonly makespanDurationMs: number;
  readonly requests: readonly RequestLifecycleV2[];
  readonly requestAssignedFlatLane: readonly number[];
  readonly requestEnqueueMs: readonly number[];
  readonly preemptions: readonly WorkbenchPreemptionRecord[];
  readonly pdReservations: readonly PdReservationFact[];
  readonly slotLeases: readonly SlotLease[];
  readonly bundle: PlaybackIndexBundle;
  readonly kvBlockAllocations: readonly KvBlockAllocationRecord[];
  readonly pdGateway: PdGatewayTrace | null;
  resolveCompiledClock(lane: LaneKey, stepIndex: number): CompiledStepClock | null;
}

export function createPlayableSourceFromLedger(ledger: WorkbenchV2Ledger): WorkbenchPlayableSource {
  const playbackEndMs =
    ledger.run.playbackEndMs ??
    ledger.requests.reduce((mx, r) => Math.max(mx, r.endMs), ledger.run.metrics.elapsedMs);
  const firstArrivalMs =
    ledger.run.firstArrivalMs ??
    ledger.requests.reduce((mn, r) => Math.min(mn, r.arrivalMs), ledger.requests.length > 0 ? Infinity : 0);
  const makespanDurationMs =
    ledger.run.makespanDurationMs ??
    Math.max(0, playbackEndMs - (Number.isFinite(firstArrivalMs) ? firstArrivalMs : 0));
  return {
    identity: ledger.identity,
    deployment: ledger.run.deployment,
    topology: ledger.run.topology,
    elapsedMs: playbackEndMs,
    playbackEndMs,
    makespanDurationMs,
    requests: ledger.requests,
    requestAssignedFlatLane: ledger.requestAssignedFlatLane,
    requestEnqueueMs: ledger.requestEnqueueMs,
    preemptions: ledger.preemptions,
    pdReservations: ledger.pdReservations,
    slotLeases: ledger.slotLeases,
    bundle: ledger.bundle,
    kvBlockAllocations: ledger.kvBlockAllocations,
    pdGateway: ledger.pdGateway,
    resolveCompiledClock: (lane, stepIndex) => ledger.compileLaneStepClock(lane, stepIndex),
  };
}

export function createPlayableSourceFromSummary(
  summary: WorkbenchRunSummary,
  bundle: PlaybackIndexBundle,
  resolveCompiledClock?: (lane: LaneKey, stepIndex: number) => CompiledStepClock | null,
): WorkbenchPlayableSource {
  const initMap = new Map<string, CompiledStepClock>();
  for (const item of summary.initialCompiledClocks) {
    initMap.set(`${laneKeyString(item.lane)}@${item.stepIndex}`, item.clock);
  }
  const playbackEndMs =
    summary.playbackEndMs ??
    summary.requests.reduce((mx, r) => Math.max(mx, r.endMs), summary.metrics.elapsedMs);
  const firstArrivalMs =
    summary.firstArrivalMs ??
    summary.requests.reduce((mn, r) => Math.min(mn, r.arrivalMs), summary.requests.length > 0 ? Infinity : 0);
  const makespanDurationMs =
    summary.makespanDurationMs ??
    Math.max(0, playbackEndMs - (Number.isFinite(firstArrivalMs) ? firstArrivalMs : 0));
  return {
    identity: summary.identity,
    deployment: summary.deployment,
    topology: summary.topology,
    elapsedMs: playbackEndMs,
    playbackEndMs,
    makespanDurationMs,
    requests: summary.requests,
    requestAssignedFlatLane: summary.requestAssignedFlatLane,
    requestEnqueueMs: summary.requestEnqueueMs,
    preemptions: summary.preemptions,
    pdReservations: summary.pdReservations,
    slotLeases: summary.slotLeases,
    bundle,
    kvBlockAllocations: summary.kvBlockAllocations ?? Object.freeze([]),
    pdGateway: summary.pdGateway ?? null,
    resolveCompiledClock: (lane, stepIndex) =>
      resolveCompiledClock?.(lane, stepIndex) ?? initMap.get(`${laneKeyString(lane)}@${stepIndex}`) ?? null,
  };
}

/** Count of items in `[offset .. offset + count - 1]` with `arr[idx * stride + field] <= target`. */
export function upperBoundStridedFloat64(
  arr: Float64Array,
  offset: number,
  count: number,
  stride: number,
  field: number,
  target: number,
): number {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[(offset + mid) * stride + field]! <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** First relative index in `[0 .. count)` where `arr[(offset + idx) * stride + field] > target`. */
function lowerBoundGreaterStridedFloat64(
  arr: Float64Array,
  offset: number,
  count: number,
  stride: number,
  field: number,
  target: number,
): number {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[(offset + mid) * stride + field]! > target) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

export function findActiveFlatStepAt(
  bundle: PlaybackIndexBundle,
  laneDesc: LaneIndexDescriptor,
  t: number,
): number | null {
  if (laneDesc.stepCount === 0) return null;
  const rel = lowerBoundGreaterStridedFloat64(
    bundle.stepTimes,
    laneDesc.stepOffset,
    laneDesc.stepCount,
    4,
    2, // frameEndMs > t
    t,
  );
  if (rel >= laneDesc.stepCount) return null;
  const flatIdx = laneDesc.stepOffset + rel;
  const startMs = bundle.stepTimes[flatIdx * 4]!;
  return startMs <= t ? flatIdx : null;
}

export function decodeLaneStepFact(
  src: WorkbenchPlayableSource,
  laneDesc: LaneIndexDescriptor,
  flatStepIdx: number,
): LaneStepFact {
  const { bundle } = src;
  const tb = flatStepIdx * 4;
  const startMs = bundle.stepTimes[tb]!;
  const computeEndMs = bundle.stepTimes[tb + 1]!;
  const frameEndMs = bundle.stepTimes[tb + 2]!;
  const cutoffMs = bundle.stepTimes[tb + 3]!;

  const ob = flatStepIdx * 4;
  const memberStart = bundle.stepOffsets[ob]!;
  const memberCount = bundle.stepOffsets[ob + 1]!;
  const waitingStart = bundle.stepOffsets[ob + 2]!;
  const waitingCount = bundle.stepOffsets[ob + 3]!;

  const mb = flatStepIdx * 5;
  const stepIndex = bundle.stepMeta[mb]!;
  const scheduledTokens = bundle.stepMeta[mb + 1]!;
  const tokenBudget = bundle.stepMeta[mb + 2]!;
  const rawPinned = bundle.stepMeta[mb + 3]!;
  const isCriticalLane = bundle.stepMeta[mb + 4] === 1;

  const members: BatchMemberFact[] = new Array(memberCount);
  for (let i = 0; i < memberCount; i++) {
    const base = (memberStart + i) * 10;
    const rawOrd = bundle.stepMemberInts[base + 6]!;
    const packedTail = bundle.stepMemberInts[base + 9]!;
    members[i] = Object.freeze({
      reqId: bundle.stepMemberInts[base]!,
      phase: COMPUTE_PHASES[bundle.stepMemberInts[base + 1]!] ?? "prefill",
      prefixBefore: bundle.stepMemberInts[base + 2]!,
      scheduledPositions: bundle.stepMemberInts[base + 3]!,
      processedAfter: bundle.stepMemberInts[base + 4]!,
      emittedBefore: bundle.stepMemberInts[base + 5]!,
      outputOrdinal: rawOrd >= 0 ? rawOrd : null,
      blocksBefore: bundle.stepMemberInts[base + 7]!,
      blocksDuring: bundle.stepMemberInts[base + 8]!,
      freedBlocksAtEnd: packedTail >>> 2,
      admissionKind: ADMISSION_KINDS[packedTail & 3] ?? "new",
    });
  }

  const waitingIdsAtDecision: number[] = [];
  for (let i = 0; i < waitingCount; i++) {
    const wid = bundle.stepWaitingIds[waitingStart + i]!;
    const enqMs = src.requestEnqueueMs[wid] ?? 0;
    if (src.topology === "pd" || enqMs <= cutoffMs + 1e-9) {
      waitingIdsAtDecision.push(wid);
    }
  }

  const preemptions: MixedPreemptionEvent[] = src.preemptions
    .filter((p) => p.flatLaneIndex === laneDesc.flatLaneIndex && p.stepIndex === stepIndex)
    .map((p) => p.event);

  const hasCompute = scheduledTokens > 0 && computeEndMs > startMs;

  return Object.freeze({
    lane: laneDesc.lane,
    stepIndex,
    startMs,
    computeEndMs,
    frameEndMs,
    scheduledTokens,
    tokenBudget,
    members: Object.freeze(members),
    waitingIdsAtDecision: Object.freeze(waitingIdsAtDecision),
    pinnedHeadId: rawPinned >= 0 ? rawPinned : null,
    preemptions: Object.freeze(preemptions),
    compiledClockId: hasCompute
      ? `${laneDesc.lane.instanceId}:L${laneDesc.lane.laneIndex}:S${stepIndex}`
      : null,
    isCriticalLane,
  });
}

export function resolveRequestPhaseAtClock(
  bundle: PlaybackIndexBundle,
  req: RequestLifecycleV2,
  t: number,
): RequestPhaseV2 {
  if (t < req.arrivalMs) return "unarrived";
  if (t >= req.endMs) return "completed";
  const spanStart = bundle.requestEventOffsets[req.id * 2]!;
  const spanCount = bundle.requestEventOffsets[req.id * 2 + 1]!;
  const rel = lowerBoundGreaterStridedFloat64(
    bundle.requestEventTimes,
    spanStart,
    spanCount,
    2,
    1, // endMs > t
    t,
  );
  if (rel < spanCount) {
    const flatSpan = spanStart + rel;
    if (bundle.requestEventTimes[flatSpan * 2]! <= t) {
      const code = bundle.requestEventMeta[flatSpan * 3]! & 0xff;
      return REQUEST_PHASES_V2[code] ?? "ingress-waiting";
    }
  }
  return "ingress-waiting";
}

export function queryLaneResourcesAt(
  src: WorkbenchPlayableSource,
  t: number,
): readonly LaneResourceSnapshot[] {
  const { bundle, slotLeases } = src;
  const activeLeasesByLane = new Map<string, SlotLease[]>();
  for (const lease of slotLeases) {
    if (lease.startMs <= t && t < lease.endMs) {
      const k = laneKeyString(lease.lane);
      let arr = activeLeasesByLane.get(k);
      if (!arr) {
        arr = [];
        activeLeasesByLane.set(k, arr);
      }
      arr.push(lease);
    }
  }

  return Object.freeze(
    bundle.lanes.map((ld): LaneResourceSnapshot => {
      const count = upperBoundStridedFloat64(
        bundle.resourceEventTimes,
        ld.resourceOffset,
        ld.resourceCount,
        1,
        0,
        t,
      );
      let usedBlocks = 0;
      let usedSeqs = 0;
      let heldSeqs = 0;
      let usedState = 0;
      if (count > 0) {
        const pb = (ld.resourceOffset + count - 1) * 4;
        usedBlocks = bundle.resourcePrefixSums[pb]!;
        usedSeqs = bundle.resourcePrefixSums[pb + 1]!;
        heldSeqs = bundle.resourcePrefixSums[pb + 2]!;
        usedState = bundle.resourcePrefixSums[pb + 3]!;
      }
      const leases = (activeLeasesByLane.get(laneKeyString(ld.lane)) ?? [])
        .slice()
        .sort((a, b) => a.slotIndex - b.slotIndex);

      return Object.freeze({
        lane: ld.lane,
        role: ld.role,
        timeMs: t,
        usedBlocks,
        totalBlocks: ld.totalBlocks,
        usedSeqs,
        maxSeqs: ld.maxSeqs,
        heldSeqs,
        usedStateSlots: ld.totalStateSlots !== null ? usedState : null,
        totalStateSlots: ld.totalStateSlots,
        activeSlotLeases: Object.freeze(leases),
      });
    }),
  );
}

function countWritesUpTo(timestamps: readonly number[], t: number): number {
  let lo = 0;
  let hi = timestamps.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (timestamps[mid]! <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function queryQueuesAtClock(
  src: WorkbenchPlayableSource,
  t: number,
  activeFlatSteps: readonly (number | null)[],
  activeStepsByLane: ReadonlyMap<string, LaneStepFact>,
  requestPhases: readonly RequestPhaseV2[],
): readonly QueueAtClock[] {
  const { bundle, deployment, requests, requestAssignedFlatLane, requestEnqueueMs, preemptions } = src;
  const srfPolicy = deployment.effectiveConfig.shortRequestFirst;
  const queuePolicy: QueueAtClock["queuePolicy"] = srfPolicy?.enabled ? "short-request-first" : "fcfs";

  const makeWaitingLists = (
    lane: LaneKey,
    actualIds: readonly number[],
    pinnedHeadId: number | null,
    nowMs: number,
    cutoffMs: number,
    useSrf: boolean,
  ): {
    readonly actualWaiting: readonly WaitingEntry[];
    readonly projectedWaiting: readonly WaitingEntry[];
  } => {
    const effectivePolicy = useSrf ? srfPolicy : undefined;
    const descriptors = new Map<
      number,
      {
        readonly enqueueMs: number;
        readonly waitingSinceMs: number;
        readonly resumeCount: number;
        readonly computedPositions: number;
        readonly emittedTokens: number;
        readonly agingDueMs: number | null;
      }
    >();

    for (const id of actualIds) {
      const r = requests[id]!;
      const enqMs = requestEnqueueMs[id] ?? r.arrivalMs;
      let resumeCount = 0;
      let lastPreemptMs: number | null = null;
      for (const p of preemptions) {
        if (p.timeMs <= t && p.event.evictedReqId === id) {
          resumeCount++;
          lastPreemptMs = p.timeMs;
        }
      }
      const emittedTokens = countWritesUpTo(r.writeTimestampsMs, t);
      const computedPositions = 0;
      const waitLimit = effectivePolicy?.maxLongWaitMs ?? 0;
      const shortLimit = effectivePolicy?.thresholdTokens ?? 256;
      const agingDueMs =
        effectivePolicy?.enabled && waitLimit > 0 && resumeCount === 0 && r.inputTokens > shortLimit
          ? enqMs + waitLimit
          : null;
      descriptors.set(id, {
        enqueueMs: enqMs,
        waitingSinceMs: lastPreemptMs ?? enqMs,
        resumeCount,
        computedPositions,
        emittedTokens,
        agingDueMs,
      });
    }

    const projectedIds = projectWaitingQueueOrder(
      actualIds,
      (id) => {
        const d = descriptors.get(id)!;
        return {
          arrivalMs: d.enqueueMs,
          inputTokens: requests[id]!.inputTokens,
          preemptions: d.resumeCount,
          computedPositions: d.computedPositions,
          emittedTokens: d.emittedTokens,
        };
      },
      (id, idx) => idx === 0 && pinnedHeadId !== null && id === pinnedHeadId,
      nowMs,
      nowMs,
      effectivePolicy,
    );

    const origOrder = new Map<number, number>();
    for (let i = 0; i < actualIds.length; i++) origOrder.set(actualIds[i]!, i + 1);
    const projOrder = new Map<number, number>();
    for (let i = 0; i < projectedIds.length; i++) projOrder.set(projectedIds[i]!, i + 1);

    const buildEntry = (id: number, evalCutoff: number): WaitingEntry => {
      const r = requests[id]!;
      const d = descriptors.get(id)!;
      const isPinned = pinnedHeadId !== null && id === pinnedHeadId;
      const priority = classifyWaitingQueuePriority(
        {
          arrivalMs: d.enqueueMs,
          inputTokens: r.inputTokens,
          preemptions: d.resumeCount,
          computedPositions: d.computedPositions,
          emittedTokens: d.emittedTokens,
        },
        nowMs,
        evalCutoff,
        effectivePolicy,
        isPinned,
      );
      return Object.freeze({
        reqId: id,
        lane,
        arrivalMs: r.arrivalMs,
        enqueueMs: d.enqueueMs,
        waitingSinceMs: d.waitingSinceMs,
        originalOrder: origOrder.get(id) ?? 1,
        currentOrder: projOrder.get(id) ?? 1,
        priority,
        isPinnedHead: isPinned,
        resumeCount: d.resumeCount,
        computedPositions: d.computedPositions,
        emittedTokens: d.emittedTokens,
        agingDueMs: d.agingDueMs,
      });
    };

    return {
      actualWaiting: Object.freeze(actualIds.map((id) => buildEntry(id, cutoffMs))),
      projectedWaiting: Object.freeze(projectedIds.map((id) => buildEntry(id, nowMs))),
    };
  };

  const queues: QueueAtClock[] = [];

  if (src.topology === "pd") {
    const ingressLane: LaneKey = Object.freeze({ instanceId: "P-INGRESS", laneIndex: 0 });
    const ingressIds = requests
      .filter((r) => requestPhases[r.id] === "ingress-waiting")
      .sort((a, b) => a.arrivalMs - b.arrivalMs || a.id - b.id)
      .map((r) => r.id);
    const ingressLists = makeWaitingLists(ingressLane, ingressIds, null, t, t, false);
    queues.push(
      Object.freeze({
        lane: ingressLane,
        timeMs: t,
        cutoffMs: t,
        frozenBatchIds: Object.freeze([]),
        actualWaiting: ingressLists.actualWaiting,
        projectedWaiting: ingressLists.projectedWaiting,
        pinnedHeadId: null,
        projectedHeadId: ingressLists.projectedWaiting[0]?.reqId ?? null,
        nextDecisionMs: null,
        queuePolicy: "fcfs",
      }),
    );

    for (let li = 0; li < bundle.lanes.length; li++) {
      const ld = bundle.lanes[li]!;
      const stepFact = activeStepsByLane.get(laneKeyString(ld.lane)) ?? null;
      const frozenBatchIds = stepFact ? stepFact.members.map((m) => m.reqId) : [];
      const frozenSet = new Set(frozenBatchIds);
      const targetPhase: RequestPhaseV2 = ld.role === "prefill" ? "local-reserved" : "decode-reserved";
      const localWaitingIds = src.pdReservations
        .filter((rv) => {
          const laneMatch =
            ld.role === "prefill"
              ? rv.sourceLane.instanceId === ld.lane.instanceId &&
                rv.sourceLane.laneIndex === ld.lane.laneIndex
              : rv.targetLane?.instanceId === ld.lane.instanceId &&
                rv.targetLane?.laneIndex === ld.lane.laneIndex;
          return laneMatch && requestPhases[rv.reqId] === targetPhase && !frozenSet.has(rv.reqId);
        })
        .sort((a, b) =>
          ld.role === "prefill"
            ? a.sourceReserveMs - b.sourceReserveMs || a.reqId - b.reqId
            : (a.transferEndMs ?? 0) - (b.transferEndMs ?? 0) || a.reqId - b.reqId,
        )
        .map((rv) => rv.reqId);

      const useSrf = ld.role === "prefill" && Boolean(srfPolicy?.enabled);
      const lists = makeWaitingLists(ld.lane, localWaitingIds, null, t, t, useSrf);
      queues.push(
        Object.freeze({
          lane: ld.lane,
          timeMs: t,
          cutoffMs: stepFact ? stepFact.startMs : t,
          frozenBatchIds: Object.freeze(frozenBatchIds),
          actualWaiting: lists.actualWaiting,
          projectedWaiting: lists.projectedWaiting,
          pinnedHeadId: null,
          projectedHeadId: lists.projectedWaiting[0]?.reqId ?? null,
          nextDecisionMs: stepFact ? stepFact.frameEndMs : null,
          queuePolicy: useSrf ? "short-request-first" : "fcfs",
        }),
      );
    }

    return Object.freeze(queues);
  }

  // Mixed mode per-lane QueueAtClock
  for (let li = 0; li < bundle.lanes.length; li++) {
    const ld = bundle.lanes[li]!;
    const flatStepIdx = activeFlatSteps[li]!;
    const stepFact = activeStepsByLane.get(laneKeyString(ld.lane)) ?? null;
    const frozenBatchIds = stepFact ? stepFact.members.map((m) => m.reqId) : [];

    let actualIds: number[];
    let effectivePinnedHeadId: number | null = null;
    let cutoffMs = t;
    let nextDecisionMs: number | null = null;

    if (flatStepIdx !== null && stepFact) {
      const startMs = stepFact.startMs;
      cutoffMs = bundle.stepTimes[flatStepIdx * 4 + 3]!;
      nextDecisionMs = stepFact.frameEndMs;
      const waitingStart = bundle.stepOffsets[flatStepIdx * 4 + 2]!;
      const waitingCount = bundle.stepOffsets[flatStepIdx * 4 + 3]!;
      const baseIds: number[] = [];
      const seen = new Set<number>();
      for (let wi = 0; wi < waitingCount; wi++) {
        const id = bundle.stepWaitingIds[waitingStart + wi]!;
        baseIds.push(id);
        seen.add(id);
      }
      for (const mid of frozenBatchIds) seen.add(mid);

      const freshIds: number[] = [];
      for (const r of requests) {
        if (requestAssignedFlatLane[r.id] !== ld.flatLaneIndex || seen.has(r.id)) continue;
        const enqMs = requestEnqueueMs[r.id] ?? r.arrivalMs;
        if (enqMs > startMs && enqMs <= t && t < r.startMs && t < r.endMs) {
          freshIds.push(r.id);
        }
      }
      freshIds.sort(
        (a, b) =>
          (requestEnqueueMs[a] ?? requests[a]!.arrivalMs) - (requestEnqueueMs[b] ?? requests[b]!.arrivalMs) ||
          a - b,
      );
      actualIds = [...baseIds, ...freshIds];
      if (freshIds.length === 0 && stepFact.pinnedHeadId !== null && actualIds[0] === stepFact.pinnedHeadId) {
        effectivePinnedHeadId = stepFact.pinnedHeadId;
      }
    } else {
      actualIds = requests
        .filter(
          (r) =>
            requestAssignedFlatLane[r.id] === ld.flatLaneIndex &&
            (requestPhases[r.id] === "ingress-waiting" || requestPhases[r.id] === "preempted"),
        )
        .sort(
          (a, b) =>
            (requestEnqueueMs[a.id] ?? a.arrivalMs) - (requestEnqueueMs[b.id] ?? b.arrivalMs) || a.id - b.id,
        )
        .map((r) => r.id);
      if (ld.stepCount > 0) {
        const nextRel = lowerBoundGreaterStridedFloat64(
          bundle.stepTimes,
          ld.stepOffset,
          ld.stepCount,
          4,
          0,
          t,
        );
        if (nextRel < ld.stepCount) {
          nextDecisionMs = bundle.stepTimes[(ld.stepOffset + nextRel) * 4]!;
        }
      }
    }

    const lists = makeWaitingLists(
      ld.lane,
      actualIds,
      effectivePinnedHeadId,
      t,
      cutoffMs,
      Boolean(srfPolicy?.enabled),
    );
    queues.push(
      Object.freeze({
        lane: ld.lane,
        timeMs: t,
        cutoffMs,
        frozenBatchIds: Object.freeze(frozenBatchIds),
        actualWaiting: lists.actualWaiting,
        projectedWaiting: lists.projectedWaiting,
        pinnedHeadId: effectivePinnedHeadId,
        projectedHeadId: lists.projectedWaiting[0]?.reqId ?? null,
        nextDecisionMs,
        queuePolicy,
      }),
    );
  }

  return Object.freeze(queues);
}

function reasonsFromMask(mask: number): readonly PdBlockReason[] {
  const out: PdBlockReason[] = [];
  if ((mask & PD_REASON_MASK.SEQ_FULL) !== 0) out.push("seq");
  if ((mask & PD_REASON_MASK.KV_INSUFFICIENT) !== 0) out.push("kv");
  if ((mask & PD_REASON_MASK.STATE_SLOTS_FULL) !== 0) out.push("state-slots");
  return Object.freeze(out);
}

function selectFocusTransferReservation(
  activeTransfers: readonly PdReservationFact[],
  transferIdByReq: ReadonlyMap<number, number>,
  observation?: ObservationIntent,
): PdReservationFact | null {
  if (activeTransfers.length === 0) return null;
  const sortStable = (list: readonly PdReservationFact[]) =>
    [...list].sort(
      (a, b) =>
        (a.transferStartMs ?? a.targetReserveMs ?? 0) - (b.transferStartMs ?? b.targetReserveMs ?? 0) ||
        (transferIdByReq.get(a.reqId) ?? a.reqId) - (transferIdByReq.get(b.reqId) ?? b.reqId),
    );
  if (observation?.reqId !== null && observation?.reqId !== undefined) {
    const byReq = activeTransfers.find((rv) => rv.reqId === observation.reqId);
    if (byReq) return byReq;
  }
  if (observation?.instanceId !== null && observation?.instanceId !== undefined) {
    const byInst = sortStable(
      activeTransfers.filter(
        (rv) =>
          rv.sourceLane.instanceId === observation.instanceId ||
          rv.targetLane?.instanceId === observation.instanceId,
      ),
    );
    if (byInst.length > 0) return byInst[0]!;
  }
  return sortStable(activeTransfers)[0]!;
}

export function queryPdGateAndTransferAt(
  src: WorkbenchPlayableSource,
  t: number,
  resources: readonly LaneResourceSnapshot[],
  observation?: ObservationIntent,
): {
  readonly pdGate: PdGateFact | null;
  readonly activeTransfer: PdReservationFact | null;
} {
  if (src.topology !== "pd") {
    return { pdGate: null, activeTransfer: null };
  }

  const resByReq = new Map<number, PdReservationFact>();
  const activeTransfersList: PdReservationFact[] = [];
  const heldReservations: PdReservationFact[] = [];

  for (const rv of src.pdReservations) {
    resByReq.set(rv.reqId, rv);
    const xferStart = rv.targetReserveMs ?? rv.transferStartMs;
    if (xferStart !== null && rv.transferEndMs !== null && xferStart <= t && t < rv.transferEndMs) {
      activeTransfersList.push(rv);
    } else if (rv.prefillEndMs <= t && (rv.targetReserveMs === null || t < rv.targetReserveMs)) {
      heldReservations.push(rv);
    }
  }

  const transferIdByReq = buildPdTransferIdMap(src.pdReservations);
  const activeTransfer = selectFocusTransferReservation(activeTransfersList, transferIdByReq, observation);
  const decodeResources = resources.filter((r) => r.role === "decode");

  const computeLaneReleases = (dr: LaneResourceSnapshot, requiredBlocks: number, hasDemand: boolean) => {
    const seqFull = hasDemand && dr.usedSeqs >= dr.maxSeqs;
    const kvShort = hasDemand && dr.usedBlocks + requiredBlocks > dr.totalBlocks;
    const slotsFull =
      hasDemand &&
      dr.totalStateSlots !== null &&
      dr.usedStateSlots !== null &&
      dr.usedStateSlots >= dr.totalStateSlots;
    const reasonMask =
      (seqFull ? PD_REASON_MASK.SEQ_FULL : 0) |
      (kvShort ? PD_REASON_MASK.KV_INSUFFICIENT : 0) |
      (slotsFull ? PD_REASON_MASK.STATE_SLOTS_FULL : 0);

    const occupyingReqIds = dr.activeSlotLeases.map((l) => l.reqId);
    const futureReleases = dr.activeSlotLeases
      .map((l) => {
        const occRv = resByReq.get(l.reqId);
        const endMs = occRv?.decodeEndMs ?? src.requests[l.reqId]!.endMs;
        const blocks = occRv?.targetBlocks ?? 0;
        return { reqId: l.reqId, endMs, blocks };
      })
      .filter((x) => x.endMs > t)
      .sort((a, b) => a.endMs - b.endMs || a.reqId - b.reqId);

    const earliest = futureReleases[0] ?? null;
    let firstSufficientResourceMs: number | null = null;
    if (!hasDemand || reasonMask === 0) {
      firstSufficientResourceMs = t;
    } else {
      let simSeqs = dr.usedSeqs;
      let simBlocks = dr.usedBlocks;
      let simState = dr.usedStateSlots ?? 0;
      for (let i = 0; i < futureReleases.length; ) {
        const relTime = futureReleases[i]!.endMs;
        while (i < futureReleases.length && Math.abs(futureReleases[i]!.endMs - relTime) <= 1e-9) {
          simSeqs = Math.max(0, simSeqs - 1);
          simBlocks = Math.max(0, simBlocks - futureReleases[i]!.blocks);
          simState = Math.max(0, simState - 1);
          i++;
        }
        const okSeq = simSeqs < dr.maxSeqs;
        const okKv = simBlocks + requiredBlocks <= dr.totalBlocks;
        const okState = dr.totalStateSlots === null || simState < dr.totalStateSlots;
        if (okSeq && okKv && okState) {
          firstSufficientResourceMs = relTime;
          break;
        }
      }
    }
    return {
      reasonMask,
      occupyingReqIds,
      earliest,
      firstSufficientResourceMs,
    };
  };

  // Gateway mode (Proxy / Motor): per-target-lane independent queues, predecessors & per-D-instance links (P1-04).
  if (src.pdGateway !== null) {
    const dOrdinalByReq = new Map<number, number>();
    for (const d of src.pdGateway.decisions) {
      if (d.phase === "decode") dOrdinalByReq.set(d.requestId, d.ordinal);
    }
    const activeByDInstance = new Map<string, PdReservationFact>();
    for (const rv of activeTransfersList) {
      if (rv.targetLane) activeByDInstance.set(rv.targetLane.instanceId, rv);
    }
    const localWaitingByLane = new Map<string, PdReservationFact[]>();
    for (const rv of heldReservations) {
      if (!rv.targetLane) continue;
      const key = laneKeyString(rv.targetLane);
      const list = localWaitingByLane.get(key) ?? [];
      list.push(rv);
      localWaitingByLane.set(key, list);
    }
    for (const list of localWaitingByLane.values()) {
      list.sort(
        (a, b) =>
          (dOrdinalByReq.get(a.reqId) ?? Number.MAX_SAFE_INTEGER) -
            (dOrdinalByReq.get(b.reqId) ?? Number.MAX_SAFE_INTEGER) ||
          a.prefillEndMs - b.prefillEndMs ||
          a.reqId - b.reqId,
      );
    }

    const decodeGatesByInstance: PdDecodeInstanceGateAtClock[] = [];
    const checkedLanes: PdLaneEvidence[] = [];
    const allHeldRequests: PdHeldRequestGateFact[] = [];

    for (const dr of decodeResources) {
      const key = laneKeyString(dr.lane);
      const localQueue = localWaitingByLane.get(key) ?? [];
      const headRv = localQueue[0] ?? null;
      const linkTransfer = activeByDInstance.get(dr.lane.instanceId) ?? null;
      const requiredBlocks = headRv ? headRv.targetBlocks : 0;
      const hasDemand = headRv !== null || linkTransfer !== null;
      const rel = computeLaneReleases(dr, requiredBlocks, hasDemand);

      const blockedReasons: PdGatewayBlockReason[] = [];
      if (linkTransfer !== null) blockedReasons.push("link-busy");
      if ((rel.reasonMask & PD_REASON_MASK.SEQ_FULL) !== 0) blockedReasons.push("sequence");
      if ((rel.reasonMask & PD_REASON_MASK.STATE_SLOTS_FULL) !== 0) blockedReasons.push("state");
      if ((rel.reasonMask & PD_REASON_MASK.KV_INSUFFICIENT) !== 0) blockedReasons.push("kv");

      const laneState: PdGateState =
        linkTransfer !== null ? "link-busy" : headRv !== null ? "blocked" : "open";
      const laneEarliestReqId =
        laneState === "link-busy" && rel.reasonMask === 0
          ? (linkTransfer?.reqId ?? null)
          : (rel.earliest?.reqId ?? linkTransfer?.reqId ?? null);
      const laneEarliestMs =
        laneState === "link-busy" && rel.reasonMask === 0
          ? (linkTransfer?.transferEndMs ?? null)
          : (rel.earliest?.endMs ?? linkTransfer?.transferEndMs ?? null);
      const laneFirstSufficientMs =
        laneState === "link-busy"
          ? Math.max(linkTransfer?.transferEndMs ?? t, rel.firstSufficientResourceMs ?? t)
          : rel.firstSufficientResourceMs;
      const laneRemainingHoldMs =
        laneState === "open" ? null : laneEarliestMs !== null ? Math.max(0, laneEarliestMs - t) : null;

      const laneHeldRequests: PdHeldRequestGateFact[] = localQueue.map((rv, idx) => {
        const isHead = idx === 0;
        const itemState: PdGateState = isHead
          ? linkTransfer !== null
            ? "link-busy"
            : "blocked"
          : "waiting-predecessor";
        const itemReasons = isHead ? reasonsFromMask(rel.reasonMask) : Object.freeze([] as PdBlockReason[]);
        const itemBlockedReasons: readonly PdGatewayBlockReason[] = isHead
          ? Object.freeze([...blockedReasons])
          : Object.freeze(["local-queue"]);
        return Object.freeze({
          reqId: rv.reqId,
          sourceLane: rv.sourceLane,
          targetLane: dr.lane,
          heldSinceMs: rv.prefillEndMs,
          waitingMs: Math.max(0, t - rv.prefillEndMs),
          requiredTargetBlocks: rv.targetBlocks,
          state: itemState,
          predecessorReqId: isHead ? null : localQueue[idx - 1]!.reqId,
          reasonMask: isHead ? rel.reasonMask : 0,
          reasons: itemReasons,
          blockedReasons: itemBlockedReasons,
          earliestReleaseReqId: isHead ? laneEarliestReqId : null,
          earliestReleaseMs: isHead ? laneEarliestMs : null,
          firstSufficientResourceMs: isHead ? laneFirstSufficientMs : null,
          actualAdmissionMs: rv.transferStartMs,
        });
      });

      allHeldRequests.push(...laneHeldRequests);

      checkedLanes.push(
        Object.freeze({
          lane: dr.lane,
          usedSeqs: dr.usedSeqs,
          maxSeqs: dr.maxSeqs,
          usedBlocks: dr.usedBlocks,
          totalBlocks: dr.totalBlocks,
          requiredBlocks,
          usedStateSlots: dr.usedStateSlots,
          totalStateSlots: dr.totalStateSlots,
          reasonMask: rel.reasonMask,
          reasons: reasonsFromMask(rel.reasonMask),
          occupyingReqIds: Object.freeze(rel.occupyingReqIds),
          slotLeases: dr.activeSlotLeases,
          earliestReleaseReqId: rel.earliest?.reqId ?? null,
          earliestReleaseMs: rel.earliest?.endMs ?? null,
          firstSufficientResourceMs: rel.firstSufficientResourceMs,
        }),
      );

      decodeGatesByInstance.push(
        Object.freeze({
          instanceId: dr.lane.instanceId,
          lane: dr.lane,
          state: laneState,
          headReqId: headRv?.reqId ?? null,
          headSourceLane: headRv?.sourceLane ?? null,
          localWaitingReqIds: Object.freeze(localQueue.map((rv) => rv.reqId)),
          activeTransferReqId: linkTransfer?.reqId ?? null,
          activeTransferId: linkTransfer ? (transferIdByReq.get(linkTransfer.reqId) ?? null) : null,
          activeTransferEndMs: linkTransfer?.transferEndMs ?? null,
          blockedReasons: Object.freeze(blockedReasons),
          resourceReasonMask: rel.reasonMask,
          resourceReasons: reasonsFromMask(rel.reasonMask),
          usedSeqs: dr.usedSeqs,
          maxSeqs: dr.maxSeqs,
          usedBlocks: dr.usedBlocks,
          totalBlocks: dr.totalBlocks,
          requiredBlocks,
          usedStateSlots: dr.usedStateSlots,
          totalStateSlots: dr.totalStateSlots,
          occupyingReqIds: Object.freeze(rel.occupyingReqIds),
          earliestReleaserReqId: laneEarliestReqId,
          earliestReleaseMs: laneEarliestMs,
          firstSufficientResourceMs: laneFirstSufficientMs,
          remainingHoldMs: laneRemainingHoldMs,
          heldRequests: Object.freeze(laneHeldRequests),
        }),
      );
    }

    allHeldRequests.sort(
      (a, b) =>
        (a.actualAdmissionMs ?? Number.POSITIVE_INFINITY) -
          (b.actualAdmissionMs ?? Number.POSITIVE_INFINITY) ||
        a.heldSinceMs - b.heldSinceMs ||
        a.reqId - b.reqId,
    );
    const orderedHeldReqIds = Object.freeze(allHeldRequests.map((h) => h.reqId));

    // Focus gate follows observation intent (followed req -> selected D instance -> earliest blocked -> link-busy -> first D).
    let focusGate: PdDecodeInstanceGateAtClock | null = null;
    if (observation?.reqId !== null && observation?.reqId !== undefined) {
      focusGate =
        decodeGatesByInstance.find(
          (g) =>
            g.localWaitingReqIds.includes(observation.reqId!) || g.activeTransferReqId === observation.reqId,
        ) ?? null;
    }
    if (!focusGate && observation?.instanceId !== null && observation?.instanceId !== undefined) {
      focusGate = decodeGatesByInstance.find((g) => g.instanceId === observation.instanceId) ?? null;
    }
    if (!focusGate) {
      const blockedGates = decodeGatesByInstance
        .filter((g) => g.state === "blocked")
        .sort(
          (a, b) =>
            (a.earliestReleaseMs ?? Number.POSITIVE_INFINITY) -
              (b.earliestReleaseMs ?? Number.POSITIVE_INFINITY) ||
            a.instanceId.localeCompare(b.instanceId) ||
            a.lane.laneIndex - b.lane.laneIndex,
        );
      focusGate =
        blockedGates[0] ??
        decodeGatesByInstance.find((g) => g.state === "link-busy") ??
        decodeGatesByInstance[0] ??
        null;
    }

    const focusHeadRv =
      focusGate?.headReqId !== null && focusGate?.headReqId !== undefined
        ? (resByReq.get(focusGate.headReqId) ?? null)
        : null;
    const idleCorridorPair: PdIdleCorridorPair | null =
      activeTransfer === null &&
      focusGate?.headReqId !== null &&
      focusGate?.headSourceLane !== null &&
      focusGate
        ? Object.freeze({
            sourceInstanceId: focusGate.headSourceLane.instanceId,
            targetInstanceId: focusGate.instanceId,
            waitingReqId: focusGate.headReqId,
          })
        : null;

    return {
      activeTransfer,
      pdGate: Object.freeze({
        state: focusGate?.state ?? "open",
        timeMs: t,
        headReqId: focusGate?.headReqId ?? null,
        sourceLane: focusGate?.headSourceLane ?? null,
        orderedHeldReqIds,
        predecessorReqId: null,
        checkedLanes: Object.freeze(checkedLanes),
        selectedTargetLane:
          focusGate && (focusGate.headReqId !== null || focusGate.activeTransferReqId !== null)
            ? focusGate.lane
            : null,
        reasonMask: focusGate && focusGate.state !== "open" ? focusGate.resourceReasonMask : 0,
        activeTransferReqId: focusGate?.activeTransferReqId ?? activeTransfer?.reqId ?? null,
        actualAdmissionMs: focusHeadRv?.transferStartMs ?? null,
        earliestReleaseReqId: focusGate?.earliestReleaserReqId ?? null,
        earliestReleaseMs: focusGate?.earliestReleaseMs ?? null,
        firstSufficientResourceMs: focusGate?.firstSufficientResourceMs ?? null,
        remainingHoldMs: focusGate?.remainingHoldMs ?? null,
        heldRequests: Object.freeze(allHeldRequests),
        decodeGatesByInstance: Object.freeze(decodeGatesByInstance),
        idleCorridorPair,
      }),
    };
  }

  // Legacy greedy mode: single shared FIFO queue & single shared link across all D lanes.
  heldReservations.sort(
    (a, b) =>
      (a.transferStartMs ?? 0) - (b.transferStartMs ?? 0) ||
      a.prefillEndMs - b.prefillEndMs ||
      a.reqId - b.reqId,
  );

  const orderedHeldReqIds = Object.freeze(heldReservations.map((rv) => rv.reqId));
  const headRv = heldReservations[0] ?? null;

  const checkedLanes: PdLaneEvidence[] = decodeResources.map((dr) => {
    const requiredBlocks = headRv ? headRv.targetBlocks : 0;
    const rel = computeLaneReleases(dr, requiredBlocks, headRv !== null);
    return Object.freeze({
      lane: dr.lane,
      usedSeqs: dr.usedSeqs,
      maxSeqs: dr.maxSeqs,
      usedBlocks: dr.usedBlocks,
      totalBlocks: dr.totalBlocks,
      requiredBlocks,
      usedStateSlots: dr.usedStateSlots,
      totalStateSlots: dr.totalStateSlots,
      reasonMask: rel.reasonMask,
      reasons: reasonsFromMask(rel.reasonMask),
      occupyingReqIds: Object.freeze(rel.occupyingReqIds),
      slotLeases: dr.activeSlotLeases,
      earliestReleaseReqId: rel.earliest?.reqId ?? null,
      earliestReleaseMs: rel.earliest?.endMs ?? null,
      firstSufficientResourceMs: rel.firstSufficientResourceMs,
    });
  });

  let state: PdGateState;
  let combinedReasonMask = 0;
  let earliestReleaseReqId: number | null = null;
  let earliestReleaseMs: number | null = null;
  let firstSufficientResourceMs: number | null = null;
  let selectedTargetLane: LaneKey | null = null;

  if (activeTransfer !== null) {
    state = "link-busy";
    selectedTargetLane = activeTransfer.targetLane;
    earliestReleaseReqId = activeTransfer.reqId;
    earliestReleaseMs = activeTransfer.transferEndMs;
    firstSufficientResourceMs = activeTransfer.transferEndMs;
  } else if (headRv === null) {
    state = "open";
  } else {
    state = "blocked";
    selectedTargetLane = headRv.targetLane;
    for (const cl of checkedLanes) {
      combinedReasonMask |= cl.reasonMask;
      if (
        cl.earliestReleaseMs !== null &&
        (earliestReleaseMs === null || cl.earliestReleaseMs < earliestReleaseMs)
      ) {
        earliestReleaseMs = cl.earliestReleaseMs;
        earliestReleaseReqId = cl.earliestReleaseReqId;
      }
      if (
        cl.firstSufficientResourceMs !== null &&
        (firstSufficientResourceMs === null || cl.firstSufficientResourceMs < firstSufficientResourceMs)
      ) {
        firstSufficientResourceMs = cl.firstSufficientResourceMs;
      }
    }
  }

  const heldRequests: PdHeldRequestGateFact[] = heldReservations.map((rv, idx) => {
    const isHead = idx === 0;
    const itemState: PdGateState =
      activeTransfer !== null ? "link-busy" : isHead ? "blocked" : "waiting-predecessor";
    return Object.freeze({
      reqId: rv.reqId,
      sourceLane: rv.sourceLane,
      targetLane: rv.targetLane,
      heldSinceMs: rv.prefillEndMs,
      waitingMs: Math.max(0, t - rv.prefillEndMs),
      requiredTargetBlocks: rv.targetBlocks,
      state: itemState,
      predecessorReqId: isHead ? null : heldReservations[idx - 1]!.reqId,
      reasonMask: itemState === "blocked" ? combinedReasonMask : 0,
      reasons: itemState === "blocked" ? reasonsFromMask(combinedReasonMask) : Object.freeze([]),
      earliestReleaseReqId: isHead ? earliestReleaseReqId : null,
      earliestReleaseMs: isHead ? earliestReleaseMs : null,
      firstSufficientResourceMs: isHead ? firstSufficientResourceMs : null,
      actualAdmissionMs: rv.transferStartMs,
    });
  });

  const remainingHoldMs =
    state === "blocked" && earliestReleaseMs !== null
      ? Math.max(0, earliestReleaseMs - t)
      : state === "link-busy" && activeTransfer?.transferEndMs !== null
        ? Math.max(0, (activeTransfer?.transferEndMs ?? t) - t)
        : null;

  const idleCorridorPair: PdIdleCorridorPair | null =
    activeTransfer === null && headRv && headRv.targetLane
      ? Object.freeze({
          sourceInstanceId: headRv.sourceLane.instanceId,
          targetInstanceId: headRv.targetLane.instanceId,
          waitingReqId: headRv.reqId,
        })
      : null;

  return {
    activeTransfer,
    pdGate: Object.freeze({
      state,
      timeMs: t,
      headReqId: headRv?.reqId ?? null,
      sourceLane: headRv?.sourceLane ?? null,
      orderedHeldReqIds,
      predecessorReqId: null,
      checkedLanes: Object.freeze(checkedLanes),
      selectedTargetLane,
      reasonMask: state === "blocked" ? combinedReasonMask : 0,
      activeTransferReqId: activeTransfer?.reqId ?? null,
      actualAdmissionMs: headRv?.transferStartMs ?? null,
      earliestReleaseReqId,
      earliestReleaseMs,
      firstSufficientResourceMs,
      remainingHoldMs,
      heldRequests: Object.freeze(heldRequests),
      idleCorridorPair,
    }),
  };
}

const handoffWaitCache = new WeakMap<WorkbenchPlayableSource, Map<number, readonly PdHandoffWaitSpan[]>>();

function queryLaneCountsAt(
  bundle: PlaybackIndexBundle,
  ld: LaneIndexDescriptor,
  t: number,
): { usedBlocks: number; usedSeqs: number; heldSeqs: number; usedStateSlots: number | null } {
  const count = upperBoundStridedFloat64(
    bundle.resourceEventTimes,
    ld.resourceOffset,
    ld.resourceCount,
    1,
    0,
    t,
  );
  if (count <= 0) {
    return {
      usedBlocks: 0,
      usedSeqs: 0,
      heldSeqs: 0,
      usedStateSlots: ld.totalStateSlots !== null ? 0 : null,
    };
  }
  const pb = (ld.resourceOffset + count - 1) * 4;
  return {
    usedBlocks: bundle.resourcePrefixSums[pb]!,
    usedSeqs: bundle.resourcePrefixSums[pb + 1]!,
    heldSeqs: bundle.resourcePrefixSums[pb + 2]!,
    usedStateSlots: ld.totalStateSlots !== null ? bundle.resourcePrefixSums[pb + 3]! : null,
  };
}

function pushCoalescedWaitSpan(
  out: PdHandoffWaitSpan[],
  startMs: number,
  endMs: number,
  kind: PdHandoffWaitKind,
  reasons: readonly PdGatewayBlockReason[],
): void {
  if (!(endMs > startMs + 1e-12)) return;
  const prev = out.at(-1);
  if (prev && prev.kind === kind && Math.abs(prev.endMs - startMs) <= 1e-9) {
    const merged = [...prev.reasons];
    for (const r of reasons) {
      if (!merged.includes(r)) merged.push(r);
    }
    out[out.length - 1] = Object.freeze({
      startMs: prev.startMs,
      endMs,
      kind,
      reasons: Object.freeze(merged),
    });
    return;
  }
  out.push(
    Object.freeze({
      startMs,
      endMs,
      kind,
      reasons: Object.freeze([...reasons]),
    }),
  );
}

/**
 * Resolves exact handoff-wait sub-intervals for a PD request over `[prefillEndMs, transferStartMs)`,
 * distinguishing genuine Decode resource blocking (`d-admission`: full seq slots / KV / state slots)
 * from pure RDMA link serialization (`link-busy`). Shared by RequestTrace, PdFlow, ClusterComparison,
 * and full-run statistical attribution.
 */
export function resolvePdHandoffWaitSpans(
  src: WorkbenchPlayableSource,
  reqId: number,
): readonly PdHandoffWaitSpan[] {
  if (src.topology !== "pd") return Object.freeze([]);
  let byReq = handoffWaitCache.get(src);
  if (!byReq) {
    byReq = new Map();
    handoffWaitCache.set(src, byReq);
  }
  const cached = byReq.get(reqId);
  if (cached) return cached;

  const rv = src.pdReservations.find((p) => p.reqId === reqId);
  if (!rv || rv.transferStartMs === null || rv.transferStartMs <= rv.prefillEndMs + 1e-12) {
    const empty = Object.freeze([] as PdHandoffWaitSpan[]);
    byReq.set(reqId, empty);
    return empty;
  }
  if (rv.handoffWaitSpans && rv.handoffWaitSpans.length > 0) {
    byReq.set(reqId, rv.handoffWaitSpans);
    return rv.handoffWaitSpans;
  }

  const startMs = rv.prefillEndMs;
  const endMs = rv.transferStartMs;
  const breakpoints = [startMs, endMs];
  const addPoint = (ts: number | null | undefined) => {
    if (ts !== null && ts !== undefined && ts > startMs + 1e-12 && ts < endMs - 1e-12) {
      breakpoints.push(ts);
    }
  };

  const decodeLanes = src.bundle.lanes.filter((l) => l.role === "decode");
  const spans: PdHandoffWaitSpan[] = [];

  if (src.pdGateway !== null && rv.targetLane) {
    const targetLane = rv.targetLane;
    const targetDesc = decodeLanes.find(
      (l) => l.lane.instanceId === targetLane.instanceId && l.lane.laneIndex === targetLane.laneIndex,
    );
    if (targetDesc) {
      const startIdx = upperBoundStridedFloat64(
        src.bundle.resourceEventTimes,
        targetDesc.resourceOffset,
        targetDesc.resourceCount,
        1,
        0,
        startMs,
      );
      for (let i = startIdx; i < targetDesc.resourceCount; i++) {
        const ts = src.bundle.resourceEventTimes[targetDesc.resourceOffset + i]!;
        if (ts >= endMs - 1e-12) break;
        addPoint(ts);
      }
      const dOrdinalByReq = new Map<number, number>();
      for (const d of src.pdGateway.decisions) {
        if (d.phase === "decode") dOrdinalByReq.set(d.requestId, d.ordinal);
      }
      const sameInstReservations = src.pdReservations.filter(
        (x) => x.targetLane?.instanceId === targetLane.instanceId,
      );
      for (const x of sameInstReservations) {
        addPoint(x.prefillEndMs);
        addPoint(x.transferStartMs);
        addPoint(x.transferEndMs);
      }
      breakpoints.sort((a, b) => a - b);
      const uniquePts: number[] = [];
      for (const pt of breakpoints) {
        if (uniquePts.length === 0 || pt - uniquePts.at(-1)! > 1e-9) uniquePts.push(pt);
      }
      if (uniquePts.length > 0) uniquePts[uniquePts.length - 1] = endMs;

      for (let i = 0; i + 1 < uniquePts.length; i++) {
        const t0 = uniquePts[i]!;
        const t1 = uniquePts[i + 1]!;
        if (!(t1 > t0 + 1e-12)) continue;
        const mid = (t0 + t1) / 2;
        const counts = queryLaneCountsAt(src.bundle, targetDesc, mid);
        const linkBusy = sameInstReservations.some(
          (x) =>
            x.transferStartMs !== null &&
            x.transferEndMs !== null &&
            x.transferStartMs <= mid &&
            mid < x.transferEndMs,
        );
        const localQueue = sameInstReservations
          .filter(
            (x) =>
              x.targetLane?.laneIndex === targetLane.laneIndex &&
              x.prefillEndMs <= mid &&
              (x.transferStartMs ?? Number.POSITIVE_INFINITY) > mid,
          )
          .sort(
            (a, b) =>
              (dOrdinalByReq.get(a.reqId) ?? Number.MAX_SAFE_INTEGER) -
                (dOrdinalByReq.get(b.reqId) ?? Number.MAX_SAFE_INTEGER) ||
              a.prefillEndMs - b.prefillEndMs ||
              a.reqId - b.reqId,
          );
        const qi = Math.max(
          0,
          localQueue.findIndex((x) => x.reqId === reqId),
        );
        let cumBlocks = counts.usedBlocks;
        for (let k = 0; k <= qi && k < localQueue.length; k++) {
          cumBlocks += localQueue[k]!.targetBlocks;
        }
        if (localQueue.length === 0) cumBlocks += rv.targetBlocks;
        const cumSeqs = counts.usedSeqs + qi;
        const cumState = counts.usedStateSlots !== null ? counts.usedStateSlots + qi : null;
        const seqFull = cumSeqs >= targetDesc.maxSeqs;
        const kvShort = cumBlocks > targetDesc.totalBlocks;
        const stateFull =
          targetDesc.totalStateSlots !== null && cumState !== null && cumState >= targetDesc.totalStateSlots;
        const reasons: PdGatewayBlockReason[] = [];
        if (qi > 0) reasons.push("local-queue");
        if (linkBusy) reasons.push("link-busy");
        if (seqFull) reasons.push("sequence");
        if (stateFull) reasons.push("state");
        if (kvShort) reasons.push("kv");
        const hasResourceBlock = seqFull || kvShort || stateFull;
        pushCoalescedWaitSpan(
          spans,
          t0,
          t1,
          !hasResourceBlock && linkBusy ? "link-busy" : "d-admission",
          reasons.length > 0 ? reasons : ["sequence"],
        );
      }
    }
  } else {
    for (const ld of decodeLanes) {
      const startIdx = upperBoundStridedFloat64(
        src.bundle.resourceEventTimes,
        ld.resourceOffset,
        ld.resourceCount,
        1,
        0,
        startMs,
      );
      for (let i = startIdx; i < ld.resourceCount; i++) {
        const ts = src.bundle.resourceEventTimes[ld.resourceOffset + i]!;
        if (ts >= endMs - 1e-12) break;
        addPoint(ts);
      }
    }
    for (const x of src.pdReservations) {
      addPoint(x.prefillEndMs);
      addPoint(x.transferStartMs);
      addPoint(x.transferEndMs);
    }
    breakpoints.sort((a, b) => a - b);
    const uniquePts: number[] = [];
    for (const pt of breakpoints) {
      if (uniquePts.length === 0 || pt - uniquePts.at(-1)! > 1e-9) uniquePts.push(pt);
    }
    if (uniquePts.length > 0) uniquePts[uniquePts.length - 1] = endMs;

    for (let i = 0; i + 1 < uniquePts.length; i++) {
      const t0 = uniquePts[i]!;
      const t1 = uniquePts[i + 1]!;
      if (!(t1 > t0 + 1e-12)) continue;
      const mid = (t0 + t1) / 2;
      const linkBusy = src.pdReservations.some(
        (x) =>
          x.transferStartMs !== null &&
          x.transferEndMs !== null &&
          x.transferStartMs <= mid &&
          mid < x.transferEndMs,
      );
      const fifo = src.pdReservations
        .filter((x) => x.prefillEndMs <= mid && (x.transferStartMs ?? Number.POSITIVE_INFINITY) > mid)
        .sort(
          (a, b) =>
            (a.transferStartMs ?? Number.POSITIVE_INFINITY) -
              (b.transferStartMs ?? Number.POSITIVE_INFINITY) ||
            a.prefillEndMs - b.prefillEndMs ||
            a.reqId - b.reqId,
        );
      const simLanes = decodeLanes.map((ld) => {
        const c = queryLaneCountsAt(src.bundle, ld, mid);
        return {
          maxSeqs: ld.maxSeqs,
          totalBlocks: ld.totalBlocks,
          totalStateSlots: ld.totalStateSlots,
          usedSeqs: c.usedSeqs,
          usedBlocks: c.usedBlocks,
          usedStateSlots: c.usedStateSlots ?? 0,
        };
      });
      let fits = false;
      let qi = 0;
      for (let k = 0; k < fifo.length; k++) {
        const item = fifo[k]!;
        let choice: (typeof simLanes)[number] | undefined;
        for (const lane of simLanes) {
          if (
            lane.usedSeqs >= lane.maxSeqs ||
            lane.usedBlocks + item.targetBlocks > lane.totalBlocks ||
            (lane.totalStateSlots !== null && lane.usedStateSlots >= lane.totalStateSlots)
          )
            continue;
          if (
            !choice ||
            lane.usedSeqs < choice.usedSeqs ||
            (lane.usedSeqs === choice.usedSeqs && lane.usedBlocks < choice.usedBlocks)
          )
            choice = lane;
        }
        if (choice) {
          choice.usedSeqs++;
          choice.usedBlocks += item.targetBlocks;
          choice.usedStateSlots++;
        }
        if (item.reqId === reqId) {
          fits = choice !== undefined;
          qi = k;
          break;
        }
      }
      const reasons: PdGatewayBlockReason[] = [];
      if (qi > 0) reasons.push("local-queue");
      if (linkBusy) reasons.push("link-busy");
      if (!fits) reasons.push("sequence");
      pushCoalescedWaitSpan(
        spans,
        t0,
        t1,
        fits && linkBusy ? "link-busy" : "d-admission",
        reasons.length > 0 ? reasons : ["sequence"],
      );
    }
  }

  const frozen = Object.freeze(spans);
  byReq.set(reqId, frozen);
  return frozen;
}

export function classifyPdHandoffWaitAt(
  src: WorkbenchPlayableSource,
  reqId: number,
  t: number,
): PdHandoffWaitSpan | null {
  const spans = resolvePdHandoffWaitSpans(src, reqId);
  if (spans.length === 0) return null;
  for (const s of spans) {
    if (s.startMs <= t + 1e-9 && t < s.endMs - 1e-9) return s;
  }
  const first = spans[0]!;
  if (t >= first.startMs - 1e-9 && t <= spans.at(-1)!.endMs + 1e-9) {
    return spans.find((s) => t <= s.endMs + 1e-9) ?? spans.at(-1)!;
  }
  return null;
}

function formatReqLabel(id: number): string {
  return `#${String(id + 1).padStart(2, "0")}`;
}

export function resolveObservationAt(params: {
  readonly src: WorkbenchPlayableSource;
  readonly intent: ObservationIntent;
  readonly laneSteps: readonly LaneStepFact[];
  readonly queues: readonly QueueAtClock[];
  readonly pdGate: PdGateFact | null;
  readonly requestPhases: readonly RequestPhaseV2[];
}): ResolvedObservation {
  const { src, intent, laneSteps, queues, pdGate, requestPhases } = params;
  const { bundle, requests } = src;
  const followedReqId =
    intent.reqId !== null && intent.reqId >= 0 && intent.reqId < requests.length ? intent.reqId : null;

  const activeSteps = laneSteps.filter((st) => st.scheduledTokens > 0);
  const stepByLaneKey = new Map<string, LaneStepFact>(laneSteps.map((st) => [laneKeyString(st.lane), st]));

  const finalize = (
    chosenLane: LaneKey | null,
    reason: FocusReason,
    releasingReqId: number | null = null,
  ): ResolvedObservation => {
    const selectedHostId = chosenLane?.instanceId ?? null;
    const step = chosenLane ? (stepByLaneKey.get(laneKeyString(chosenLane)) ?? null) : null;
    const observedBatchReqIds = Object.freeze(step ? step.members.map((m) => m.reqId) : []);
    const participating =
      followedReqId !== null ? observedBatchReqIds.includes(followedReqId) : observedBatchReqIds.length > 0;

    let explanation: string | null = null;
    if (followedReqId !== null && !participating) {
      const fLabel = formatReqLabel(followedReqId);
      const fPhase = requestPhases[followedReqId] ?? "unarrived";
      const batchStr = observedBatchReqIds.map(formatReqLabel).join(", ") || "空闲";
      if (fPhase === "waiting-handoff") {
        const heldEntry = pdGate?.heldRequests.find((h) => h.reqId === followedReqId);
        if (heldEntry?.state === "waiting-predecessor" && heldEntry.predecessorReqId !== null) {
          explanation = `${fLabel} 正在等待交接队列前序 ${formatReqLabel(heldEntry.predecessorReqId)}；当前观察 ${selectedHostId ?? "D01"} 占位批次（${batchStr}），${fLabel} 未参与本步计算。`;
        } else if (releasingReqId !== null && pdGate?.earliestReleaseMs != null) {
          explanation = `${fLabel} 正在等待交接（预计 ${formatReqLabel(releasingReqId)} 于 ${pdGate.earliestReleaseMs.toFixed(1)} ms 最先释放）；当前观察 ${selectedHostId ?? "D01"} 占位批次（${batchStr}），${fLabel} 未参与本步计算。`;
        } else {
          explanation = `${fLabel} 正在等待交接；当前观察 ${selectedHostId ?? "D01"} 占位批次（${batchStr}），${fLabel} 未参与本步计算。`;
        }
      } else if (fPhase === "local-reserved") {
        explanation = `${fLabel} 已在 ${selectedHostId ?? "P 池"} 预留本地 KV 块并等待下一轮 Token 预算；当前观察 ${selectedHostId ?? "实例"} 在算批次（${batchStr}），${fLabel} 未参与本步计算。`;
      } else {
        explanation = `${fLabel} 当前处于 ${fPhase} 状态，当前观察 ${selectedHostId ?? "实例"} 批次（${batchStr}），${fLabel} 未参与本步计算。`;
      }
    }

    return Object.freeze({
      intent,
      selectedHostId,
      selectedLane: chosenLane,
      followedReqId,
      observedBatchReqIds,
      reason,
      participating,
      releasingReqId,
      explanation,
    });
  };

  // 1. Explicit lane selection
  if (intent.scope === "lane" && intent.lane) {
    const match = bundle.lanes.find(
      (l) => l.lane.instanceId === intent.lane!.instanceId && l.lane.laneIndex === intent.lane!.laneIndex,
    );
    if (match) return finalize(match.lane, "explicit-lane");
  }

  // 2. Explicit host selection
  if (intent.scope === "host" && intent.instanceId) {
    const hostLanes = bundle.lanes.filter((l) => l.lane.instanceId === intent.instanceId);
    if (hostLanes.length > 0) {
      const hostSteps = activeSteps.filter((s) => s.lane.instanceId === intent.instanceId);
      const withFollowed =
        followedReqId !== null
          ? hostSteps.find((s) => s.members.some((m) => m.reqId === followedReqId))
          : undefined;
      const crit = hostSteps.find((s) => s.isCriticalLane) ?? hostSteps[0];
      return finalize((withFollowed ?? crit ?? hostLanes[0]!).lane, "explicit-host");
    }
  }

  if (src.topology === "pd") {
    const pdResMap = new Map(src.pdReservations.map((r) => [r.reqId, r]));

    // 3. poolChoice22 Rule 2: global observation or following blocked handoff head -> observe D slot owner
    if (
      pdGate &&
      pdGate.state === "blocked" &&
      (intent.scope === "global" || (followedReqId !== null && followedReqId === pdGate.headReqId))
    ) {
      const relId = pdGate.earliestReleaseReqId;
      if (relId !== null) {
        const holderStep = activeSteps.find(
          (s) =>
            bundle.lanes.find((l) => laneKeyString(l.lane) === laneKeyString(s.lane))?.role === "decode" &&
            s.members.some((m) => m.reqId === relId),
        );
        if (holderStep) {
          return finalize(holderStep.lane, "blocking-slot-owner", relId);
        }
      }
      const anyDecodeStep = activeSteps.find(
        (s) => bundle.lanes.find((l) => laneKeyString(l.lane) === laneKeyString(s.lane))?.role === "decode",
      );
      if (anyDecodeStep) {
        return finalize(anyDecodeStep.lane, "blocking-slot-owner", pdGate.earliestReleaseReqId);
      }
    }

    // 4. poolChoice22 Rule 3: followed request's active host/lane
    if (followedReqId !== null) {
      const fPhase = requestPhases[followedReqId]!;
      const rv = pdResMap.get(followedReqId);
      if (fPhase === "local-reserved" || fPhase === "prefill" || fPhase === "waiting-peer") {
        if (rv) return finalize(rv.sourceLane, "followed-request");
      }
      if (fPhase === "transferring" || fPhase === "decode-reserved" || fPhase === "decode") {
        if (rv?.targetLane) return finalize(rv.targetLane, "followed-request");
      }
      if (fPhase === "waiting-handoff") {
        const anyDecode =
          activeSteps.find(
            (s) =>
              bundle.lanes.find((l) => laneKeyString(l.lane) === laneKeyString(s.lane))?.role === "decode",
          ) ?? bundle.lanes.find((l) => l.role === "decode");
        if (anyDecode) {
          return finalize(anyDecode.lane, "gate-receiver", pdGate?.earliestReleaseReqId ?? null);
        }
      }
      if (rv) {
        const srcActive = stepByLaneKey.get(laneKeyString(rv.sourceLane));
        if (srcActive && srcActive.scheduledTokens > 0) {
          return finalize(rv.sourceLane, "followed-request");
        }
      }
    }

    // 5. poolChoice22 Rule 4: blocked gate -> active D worker
    if (pdGate && pdGate.state === "blocked") {
      const anyDecodeStep = activeSteps.find(
        (s) => bundle.lanes.find((l) => laneKeyString(l.lane) === laneKeyString(s.lane))?.role === "decode",
      );
      if (anyDecodeStep) return finalize(anyDecodeStep.lane, "gate-receiver", pdGate.earliestReleaseReqId);
    }

    // 6. poolChoice22 Rule 5 & 6: longest active step -> fallback
    if (activeSteps.length > 0) {
      const longest = [...activeSteps].sort(
        (a, b) => b.frameEndMs - b.startMs - (a.frameEndMs - a.startMs),
      )[0]!;
      return finalize(longest.lane, "longest-active-step");
    }
    return finalize(bundle.lanes[0]?.lane ?? null, "idle-fallback");
  }

  // Mixed mode focus resolution (trace20.js lines 174-179)
  if (followedReqId !== null) {
    const flatIdx = src.requestAssignedFlatLane[followedReqId] ?? 0;
    const ld = bundle.lanes[flatIdx] ?? bundle.lanes[0];
    return finalize(ld?.lane ?? null, "followed-request");
  }

  const queueByLane = new Map(queues.map((q) => [laneKeyString(q.lane), q]));
  let bestLane: LaneIndexDescriptor | null = null;
  let bestTuple: readonly [number, number, number, number, number] | null = null;

  for (const ld of bundle.lanes) {
    const k = laneKeyString(ld.lane);
    const st = stepByLaneKey.get(k);
    const q = queueByLane.get(k);
    const tuple: readonly [number, number, number, number, number] = [
      st && st.preemptions.length > 0 ? 1 : 0,
      q ? q.projectedWaiting.length : 0,
      st ? st.computeEndMs - st.startMs : 0,
      st ? st.members.length : 0,
      st && st.scheduledTokens > 0 ? 1 : 0,
    ];
    if (!bestTuple) {
      bestLane = ld;
      bestTuple = tuple;
      continue;
    }
    for (let i = 0; i < 5; i++) {
      if (tuple[i]! > bestTuple[i]!) {
        bestLane = ld;
        bestTuple = tuple;
        break;
      }
      if (tuple[i]! < bestTuple[i]!) break;
    }
  }

  if (!bestLane || !bestTuple || (bestTuple[4] === 0 && bestTuple[1] === 0)) {
    return finalize(bestLane?.lane ?? bundle.lanes[0]?.lane ?? null, "idle-fallback");
  }
  const reason: FocusReason =
    bestTuple[0] > 0 ? "preemption" : bestTuple[1] > 0 ? "queue-pressure" : "longest-active-step";
  return finalize(bestLane.lane, reason);
}

const opFamilyPrefixCache = new WeakMap<CompiledStepClock, Float64Array>();

function getCompiledOpFamilyPrefix(clock: CompiledStepClock): Float64Array {
  let cached = opFamilyPrefixCache.get(clock);
  if (!cached) {
    const ops = clock.operations;
    const prefix = new Float64Array((ops.length + 1) * 9);
    const acc = new Float64Array(9);
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i]!;
      const fi = STEP_OP_FAMILIES.indexOf(op.family);
      if (fi >= 0) acc[fi]! += op.durationMs;
      const base = (i + 1) * 9;
      for (let k = 0; k < 9; k++) prefix[base + k] = acc[k]!;
    }
    cached = prefix;
    opFamilyPrefixCache.set(clock, cached);
  }
  return cached;
}

interface BundleAuxIndex {
  readonly waitingPeerPrefixMs: Float64Array;
  readonly laneWriteInstants: readonly {
    readonly times: Float64Array;
    readonly tokenPrefix: Uint32Array;
  }[];
}

const bundleAuxCache = new WeakMap<PlaybackIndexBundle, BundleAuxIndex>();

function getBundleAuxIndex(bundle: PlaybackIndexBundle): BundleAuxIndex {
  let cached = bundleAuxCache.get(bundle);
  if (!cached) {
    const totalSteps = bundle.stepTimes.length / 4;
    const waitingPeerPrefixMs = new Float64Array(totalSteps + 1);
    let peerAcc = 0;
    for (let s = 0; s < totalSteps; s++) {
      const startMs = bundle.stepTimes[s * 4]!;
      const computeEndMs = bundle.stepTimes[s * 4 + 1]!;
      const frameEndMs = bundle.stepTimes[s * 4 + 2]!;
      const schedToks = bundle.stepMeta[s * 5 + 1]!;
      if (schedToks > 0 && computeEndMs > startMs && frameEndMs > computeEndMs) {
        peerAcc += frameEndMs - computeEndMs;
      }
      waitingPeerPrefixMs[s + 1] = peerAcc;
    }

    const perLaneTimes: number[][] = Array.from({ length: bundle.lanes.length }, () => []);
    const perLaneCounts: number[][] = Array.from({ length: bundle.lanes.length }, () => []);
    const nWrites = bundle.writeTimes.length;
    for (let wi = 0; wi < nWrites; wi++) {
      const t = bundle.writeTimes[wi]!;
      const flatLane = bundle.writeMeta[wi * 3]!;
      if (flatLane < 0 || flatLane >= bundle.lanes.length) continue;
      const tArr = perLaneTimes[flatLane]!;
      const cArr = perLaneCounts[flatLane]!;
      if (tArr.length > 0 && tArr[tArr.length - 1] === t) {
        cArr[cArr.length - 1]! += 1;
      } else {
        tArr.push(t);
        cArr.push(1);
      }
    }

    const laneWriteInstants = perLaneTimes.map((tList, li) => {
      const cList = perLaneCounts[li]!;
      const times = Float64Array.from(tList);
      const tokenPrefix = new Uint32Array(cList.length);
      let sum = 0;
      for (let i = 0; i < cList.length; i++) {
        sum += cList[i]!;
        tokenPrefix[i] = sum;
      }
      return Object.freeze({ times, tokenPrefix });
    });

    cached = Object.freeze({
      waitingPeerPrefixMs,
      laneWriteInstants: Object.freeze(laneWriteInstants),
    });
    bundleAuxCache.set(bundle, cached);
  }
  return cached;
}

function evaluateCumulativeActivityAt(
  src: WorkbenchPlayableSource,
  laneDesc: LaneIndexDescriptor,
  u: number,
  outFamilies: Float64Array,
): number {
  outFamilies.fill(0);
  if (u <= 0 || laneDesc.stepCount === 0) return 0;

  const { bundle } = src;
  const aux = getBundleAuxIndex(bundle);
  // Count of steps on this lane with startMs <= u
  const startedCount = upperBoundStridedFloat64(
    bundle.stepTimes,
    laneDesc.stepOffset,
    laneDesc.stepCount,
    4,
    0,
    u,
  );
  if (startedCount === 0) return 0;

  const lastRel = startedCount - 1;
  const lastFlat = laneDesc.stepOffset + lastRel;
  const baseRow = laneDesc.stepOffset * 9;
  const beforeLastRow = lastFlat * 9;

  for (let fi = 0; fi < 9; fi++) {
    outFamilies[fi] =
      bundle.stepFamilyPrefixMs[beforeLastRow + fi]! - bundle.stepFamilyPrefixMs[baseRow + fi]!;
  }

  let waitingPeerTotal = aux.waitingPeerPrefixMs[lastFlat]! - aux.waitingPeerPrefixMs[laneDesc.stepOffset]!;

  const sStart = bundle.stepTimes[lastFlat * 4]!;
  const sComputeEnd = bundle.stepTimes[lastFlat * 4 + 1]!;
  const sFrameEnd = bundle.stepTimes[lastFlat * 4 + 2]!;
  const schedToks = bundle.stepMeta[lastFlat * 5 + 1]!;
  const stepIndex = bundle.stepMeta[lastFlat * 5]!;

  if (schedToks > 0 && sComputeEnd > sStart) {
    if (u >= sComputeEnd) {
      const afterLastRow = (lastFlat + 1) * 9;
      for (let fi = 0; fi < 9; fi++) {
        outFamilies[fi] =
          bundle.stepFamilyPrefixMs[afterLastRow + fi]! - bundle.stepFamilyPrefixMs[baseRow + fi]!;
      }
      if (sFrameEnd > sComputeEnd) {
        waitingPeerTotal += Math.max(0, Math.min(u, sFrameEnd) - sComputeEnd);
      }
    } else if (u > sStart) {
      const offsetMs = u - sStart;
      const compiled = src.resolveCompiledClock(laneDesc.lane, stepIndex);
      if (compiled && compiled.operations.length > 0) {
        const opPrefix = getCompiledOpFamilyPrefix(compiled);
        const ops = compiled.operations;
        let lo = 0;
        let hi = ops.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (ops[mid]!.endOffsetMs > offsetMs) hi = mid;
          else lo = mid + 1;
        }
        const op = ops[lo]!;
        const opBase = lo * 9;
        for (let fi = 0; fi < 9; fi++) {
          outFamilies[fi]! += opPrefix[opBase + fi]!;
        }
        const activeFi = STEP_OP_FAMILIES.indexOf(op.family);
        if (activeFi >= 0) {
          const partial = Math.max(0, Math.min(op.durationMs, offsetMs - op.startOffsetMs));
          outFamilies[activeFi]! += partial;
        }
      } else {
        const frac = offsetMs / (sComputeEnd - sStart);
        const afterLastRow = (lastFlat + 1) * 9;
        for (let fi = 0; fi < 9; fi++) {
          const stepFam =
            bundle.stepFamilyPrefixMs[afterLastRow + fi]! - bundle.stepFamilyPrefixMs[beforeLastRow + fi]!;
          outFamilies[fi]! += stepFam * frac;
        }
      }
    }
  }

  return waitingPeerTotal;
}

export function queryActivityWindowAt(
  src: WorkbenchPlayableSource,
  laneDesc: LaneIndexDescriptor,
  clockMs: number,
  windowMs: number,
): ActivityWindow {
  const safeWindow = Number.isFinite(windowMs) ? Math.max(0, windowMs) : 320;
  const endMs = Math.max(0, clockMs);
  const startMs = Math.max(0, endMs - safeWindow);
  const spanMs = endMs - startMs;

  const endFams = new Float64Array(9);
  const startFams = new Float64Array(9);
  const endPeer = evaluateCumulativeActivityAt(src, laneDesc, endMs, endFams);
  const startPeer = evaluateCumulativeActivityAt(src, laneDesc, startMs, startFams);

  const familyActiveMs = emptyStepFamilyTotals();
  let sumCompute = 0;
  for (let fi = 0; fi < 9; fi++) {
    const fam = STEP_OP_FAMILIES[fi]!;
    const val = Math.max(0, endFams[fi]! - startFams[fi]!);
    familyActiveMs[fam] = val;
    sumCompute += val;
  }

  const waitingPeerMs = Math.max(0, endPeer - startPeer);
  const idleMs = Math.max(0, spanMs - sumCompute - waitingPeerMs);

  const aux = getBundleAuxIndex(src.bundle);
  const wInst = aux.laneWriteInstants[laneDesc.flatLaneIndex]!;
  const lo = upperBoundStridedFloat64(wInst.times, 0, wInst.times.length, 1, 0, startMs);
  const hi = upperBoundStridedFloat64(wInst.times, 0, wInst.times.length, 1, 0, endMs);
  const writes = Math.max(0, hi - lo);
  const outputTokens = (hi > 0 ? wInst.tokenPrefix[hi - 1]! : 0) - (lo > 0 ? wInst.tokenPrefix[lo - 1]! : 0);

  return Object.freeze({
    startMs,
    endMs,
    lane: laneDesc.lane,
    familyActiveMs: Object.freeze(familyActiveMs) as Readonly<Record<StepOpFamily, number>>,
    waitingPeerMs,
    idleMs,
    writes,
    outputTokens,
  });
}

function buildOperationAndTensorFacts(
  src: WorkbenchPlayableSource,
  laneDesc: LaneIndexDescriptor,
  stepFact: LaneStepFact | null,
  clockMs: number,
): {
  readonly operation: OperationDetail | null;
  readonly tensor: TensorWorkloadFact | null;
} {
  if (!stepFact || stepFact.scheduledTokens <= 0) {
    return { operation: null, tensor: null };
  }

  const compiled =
    stepFact.compiledClockId !== null ? src.resolveCompiledClock(laneDesc.lane, stepFact.stepIndex) : null;
  const located =
    compiled && compiled.operations.length > 0
      ? locateStepOperationAt(compiled, clockMs - stepFact.startMs, stepFact.frameEndMs - stepFact.startMs)
      : null;

  const operation: OperationDetail | null = located
    ? Object.freeze({
        operation: located.operation,
        layer: located.layer,
        located,
        lane: laneDesc.lane,
        stepIndex: stepFact.stepIndex,
        stepStartMs: stepFact.startMs,
        computeEndMs: stepFact.computeEndMs,
        frameEndMs: stepFact.frameEndMs,
        waitingPeerSync: located.waitingPeerSync,
      })
    : null;

  const rolePlan =
    laneDesc.role === "decode" && src.deployment.decodePlan
      ? src.deployment.decodePlan
      : src.deployment.primaryPlan;
  const blockSizeTokens = rolePlan.fourQuestions.q2Capacity.effectiveBlockSize;
  const tpSize = rolePlan.inputSummary.tpSize;
  const kvBytes = kvDtypeBytes(rolePlan.inputSummary.kvCacheDtype, rolePlan.wave4Arch.hasMla);
  const fallbackMoeLayerIdx = rolePlan.spec.layers.findIndex((l) => l.mlp?.kind === "moe");
  const layerIdx = located ? located.layer.layerIndex : fallbackMoeLayerIdx >= 0 ? fallbackMoeLayerIdx : 0;
  const layerSpec = rolePlan.spec.layers[layerIdx];
  const att = layerSpec?.attention;
  const mlp = layerSpec?.mlp;

  let prefillPositions = 0;
  let decodePositions = 0;
  let rebuildPositions = 0;
  let logicalKvPositionsBefore = 0;
  let logicalKvPositionsAfter = 0;

  const perRequest: TensorWorkloadRequestSlice[] = stepFact.members.map((m) => {
    if (m.phase === "prefill") prefillPositions += m.scheduledPositions;
    else if (m.phase === "decode") decodePositions += m.scheduledPositions;
    else rebuildPositions += m.scheduledPositions;
    logicalKvPositionsBefore += m.prefixBefore;
    logicalKvPositionsAfter += m.processedAfter;

    return Object.freeze({
      reqId: m.reqId,
      queryPositions: m.scheduledPositions,
      prefixBefore: m.prefixBefore,
      processedAfter: m.processedAfter,
      allocatedBlocks: m.blocksDuring,
      allocatedCapacityTokens: m.blocksDuring * blockSizeTokens,
    });
  });

  const modelHeads = att
    ? att.kind === "linear_kda"
      ? (att.linearNumValueHeads ?? att.numHeads)
      : att.numHeads
    : null;
  const billedHeadsPerRank = modelHeads !== null ? modelHeads / Math.max(1, tpSize) : null;

  const expertOp =
    located && mlp?.kind === "moe"
      ? located.layer.operations.find(
          (o) => o.semanticOp === "expert_gate_up" || o.semanticOp === "expert_fused",
        )
      : undefined;

  const attCoreOp = located
    ? located.layer.operations.find((o) => o.semanticOp === "attention_core")
    : undefined;
  let estimatedKvReadBytes: number | null = null;
  let kvReadEvidence: EvidenceKind = "unavailable";

  if (att && att.kind !== "linear_kda" && attCoreOp && attCoreOp.basis === "estimate") {
    const cap = att.sparseTopK ?? att.slidingWindow ?? Infinity;
    let reads = 0;
    for (const m of stepFact.members) {
      if (m.phase === "decode") {
        reads += Math.min(m.processedAfter, cap);
      } else {
        causalPairs(m.prefixBefore, m.scheduledPositions, cap);
        reads += Math.min(m.prefixBefore, cap) + m.scheduledPositions;
      }
    }
    const { localKvDim } = getPerRankKvHeadLayout(att, tpSize);
    const storage = att.kvLoraRank
      ? mlaSlotBytes(att, kvBytes, undefined, rolePlan.inputSummary.kvCacheDtype)
      : 2 * localKvDim * kvBytes;
    estimatedKvReadBytes = reads * storage;
    kvReadEvidence = "modeled-cost";
  }

  const tensor: TensorWorkloadFact = Object.freeze({
    lane: laneDesc.lane,
    stepIndex: stepFact.stepIndex,
    layerIndex: layerIdx,
    scheduledTokens: stepFact.scheduledTokens,
    prefillPositions,
    decodePositions,
    rebuildPositions,
    perRequest: Object.freeze(perRequest),
    queryRows: stepFact.scheduledTokens,
    logicalKvPositionsBefore,
    logicalKvPositionsAfter,
    modelHeads,
    billedHeadsPerRank,
    sparseTopK: att?.sparseTopK ?? null,
    reusedIndexFrom: att?.reusedIndexFrom ?? null,
    expertCount: mlp?.kind === "moe" ? mlp.numExperts : null,
    selectedExpertCount: mlp?.kind === "moe" ? mlp.topK : null,
    sharedExpertCount: mlp?.kind === "moe" ? mlp.numSharedExperts : null,
    expertRows: expertOp ? expertOp.rows : null,
    actualExpertIds: null,
    estimatedKvReadBytes,
    kvReadEvidence,
  });

  return { operation, tensor };
}

function queryWritesSincePrevious(
  bundle: PlaybackIndexBundle,
  previousClockMs: number | null,
  clockMs: number,
): readonly TokenWriteEvent[] {
  if (previousClockMs === null || !(clockMs > previousClockMs)) {
    return Object.freeze([]);
  }
  const n = bundle.writeTimes.length;
  const fromIdx = upperBoundStridedFloat64(bundle.writeTimes, 0, n, 1, 0, previousClockMs);
  const toIdx = upperBoundStridedFloat64(bundle.writeTimes, 0, n, 1, 0, clockMs);
  if (toIdx <= fromIdx) return Object.freeze([]);

  const out: TokenWriteEvent[] = [];
  for (let i = fromIdx; i < toIdx; i++) {
    const reqId = bundle.writeRequestIds[i]!;
    const ord = bundle.writeOrdinals[i]!;
    const flatLane = bundle.writeMeta[i * 3]!;
    const stepIndex = bundle.writeMeta[i * 3 + 1]!;
    const phaseCode = bundle.writeMeta[i * 3 + 2]!;
    const lane = bundle.lanes[flatLane]?.lane ?? Object.freeze({ instanceId: "A01", laneIndex: 0 });
    out.push(
      Object.freeze({
        eventId: i,
        timeMs: bundle.writeTimes[i]!,
        reqId,
        lane,
        stepIndex,
        phase: COMPUTE_PHASES[phaseCode] ?? "decode",
        outputOrdinal: ord,
        isFirstToken: ord === 1,
        isFinalToken: false,
      }),
    );
  }
  return Object.freeze(out);
}

/* ==========================================================================
   Deterministic addressable KV block grids at clock (Round 2 §3 / §4)
   ========================================================================== */

const allocationsByLaneCache = new WeakMap<
  readonly KvBlockAllocationRecord[],
  readonly (readonly KvBlockAllocationRecord[])[]
>();

function indexAllocationsByLane(
  records: readonly KvBlockAllocationRecord[],
  laneCount: number,
): readonly (readonly KvBlockAllocationRecord[])[] {
  const cached = allocationsByLaneCache.get(records);
  if (cached && cached.length === laneCount) return cached;
  const byLane: KvBlockAllocationRecord[][] = Array.from({ length: laneCount }, () => []);
  for (const rec of records) byLane[rec.flatLaneIndex]?.push(rec);
  allocationsByLaneCache.set(records, byLane);
  return byLane;
}

const pdReservationIndexCache = new WeakMap<
  readonly PdReservationFact[],
  ReadonlyMap<number, PdReservationFact>
>();

function indexPdReservations(rvs: readonly PdReservationFact[]): ReadonlyMap<number, PdReservationFact> {
  let idx = pdReservationIndexCache.get(rvs);
  if (!idx) {
    idx = new Map(rvs.map((rv) => [rv.reqId, rv]));
    pdReservationIndexCache.set(rvs, idx);
  }
  return idx;
}

interface ActiveLease {
  readonly generation: number;
  readonly transferId: number | null;
  readonly blockIds: readonly number[];
}

/** Active leases per lane at `t` (`allocMs <= t < freeMs`), logical-block ordered. */
function activeLeasesAt(
  byLane: readonly (readonly KvBlockAllocationRecord[])[],
  t: number,
): readonly ReadonlyMap<number, ActiveLease>[] {
  return byLane.map((records) => {
    const parts = new Map<number, KvBlockAllocationRecord[]>();
    for (const rec of records) {
      if (rec.allocMs <= t && t < rec.freeMs) {
        const list = parts.get(rec.reqId) ?? [];
        list.push(rec);
        parts.set(rec.reqId, list);
      }
    }
    const out = new Map<number, ActiveLease>();
    for (const [reqId, list] of parts) {
      list.sort((a, b) => a.firstLogicalBlock - b.firstLogicalBlock);
      out.set(reqId, {
        generation: list[0]!.generation,
        transferId: list[0]!.transferId,
        blockIds: list.flatMap((r) => r.blockIds),
      });
    }
    return out;
  });
}

function clamp01(x: number): number {
  return Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0;
}

export function queryKvBlockGridsAt(
  src: WorkbenchPlayableSource,
  t: number,
  requestPhases: readonly RequestPhaseV2[],
): readonly LaneKvBlockGridSnapshot[] {
  const { bundle } = src;
  const byLane = indexAllocationsByLane(src.kvBlockAllocations, bundle.lanes.length);
  const active = activeLeasesAt(byLane, t);
  const pdIdx = src.topology === "pd" ? indexPdReservations(src.pdReservations) : null;
  const flatByKey = new Map(bundle.lanes.map((ld) => [laneKeyString(ld.lane), ld.flatLaneIndex]));
  const peerIds = (lane: LaneKey | null, reqId: number): readonly number[] => {
    if (!lane) return [];
    const flat = flatByKey.get(laneKeyString(lane));
    return flat === undefined ? [] : (active[flat]?.get(reqId)?.blockIds ?? []);
  };

  return Object.freeze(
    bundle.lanes.map((ld): LaneKvBlockGridSnapshot => {
      const cap = ld.totalBlocks;
      const owners = new Array<number>(cap).fill(-1);
      const states = new Array<KvBlockState>(cap).fill("free");
      const spans: RequestKvBlockSpan[] = [];
      let computing = 0;
      let reserved = 0;
      let held = 0;
      let receiving = 0;
      const leases = active[ld.flatLaneIndex] ?? new Map<number, ActiveLease>();
      const reqIds = [...leases.keys()].sort((a, b) => a - b);

      for (const reqId of reqIds) {
        const lease = leases.get(reqId)!;
        const rv = pdIdx?.get(reqId);
        if (ld.role === "decode" && rv) {
          const xferEnd = rv.transferEndMs ?? Number.NEGATIVE_INFINITY;
          const xferStart = rv.transferStartMs ?? rv.targetReserveMs ?? xferEnd;
          const peerInstanceId = rv.sourceLane.instanceId;
          const peer = peerIds(rv.sourceLane, reqId);
          if (t < xferStart) {
            // Destination reserved before RDMA READ begins: all target blocks are reserved.
            for (const id of lease.blockIds) {
              owners[id] = reqId;
              states[id] = "reserved";
            }
            reserved += lease.blockIds.length;
            spans.push(
              Object.freeze({
                reqId,
                state: "reserved",
                blockIds: Object.freeze([...lease.blockIds]),
                blockCount: lease.blockIds.length,
                generation: lease.generation,
                ...(lease.transferId !== null ? { transferId: lease.transferId } : {}),
                peerInstanceId,
                ...(peer.length > 0 ? { peerBlockIds: Object.freeze([...peer]) } : {}),
              }),
            );
            continue;
          }
          if (t < xferEnd) {
            // P1-02: strictly separate copied prefix payload blocks (`receiving`) from output growth reservation (`reserved`).
            const payloadCount = Math.min(lease.blockIds.length, rv.payloadTargetBlocks ?? rv.sourceBlocks);
            const payloadBlockIds = lease.blockIds.slice(0, payloadCount);
            const growthBlockIds = lease.blockIds.slice(payloadCount);
            const payloadStart = rv.payloadStartMs ?? xferStart;
            const payloadEnd = rv.payloadEndMs ?? xferEnd;
            const receiveProgress01 =
              payloadEnd > payloadStart ? clamp01((t - payloadStart) / (payloadEnd - payloadStart)) : 1;

            if (payloadBlockIds.length > 0) {
              for (const id of payloadBlockIds) {
                owners[id] = reqId;
                states[id] = "receiving";
              }
              receiving += payloadBlockIds.length;
              spans.push(
                Object.freeze({
                  reqId,
                  state: "receiving",
                  blockIds: Object.freeze(payloadBlockIds),
                  blockCount: payloadBlockIds.length,
                  generation: lease.generation,
                  ...(lease.transferId !== null ? { transferId: lease.transferId } : {}),
                  peerInstanceId,
                  ...(peer.length > 0 ? { peerBlockIds: Object.freeze([...peer]) } : {}),
                  receiveProgress01,
                }),
              );
            }
            if (growthBlockIds.length > 0) {
              for (const id of growthBlockIds) {
                owners[id] = reqId;
                states[id] = "reserved";
              }
              reserved += growthBlockIds.length;
              spans.push(
                Object.freeze({
                  reqId,
                  state: "reserved",
                  blockIds: Object.freeze(growthBlockIds),
                  blockCount: growthBlockIds.length,
                  generation: lease.generation,
                  ...(lease.transferId !== null ? { transferId: lease.transferId } : {}),
                  peerInstanceId,
                }),
              );
            }
            continue;
          }
          // Transfer complete: all destination blocks are now live decode KV blocks.
          for (const id of lease.blockIds) {
            owners[id] = reqId;
            states[id] = "decode";
          }
          computing += lease.blockIds.length;
          spans.push(
            Object.freeze({
              reqId,
              state: "decode",
              blockIds: Object.freeze([...lease.blockIds]),
              blockCount: lease.blockIds.length,
              generation: lease.generation,
              ...(lease.transferId !== null ? { transferId: lease.transferId } : {}),
              peerInstanceId,
              ...(peer.length > 0 ? { peerBlockIds: Object.freeze([...peer]) } : {}),
            }),
          );
          continue;
        }

        let state: Exclude<KvBlockState, "free">;
        let peerInstanceId: string | undefined;
        let peer: readonly number[] = [];
        if (ld.role === "prefill" && rv) {
          state = t < rv.prefillStartMs ? "reserved" : t < rv.prefillEndMs ? "prefill" : "held";
          if (rv.targetReserveMs !== null && t >= rv.targetReserveMs && rv.targetLane) {
            peerInstanceId = rv.targetLane.instanceId;
            const targetAll = peerIds(rv.targetLane, reqId);
            const payloadCount = Math.min(targetAll.length, rv.payloadTargetBlocks ?? rv.sourceBlocks);
            peer = targetAll.slice(0, payloadCount);
          }
        } else {
          const req = src.requests[reqId];
          const emitted = req ? countWritesUpTo(req.writeTimestampsMs, t) : 0;
          const phase = requestPhases[reqId];
          state = emitted > 0 && phase !== "rebuild" && phase !== "preempted" ? "decode" : "prefill";
        }

        for (const id of lease.blockIds) {
          owners[id] = reqId;
          states[id] = state;
        }
        const n = lease.blockIds.length;
        if (state === "prefill" || state === "decode") computing += n;
        else if (state === "reserved") reserved += n;
        else if (state === "held") held += n;
        else receiving += n;

        spans.push(
          Object.freeze({
            reqId,
            state,
            blockIds: Object.freeze([...lease.blockIds]),
            blockCount: n,
            generation: lease.generation,
            ...(lease.transferId !== null ? { transferId: lease.transferId } : {}),
            ...(peerInstanceId !== undefined ? { peerInstanceId } : {}),
            ...(peer.length > 0 ? { peerBlockIds: Object.freeze([...peer]) } : {}),
          }),
        );
      }

      const used = computing + reserved + held + receiving;
      return Object.freeze({
        instanceId: ld.lane.instanceId,
        laneIndex: ld.lane.laneIndex,
        role: ld.role,
        capacityBlocks: cap,
        usedBlocks: used,
        computingBlocks: computing,
        reservedBlocks: reserved,
        heldBlocks: held,
        receivingBlocks: receiving,
        freeBlocks: cap - used,
        blockOwnerBySlot: Object.freeze(owners),
        blockStateBySlot: Object.freeze(states),
        requestSpans: Object.freeze(spans),
      });
    }),
  );
}

/* ==========================================================================
   V23 pluggable gateway snapshot at clock (Zone B control spine)
   ========================================================================== */

function gatewayCandidatesAt(
  src: WorkbenchPlayableSource,
  trace: PdGatewayTrace,
  pool: "prefill" | "decode",
  t: number,
  resources: readonly LaneResourceSnapshot[],
  grids: readonly LaneKvBlockGridSnapshot[],
  decisionsSoFar: readonly PdGatewayDecision[],
  pdIdx: ReadonlyMap<number, PdReservationFact>,
  activeDecodeLinkInstances: ReadonlySet<string>,
): readonly PdGatewayCandidate[] {
  const role = pool === "prefill" ? "prefill" : "decode";
  const poolDecisions = trace.decisions.filter((d) => d.phase === pool);
  // Round-robin order exactly as the kernel enumerates its lanes (first recorded decision).
  const laneOrder =
    poolDecisions[0]?.candidates.map((c) => c.laneId) ??
    src.bundle.lanes.filter((ld) => ld.role === role).map((ld) => laneKeyString(ld.lane));
  const ordinal = decisionsSoFar.length;
  const latest = decisionsSoFar.at(-1) ?? null;
  const demand = latest?.demandBlocks ?? 0;
  const waitingByLane = new Map<string, number>();
  for (const d of decisionsSoFar) {
    const rv = pdIdx.get(d.requestId);
    const admitMs = pool === "prefill" ? rv?.sourceReserveMs : rv?.targetReserveMs;
    if (admitMs === undefined || admitMs === null || admitMs > t) {
      waitingByLane.set(d.selectedLaneId, (waitingByLane.get(d.selectedLaneId) ?? 0) + 1);
    }
  }
  const resByKey = new Map(resources.map((r) => [laneKeyString(r.lane), r]));
  const gridByKey = new Map(grids.map((g) => [`${g.instanceId}#${g.laneIndex}`, g]));
  const n = Math.max(1, laneOrder.length);

  return Object.freeze(
    laneOrder.flatMap((laneId, idx): PdGatewayCandidate[] => {
      const res = resByKey.get(laneId);
      if (!res) return [];
      const grid = gridByKey.get(laneId);
      const waiting = waitingByLane.get(laneId) ?? 0;
      const heldBlocks = grid?.heldBlocks ?? 0;
      const score = scorePdGatewayCandidate(
        {
          waiting,
          running: res.usedSeqs,
          held: res.heldSeqs,
          usedBlocks: res.usedBlocks,
          capacityBlocks: res.totalBlocks,
        },
        trace.config.apiReplicas,
      );
      const blockedBy: PdGatewayBlockReason[] = [];
      if (waiting > 0) blockedBy.push("local-queue");
      if (pool === "decode" && activeDecodeLinkInstances.has(res.lane.instanceId)) {
        blockedBy.push("link-busy");
      }
      if (res.usedSeqs >= res.maxSeqs) blockedBy.push("sequence");
      if (res.totalStateSlots !== null && (res.usedStateSlots ?? 0) >= res.totalStateSlots)
        blockedBy.push("state");
      if (res.usedBlocks + demand > res.totalBlocks) blockedBy.push("kv");
      return [
        Object.freeze({
          instanceId: res.lane.instanceId,
          laneId,
          laneIndex: res.lane.laneIndex,
          pool,
          waiting,
          running: res.usedSeqs,
          held: res.heldSeqs,
          inflight: score.inflight,
          usedBlocks: res.usedBlocks,
          heldBlocks,
          capacityBlocks: res.totalBlocks,
          baseScore: score.baseScore,
          kvPenalty: score.kvPenalty,
          score: score.score,
          rrNextRank: (idx - (ordinal % n) + n) % n,
          admissibleNow: blockedBy.length === 0,
          blockedBy: Object.freeze(blockedBy),
        }),
      ];
    }),
  );
}

export function queryPdGatewayAt(
  src: WorkbenchPlayableSource,
  t: number,
  resources: readonly LaneResourceSnapshot[],
  grids: readonly LaneKvBlockGridSnapshot[],
  pdGate?: PdGateFact | null,
  observation?: ObservationIntent,
): PdGatewaySnapshotAtClock | null {
  const trace = src.pdGateway;
  if (src.topology !== "pd" || !trace) return null;
  const pdIdx = indexPdReservations(src.pdReservations);
  const pDecisions = trace.decisions.filter((d) => d.phase === "prefill" && d.timeMs <= t);
  const dDecisions = trace.decisions.filter((d) => d.phase === "decode" && d.timeMs <= t);
  const dOrdinalByReq = new Map(
    trace.decisions.filter((d) => d.phase === "decode").map((d) => [d.requestId, d.ordinal]),
  );
  const transferIdByReq = buildPdTransferIdMap(src.pdReservations);
  const gridByKey = new Map(grids.map((g) => [`${g.instanceId}#${g.laneIndex}`, g]));
  const allSpanIds = (lane: LaneKey | null, reqId: number): readonly number[] => {
    if (!lane) return [];
    const g = gridByKey.get(laneKeyString(lane));
    if (!g) return [];
    const ids: number[] = [];
    for (const s of g.requestSpans) {
      if (s.reqId === reqId) ids.push(...s.blockIds);
    }
    return ids;
  };
  const spanIdsByState = (
    lane: LaneKey | null,
    reqId: number,
    state: Exclude<KvBlockState, "free">,
  ): readonly number[] =>
    lane
      ? (gridByKey.get(laneKeyString(lane))?.requestSpans.find((s) => s.reqId === reqId && s.state === state)
          ?.blockIds ?? [])
      : [];

  const dispatchingToPReqIds: number[] = [];
  const prefillWaitingByInstanceMutable: Record<string, number[]> = {};
  for (const ld of src.bundle.lanes) {
    if (ld.role === "prefill") prefillWaitingByInstanceMutable[ld.lane.instanceId] = [];
  }
  for (const d of pDecisions) {
    const admitMs = pdIdx.get(d.requestId)?.sourceReserveMs ?? Number.POSITIVE_INFINITY;
    if (admitMs > t) {
      dispatchingToPReqIds.push(d.requestId);
      const list = prefillWaitingByInstanceMutable[d.selectedInstanceId] ?? [];
      list.push(d.requestId);
      prefillWaitingByInstanceMutable[d.selectedInstanceId] = list;
    }
  }
  const prefillWaitingByInstance: Record<string, readonly number[]> = {};
  for (const [instId, list] of Object.entries(prefillWaitingByInstanceMutable)) {
    prefillWaitingByInstance[instId] = Object.freeze(list);
  }

  const awaitingD = src.pdReservations.filter(
    (rv) => rv.prefillEndMs <= t && (rv.targetReserveMs === null || t < rv.targetReserveMs),
  );
  const paramsReturnedReqIds = [...awaitingD]
    .sort(
      (a, b) =>
        (dOrdinalByReq.get(a.reqId) ?? Number.MAX_SAFE_INTEGER) -
          (dOrdinalByReq.get(b.reqId) ?? Number.MAX_SAFE_INTEGER) ||
        a.prefillEndMs - b.prefillEndMs ||
        a.reqId - b.reqId,
    )
    .map((rv) => rv.reqId);
  const waitingDecodeAdmissionReqIds = [...awaitingD]
    .sort(
      (a, b) =>
        (a.targetReserveMs ?? Number.POSITIVE_INFINITY) - (b.targetReserveMs ?? Number.POSITIVE_INFINITY) ||
        a.reqId - b.reqId,
    )
    .map((rv) => rv.reqId);

  const activeTransfers: PdActiveTransferAtClock[] = [];
  const activeDecodeLinkInstances = new Set<string>();
  const recentCompleted: PdTransferRecord[] = [];
  for (const rv of src.pdReservations) {
    if (rv.targetReserveMs === null || rv.transferEndMs === null || !rv.targetLane) continue;
    const ackDoneMs = rv.ackDoneMs ?? rv.transferEndMs;
    if (ackDoneMs <= t && rv.leaseToken && rv.protocolSteps && rv.protocolSteps.length > 0) {
      recentCompleted.push(
        Object.freeze({
          transferId: rv.transferId ?? transferIdByReq.get(rv.reqId) ?? 0,
          reqId: rv.reqId,
          token: rv.leaseToken,
          sourceWorkerIndex: Math.max(0, Number(rv.sourceLane.instanceId.slice(1)) - 1),
          sourceLaneIndex: rv.sourceLane.laneIndex,
          targetWorkerIndex: Math.max(0, Number(rv.targetLane.instanceId.slice(1)) - 1),
          targetLaneIndex: rv.targetLane.laneIndex,
          sourceBlocks: rv.sourceBlocks,
          targetBlocks: rv.targetBlocks,
          payloadTargetBlocks: rv.payloadTargetBlocks ?? Math.min(rv.targetBlocks, rv.sourceBlocks),
          growthReservedBlocks:
            rv.growthReservedBlocks ??
            Math.max(
              0,
              rv.targetBlocks - (rv.payloadTargetBlocks ?? Math.min(rv.targetBlocks, rv.sourceBlocks)),
            ),
          payloadBytes: rv.payloadBytes,
          targetReserveMs: rv.targetReserveMs,
          readIssuedMs: rv.readIssuedMs ?? rv.transferStartMs ?? rv.targetReserveMs,
          payloadStartMs: rv.payloadStartMs ?? (rv.transferStartMs ?? rv.targetReserveMs) + trace.overheadMs,
          payloadEndMs: rv.payloadEndMs ?? rv.transferEndMs,
          ackDoneMs,
          protocolSteps: rv.protocolSteps,
        }),
      );
    }
    if (!(rv.targetReserveMs <= t && t < ackDoneMs)) continue;
    activeDecodeLinkInstances.add(rv.targetLane.instanceId);
    const readIssuedMs = rv.readIssuedMs ?? rv.transferStartMs ?? rv.targetReserveMs;
    const payloadStartMs = rv.payloadStartMs ?? readIssuedMs + trace.overheadMs;
    const payloadEndMs = rv.payloadEndMs ?? ackDoneMs;
    // P1-03: derive transfer phase strictly from real event timestamps (never fake 96% DONE!).
    const phase: PdTransferPhase =
      t < readIssuedMs
        ? "target-reserved"
        : t < payloadStartMs
          ? "read-issued"
          : t < payloadEndMs
            ? "reading"
            : "done-pending";
    const span = payloadEndMs - payloadStartMs;
    const progress01 =
      phase === "reading"
        ? span > 0
          ? clamp01((t - payloadStartMs) / span)
          : 1
        : phase === "done-pending"
          ? 1
          : 0;
    const sourceBlockIds = allSpanIds(rv.sourceLane, rv.reqId);
    const payloadDestinationBlockIds =
      phase === "target-reserved"
        ? allSpanIds(rv.targetLane, rv.reqId).slice(
            0,
            Math.min(rv.targetBlocks, rv.payloadTargetBlocks ?? rv.sourceBlocks),
          )
        : spanIdsByState(rv.targetLane, rv.reqId, "receiving");
    const growthReservedBlockIds =
      phase === "target-reserved"
        ? allSpanIds(rv.targetLane, rv.reqId).slice(
            Math.min(rv.targetBlocks, rv.payloadTargetBlocks ?? rv.sourceBlocks),
          )
        : spanIdsByState(rv.targetLane, rv.reqId, "reserved");
    const destinationBlockIds = [...payloadDestinationBlockIds, ...growthReservedBlockIds];

    activeTransfers.push(
      Object.freeze({
        transferId: rv.transferId ?? transferIdByReq.get(rv.reqId) ?? 0,
        reqId: rv.reqId,
        phase,
        leaseToken: rv.leaseToken ?? null,
        sourceInstanceId: rv.sourceLane.instanceId,
        sourceLane: rv.sourceLane,
        targetInstanceId: rv.targetLane.instanceId,
        targetLane: rv.targetLane,
        sourceBlocks: rv.sourceBlocks,
        targetBlocks: rv.targetBlocks,
        sourceBlockIds: Object.freeze([...sourceBlockIds]),
        destinationBlockIds: Object.freeze(destinationBlockIds),
        payloadDestinationBlockIds: Object.freeze([...payloadDestinationBlockIds]),
        growthReservedBlockIds: Object.freeze([...growthReservedBlockIds]),
        startMs: readIssuedMs,
        endMs: ackDoneMs,
        readIssuedMs,
        payloadStartMs,
        payloadEndMs,
        ackDoneMs,
        progress01,
        effectiveGiBps: phase === "reading" ? trace.payloadGiBps : 0,
        payloadBytes: rv.payloadBytes,
        transferredBytes: rv.payloadBytes * progress01,
        ...(rv.protocolSteps ? { protocolSteps: rv.protocolSteps } : {}),
      }),
    );
  }
  activeTransfers.sort((a, b) => a.startMs - b.startMs || a.transferId - b.transferId);

  // P1-05: single query-resolved focus transferId (followed req -> selected instance -> earliest active transfer).
  let selectedTransferId: number | null = null;
  if (activeTransfers.length > 0) {
    const byReq =
      observation?.reqId !== null && observation?.reqId !== undefined
        ? activeTransfers.find((x) => x.reqId === observation.reqId)
        : undefined;
    const byInst =
      !byReq && observation?.instanceId !== null && observation?.instanceId !== undefined
        ? activeTransfers.find(
            (x) =>
              x.sourceInstanceId === observation.instanceId || x.targetInstanceId === observation.instanceId,
          )
        : undefined;
    selectedTransferId = (byReq ?? byInst ?? activeTransfers[0]!).transferId;
  }

  recentCompleted.sort((a, b) => b.ackDoneMs - a.ackDoneMs || b.transferId - a.transferId);
  const recentCompletedTransfers = Object.freeze(recentCompleted.slice(0, 4));

  // P1-05: ⑥ streaming strictly requires real post-TTFT output in-flight (`firstTokenMs <= t && t < endMs`).
  const streamingViaGatewayReqIds: number[] = [];
  const streamingInstSet = new Set<string>();
  for (const r of src.requests) {
    if (r.firstTokenMs <= t && t < r.endMs) {
      streamingViaGatewayReqIds.push(r.id);
      const dInst = pdIdx.get(r.id)?.targetLane?.instanceId ?? r.decodeInstanceId;
      if (dInst) streamingInstSet.add(dInst);
    }
  }
  const streamingFromInstanceIds = Object.freeze([...streamingInstSet].sort());

  const livePrefillCandidates = gatewayCandidatesAt(
    src,
    trace,
    "prefill",
    t,
    resources,
    grids,
    pDecisions,
    pdIdx,
    activeDecodeLinkInstances,
  );
  const liveDecodeCandidates = gatewayCandidatesAt(
    src,
    trace,
    "decode",
    t,
    resources,
    grids,
    dDecisions,
    pdIdx,
    activeDecodeLinkInstances,
  );
  const latestPrefillDecision = pDecisions.at(-1) ?? null;
  const latestDecodeDecision = dDecisions.at(-1) ?? null;
  const latestPrefillDecisionAtClock =
    latestPrefillDecision &&
    (Math.abs(latestPrefillDecision.timeMs - t) <= 1e-6 ||
      dispatchingToPReqIds.includes(latestPrefillDecision.requestId))
      ? latestPrefillDecision
      : null;
  const latestDecodeDecisionAtClock =
    latestDecodeDecision &&
    (Math.abs(latestDecodeDecision.timeMs - t) <= 1e-6 ||
      waitingDecodeAdmissionReqIds.includes(latestDecodeDecision.requestId))
      ? latestDecodeDecision
      : null;

  const decodeGatesByInstance = pdGate?.decodeGatesByInstance ?? Object.freeze([]);

  // P2-08: idle corridor pair binds to the head waiting handoff's true (sourceP, targetD), never hardcoded P01->D01.
  let idleCorridorPair: PdIdleCorridorPair | null = null;
  if (activeTransfers.length === 0) {
    if (pdGate?.idleCorridorPair) {
      idleCorridorPair = pdGate.idleCorridorPair;
    } else if (waitingDecodeAdmissionReqIds.length > 0) {
      const headId = waitingDecodeAdmissionReqIds[0]!;
      const headRv = pdIdx.get(headId);
      if (headRv?.targetLane) {
        idleCorridorPair = Object.freeze({
          sourceInstanceId: headRv.sourceLane.instanceId,
          targetInstanceId: headRv.targetLane.instanceId,
          waitingReqId: headId,
        });
      }
    } else if (latestDecodeDecision) {
      const rv = pdIdx.get(latestDecodeDecision.requestId);
      if (rv?.targetLane) {
        idleCorridorPair = Object.freeze({
          sourceInstanceId: rv.sourceLane.instanceId,
          targetInstanceId: rv.targetLane.instanceId,
          waitingReqId: null,
        });
      }
    } else {
      const firstP = src.bundle.lanes.find((ld) => ld.role === "prefill")?.lane.instanceId;
      const firstD = src.bundle.lanes.find((ld) => ld.role === "decode")?.lane.instanceId;
      if (firstP && firstD) {
        idleCorridorPair = Object.freeze({
          sourceInstanceId: firstP,
          targetInstanceId: firstD,
          waitingReqId: null,
        });
      }
    }
  }

  return Object.freeze({
    config: trace.config,
    prefillOrdinal: pDecisions.length,
    handoffOrdinal: dDecisions.length,
    prefillCandidates: livePrefillCandidates,
    decodeCandidates: liveDecodeCandidates,
    livePrefillCandidates,
    liveDecodeCandidates,
    latestPrefillDecision,
    latestDecodeDecision,
    latestPrefillDecisionAtClock,
    latestDecodeDecisionAtClock,
    dispatchingToPReqIds: Object.freeze(dispatchingToPReqIds),
    prefillWaitingByInstance: Object.freeze(prefillWaitingByInstance),
    paramsReturnedReqIds: Object.freeze(paramsReturnedReqIds),
    waitingDecodeAdmissionReqIds: Object.freeze(waitingDecodeAdmissionReqIds),
    decodeGatesByInstance,
    activeTransfers: Object.freeze(activeTransfers),
    selectedTransferId,
    recentCompletedTransfers,
    streamingViaGatewayReqIds: Object.freeze(streamingViaGatewayReqIds),
    streamingFromInstanceIds,
    queueCounts: Object.freeze({
      gatewayIngress: 0,
      prefillLocal: dispatchingToPReqIds.length,
      decodeHandoff: waitingDecodeAdmissionReqIds.length,
    }),
    idleCorridorPair,
    linkGiBps: trace.payloadGiBps,
  });
}

/* ==========================================================================
   Deterministic P/D showcase frames (gated hold + live RDMA transfer)
   ========================================================================== */

function toPlayableSource(input: WorkbenchSimulationRun | WorkbenchPlayableSource): WorkbenchPlayableSource {
  return "bundle" in input && "resolveCompiledClock" in input
    ? input
    : createPlayableSourceFromLedger(getOrBuildWorkbenchV2Ledger(input));
}

function heldBlocksByInstanceAt(src: WorkbenchPlayableSource, t: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const ld of src.bundle.lanes) if (ld.role === "prefill") out[ld.lane.instanceId] = 0;
  for (const rv of src.pdReservations) {
    if (rv.prefillEndMs <= t && t < rv.sourceKvReleaseMs) {
      out[rv.sourceLane.instanceId] = (out[rv.sourceLane.instanceId] ?? 0) + rv.sourceBlocks;
    }
  }
  return out;
}

function usedByInstanceAt(resources: readonly LaneResourceSnapshot[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of resources) out[r.lane.instanceId] = (out[r.lane.instanceId] ?? 0) + r.usedBlocks;
  return out;
}

function requestPhasesAt(src: WorkbenchPlayableSource, t: number): RequestPhaseV2[] {
  return src.requests.map((r) => resolveRequestPhaseAtClock(src.bundle, r, t));
}

function pdEventTimes(src: WorkbenchPlayableSource): readonly number[] {
  const set = new Set<number>();
  for (const rv of src.pdReservations) {
    for (const ts of [
      rv.sourceReserveMs,
      rv.prefillEndMs,
      rv.targetReserveMs,
      rv.transferStartMs,
      rv.transferEndMs,
      rv.decodeEndMs,
    ]) {
      if (ts !== null && Number.isFinite(ts)) set.add(ts);
    }
  }
  return [...set].sort((a, b) => a - b);
}

/**
 * True global P-pool held-block peak frame (P2-06): returns the exact instant where
 * `Σ_P heldBlocks_P(t)` reaches its global maximum (`report.peakHeldAtMs`), even when
 * an RDMA transfer is simultaneously in flight (earliest instant on ties).
 */
export function findPdPeakHeldFrame(
  input: WorkbenchSimulationRun | WorkbenchPlayableSource,
): PdPeakHeldFrame | null {
  const src = toPlayableSource(input);
  if (src.topology !== "pd") return null;
  const heldEvents: { readonly t: number; readonly delta: number }[] = [];
  for (const rv of src.pdReservations) {
    heldEvents.push({ t: rv.prefillEndMs, delta: rv.sourceBlocks });
    heldEvents.push({ t: rv.sourceKvReleaseMs, delta: -rv.sourceBlocks });
  }
  // ACK releases precede same-instant prefill completions (ResourceEvent priority order).
  heldEvents.sort((a, b) => a.t - b.t || a.delta - b.delta);
  let held = 0;
  let peakHeld = 0;
  let peakAtMs = -1;
  for (const ev of heldEvents) {
    held += ev.delta;
    if (held > peakHeld) {
      peakHeld = held;
      peakAtMs = ev.t;
    }
  }
  if (peakHeld <= 0 || peakAtMs < 0) return null;

  const t = peakAtMs;
  const resources = queryLaneResourcesAt(src, t);
  const activeTransferReqIds = src.pdReservations
    .filter(
      (rv) =>
        rv.transferStartMs !== null &&
        rv.transferEndMs !== null &&
        rv.transferStartMs <= t &&
        t < rv.transferEndMs,
    )
    .sort((a, b) => a.transferStartMs! - b.transferStartMs! || a.reqId - b.reqId)
    .map((rv) => rv.reqId);
  const waitingOrder = src.pdReservations
    .filter((rv) => rv.prefillEndMs <= t && rv.targetReserveMs !== null && t < rv.targetReserveMs)
    .sort((a, b) => a.targetReserveMs! - b.targetReserveMs! || a.reqId - b.reqId)
    .map((rv) => rv.reqId);

  return Object.freeze({
    tMs: t,
    totalHeldBlocks: peakHeld,
    heldBlocksByInstance: Object.freeze(heldBlocksByInstanceAt(src, t)),
    usedByInstance: Object.freeze(usedByInstanceAt(resources)),
    activeTransferReqIds: Object.freeze(activeTransferReqIds),
    waitingOrder: Object.freeze(waitingOrder),
  });
}

/**
 * Gated-hold showcase frame on any P/D trajectory (legacy, Proxy or Motor): a handoff head is
 * blocked by its D lane's sequence / KV / state admission, its source KV is still held on P, and
 * no transfer is moving (corridor 0 GiB/s). Picks the largest Σ_P held blocks, earliest instant.
 */
export function findPdShowcaseFrame(
  input: WorkbenchSimulationRun | WorkbenchPlayableSource,
): PdShowcaseFrame | null {
  const src = toPlayableSource(input);
  if (src.topology !== "pd") return null;
  const times = pdEventTimes(src);
  let best: { readonly t: number; readonly idx: number; readonly held: number } | null = null;

  for (let idx = 0; idx < times.length; idx++) {
    const t = times[idx]!;
    const moving = src.pdReservations.some(
      (rv) =>
        rv.transferStartMs !== null &&
        rv.transferEndMs !== null &&
        rv.transferStartMs <= t &&
        t < rv.transferEndMs,
    );
    if (moving) continue;
    const waiting = src.pdReservations
      .filter((rv) => rv.prefillEndMs <= t && rv.targetReserveMs !== null && t < rv.targetReserveMs)
      .sort((a, b) => a.targetReserveMs! - b.targetReserveMs! || a.reqId - b.reqId);
    const head = waiting[0];
    if (!head?.targetLane) continue;
    const gate = queryLaneResourcesAt(src, t).find(
      (r) => laneKeyString(r.lane) === laneKeyString(head.targetLane!),
    );
    if (!gate) continue;
    const gated =
      gate.usedSeqs >= gate.maxSeqs ||
      gate.usedBlocks + head.targetBlocks > gate.totalBlocks ||
      (gate.totalStateSlots !== null && (gate.usedStateSlots ?? 0) >= gate.totalStateSlots);
    if (!gated) continue;
    const held = Object.values(heldBlocksByInstanceAt(src, t)).reduce((s, n) => s + n, 0);
    if (!best || held > best.held) best = { t, idx, held };
  }
  if (!best) return null;

  const t = best.t;
  const resources = queryLaneResourcesAt(src, t);
  const waiting = src.pdReservations
    .filter((rv) => rv.prefillEndMs <= t && rv.targetReserveMs !== null && t < rv.targetReserveMs)
    .sort((a, b) => a.targetReserveMs! - b.targetReserveMs! || a.reqId - b.reqId);
  const head = waiting[0]!;
  const gate = resources.find((r) => laneKeyString(r.lane) === laneKeyString(head.targetLane!))!;
  const localWaiting = waiting.filter(
    (rv) => rv.targetLane !== null && laneKeyString(rv.targetLane) === laneKeyString(gate.lane),
  );
  const gateReasons: PdBlockReason[] = [];
  if (gate.usedSeqs >= gate.maxSeqs) gateReasons.push("seq");
  if (gate.usedBlocks + head.targetBlocks > gate.totalBlocks) gateReasons.push("kv");
  if (gate.totalStateSlots !== null && (gate.usedStateSlots ?? 0) >= gate.totalStateSlots)
    gateReasons.push("state-slots");
  const occupants = src.pdReservations
    .filter(
      (rv) =>
        rv.targetLane !== null &&
        laneKeyString(rv.targetLane) === laneKeyString(gate.lane) &&
        rv.targetReserveMs !== null &&
        rv.targetReserveMs <= t &&
        t < (rv.decodeEndMs ?? Number.POSITIVE_INFINITY),
    )
    .sort((a, b) => (a.decodeEndMs ?? 0) - (b.decodeEndMs ?? 0) || a.reqId - b.reqId);
  const earliest = occupants[0] ?? null;
  const grids = queryKvBlockGridsAt(src, t, requestPhasesAt(src, t));
  const srcGrid = grids.find((g) => `${g.instanceId}#${g.laneIndex}` === laneKeyString(head.sourceLane));

  return Object.freeze({
    tMs: t,
    intervalEndMs: times[best.idx + 1] ?? src.playbackEndMs,
    blockedReqId: head.reqId,
    blockedSourceInstanceId: head.sourceLane.instanceId,
    blockedSourceBlockIds: Object.freeze([
      ...(srcGrid?.requestSpans.find((s) => s.reqId === head.reqId)?.blockIds ?? []),
    ]),
    gateInstanceId: gate.lane.instanceId,
    gateReason: gateReasons[0]!,
    gateReasons: Object.freeze(gateReasons),
    totalHeldBlocks: best.held,
    heldBlocksByInstance: Object.freeze(heldBlocksByInstanceAt(src, t)),
    usedByInstance: Object.freeze(usedByInstanceAt(resources)),
    waitingOrder: Object.freeze(waiting.map((rv) => rv.reqId)),
    localWaitingOrder: Object.freeze(localWaiting.map((rv) => rv.reqId)),
    earliestReleaseReqId: earliest?.reqId ?? null,
    earliestReleaseInMs: earliest?.decodeEndMs != null ? earliest.decodeEndMs - t : null,
  });
}

/** Explicit semantic alias for `findPdShowcaseFrame` (P2-06). */
export const findPdGatedSilentHoldFrame = findPdShowcaseFrame;

/**
 * Live-transfer showcase frame: the gated-hold frame's blocked request (or, without one, the
 * largest transfer, earliest first) at 50 % of its RDMA READ → KV DATA → DONE window.
 */
export function findPdTransferShowcaseFrame(
  input: WorkbenchSimulationRun | WorkbenchPlayableSource,
): PdTransferShowcaseFrame | null {
  const src = toPlayableSource(input);
  if (src.topology !== "pd") return null;
  const moving = src.pdReservations.filter(
    (rv) => rv.transferStartMs !== null && rv.transferEndMs !== null && rv.transferEndMs > rv.transferStartMs,
  );
  const gated = findPdShowcaseFrame(src);
  const focus =
    moving.find((rv) => rv.reqId === gated?.blockedReqId) ??
    [...moving].sort(
      (a, b) =>
        b.sourceBlocks - a.sourceBlocks || a.transferStartMs! - b.transferStartMs! || a.reqId - b.reqId,
    )[0];
  if (!focus?.targetLane) return null;
  const startMs = focus.transferStartMs!;
  const endMs = focus.transferEndMs!;
  const t = startMs + (endMs - startMs) / 2;
  const grids = queryKvBlockGridsAt(src, t, requestPhasesAt(src, t));
  const idsByState = (lane: LaneKey, state?: Exclude<KvBlockState, "free">): readonly number[] => {
    const g = grids.find((x) => `${x.instanceId}#${x.laneIndex}` === laneKeyString(lane));
    if (!g) return [];
    const out: number[] = [];
    for (const s of g.requestSpans) {
      if (s.reqId === focus.reqId && (state === undefined || s.state === state)) {
        out.push(...s.blockIds);
      }
    }
    return out;
  };
  const sourceBlockIds = idsByState(focus.sourceLane);
  const payloadDestinationBlockIds = idsByState(focus.targetLane, "receiving");
  const growthReservedBlockIds = idsByState(focus.targetLane, "reserved");
  const destinationBlockIds = [...payloadDestinationBlockIds, ...growthReservedBlockIds];
  const overheadMs = src.pdGateway?.overheadMs ?? 0;
  const payloadStart = focus.payloadStartMs ?? startMs + overheadMs;
  const payloadEnd = focus.payloadEndMs ?? endMs;
  const progress01 =
    payloadEnd > payloadStart ? clamp01((t - payloadStart) / (payloadEnd - payloadStart)) : 1;
  return Object.freeze({
    tMs: t,
    reqId: focus.reqId,
    transferId: focus.transferId ?? buildPdTransferIdMap(src.pdReservations).get(focus.reqId) ?? 0,
    sourceInstanceId: focus.sourceLane.instanceId,
    targetInstanceId: focus.targetLane.instanceId,
    sourceBlocks: focus.sourceBlocks,
    targetBlocks: focus.targetBlocks,
    sourceBlockIds: Object.freeze([...sourceBlockIds]),
    destinationBlockIds: Object.freeze(destinationBlockIds),
    payloadDestinationBlockIds: Object.freeze([...payloadDestinationBlockIds]),
    growthReservedBlockIds: Object.freeze([...growthReservedBlockIds]),
    startMs,
    endMs,
    progress01,
    effectiveGiBps:
      t >= payloadStart ? (src.pdGateway?.payloadGiBps ?? src.deployment.effectiveConfig.payloadGiBps) : 0,
    payloadBytes: focus.payloadBytes,
    transferredBytes: focus.payloadBytes * progress01,
    heldBlocksByInstance: Object.freeze(heldBlocksByInstanceAt(src, t)),
    usedByInstance: Object.freeze(usedByInstanceAt(queryLaneResourcesAt(src, t))),
  });
}

/** Resolve all three distinct P/D jump anchors in one call (P2-06). */
export function findPdShowcaseAnchors(
  input: WorkbenchSimulationRun | WorkbenchPlayableSource,
): PdShowcaseAnchors {
  const src = toPlayableSource(input);
  return Object.freeze({
    peakHeldFrame: findPdPeakHeldFrame(src),
    gatedSilentHoldFrame: findPdShowcaseFrame(src),
    transferMidpointFrame: findPdTransferShowcaseFrame(src),
  });
}

export function queryPlayableStageSnapshotV2(
  src: WorkbenchPlayableSource,
  query: Omit<PlaybackQuery, "runId"> & { readonly runId?: string },
): StageSnapshotV2 {
  const t = Number.isFinite(query.clockMs) ? Math.max(0, query.clockMs) : 0;
  // P1-06: terminal strictly compares against absolute playbackEndMs (max(r.endMs)), never makespanDurationMs.
  const terminal = t >= src.playbackEndMs;
  const { bundle, requests } = src;

  const requestPhases: RequestPhaseV2[] = new Array(requests.length);
  let unarrived = 0;
  let ingressWaiting = 0;
  let localReserved = 0;
  let prefill = 0;
  let preempted = 0;
  let rebuild = 0;
  let waitingHandoff = 0;
  let transferring = 0;
  let decodeReserved = 0;
  let decode = 0;
  let waitingPeer = 0;
  let completed = 0;

  for (let i = 0; i < requests.length; i++) {
    const ph = resolveRequestPhaseAtClock(bundle, requests[i]!, t);
    requestPhases[i] = ph;
    switch (ph) {
      case "unarrived":
        unarrived++;
        break;
      case "ingress-waiting":
        ingressWaiting++;
        break;
      case "local-reserved":
        localReserved++;
        break;
      case "prefill":
        prefill++;
        break;
      case "preempted":
        preempted++;
        break;
      case "rebuild":
        rebuild++;
        break;
      case "waiting-handoff":
        waitingHandoff++;
        break;
      case "transferring":
        transferring++;
        break;
      case "decode-reserved":
        decodeReserved++;
        break;
      case "decode":
        decode++;
        break;
      case "waiting-peer":
        waitingPeer++;
        break;
      case "completed":
        completed++;
        break;
    }
  }

  const emittedTokens = upperBoundStridedFloat64(bundle.writeTimes, 0, bundle.writeTimes.length, 1, 0, t);

  const population: StagePopulationV2 = Object.freeze({
    total: requests.length,
    unarrived,
    ingressWaiting,
    localReserved,
    prefill,
    preempted,
    rebuild,
    waitingHandoff,
    transferring,
    decodeReserved,
    decode,
    waitingPeer,
    completed,
    emittedTokens,
  });

  const activeFlatSteps: (number | null)[] = bundle.lanes.map((ld) => findActiveFlatStepAt(bundle, ld, t));
  const laneSteps: LaneStepFact[] = [];
  const activeStepsByLane = new Map<string, LaneStepFact>();

  for (let li = 0; li < bundle.lanes.length; li++) {
    const flatIdx = activeFlatSteps[li]!;
    if (flatIdx !== null) {
      const ld = bundle.lanes[li]!;
      const fact = decodeLaneStepFact(src, ld, flatIdx);
      laneSteps.push(fact);
      activeStepsByLane.set(laneKeyString(ld.lane), fact);
    }
  }

  const resources = queryLaneResourcesAt(src, t);
  const kvBlockGrids = queryKvBlockGridsAt(src, t, requestPhases);
  const queues = queryQueuesAtClock(src, t, activeFlatSteps, activeStepsByLane, requestPhases);
  const { pdGate, activeTransfer } = queryPdGateAndTransferAt(src, t, resources, query.observation);

  const observation = resolveObservationAt({
    src,
    intent: query.observation,
    laneSteps,
    queues,
    pdGate,
    requestPhases,
  });

  const selectedLaneDesc = observation.selectedLane
    ? (bundle.lanes.find(
        (l) =>
          l.lane.instanceId === observation.selectedLane!.instanceId &&
          l.lane.laneIndex === observation.selectedLane!.laneIndex,
      ) ?? null)
    : null;
  const selectedStepFact = observation.selectedLane
    ? (activeStepsByLane.get(laneKeyString(observation.selectedLane)) ?? null)
    : null;

  const { operation, tensor } = selectedLaneDesc
    ? buildOperationAndTensorFacts(src, selectedLaneDesc, selectedStepFact, t)
    : { operation: null, tensor: null };

  const activity = selectedLaneDesc ? queryActivityWindowAt(src, selectedLaneDesc, t, query.windowMs) : null;

  const rawWritesSince = queryWritesSincePrevious(bundle, query.previousClockMs, t);
  const writesSincePreviousClock =
    rawWritesSince.length === 0
      ? rawWritesSince
      : Object.freeze(
          rawWritesSince.map((w) =>
            w.outputOrdinal === requests[w.reqId]!.outputTokens
              ? Object.freeze({ ...w, isFinalToken: true })
              : w,
          ),
        );

  const pdGateway = queryPdGatewayAt(src, t, resources, kvBlockGrids, pdGate, query.observation);

  return Object.freeze({
    identity: src.identity,
    clockMs: t,
    elapsedMs: src.playbackEndMs,
    playbackEndMs: src.playbackEndMs,
    makespanDurationMs: src.makespanDurationMs,
    terminal,
    population,
    requestPhases: Object.freeze(requestPhases),
    observation,
    requests,
    queues,
    laneSteps: Object.freeze(laneSteps),
    resources,
    pdGate,
    activeTransfer,
    operation,
    tensor,
    activity,
    writesSincePreviousClock,
    pdGateway,
    kvBlockGrids,
  });
}

export function queryWorkbenchStageV2(
  run: WorkbenchSimulationRun,
  query:
    | number
    | {
        readonly clockMs: number;
        readonly observation?: Partial<ObservationIntent>;
        readonly focusedReqId?: number | null;
        readonly activeInstanceId?: string | null;
        readonly windowMs?: number;
        readonly previousClockMs?: number | null;
      },
): StageSnapshotV2 {
  const ledger = getOrBuildWorkbenchV2Ledger(run);
  const src = createPlayableSourceFromLedger(ledger);

  if (typeof query === "number") {
    return queryPlayableStageSnapshotV2(src, {
      clockMs: query,
      observation: { scope: "global", reqId: null, instanceId: null, lane: null },
      windowMs: 320,
      previousClockMs: null,
    });
  }

  const resolvedIntent: ObservationIntent = query.observation
    ? Object.freeze({
        scope:
          query.observation.scope ??
          (query.observation.lane
            ? "lane"
            : query.observation.instanceId
              ? "host"
              : query.observation.reqId != null
                ? "request"
                : "global"),
        reqId: query.observation.reqId ?? query.focusedReqId ?? null,
        instanceId: query.observation.instanceId ?? query.activeInstanceId ?? null,
        lane: query.observation.lane ?? null,
      })
    : query.activeInstanceId
      ? Object.freeze({
          scope: "host",
          reqId: query.focusedReqId ?? null,
          instanceId: query.activeInstanceId,
          lane: null,
        })
      : query.focusedReqId != null
        ? Object.freeze({
            scope: "request",
            reqId: query.focusedReqId,
            instanceId: null,
            lane: null,
          })
        : Object.freeze({
            scope: "global",
            reqId: null,
            instanceId: null,
            lane: null,
          });

  return queryPlayableStageSnapshotV2(src, {
    clockMs: query.clockMs,
    observation: resolvedIntent,
    windowMs: query.windowMs ?? 320,
    previousClockMs: query.previousClockMs ?? null,
  });
}
