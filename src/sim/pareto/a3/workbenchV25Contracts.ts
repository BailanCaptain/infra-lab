import type { Job } from "./events";
import type { InstanceId, LaneKey, PoolRole, RequestId, RunId, SlotLease } from "./workbenchContracts";
import type { WorkbenchConfigOverrides, WorkbenchDeploymentInput } from "./workbenchTrace";

export type * from "./aisBenchTypes";

/* ==========================================================================
   1. Core V25 Identity, State, Sweep & Worker Contracts (§4.1)
   Pure TypeScript only: zero React / DOM / Worker / URL dependencies.
   ========================================================================== */

export type Side = "A" | "B";
export type Stage = "deploy" | "live" | "perf";
export type Tier = "preview" | "full";
export type SweepJobKind = "sweep" | "isolated";

export type Axis =
  | { kind: "closed"; concurrency: number }
  | { kind: "open"; rate: number; burstiness: number; clientCap: number | null }
  | { kind: "trace"; traceKey: string }
  | { kind: "isolatedSingleReq"; sourceRunId: RunId; sourceReqId: RequestId; sourceKey?: string };

export type TimeRange = readonly [number, number];

export type Slo = {
  ttftMs: number | null;
  tpotMs: number | null;
  e2elMs: number | null;
  maxItlMs: number | null;
  singleToken: "zeroForSlo" | "exclude" | "fail";
  requireUntruncated: boolean;
};

export type Evidence =
  | { kind: "sim"; ledgerKey: string; clockRev: string; conditional: boolean }
  | { kind: "measured"; sourceKey: string; detail: "summary" | "client" | "trace" }
  | { kind: "physics"; reason: string; inputLen: number; outputLen: number }
  | { kind: "interpolation"; parents: readonly [string, string] }
  | { kind: "blocked" | "unsupported"; reasons: readonly string[] };

export interface SweepSeriesIdentity {
  readonly side: Side;
  readonly configKey: string;
  readonly cohortKey: string;
  readonly axisKind: Axis["kind"];
  readonly evidenceKind: Evidence["kind"];
  readonly conditional: boolean;
  readonly tier: Tier;
  readonly windowKey: string;
  readonly clockRevision: string;
  readonly sloKey: string;
  readonly seed?: number;
  readonly burstiness?: number;
  readonly clientCap?: number | null;
}

export type IsolatedCompareStateV25 =
  | { readonly kind: "idle" }
  | { readonly kind: "loading"; readonly parentRunId: RunId; readonly reqId: RequestId }
  | {
      readonly kind: "ready";
      readonly parentRunId: RunId;
      readonly reqId: RequestId;
      readonly pointId: string;
      readonly runId: RunId;
    }
  | { readonly kind: "error"; readonly code: string; readonly message: string }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface LoadPoint {
  id: string;
  experimentId: string;
  runId: RunId;
  side: Side;
  axis: Axis;
  tier: Tier;
  n: number | null;
  configKey: string;
  /** Cohort-stable workload identity (excludes varying sweep axis C / λ so adjacent points connect). */
  workloadKey: string;
  /** Explicit cohort identity shared by all points generated from the same ordered request set & discipline. */
  cohortKey?: string;
  /** Series provenance key shared by adjacent points eligible for continuous polyline connection. */
  seriesKey?: string;
  evidence: Evidence;
  /** Discriminated capability gate result when available. */
  capability?: DeploymentCapabilityV25;
  reportKey: string | null;
}

export interface Focus {
  pointId: string;
  runId: RunId;
  reqId: RequestId | null;
  eventId: string | null;
  intervalIndex: number | null;
  lane: LaneKey | null;
  stepIndex: number | null;
  rank: number | null;
  layer: number | null;
  opIndex: number | null;
  clockMs: number;
  rangeMs: TimeRange;
}

export interface WorkbenchV25State {
  experimentId: string;
  revision: number;
  stage: Stage;
  side: Side;
  activeLoadPoint: LoadPoint | null;
  focus: Focus | null;
  mode: "fleet" | "follow" | "isolatedCompare";
  align: "absolute" | "sent" | "phase";
  parents: readonly Focus[];
  playing: boolean;
  origin: { pointId: string; metric: string; column: string; scrollTop: number } | null;
}

export interface SweepInput {
  jobId: string;
  revision: number;
  experimentId: string;
  side: Side;
  /** Optional namespace selector; `"isolated"` jobs never cancel or supersede normal A/B sweeps. */
  jobKind?: SweepJobKind;
  /** Optional explicit consent flag for tight-budget conditional simulation. */
  acceptTightBudgetRisk?: boolean;
  deployment: Omit<WorkbenchDeploymentInput, "jobs">;
  jobs: readonly (Job & { sourceKey: string })[];
  axes: readonly Axis[];
  seed: number;
  tier: Tier;
  slo: Slo;
}

export const SWEEP_SIM_SUMMARY_KEYS = [
  "outputTokPerSec",
  "goodputReqPerSec",
  "ttftP95Ms",
  "tpotP95Ms",
  "e2elP95Ms",
  "itlP95Ms",
  "itlP99Ms",
  "passed",
  "failed",
  "preemptions",
  "peakBlocks",
] as const;

export const SWEEP_PHYSICS_SUMMARY_KEYS = [
  "estimatedTtftMs",
  "estimatedTpotMs",
  "estimatedThroughputTokPerSec",
  "maxSupportedConcurrency",
  "estimatedKvTransferMs",
] as const;

