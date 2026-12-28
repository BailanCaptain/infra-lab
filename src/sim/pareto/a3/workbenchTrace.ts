/**
 * Atlas A3 Workbench Trace, Deployment Evaluation, Simulation & Stage Query Barrel.
 * 100% backward-compatible re-export barrel; domain implementations live in `./trace/`.
 */

export {
  buildMemoryCells64,
  checkResolvedDeploymentDimensions,
  checkWorkbenchDeploymentBounds,
  clearWorkbenchDeploymentCache,
  evaluateWorkbenchDeployment,
} from "./trace/deploymentEvaluator";
export {
  type CompareWorkbenchRunsOptions,
  compareWorkbenchRuns,
  compareWorkbenchRunsV2,
  type ExportVerificationPlanInput,
  exportVerificationPlanMarkdown,
} from "./trace/exportBuilder";
export {
  formatRequestLabel,
  parseWorkbenchScript,
  parseWorkbenchTrafficCsv,
  resolveWorkbenchModel,
} from "./trace/scriptParser";

export {
  runWorkbenchSimulation,
  runWorkbenchSimulationSync,
  type WorkbenchSimulationOptions,
} from "./trace/simulationRunner";

export {
  type QueryWorkbenchStageOptions,
  queryWorkbenchStageAt,
} from "./trace/stageQuery";
export {
  type ClassifiedScriptParam,
  formatUnsupportedPdConnectorBlocker,
  MAX_WORKBENCH_AGGREGATE_RANK_BINDINGS,
  MAX_WORKBENCH_INSTANCES_PER_ROLE,
  MAX_WORKBENCH_ROLE_WORLD_SIZE,
  type MemorySegmentRole,
  normalizeSupportedPdConnector,
  type ParsedWorkbenchScript,
  type PdBlockedLaneDiagnostic,
  type ResolvedWorkbenchModel,
  type ScriptParamAuditEntry,
  type ScriptParamModelingTier,
  type WorkbenchActiveComputationAtClock,
  type WorkbenchAdmissionRulersAtClock,
  type WorkbenchBoundPdHoldSpan,
  type WorkbenchComparisonReport,
  type WorkbenchConfigOverrides,
  WorkbenchDeploymentBoundsError,
  type WorkbenchDeploymentInput,
  type WorkbenchDeploymentReport,
  type WorkbenchDpLaneAtClock,
  type WorkbenchEventPinKind,
  type WorkbenchInstanceAtClock,
  type WorkbenchMemoryCell,
  type WorkbenchMemoryCellSegment,
  type WorkbenchModelInput,
  type WorkbenchPdLinkAtClock,
  type WorkbenchRankMemory,
  type WorkbenchRecommendedAction,
  type WorkbenchRequestAtClock,
  type WorkbenchRequestLifecycle,
  type WorkbenchRequestLivePhase,
  type WorkbenchSimulationRun,
  type WorkbenchStageSnapshot,
  type WorkbenchTimelineEventPin,
  type WorkbenchTokenRulerSegment,
} from "./trace/types";

export type {
  CompiledLayerSlice,
  CompiledStepClock,
  CompiledStepOperation,
  LocatedStepOperation,
  StepBill,
  StepOpFamily,
};

import type { StepBill } from "./operatorClock";
import type {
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
