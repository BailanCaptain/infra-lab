import { catalog, getCatalogModel } from "../../modelspec/catalog";
import {
  type DeployPlanInput,
  type DeployPlanReport,
  evaluateDeployPlan,
  GIB,
  type KvCacheDtype,
  type WeightPrecision,
} from "../../modelspec/deployCalculator";
import { type AscendCalcCardId, getCardMaxRanksPerNode } from "../../modelspec/deployCards";
import { blocksAtLength } from "../../modelspec/kvAdmission";
import {
  type QuantDescriptionHint,
  type ResolvedModelSource,
  resolveModelFromHfConfigJson,
  resolveModelFromPreset,
} from "../../modelspec/modelResolution";
import { parseHfConfig } from "../../modelspec/parseHfConfig";
import {
  evaluatePdDeployPlan,
  type PdDeployPlanReport,
  pdClusterTotals,
} from "../../modelspec/pdDeployCalculator";
import { pullBoundary } from "../../modelspec/pdPayload";
import type { SupportedPdConnector } from "../../modelspec/scriptImporter";
import type { ModelSpec, QuantPrecisionMap } from "../../modelspec/types";
import type { CudaGraphMode, RuleVersion } from "../../rules/types";
import { type Execution, unsupportedClock } from "./clockSupport";
import {
  describe,
  type Job,
  limitsFromPlan,
  type MixedAdmissionBlockReason,
  type MixedEnqueueEvent,
  type MixedStepTraceFrame,
  type ShortRequestFirstPolicy,
  simulate,
} from "./events";
import {
  GLM52_BASELINE_SCRIPT,
  GLM52_CHALLENGE_ID,
  GLM52_CHALLENGE_SOURCE_META,
  GLM52_MODEL_SPEC,
  GLM52_QUANT_HINT,
  GLM52_QUANT_PRECISION_MAP,
  GLM52_RAW_CONFIG_JSON,
  GLM52_SYNTHETIC_JOBS,
} from "./glm52ChallengePreset";
import { ensureKernelsLoaded, isKernelsLoaded } from "./kernels";
import { simulateMixedFleet } from "./mixedFleetStepper";
import { operatorClock, type StepBill } from "./operatorClock";
import type {
  PdAdmissionHoldSpan,
  PdGatewayConfig,
  PdGatewayDecisionEvent,
  PdGatewayPolicy,
  PdReservationEvent,
  PdTransferRecord,
  PdWorkerStepTraceFrame,
} from "./pdEvents";
import { preparePullPlan } from "./pullPlan";
import { replayOperators } from "./simulatePlan";
import {
  type CompiledLayerSlice,
  type CompiledStepClock,
  type CompiledStepOperation,
  compileStepLayerClock,
  type LocatedStepOperation,
  locateStepOperationAt,
} from "./stepLayerClock";
import type {
  ComparisonReportV2,
  PdBoundaryCheck,
  PdGatewayCandidate,
  PdGatewayDecision,
  RankBinding,
  RoleDeployment,
} from "./workbenchContracts";
import { buildComparisonReportV2 } from "./workbenchV2Compare";
import {
  buildPdBoundaryChecks,
  buildPlanRankMemories,
  buildRankBindings,
  buildRoleDeployments,
} from "./workbenchV2Deployment";
import { getOrBuildWorkbenchV2Ledger, laneKeyString } from "./workbenchV2Ledger";
import { createPlayableSourceFromLedger, queryLaneResourcesAt } from "./workbenchV2Query";

export type ScriptParamModelingTier = "modeled" | "checked-only" | "unmodeled";

export interface ScriptParamAuditEntry {
  readonly name: string;
  readonly rawValue: string;
  readonly normalizedValue: string | number | boolean;
  /** Value parsed directly from the launch script before UI/experiment overrides. */
  readonly scriptValue: string | number | boolean;
  /** Effective value participating in the evaluated deployment/simulation (omitted when tier === 'unmodeled'). */
  readonly effectiveValue?: string | number | boolean;
  /** True when experiment overrides changed scriptValue to a different effectiveValue. */
  readonly isOverridden?: boolean;
  readonly overrideSource?: "script" | "experiment-override" | "unmodeled";
  readonly line: number;
  readonly tier: ScriptParamModelingTier;
  readonly impact: string;
  readonly explanation: string;
}

export type ClassifiedScriptParam = ScriptParamAuditEntry;

export interface WorkbenchConfigOverrides {
  readonly topology?: "mixed" | "pd";
  readonly version?: RuleVersion;
  readonly cardId?: AscendCalcCardId;
  readonly weightPrecision?: WeightPrecision;
  readonly kvCacheDtype?: KvCacheDtype;
  readonly tpSize?: number;
  readonly dpSize?: number;
  readonly ppSize?: number;
  readonly pcpSize?: number;
  readonly dcpSize?: number;
  readonly dpLocalSize?: number;
  readonly enableEp?: boolean;
  readonly enableSharedExpertDp?: boolean;
  readonly enableEplb?: boolean;
  readonly dynamicEplb?: boolean;
  readonly numRedundantExperts?: number;
  readonly eplbRedundantExperts?: number;
  readonly gpuMemoryUtilization?: number;
  readonly maxModelLen?: number;
  readonly allowLongMaxModelLen?: boolean;
  readonly maxNumBatchedTokens?: number;
  readonly maxNumSeqs?: number;
  readonly blockSize?: number;
  readonly numSpecTokens?: number;
  readonly speculativeConfig?: Readonly<Record<string, unknown>>;
  readonly cudagraphMode?: CudaGraphMode;
  readonly enforceEager?: boolean;
  readonly maxCudagraphCaptureSize?: number;
  readonly hcclBuffsizeMiB?: number;
  readonly weightNzMode?: 0 | 1 | 2;
  readonly enableMlapo?: boolean;
  readonly useV2ModelRunner?: boolean;
  readonly activationDtype?: "bfloat16" | "float16";
  readonly visibleDevices?: readonly number[];
  readonly instanceCount?: number;
  readonly prefillInstances?: number;
  readonly decodeInstances?: number;
  /** P/D: the unprefixed parallel parameters describe P. Omitted D fields inherit P. */
  readonly decodeTpSize?: number;
  readonly decodeDpSize?: number;
  readonly decodeDpLocalSize?: number;
  readonly decodePpSize?: number;
  readonly decodePcpSize?: number;
  readonly decodeDcpSize?: number;
  readonly decodeEnableEp?: boolean;
  readonly decodeVisibleDevices?: readonly number[];
  readonly decodeMaxNumBatchedTokens?: number;
  readonly decodeMaxNumSeqs?: number;
  readonly decodeGpuMemoryUtilization?: number;
  readonly decodeMaxModelLen?: number;
  readonly payloadGiBps?: number;
  /** P/D 跨池 KV 连接器（默认 MooncakeConnectorV1，支持 MooncakeLayerwiseConnector / NixlConnector）。 */
  readonly kvConnector?: SupportedPdConnector;
  readonly shortRequestFirst?: ShortRequestFirstPolicy;
  /**
   * V23 pluggable P/D gateway. Omitted = historical greedy regression baseline (bit-identical
   * legacy trajectories); `"round-robin-proxy"` = fixed-target Proxy; `"motor-kv-aware"` =
   * load + KV-watermark scoring. Ignored for mixed topology.
   */
  readonly pdGatewayPolicy?: PdGatewayPolicy;
  /** `N_api` in the gateway load term (default 1). */
  readonly pdGatewayApiReplicas?: number;
  /** Allow conditional point-estimate KV replay when oomStatus === 'tight_budget_oom_risk'. */
  readonly allowTightBudgetConditional?: boolean;
}

export interface ParsedWorkbenchScript {
  readonly rawText: string;
  readonly primaryCommandLine: number;
  readonly rawModelArg: string | null;
  readonly modelPathHint: string;
  readonly precisionHint?: WeightPrecision;
  readonly detectedPdRole: "mixed" | "prefill" | "decode";
  readonly entries: readonly ScriptParamAuditEntry[];
  readonly modeledParams: readonly ScriptParamAuditEntry[];
  readonly checkedOnlyParams: readonly ScriptParamAuditEntry[];
  readonly unmodeledParams: readonly ScriptParamAuditEntry[];
  readonly extractedOverrides: Partial<WorkbenchConfigOverrides>;
  readonly warnings: readonly string[];
}

export interface WorkbenchModelInput {
  readonly presetId?: string | undefined;
  readonly configJson?: string | Record<string, unknown> | undefined;
  readonly quantDescriptionJson?: string | undefined;
  readonly displayName?: string | undefined;
}

export interface ResolvedWorkbenchModel {
  readonly id: string;
  readonly displayName: string;
  readonly spec: ModelSpec;
  readonly source: ResolvedModelSource;
  readonly isMoe: boolean;
  readonly unrecognizedFields: readonly string[];
  readonly quantPrecisionMap?: QuantPrecisionMap;
  readonly quantHint?: QuantDescriptionHint;
  readonly originRepo?: string;
  readonly originRevision?: string;
  readonly isChallengePreset: boolean;
}

export type MemorySegmentRole = "weight" | "runtime" | "kv" | "reserve" | "overflow";

export interface WorkbenchMemoryCellSegment {
  readonly role: MemorySegmentRole;
  readonly gib: number;
  readonly fraction: number;
}

export interface WorkbenchMemoryCell {
  readonly index: number;
  readonly row: number;
  readonly col: number;
  readonly capacityGiB: number;
  readonly dominantRole: MemorySegmentRole;
  readonly segments: readonly WorkbenchMemoryCellSegment[];
}

export interface WorkbenchRankMemory {
  readonly rank: number;
  readonly device: number;
  readonly node: number;
  readonly card: number;
  readonly die: number;
  readonly tp: number;
  readonly dp: number;
  readonly pp: number;
  readonly ep: number;
  readonly hbmGiB: number;
  readonly budgetGiB: number;
  readonly weightGiB: number;
  readonly runtimeGiB: number;
  readonly kvGiB: number;
  readonly unbudgetedReserveGiB: number;
  readonly overflowGiB: number;
  readonly isBottleneckStage: boolean;
  readonly cells64: readonly WorkbenchMemoryCell[];
}

export interface WorkbenchRecommendedAction {
  readonly kind: "enter-live" | "adjust-max-model-len" | "adjust-parallelism" | "resolve-blocker";
  readonly label: string;
  readonly rationale: string;
  readonly patch?: Partial<WorkbenchConfigOverrides>;
}

export interface WorkbenchDeploymentInput {
  readonly model?: WorkbenchModelInput | undefined;
  readonly scriptText?: string | undefined;
  readonly overrides?: WorkbenchConfigOverrides | undefined;
  readonly jobs?: readonly Job[] | undefined;
}

export interface WorkbenchDeploymentReport {
  readonly model: ResolvedWorkbenchModel;
  readonly effectiveConfig: Required<
    Pick<
      WorkbenchConfigOverrides,
      | "topology"
      | "version"
      | "cardId"
      | "weightPrecision"
      | "kvCacheDtype"
      | "tpSize"
      | "dpSize"
      | "ppSize"
      | "pcpSize"
      | "dcpSize"
      | "enableEp"
      | "gpuMemoryUtilization"
      | "maxModelLen"
      | "maxNumBatchedTokens"
      | "maxNumSeqs"
      | "cudagraphMode"
      | "weightNzMode"
      | "instanceCount"
      | "prefillInstances"
      | "decodeInstances"
      | "payloadGiBps"
    >
  > &
    WorkbenchConfigOverrides;
  readonly scriptAudit: ParsedWorkbenchScript | null;
  readonly unmodeledScriptParams: readonly string[];
  readonly jobs: readonly Job[];
  readonly primaryPlan: DeployPlanReport;
  readonly decodePlan: DeployPlanReport | null;
  readonly pdPlan: PdDeployPlanReport | null;
  readonly hardware: {
    readonly cardId: AscendCalcCardId;
    readonly cardName: string;
    readonly hbmGiB: number;
    readonly diesPerCard: number;
    readonly totalNodes: number;
    readonly totalPhysicalCards: number;
    readonly totalRanks: number;
    readonly ranksPerInstance: number;
    readonly ranks: readonly WorkbenchRankMemory[];
  };
  readonly kvCapacity: {
    readonly blockSizeTokens: number;
    readonly kvBytesPerBlock: number;
    readonly usableBlocksPerDpLane: number;
    readonly usableBlocksRange: readonly [number, number];
    readonly blocksNeededForMaxModelLen: number;
    readonly singleSeqBlockDeficit: number;
    readonly singleSeqByteDeficit: number;
    readonly singleSeqGiBDeficit: number;
    readonly blocksNeededForLongestJob: number;
    readonly longestJobTokens: number;
    readonly fullContextConcurrentSeqs: number;
  };
  readonly canBoot: boolean;
  readonly canSimulateLive: boolean;
  readonly blockerKind:
    | "boot-oom"
    | "boot-single-seq-kv"
    | "boot-config"
    | "tight-budget-risk"
    | "traffic-exceeds-context"
    | "unsupported-clock"
    | null;
  readonly blockerHeadline: string | null;
  readonly findings: readonly {
    readonly severity: "error" | "warning" | "info";
    readonly title: string;
    readonly message: string;
  }[];
  readonly recommendedAction: WorkbenchRecommendedAction;
  readonly roles: readonly RoleDeployment[];
  readonly rankBindings: readonly RankBinding[];
  readonly pdBoundaryChecks: readonly PdBoundaryCheck[];
}

export type WorkbenchEventPinKind =
  | "queue-peak"
  | "first-kv-wait"
  | "first-preempt"
  | "first-rebuild"
  | "pd-hold-peak"
  | "first-token-out"
  | "batch-complete";

export interface WorkbenchTimelineEventPin {
  readonly id: string;
  readonly kind: WorkbenchEventPinKind;
  readonly clockMs: number;
  readonly label: string;
  readonly detail: string;
  readonly relatedReqId?: number;
  readonly relatedInstanceId?: string;
}

export interface WorkbenchRequestLifecycle {
  readonly id: number;
  readonly label: string;
  readonly arrivalMs: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly assignedInstanceId: string;
  readonly decodeInstanceId?: string;
  readonly startMs: number;
  readonly prefillEndMs: number;
  readonly networkStartMs?: number;
  readonly networkEndMs?: number;
  readonly decodeStartMs?: number;
  readonly firstTokenMs: number;
  readonly endMs: number;
  readonly ttftMs: number;
  readonly tpotMs: number | null;
  readonly endToEndMs: number;
  readonly preemptions: number;
  readonly writeTimestampsMs: readonly number[];
  readonly durationsMs: {
    readonly waitPrefill: number;
    readonly prefill: number;
    readonly waitTransfer: number;
    readonly transfer: number;
    readonly waitDecode: number;
    readonly decode: number;
    readonly stalledAfterAdmit: number;
  };
}

export interface PdBlockedLaneDiagnostic {
  readonly instanceId: string;
  readonly workerIndex: number;
  readonly laneIndex: number;
  readonly blockingReason: "seq" | "kv" | "state_slots";
  readonly reasonMask: number;
  readonly usedSeqs: number;
  readonly heldSeqs: number;
  readonly maxSeqs: number;
  readonly usedBlocks: number;
  readonly totalBlocks: number;
  readonly neededBlocks: number;
  readonly stateSlots?: number;
  readonly occupyingReqIds: readonly number[];
  readonly earliestReleaseReqId: number | null;
  readonly expectedReleaseMs: number | null;
  readonly summary: string;
}

export interface WorkbenchBoundPdHoldSpan extends PdAdmissionHoldSpan {
  readonly blockedByInstanceId: string;
  readonly heldOnInstanceId?: string;
  readonly earliestReleaseReqId: number | null;
  readonly expectedReleaseMs: number | null;
  readonly primaryReason: "seq" | "kv" | "state_slots";
  readonly combinedReasonMask: number;
  readonly reasonDetail: string;
  readonly laneDiagnostics: readonly PdBlockedLaneDiagnostic[];
}

export interface WorkbenchSimulationRun {
  readonly deployment: WorkbenchDeploymentReport;
  readonly topology: "mixed" | "pd";
  readonly jobs: readonly Job[];
  /** Absolute simulation completion clock `max(r.endMs)` (P1-06). */
  readonly playbackEndMs: number;
  /** Active batch duration `playbackEndMs - firstArrivalMs` (P1-06). */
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
  readonly requests: readonly WorkbenchRequestLifecycle[];
  readonly eventPins: readonly WorkbenchTimelineEventPin[];
  readonly recommendedInitialClockMs: number;
  readonly exactRecommendedInitialClockMs: number;
  readonly assumptions: readonly string[];
  /** Internal deterministic trace tables used by queryWorkbenchStageAt & compareWorkbenchRuns. */
  readonly _internal: {
    readonly mixedInstances: readonly {
      readonly instanceId: string;
      readonly machineIndex: number;
      readonly globalReqIds: readonly number[];
      readonly frames: readonly MixedStepTraceFrame<StepBill>[];
    }[];
    readonly mixedEnqueues?: ReadonlyMap<number, { readonly laneIndex: number; readonly enqueueMs: number }>;
    readonly pdWorkers: readonly {
      readonly instanceId: string;
      readonly pool: "P" | "D";
      readonly workerIndex: number;
      readonly frames: readonly PdWorkerStepTraceFrame[];
    }[];
    readonly pdReservations: readonly PdReservationEvent[];
    readonly pdHolds: readonly WorkbenchBoundPdHoldSpan[];
    readonly pdPayloadBytesByReq: readonly number[];
    /** Completed P->D transfers with validated TransferLeaseToken & protocol steps (P1-03). */
    readonly pdTransfers?: readonly PdTransferRecord[];
    /** Gateway config for this run (null / omitted = legacy greedy baseline). */
    readonly pdGatewayConfig?: PdGatewayConfig | null;
    readonly pdGatewayDecisions?: readonly PdGatewayDecision[];
  };
}

export type WorkbenchRequestLivePhase =
  | "unarrived"
  | "waiting"
  | "prefill"
  | "rebuild"
  | "waiting-transfer"
  | "transferring"
  | "waiting-decode"
  | "decode"
  | "stalled"
  | "completed";

export interface WorkbenchRequestAtClock {
  readonly id: number;
  readonly label: string;
  readonly phase: WorkbenchRequestLivePhase;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly processedInputTokens: number;
  readonly emittedOutputTokens: number;
  readonly stepTokensAllocated: number;
  readonly kvBlocksAllocated: number;
  readonly queueRank: number | null;
  readonly waitedMs: number;
  /** Cumulative age since arrivalMs up to min(clockMs, endMs). */
  readonly totalResidentMs: number;
  /** Timestamp of most recent KV preemption eviction, or null if never evicted. */
  readonly evictedAtMs: number | null;
  /** Wait duration since most recent KV eviction while awaiting re-admission, or null otherwise. */
  readonly evictedWaitMs: number | null;
  /** True while rebuilding prefix + generated history KV after preemption eviction. */
  readonly isRebuilding: boolean;
  /** Elapsed duration in current rebuild recovery phase, or null when not rebuilding. */
  readonly rebuildElapsedMs: number | null;
  readonly rebuiltTokens?: number;
  readonly rebuildTargetTokens?: number;
  /** Source P-pool KV blocks retained/sent on wire during P->D handoff. */
  readonly sourceKvBlocks?: number;
  /** Pre-reserved D-pool KV blocks during P->D wire transfer. */
  readonly targetReservedKvBlocks?: number;
  /** Target D-pool instance ID during P->D wire transfer. */
  readonly targetInstanceId?: string | null;
  readonly instanceId: string | null;
  readonly wasPreempted: boolean;
  readonly blockedReason: string | null;
}

export interface WorkbenchTokenRulerSegment {
  readonly reqId: number;
  readonly label: string;
  readonly tokens: number;
  readonly phase: "prefill" | "decode" | "rebuild";
  readonly fractionOfLimit: number;
}

export interface WorkbenchAdmissionRulersAtClock {
  readonly instanceId: string;
  readonly laneIndex: number;
  readonly stepIndex: number | null;
  readonly primaryBottleneck: "tokens" | "seq" | "kv" | "evicted" | "boundary" | "d-admission" | "none";
  readonly bottleneckSummary: string | null;
  readonly tokenRuler: {
    readonly used: number;
    readonly limit: number;
    readonly utilization: number;
    readonly segments: readonly WorkbenchTokenRulerSegment[];
    readonly blockedHead: {
      readonly reqId: number;
      readonly label: string;
      readonly neededTokens: number;
      readonly remainingBudget: number;
    } | null;
  };
  readonly seqRuler: {
    readonly used: number;
    readonly limit: number;
    readonly held: number;
    readonly blocked: boolean;
  };
  readonly kvRuler: {
    readonly usedBlocks: number;
    readonly totalBlocks: number;
    readonly headNeededBlocks: number;
    readonly blocked: boolean;
  };
}

export interface WorkbenchDpLaneAtClock {
  readonly laneIndex: number;
  readonly busy: boolean;
  readonly usedSeqs: number;
  readonly heldSeqs: number;
  readonly maxSeqs: number;
  readonly usedBlocks: number;
  readonly totalBlocks: number;
  readonly scheduledTokens: number;
  readonly tokenBudget: number;
}

export interface WorkbenchInstanceAtClock {
  readonly instanceId: string;
  readonly role: "mixed" | "prefill" | "decode";
  readonly index: number;
  readonly busy: boolean;
  readonly stepIndex: number | null;
  readonly stepStartMs: number | null;
  readonly stepEndMs: number | null;
  readonly activeBatchReqIds: readonly number[];
  readonly reservedTransferringReqIds: readonly number[];
  readonly reservedWaitingDecodeReqIds: readonly number[];
  readonly scheduledTokens: number;
  readonly tokenBudget: number;
  readonly usedSeqs: number;
  readonly heldSeqs: number;
  readonly maxSeqs: number;
  readonly usedBlocks: number;
  readonly totalBlocks: number;
  readonly dpLanes: readonly WorkbenchDpLaneAtClock[];
  readonly currentLayerIndex: number | null;
  readonly currentLayerArch: string | null;
  readonly currentOpTitle: string | null;
  readonly currentOpDurationMs: number | null;
  readonly slotOccupants: readonly {
    readonly reqId: number;
    readonly label: string;
    readonly state: "active" | "reserved-transferring" | "reserved-waiting";
    readonly expectedReleaseMs: number;
    readonly remainingMs: number;
    readonly transferEndMs?: number;
  }[];
}

export interface WorkbenchPdLinkAtClock {
  readonly state: "idle" | "transferring";
  readonly payloadGiBps: number;
  readonly activeTransfer: {
    readonly reqId: number;
    readonly label: string;
    readonly fromInstanceId: string;
    readonly toInstanceId: string;
    readonly startMs: number;
    readonly endMs: number;
    readonly progress: number;
    readonly payloadMiB: number;
    readonly sourceBlocks: number;
    readonly targetReservedBlocks: number;
  } | null;
  readonly heldQueue: readonly {
    readonly reqId: number;
    readonly label: string;
    readonly heldOnInstanceId: string;
    readonly heldSinceMs: number;
    readonly waitingMs: number;
    readonly neededDecodeBlocks: number;
    readonly blockedByInstanceId: string;
    readonly blockingReason: "seq" | "kv" | "state_slots" | "link-busy";
    /** Bitmask when blocked on D admission: 1 = seqFull, 2 = kvInsufficient, 4 = stateSlotsFull; 0 when link-busy. */
    readonly reasonMask?: number;
    readonly reasonDetail?: string;
    readonly laneDiagnostics?: readonly PdBlockedLaneDiagnostic[];
    readonly occupyingReqIds: readonly number[];
    readonly earliestReleaseReqId: number | null;
    readonly expectedReleaseMs: number | null;
    readonly remainingHoldMs: number | null;
  }[];
}

export interface WorkbenchActiveComputationAtClock {
  readonly instanceId: string;
  readonly role: "mixed" | "prefill" | "decode";
  readonly stepIndex: number | null;
  readonly stepStartMs: number | null;
  readonly stepEndMs: number | null;
  readonly activeBatchReqIds: readonly number[];
  readonly scheduledTokens: number;
  readonly focusedReqId: number | null;
  /** False when focusedReqId is queued or held elsewhere while viewing the blocking batch! */
  readonly focusedRequestInActiveBatch: boolean;
  readonly nonParticipationNotice: string | null;
  readonly compiledClock: CompiledStepClock | null;
  readonly located: LocatedStepOperation | null;
  readonly currentLayer: CompiledLayerSlice | null;
  readonly currentOperation: CompiledStepOperation | null;
}

export interface WorkbenchStageSnapshot {
  readonly clockMs: number;
  readonly elapsedMs: number;
  readonly population: {
    readonly total: number;
    readonly unarrived: number;
    readonly waiting: number;
    readonly ingressWaiting?: number;
    readonly localReserved?: number;
    readonly prefill: number;
    readonly rebuild: number;
    readonly waitingTransfer: number;
    readonly transferring: number;
    readonly waitingDecode: number;
    readonly decode: number;
    readonly stalled: number;
    readonly completed: number;
    readonly runningTotal: number;
    readonly emittedTokensSoFar: number;
  };
  readonly requests: readonly WorkbenchRequestAtClock[];
  readonly admission: WorkbenchAdmissionRulersAtClock;
  readonly instances: readonly WorkbenchInstanceAtClock[];
  readonly pdLink: WorkbenchPdLinkAtClock | null;
  readonly activeComputation: WorkbenchActiveComputationAtClock;
}

export interface WorkbenchComparisonReport {
  readonly metricsDelta: {
    readonly throughputDeltaPct: number;
    readonly throughputDeltaTokPerSec: number;
    readonly ttftP95DeltaMs: number;
    readonly tpotP95DeltaMs: number | null;
    readonly elapsedDeltaMs: number;
  };
  readonly globalFirstDivergence: {
    readonly clockMs: number;
    readonly kind: "admission" | "queue-order" | "batch-tokens" | "handoff" | "output";
    readonly summary: string;
  } | null;
  readonly focusedRequestDivergence: {
    readonly reqId: number;
    readonly label: string;
    readonly firstDivergenceMs: number | null;
    readonly summary: string;
    readonly baseEndToEndMs: number;
    readonly candidateEndToEndMs: number;
    readonly endToEndDeltaMs: number;
    readonly stageDeltasMs: {
      readonly waitPrefill: number;
      readonly prefill: number;
      readonly waitTransfer: number;
      readonly transfer: number;
      readonly waitDecode: number;
      readonly decode: number;
    };
  } | null;
  readonly requestOutcomes: {
    readonly total: number;
    readonly fasterCount: number;
    readonly slowerCount: number;
    readonly unchangedCount: number;
    readonly fasterReqIds: readonly number[];
    readonly slowerReqIds: readonly number[];
    readonly earlierStartCount?: number;
    readonly laterStartCount?: number;
    readonly unchangedStartCount?: number;
    readonly earlierStartReqIds?: readonly number[];
    readonly laterStartReqIds?: readonly number[];
    readonly conflictNotice: string | null;
  };
  readonly sensitivity: {
    readonly status: "boundary-flip" | "noise-band" | "degraded" | "robust-gain" | "not-probed";
    readonly probeSkipReason:
      | "probed"
      | "disabled-by-caller"
      | "topology-not-applicable"
      | "identical-elapsed"
      | "kernels-not-loaded"
      | "probe-error";
    readonly probeErrorDetail?: string;
    readonly isSensitive: boolean;
    readonly throughputWithinNoiseBand: boolean;
    readonly kvBlockBoundaryFlip: boolean;
    readonly candidateBlocks: number;
    readonly probedPlusOneBlocks: number | null;
    readonly candidateElapsedDeltaMs: number;
    readonly plusOneElapsedDeltaMs: number | null;
    readonly warning: string | null;
  };
}

export function formatRequestLabel(id: number): string {
  return `#${String(id + 1).padStart(2, "0")}`;
}

export function parseWorkbenchTrafficCsv(csvText: string): readonly Job[] {
  const lines = csvText
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  if (!lines.length) throw new Error("请求流量 CSV 为空");
  const startIdx = /^arrival/i.test(lines[0]!) ? 1 : 0;
  if (startIdx >= lines.length) throw new Error("请求流量 CSV 不含任何数据行");
  const jobs: Job[] = [];
  let prevArrival = -1;
  let firstArrival = 0;
  for (let i = startIdx; i < lines.length; i++) {
    const parts = lines[i]!.split(",").map((s) => s.trim());
    if (parts.length < 3) throw new Error(`流量 CSV 第 ${i + 1} 行列数不足（需 arrivalMs,input,output）`);
    const arrivalMs = Number(parts[0]);
    const input = Number(parts[1]);
    const output = Number(parts[2]);
    if (
      !Number.isFinite(arrivalMs) ||
      arrivalMs < 0 ||
      arrivalMs < prevArrival ||
      !Number.isSafeInteger(input) ||
      input < 1 ||
      !Number.isSafeInteger(output) ||
      output < 1
    ) {
      throw new Error(`流量 CSV 第 ${i + 1} 行数值无效或到达时刻未按升序排列`);
    }
    if (jobs.length === 0) firstArrival = arrivalMs;
    prevArrival = arrivalMs;
    // Preserve relative timestamps verbatim; only rebase raw Unix-epoch millisecond logs (>= 1e11).
    const rebaseOffset = firstArrival >= 1e11 ? firstArrival : 0;
    jobs.push(Object.freeze({ arrivalMs: arrivalMs - rebaseOffset, input, output }));
  }
  return Object.freeze(jobs);
}

interface ScriptToken {
  readonly text: string;
  readonly line: number;
}

const SHORT_FLAG_ALIASES: Readonly<Record<string, string>> = {
  "-tp": "--tensor-parallel-size",
  "--tp": "--tensor-parallel-size",
  "--dp": "--data-parallel-size",
  "--enable-ep": "--enable-expert-parallel",
  "-dp": "--data-parallel-size",
  "-pp": "--pipeline-parallel-size",
  "-ep": "--enable-expert-parallel",
  "-q": "--quantization",
  "-cc": "--compilation-config",
};

const BOOLEAN_CLI_FLAGS = new Set<string>([
  "enable-expert-parallel",
  "enable-eplb",
  "enforce-eager",
  "trust-remote-code",
  "enable-prefix-caching",
  "no-enable-prefix-caching",
  "enable-log-requests",
  "no-enable-log-requests",
  "disable-log-requests",
  "enable-chunked-prefill",
  "no-enable-chunked-prefill",
  "async-scheduling",
]);

const JSON_OBJECT_FLAGS = new Set<string>([
  "compilation-config",
  "additional-config",
  "eplb-config",
  "kv-transfer-config",
  "speculative-config",
]);

function tokenizeShellStatements(raw: string): ScriptToken[][] {
  if (!raw || !raw.trim()) throw new Error("启动脚本为空，请提供包含 vllm serve 的启动命令");
  const src = `${raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n")}\n`;
  const statements: ScriptToken[][] = [];
  let quote = "";
  let buf = "";
  let line = 1;
  let tokenLine = 0;
  let current: ScriptToken[] = [];

  const flushToken = () => {
    if (tokenLine > 0) {
      current.push({ text: buf, line: tokenLine });
      buf = "";
      tokenLine = 0;
    }
  };
  const flushStmt = () => {
    flushToken();
    if (current.length > 0) {
      statements.push(current);
      current = [];
    }
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    const next = src[i + 1];
    if (!quote && ch === "#" && tokenLine === 0) {
      const nl = src.indexOf("\n", i);
      i = nl >= 0 ? nl - 1 : src.length;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      if (next === "\n") {
        i++;
        line++;
        continue;
      }
      if (next !== undefined) {
        if (!tokenLine) tokenLine = line;
        if (quote === '"' && next !== '"' && next !== "\\" && next !== "$") buf += "\\";
        buf += src[++i]!;
        continue;
      }
    }
    if (!quote && /\s/.test(ch)) {
      flushToken();
      if (ch === "\n") {
        flushStmt();
        line++;
      }
      continue;
    }
    if (!quote && (ch === ";" || ch === "&")) {
      flushToken();
      if (ch === ";") {
        flushStmt();
      } else if (next === "&") {
        i++;
        flushStmt();
      } else {
        current.push({ text: "&", line });
        flushStmt();
      }
      continue;
    }
    if (!tokenLine) tokenLine = line;
    if (!quote && (ch === '"' || ch === "'")) {
      quote = ch;
      continue;
    }
    if (ch === quote) {
      quote = "";
      continue;
    }
    buf += ch;
    if (ch === "\n") line++;
  }
  if (quote) throw new Error(`启动脚本第 ${line - 1} 行引号未闭合`);
  flushStmt();
  return statements;
}

