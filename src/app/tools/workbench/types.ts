/**
 * Infra Lab Inference Workbench (V23) — UI View-Model & Sub-Component Contracts
 * -----------------------------------------------------------------------------
 * Decoupled presentation contract shared across:
 * - `workbench-app` (Stage 1 -> Stage 2 shell, top bar, settings sheet, sim adapter)
 * - `hw-stage` (`HardwareMonographStageProps`: 3D/2.5D hardware, 8x8 HBM grid, P/D slots)
 * - `calc-anatomy` (`QueueAdmissionPanelProps`, `LayerOperatorSectionProps`, `UnifiedTimelineBarProps`)
 *
 * Pure TypeScript contract (zero runtime code, zero coupling to internal sim implementation).
 */

/* ==========================================================================
   1. Core Stage, Topology & Direct-Manipulation Focus Target
   ========================================================================== */

/** Two-stage engineering workflow: Stage 1 establishes the system; Stage 2 observes it. */
export type WorkbenchStage = "deploy" | "live";

/** Service topology mode shared between deployment planning and live execution. */
export type WorkbenchTopologyMode = "mixed" | "pd";

/** Visual mode for the central hardware monograph stage. */
export type HardwareStageMode = "deploy" | "live-mixed" | "live-pd";

/** Functional role of a physical or logical inference instance. */
export type WorkbenchInstanceRole = "mixed" | "prefill" | "decode";

/** 5 calibrated semantic telemetry channels + neutral structural control tone. */
export type SemanticChannelKind = "neutral" | "token" | "weight" | "kv" | "comm" | "danger";

/** Three primary scheduler admission gates evaluated at every step. */
export type AdmissionResourceKind = "tokens" | "sequences" | "kv-blocks";

/**
 * Direct-manipulation inspection lens across the entire live scene.
 * Global system observation (`kind: "global"`) is ALWAYS the default entry lens;
 * clicking any canvas object focuses that clue while keeping the rest of the system intact.
 * Clicking blank canvas, re-clicking the selected object, or pressing `Esc` returns to `"global"`.
 */
export type WorkbenchFocusTarget =
  | { readonly kind: "global" }
  | { readonly kind: "request"; readonly requestId: string }
  | {
      readonly kind: "instance";
      readonly instanceId: string;
      readonly role?: WorkbenchInstanceRole;
    }
  | {
      readonly kind: "rank";
      readonly instanceId: string;
      readonly rankIndex: number;
    }
  | {
      readonly kind: "layer";
      readonly instanceId: string;
      readonly layerIndex: number;
    }
  | {
      readonly kind: "operator";
      readonly instanceId: string;
      readonly layerIndex: number;
      readonly operatorId: string;
    }
  | {
      readonly kind: "admission-gate";
      readonly resource: AdmissionResourceKind;
      readonly instanceId?: string;
    }
  | {
      readonly kind: "pd-slot";
      readonly instanceId: string;
      readonly slotIndex: number;
      readonly occupantRequestId?: string;
    };

/* ==========================================================================
   2. Editable Core Experiment Knob & Honest Script / Model Disclosure
   ========================================================================== */

/** Canonical identifiers for directly editable experiment conditions. */
export type WorkbenchKnobId =
  | "maxNumBatchedTokens"
  | "maxNumSeqs"
  | "maxModelLen"
  | "gpuMemoryUtilization"
  | "tensorParallelSize"
  | "pdRatio"
  | "interPoolBandwidthGiBps"
  | "shortRequestFirst"
  | "pdGatewayPolicy"
  | (string & {});

export type EditableKnobValue = number | string | boolean;

export interface EditableKnobOption<T extends EditableKnobValue = EditableKnobValue> {
  readonly value: T;
  readonly label: string;
  readonly description?: string;
}

/**
 * Three-tier honest modeling classification required by Acceptance V:
 * - `"modeled"`: directly participates in dynamic timing / admission budget simulation
 * - `"checked-only"`: validated by static compatibility rules without altering dynamic timing
 * - `"unmodeled"`: explicitly disclosed as unmodeled (never silently ignored or faked)
 */
export type ScriptParamModelingTier = "modeled" | "checked-only" | "unmodeled";

/**
 * Specification for the single directly editable core experiment knob in the live top bar.
 * Clicking a bottleneck object on the canvas (e.g. full Token ruler or full D01 sequence slots)
 * can switch or highlight the corresponding knob in place.
 */
