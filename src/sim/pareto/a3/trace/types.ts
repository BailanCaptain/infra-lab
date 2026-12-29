import type { DeployPlanReport, KvCacheDtype, WeightPrecision } from "../../../modelspec/deployCalculator";
import type { AscendCalcCardId } from "../../../modelspec/deployCards";
import type { QuantDescriptionHint, ResolvedModelSource } from "../../../modelspec/modelResolution";
import type { PdDeployPlanReport } from "../../../modelspec/pdDeployCalculator";
import type { SupportedPdConnector } from "../../../modelspec/scriptImporter";
import type { AscendSupport } from "../../../modelspec/support";
import type { ModelSpec, QuantPrecisionMap } from "../../../modelspec/types";
import type { CudaGraphMode, RuleVersion } from "../../../rules/types";
import { sanitizeDiagnosticConnectorLabel } from "../../../shared/fastCredentialRedactor";
import type { Job, MixedStepTraceFrame, ShortRequestFirstPolicy } from "../events";
import type { StepBill } from "../operatorClock";
import type {
  PdAdmissionHoldSpan,
  PdGatewayConfig,
  PdGatewayPolicy,
  PdReservationEvent,
  PdTransferRecord,
  PdWorkerStepTraceFrame,
} from "../pdEvents";
import type {
  CompiledLayerSlice,
  CompiledStepClock,
  CompiledStepOperation,
  LocatedStepOperation,
} from "../stepLayerClock";
import type { PdBoundaryCheck, PdGatewayDecision, RankBinding, RoleDeployment } from "../workbenchContracts";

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
  readonly schedulingPolicy?: string;
  readonly batchJobSchedEnabled?: boolean;
  readonly kvRole?: "kv_producer" | "kv_consumer" | "kv_both";
  readonly cardId?: AscendCalcCardId;
  readonly weightPrecision?: WeightPrecision;
  readonly kvCacheDtype?: KvCacheDtype;
  readonly tpSize?: number;
  readonly dpSize?: number;
  readonly ppSize?: number;
  readonly pcpSize?: number;
  readonly dcpSize?: number;
  readonly dpLocalSize?: number | undefined;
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
  readonly decodeCardId?: AscendCalcCardId;
  readonly decodeWeightPrecision?: WeightPrecision;
  readonly decodeTotalDeviceGiB?: number | undefined;
  readonly decodeTpSize?: number;
  readonly decodeDpSize?: number;
  readonly decodeDpLocalSize?: number | undefined;
  readonly decodePpSize?: number;
  readonly decodePcpSize?: number;
  readonly decodeDcpSize?: number;
  readonly decodeEnableEp?: boolean;
  readonly decodeVisibleDevices?: readonly number[];
  readonly decodeMaxNumBatchedTokens?: number;
  readonly decodeMaxNumSeqs?: number;
  readonly decodeGpuMemoryUtilization?: number;
  readonly decodeMaxModelLen?: number;
  readonly decodeCudagraphMode?: CudaGraphMode;
  readonly decodeEnforceEager?: boolean;
  readonly decodeNumSpecTokens?: number;
  readonly decodeSpeculativeConfig?: Readonly<Record<string, unknown>>;
  readonly payloadGiBps?: number;
  /** P/D 跨池 KV 连接器（默认 MooncakeConnectorV1，支持 MooncakeLayerwiseConnector / NixlConnector）。 */
  readonly kvConnector?: SupportedPdConnector;
  /** 单逻辑 NPU 实际 OS 可见 HBM 上限（GiB，如 910B3=60.96、A3=61.27），独立于 gpu_memory_utilization。 */
  readonly totalDeviceGiB?: number | undefined;
  /** 已核验的 ModelSlim 权重检查点 revision（来自 modelslim.json；空字符串 "" 表示显式解除绑定回退均匀估算）。 */
  readonly weightRevision?: string | undefined;
  /** 从导入命令/跨池校验继承的导出阻断原因（经由 wb.cfg 与实验快照持久保留并由 deployPackTar 统一拦截）。 */
  readonly exportBlockReasons?: readonly string[] | undefined;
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
  /** Opt-in: include multimodal Vision Encoder (ViT + Merger/DeepStack + EC-Cache) in HBM budget. */
  readonly includeVisionEncoder?: boolean;
}

const ALLOWED_SUPPORTED_PD_CONNECTORS: Readonly<Record<string, SupportedPdConnector>> = Object.freeze({
  MooncakeConnectorV1: "MooncakeConnectorV1",
  MooncakeConnector: "MooncakeConnectorV1",
  MooncakeLayerwiseConnector: "MooncakeLayerwiseConnector",
  NixlConnector: "NixlConnector",
});

/**
 * Shared strict PD connector normalization used identically by CLI script parsing
 * (`workbenchTrace.ts`) and URL deep-link decoding (`urlCodecV25.ts`).
 */
export function normalizeSupportedPdConnector(raw: unknown): SupportedPdConnector | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return Object.hasOwn(ALLOWED_SUPPORTED_PD_CONNECTORS, trimmed)
    ? ALLOWED_SUPPORTED_PD_CONNECTORS[trimmed]!
    : null;
}

export const UNSUPPORTED_KV_CONNECTOR_PREFIX = "不支持的 P/D KV 连接器";

export function formatUnsupportedPdConnectorBlocker(rawConnector: string): string {
  const safeLabel = sanitizeDiagnosticConnectorLabel(rawConnector);
  return `${UNSUPPORTED_KV_CONNECTOR_PREFIX} "${safeLabel}"（仅支持 MooncakeConnectorV1 / MooncakeLayerwiseConnector / NixlConnector），已阻断动态回放与部署包导出`;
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
  readonly weightRevision?: string | undefined;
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
  readonly weightRevision?: string;
  readonly quantSource?: "verified-checkpoint" | "uploaded-description" | "uniform-estimate";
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
  /** Fact #4: vLLM-Ascend official version/hardware/feature support verdict (separate from capacity). */
  readonly ascendSupport?: {
    readonly primary: AscendSupport | null;
    readonly decode: AscendSupport | null;
  };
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
