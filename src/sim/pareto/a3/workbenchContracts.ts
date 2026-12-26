import type { DeployPlanReport } from "../../modelspec/deployCalculator";
import type { MixedPreemptionEvent } from "./events";
import type {
  PdGatewayBlockReason,
  PdGatewayConfig,
  PdGatewayPolicy,
  PdHandoffWaitKind,
  PdHandoffWaitSpan,
  PdTransferProtocolStep,
  PdTransferRecord,
  TransferLeaseToken,
} from "./pdEvents";

export type { PdHandoffWaitKind, PdHandoffWaitSpan };

import type {
  CompiledLayerSlice,
  CompiledStepClock,
  CompiledStepOperation,
  LocatedStepOperation,
  StepOpFamily,
} from "./stepLayerClock";
import type {
  WorkbenchComparisonReport,
  WorkbenchDeploymentInput,
  WorkbenchDeploymentReport,
  WorkbenchRankMemory,
  WorkbenchRequestLifecycle,
  WorkbenchTimelineEventPin,
} from "./workbenchTrace";

/* ==========================================================================
   A. Experiment Identity & Provenance
   ========================================================================== */

export type RequestId = number;
export type InstanceId = string;
export type RunId = string;

export type PoolRole = "mixed" | "prefill" | "decode";

export interface LaneKey {
  readonly instanceId: InstanceId;
  readonly laneIndex: number;
}

export interface RunIdentity {
  readonly schemaVersion: 2;
  readonly sessionId: string;
  readonly runId: RunId;
  readonly revision: number;
  readonly effectiveInputKey: string;
  readonly modelKey: string;
  readonly workloadKey: string;
  readonly scriptKey: string;
  readonly ruleVersion: string;
  readonly kernelVersion: string;
}

export type EvidenceKind = "simulation-event" | "modeled-cost" | "derived" | "assumption" | "unavailable";

/* ==========================================================================
   B. Role-Separated Deployment Capacity & P/D Boundary Validation
   ========================================================================== */

export interface RoleDeployment {
  readonly role: PoolRole;
  readonly instanceIds: readonly InstanceId[];
  readonly instanceCount: number;
  readonly nodesPerInstance: number;
  readonly cardsPerInstance: number;
  readonly tpSize: number;
  readonly dpSize: number;
  readonly ppSize: number;
  readonly enableEp: boolean;
  readonly maxModelLen: number;
  readonly maxNumBatchedTokens: number;
  readonly maxNumSeqs: number;
  readonly gpuMemoryUtilization: number;
  readonly blockSizeTokens: number;
  readonly kvBytesPerBlock: number;
  readonly usableBlocksPerLane: number;
  readonly usableBlocksRange: readonly [number, number];
  readonly requiredBlocksForMaxLen: number;
  readonly requiredBlocksForLongestJob: number;
  readonly ranks: readonly WorkbenchRankMemory[];
  readonly plan: DeployPlanReport;
  readonly canBoot: boolean;
  readonly canReplayUnconditionally: boolean;
  readonly blockerKind: WorkbenchDeploymentReport["blockerKind"];
}

export interface PdBoundaryCheck {
  readonly reqId: RequestId;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly prefillTokens: number;
  readonly transferredPrefixTokens: number;
  readonly decodeContextTokens: number;
  readonly requiredSourceBlocks: number;
  readonly requiredTargetBlocks: number;
  readonly valid: boolean;
  readonly reason: string | null;
}

/* ==========================================================================
   C. Physical Rank & Parallel Group Binding (Zero Three.js Dependency)
   ========================================================================== */

export interface RankBinding {
  readonly instanceId: InstanceId;
  readonly physicalHostId: string;
  readonly role: PoolRole;
  readonly nodeIndex: number;
  readonly deviceIndex: number;
  readonly cardIndex: number;
  readonly dieIndex: number;
  readonly rank: number;
  readonly dpLaneIndex: number;
  readonly tpGroupId: string;
  readonly dpGroupId: string;
  readonly ppStageIndex: number;
  readonly epGroupId: string | null;
  readonly memory: WorkbenchRankMemory;
}

export interface UvRect {
  readonly u0: number;
  readonly v0: number;
  readonly u1: number;
  readonly v1: number;
}

export interface PhysicalCardAnchor {
  readonly physicalHostId: string;
  readonly cardIndex: number;
  readonly drawerId: string;
  readonly meshId: string;
  readonly dieLocalRegions: readonly UvRect[];
}

/* ==========================================================================
   D. Waiting Queue & SRF Decision Projection at Fact Clock
   ========================================================================== */

export type QueuePriority = "pinned-head" | "resume" | "aged-long" | "short" | "normal" | "after-cutoff";

export interface WaitingEntry {
  readonly reqId: RequestId;
  readonly lane: LaneKey;
  readonly arrivalMs: number;
  readonly enqueueMs: number;
  readonly waitingSinceMs: number;
  readonly originalOrder: number;
  readonly currentOrder: number;
  readonly priority: QueuePriority;
  readonly isPinnedHead: boolean;
  readonly resumeCount: number;
  readonly computedPositions: number;
  readonly emittedTokens: number;
  readonly agingDueMs: number | null;
}

export interface QueueAtClock {
  readonly lane: LaneKey;
  readonly timeMs: number;
  readonly cutoffMs: number;
  readonly frozenBatchIds: readonly RequestId[];
  readonly actualWaiting: readonly WaitingEntry[];
  readonly projectedWaiting: readonly WaitingEntry[];
  readonly pinnedHeadId: RequestId | null;
  readonly projectedHeadId: RequestId | null;
  readonly nextDecisionMs: number | null;
  readonly queuePolicy: "fcfs" | "short-request-first";
}

/* ==========================================================================
   E. Physical Lane Step & Batch Member Facts
   ========================================================================== */

export type ComputePhase = "prefill" | "rebuild" | "decode";