export interface EditableKnobSpec {
  readonly id: WorkbenchKnobId;
  readonly label: string;
  readonly cliFlag?: string;
  readonly controlKind: "select" | "number" | "toggle";
  readonly unit?: string;
  readonly baselineValue: EditableKnobValue;
  readonly currentValue: EditableKnobValue;
  readonly isDirty: boolean;
  readonly modelingTier: ScriptParamModelingTier;
  readonly options?: readonly EditableKnobOption[];
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  /** Optional explanation when auto-focused from a canvas bottleneck click. */
  readonly contextHint?: string;
}

export interface ClassifiedScriptParam {
  readonly key: string;
  readonly rawFlagOrEnv: string;
  readonly rawValue: string;
  readonly scriptValue?: string | number | boolean;
  readonly effectiveValue?: string | number | boolean;
  readonly isOverridden?: boolean;
  readonly tier: ScriptParamModelingTier;
  readonly summary: string;
}

export interface ModelDisclosureSummary {
  readonly modelId: string;
  readonly displayName: string;
  readonly revision?: string;
  readonly architectureSummary: string;
  readonly numLayers: number;
  readonly quantizationLabel: string;
  readonly precisionSummary?: string;
  /** Honest disclosure of unrecognized `config.json` fields (e.g. `["rope_interleave"]`). */
  readonly unrecognizedFields: readonly string[];
}

/* ==========================================================================
   3. Central Hardware Monograph Stage (`hw-stage` Contract)
   ========================================================================== */

/** Cell category inside the C1 8x8 (64-cell) per-rank HBM relief grid. */
export type RankMemoryCellKind =
  | "weight"
  | "runtime"
  | "kv-used"
  | "kv-reserved"
  | "kv-free"
  | "system-reserve"
  | "deficit";

export interface RankMemoryCell {
  readonly cellIndex: number;
  readonly kind: RankMemoryCellKind;
  readonly ownerRequestId?: string;
  readonly label?: string;
}

export interface WorkbenchInstanceMemorySummary {
  readonly perRankCapacityGiB: number;
  readonly weightGiB: number;
  readonly runtimeGiB: number;
  readonly kvBudgetGiB: number;
  readonly freeGiB: number;
  /** Unbudgeted system HBM reserve (`hbmGiB * (1 - gpuMemoryUtilization)`, e.g. `6.4 GiB` at `u = 0.90`). */
  readonly unbudgetedReserveGiB?: number;
  /** Configured HBM utilization budget ratio `u` (e.g. `0.90`). */
  readonly utilizationRatio?: number;
  readonly totalKvBlocks: number;
  /** Usable KV blocks per single DP lane (`usableBlocksPoint`), used for single-request admission/deficit checks. */
  readonly perDpLaneKvBlocks?: number;
  /** Dynamic used KV blocks per DP lane (indexed by `dpGroup`) when `dp >= 1`. */
  readonly dpLaneUsedKvBlocks?: readonly number[];
  /** Total allocatable KV blocks per DP lane (indexed by `dpGroup`) when `dp >= 1`. */
  readonly dpLaneTotalKvBlocks?: readonly number[];
  /** Single-Rank KV bytes per block, used for exact deficit GiB accounting. */
  readonly kvBytesPerBlock?: number;
  readonly usedKvBlocks: number;
  readonly reservedKvBlocks?: number;
  /** Blocks required by a single full-context request (e.g. 547 vs 448 available at 70k). */
  readonly singleFullContextRequiredBlocks?: number;
}

export interface WorkbenchRankState {
  readonly rankIndex: number;
  readonly label: string;
  readonly dpGroup: number;
  readonly tpRank: number;
  readonly ppStage?: number;
  readonly epRank?: number;
  readonly isActiveInStep: boolean;
  readonly weightGiB: number;
  readonly runtimeGiB: number;
  readonly kvUsedGiB: number;
  readonly kvFreeGiB: number;
  readonly unbudgetedReserveGiB?: number;
  /** Dynamic used KV blocks on this Rank's own DP lane (`dpGroup`). */
  readonly dpLaneUsedKvBlocks?: number;
  /** Total allocatable KV blocks on this Rank's own DP lane (`dpGroup`). */
  readonly dpLaneTotalKvBlocks?: number;
  /** Exactly 64 cells (`8x8`) encoding memory allocation & KV pressure in grayscale-safe form. */
  readonly memoryGrid64: readonly RankMemoryCell[];
}

export interface WorkbenchActiveBatchParticipant {
  readonly requestId: string;
  readonly displayLabel: string;
  readonly phase: "prefill" | "decode";
  readonly stepTokens: number;
  readonly kvBlocksHeld: number;
}