function expandShellVars(raw: string, vars: ReadonlyMap<string, string>): string {
  return raw
    .replace(/\$\{([A-Za-z_]\w*):-([^}]*)\}/g, (_, k: string, fallback: string) => vars.get(k) ?? fallback)
    .replace(/\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g, (full, a?: string, b?: string) => {
      const key = a ?? b ?? "";
      return vars.get(key) ?? full;
    });
}

function parseBoolScalar(v: string): boolean {
  if (/^(?:1|true|on|yes)$/i.test(v)) return true;
  if (/^(?:0|false|off|no)$/i.test(v)) return false;
  throw new Error(`布尔参数值 "${v}" 无效`);
}

function inferPrecisionFromPath(pathText: string): WeightPrecision | undefined {
  const lower = pathText.toLowerCase();
  if (lower.includes("w4a8")) return "w4a8";
  if (lower.includes("w8a8sc")) return "w8a8sc_310p";
  if (lower.includes("w8a8")) return "w8a8_dynamic";
  if (lower.includes("fp8")) return "fp8_block";
  if (lower.includes("bf16") || lower.includes("bfloat16")) return "bf16";
  if (lower.includes("fp16") || lower.includes("float16")) return "fp16";
  return undefined;
}

export function parseWorkbenchScript(scriptText: string): ParsedWorkbenchScript {
  const statements = tokenizeShellStatements(scriptText);
  const vars = new Map<string, string>();
  const entries: ScriptParamAuditEntry[] = [];
  const warnings: string[] = [];
  const overrides: Record<string, unknown> = {};
  const speculativeConfigObj: Record<string, string | number | boolean> = {};
  let srfEnabled: boolean | undefined;
  let srfThreshold = 256;
  let srfMaxWait = 0;
  let primaryCommandLine = 0;
  let rawModelArg: string | null = null;
  let detectedPdRole: "mixed" | "prefill" | "decode" = "mixed";

  const pushEntry = (
    name: string,
    rawValue: string,
    normalizedValue: string | number | boolean,
    line: number,
    tier: ScriptParamModelingTier,
    impact: string,
    explanation: string,
  ) => {
    entries.push(
      Object.freeze({
        name,
        rawValue,
        normalizedValue,
        scriptValue: normalizedValue,
        ...(tier !== "unmodeled"
          ? {
              effectiveValue: normalizedValue,
              isOverridden: false,
              overrideSource: "script" as const,
            }
          : {
              isOverridden: false,
              overrideSource: "unmodeled" as const,
            }),
        line,
        tier,
        impact,
        explanation,
      }),
    );
  };

  const VALID_KV_CACHE_DTYPES = new Set<KvCacheDtype>(["auto", "int8", "mxfp8"]);
  const VALID_CUDAGRAPH_MODES = new Set<CudaGraphMode>([
    "NONE",
    "PIECEWISE",
    "FULL",
    "FULL_DECODE_ONLY",
    "FULL_AND_PIECEWISE",
  ]);
  const parsePosInt = (s: string, min = 1, max = 1_048_576): number | null => {
    if (!/^\d+$/.test(s.trim())) return null;
    const n = Number(s);
    return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
  };
  const rejectUnmodeled = (displayName: string, rawVal: string, line: number, detail: string) => {
    pushEntry(displayName, rawVal, rawVal, line, "unmodeled", "参数取值未生效或未建模", detail);
  };

  const classifyOption = (key: string, rawVal: string, line: number, isEnv: boolean) => {
    const displayName = isEnv ? key : `--${key}`;
    if (/api[-_]?key|secret|token$|pass(?:word)?|credential|auth|cookie/i.test(key)) {
      pushEntry(
        displayName,
        "[REDACTED]",
        "[REDACTED]",
        line,
        "checked-only",
        "安全脱敏",
        "凭据参数已遮蔽，不影响算子计时",
      );
      return;
    }
    switch (key) {
      case "tensor-parallel-size": {
        const n = parsePosInt(rawVal, 1, 64);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未写入并行配置`);
          return;
        }
        overrides.tpSize = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "计时与显存切分",
          "决定权重/KV 张量切分、HCCL AllReduce 规模与逻辑 Die 数",
        );
        return;
      }
      case "data-parallel-size": {
        const n = parsePosInt(rawVal, 1, 64);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未写入并行配置`);
          return;
        }
        overrides.dpSize = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "通道并发与容量",
          "决定独立 DP 调度通道数、每通道 KV 块池与 MoE 聚合域",
        );
        return;
      }
      case "pipeline-parallel-size": {
        const n = parsePosInt(rawVal, 1, 64);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未写入并行配置`);
          return;
        }
        overrides.ppSize = n;
        const tier: ScriptParamModelingTier = n === 1 ? "modeled" : "checked-only";
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          tier,
          "流水切分与显存",
          n === 1 ? "单段流水参与精确逐步计时" : "多段 PP 已核算各段显存，当前微步时钟仅支持 PP=1",
        );
        return;
      }
      case "data-parallel-size-local": {
        const n = parsePosInt(rawVal, 1, 64);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未写入配置`);
          return;
        }
        overrides.dpLocalSize = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "checked-only",
          "机内放置校验",
          "校验本地 DP 整除全局 DP 与单节点放置",
        );
        return;
      }
      case "prefill-context-parallel-size": {
        const n = parsePosInt(rawVal, 1, 64);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未写入配置`);
          return;
        }
        overrides.pcpSize = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          n === 1 ? "checked-only" : "unmodeled",
          "上下文并行检查",
          n === 1 ? "PCP=1 默认路径" : "PCP>1 通信组已检查，未外推逐步算子耗时",
        );
        return;
      }
      case "decode-context-parallel-size": {
        const n = parsePosInt(rawVal, 1, 64);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未写入配置`);
          return;
        }
        overrides.dcpSize = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          n === 1 ? "checked-only" : "unmodeled",
          "解码上下文并行",
          n === 1 ? "DCP=1 默认路径" : "DCP>1 KV 切分已检查，未外推逐步算子耗时",
        );
        return;
      }
      case "enable-expert-parallel": {
        const b = parseBoolScalar(rawVal);
        overrides.enableEp = b;
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          "modeled",
          "MoE 专家放置与通信",
          "决定路由专家按 EP 切分及 Dispatch/Combine 集合通信路径",
        );
        return;
      }
      case "max-model-len": {
        const n = parsePosInt(rawVal, 1, 16_777_216);
        if (n === null) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `${displayName} 取值 "${rawVal}" 非法，未写入上下文上限`,
          );
          return;
        }
        overrides.maxModelLen = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "准入上限与单序列块校验",
          "决定引擎启动时单条最大上下文所需 KV 块准入门槛",
        );
        return;
      }
      case "max-num-batched-tokens": {
        const n = parsePosInt(rawVal, 1, 1_048_576);
        if (n === null) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `${displayName} 取值 "${rawVal}" 非法，未写入每步 Token 上限`,
          );
          return;
        }
        overrides.maxNumBatchedTokens = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "步内 Token 预算与激活峰值",
          "限制每步可塞入的混合 Token 总数，并改变 profile_run 激活显存与剩余 KV 块数",
        );
        return;
      }
      case "max-num-seqs": {
        const n = parsePosInt(rawVal, 1, 65_536);
        if (n === null) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `${displayName} 取值 "${rawVal}" 非法，未写入并发序列上限`,
          );
          return;
        }
        overrides.maxNumSeqs = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "并发序列槽位上限",
          "限制单通道同一步最多并发在算序列数（P/D 下直接决定 D 端拉取槽位）",
        );
        return;
      }
      case "gpu-memory-utilization": {
        const n = Number(rawVal);
        if (!Number.isFinite(n) || n <= 0 || n > 1) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `${displayName} 取值 "${rawVal}" 超出 (0, 1] 合法比例范围，未生效`,
          );
          return;
        }
        overrides.gpuMemoryUtilization = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "显存预算与可用 KV 块",
          "决定单 Die 分配给引擎的 HBM 比例（u），直接增减可用 KV 块池",
        );
        return;
      }
      case "block-size": {
        const n = parsePosInt(rawVal, 16, 1024);
        if (n === null || (n & (n - 1)) !== 0) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `${displayName} 取值 "${rawVal}" 须为 16..1024 的 2 的幂，未生效`,
          );
          return;
        }
        overrides.blockSize = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "KV 块粒度",
          "决定每块容纳的 Token 数与序列按整块向上取整边界",
        );
        return;
      }
      case "kv-cache-dtype": {
        if (!VALID_KV_CACHE_DTYPES.has(rawVal as KvCacheDtype)) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `昇腾推演当前仅建模 auto / int8 / mxfp8 KV 缓存类型，参数值 "${rawVal}" 未生效，已按未建模边界如实披露`,
          );
          return;
        }
        const v = rawVal as KvCacheDtype;
        overrides.kvCacheDtype = v;
        pushEntry(
          displayName,
          rawVal,
          v,
          line,
          "modeled",
          "KV 缓存字节宽度",
          "决定每块 KV 字节体积与可用块数",
        );
        return;
      }
      case "dtype": {
        if (rawVal === "bfloat16" || rawVal === "float16" || rawVal === "half") {
          const normalized = rawVal === "half" ? "float16" : rawVal;
          overrides.activationDtype = normalized;
          pushEntry(
            displayName,
            rawVal,
            normalized,
            line,
            "modeled",
            "激活与默认 KV 精度",
            `显式指定 ${normalized} 参与激活峰值与自动 KV 数据类型核算`,
          );
        } else if (rawVal === "auto") {
          pushEntry(
            displayName,
            rawVal,
            "auto",
            line,
            "checked-only",
            "激活与默认 KV 精度",
            "按模型 config.json 声明的原生浮点精度自动推导激活与默认 KV 类型",
          );
        } else {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `--dtype "${rawVal}" 不在已建模激活类型（bfloat16 / float16 / auto）范围内，未写入有效配置`,
          );
        }
        return;
      }
      case "enforce-eager": {
        const b = parseBoolScalar(rawVal);
        overrides.enforceEager = b;
        if (b) overrides.cudagraphMode = "NONE";
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          "modeled",
          "图捕获开关与显存预留",
          b ? "关闭 ACLGraph 捕获，释放录图预留显存" : "保持图模式设置",
        );
        return;
      }
      case "compilation-config.cudagraph_mode": {
        if (!VALID_CUDAGRAPH_MODES.has(rawVal as CudaGraphMode)) {
          rejectUnmodeled(displayName, rawVal, line, `未知的 cudagraph_mode "${rawVal}"，未生效`);
          return;
        }
        const mode = rawVal as CudaGraphMode;
        if (overrides.enforceEager) {
          pushEntry(
            displayName,
            rawVal,
            mode,
            line,
            "checked-only",
            "ACLGraph 捕获模式",
            "已被 --enforce-eager 覆盖为 NONE，不再生效",
          );
          return;
        }
        overrides.cudagraphMode = mode;
        pushEntry(
          displayName,
          rawVal,
          mode,
          line,
          "modeled",
          "ACLGraph 捕获模式",
          "决定捕获档位与图池显存占用（Host 启动微抖动未单独外推）",
        );
        return;
      }
      case "compilation-config.max_cudagraph_capture_size": {
        const n = parsePosInt(rawVal, 1, 1_048_576);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        overrides.maxCudagraphCaptureSize = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "最大录图 Batch 尺度",
          "改变图捕获档位数量与显存预留",
        );
        return;
      }
      case "additional-config.weight_nz_mode": {
        const n = parsePosInt(rawVal, 0, 2);
        if (n === null) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `weight_nz_mode 取值 "${rawVal}" 仅支持 0 / 1 / 2，未生效`,
          );
          return;
        }
        overrides.weightNzMode = n as 0 | 1 | 2;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "昇腾权重分形排布",
          "参与权重对齐字节与昇腾格式校验",
        );
        return;
      }
      case "additional-config.enable_shared_expert_dp": {
        const b = parseBoolScalar(rawVal);
        overrides.enableSharedExpertDp = b;
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          b ? "checked-only" : "modeled",
          "共享专家放置",
          "改变共享专家权重切分方式",
        );
        return;
      }
      case "additional-config.enable_mlapo": {
        const b = parseBoolScalar(rawVal);
        overrides.enableMlapo = b;
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          "checked-only",
          "MLA 预处理融合检查",
          "校验 MLA 架构兼容性，未凭空假设未标定的融合加速收益",
        );
        return;
      }
      case "additional-config.scheduler_config.short_request_first_config.enabled": {
        srfEnabled = parseBoolScalar(rawVal);
        pushEntry(
          displayName,
          rawVal,
          srfEnabled,
          line,
          "modeled",
          "短请求优先队列重排",
          "启用 vLLM-Ascend v0.30.0 等待队列 5 桶重排（短提示词优先入批）",
        );
        return;
      }
      case "additional-config.scheduler_config.short_request_first_config.threshold": {
        const n = parsePosInt(rawVal, 0, 1_048_576);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        srfThreshold = n;
        pushEntry(
          displayName,
          rawVal,
          srfThreshold,
          line,
          srfEnabled === false ? "checked-only" : "modeled",
          "短请求判定阈值",
          srfEnabled === false
            ? "短请求优先开关为 false，该阈值当前不改变队列顺序"
            : "输入 Token <= threshold 的等待请求归入短请求优先桶",
        );
        return;
      }
      case "additional-config.scheduler_config.short_request_first_config.long_max_wait_ms": {
        const n = Number(rawVal);
        if (!Number.isFinite(n) || n < 0 || n > 86_400_000) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        srfMaxWait = n;
        pushEntry(
          displayName,
          rawVal,
          srfMaxWait,
          line,
          srfEnabled === false ? "checked-only" : "modeled",
          "长请求防饿死等待阈值",
          srfEnabled === false
            ? "短请求优先开关为 false，该等待阈值当前不改变队列顺序"
            : "长请求等待满该毫秒数后提权至新短请求之前（0 表示关闭提权）",
        );
        return;
      }
      case "enable-eplb": {
        const b = parseBoolScalar(rawVal);
        overrides.enableEplb = b;
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          "checked-only",
          "专家负载均衡校验",
          "计入冗余专家常驻显存；动态热点路由收益未伪造",
        );
        return;
      }
      case "eplb-config.num_redundant_experts": {
        const n = parsePosInt(rawVal, 0, 65_536);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        overrides.numRedundantExperts = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          n > 0 ? "modeled" : "checked-only",
          "冗余专家常驻显存",
          n > 0
            ? "按冗余专家数精确增加每卡 MoE 权重占用（须配合 EP 与 EPLB 启用）"
            : "冗余专家数为 0，不增加额外权重占用",
        );
        return;
      }
      case "eplb-config.dynamic_eplb":
      case "dynamic-eplb": {
        const b = parseBoolScalar(rawVal);
        overrides.dynamicEplb = b;
        if (b && overrides.enableEplb === undefined) {
          overrides.enableEplb = true;
        }
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          "checked-only",
          "动态 EPLB 配置",
          "已贯通至容量校验与部署包配置；动态热点迁移耗时与收益未伪造",
        );
        return;
      }
      case "VLLM_ALLOW_LONG_MAX_MODEL_LEN": {
        const b = parseBoolScalar(rawVal);
        overrides.allowLongMaxModelLen = b;
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          b ? "modeled" : "checked-only",
          "超长上下文上限放行",
          b
            ? "允许 --max-model-len 超出模型原生 max_position_embeddings 进行容量与部署包核算"
            : "保持模型原生 max_position_embeddings 上限校验",
        );
        return;
      }
      case "num-speculative-tokens":
      case "speculative-config.num_speculative_tokens": {
        const n = parsePosInt(rawVal, 0, 64);
        if (n === null) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `${displayName} 取值 "${rawVal}" 非法（须为 0..64 整数），未生效`,
          );
          return;
        }
        overrides.numSpecTokens = n;
        speculativeConfigObj.num_speculative_tokens = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          n > 0 ? "modeled" : "checked-only",
          "投机解码草稿显存与 KV 预留",
          n > 0
            ? "已计入投机解码草稿层显存与 KV 预留，并透传至部署包（逐 Token 接受率提速未外推）"
            : "投机步数为 0，不额外增加草稿权重或 KV 占用",
        );
        return;
      }
      case "speculative-config.method": {
        if (!/^[A-Za-z0-9._-]{1,64}$/.test(rawVal)) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        speculativeConfigObj.method = rawVal;
        pushEntry(
          displayName,
          rawVal,
          rawVal,
          line,
          "modeled",
          "投机解码方法",
          "决定草稿权重口径（如 MTP）并透传至容量评估与部署包",
        );
        return;
      }
      case "speculative-config.draft_tensor_parallel_size":
      case "speculative-config.prompt_lookup_max":
      case "speculative-config.prompt_lookup_min": {
        const subKey = key.slice("speculative-config.".length);
        const n = parsePosInt(rawVal, 1, 1024);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        speculativeConfigObj[subKey] = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "checked-only",
          "投机解码草稿并行/查表配置",
          "已透传至容量检查与部署包配置",
        );
        return;
      }
      case "speculative-config.disable_padded_drafter_batch": {
        const b = parseBoolScalar(rawVal);
        speculativeConfigObj.disable_padded_drafter_batch = b;
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          "checked-only",
          "投机解码草稿批配置",
          "已透传至容量检查与部署包配置",
        );
        return;
      }
      case "speculative-config.quantization": {
        if (!/^[A-Za-z0-9._-]{1,64}$/.test(rawVal)) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        speculativeConfigObj.quantization = rawVal;
        pushEntry(
          displayName,
          rawVal,
          rawVal,
          line,
          "checked-only",
          "投机解码草稿量化配置",
          "已透传至容量检查与部署包配置",
        );
        return;
      }
      case "HCCL_BUFFSIZE": {
        const n = parsePosInt(rawVal, 1, 65_536);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        overrides.hcclBuffsizeMiB = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "HCCL 通信缓存预留",
          "按通信域扣减每 Die 可用预算，直接影响剩余 KV 块数",
        );
        return;
      }
      case "VLLM_USE_V2_MODEL_RUNNER": {
        const b = parseBoolScalar(rawVal);
        overrides.useV2ModelRunner = b;
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          "checked-only",
          "ModelRunner V2 兼容性检查",
          "核对特性兼容规则，不凭空假设 Host 执行器加速比",
        );
        return;
      }
      case "ASCEND_RT_VISIBLE_DEVICES": {
        const devs = rawVal
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
          .map(Number)
          .filter((n) => Number.isInteger(n) && n >= 0);
        overrides.visibleDevices = devs;
        pushEntry(
          displayName,
          rawVal,
          devs.join(","),
          line,
          "checked-only",
          "可见逻辑 Die 核对",
          "校验可见逻辑设备数是否满足 TP×DP×PP 并行总需求",
        );
        return;
      }
      case "quantization": {
        pushEntry(
          displayName,
          rawVal,
          rawVal,
          line,
          "checked-only",
          "量化后端核对",
          "识别 ascend 量化后端，具体模块位宽由量化描述文件或精度配置决定",
        );
        return;
      }
      case "scheduling-policy": {
        const tier: ScriptParamModelingTier = rawVal === "fcfs" ? "checked-only" : "unmodeled";
        pushEntry(
          displayName,
          rawVal,
          rawVal,
          line,
          tier,
          "基础调度顺序",
          rawVal === "fcfs" ? "与先到先服务（及可选短请求优先）基线一致" : `尚未建模 ${rawVal} 调度策略`,
        );
        return;
      }
      case "enable-prefix-caching": {
        const b = parseBoolScalar(rawVal);
        if (!b) {
          pushEntry(
            displayName,
            rawVal,
            false,
            line,
            "checked-only",
            "冷前缀基线对齐",
            "脚本显式关闭前缀缓存，与当前 0% 命中冷前缀推演完全一致",
          );
        } else {
          pushEntry(
            displayName,
            rawVal,
            true,
            line,
            "unmodeled",
            "前缀命中率未建模",
            "当前按 0% 前缀命中（冷缓存）保守下界推演，未凭空计入命中加速",
          );
        }
        return;
      }
      case "kv-transfer-config.kv_connector": {
        pushEntry(
          displayName,
          rawVal,
          rawVal,
          line,
          "checked-only",
          "P/D KV 连接器校验",
          "识别跨池 KV 传输连接器类型与押块方向",
        );
        return;
      }
      case "kv-transfer-config.kv_role": {
        if (rawVal === "kv_producer") detectedPdRole = "prefill";
        else if (rawVal === "kv_consumer") detectedPdRole = "decode";
        pushEntry(
          displayName,
          rawVal,
          rawVal,
          line,
          "checked-only",
          "P/D 实例角色识别",
          `识别当前脚本属于 ${rawVal} 角色`,
        );
        return;
      }
      case "host":
      case "port":
      case "served-model-name":
      case "trust-remote-code":
      case "download-dir":
      case "tokenizer":
      case "uvicorn-log-level":
      case "log-config-file":
      case "enable-log-requests":
      case "disable-log-requests": {
        const val = BOOLEAN_CLI_FLAGS.has(key) ? parseBoolScalar(rawVal) : rawVal;
        pushEntry(
          displayName,
          rawVal,
          val,
          line,
          "checked-only",
          "服务接入/日志元数据",
          "仅影响 HTTP 监听或日志打印，不改变设备显存与算子步耗时",
        );
        return;
      }
      default: {
        pushEntry(
          displayName,
          rawVal,
          rawVal,
          line,
          "unmodeled",
          "尚未纳入本次仿真模型",
          `参数 ${displayName} 当前未参与容量或微步算子计时，已如实披露且未伪造任何收益`,
        );
      }
    }
  };

  const pendingExportedEnvs: { key: string; val: string; line: number }[] = [];
  const referencedVars = new Set<string>();
  const expandTracking = (raw: string): string => {
    raw.replace(
      /\$(?:\{([A-Za-z_]\w*)(?::-([^}]*))?\}|([A-Za-z_]\w*))/g,
      (_, a?: string, _fb?: string, b?: string) => {
        const k = a ?? b;
        if (k && vars.has(k)) referencedVars.add(k);
        return "";
      },
    );
    return expandShellVars(raw, vars);
  };

  const flattenJsonFlag = (stem: string, jsonText: string, line: number) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      throw new Error(`启动脚本第 ${line} 行 --${stem} 的 JSON 解析失败`);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`启动脚本第 ${line} 行 --${stem} 须为 JSON 对象`);
    }
    const walk = (node: Record<string, unknown>, prefix: string) => {
      const entriesList = Object.entries(node);
      if (entriesList.length === 0) {
        classifyOption(prefix, "{}", line, false);
        return;
      }
      for (const [k, v] of entriesList) {
        const nextPath = `${prefix}.${k}`;
        if (v !== null && typeof v === "object" && !Array.isArray(v)) {
          walk(v as Record<string, unknown>, nextPath);
        } else {
          classifyOption(nextPath, typeof v === "string" ? v : JSON.stringify(v), line, false);
        }
      }
    };
    walk(parsed as Record<string, unknown>, stem);
  };

  for (const stmt of statements) {
    if (stmt.length === 0) continue;
    const first = stmt[0]!.text;
    if (
      first === "set" ||
      first === "echo" ||
      first === "if" ||
      first === "then" ||
      first === "else" ||
      first === "fi" ||
      first === "exit"
    ) {
      continue;
    }
    if (first === "export") {
      for (let i = 1; i < stmt.length; i++) {
        const tok = stmt[i]!;
        const eq = tok.text.indexOf("=");
        if (eq > 0) {
          const k = tok.text.slice(0, eq);
          const v = expandTracking(tok.text.slice(eq + 1));
          vars.set(k, v);
          pendingExportedEnvs.push({ key: k, val: v, line: tok.line });
        }
      }
      continue;
    }
    // Check leading VAR=VAL assignments
    let idx = 0;
    const inlineEnvs: { key: string; val: string; line: number }[] = [];
    while (idx < stmt.length && /^[A-Za-z_]\w*=/.test(stmt[idx]!.text)) {
      const tok = stmt[idx]!;
      const eq = tok.text.indexOf("=");
      const k = tok.text.slice(0, eq);
      const v = expandTracking(tok.text.slice(eq + 1));
      vars.set(k, v);
      inlineEnvs.push({ key: k, val: v, line: tok.line });
      idx++;
    }
    if (idx >= stmt.length) continue;

    while (idx < stmt.length && (stmt[idx]!.text === "nohup" || stmt[idx]!.text === "exec")) {
      idx++;
    }
    if (idx >= stmt.length) continue;

    let cmdStart = -1;
    let positionalModelAllowed = false;
    if (stmt[idx]!.text === "vllm" && stmt[idx + 1]?.text === "serve") {
      primaryCommandLine = stmt[idx]!.line;
      cmdStart = idx + 2;
      positionalModelAllowed = true;
    } else if (
      /^python3?(?:\.\d+)?$/.test(stmt[idx]!.text) &&
      stmt[idx + 1]?.text === "-m" &&
      stmt[idx + 2]?.text.includes("vllm.entrypoints")
    ) {
      primaryCommandLine = stmt[idx]!.line;
      cmdStart = idx + 3;
      positionalModelAllowed = false;
    }
    if (cmdStart < 0) continue;

    for (const envItem of inlineEnvs) {
      pendingExportedEnvs.push(envItem);
    }

    // Strip trailing redirections and background '&'
    const args: ScriptToken[] = [];
    for (let i = cmdStart; i < stmt.length; i++) {
      const t = stmt[i]!.text;
      if (t === "&" || t === "2>&1" || t === "1>&2") continue;
      if (t === ">" || t === ">>" || /^[12]?>>?$/.test(t)) {
        i++;
        continue;
      }
      if (/^[12]?>>?.+/.test(t)) continue;
      args.push({ text: expandTracking(t), line: stmt[i]!.line });
    }

    let i = 0;
    if (positionalModelAllowed && args[0] && !args[0].text.startsWith("-")) {
      rawModelArg = args[0].text;
      i = 1;
    }

    while (i < args.length) {
      const tok = args[i]!;
      let rawFlag = tok.text;
      let inlineValue: string | undefined;
      const eqPos = rawFlag.indexOf("=");
      if (rawFlag.startsWith("-") && eqPos > 0) {
        inlineValue = rawFlag.slice(eqPos + 1);
        rawFlag = rawFlag.slice(0, eqPos);
      }
      const mapped = SHORT_FLAG_ALIASES[rawFlag] ?? rawFlag;
      if (!mapped.startsWith("--")) {
        pushEntry(
          mapped,
          mapped,
          mapped,
          tok.line,
          "unmodeled",
          "未识别位置参数",
          `未识别的位置参数 "${mapped}"`,
        );
        i++;
        continue;
      }
      const flagKey = mapped.slice(2);
      if (flagKey === "model") {
        const val = inlineValue ?? args[++i]?.text ?? "";
        rawModelArg = val;
        i++;
        continue;
      }
      if (flagKey === "no-enable-prefix-caching") {
        classifyOption("enable-prefix-caching", "false", tok.line, false);
        i++;
        continue;
      }
      if (flagKey === "no-enable-log-requests" || flagKey === "disable-log-requests") {
        classifyOption("enable-log-requests", "false", tok.line, false);
        i++;
        continue;
      }
      if (BOOLEAN_CLI_FLAGS.has(flagKey)) {
        let boolStr = inlineValue;
        if (boolStr === undefined) {
          const peek = args[i + 1]?.text;
          if (peek && /^(?:true|false|0|1|yes|no|on|off)$/i.test(peek)) {
            boolStr = peek;
            i++;
          } else {
            boolStr = flagKey.startsWith("no-") ? "false" : "true";
          }
        }
        const canonicalKey = flagKey.startsWith("no-") ? flagKey.slice(3) : flagKey;
        classifyOption(canonicalKey, boolStr, tok.line, false);
        i++;
        continue;
      }
      const val = inlineValue ?? args[++i]?.text;
      if (val === undefined) {
        throw new Error(`启动脚本第 ${tok.line} 行选项 --${flagKey} 缺少参数值`);
      }
      const stem = flagKey.split(".")[0]!;
      if (JSON_OBJECT_FLAGS.has(flagKey) || (JSON_OBJECT_FLAGS.has(stem) && val.trim().startsWith("{"))) {
        flattenJsonFlag(flagKey, val, tok.line);
      } else {
        classifyOption(flagKey, val, tok.line, false);
      }
      i++;
    }
  }

  if (!primaryCommandLine) {
    throw new Error("启动脚本中未找到 vllm serve 或 vllm.entrypoints 启动命令");
  }

  for (const envItem of pendingExportedEnvs) {
    if (referencedVars.has(envItem.key) && !/^(?:HCCL_|VLLM_|ASCEND_)/.test(envItem.key)) {
      continue;
    }
    classifyOption(envItem.key, envItem.val, envItem.line, true);
  }

  if (Object.keys(speculativeConfigObj).length > 0) {
    overrides.speculativeConfig = Object.freeze({ ...speculativeConfigObj });
  }

  if (srfEnabled === true) {
    overrides.shortRequestFirst = Object.freeze({
      enabled: true,
      thresholdTokens: srfThreshold,
      maxLongWaitMs: srfMaxWait,
    });
  } else {
    if (srfEnabled === false) {
      overrides.shortRequestFirst = Object.freeze({
        enabled: false,
        thresholdTokens: srfThreshold,
        maxLongWaitMs: srfMaxWait,
      });
    }
    for (let idx = 0; idx < entries.length; idx++) {
      const e = entries[idx]!;
      if (
        (e.name === "--additional-config.scheduler_config.short_request_first_config.threshold" ||
          e.name === "--additional-config.scheduler_config.short_request_first_config.long_max_wait_ms") &&
        e.tier === "modeled"
      ) {
        entries[idx] = Object.freeze({
          ...e,
          tier: "checked-only" as const,
          explanation: "短请求优先开关未开启（enabled !== true），该子参数当前不改变等待队列顺序",
        });
      }
    }
  }

  const cleanedModelArg = rawModelArg?.replace(/[\\/]+$/, "") ?? "";
  const modelPathHint = cleanedModelArg ? (cleanedModelArg.split(/[\\/]/).pop() ?? cleanedModelArg) : "";
  const precisionHint = inferPrecisionFromPath(modelPathHint || cleanedModelArg);
  if (precisionHint && overrides.weightPrecision === undefined) {
    overrides.weightPrecision = precisionHint;
  }

  const modeledParams = Object.freeze(entries.filter((e) => e.tier === "modeled"));
  const checkedOnlyParams = Object.freeze(entries.filter((e) => e.tier === "checked-only"));
  const unmodeledParams = Object.freeze(entries.filter((e) => e.tier === "unmodeled"));
  if (unmodeledParams.length > 0) {
    warnings.push(
      `脚本包含 ${unmodeledParams.length} 项尚未纳入动态计时的参数（${unmodeledParams.map((p) => p.name).join("、")}），已如实列为未建模边界，绝不伪造收益。`,
    );
  }

  return Object.freeze({
    rawText: scriptText,
    primaryCommandLine,
    rawModelArg,
    modelPathHint,
    ...(precisionHint !== undefined ? { precisionHint } : {}),
    detectedPdRole,
    entries: Object.freeze(entries),
    modeledParams,
    checkedOnlyParams,
    unmodeledParams,
    extractedOverrides: Object.freeze(overrides as Partial<WorkbenchConfigOverrides>),
    warnings: Object.freeze(warnings),
  });
}