export type SweepSimSummaryKey = (typeof SWEEP_SIM_SUMMARY_KEYS)[number];
export type SweepPhysicsSummaryKey = (typeof SWEEP_PHYSICS_SUMMARY_KEYS)[number];
export type SweepSummaryKey = SweepSimSummaryKey | SweepPhysicsSummaryKey;

/**
 * Fixed summary key set for sweep point replies (§4.1).
 * Non-applicable keys MUST be `null` (never borrow sim keys for physics estimates).
 */
export interface SweepPointSummary {
  readonly outputTokPerSec: number | null;
  readonly goodputReqPerSec: number | null;
  readonly ttftP95Ms: number | null;
  readonly tpotP95Ms: number | null;
  readonly e2elP95Ms: number | null;
  readonly itlP95Ms: number | null;
  readonly itlP99Ms: number | null;
  readonly passed: number | null;
  readonly failed: number | null;
  readonly preemptions: number | null;
  readonly peakBlocks: number | null;
  readonly estimatedTtftMs: number | null;
  readonly estimatedTpotMs: number | null;
  readonly estimatedThroughputTokPerSec: number | null;
  readonly maxSupportedConcurrency: number | null;
  readonly estimatedKvTransferMs: number | null;
}

export const SWEEP_ERROR_CODES = Object.freeze({
  INVALID_INPUT: "INVALID_INPUT",
  LEDGER_MISMATCH: "LEDGER_MISMATCH",
  CANCELLED: "CANCELLED",
  INTERNAL_ERROR: "INTERNAL_ERROR",
} as const);

export type SweepCommand =
  | { type: "start"; input: SweepInput }
  | { type: "cancel"; jobId: string; revision: number }
  | { type: "hydrate" | "release"; jobId: string; revision: number; pointId: string };

export type SweepReply = { jobId: string; revision: number; side: Side } & (
  | { type: "point"; point: LoadPoint; summary: SweepPointSummary }
  | { type: "ready"; pointId: string; runId: RunId; ledgerKey: string }
  | { type: "done" | "cancelled"; finished: number }
  | { type: "error"; pointId: string | null; code: string; message: string }
);

/* ==========================================================================
   2. Stage 01 Deployment Placement Projection Contract (§3.1–§3.4, §6.1)
   ========================================================================== */

export type CapabilityTierV25 = "sim" | "physics" | "blocked";

export interface LengthPairV25 {
  readonly inputLen: number;
  readonly outputLen: number;
}

/**
 * Discriminated capability gate contract (P1-11):
 * strictly separates hard `blocked`, unaccepted tight-budget `requiresConsent`,
 * discrete-event `sim` (with `conditional`), closed-loop `physics` estimation,
 * and `unsupported` (e.g. open-loop/trace/isolated without operator clock).
 */
export type DeploymentCapabilityV25 =
  | { readonly kind: "blocked"; readonly reasons: readonly string[]; readonly conditional?: false }
  | {
      readonly kind: "requiresConsent";
      readonly assumptions: readonly string[];
      readonly reasons: readonly string[];
      readonly conditional?: false;
    }
  | { readonly kind: "sim"; readonly conditional: boolean; readonly reasons?: readonly string[] }
  | {
      readonly kind: "physics";
      readonly reasons: readonly string[];
      readonly conditional: boolean;
      readonly representative?: LengthPairV25;
    }
  | {
      readonly kind: "unsupported";
      readonly reasons: readonly string[];
      readonly conditional: boolean;
    };

export type BackboneSegmentKindV25 = "embedding" | "dense" | "moe" | "lm-head" | "mtp";

export interface BackboneSegmentV25 {
  readonly id: string;
  readonly kind: BackboneSegmentKindV25;
  readonly label: string;
  readonly layerRange: readonly [number, number] | null;
  readonly layerCount: number;
  readonly attentionKind: string | null;
  readonly numAttentionHeads: number | null;
  readonly routedExperts: number | null;
  readonly activeExpertsPerToken: number | null;
  readonly sharedExperts: number | null;
  readonly indexerLayers: readonly number[];
  readonly tiedWithSegmentId: string | null;
  readonly status: "active" | "structural-only" | "disabled";
  readonly paramCount: number | null;
}

export type TensorProjectionShardKindV25 =
  | "replicated"
  | "column-sharded"
  | "row-sharded"
  | "expert-sharded"
  | "unknown";

export interface TensorProjectionSliceV25 {
  readonly role: string;
  readonly label: string;
  readonly columnGroup: "attention" | "ffn" | "routed-experts" | "shared-expert" | "other";
  readonly shardKind: TensorProjectionShardKindV25;
  readonly globalShape: readonly number[] | null;
  readonly localShape: readonly number[] | null;
  readonly precision: string;
  readonly isFallbackFloat: boolean;
  readonly sliceFraction: readonly [number, number] | null;
  readonly localBytes: number | null;
  readonly unknownReason: string | null;
}

export interface DeploymentRankMemberV25 {
  readonly memberId: string;
  readonly pool: PoolRole;
  readonly instanceId: InstanceId;
  readonly node: number;
  readonly card: number;
  readonly die: number;
  readonly rank: number;
  readonly deviceIndex: number;
  readonly tp: number;
  readonly dp: number;
  readonly pp: number;
  readonly ep: number;
  readonly pcp: number;
  readonly layerRange: readonly [number, number];
  readonly hasEmbedding: boolean;
  readonly hasLmHead: boolean;
  /** Half-open expert range `[start, end)` when EP applies or experts are mapped; null if dense/unmapped. */
  readonly expertRange: readonly [number, number] | null;
  readonly redundantExperts: number;
  readonly expertMappingStatus: "known" | "unknown";
  readonly expertUnknownReason: string | null;
  readonly projections: readonly TensorProjectionSliceV25[];
  readonly precision: string;
  readonly isBottleneck: boolean;
  readonly templateId: string;
}