export interface WorkbenchInstanceActiveBatch {
  readonly stepIndex: number;
  readonly stepStartMs: number;
  readonly stepEndMs: number;
  readonly totalStepTokens: number;
  readonly tokenBudgetCapacity: number;
  readonly prefillRequestCount: number;
  readonly decodeRequestCount: number;
  readonly activeLayerIndex: number | null;
  readonly activeLayerCode?: string;
  readonly activeOperatorLabel?: string;
  readonly participants: readonly WorkbenchActiveBatchParticipant[];
}

/** Decode instance sequence slot state (e.g. D01 4/4 slots occupied by #01..#04). */
export interface WorkbenchDecodeSlotState {
  readonly slotIndex: number;
  readonly status: "occupied" | "reserved" | "free";
  /** Sub-stage of a `"reserved"` slot: actively receiving KV on wire vs arrived and awaiting next decode step. */
  readonly reservationPhase?: "transferring" | "waiting-decode";
  readonly occupantRequestId?: string;
  readonly occupantDisplayLabel?: string;
  readonly kvBlocksHeld?: number;
  /** Simulated timestamp (`ms`) when this occupant is projected to finish & release the slot. */
  readonly expectedReleaseMs?: number;
  readonly remainingMs?: number;
  /** True when this slot occupant is directly blocking the currently focused waiting request. */
  readonly isBlockingFocusedRequest?: boolean;
}

/** Prefill-completed KV retained on a P instance while waiting for D-pool slot admission. */
export interface WorkbenchRetainedKvItem {
  readonly requestId: string;
  readonly displayLabel: string;
  readonly kvBlocksHeld: number;
  readonly kvPayloadMiB?: number;
  readonly prefillReadyAtMs: number;
  readonly waitElapsedMs: number;
  readonly estimatedWireTransferMs: number;
  readonly targetInstanceId?: string;
  readonly blockedReason: "d-seq-full" | "d-kv-insufficient" | "d-state-full" | "link-busy";
  readonly earliestSlotReleaseReqId?: string;
  readonly earliestSlotReleaseMs?: number;
}

export interface WorkbenchPdActiveTransfer {
  readonly requestId: string;
  readonly displayLabel: string;
  readonly kvPayloadMiB: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly durationMs: number;
  readonly progress01: number;
}

export interface WorkbenchPdLinkState {
  readonly linkId: string;
  readonly fromInstanceId: string;
  readonly toInstanceId: string;
  readonly bandwidthGiBps: number;
  /** Must remain `"idle"` when requests are held by D-side admission rather than wire transfer! */
  readonly status: "idle" | "transferring";
  readonly activeTransfers: readonly WorkbenchPdActiveTransfer[];
  readonly heldHandoffCount: number;
  readonly statusCaption: string;
}

export interface WorkbenchHardwareInstance {
  readonly instanceId: string;
  readonly label: string;
  readonly role: WorkbenchInstanceRole;
  readonly hardwareModelLabel: string;
  readonly nodeCount: number;
  readonly cardCount: number;
  readonly dieCount: number;
  readonly parallelism: {
    readonly tp: number;
    readonly dp: number;
    readonly pp?: number;
    readonly ep?: number;
    readonly cp?: number;
  };
  readonly maxNumSeqs: number;
  readonly maxNumBatchedTokens: number;
  readonly memory: WorkbenchInstanceMemorySummary;
  readonly ranks: readonly WorkbenchRankState[];
  readonly activeBatch: WorkbenchInstanceActiveBatch | null;
  readonly sequenceSlots?: readonly WorkbenchDecodeSlotState[];
  readonly retainedPrefillKv?: readonly WorkbenchRetainedKvItem[];
}

export interface WorkbenchDeployVerdict {
  readonly status: "launchable" | "tight" | "blocked";
  readonly headline: string;
  readonly explanation: string;
  readonly maxModelLenTokens: number;
  readonly recommendedFallbackLenTokens?: number;
  readonly primaryActionLabel: string;
  readonly secondaryImportLabel?: string;
}

export interface WorkbenchDeployPrescription {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly resultingKvBlocks: number;
  readonly requiredKvBlocks: number;
  readonly peakConcurrentBlocks?: number;
  readonly launchable: boolean;
  readonly isActive?: boolean;
}

export interface WorkbenchTokenWritebackSummary {
  readonly stepIndex: number;
  readonly stepProgress01: number;
  readonly prefillTokensDelta: number;
  readonly decodeTokensEmitted: number;
  readonly completedRequestsCount: number;
  readonly totalRequestsCount: number;
  readonly activeRecipientLabels: readonly string[];
}