export interface BatchMemberFact {
  readonly reqId: RequestId;
  readonly phase: ComputePhase;
  readonly prefixBefore: number;
  readonly scheduledPositions: number;
  readonly processedAfter: number;
  readonly emittedBefore: number;
  readonly outputOrdinal: number | null;
  readonly blocksBefore: number;
  readonly blocksDuring: number;
  readonly freedBlocksAtEnd: number;
  readonly admissionKind: "new" | "continued" | "resumed";
}

export interface LaneStepFact {
  readonly lane: LaneKey;
  readonly stepIndex: number;
  readonly startMs: number;
  readonly computeEndMs: number;
  readonly frameEndMs: number;
  readonly scheduledTokens: number;
  readonly tokenBudget: number;
  readonly members: readonly BatchMemberFact[];
  readonly waitingIdsAtDecision: readonly RequestId[];
  readonly pinnedHeadId: RequestId | null;
  readonly preemptions: readonly MixedPreemptionEvent[];
  readonly compiledClockId: string | null;
  readonly isCriticalLane: boolean;
}

/* ==========================================================================
   F. True Request Phase Intervals (12-State Half-Open [startMs, endMs))
   ========================================================================== */

export type RequestPhaseV2 =
  | "unarrived"
  | "ingress-waiting"
  | "local-reserved"
  | "prefill"
  | "preempted"
  | "rebuild"
  | "waiting-handoff"
  | "transferring"
  | "decode-reserved"
  | "decode"
  | "waiting-peer"
  | "completed";

export interface RequestSpan {
  readonly reqId: RequestId;
  readonly phase: RequestPhaseV2;
  readonly startMs: number;
  readonly endMs: number;
  readonly lane: LaneKey | null;
  readonly stepIndex: number | null;
  readonly reason: string | null;
}

export interface RequestLifecycleV2 extends WorkbenchRequestLifecycle {
  readonly spans: readonly RequestSpan[];
  readonly writeEvents: readonly TokenWriteEvent[];
}

/* ==========================================================================
   G. Token Writeback & Asynchronous Resource Ledger Events (event.timeMs <= t)
   ========================================================================== */

export interface TokenWriteEvent {
  readonly eventId: number;
  readonly timeMs: number;
  readonly reqId: RequestId;
  readonly lane: LaneKey;
  readonly stepIndex: number;
  readonly phase: ComputePhase;
  readonly outputOrdinal: number;
  readonly isFirstToken: boolean;
  readonly isFinalToken: boolean;
}

export type ResourceChangeCause =
  | "admit"
  | "allocate"
  | "preempt"
  | "rebuild"
  | "prefill-complete"
  | "decode-reserve"
  | "transfer-ack"
  | "completion";

export interface ResourceEvent {
  readonly eventId: number;
  readonly timeMs: number;
  readonly sequence: number;
  readonly lane: LaneKey;
  readonly reqId: RequestId;
  readonly cause: ResourceChangeCause;
  readonly deltaBlocks: number;
  readonly deltaSeqs: number;
  readonly deltaHeld: number;
  readonly deltaStateSlots: number;
}

export interface LaneResourceSnapshot {
  readonly lane: LaneKey;
  readonly role: PoolRole;
  readonly timeMs: number;
  readonly usedBlocks: number;
  readonly totalBlocks: number;
  readonly usedSeqs: number;
  readonly maxSeqs: number;
  readonly heldSeqs: number;
  readonly usedStateSlots: number | null;
  readonly totalStateSlots: number | null;
  readonly activeSlotLeases: readonly SlotLease[];
}

/* ==========================================================================
   H. P/D Reservation & Stable Slot Leases
   ========================================================================== */

export interface SlotLease {
  readonly leaseId: string;
  readonly lane: LaneKey;
  readonly slotIndex: number;
  readonly reqId: RequestId;
  readonly startMs: number;
  readonly endMs: number;
  readonly state: "reserved" | "transferring" | "waiting-compute" | "active";
}

export interface PdReservationFact {
  readonly reqId: RequestId;
  readonly sourceLane: LaneKey;
  readonly targetLane: LaneKey | null;
  readonly sourceReserveMs: number;
  readonly prefillStartMs: number;
  readonly prefillEndMs: number;
  readonly sourceBlocks: number;
  readonly sourceKvReleaseMs: number;
  readonly targetReserveMs: number | null;
  readonly targetBlocks: number;
  /** Destination blocks that receive copied prefix KV payload from P (`receiving` state). */
  readonly payloadTargetBlocks?: number;
  /** Destination blocks reserved solely for future Decode output growth (`reserved` state). */
  readonly growthReservedBlocks?: number;
  readonly transferId?: number | null;
  readonly leaseToken?: TransferLeaseToken | null;
  readonly transferStartMs: number | null;
  readonly transferEndMs: number | null;
  readonly readIssuedMs?: number | null;
  readonly payloadStartMs?: number | null;
  readonly payloadEndMs?: number | null;
  readonly ackDoneMs?: number | null;
  readonly admissibleAtMs?: number | null;
  readonly handoffWaitSpans?: readonly PdHandoffWaitSpan[];
  readonly protocolSteps?: readonly PdTransferProtocolStep[];
  readonly decodeStartMs: number | null;
  readonly decodeEndMs: number | null;
  readonly payloadBytes: number;
  readonly slotLeaseId: string | null;
}

/* ==========================================================================
   I. P/D Gate & Handoff FIFO Diagnostic (Head Blocked vs Follower Waiting)
   ========================================================================== */

export type PdGateState = "open" | "link-busy" | "blocked" | "waiting-predecessor";

export type PdBlockReason = "seq" | "kv" | "state-slots";

export const PD_REASON_MASK = Object.freeze({
  SEQ_FULL: 1,
  KV_INSUFFICIENT: 2,
  STATE_SLOTS_FULL: 4,
} as const);