export interface DeploymentShardTemplateV25 {
  readonly templateId: string;
  readonly equivalenceKey: string;
  readonly pool: PoolRole;
  readonly label: string;
  readonly memberIds: readonly string[];
  readonly memberCount: number;
  readonly representativeMemberId: string;
  readonly layerRange: readonly [number, number];
  readonly hasEmbedding: boolean;
  readonly hasLmHead: boolean;
  readonly expertRangeSummary: string | null;
  readonly precision: string;
  readonly isBottleneck: boolean;
  readonly bottleneckReason: string | null;
  readonly commDomainSummary: string;
}

export type HbmBudgetSegmentKindV25 =
  | "weight"
  | "runtime"
  | "kv-pool"
  | "fixed-state"
  | "unsplit-budget"
  | "unbudgeted-reserve"
  | "overflow";

export interface HbmBudgetSegmentV25 {
  readonly kind: HbmBudgetSegmentKindV25;
  readonly label: string;
  readonly bytes: number;
  readonly gib: number;
}

export interface HbmBudgetV25 {
  readonly scopeLabel: string;
  readonly pool: PoolRole;
  readonly totalHbmBytes: number;
  readonly requestedBudgetBytes: number;
  readonly weightBytes: number;
  readonly runtimeBytes: number;
  readonly kvPoolBytes: number;
  readonly unbudgetedBytes: number;
  /** Post-KV graph/capture pool budget bracket inside unbudgeted reserve (never added to total HBM length). */
  readonly postKvGraphBytes: number;
  readonly postKvExceedsUnbudgeted: boolean;
  readonly overflowBytes: number;
  readonly segments: readonly HbmBudgetSegmentV25[];
  readonly floatFallbackModuleCount: number;
  readonly floatFallbackExtraBytes: number;
  readonly kvBlockSizeTokens: number;
  readonly kvBytesPerBlock: number;
  /** Whole-block usable KV bytes (kept distinct from raw kvPoolBytes). */
  readonly usableKvBytes: number;
}

export interface KvAdmissionV25 {
  readonly pool: PoolRole;
  readonly scopeLabel: string;
  readonly maxModelLen: number;
  readonly blockSizeTokens: number;
  readonly kvBytesPerBlock: number;
  readonly usableBlocksPoint: number;
  /** Modeled estimation bounds `[low, high]`; not a statistical confidence interval. */
  readonly usableBlocksRange: readonly [number, number];
  readonly requiredBlocksForMaxLen: number;
  readonly longestJobTokens: number | null;
  readonly requiredBlocksForLongestJob: number | null;
  /** Observed replay peak blocks (`null` before replay; never substituted with longestJob blocks). */
  readonly observedPeakBlocks: number | null;
  readonly deficitBlocks: number;
  readonly deficitBytes: number;
  readonly oomStatus: "fits" | "tight_budget_oom_risk" | "oom" | "blocked";
  readonly scaleDomainMaxBlocks: number;
}

export interface DeploymentPrescriptionV25 {
  readonly id: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly disabledReason: string | null;
  readonly patch: Partial<WorkbenchConfigOverrides>;
  /** Baseline configKey against which this prescription was verified (for idempotent application). */
  readonly baseConfigKey?: string;
  /** Full verified target overrides to apply idempotently without re-patching relative to Side A. */
  readonly targetOverrides?: Partial<WorkbenchConfigOverrides>;
  readonly changeCount: number;
  readonly changeSummary: string;
  readonly projectedUsableBlocksPoint: number | null;
  readonly projectedUsableBlocksRange: readonly [number, number] | null;
  readonly projectedRequiredBlocks: number | null;
  readonly tradeOff: string;
  readonly requiresEmpiricalVerification: boolean;
}

export type CommBracketKindV25 = "tp-allreduce" | "ep-dispatch-combine" | "pp-p2p" | "dp-sync" | "pd-kv-pull";

export interface CommBracketV25 {
  readonly id: string;
  readonly kind: CommBracketKindV25;
  readonly label: string;
  readonly pool: PoolRole | "cross-pool";
  readonly memberIds: readonly string[];
  readonly logicalOp: string;
  readonly candidateInterconnect: string;
  readonly physicalDomainVerified: boolean;
  readonly direction: "bidirectional" | "p-to-d" | "d-to-p" | "stage-forward";
}

export interface DeploymentIssueV25 {
  readonly id: string;
  readonly severity: "blocker" | "warning" | "info";
  readonly pool: PoolRole | "cross-pool";
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly actionPrescriptionId: string | null;
}

export interface DeploymentProjectionV25 {
  readonly revision: number;
  readonly configKey: string;
  readonly modelDisplayName: string;
  readonly modelOriginRepo: string | null;
  readonly modelOriginRevision: string | null;
  readonly ruleVersion: string;
  readonly topology: "mixed" | "pd";
  readonly totalLogicalDevices: number;
  readonly totalPhysicalCards: number;
  readonly headline: string;
  readonly headlineSecondary: string;
  readonly selectedLayerIndex: number;
  readonly capabilityTier: CapabilityTierV25;
  readonly capabilityReason: string | null;
  readonly capability?: DeploymentCapabilityV25;
  readonly backboneSegments: readonly BackboneSegmentV25[];
  readonly shardTemplates: readonly DeploymentShardTemplateV25[];
  readonly rankMembers: readonly DeploymentRankMemberV25[];
  readonly selectedMember: DeploymentRankMemberV25 | null;
  readonly useAuditListMode: boolean;
  readonly hbmBudget: HbmBudgetV25;
  readonly poolHbmBudgets: Readonly<Partial<Record<PoolRole, HbmBudgetV25>>>;
  readonly kvAdmission: KvAdmissionV25;
  readonly poolKvAdmissions: Readonly<Partial<Record<PoolRole, KvAdmissionV25>>>;
  readonly prescriptions: readonly DeploymentPrescriptionV25[];
  readonly commBrackets: readonly CommBracketV25[];
  readonly issues: readonly DeploymentIssueV25[];
}