export interface HardwareMonographStageProps {
  readonly mode: HardwareStageMode;
  readonly model: ModelDisclosureSummary;
  readonly instances: readonly WorkbenchHardwareInstance[];
  readonly pdLinks?: readonly WorkbenchPdLinkState[];
  readonly deployVerdict?: WorkbenchDeployVerdict;
  readonly deployPrescriptions?: readonly WorkbenchDeployPrescription[];
  readonly onPreviewDeployPrescription?: (prescriptionId: string) => void;
  readonly onLaunchDeployPrescription?: (prescriptionId: string) => void;
  readonly peakWorkloadKvBlocks?: number;
  readonly nativeHardwareOverlayParams?: string | null;
  readonly tokenWritebackSummary?: WorkbenchTokenWritebackSummary | null;
  readonly isPlaying?: boolean;
  readonly clockMs?: number;
  readonly focus: WorkbenchFocusTarget;
  readonly hoveredRequestId?: string | null;
  /** Show 8x8 HBM relief die matrix (default on in `"deploy"`, Rank focus, or KV bottleneck). */
  readonly showRankMemoryGrid?: boolean;
  readonly onSelectFocus: (target: WorkbenchFocusTarget) => void;
  readonly onHoverRequest?: (requestId: string | null) => void;
  readonly onTargetKnob?: (knobId: WorkbenchKnobId) => void;
  readonly onPrimaryDeployAction?: () => void;
  readonly onOpenImportSheet?: () => void;
}

/* ==========================================================================
   4. System Request Queue & Proportional Admission Rulers (`calc-anatomy`)
   ========================================================================== */

export type WorkbenchRequestStatus =
  | "not-arrived"
  | "queued"
  | "prefilling"
  | "kv-retained-wait"
  | "kv-transferring"
  | "decode-queued"
  | "decoding"
  | "evicted"
  | "completed";

export type AdmissionBlockReason =
  | "tokens"
  | "seq"
  | "kv"
  | "evicted"
  | "pd-d-seq"
  | "pd-d-kv"
  | "pd-d-state"
  | "pd-link-busy"
  | "boundary";

/** Complete request accounting conservation snapshot at `clockMs`. */
export interface WorkbenchRequestCounts {
  readonly total: number;
  readonly notArrived: number;
  readonly queued: number;
  readonly prefilling: number;
  readonly kvHandoffWaiting: number;
  readonly kvTransferring: number;
  readonly decoding: number;
  readonly evicted: number;
  readonly completed: number;
}

export interface WorkbenchRequestSummary {
  readonly requestId: string;
  readonly displayLabel: string;
  readonly arrivalMs: number;
  readonly promptTokens: number;
  readonly targetOutputTokens: number;
  readonly prefilledTokens: number;
  readonly generatedTokens: number;
  readonly status: WorkbenchRequestStatus;
  readonly assignedInstanceId?: string | null;
  /** Tokens scheduled for this request in the current step (`0` when waiting outside batch). */
  readonly currentStepTokens: number;
  readonly kvBlocksHeld: number;
  readonly kvBlocksNeededNext: number;
  /** Pre-reserved D-pool KV blocks while request is transferring KV across pools (`14` vs `12` source blocks). */
  readonly reservedDecodeKvBlocks?: number;
  /** True when recovering/recomputing prefix KV after a KV preemption eviction (`恢复重算`). */
  readonly isRebuilding?: boolean;
  /** Total prefix + generated tokens to rebuild during post-preemption recovery (`promptTokens + generatedTokens`, e.g. `1536 + 1 = 1537`). */
  readonly rebuildTargetTokens?: number;
  /** Cumulative resident age since arrival (`clockMs - arrivalMs`), distinct from post-eviction wait duration. */
  readonly totalResidentMs?: number;
  readonly currentWaitDurationMs: number;
  readonly isHeadOfWaitQueue?: boolean;
  readonly blockReason?: AdmissionBlockReason | null;
  readonly blockExplanation?: string;
  /** True if `v0.30.0` short-request-first policy promoted this request ahead of an earlier arrival. */
  readonly promotedByShortFirst?: boolean;
  /** Optional A/B end-to-end completion delta (`candidateFinishMs - baselineFinishMs`). */
  readonly abCompletionDeltaMs?: number | null;
}

export interface WorkbenchQueuePolicyState {
  readonly mode: "fcfs" | "short-request-first";
  readonly label: string;
  readonly shortThresholdTokens?: number;
  readonly maxLongWaitMs?: number;
  readonly reorderedCountAtClock?: number;
}