export interface PdLaneEvidence {
  readonly lane: LaneKey;
  readonly usedSeqs: number;
  readonly maxSeqs: number;
  readonly usedBlocks: number;
  readonly totalBlocks: number;
  readonly requiredBlocks: number;
  readonly usedStateSlots: number | null;
  readonly totalStateSlots: number | null;
  readonly reasonMask: number;
  readonly reasons: readonly PdBlockReason[];
  readonly occupyingReqIds: readonly RequestId[];
  readonly slotLeases: readonly SlotLease[];
  readonly earliestReleaseReqId: RequestId | null;
  readonly earliestReleaseMs: number | null;
  readonly firstSufficientResourceMs: number | null;
}

export interface PdIdleCorridorPair {
  readonly sourceInstanceId: InstanceId;
  readonly targetInstanceId: InstanceId;
  readonly waitingReqId: RequestId | null;
}

export interface PdHeldRequestGateFact {
  readonly reqId: RequestId;
  readonly sourceLane: LaneKey;
  readonly targetLane?: LaneKey | null;
  readonly heldSinceMs: number;
  readonly waitingMs: number;
  readonly requiredTargetBlocks: number;
  readonly state: PdGateState;
  readonly predecessorReqId: RequestId | null;
  readonly reasonMask: number;
  readonly reasons: readonly PdBlockReason[];
  readonly blockedReasons?: readonly PdGatewayBlockReason[];
  readonly earliestReleaseReqId: RequestId | null;
  readonly earliestReleaseMs: number | null;
  readonly firstSufficientResourceMs: number | null;
  readonly actualAdmissionMs: number | null;
}

/**
 * Per-Decode-lane independent handoff gate snapshot (P1-04): local waiting queue,
 * head blocking reasons (including `link-busy`), local predecessor chain, and
 * target-scoped earliest releaser prediction.
 */
export interface PdDecodeInstanceGateAtClock {
  readonly instanceId: InstanceId;
  readonly lane: LaneKey;
  readonly state: PdGateState;
  readonly headReqId: RequestId | null;
  readonly headSourceLane: LaneKey | null;
  readonly localWaitingReqIds: readonly RequestId[];
  readonly activeTransferReqId: RequestId | null;
  readonly activeTransferId: number | null;
  readonly activeTransferEndMs: number | null;
  readonly blockedReasons: readonly PdGatewayBlockReason[];
  readonly resourceReasonMask: number;
  readonly resourceReasons: readonly PdBlockReason[];
  readonly usedSeqs: number;
  readonly maxSeqs: number;
  readonly usedBlocks: number;
  readonly totalBlocks: number;
  readonly requiredBlocks: number;
  readonly usedStateSlots: number | null;
  readonly totalStateSlots: number | null;
  readonly occupyingReqIds: readonly RequestId[];
  readonly earliestReleaserReqId: RequestId | null;
  readonly earliestReleaseMs: number | null;
  readonly firstSufficientResourceMs: number | null;
  readonly remainingHoldMs: number | null;
  readonly heldRequests: readonly PdHeldRequestGateFact[];
}

export interface PdGateFact {
  readonly state: PdGateState;
  readonly timeMs: number;
  readonly headReqId: RequestId | null;
  readonly sourceLane: LaneKey | null;
  readonly orderedHeldReqIds: readonly RequestId[];
  readonly predecessorReqId: RequestId | null;
  readonly checkedLanes: readonly PdLaneEvidence[];
  readonly selectedTargetLane: LaneKey | null;
  readonly reasonMask: number;
  readonly activeTransferReqId: RequestId | null;
  readonly actualAdmissionMs: number | null;
  readonly earliestReleaseReqId: RequestId | null;
  readonly earliestReleaseMs: number | null;
  readonly firstSufficientResourceMs: number | null;
  readonly remainingHoldMs: number | null;
  readonly heldRequests: readonly PdHeldRequestGateFact[];
  readonly decodeGatesByInstance?: readonly PdDecodeInstanceGateAtClock[];
  readonly idleCorridorPair?: PdIdleCorridorPair | null;
}

/* ==========================================================================
   J. Observation Focus & poolChoice22 Priority Resolution
   ========================================================================== */

export interface ObservationIntent {
  readonly scope: "global" | "request" | "host" | "lane";
  readonly reqId: RequestId | null;
  readonly instanceId: InstanceId | null;
  readonly lane: LaneKey | null;
}

export type FocusReason =
  | "explicit-host"
  | "explicit-lane"
  | "blocking-slot-owner"
  | "followed-request"
  | "gate-receiver"
  | "preemption"
  | "queue-pressure"
  | "longest-active-step"
  | "idle-fallback";

export interface ResolvedObservation {
  readonly intent: ObservationIntent;
  readonly selectedHostId: InstanceId | null;
  readonly selectedLane: LaneKey | null;
  readonly followedReqId: RequestId | null;
  readonly observedBatchReqIds: readonly RequestId[];
  readonly reason: FocusReason;
  readonly participating: boolean;
  readonly releasingReqId: RequestId | null;
  readonly explanation: string | null;
}

/* ==========================================================================
   K. Exact Per-Lane Operation & Tensor Workload Facts
   ========================================================================== */

export interface OperationDetail {
  readonly operation: CompiledStepOperation;
  readonly layer: CompiledLayerSlice;
  readonly located: LocatedStepOperation;
  readonly lane: LaneKey;
  readonly stepIndex: number;
  readonly stepStartMs: number;
  readonly computeEndMs: number;
  readonly frameEndMs: number;
  readonly waitingPeerSync: boolean;
}

export interface TensorWorkloadRequestSlice {
  readonly reqId: RequestId;
  readonly queryPositions: number;
  readonly prefixBefore: number;
  readonly processedAfter: number;
  readonly allocatedBlocks: number;
  readonly allocatedCapacityTokens: number;
}