/* ==========================================================================
   3. Stage 02 Live Runtime Score Snapshot Contract (§1.1–§1.3, §6.1)
   ========================================================================== */

export type ScoreRowKindV25 =
  | "ingressQueue"
  | "prefillInstance"
  | "handoff"
  | "decodeInstance"
  | "mixedInstance"
  | "outputStream"
  | "requestRuler";

export type ScoreInstanceStateV25 = "prefill" | "decode" | "mixed" | "idle" | "holding" | "transferring";

export interface ScoreKvBreakdownV25 {
  /** Deduplicated total occupied blocks across the displayed scope. Never add heldBlocks on top. */
  readonly usedBlocks: number;
  readonly totalBlocks: number;
  readonly activeBlocks: number | null;
  readonly heldBlocks: number | null;
  readonly receivingBlocks: number | null;
  readonly growthReservedBlocks: number | null;
  readonly freeBlocks: number;
  readonly breakdownCollected: boolean;
  readonly tightestLaneUsedBlocks: number | null;
  readonly tightestLaneTotalBlocks: number | null;
  readonly focusedLaneIndex: number | null;
  readonly focusedLaneUsedBlocks: number | null;
  readonly focusedLaneTotalBlocks: number | null;
}

export type ScoreTimelineSegmentKindV25 =
  | "compute-prefill"
  | "compute-decode"
  | "compute-mixed"
  | "wait"
  | "kv-hold"
  | "transfer-payload"
  | "control-event"
  | "output-token";

export interface ScoreTimelineSegmentV25 {
  readonly eventId: string;
  readonly kind: ScoreTimelineSegmentKindV25;
  /** Half-open `[startMs, endMs)` exact floating-point interval in simulation ms. */
  readonly startMs: number;
  readonly endMs: number;
  readonly reqId: RequestId | null;
  readonly reqIds: readonly RequestId[];
  readonly lane: LaneKey | null;
  readonly stepIndex: number | null;
  readonly isSubPixelPoint: boolean;
  readonly label: string | null;
}

export interface ScoreRowV25 {
  readonly rowId: string;
  readonly kind: ScoreRowKindV25;
  readonly label: string;
  readonly instanceId: InstanceId | null;
  readonly pool: PoolRole | null;
  readonly hardwareAddressLabel: string | null;
  readonly state: ScoreInstanceStateV25 | null;
  readonly stateLabel: string | null;
  readonly usedSeqs: number | null;
  readonly maxSeqs: number | null;
  readonly heldSeqs: number | null;
  readonly usedStateSlots: number | null;
  readonly totalStateSlots: number | null;
  readonly kv: ScoreKvBreakdownV25 | null;
  readonly isFocusedRow: boolean;
  readonly isCompressedSummary: boolean;
  readonly segments: readonly ScoreTimelineSegmentV25[];
}

export interface ScoreQueueSummaryV25 {
  readonly queueId: string;
  readonly kind: "ingress" | "handoff";
  readonly instanceId: InstanceId | null;
  readonly totalCount: number;
  readonly headReqId: RequestId | null;
  readonly nextReqId: RequestId | null;
  readonly remainingCount: number;
  readonly allReqIds: readonly RequestId[];
}

export interface ScoreFocusedOutputEventV25 {
  readonly eventId: string;
  readonly timeMs: number;
  readonly tokenCount: number | null;
  readonly intervalIndex: number | null;
  readonly itlMs: number | null;
}

export interface ScoreFocusedPhaseSegmentV25 {
  readonly eventId: string;
  readonly phase: string;
  readonly rowId: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly lane: LaneKey | null;
  readonly stepIndex: number | null;
}

export interface ScoreCrossRowTransitionV25 {
  readonly eventId: string;
  readonly fromRowId: string;
  readonly toRowId: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly kind: "handoff-read" | "handoff-payload" | "handoff-ack" | "route";
}

export interface ScoreFocusedRequestPathV25 {
  readonly reqId: RequestId;
  readonly sourceKey: string;
  readonly label: string;
  readonly sentMs: number;
  readonly firstTokenMs: number | null;
  readonly completedMs: number | null;
  readonly ttftMsSoFar: number | null;
  readonly ttftFinal: boolean;
  readonly e2elMsSoFar: number | null;
  readonly e2elFinal: boolean;
  readonly tpotMsSoFar: number | null;
  readonly tpotFinal: boolean;
  readonly outputEvents: readonly ScoreFocusedOutputEventV25[];
  readonly phaseSegments: readonly ScoreFocusedPhaseSegmentV25[];
  readonly crossRowTransitions: readonly ScoreCrossRowTransitionV25[];
  readonly contentionSummary: string | null;
}

export interface ScoreHandoffWaitBreakdownV25 {
  readonly totalWaitMs: number;
  readonly behindOtherHeadsMs: number;
  readonly linkBusyByOthersMs: number;
  readonly blockedAtHeadByTargetMs: number;
  readonly overlapUnionMs: number;
  readonly uncoveredMs: number;
  /** Bitmask for overlapping wait reasons; 0 when cleanly partitioned into mutually exclusive segments. */
  readonly overlapMask: number;
  readonly isSettled: boolean;
}