export function resolveWorkbenchModel(input?: WorkbenchModelInput): ResolvedWorkbenchModel {
  if (!input || (!input.configJson && (!input.presetId || input.presetId === GLM52_CHALLENGE_ID))) {
    const displayName = input?.displayName ?? "GLM-5.2";
    const source: ResolvedModelSource = {
      tier: "hf-config-json",
      spec: GLM52_MODEL_SPEC,
      displayName,
      confidence: "exact-config",
      presetId: GLM52_CHALLENGE_ID,
      rawConfigJson: GLM52_RAW_CONFIG_JSON,
      quantHint: GLM52_QUANT_HINT,
      quantPrecisionMap: GLM52_QUANT_PRECISION_MAP,
      needsWeightConfirmation: false,
    };
    return Object.freeze({
      id: GLM52_CHALLENGE_ID,
      displayName,
      spec: GLM52_MODEL_SPEC,
      source,
      isMoe: GLM52_MODEL_SPEC.layers.some((l) => l.mlp.kind === "moe"),
      unrecognizedFields: Object.freeze([...GLM52_MODEL_SPEC.unrecognized]),
      quantPrecisionMap: GLM52_QUANT_PRECISION_MAP,
      quantHint: GLM52_QUANT_HINT,
      originRepo: GLM52_CHALLENGE_SOURCE_META.repo,
      originRevision: GLM52_CHALLENGE_SOURCE_META.revision,
      isChallengePreset: true,
    });
  }

  if (input.configJson !== undefined) {
    const jsonText =
      typeof input.configJson === "string" ? input.configJson : JSON.stringify(input.configJson);
    const rawObj =
      typeof input.configJson === "string" ? (JSON.parse(input.configJson) as unknown) : input.configJson;
    const directParsed = parseHfConfig(rawObj);
    const res = resolveModelFromHfConfigJson(jsonText, {
      ...(input.displayName ? { displayName: input.displayName } : {}),
      ...(input.quantDescriptionJson ? { quantDescriptionJson: input.quantDescriptionJson } : {}),
    });
    if (!res.ok) {
      throw new Error(res.error);
    }
    const resolved = res.resolved;
    const spec: ModelSpec =
      resolved.spec.unrecognized.length >= directParsed.unrecognized.length
        ? resolved.spec
        : { ...resolved.spec, unrecognized: directParsed.unrecognized };
    const displayName = input.displayName ?? resolved.displayName;
    const source: ResolvedModelSource = { ...resolved, spec, displayName };
    return Object.freeze({
      id: "custom-hf-config",
      displayName,
      spec,
      source,
      isMoe: spec.layers.some((l) => l.mlp.kind === "moe"),
      unrecognizedFields: Object.freeze([...spec.unrecognized]),
      ...(source.quantPrecisionMap ? { quantPrecisionMap: source.quantPrecisionMap } : {}),
      ...(source.quantHint ? { quantHint: source.quantHint } : {}),
      isChallengePreset: false,
    });
  }

  const presetId = input.presetId!;
  const catModel =
    getCatalogModel(presetId) ?? catalog.find((m) => m.id.toLowerCase() === presetId.toLowerCase());
  const source = catModel ? catModel.source : resolveModelFromPreset(presetId);
  const displayName = input.displayName ?? catModel?.name ?? source.displayName;
  return Object.freeze({
    id: catModel?.id ?? presetId,
    displayName,
    spec: source.spec,
    source: { ...source, displayName },
    isMoe: source.spec.layers.some((l) => l.mlp.kind === "moe"),
    unrecognizedFields: Object.freeze([...source.spec.unrecognized]),
    ...(source.quantPrecisionMap ? { quantPrecisionMap: source.quantPrecisionMap } : {}),
    ...(source.quantHint ? { quantHint: source.quantHint } : {}),
    ...(catModel?.origin.repo ? { originRepo: catModel.origin.repo } : {}),
    ...(catModel?.origin.revision ? { originRevision: catModel.origin.revision } : {}),
    isChallengePreset: false,
  });
}

export function buildMemoryCells64(
  hbmGiB: number,
  budgetGiB: number,
  weightGiB: number,
  runtimeGiB: number,
  kvGiB: number,
  overflowGiB: number,
): readonly WorkbenchMemoryCell[] {
  const safeHbm = hbmGiB > 0 ? hbmGiB : 64;
  const cellCap = safeHbm / 64;
  const clampedWeight = Math.min(safeHbm, Math.max(0, weightGiB));
  const remAfterWeight = Math.max(0, safeHbm - clampedWeight);
  const inBudgetRuntime = Math.min(
    remAfterWeight,
    Math.max(0, Math.min(runtimeGiB, Math.max(0, budgetGiB - weightGiB))),
  );
  const remAfterRuntime = Math.max(0, remAfterWeight - inBudgetRuntime);
  const clampedOverflow = overflowGiB > 0 ? Math.min(remAfterRuntime, overflowGiB) : 0;
  const remAfterOverflow = Math.max(0, remAfterRuntime - clampedOverflow);
  const clampedKv = Math.min(remAfterOverflow, Math.max(0, kvGiB));
  const clampedReserve = Math.max(0, remAfterOverflow - clampedKv);

  const spans: { role: MemorySegmentRole; start: number; end: number }[] = [];
  let cursor = 0;
  const pushSpan = (role: MemorySegmentRole, len: number) => {
    if (len <= 1e-12) return;
    spans.push({ role, start: cursor, end: cursor + len });
    cursor += len;
  };
  pushSpan("weight", clampedWeight);
  pushSpan("runtime", inBudgetRuntime);
  pushSpan("overflow", clampedOverflow);
  pushSpan("kv", clampedKv);
  pushSpan("reserve", clampedReserve);
  if (cursor < safeHbm - 1e-9) {
    spans.push({ role: "reserve", start: cursor, end: safeHbm });
  }

  const cells: WorkbenchMemoryCell[] = [];
  for (let i = 0; i < 64; i++) {
    const cStart = i * cellCap;
    const cEnd = (i + 1) * cellCap;
    const segs: WorkbenchMemoryCellSegment[] = [];
    let bestRole: MemorySegmentRole = "reserve";
    let bestGib = -1;
    for (const sp of spans) {
      const overlap = Math.min(cEnd, sp.end) - Math.max(cStart, sp.start);
      if (overlap > 1e-9) {
        segs.push(
          Object.freeze({
            role: sp.role,
            gib: overlap,
            fraction: Math.min(1, Math.max(0, overlap / cellCap)),
          }),
        );
        if (overlap > bestGib) {
          bestGib = overlap;
          bestRole = sp.role;
        }
      }
    }
    if (segs.length === 0) {
      segs.push(Object.freeze({ role: "reserve", gib: cellCap, fraction: 1 }));
    }
    cells.push(
      Object.freeze({
        index: i,
        row: Math.floor(i / 8),
        col: i % 8,
        capacityGiB: cellCap,
        dominantRole: bestRole,
        segments: Object.freeze(segs),
      }),
    );
  }
  return Object.freeze(cells);
}

function chooseDefaultPlacement(
  model: ResolvedWorkbenchModel,
  cardId: AscendCalcCardId,
  version: RuleVersion,
  precision: WeightPrecision,
  maxModelLen: number,
  maxNumBatchedTokens: number,
  maxNumSeqs: number,
  gpuMemoryUtilization: number,
  cudagraphMode: CudaGraphMode,
): { tpSize: number; dpSize: number; enableEp: boolean } {
  const fullAttn = model.spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention;
  const maxPerNode = getCardMaxRanksPerNode(cardId);
  const tpCandidates = [1, 2, 4, 8, 16].filter(
    (tp) => tp <= maxPerNode && (!fullAttn || fullAttn.numHeads % tp === 0),
  );
  const quantMap =
    model.quantPrecisionMap &&
    (!model.quantHint?.suggestedPrecision || model.quantHint.suggestedPrecision === precision)
      ? model.quantPrecisionMap
      : undefined;

  for (const world of [1, 2, 4, 8, 16, 32]) {
    const tpsForWorld = tpCandidates.filter((tp) => tp <= world && world % tp === 0).sort((a, b) => b - a);
    for (const tp of tpsForWorld) {
      const dp = world / tp;
      if (!model.isMoe && dp > 1) continue;
      const epChoices = model.isMoe && world > 1 ? [true, false] : [false];
      for (const ep of epChoices) {
        const rep = evaluateDeployPlan({
          model: model.spec,
          cardId,
          version,
          weightPrecision: precision,
          kvCacheDtype: "auto",
          tpSize: tp,
          dpSize: dp,
          ppSize: 1,
          pcpSize: 1,
          dcpSize: 1,
          enableEp: ep,
          gpuMemoryUtilization,
          maxModelLen,
          maxNumBatchedTokens,
          maxNumSeqs,
          cudagraphMode,
          weightNzMode: 1,
          quantPrecisionMap: quantMap,
        });
        if (
          rep.fourQuestions.q1Fit.verdict !== "blocked" &&
          rep.fourQuestions.q2Capacity.oomStatus === "fits" &&
          !unsupportedClock(rep)
        ) {
          return { tpSize: tp, dpSize: dp, enableEp: ep };
        }
      }
    }
  }
  return { tpSize: tpCandidates[0] ?? 1, dpSize: 1, enableEp: false };
}

export const MAX_WORKBENCH_ROLE_WORLD_SIZE = 128;
export const MAX_WORKBENCH_INSTANCES_PER_ROLE = 16;
export const MAX_WORKBENCH_AGGREGATE_RANK_BINDINGS = 2048;

export class WorkbenchDeploymentBoundsError extends Error {
  readonly code = "DEPLOYMENT_BOUNDS_EXCEEDED" as const;
  constructor(message: string) {
    super(message);
    this.name = "WorkbenchDeploymentBoundsError";
  }
}

function checkResolvedDeploymentDimensions(cfg: {
  readonly topology: "mixed" | "pd";
  readonly tpSize: number;
  readonly ppSize: number;
  readonly dpSize: number;
  readonly pcpSize: number;
  readonly decodeTpSize?: number | undefined;
  readonly decodePpSize?: number | undefined;
  readonly decodeDpSize?: number | undefined;
  readonly decodePcpSize?: number | undefined;
  readonly instanceCount: number;
  readonly prefillInstances: number;
  readonly decodeInstances: number;
}): string | null {
  const degrees: readonly [string, number | undefined][] = [
    ["tpSize", cfg.tpSize],
    ["ppSize", cfg.ppSize],
    ["dpSize", cfg.dpSize],
    ["pcpSize", cfg.pcpSize],
    ["decodeTpSize", cfg.decodeTpSize],
    ["decodePpSize", cfg.decodePpSize],
    ["decodeDpSize", cfg.decodeDpSize],
    ["decodePcpSize", cfg.decodePcpSize],
  ];
  for (const [k, v] of degrees) {
    if (v !== undefined && (!Number.isSafeInteger(v) || v < 1 || v > MAX_WORKBENCH_ROLE_WORLD_SIZE)) {
      return `并行度 ${k}=${String(v)} 超出工作台安全范围（1–${MAX_WORKBENCH_ROLE_WORLD_SIZE}）。`;
    }
  }
  const counts: readonly [string, number][] = [
    ["instanceCount", cfg.instanceCount],
    ["prefillInstances", cfg.prefillInstances],
    ["decodeInstances", cfg.decodeInstances],
  ];
  for (const [k, v] of counts) {
    if (!Number.isSafeInteger(v) || v < 1 || v > MAX_WORKBENCH_INSTANCES_PER_ROLE) {
      return `实例数量 ${k}=${String(v)} 超出工作台安全范围（1–${MAX_WORKBENCH_INSTANCES_PER_ROLE}）。`;
    }
  }
  const primaryWorld = cfg.tpSize * cfg.ppSize * cfg.dpSize * cfg.pcpSize;
  if (!Number.isSafeInteger(primaryWorld) || primaryWorld > MAX_WORKBENCH_ROLE_WORLD_SIZE) {
    return `单实例并行规模 TP(${cfg.tpSize})×PP(${cfg.ppSize})×DP(${cfg.dpSize})×PCP(${cfg.pcpSize})=${primaryWorld} 超过工作台上限 ${MAX_WORKBENCH_ROLE_WORLD_SIZE} Rank。`;
  }
  const dTp = cfg.decodeTpSize ?? cfg.tpSize;
  const dPp = cfg.decodePpSize ?? cfg.ppSize;
  const dDp = cfg.decodeDpSize ?? cfg.dpSize;
  const dPcp = cfg.decodePcpSize ?? cfg.pcpSize;
  const decodeWorld = dTp * dPp * dDp * dPcp;
  if (!Number.isSafeInteger(decodeWorld) || decodeWorld > MAX_WORKBENCH_ROLE_WORLD_SIZE) {
    return `Decode 池单实例并行规模 TP(${dTp})×PP(${dPp})×DP(${dDp})×PCP(${dPcp})=${decodeWorld} 超过工作台上限 ${MAX_WORKBENCH_ROLE_WORLD_SIZE} Rank。`;
  }
  const totalBindings =
    cfg.topology === "pd"
      ? primaryWorld * cfg.prefillInstances + decodeWorld * cfg.decodeInstances
      : primaryWorld * cfg.instanceCount;
  if (!Number.isSafeInteger(totalBindings) || totalBindings > MAX_WORKBENCH_AGGREGATE_RANK_BINDINGS) {
    return `总 Rank 绑定规模（${totalBindings}）超过工作台安全上限 ${MAX_WORKBENCH_AGGREGATE_RANK_BINDINGS}。`;
  }
  return null;
}

/**
 * Resolve implicit model/script/default placement dimensions and check P1-1 aggregate rank bounds
 * BEFORE allocating any rank memory arrays (safe to call from URL preflight, React memos, and workers).
 */
export function checkWorkbenchDeploymentBounds(input?: WorkbenchDeploymentInput): string | null {
  try {
    const model = resolveWorkbenchModel(input?.model);
    const rawScript =
      input?.scriptText !== undefined
        ? input.scriptText
        : model.isChallengePreset
          ? GLM52_BASELINE_SCRIPT
          : "";
    const scriptAudit = rawScript && rawScript.trim().length > 0 ? parseWorkbenchScript(rawScript) : null;
    const sc = scriptAudit?.extractedOverrides ?? {};
    const ov = input?.overrides ?? {};
    const cardId: AscendCalcCardId = ov.cardId ?? sc.cardId ?? "a3-die64g";
    const version: RuleVersion =
      ov.version ??
      sc.version ??
      (model.isChallengePreset ||
      scriptAudit ||
      ov.shortRequestFirst?.enabled ||
      sc.shortRequestFirst?.enabled
        ? "v0.30.0"
        : "v0.34.0");
    const cat = getCatalogModel(model.id);
    const fallbackPrecision: WeightPrecision =
      model.quantHint?.suggestedPrecision ?? (cat && cat.backbone > 100e9 ? "w8a8_dynamic" : "bf16");
    const weightPrecision: WeightPrecision = ov.weightPrecision ?? sc.weightPrecision ?? fallbackPrecision;
    const enforceEager = ov.enforceEager ?? sc.enforceEager ?? false;
    const cudagraphMode: CudaGraphMode = enforceEager
      ? "NONE"
      : (ov.cudagraphMode ?? sc.cudagraphMode ?? "PIECEWISE");
    const gpuMemoryUtilization = ov.gpuMemoryUtilization ?? sc.gpuMemoryUtilization ?? 0.9;
    const maxModelLen = ov.maxModelLen ?? sc.maxModelLen ?? Math.min(16384, model.spec.maxPosition);
    const maxNumBatchedTokens = ov.maxNumBatchedTokens ?? sc.maxNumBatchedTokens ?? 8192;
    const maxNumSeqs = ov.maxNumSeqs ?? sc.maxNumSeqs ?? 64;
    const autoPlacement =
      ov.tpSize === undefined && sc.tpSize === undefined
        ? chooseDefaultPlacement(
            model,
            cardId,
            version,
            weightPrecision,
            maxModelLen,
            maxNumBatchedTokens,
            maxNumSeqs,
            gpuMemoryUtilization,
            cudagraphMode,
          )
        : null;
    return checkResolvedDeploymentDimensions({
      topology: ov.topology ?? sc.topology ?? "mixed",
      tpSize: ov.tpSize ?? sc.tpSize ?? autoPlacement!.tpSize,
      dpSize: ov.dpSize ?? sc.dpSize ?? autoPlacement?.dpSize ?? 1,
      ppSize: ov.ppSize ?? sc.ppSize ?? 1,
      pcpSize: ov.pcpSize ?? sc.pcpSize ?? 1,
      decodeTpSize: ov.decodeTpSize ?? sc.decodeTpSize,
      decodeDpSize: ov.decodeDpSize ?? sc.decodeDpSize,
      decodePpSize: ov.decodePpSize ?? sc.decodePpSize,
      decodePcpSize: ov.decodePcpSize ?? sc.decodePcpSize,
      instanceCount: ov.instanceCount ?? sc.instanceCount ?? 1,
      prefillInstances: ov.prefillInstances ?? sc.prefillInstances ?? 1,
      decodeInstances: ov.decodeInstances ?? sc.decodeInstances ?? 1,
    });
  } catch (err) {
    return err instanceof Error ? err.message : "部署配置校验失败。";
  }
}

export function evaluateWorkbenchDeployment(input?: WorkbenchDeploymentInput): WorkbenchDeploymentReport {
  const model = resolveWorkbenchModel(input?.model);
  const rawScript =
    input?.scriptText !== undefined ? input.scriptText : model.isChallengePreset ? GLM52_BASELINE_SCRIPT : "";
  const scriptAudit = rawScript && rawScript.trim().length > 0 ? parseWorkbenchScript(rawScript) : null;
  const jobs = input?.jobs && input.jobs.length > 0 ? input.jobs : GLM52_SYNTHETIC_JOBS;

  const sc = scriptAudit?.extractedOverrides ?? {};
  const ov = input?.overrides ?? {};
  const cardId: AscendCalcCardId = ov.cardId ?? sc.cardId ?? "a3-die64g";
  const version: RuleVersion =
    ov.version ??
    sc.version ??
    (model.isChallengePreset || scriptAudit || ov.shortRequestFirst?.enabled || sc.shortRequestFirst?.enabled
      ? "v0.30.0"
      : "v0.34.0");
  const cat = getCatalogModel(model.id);
  const fallbackPrecision: WeightPrecision =
    model.quantHint?.suggestedPrecision ?? (cat && cat.backbone > 100e9 ? "w8a8_dynamic" : "bf16");
  const weightPrecision: WeightPrecision = ov.weightPrecision ?? sc.weightPrecision ?? fallbackPrecision;

  const enforceEager = ov.enforceEager ?? sc.enforceEager ?? false;
  const cudagraphMode: CudaGraphMode = enforceEager
    ? "NONE"
    : (ov.cudagraphMode ?? sc.cudagraphMode ?? "PIECEWISE");
  const gpuMemoryUtilization = ov.gpuMemoryUtilization ?? sc.gpuMemoryUtilization ?? 0.9;
  const maxModelLen = ov.maxModelLen ?? sc.maxModelLen ?? Math.min(16384, model.spec.maxPosition);
  const maxNumBatchedTokens = ov.maxNumBatchedTokens ?? sc.maxNumBatchedTokens ?? 8192;
  const maxNumSeqs = ov.maxNumSeqs ?? sc.maxNumSeqs ?? 64;

  const autoPlacement =
    ov.tpSize === undefined && sc.tpSize === undefined
      ? chooseDefaultPlacement(
          model,
          cardId,
          version,
          weightPrecision,
          maxModelLen,
          maxNumBatchedTokens,
          maxNumSeqs,
          gpuMemoryUtilization,
          cudagraphMode,
        )
      : null;

  const tpSize = ov.tpSize ?? sc.tpSize ?? autoPlacement!.tpSize;
  const dpSize = ov.dpSize ?? sc.dpSize ?? autoPlacement?.dpSize ?? 1;
  const ppSize = ov.ppSize ?? sc.ppSize ?? 1;
  const pcpSize = ov.pcpSize ?? sc.pcpSize ?? 1;
  const dcpSize = ov.dcpSize ?? sc.dcpSize ?? 1;
  const rawEnableEp =
    ov.enableEp ??
    sc.enableEp ??
    (scriptAudit ? false : (autoPlacement?.enableEp ?? (model.isMoe && tpSize * dpSize > 1)));
  const enableEp = model.isMoe ? rawEnableEp : false;
  const kvCacheDtype: KvCacheDtype = ov.kvCacheDtype ?? sc.kvCacheDtype ?? "auto";
  const weightNzMode: 0 | 1 | 2 = ov.weightNzMode ?? sc.weightNzMode ?? 1;
  const topology: "mixed" | "pd" = ov.topology ?? sc.topology ?? "mixed";
  const instanceCount = Math.max(1, ov.instanceCount ?? sc.instanceCount ?? 1);
  const prefillInstances = Math.max(1, ov.prefillInstances ?? sc.prefillInstances ?? 1);
  const decodeInstances = Math.max(1, ov.decodeInstances ?? sc.decodeInstances ?? 1);
  const payloadGiBps = ov.payloadGiBps ?? sc.payloadGiBps ?? 20;
  const shortRequestFirst = ov.shortRequestFirst ?? sc.shortRequestFirst;

  const effectiveConfig = Object.freeze({
    ...sc,
    ...ov,
    topology,
    version,
    cardId,
    weightPrecision,
    kvCacheDtype,
    tpSize,
    dpSize,
    ppSize,
    pcpSize,
    dcpSize,
    enableEp,
    enforceEager,
    cudagraphMode,
    gpuMemoryUtilization,
    maxModelLen,
    maxNumBatchedTokens,
    maxNumSeqs,
    weightNzMode,
    instanceCount,
    prefillInstances,
    decodeInstances,
    payloadGiBps,
    ...(shortRequestFirst ? { shortRequestFirst } : {}),
  });

  const resolvedBoundsErr = checkResolvedDeploymentDimensions(effectiveConfig);
  if (resolvedBoundsErr) {
    throw new WorkbenchDeploymentBoundsError(resolvedBoundsErr);
  }

  const activeQuantMap =
    model.quantPrecisionMap &&
    (!model.quantHint?.suggestedPrecision || model.quantHint.suggestedPrecision === weightPrecision)
      ? model.quantPrecisionMap
      : undefined;

  const decodeEnableEp = model.isMoe && (effectiveConfig.decodeEnableEp ?? enableEp);
  const resolvedNumRedundantExperts =
    effectiveConfig.numRedundantExperts ?? effectiveConfig.eplbRedundantExperts;
  const resolvedDynamicEplb = effectiveConfig.dynamicEplb;
  const resolvedEnableEplb = Boolean(effectiveConfig.enableEplb || resolvedDynamicEplb);
  const resolvedSpecConfig = effectiveConfig.speculativeConfig;
  const resolvedNumSpecTokens =
    effectiveConfig.numSpecTokens ??
    (typeof resolvedSpecConfig?.num_speculative_tokens === "number" &&
    Number.isFinite(resolvedSpecConfig.num_speculative_tokens)
      ? Math.max(0, Math.trunc(resolvedSpecConfig.num_speculative_tokens))
      : undefined);

  const buildPoolInput = (
    poolInstances: number,
    poolBatch: number,
    poolSeqs: number,
    poolMem: number,
    poolMaxLen: number,
    decode = false,
  ) => ({
    cardId,
    instanceCount: poolInstances,
    weightPrecision,
    ...(effectiveConfig.activationDtype ? { activationDtype: effectiveConfig.activationDtype } : {}),
    kvCacheDtype,
    weightNzMode,
    ...(effectiveConfig.enableMlapo !== undefined ? { enableMlapo: effectiveConfig.enableMlapo } : {}),
    tpSize: decode ? (effectiveConfig.decodeTpSize ?? tpSize) : tpSize,
    ppSize: decode ? (effectiveConfig.decodePpSize ?? ppSize) : ppSize,
    dpSize: decode ? (effectiveConfig.decodeDpSize ?? dpSize) : dpSize,
    ...(decode && effectiveConfig.decodeDpLocalSize !== undefined
      ? { dpLocalSize: effectiveConfig.decodeDpLocalSize }
      : effectiveConfig.dpLocalSize !== undefined
        ? { dpLocalSize: effectiveConfig.dpLocalSize }
        : {}),
    pcpSize: decode ? (effectiveConfig.decodePcpSize ?? pcpSize) : pcpSize,
    dcpSize: decode ? (effectiveConfig.decodeDcpSize ?? dcpSize) : dcpSize,
    enableEp: decode ? decodeEnableEp : enableEp,
    ...((decode ? decodeEnableEp : enableEp) && effectiveConfig.enableSharedExpertDp
      ? { enableSharedExpertDp: true }
      : {}),
    ...((decode ? decodeEnableEp : enableEp) && resolvedEnableEplb
      ? {
          enableEplb: true,
          ...(resolvedDynamicEplb ? { dynamicEplb: true } : {}),
          numRedundantExperts: resolvedNumRedundantExperts ?? 0,
        }
      : {}),
    gpuMemoryUtilization: poolMem,
    maxModelLen: poolMaxLen,
    ...(effectiveConfig.allowLongMaxModelLen ? { allowLongMaxModelLen: true } : {}),
    maxNumBatchedTokens: poolBatch,
    maxNumSeqs: poolSeqs,
    cudagraphMode,
    enforceEager: cudagraphMode === "NONE",
    ...(effectiveConfig.maxCudagraphCaptureSize
      ? { maxCudagraphCaptureSize: effectiveConfig.maxCudagraphCaptureSize }
      : {}),
    ...(effectiveConfig.useV2ModelRunner !== undefined
      ? { useV2ModelRunner: effectiveConfig.useV2ModelRunner }
      : {}),
    ...(effectiveConfig.hcclBuffsizeMiB ? { hcclBuffsizeMiB: effectiveConfig.hcclBuffsizeMiB } : {}),
    ...(effectiveConfig.blockSize
      ? { blockSize: effectiveConfig.blockSize, userSpecifiedBlockSize: true }
      : {}),
    ...(resolvedNumSpecTokens !== undefined ? { numSpecTokens: resolvedNumSpecTokens } : {}),
    ...(resolvedSpecConfig ? { speculativeConfig: resolvedSpecConfig } : {}),
    visibleDevices: decode
      ? (effectiveConfig.decodeVisibleDevices ?? effectiveConfig.visibleDevices)
      : effectiveConfig.visibleDevices,
  });

  let primaryPlan: DeployPlanReport;
  let decodePlan: DeployPlanReport | null = null;
  let pdPlan: PdDeployPlanReport | null = null;

  if (topology === "pd") {
    const prefillPool = buildPoolInput(
      prefillInstances,
      maxNumBatchedTokens,
      maxNumSeqs,
      gpuMemoryUtilization,
      maxModelLen,
    );
    const decodePool = buildPoolInput(
      decodeInstances,
      effectiveConfig.decodeMaxNumBatchedTokens ?? maxNumBatchedTokens,
      effectiveConfig.decodeMaxNumSeqs ?? maxNumSeqs,
      effectiveConfig.decodeGpuMemoryUtilization ?? gpuMemoryUtilization,
      effectiveConfig.decodeMaxModelLen ?? maxModelLen,
      true,
    );
    pdPlan = evaluatePdDeployPlan({
      model: model.source,
      version,
      connector: effectiveConfig.kvConnector ?? "MooncakeConnectorV1",
      prefill: prefillPool,
      decode: decodePool,
      ...(activeQuantMap ? { quantPrecisionMap: activeQuantMap } : {}),
    });
    primaryPlan = pdPlan.prefillPlan;
    decodePlan = pdPlan.decodePlan;
  } else {
    const singleInput: DeployPlanInput = {
      ...buildPoolInput(instanceCount, maxNumBatchedTokens, maxNumSeqs, gpuMemoryUtilization, maxModelLen),
      model: model.spec,
      version,
      cliModelName: scriptAudit?.rawModelArg ?? model.displayName,
      isCustomConfigJson: model.source.tier !== "preset",
      ...(activeQuantMap ? { quantPrecisionMap: activeQuantMap } : {}),
    };
    primaryPlan = evaluateDeployPlan(singleInput);
  }

  const q2 = primaryPlan.fourQuestions.q2Capacity;
  const perNode = primaryPlan.placement.perNode;
  const diesPerCard = primaryPlan.card.diesPerPhysicalCard;
  const ranksPerInstance = q2.currentTotalCards;
  const ranks = buildPlanRankMemories(primaryPlan, buildMemoryCells64);
  const decodeRanks = decodePlan ? buildPlanRankMemories(decodePlan, buildMemoryCells64) : null;
  const pdBoundaryChecks: readonly PdBoundaryCheck[] = pdPlan
    ? buildPdBoundaryChecks(pdPlan, jobs)
    : Object.freeze([]);

  const bottleneckRank = ranks.find((r) => r.isBottleneckStage) ?? ranks[0];
  const stageSlice =
    (bottleneckRank ? q2.ppStageSlices?.[bottleneckRank.pp] : undefined) ?? q2.ppStageSlices?.[0];
  const blocksForTokens = (tokens: number): number =>
    stageSlice ? blocksAtLength(stageSlice.layout, tokens) : Math.ceil(tokens / q2.effectiveBlockSize);

  const longestJobTokens = jobs.reduce((mx, j) => Math.max(mx, j.input + j.output), 0);
  const longestResidentTokens = jobs.reduce((mx, j) => Math.max(mx, j.input + j.output - 1), 0);
  const blocksNeededForLongestJob = longestResidentTokens > 0 ? blocksForTokens(longestResidentTokens) : 0;

  const visibleInsufficient =
    Boolean(effectiveConfig.visibleDevices) &&
    effectiveConfig.visibleDevices!.length < Math.min(perNode, tpSize * dpSize * ppSize * pcpSize);
  const decodeQ2 = decodePlan?.fourQuestions.q2Capacity;
  const primaryInsufficient = q2.oomStatus === "insufficient_for_single_max_len_seq";
  const decodeInsufficient = decodeQ2?.oomStatus === "insufficient_for_single_max_len_seq";
  const isOverBudgetOom = (status: typeof q2.oomStatus | undefined): boolean =>
    status === "weights_exceed_budget" ||
    status === "weights_plus_activation_exceed_budget" ||
    status === "non_kv_exceeds_budget";
  const primaryOverBudget = isOverBudgetOom(q2.oomStatus);
  const decodeOverBudget = isOverBudgetOom(decodeQ2?.oomStatus);
  const planBlocked =
    primaryPlan.fourQuestions.q1Fit.verdict === "blocked" ||
    decodePlan?.fourQuestions.q1Fit.verdict === "blocked" ||
    pdPlan?.crossPoolChecks.verdict === "blocked";

  const mapSeverity = (s: "error" | "warn"): "error" | "warning" => (s === "error" ? "error" : "warning");
  const findings: { severity: "error" | "warning" | "info"; title: string; message: string }[] = [];
  for (const f of [
    ...primaryPlan.fourQuestions.q1Fit.blockers,
    ...primaryPlan.fourQuestions.q1Fit.warnings,
    ...(decodePlan
      ? [...decodePlan.fourQuestions.q1Fit.blockers, ...decodePlan.fourQuestions.q1Fit.warnings]
      : []),
  ]) {
    if (!findings.some((e) => e.title === f.title)) {
      findings.push({ severity: mapSeverity(f.severity), title: f.title, message: f.message });
    }
  }
  if (pdPlan) {
    for (const f of pdPlan.crossPoolChecks.findings) {
      if (!findings.some((e) => e.title === f.title)) {
        findings.push({ severity: mapSeverity(f.severity), title: f.title, message: f.message });
      }
    }
  }
  if (model.unrecognizedFields.length > 0) {
    findings.push({
      severity: "info",
      title: `模型配置包含未纳入建模的字段（${model.unrecognizedFields.join(", ")}）`,
      message: `config.json 中的 ${model.unrecognizedFields.join(", ")} 不改变权重字节与算子主干形状，已按原样记录并如实披露。`,
    });
  }
  if (scriptAudit && scriptAudit.unmodeledParams.length > 0) {
    findings.push({
      severity: "warning",
      title: `启动脚本存在 ${scriptAudit.unmodeledParams.length} 项未建模参数`,
      message: scriptAudit.warnings.join(" "),
    });
  }

  let blockerKind: WorkbenchDeploymentReport["blockerKind"] = null;
  let blockerHeadline: string | null = null;
  let canBoot = true;
  if (visibleInsufficient) {
    canBoot = false;
    blockerKind = "boot-config";
    blockerHeadline = `无法启动：ASCEND_RT_VISIBLE_DEVICES 仅声明 ${effectiveConfig.visibleDevices!.length} 个逻辑设备，少于并行需求 ${tpSize * dpSize * ppSize * pcpSize} 个。`;
  } else if (primaryPlan.placement.invalid || decodePlan?.placement.invalid) {
    canBoot = false;
    blockerKind = "boot-config";
    blockerHeadline = "无法启动：设备列表存在重复、越界或不足，无法按当前并行配置落卡。";
  } else if (primaryOverBudget || decodeOverBudget) {
    canBoot = false;
    blockerKind = "boot-oom";
    const overflow = Math.max(...(primaryOverBudget ? ranks : (decodeRanks ?? [])).map((r) => r.overflowGiB));
    blockerHeadline = `无法启动：${pdPlan ? (primaryOverBudget ? "P 池" : "D 池") : ""}权重与运行时峰值已超出单 Die 预算（溢出 ${overflow.toFixed(2)} GiB），无法分配 KV 缓存。`;
  } else if (primaryInsufficient || decodeInsufficient) {
    canBoot = false;
    blockerKind = "boot-single-seq-kv";
    const badQ2 = primaryInsufficient ? q2 : decodeQ2!;
    const badMaxLen = primaryInsufficient ? maxModelLen : (effectiveConfig.decodeMaxModelLen ?? maxModelLen);
    const poolTag = pdPlan ? (primaryInsufficient ? "P 池" : "D 池") : "";
    blockerHeadline = `无法启动：${poolTag ? `${poolTag}` : ""}单条 ${badMaxLen.toLocaleString("en-US")} 上下文需 ${badQ2.blocksPerMaxSeq} 个 KV 块，当前每 DP 通道仅剩 ${badQ2.usableBlocksPoint} 块。`;
  } else if (planBlocked) {
    canBoot = false;
    blockerKind = "boot-config";
    const errTitles = findings.filter((f) => f.severity === "error").map((f) => f.title);
    blockerHeadline = `无法启动：${errTitles[0] ?? "部署拓扑或版本兼容约束未通过"}。`;
  }

  const clockIssue = unsupportedClock(primaryPlan) ?? (decodePlan ? unsupportedClock(decodePlan) : undefined);
  const tightBlocked =
    (q2.oomStatus === "tight_budget_oom_risk" || decodeQ2?.oomStatus === "tight_budget_oom_risk") &&
    !effectiveConfig.allowTightBudgetConditional;
  const traceExceedsLen = longestJobTokens > maxModelLen;
  const traceExceedsBlocks =
    blocksNeededForLongestJob > q2.usableBlocksPoint ||
    (decodeQ2 !== undefined && blocksNeededForLongestJob > decodeQ2.usableBlocksPoint);
  const srfInvalid = Boolean(shortRequestFirst?.enabled) && version !== "v0.30.0";

  const invalidPdCheck = pdPlan ? pdBoundaryChecks.find((c) => !c.valid) : undefined;
  let canSimulateLive = canBoot;
  if (canBoot) {
    if (pdPlan && invalidPdCheck) {
      canSimulateLive = false;
      blockerKind = "traffic-exceeds-context";
      blockerHeadline = `无法回放当前流量：${invalidPdCheck.reason ?? "跨池上下文或 KV 块边界未通过校验"}。`;
    } else if (!pdPlan && traceExceedsLen) {
      canSimulateLive = false;
      blockerKind = "traffic-exceeds-context";
      blockerHeadline = `无法回放当前流量：最长请求需 ${longestJobTokens} Token，超过 max-model-len (${maxModelLen})。`;
    } else if (!pdPlan && traceExceedsBlocks) {
      canSimulateLive = false;
      blockerKind = "traffic-exceeds-context";
      blockerHeadline = `无法回放当前流量：最长请求需 ${blocksNeededForLongestJob} 个 KV 块，超过单通道可用 ${q2.usableBlocksPoint} 块。`;
    } else if (tightBlocked) {
      canSimulateLive = false;
      blockerKind = "tight-budget-risk";
      blockerHeadline = "显存余量处于紧预算区间风险带；确认按点估条件进入或上调并行度后再进入推理现场。";
    } else if (srfInvalid) {
      canSimulateLive = false;
      blockerKind = "boot-config";
      blockerHeadline = "短请求优先队列重排仅在 vLLM-Ascend v0.30.0 规则下核对生效。";
    } else if (clockIssue) {
      canSimulateLive = false;
      blockerKind = "unsupported-clock";
      blockerHeadline = `无法进入逐层算子现场：${clockIssue}。`;
    }
  }

  let recommendedAction: WorkbenchRecommendedAction;
  if (canSimulateLive) {
    recommendedAction = Object.freeze({
      kind: "enter-live",
      label: "进入推理现场",
      rationale: `每 DP 通道可用 ${q2.usableBlocksPoint} 个 KV 块（单条满上下文需 ${q2.blocksPerMaxSeq} 块，最长请求需 ${blocksNeededForLongestJob} 块），可启动确定性事件推演。`,
    });
  } else if (primaryInsufficient || decodeInsufficient) {
    const minValid = Math.max(2048, longestJobTokens);
    const candidateLens = [8192, 16384, 32768, 65536, 4096, 2048].filter(
      (len) =>
        len >= minValid && len <= model.spec.maxPosition && blocksForTokens(len) <= q2.usableBlocksPoint,
    );
    const recLen =
      candidateLens[0] ??
      Math.min(model.spec.maxPosition, Math.floor(q2.usableBlocksPoint * q2.effectiveBlockSize));
    if (recLen >= longestJobTokens && blocksForTokens(recLen) <= q2.usableBlocksPoint) {
      recommendedAction = Object.freeze({
        kind: "adjust-max-model-len",
        label: `改按 ${recLen.toLocaleString("en-US")} 上下文试算`,
        rationale: `当前 ${maxModelLen.toLocaleString("en-US")} 上下文需 ${q2.blocksPerMaxSeq} 块 > 可用 ${q2.usableBlocksPoint} 块；流量最长请求仅 ${longestJobTokens} Token（${blocksNeededForLongestJob} 块），下调 --max-model-len 至 ${recLen}（需 ${blocksForTokens(recLen)} 块）即可通过准入校验。`,
        patch: Object.freeze({ maxModelLen: recLen }),
      });
    } else {
      const nextTp = Math.min(16, tpSize * 2);
      recommendedAction = Object.freeze({
        kind: "adjust-parallelism",
        label: `上调 TP 至 ${nextTp} 扩容 KV 池`,
        rationale: `当前单通道仅剩 ${q2.usableBlocksPoint} 块，不足以容纳目标上下文，请增加张量并行分摊常驻权重。`,
        patch: Object.freeze({ tpSize: nextTp }),
      });
    }
  } else if (primaryOverBudget || decodeOverBudget) {
    const nextTp = Math.min(16, tpSize * 2);
    recommendedAction = Object.freeze({
      kind: "adjust-parallelism",
      label: `上调 TP 至 ${nextTp}`,
      rationale: "单 Die 常驻权重与激活峰值超出预算，需提高并行度切分权重。",
      patch: Object.freeze({ tpSize: nextTp }),
    });
  } else {
    recommendedAction = Object.freeze({
      kind: "resolve-blocker",
      label: "修正部署阻断项",
      rationale: blockerHeadline ?? "请先解决当前配置检查中的错误项。",
    });
  }

  const totalNodes = pdPlan ? pdPlan.clusterTotals.totalNodes : primaryPlan.placement.nodes * instanceCount;
  const totalPhysicalCards = pdPlan
    ? pdPlan.clusterTotals.totalPhysicalCards
    : q2.currentPhysicalCards * instanceCount;
  const totalRanks = pdPlan ? pdPlan.clusterTotals.totalRanks : ranksPerInstance * instanceCount;

  const reconciledScriptAudit = scriptAudit
    ? reconcileScriptAuditWithEffectiveConfig(scriptAudit, effectiveConfig, q2.effectiveBlockSize)
    : null;
  const unmodeledScriptParams: readonly string[] = Object.freeze(
    reconciledScriptAudit ? reconciledScriptAudit.unmodeledParams.map((p) => p.name) : [],
  );
  const singleSeqBlockDeficit = Math.max(0, q2.blocksPerMaxSeq - q2.usableBlocksPoint);
  const singleSeqByteDeficit = singleSeqBlockDeficit * q2.kvBytesPerBlock;
  const singleSeqGiBDeficit = singleSeqByteDeficit / GIB;
  const roles = buildRoleDeployments({
    topology,
    primaryPlan,
    primaryRanks: ranks,
    decodePlan,
    decodeRanks,
    pdPlan,
    pdBoundaryChecks,
    effectiveConfig,
    longestMixedTokens: longestJobTokens,
    longestMixedBlocks: blocksNeededForLongestJob,
    srfInvalid,
  });
  const rankBindings = buildRankBindings(roles);

  return Object.freeze({
    model,
    effectiveConfig,
    scriptAudit: reconciledScriptAudit,
    unmodeledScriptParams,
    jobs,
    primaryPlan,
    decodePlan,
    pdPlan,
    hardware: Object.freeze({
      cardId,
      cardName: primaryPlan.card.name,
      hbmGiB: primaryPlan.totalHbmBytes / GIB,
      diesPerCard,
      totalNodes,
      totalPhysicalCards,
      totalRanks,
      ranksPerInstance,
      ranks,
    }),
    kvCapacity: Object.freeze({
      blockSizeTokens: q2.effectiveBlockSize,
      kvBytesPerBlock: q2.kvBytesPerBlock,
      usableBlocksPerDpLane: q2.usableBlocksPoint,
      usableBlocksRange: q2.usableBlocksRange,
      blocksNeededForMaxModelLen: q2.blocksPerMaxSeq,
      singleSeqBlockDeficit,
      singleSeqByteDeficit,
      singleSeqGiBDeficit,
      blocksNeededForLongestJob,
      longestJobTokens,
      fullContextConcurrentSeqs:
        q2.blocksPerMaxSeq > 0 ? Math.floor(q2.usableBlocksPoint / q2.blocksPerMaxSeq) : 0,
    }),
    canBoot,
    canSimulateLive,
    blockerKind,
    blockerHeadline,
    findings: Object.freeze(findings),
    recommendedAction,
    roles,
    rankBindings,
    pdBoundaryChecks,
  });
}