export interface TensorWorkloadFact {
  readonly lane: LaneKey;
  readonly stepIndex: number;
  readonly layerIndex: number;
  readonly scheduledTokens: number;
  readonly prefillPositions: number;
  readonly decodePositions: number;
  readonly rebuildPositions: number;
  readonly perRequest: readonly TensorWorkloadRequestSlice[];
  readonly queryRows: number;
  readonly logicalKvPositionsBefore: number;
  readonly logicalKvPositionsAfter: number;
  readonly modelHeads: number | null;
  readonly billedHeadsPerRank: number | null;
  readonly sparseTopK: number | null;
  readonly reusedIndexFrom: number | null;
  readonly expertCount: number | null;
  readonly selectedExpertCount: number | null;
  readonly sharedExpertCount: number | null;
  readonly expertRows: number | null;
  readonly actualExpertIds: readonly number[] | null;
  readonly estimatedKvReadBytes: number | null;
  readonly kvReadEvidence: EvidenceKind;
}

/* ==========================================================================
   L. Cross-Step Prefix-Integral Activity Envelope & Playback Query
   ========================================================================== */

export interface ActivityWindow {
  readonly startMs: number;
  readonly endMs: number;
  readonly lane: LaneKey;
  readonly familyActiveMs: Readonly<Record<StepOpFamily, number>>;
  readonly waitingPeerMs: number;
  readonly idleMs: number;
  readonly writes: number;
  readonly outputTokens: number;
}

export interface PlaybackQuery {
  readonly runId: RunId;
  readonly clockMs: number;
  readonly observation: ObservationIntent;
  readonly windowMs: number;
  readonly previousClockMs: number | null;
}

/* ==========================================================================
   M. Comparison Evidence & First Divergence Facts
   ========================================================================== */

export type DivergenceKind =
  | "assignment"
  | "queue-order"
  | "admission"
  | "batch-members"
  | "token-allocation"
  | "step-duration"
  | "preemption"
  | "resource-hold"
  | "transfer"
  | "output";

export interface DivergenceFact {
  readonly kind: DivergenceKind;
  readonly timeMs: number;
  readonly reqId: RequestId | null;
  readonly baseLane: LaneKey | null;
  readonly candidateLane: LaneKey | null;
  readonly baseEventIds: readonly number[];
  readonly candidateEventIds: readonly number[];
  readonly baseValue: number | string | null;
  readonly candidateValue: number | string | null;
  readonly unit: string | null;
  readonly summary?: string;
}

export interface RequestComparisonFact {
  readonly reqId: RequestId;
  readonly arrivalDeltaMs: number;
  readonly firstAdmissionDeltaMs: number;
  readonly firstTokenDeltaMs: number;
  readonly endToEndDeltaMs: number;
  readonly prefillComputeDeltaMs: number;
  readonly rebuildComputeDeltaMs: number;
  readonly waitTransferDeltaMs: number;
  readonly transferDeltaMs: number;
  readonly waitDecodeDeltaMs: number;
  readonly decodeComputeDeltaMs: number;
  readonly firstDivergence: DivergenceFact | null;
  readonly firstWriteDivergence: DivergenceFact | null;
}

export interface ComparisonReportV2 {
  readonly baselineIdentity: RunIdentity;
  readonly candidateIdentity: RunIdentity;
  readonly globalFirstDivergence: DivergenceFact | null;
  readonly queueOrderFirstDivergence: DivergenceFact | null;
  readonly firstWriteDivergence: DivergenceFact | null;
  readonly focusedRequestComparison: RequestComparisonFact | null;
  readonly requests: readonly RequestComparisonFact[];
  readonly outcomes: {
    readonly total: number;
    readonly fasterCount: number;
    readonly slowerCount: number;
    readonly unchangedCount: number;
    readonly fasterReqIds: readonly RequestId[];
    readonly slowerReqIds: readonly RequestId[];
    readonly earlierStartCount: number;
    readonly laterStartCount: number;
    readonly unchangedStartCount: number;
    readonly earlierStartReqIds: readonly RequestId[];
    readonly laterStartReqIds: readonly RequestId[];
  };
  readonly legacy: WorkbenchComparisonReport;
}

/* ==========================================================================
   N. Unified StageSnapshotV2 & Compact Transferable PlaybackIndexBundle
   ========================================================================== */

export interface StagePopulationV2 {
  readonly total: number;
  readonly unarrived: number;
  readonly ingressWaiting: number;
  readonly localReserved: number;
  readonly prefill: number;
  readonly preempted: number;
  readonly rebuild: number;
  readonly waitingHandoff: number;
  readonly transferring: number;
  readonly decodeReserved: number;
  readonly decode: number;
  readonly waitingPeer: number;
  readonly completed: number;
  readonly emittedTokens: number;
}

export interface StageSnapshotV2 {
  readonly identity: RunIdentity;
  readonly clockMs: number;
  readonly elapsedMs: number;
  /** Absolute simulation completion clock `max(r.endMs)` (P1-06). */
  readonly playbackEndMs: number;
  /** Active batch duration `playbackEndMs - firstArrivalMs` (P1-06). */
  readonly makespanDurationMs: number;
  readonly terminal: boolean;
  readonly population: StagePopulationV2;
  readonly requestPhases: readonly RequestPhaseV2[];
  readonly observation: ResolvedObservation;
  readonly requests: readonly RequestLifecycleV2[];
  readonly queues: readonly QueueAtClock[];
  readonly laneSteps: readonly LaneStepFact[];
  readonly resources: readonly LaneResourceSnapshot[];
  readonly pdGate: PdGateFact | null;
  readonly activeTransfer: PdReservationFact | null;
  readonly operation: OperationDetail | null;
  readonly tensor: TensorWorkloadFact | null;
  readonly activity: ActivityWindow | null;
  readonly writesSincePreviousClock: readonly TokenWriteEvent[];
  /** V23 pluggable gateway state at clock (null for the legacy greedy baseline and mixed runs). */
  readonly pdGateway: PdGatewaySnapshotAtClock | null;
  /** Deterministic addressable KV block grids for every (instance, DP lane), replay-stable. */
  readonly kvBlockGrids: readonly LaneKvBlockGridSnapshot[];
}