export interface ScoreActiveHandoffV25 {
  readonly reqId: RequestId;
  readonly sourceInstanceId: InstanceId;
  readonly targetInstanceId: InstanceId | null;
  readonly transferId: number | null;
  readonly sourceBlocks: number;
  readonly targetBlocks: number;
  readonly payloadTargetBlocks: number;
  readonly growthReservedBlocks: number;
  readonly payloadBytes: number;
  readonly linkActiveGiBps: number;
  readonly linkCapacityGiBps: number;
  readonly readIssuedMs: number | null;
  readonly payloadStartMs: number | null;
  readonly payloadEndMs: number | null;
  readonly ackDoneMs: number | null;
  /** True strictly when `payloadStartMs <= clockMs < payloadEndMs`. */
  readonly isPayloadActiveAtClock: boolean;
  readonly nextReleaserReqId: RequestId | null;
  readonly nextReleaserMs: number | null;
  readonly waitBreakdown: ScoreHandoffWaitBreakdownV25 | null;
}

export interface ScoreMetricsSoFarV25 {
  readonly clockMs: number;
  readonly outputTokPerSec: number | null;
  readonly completedCount: number;
  readonly inFlightCount: number;
  readonly totalRequests: number;
  readonly focusedTtftMs: number | null;
  readonly focusedCurrentItlMs: number | null;
}

export interface ScoreLayerLensTargetV25 {
  readonly runId: RunId;
  readonly lane: LaneKey;
  readonly stepIndex: number;
  readonly stepRangeMs: TimeRange;
  readonly parentRangeMs: TimeRange;
  readonly zoomScale: "s" | "ms" | "us";
  readonly zoomFactor: number;
  readonly layerIndex: number | null;
  readonly opIndex: number | null;
  readonly reqId: RequestId | null;
  readonly intervalIndex: number | null;
}

export interface ScoreSnapshotV25 {
  readonly runId: RunId;
  readonly pointId: string;
  readonly clockMs: number;
  readonly viewRangeMs: TimeRange;
  readonly headline: string;
  readonly headlineReadings: string;
  readonly rows: readonly ScoreRowV25[];
  readonly queues: readonly ScoreQueueSummaryV25[];
  readonly focusedRequestPath: ScoreFocusedRequestPathV25 | null;
  readonly isolatedBaselinePath: ScoreFocusedRequestPathV25 | null;
  readonly activeHandoff: ScoreActiveHandoffV25 | null;
  readonly slotLeases: readonly SlotLease[];
  readonly metricsSoFar: ScoreMetricsSoFarV25;
  readonly layerLensTarget: ScoreLayerLensTargetV25 | null;
}

/* ==========================================================================
   4. Stage 02 Five-Tier Pixel Geometry & Whitespace Contract (§2.1–§2.2)
   Pure CSS-px layout math with zero DOM / ResizeObserver dependencies.
   ========================================================================== */

export type ScoreViewportTier = 1280 | 1440 | 1680 | 1920 | 2560;

export const SCORE_VIEWPORT_TIERS: readonly ScoreViewportTier[] = [1280, 1440, 1680, 1920, 2560] as const;

export interface ScoreBandRectV25 {
  readonly y0: number;
  readonly y1: number;
  readonly height: number;
}

export interface ScoreLayoutSpecV25 {
  readonly width: number;
  readonly height: number;
  readonly widthTier: ScoreViewportTier;
  readonly heightTier: ScoreViewportTier;
  readonly isCompactScroll: boolean;
  readonly siteNavRawHeight: number;
  /** `N = max(52, siteNavRawHeight)` */
  readonly siteNavReservedHeight: number;
  /** `N - siteNavRawHeight` top padding inside border-box */
  readonly siteNavTopGapHeight: number;
  readonly topBarHeight: number;
  readonly bottomBarHeight: number;
  /** `Hwork = height - N` */
  readonly workAreaHeight: number;
  /** `Hc = Hwork - 96` */
  readonly contentHeight: number;
  /** Total height of all 02 content bands (`=== contentHeight` when non-scrolling). */
  readonly contentBandsTotalHeight: number;
  /** Horizontal geometry: `timeStartX = marginX + anchorWidth + anchorGap`, `timeWidth = width - marginX - timeStartX`. */
  readonly marginX: number;
  readonly anchorWidth: number;
  readonly anchorGap: number;
  readonly timeStartX: number;
  readonly timeWidth: number;
  /** Vertical band heights (CSS px). */
  readonly headlineHeight: number;
  readonly timeAxisHeight: number;
  readonly ingressQueueHeight: number;
  readonly machineRowHeight: number;
  readonly prefillPoolHeight: number;
  readonly handoffHeight: number;
  readonly decodePoolHeight: number;
  readonly outputStreamHeight: number;
  readonly requestRulerHeight: number;
  /** Absolute y-coordinates from viewport top (`0..height` when non-scrolling). */
  readonly bands: {
    readonly siteNav: ScoreBandRectV25;
    readonly topBar: ScoreBandRectV25;
    readonly headline: ScoreBandRectV25;
    readonly timeAxis: ScoreBandRectV25;
    readonly ingressQueue: ScoreBandRectV25;
    readonly prefillPool: ScoreBandRectV25;
    readonly handoff: ScoreBandRectV25;
    readonly decodePool: ScoreBandRectV25;
    readonly outputStream: ScoreBandRectV25;
    readonly requestRuler: ScoreBandRectV25;
    readonly bottomBar: ScoreBandRectV25;
  };
  /** §2.2 16×16-grid guaranteed whitespace budget for default 4P4D score. */
  readonly whitespaceBudget: {
    readonly machineFullEmptyBands: number;
    readonly nonMachineEmptyBands: number;
    readonly nonMachineBandBreakdown: {
      readonly headline: number;
      readonly timeAxis: number;
      readonly ingressQueue: number;
      readonly handoff: number;
      readonly outputStream: number;
      readonly requestRuler: number;
    };
    readonly gridCols: number;
    readonly timeGridCols: number;
    readonly guaranteedCleanCells4P4D: number;
    readonly guaranteedViewportWhitespaceRatio: number;
    readonly guaranteedWorkAreaWhitespaceRatio: number;
  };
}