export interface AdmissionRulerSegment {
  readonly requestId: string;
  readonly displayLabel: string;
  readonly amount: number;
  /** Exact proportion `[0, 1]` relative to `capacity` so visual width matches real share. */
  readonly shareOfCapacity01: number;
  readonly phase: "prefill" | "decode" | "reserved" | "retained";
}

export interface AdmissionBlockedHeadDemand {
  readonly requestId: string;
  readonly displayLabel: string;
  readonly requiredAmount: number;
  readonly availableAmount: number;
  readonly deficitAmount: number;
  readonly blockerSummary: string;
}

export interface AdmissionRulerState {
  readonly resource: AdmissionResourceKind;
  readonly label: string;
  readonly used: number;
  readonly capacity: number;
  readonly unit: string;
  /** True when this specific resource is the active constraint rejecting the next queued request. */
  readonly isLimiting: boolean;
  readonly baselineUsed?: number;
  readonly baselineCapacity?: number;
  readonly baselineIsLimiting?: boolean;
  readonly targetInstanceId?: string;
  readonly associatedKnobId?: WorkbenchKnobId;
  readonly segments: readonly AdmissionRulerSegment[];
  readonly blockedHeadDemand?: AdmissionBlockedHeadDemand | null;
}

export interface QueueAdmissionPanelProps {
  readonly clockMs: number;
  readonly counts: WorkbenchRequestCounts;
  readonly queuePolicy: WorkbenchQueuePolicyState;
  /** Three proportional allocation rulers: Token budget, Sequence slots, KV blocks. */
  readonly rulers: readonly AdmissionRulerState[];
  readonly requests: readonly WorkbenchRequestSummary[];
  readonly focus: WorkbenchFocusTarget;
  readonly hoveredRequestId?: string | null;
  readonly onSelectFocus: (target: WorkbenchFocusTarget) => void;
  readonly onHoverRequest?: (requestId: string | null) => void;
  readonly onSelectAdmissionGate?: (
    resource: AdmissionResourceKind,
    associatedKnobId?: WorkbenchKnobId,
    instanceId?: string,
  ) => void;
}

/* ==========================================================================
   5. Active Layer Spine & 2D Orthogonal Operator Section (`calc-anatomy`)
   ========================================================================== */

export type LayerArchKind = "Dense" | "DSA" | "MLA" | "MoE" | "DSA+MoE" | "MLA+MoE" | "Hybrid";

export type OperatorSemanticKind =
  | "norm-proj"
  | "sparse-index"
  | "attention"
  | "moe-router"
  | "moe-experts"
  | "dense-ffn"
  | "comm-reduce"
  | "vocab-head";

export type OperatorCostBasisSource = "kernel-sampled" | "roofline-derived" | "comm-model" | "estimated";

export interface WorkbenchLayerSpineItem {
  readonly layerIndex: number;
  readonly code: string;
  readonly archKind: LayerArchKind;
  readonly durationMs: number;
  readonly shareOfStep01: number;
  readonly state: "completed" | "active" | "pending";
  readonly reusedIndexFromLayer?: number | null;
}

export interface OperatorAttentionSpanSpec {
  readonly queryTokens: number;
  readonly totalCachedKvTokens: number;
  readonly effectiveAttendedKvTokens: number;
  /** Total KV capacity (`usedBlocks * blockSize`) allocated on the instance, distinct from valid history tokens. */
  readonly allocatedBlockCapacityTokens?: number;
  readonly reusedIndexFromLayer?: number | null;
  /** Honest estimation boundary when sparse selection positions are not individually traced. */
  readonly isSparseFootprintEstimate?: boolean;
}

export interface OperatorMoeRoutingSpec {
  readonly totalRoutedExperts: number;
  readonly topK: number;
  readonly sharedExperts: number;
  readonly epDegree: number;
  readonly avgTokensPerSelectedExpert: number;
}

export interface OperatorCollectiveCommSpec {
  readonly primitive: "AllReduce" | "AllGather" | "ReduceScatter" | "AllToAll" | "P2P";
  readonly parallelGroup: "TP" | "EP" | "PP" | "DP" | "CP";
  readonly participantRanks: number;
  readonly payloadMiB: number;
  /** Exact communication payload in bytes (preserves sub-KiB/KiB control messages without threshold guessing). */
  readonly payloadBytes?: number;
  /** Human-readable unit-adaptive payload label (`1.00 KiB`, `96.00 MiB`, `512 B`). */
  readonly payloadLabel?: string;
}

/**
 * Verifiable 2D orthogonal engineering diagram payload for an operator.
 * Replaces V22's decorative isometric candy icons with exact dimensions, partitions, and scales.
 */