export interface LaneIndexDescriptor {
  readonly flatLaneIndex: number;
  readonly lane: LaneKey;
  readonly role: PoolRole;
  readonly totalBlocks: number;
  readonly maxSeqs: number;
  readonly tokenBudget: number;
  readonly totalStateSlots: number | null;
  readonly stepOffset: number;
  readonly stepCount: number;
  readonly resourceOffset: number;
  readonly resourceCount: number;
}

/**
 * Compact zero-copy Transferable binary bundle for < 2 ms cross-thread playback.
 * Field stride constants are explicit so main-thread binary lookups never rely on magic numbers:
 * - `stepTimes`: 4 Float64 per step [startMs, computeEndMs, frameEndMs, cutoffMs]
 * - `stepOffsets`: 4 Uint32 per step [memberStart, memberCount, waitingStart, waitingCount]
 * - `stepMeta`: 5 Int32 per step [stepIndex, scheduledTokens, tokenBudget, pinnedHeadId (-1=none), isCriticalLane (0/1)]
 * - `stepMemberInts`: 10 Int32 per BatchMemberFact [reqId, phaseCode, prefixBefore, scheduledPositions, processedAfter, emittedBefore, outputOrdinal (-1=null), blocksBefore, blocksDuring, freedAndAdmissionPacked]
 * - `stepWaitingIds`: Int32 flat list of waitingIdsAtDecision
 * - `stepFamilyPrefixMs`: 9 Float64 per (totalSteps + 1) prefix row in STEP_OP_FAMILIES order
 * - `requestEventTimes`: 2 Float64 per RequestSpan [startMs, endMs]
 * - `requestEventOffsets`: 2 Uint32 per request [spanStart, spanCount]
 * - `requestEventMeta`: 3 Int32 per RequestSpan [phaseCode, flatLaneIndex (-1=null), stepIndex (-1=null)]
 * - `resourceEventTimes`: 1 Float64 per ResourceEvent
 * - `resourceDeltas`: 6 Int32 per ResourceEvent [reqId, causeCode, deltaBlocks, deltaSeqs, deltaHeld, deltaStateSlots]
 * - `resourcePrefixSums`: 4 Int32 per ResourceEvent [usedBlocksAfter, usedSeqsAfter, heldSeqsAfter, usedStateSlotsAfter]
 * - `writeTimes`: 1 Float64 per TokenWriteEvent
 * - `writeRequestIds`: 1 Uint32 per TokenWriteEvent
 * - `writeOrdinals`: 1 Uint32 per TokenWriteEvent
 * - `writeMeta`: 3 Int32 per TokenWriteEvent [flatLaneIndex, stepIndex, phaseCode]
 */
export interface PlaybackIndexBundle {
  readonly schemaVersion: 2;
  readonly runId: RunId;
  readonly lanes: readonly LaneIndexDescriptor[];
  readonly stepTimes: Float64Array;
  readonly stepOffsets: Uint32Array;
  readonly stepMeta: Int32Array;
  readonly stepMemberInts: Int32Array;
  readonly stepWaitingIds: Int32Array;
  readonly stepFamilyPrefixMs: Float64Array;
  readonly requestEventTimes: Float64Array;
  readonly requestEventOffsets: Uint32Array;
  readonly requestEventMeta: Int32Array;
  readonly resourceEventTimes: Float64Array;
  readonly resourceDeltas: Int32Array;
  readonly resourcePrefixSums: Int32Array;
  readonly writeTimes: Float64Array;
  readonly writeRequestIds: Uint32Array;
  readonly writeOrdinals: Uint32Array;
  readonly writeMeta: Int32Array;
}

export interface WorkbenchPreemptionRecord {
  readonly flatLaneIndex: number;
  readonly stepIndex: number;
  readonly timeMs: number;
  readonly event: MixedPreemptionEvent;
}

export interface WorkbenchRunSummary {
  readonly identity: RunIdentity;
  readonly deployment: WorkbenchDeploymentReport;
  readonly topology: "mixed" | "pd";
  /** Absolute simulation completion clock `max(r.endMs)` used for timeline bounds & terminal check (P1-06). */
  readonly playbackEndMs: number;
  /** Active batch duration `playbackEndMs - firstArrivalMs` used for throughput (P1-06). */
  readonly makespanDurationMs: number;
  /** Earliest request arrival clock `min(r.arrivalMs)`. */
  readonly firstArrivalMs: number;
  /** Explicit P/D policy provenance (`legacy-greedy` never masquerades as `round-robin-proxy`, P2-08). */
  readonly pdPolicyProvenance?: PdGatewayPolicy | "legacy-greedy" | null;
  readonly metrics: {
    readonly elapsedMs: number;
    readonly playbackEndMs?: number;
    readonly makespanDurationMs?: number;
    readonly firstArrivalMs?: number;
    readonly ttftP95Ms: number;
    readonly ttftP50Ms: number;
    readonly ttftMeanMs: number;
    readonly tpotP95Ms: number | null;
    readonly tpotP50Ms: number | null;
    readonly tpotMeanMs: number | null;
    readonly throughputTokPerSec: number;
    readonly throughputPerCardTokPerSec: number;
    readonly totalRequests: number;
    readonly totalOutputTokens: number;
    readonly peakWaitingCount: number;
    readonly preemptions: number;
    readonly linkBusyFraction?: number;
    readonly dBlockedMs?: number;
  };
  readonly requests: readonly RequestLifecycleV2[];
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
  readonly initialCompiledClocks: readonly {
    readonly lane: LaneKey;
    readonly stepIndex: number;
    readonly clock: CompiledStepClock;
  }[];
  /** Allocation chunks replayed from the ResourceEvent stream (lowest-free-ID first). */
  readonly kvBlockAllocations?: readonly KvBlockAllocationRecord[];
  /** Gateway decision trace; null / omitted for the legacy greedy baseline. */
  readonly pdGateway?: PdGatewayTrace | null;
}