function resolveEffectiveScriptEntryValue(
  entry: ScriptParamAuditEntry,
  cfg: WorkbenchDeploymentReport["effectiveConfig"],
  effectiveBlockSize: number,
): string | number | boolean | undefined {
  if (entry.tier === "unmodeled") return undefined;
  switch (entry.name) {
    case "--tensor-parallel-size":
      return cfg.tpSize;
    case "--data-parallel-size":
      return cfg.dpSize;
    case "--pipeline-parallel-size":
      return cfg.ppSize;
    case "--data-parallel-size-local":
      return cfg.dpLocalSize ?? entry.scriptValue;
    case "--prefill-context-parallel-size":
      return cfg.pcpSize;
    case "--decode-context-parallel-size":
      return cfg.dcpSize;
    case "--enable-expert-parallel":
      return cfg.enableEp;
    case "--max-model-len":
      return cfg.maxModelLen;
    case "--max-num-batched-tokens":
      return cfg.maxNumBatchedTokens;
    case "--max-num-seqs":
      return cfg.maxNumSeqs;
    case "--gpu-memory-utilization":
      return cfg.gpuMemoryUtilization;
    case "--block-size":
      return cfg.blockSize ?? effectiveBlockSize;
    case "--kv-cache-dtype":
      return cfg.kvCacheDtype;
    case "--dtype":
      return cfg.activationDtype ?? entry.scriptValue;
    case "--enforce-eager":
      return cfg.enforceEager ?? false;
    case "--compilation-config.cudagraph_mode":
      return cfg.cudagraphMode;
    case "--compilation-config.max_cudagraph_capture_size":
      return cfg.maxCudagraphCaptureSize ?? entry.scriptValue;
    case "--additional-config.weight_nz_mode":
      return cfg.weightNzMode;
    case "--additional-config.enable_shared_expert_dp":
      return cfg.enableSharedExpertDp ?? false;
    case "--additional-config.enable_mlapo":
      return cfg.enableMlapo ?? false;
    case "--additional-config.scheduler_config.short_request_first_config.enabled":
      return cfg.shortRequestFirst?.enabled ?? false;
    case "--additional-config.scheduler_config.short_request_first_config.threshold":
      return cfg.shortRequestFirst?.thresholdTokens ?? entry.scriptValue;
    case "--additional-config.scheduler_config.short_request_first_config.long_max_wait_ms":
      return cfg.shortRequestFirst?.maxLongWaitMs ?? entry.scriptValue;
    case "--enable-eplb":
      return cfg.enableEplb ?? false;
    case "--eplb-config.num_redundant_experts":
      return cfg.numRedundantExperts ?? cfg.eplbRedundantExperts ?? 0;
    case "--eplb-config.dynamic_eplb":
    case "--dynamic-eplb":
      return cfg.dynamicEplb ?? false;
    case "VLLM_ALLOW_LONG_MAX_MODEL_LEN":
      return cfg.allowLongMaxModelLen ?? entry.scriptValue;
    case "--num-speculative-tokens":
    case "--speculative-config.num_speculative_tokens":
      return cfg.numSpecTokens ?? entry.scriptValue;
    case "--speculative-config.method":
      return typeof cfg.speculativeConfig?.method === "string"
        ? cfg.speculativeConfig.method
        : entry.scriptValue;
    case "HCCL_BUFFSIZE":
      return cfg.hcclBuffsizeMiB ?? entry.scriptValue;
    case "VLLM_USE_V2_MODEL_RUNNER":
      return cfg.useV2ModelRunner ?? entry.scriptValue;
    case "ASCEND_RT_VISIBLE_DEVICES":
      return cfg.visibleDevices ? cfg.visibleDevices.join(",") : entry.scriptValue;
    default:
      return entry.scriptValue;
  }
}

function reconcileScriptAuditWithEffectiveConfig(
  audit: ParsedWorkbenchScript,
  cfg: WorkbenchDeploymentReport["effectiveConfig"],
  effectiveBlockSize: number,
): ParsedWorkbenchScript {
  const entries = audit.entries.map((entry): ScriptParamAuditEntry => {
    if (entry.tier === "unmodeled") {
      return Object.freeze({
        ...entry,
        isOverridden: false,
        overrideSource: "unmodeled" as const,
      });
    }
    const effectiveValue = resolveEffectiveScriptEntryValue(entry, cfg, effectiveBlockSize)!;
    const isOverridden = String(effectiveValue) !== String(entry.scriptValue);
    return Object.freeze({
      ...entry,
      effectiveValue,
      isOverridden,
      overrideSource: isOverridden ? ("experiment-override" as const) : ("script" as const),
    });
  });
  return Object.freeze({
    ...audit,
    entries: Object.freeze(entries),
    modeledParams: Object.freeze(entries.filter((e) => e.tier === "modeled")),
    checkedOnlyParams: Object.freeze(entries.filter((e) => e.tier === "checked-only")),
    unmodeledParams: Object.freeze(entries.filter((e) => e.tier === "unmodeled")),
  });
}

function formatMixedInstanceId(machineIndex: number): string {
  return `A${String(machineIndex + 1).padStart(2, "0")}`;
}

function formatPdInstanceId(pool: "P" | "D", workerIndex: number): string {
  return `${pool}${String(workerIndex + 1).padStart(2, "0")}`;
}

function remapMixedFrameToGlobal(
  frame: MixedStepTraceFrame<StepBill>,
  globalIds: readonly number[],
): MixedStepTraceFrame<StepBill> {
  return {
    ...frame,
    lanes: frame.lanes.map((lane) => ({
      ...lane,
      active: lane.active.map((a) => ({
        ...a,
        id: globalIds[a.id] ?? a.id,
      })),
      evicted: lane.evicted.map((id) => globalIds[id] ?? id),
      preemptions: lane.preemptions.map((p) => ({
        ...p,
        triggerReqId: globalIds[p.triggerReqId] ?? p.triggerReqId,
        evictedReqId: globalIds[p.evictedReqId] ?? p.evictedReqId,
      })),
      waiting: lane.waiting.map((id) => globalIds[id] ?? id),
      ...(lane.allWaitingIds ? { allWaitingIds: lane.allWaitingIds.map((id) => globalIds[id] ?? id) } : {}),
      ...(lane.pinnedHeadId !== undefined
        ? { pinnedHeadId: globalIds[lane.pinnedHeadId] ?? lane.pinnedHeadId }
        : {}),
    })),
  };
}

export interface WorkbenchSimulationOptions {
  /** Global client concurrency limit (closed-loop `C` or open-loop `clientCap`). Omitted preserves legacy `jobs.length`. */
  readonly clientConcurrency?: number;
  /** Optional client slot turnaround delay in ms. */
  readonly clientTurnaroundMs?: number;
  /** Optional execution mode switches (prequeue, reserveFullInput, graphPadding, etc.). */
  readonly execution?: Execution;
}

function runMixedWorkbenchSimulation(
  deployment: WorkbenchDeploymentReport,
  simOptions?: WorkbenchSimulationOptions,
): WorkbenchSimulationRun {
  const jobs = deployment.jobs;
  const instanceCount = deployment.effectiveConfig.instanceCount;
  const conditionalEvidence =
    deployment.primaryPlan.fourQuestions.q2Capacity.oomStatus === "tight_budget_oom_risk" &&
    deployment.effectiveConfig.allowTightBudgetConditional
      ? ("conditional" as const)
      : undefined;
  const limits = limitsFromPlan(deployment.primaryPlan, conditionalEvidence);
  const execution = simOptions?.execution ?? {};
  const explicitConcurrency = simOptions?.clientConcurrency;

  const mixedInstances: {
    readonly instanceId: string;
    readonly machineIndex: number;
    readonly globalReqIds: readonly number[];
    readonly frames: readonly MixedStepTraceFrame<StepBill>[];
  }[] = [];

  const lifecycleByGlobalId = new Array<WorkbenchRequestLifecycle>(jobs.length);
  const mixedEnqueues = new Map<number, { readonly laneIndex: number; readonly enqueueMs: number }>();
  const assumptionsSet = new Set<string>();
  let totalPreemptions = 0;

  if (instanceCount > 1 && explicitConcurrency !== undefined) {
    const framesByMachine: MixedStepTraceFrame<StepBill>[][] = Array.from(
      { length: instanceCount },
      () => [],
    );
    const clock = operatorClock(deployment.primaryPlan, execution);
    const fleetResult = simulateMixedFleet(limits, jobs, clock, {
      instanceCount,
      clientConcurrency: explicitConcurrency,
      ...(simOptions?.clientTurnaroundMs !== undefined
        ? { clientTurnaroundMs: simOptions.clientTurnaroundMs }
        : {}),
      prequeue: !!execution.prequeue,
      reserveFullInput: execution.reserveFullInput !== false,
      ...(deployment.effectiveConfig.shortRequestFirst
        ? { shortRequestFirst: deployment.effectiveConfig.shortRequestFirst }
        : {}),
      onInstanceStepTrace: (m, frame) => {
        framesByMachine[m]!.push(frame);
      },
      onInstanceRequestEnqueued: (_m, ev) => {
        mixedEnqueues.set(
          ev.reqId,
          Object.freeze({
            laneIndex: ev.laneIndex,
            enqueueMs: ev.enqueueMs,
          }),
        );
      },
      onCriticalCost: (_m, cost) => {
        for (const note of cost.assumptions ?? []) assumptionsSet.add(note);
      },
    });
    totalPreemptions = fleetResult.preemptions;

    const writeMap = new Map<number, number[]>();
    const prefillWorkMap = new Map<number, number>();
    const decodeWorkMap = new Map<number, number>();
    for (const reqRes of fleetResult.requests) {
      writeMap.set(reqRes.id, []);
      prefillWorkMap.set(reqRes.id, 0);
      decodeWorkMap.set(reqRes.id, 0);
    }
    for (let m = 0; m < instanceCount; m++) {
      const frames = framesByMachine[m]!;
      for (const f of frames) {
        const dur = f.endMs - f.startMs;
        for (const lane of f.lanes) {
          for (const act of lane.active) {
            if (act.phase === "decode") {
              decodeWorkMap.set(act.id, (decodeWorkMap.get(act.id) ?? 0) + dur);
            } else {
              prefillWorkMap.set(act.id, (prefillWorkMap.get(act.id) ?? 0) + dur);
            }
            if (act.outputOrdinal > 0) {
              writeMap.get(act.id)?.push(f.endMs);
            }
          }
        }
      }
      mixedInstances.push(
        Object.freeze({
          instanceId: formatMixedInstanceId(m),
          machineIndex: m,
          globalReqIds: fleetResult.globalReqIdsByInstance[m]!,
          frames: Object.freeze(frames),
        }),
      );
    }
    for (const reqRes of fleetResult.requests) {
      const gid = reqRes.id;
      const job = jobs[gid]!;
      const m = fleetResult.assignedInstanceByReqId[gid] ?? 0;
      const prefillMs = prefillWorkMap.get(gid) ?? 0;
      const decodeMs = decodeWorkMap.get(gid) ?? 0;
      const waitPrefill = reqRes.startMs - reqRes.arrivalMs;
      const endToEndMs = reqRes.endMs - reqRes.arrivalMs;
      const stalledAfterAdmit = Math.max(0, reqRes.endMs - reqRes.startMs - prefillMs - decodeMs);
      lifecycleByGlobalId[gid] = Object.freeze({
        id: gid,
        label: formatRequestLabel(gid),
        arrivalMs: reqRes.arrivalMs,
        inputTokens: job.input,
        outputTokens: job.output,
        assignedInstanceId: formatMixedInstanceId(m),
        startMs: reqRes.startMs,
        prefillEndMs: reqRes.firstMs,
        firstTokenMs: reqRes.firstMs,
        endMs: reqRes.endMs,
        ttftMs: reqRes.ttftMs,
        tpotMs: reqRes.tpotMs,
        endToEndMs,
        preemptions: reqRes.preemptions,
        writeTimestampsMs: Object.freeze(writeMap.get(gid) ?? []),
        durationsMs: Object.freeze({
          waitPrefill,
          prefill: prefillMs,
          waitTransfer: 0,
          transfer: 0,
          waitDecode: 0,
          decode: decodeMs,
          stalledAfterAdmit,
        }),
      });
    }
  } else
    for (let m = 0; m < instanceCount; m++) {
      const instanceId = formatMixedInstanceId(m);
      const shardJobs: Job[] = [];
      const globalReqIds: number[] = [];
      for (let gid = 0; gid < jobs.length; gid++) {
        if (gid % instanceCount === m) {
          shardJobs.push(jobs[gid]!);
          globalReqIds.push(gid);
        }
      }
      if (shardJobs.length === 0) {
        mixedInstances.push(
          Object.freeze({
            instanceId,
            machineIndex: m,
            globalReqIds: Object.freeze([]),
            frames: Object.freeze([]),
          }),
        );
        continue;
      }

      const frames: MixedStepTraceFrame<StepBill>[] = [];
      const report = replayOperators(
        deployment.primaryPlan,
        limits,
        shardJobs,
        explicitConcurrency ?? shardJobs.length,
        execution,
        undefined,
        {
          onStepTrace: (f) => frames.push(remapMixedFrameToGlobal(f, globalReqIds)),
          onRequestEnqueued: (ev: MixedEnqueueEvent) => {
            const gid = globalReqIds[ev.reqId] ?? ev.reqId;
            mixedEnqueues.set(
              gid,
              Object.freeze({
                laneIndex: ev.laneIndex,
                enqueueMs: ev.enqueueMs,
              }),
            );
          },
          ...(deployment.effectiveConfig.shortRequestFirst
            ? { shortRequestFirst: deployment.effectiveConfig.shortRequestFirst }
            : {}),
        },
      );
      for (const a of report.assumptions) assumptionsSet.add(a);
      for (const a of report.planAssumptions) assumptionsSet.add(a);
      totalPreemptions += report.preemptions;

      const writeMap = new Map<number, number[]>();
      const prefillWorkMap = new Map<number, number>();
      const decodeWorkMap = new Map<number, number>();
      const firstMsByGid = new Map<number, number>();
      for (const reqRes of report.requests) {
        const gid = globalReqIds[reqRes.id]!;
        firstMsByGid.set(gid, reqRes.firstMs);
        writeMap.set(gid, []);
        prefillWorkMap.set(gid, 0);
        decodeWorkMap.set(gid, 0);
      }

      for (const f of frames) {
        const dur = f.endMs - f.startMs;
        for (const lane of f.lanes) {
          for (const act of lane.active) {
            const firstMs = firstMsByGid.get(act.id);
            if (firstMs === undefined) continue;
            if (act.phase === "decode") {
              decodeWorkMap.set(act.id, (decodeWorkMap.get(act.id) ?? 0) + dur);
            } else {
              prefillWorkMap.set(act.id, (prefillWorkMap.get(act.id) ?? 0) + dur);
            }
            if (act.outputOrdinal > 0) {
              writeMap.get(act.id)!.push(f.endMs);
            }
          }
        }
      }

      for (const reqRes of report.requests) {
        const gid = globalReqIds[reqRes.id]!;
        const job = jobs[gid]!;
        const writes = writeMap.get(gid) ?? [];
        const prefillMs = prefillWorkMap.get(gid) ?? 0;
        const decodeMs = decodeWorkMap.get(gid) ?? 0;
        const waitPrefill = reqRes.startMs - reqRes.arrivalMs;
        const endToEndMs = reqRes.endMs - reqRes.arrivalMs;
        const stalledAfterAdmit = Math.max(0, reqRes.endMs - reqRes.startMs - prefillMs - decodeMs);
        lifecycleByGlobalId[gid] = Object.freeze({
          id: gid,
          label: formatRequestLabel(gid),
          arrivalMs: reqRes.arrivalMs,
          inputTokens: job.input,
          outputTokens: job.output,
          assignedInstanceId: instanceId,
          startMs: reqRes.startMs,
          prefillEndMs: reqRes.firstMs,
          firstTokenMs: reqRes.firstMs,
          endMs: reqRes.endMs,
          ttftMs: reqRes.ttftMs,
          tpotMs: reqRes.tpotMs,
          endToEndMs,
          preemptions: reqRes.preemptions,
          writeTimestampsMs: Object.freeze(writes),
          durationsMs: Object.freeze({
            waitPrefill,
            prefill: prefillMs,
            waitTransfer: 0,
            transfer: 0,
            waitDecode: 0,
            decode: decodeMs,
            stalledAfterAdmit,
          }),
        });
      }

      mixedInstances.push(
        Object.freeze({
          instanceId,
          machineIndex: m,
          globalReqIds: Object.freeze(globalReqIds),
          frames: Object.freeze(frames),
        }),
      );
    }

  const requests = Object.freeze(lifecycleByGlobalId);
  const minArrival = requests.reduce((mn, r) => Math.min(mn, r.arrivalMs), Infinity);
  const firstArrivalMs = Number.isFinite(minArrival) ? minArrival : 0;
  const maxEnd = requests.reduce((mx, r) => Math.max(mx, r.endMs), 0);
  const playbackEndMs = maxEnd;
  const makespanDurationMs = Math.max(1e-9, playbackEndMs - firstArrivalMs);
  const totalOutputTokens = jobs.reduce((s, j) => s + j.output, 0);
  const throughputTokPerSec = (totalOutputTokens * 1000) / makespanDurationMs;
  const throughputPerCardTokPerSec = throughputTokPerSec / deployment.hardware.totalPhysicalCards;
  const ttftStats = describe(requests.map((r) => r.ttftMs))!;
  const tpotSamples = requests.flatMap((r) => (r.tpotMs === null ? [] : [r.tpotMs]));
  const tpotStats = tpotSamples.length > 0 ? describe(tpotSamples) : null;

  // Compute exact global waiting peak across arrival and step timestamps
  const candidateTimes = new Set<number>();
  for (const r of requests) {
    candidateTimes.add(r.arrivalMs);
    candidateTimes.add(r.startMs);
  }
  for (const inst of mixedInstances) {
    for (const f of inst.frames) {
      candidateTimes.add(f.startMs);
      candidateTimes.add(f.endMs);
    }
  }
  const sortedTimes = [...candidateTimes].sort((a, b) => a - b);
  let peakWaitingCount = 0;
  let peakWaitingClockMs = 0;
  for (const t of sortedTimes) {
    let waitingNow = 0;
    for (const inst of mixedInstances) {
      // Find active frame covering t (startMs <= t < endMs)
      const activeFrame = inst.frames.find((f) => f.startMs <= t && t < f.endMs);
      if (activeFrame) {
        for (const lane of activeFrame.lanes) waitingNow += lane.waiting.length;
        for (const gid of inst.globalReqIds) {
          const r = requests[gid]!;
          if (r.arrivalMs > activeFrame.startMs && r.arrivalMs <= t && r.startMs > t) {
            waitingNow++;
          }
        }
      } else {
        for (const gid of inst.globalReqIds) {
          const r = requests[gid]!;
          if (r.arrivalMs <= t && t < r.startMs) waitingNow++;
        }
      }
    }
    if (waitingNow > peakWaitingCount) {
      peakWaitingCount = waitingNow;
      peakWaitingClockMs = t;
    }
  }

  const eventPins: WorkbenchTimelineEventPin[] = [];
  let firstKvPin: WorkbenchTimelineEventPin | null = null;
  let firstPreemptPin: WorkbenchTimelineEventPin | null = null;
  let firstRebuildPin: WorkbenchTimelineEventPin | null = null;

  for (const inst of mixedInstances) {
    for (const f of inst.frames) {
      for (const lane of f.lanes) {
        if (!firstKvPin && lane.blockReason === "kv" && lane.waiting.length > 0) {
          const reqId = lane.waiting[0]!;
          firstKvPin = Object.freeze({
            id: "first-kv-wait",
            kind: "first-kv-wait",
            clockMs: f.startMs,
            label: "首次等 KV",
            detail: `${inst.instanceId} 队首 ${formatRequestLabel(reqId)} 因剩余 KV 块不足暂缓入批`,
            relatedReqId: reqId,
            relatedInstanceId: inst.instanceId,
          });
        }
        if (!firstPreemptPin && lane.preemptions.length > 0 && lane.evicted.length > 0) {
          const reqId = lane.evicted[0]!;
          firstPreemptPin = Object.freeze({
            id: "first-preempt",
            kind: "first-preempt",
            clockMs: f.startMs,
            label: "首次抢占",
            detail: `${inst.instanceId} KV 块触顶，驱逐在算序列 ${formatRequestLabel(reqId)}`,
            relatedReqId: reqId,
            relatedInstanceId: inst.instanceId,
          });
        }
        if (!firstRebuildPin) {
          const reb = lane.active.find((a) => a.phase === "rebuild");
          if (reb) {
            firstRebuildPin = Object.freeze({
              id: "first-rebuild",
              kind: "first-rebuild",
              clockMs: f.startMs,
              label: "首次重算恢复",
              detail: `${inst.instanceId} 被抢占请求 ${formatRequestLabel(reb.id)} 重新入批恢复前缀`,
              relatedReqId: reb.id,
              relatedInstanceId: inst.instanceId,
            });
          }
        }
      }
    }
  }

  const earliestFirst = requests.reduce(
    (best, r) => (r.firstTokenMs < best.firstTokenMs ? r : best),
    requests[0]!,
  );
  eventPins.push(
    Object.freeze({
      id: "first-token-out",
      kind: "first-token-out",
      clockMs: earliestFirst.firstTokenMs,
      label: "首字产出",
      detail: `${earliestFirst.label} 产出整批首个输出 Token`,
      relatedReqId: earliestFirst.id,
      relatedInstanceId: earliestFirst.assignedInstanceId,
    }),
  );
  if (peakWaitingCount > 0) {
    eventPins.push(
      Object.freeze({
        id: "queue-peak",
        kind: "queue-peak",
        clockMs: peakWaitingClockMs,
        label: "排队峰值",
        detail: `${peakWaitingCount} 条请求同时在队列等待准入`,
      }),
    );
  }
  if (firstKvPin) eventPins.push(firstKvPin);
  if (firstPreemptPin) eventPins.push(firstPreemptPin);
  if (firstRebuildPin) eventPins.push(firstRebuildPin);
  eventPins.push(
    Object.freeze({
      id: "batch-complete",
      kind: "batch-complete",
      clockMs: maxEnd,
      label: "全批收尾",
      detail: `${jobs.length} 条请求全部生成完毕（总输出 ${totalOutputTokens} Token）`,
    }),
  );
  eventPins.sort((a, b) => a.clockMs - b.clockMs);

  const recommendedInitialClockMs =
    peakWaitingCount > 0
      ? peakWaitingClockMs
      : (firstPreemptPin?.clockMs ?? firstKvPin?.clockMs ?? earliestFirst.firstTokenMs);

  return Object.freeze({
    deployment,
    topology: "mixed",
    jobs,
    playbackEndMs,
    makespanDurationMs,
    firstArrivalMs,
    pdPolicyProvenance: null,
    metrics: Object.freeze({
      elapsedMs: playbackEndMs,
      playbackEndMs,
      makespanDurationMs,
      firstArrivalMs,
      ttftP95Ms: ttftStats.p95,
      ttftP50Ms: ttftStats.p50,
      ttftMeanMs: ttftStats.mean,
      tpotP95Ms: tpotStats?.p95 ?? null,
      tpotP50Ms: tpotStats?.p50 ?? null,
      tpotMeanMs: tpotStats?.mean ?? null,
      throughputTokPerSec,
      throughputPerCardTokPerSec,
      totalRequests: jobs.length,
      totalOutputTokens,
      peakWaitingCount,
      preemptions: totalPreemptions,
    }),
    requests,
    eventPins: Object.freeze(eventPins),
    recommendedInitialClockMs,
    exactRecommendedInitialClockMs: recommendedInitialClockMs,
    assumptions: Object.freeze([...assumptionsSet]),
    _internal: Object.freeze({
      mixedInstances: Object.freeze(mixedInstances),
      mixedEnqueues,
      pdWorkers: Object.freeze([]),
      pdReservations: Object.freeze([]),
      pdHolds: Object.freeze([]),
      pdPayloadBytesByReq: Object.freeze([]),
    }),
  });
}

