import type { DeployPlanReport } from "../../modelspec/deployCalculator";
import { blocksAtLength } from "../../modelspec/kvAdmission";
import type { MixedPreemptionEvent, MixedStepTraceFrame } from "./events";
import type { StepBill } from "./operatorClock";
import type { PdPoolStepCost, PdWorkerStepTraceFrame } from "./pdEvents";
import {
  type CompiledStepClock,
  compileStepLayerClock,
  computeStepFamilyTotalsMs,
  STEP_OP_FAMILIES,
} from "./stepLayerClock";
import { evaluateWorkbenchDeployment } from "./trace/deploymentEvaluator";
import type {
  WorkbenchDeploymentInput,
  WorkbenchDeploymentReport,
  WorkbenchRequestLifecycle,
  WorkbenchSimulationRun,
  WorkbenchTimelineEventPin,
} from "./trace/types";
import type {
  BatchMemberFact,
  ComputePhase,
  KvBlockAllocationRecord,
  LaneIndexDescriptor,
  LaneKey,
  LaneStepFact,
  PdGatewayPolicy,
  PdGatewayTrace,
  PdReservationFact,
  PdTransferProtocolStep,
  PlaybackIndexBundle,
  PoolRole,
  RequestLifecycleV2,
  RequestPhaseV2,
  RequestSpan,
  ResourceChangeCause,
  ResourceEvent,
  RunIdentity,
  SlotLease,
  TokenWriteEvent,
  TransferLeaseToken,
  WorkbenchPreemptionRecord,
  WorkbenchRunSummary,
} from "./workbenchContracts";
import { buildRunIdentity } from "./workbenchV2Deployment";

export const SPAN_REASONS: readonly (string | null)[] = Object.freeze([
  null,
  "kv-evicted",
  "dp-sync",
  "token-budget",
  "p-admission",
  "p-token-budget",
  "d-admission",
  "d-next-step",
  "d-token-budget",
]);

export const COMPUTE_PHASES: readonly ComputePhase[] = Object.freeze(["prefill", "rebuild", "decode"]);

export const ADMISSION_KINDS: readonly BatchMemberFact["admissionKind"][] = Object.freeze([
  "new",
  "continued",
  "resumed",
]);

export const REQUEST_PHASES_V2: readonly RequestPhaseV2[] = Object.freeze([
  "unarrived",
  "ingress-waiting",
  "local-reserved",
  "prefill",
  "preempted",
  "rebuild",
  "waiting-handoff",
  "transferring",
  "decode-reserved",
  "decode",
  "waiting-peer",
  "completed",
]);

export const RESOURCE_CAUSES: readonly ResourceChangeCause[] = Object.freeze([
  "admit",
  "allocate",
  "preempt",
  "rebuild",
  "prefill-complete",
  "decode-reserve",
  "transfer-ack",
  "completion",
]);

export function laneKeyString(lane: LaneKey): string {
  return `${lane.instanceId}#${lane.laneIndex}`;
}

export interface InternalLaneChannel {
  readonly flatLaneIndex: number;
  readonly lane: LaneKey;
  readonly role: PoolRole;
  readonly plan: DeployPlanReport;
  readonly totalBlocks: number;
  readonly maxSeqs: number;
  readonly tokenBudget: number;
  readonly totalStateSlots: number | null;
  readonly steps: LaneStepFact[];
  readonly stepCutoffsMs: number[];
  readonly stepAllWaitingIds: (readonly number[])[];
  readonly stepBills: (StepBill | PdPoolStepCost | null)[];
  readonly resourceEvents: ResourceEvent[];
}

export interface WorkbenchV2Ledger {
  readonly identity: RunIdentity;
  readonly run: WorkbenchSimulationRun;
  readonly channels: readonly InternalLaneChannel[];
  readonly channelByKey: ReadonlyMap<string, InternalLaneChannel>;
  readonly requests: readonly RequestLifecycleV2[];
  readonly requestAssignedFlatLane: readonly number[];
  readonly requestEnqueueMs: readonly number[];
  readonly writeEvents: readonly TokenWriteEvent[];
  readonly resourceEvents: readonly ResourceEvent[];
  readonly pdReservations: readonly PdReservationFact[];
  readonly slotLeases: readonly SlotLease[];
  readonly preemptions: readonly WorkbenchPreemptionRecord[];
  readonly exactMomentsMs: readonly number[];
  readonly bundle: PlaybackIndexBundle;
  /** Lowest-free-ID allocation chunks replayed once from each lane's ResourceEvent stream. */
  readonly kvBlockAllocations: readonly KvBlockAllocationRecord[];
  /** Gateway decision trace (null for the legacy greedy baseline and mixed runs). */
  readonly pdGateway: PdGatewayTrace | null;
  compileLaneStepClock(lane: LaneKey, stepIndex: number): CompiledStepClock | null;
}

const CAUSE_PRIORITY: Readonly<Record<ResourceChangeCause, number>> = {
  "transfer-ack": 10,
  completion: 20,
  "prefill-complete": 20,
  "decode-reserve": 30,
  preempt: 40,
  admit: 50,
  rebuild: 50,
  allocate: 55,
};

const MAX_COMPILED_CLOCK_LRU = 48;

interface MutableRequestSpan {
  reqId: number;
  phase: RequestPhaseV2;
  startMs: number;
  endMs: number;
  lane: LaneKey | null;
  stepIndex: number | null;
  reason: string | null;
}

function pushCoalescedSpan(
  out: MutableRequestSpan[],
  reqId: number,
  phase: RequestPhaseV2,
  startMs: number,
  endMs: number,
  lane: LaneKey | null,
  stepIndex: number | null,
  reason: string | null,
): void {
  if (!(endMs > startMs + 1e-12)) return;
  const prev = out.length > 0 ? out[out.length - 1] : undefined;
  const sameLane =
    prev &&
    ((prev.lane === null && lane === null) ||
      (prev.lane !== null &&
        lane !== null &&
        prev.lane.instanceId === lane.instanceId &&
        prev.lane.laneIndex === lane.laneIndex));
  if (
    prev &&
    prev.phase === phase &&
    sameLane &&
    prev.reason === reason &&
    Math.abs(prev.endMs - startMs) <= 1e-9
  ) {
    prev.endMs = endMs;
    if (prev.stepIndex !== stepIndex) prev.stepIndex = null;
    return;
  }
  out.push({
    reqId,
    phase,
    startMs,
    endMs,
    lane,
    stepIndex,
    reason,
  });
}

function freezeSpans(raw: MutableRequestSpan[]): readonly RequestSpan[] {
  for (let i = 0; i < raw.length; i++) Object.freeze(raw[i]!);
  return Object.freeze(raw);
}