interface ScoreTierPreset {
  readonly tier: ScoreViewportTier;
  readonly defaultSiteNavHeight: number;
  readonly marginX: number;
  readonly anchorWidth: number;
  readonly headlineHeight: number;
  readonly timeAxisHeight: number;
  readonly ingressQueueHeight: number;
  readonly machineRowHeight: number;
  readonly handoffHeight: number;
  readonly outputStreamHeight: number;
  readonly baseRequestRulerHeight: number;
  readonly machineFullEmptyBands: number;
  readonly nonMachineBandBreakdown: {
    readonly headline: number;
    readonly timeAxis: number;
    readonly ingressQueue: number;
    readonly handoff: number;
    readonly outputStream: number;
    readonly requestRuler: number;
  };
  readonly nonMachineEmptyBands: number;
  readonly minContentHeight: number;
}

const SCORE_ANCHOR_GAP_PX = 24;
const SCORE_TOP_BAR_HEIGHT_PX = 48;
const SCORE_BOTTOM_BAR_HEIGHT_PX = 48;
const SCORE_MIN_SITE_NAV_RESERVED_PX = 52;
const SCORE_COMPACT_MIN_RULER_1280_PX = 56;
const SCORE_DEFAULT_POOL_ROWS = 4;

const SCORE_TIER_PRESETS: readonly ScoreTierPreset[] = [
  {
    tier: 1280,
    defaultSiteNavHeight: 44,
    marginX: 24,
    anchorWidth: 288,
    headlineHeight: 64,
    timeAxisHeight: 32,
    ingressQueueHeight: 32,
    machineRowHeight: 48,
    handoffHeight: 48,
    outputStreamHeight: 32,
    baseRequestRulerHeight: 60,
    machineFullEmptyBands: 1,
    nonMachineBandBreakdown: {
      headline: 2,
      timeAxis: 0,
      ingressQueue: 0,
      handoff: 2,
      outputStream: 0,
      requestRuler: 1,
    },
    nonMachineEmptyBands: 5,
    minContentHeight: 652,
  },
  {
    tier: 1440,
    defaultSiteNavHeight: 44,
    marginX: 32,
    anchorWidth: 312,
    headlineHeight: 80,
    timeAxisHeight: 48,
    ingressQueueHeight: 48,
    machineRowHeight: 48,
    handoffHeight: 64,
    outputStreamHeight: 48,
    baseRequestRulerHeight: 80,
    machineFullEmptyBands: 1,
    nonMachineBandBreakdown: {
      headline: 2,
      timeAxis: 1,
      ingressQueue: 1,
      handoff: 2,
      outputStream: 1,
      requestRuler: 2,
    },
    nonMachineEmptyBands: 9,
    minContentHeight: 752,
  },
  {
    tier: 1680,
    defaultSiteNavHeight: 44,
    marginX: 40,
    anchorWidth: 336,
    headlineHeight: 80,
    timeAxisHeight: 48,
    ingressQueueHeight: 48,
    machineRowHeight: 64,
    handoffHeight: 64,
    outputStreamHeight: 48,
    baseRequestRulerHeight: 102,
    machineFullEmptyBands: 2,
    nonMachineBandBreakdown: {
      headline: 2,
      timeAxis: 1,
      ingressQueue: 1,
      handoff: 2,
      outputStream: 1,
      requestRuler: 2,
    },
    nonMachineEmptyBands: 9,
    minContentHeight: 902,
  },
  {
    tier: 1920,
    defaultSiteNavHeight: 50,
    marginX: 48,
    anchorWidth: 360,
    headlineHeight: 96,
    timeAxisHeight: 48,
    ingressQueueHeight: 48,
    machineRowHeight: 64,
    handoffHeight: 64,
    outputStreamHeight: 48,
    baseRequestRulerHeight: 116,
    machineFullEmptyBands: 2,
    nonMachineBandBreakdown: {
      headline: 2,
      timeAxis: 1,
      ingressQueue: 1,
      handoff: 2,
      outputStream: 1,
      requestRuler: 2,
    },
    nonMachineEmptyBands: 9,
    minContentHeight: 932,
  },
  {
    tier: 2560,
    defaultSiteNavHeight: 56,
    marginX: 64,
    anchorWidth: 424,
    headlineHeight: 112,
    timeAxisHeight: 64,
    ingressQueueHeight: 64,
    machineRowHeight: 96,
    handoffHeight: 80,
    outputStreamHeight: 64,
    baseRequestRulerHeight: 136,
    machineFullEmptyBands: 3,
    nonMachineBandBreakdown: {
      headline: 3,
      timeAxis: 1,
      ingressQueue: 1,
      handoff: 2,
      outputStream: 1,
      requestRuler: 2,
    },
    nonMachineEmptyBands: 10,
    minContentHeight: 1288,
  },
] as const;

function makeBand(y0: number, height: number): ScoreBandRectV25 {
  return { y0, y1: y0 + height, height };
}