function evaluatePdBlockedLanes(
  pool: "P" | "D",
  lanes: readonly PdAdmissionHoldSpan["lanes"][number][],
  neededBlocks: number,
  reqLabel: string,
  refClockMs: number,
  resolveReleaseMs: (reqId: number) => number | null,
): {
  readonly blockedByInstanceId: string;
  readonly primaryReason: "seq" | "kv" | "state_slots";
  readonly combinedReasonMask: number;
  readonly reasonDetail: string;
  readonly earliestReleaseReqId: number | null;
  readonly expectedReleaseMs: number | null;
  readonly laneDiagnostics: readonly PdBlockedLaneDiagnostic[];
} {
  const lanesPerWorker = new Map<number, number>();
  for (const l of lanes) {
    lanesPerWorker.set(l.workerIndex, (lanesPerWorker.get(l.workerIndex) ?? 0) + 1);
  }

  const diagnostics: PdBlockedLaneDiagnostic[] = [];
  let combinedReasonMask = 0;
  let globalEarliestReqId: number | null = null;
  let globalExpectedReleaseMs: number | null = null;
  let unlockingDiag: PdBlockedLaneDiagnostic | null = null;

  for (const lane of lanes) {
    const instanceId = formatPdInstanceId(pool, lane.workerIndex);
    const multiDpOnWorker = (lanesPerWorker.get(lane.workerIndex) ?? 1) > 1;
    const lanePrefix = multiDpOnWorker ? `${instanceId}·DP${lane.laneIndex}` : instanceId;
    const seqFull = lane.reservedSeqs >= lane.maxSeqs;
    const kvShort = lane.usedBlocks + neededBlocks > lane.totalBlocks;
    const slotsFull = lane.stateSlots !== undefined && lane.reservedSeqs + lane.heldSeqs >= lane.stateSlots;
    const mask = Number(seqFull) + 2 * Number(kvShort) + 4 * Number(slotsFull) || lane.reasonMask;
    combinedReasonMask |= mask;
    const blockingReason: "seq" | "kv" | "state_slots" =
      (mask & 1) !== 0 ? "seq" : (mask & 4) !== 0 ? "state_slots" : (mask & 2) !== 0 ? "kv" : "seq";

    let laneEarliestReqId: number | null = null;
    let laneExpectedReleaseMs: number | null = null;
    for (const occId of lane.occupyingReqIds) {
      const rel = resolveReleaseMs(occId);
      if (
        rel !== null &&
        rel >= refClockMs - 1e-6 &&
        (laneExpectedReleaseMs === null || rel < laneExpectedReleaseMs)
      ) {
        laneExpectedReleaseMs = rel;
        laneEarliestReqId = occId;
      }
    }

    let summary: string;
    if (mask === 0) {
      summary = `${lanePrefix} 准入资源充足（序列 ${lane.reservedSeqs}/${lane.maxSeqs}，KV ${lane.usedBlocks}/${lane.totalBlocks} 块）`;
    } else if ((mask & 1) !== 0 && (mask & 2) !== 0) {
      summary = `${lanePrefix} 并发序列槽位满载（${lane.reservedSeqs}/${lane.maxSeqs}）且剩余 KV 块不足（已用 ${lane.usedBlocks}/${lane.totalBlocks} 块，需 ${neededBlocks} 块）`;
    } else if ((mask & 1) !== 0) {
      summary = `${lanePrefix} 并发序列槽位满载（${lane.reservedSeqs}/${lane.maxSeqs}）`;
    } else if ((mask & 4) !== 0) {
      summary = `${lanePrefix} 线性注意力状态槽已满${lane.stateSlots !== undefined ? `（${lane.reservedSeqs + lane.heldSeqs}/${lane.stateSlots}）` : ""}`;
    } else {
      summary =
        lanes.length === 1
          ? `${lanePrefix} 可用 KV 块不足（已用 ${lane.usedBlocks}/${lane.totalBlocks} 块，拉取 ${reqLabel} 需 ${neededBlocks} 块）`
          : `${lanePrefix} 可用 KV 块不足（已用 ${lane.usedBlocks}/${lane.totalBlocks} 块，需 ${neededBlocks} 块）`;
    }

    const diag: PdBlockedLaneDiagnostic = Object.freeze({
      instanceId,
      workerIndex: lane.workerIndex,
      laneIndex: lane.laneIndex,
      blockingReason,
      reasonMask: mask,
      usedSeqs: lane.reservedSeqs,
      heldSeqs: lane.heldSeqs,
      maxSeqs: lane.maxSeqs,
      usedBlocks: lane.usedBlocks,
      totalBlocks: lane.totalBlocks,
      neededBlocks,
      ...(lane.stateSlots !== undefined ? { stateSlots: lane.stateSlots } : {}),
      occupyingReqIds: Object.freeze([...lane.occupyingReqIds]),
      earliestReleaseReqId: laneEarliestReqId,
      expectedReleaseMs: laneExpectedReleaseMs,
      summary,
    });
    diagnostics.push(diag);

    if (
      mask > 0 &&
      laneExpectedReleaseMs !== null &&
      (globalExpectedReleaseMs === null || laneExpectedReleaseMs < globalExpectedReleaseMs - 1e-9)
    ) {
      globalExpectedReleaseMs = laneExpectedReleaseMs;
      globalEarliestReqId = laneEarliestReqId;
      unlockingDiag = diag;
    }
  }

  const chosenDiag = unlockingDiag ?? diagnostics.find((d) => d.reasonMask > 0) ?? diagnostics[0] ?? null;
  const blockedByInstanceId = chosenDiag?.instanceId ?? formatPdInstanceId(pool, 0);
  const primaryReason = chosenDiag?.blockingReason ?? "seq";
  const reasonDetail =
    diagnostics.length <= 1
      ? (diagnostics[0]?.summary ?? `${blockedByInstanceId} 准入资源已满`)
      : diagnostics.map((d) => d.summary).join("；");

  return {
    blockedByInstanceId,
    primaryReason,
    combinedReasonMask,
    reasonDetail,
    earliestReleaseReqId: globalEarliestReqId,
    expectedReleaseMs: globalExpectedReleaseMs,
    laneDiagnostics: Object.freeze(diagnostics),
  };
}

function sameNumberArray(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function runPdWorkbenchSimulation(
  deployment: WorkbenchDeploymentReport,
  simOptions?: WorkbenchSimulationOptions,
): WorkbenchSimulationRun {
  const pdPlan = deployment.pdPlan;
  if (!pdPlan || !deployment.decodePlan) {
    throw new Error("P/D 分池推演缺少有效的双池部署评估结果");
  }
  const jobs = deployment.jobs;
  const P = deployment.effectiveConfig.prefillInstances;
  const D = deployment.effectiveConfig.decodeInstances;
  const payloadGiBps = deployment.effectiveConfig.payloadGiBps;
  const conditionalEvidence =
    (deployment.primaryPlan.fourQuestions.q2Capacity.oomStatus === "tight_budget_oom_risk" ||
      deployment.decodePlan.fourQuestions.q2Capacity.oomStatus === "tight_budget_oom_risk") &&
    deployment.effectiveConfig.allowTightBudgetConditional
      ? ("conditional" as const)
      : undefined;

  const t = pdPlan.clusterTotals;
  const needsNormalizedPrepare =
    t.totalNodes !==
    t.prefillInstances * pdPlan.prefillPlan.placement.nodes +
      t.decodeInstances * pdPlan.decodePlan.placement.nodes;
  const pdForPrepare: PdDeployPlanReport = needsNormalizedPrepare
    ? { ...pdPlan, clusterTotals: pdClusterTotals(pdPlan.prefillPlan, pdPlan.decodePlan, 1, 1) }
    : pdPlan;

  const pdPayloadBytesByReq = jobs.map((j) => pullBoundary(pdPlan, j.input).payload.loadBytes);
  const pdReservations: PdReservationEvent[] = [];
  const rawWorkerFrames: PdWorkerStepTraceFrame[] = [];
  const mergedHolds: PdAdmissionHoldSpan[] = [];
  const gatewayEvents: PdGatewayDecisionEvent[] = [];
  const pdTransfers: PdTransferRecord[] = [];
  const policy = deployment.effectiveConfig.pdGatewayPolicy;
  const pdGatewayConfig: PdGatewayConfig | null = policy
    ? Object.freeze({
        policy,
        apiReplicas: Math.max(1, Math.floor(deployment.effectiveConfig.pdGatewayApiReplicas ?? 1)),
      })
    : null;

  const prepared = preparePullPlan(pdForPrepare, jobs, {
    clientConcurrency: simOptions?.clientConcurrency ?? jobs.length,
    payloadGiBps,
    ...(conditionalEvidence ? { evidence: conditionalEvidence } : {}),
  });

  const sim = prepared.run(P, D, payloadGiBps, {
    ...(deployment.effectiveConfig.shortRequestFirst
      ? { shortRequestFirst: deployment.effectiveConfig.shortRequestFirst }
      : {}),
    ...(pdGatewayConfig ? { pdGateway: pdGatewayConfig } : {}),
    observer: {
      onReserve: (ev) => pdReservations.push(ev),
      onWorkerStep: (frame) => rawWorkerFrames.push(frame),
      onGatewayDecision: (ev) => gatewayEvents.push(ev),
      onTransferComplete: (rec) => pdTransfers.push(rec),
      onAdmissionHold: (span) => {
        const prev = mergedHolds.at(-1);
        const sameLaneReasons =
          prev !== undefined &&
          prev.lanes.length === span.lanes.length &&
          prev.lanes.every((pl, idx) => pl.reasonMask === span.lanes[idx]?.reasonMask);
        if (
          prev &&
          sameLaneReasons &&
          prev.pool === span.pool &&
          prev.headReqId === span.headReqId &&
          prev.sourcePrefillWorkerIndex === span.sourcePrefillWorkerIndex &&
          Math.abs(prev.endMs - span.startMs) < 1e-6 &&
          sameNumberArray(prev.occupyingReqIds, span.occupyingReqIds) &&
          sameNumberArray(prev.waitingReqIds, span.waitingReqIds)
        ) {
          mergedHolds[mergedHolds.length - 1] = {
            ...prev,
            endMs: span.endMs,
          };
        } else {
          mergedHolds.push(span);
        }
      },
    },
  });

  const pAssignByReq = new Map<number, number>();
  const dAssignByReq = new Map<number, number>();
  for (const rv of pdReservations) {
    if (rv.pool === "P") pAssignByReq.set(rv.reqId, rv.workerIndex);
    else dAssignByReq.set(rv.reqId, rv.workerIndex);
  }

  const pdWorkers: {
    readonly instanceId: string;
    readonly pool: "P" | "D";
    readonly workerIndex: number;
    readonly frames: readonly PdWorkerStepTraceFrame[];
  }[] = [];
  for (let wi = 0; wi < P; wi++) {
    pdWorkers.push(
      Object.freeze({
        instanceId: formatPdInstanceId("P", wi),
        pool: "P" as const,
        workerIndex: wi,
        frames: Object.freeze(rawWorkerFrames.filter((f) => f.pool === "P" && f.workerIndex === wi)),
      }),
    );
  }
  for (let wi = 0; wi < D; wi++) {
    pdWorkers.push(
      Object.freeze({
        instanceId: formatPdInstanceId("D", wi),
        pool: "D" as const,
        workerIndex: wi,
        frames: Object.freeze(rawWorkerFrames.filter((f) => f.pool === "D" && f.workerIndex === wi)),
      }),
    );
  }

  const writeMap = new Map<number, number[]>();
  for (let gid = 0; gid < jobs.length; gid++) writeMap.set(gid, []);
  for (const f of rawWorkerFrames) {
    if (f.pool !== "D") continue;
    for (const lane of f.lanes) {
      for (const s of lane.scheduled) {
        writeMap.get(s.id)?.push(f.endMs);
      }
    }
  }

  const reqById = new Map(sim.requests.map((r) => [r.id, r]));
  const requests: WorkbenchRequestLifecycle[] = sim.requests.map((r) => {
    const pIdx = pAssignByReq.get(r.id) ?? 0;
    const dIdx = dAssignByReq.get(r.id) ?? 0;
    const decodeWorkMs = r.firstStepMs + (r.endMs - r.firstMs);
    const endToEndMs = r.endMs - r.arrivalMs;
    const sumStages =
      r.waitPrefillMs + r.prefillMs + r.waitTransferMs + r.transferMs + r.waitDecodeMs + decodeWorkMs;
    return Object.freeze({
      id: r.id,
      label: formatRequestLabel(r.id),
      arrivalMs: r.arrivalMs,
      inputTokens: jobs[r.id]!.input,
      outputTokens: jobs[r.id]!.output,
      assignedInstanceId: formatPdInstanceId("P", pIdx),
      decodeInstanceId: formatPdInstanceId("D", dIdx),
      startMs: r.startMs,
      prefillEndMs: r.pEndMs,
      networkStartMs: r.networkStartMs,
      networkEndMs: r.networkEndMs,
      decodeStartMs: r.dStartMs,
      firstTokenMs: r.firstMs,
      endMs: r.endMs,
      ttftMs: r.ttftMs,
      tpotMs: r.tpotMs,
      endToEndMs,
      preemptions: 0,
      writeTimestampsMs: Object.freeze(writeMap.get(r.id) ?? []),
      durationsMs: Object.freeze({
        waitPrefill: r.waitPrefillMs,
        prefill: r.prefillMs,
        waitTransfer: r.waitTransferMs,
        transfer: r.transferMs,
        waitDecode: r.waitDecodeMs,
        decode: decodeWorkMs,
        stalledAfterAdmit: Math.max(0, endToEndMs - sumStages),
      }),
    });
  });

  const pdHolds: WorkbenchBoundPdHoldSpan[] = mergedHolds.map((span) => {
    const heldOnInstanceId =
      span.sourcePrefillWorkerIndex !== undefined
        ? formatPdInstanceId("P", span.sourcePrefillWorkerIndex)
        : span.pool === "D"
          ? formatPdInstanceId("P", pAssignByReq.get(span.headReqId) ?? 0)
          : undefined;
    const evalHold = evaluatePdBlockedLanes(
      span.pool,
      span.lanes,
      span.neededBlocks,
      formatRequestLabel(span.headReqId),
      span.startMs,
      (occId) => {
        const occ = reqById.get(occId);
        if (!occ) return null;
        return span.pool === "D" ? occ.endMs : occ.networkEndMs;
      },
    );
    let earliestReleaseReqId = evalHold.earliestReleaseReqId;
    let expectedReleaseMs = evalHold.expectedReleaseMs;
    if (expectedReleaseMs === null) {
      for (const occId of span.occupyingReqIds) {
        const occ = reqById.get(occId);
        if (!occ) continue;
        const rel = span.pool === "D" ? occ.endMs : occ.networkEndMs;
        if (rel >= span.startMs - 1e-6 && (expectedReleaseMs === null || rel < expectedReleaseMs)) {
          expectedReleaseMs = rel;
          earliestReleaseReqId = occId;
        }
      }
    }
    return Object.freeze({
      ...span,
      blockedByInstanceId: evalHold.blockedByInstanceId,
      ...(heldOnInstanceId ? { heldOnInstanceId } : {}),
      earliestReleaseReqId,
      expectedReleaseMs,
      primaryReason: evalHold.primaryReason,
      combinedReasonMask: evalHold.combinedReasonMask,
      reasonDetail: evalHold.reasonDetail,
      laneDiagnostics: evalHold.laneDiagnostics,
    });
  });

  // Group contiguous D-admission hold spans by headReqId + occupyingReqIds to locate first & peak hold midpoints
  interface HoldGroupAcc {
    headReqId: number;
    occupying: readonly number[];
    startMs: number;
    endMs: number;
    blockedByInstanceId: string;
    heldOnInstanceId?: string;
    earliestReleaseReqId: number | null;
    primaryReason: "seq" | "kv" | "state_slots";
    reasonDetail: string;
  }
  const holdGroups: HoldGroupAcc[] = [];
  let curGroup: HoldGroupAcc | null = null;

  for (const h of pdHolds) {
    if (h.pool !== "D") continue;
    const hReason = h.primaryReason;
    if (
      curGroup &&
      curGroup.headReqId === h.headReqId &&
      Math.abs(curGroup.endMs - h.startMs) < 1e-6 &&
      sameNumberArray(curGroup.occupying, h.occupyingReqIds)
    ) {
      curGroup.endMs = h.endMs;
    } else {
      curGroup = {
        headReqId: h.headReqId,
        occupying: h.occupyingReqIds,
        startMs: h.startMs,
        endMs: h.endMs,
        blockedByInstanceId: h.blockedByInstanceId,
        ...(h.heldOnInstanceId ? { heldOnInstanceId: h.heldOnInstanceId } : {}),
        earliestReleaseReqId: h.earliestReleaseReqId,
        primaryReason: hReason,
        reasonDetail: h.reasonDetail,
      };
      holdGroups.push(curGroup);
    }
  }

  const firstHoldGroup =
    holdGroups.find((g) => g.endMs - g.startMs > 50) ??
    holdGroups.find((g) => g.endMs - g.startMs > 1) ??
    null;
  const bestHoldGroup = holdGroups.reduce<HoldGroupAcc | null>(
    (best, g) => (!best || g.endMs - g.startMs > best.endMs - best.startMs ? g : best),
    null,
  );
  const describeHoldResource = (r: "seq" | "kv" | "state_slots"): string =>
    r === "kv" ? "KV 块空间" : r === "state_slots" ? "状态槽" : "序列槽位";

  let peakWaitingCount = 0;
  let peakWaitingClockMs = 0;
  const checkTimes = new Set<number>();
  for (const r of requests) {
    checkTimes.add(r.arrivalMs);
    checkTimes.add(r.startMs);
  }
  for (const tMs of [...checkTimes].sort((a, b) => a - b)) {
    let w = 0;
    for (const r of requests) if (r.arrivalMs <= tMs && tMs < r.startMs) w++;
    if (w > peakWaitingCount) {
      peakWaitingCount = w;
      peakWaitingClockMs = tMs;
    }
  }

  const eventPins: WorkbenchTimelineEventPin[] = [];
  const earliestFirst = requests.reduce(
    (best, r) => (r.firstTokenMs < best.firstTokenMs ? r : best),
    requests[0]!,
  );
  eventPins.push(
    Object.freeze({
      id: "first-token-out",
      kind: "first-token-out",
      clockMs: earliestFirst.firstTokenMs,
      label: "首字产出",
      detail: `${earliestFirst.label} 在 ${earliestFirst.decodeInstanceId ?? "D01"} 产出首个解码 Token`,
      relatedReqId: earliestFirst.id,
      ...(earliestFirst.decodeInstanceId ? { relatedInstanceId: earliestFirst.decodeInstanceId } : {}),
    }),
  );
  if (peakWaitingCount > 0) {
    eventPins.push(
      Object.freeze({
        id: "queue-peak",
        kind: "queue-peak",
        clockMs: peakWaitingClockMs,
        label: "P 池排队峰值",
        detail: `${peakWaitingCount} 条请求等待进入 Prefill 实例`,
      }),
    );
  }

  let pdFirstHoldStartClockMs: number | null = null;
  let pdRecommendedObservationMs: number | null = null;
  if (firstHoldGroup && firstHoldGroup.endMs - firstHoldGroup.startMs > 1) {
    // True start of the first D-admission hold interval (e.g. ~3,054 ms on 2P1D)
    pdFirstHoldStartClockMs = Math.min(
      Math.floor(firstHoldGroup.endMs),
      Math.max(Math.ceil(firstHoldGroup.startMs), Math.round(firstHoldGroup.startMs)),
    );
    // Natural midpoint of the first significant D-admission hold window (3,763 ms on 2P1D)
    pdRecommendedObservationMs = Math.round((firstHoldGroup.startMs + firstHoldGroup.endMs) / 2);
    const relLabel =
      firstHoldGroup.earliestReleaseReqId !== null
        ? formatRequestLabel(firstHoldGroup.earliestReleaseReqId)
        : "在算请求";
    const hasEarlierBriefHold = holdGroups[0] !== undefined && holdGroups[0] !== firstHoldGroup;
    eventPins.push(
      Object.freeze({
        id: "pd-first-hold",
        kind: "pd-hold-peak",
        clockMs: pdFirstHoldStartClockMs,
        label: hasEarlierBriefHold ? "首次显著跨池阻塞" : "首次跨池阻塞",
        detail: `${formatRequestLabel(firstHoldGroup.headReqId)} 在 ${firstHoldGroup.heldOnInstanceId ?? "P 池"} 完成预填并开始押块留存（总滞留 ${(firstHoldGroup.endMs - firstHoldGroup.startMs).toFixed(1)} ms），因 ${firstHoldGroup.reasonDetail} 等待准入（最早由 ${relLabel} 释放）`,
        relatedReqId: firstHoldGroup.headReqId,
        relatedInstanceId: firstHoldGroup.blockedByInstanceId,
      }),
    );
  }

  let pdHoldPeakClockMs: number | null = null;
  if (bestHoldGroup && bestHoldGroup.endMs - bestHoldGroup.startMs > 1) {
    pdHoldPeakClockMs = Math.round((bestHoldGroup.startMs + bestHoldGroup.endMs) / 2);
    if (pdFirstHoldStartClockMs === null || Math.abs(pdHoldPeakClockMs - pdFirstHoldStartClockMs) > 50) {
      const relLabel =
        bestHoldGroup.earliestReleaseReqId !== null
          ? formatRequestLabel(bestHoldGroup.earliestReleaseReqId)
          : "在算请求";
      eventPins.push(
        Object.freeze({
          id: "pd-hold-peak",
          kind: "pd-hold-peak",
          clockMs: pdHoldPeakClockMs,
          label: pdFirstHoldStartClockMs !== null ? "跨池阻塞峰值" : "P→D 准入阻塞",
          detail: `${formatRequestLabel(bestHoldGroup.headReqId)} 在 ${bestHoldGroup.heldOnInstanceId ?? "P 池"} 押块留存 ${(bestHoldGroup.endMs - bestHoldGroup.startMs).toFixed(1)} ms，等待 ${bestHoldGroup.blockedByInstanceId} ${describeHoldResource(bestHoldGroup.primaryReason)}（最早由 ${relLabel} 释放）`,
          relatedReqId: bestHoldGroup.headReqId,
          relatedInstanceId: bestHoldGroup.blockedByInstanceId,
        }),
      );
    }
  }
  const playbackEndMs = requests.reduce((mx, r) => Math.max(mx, r.endMs), sim.playbackEndMs);
  const firstArrivalMs = sim.firstArrivalMs;
  const makespanDurationMs = sim.elapsedMs;
  eventPins.push(
    Object.freeze({
      id: "batch-complete",
      kind: "batch-complete",
      clockMs: playbackEndMs,
      label: "全批收尾",
      detail: `${jobs.length} 条请求在 ${P}P${D}D 拓扑下全部完成`,
    }),
  );
  eventPins.sort((a, b) => a.clockMs - b.clockMs);

  const recommendedInitialClockMs =
    pdRecommendedObservationMs ??
    pdHoldPeakClockMs ??
    (peakWaitingCount > 0 ? peakWaitingClockMs : earliestFirst.firstTokenMs);
  const exactRecommendedInitialClockMs =
    firstHoldGroup && firstHoldGroup.endMs - firstHoldGroup.startMs > 1
      ? (firstHoldGroup.startMs + firstHoldGroup.endMs) / 2
      : bestHoldGroup && bestHoldGroup.endMs - bestHoldGroup.startMs > 1
        ? (bestHoldGroup.startMs + bestHoldGroup.endMs) / 2
        : peakWaitingCount > 0
          ? peakWaitingClockMs
          : earliestFirst.firstTokenMs;
  const totalOutputTokens = jobs.reduce((s, j) => s + j.output, 0);
  const gatewayAssumptions = pdGatewayConfig
    ? [
        pdGatewayConfig.policy === "round-robin-proxy"
          ? "P/D 网关采用轮询 Proxy 教学仿真：双独立零基游标（prefillOrdinal / handoffOrdinal）固定目标，实例本地排队，局部阻塞不拖停其他实例。"
          : "采用负载与 KV 水位感知的教学仿真。评分参考仓库收录的 vLLM v0.30.0 DP 路由公式。当前流量未建模共享前缀，前缀亲和不参与决策。Controller 生命周期管理与故障隔离不在本次仿真范围内。",
        "网关模式下每台 D 实例拥有独立串行的跨池拉取链路（带宽按单链路配置值），D 先完成目的接收块预留再发起 RDMA READ，传输完成即时 DONE/ACK 释放 P 源块。",
      ]
    : [];
  const allAssumptions = [
    ...new Set([
      ...prepared.planAssumptions,
      ...sim.prefill.clockAssumptions,
      ...sim.decode.clockAssumptions,
      ...gatewayAssumptions,
    ]),
  ];
  const pdGatewayDecisions: readonly PdGatewayDecision[] = Object.freeze(
    gatewayEvents.map((ev) => {
      const poolTag = ev.pool;
      const candidates: PdGatewayCandidate[] = ev.candidates.map((c) => {
        const instanceId = formatPdInstanceId(poolTag, c.workerIndex);
        return Object.freeze({
          instanceId,
          laneId: `${instanceId}#${c.laneIndex}`,
          laneIndex: c.laneIndex,
          pool: poolTag === "P" ? ("prefill" as const) : ("decode" as const),
          waiting: c.waiting,
          running: c.running,
          held: c.held,
          inflight: c.inflight,
          usedBlocks: c.usedBlocks,
          heldBlocks: c.heldBlocks,
          capacityBlocks: c.capacityBlocks,
          baseScore: c.baseScore,
          kvPenalty: c.kvPenalty,
          score: c.score,
          rrNextRank: c.rrNextRank,
          admissibleNow: c.admissibleNow,
          blockedBy: c.blockedBy,
        });
      });
      const selectedInstanceId = formatPdInstanceId(poolTag, ev.workerIndex);
      return Object.freeze({
        timeMs: ev.timeMs,
        requestId: ev.reqId,
        phase: poolTag === "P" ? ("prefill" as const) : ("decode" as const),
        ordinal: ev.ordinal,
        policy: ev.policy,
        selectedInstanceId,
        selectedLaneId: `${selectedInstanceId}#${ev.laneIndex}`,
        demandBlocks: ev.demandBlocks,
        candidates: Object.freeze(candidates),
      });
    }),
  );

  return Object.freeze({
    deployment,
    topology: "pd",
    jobs,
    playbackEndMs,
    makespanDurationMs,
    firstArrivalMs,
    pdPolicyProvenance: pdGatewayConfig?.policy ?? "legacy-greedy",
    metrics: Object.freeze({
      elapsedMs: playbackEndMs,
      playbackEndMs,
      makespanDurationMs,
      firstArrivalMs,
      ttftP95Ms: sim.ttftMs.p95,
      ttftP50Ms: sim.ttftMs.p50,
      ttftMeanMs: sim.ttftMs.mean,
      tpotP95Ms: sim.tpotMs?.p95 ?? null,
      tpotP50Ms: sim.tpotMs?.p50 ?? null,
      tpotMeanMs: sim.tpotMs?.mean ?? null,
      throughputTokPerSec: sim.outputPerSecond,
      throughputPerCardTokPerSec: sim.outputPerCard,
      totalRequests: jobs.length,
      totalOutputTokens,
      peakWaitingCount,
      preemptions: 0,
      linkBusyFraction: sim.linkBusyFraction,
      dBlockedMs: sim.dBlockedMs,
    }),
    requests: Object.freeze(requests),
    eventPins: Object.freeze(eventPins),
    recommendedInitialClockMs,
    exactRecommendedInitialClockMs,
    assumptions: Object.freeze(allAssumptions),
    _internal: Object.freeze({
      mixedInstances: Object.freeze([]),
      pdWorkers: Object.freeze(pdWorkers),
      pdReservations: Object.freeze(pdReservations),
      pdHolds: Object.freeze(pdHolds),
      pdPayloadBytesByReq: Object.freeze(pdPayloadBytesByReq),
      pdTransfers: Object.freeze(pdTransfers),
      pdGatewayConfig,
      pdGatewayDecisions,
    }),
  });
}

function isDeploymentReport(
  x: WorkbenchDeploymentInput | WorkbenchDeploymentReport | undefined,
): x is WorkbenchDeploymentReport {
  return Boolean(x && typeof x === "object" && "primaryPlan" in x && "effectiveConfig" in x);
}

export function runWorkbenchSimulationSync(
  input?: WorkbenchDeploymentInput | WorkbenchDeploymentReport,
  options?: WorkbenchSimulationOptions,
): WorkbenchSimulationRun {
  if (!isKernelsLoaded()) {
    throw new Error(
      "A3 算子耗时标定表尚未加载，请先调用 await runWorkbenchSimulation(...) 或 await ensureKernelsLoaded()",
    );
  }
  const deployment = isDeploymentReport(input) ? input : evaluateWorkbenchDeployment(input);
  if (!deployment.canSimulateLive) {
    throw new Error(deployment.blockerHeadline ?? "当前配置未通过启动或准入校验，无法进入推理现场");
  }
  return deployment.effectiveConfig.topology === "pd"
    ? runPdWorkbenchSimulation(deployment, options)
    : runMixedWorkbenchSimulation(deployment, options);
}

export async function runWorkbenchSimulation(
  input?: WorkbenchDeploymentInput | WorkbenchDeploymentReport,
  options?: WorkbenchSimulationOptions,
): Promise<WorkbenchSimulationRun> {
  await ensureKernelsLoaded();
  return runWorkbenchSimulationSync(input, options);
}

export interface QueryWorkbenchStageOptions {
  readonly focusedReqId?: number | undefined;
  readonly activeInstanceId?: string | undefined;
}

const compiledClockCache = new WeakMap<StepBill, CompiledStepClock>();

function getCompiledClockCached(plan: DeployPlanReport, bill: StepBill | null): CompiledStepClock | null {
  if (!bill) return null;
  let cached = compiledClockCache.get(bill);
  if (!cached) {
    cached = compileStepLayerClock(bill.charges, plan.spec.numLayers, {
      spec: plan.spec,
      tpSize: plan.inputSummary.tpSize,
      dpSize: plan.inputSummary.dpSize,
      enableEp: plan.inputSummary.enableEp,
      stepDurationMs: bill.ms,
    });
    compiledClockCache.set(bill, cached);
  }
  return cached;
}

function findFrameAtClock<T extends { readonly startMs: number; readonly endMs: number }>(
  frames: readonly T[],
  t: number,
): T | null {
  let lo = 0;
  let hi = frames.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const f = frames[mid]!;
    if (t < f.startMs) {
      hi = mid - 1;
    } else if (t >= f.endMs) {
      lo = mid + 1;
    } else {
      return f;
    }
  }
  return null;
}

function countTimestampsUpTo(timestamps: readonly number[], t: number): number {
  let count = 0;
  for (let i = 0; i < timestamps.length; i++) {
    if (timestamps[i]! <= t + 1e-9) count++;
    else break;
  }
  return count;
}

function describeMixedBottleneck(
  reason: MixedAdmissionBlockReason,
  headId: number | undefined,
  neededTokens: number,
  remTokens: number,
  usedSeqs: number,
  maxSeqs: number,
  usedBlocks: number,
  totalBlocks: number,
  neededBlocks: number,
): string | null {
  if (!reason || headId === undefined) return null;
  const lbl = formatRequestLabel(headId);
  switch (reason) {
    case "tokens":
      return `队首 ${lbl} 需 ${neededTokens} Token，当前步剩余 Token 预算仅 ${remTokens}，因每步批量上限受阻`;
    case "seq":
      return `队首 ${lbl} 因并发序列槽位已满（${usedSeqs}/${maxSeqs}）暂缓入批`;
    case "kv":
      return `队首 ${lbl} 需 ${neededBlocks} 个 KV 块，当前通道已用 ${usedBlocks}/${totalBlocks} 块，剩余块不足`;
    case "evicted":
      return `本步已触发 KV 抢占驱逐，队首 ${lbl} 推迟至下一调度周期重试`;
    case "boundary":
      return `队首 ${lbl} 触及边界保护条件暂缓入批`;
    default:
      return null;
  }
}