/** First step index whose `frameEndMs > thresholdMs` (steps are ordered by `frameEndMs`). */
function lowerBoundStepAfter(steps: readonly LaneStepFact[], thresholdMs: number): number {
  let lo = 0;
  let hi = steps.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (steps[mid]!.frameEndMs <= thresholdMs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function blocksForPlanTokens(plan: DeployPlanReport, tokens: number): number {
  if (tokens <= 0) return 0;
  const q2 = plan.fourQuestions.q2Capacity;
  const slice = q2.ppStageSlices?.[0];
  return slice
    ? blocksAtLength(slice.layout, tokens)
    : Math.ceil(tokens / Math.max(1, q2.effectiveBlockSize));
}

function allocateDeterministicSlotLeases(
  entries: readonly {
    readonly leasePrefix: string;
    readonly lane: LaneKey;
    readonly reqId: number;
    readonly reserveMs: number;
    readonly endMs: number;
    readonly segments: readonly {
      readonly startMs: number;
      readonly endMs: number;
      readonly state: SlotLease["state"];
    }[];
  }[],
): { readonly leases: readonly SlotLease[]; readonly leaseIdByReq: ReadonlyMap<number, string> } {
  const byLane = new Map<string, (typeof entries)[number][]>();
  for (const e of entries) {
    const k = laneKeyString(e.lane);
    let list = byLane.get(k);
    if (!list) {
      list = [];
      byLane.set(k, list);
    }
    list.push(e);
  }

  const allLeases: SlotLease[] = [];
  const leaseIdByReq = new Map<number, string>();

  for (const list of byLane.values()) {
    const sorted = [...list].sort((a, b) => a.reserveMs - b.reserveMs || a.reqId - b.reqId);
    const slotFreeAt: number[] = [];
    for (const item of sorted) {
      let chosenSlot = -1;
      for (let s = 0; s < slotFreeAt.length; s++) {
        if (slotFreeAt[s]! <= item.reserveMs + 1e-9) {
          chosenSlot = s;
          break;
        }
      }
      if (chosenSlot < 0) {
        chosenSlot = slotFreeAt.length;
        slotFreeAt.push(0);
      }
      slotFreeAt[chosenSlot] = item.endMs;
      const leaseId = `${item.leasePrefix}:${item.lane.instanceId}:L${item.lane.laneIndex}:S${chosenSlot}:R${item.reqId}`;
      leaseIdByReq.set(item.reqId, leaseId);
      for (const seg of item.segments) {
        if (seg.endMs > seg.startMs + 1e-12) {
          allLeases.push(
            Object.freeze({
              leaseId,
              lane: item.lane,
              slotIndex: chosenSlot,
              reqId: item.reqId,
              startMs: seg.startMs,
              endMs: seg.endMs,
              state: seg.state,
            }),
          );
        }
      }
    }
  }

  allLeases.sort(
    (a, b) =>
      a.startMs - b.startMs ||
      a.lane.instanceId.localeCompare(b.lane.instanceId) ||
      a.lane.laneIndex - b.lane.laneIndex ||
      a.slotIndex - b.slotIndex,
  );
  return { leases: Object.freeze(allLeases), leaseIdByReq };
}

interface RawResourceDraft {
  readonly timeMs: number;
  readonly priority: number;
  readonly emitOrder: number;
  readonly flatLaneIndex: number;
  readonly lane: LaneKey;
  readonly reqId: number;
  readonly cause: ResourceChangeCause;
  readonly deltaBlocks: number;
  readonly deltaSeqs: number;
  readonly deltaHeld: number;
  readonly deltaStateSlots: number;
}

interface RawWriteDraft {
  readonly timeMs: number;
  readonly flatLaneIndex: number;
  readonly lane: LaneKey;
  readonly reqId: number;
  readonly stepIndex: number;
  readonly phase: ComputePhase;
  readonly outputOrdinal: number;
  readonly isFirstToken: boolean;
  readonly isFinalToken: boolean;
}

function populateMixedLedgerData(
  run: WorkbenchSimulationRun,
  channels: InternalLaneChannel[],
  channelByKey: Map<string, InternalLaneChannel>,
  rawWrites: RawWriteDraft[],
  rawResources: RawResourceDraft[],
  preemptionsOut: WorkbenchPreemptionRecord[],
  requestAssignedFlatLane: number[],
  requestEnqueueMs: number[],
  momentsSet: Set<number>,
): {
  readonly slotLeases: readonly SlotLease[];
  readonly spansByReq: readonly (readonly RequestSpan[])[];
} {
  const plan = run.deployment.primaryPlan;
  const dpCount = Math.max(1, plan.inputSummary.dpSize);
  const q2 = plan.fourQuestions.q2Capacity;
  const hasStateSlots = (q2.ppStageSlices?.[0]?.perSeqFixedLinearStateBytes ?? 0) > 0;
  let emitCounter = 0;

  const enqueueInfoMap = (
    run._internal as WorkbenchSimulationRun["_internal"] & {
      readonly mixedEnqueues?: ReadonlyMap<
        number,
        { readonly laneIndex: number; readonly enqueueMs: number }
      >;
    }
  ).mixedEnqueues;

  for (const inst of run._internal.mixedInstances) {
    for (let laneIdx = 0; laneIdx < dpCount; laneIdx++) {
      const lane: LaneKey = Object.freeze({ instanceId: inst.instanceId, laneIndex: laneIdx });
      const sampleSnap = inst.frames[0]?.lanes.find((l) => l.laneIndex === laneIdx);
      const ch: InternalLaneChannel = {
        flatLaneIndex: channels.length,
        lane,
        role: "mixed",
        plan,
        totalBlocks: sampleSnap?.totalBlocks ?? q2.usableBlocksPoint,
        maxSeqs: sampleSnap?.maxSeqs ?? plan.inputSummary.maxNumSeqs,
        tokenBudget: sampleSnap?.tokenBudget ?? plan.inputSummary.maxNumBatchedTokens,
        totalStateSlots: hasStateSlots ? plan.inputSummary.maxNumSeqs : null,
        steps: [],
        stepCutoffsMs: [],
        stepAllWaitingIds: [],
        stepBills: [],
        resourceEvents: [],
      };
      channels.push(ch);
      channelByKey.set(laneKeyString(lane), ch);
    }

    for (const gid of inst.globalReqIds) {
      const enq = enqueueInfoMap?.get(gid);
      if (enq) {
        const ch = channelByKey.get(laneKeyString({ instanceId: inst.instanceId, laneIndex: enq.laneIndex }));
        if (ch) {
          requestAssignedFlatLane[gid] = ch.flatLaneIndex;
          requestEnqueueMs[gid] = enq.enqueueMs;
        }
      }
    }

    const priorBlocksByLane = Array.from({ length: dpCount }, () => new Map<number, number>());
    const everStartedByLane = Array.from({ length: dpCount }, () => new Set<number>());
    const evictedWaitingByLane = Array.from({ length: dpCount }, () => new Set<number>());

    for (const frame of inst.frames as readonly MixedStepTraceFrame<StepBill>[]) {
      momentsSet.add(frame.startMs);
      momentsSet.add(frame.endMs);
      for (const laneSnap of frame.lanes) {
        const laneKey: LaneKey = Object.freeze({
          instanceId: inst.instanceId,
          laneIndex: laneSnap.laneIndex,
        });
        const ch = channelByKey.get(laneKeyString(laneKey))!;
        const priorBlocks = priorBlocksByLane[laneSnap.laneIndex]!;
        const everStarted = everStartedByLane[laneSnap.laneIndex]!;
        const evictedSet = evictedWaitingByLane[laneSnap.laneIndex]!;

        for (const wid of laneSnap.allWaitingIds ?? laneSnap.waiting) {
          if (requestAssignedFlatLane[wid] === -1) requestAssignedFlatLane[wid] = ch.flatLaneIndex;
        }

        for (const p of laneSnap.preemptions) {
          evictedSet.add(p.evictedReqId);
          priorBlocks.set(p.evictedReqId, 0);
          preemptionsOut.push(
            Object.freeze({
              flatLaneIndex: ch.flatLaneIndex,
              stepIndex: frame.stepIndex,
              timeMs: frame.startMs,
              event: p,
            }),
          );
          rawResources.push({
            timeMs: frame.startMs,
            priority: CAUSE_PRIORITY.preempt,
            emitOrder: emitCounter++,
            flatLaneIndex: ch.flatLaneIndex,
            lane: ch.lane,
            reqId: p.evictedReqId,
            cause: "preempt",
            deltaBlocks: -p.evictedBlocks,
            deltaSeqs: -1,
            deltaHeld: 0,
            deltaStateSlots: hasStateSlots ? -1 : 0,
          });
        }

        const members: BatchMemberFact[] = [];
        for (const act of laneSnap.active) {
          if (requestAssignedFlatLane[act.id] === -1) requestAssignedFlatLane[act.id] = ch.flatLaneIndex;
          const wasEvicted = evictedSet.has(act.id);
          const phase: ComputePhase =
            act.phase === "rebuild" || (wasEvicted && act.phase === "prefill") ? "rebuild" : act.phase;
          const blocksBefore = act.existing ? (priorBlocks.get(act.id) ?? 0) : 0;
          const blocksDuring = act.blocks;
          const admissionKind: BatchMemberFact["admissionKind"] = act.existing
            ? "continued"
            : wasEvicted || everStarted.has(act.id)
              ? "resumed"
              : "new";
          const outputOrd = act.outputOrdinal > 0 ? act.outputOrdinal : null;

          members.push(
            Object.freeze({
              reqId: act.id,
              phase,
              prefixBefore: act.prefix,
              scheduledPositions: act.tokens,
              processedAfter: act.prefix + act.tokens,
              emittedBefore: act.emitted,
              outputOrdinal: outputOrd,
              blocksBefore,
              blocksDuring,
              freedBlocksAtEnd: act.freedBlocks,
              admissionKind,
            }),
          );

          if (!act.existing) {
            const cause: ResourceChangeCause = admissionKind === "resumed" ? "rebuild" : "admit";
            rawResources.push({
              timeMs: frame.startMs,
              priority: CAUSE_PRIORITY[cause],
              emitOrder: emitCounter++,
              flatLaneIndex: ch.flatLaneIndex,
              lane: ch.lane,
              reqId: act.id,
              cause,
              deltaBlocks: blocksDuring,
              deltaSeqs: 1,
              deltaHeld: 0,
              deltaStateSlots: hasStateSlots ? 1 : 0,
            });
          } else if (blocksDuring !== blocksBefore) {
            rawResources.push({
              timeMs: frame.startMs,
              priority: CAUSE_PRIORITY.allocate,
              emitOrder: emitCounter++,
              flatLaneIndex: ch.flatLaneIndex,
              lane: ch.lane,
              reqId: act.id,
              cause: "allocate",
              deltaBlocks: blocksDuring - blocksBefore,
              deltaSeqs: 0,
              deltaHeld: 0,
              deltaStateSlots: 0,
            });
          }

          if (outputOrd !== null) {
            const targetOut = run.jobs[act.id]!.output;
            rawWrites.push({
              timeMs: frame.endMs,
              flatLaneIndex: ch.flatLaneIndex,
              lane: ch.lane,
              reqId: act.id,
              stepIndex: frame.stepIndex,
              phase,
              outputOrdinal: outputOrd,
              isFirstToken: outputOrd === 1,
              isFinalToken: outputOrd === targetOut,
            });
          }

          if (act.freedBlocks > 0) {
            rawResources.push({
              timeMs: frame.endMs,
              priority: CAUSE_PRIORITY.completion,
              emitOrder: emitCounter++,
              flatLaneIndex: ch.flatLaneIndex,
              lane: ch.lane,
              reqId: act.id,
              cause: "completion",
              deltaBlocks: -act.freedBlocks,
              deltaSeqs: -1,
              deltaHeld: 0,
              deltaStateSlots: hasStateSlots ? -1 : 0,
            });
            priorBlocks.set(act.id, 0);
          } else {
            priorBlocks.set(act.id, blocksDuring);
          }

          everStarted.add(act.id);
          evictedSet.delete(act.id);
        }

        const hasCompute = laneSnap.scheduledTokens > 0 && laneSnap.cost !== null;
        const computeEndMs = hasCompute ? Math.min(frame.endMs, frame.startMs + laneSnap.ms) : frame.startMs;
        if (hasCompute && computeEndMs < frame.endMs - 1e-7) {
          momentsSet.add(computeEndMs);
        }

        ch.steps.push(
          Object.freeze({
            lane: ch.lane,
            stepIndex: frame.stepIndex,
            startMs: frame.startMs,
            computeEndMs,
            frameEndMs: frame.endMs,
            scheduledTokens: laneSnap.scheduledTokens,
            tokenBudget: laneSnap.tokenBudget,
            members: Object.freeze(members),
            waitingIdsAtDecision: Object.freeze([...laneSnap.waiting]),
            pinnedHeadId: laneSnap.pinnedHeadId ?? null,
            preemptions: Object.freeze([...laneSnap.preemptions]),
            compiledClockId: hasCompute
              ? `${ch.lane.instanceId}:L${ch.lane.laneIndex}:S${frame.stepIndex}`
              : null,
            isCriticalLane: frame.criticalLaneIndex === laneSnap.laneIndex,
          }),
        );
        ch.stepCutoffsMs.push(frame.cutoffMs);
        ch.stepAllWaitingIds.push(Object.freeze([...(laneSnap.allWaitingIds ?? laneSnap.waiting)]));
        ch.stepBills.push(hasCompute ? laneSnap.cost : null);
      }
    }
  }

  for (let gid = 0; gid < run.requests.length; gid++) {
    if (requestAssignedFlatLane[gid] === -1) {
      const assignedInst = run.requests[gid]!.assignedInstanceId;
      const fallbackCh = channelByKey.get(laneKeyString({ instanceId: assignedInst, laneIndex: 0 }));
      requestAssignedFlatLane[gid] = fallbackCh?.flatLaneIndex ?? 0;
    }
  }

  const runMaxEndMs = run.requests.reduce((mx, r) => Math.max(mx, r.endMs), run.metrics.elapsedMs);
  const leaseDrafts: Parameters<typeof allocateDeterministicSlotLeases>[0][number][] = [];
  const spansByReq: (readonly RequestSpan[])[] = new Array(run.requests.length);

  // Build O(1) per-step member and preemption lookup indexes once per channel.
  const channelStepMemberMaps = channels.map((ch) =>
    ch.steps.map((st) => {
      const m = new Map<number, BatchMemberFact>();
      for (let i = 0; i < st.members.length; i++) {
        const mem = st.members[i]!;
        m.set(mem.reqId, mem);
      }
      return m;
    }),
  );
  const channelStepPreemptSets = channels.map((ch) =>
    ch.steps.map((st) => {
      if (st.preemptions.length === 0) return null;
      const s = new Set<number>();
      for (let i = 0; i < st.preemptions.length; i++) s.add(st.preemptions[i]!.evictedReqId);
      return s;
    }),
  );

  for (const r of run.requests) {
    momentsSet.add(r.arrivalMs);
    momentsSet.add(r.startMs);
    momentsSet.add(r.firstTokenMs);
    momentsSet.add(r.endMs);
    const flatLane = requestAssignedFlatLane[r.id]!;
    const ch = channels[flatLane]!;
    const stepMemberMaps = channelStepMemberMaps[flatLane]!;
    const stepPreemptSets = channelStepPreemptSets[flatLane]!;
    const spans: MutableRequestSpan[] = [];
    if (r.arrivalMs > 0) {
      pushCoalescedSpan(spans, r.id, "unarrived", 0, r.arrivalMs, null, null, null);
    }
    if (r.startMs > r.arrivalMs) {
      pushCoalescedSpan(spans, r.id, "ingress-waiting", r.arrivalMs, r.startMs, ch.lane, null, null);
    }

    let cursor = r.startMs;
    let currentlyEvicted = false;
    let currentLeaseStart: number | null = null;

    const startStepIdx = lowerBoundStepAfter(ch.steps, r.startMs + 1e-12);
    for (let si = startStepIdx; si < ch.steps.length; si++) {
      const st = ch.steps[si]!;
      if (st.startMs >= r.endMs - 1e-12) break;
      if (st.startMs > cursor + 1e-9) {
        pushCoalescedSpan(
          spans,
          r.id,
          currentlyEvicted ? "preempted" : "local-reserved",
          cursor,
          st.startMs,
          ch.lane,
          null,
          currentlyEvicted ? "kv-evicted" : null,
        );
        cursor = st.startMs;
      }
      const pSet = stepPreemptSets[si];
      if (pSet !== null && pSet !== undefined && pSet.has(r.id)) {
        currentlyEvicted = true;
        if (currentLeaseStart !== null && st.startMs > currentLeaseStart + 1e-9) {
          leaseDrafts.push({
            leasePrefix: "mix",
            lane: ch.lane,
            reqId: r.id,
            reserveMs: currentLeaseStart,
            endMs: st.startMs,
            segments: [{ startMs: currentLeaseStart, endMs: st.startMs, state: "active" }],
          });
          currentLeaseStart = null;
        }
      }
      const member = stepMemberMaps[si]!.get(r.id);
      const boundedFrameEnd = Math.min(r.endMs, st.frameEndMs);
      if (member) {
        currentlyEvicted = false;
        if (currentLeaseStart === null) currentLeaseStart = st.startMs;
        const boundedComputeEnd = Math.min(boundedFrameEnd, st.computeEndMs);
        pushCoalescedSpan(
          spans,
          r.id,
          member.phase,
          st.startMs,
          boundedComputeEnd,
          ch.lane,
          st.stepIndex,
          null,
        );
        if (boundedFrameEnd > boundedComputeEnd + 1e-9) {
          pushCoalescedSpan(
            spans,
            r.id,
            "waiting-peer",
            boundedComputeEnd,
            boundedFrameEnd,
            ch.lane,
            st.stepIndex,
            "dp-sync",
          );
        }
        cursor = boundedFrameEnd;
      } else {
        pushCoalescedSpan(
          spans,
          r.id,
          currentlyEvicted ? "preempted" : "local-reserved",
          st.startMs,
          boundedFrameEnd,
          ch.lane,
          st.stepIndex,
          currentlyEvicted ? "kv-evicted" : "token-budget",
        );
        cursor = boundedFrameEnd;
      }
    }

    if (currentLeaseStart !== null && r.endMs > currentLeaseStart + 1e-9) {
      leaseDrafts.push({
        leasePrefix: "mix",
        lane: ch.lane,
        reqId: r.id,
        reserveMs: currentLeaseStart,
        endMs: r.endMs,
        segments: [{ startMs: currentLeaseStart, endMs: r.endMs, state: "active" }],
      });
    }
    if (cursor < r.endMs - 1e-9) {
      pushCoalescedSpan(
        spans,
        r.id,
        currentlyEvicted ? "preempted" : "local-reserved",
        cursor,
        r.endMs,
        ch.lane,
        null,
        null,
      );
    }
    if (runMaxEndMs > r.endMs + 1e-9) {
      pushCoalescedSpan(spans, r.id, "completed", r.endMs, runMaxEndMs, null, null, null);
    }
    spansByReq[r.id] = freezeSpans(spans);
  }

  const { leases } = allocateDeterministicSlotLeases(leaseDrafts);
  return { slotLeases: leases, spansByReq };
}

function populatePdLedgerData(
  run: WorkbenchSimulationRun,
  channels: InternalLaneChannel[],
  channelByKey: Map<string, InternalLaneChannel>,
  rawWrites: RawWriteDraft[],
  rawResources: RawResourceDraft[],
  requestAssignedFlatLane: number[],
  requestEnqueueMs: number[],
  momentsSet: Set<number>,
): {
  readonly pdReservations: readonly PdReservationFact[];
  readonly slotLeases: readonly SlotLease[];
  readonly spansByReq: readonly (readonly RequestSpan[])[];
} {
  const pPlan = run.deployment.primaryPlan;
  const dPlan = run.deployment.decodePlan!;
  let emitCounter = 0;

  for (const w of run._internal.pdWorkers) {
    const plan = w.pool === "P" ? pPlan : dPlan;
    const role: PoolRole = w.pool === "P" ? "prefill" : "decode";
    const dpCount = Math.max(1, plan.inputSummary.dpSize);
    const q2 = plan.fourQuestions.q2Capacity;
    const hasStateSlots = (q2.ppStageSlices?.[0]?.perSeqFixedLinearStateBytes ?? 0) > 0;
    const maxSeqCap = Math.min(
      plan.inputSummary.maxNumSeqs,
      w.pool === "D" ? plan.inputSummary.maxNumBatchedTokens : Infinity,
    );

    for (let laneIdx = 0; laneIdx < dpCount; laneIdx++) {
      const lane: LaneKey = Object.freeze({ instanceId: w.instanceId, laneIndex: laneIdx });
      const sampleSnap = w.frames[0]?.lanes.find((l) => l.laneIndex === laneIdx);
      const ch: InternalLaneChannel = {
        flatLaneIndex: channels.length,
        lane,
        role,
        plan,
        totalBlocks: sampleSnap?.totalBlocks ?? q2.usableBlocksPoint,
        maxSeqs: sampleSnap?.maxSeqs ?? maxSeqCap,
        tokenBudget: sampleSnap?.tokenBudget ?? plan.inputSummary.maxNumBatchedTokens,
        totalStateSlots: hasStateSlots ? plan.inputSummary.maxNumSeqs : null,
        steps: [],
        stepCutoffsMs: [],
        stepAllWaitingIds: [],
        stepBills: [],
        resourceEvents: [],
      };
      channels.push(ch);
      channelByKey.set(laneKeyString(lane), ch);
    }
  }

  const pResByReq = new Map<number, (typeof run._internal.pdReservations)[number]>();
  const dResByReq = new Map<number, (typeof run._internal.pdReservations)[number]>();
  for (const ev of run._internal.pdReservations) {
    if (ev.pool === "P") pResByReq.set(ev.reqId, ev);
    else dResByReq.set(ev.reqId, ev);
  }

  const sourceBlocksByReq = new Array<number>(run.requests.length);
  const targetBlocksByReq = new Array<number>(run.requests.length);
  for (const r of run.requests) {
    const pRes = pResByReq.get(r.id);
    const dRes = dResByReq.get(r.id);
    sourceBlocksByReq[r.id] = pRes?.blocks ?? blocksForPlanTokens(pPlan, r.inputTokens);
    targetBlocksByReq[r.id] =
      dRes?.blocks ?? blocksForPlanTokens(dPlan, Math.max(1, r.inputTokens + r.outputTokens - 1));
  }

  for (const w of run._internal.pdWorkers) {
    const isDecode = w.pool === "D";
    for (const frame of w.frames as readonly PdWorkerStepTraceFrame[]) {
      momentsSet.add(frame.startMs);
      momentsSet.add(frame.endMs);
      for (const laneSnap of frame.lanes) {
        const laneKey: LaneKey = Object.freeze({
          instanceId: w.instanceId,
          laneIndex: laneSnap.laneIndex,
        });
        const ch = channelByKey.get(laneKeyString(laneKey))!;
        const scheduledSet = new Set(laneSnap.scheduled.map((s) => s.id));
        const unscheduledActiveIds = laneSnap.activeReqIds.filter((id) => !scheduledSet.has(id));

        const members: BatchMemberFact[] = laneSnap.scheduled.map((s) => {
          const blocks = isDecode ? targetBlocksByReq[s.id]! : sourceBlocksByReq[s.id]!;
          if (isDecode) {
            // In pdEvents.ts, D's s.prefix equals (input + emittedBefore), which already includes this step's 1 query token.
            const processedAfter = s.prefix;
            const prefixBefore = Math.max(0, processedAfter - s.tokens);
            const outputOrd = s.emittedBefore + 1;
            const targetOut = run.jobs[s.id]!.output;
            rawWrites.push({
              timeMs: frame.endMs,
              flatLaneIndex: ch.flatLaneIndex,
              lane: ch.lane,
              reqId: s.id,
              stepIndex: frame.stepIndex,
              phase: "decode",
              outputOrdinal: outputOrd,
              isFirstToken: outputOrd === 1,
              isFinalToken: outputOrd === targetOut,
            });
            return Object.freeze({
              reqId: s.id,
              phase: "decode" as const,
              prefixBefore,
              scheduledPositions: s.tokens,
              processedAfter,
              emittedBefore: s.emittedBefore,
              outputOrdinal: outputOrd,
              blocksBefore: blocks,
              blocksDuring: blocks,
              freedBlocksAtEnd: s.willFinishPool ? blocks : 0,
              admissionKind: s.emittedBefore === 0 ? ("new" as const) : ("continued" as const),
            });
          }

          return Object.freeze({
            reqId: s.id,
            phase: "prefill" as const,
            prefixBefore: s.prefix,
            scheduledPositions: s.tokens,
            processedAfter: s.prefix + s.tokens,
            emittedBefore: 0,
            outputOrdinal: null,
            blocksBefore: blocks,
            blocksDuring: blocks,
            freedBlocksAtEnd: 0,
            admissionKind: s.prefix === 0 ? ("new" as const) : ("continued" as const),
          });
        });

        const hasCompute = laneSnap.scheduledTokens > 0 && laneSnap.cost !== null;
        const computeEndMs = hasCompute ? Math.min(frame.endMs, frame.startMs + laneSnap.ms) : frame.startMs;
        if (hasCompute && computeEndMs < frame.endMs - 1e-7) {
          momentsSet.add(computeEndMs);
        }

        ch.steps.push(
          Object.freeze({
            lane: ch.lane,
            stepIndex: frame.stepIndex,
            startMs: frame.startMs,
            computeEndMs,
            frameEndMs: frame.endMs,
            scheduledTokens: laneSnap.scheduledTokens,
            tokenBudget: laneSnap.tokenBudget,
            members: Object.freeze(members),
            waitingIdsAtDecision: Object.freeze(unscheduledActiveIds),
            pinnedHeadId: null,
            preemptions: Object.freeze([] as MixedPreemptionEvent[]),
            compiledClockId: hasCompute
              ? `${ch.lane.instanceId}:L${ch.lane.laneIndex}:S${frame.stepIndex}`
              : null,
            isCriticalLane: frame.criticalLaneIndex === laneSnap.laneIndex,
          }),
        );
        ch.stepCutoffsMs.push(frame.startMs);
        ch.stepAllWaitingIds.push(Object.freeze(unscheduledActiveIds));
        ch.stepBills.push(hasCompute ? laneSnap.cost : null);
      }
    }
  }

  const pLeaseDrafts: Parameters<typeof allocateDeterministicSlotLeases>[0][number][] = [];
  const dLeaseDrafts: Parameters<typeof allocateDeterministicSlotLeases>[0][number][] = [];
  const pdTransferByReq = new Map((run._internal.pdTransfers ?? []).map((rec) => [rec.reqId, rec] as const));
  const runMaxEndMs =
    run.playbackEndMs ?? run.requests.reduce((mx, r) => Math.max(mx, r.endMs), run.metrics.elapsedMs);
  const spansByReq: (readonly RequestSpan[])[] = new Array(run.requests.length);

  // Build O(1) per-step member lookup sets once per PD channel to eliminate O(R * S * M) scans.
  const pdStepMemberSets = channels.map((ch) =>
    ch.steps.map((st) => {
      const s = new Set<number>();
      for (let i = 0; i < st.members.length; i++) s.add(st.members[i]!.reqId);
      return s;
    }),
  );

  const rawReservationInputs: {
    readonly reqId: number;
    readonly sourceCh: InternalLaneChannel;
    readonly targetCh: InternalLaneChannel;
    readonly sourceReserveMs: number;
    readonly prefillStartMs: number;
    readonly prefillEndMs: number;
    readonly sourceBlocks: number;
    readonly sourceKvReleaseMs: number;
    readonly targetReserveMs: number;
    readonly targetBlocks: number;
    readonly payloadTargetBlocks: number;
    readonly growthReservedBlocks: number;
    readonly transferId: number | null;
    readonly leaseToken: TransferLeaseToken | null;
    readonly transferStartMs: number;
    readonly transferEndMs: number;
    readonly readIssuedMs: number;
    readonly payloadStartMs: number;
    readonly payloadEndMs: number;
    readonly ackDoneMs: number;
    readonly protocolSteps: readonly PdTransferProtocolStep[];
    readonly decodeStartMs: number;
    readonly decodeEndMs: number;
    readonly payloadBytes: number;
  }[] = [];

  for (const r of run.requests) {
    const pRes = pResByReq.get(r.id);
    const dRes = dResByReq.get(r.id);
    const xferRec = pdTransferByReq.get(r.id) ?? null;
    const sourceLane: LaneKey = Object.freeze({
      instanceId: r.assignedInstanceId,
      laneIndex: pRes?.laneIndex ?? 0,
    });
    const targetLane: LaneKey = Object.freeze({
      instanceId: r.decodeInstanceId ?? "D01",
      laneIndex: dRes?.laneIndex ?? 0,
    });
    const sourceCh = channelByKey.get(laneKeyString(sourceLane))!;
    const targetCh = channelByKey.get(laneKeyString(targetLane))!;

    requestAssignedFlatLane[r.id] = sourceCh.flatLaneIndex;
    requestEnqueueMs[r.id] = r.arrivalMs;

    const sourceReserveMs = pRes?.timeMs ?? r.startMs;
    const prefillStartMs = r.startMs;
    const prefillEndMs = r.prefillEndMs;
    const transferStartMs = xferRec?.readIssuedMs ?? r.networkStartMs ?? prefillEndMs;
    const transferEndMs = xferRec?.ackDoneMs ?? r.networkEndMs ?? transferStartMs;
    const sourceKvReleaseMs = xferRec?.ackDoneMs ?? transferEndMs;
    const targetReserveMs = xferRec?.targetReserveMs ?? dRes?.timeMs ?? transferStartMs;
    const readIssuedMs = xferRec?.readIssuedMs ?? transferStartMs;
    const payloadStartMs = xferRec?.payloadStartMs ?? transferStartMs;
    const payloadEndMs = xferRec?.payloadEndMs ?? transferEndMs;
    const ackDoneMs = xferRec?.ackDoneMs ?? transferEndMs;
    const decodeStartMs = r.decodeStartMs ?? r.firstTokenMs;
    const decodeEndMs = r.endMs;
    const sourceBlocks = sourceBlocksByReq[r.id]!;
    const targetBlocks = targetBlocksByReq[r.id]!;
    const payloadTargetBlocks =
      xferRec?.payloadTargetBlocks ?? Math.min(targetBlocks, blocksForPlanTokens(dPlan, r.inputTokens));
    const growthReservedBlocks =
      xferRec?.growthReservedBlocks ?? Math.max(0, targetBlocks - payloadTargetBlocks);
    const payloadBytes = xferRec?.payloadBytes ?? run._internal.pdPayloadBytesByReq[r.id] ?? 0;

    for (const ts of [
      r.arrivalMs,
      sourceReserveMs,
      prefillStartMs,
      prefillEndMs,
      targetReserveMs,
      transferStartMs,
      transferEndMs,
      decodeStartMs,
      r.firstTokenMs,
      decodeEndMs,
    ]) {
      momentsSet.add(ts);
    }

    const pStateDelta = sourceCh.totalStateSlots !== null ? 1 : 0;
    const dStateDelta = targetCh.totalStateSlots !== null ? 1 : 0;

    rawResources.push(
      {
        timeMs: sourceReserveMs,
        priority: CAUSE_PRIORITY.admit,
        emitOrder: emitCounter++,
        flatLaneIndex: sourceCh.flatLaneIndex,
        lane: sourceCh.lane,
        reqId: r.id,
        cause: "admit",
        deltaBlocks: sourceBlocks,
        deltaSeqs: 1,
        deltaHeld: 0,
        deltaStateSlots: pStateDelta,
      },
      {
        timeMs: prefillEndMs,
        priority: CAUSE_PRIORITY["prefill-complete"],
        emitOrder: emitCounter++,
        flatLaneIndex: sourceCh.flatLaneIndex,
        lane: sourceCh.lane,
        reqId: r.id,
        cause: "prefill-complete",
        deltaBlocks: 0,
        deltaSeqs: -1,
        deltaHeld: 1,
        deltaStateSlots: 0,
      },
      {
        timeMs: targetReserveMs,
        priority: CAUSE_PRIORITY["decode-reserve"],
        emitOrder: emitCounter++,
        flatLaneIndex: targetCh.flatLaneIndex,
        lane: targetCh.lane,
        reqId: r.id,
        cause: "decode-reserve",
        deltaBlocks: targetBlocks,
        deltaSeqs: 1,
        deltaHeld: 0,
        deltaStateSlots: dStateDelta,
      },
      {
        timeMs: sourceKvReleaseMs,
        priority: CAUSE_PRIORITY["transfer-ack"],
        emitOrder: emitCounter++,
        flatLaneIndex: sourceCh.flatLaneIndex,
        lane: sourceCh.lane,
        reqId: r.id,
        cause: "transfer-ack",
        deltaBlocks: -sourceBlocks,
        deltaSeqs: 0,
        deltaHeld: -1,
        deltaStateSlots: -pStateDelta,
      },
      {
        timeMs: decodeEndMs,
        priority: CAUSE_PRIORITY.completion,
        emitOrder: emitCounter++,
        flatLaneIndex: targetCh.flatLaneIndex,
        lane: targetCh.lane,
        reqId: r.id,
        cause: "completion",
        deltaBlocks: -targetBlocks,
        deltaSeqs: -1,
        deltaHeld: 0,
        deltaStateSlots: -dStateDelta,
      },
    );

    pLeaseDrafts.push({
      leasePrefix: "pdP",
      lane: sourceCh.lane,
      reqId: r.id,
      reserveMs: sourceReserveMs,
      endMs: prefillEndMs,
      segments: [
        { startMs: sourceReserveMs, endMs: prefillStartMs, state: "reserved" },
        { startMs: prefillStartMs, endMs: prefillEndMs, state: "active" },
      ],
    });
    dLeaseDrafts.push({
      leasePrefix: "pdD",
      lane: targetCh.lane,
      reqId: r.id,
      reserveMs: targetReserveMs,
      endMs: decodeEndMs,
      segments: [
        { startMs: targetReserveMs, endMs: transferStartMs, state: "reserved" },
        { startMs: transferStartMs, endMs: transferEndMs, state: "transferring" },
        { startMs: transferEndMs, endMs: decodeStartMs, state: "waiting-compute" },
        { startMs: decodeStartMs, endMs: decodeEndMs, state: "active" },
      ],
    });

    const spans: MutableRequestSpan[] = [];
    if (r.arrivalMs > 0) {
      pushCoalescedSpan(spans, r.id, "unarrived", 0, r.arrivalMs, null, null, null);
    }
    if (sourceReserveMs > r.arrivalMs) {
      pushCoalescedSpan(
        spans,
        r.id,
        "ingress-waiting",
        r.arrivalMs,
        sourceReserveMs,
        null,
        null,
        "p-admission",
      );
    }
    if (prefillStartMs > sourceReserveMs) {
      pushCoalescedSpan(
        spans,
        r.id,
        "local-reserved",
        sourceReserveMs,
        prefillStartMs,
        sourceCh.lane,
        null,
        "p-token-budget",
      );
    }

    let pCursor = prefillStartMs;
    const pMemberSets = pdStepMemberSets[sourceCh.flatLaneIndex]!;
    const pStartIdx = lowerBoundStepAfter(sourceCh.steps, prefillStartMs + 1e-12);
    for (let si = pStartIdx; si < sourceCh.steps.length; si++) {
      const st = sourceCh.steps[si]!;
      if (st.startMs >= prefillEndMs - 1e-12) break;
      if (st.startMs > pCursor + 1e-9) {
        pushCoalescedSpan(spans, r.id, "local-reserved", pCursor, st.startMs, sourceCh.lane, null, null);
        pCursor = st.startMs;
      }
      const isMember = pMemberSets[si]!.has(r.id);
      const boundedEnd = Math.min(prefillEndMs, st.frameEndMs);
      if (isMember) {
        const boundedCompute = Math.min(boundedEnd, st.computeEndMs);
        pushCoalescedSpan(
          spans,
          r.id,
          "prefill",
          st.startMs,
          boundedCompute,
          sourceCh.lane,
          st.stepIndex,
          null,
        );
        if (boundedEnd > boundedCompute + 1e-9) {
          pushCoalescedSpan(
            spans,
            r.id,
            "waiting-peer",
            boundedCompute,
            boundedEnd,
            sourceCh.lane,
            st.stepIndex,
            "dp-sync",
          );
        }
      } else {
        pushCoalescedSpan(
          spans,
          r.id,
          "local-reserved",
          st.startMs,
          boundedEnd,
          sourceCh.lane,
          st.stepIndex,
          "p-token-budget",
        );
      }
      pCursor = boundedEnd;
    }
    if (pCursor < prefillEndMs - 1e-9) {
      pushCoalescedSpan(spans, r.id, "local-reserved", pCursor, prefillEndMs, sourceCh.lane, null, null);
    }
    if (transferStartMs > prefillEndMs) {
      pushCoalescedSpan(
        spans,
        r.id,
        "waiting-handoff",
        prefillEndMs,
        transferStartMs,
        sourceCh.lane,
        null,
        "d-admission",
      );
    }
    if (transferEndMs > transferStartMs) {
      pushCoalescedSpan(
        spans,
        r.id,
        "transferring",
        transferStartMs,
        transferEndMs,
        targetCh.lane,
        null,
        null,
      );
    }
    if (decodeStartMs > transferEndMs) {
      pushCoalescedSpan(
        spans,
        r.id,
        "decode-reserved",
        transferEndMs,
        decodeStartMs,
        targetCh.lane,
        null,
        "d-next-step",
      );
    }

    let dCursor = decodeStartMs;
    const dMemberSets = pdStepMemberSets[targetCh.flatLaneIndex]!;
    const dStartIdx = lowerBoundStepAfter(targetCh.steps, decodeStartMs + 1e-12);
    for (let si = dStartIdx; si < targetCh.steps.length; si++) {
      const st = targetCh.steps[si]!;
      if (st.startMs >= decodeEndMs - 1e-12) break;
      if (st.startMs > dCursor + 1e-9) {
        pushCoalescedSpan(spans, r.id, "decode-reserved", dCursor, st.startMs, targetCh.lane, null, null);
        dCursor = st.startMs;
      }
      const isMember = dMemberSets[si]!.has(r.id);
      const boundedEnd = Math.min(decodeEndMs, st.frameEndMs);
      if (isMember) {
        const boundedCompute = Math.min(boundedEnd, st.computeEndMs);
        pushCoalescedSpan(
          spans,
          r.id,
          "decode",
          st.startMs,
          boundedCompute,
          targetCh.lane,
          st.stepIndex,
          null,
        );
        if (boundedEnd > boundedCompute + 1e-9) {
          pushCoalescedSpan(
            spans,
            r.id,
            "waiting-peer",
            boundedCompute,
            boundedEnd,
            targetCh.lane,
            st.stepIndex,
            "dp-sync",
          );
        }
      } else {
        pushCoalescedSpan(
          spans,
          r.id,
          "decode-reserved",
          st.startMs,
          boundedEnd,
          targetCh.lane,
          st.stepIndex,
          "d-token-budget",
        );
      }
      dCursor = boundedEnd;
    }
    if (dCursor < decodeEndMs - 1e-9) {
      pushCoalescedSpan(spans, r.id, "decode-reserved", dCursor, decodeEndMs, targetCh.lane, null, null);
    }
    if (runMaxEndMs > decodeEndMs + 1e-9) {
      pushCoalescedSpan(spans, r.id, "completed", decodeEndMs, runMaxEndMs, null, null, null);
    }
    spansByReq[r.id] = freezeSpans(spans);

    rawReservationInputs.push({
      reqId: r.id,
      sourceCh,
      targetCh,
      sourceReserveMs,
      prefillStartMs,
      prefillEndMs,
      sourceBlocks,
      sourceKvReleaseMs,
      targetReserveMs,
      targetBlocks,
      payloadTargetBlocks,
      growthReservedBlocks,
      transferId: xferRec?.transferId ?? null,
      leaseToken: xferRec?.token ?? null,
      transferStartMs,
      transferEndMs,
      readIssuedMs,
      payloadStartMs,
      payloadEndMs,
      ackDoneMs,
      protocolSteps: xferRec?.protocolSteps ?? Object.freeze([]),
      decodeStartMs,
      decodeEndMs,
      payloadBytes,
    });
  }

  const pLeases = allocateDeterministicSlotLeases(pLeaseDrafts);
  const dLeases = allocateDeterministicSlotLeases(dLeaseDrafts);
  const allLeases = [...pLeases.leases, ...dLeases.leases].sort(
    (a, b) =>
      a.startMs - b.startMs ||
      a.lane.instanceId.localeCompare(b.lane.instanceId) ||
      a.lane.laneIndex - b.lane.laneIndex ||
      a.slotIndex - b.slotIndex,
  );

  const pdReservations: PdReservationFact[] = rawReservationInputs.map((item) =>
    Object.freeze({
      reqId: item.reqId,
      sourceLane: item.sourceCh.lane,
      targetLane: item.targetCh.lane,
      sourceReserveMs: item.sourceReserveMs,
      prefillStartMs: item.prefillStartMs,
      prefillEndMs: item.prefillEndMs,
      sourceBlocks: item.sourceBlocks,
      sourceKvReleaseMs: item.sourceKvReleaseMs,
      targetReserveMs: item.targetReserveMs,
      targetBlocks: item.targetBlocks,
      payloadTargetBlocks: item.payloadTargetBlocks,
      growthReservedBlocks: item.growthReservedBlocks,
      transferId: item.transferId,
      leaseToken: item.leaseToken,
      transferStartMs: item.transferStartMs,
      transferEndMs: item.transferEndMs,
      readIssuedMs: item.readIssuedMs,
      payloadStartMs: item.payloadStartMs,
      payloadEndMs: item.payloadEndMs,
      ackDoneMs: item.ackDoneMs,
      protocolSteps: item.protocolSteps,
      decodeStartMs: item.decodeStartMs,
      decodeEndMs: item.decodeEndMs,
      payloadBytes: item.payloadBytes,
      slotLeaseId: dLeases.leaseIdByReq.get(item.reqId) ?? null,
    }),
  );

  return {
    pdReservations: Object.freeze(pdReservations),
    slotLeases: Object.freeze(allLeases),
    spansByReq,
  };
}

/* ==========================================================================
   Deterministic addressable Paged-KV block pool (Round 2 §3.1)
   ========================================================================== */

export interface KvBlockReleaseExpectation {
  readonly generation: number;
  readonly transferId: number | null;
}

interface KvBlockPoolLease {
  readonly generation: number;
  readonly transferId: number | null;
  readonly blockIds: number[];
}

/**
 * Fixed-capacity block pool: every allocation takes the lowest free block IDs, a lease keeps
 * its addresses for its whole lifetime (`prefill → held` is an in-place state change), and a
 * release must match the lease's `generation + transferId`; duplicate or stale ACKs are rejected
 * without returning blocks twice. IDs are simulator-addressable, not physical device addresses.
 */
export class KvBlockPool {
  private readonly owner: Int32Array;
  private readonly leases = new Map<number, KvBlockPoolLease>();
  private freeCount: number;
  private lowestFreeHint = 0;
  private rejected = 0;

  constructor(readonly capacity: number) {
    if (!Number.isSafeInteger(capacity) || capacity < 0) throw new Error("无效的 KV 块池容量");
    this.owner = new Int32Array(capacity).fill(-1);
    this.freeCount = capacity;
  }

  get freeBlocks(): number {
    return this.freeCount;
  }

  get usedBlocks(): number {
    return this.capacity - this.freeCount;
  }

  get rejectedReleases(): number {
    return this.rejected;
  }

  ownerOf(blockId: number): number {
    return this.owner[blockId] ?? -1;
  }

  blocksOf(reqId: number): readonly number[] {
    return this.leases.get(reqId)?.blockIds ?? [];
  }

  leaseOf(reqId: number): KvBlockReleaseExpectation | null {
    const lease = this.leases.get(reqId);
    return lease ? { generation: lease.generation, transferId: lease.transferId } : null;
  }

  /** Append `count` lowest free blocks to the request's lease (opening a new lease if empty). */
  allocate(reqId: number, count: number, generation: number, transferId: number | null): readonly number[] {
    if (!Number.isSafeInteger(count) || count < 0) throw new Error("无效的 KV 块分配数量");
    if (count > this.freeCount) {
      throw new Error(`KV 块池容量不足：请求 ${count} 块，空闲 ${this.freeCount}/${this.capacity}`);
    }
    let lease = this.leases.get(reqId);
    if (lease && lease.generation !== generation) {
      throw new Error(`请求 ${reqId} 的 KV 租约代次不一致（${lease.generation} ≠ ${generation}）`);
    }
    if (!lease) {
      lease = { generation, transferId, blockIds: [] };
      this.leases.set(reqId, lease);
    }
    const ids: number[] = [];
    let cursor = this.lowestFreeHint;
    while (ids.length < count) {
      if (this.owner[cursor] === -1) {
        this.owner[cursor] = reqId;
        ids.push(cursor);
      }
      cursor++;
    }
    this.lowestFreeHint = cursor;
    this.freeCount -= count;
    lease.blockIds.push(...ids);
    return ids;
  }

  /** Return the `count` highest logical blocks of a live lease (addresses of the rest unchanged). */
  shrink(reqId: number, count: number): readonly number[] {
    const lease = this.leases.get(reqId);
    if (!lease || count > lease.blockIds.length) throw new Error(`请求 ${reqId} 的 KV 收缩超出租约`);
    const freed = lease.blockIds.splice(lease.blockIds.length - count, count);
    for (const id of freed) this.freeOne(id);
    if (lease.blockIds.length === 0) this.leases.delete(reqId);
    return freed;
  }

  /**
   * Release the whole lease when `expect` matches; returns `null` (and counts a rejection)
   * for a missing lease, a stale generation, a mismatched transferId or a duplicate ACK.
   */
  release(reqId: number, expect?: KvBlockReleaseExpectation): readonly number[] | null {
    const lease = this.leases.get(reqId);
    if (
      !lease ||
      (expect !== undefined &&
        (lease.generation !== expect.generation || lease.transferId !== expect.transferId))
    ) {
      this.rejected++;
      return null;
    }
    this.leases.delete(reqId);
    for (const id of lease.blockIds) this.freeOne(id);
    return lease.blockIds;
  }

  private freeOne(id: number): void {
    this.owner[id] = -1;
    this.freeCount++;
    if (id < this.lowestFreeHint) this.lowestFreeHint = id;
  }
}

/** 1-based transfer IDs: prefer real kernel-minted `transferId` from TransferLeaseToken, falling back to `targetReserveMs` order. */
export function buildPdTransferIdMap(
  pdReservations: readonly PdReservationFact[],
): ReadonlyMap<number, number> {
  const transferIdByReq = new Map<number, number>();
  let allKernelMinted = pdReservations.length > 0;
  for (const rv of pdReservations) {
    if (rv.transferId != null && rv.transferId > 0) {
      transferIdByReq.set(rv.reqId, rv.transferId);
    } else {
      allKernelMinted = false;
    }
  }
  if (allKernelMinted) return transferIdByReq;
  const ordered = [...pdReservations].sort(
    (a, b) =>
      (a.targetReserveMs ?? Number.POSITIVE_INFINITY) - (b.targetReserveMs ?? Number.POSITIVE_INFINITY) ||
      a.reqId - b.reqId,
  );
  for (let idx = 0; idx < ordered.length; idx++) {
    if (!transferIdByReq.has(ordered[idx]!.reqId)) {
      transferIdByReq.set(ordered[idx]!.reqId, idx + 1);
    }
  }
  return transferIdByReq;
}

/**
 * Replays every lane's already-ordered ResourceEvent stream once through a `KvBlockPool`,
 * producing immutable allocation chunks. Scrubbing/pausing never re-derives addresses from
 * the current request list: queries only filter these chunks by `allocMs <= t < freeMs`.
 * On `transfer-ack`, validates against the kernel-minted `TransferLeaseToken` (P1-03) instead
 * of self-validating against `pool.leaseOf(ev.reqId)`.
 */
export function buildKvBlockAllocations(
  channels: readonly InternalLaneChannel[],
  transferIdByReq: ReadonlyMap<number, number>,
  ackTokenByReq?: ReadonlyMap<number, TransferLeaseToken>,
): readonly KvBlockAllocationRecord[] {
  const records: KvBlockAllocationRecord[] = [];
  for (const ch of channels) {
    const pool = new KvBlockPool(ch.totalBlocks);
    const generationByReq = new Map<number, number>();
    const openByReq = new Map<number, number[]>();
    const closeOpen = (reqId: number, t: number) => {
      for (const idx of openByReq.get(reqId) ?? []) {
        records[idx] = Object.freeze({ ...records[idx]!, freeMs: t });
      }
      openByReq.delete(reqId);
    };
    const openRecord = (
      reqId: number,
      generation: number,
      firstLogicalBlock: number,
      blockIds: readonly number[],
      t: number,
      transferId: number | null,
    ) => {
      const list = openByReq.get(reqId) ?? [];
      list.push(records.length);
      openByReq.set(reqId, list);
      records.push(
        Object.freeze({
          flatLaneIndex: ch.flatLaneIndex,
          reqId,
          generation,
          firstLogicalBlock,
          blockIds: Object.freeze([...blockIds]),
          allocMs: t,
          freeMs: Number.POSITIVE_INFINITY,
          transferId,
        }),
      );
    };

    for (const ev of ch.resourceEvents) {
      const transferId = ch.role === "mixed" ? null : (transferIdByReq.get(ev.reqId) ?? null);
      if (ev.deltaBlocks > 0) {
        const before = pool.blocksOf(ev.reqId).length;
        let generation = generationByReq.get(ev.reqId) ?? 0;
        if (before === 0) {
          generation++;
          generationByReq.set(ev.reqId, generation);
        }
        const ids = pool.allocate(ev.reqId, ev.deltaBlocks, generation, transferId);
        openRecord(ev.reqId, generation, before, ids, ev.timeMs, transferId);
      } else if (ev.deltaBlocks < 0) {
        const need = -ev.deltaBlocks;
        if (ev.cause === "allocate") {
          const lease = pool.leaseOf(ev.reqId);
          if (!lease) throw new Error(`KV 块收缩找不到租约 (${laneKeyString(ch.lane)} #${ev.reqId})`);
          pool.shrink(ev.reqId, need);
          const kept = pool.blocksOf(ev.reqId);
          closeOpen(ev.reqId, ev.timeMs);
          if (kept.length > 0) openRecord(ev.reqId, lease.generation, 0, kept, ev.timeMs, lease.transferId);
        } else if (ev.cause === "transfer-ack") {
          const ackToken = ackTokenByReq?.get(ev.reqId) ?? null;
          const expect: KvBlockReleaseExpectation | null = ackToken
            ? { generation: ackToken.generation, transferId: ackToken.transferId }
            : pool.leaseOf(ev.reqId);
          const released = expect ? pool.release(ev.reqId, expect) : null;
          if (!released || released.length !== need) {
            throw new Error(
              `KV 块 ACK 租约校验失败 (${laneKeyString(ch.lane)} #${ev.reqId}: 释放 ${released?.length ?? 0} ≠ ${need})`,
            );
          }
          if (
            ackToken &&
            (ackToken.sourceInstanceId !== ch.lane.instanceId ||
              ackToken.sourceLaneIndex !== ch.lane.laneIndex ||
              ackToken.sourceBlockIds.length !== released.length ||
              ackToken.sourceBlockIds.some((id, idx) => id !== released[idx]))
          ) {
            throw new Error(
              `KV 块 ACK 物理地址与事件循环 TransferLeaseToken 不一致 (${laneKeyString(ch.lane)} #${ev.reqId})`,
            );
          }
          closeOpen(ev.reqId, ev.timeMs);
        } else {
          const expect = pool.leaseOf(ev.reqId);
          const released = expect ? pool.release(ev.reqId, expect) : null;
          if (!released || released.length !== need) {
            throw new Error(
              `KV 块释放与资源账本不守恒 (${laneKeyString(ch.lane)} #${ev.reqId}: 释放 ${released?.length ?? 0} ≠ ${need})`,
            );
          }
          closeOpen(ev.reqId, ev.timeMs);
        }
      }
    }
    if (pool.freeBlocks !== pool.capacity || openByReq.size > 0) {
      throw new Error(
        `KV 块池末态未清空 (${laneKeyString(ch.lane)}: 空闲 ${pool.freeBlocks}/${pool.capacity})`,
      );
    }
  }
  return Object.freeze(records);
}

function packPlaybackIndexBundle(params: {
  readonly runId: string;
  readonly channels: readonly InternalLaneChannel[];
  readonly requests: readonly RequestLifecycleV2[];
  readonly writeEvents: readonly TokenWriteEvent[];
  readonly flatLaneByKey: ReadonlyMap<string, number>;
}): PlaybackIndexBundle {
  const { runId, channels, requests, writeEvents, flatLaneByKey } = params;

  let totalSteps = 0;
  let totalMembers = 0;
  let totalWaitingIds = 0;
  let totalResourceEvents = 0;
  for (const ch of channels) {
    totalSteps += ch.steps.length;
    totalResourceEvents += ch.resourceEvents.length;
    for (let si = 0; si < ch.steps.length; si++) {
      totalMembers += ch.steps[si]!.members.length;
      totalWaitingIds += ch.stepAllWaitingIds[si]!.length;
    }
  }

  let totalSpans = 0;
  for (const r of requests) totalSpans += r.spans.length;

  const stepTimes = new Float64Array(totalSteps * 4);
  const stepOffsets = new Uint32Array(totalSteps * 4);
  const stepMeta = new Int32Array(totalSteps * 5);
  const stepMemberInts = new Int32Array(totalMembers * 10);
  const stepWaitingIds = new Int32Array(totalWaitingIds);
  const stepFamilyPrefixMs = new Float64Array((totalSteps + 1) * 9);

  const resourceEventTimes = new Float64Array(totalResourceEvents);
  const resourceDeltas = new Int32Array(totalResourceEvents * 6);
  const resourcePrefixSums = new Int32Array(totalResourceEvents * 4);

  const laneDescriptors: LaneIndexDescriptor[] = [];

  let stepCursor = 0;
  let memberCursor = 0;
  let waitingCursor = 0;
  let resCursor = 0;
  const famAcc = new Float64Array(9);

  for (const ch of channels) {
    const stepOffset = stepCursor;
    const stepCount = ch.steps.length;
    const numLayers = ch.plan.spec.numLayers;

    for (let si = 0; si < stepCount; si++) {
      const st = ch.steps[si]!;
      const bill = ch.stepBills[si];
      const allWait = ch.stepAllWaitingIds[si]!;

      const tBase = stepCursor * 4;
      stepTimes[tBase] = st.startMs;
      stepTimes[tBase + 1] = st.computeEndMs;
      stepTimes[tBase + 2] = st.frameEndMs;
      stepTimes[tBase + 3] = ch.stepCutoffsMs[si]!;

      const oBase = stepCursor * 4;
      stepOffsets[oBase] = memberCursor;
      stepOffsets[oBase + 1] = st.members.length;
      stepOffsets[oBase + 2] = waitingCursor;
      stepOffsets[oBase + 3] = allWait.length;

      const mBase = stepCursor * 5;
      stepMeta[mBase] = st.stepIndex;
      stepMeta[mBase + 1] = st.scheduledTokens;
      stepMeta[mBase + 2] = st.tokenBudget;
      stepMeta[mBase + 3] = st.pinnedHeadId ?? -1;
      stepMeta[mBase + 4] = st.isCriticalLane ? 1 : 0;

      for (const mem of st.members) {
        const mb = memberCursor * 10;
        const phaseCode = COMPUTE_PHASES.indexOf(mem.phase);
        const admCode = ADMISSION_KINDS.indexOf(mem.admissionKind);
        stepMemberInts[mb] = mem.reqId;
        stepMemberInts[mb + 1] = phaseCode;
        stepMemberInts[mb + 2] = mem.prefixBefore;
        stepMemberInts[mb + 3] = mem.scheduledPositions;
        stepMemberInts[mb + 4] = mem.processedAfter;
        stepMemberInts[mb + 5] = mem.emittedBefore;
        stepMemberInts[mb + 6] = mem.outputOrdinal ?? -1;
        stepMemberInts[mb + 7] = mem.blocksBefore;
        stepMemberInts[mb + 8] = mem.blocksDuring;
        stepMemberInts[mb + 9] = (mem.freedBlocksAtEnd << 2) | (admCode & 3);
        memberCursor++;
      }

      for (let wi = 0; wi < allWait.length; wi++) {
        stepWaitingIds[waitingCursor++] = allWait[wi]!;
      }

      if (bill?.charges && bill.charges.length > 0) {
        const famTotals = computeStepFamilyTotalsMs(bill.charges, numLayers);
        for (let fi = 0; fi < 9; fi++) {
          famAcc[fi]! += famTotals[STEP_OP_FAMILIES[fi]!];
        }
      }
      const pRow = (stepCursor + 1) * 9;
      for (let fi = 0; fi < 9; fi++) {
        stepFamilyPrefixMs[pRow + fi] = famAcc[fi]!;
      }

      stepCursor++;
    }

    const resourceOffset = resCursor;
    const resourceCount = ch.resourceEvents.length;
    let accBlocks = 0;
    let accSeqs = 0;
    let accHeld = 0;
    let accState = 0;

    for (const ev of ch.resourceEvents) {
      accBlocks += ev.deltaBlocks;
      accSeqs += ev.deltaSeqs;
      accHeld += ev.deltaHeld;
      accState += ev.deltaStateSlots;

      resourceEventTimes[resCursor] = ev.timeMs;
      const db = resCursor * 6;
      resourceDeltas[db] = ev.reqId;
      resourceDeltas[db + 1] = RESOURCE_CAUSES.indexOf(ev.cause);
      resourceDeltas[db + 2] = ev.deltaBlocks;
      resourceDeltas[db + 3] = ev.deltaSeqs;
      resourceDeltas[db + 4] = ev.deltaHeld;
      resourceDeltas[db + 5] = ev.deltaStateSlots;

      const pb = resCursor * 4;
      resourcePrefixSums[pb] = accBlocks;
      resourcePrefixSums[pb + 1] = accSeqs;
      resourcePrefixSums[pb + 2] = accHeld;
      resourcePrefixSums[pb + 3] = accState;
      resCursor++;
    }

    if (accBlocks !== 0 || accSeqs !== 0 || accHeld !== 0 || accState !== 0) {
      throw new Error(
        `资源事件账本末态不守恒 (${ch.lane.instanceId}#${ch.lane.laneIndex}): blocks=${accBlocks}, seqs=${accSeqs}, held=${accHeld}, state=${accState}`,
      );
    }

    laneDescriptors.push(
      Object.freeze({
        flatLaneIndex: ch.flatLaneIndex,
        lane: ch.lane,
        role: ch.role,
        totalBlocks: ch.totalBlocks,
        maxSeqs: ch.maxSeqs,
        tokenBudget: ch.tokenBudget,
        totalStateSlots: ch.totalStateSlots,
        stepOffset,
        stepCount,
        resourceOffset,
        resourceCount,
      }),
    );
  }

  const requestEventTimes = new Float64Array(totalSpans * 2);
  const requestEventOffsets = new Uint32Array(requests.length * 2);
  const requestEventMeta = new Int32Array(totalSpans * 3);
  let spanCursor = 0;

  for (let ri = 0; ri < requests.length; ri++) {
    const req = requests[ri]!;
    requestEventOffsets[ri * 2] = spanCursor;
    requestEventOffsets[ri * 2 + 1] = req.spans.length;
    for (const sp of req.spans) {
      requestEventTimes[spanCursor * 2] = sp.startMs;
      requestEventTimes[spanCursor * 2 + 1] = sp.endMs;
      const phaseCode = REQUEST_PHASES_V2.indexOf(sp.phase);
      const reasonIdx = Math.max(0, SPAN_REASONS.indexOf(sp.reason));
      requestEventMeta[spanCursor * 3] = (reasonIdx << 8) | (phaseCode & 0xff);
      requestEventMeta[spanCursor * 3 + 1] = sp.lane ? (flatLaneByKey.get(laneKeyString(sp.lane)) ?? -1) : -1;
      requestEventMeta[spanCursor * 3 + 2] = sp.stepIndex ?? -1;
      spanCursor++;
    }
  }

  const writeCount = writeEvents.length;
  const writeTimes = new Float64Array(writeCount);
  const writeRequestIds = new Uint32Array(writeCount);
  const writeOrdinals = new Uint32Array(writeCount);
  const writeMeta = new Int32Array(writeCount * 3);

  for (let wi = 0; wi < writeCount; wi++) {
    const w = writeEvents[wi]!;
    writeTimes[wi] = w.timeMs;
    writeRequestIds[wi] = w.reqId;
    writeOrdinals[wi] = w.outputOrdinal;
    writeMeta[wi * 3] = flatLaneByKey.get(laneKeyString(w.lane)) ?? 0;
    writeMeta[wi * 3 + 1] = w.stepIndex;
    writeMeta[wi * 3 + 2] = COMPUTE_PHASES.indexOf(w.phase);
  }

  return Object.freeze({
    schemaVersion: 2,
    runId,
    lanes: Object.freeze(laneDescriptors),
    stepTimes,
    stepOffsets,
    stepMeta,
    stepMemberInts,
    stepWaitingIds,
    stepFamilyPrefixMs,
    requestEventTimes,
    requestEventOffsets,
    requestEventMeta,
    resourceEventTimes,
    resourceDeltas,
    resourcePrefixSums,
    writeTimes,
    writeRequestIds,
    writeOrdinals,
    writeMeta,
  });
}

const v2LedgerCache = new WeakMap<WorkbenchSimulationRun, WorkbenchV2Ledger>();

export function getOrBuildWorkbenchV2Ledger(
  run: WorkbenchSimulationRun,
  explicitIdentity?: RunIdentity,
): WorkbenchV2Ledger {
  const existing = v2LedgerCache.get(run);
  if (existing && (!explicitIdentity || existing.identity.runId === explicitIdentity.runId)) {
    return existing;
  }

  const identity = explicitIdentity ?? buildRunIdentity(run.deployment);
  const channels: InternalLaneChannel[] = [];
  const channelByKey = new Map<string, InternalLaneChannel>();
  const rawWrites: RawWriteDraft[] = [];
  const rawResources: RawResourceDraft[] = [];
  const preemptionsOut: WorkbenchPreemptionRecord[] = [];
  const requestAssignedFlatLane = new Array<number>(run.requests.length).fill(-1);
  const requestEnqueueMs = run.requests.map((r) => r.arrivalMs);
  const runPlaybackEndMs =
    run.playbackEndMs ?? run.requests.reduce((mx, r) => Math.max(mx, r.endMs), run.metrics.elapsedMs);
  const momentsSet = new Set<number>([0, runPlaybackEndMs]);

  let pdReservations: readonly PdReservationFact[] = Object.freeze([]);
  let slotLeases: readonly SlotLease[];
  let spansByReq: readonly (readonly RequestSpan[])[];

  if (run.topology === "pd") {
    const pdData = populatePdLedgerData(
      run,
      channels,
      channelByKey,
      rawWrites,
      rawResources,
      requestAssignedFlatLane,
      requestEnqueueMs,
      momentsSet,
    );
    pdReservations = pdData.pdReservations;
    slotLeases = pdData.slotLeases;
    spansByReq = pdData.spansByReq;
  } else {
    const mixData = populateMixedLedgerData(
      run,
      channels,
      channelByKey,
      rawWrites,
      rawResources,
      preemptionsOut,
      requestAssignedFlatLane,
      requestEnqueueMs,
      momentsSet,
    );
    slotLeases = mixData.slotLeases;
    spansByReq = mixData.spansByReq;
  }

  rawWrites.sort(
    (a, b) =>
      a.timeMs - b.timeMs ||
      a.flatLaneIndex - b.flatLaneIndex ||
      a.reqId - b.reqId ||
      a.outputOrdinal - b.outputOrdinal,
  );
  const writeEventsByReq = Array.from({ length: run.requests.length }, () => [] as TokenWriteEvent[]);
  const writeEvents: TokenWriteEvent[] = rawWrites.map((w, idx) => {
    momentsSet.add(w.timeMs);
    const ev: TokenWriteEvent = Object.freeze({
      eventId: idx,
      timeMs: w.timeMs,
      reqId: w.reqId,
      lane: w.lane,
      stepIndex: w.stepIndex,
      phase: w.phase,
      outputOrdinal: w.outputOrdinal,
      isFirstToken: w.isFirstToken,
      isFinalToken: w.isFinalToken,
    });
    writeEventsByReq[w.reqId]!.push(ev);
    return ev;
  });

  const expectedWrites = run.jobs.reduce((sum, j) => sum + j.output, 0);
  if (writeEvents.length !== expectedWrites) {
    throw new Error(`写回事件总数 (${writeEvents.length}) 与各请求目标输出总和 (${expectedWrites}) 不守恒`);
  }

  rawResources.sort(
    (a, b) =>
      a.timeMs - b.timeMs ||
      a.priority - b.priority ||
      a.flatLaneIndex - b.flatLaneIndex ||
      a.emitOrder - b.emitOrder,
  );
  const resourceEvents: ResourceEvent[] = rawResources.map((r, idx) => {
    momentsSet.add(r.timeMs);
    const ev: ResourceEvent = Object.freeze({
      eventId: idx,
      timeMs: r.timeMs,
      sequence: idx,
      lane: r.lane,
      reqId: r.reqId,
      cause: r.cause,
      deltaBlocks: r.deltaBlocks,
      deltaSeqs: r.deltaSeqs,
      deltaHeld: r.deltaHeld,
      deltaStateSlots: r.deltaStateSlots,
    });
    channels[r.flatLaneIndex]!.resourceEvents.push(ev);
    return ev;
  });

  const requestsV2: RequestLifecycleV2[] = run.requests.map((baseReq) =>
    Object.freeze({
      ...baseReq,
      spans: spansByReq[baseReq.id]!,
      writeEvents: Object.freeze(writeEventsByReq[baseReq.id]!),
    }),
  );

  // Stable transfer identities: kernel-minted TransferLeaseToken bound directly to KvBlockPool ACK release.
  const transferIdByReq = buildPdTransferIdMap(pdReservations);
  const ackTokenByReq = new Map<number, TransferLeaseToken>();
  for (const rv of pdReservations) {
    if (rv.leaseToken) ackTokenByReq.set(rv.reqId, rv.leaseToken);
  }
  const kvBlockAllocations = buildKvBlockAllocations(channels, transferIdByReq, ackTokenByReq);
  const gatewayConfig = run.topology === "pd" ? (run._internal.pdGatewayConfig ?? null) : null;
  const pdGateway: PdGatewayTrace | null = gatewayConfig
    ? Object.freeze({
        config: gatewayConfig,
        decisions: run._internal.pdGatewayDecisions ?? Object.freeze([]),
        payloadGiBps: run.deployment.effectiveConfig.payloadGiBps,
        overheadMs: 0,
      })
    : null;

  const flatLaneByKey = new Map<string, number>(
    channels.map((ch) => [laneKeyString(ch.lane), ch.flatLaneIndex]),
  );

  const bundle = packPlaybackIndexBundle({
    runId: identity.runId,
    channels,
    requests: requestsV2,
    writeEvents,
    flatLaneByKey,
  });

  const clockLru = new Map<string, CompiledStepClock>();
  const compileLaneStepClock = (lane: LaneKey, stepIndex: number): CompiledStepClock | null => {
    const ch = channelByKey.get(laneKeyString(lane));
    if (!ch) return null;
    const pos = ch.steps.findIndex((s) => s.stepIndex === stepIndex);
    if (pos < 0) return null;
    const bill = ch.stepBills[pos];
    if (!bill?.charges || bill.charges.length === 0) return null;

    const cacheKey = `${lane.instanceId}#${lane.laneIndex}@${stepIndex}`;
    const hit = clockLru.get(cacheKey);
    if (hit) {
      clockLru.delete(cacheKey);
      clockLru.set(cacheKey, hit);
      return hit;
    }

    const compiled = compileStepLayerClock(bill.charges, ch.plan.spec.numLayers, {
      spec: ch.plan.spec,
      tpSize: ch.plan.inputSummary.tpSize,
      dpSize: ch.plan.inputSummary.dpSize,
      enableEp: ch.plan.inputSummary.enableEp,
      stepDurationMs: bill.ms,
    });
    if (clockLru.size >= MAX_COMPILED_CLOCK_LRU) {
      const oldest = clockLru.keys().next().value;
      if (oldest !== undefined) clockLru.delete(oldest);
    }
    clockLru.set(cacheKey, compiled);
    return compiled;
  };

  const exactMomentsMs = Object.freeze([...momentsSet].filter(Number.isFinite).sort((a, b) => a - b));

  const ledger: WorkbenchV2Ledger = Object.freeze({
    identity,
    run,
    channels: Object.freeze(channels),
    channelByKey,
    requests: Object.freeze(requestsV2),
    requestAssignedFlatLane: Object.freeze(requestAssignedFlatLane),
    requestEnqueueMs: Object.freeze(requestEnqueueMs),
    writeEvents: Object.freeze(writeEvents),
    resourceEvents: Object.freeze(resourceEvents),
    pdReservations,
    slotLeases,
    preemptions: Object.freeze(preemptionsOut),
    exactMomentsMs,
    bundle,
    kvBlockAllocations,
    pdGateway,
    compileLaneStepClock,
  });

  v2LedgerCache.set(run, ledger);
  return ledger;
}

export function clonePlaybackIndexBundle(bundle: PlaybackIndexBundle): PlaybackIndexBundle {
  return Object.freeze({
    schemaVersion: 2,
    runId: bundle.runId,
    lanes: bundle.lanes,
    stepTimes: new Float64Array(bundle.stepTimes),
    stepOffsets: new Uint32Array(bundle.stepOffsets),
    stepMeta: new Int32Array(bundle.stepMeta),
    stepMemberInts: new Int32Array(bundle.stepMemberInts),
    stepWaitingIds: new Int32Array(bundle.stepWaitingIds),
    stepFamilyPrefixMs: new Float64Array(bundle.stepFamilyPrefixMs),
    requestEventTimes: new Float64Array(bundle.requestEventTimes),
    requestEventOffsets: new Uint32Array(bundle.requestEventOffsets),
    requestEventMeta: new Int32Array(bundle.requestEventMeta),
    resourceEventTimes: new Float64Array(bundle.resourceEventTimes),
    resourceDeltas: new Int32Array(bundle.resourceDeltas),
    resourcePrefixSums: new Int32Array(bundle.resourcePrefixSums),
    writeTimes: new Float64Array(bundle.writeTimes),
    writeRequestIds: new Uint32Array(bundle.writeRequestIds),
    writeOrdinals: new Uint32Array(bundle.writeOrdinals),
    writeMeta: new Int32Array(bundle.writeMeta),
  });
}

export function extractPlaybackBundleTransferables(bundle: PlaybackIndexBundle): ArrayBuffer[] {
  const candidates: readonly ArrayBufferLike[] = [
    bundle.stepTimes.buffer,
    bundle.stepOffsets.buffer,
    bundle.stepMeta.buffer,
    bundle.stepMemberInts.buffer,
    bundle.stepWaitingIds.buffer,
    bundle.stepFamilyPrefixMs.buffer,
    bundle.requestEventTimes.buffer,
    bundle.requestEventOffsets.buffer,
    bundle.requestEventMeta.buffer,
    bundle.resourceEventTimes.buffer,
    bundle.resourceDeltas.buffer,
    bundle.resourcePrefixSums.buffer,
    bundle.writeTimes.buffer,
    bundle.writeRequestIds.buffer,
    bundle.writeOrdinals.buffer,
    bundle.writeMeta.buffer,
  ];
  const unique = new Set<ArrayBuffer>();
  for (const buf of candidates) {
    if (buf instanceof ArrayBuffer) unique.add(buf);
  }
  return [...unique];
}

export function buildWorkbenchRunSummary(ledger: WorkbenchV2Ledger): WorkbenchRunSummary {
  const { run } = ledger;
  const exactInit =
    (run as WorkbenchSimulationRun & { readonly exactRecommendedInitialClockMs?: number })
      .exactRecommendedInitialClockMs ?? run.recommendedInitialClockMs;
  const initialCompiledClocks: {
    readonly lane: LaneKey;
    readonly stepIndex: number;
    readonly clock: CompiledStepClock;
  }[] = [];

  for (const ch of ledger.channels) {
    const activeAtInit = ch.steps.find((s) => s.startMs <= exactInit && exactInit < s.frameEndMs);
    if (activeAtInit && activeAtInit.compiledClockId !== null) {
      const clock = ledger.compileLaneStepClock(ch.lane, activeAtInit.stepIndex);
      if (clock) {
        initialCompiledClocks.push(
          Object.freeze({
            lane: ch.lane,
            stepIndex: activeAtInit.stepIndex,
            clock,
          }),
        );
      }
    }
  }

  const playbackEndMs =
    run.playbackEndMs ?? run.requests.reduce((mx, r) => Math.max(mx, r.endMs), run.metrics.elapsedMs);
  const firstArrivalMs =
    run.firstArrivalMs ??
    run.requests.reduce((mn, r) => Math.min(mn, r.arrivalMs), run.requests.length > 0 ? Infinity : 0);
  const makespanDurationMs =
    run.makespanDurationMs ??
    Math.max(0, playbackEndMs - (Number.isFinite(firstArrivalMs) ? firstArrivalMs : 0));
  const pdPolicyProvenance: PdGatewayPolicy | "legacy-greedy" | null =
    run.topology === "pd"
      ? (run.pdPolicyProvenance ?? run._internal.pdGatewayConfig?.policy ?? "legacy-greedy")
      : null;

  return Object.freeze({
    identity: ledger.identity,
    deployment: run.deployment,
    topology: run.topology,
    playbackEndMs,
    makespanDurationMs,
    firstArrivalMs: Number.isFinite(firstArrivalMs) ? firstArrivalMs : 0,
    pdPolicyProvenance,
    metrics: run.metrics,
    requests: ledger.requests,
    requestAssignedFlatLane: ledger.requestAssignedFlatLane,
    requestEnqueueMs: ledger.requestEnqueueMs,
    preemptions: ledger.preemptions,
    pdReservations: ledger.pdReservations,
    slotLeases: ledger.slotLeases,
    eventPins: run.eventPins,
    recommendedInitialClockMs: run.recommendedInitialClockMs,
    exactRecommendedInitialClockMs: exactInit,
    exactMomentsMs: ledger.exactMomentsMs,
    assumptions: run.assumptions,
    initialCompiledClocks: Object.freeze(initialCompiledClocks),
    kvBlockAllocations: ledger.kvBlockAllocations,
    pdGateway: ledger.pdGateway,
  });
}

export type WorkbenchWireRequestScalar = Omit<WorkbenchRequestLifecycle, "writeTimestampsMs">;

export interface WorkbenchWireRunSummary {
  readonly identity: RunIdentity;
  readonly deploymentInput: WorkbenchDeploymentInput;
  readonly acceptRisk: boolean;
  readonly topology: "mixed" | "pd";
  readonly playbackEndMs: number;
  readonly makespanDurationMs: number;
  readonly firstArrivalMs: number;
  readonly pdPolicyProvenance: PdGatewayPolicy | "legacy-greedy" | null;
  readonly metrics: WorkbenchRunSummary["metrics"];
  readonly requestScalars: readonly WorkbenchWireRequestScalar[];
  readonly requestAssignedFlatLane: readonly number[];
  readonly requestEnqueueMs: readonly number[];
  readonly preemptions: readonly WorkbenchPreemptionRecord[];
  readonly pdReservations: readonly PdReservationFact[];
  readonly slotLeases: readonly SlotLease[];
  readonly eventPins: readonly WorkbenchTimelineEventPin[];
  readonly recommendedInitialClockMs: number;
  readonly exactRecommendedInitialClockMs: number;
  readonly exactMomentsMs: readonly number[];
  readonly assumptions: readonly string[];
  readonly kvBlockAllocations: readonly KvBlockAllocationRecord[];
  readonly pdGateway: PdGatewayTrace | null;
}

export function packWorkbenchWireRunSummary(
  ledger: WorkbenchV2Ledger,
  deploymentInput: WorkbenchDeploymentInput,
  acceptRisk: boolean,
): WorkbenchWireRunSummary {
  const { run } = ledger;
  const exactInit = run.exactRecommendedInitialClockMs ?? run.recommendedInitialClockMs;
  const playbackEndMs =
    run.playbackEndMs ?? run.requests.reduce((mx, r) => Math.max(mx, r.endMs), run.metrics.elapsedMs);
  const firstArrivalMs =
    run.firstArrivalMs ??
    run.requests.reduce((mn, r) => Math.min(mn, r.arrivalMs), run.requests.length > 0 ? Infinity : 0);
  const safeFirstArrivalMs = Number.isFinite(firstArrivalMs) ? firstArrivalMs : 0;
  const makespanDurationMs = run.makespanDurationMs ?? Math.max(0, playbackEndMs - safeFirstArrivalMs);
  const pdPolicyProvenance: PdGatewayPolicy | "legacy-greedy" | null =
    run.topology === "pd"
      ? (run.pdPolicyProvenance ?? run._internal.pdGatewayConfig?.policy ?? "legacy-greedy")
      : null;
  const requestScalars: WorkbenchWireRequestScalar[] = run.requests.map((r) => {
    const { writeTimestampsMs: _omit, ...scalar } = r;
    return Object.freeze(scalar);
  });

  return Object.freeze({
    identity: ledger.identity,
    deploymentInput,
    acceptRisk,
    topology: run.topology,
    playbackEndMs,
    makespanDurationMs,
    firstArrivalMs: safeFirstArrivalMs,
    pdPolicyProvenance,
    metrics: run.metrics,
    requestScalars: Object.freeze(requestScalars),
    requestAssignedFlatLane: ledger.requestAssignedFlatLane,
    requestEnqueueMs: ledger.requestEnqueueMs,
    preemptions: ledger.preemptions,
    pdReservations: ledger.pdReservations,
    slotLeases: ledger.slotLeases,
    eventPins: run.eventPins,
    recommendedInitialClockMs: run.recommendedInitialClockMs,
    exactRecommendedInitialClockMs: exactInit,
    exactMomentsMs: ledger.exactMomentsMs,
    assumptions: run.assumptions,
    kvBlockAllocations: ledger.kvBlockAllocations,
    pdGateway: ledger.pdGateway,
  });
}

export function unpackWorkbenchWireRunSummary(
  wire: WorkbenchWireRunSummary,
  bundle: PlaybackIndexBundle,
  precomputedDeployment?: WorkbenchDeploymentReport,
): WorkbenchRunSummary {
  let deployment = precomputedDeployment;
  if (!deployment) {
    const initial = evaluateWorkbenchDeployment(wire.deploymentInput);
    deployment =
      wire.acceptRisk &&
      initial.blockerKind === "tight-budget-risk" &&
      !initial.effectiveConfig.allowTightBudgetConditional
        ? evaluateWorkbenchDeployment({
            ...wire.deploymentInput,
            overrides: {
              ...wire.deploymentInput.overrides,
              allowTightBudgetConditional: true,
            },
          })
        : initial;
  }

  const nReqs = wire.requestScalars.length;
  const writesByReq = Array.from({ length: nReqs }, () => [] as TokenWriteEvent[]);
  const timestampsByReq = Array.from({ length: nReqs }, () => [] as number[]);

  const nWrites = bundle.writeTimes.length;
  for (let wi = 0; wi < nWrites; wi++) {
    const reqId = bundle.writeRequestIds[wi]!;
    const timeMs = bundle.writeTimes[wi]!;
    const ord = bundle.writeOrdinals[wi]!;
    const flatLane = bundle.writeMeta[wi * 3]!;
    const stepIndex = bundle.writeMeta[wi * 3 + 1]!;
    const phaseCode = bundle.writeMeta[wi * 3 + 2]!;
    const lane = bundle.lanes[flatLane]?.lane ?? Object.freeze({ instanceId: "A01", laneIndex: 0 });
    const targetOut = wire.requestScalars[reqId]?.outputTokens ?? 0;

    timestampsByReq[reqId]?.push(timeMs);
    writesByReq[reqId]?.push(
      Object.freeze({
        eventId: wi,
        timeMs,
        reqId,
        lane,
        stepIndex,
        phase: COMPUTE_PHASES[phaseCode] ?? "decode",
        outputOrdinal: ord,
        isFirstToken: ord === 1,
        isFinalToken: ord === targetOut,
      }),
    );
  }

  const requests: RequestLifecycleV2[] = wire.requestScalars.map((scalar, ri) => {
    const spanStart = bundle.requestEventOffsets[ri * 2] ?? 0;
    const spanCount = bundle.requestEventOffsets[ri * 2 + 1] ?? 0;
    const spans: RequestSpan[] = new Array(spanCount);
    for (let si = 0; si < spanCount; si++) {
      const flat = spanStart + si;
      const packedPhase = bundle.requestEventMeta[flat * 3]!;
      const flatLane = bundle.requestEventMeta[flat * 3 + 1]!;
      const rawStep = bundle.requestEventMeta[flat * 3 + 2]!;
      const phase = REQUEST_PHASES_V2[packedPhase & 0xff] ?? "ingress-waiting";
      const reason = SPAN_REASONS[packedPhase >>> 8] ?? null;
      spans[si] = Object.freeze({
        reqId: scalar.id,
        phase,
        startMs: bundle.requestEventTimes[flat * 2]!,
        endMs: bundle.requestEventTimes[flat * 2 + 1]!,
        lane: flatLane >= 0 ? (bundle.lanes[flatLane]?.lane ?? null) : null,
        stepIndex: rawStep >= 0 ? rawStep : null,
        reason,
      });
    }

    return Object.freeze({
      ...scalar,
      writeTimestampsMs: Object.freeze(timestampsByReq[ri]!),
      spans: Object.freeze(spans),
      writeEvents: Object.freeze(writesByReq[ri]!),
    });
  });

  return Object.freeze({
    identity: wire.identity,
    deployment,
    topology: wire.topology,
    playbackEndMs: wire.playbackEndMs,
    makespanDurationMs: wire.makespanDurationMs,
    firstArrivalMs: wire.firstArrivalMs,
    pdPolicyProvenance: wire.pdPolicyProvenance,
    metrics: wire.metrics,
    requests: Object.freeze(requests),
    requestAssignedFlatLane: wire.requestAssignedFlatLane,
    requestEnqueueMs: wire.requestEnqueueMs,
    preemptions: wire.preemptions,
    pdReservations: wire.pdReservations,
    slotLeases: wire.slotLeases,
    eventPins: wire.eventPins,
    recommendedInitialClockMs: wire.recommendedInitialClockMs,
    exactRecommendedInitialClockMs: wire.exactRecommendedInitialClockMs,
    exactMomentsMs: wire.exactMomentsMs,
    assumptions: wire.assumptions,
    initialCompiledClocks: Object.freeze([]),
    kvBlockAllocations: wire.kvBlockAllocations,
    pdGateway: wire.pdGateway,
  });
}
