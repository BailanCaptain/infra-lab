import type { AscendSocProfile } from "../catalog/types";
import type { KnobConflictFinding, KnobEvaluationResult } from "../knobs/types";
import type { DeployPlanReport, KvCacheDtype, WeightPrecision } from "../modelspec/deployCalculator";
import type { AscendCalcCardId, AscendCalcCardSpec } from "../modelspec/deployCards";
import type { ResolvedModelSource } from "../modelspec/modelResolution";
import type { PdDeployPlanReport } from "../modelspec/pdDeployCalculator";
import type { SupportedPdConnector } from "../modelspec/scriptImporter";
import type { AscendTargetVersion, CudaGraphMode } from "../rules/types";

export type ParetoExecutionMode = "colocated" | "disaggregated_pd";

export type EliminationCategory =
  | "oom"
  | "headroom-overflow"
  | "deploy-blocker"
  | "pd-cross-pool-blocker"
  | "knob-trap"
  | "concurrency-capacity";

export interface ParetoSolverOptions {
  readonly includeColocated?: boolean;
  readonly includeDisaggregatedPd?: boolean;
  /** Reserve distinct sets of nodes per instance. Shared nodes still use whole boards. */
  readonly exclusiveReplicas?: boolean;
  readonly exclusivePools?: boolean;
  readonly allowPp?: boolean;
  readonly allowedPrecisions?: readonly WeightPrecision[];
  readonly allowedKvDtypes?: readonly KvCacheDtype[];
  readonly pdConnector?: SupportedPdConnector;
  readonly gpuMemoryUtilization?: number;
  /** Per logical device, independently for the primary and decode pools. */
  readonly totalDeviceGiB?: number | undefined;
  readonly decodeTotalDeviceGiB?: number | undefined;
  readonly minSafetyHeadroomGiB?: number;
  readonly maxFrontierPlans?: number;
}

export interface ParetoSolverInput {
  /** Model preset ID (from `EXTENDED_MODEL_PRESETS` / `MODEL_PRESETS` / `WAVE4_DEMO_PRESETS`) */
  readonly modelId: string;
  /** Optional pre-resolved model source (e.g. uploaded custom HF config.json) */
  readonly resolvedModel?: ResolvedModelSource;
  /** Ascend hardware card profile ID */
  readonly hardwareId: AscendCalcCardId;
  /** Number of physical cluster nodes (>= 1) */
  readonly nodeCount: number;
  /** Logical NPU cards / dies per physical node (>= 1) */
  readonly cardsPerNode: number;
  /** Target vLLM-Ascend version */
  readonly version: AscendTargetVersion;
  /** Target TTFT SLA budget in milliseconds */
  readonly targetTtftMs: number;
  /** Target TPOT SLA budget in milliseconds */
  readonly targetTpotMs: number;
  /** Target concurrent in-flight requests across the cluster */
  readonly concurrency: number;
  /** Representative prompt input length (tokens) */
  readonly inputLen: number;
  /** Representative output generation length (tokens) */
  readonly outputLen: number;
  readonly options?: ParetoSolverOptions;
}

export interface ParetoTopologySummary {
  readonly mode: ParetoExecutionMode;
  readonly label: string;
  /** Logical ranks. Cost and per-card throughput use totalPhysicalCardsUsed. */
  readonly totalCardsUsed: number;
  readonly totalPhysicalCardsUsed: number;
  readonly nodesUsed: number;
  readonly weightPrecision: WeightPrecision;
  readonly kvCacheDtype: KvCacheDtype;
  readonly cudagraphMode: CudaGraphMode;
  // Colocated fields
  readonly tpSize: number;
  readonly ppSize: number;
  readonly dpSize: number;
  readonly epEnabled: boolean;
  readonly replicaCount: number;
  // Disaggregated PD fields
  readonly prefillInstances?: number;
  readonly decodeInstances?: number;
  readonly prefillTp?: number;
  readonly prefillPp?: number;
  readonly prefillDp?: number;
  readonly decodeTp?: number;
  readonly decodeDp?: number;
  readonly pdConnector?: SupportedPdConnector;
}