function queryMixedStageAt(
  run: WorkbenchSimulationRun,
  t: number,
  focusedReqId: number | null,
  explicitInstanceId?: string,
): WorkbenchStageSnapshot {
  const plan = run.deployment.primaryPlan;
  const q2 = plan.fourQuestions.q2Capacity;
  const slice = q2.ppStageSlices?.[0];
  const blocksForTokens = (toks: number) =>
    slice ? blocksAtLength(slice.layout, toks) : Math.ceil(toks / q2.effectiveBlockSize);

  const instStates = run._internal.mixedInstances.map((inst) => {
    const af = findFrameAtClock(inst.frames, t);
    const critLane = af ? (af.lanes[af.criticalLaneIndex] ?? af.lanes[0]) : undefined;
    const compiled = af ? getCompiledClockCached(plan, critLane?.cost ?? af.criticalCost) : null;
    const located =
      af && compiled ? locateStepOperationAt(compiled, t - af.startMs, af.endMs - af.startMs) : null;
    return { inst, af, compiled, located };
  });

  // Precompute per-request processed prefill tokens and preemption/rebuild history up to t
  const nReqs = run.requests.length;
  const processedPrefillByReq = new Array<number>(nReqs).fill(0);
  const preemptedByReq = new Array<boolean>(nReqs).fill(false);
  const lastEvictedAtMsByReq = new Array<number | null>(nReqs).fill(null);
  const currentlyEvictedWaitingByReq = new Array<boolean>(nReqs).fill(false);
  const currentRebuildStartMsByReq = new Array<number | null>(nReqs).fill(null);
  const rebuiltTokensByReq = new Array<number>(nReqs).fill(0);
  const lastActiveStepEndMsByReq = new Array<number | null>(nReqs).fill(null);

  for (const { inst } of instStates) {
    for (const f of inst.frames) {
      if (f.startMs > t + 1e-9) break;
      for (const lane of f.lanes) {
        for (const evId of lane.evicted) {
          preemptedByReq[evId] = true;
          lastEvictedAtMsByReq[evId] = f.startMs;
          currentlyEvictedWaitingByReq[evId] = true;
          currentRebuildStartMsByReq[evId] = null;
          rebuiltTokensByReq[evId] = 0;
          if (f.startMs < run.requests[evId]!.prefillEndMs - 1e-9) {
            processedPrefillByReq[evId] = 0;
          }
        }
        for (const act of lane.active) {
          currentlyEvictedWaitingByReq[act.id] = false;
          const isActRebuild =
            act.phase === "rebuild" || (Boolean(preemptedByReq[act.id]) && act.phase === "prefill");
          if (isActRebuild) {
            if (currentRebuildStartMsByReq[act.id] === null) {
              currentRebuildStartMsByReq[act.id] = f.startMs;
            }
            rebuiltTokensByReq[act.id] = f.endMs <= t + 1e-9 ? act.prefix + act.tokens : act.prefix;
          } else if (act.phase === "decode") {
            currentRebuildStartMsByReq[act.id] = null;
          }
          if (f.endMs <= t + 1e-9) {
            lastActiveStepEndMsByReq[act.id] = f.endMs;
            if (act.phase === "prefill") {
              processedPrefillByReq[act.id] = Math.min(
                run.requests[act.id]!.inputTokens,
                (processedPrefillByReq[act.id] ?? 0) + act.tokens,
              );
            }
          }
        }
      }
    }
  }

  // Live waiting queue per instance at t (scheduler queue at af.startMs + mid-step arrivals)
  const liveWaitingByInstance = new Map<string, number[]>();
  for (const { inst, af } of instStates) {
    if (af) {
      const baseWait = af.lanes.flatMap((l) => l.waiting);
      const baseSet = new Set(baseWait);
      const activeSet = new Set(af.lanes.flatMap((l) => l.active.map((a) => a.id)));
      const midArrivals: number[] = [];
      for (const gid of inst.globalReqIds) {
        const r = run.requests[gid]!;
        if (
          !baseSet.has(gid) &&
          !activeSet.has(gid) &&
          r.arrivalMs > af.startMs &&
          r.arrivalMs <= t + 1e-9 &&
          r.startMs > t
        ) {
          midArrivals.push(gid);
        }
      }
      liveWaitingByInstance.set(inst.instanceId, [...baseWait, ...midArrivals]);
    } else {
      const wait: number[] = [];
      for (const gid of inst.globalReqIds) {
        const r = run.requests[gid]!;
        if (r.arrivalMs <= t + 1e-9 && t < r.startMs - 1e-9) wait.push(gid);
      }
      liveWaitingByInstance.set(inst.instanceId, wait);
    }
  }

  const reqSnapshots: WorkbenchRequestAtClock[] = [];
  let unarrived = 0,
    waiting = 0,
    prefill = 0,
    rebuild = 0,
    decode = 0,
    stalled = 0,
    completed = 0,
    emittedTokensSoFar = 0;

  for (const r of run.requests) {
    const emitted = countTimestampsUpTo(r.writeTimestampsMs, t);
    emittedTokensSoFar += emitted;
    const processedInput = t >= r.prefillEndMs - 1e-9 ? r.inputTokens : (processedPrefillByReq[r.id] ?? 0);
    const instEntry = instStates.find((x) => x.inst.instanceId === r.assignedInstanceId)!;
    const af = instEntry.af;
    const liveQueue = liveWaitingByInstance.get(r.assignedInstanceId) ?? [];

    let phase: WorkbenchRequestLivePhase;
    let stepTokensAllocated = 0;
    let kvBlocksAllocated = 0;
    let queueRank: number | null = null;
    let waitedMs = 0;
    let evictedWaitMs: number | null = null;
    let isRebuilding = false;
    let rebuildElapsedMs: number | null = null;
    let rebuiltTokens: number | undefined;
    let rebuildTargetTokens: number | undefined;
    let instanceId: string | null = null;
    let blockedReason: string | null = null;
    const totalResidentMs = t < r.arrivalMs - 1e-9 ? 0 : Math.max(0, Math.min(t, r.endMs) - r.arrivalMs);
    const evictedAtMs = lastEvictedAtMsByReq[r.id] ?? null;

    if (t < r.arrivalMs - 1e-9) {
      phase = "unarrived";
      unarrived++;
    } else if (t >= r.endMs - 1e-9) {
      phase = "completed";
      completed++;
    } else {
      let foundActive: {
        tokens: number;
        phase: "prefill" | "decode" | "rebuild";
        blocks: number;
      } | null = null;
      let laneReason: MixedAdmissionBlockReason = "";
      if (af) {
        for (const lane of af.lanes) {
          const act = lane.active.find((a) => a.id === r.id);
          if (act) {
            foundActive = act;
            break;
          }
          if (lane.waiting.includes(r.id)) laneReason = lane.blockReason;
        }
      }
      if (foundActive) {
        const rebuildingNow =
          foundActive.phase === "rebuild" ||
          (Boolean(preemptedByReq[r.id]) && foundActive.phase === "prefill");
        phase = rebuildingNow ? "rebuild" : foundActive.phase;
        isRebuilding = rebuildingNow;
        if (rebuildingNow) {
          const rbStart = currentRebuildStartMsByReq[r.id] ?? af?.startMs ?? t;
          rebuildElapsedMs = Math.max(0, t - rbStart);
          rebuiltTokens = rebuiltTokensByReq[r.id] ?? 0;
          rebuildTargetTokens = r.inputTokens + emitted;
        }
        stepTokensAllocated = foundActive.tokens;
        kvBlocksAllocated = foundActive.blocks;
        instanceId = r.assignedInstanceId;
        if (phase === "prefill") prefill++;
        else if (phase === "rebuild") rebuild++;
        else decode++;
      } else {
        const qIdx = liveQueue.indexOf(r.id);
        const isEvictedWaiting = Boolean(currentlyEvictedWaitingByReq[r.id]) && evictedAtMs !== null;
        if (qIdx >= 0 || t < r.startMs - 1e-9) {
          phase = "waiting";
          waiting++;
          queueRank = qIdx >= 0 ? qIdx + 1 : 1;
          if (isEvictedWaiting) {
            evictedWaitMs = Math.max(0, t - evictedAtMs!);
            waitedMs = evictedWaitMs;
          } else {
            waitedMs = Math.max(0, t - r.arrivalMs);
          }
          instanceId = r.assignedInstanceId;
          blockedReason =
            qIdx === 0 && laneReason ? laneReason : laneReason || (isEvictedWaiting ? "kv" : "tokens");
        } else {
          phase = "stalled";
          stalled++;
          if (isEvictedWaiting) {
            evictedWaitMs = Math.max(0, t - evictedAtMs!);
            waitedMs = evictedWaitMs;
          } else {
            waitedMs = Math.max(0, t - (lastActiveStepEndMsByReq[r.id] ?? r.startMs));
          }
          instanceId = r.assignedInstanceId;
          blockedReason = "kv";
        }
      }
    }

    reqSnapshots.push(
      Object.freeze({
        id: r.id,
        label: r.label,
        phase,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        processedInputTokens: processedInput,
        emittedOutputTokens: emitted,
        stepTokensAllocated,
        kvBlocksAllocated,
        queueRank,
        waitedMs,
        totalResidentMs,
        evictedAtMs,
        evictedWaitMs,
        isRebuilding,
        rebuildElapsedMs,
        ...(rebuiltTokens !== undefined ? { rebuiltTokens } : {}),
        ...(rebuildTargetTokens !== undefined ? { rebuildTargetTokens } : {}),
        instanceId,
        wasPreempted: Boolean(preemptedByReq[r.id]),
        blockedReason,
      }),
    );
  }

  const instances: WorkbenchInstanceAtClock[] = instStates.map(({ inst, af, located }, idx) => {
    const dpCount = Math.max(1, plan.inputSummary.dpSize);
    const dpLanes: WorkbenchDpLaneAtClock[] = Array.from({ length: dpCount }, (_, laneIdx) => {
      const l = af?.lanes.find((ln) => ln.laneIndex === laneIdx);
      return Object.freeze({
        laneIndex: laneIdx,
        busy: Boolean(l && l.scheduledTokens > 0),
        usedSeqs: l ? l.active.length : 0,
        heldSeqs: 0,
        maxSeqs: l?.maxSeqs ?? plan.inputSummary.maxNumSeqs,
        usedBlocks: l?.usedBlocks ?? 0,
        totalBlocks: l?.totalBlocks ?? q2.usableBlocksPoint,
        scheduledTokens: l?.scheduledTokens ?? 0,
        tokenBudget: l?.tokenBudget ?? plan.inputSummary.maxNumBatchedTokens,
      });
    });
    const activeIds = af ? af.lanes.flatMap((l) => l.active.map((a) => a.id)) : [];
    const schedToks = dpLanes.reduce((s, l) => s + l.scheduledTokens, 0);
    const tokBudget = dpLanes.reduce((s, l) => s + l.tokenBudget, 0);
    const usedBlocks = dpLanes.reduce((s, l) => s + l.usedBlocks, 0);
    const totalBlocks = dpLanes.reduce((s, l) => s + l.totalBlocks, 0);
    const maxSeqs = dpLanes.reduce((s, l) => s + l.maxSeqs, 0);
    return Object.freeze({
      instanceId: inst.instanceId,
      role: "mixed" as const,
      index: idx,
      busy: Boolean(af),
      stepIndex: af ? af.stepIndex : null,
      stepStartMs: af ? af.startMs : null,
      stepEndMs: af ? af.endMs : null,
      activeBatchReqIds: Object.freeze(activeIds),
      reservedTransferringReqIds: Object.freeze([]),
      reservedWaitingDecodeReqIds: Object.freeze([]),
      scheduledTokens: schedToks,
      tokenBudget: tokBudget,
      usedSeqs: activeIds.length,
      heldSeqs: 0,
      maxSeqs,
      usedBlocks,
      totalBlocks,
      dpLanes: Object.freeze(dpLanes),
      currentLayerIndex: located?.layer?.layerIndex ?? null,
      currentLayerArch: located?.layer?.archKind ?? null,
      currentOpTitle: located?.operation.title ?? null,
      currentOpDurationMs: located?.operation.durationMs ?? null,
      slotOccupants: Object.freeze(
        activeIds.map((rid) => {
          const endMs = run.requests[rid]!.endMs;
          return Object.freeze({
            reqId: rid,
            label: formatRequestLabel(rid),
            state: "active" as const,
            expectedReleaseMs: endMs,
            remainingMs: Math.max(0, endMs - t),
          });
        }),
      ),
    });
  });

  const targetInstEntry =
    (explicitInstanceId ? instStates.find((x) => x.inst.instanceId === explicitInstanceId) : undefined) ??
    (focusedReqId !== null && run.requests[focusedReqId]
      ? instStates.find((x) => x.inst.instanceId === run.requests[focusedReqId]!.assignedInstanceId)
      : undefined) ??
    instStates[0]!;

  const taf = targetInstEntry.af;
  const targetLane =
    (taf && focusedReqId !== null
      ? taf.lanes.find((l) => l.active.some((a) => a.id === focusedReqId) || l.waiting.includes(focusedReqId))
      : undefined) ?? (taf ? (taf.lanes[taf.criticalLaneIndex] ?? taf.lanes[0]) : undefined);

  const liveQueueOnTarget = liveWaitingByInstance.get(targetInstEntry.inst.instanceId) ?? [];
  const headId = targetLane?.waiting[0] ?? liveQueueOnTarget[0];
  const headReq = headId !== undefined ? run.requests[headId] : undefined;
  const limitTok = targetLane?.tokenBudget ?? plan.inputSummary.maxNumBatchedTokens;
  const usedTok = targetLane?.scheduledTokens ?? 0;
  const remTok = Math.max(0, limitTok - usedTok);
  const headEmitted = headReq ? countTimestampsUpTo(headReq.writeTimestampsMs, t) : 0;
  const headIsEvictedWaiting = headReq ? Boolean(currentlyEvictedWaitingByReq[headReq.id]) : false;
  const headNeededTokens = headReq
    ? headIsEvictedWaiting
      ? Math.max(1, headReq.inputTokens + headEmitted - (rebuiltTokensByReq[headReq.id] ?? 0))
      : Math.max(1, headReq.inputTokens - (processedPrefillByReq[headReq.id] ?? 0))
    : 0;
  const headNeededBlocks = headReq
    ? blocksForTokens(headIsEvictedWaiting ? headReq.inputTokens + headEmitted : headReq.inputTokens)
    : 0;
  const laneReason: MixedAdmissionBlockReason =
    targetLane?.blockReason || (headReq && remTok < headNeededTokens ? "tokens" : "");

  const admission: WorkbenchAdmissionRulersAtClock = Object.freeze({
    instanceId: targetInstEntry.inst.instanceId,
    laneIndex: targetLane?.laneIndex ?? 0,
    stepIndex: taf ? taf.stepIndex : null,
    primaryBottleneck: laneReason !== "" ? laneReason : "none",
    bottleneckSummary: describeMixedBottleneck(
      laneReason,
      headId,
      headNeededTokens,
      remTok,
      targetLane?.active.length ?? 0,
      targetLane?.maxSeqs ?? plan.inputSummary.maxNumSeqs,
      targetLane?.usedBlocks ?? 0,
      targetLane?.totalBlocks ?? q2.usableBlocksPoint,
      headNeededBlocks,
    ),
    tokenRuler: Object.freeze({
      used: usedTok,
      limit: limitTok,
      utilization: limitTok > 0 ? usedTok / limitTok : 0,
      segments: Object.freeze(
        (targetLane?.active ?? []).map((a) =>
          Object.freeze({
            reqId: a.id,
            label: formatRequestLabel(a.id),
            tokens: a.tokens,
            phase: a.phase,
            fractionOfLimit: limitTok > 0 ? a.tokens / limitTok : 0,
          }),
        ),
      ),
      blockedHead:
        headReq !== undefined
          ? Object.freeze({
              reqId: headReq.id,
              label: headReq.label,
              neededTokens: headNeededTokens,
              remainingBudget: remTok,
            })
          : null,
    }),
    seqRuler: Object.freeze({
      used: targetLane?.active.length ?? 0,
      limit: targetLane?.maxSeqs ?? plan.inputSummary.maxNumSeqs,
      held: 0,
      blocked: laneReason === "seq",
    }),
    kvRuler: Object.freeze({
      usedBlocks: targetLane?.usedBlocks ?? 0,
      totalBlocks: targetLane?.totalBlocks ?? q2.usableBlocksPoint,
      headNeededBlocks,
      blocked: laneReason === "kv",
    }),
  });

  const activeBatchIds = taf ? taf.lanes.flatMap((l) => l.active.map((a) => a.id)) : [];
  const inBatch = focusedReqId !== null && activeBatchIds.includes(focusedReqId);
  let nonParticipationNotice: string | null = null;
  if (focusedReqId !== null && !inBatch) {
    const fSnap = reqSnapshots[focusedReqId];
    const batchLabels = activeBatchIds.map(formatRequestLabel).join(", ");
    if (fSnap?.phase === "waiting" && fSnap.wasPreempted) {
      nonParticipationNotice = `${fSnap.label} 因 KV 显存满载于 ${(fSnap.evictedAtMs ?? t).toFixed(1)} ms 被抢占逐出（当次重排已等 ${(fSnap.waitedMs / 1000).toFixed(2)} s，累计驻留 ${(fSnap.totalResidentMs / 1000).toFixed(2)} s），正等待 KV 余量重新入批恢复重算；下方展示的是当前占用 ${targetInstEntry.inst.instanceId} 的在算批次（${batchLabels || "无"}）层与算子状态。`;
    } else if (fSnap?.phase === "waiting") {
      nonParticipationNotice = `${fSnap.label} 当前在 ${targetInstEntry.inst.instanceId} 门外排队（队序 #${fSnap.queueRank ?? 1}，受阻原因：${admission.primaryBottleneck}），尚未进入本步批次；下方展示的是当前占用 ${targetInstEntry.inst.instanceId} 的在算批次（${batchLabels || "无"}）层与算子状态。`;
    } else if (fSnap) {
      nonParticipationNotice = `${fSnap.label} 当前处于 ${fSnap.phase} 状态，未参与 ${targetInstEntry.inst.instanceId} 当前批次（${batchLabels || "空闲"}）的层与算子计算。`;
    }
  }

  const activeComputationCompiled =
    taf && targetLane?.cost ? getCompiledClockCached(plan, targetLane.cost) : targetInstEntry.compiled;
  const activeComputationLocated =
    taf && activeComputationCompiled
      ? locateStepOperationAt(activeComputationCompiled, t - taf.startMs, taf.endMs - taf.startMs)
      : null;

  const activeComputation: WorkbenchActiveComputationAtClock = Object.freeze({
    instanceId: targetInstEntry.inst.instanceId,
    role: "mixed",
    stepIndex: taf ? taf.stepIndex : null,
    stepStartMs: taf ? taf.startMs : null,
    stepEndMs: taf ? taf.endMs : null,
    activeBatchReqIds: Object.freeze(activeBatchIds),
    scheduledTokens: targetLane ? targetLane.scheduledTokens : 0,
    focusedReqId,
    focusedRequestInActiveBatch: inBatch,
    nonParticipationNotice,
    compiledClock: activeComputationCompiled,
    located: activeComputationLocated,
    currentLayer: activeComputationLocated?.layer ?? null,
    currentOperation: activeComputationLocated?.operation ?? null,
  });

  return Object.freeze({
    clockMs: t,
    elapsedMs: run.metrics.elapsedMs,
    population: Object.freeze({
      total: run.requests.length,
      unarrived,
      waiting,
      ingressWaiting: waiting,
      localReserved: 0,
      prefill,
      rebuild,
      waitingTransfer: 0,
      transferring: 0,
      waitingDecode: 0,
      decode,
      stalled,
      completed,
      runningTotal: prefill + rebuild + decode,
      emittedTokensSoFar,
    }),
    requests: Object.freeze(reqSnapshots),
    admission,
    instances: Object.freeze(instances),
    pdLink: null,
    activeComputation,
  });
}