function defaultSiteNavForWidth(width: number): number {
  if (width >= 2560) return 56;
  if (width >= 1920) return 50;
  return 44;
}

/**
 * Resolve the V25 five-tier Score layout geometry (§2.1 & §2.2).
 *
 * - Horizontal tier: largest design width `<= width` (clamped to `1280` below 1280).
 * - Vertical tier: highest tier whose full band set fits inside `Hc = (height - N) - 96`,
 *   independent of width tier. Remaining height is added to `requestRulerHeight`.
 * - Special §2.1 rule: at 800 px height with 56 px actual SiteNav (`Hc = 648`),
 *   `requestRulerHeight` shrinks from 60 to 56 without triggering vertical scroll.
 * - Below the five tiers (`Hc < 648`), `isCompactScroll = true` with `machineRowHeight >= 48`.
 */
export function resolveScoreLayoutSpecV25(
  width: number,
  height: number,
  siteNavHeight?: number,
): ScoreLayoutSpecV25 {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 1280;
  const safeHeight = Number.isFinite(height) && height > 0 ? height : 800;
  const rawNav =
    siteNavHeight !== undefined && Number.isFinite(siteNavHeight) && siteNavHeight >= 0
      ? siteNavHeight
      : defaultSiteNavForWidth(safeWidth);

  const siteNavReservedHeight = Math.max(SCORE_MIN_SITE_NAV_RESERVED_PX, rawNav);
  const siteNavTopGapHeight = siteNavReservedHeight - rawNav;
  const workAreaHeight = Math.max(0, safeHeight - siteNavReservedHeight);
  const contentHeight = Math.max(0, workAreaHeight - SCORE_TOP_BAR_HEIGHT_PX - SCORE_BOTTOM_BAR_HEIGHT_PX);

  // Horizontal tier: largest tier <= safeWidth
  let hPreset: ScoreTierPreset = SCORE_TIER_PRESETS[0]!;
  for (const preset of SCORE_TIER_PRESETS) {
    if (safeWidth >= preset.tier) {
      hPreset = preset;
    }
  }

  // Vertical tier: highest tier fitting inside contentHeight (independent of horizontal tier)
  const base1280 = SCORE_TIER_PRESETS[0]!;
  const fixedNonRuler1280 = base1280.minContentHeight - base1280.baseRequestRulerHeight; // 592
  const compactMinFit1280 = fixedNonRuler1280 + SCORE_COMPACT_MIN_RULER_1280_PX; // 648

  let vPreset: ScoreTierPreset = base1280;
  let isCompactScroll = false;
  let requestRulerHeight = base1280.baseRequestRulerHeight;

  if (contentHeight < compactMinFit1280) {
    isCompactScroll = true;
    vPreset = base1280;
    requestRulerHeight = base1280.baseRequestRulerHeight;
  } else {
    let matched: ScoreTierPreset | null = null;
    for (const preset of SCORE_TIER_PRESETS) {
      if (contentHeight >= preset.minContentHeight) {
        matched = preset;
      }
    }
    if (matched !== null) {
      vPreset = matched;
      const extraHeight = contentHeight - matched.minContentHeight;
      requestRulerHeight = matched.baseRequestRulerHeight + extraHeight;
    } else {
      // 648 <= contentHeight < 652 (e.g., 1280x800 with 56px actual SiteNav -> ruler 56..59)
      vPreset = base1280;
      requestRulerHeight = contentHeight - fixedNonRuler1280;
    }
  }

  const marginX = hPreset.marginX;
  const anchorWidth = hPreset.anchorWidth;
  const anchorGap = SCORE_ANCHOR_GAP_PX;
  const timeStartX = marginX + anchorWidth + anchorGap;
  const timeWidth = Math.max(0, safeWidth - marginX - timeStartX);

  const prefillPoolHeight = vPreset.machineRowHeight * SCORE_DEFAULT_POOL_ROWS;
  const decodePoolHeight = vPreset.machineRowHeight * SCORE_DEFAULT_POOL_ROWS;
  const contentBandsTotalHeight =
    vPreset.headlineHeight +
    vPreset.timeAxisHeight +
    vPreset.ingressQueueHeight +
    prefillPoolHeight +
    vPreset.handoffHeight +
    decodePoolHeight +
    vPreset.outputStreamHeight +
    requestRulerHeight;

  const siteNav = makeBand(0, siteNavReservedHeight);
  const topBar = makeBand(siteNav.y1, SCORE_TOP_BAR_HEIGHT_PX);
  const headline = makeBand(topBar.y1, vPreset.headlineHeight);
  const timeAxis = makeBand(headline.y1, vPreset.timeAxisHeight);
  const ingressQueue = makeBand(timeAxis.y1, vPreset.ingressQueueHeight);
  const prefillPool = makeBand(ingressQueue.y1, prefillPoolHeight);
  const handoff = makeBand(prefillPool.y1, vPreset.handoffHeight);
  const decodePool = makeBand(handoff.y1, decodePoolHeight);
  const outputStream = makeBand(decodePool.y1, vPreset.outputStreamHeight);
  const requestRuler = makeBand(outputStream.y1, requestRulerHeight);
  const bottomBarY0 = isCompactScroll
    ? Math.max(topBar.y1, safeHeight - SCORE_BOTTOM_BAR_HEIGHT_PX)
    : requestRuler.y1;
  const bottomBar = makeBand(bottomBarY0, SCORE_BOTTOM_BAR_HEIGHT_PX);

  // §2.2 16×16-grid guaranteed whitespace calculation for default 4P4D (8 machine rows)
  const gridCols = Math.floor(safeWidth / 16);
  const timeGridCols = Math.floor(Math.max(0, safeWidth - timeStartX) / 16);
  const fullBandCleanCols = Math.max(0, gridCols - 4);
  const timeBandCleanCols = Math.max(0, timeGridCols - 4);
  const k = vPreset.machineFullEmptyBands;
  const b = vPreset.nonMachineEmptyBands;
  const guaranteedCleanCells4P4D = 8 * (k * fullBandCleanCols + timeBandCleanCols) + b * fullBandCleanCols;
  const cleanAreaPx = guaranteedCleanCells4P4D * 256;
  const viewportAreaPx = safeWidth * safeHeight;
  const workAreaPx = safeWidth * workAreaHeight;

  return {
    width: safeWidth,
    height: safeHeight,
    widthTier: hPreset.tier,
    heightTier: vPreset.tier,
    isCompactScroll,
    siteNavRawHeight: rawNav,
    siteNavReservedHeight,
    siteNavTopGapHeight,
    topBarHeight: SCORE_TOP_BAR_HEIGHT_PX,
    bottomBarHeight: SCORE_BOTTOM_BAR_HEIGHT_PX,
    workAreaHeight,
    contentHeight,
    contentBandsTotalHeight,
    marginX,
    anchorWidth,
    anchorGap,
    timeStartX,
    timeWidth,
    headlineHeight: vPreset.headlineHeight,
    timeAxisHeight: vPreset.timeAxisHeight,
    ingressQueueHeight: vPreset.ingressQueueHeight,
    machineRowHeight: vPreset.machineRowHeight,
    prefillPoolHeight,
    handoffHeight: vPreset.handoffHeight,
    decodePoolHeight,
    outputStreamHeight: vPreset.outputStreamHeight,
    requestRulerHeight,
    bands: {
      siteNav,
      topBar,
      headline,
      timeAxis,
      ingressQueue,
      prefillPool,
      handoff,
      decodePool,
      outputStream,
      requestRuler,
      bottomBar,
    },
    whitespaceBudget: {
      machineFullEmptyBands: k,
      nonMachineEmptyBands: b,
      nonMachineBandBreakdown: vPreset.nonMachineBandBreakdown,
      gridCols,
      timeGridCols,
      guaranteedCleanCells4P4D,
      guaranteedViewportWhitespaceRatio: viewportAreaPx > 0 ? cleanAreaPx / viewportAreaPx : 0,
      guaranteedWorkAreaWhitespaceRatio: workAreaPx > 0 ? cleanAreaPx / workAreaPx : 0,
    },
  };
}