export type SimulationCommand =
  | {
      readonly kind: "evaluate";
      readonly identity: RunIdentity;
      readonly input: WorkbenchDeploymentInput;
    }
  | {
      readonly kind: "simulate";
      readonly identity: RunIdentity;
      readonly input: WorkbenchDeploymentInput;
      readonly acceptRisk: boolean;
      readonly roleTag?: "baseline" | "candidate";
    }
  | {
      readonly kind: "compile-clock";
      readonly runId: RunId;
      readonly lane: LaneKey;
      readonly stepIndex: number;
      readonly prefetchAdjacent?: boolean;
    }
  | {
      readonly kind: "compare";
      readonly baselineRunId: RunId;
      readonly candidateRunId: RunId;
      readonly reqId: RequestId | null;
    }
  | {
      readonly kind: "release";
      readonly runId: RunId;
    }
  | {
      /** Freeze workload/model/hardware/scheduler, re-simulate A = Proxy and B = Motor independently. */
      readonly kind: "gateway-ab";
      readonly identity: RunIdentity;
      readonly input: WorkbenchDeploymentInput;
      readonly acceptRisk: boolean;
      readonly apiReplicas?: number;
    };

/* ==========================================================================
   O. V23 Pluggable P/D Gateway (Proxy / Motor) Contracts
   ========================================================================== */

export type {
  PdGatewayBlockReason,
  PdGatewayConfig,
  PdGatewayPolicy,
  PdTransferProtocolStep,
  PdTransferProtocolStepKind,
  PdTransferRecord,
  TransferLeaseToken,
} from "./pdEvents";

export const DEFAULT_PD_GATEWAY_API_REPLICAS = 1;

export interface PdGatewayCandidate {
  readonly instanceId: InstanceId;
  readonly laneId: string;
  readonly laneIndex: number;
  readonly pool: "prefill" | "decode";
  /** `w_g`: local queue depth on this lane. */
  readonly waiting: number;
  /** `r_g`: admitted requests including destination receive reservations. */
  readonly running: number;
  /** `h_g`: source-side held handoffs awaiting a valid ACK. */
  readonly held: number;
  /** `i_g = w_g + r_g + h_g`. */
  readonly inflight: number;
  /** Already includes held blocks (never add heldBlocks again). */
  readonly usedBlocks: number;
  readonly heldBlocks: number;
  readonly capacityBlocks: number;
  readonly baseScore: number;
  readonly kvPenalty: number;
  readonly score: number;
  readonly rrNextRank: number;
  readonly admissibleNow: boolean;
  readonly blockedBy: readonly PdGatewayBlockReason[];
}

export interface PdGatewayDecision {
  readonly timeMs: number;
  readonly requestId: RequestId;
  readonly phase: "prefill" | "decode";
  readonly ordinal: number;
  readonly policy: PdGatewayPolicy;
  readonly selectedInstanceId: InstanceId;
  readonly selectedLaneId: string;
  readonly demandBlocks: number;
  readonly candidates: readonly PdGatewayCandidate[];
}

export interface PdGatewayTrace {
  readonly config: PdGatewayConfig;
  readonly decisions: readonly PdGatewayDecision[];
  /** Per-D-instance serialized link bandwidth (GiB/s) used by the gateway transfer model. */
  readonly payloadGiBps: number;
  readonly overheadMs: number;
}

export type PdTransferPhase = "target-reserved" | "read-issued" | "reading" | "done-pending";

export interface PdActiveTransferAtClock {
  readonly transferId: number;
  readonly reqId: RequestId;
  readonly phase: PdTransferPhase;
  readonly leaseToken?: TransferLeaseToken | null;
  readonly sourceInstanceId: InstanceId;
  readonly sourceLane: LaneKey;
  readonly targetInstanceId: InstanceId;
  readonly targetLane: LaneKey;
  readonly sourceBlocks: number;
  readonly targetBlocks: number;
  readonly sourceBlockIds: readonly number[];
  /** Full destination lease block IDs (`payloadDestinationBlockIds` + `growthReservedBlockIds`). */
  readonly destinationBlockIds: readonly number[];
  /** Destination blocks actively receiving copied prefix KV payload from P (`receiving`, P1-02). */
  readonly payloadDestinationBlockIds: readonly number[];
  /** Destination blocks pre-reserved for future Decode output growth (`reserved`, P1-02). */
  readonly growthReservedBlockIds: readonly number[];
  readonly startMs: number;
  readonly endMs: number;
  readonly readIssuedMs: number;
  readonly payloadStartMs: number;
  readonly payloadEndMs: number;
  readonly ackDoneMs: number;
  /** Payload progress in `[0, 1]`. */
  readonly progress01: number;
  /** Effective bandwidth right now (0 while not moving payload). */
  readonly effectiveGiBps: number;
  readonly payloadBytes: number;
  /** Bytes transferred at this clock (`payloadBytes * progress01`). */
  readonly transferredBytes: number;
  readonly protocolSteps?: readonly PdTransferProtocolStep[];
}

export interface PdGatewayQueueCounts {
  readonly gatewayIngress: number;
  readonly prefillLocal: number;
  readonly decodeHandoff: number;
}