function queryPdStageAt(
  run: WorkbenchSimulationRun,
  t: number,
  focusedReqId: number | null,
  explicitInstanceId?: string,
): WorkbenchStageSnapshot {
  const pPlan = run.deployment.primaryPlan;
  const dPlan = run.deployment.decodePlan!;
  const pQ2 = pPlan.fourQuestions.q2Capacity;
  const dQ2 = dPlan.fourQuestions.q2Capacity;
  const pSlice = pQ2.ppStageSlices?.[0];
  const dSlice = dQ2.ppStageSlices?.[0];
  const pBlocksFor = (toks: number) =>
    pSlice ? blocksAtLength(pSlice.layout, toks) : Math.ceil(toks / pQ2.effectiveBlockSize);
  const dBlocksFor = (toks: number) =>
    dSlice ? blocksAtLength(dSlice.layout, toks) : Math.ceil(toks / dQ2.effectiveBlockSize);

  const v2Ledger = getOrBuildWorkbenchV2Ledger(run);
  const v2Playable = createPlayableSourceFromLedger(v2Ledger);
  const liveResourcesByLane = new Map(
    queryLaneResourcesAt(v2Playable, t).map((snap) => [laneKeyString(snap.lane), snap]),
  );
  const pdReservationByReq = new Map(v2Ledger.pdReservations.map((rv) => [rv.reqId, rv]));

  const workerStates = run._internal.pdWorkers.map((w) => {
    const plan = w.pool === "P" ? pPlan : dPlan;
    const af = findFrameAtClock(w.frames, t);
    const critLane = af ? (af.lanes[af.criticalLaneIndex] ?? af.lanes[0]) : undefined;
    const rawCost = critLane?.cost ?? af?.criticalCost ?? null;
    const bill = rawCost && "charges" in rawCost ? (rawCost as StepBill) : null;
    const compiled = getCompiledClockCached(plan, bill);
    const located =
      af && compiled ? locateStepOperationAt(compiled, t - af.startMs, af.endMs - af.startMs) : null;
    return { w, plan, af, compiled, located };
  });

  const activeHoldD =
    run._internal.pdHolds.find((h) => h.pool === "D" && h.startMs <= t + 1e-9 && t < h.endMs - 1e-9) ?? null;

  const transferringReq =
    run.requests.find(
      (r) =>
        r.networkStartMs !== undefined &&
        r.networkEndMs !== undefined &&
        r.networkStartMs <= t + 1e-9 &&
        t < r.networkEndMs - 1e-9,
    ) ?? null;

  // Global P-pool waiting list at t
  const pWaitingReqs = run.requests
    .filter((r) => r.arrivalMs <= t + 1e-9 && t < r.startMs - 1e-9)
    .sort((a, b) => a.startMs - b.startMs || a.arrivalMs - b.arrivalMs);
  const pWaitingRankMap = new Map<number, number>();
  for (let idx = 0; idx < pWaitingReqs.length; idx++) {
    pWaitingRankMap.set(pWaitingReqs[idx]!.id, idx + 1);
  }

  // Completed P-step processed tokens up to t
  const processedPrefillByReq = new Array<number>(run.requests.length).fill(0);
  for (const { w } of workerStates) {
    if (w.pool !== "P") continue;
    for (const f of w.frames) {
      if (f.endMs > t + 1e-9) break;
      for (const lane of f.lanes) {
        for (const s of lane.scheduled) {
          processedPrefillByReq[s.id] = Math.min(
            run.requests[s.id]!.inputTokens,
            (processedPrefillByReq[s.id] ?? 0) + s.tokens,
          );
        }
      }
    }
  }

  const pLaneByReq = new Map<number, { readonly workerIndex: number; readonly laneIndex: number }>();
  const dLaneByReq = new Map<number, { readonly workerIndex: number; readonly laneIndex: number }>();
  for (const rv of run._internal.pdReservations) {
    if (rv.pool === "D") {
      dLaneByReq.set(rv.reqId, { workerIndex: rv.workerIndex, laneIndex: rv.laneIndex });
    } else {
      pLaneByReq.set(rv.reqId, { workerIndex: rv.workerIndex, laneIndex: rv.laneIndex });
    }
  }

  const reqSnapshots: WorkbenchRequestAtClock[] = [];
  let unarrived = 0,
    waiting = 0,
    ingressWaiting = 0,
    localReserved = 0,
    prefill = 0,
    waitingTransfer = 0,
    transferring = 0,
    waitingDecode = 0,
    decode = 0,
    stalled = 0,
    completed = 0,
    emittedTokensSoFar = 0;

  for (const r of run.requests) {
    const emitted = countTimestampsUpTo(r.writeTimestampsMs, t);
    emittedTokensSoFar += emitted;
    const processedInput = t >= r.prefillEndMs - 1e-9 ? r.inputTokens : (processedPrefillByReq[r.id] ?? 0);
    const totalResidentMs = t < r.arrivalMs - 1e-9 ? 0 : Math.max(0, Math.min(t, r.endMs) - r.arrivalMs);
    const pdRv = pdReservationByReq.get(r.id);

    let phase: WorkbenchRequestLivePhase;
    let stepTokensAllocated = 0;
    let kvBlocksAllocated = 0;
    let sourceKvBlocks: number | undefined;
    let targetReservedKvBlocks: number | undefined;
    let targetInstanceId: string | null | undefined;
    let queueRank: number | null = null;
    let waitedMs = 0;
    let instanceId: string | null = null;
    let blockedReason: string | null = null;

    if (t < r.arrivalMs - 1e-9) {
      phase = "unarrived";
      unarrived++;
    } else if (t >= r.endMs - 1e-9) {
      phase = "completed";
      completed++;
    } else if (t < r.startMs - 1e-9) {
      phase = "waiting";
      waiting++;
      queueRank = pWaitingRankMap.get(r.id) ?? 1;
      waitedMs = Math.max(0, t - r.arrivalMs);
      instanceId = r.assignedInstanceId;
      const isLocalReserved = pdRv !== undefined && t >= pdRv.sourceReserveMs;
      if (isLocalReserved) {
        localReserved++;
        kvBlocksAllocated = pdRv.sourceBlocks;
        blockedReason = "tokens";
      } else {
        ingressWaiting++;
        blockedReason = "p-admission";
      }
    } else if (t < r.prefillEndMs - 1e-9) {
      const pWorker = workerStates.find((ws) => ws.w.instanceId === r.assignedInstanceId);
      const sched = pWorker?.af?.lanes.flatMap((l) => l.scheduled).find((s) => s.id === r.id);
      instanceId = r.assignedInstanceId;
      kvBlocksAllocated = pBlocksFor(r.inputTokens);
      if (sched) {
        phase = "prefill";
        prefill++;
        stepTokensAllocated = sched.tokens;
      } else {
        phase = "stalled";
        stalled++;
      }
    } else if (t < (r.networkStartMs ?? r.prefillEndMs) - 1e-9) {
      phase = "waiting-transfer";
      waitingTransfer++;
      instanceId = r.assignedInstanceId;
      sourceKvBlocks = pBlocksFor(r.inputTokens);
      kvBlocksAllocated = sourceKvBlocks;
      waitedMs = Math.max(0, t - r.prefillEndMs);
      blockedReason = transferringReq ? "link-busy" : (activeHoldD?.primaryReason ?? "seq");
    } else if (t < (r.networkEndMs ?? r.prefillEndMs) - 1e-9) {
      phase = "transferring";
      transferring++;
      instanceId = r.assignedInstanceId;
      sourceKvBlocks = pBlocksFor(r.inputTokens);
      targetReservedKvBlocks = dBlocksFor(r.inputTokens + r.outputTokens - 1);
      targetInstanceId = r.decodeInstanceId ?? "D01";
      // Wire transfer carries the P-pool prefill KV blocks; D-pool reserved blocks are reported separately!
      kvBlocksAllocated = sourceKvBlocks;
    } else if (t < (r.decodeStartMs ?? r.firstTokenMs) - 1e-9) {
      phase = "waiting-decode";
      waitingDecode++;
      instanceId = r.decodeInstanceId ?? null;
      kvBlocksAllocated = dBlocksFor(r.inputTokens + r.outputTokens - 1);
      waitedMs = Math.max(0, t - (r.networkEndMs ?? t));
    } else {
      const dWorker = workerStates.find((ws) => ws.w.instanceId === r.decodeInstanceId);
      const sched = dWorker?.af?.lanes.flatMap((l) => l.scheduled).find((s) => s.id === r.id);
      instanceId = r.decodeInstanceId ?? null;
      kvBlocksAllocated = dBlocksFor(r.inputTokens + r.outputTokens - 1);
      phase = "decode";
      decode++;
      stepTokensAllocated = sched?.tokens ?? 1;
    }

    reqSnapshots.push(
      Object.freeze({
        id: r.id,
        label: r.label,
        phase,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        processedInputTokens: processedInput,
        emittedOutputTokens: emitted,
        stepTokensAllocated,
        kvBlocksAllocated,
        queueRank,
        waitedMs,
        totalResidentMs,
        evictedAtMs: null,
        evictedWaitMs: null,
        isRebuilding: false,
        rebuildElapsedMs: null,
        ...(sourceKvBlocks !== undefined ? { sourceKvBlocks } : {}),
        ...(targetReservedKvBlocks !== undefined ? { targetReservedKvBlocks } : {}),
        ...(targetInstanceId !== undefined ? { targetInstanceId } : {}),
        instanceId,
        wasPreempted: false,
        blockedReason,
      }),
    );
  }

  const heldReqs = run.requests
    .filter(
      (r) => r.prefillEndMs <= t + 1e-9 && r.networkStartMs !== undefined && t < r.networkStartMs - 1e-9,
    )
    .sort((a, b) => (a.networkStartMs ?? 0) - (b.networkStartMs ?? 0) || a.prefillEndMs - b.prefillEndMs);

  const dOccupantsDefault = workerStates
    .filter((ws) => ws.w.pool === "D")
    .flatMap((ws) => ws.af?.lanes.flatMap((l) => l.activeReqIds) ?? []);

  const synthesizedDLanes: PdAdmissionHoldSpan["lanes"][number][] = workerStates
    .filter((ws) => ws.w.pool === "D")
    .flatMap((ws) => {
      const dpCount = Math.max(1, dPlan.inputSummary.dpSize);
      const maxSeqPerLane = Math.min(dPlan.inputSummary.maxNumSeqs, dPlan.inputSummary.maxNumBatchedTokens);
      return Array.from({ length: dpCount }, (_, laneIdx) => {
        const afLane = ws.af?.lanes.find((l) => l.laneIndex === laneIdx);
        const liveSnap = liveResourcesByLane.get(
          laneKeyString({ instanceId: ws.w.instanceId, laneIndex: laneIdx }),
        );
        const liveReqsOnLane = liveSnap
          ? liveSnap.activeSlotLeases.map((l) => run.requests[l.reqId]!)
          : run.requests.filter((r) => {
              if (r.networkStartMs === undefined || r.networkStartMs > t + 1e-9 || r.endMs <= t + 1e-9) {
                return false;
              }
              const loc = dLaneByReq.get(r.id);
              return loc
                ? loc.workerIndex === ws.w.workerIndex && loc.laneIndex === laneIdx
                : r.decodeInstanceId === ws.w.instanceId && laneIdx === 0;
            });
        const liveBlocks = liveReqsOnLane.reduce(
          (s, r) => s + dBlocksFor(r.inputTokens + r.outputTokens - 1),
          0,
        );
        const reservedSeqs = liveSnap
          ? liveSnap.usedSeqs
          : Math.max(afLane?.reservedSeqs ?? 0, liveReqsOnLane.length);
        const usedBlocks = liveSnap ? liveSnap.usedBlocks : Math.max(afLane?.usedBlocks ?? 0, liveBlocks);
        const maxSeqs = liveSnap?.maxSeqs ?? afLane?.maxSeqs ?? maxSeqPerLane;
        const totalBlocks = liveSnap?.totalBlocks ?? afLane?.totalBlocks ?? dQ2.usableBlocksPoint;
        return {
          workerIndex: ws.w.workerIndex,
          laneIndex: laneIdx,
          reservedSeqs,
          heldSeqs: liveSnap?.heldSeqs ?? afLane?.heldSeqs ?? 0,
          maxSeqs,
          usedBlocks,
          totalBlocks,
          ...(afLane?.stateSlots !== undefined ? { stateSlots: afLane.stateSlots } : {}),
          reasonMask: Number(reservedSeqs >= maxSeqs),
          primaryReason: "seq" as const,
          occupyingReqIds: liveReqsOnLane.map((r) => r.id),
          heldReqIds: [],
        };
      });
    });

  const pdLink: WorkbenchPdLinkAtClock = Object.freeze({
    state: transferringReq ? "transferring" : "idle",
    payloadGiBps: run.deployment.effectiveConfig.payloadGiBps,
    activeTransfer: transferringReq
      ? Object.freeze({
          reqId: transferringReq.id,
          label: transferringReq.label,
          fromInstanceId: transferringReq.assignedInstanceId,
          toInstanceId: transferringReq.decodeInstanceId ?? "D01",
          startMs: transferringReq.networkStartMs!,
          endMs: transferringReq.networkEndMs!,
          progress: Math.min(
            1,
            Math.max(
              0,
              (t - transferringReq.networkStartMs!) /
                Math.max(1e-9, transferringReq.networkEndMs! - transferringReq.networkStartMs!),
            ),
          ),
          payloadMiB: (run._internal.pdPayloadBytesByReq[transferringReq.id] ?? 0) / (1024 * 1024),
          sourceBlocks: pBlocksFor(transferringReq.inputTokens),
          targetReservedBlocks: dBlocksFor(transferringReq.inputTokens + transferringReq.outputTokens - 1),
        })
      : null,
    heldQueue: Object.freeze(
      heldReqs.map((hr) => {
        const neededDecodeBlocks = dBlocksFor(hr.inputTokens + hr.outputTokens - 1);
        if (transferringReq) {
          const linkRelMs = transferringReq.networkEndMs ?? null;
          const xferTo = transferringReq.decodeInstanceId ?? "D01";
          return Object.freeze({
            reqId: hr.id,
            label: hr.label,
            heldOnInstanceId: hr.assignedInstanceId,
            heldSinceMs: hr.prefillEndMs,
            waitingMs: Math.max(0, t - hr.prefillEndMs),
            neededDecodeBlocks,
            blockedByInstanceId: xferTo,
            blockingReason: "link-busy" as const,
            reasonMask: 0,
            reasonDetail: `跨池传输链路正由 ${transferringReq.label} 占用（${transferringReq.assignedInstanceId} → ${xferTo}${linkRelMs !== null ? `，预计 ${linkRelMs.toFixed(1)} ms 传完` : ""}）`,
            occupyingReqIds: Object.freeze([transferringReq.id]),
            earliestReleaseReqId: transferringReq.id,
            expectedReleaseMs: linkRelMs,
            remainingHoldMs: linkRelMs !== null ? Math.max(0, linkRelMs - t) : null,
          });
        }

        const lanesForEval =
          activeHoldD && activeHoldD.lanes.length > 0 ? activeHoldD.lanes : synthesizedDLanes;
        const evalHold = evaluatePdBlockedLanes(
          "D",
          lanesForEval,
          neededDecodeBlocks,
          hr.label,
          t,
          (oid) => run.requests[oid]?.endMs ?? null,
        );
        const occIds =
          activeHoldD && activeHoldD.occupyingReqIds.length > 0
            ? activeHoldD.occupyingReqIds
            : dOccupantsDefault;
        let earliestId = evalHold.earliestReleaseReqId ?? activeHoldD?.earliestReleaseReqId ?? null;
        let expectedRel = evalHold.expectedReleaseMs ?? activeHoldD?.expectedReleaseMs ?? null;
        if (expectedRel === null && occIds.length > 0) {
          for (const oid of occIds) {
            const oEnd = run.requests[oid]?.endMs ?? Infinity;
            if (expectedRel === null || oEnd < expectedRel) {
              expectedRel = oEnd;
              earliestId = oid;
            }
          }
        }
        return Object.freeze({
          reqId: hr.id,
          label: hr.label,
          heldOnInstanceId: hr.assignedInstanceId,
          heldSinceMs: hr.prefillEndMs,
          waitingMs: Math.max(0, t - hr.prefillEndMs),
          neededDecodeBlocks,
          blockedByInstanceId: evalHold.blockedByInstanceId,
          blockingReason: evalHold.primaryReason,
          reasonMask: evalHold.combinedReasonMask,
          reasonDetail: evalHold.reasonDetail,
          laneDiagnostics: evalHold.laneDiagnostics,
          occupyingReqIds: Object.freeze([...occIds]),
          earliestReleaseReqId: earliestId,
          expectedReleaseMs: expectedRel,
          remainingHoldMs: expectedRel !== null ? Math.max(0, expectedRel - t) : null,
        });
      }),
    ),
  });

  const instances: WorkbenchInstanceAtClock[] = workerStates.map(({ w, plan, af, located }, idx) => {
    const q2 = plan.fourQuestions.q2Capacity;
    const schedIds = af ? af.lanes.flatMap((l) => l.scheduled.map((s) => s.id)) : [];
    const activeIds = af ? af.lanes.flatMap((l) => l.activeReqIds) : [];
    const activeIdSet = new Set(activeIds);

    const heldOnThisP =
      w.pool === "P"
        ? run.requests.filter(
            (r) =>
              r.assignedInstanceId === w.instanceId &&
              r.prefillEndMs <= t + 1e-9 &&
              (r.networkEndMs ?? r.prefillEndMs) > t + 1e-9,
          )
        : [];
    const dReservedReqs =
      w.pool === "D"
        ? run.requests.filter(
            (r) =>
              r.decodeInstanceId === w.instanceId &&
              r.networkStartMs !== undefined &&
              r.networkStartMs <= t + 1e-9 &&
              r.endMs > t + 1e-9,
          )
        : [];
    const reservedTransferringReqs = dReservedReqs.filter(
      (r) => !activeIdSet.has(r.id) && t < (r.networkEndMs ?? r.prefillEndMs) - 1e-9,
    );
    const reservedWaitingDecodeReqs = dReservedReqs.filter(
      (r) => !activeIdSet.has(r.id) && t >= (r.networkEndMs ?? r.prefillEndMs) - 1e-9,
    );

    const activeOccupants = activeIds
      .map((rid) => {
        const rr = run.requests[rid]!;
        const relMs = w.pool === "D" ? rr.endMs : (rr.networkEndMs ?? rr.prefillEndMs);
        return Object.freeze({
          reqId: rid,
          label: rr.label,
          state: "active" as const,
          expectedReleaseMs: relMs,
          remainingMs: Math.max(0, relMs - t),
        });
      })
      .sort((a, b) => a.expectedReleaseMs - b.expectedReleaseMs);

    const reservedOccupants = [
      ...reservedTransferringReqs.map((rr) =>
        Object.freeze({
          reqId: rr.id,
          label: rr.label,
          state: "reserved-transferring" as const,
          expectedReleaseMs: rr.endMs,
          remainingMs: Math.max(0, rr.endMs - t),
          ...(rr.networkEndMs !== undefined ? { transferEndMs: rr.networkEndMs } : {}),
        }),
      ),
      ...reservedWaitingDecodeReqs.map((rr) =>
        Object.freeze({
          reqId: rr.id,
          label: rr.label,
          state: "reserved-waiting" as const,
          expectedReleaseMs: rr.endMs,
          remainingMs: Math.max(0, rr.endMs - t),
        }),
      ),
    ];

    const dpCount = Math.max(1, plan.inputSummary.dpSize);
    const maxSeqPerLane = Math.min(
      plan.inputSummary.maxNumSeqs,
      w.pool === "D" ? plan.inputSummary.maxNumBatchedTokens : Infinity,
    );
    const dpLanes: WorkbenchDpLaneAtClock[] = Array.from({ length: dpCount }, (_, laneIdx) => {
      const afLane = af?.lanes.find((ln) => ln.laneIndex === laneIdx);
      const liveLane = liveResourcesByLane.get(
        laneKeyString({ instanceId: w.instanceId, laneIndex: laneIdx }),
      );
      if (liveLane) {
        return Object.freeze({
          laneIndex: laneIdx,
          busy: Boolean(afLane && afLane.scheduledTokens > 0),
          usedSeqs: liveLane.usedSeqs,
          heldSeqs: liveLane.heldSeqs,
          maxSeqs: liveLane.maxSeqs,
          usedBlocks: liveLane.usedBlocks,
          totalBlocks: liveLane.totalBlocks,
          scheduledTokens: afLane?.scheduledTokens ?? 0,
          tokenBudget: afLane?.tokenBudget ?? plan.inputSummary.maxNumBatchedTokens,
        });
      }
      if (w.pool === "D") {
        const synth = synthesizedDLanes.find(
          (sl) => sl.workerIndex === w.workerIndex && sl.laneIndex === laneIdx,
        );
        return Object.freeze({
          laneIndex: laneIdx,
          busy: Boolean(afLane && afLane.scheduledTokens > 0),
          usedSeqs: synth?.reservedSeqs ?? afLane?.reservedSeqs ?? 0,
          heldSeqs: synth?.heldSeqs ?? afLane?.heldSeqs ?? 0,
          maxSeqs: synth?.maxSeqs ?? afLane?.maxSeqs ?? maxSeqPerLane,
          usedBlocks: synth?.usedBlocks ?? afLane?.usedBlocks ?? 0,
          totalBlocks: synth?.totalBlocks ?? afLane?.totalBlocks ?? q2.usableBlocksPoint,
          scheduledTokens: afLane?.scheduledTokens ?? 0,
          tokenBudget: afLane?.tokenBudget ?? plan.inputSummary.maxNumBatchedTokens,
        });
      }
      const heldOnLane = heldOnThisP.filter((r) => {
        const loc = pLaneByReq.get(r.id);
        return loc ? loc.laneIndex === laneIdx : laneIdx === 0;
      });
      const heldBlocksOnLane = heldOnLane.reduce((s, r) => s + pBlocksFor(r.inputTokens), 0);
      return Object.freeze({
        laneIndex: laneIdx,
        busy: Boolean(afLane && afLane.scheduledTokens > 0),
        usedSeqs: afLane?.reservedSeqs ?? 0,
        heldSeqs: afLane?.heldSeqs ?? heldOnLane.length,
        maxSeqs: afLane?.maxSeqs ?? maxSeqPerLane,
        usedBlocks: afLane?.usedBlocks ?? heldBlocksOnLane,
        totalBlocks: afLane?.totalBlocks ?? q2.usableBlocksPoint,
        scheduledTokens: afLane?.scheduledTokens ?? 0,
        tokenBudget: afLane?.tokenBudget ?? plan.inputSummary.maxNumBatchedTokens,
      });
    });

    const usedSeqs = dpLanes.reduce((s, l) => s + l.usedSeqs, 0);
    const heldSeqs = dpLanes.reduce((s, l) => s + l.heldSeqs, 0);
    const maxSeqs = dpLanes.reduce((s, l) => s + l.maxSeqs, 0);
    const usedBlocks = dpLanes.reduce((s, l) => s + l.usedBlocks, 0);
    const totalBlocks = dpLanes.reduce((s, l) => s + l.totalBlocks, 0);
    const schedToks = dpLanes.reduce((s, l) => s + l.scheduledTokens, 0);
    const tokBudget = dpLanes.reduce((s, l) => s + l.tokenBudget, 0);

    return Object.freeze({
      instanceId: w.instanceId,
      role: w.pool === "P" ? ("prefill" as const) : ("decode" as const),
      index: idx,
      busy: Boolean(af),
      stepIndex: af ? af.stepIndex : null,
      stepStartMs: af ? af.startMs : null,
      stepEndMs: af ? af.endMs : null,
      activeBatchReqIds: Object.freeze(schedIds.length > 0 ? schedIds : activeIds),
      reservedTransferringReqIds: Object.freeze(reservedTransferringReqs.map((r) => r.id)),
      reservedWaitingDecodeReqIds: Object.freeze(reservedWaitingDecodeReqs.map((r) => r.id)),
      scheduledTokens: schedToks,
      tokenBudget: tokBudget,
      usedSeqs,
      heldSeqs,
      maxSeqs,
      usedBlocks,
      totalBlocks,
      dpLanes: Object.freeze(dpLanes),
      currentLayerIndex: located?.layer?.layerIndex ?? null,
      currentLayerArch: located?.layer?.archKind ?? null,
      currentOpTitle: located?.operation.title ?? null,
      currentOpDurationMs: located?.operation.durationMs ?? null,
      slotOccupants: Object.freeze([...activeOccupants, ...reservedOccupants]),
    });
  });

  // Select target worker: if focusedReq is held waiting for D, transferring to D, or running on D, inspect the blocking/hosting D worker!
  const focusedSnap = focusedReqId !== null ? reqSnapshots[focusedReqId] : undefined;
  const focusedHoldItem =
    focusedReqId !== null ? pdLink.heldQueue.find((h) => h.reqId === focusedReqId) : undefined;
  const preferredWorkerId =
    explicitInstanceId ??
    (focusedSnap?.phase === "prefill" || focusedSnap?.phase === "waiting"
      ? (focusedSnap.instanceId ?? undefined)
      : focusedHoldItem
        ? focusedHoldItem.blockedByInstanceId
        : focusedSnap?.phase === "transferring"
          ? (focusedSnap.targetInstanceId ?? run.requests[focusedReqId!]?.decodeInstanceId)
          : focusedSnap?.phase === "decode" || focusedSnap?.phase === "waiting-decode"
            ? run.requests[focusedReqId!]?.decodeInstanceId
            : activeHoldD
              ? activeHoldD.blockedByInstanceId
              : undefined);

  const targetWorker =
    (preferredWorkerId ? workerStates.find((ws) => ws.w.instanceId === preferredWorkerId) : undefined) ??
    workerStates.find((ws) => ws.w.pool === "D" && ws.af) ??
    workerStates.find((ws) => ws.af) ??
    workerStates[0]!;

  const taf = targetWorker.af;
  const targetLane =
    (taf && focusedReqId !== null
      ? taf.lanes.find(
          (l) => l.scheduled.some((s) => s.id === focusedReqId) || l.activeReqIds.includes(focusedReqId),
        )
      : undefined) ?? (taf ? (taf.lanes[taf.criticalLaneIndex] ?? taf.lanes[0]) : undefined);
  const targetLaneIdx = targetLane?.laneIndex ?? 0;
  const tQ2 = targetWorker.plan.fourQuestions.q2Capacity;
  const limitTok = targetLane?.tokenBudget ?? targetWorker.plan.inputSummary.maxNumBatchedTokens;
  const usedTok = targetLane?.scheduledTokens ?? 0;
  const synthTargetLane =
    targetWorker.w.pool === "D"
      ? synthesizedDLanes.find(
          (l) => l.workerIndex === targetWorker.w.workerIndex && l.laneIndex === targetLaneIdx,
        )
      : undefined;

  const holdHead = pdLink.heldQueue[0];
  const isTargetD = targetWorker.w.pool === "D";
  let primaryBottleneck: WorkbenchAdmissionRulersAtClock["primaryBottleneck"] = "none";
  let bottleneckSummary: string | null = null;

  if (isTargetD && holdHead) {
    if (holdHead.blockingReason === "link-busy") {
      if (holdHead.blockedByInstanceId === targetWorker.w.instanceId) {
        primaryBottleneck = "d-admission";
        bottleneckSummary = `${holdHead.label} 已在 ${holdHead.heldOnInstanceId} 完成预填，因${holdHead.reasonDetail ?? "跨池传输链路繁忙"}而暂留 ${holdHead.heldOnInstanceId} 等待拉取`;
      }
    } else {
      const targetDiag =
        holdHead.laneDiagnostics?.find(
          (d) => d.instanceId === targetWorker.w.instanceId && d.laneIndex === targetLaneIdx,
        ) ?? holdHead.laneDiagnostics?.find((d) => d.instanceId === targetWorker.w.instanceId);
      const localReason = targetDiag?.blockingReason ?? holdHead.blockingReason;
      primaryBottleneck = localReason === "seq" ? "seq" : localReason === "kv" ? "kv" : "d-admission";
      const occLabels = holdHead.occupyingReqIds.map(formatRequestLabel).join(", ");
      const relInstId =
        holdHead.earliestReleaseReqId !== null
          ? run.requests[holdHead.earliestReleaseReqId]?.decodeInstanceId
          : undefined;
      const multiD = run.deployment.effectiveConfig.decodeInstances > 1;
      const relText =
        holdHead.earliestReleaseReqId !== null && holdHead.expectedReleaseMs !== null
          ? `，最早由 ${multiD && relInstId ? `${relInstId} 的 ` : ""}${formatRequestLabel(holdHead.earliestReleaseReqId)} 于 ${holdHead.expectedReleaseMs.toFixed(1)} ms 释放`
          : "";
      const reasonClause = holdHead.reasonDetail ?? `${targetWorker.w.instanceId} 准入资源已满`;
      bottleneckSummary = `${holdHead.label} 已在 ${holdHead.heldOnInstanceId} 完成预填，因 ${reasonClause}（占用请求：${occLabels || "无"}${relText}）而留存 ${holdHead.heldOnInstanceId} 等待拉取`;
    }
  }

  const admission: WorkbenchAdmissionRulersAtClock = Object.freeze({
    instanceId: targetWorker.w.instanceId,
    laneIndex: targetLaneIdx,
    stepIndex: taf ? taf.stepIndex : null,
    primaryBottleneck,
    bottleneckSummary,
    tokenRuler: Object.freeze({
      used: usedTok,
      limit: limitTok,
      utilization: limitTok > 0 ? usedTok / limitTok : 0,
      segments: Object.freeze(
        (targetLane?.scheduled ?? []).map((s) =>
          Object.freeze({
            reqId: s.id,
            label: formatRequestLabel(s.id),
            tokens: s.tokens,
            phase: targetWorker.w.pool === "P" ? ("prefill" as const) : ("decode" as const),
            fractionOfLimit: limitTok > 0 ? s.tokens / limitTok : 0,
          }),
        ),
      ),
      blockedHead:
        isTargetD && holdHead
          ? Object.freeze({
              reqId: holdHead.reqId,
              label: holdHead.label,
              neededTokens: 1,
              remainingBudget: Math.max(0, limitTok - usedTok),
            })
          : null,
    }),
    seqRuler: Object.freeze({
      used: synthTargetLane?.reservedSeqs ?? targetLane?.reservedSeqs ?? 0,
      limit:
        synthTargetLane?.maxSeqs ??
        targetLane?.maxSeqs ??
        Math.min(
          targetWorker.plan.inputSummary.maxNumSeqs,
          isTargetD ? targetWorker.plan.inputSummary.maxNumBatchedTokens : Infinity,
        ),
      held: targetLane?.heldSeqs ?? 0,
      blocked: primaryBottleneck === "seq",
    }),
    kvRuler: Object.freeze({
      usedBlocks: synthTargetLane?.usedBlocks ?? targetLane?.usedBlocks ?? 0,
      totalBlocks: synthTargetLane?.totalBlocks ?? targetLane?.totalBlocks ?? tQ2.usableBlocksPoint,
      headNeededBlocks: isTargetD && holdHead ? holdHead.neededDecodeBlocks : 0,
      blocked: primaryBottleneck === "kv",
    }),
  });

  const activeBatchIds = taf ? taf.lanes.flatMap((l) => l.scheduled.map((s) => s.id)) : [];
  const inBatch = focusedReqId !== null && activeBatchIds.includes(focusedReqId);
  let nonParticipationNotice: string | null = null;
  if (focusedReqId !== null && !inBatch && focusedSnap) {
    const batchLabels = activeBatchIds.map(formatRequestLabel).join(", ");
    if (focusedHoldItem) {
      if (focusedHoldItem.blockingReason === "link-busy") {
        nonParticipationNotice = `${focusedSnap.label} 已在 ${focusedHoldItem.heldOnInstanceId} 完成预填并押块留存，当前因${focusedHoldItem.reasonDetail ?? "跨池链路正在传输其他请求 KV"}而等待拉取，未参与任何算子计算；下方展示的是 ${targetWorker.w.instanceId} 当前在算批次（${batchLabels || "空闲"}）层与算子剖面。`;
      } else {
        const relInstId =
          focusedHoldItem.earliestReleaseReqId !== null
            ? run.requests[focusedHoldItem.earliestReleaseReqId]?.decodeInstanceId
            : undefined;
        const multiD = run.deployment.effectiveConfig.decodeInstances > 1;
        const relStr =
          focusedHoldItem.earliestReleaseReqId !== null && focusedHoldItem.expectedReleaseMs !== null
            ? `，最早由 ${multiD && relInstId ? `${relInstId} 的 ` : ""}${formatRequestLabel(focusedHoldItem.earliestReleaseReqId)} 于 ${focusedHoldItem.expectedReleaseMs.toFixed(1)} ms 完成释放`
            : "";
        const targetDiag =
          focusedHoldItem.laneDiagnostics?.find(
            (d) => d.instanceId === targetWorker.w.instanceId && d.laneIndex === targetLaneIdx,
          ) ?? focusedHoldItem.laneDiagnostics?.find((d) => d.instanceId === targetWorker.w.instanceId);
        const effReason = targetDiag?.blockingReason ?? focusedHoldItem.blockingReason;
        const multiChannel = multiD || targetWorker.plan.inputSummary.dpSize > 1;
        const resourcePhrase =
          effReason === "kv"
            ? `占用 ${targetWorker.w.instanceId} KV 块池（${focusedHoldItem.reasonDetail ?? `需 ${focusedHoldItem.neededDecodeBlocks} 块`}）`
            : effReason === "state_slots"
              ? `占满 ${targetWorker.w.instanceId} 线性状态槽（${focusedHoldItem.reasonDetail ?? ""}）`
              : `占满 ${targetWorker.w.instanceId} 序列槽位${multiChannel && focusedHoldItem.reasonDetail ? `（${focusedHoldItem.reasonDetail}）` : ""}`;
        nonParticipationNotice = `${focusedSnap.label} 已在 ${focusedHoldItem.heldOnInstanceId} 完成预填并押块留存，当前未参与任何算子计算；下方展示的是${resourcePhrase}的在算批次（${batchLabels || "空闲"}）层与算子剖面${relStr}。`;
      }
    } else if (focusedSnap.phase === "transferring") {
      nonParticipationNotice = `${focusedSnap.label} 当前正在跨池传输 KV（${focusedSnap.instanceId ?? "P01"} 发送 ${focusedSnap.sourceKvBlocks ?? focusedSnap.kvBlocksAllocated} 块 → ${focusedSnap.targetInstanceId ?? targetWorker.w.instanceId} 已预留序列槽位与 ${focusedSnap.targetReservedKvBlocks ?? 0} 块，传输完成后于下一解码步入批），尚未参与本步算子计算；下方展示的是 ${targetWorker.w.instanceId} 当前在算批次（${batchLabels || "空闲"}）层与算子剖面。`;
    } else {
      nonParticipationNotice = `${focusedSnap.label} 当前处于 ${focusedSnap.phase} 状态，未参与 ${targetWorker.w.instanceId} 当前批次（${batchLabels || "空闲"}）的层与算子计算。`;
    }
  }

  const targetLaneRawCost = targetLane?.cost ?? taf?.criticalCost ?? null;
  const targetLaneBill =
    targetLaneRawCost && "charges" in targetLaneRawCost ? (targetLaneRawCost as StepBill) : null;
  const activeComputationCompiled = taf
    ? (getCompiledClockCached(targetWorker.plan, targetLaneBill) ?? targetWorker.compiled)
    : null;
  const activeComputationLocated =
    taf && activeComputationCompiled
      ? locateStepOperationAt(activeComputationCompiled, t - taf.startMs, taf.endMs - taf.startMs)
      : null;

  const activeComputation: WorkbenchActiveComputationAtClock = Object.freeze({
    instanceId: targetWorker.w.instanceId,
    role: targetWorker.w.pool === "P" ? "prefill" : "decode",
    stepIndex: taf ? taf.stepIndex : null,
    stepStartMs: taf ? taf.startMs : null,
    stepEndMs: taf ? taf.endMs : null,
    activeBatchReqIds: Object.freeze(activeBatchIds),
    scheduledTokens: usedTok,
    focusedReqId,
    focusedRequestInActiveBatch: inBatch,
    nonParticipationNotice,
    compiledClock: activeComputationCompiled,
    located: activeComputationLocated,
    currentLayer: activeComputationLocated?.layer ?? null,
    currentOperation: activeComputationLocated?.operation ?? null,
  });

  return Object.freeze({
    clockMs: t,
    elapsedMs: run.metrics.elapsedMs,
    population: Object.freeze({
      total: run.requests.length,
      unarrived,
      waiting,
      ingressWaiting,
      localReserved,
      prefill,
      rebuild: 0,
      waitingTransfer,
      transferring,
      waitingDecode,
      decode,
      stalled,
      completed,
      runningTotal: prefill + decode,
      emittedTokensSoFar,
    }),
    requests: Object.freeze(reqSnapshots),
    admission,
    instances: Object.freeze(instances),
    pdLink,
    activeComputation,
  });
}

export function queryWorkbenchStageAt(
  run: WorkbenchSimulationRun,
  clockMs: number,
  options?: number | QueryWorkbenchStageOptions,
): WorkbenchStageSnapshot {
  const clamped = Math.max(0, Math.min(run.metrics.elapsedMs, Number.isFinite(clockMs) ? clockMs : 0));
  const opts: QueryWorkbenchStageOptions =
    typeof options === "number" ? { focusedReqId: options } : (options ?? {});
  const focusedReqId =
    opts.focusedReqId !== undefined &&
    Number.isInteger(opts.focusedReqId) &&
    opts.focusedReqId >= 0 &&
    opts.focusedReqId < run.requests.length
      ? opts.focusedReqId
      : null;

  return run.topology === "pd"
    ? queryPdStageAt(run, clamped, focusedReqId, opts.activeInstanceId)
    : queryMixedStageAt(run, clamped, focusedReqId, opts.activeInstanceId);
}

export interface CompareWorkbenchRunsOptions {
  readonly focusedReqId?: number | undefined;
  readonly noiseThresholdPct?: number | undefined;
  readonly probeKvBoundary?: boolean | undefined;
}

function detectGlobalFirstDivergence(
  baseRun: WorkbenchSimulationRun,
  candidateRun: WorkbenchSimulationRun,
): WorkbenchComparisonReport["globalFirstDivergence"] {
  if (
    baseRun.topology === "mixed" &&
    candidateRun.topology === "mixed" &&
    baseRun._internal.mixedInstances.length === candidateRun._internal.mixedInstances.length
  ) {
    interface MixedDivCandidate {
      readonly clockMs: number;
      readonly kind: "admission" | "queue-order" | "batch-tokens" | "output";
      readonly summary: string;
    }
    const state: { best: MixedDivCandidate | null } = { best: null };
    const consider = (clockMs: number, kind: MixedDivCandidate["kind"], summary: string) => {
      if (!state.best || clockMs < state.best.clockMs - 1e-6) {
        state.best = { clockMs, kind, summary };
      }
    };
    const multiInst = baseRun._internal.mixedInstances.length > 1;
    for (let m = 0; m < baseRun._internal.mixedInstances.length; m++) {
      const bInst = baseRun._internal.mixedInstances[m]!;
      const cInst = candidateRun._internal.mixedInstances[m]!;
      const bFrames = bInst.frames;
      const cFrames = cInst.frames;
      const n = Math.min(bFrames.length, cFrames.length);
      for (let i = 0; i < n; i++) {
        const bf = bFrames[i]!;
        const cf = cFrames[i]!;
        const stepClockMs = Math.min(bf.startMs, cf.startMs);
        if (state.best && stepClockMs > state.best.clockMs + 1e-6) break;
        const maxLanes = Math.max(bf.lanes.length, cf.lanes.length);
        const multiLane = maxLanes > 1;
        const prefixFor = (laneIdx: number) =>
          `${multiInst ? `${bInst.instanceId} ` : ""}${multiLane ? `DP${laneIdx} ` : ""}第 ${i + 1} 步`;
        let foundInStep = false;
        for (let laneIdx = 0; laneIdx < maxLanes; laneIdx++) {
          const bLane = bf.lanes[laneIdx];
          const cLane = cf.lanes[laneIdx];
          if (!bLane || !cLane) {
            consider(
              stepClockMs,
              "admission",
              `${prefixFor(laneIdx)}（${stepClockMs.toFixed(1)} ms）活跃 DP 通道数分歧：A 为 ${bf.lanes.length} 通道，B 为 ${cf.lanes.length} 通道`,
            );
            foundInStep = true;
            break;
          }
          const bIds = bLane.active.map((a) => a.id);
          const cIds = cLane.active.map((a) => a.id);
          if (!sameNumberArray(bIds, cIds)) {
            consider(
              stepClockMs,
              "admission",
              `${prefixFor(laneIdx)}（${stepClockMs.toFixed(1)} ms）准入批次分歧：A 入批 [${bIds.map(formatRequestLabel).join(", ")}]，B 入批 [${cIds.map(formatRequestLabel).join(", ")}]`,
            );
            foundInStep = true;
            break;
          }
          const bToks = bLane.active.map((a) => a.tokens);
          const cToks = cLane.active.map((a) => a.tokens);
          if (!sameNumberArray(bToks, cToks)) {
            consider(
              stepClockMs,
              "batch-tokens",
              `${prefixFor(laneIdx)}（${stepClockMs.toFixed(1)} ms）步内 Token 配额分歧：A 分配 ${bLane.scheduledTokens} Token，B 分配 ${cLane.scheduledTokens} Token`,
            );
            foundInStep = true;
            break;
          }
          if (!sameNumberArray(bLane.waiting, cLane.waiting)) {
            consider(
              stepClockMs,
              "queue-order",
              `${prefixFor(laneIdx)}（${stepClockMs.toFixed(1)} ms）等待队列顺序发生换位：队首由 ${bLane.waiting[0] !== undefined ? formatRequestLabel(bLane.waiting[0]) : "空"} 变为 ${cLane.waiting[0] !== undefined ? formatRequestLabel(cLane.waiting[0]) : "空"}`,
            );
            foundInStep = true;
            break;
          }
        }
        if (foundInStep) break;
        if (Math.abs(bf.endMs - cf.endMs) > 1e-3) {
          consider(
            Math.min(bf.endMs, cf.endMs),
            "output",
            `${multiInst ? `${bInst.instanceId} ` : ""}第 ${i + 1} 步完成时刻分歧：A 于 ${bf.endMs.toFixed(1)} ms 结束，B 于 ${cf.endMs.toFixed(1)} ms 结束`,
          );
          break;
        }
      }
    }
    if (state.best) return Object.freeze(state.best);
  }

  let earliestMs = Infinity;
  let kind: "admission" | "queue-order" | "batch-tokens" | "handoff" | "output" = "output";
  let summary = "";

  // Also scan across all P/D workers & all DP lanes when comparing same-pool-shape P/D runs
  if (
    baseRun.topology === "pd" &&
    candidateRun.topology === "pd" &&
    baseRun._internal.pdWorkers.length === candidateRun._internal.pdWorkers.length
  ) {
    for (let wIdx = 0; wIdx < baseRun._internal.pdWorkers.length; wIdx++) {
      const bW = baseRun._internal.pdWorkers[wIdx]!;
      const cW = candidateRun._internal.pdWorkers[wIdx]!;
      if (bW.instanceId !== cW.instanceId) continue;
      const nFrames = Math.min(bW.frames.length, cW.frames.length);
      for (let fi = 0; fi < nFrames; fi++) {
        const bf = bW.frames[fi]!;
        const cf = cW.frames[fi]!;
        const stepClockMs = Math.min(bf.startMs, cf.startMs);
        if (stepClockMs > earliestMs + 1e-6) break;
        const maxLanes = Math.max(bf.lanes.length, cf.lanes.length);
        const multiLane = maxLanes > 1;
        let foundInStep = false;
        for (let li = 0; li < maxLanes; li++) {
          const bl = bf.lanes[li];
          const cl = cf.lanes[li];
          const prefix = `${bW.instanceId} ${multiLane ? `DP${li} ` : ""}第 ${fi + 1} 步`;
          if (!bl || !cl) {
            if (stepClockMs < earliestMs - 1e-6) {
              earliestMs = stepClockMs;
              kind = "admission";
              summary = `${prefix}（${stepClockMs.toFixed(1)} ms）活跃 DP 通道数分歧`;
            }
            foundInStep = true;
            break;
          }
          const bSched = bl.scheduled.map((s) => s.id);
          const cSched = cl.scheduled.map((s) => s.id);
          if (!sameNumberArray(bSched, cSched)) {
            if (stepClockMs < earliestMs - 1e-6) {
              earliestMs = stepClockMs;
              kind = "admission";
              summary = `${prefix}（${stepClockMs.toFixed(1)} ms）入批序列分歧：A 为 [${bSched.map(formatRequestLabel).join(", ")}]，B 为 [${cSched.map(formatRequestLabel).join(", ")}]`;
            }
            foundInStep = true;
            break;
          }
          const bTok = bl.scheduled.map((s) => s.tokens);
          const cTok = cl.scheduled.map((s) => s.tokens);
          if (!sameNumberArray(bTok, cTok)) {
            if (stepClockMs < earliestMs - 1e-6) {
              earliestMs = stepClockMs;
              kind = "batch-tokens";
              summary = `${prefix}（${stepClockMs.toFixed(1)} ms）步内 Token 配额分歧：A 为 ${bl.scheduledTokens} Token，B 为 ${cl.scheduledTokens} Token`;
            }
            foundInStep = true;
            break;
          }
        }
        if (foundInStep) break;
      }
    }
  }
  const count = Math.min(baseRun.requests.length, candidateRun.requests.length);
  for (let i = 0; i < count; i++) {
    const br = baseRun.requests[i]!;
    const cr = candidateRun.requests[i]!;
    if (Math.abs(br.startMs - cr.startMs) > 1e-3) {
      const t = Math.min(br.startMs, cr.startMs);
      if (t < earliestMs) {
        earliestMs = t;
        kind = "admission";
        summary = `${br.label} 首次入批时刻分歧：A 为 ${br.startMs.toFixed(1)} ms，B 为 ${cr.startMs.toFixed(1)} ms`;
      }
    }
    if (
      br.networkStartMs !== undefined &&
      cr.networkStartMs !== undefined &&
      Math.abs(br.networkStartMs - cr.networkStartMs) > 1e-3
    ) {
      const t = Math.min(br.networkStartMs, cr.networkStartMs);
      if (t < earliestMs) {
        earliestMs = t;
        kind = "handoff";
        summary = `${br.label} P→D 拉取启动时刻分歧：A 为 ${br.networkStartMs.toFixed(1)} ms，B 为 ${cr.networkStartMs.toFixed(1)} ms`;
      }
    }
    if (Math.abs(br.firstTokenMs - cr.firstTokenMs) > 1e-3) {
      const t = Math.min(br.firstTokenMs, cr.firstTokenMs);
      if (t < earliestMs) {
        earliestMs = t;
        kind = "output";
        summary = `${br.label} 首字产出时刻分歧：A 为 ${br.firstTokenMs.toFixed(1)} ms，B 为 ${cr.firstTokenMs.toFixed(1)} ms`;
      }
    }
  }

  return Number.isFinite(earliestMs) ? Object.freeze({ clockMs: earliestMs, kind, summary }) : null;
}