export interface ParetoMetrics {
  readonly estimatedTtftMs: number;
  readonly estimatedTpotMs: number;
  readonly estimatedThroughputTokPerSec: number;
  /** Service output throughput divided by all allocated physical boards. */
  readonly throughputPerCardTokPerSec: number;
  readonly safetyHeadroomGiB: number;
  readonly kvPoolGiBPerRank: number;
  /** Whole-integer maximum concurrent requests supported by available KV blocks */
  readonly maxSupportedConcurrency: number;
  /** Alias of `maxSupportedConcurrency` emphasizing whole-request integer semantics */
  readonly maxConcurrentRequests: number;
  readonly kvTransferMs: number;
  readonly prefillRegime: "compute-bound" | "memory-bound";
  readonly decodeRegime: "compute-bound" | "memory-bound";
  readonly hbmUtilizationRatio: number;
}

export interface ParetoCliCommands {
  readonly primaryCommand: string;
  readonly prefillCommand?: string;
  readonly decodeCommand?: string;
}

export interface ParetoPlanCandidate {
  readonly id: string;
  readonly topology: ParetoTopologySummary;
  readonly metrics: ParetoMetrics;
  readonly meetsSla: boolean;
  readonly slaSlack: {
    readonly ttftMarginMs: number;
    readonly tpotMarginMs: number;
    readonly concurrencyMargin: number;
  };
  readonly isParetoOptimal: boolean;
  readonly isSlaParetoOptimal: boolean;
  readonly warningCount: number;
  readonly warnings: readonly string[];
  readonly knobSilentResets: readonly KnobConflictFinding[];
  readonly knobPerfTraps: readonly KnobConflictFinding[];
  readonly cli: ParetoCliCommands;
  readonly deployReport?: DeployPlanReport;
  readonly pdReport?: PdDeployPlanReport;
  readonly knobEvaluation: KnobEvaluationResult;
}

export interface EliminatedCandidateRecord {
  readonly id: string;
  readonly topologyLabel: string;
  readonly mode: ParetoExecutionMode;
  readonly category: EliminationCategory;
  readonly reason: string;
  readonly ruleIds: readonly string[];
  readonly safetyHeadroomGiB?: number;
}

export interface ParetoRecommendedPicks {
  readonly balanced: ParetoPlanCandidate | null;
  readonly lowestTtft: ParetoPlanCandidate | null;
  readonly lowestTpot: ParetoPlanCandidate | null;
  readonly highestThroughput: ParetoPlanCandidate | null;
  readonly mostCompact: ParetoPlanCandidate | null;
}

export interface ParetoSolverResult {
  readonly input: {
    readonly modelId: string;
    readonly modelName: string;
    readonly hardwareId: AscendCalcCardId;
    readonly hardwareName: string;
    readonly socProfile: AscendSocProfile;
    readonly nodeCount: number;
    readonly cardsPerNode: number;
    readonly totalLogicalCards: number;
    readonly version: AscendTargetVersion;
    readonly targetTtftMs: number;
    readonly targetTpotMs: number;
    readonly concurrency: number;
    readonly inputLen: number;
    readonly outputLen: number;
  };
  readonly card: AscendCalcCardSpec;
  readonly resolvedModel: ResolvedModelSource;
  readonly totalEnumerated: number;
  readonly feasibleCount: number;
  readonly slaMeetingCount: number;
  /** All valid, trap-free candidates passing 7-stage HBM + KnobConflict filter */
  readonly feasiblePlans: readonly ParetoPlanCandidate[];
  /** Pareto non-dominated frontier across ALL feasible plans */
  readonly frontierPlans: readonly ParetoPlanCandidate[];
  /** Pareto non-dominated frontier restricted to plans satisfying ALL SLA constraints */
  readonly slaFrontierPlans: readonly ParetoPlanCandidate[];
  /** Named top picks (prioritizing SLA-meeting frontier, falling back to global frontier) */
  readonly picks: ParetoRecommendedPicks;
  /** Structured log of every candidate rejected by OOM / headroom / rules / Knob traps */
  readonly eliminated: readonly EliminatedCandidateRecord[];
  /** Summary counts by elimination category */
  readonly eliminationSummary: Readonly<Record<EliminationCategory, number>>;
  /** Clear diagnostic summary when no plan meets the requested SLA */
  readonly slaDiagnostic: string | null;
}