export interface PdGatewaySnapshotAtClock {
  readonly config: PdGatewayConfig;
  readonly prefillOrdinal: number;
  readonly handoffOrdinal: number;
  /** Live watermark/score candidates at current `clockMs` (alias of `livePrefillCandidates`). */
  readonly prefillCandidates: readonly PdGatewayCandidate[];
  /** Live watermark/score candidates at current `clockMs` (alias of `liveDecodeCandidates`). */
  readonly decodeCandidates: readonly PdGatewayCandidate[];
  /** Explicit live P-pool candidate watermarks at `clockMs` (separated from frozen decision snapshots, P1-07). */
  readonly livePrefillCandidates: readonly PdGatewayCandidate[];
  /** Explicit live D-pool candidate watermarks at `clockMs` (separated from frozen decision snapshots, P1-07). */
  readonly liveDecodeCandidates: readonly PdGatewayCandidate[];
  /** Immutable snapshot frozen at the most recent P dispatch decision's own `timeMs <= clockMs`. */
  readonly latestPrefillDecision: PdGatewayDecision | null;
  /** Immutable snapshot frozen at the most recent D handoff decision's own `timeMs <= clockMs`. */
  readonly latestDecodeDecision: PdGatewayDecision | null;
  /** Non-null only when a P routing decision is actively occurring at `clockMs` or still in local P ingress queue. */
  readonly latestPrefillDecisionAtClock: PdGatewayDecision | null;
  /** Non-null only when a D routing decision is actively occurring at `clockMs` or waiting handoff admission. */
  readonly latestDecodeDecisionAtClock: PdGatewayDecision | null;
  /** ① dispatched to a fixed P target (`max_tokens=1`) and still in its local queue. */
  readonly dispatchingToPReqIds: readonly RequestId[];
  /** Per-P-instance local waiting queue request IDs. */
  readonly prefillWaitingByInstance: Readonly<Record<InstanceId, readonly RequestId[]>>;
  /** ② `kv_transfer_params` returned and awaiting D admission, in handoff-ordinal order. */
  readonly paramsReturnedReqIds: readonly RequestId[];
  /** ③ same set ordered by the real D admission order. */
  readonly waitingDecodeAdmissionReqIds: readonly RequestId[];
  /** Per-D-lane independent handoff gate diagnostics (P1-04). */
  readonly decodeGatesByInstance: readonly PdDecodeInstanceGateAtClock[];
  readonly activeTransfers: readonly PdActiveTransferAtClock[];
  /** Single query-resolved focus transfer ID shared by corridor, block highlights, and subtitles (P1-05). */
  readonly selectedTransferId: number | null;
  /** Transfers whose DONE/ACK completed at or just before `clockMs`, preserving real protocol evidence (P1-03). */
  readonly recentCompletedTransfers: readonly PdTransferRecord[];
  /** ⑥ streaming output relayed through the gateway (`firstTokenMs <= clockMs && clockMs < endMs`, P1-05). */
  readonly streamingViaGatewayReqIds: readonly RequestId[];
  /** Decode instances currently emitting live post-TTFT streams via gateway (never inferred from `usedSeqs > 0`, P1-05). */
  readonly streamingFromInstanceIds: readonly InstanceId[];
  /** Separate counts for gateway ingress vs P local queue vs D handoff queue (P1-07). */
  readonly queueCounts: PdGatewayQueueCounts;
  /** Idle-corridor binding preferring the head waiting handoff's true `(sourceP, targetD)` pair (P2-08). */
  readonly idleCorridorPair: PdIdleCorridorPair | null;
  readonly linkGiBps: number;
}

/* ==========================================================================
   P. Deterministic Addressable Paged-KV Block Ledger
   ========================================================================== */

export type KvBlockState = "free" | "prefill" | "decode" | "reserved" | "held" | "receiving";

/** Simulator-addressable block lease (NOT a claimed physical device address). */
export interface KvBlockLease {
  readonly laneId: string;
  readonly instanceId: InstanceId;
  readonly laneIndex: number;
  readonly blockId: number;
  readonly requestId: RequestId;
  readonly logicalBlock: number;
  readonly state: KvBlockState;
  readonly generation: number;
  readonly transferId?: number;
}

/**
 * One contiguous allocation chunk taken from the lowest free IDs at `allocMs` and
 * returned at `freeMs` (half-open `[allocMs, freeMs)`, event semantics `timeMs <= t`).
 */
export interface KvBlockAllocationRecord {
  readonly flatLaneIndex: number;
  readonly reqId: RequestId;
  readonly generation: number;
  readonly firstLogicalBlock: number;
  readonly blockIds: readonly number[];
  readonly allocMs: number;
  readonly freeMs: number;
  readonly transferId: number | null;
}

export interface RequestKvBlockSpan {
  readonly reqId: RequestId;
  readonly state: Exclude<KvBlockState, "free">;
  readonly blockIds: readonly number[];
  readonly blockCount: number;
  readonly generation: number;
  readonly transferId?: number;
  readonly peerInstanceId?: InstanceId;
  readonly peerBlockIds?: readonly number[];
  readonly receiveProgress01?: number;
}

export interface LaneKvBlockGridSnapshot {
  readonly instanceId: InstanceId;
  readonly laneIndex: number;
  readonly role: PoolRole;
  readonly capacityBlocks: number;
  readonly usedBlocks: number;
  readonly computingBlocks: number;
  readonly reservedBlocks: number;
  readonly heldBlocks: number;
  readonly receivingBlocks: number;
  readonly freeBlocks: number;
  /** `-1` = free, otherwise the owning `reqId`. */
  readonly blockOwnerBySlot: readonly number[];
  readonly blockStateBySlot: readonly KvBlockState[];
  readonly requestSpans: readonly RequestKvBlockSpan[];
}

/* ==========================================================================
   Q. Gateway A/B Metrics (independently re-simulated Proxy vs Motor)
   ========================================================================== */

export interface PdGatewayRunMetrics {
  readonly policy: PdGatewayPolicy | "legacy-greedy";
  readonly ttftP50Ms: number;
  readonly ttftP95Ms: number;
  readonly ttftMeanMs: number;
  readonly pLocalWaitMeanMs: number;
  readonly pLocalWaitPeakMs: number;
  readonly handoffWaitMeanMs: number;
  readonly handoffWaitPeakMs: number;
  /** `max_t Σ_P heldBlocks_P(t)`. */
  readonly peakHeldBlocks: number;
  readonly peakHeldAtMs: number;
  /** `∫ Σ_P heldBlocks_P(t) dt` in block·s. */
  readonly heldBlockSeconds: number;
  readonly pInputTokensByInstance: Readonly<Record<string, number>>;
  readonly pInputTokenSkew: number;
  readonly dOutputTokensByInstance: Readonly<Record<string, number>>;
  readonly dOutputTokenSkew: number;
  /** Absolute time of the last real request completion (`playbackEndMs`). */
  readonly makespanMs: number;
  /** Active duration `makespanMs - firstArrivalMs`. */
  readonly makespanDurationMs?: number;
  readonly prefillRoute: readonly InstanceId[];
}