export interface OperatorOrthogonalGeometry {
  readonly inputShape?: readonly number[];
  readonly inputAxisLabels?: readonly string[];
  readonly weightShape?: readonly number[];
  readonly outputShape?: readonly number[];
  readonly partitionAxis?: "row" | "col" | "expert" | "kv-pos" | "replicated";
  readonly partitionLabel?: string;
  readonly attentionSpan?: OperatorAttentionSpanSpec;
  readonly moeRouting?: OperatorMoeRoutingSpec;
  readonly collectiveComm?: OperatorCollectiveCommSpec;
}

export interface OperatorAbScaleComparison {
  readonly baselineDurationMs: number;
  readonly baselineBatchTokens: number;
  readonly durationDeltaPct: number;
}

export interface WorkbenchOperatorProfile {
  readonly operatorId: string;
  readonly kind: OperatorSemanticKind;
  readonly label: string;
  readonly semanticChannel: SemanticChannelKind;
  readonly durationMs: number;
  /** Proportion `[0, 1]` of this layer's total duration (e.g. `0.72` for 20.17 / 28.01 ms). */
  readonly shareOfLayer01: number;
  readonly globalClockWindowMs: readonly [number, number];
  readonly isActiveAtClock: boolean;
  readonly isCriticalPath: boolean;
  readonly overlappedWithOperatorId?: string | null;
  readonly costBasis: {
    readonly source: OperatorCostBasisSource;
    readonly summary: string;
    readonly boundaryNote?: string;
  };
  readonly geometry: OperatorOrthogonalGeometry;
  readonly abComparison?: OperatorAbScaleComparison | null;
}

export interface WorkbenchLayerExecutionProfile {
  readonly layerIndex: number;
  readonly code: string;
  readonly archKind: LayerArchKind;
  readonly totalDurationMs: number;
  readonly stepOffsetWindowMs: readonly [number, number];
  readonly globalClockWindowMs: readonly [number, number];
  readonly operators: readonly WorkbenchOperatorProfile[];
}

/**
 * Mandatory Acceptance II guard: explains why a hardware instance's active calculation is shown
 * when the user's focused request (`#06`) is NOT participating in this batch.
 */
export interface NonParticipantBatchExplanation {
  readonly focusedRequestId: string;
  readonly focusedRequestDisplayLabel: string;
  readonly focusedRequestStateSummary: string;
  readonly activeOccupantLabels: readonly string[];
  readonly earliestReleaseMs?: number;
  readonly headline: string;
  readonly detail: string;
}

export interface WorkbenchStepAggregatedOperator {
  readonly stageId: string;
  readonly kind: OperatorSemanticKind;
  readonly label: string;
  readonly semanticChannel: SemanticChannelKind;
  readonly totalDurationMs: number;
  readonly shareOfStep01: number;
  readonly completedProgress01: number;
  readonly summary: string;
  readonly abDeltaPct?: number | null;
}

export interface LayerOperatorSectionProps {
  readonly instanceId: string;
  readonly instanceLabel: string;
  readonly instanceRole: WorkbenchInstanceRole;
  readonly stepIndex: number | null;
  readonly stepWindowMs: readonly [number, number] | null;
  readonly batchTokenCount: number;
  readonly participatingRequestLabels: readonly string[];
  /** MUST be false when `focusedRequestId` is waiting outside this instance's active batch! */
  readonly focusedRequestId: string | null;
  readonly focusedRequestInActiveBatch: boolean;
  readonly nonParticipantExplanation?: NonParticipantBatchExplanation | null;
  readonly numLayers: number;
  readonly activeLayerIndex: number | null;
  readonly layers: readonly WorkbenchLayerSpineItem[];
  readonly activeLayerProfile: WorkbenchLayerExecutionProfile | null;
  readonly isPlaying?: boolean;
  readonly isMicroLayerZoom?: boolean;
  readonly stepProgress01?: number;
  readonly stepDurationMs?: number;
  readonly stepAggregatedOperators?: readonly WorkbenchStepAggregatedOperator[];
  readonly onEnterLayerSlowMo?: (layerIndex: number) => void;
  readonly focus: WorkbenchFocusTarget;
  readonly inspectedOperatorId?: string | null;
  readonly onSelectLayer: (layerIndex: number, zoomWindowMs?: readonly [number, number]) => void;
  readonly onSelectOperator: (
    layerIndex: number,
    operatorId: string,
    zoomWindowMs?: readonly [number, number],
  ) => void;
  readonly onZoomTimelineWindow?: (windowMs: readonly [number, number] | null, scopeLabel?: string) => void;
  readonly onOpenFullArchitecture?: () => void;
}

