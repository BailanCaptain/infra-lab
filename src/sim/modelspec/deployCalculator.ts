/**
 * Tool ① 核心算账引擎：「立项四问」双模部署算账台（Mode A 静态 7 级区间估算 + Roofline）。
 * 100% 向后兼容统一导出入口；领域实现已模块化拆分为 `src/sim/modelspec/deploy/`。
 */

export {
  WAVE4_DEMO_PRESET_DEFAULTS,
  type Wave4DemoPrecision,
  type Wave4DemoPresetDefaults,
  type Wave4DemoPresetId,
} from "./demoPresets";
export {
  clearEvaluateDeployPlanFastCache,
  type DeployFit,
  evaluateDeployFit,
  evaluateDeployPlan,
  evaluateDeployPlanFast,
  getEvaluateDeployPlanFastCacheSize,
} from "./deploy/evaluator";
export {
  type DoctorModelTraitOverride,
  extractDoctorModelTraitsFromSpec,
  resolveDoctorModelTraits,
} from "./deploy/findings";
export {
  evaluateWave3ModelGate,
  WAVE4_DEMO_PRESETS,
  type Wave4DemoPreset,
} from "./deploy/presetsGate";

export {
  buildCurrentPlanCliHint,
  sanitizeCliModelName,
  sanitizeSpeculativeConfigRecord,
} from "./deploy/q4Recommend";
export {
  type ColocatedAutoFixResult,
  type ColocatedStarterDefaults,
  getSmartColocatedStarterDefaults,
  type SmartStarterOptions,
  solveMinimalViableColocatedPlan,
} from "./deploy/starter";
export {
  ASCEND_CALC_CARDS,
  type AscendCalcCardId,
  type AscendCalcCardSpec,
  type BoundaryNoticeMultimodalTextOnly,
  type BoundaryNoticeStandaloneDraftOmitted,
  type BoundaryNoticeUniformQuantAssumed,
  type BoundaryNoticeUnrecognizedFields,
  type CalcEvidenceLevel,
  DEFAULT_BLOCK_SIZE,
  DEFAULT_GPU_MEMORY_UTILIZATION,
  DEFAULT_MAX_NUM_BATCHED_TOKENS,
  DEFAULT_MAX_NUM_SEQS,
  type DeployPlanFinding,
  type DeployPlanInput,
  type DeployPlanReport,
  type FourQuestionsReport,
  GIB,
  getAscendCalcCard,
  getCardMaxRanksPerNode,
  getPerRankKvHeadLayout,
  type HeadroomStatus,
  KIB,
  type KvCacheDtype,
  type KvOomStatus,
  MIB,
  type MixedPrecisionRecalcDetail,
  type PpStageCapacitySlice,
  type RooflineAnalysis,
  type SevenStageItem,
  type SilentRewriteItem,
  type SpecDraftWeightDetail,
  type SpecDraftWeightMode,
  type StageId,
  type VisionEncoderLedger,
  type Wave3ModelGateResult,
  type Wave4ArchitectureSummary,
  type Wave4BlockedFeature,
  type Wave4Feature,
  type Wave4TargetWikiId,
  type WeightAnatomyBreakdown,
  type WeightBoundaryMetadata,
  type WeightPrecision,
} from "./deploy/types";

export {
  computeVisionEncoderLedger,
  hasStructuredVisionEncoder,
  type VisionEncoderLedgerOptions,
} from "./deploy/visionEncoder";
export {
  HIF8_BYTES_PER_ELEM,
  kvDtypeBytes,
  MICROBLOCK_GROUP_SIZE,
  MXFP4_BYTES_PER_ELEM,
  MXFP8_BYTES_PER_ELEM,
} from "./precisions";
export * from "./supernodeCards";