export interface PdGatewayAbReport {
  readonly a: PdGatewayRunMetrics;
  readonly b: PdGatewayRunMetrics;
  /** `b - a` for every scalar metric across all 8 Round 2 §9.2 groups (negative = Motor lower). */
  readonly delta: {
    readonly ttftP50Ms: number;
    readonly ttftP95Ms: number;
    readonly pLocalWaitMeanMs: number;
    readonly pLocalWaitPeakMs: number;
    readonly handoffWaitMeanMs: number;
    readonly handoffWaitPeakMs: number;
    readonly peakHeldBlocks: number;
    readonly heldBlockSeconds: number;
    readonly pInputTokenSkew: number;
    readonly dOutputTokenSkew: number;
    readonly makespanMs: number;
  };
  /** Shared absolute time scale (max makespan / playbackEndMs), never per-track normalized. */
  readonly sharedTimeScaleMs: number;
  /** Explicit alias of `sharedTimeScaleMs` aligned with `playbackEndMs`. */
  readonly sharedPlaybackEndMs: number;
  readonly firstRouteDivergence: {
    readonly ordinal: number;
    readonly reqId: RequestId;
    readonly aInstanceId: InstanceId;
    readonly bInstanceId: InstanceId;
  } | null;
}

export type AbComparisonMode = "none" | "topology-or-param" | "gateway-policy";

export interface UnifiedAbPairSummary {
  readonly mode: AbComparisonMode;
  readonly sessionId: string;
  readonly revision: number;
  readonly configKey: string;
  readonly aTopologySignature: string;
  readonly bTopologySignature: string;
  readonly aLabel: string;
  readonly bLabel: string;
  readonly aPlaybackEndMs: number;
  readonly bPlaybackEndMs: number;
  readonly sharedPlaybackEndMs: number;
}

/* ==========================================================================
   R. Deterministic P/D Showcase Frames (peak held, gated hold & live RDMA transfer)
   ========================================================================== */

/**
 * True global P-pool held-block peak frame (P2-06): located directly at the instant where
 * `Σ_P heldBlocks_P(t)` reaches its global maximum (`report.peakHeldAtMs`), even if an RDMA
 * transfer is concurrently active.
 */
export interface PdPeakHeldFrame {
  readonly tMs: number;
  readonly totalHeldBlocks: number;
  readonly heldBlocksByInstance: Readonly<Record<InstanceId, number>>;
  readonly usedByInstance: Readonly<Record<InstanceId, number>>;
  readonly activeTransferReqIds: readonly RequestId[];
  readonly waitingOrder: readonly RequestId[];
}

/**
 * "Gated hold" frame: a handoff head is blocked by its D lane's sequence / KV / state
 * admission while its source KV stays held on P and the Mooncake corridor carries 0 GiB/s.
 * Among all such instants the one with the largest Σ_P held blocks wins; ties take the earliest.
 * State is constant on `[tMs, intervalEndMs)`.
 */
export interface PdShowcaseFrame {
  readonly tMs: number;
  readonly intervalEndMs: number;
  readonly blockedReqId: RequestId;
  readonly blockedSourceInstanceId: InstanceId;
  readonly blockedSourceBlockIds: readonly number[];
  readonly gateInstanceId: InstanceId;
  readonly gateReason: PdBlockReason;
  readonly gateReasons: readonly PdBlockReason[];
  readonly totalHeldBlocks: number;
  readonly heldBlocksByInstance: Readonly<Record<InstanceId, number>>;
  readonly usedByInstance: Readonly<Record<InstanceId, number>>;
  /** Requests awaiting D admission across the cluster, in real admission order. */
  readonly waitingOrder: readonly RequestId[];
  /** Requests waiting specifically in `gateInstanceId`'s local handoff queue. */
  readonly localWaitingOrder?: readonly RequestId[];
  readonly earliestReleaseReqId: RequestId | null;
  readonly earliestReleaseInMs: number | null;
}

/** Mid-transfer frame of the focus handoff: READ issued, KV payload moving, DONE pending. */
export interface PdTransferShowcaseFrame {
  readonly tMs: number;
  readonly reqId: RequestId;
  readonly transferId: number;
  readonly sourceInstanceId: InstanceId;
  readonly targetInstanceId: InstanceId;
  readonly sourceBlocks: number;
  readonly targetBlocks: number;
  readonly sourceBlockIds: readonly number[];
  readonly destinationBlockIds: readonly number[];
  /** Destination blocks receiving copied prefix KV payload (`receiving`, P1-02). */
  readonly payloadDestinationBlockIds: readonly number[];
  /** Destination blocks pre-reserved for future Decode output growth (`reserved`, P1-02). */
  readonly growthReservedBlockIds: readonly number[];
  readonly startMs: number;
  readonly endMs: number;
  readonly progress01: number;
  readonly effectiveGiBps: number;
  readonly payloadBytes: number;
  readonly transferredBytes: number;
  readonly heldBlocksByInstance: Readonly<Record<InstanceId, number>>;
  readonly usedByInstance: Readonly<Record<InstanceId, number>>;
}

/** Unified bundle of the three semantically distinct P/D jump anchors (P2-06). */
export interface PdShowcaseAnchors {
  readonly peakHeldFrame: PdPeakHeldFrame | null;
  readonly gatedSilentHoldFrame: PdShowcaseFrame | null;
  readonly transferMidpointFrame: PdTransferShowcaseFrame | null;
}