/* ==========================================================================
   6. Unified Single-Clock Timeline & Batch Telemetry (`calc-anatomy`)
   ========================================================================== */

/**
 * Local magnification window within the single authoritative run clock `[0, elapsedMs]`.
 * Zooming into a step, layer, or operator expands `[zoomStartMs, zoomEndMs]` while keeping
 * the exact same playhead `clockMs` — never spawning a second independent animation clock!
 */
export interface TimelineZoomWindow {
  readonly zoomStartMs: number;
  readonly zoomEndMs: number;
  readonly scopeLabel: string;
  readonly sourceFocus?: WorkbenchFocusTarget;
}

export type TimelineEventPinKind =
  | "queue-peak"
  | "token-budget-full"
  | "seq-slots-full"
  | "first-kv-wait"
  | "first-preemption"
  | "pd-admission-hold-peak"
  | "short-first-reorder"
  | "global-first-divergence"
  | "request-first-divergence";

/**
 * Native event marker anchored directly on the timeline track, replacing V22's
 * row of detached diagnostic jump buttons (`排队峰值`, `首次等 KV`, `首次抢占`, etc.).
 */
export interface EventPin {
  readonly id: string;
  readonly clockMs: number;
  readonly kind: TimelineEventPinKind;
  readonly label: string;
  readonly detail?: string;
  readonly channel: SemanticChannelKind;
  readonly targetFocus?: WorkbenchFocusTarget;
}

/** Alias for readability in timeline sub-components. */
export type TimelineEventPin = EventPin;

export interface TimelineBacklogSample {
  readonly clockMs: number;
  readonly waitingCount: number;
  readonly activeCount: number;
  readonly pdHandoffHeldCount?: number;
}

export type RequestLifecyclePhase =
  | "queued"
  | "prefill"
  | "kv-retained-wait"
  | "kv-transfer"
  | "decode-queued"
  | "decode"
  | "evicted";

export interface RequestLifecycleSegment {
  readonly phase: RequestLifecyclePhase;
  readonly startMs: number;
  readonly endMs: number;
  readonly instanceId?: string;
  readonly detailLabel?: string;
}

export interface FocusedRequestTimelineTrack {
  readonly requestId: string;
  readonly displayLabel: string;
  readonly arrivalMs: number;
  readonly completionMs: number | null;
  readonly segments: readonly RequestLifecycleSegment[];
  /** Baseline lifecycle segments shown as a parallel reference rail only when A/B is active. */
  readonly baselineSegments?: readonly RequestLifecycleSegment[];
  readonly firstDivergenceMs?: number | null;
}

/**
 * A/B dual-run comparison metadata on the unified timeline.
 * Strictly omitted (`null` / `undefined`) until the user modifies at least one condition!
 */
export interface WorkbenchAbTimelineSummary {
  readonly activeTrack: "candidate" | "baseline";
  readonly baselineLabel: string;
  readonly candidateLabel: string;
  readonly baselineElapsedMs: number;
  readonly candidateElapsedMs: number;
  readonly globalFirstDivergenceMs: number | null;
  readonly focusedRequestFirstDivergenceMs?: number | null;
  readonly fasterRequestCount: number;
  readonly slowerRequestCount: number;
  readonly baselineBacklogSeries?: readonly TimelineBacklogSample[];
}

export interface WorkbenchBatchKpiMetrics {
  readonly ttftP95Ms: number | null;
  readonly tpotP95Ms: number | null;
  readonly throughputTokPerSec: number;
  readonly completedCount: number;
  readonly totalCount: number;
  readonly baselineDelta?: {
    readonly ttftP95DeltaPct?: number | null;
    readonly tpotP95DeltaPct?: number | null;
    readonly throughputDeltaPct: number;
    readonly elapsedDeltaMs: number;
  } | null;
}

export interface UnifiedTimelineBarProps {
  readonly clockMs: number;
  readonly elapsedMs: number;
  readonly isPlaying: boolean;
  /** Visual playback speed multiplier (never alters simulated `elapsedMs`). */
  readonly playbackSpeed: number;
  readonly zoomWindow: TimelineZoomWindow | null;
  readonly eventPins: readonly EventPin[];
  readonly backlogSeries: readonly TimelineBacklogSample[];
  readonly focusedRequestTrack?: FocusedRequestTimelineTrack | null;
  readonly abComparison?: WorkbenchAbTimelineSummary | null;
  readonly metrics: WorkbenchBatchKpiMetrics;
  /**
   * Mandatory Acceptance V disclosure when small throughput gains (e.g. `0.48%`) flip or fall
   * within noise under `+-1` KV block capacity assumptions (`599 -> 600` blocks).
   */
  readonly sensitivityWarning?: string | null;
  readonly onTogglePlay: () => void;
  readonly onSeek: (nextClockMs: number) => void;
  readonly onStep?: (direction: -1 | 1) => void;
  readonly onChangePlaybackSpeed?: (speed: number) => void;
  readonly onChangeZoomWindow: (nextWindow: TimelineZoomWindow | null) => void;
  readonly onSelectEventPin: (pin: EventPin) => void;
  readonly onSwitchAbTrack?: (track: "candidate" | "baseline") => void;
}