export function compareWorkbenchRuns(
  baseRun: WorkbenchSimulationRun,
  candidateRun: WorkbenchSimulationRun,
  options?: number | CompareWorkbenchRunsOptions,
): WorkbenchComparisonReport {
  const opts: CompareWorkbenchRunsOptions =
    typeof options === "number" ? { focusedReqId: options } : (options ?? {});
  const noiseThresholdPct = opts.noiseThresholdPct ?? 1.5;

  const throughputDeltaTokPerSec =
    candidateRun.metrics.throughputTokPerSec - baseRun.metrics.throughputTokPerSec;
  const throughputDeltaPct =
    baseRun.metrics.throughputTokPerSec > 0
      ? (throughputDeltaTokPerSec / baseRun.metrics.throughputTokPerSec) * 100
      : 0;
  const ttftP95DeltaMs = candidateRun.metrics.ttftP95Ms - baseRun.metrics.ttftP95Ms;
  const tpotP95DeltaMs =
    baseRun.metrics.tpotP95Ms !== null && candidateRun.metrics.tpotP95Ms !== null
      ? candidateRun.metrics.tpotP95Ms - baseRun.metrics.tpotP95Ms
      : null;
  const elapsedDeltaMs = candidateRun.metrics.elapsedMs - baseRun.metrics.elapsedMs;

  const globalFirstDivergence = detectGlobalFirstDivergence(baseRun, candidateRun);

  const count = Math.min(baseRun.requests.length, candidateRun.requests.length);
  const fasterReqIds: number[] = [];
  const slowerReqIds: number[] = [];
  let unchangedCount = 0;
  const earlierStartReqIds: number[] = [];
  const laterStartReqIds: number[] = [];
  let unchangedStartCount = 0;
  for (let i = 0; i < count; i++) {
    const delta = candidateRun.requests[i]!.endToEndMs - baseRun.requests[i]!.endToEndMs;
    if (delta < -1e-3) fasterReqIds.push(i);
    else if (delta > 1e-3) slowerReqIds.push(i);
    else unchangedCount++;

    const startDelta = candidateRun.requests[i]!.startMs - baseRun.requests[i]!.startMs;
    if (startDelta < -1e-3) earlierStartReqIds.push(i);
    else if (startDelta > 1e-3) laterStartReqIds.push(i);
    else unchangedStartCount++;
  }

  let conflictNotice: string | null = null;
  if (throughputDeltaPct > 0.05 && slowerReqIds.length > 0) {
    conflictNotice = `整批吞吐提升 ${throughputDeltaPct.toFixed(2)}%，但 ${count} 条请求中有 ${slowerReqIds.length} 条端到端返回更晚（${fasterReqIds.length} 条更快）：全局吞吐改善伴随局部请求排队或步间拉长代价。`;
  } else if (throughputDeltaPct < -0.05 && fasterReqIds.length > 0) {
    conflictNotice = `整批吞吐下降 ${Math.abs(throughputDeltaPct).toFixed(2)}%，但有 ${fasterReqIds.length} 条请求端到端更快返回。`;
  }

  let focusedRequestDivergence: WorkbenchComparisonReport["focusedRequestDivergence"] = null;
  if (opts.focusedReqId !== undefined && opts.focusedReqId >= 0 && opts.focusedReqId < count) {
    const br = baseRun.requests[opts.focusedReqId]!;
    const cr = candidateRun.requests[opts.focusedReqId]!;
    let firstDivMs: number | null = null;
    let divReason = "两方案下该请求关键阶段时刻无显著差异";
    if (Math.abs(br.startMs - cr.startMs) > 1e-3) {
      firstDivMs = Math.min(br.startMs, cr.startMs);
      divReason = `入批时刻由 ${br.startMs.toFixed(1)} ms 变为 ${cr.startMs.toFixed(1)} ms`;
    } else if (
      br.networkStartMs !== undefined &&
      cr.networkStartMs !== undefined &&
      Math.abs(br.networkStartMs - cr.networkStartMs) > 1e-3
    ) {
      firstDivMs = Math.min(br.networkStartMs, cr.networkStartMs);
      divReason = `P→D 跨池拉取时刻由 ${br.networkStartMs.toFixed(1)} ms 变为 ${cr.networkStartMs.toFixed(1)} ms`;
    } else if (Math.abs(br.firstTokenMs - cr.firstTokenMs) > 1e-3) {
      firstDivMs = Math.min(br.firstTokenMs, cr.firstTokenMs);
      divReason = `首字产出时刻由 ${br.firstTokenMs.toFixed(1)} ms 变为 ${cr.firstTokenMs.toFixed(1)} ms`;
    } else if (Math.abs(br.endMs - cr.endMs) > 1e-3) {
      const idx = br.writeTimestampsMs.findIndex(
        (ts, k) => cr.writeTimestampsMs[k] !== undefined && Math.abs(ts - cr.writeTimestampsMs[k]!) > 1e-3,
      );
      firstDivMs =
        idx >= 0
          ? Math.min(br.writeTimestampsMs[idx]!, cr.writeTimestampsMs[idx]!)
          : Math.min(br.endMs, cr.endMs);
      divReason = `解码步推进速度分歧，完成时刻由 ${br.endMs.toFixed(1)} ms 变为 ${cr.endMs.toFixed(1)} ms`;
    }
    focusedRequestDivergence = Object.freeze({
      reqId: br.id,
      label: br.label,
      firstDivergenceMs: firstDivMs,
      summary: divReason,
      baseEndToEndMs: br.endToEndMs,
      candidateEndToEndMs: cr.endToEndMs,
      endToEndDeltaMs: cr.endToEndMs - br.endToEndMs,
      stageDeltasMs: Object.freeze({
        waitPrefill: cr.durationsMs.waitPrefill - br.durationsMs.waitPrefill,
        prefill: cr.durationsMs.prefill - br.durationsMs.prefill,
        waitTransfer: cr.durationsMs.waitTransfer - br.durationsMs.waitTransfer,
        transfer: cr.durationsMs.transfer - br.durationsMs.transfer,
        waitDecode: cr.durationsMs.waitDecode - br.durationsMs.waitDecode,
        decode: cr.durationsMs.decode - br.durationsMs.decode,
      }),
    });
  }

  const candBlocks = candidateRun.deployment.kvCapacity.usableBlocksPerDpLane;
  const throughputWithinNoiseBand = Math.abs(throughputDeltaPct) < noiseThresholdPct;
  let kvBlockBoundaryFlip = false;
  let probedPlusOneBlocks: number | null = null;
  let plusOneElapsedDeltaMs: number | null = null;
  let probeSkipReason: WorkbenchComparisonReport["sensitivity"]["probeSkipReason"];
  let probeErrorDetail: string | undefined;

  if (opts.probeKvBoundary === false) {
    probeSkipReason = "disabled-by-caller";
  } else if (
    candidateRun.topology !== "mixed" ||
    candidateRun.deployment.effectiveConfig.instanceCount !== 1
  ) {
    probeSkipReason = "topology-not-applicable";
  } else if (Math.abs(elapsedDeltaMs) <= 1e-3) {
    probeSkipReason = "identical-elapsed";
  } else if (!isKernelsLoaded()) {
    probeSkipReason = "kernels-not-loaded";
  } else {
    try {
      const candPlan = candidateRun.deployment.primaryPlan;
      const conditionalEvidence =
        candPlan.fourQuestions.q2Capacity.oomStatus === "tight_budget_oom_risk" &&
        candidateRun.deployment.effectiveConfig.allowTightBudgetConditional
          ? ("conditional" as const)
          : undefined;
      const baseLimits = limitsFromPlan(candPlan, conditionalEvidence);
      const plusOneBlocks = baseLimits.blocks + 1;
      const probed = simulate(
        { ...baseLimits, blocks: plusOneBlocks },
        candidateRun.jobs,
        operatorClock(candPlan),
        {
          clientConcurrency: candidateRun.jobs.length,
          ...(candidateRun.deployment.effectiveConfig.shortRequestFirst
            ? { shortRequestFirst: candidateRun.deployment.effectiveConfig.shortRequestFirst }
            : {}),
        },
      );
      probeSkipReason = "probed";
      probedPlusOneBlocks = plusOneBlocks;
      plusOneElapsedDeltaMs = probed.elapsedMs - baseRun.metrics.elapsedMs;
      if (
        (elapsedDeltaMs < -1 && plusOneElapsedDeltaMs > 1) ||
        (elapsedDeltaMs > 1 && plusOneElapsedDeltaMs < -1)
      ) {
        kvBlockBoundaryFlip = true;
      }
    } catch (err) {
      probeSkipReason = "probe-error";
      probeErrorDetail = err instanceof Error ? err.message : String(err);
    }
  }

  const isSensitive = throughputWithinNoiseBand || kvBlockBoundaryFlip;
  const sensitivityStatus: WorkbenchComparisonReport["sensitivity"]["status"] = kvBlockBoundaryFlip
    ? "boundary-flip"
    : throughputWithinNoiseBand
      ? "noise-band"
      : throughputDeltaPct <= -noiseThresholdPct
        ? "degraded"
        : probedPlusOneBlocks !== null
          ? "robust-gain"
          : "not-probed";
  let warning: string | null = null;
  if (kvBlockBoundaryFlip && probedPlusOneBlocks !== null && plusOneElapsedDeltaMs !== null) {
    warning = `KV 块边界高度敏感：当前方案 B 吞吐变化仅 ${throughputDeltaPct >= 0 ? "+" : ""}${throughputDeltaPct.toFixed(2)}%（总耗时 ${elapsedDeltaMs.toFixed(1)} ms），当可用 KV 块仅波动 +1 块（${candBlocks} → ${probedPlusOneBlocks} 块，对应显存利用率约 ±0.0001）时，总耗时差值即反转至 +${plusOneElapsedDeltaMs.toFixed(1)} ms（胜负方向翻转）。该差异属于块边界调度噪声带，不可直接作为普适调优结论，须以真机启动日志实测 num_gpu_blocks 复核。`;
  } else if (throughputWithinNoiseBand) {
    warning = `吞吐变化幅度仅 ${throughputDeltaPct >= 0 ? "+" : ""}${throughputDeltaPct.toFixed(2)}%（低于 ${noiseThresholdPct.toFixed(1)}% 稳健显著性阈值），对运行时显存微调与批次对齐敏感，建议结合真机实测确认。`;
  }

  return Object.freeze({
    metricsDelta: Object.freeze({
      throughputDeltaPct,
      throughputDeltaTokPerSec,
      ttftP95DeltaMs,
      tpotP95DeltaMs,
      elapsedDeltaMs,
    }),
    globalFirstDivergence,
    focusedRequestDivergence,
    requestOutcomes: Object.freeze({
      total: count,
      fasterCount: fasterReqIds.length,
      slowerCount: slowerReqIds.length,
      unchangedCount,
      fasterReqIds: Object.freeze(fasterReqIds),
      slowerReqIds: Object.freeze(slowerReqIds),
      earlierStartCount: earlierStartReqIds.length,
      laterStartCount: laterStartReqIds.length,
      unchangedStartCount,
      earlierStartReqIds: Object.freeze(earlierStartReqIds),
      laterStartReqIds: Object.freeze(laterStartReqIds),
      conflictNotice,
    }),
    sensitivity: Object.freeze({
      status: sensitivityStatus,
      probeSkipReason,
      ...(probeErrorDetail !== undefined ? { probeErrorDetail } : {}),
      isSensitive,
      throughputWithinNoiseBand,
      kvBlockBoundaryFlip,
      candidateBlocks: candBlocks,
      probedPlusOneBlocks,
      candidateElapsedDeltaMs: elapsedDeltaMs,
      plusOneElapsedDeltaMs,
      warning,
    }),
  });
}

export interface ExportVerificationPlanInput {
  readonly baseRun: WorkbenchSimulationRun;
  readonly candidateRun: WorkbenchSimulationRun;
  readonly comparison?: WorkbenchComparisonReport | undefined;
  readonly focusedReqId?: number | undefined;
}

export function exportVerificationPlanMarkdown(input: ExportVerificationPlanInput): string {
  const { baseRun, candidateRun, focusedReqId } = input;
  const cmp =
    input.comparison ??
    compareWorkbenchRuns(baseRun, candidateRun, focusedReqId !== undefined ? { focusedReqId } : undefined);
  const aCfg = baseRun.deployment.effectiveConfig;
  const bCfg = candidateRun.deployment.effectiveConfig;
  const model = candidateRun.deployment.model;
  const jobs = candidateRun.jobs;
  const jobCount = jobs.length;

  const fullConfigKeys: (keyof WorkbenchConfigOverrides)[] = [
    "version",
    "cardId",
    "topology",
    "weightPrecision",
    "activationDtype",
    "kvCacheDtype",
    "blockSize",
    "tpSize",
    "dpSize",
    "dpLocalSize",
    "ppSize",
    "pcpSize",
    "dcpSize",
    "enableEp",
    "enableSharedExpertDp",
    "enableEplb",
    "numRedundantExperts",
    "maxModelLen",
    "maxNumBatchedTokens",
    "maxNumSeqs",
    "gpuMemoryUtilization",
    "cudagraphMode",
    "enforceEager",
    "maxCudagraphCaptureSize",
    "weightNzMode",
    "enableMlapo",
    "useV2ModelRunner",
    "hcclBuffsizeMiB",
    "visibleDevices",
    "instanceCount",
    "prefillInstances",
    "decodeInstances",
    "decodeMaxModelLen",
    "decodeMaxNumBatchedTokens",
    "decodeMaxNumSeqs",
    "decodeGpuMemoryUtilization",
    "payloadGiBps",
    "allowTightBudgetConditional",
  ];

  const formatCfgVal = (
    cfg: WorkbenchDeploymentReport["effectiveConfig"],
    dep: WorkbenchDeploymentReport,
    key: keyof WorkbenchConfigOverrides,
  ): string => {
    const raw = cfg[key];
    if (key === "blockSize") {
      return raw !== undefined ? String(raw) : `${dep.kvCapacity.blockSizeTokens} (auto)`;
    }
    if (key === "visibleDevices") {
      return Array.isArray(raw) && raw.length > 0 ? raw.join(",") : "-";
    }
    if (
      (key === "decodeMaxModelLen" ||
        key === "decodeMaxNumBatchedTokens" ||
        key === "decodeMaxNumSeqs" ||
        key === "decodeGpuMemoryUtilization") &&
      raw === undefined
    ) {
      if (cfg.topology !== "pd") return "-";
      const fallback =
        key === "decodeMaxModelLen"
          ? cfg.maxModelLen
          : key === "decodeMaxNumBatchedTokens"
            ? cfg.maxNumBatchedTokens
            : key === "decodeMaxNumSeqs"
              ? cfg.maxNumSeqs
              : cfg.gpuMemoryUtilization;
      return `${String(fallback)} (继承)`;
    }
    return raw === undefined ? "-" : String(raw);
  };

  const diffRows: string[] = [];
  const fullConfigRows: string[] = [];
  for (const k of fullConfigKeys) {
    const sa = formatCfgVal(aCfg, baseRun.deployment, k);
    const sb = formatCfgVal(bCfg, candidateRun.deployment, k);
    const changed = sa !== sb;
    fullConfigRows.push(`| \`${k}\` | \`${sa}\` | \`${sb}\` | ${changed ? "**已变更**" : "一致"} |`);
    if (changed) {
      diffRows.push(`| \`${k}\` | \`${sa}\` | \`${sb}\` |`);
    }
  }
  const srfA = JSON.stringify(aCfg.shortRequestFirst ?? false);
  const srfB = JSON.stringify(bCfg.shortRequestFirst ?? false);
  const srfChanged = srfA !== srfB;
  fullConfigRows.push(
    `| \`shortRequestFirst\` | \`${srfA}\` | \`${srfB}\` | ${srfChanged ? "**已变更**" : "一致"} |`,
  );
  if (srfChanged) {
    diffRows.push(`| \`shortRequestFirst\` | \`${srfA}\` | \`${srfB}\` |`);
  }
  if (diffRows.length === 0) {
    diffRows.push("| （无参数差异） | - | - |");
  }

  const minArr = jobs.reduce((mn, j) => Math.min(mn, j.arrivalMs), Infinity);
  const maxArr = jobs.reduce((mx, j) => Math.max(mx, j.arrivalMs), 0);
  const minIn = jobs.reduce((mn, j) => Math.min(mn, j.input), Infinity);
  const maxIn = jobs.reduce((mx, j) => Math.max(mx, j.input), 0);
  const minOut = jobs.reduce((mn, j) => Math.min(mn, j.output), Infinity);
  const maxOut = jobs.reduce((mx, j) => Math.max(mx, j.output), 0);
  const totalIn = jobs.reduce((s, j) => s + j.input, 0);
  const totalOut = jobs.reduce((s, j) => s + j.output, 0);

  const originLine =
    model.originRepo && model.originRevision
      ? `${model.source.tier}（\`${model.originRepo}\` @ \`${model.originRevision.slice(0, 12)}\`，置信度 \`${model.source.confidence}\`）`
      : `${model.source.tier}（置信度 \`${model.source.confidence}\`）`;

  const quantMap = model.quantPrecisionMap;
  const quantLayerExplanation = quantMap
    ? quantMap.mappedLayerCount !== model.spec.numLayers
      ? `；量化描述文件含 ${quantMap.mappedModuleCount} 个模块（${quantMap.quantizedModuleCount} 量化 + ${quantMap.floatModuleCount} 浮点，覆盖 ${quantMap.mappedLayerCount} 个层索引条目：${model.spec.numLayers} 层主干 Transformer 之外的额外层索引对应 MTP / 附加预测层条目）`
      : `；量化描述文件含 ${quantMap.mappedModuleCount} 个模块（${quantMap.quantizedModuleCount} 量化 + ${quantMap.floatModuleCount} 浮点，覆盖 ${quantMap.mappedLayerCount} 层）`
    : "";

  const audit = candidateRun.deployment.scriptAudit;
  const modeledParams = audit?.modeledParams ?? [];
  const checkedOnlyParams = audit?.checkedOnlyParams ?? [];
  const unmodeled = audit?.unmodeledParams ?? [];
  const unrecognized = model.unrecognizedFields;

  let sensitivityLine: string;
  switch (cmp.sensitivity.status) {
    case "boundary-flip":
    case "noise-band":
      sensitivityLine = `- **敏感性警告（暂缓直接下结论）**：${cmp.sensitivity.warning ?? "处于块边界敏感噪声带，须真机复核。"}`;
      break;
    case "degraded":
      sensitivityLine = `- **评估结论（候选方案整体退化，不建议采用）**：候选方案 B 整批吞吐下降 \`${Math.abs(cmp.metricsDelta.throughputDeltaPct).toFixed(2)}%\`（${cmp.requestOutcomes.slowerCount}/${cmp.requestOutcomes.total} 条请求端到端变慢），整体性能劣化，不建议上线采用。`;
      break;
    case "robust-gain":
      sensitivityLine = `- **敏感性复算（正向收益超出单块抖动带）**：已执行 +1 KV 块（\`${cmp.sensitivity.candidateBlocks} → ${cmp.sensitivity.probedPlusOneBlocks}\` 块）边界探测且未发生方向反转，候选方案吞吐提升 \`+${cmp.metricsDelta.throughputDeltaPct.toFixed(2)}%\` 超出单块抖动带（仍须核对局部变慢请求是否在业务 SLO 容忍范围内）。`;
      break;
    case "not-probed": {
      const skipClause =
        cmp.sensitivity.probeSkipReason === "disabled-by-caller"
          ? "调用方显式关闭了 +1 KV 块敏感性探测（probeKvBoundary=false）"
          : cmp.sensitivity.probeSkipReason === "probe-error"
            ? `单块边界探测执行异常（${cmp.sensitivity.probeErrorDetail ?? "算子时钟未就绪"}），未按稳健收益放行`
            : cmp.sensitivity.probeSkipReason === "kernels-not-loaded"
              ? "A3 算子耗时标定表尚未就绪，未执行 +1 KV 块敏感性探测"
              : cmp.sensitivity.probeSkipReason === "identical-elapsed"
                ? "两方案总耗时一致，未触发单块翻转探测"
                : `当前拓扑（\`${bCfg.topology === "pd" ? `${bCfg.prefillInstances}P${bCfg.decodeInstances}D 分池` : `${bCfg.instanceCount} 实例`}\`）不适用单实例混部 +1 KV 块边界抖动复算`;
      sensitivityLine = `- **敏感性探测状态（未执行单块抖动探测）**：${skipClause}；观测到吞吐变化 \`${cmp.metricsDelta.throughputDeltaPct >= 0 ? "+" : ""}${cmp.metricsDelta.throughputDeltaPct.toFixed(2)}%\`，不可省略真机核验。`;
      break;
    }
  }

  // Zero truncation: emit the complete request arrival trajectory so CSV export -> re-import is 100% lossless!
  const csvFullRows = jobs.map((j) => `${j.arrivalMs},${j.input},${j.output}`);

  const lines: string[] = [
    `# ${model.displayName} 推理配置验证计划`,
    "",
    "## 1. 实验身份、模型溯源与变更摘要",
    `- **模型与精度**：${model.displayName}（ID: \`${model.id}\`，精度 \`${bCfg.weightPrecision}\`，主干 \`${model.spec.numLayers}\` 层${quantLayerExplanation}）`,
    `- **模型结构来源**：${originLine}`,
    `- **框架规则集与仿真引擎**：vLLM-Ascend \`${bCfg.version}\` 确定性事件与算子标定推演（条件推演工具，非物理真机实测）`,
    `- **硬件底座**：${candidateRun.deployment.hardware.cardName}（方案 A: ${baseRun.deployment.hardware.totalPhysicalCards} 张物理卡 / ${baseRun.deployment.hardware.totalRanks} 逻辑 Die；方案 B: ${candidateRun.deployment.hardware.totalPhysicalCards} 张物理卡 / ${candidateRun.deployment.hardware.totalRanks} 逻辑 Die）`,
    `- **可用 KV 块/通道**：方案 A \`${baseRun.deployment.kvCapacity.usableBlocksPerDpLane}\` 块 → 方案 B \`${candidateRun.deployment.kvCapacity.usableBlocksPerDpLane}\` 块（块粒度 \`${candidateRun.deployment.kvCapacity.blockSizeTokens}\` Token）`,
    "",
    "### 变更字段对照",
    "| 配置项 | 基线方案 A | 候选方案 B |",
    "| :--- | :--- | :--- |",
    ...diffRows,
    "",
    "## 2. 预期收益、局部代价与工程结论",
    `- **整批吞吐**：\`${baseRun.metrics.throughputTokPerSec.toFixed(2)}\` → \`${candidateRun.metrics.throughputTokPerSec.toFixed(2)} tok/s\`（\`${cmp.metricsDelta.throughputDeltaPct >= 0 ? "+" : ""}${cmp.metricsDelta.throughputDeltaPct.toFixed(2)}%\`）`,
    `- **TTFT P95**：\`${baseRun.metrics.ttftP95Ms.toFixed(1)}\` → \`${candidateRun.metrics.ttftP95Ms.toFixed(1)} ms\`（\`${cmp.metricsDelta.ttftP95DeltaMs >= 0 ? "+" : ""}${cmp.metricsDelta.ttftP95DeltaMs.toFixed(1)} ms\`）`,
    `- **TPOT P95**：\`${baseRun.metrics.tpotP95Ms?.toFixed(2) ?? "-"}\` → \`${candidateRun.metrics.tpotP95Ms?.toFixed(2) ?? "-"} ms\``,
    `- **请求级胜负分布**：共 **${cmp.requestOutcomes.total} 条**请求，**${cmp.requestOutcomes.fasterCount} 条更快**，**${cmp.requestOutcomes.slowerCount} 条更慢**，${cmp.requestOutcomes.unchangedCount} 条持平`,
    sensitivityLine,
  ];

  if (cmp.requestOutcomes.conflictNotice) {
    lines.push(`- **全局与局部权衡提示**：${cmp.requestOutcomes.conflictNotice}`);
  }
  if (cmp.globalFirstDivergence) {
    lines.push(`- **全局首次分歧**：${cmp.globalFirstDivergence.summary}`);
  }
  if (cmp.focusedRequestDivergence) {
    const fd = cmp.focusedRequestDivergence;
    lines.push(
      `- **关注请求 ${fd.label}**：端到端 \`${fd.baseEndToEndMs.toFixed(1)}\` → \`${fd.candidateEndToEndMs.toFixed(1)} ms\`（\`${fd.endToEndDeltaMs >= 0 ? "+" : ""}${fd.endToEndDeltaMs.toFixed(1)} ms\`）；${fd.summary}`,
    );
  }

  lines.push("", "## 3. 完整复现配置与请求负载基线");
  lines.push(
    `- **请求流量规模**：共 **${jobCount} 条**请求，到达时刻跨度 \`${Number.isFinite(minArr) ? minArr : 0} .. ${maxArr} ms\`，输入长度 \`${Number.isFinite(minIn) ? minIn : 0} .. ${maxIn} Token\`（合计 \`${totalIn}\` Token），输出长度 \`${Number.isFinite(minOut) ? minOut : 0} .. ${maxOut} Token\`（合计 \`${totalOut}\` Token）。`,
    "",
    "| 完整生效配置项 | 基线方案 A | 候选方案 B | 状态 |",
    "| :--- | :--- | :--- | :--- |",
    ...fullConfigRows,
    "",
    "<details><summary>点击展开完整可复现请求轨迹 CSV（arrivalMs,input,output）</summary>",
    "",
    "```csv",
    "arrivalMs,input,output",
    ...csvFullRows,
    "```",
    "</details>",
  );

  lines.push("", "## 4. 启动脚本三态审计与模拟器边界披露");
  if (unrecognized.length > 0) {
    lines.push(
      `- **模型未纳入建模字段**：\`${unrecognized.join("`, `")}\`（已原样保留披露，未影响主干权重与算子形状）`,
    );
  }
  if (audit) {
    const formatAuditedParam = (p: ScriptParamAuditEntry): string =>
      p.isOverridden
        ? `\`${p.name}\`（脚本原值 \`${String(p.scriptValue)}\` → 实验生效 \`${String(p.effectiveValue)}\`）`
        : `\`${p.name}=${String(p.effectiveValue ?? p.scriptValue)}\``;
    const overriddenCount = modeledParams.filter((p) => p.isOverridden).length;
    lines.push(
      `- **脚本已建模参数（${modeledParams.length} 项${overriddenCount > 0 ? `，其中 ${overriddenCount} 项已由实验配置覆盖` : ""}）**：${modeledParams.length > 0 ? modeledParams.map(formatAuditedParam).join("、") : "无"}`,
      `- **仅静态校验参数（${checkedOnlyParams.length} 项）**：${checkedOnlyParams.length > 0 ? checkedOnlyParams.map(formatAuditedParam).join("、") : "无"}`,
    );
    if (unmodeled.length > 0) {
      lines.push(
        `- **尚未建模参数（${unmodeled.length} 项，绝不伪造收益）**：${unmodeled.map((u) => `\`${u.name}\`（原值 \`${String(u.scriptValue)}\`：${u.explanation}）`).join("；")}`,
      );
    } else {
      lines.push("- **尚未建模参数（0 项）**：当前脚本无额外未建模 CLI/环境参数。");
    }
    if (audit.entries.length > 0) {
      lines.push(
        "",
        "| 脚本参数 | 三态归类 | 脚本原值 | 候选 B 生效值 | 状态 |",
        "| :--- | :--- | :--- | :--- | :--- |",
        ...audit.entries.map((e) => {
          const effStr = e.tier === "unmodeled" ? "—" : String(e.effectiveValue ?? e.scriptValue);
          const statusStr =
            e.tier === "unmodeled"
              ? "未建模（未生效）"
              : e.isOverridden
                ? "**已由实验配置覆盖**"
                : e.tier === "checked-only"
                  ? "静态核对一致"
                  : "脚本原值生效";
          return `| \`${e.name}\` | \`${e.tier}\` | \`${String(e.scriptValue)}\` | \`${effStr}\` | ${statusStr} |`;
        }),
      );
    }
  } else {
    lines.push("- **启动脚本审计**：本次实验直接通过结构化配置运行，未绑定外部 Shell 脚本。");
  }
  if (candidateRun.assumptions.length > 0) {
    lines.push(`- **算子标定与估算假设**：${candidateRun.assumptions.join("；")}`);
  }

  lines.push(
    "",
    "## 5. 真机上线核对清单",
    `1. 启动后核对 vLLM-Ascend 日志中的 \`# GPU blocks\` / \`Available KV cache memory\` 是否落在预测区间 \`[${candidateRun.deployment.kvCapacity.usableBlocksRange[0]}, ${candidateRun.deployment.kvCapacity.usableBlocksRange[1]}]\` 块内（点估 \`${candidateRun.deployment.kvCapacity.usableBlocksPerDpLane}\` 块）。`,
    `2. 在冷前缀（关闭或清空 Prefix Cache）条件下重放本计划附带的相同 **${jobCount} 条**到达轨迹，同时采集整批吞吐与逐请求 TTFT / TPOT / 端到端延迟，核对局部变慢请求是否在业务 SLO 容忍范围内。`,
    "3. 若启用了 P/D 分池或短请求优先策略，核对 Mooncake 连接器拉取等待耗时、实际跨池 KV 传输带宽与 D 实例并发槽位/KV 块占用峰值。",
  );

  return lines.join("\n");
}

export function compareWorkbenchRunsV2(
  baseRun: WorkbenchSimulationRun,
  candidateRun: WorkbenchSimulationRun,
  options?: number | CompareWorkbenchRunsOptions,
): ComparisonReportV2 {
  const legacy = compareWorkbenchRuns(baseRun, candidateRun, options);
  return buildComparisonReportV2(baseRun, candidateRun, legacy, options);
}

export type {
  CompiledLayerSlice,
  CompiledStepClock,
  CompiledStepOperation,
  LocatedStepOperation,
  StepOpFamily,
} from "./stepLayerClock";
export * from "./workbenchContracts";
export * from "./workbenchV2Compare";
export * from "./workbenchV2Deployment";
export * from "./workbenchV2Ledger";
export * from "./workbenchV2Query";
export * from "./workbenchWorkerRuntime";