/* ==========================================================================
   5. Frozen Defaults & Pure Identity Helpers (§4.1–§4.2, §5.2)
   ========================================================================== */

export const DEFAULT_V25_SLO: Readonly<Slo> = Object.freeze({
  ttftMs: 8000,
  tpotMs: 150,
  e2elMs: 30000,
  maxItlMs: null,
  singleToken: "zeroForSlo",
  requireUntruncated: false,
});

export const DEFAULT_CLOSED_CONCURRENCIES = [1, 2, 4, 8, 12, 16, 24, 32, 48, 64] as const;

export const CORE_SWEEP_CONCURRENCY_ORDER = [1, 4, 16, 32, 24, 2, 8, 12, 48, 64] as const;

export const DEFAULT_OPEN_RATES = [0.5, 1, 2, 4, 6, 8, 12, 16] as const;

/** Cross-worker total cache quota across the entire sweep worker pool (128 MiB per §4.4 / P2-08). */
export const TOTAL_SWEEP_POOL_CACHE_BYTES = 128 * 1024 * 1024;

function normalizeNumericKey(value: number): string {
  if (Object.is(value, -0)) return "0";
  return Number.isFinite(value) ? value.toString() : String(value);
}

/**
 * Deterministic, collision-free canonical key for an `Axis`.
 * Encodes all discriminating fields so different axis kinds, burstiness,
 * client caps, trace keys, or isolated source identities never collide.
 */
export function formatAxisKey(axis: Axis): string {
  switch (axis.kind) {
    case "closed":
      return `closed:c=${normalizeNumericKey(axis.concurrency)}`;
    case "open":
      return `open:r=${normalizeNumericKey(axis.rate)}:b=${normalizeNumericKey(axis.burstiness)}:cap=${
        axis.clientCap === null ? "null" : normalizeNumericKey(axis.clientCap)
      }`;
    case "trace":
      return `trace:k=${encodeURIComponent(axis.traceKey)}`;
    case "isolatedSingleReq":
      return axis.sourceKey
        ? `isolated:run=${encodeURIComponent(axis.sourceRunId)}:req=${normalizeNumericKey(axis.sourceReqId)}:sk=${encodeURIComponent(axis.sourceKey)}`
        : `isolated:run=${encodeURIComponent(axis.sourceRunId)}:req=${normalizeNumericKey(axis.sourceReqId)}`;
  }
}

/** Create a zeroed-out (all `null`) `SweepPointSummary` so callers never leave keys undefined or borrow non-applicable fields. */
export function createEmptySweepPointSummary(): SweepPointSummary {
  return {
    outputTokPerSec: null,
    goodputReqPerSec: null,
    ttftP95Ms: null,
    tpotP95Ms: null,
    e2elP95Ms: null,
    itlP95Ms: null,
    itlP99Ms: null,
    passed: null,
    failed: null,
    preemptions: null,
    peakBlocks: null,
    estimatedTtftMs: null,
    estimatedTpotMs: null,
    estimatedThroughputTokPerSec: null,
    maxSupportedConcurrency: null,
    estimatedKvTransferMs: null,
  };
}