/* ==========================================================================
   7. Live Top Bar & Progressive-Disclosure Experiment Settings (`workbench-app`)
   ========================================================================== */

export interface WorkbenchQuickTrialItem {
  readonly id: string;
  readonly label: string;
  readonly badge?: string;
  readonly isActive: boolean;
}

export interface WorkbenchLiveTopBarProps {
  readonly model: ModelDisclosureSummary;
  readonly topologyMode: WorkbenchTopologyMode;
  readonly topologySummaryLabel: string;
  readonly focus: WorkbenchFocusTarget;
  readonly focusBreadcrumbLabel?: string | null;
  /** The single inline-editable core experiment condition in the top bar. */
  readonly primaryKnob: EditableKnobSpec;
  /** True ONLY after the user modifies a condition and generates a candidate run. */
  readonly hasCandidateComparison: boolean;
  readonly activeAbTrack?: "candidate" | "baseline";
  readonly quickTrials?: readonly WorkbenchQuickTrialItem[];
  readonly onApplyQuickTrial?: (trialId: string) => void;
  readonly liveLinkageDeltaSummary?: string | null;
  readonly onBackToDeploy: () => void;
  readonly onClearFocus: () => void;
  readonly onChangePrimaryKnob: (knobId: WorkbenchKnobId, nextValue: EditableKnobValue) => void;
  readonly onResetToBaseline?: () => void;
  readonly onSwitchAbTrack?: (track: "candidate" | "baseline") => void;
  readonly onOpenSettingsSheet: () => void;
}

export interface WorkbenchSettingsSheetProps {
  readonly isOpen: boolean;
  readonly model: ModelDisclosureSummary;
  readonly topologyMode: WorkbenchTopologyMode;
  readonly knobs: readonly EditableKnobSpec[];
  readonly startupScriptText: string;
  readonly classifiedParams: readonly ClassifiedScriptParam[];
  readonly hasCandidateComparison: boolean;
  readonly onClose: () => void;
  readonly onChangeKnob: (knobId: WorkbenchKnobId, nextValue: EditableKnobValue) => void;
  readonly onApplyCustomScript?: (scriptText: string) => void;
  readonly onImportCustomConfigJson?: (rawConfigJson: string, rawWorkloadCsv?: string) => void;
  readonly onExportVerificationPlanMarkdown?: () => void;
  readonly onResetAllToBaseline?: () => void;
}

/* ==========================================================================
   8. V22 Open-Space Stage 01 & Stage 02 Spatial Flow Contracts (M3 + M4)
   ========================================================================== */

export type DeployAlignmentRiskStatus = "blocked" | "tight-risk" | "ready";

export interface DeployAlignmentOptionV22 {
  readonly id:
    | "raw-baseline"
    | "context-8192"
    | "keep-context-batch-4096"
    | "keep-context-util-94"
    | "switch-pd-2p1d";
  readonly ordinalLabel: string;
  readonly title: string;
  readonly subtitle: string;
  readonly jointNote?: string;
  readonly usableBlocks: number;
  readonly requiredBlocks: number;
  readonly deltaBlocks: number;
  readonly usableBlocksRange: readonly [number, number];
  readonly peakWorkloadBlocks: number;
  readonly riskStatus: DeployAlignmentRiskStatus;
  readonly isReferenceBaseline: boolean;
  readonly isSelected: boolean;
}

export interface ThreadRectV22 {
  readonly reqId: number;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly zone:
    | "ingress"
    | "unarrived"
    | "local-reserved"
    | "batch"
    | "handoff"
    | "transfer"
    | "decode-slot"
    | "completed";
  readonly hostId: string | null;
  readonly dpLaneIndex: number | null;
  readonly slotIndex: number | null;
  readonly compact: boolean;
  readonly tiny: boolean;
}

export interface WritebackPulseTickV22 {
  readonly id: number;
  readonly spawnedWallMs: number;
  readonly tokenCount: number;
  readonly recipientLabel: string | null;
}
