import { fullExpertCoverage, routedFractions } from "./expertLayout";
import {
  type CaptureSettings,
  captureSettings,
  type GraphCapture,
  graphPoolTransfer,
  planGraphCapture,
  validCaptureSettings,
} from "./graphCapture";
/**
 * Tool ① 核心算账引擎：「立项四问」双模部署算账台（Mode A 静态 7 级区间估算 + Roofline）。
 * 纯 TypeScript 零框架依赖；HCCL 通信域与量化规则直接复用 `src/sim/rules/` 单真源。
 */

import {
  checkMrv2SpeculativeSupport,
  inferEffectiveSpeculativeMethod,
  parseSpeculativePydanticInt,
  resolveEffectiveSpeculativeTokens,
  validateSpeculativeConfigSemantics,
} from "../doctor/cliParser";
import { evaluateDomain3Rules } from "../rules/domain3Quantization";
import { evaluateCpTopologyRules } from "../rules/domain4CpPd";
import {
  estimateHcclDomainMemory,
  HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB,
  type HcclMemoryEstimate,
  type ProfileRunOverlapInfo,
} from "../rules/hcclAccounting";
import { selectMoeCommMethod } from "../rules/moeComm";
import {
  type AscendFamily,
  type CudaGraphMode,
  DEFAULT_RULE_VERSION,
  isV034OrMain,
  type RuleVersion,
  VERIFIED_COMMITS,
} from "../rules/types";
import {
  analyzeParams,
  indexerBytesPerTokenLayer,
  linearStateBytesPerSeqLayer,
  mlaSlotBytes,
  mlaSlotFormula,
  packedScaleBytes,
  QSFA_TILE,
} from "./analyze";
import { type V4Layout, v4Blocks, v4Layout } from "./deepseekV4Cache";
import { groupedHeadCount } from "./deepseekV41";
import { defaultSpeculativeMethod, dsparkHeads, mtpWeights } from "./draftWeights";
import {
  fullPageToken,
  hybridBlockSize,
  hybridLayout,
  linearShards,
  qsaLayout,
  sharedStatePool,
} from "./hybridCache";
import { type BlockLayout, blocksAtLength } from "./kvAdmission";
import { outputNormCount } from "./layerTensors";
import { sfaProfilePeak } from "./profileActivation";
import { type ProfilePaths, profileDomains } from "./profileCommunication";
import { qsaRing } from "./qwenFlashNext";
import { getPerRankKvHeadLayout, rankProjections } from "./rankProjections";
import { draftGatherPressure } from "./runtimePressure";
import { retainedSfaProjections } from "./sfaProjection";
import { type IndexerLayout, resolveSparseIndexer } from "./sparseIndexer";

export { getPerRankKvHeadLayout } from "./rankProjections";

import { conditionalMemory } from "./conditionalMemory";
import {
  ASCEND_CALC_CARDS,
  type AscendCalcCardId,
  type AscendCalcCardSpec,
  getAscendCalcCard,
  getCardMaxRanksPerNode,
  validDeviceTotal,
} from "./deployCards";
import { parseHfConfig } from "./parseHfConfig";
import { computePpLayerRange, placeDevices } from "./placement";
import { getPresetSpec, MODEL_PRESETS } from "./presets";
import { findSnapshot, requireSnapshot, snapshots } from "./presets/snapshots";
import {
  type AttentionSpec,
  attnQDim,
  type Dtype,
  type LayerSpec,
  type MlpSpec,
  type ModelSpec,
  type QuantModuleRole,
  type QuantPrecisionMap,
  type QuantPrecisionToken,
} from "./types";

export const KIB = 1024;
export const MIB = 1024 ** 2;
export const GIB = 1024 ** 3;
export const DEFAULT_GPU_MEMORY_UTILIZATION = 0.92;
export const DEFAULT_BLOCK_SIZE = 128;
export const DEFAULT_MAX_NUM_BATCHED_TOKENS = 2048;
export const DEFAULT_MAX_NUM_SEQS = 256;

export type CalcEvidenceLevel = "C" | "D" | "I";
export {
  ASCEND_CALC_CARDS,
  type AscendCalcCardId,
  type AscendCalcCardSpec,
  getAscendCalcCard,
  getCardMaxRanksPerNode,
};
export type WeightPrecision =
  | "bf16"
  | "fp16"
  | "w8a8"
  | "w8a8_dynamic"
  | "w4a8"
  | "fp8_block"
  | "w8a8sc_310p";
export type KvCacheDtype = "auto" | "int8" | "mxfp8";
export type Wave4Feature = "MLA" | "CSA2" | "KDA" | "Engram";
/** Backward-compatible alias (Wave 4 features are now unlocked in Tool ①). */
export type Wave4BlockedFeature = Wave4Feature;
export type Wave4TargetWikiId =
  | "mla"
  | "sparse-attention"
  | "linear-attention"
  | "kv-cache-spec"
  | "engram-conditional-memory"
  | "ascend-model-onboarding";

export interface Wave4ArchitectureSummary {
  activeFeatures: readonly Wave4Feature[];
  hasMla: boolean;
  hasCsa2: boolean;
  hasKda: boolean;
  hasEngram: boolean;
  mla?: {
    kvLoraRank: number;
    qkRopeHeadDim: number;
    qLoraRank: number | null;
    qkNopeHeadDim: number;
    vHeadDim: number;
    latentBytesPerTokenPerLayer: number;
    equivalentMhaBytesPerTokenPerLayer: number;
    compressionRatio: number;
    replicatedAcrossTp: boolean;
    dcpSize: number;
  };
  csa2?: {
    indexTopk: number;
    indexHeadDim: number;
    indexNumHeads: number;
    indexerKvElemBytes: number;
    indexerBytesPerTokenPerLayer: number;
    effectiveDecodeContextLen: number;
    decodeBandwidthSavingsRatio: number;
  };
  kda?: {
    linearLayerCount: number;
    fullAttnLayerCount: number;
    localLinearLayerCount: number;
    localFullAttnLayerCount: number;
    recurrentStateBytesPerLayerPerSeq: number;
    convStateBytesPerLayerPerSeq: number;
    perSeqFixedLinearStateBytes: number;
    totalFixedLinearStateBytes: number;
    perTokenPagedKvBytes: number;
  };
  engram?: {
    vocabSize: number;
    hiddenSize: number;
    layerCount: number;
    cpuOffload: boolean;
    dpSharedMemory: boolean;
    etpSize: number;
    npuWeightBytesPerRank: number;
    hostDramBytesPerNode: number;
  };
}

export type SpecDraftWeightMode = "mtp" | "bundled_dspark" | "standalone_draft";

export interface SpecDraftWeightDetail {
  mode: SpecDraftWeightMode;
  label: string;
  layerCount: number;
  /** 草稿纯权重字节（进入 WeightAnatomyBreakdown.specDraftBytes，不含 Scale 与 NZ 填充） */
  pureWeightBytes: number;
  /** 草稿量化 Scale / Offset 元数据字节（已计入 quantScaleBytes） */
  scaleBytes: number;
  /** 草稿 FRACTAL_NZ 对齐填充点估字节（已计入 nzPaddingBytes） */
  nzBytes: number;
  /** 草稿单卡 HBM 权重总增量（pureWeightBytes + scaleBytes + nzBytes） */
  totalDeltaBytes: number;
  /** 结构与来源证据说明 */
  evidenceNote: string;
}

export interface MixedPrecisionRecalcDetail {
  applied: boolean;
  /** 本 PP 段实际命中 quant_model_description.json 重算的层数 */
  recalculatedLayerCount: number;
  /** 本 PP 段按逐模块精度条目重算的投影/模块数 */
  recalculatedModuleCount: number;
  /** 本 PP 段因 FLOAT/BF16/FP16 回退到 2B 非量化的线性/专家模块数 */
  floatFallbackModuleCount: number;
  /** 本 PP 段未在描述文件中命中、沿用默认权重量化假设的层数 */
  defaultAssumedLayerCount: number;
  /** 相比纯均匀量化（同配置无 quantPrecisionMap）的点估字节差额 */
  byteDeltaVsUniform: number;
  /** 相比纯均匀量化的 Scale / Offset 元数据字节差额 */
  scaleByteDeltaVsUniform: number;
  /** 面向 UI 展示的溯源说明 */
  summary: string;
}

export interface BoundaryNoticeStandaloneDraftOmitted {
  method: string;
  draftModelPath?: string;
  numSpecTokens: number;
}

export interface BoundaryNoticeUniformQuantAssumed {
  weightPrecision: WeightPrecision;
  isCustomConfigJson: boolean;
}

export interface BoundaryNoticeMultimodalTextOnly {
  visionConfigOmitted: boolean;
  sourceNote?: string;
}

export interface BoundaryNoticeUnrecognizedFields {
  fields: readonly string[];
  count: number;
}

export interface WeightBoundaryMetadata {
  /** 1. 独立草稿模型已启用但未提供 draftModelSpec（草稿权重未计入） */
  standaloneDraftOmitted?: BoundaryNoticeStandaloneDraftOmitted;
  /** 2. 自定义/粘贴的 config.json 选择了量化但未提供 quant_model_description.json（按均匀量化假设） */
  uniformQuantAssumed?: BoundaryNoticeUniformQuantAssumed;
  /** 3. 多模态 config.json 解包 text_config（不含 vision_config ViT / Projector 权重与图像激活峰值） */
  multimodalTextOnly?: BoundaryNoticeMultimodalTextOnly;
  /** 4. config.json 存在未识别字段（spec.unrecognized 非空） */
  unrecognizedFields?: BoundaryNoticeUnrecognizedFields;
  /** 是否存在任意需要条件展示的边界诚实提示（正常内置预设恒为 false） */
  hasAnyNotice: boolean;
}

export interface WeightAnatomyBreakdown {
  /** 注意力投影（QKV/O、MLA q_a/q_b/kv_a/kv_b/o、KDA 投影+短卷积、DSA Indexer）[C] */
  attentionBytes: number;
  /** Subset of attentionBytes, not an additional bucket. */
  sfaProjectionBytes?: number;
  /** 稠密 FFN 层（Gate/Up/Down；纯 MoE 为 0，DeepSeek/GLM 首 k 稠密层非 0）[C] */
  denseMlpBytes: number;
  /** 基础 MoE 路由专家权重 [C] */
  routedExpertBytes: number;
  /** EPLB 冗余专家副本常驻权重 [C/D] */
  eplbRedundantBytes: number;
  /** MoE 共享专家权重（支持 enable_shared_expert_dp 全量复制 vs 1/TP 切分）[C] */
  sharedExpertBytes: number;
  /** embed_tokens（首段）+ lm_head（末段，遵循 tie_word_embeddings）[C] */
  embedLmHeadBytes: number;
  /** RMSNorm / QK-Norm / MLA LayerNorm / MoE Router Gate / final_norm [C] */
  normRouterBytes: number;
  /** 量化 Scale & Offset 元数据 [C] */
  quantScaleBytes: number;
  /** FRACTAL_NZ 对齐填充点估（1.4%，区间 [0%, 3%]）[D] */
  nzPaddingBytes: number;
  /** Engram NPU HBM 常驻权重（cpu_offload=false 时非 0）[C] */
  engramNpuBytes: number;
  /** 投机解码草稿常驻权重（MTP / 一体打包 DSpark / 独立草稿模型；不含 Scale 与 NZ 填充）[C/D] */
  specDraftBytes: number;
  /** Engram 卸载至 Host DRAM（每节点，不计入 HBM totalPointBytes）[C] */
  engramHostDramBytes: number;
  /** 单卡 HBM 权重总点估（严格等于上述 11 项 HBM 桶之和）[C/D] */
  totalPointBytes: number;
  /** 投机草稿权重明细（仅当本段计入了 MTP / 一体打包 DSpark / 独立草稿模型时存在） */
  specDraftDetail?: SpecDraftWeightDetail;
  /** quant_model_description.json 逐层混合精度重算溯源（仅当提供了精度映射且命中模块时存在） */
  mixedPrecisionDetail?: MixedPrecisionRecalcDetail;
  /** 各桶证据等级标注 */
  evidenceTags: Readonly<{
    attentionBytes: CalcEvidenceLevel;
    denseMlpBytes: CalcEvidenceLevel;
    routedExpertBytes: CalcEvidenceLevel;
    eplbRedundantBytes: CalcEvidenceLevel;
    sharedExpertBytes: CalcEvidenceLevel;
    embedLmHeadBytes: CalcEvidenceLevel;
    normRouterBytes: CalcEvidenceLevel;
    quantScaleBytes: CalcEvidenceLevel;
    nzPaddingBytes: CalcEvidenceLevel;
    engramNpuBytes: CalcEvidenceLevel;
    specDraftBytes: CalcEvidenceLevel;
    engramHostDramBytes: CalcEvidenceLevel;
  }>;
}

export type Wave3ModelGateResult =
  | {
      ok: true;
      supportedInWave3: true;
      spec: ModelSpec;
      sourceKind: "preset" | "custom-json";
      presetId?: string;
      wave4Features?: readonly Wave4Feature[];
    }
  | {
      ok: true;
      supportedInWave3: false;
      blockedFeature: Wave4BlockedFeature;
      blockedFeatures: readonly Wave4BlockedFeature[];
      modelType: string;
      reason: string;
      unlockWave: "Wave 4";
      targetWikiId: Wave4TargetWikiId;
    }
  | {
      ok: false;
      error: string;
    };

export interface DeployPlanInput extends CaptureSettings {
  /** Optional runtime-visible total for a single logical device, in GiB. */
  totalDeviceGiB?: number | undefined;
  visibleDevices?: readonly number[] | undefined;
  model: string | ModelSpec | Record<string, unknown>;
  cliModelName?: string;
  cardId: AscendCalcCardId;
  version?: RuleVersion;
  weightPrecision?: WeightPrecision;
  activationDtype?: "bfloat16" | "float16";
  kvCacheDtype?: KvCacheDtype;
  indexerKvDtype?: "int8" | undefined;
  blockSize?: number;
  userSpecifiedBlockSize?: boolean;
  weightNzMode?: 0 | 1 | 2;
  enableMlapo?: boolean | undefined;
  /** Only set by the D side of a disaggregated deployment. */
  kvConsumer?: boolean;
  tpSize?: number;
  ppSize?: number;
  dpSize?: number;
  dpLocalSize?: number;
  pcpSize?: number;
  dcpSize?: number;
  enableEp?: boolean;
  enableSharedExpertDp?: boolean;
  enableEplb?: boolean;
  dynamicEplb?: boolean;
  /** EPLB 冗余专家副本数（总物理槽 = num_experts + num_redundant_experts；须满足整除 EP 且仅 A3/950 支持） */
  numRedundantExperts?: number;
  hcclBuffsizeMiB?: number;
  allowLongMaxModelLen?: boolean;
  engramCpuOffload?: boolean;
  useV2ModelRunner?: boolean;
  /** Alias of `useV2ModelRunner` for CLI/UI callers. */
  enableModelRunnerV2?: boolean;
  numSpecTokens?: number;
  speculativeConfig?: Readonly<Record<string, unknown>>;
  /** 可选：来自 Ascend ModelSlim quant_model_description.json 的逐层/逐模块混合精度映射 */
  quantPrecisionMap?: QuantPrecisionMap | undefined;
  /** 可选：独立草稿模型（Eagle3 / 独立 DSpark / DFlash / Draft Model）的 ModelSpec */
  draftModelSpec?: ModelSpec | undefined;
  /** 可选：独立草稿模型权重精度（未指定时尝试取 speculativeConfig.quantization 或跟随主模型 weightPrecision） */
  draftWeightPrecision?: WeightPrecision | undefined;
  /** 可选：显式标记模型是否来自用户自定义粘贴的 config.json（传入原始 JSON 对象/字符串时自动推导为 true） */
  isCustomConfigJson?: boolean | undefined;
  gpuMemoryUtilization?: number;
  maxModelLen?: number;
  autoMaxModelLen?: "auto" | "-1";
  maxNumBatchedTokens?: number;
  maxNumSeqs?: number;
  cudagraphMode?: CudaGraphMode;
  cudagraphCaptureCount?: number;
  enforceEager?: boolean;
  decodeBatchSize?: number;
  prefillTokens?: number;
  decodeContextLen?: number;
  /** 仅需 Stages 1–7 / Q1–Q3 单点核算的实时交互组件设为 true，跳过 Q4 1..64 卡拓扑穷举。 */
  skipRecommendation?: boolean | undefined;
}

export type StageId =
  | "total_hbm"
  | "budget_split"
  | "weights_per_rank"
  | "profile_run_torch_peak"
  | "non_torch_increase"
  | "kv_cache_pool"
  | "post_kv_aclgraph_and_headroom";

export interface SevenStageItem {
  stageIndex: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  id: StageId;
  title: string;
  lowBytes: number;
  highBytes: number;
  pointEstimateBytes: number;
  formula: string;
  evidenceLevel: CalcEvidenceLevel;
  sources: readonly string[];
  notes: readonly string[];
}

export type KvOomStatus =
  | "fits"
  | "tight_budget_oom_risk"
  | "insufficient_for_single_max_len_seq"
  | "weights_exceed_budget"
  | "weights_plus_activation_exceed_budget"
  | "non_kv_exceeds_budget";

export type HeadroomStatus = "safe" | "risk" | "overflow";

export interface DeployPlanFinding {
  id: string;
  severity: "error" | "warn";
  title: string;
  message: string;
  remediation?: string;
  sources: readonly string[];
}

export interface SilentRewriteItem {
  id: string;
  title: string;
  param: string;
  fromValue: string;
  toValue: string;
  message: string;
  sources: readonly string[];
}

export interface RooflineAnalysis {
  computePrecisionLabel: string;
  peakComputeTflops: number;
  hbmBandwidthGBs: number;
  ridgePointFlopsPerByte: number;
  prefillPrecisionLabel: string;
  prefillPeakComputeTflops: number;
  prefillRidgePointFlopsPerByte: number;
  prefillAchievedTflops: number;
  decodePeakComputeTflops: number;
  decodeRidgePointFlopsPerByte: number;
  decodeLinearAchievedTflops: number;
  decodeKvAttnAchievedTflops: number;
  maxPeakComputeTflops: number;
  prefillTokens: number;
  prefillIntensityFlopsPerByte: number;
  prefillRegime: "compute-bound" | "memory-bound";
  decodeBatchSize: number;
  decodeLinearMEff: number;
  moeRouterDilutedRows: number | null;
  localExpertsPerRank: number | null;
  decodeLinearIntensityFlopsPerByte: number;
  decodeLinearRegime: "compute-bound" | "memory-bound";
  gqaGroupSize: number;
  attentionModeLabel: string;
  decodeKvAttnIntensityFlopsPerByte: number;
  decodeKvAttnRegime: "compute-bound" | "memory-bound";
  decodeContextLen: number;
  effectiveDecodeContextLen: number;
  decodeKvTrafficBytesPerStep: number;
  activeWeightBytesPerRank: number;
  evidenceLevel: CalcEvidenceLevel;
  notes: readonly string[];
}

export interface PpStageCapacitySlice {
  stageIndex: number;
  oomStatus: KvOomStatus;
  isBottleneck: boolean;
  layerStart: number;
  layerEnd: number;
  layerCount: number;
  hasEmbedding: boolean;
  hasLmHead: boolean;
  wLowBytes: number;
  wPointBytes: number;
  wHighBytes: number;
  weightAnatomy: WeightAnatomyBreakdown;
  kvPoolLowBytes: number;
  kvPoolPointBytes: number;
  kvPoolHighBytes: number;
  fixedLinearStateBytes: number;
  kvBytesPerBlock: number;
  perSeqFixedLinearStateBytes: number;
  layout: BlockLayout;
  blocksPerMaxSeq?: number;
}

export interface FourQuestionsReport {
  q1Fit: {
    verdict: "pass" | "warn" | "blocked";
    blockers: readonly DeployPlanFinding[];
    silentRewrites: readonly SilentRewriteItem[];
    warnings: readonly DeployPlanFinding[];
    summary: string;
  };
  q2Capacity: {
    feasible: boolean;
    unsolvable: boolean;
    minCardsRecommended: number | null;
    minPhysicalCardsRecommended: number | null;
    currentTotalCards: number;
    currentPhysicalCards: number;
    oomStatus: KvOomStatus;
    kvPoolLowBytes: number;
    kvPoolPointBytes: number;
    kvPoolHighBytes: number;
    kvBytesPerTokenPerRank: number;
    perTokenPagedKvBytes: number;
    perSeqFixedLinearStateBytes: number;
    totalFixedLinearStateBytes: number;
    linearStatePooledInBlocks?: boolean;
    kvBytesPerBlock: number;
    effectiveBlockSize: number;
    rawBlocksRange: readonly [number, number];
    usableBlocksRange: readonly [number, number];
    usableBlocksPoint: number;
    totalKvTokenSlotsRange: readonly [number, number];
    totalKvTokenSlotsPoint: number;
    blocksPerMaxSeq: number;
    maxConcurrencyRange: readonly [number, number];
    maxConcurrencyPoint: number;
    ppStageSlices?: readonly PpStageCapacitySlice[];
    summary: string;
  };
  q3Roofline: {
    primaryBottleneck: "memory-bound" | "compute-bound" | "kv-bandwidth-bound";
    effectivePeakComputeTflops: number;
    effectiveRidgePointFlopsPerByte: number;
    roofline: RooflineAnalysis;
    summary: string;
  };
  q4Recommendation: {
    feasible: boolean;
    unsolvable: boolean;
    recommendedTp: number | null;
    recommendedPp: number | null;
    recommendedDp: number | null;
    recommendedPcp?: number | null;
    recommendedDcp?: number | null;
    recommendedEnableEp: boolean;
    recommendedPrecision: WeightPrecision;
    recommendedGpuMemoryUtilization: number;
    cliHint: string;
    rationale: string;
    relatedWikiIds: readonly string[];
  };
}

export interface DeployPlanReport {
  graphCapture: GraphCapture;
  draftGather?: NonNullable<ReturnType<typeof draftGatherPressure>>;
  placement: ReturnType<typeof placeDevices>;
  /** Actual layer tags used in this plan, kept outside the launch arguments. */
  quantPrecisionMap?: QuantPrecisionMap;
  version: RuleVersion;
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  isMoe: boolean;
  wave4Arch: Wave4ArchitectureSummary;
  indexerLayout?: IndexerLayout;
  inputSummary: CaptureSettings & {
    cliModelName?: string;
    weightPrecision: WeightPrecision;
    activationDtype?: "bfloat16" | "float16";
    effectiveWeightPrecision: string;
    kvCacheDtype: KvCacheDtype;
    indexerKvDtype?: "int8" | undefined;
    requestedBlockSize: number;
    effectiveBlockSize: number;
    userSpecifiedBlockSize?: boolean;
    requestedEnableEp?: boolean;
    weightNzMode: 0 | 1 | 2;
    enableMlapo?: boolean;
    tpSize: number;
    ppSize: number;
    dpSize: number;
    dpLocalSize?: number | undefined;
    pcpSize: number;
    dcpSize: number;
    enableEp: boolean;
    enableSharedExpertDp?: boolean;
    enableEplb?: boolean;
    numRedundantExperts?: number;
    epWorldSize: number;
    localKvHeadsPerRank: number;
    localLayersPerRank: number;
    numSpecTokens: number;
    speculativeConfig?: Readonly<Record<string, unknown>>;
    gpuMemoryUtilization: number;
    totalDeviceGiB?: number;
    maxModelLen: number;
    autoMaxModelLen?: "auto" | "-1";
    allowLongMaxModelLen?: boolean;
    hcclBuffsizeMiB?: number;
    maxNumBatchedTokens: number;
    maxNumSeqs: number;
    cudagraphMode: CudaGraphMode;
    cudagraphCaptureCount: number;
    /** Ordinary EP path, before any optional fused runtime override. */
    mc2TokensCapacity: number | null;
    enforceEager: boolean;
    useV2ModelRunner?: boolean;
    userSpecifiedUseV2ModelRunner?: boolean;
  };
  totalHbmBytes: number;
  requestedBytes: number;
  unbudgetedHeadroomBytes: number;
  stages: readonly [
    SevenStageItem,
    SevenStageItem,
    SevenStageItem,
    SevenStageItem,
    SevenStageItem,
    SevenStageItem,
    SevenStageItem,
  ];
  hcclEstimate: HcclMemoryEstimate;
  workspaceHcclOverlap: ProfileRunOverlapInfo & {
    explanation: string;
    redundancyBufferBytes: number;
  };
  headroomStatus: HeadroomStatus;
  aclGraphRangeBytes: readonly [number, number];
  aclGraphPointBytes: number;
  redundancyBufferBytes: number;
  roofline: RooflineAnalysis;
  /** 瓶颈 PP 段单卡模块级权重解剖（含 [C]/[D]/[I] 证据级别） */
  weightAnatomy: WeightAnatomyBreakdown;
  /** 结构化权重边界诚实提示元数据（供 UI 条件渲染；正常内置预设恒为 hasAnyNotice=false） */
  weightBoundaryMetadata: WeightBoundaryMetadata;
  fourQuestions: FourQuestionsReport;
}

// ─── Wave 4 模型准入与特征识别（MLA / CSA2 / KDA / Engram 全解锁）────────────

export interface Wave4DemoPreset {
  id:
    | "deepseek-v3-mla"
    | "deepseek-v4-1-flash"
    | "glm-5-3-flash"
    | "hybrid-kda-gqa"
    | "csa2-sparse-mla"
    | "engram-conditional";
  label: string;
  shortLabel: string;
  features: readonly Wave4Feature[];
  recommendedTp: number;
  recommendedPp: number;
  recommendedDp: number;
  recommendedEnableEp: boolean;
  recommendedPrecision: WeightPrecision;
  config: Record<string, unknown>;
}

export const WAVE4_DEMO_PRESETS: readonly Wave4DemoPreset[] = [
  {
    id: "deepseek-v3-mla",
    label: "DeepSeek-V3 配置快照",
    shortLabel: "DeepSeek-V3 MLA",
    features: ["MLA"],
    recommendedTp: 8,
    recommendedPp: 2,
    recommendedDp: 1,
    recommendedEnableEp: true,
    recommendedPrecision: "w8a8_dynamic",
    config: requireSnapshot("deepseek-v3-mla").raw,
  },
  {
    id: "hybrid-kda-gqa",
    label: "混合 KDA + GQA 预设样例",
    shortLabel: "混合 KDA + GQA (3:1)",
    features: ["KDA"],
    recommendedTp: 2,
    recommendedPp: 1,
    recommendedDp: 1,
    recommendedEnableEp: false,
    recommendedPrecision: "bf16",
    config: {
      model_type: "kimi_linear",
      architectures: ["KimiLinearForCausalLM"],
      hidden_size: 4096,
      num_hidden_layers: 32,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      intermediate_size: 14336,
      linear_kda: true,
      linear_num_key_heads: 32,
      linear_num_value_heads: 32,
      linear_key_head_dim: 128,
      linear_value_head_dim: 128,
      linear_conv_kernel_dim: 4,
      layer_types: ["linear_kda", "linear_kda", "linear_kda", "full_attention"],
      vocab_size: 151936,
      max_position_embeddings: 131072,
      torch_dtype: "bfloat16",
    },
  },
  {
    id: "csa2-sparse-mla",
    label: "CSA2 稀疏索引样例",
    shortLabel: "CSA2 / DSA 稀疏索引",
    features: ["CSA2", "MLA"],
    recommendedTp: 8,
    recommendedPp: 2,
    recommendedDp: 1,
    recommendedEnableEp: true,
    recommendedPrecision: "w8a8_dynamic",
    config: {
      model_type: "deepseek_v4",
      architectures: ["DeepseekV4ForCausalLM"],
      hidden_size: 7168,
      num_hidden_layers: 61,
      num_attention_heads: 128,
      kv_lora_rank: 512,
      q_lora_rank: 1536,
      qk_nope_head_dim: 128,
      qk_rope_head_dim: 64,
      v_head_dim: 128,
      uses_sfa_sparse: true,
      index_topk: 2048,
      index_head_dim: 128,
      index_n_heads: 64,
      indexer_kv_dtype: "int8",
      intermediate_size: 18432,
      moe_intermediate_size: 2048,
      n_routed_experts: 256,
      num_experts_per_tok: 8,
      n_shared_experts: 1,
      first_k_dense_replace: 3,
      num_nextn_predict_layers: 1,
      vocab_size: 129280,
      max_position_embeddings: 163840,
      torch_dtype: "bfloat16",
    },
  },
  {
    id: "engram-conditional",
    label: "Engram 条件记忆样例",
    shortLabel: "Engram 条件记忆",
    features: ["Engram"],
    recommendedTp: 2,
    recommendedPp: 1,
    recommendedDp: 2,
    recommendedEnableEp: false,
    recommendedPrecision: "bf16",
    config: {
      model_type: "qwen3",
      architectures: ["Qwen3EngramForCausalLM"],
      hidden_size: 4096,
      num_hidden_layers: 36,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      intermediate_size: 12288,
      vocab_size: 151936,
      use_engram: true,
      engram_vocab_size: 1292800,
      engram_hidden_size: 1280,
      engram_layers: [1, 15],
      engram_dp_shared_memory: true,
      max_position_embeddings: 40960,
      torch_dtype: "bfloat16",
    },
  },
  {
    id: "deepseek-v4-1-flash",
    label: "DeepSeek-V4.1-Flash 配置快照",
    shortLabel: "DeepSeek-V4.1-Flash",
    features: ["CSA2", "Engram"],
    recommendedTp: 4,
    recommendedPp: 1,
    recommendedDp: 4,
    recommendedEnableEp: true,
    recommendedPrecision: "w4a8",
    config: requireSnapshot("deepseek-v4-1-flash").raw,
  },
  {
    id: "glm-5-3-flash",
    label: "GLM-5.3-Flash 配置快照",
    shortLabel: "GLM-5.3-Flash",
    features: ["MLA", "CSA2", "KDA"],
    recommendedTp: 8,
    recommendedPp: 1,
    recommendedDp: 2,
    recommendedEnableEp: true,
    recommendedPrecision: "w8a8_dynamic",
    config: requireSnapshot("glm-5-3-flash").raw,
  },
];

function extractWave4FeaturesFromSpec(spec: ModelSpec): Wave4Feature[] {
  const features: Wave4Feature[] = [];
  const hasCsa2 = spec.layers.some((l) => l.attention.kind === "dsa");
  const hasMla = spec.layers.some(
    (l) => l.attention.kind === "mla" || (l.attention.kind === "dsa" && l.attention.kvLoraRank !== undefined),
  );
  const hasKda = spec.layers.some((l) => l.attention.kind === "linear_kda");
  const hasEngram = Boolean(spec.engram?.enabled);
  if (hasMla) features.push("MLA");
  if (hasCsa2) features.push("CSA2");
  if (hasKda) features.push("KDA");
  if (hasEngram) features.push("Engram");
  return features;
}

function findPresetCaseInsensitive(token: string) {
  const norm = token.trim().toLowerCase();
  if (!norm) return undefined;
  return MODEL_PRESETS.find(
    (p) =>
      p.id.toLowerCase() === norm ||
      p.name.toLowerCase() === norm ||
      p.hfRepo.toLowerCase() === norm ||
      p.id.toLowerCase().replace(/[^a-z0-9]/g, "") === norm.replace(/[^a-z0-9]/g, ""),
  );
}

function findWave4DemoPreset(token: string): Wave4DemoPreset | undefined {
  const norm = token.trim().toLowerCase();
  if (!norm) return undefined;
  const alnum = norm.replace(/[^a-z0-9]/g, "");
  return WAVE4_DEMO_PRESETS.find(
    (p) =>
      p.id.toLowerCase() === norm ||
      p.shortLabel.toLowerCase() === norm ||
      p.label.toLowerCase() === norm ||
      p.id.toLowerCase().replace(/[^a-z0-9]/g, "") === alnum ||
      p.shortLabel.toLowerCase().replace(/[^a-z0-9]/g, "") === alnum,
  );
}

export function evaluateWave3ModelGate(presetIdOrRawConfig: string | unknown): Wave3ModelGateResult {
  if (typeof presetIdOrRawConfig === "string") {
    const trimmed = presetIdOrRawConfig.trim();
    if (!trimmed) {
      return { ok: false, error: "请输入内置模型预设名称或 HuggingFace config.json 内容。" };
    }
    const preset = findSnapshot(trimmed) ?? findPresetCaseInsensitive(trimmed);
    if (preset) {
      const spec = getPresetSpec(preset.id);
      return {
        ok: true,
        supportedInWave3: true,
        spec,
        sourceKind: "preset",
        presetId: preset.id,
        wave4Features: extractWave4FeaturesFromSpec(spec),
      };
    }
    const wave4Preset = findWave4DemoPreset(trimmed);
    if (wave4Preset) {
      const spec = findSnapshot(wave4Preset.id)
        ? getPresetSpec(wave4Preset.id)
        : parseHfConfig(wave4Preset.config, {
            id: wave4Preset.id,
            name: wave4Preset.shortLabel,
          });
      return {
        ok: true,
        supportedInWave3: true,
        spec,
        sourceKind: "preset",
        presetId: wave4Preset.id,
        wave4Features: extractWave4FeaturesFromSpec(spec),
      };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      const presetNames = snapshots.map((p) => p.name).join(" / ");
      return {
        ok: false,
        error: `未匹配到内置预设（支持 ${presetNames}），且输入不是合法的 JSON 格式。`,
      };
    }
    return evaluateWave3ModelGate(parsed);
  }

  if (!presetIdOrRawConfig || typeof presetIdOrRawConfig !== "object" || Array.isArray(presetIdOrRawConfig)) {
    return { ok: false, error: "config.json 必须是 JSON 对象（键值对结构）。" };
  }

  const obj = presetIdOrRawConfig as Record<string, unknown>;
  try {
    const spec = parseHfConfig(obj);
    const wave4Features = extractWave4FeaturesFromSpec(spec);
    return {
      ok: true,
      supportedInWave3: true,
      spec,
      sourceKind: "custom-json",
      wave4Features,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "解析 config.json 失败。",
    };
  }
}

// ─── Stage 3/4/5 内部算子 ────────────────────────────────────────────────────

function isModelSpec(v: unknown): v is ModelSpec {
  return (
    !!v &&
    typeof v === "object" &&
    "layers" in v &&
    Array.isArray((v as ModelSpec).layers) &&
    typeof (v as ModelSpec).hidden === "number" &&
    typeof (v as ModelSpec).numLayers === "number"
  );
}

function getMoeInfo(spec: ModelSpec): {
  isMoe: boolean;
  numExperts: number;
  topK: number;
  moeIntermediate: number;
  numSharedExperts: number;
  sharedIntermediate: number;
  moeLayerCount: number;
} {
  let moeLayerCount = 0;
  let firstMoe: Extract<MlpSpec, { kind: "moe" }> | null = null;
  for (const layer of spec.layers) {
    if (layer.mlp.kind === "moe") {
      moeLayerCount += 1;
      if (!firstMoe) firstMoe = layer.mlp;
    }
  }
  if (!firstMoe) {
    return {
      isMoe: false,
      numExperts: 0,
      topK: 0,
      moeIntermediate: 0,
      numSharedExperts: 0,
      sharedIntermediate: 0,
      moeLayerCount: 0,
    };
  }
  return {
    isMoe: true,
    numExperts: firstMoe.numExperts,
    topK: firstMoe.topK,
    moeIntermediate: firstMoe.moeIntermediate,
    numSharedExperts: firstMoe.numSharedExperts,
    sharedIntermediate: firstMoe.sharedIntermediate,
    moeLayerCount,
  };
}

interface PerRankKvAndStateResult {
  v4?: V4Layout;
  qsa?: NonNullable<ReturnType<typeof qsaLayout>>;
  hybrid?: NonNullable<ReturnType<typeof hybridLayout>>;
  perTokenPagedKvBytes: number;
  perTokenMainKvBytes: number;
  perTokenIndexerKvBytes: number;
  localMainKvBytesPerSlot: number;
  explicitPoolBytesPerBlock?: number;
  sharedPoolExtraBlocksPerSeq?: number;
  linearStatePooledInBlocks?: boolean;
  glmKpoolUnpaddedBytesPerToken?: number;
  cedKvSourceCount?: number;
  cedUnpaddedBytesPerToken?: number;
  usesA5PackedCedCache?: boolean;
  singleBlockFixedLinearStateBytes: number;
  linearStateBlocksPerSeq: number;
  perSeqFixedLinearStateBytes: number;
  totalFixedLinearStateBytes: number;
  localFullAttnLayerCount: number;
  localLinearLayerCount: number;
  localMlaLayerCount: number;
  localDsaLayerCount: number;
  localKvHeadsPerRank: number;
  primaryFullAttn: AttentionSpec;
  firstLinearAttn: AttentionSpec | null;
  recurrentStateBytesPerLayerPerSeq: number;
  convStateBytesPerLayerPerSeq: number;
  latentBytesPerTokenPerLayer: number;
  indexerBytesPerTokenPerLayer: number;
}

interface ContiguousPpStage {
  stageIndex: number;
  stageCount: number;
  layers: readonly LayerSpec[];
}

function getContiguousPpStages(spec: ModelSpec, ppSize: number): readonly ContiguousPpStage[] {
  const safePp = Math.max(1, ppSize);
  if (safePp <= 1 || spec.layers.length <= 1) {
    return [{ stageIndex: 0, stageCount: 1, layers: spec.layers }];
  }
  const effectiveStages = Math.min(safePp, spec.layers.length);
  return Array.from({ length: effectiveStages }, (_, stageIndex) => {
    const { startLayer, endLayer } = computePpLayerRange(spec.layers.length, effectiveStages, stageIndex);
    return { stageIndex, stageCount: effectiveStages, layers: spec.layers.slice(startLayer, endLayer + 1) };
  });
}

function isGlmKpoolHybridSpec(spec: ModelSpec): boolean {
  return (
    spec.layers.some((l) => l.attention.kind === "linear_kda") &&
    spec.layers.some(
      (l) =>
        l.attention.kind === "dsa" &&
        l.attention.kvLoraRank !== undefined &&
        (l.attention.indexKpool ?? 1) > 1,
    ) &&
    spec.layers.every((l) => l.attention.kind === "linear_kda" || l.attention.kvLoraRank !== undefined)
  );
}

function isMtpOrDsparkSpeculativeMethod(speculativeMethod?: string | undefined): boolean {
  if (!speculativeMethod) return true;
  const m = speculativeMethod.trim().toLowerCase();
  return m === "mtp" || m === "deepseek_mtp" || m === "glm5_next_mtp" || m === "dspark";
}

function usesModelMtpDraftLayers(
  spec: ModelSpec,
  numSpecTokens: number,
  speculativeMethod?: string | undefined,
): boolean {
  if (Math.round(numSpecTokens) <= 0 || spec.numMtpLayers <= 0) return false;
  return isMtpOrDsparkSpeculativeMethod(speculativeMethod);
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return Math.max(1, x);
}

function lcmInt(a: number, b: number): number {
  return Math.round((Math.abs(Math.trunc(a)) / gcdInt(a, b)) * Math.abs(Math.trunc(b)));
}

function resolveEffectiveBlockSizeForTopology(params: {
  version: RuleVersion;
  pcpSize: number;
  spec: ModelSpec;
  kvCacheDtype: KvCacheDtype;
  kvElemBytes: number;
  requestedBlockSize: number;
  userSpecifiedBlockSize: boolean;
  tpSize: number;
  numSpecTokens: number;
}): number {
  const {
    spec,
    kvCacheDtype,
    kvElemBytes,
    requestedBlockSize,
    userSpecifiedBlockSize,
    tpSize,
    numSpecTokens,
  } = params;
  const baseBlockSize =
    kvCacheDtype === "mxfp8" && requestedBlockSize % 512 !== 0 && !userSpecifiedBlockSize
      ? 512
      : requestedBlockSize;
  const stateShards = linearShards(spec, params.version, tpSize, params.pcpSize);
  if (sharedStatePool(spec))
    return hybridBlockSize(spec, tpSize, numSpecTokens, baseBlockSize, kvElemBytes, stateShards);
  if (!isGlmKpoolHybridSpec(spec)) {
    return baseBlockSize;
  }
  const globalMla = spec.layers.find((l) => l.attention.kind !== "linear_kda")!.attention;
  const globalLin = spec.layers.find((l) => l.attention.kind === "linear_kda")!.attention;
  const kpool = Math.max(2, globalMla.indexKpool ?? 4);
  const minKernelAlign = kvCacheDtype === "int8" ? lcmInt(128, kpool * 16) : 128;
  const kernelAlign = Math.max(minKernelAlign, baseBlockSize);
  const mlaLatentPerTok = Math.max(1, mlaSlotBytes(globalMla, kvElemBytes));
  const mambaPageSize = linearStateBytesPerSeqLayer(globalLin, stateShards, numSpecTokens).singleBlockBytes;
  const alignedHybridBlockSize = kernelAlign * Math.ceil(mambaPageSize / (kernelAlign * mlaLatentPerTok));
  return Math.max(baseBlockSize, alignedHybridBlockSize);
}

function pageLayout(kv: PerRankKvAndStateResult, blockSize: number): BlockLayout {
  if (kv.v4) return { blockSize, v4: kv.v4 };
  return { blockSize, groups: kv.hybrid?.fullGroups ?? 1, extraBlocks: kv.sharedPoolExtraBlocksPerSeq ?? 0 };
}
function admissionBlocks(kv: PerRankKvAndStateResult, length: number, virtualBlockTokens: number) {
  return blocksAtLength(pageLayout(kv, virtualBlockTokens), length);
}
function computePerRankKvAndState(params: {
  stateShards: number;
  spec: ModelSpec;
  tpSize: number;
  ppSize: number;
  dcpSize: number;
  kvElemBytes: number;
  maxNumSeqs: number;
  numSpecTokens?: number;
  speculativeMethod?: string | undefined;
  stageLayers?: readonly LayerSpec[];
  hardwareFamily?: AscendFamily;
  effectiveBlockSize?: number;
  maxModelLen?: number;
  maxNumBatchedTokens?: number;
  useV2ModelRunner?: boolean;
}): PerRankKvAndStateResult {
  const {
    spec,
    tpSize,
    ppSize,
    dcpSize,
    kvElemBytes,
    maxNumSeqs,
    numSpecTokens = 0,
    speculativeMethod,
    stageLayers,
    hardwareFamily,
    effectiveBlockSize,
    maxModelLen,
    maxNumBatchedTokens,
    useV2ModelRunner = false,
  } = params;
  const safeDcp = Math.max(1, dcpSize);
  const rankLayers = stageLayers ?? getContiguousPpStages(spec, ppSize)[0]!.layers;

  let perTokenMainKv = 0;
  let localMainKvSlot = 0;
  let perTokenIndexerKv = 0;
  let explicitPoolBytesPerBlock: number | undefined;
  let sharedPoolExtraBlocksPerSeq: number | undefined;
  let linearStatePooledInBlocks: boolean | undefined;
  let glmKpoolUnpaddedBytesPerToken: number | undefined;
  let cedKvSourceCount: number | undefined;
  let cedUnpaddedBytesPerToken: number | undefined;
  let usesA5PackedCedCache: boolean | undefined;
  let perSeqSingleBlockLinear = 0;
  let perSeqLinear = 0;
  const linearStateBlocksPerSeq = 1 + Math.max(0, Math.round(numSpecTokens));
  let localFullAttnLayerCount = 0;
  let localLinearLayerCount = 0;
  let localMlaLayerCount = 0;
  let localDsaLayerCount = 0;
  let primaryFullAttn: AttentionSpec | null = null;
  let firstLinearAttn: AttentionSpec | null = null;
  let recurrentStateBytesPerLayerPerSeq = 0;
  let convStateBytesPerLayerPerSeq = 0;
  let latentBytesPerTokenPerLayer = 0;
  let indexerBytesPerTokenPerLayer = 0;

  const cedLayers = rankLayers.filter((l) => l.attention.isKvSource !== undefined);
  let v4: V4Layout | undefined;
  const globalMtp = numSpecTokens > 0 && isExplicitMtpMethod(speculativeMethod) ? spec.numMtpLayers : 0;
  const v4Draft =
    numSpecTokens > 0 && isExplicitDsparkMethod(speculativeMethod) && spec.bundledDspark?.attention.v4
      ? spec.bundledDspark.numLayers
      : 0;
  const draftLayers = rankLayers.at(-1)?.index === spec.numLayers - 1 ? globalMtp + v4Draft : 0;
  // Specialized layouts below handle their own draft owners. In an
  // ordinary dense/MLA cache, an MTP decoder owns a full KV page too.
  const includeDraft =
    draftLayers &&
    !spec.layers[0]?.attention.v4 &&
    !spec.layers[0]?.attention.v41 &&
    !sharedStatePool(spec) &&
    !isGlmKpoolHybridSpec(spec);
  const owners = includeDraft
    ? [...rankLayers, ...Array.from({ length: draftLayers }, (_, i) => mtpWeights(spec, i).layer)]
    : rankLayers;
  for (const layer of owners) {
    const a = layer.attention;
    if (a.v4) {
      localFullAttnLayerCount++;
      if (a.v4.ratio === 4) localDsaLayerCount++;
      primaryFullAttn ??= a;
      continue;
    }
    if (a.isKvSource !== undefined) {
      localFullAttnLayerCount += 1;
      localDsaLayerCount += 1;
      localMlaLayerCount += 1;
      if (!primaryFullAttn) primaryFullAttn = a;
      continue;
    }
    if (a.kind === "linear_kda") {
      localLinearLayerCount += 1;
      if (!firstLinearAttn) firstLinearAttn = a;
      const st = linearStateBytesPerSeqLayer(a, params.stateShards, numSpecTokens);
      if (recurrentStateBytesPerLayerPerSeq === 0) {
        recurrentStateBytesPerLayerPerSeq = st.recurrentBytes;
        convStateBytesPerLayerPerSeq = st.convBytes;
      }
      perSeqSingleBlockLinear += st.singleBlockBytes;
      perSeqLinear += st.totalBytes;
    } else if (a.kind === "mla") {
      localFullAttnLayerCount += 1;
      localMlaLayerCount += 1;
      if (!primaryFullAttn) primaryFullAttn = a;
      const latentFull = mlaSlotBytes(a, kvElemBytes);
      if (latentBytesPerTokenPerLayer === 0) latentBytesPerTokenPerLayer = latentFull;
      // MLA has 1 shared latent head: TP replicates it; only DCP > 1 shards along sequence axis
      localMainKvSlot += latentFull;
      perTokenMainKv += latentFull / safeDcp;
    } else if (a.kind === "dsa") {
      localFullAttnLayerCount += 1;
      localDsaLayerCount += 1;
      if (!primaryFullAttn) primaryFullAttn = a;
      if (a.kvLoraRank !== undefined) {
        localMlaLayerCount += 1;
        const latentFull = mlaSlotBytes(a, kvElemBytes);
        if (latentBytesPerTokenPerLayer === 0) latentBytesPerTokenPerLayer = latentFull;
        localMainKvSlot += latentFull;
        perTokenMainKv += latentFull / safeDcp;
      } else {
        const { localKvDim } = getPerRankKvHeadLayout(a, tpSize);
        const mainSlot = 2 * localKvDim * kvElemBytes;
        localMainKvSlot += mainSlot;
        perTokenMainKv += mainSlot / safeDcp;
      }
      // sfa_cp.py: lightning indexer k_cache is replicated per rank (NOT divided by safeDcp)
      const idxBytes = indexerBytesPerTokenLayer(a);
      if (indexerBytesPerTokenPerLayer === 0) indexerBytesPerTokenPerLayer = idxBytes;
      perTokenIndexerKv += idxBytes;
    } else {
      localFullAttnLayerCount += 1;
      if (!primaryFullAttn) primaryFullAttn = a;
      const { localKvDim } = getPerRankKvHeadLayout(a, tpSize);
      const mainSlot = 2 * localKvDim * kvElemBytes;
      localMainKvSlot += mainSlot;
      perTokenMainKv += mainSlot / safeDcp;
      if (a.msa) {
        // One uncompressed index K per rank, independent of the local number of KV heads.
        indexerBytesPerTokenPerLayer = a.msa.dim * kvElemBytes;
        perTokenIndexerKv += indexerBytesPerTokenPerLayer;
      }
    }
  }

  const qsa = spec.layers.some((l) => l.attention.qsa)
    ? qsaLayout(spec, rankLayers, {
        block: effectiveBlockSize ?? 128,
        tp: tpSize,
        k: numSpecTokens,
        globalMtp,
      })
    : undefined;
  const hybrid =
    !qsa && sharedStatePool(spec) ? hybridLayout(spec, rankLayers, globalMtp, numSpecTokens) : undefined;
  if (qsa) {
    const block = effectiveBlockSize ?? 128;
    explicitPoolBytesPerBlock = qsa.bytesPerBlock;
    sharedPoolExtraBlocksPerSeq = qsa.extraBlocks;
    linearStatePooledInBlocks = true;
    perTokenIndexerKv = ((qsa.indexBytes + qsa.ringBytes) * qsa.slots) / block;
    localMainKvSlot = qsa.bytesPerBlock / block - perTokenIndexerKv;
    perTokenMainKv = localMainKvSlot;
    indexerBytesPerTokenPerLayer = qsa.indexBytes / block;
  } else if (hybrid) {
    const ref = spec.layers.find((l) => l.attention.kind !== "linear_kda")!.attention;
    const token = fullPageToken(ref, tpSize, kvElemBytes);
    const block = effectiveBlockSize ?? 128;
    // K3.1 uses an independent index page per local full layer, even when
    // projected recurrent groups need more slots than local full attention.
    explicitPoolBytesPerBlock = block * (token * hybrid.slots + perTokenIndexerKv * safeDcp);
    sharedPoolExtraBlocksPerSeq = hybrid.extraBlocks;
    linearStatePooledInBlocks = true;
    perTokenMainKv = (token * hybrid.slots) / safeDcp;
    localMainKvSlot = token * hybrid.slots;
  } else if (rankLayers[0]?.attention.v4) {
    const concurrent = useV2ModelRunner ? ppSize + 1 : Math.max(2, ppSize);
    const block = effectiveBlockSize ?? 128;
    v4 = v4Layout(rankLayers, {
      block,
      a5: hardwareFamily === "A5",
      fp8: kvElemBytes === 1,
      inFlight: concurrent * Math.max(1, maxNumBatchedTokens ?? 2048),
      draftLayers,
    });
    explicitPoolBytesPerBlock = v4.bytesPerBlock;
    const longHistoryBlocks = (v4.c4 ? 1 / 4 : 0) + (v4.c128 ? 1 / 128 : 0);
    perTokenIndexerKv = (v4.slots * v4.bytesPerIndexPage * longHistoryBlocks) / block;
    perTokenMainKv = (v4.bytesPerBlock * longHistoryBlocks) / block - perTokenIndexerKv;
    localMainKvSlot = perTokenMainKv;
    latentBytesPerTokenPerLayer = rankLayers[0].attention.headDim * kvElemBytes;
    indexerBytesPerTokenPerLayer = v4.bytesPerIndexPage / block;
  } else if (cedLayers.length > 0) {
    // DeepSeek-V4.1 CED/YOCO layer-outermost pool (vllm_ascend/models/deepseek_v41/cache_config.py:get_layer_tuples)
    // Hardware-selected cache ABI is fixed per hardware profile (A5 packed vs BF16+INT8), independent of generic kvCacheDtype
    const blockSize = Math.max(2, effectiveBlockSize ?? 128);
    const virtualBlockTokens = blockSize * safeDcp;
    const usesA5 = hardwareFamily === "A5";
    usesA5PackedCedCache = usesA5;
    const sourceLayers = cedLayers.filter((l) => l.attention.isKvSource === true);
    cedKvSourceCount = sourceLayers.length;
    const sampleA = (sourceLayers[0] ?? cedLayers[0])!.attention;
    const kvWidth = sampleA.kvHeadDim ?? sampleA.kvLoraRank ?? 512;
    const mlaStateBytes = usesA5 ? Math.floor(kvWidth / 2) + Math.floor(kvWidth / 16) * 2 : kvWidth * 2;
    const idxDim = sampleA.indexHeadDim ?? 128;
    const idxStateBytes = usesA5 ? Math.floor(idxDim / 2) + Math.floor(idxDim / 32) : idxDim + 2;
    const swaRowBytes = usesA5 ? kvWidth + Math.floor(kvWidth / 32) * 2 : kvWidth * 2;
    const swaPageBytes = blockSize * swaRowBytes;
    const stateRingBytes = 32 * (2 * kvWidth) * 4;
    const foldedCandidateBytes = Math.floor(virtualBlockTokens / 8) * (8 * idxStateBytes);
    latentBytesPerTokenPerLayer = mlaStateBytes;
    indexerBytesPerTokenPerLayer = idxStateBytes;

    const isLastPpStage = ppSize <= 1 || rankLayers.some((l) => l.index === spec.numLayers - 1);
    const usesCedDraftSwa =
      Math.round(numSpecTokens) > 0 && isMtpOrDsparkSpeculativeMethod(speculativeMethod) && isLastPpStage;
    const draftSwaSlotCount = usesCedDraftSwa ? Math.max(1, spec.numMtpLayers || 3) : 0;
    let cedPoolBlockBytes = 0;
    let cedUnpaddedMainBytes = 0;
    let cedUnpaddedIdxBytes = 0;
    if (sourceLayers.length > 0) {
      for (let slotIdx = 0; slotIdx < sourceLayers.length; slotIdx += 1) {
        const srcA = sourceLayers[slotIdx]!.attention;
        const ratio = Math.max(1, srcA.kvCompressRatio ?? 1);
        const kvBytes = Math.floor(blockSize / ratio) * mlaStateBytes;
        const idxBytes = Math.floor(virtualBlockTokens / ratio) * idxStateBytes;
        const foldedBytes = usesA5 && srcA.isCandidateSource ? foldedCandidateBytes : 0;
        const hasSwaAlias = cedLayers.length > slotIdx || slotIdx < draftSwaSlotCount;
        const aliasMax = Math.max(hasSwaAlias ? swaPageBytes : 0, ratio === 2 ? stateRingBytes : 0);
        cedUnpaddedMainBytes += kvBytes;
        cedUnpaddedIdxBytes += idxBytes;
        cedPoolBlockBytes += Math.max(kvBytes + idxBytes + foldedBytes, aliasMax);
      }
    } else {
      cedPoolBlockBytes = Math.max(1, Math.ceil(cedLayers.length / 10)) * swaPageBytes;
    }
    const slidingWin = Math.max(1, sampleA.slidingWindow ?? 128);
    const effMaxLen = Math.max(1, maxModelLen ?? 32768);
    const effBatched = Math.max(1, maxNumBatchedTokens ?? 2048);
    // vllm/config/vllm.py#L589-L610: async scheduling holds 2 batches on PP=1 (or ppSize + 1 on MRV2 PP>1)
    const safePp = Math.max(1, ppSize);
    const maxConcurrentBatches = useV2ModelRunner ? safePp + 1 : safePp <= 1 ? 2 : safePp;
    const maxInFlightTokens = maxConcurrentBatches * effBatched;
    const swaTokens = Math.min(slidingWin - 1 + maxInFlightTokens, effMaxLen);
    const swaBlocksPerGroup = Math.ceil(swaTokens / blockSize) + 1;
    const swaSlotDiv = sourceLayers.length > 0 ? sourceLayers.length : Math.min(4, cedLayers.length);
    const swaGroupCount = Math.ceil(cedLayers.length / Math.max(1, swaSlotDiv));
    // vllm_ascend/models/deepseek_v41/cache_config.py#L220-L227: DSpark/MTP draft SWA layers form a separate group
    const draftSwaGroupCount = draftSwaSlotCount > 0 ? 1 : 0;
    const hasRatio2Compressor = sourceLayers.some((l) => (l.attention.kvCompressRatio ?? 1) === 2);
    sharedPoolExtraBlocksPerSeq =
      (hasRatio2Compressor ? 1 : 0) + (swaGroupCount + draftSwaGroupCount) * swaBlocksPerGroup;

    const basePoolBytes = Math.round(localMainKvSlot * blockSize + perTokenIndexerKv * virtualBlockTokens);
    explicitPoolBytesPerBlock = basePoolBytes + cedPoolBlockBytes;
    cedUnpaddedBytesPerToken = Math.round((cedUnpaddedMainBytes + cedUnpaddedIdxBytes) / virtualBlockTokens);
    perTokenMainKv += (cedPoolBlockBytes - cedUnpaddedIdxBytes) / virtualBlockTokens;
    perTokenIndexerKv += cedUnpaddedIdxBytes / virtualBlockTokens;
    localMainKvSlot += (cedPoolBlockBytes - cedUnpaddedIdxBytes) / blockSize;
  } else if (
    spec.layers.some((l) => l.attention.kind === "linear_kda") &&
    spec.layers.some(
      (l) =>
        l.attention.kind === "dsa" &&
        l.attention.kvLoraRank !== undefined &&
        (l.attention.indexKpool ?? 1) > 1,
    ) &&
    spec.layers.every((l) => l.attention.kind === "linear_kda" || l.attention.kvLoraRank !== undefined)
  ) {
    // GLM-5.3-Flash KPool + KDA + MLA two-class physical page layout (vllm_ascend/models/glm5next/cache_config.py)
    const blockSize = Math.max(16, effectiveBlockSize ?? 128);
    const virtualBlockTokens = blockSize * safeDcp;
    const globalMla = spec.layers.find((l) => l.attention.kind !== "linear_kda")!.attention;
    const globalLin = spec.layers.find((l) => l.attention.kind === "linear_kda")!.attention;
    let maxRunLen = 0;
    let curRun = 0;
    for (const l of spec.layers) {
      if (l.attention.kind === "linear_kda") {
        curRun += 1;
        if (curRun > maxRunLen) maxRunLen = curRun;
      } else {
        curRun = 0;
      }
    }
    const mambaGroupCount = Math.max(1, maxRunLen);
    const allMambaIndices = spec.layers.filter((l) => l.attention.kind === "linear_kda").map((l) => l.index);
    const rankIndexSet = new Set(rankLayers.map((l) => l.index));
    const projectedMambaCounts = Array.from(
      { length: mambaGroupCount },
      (_, off) =>
        allMambaIndices.filter((_, idx) => idx % mambaGroupCount === off).filter((i) => rankIndexSet.has(i))
          .length,
    );
    const isLastPpStage = ppSize <= 1 || rankLayers.some((l) => l.index === spec.numLayers - 1);
    const mtpMlaSlots =
      usesModelMtpDraftLayers(spec, numSpecTokens, speculativeMethod) && isLastPpStage
        ? spec.numMtpLayers
        : 0;
    const localMlaLayers = rankLayers.filter((l) => l.attention.kind !== "linear_kda");
    const totalLocalMlaSlots = localMlaLayers.length + mtpMlaSlots;
    const mainSlotCount = Math.max(totalLocalMlaSlots, ...projectedMambaCounts);
    const smallSlotCount = totalLocalMlaSlots;

    const mlaLatentPerTok = mlaSlotBytes(globalMla, kvElemBytes);
    const mlaUnpaddedPage = blockSize * mlaLatentPerTok;
    const mambaUnpaddedPage = linearStateBytesPerSeqLayer(
      globalLin,
      params.stateShards,
      numSpecTokens,
    ).singleBlockBytes;
    const mainPageSize = Math.max(mlaUnpaddedPage, mambaUnpaddedPage);

    const kpool = Math.max(2, globalMla.indexKpool ?? 4);
    const idxDim = globalMla.indexHeadDim ?? 128;
    const idxEntryBytes = Math.round(indexerBytesPerTokenLayer({ ...globalMla, indexKpool: 1 }));
    const idxUnpaddedPage = Math.ceil(virtualBlockTokens / kpool) * idxEntryBytes;
    const tailRingCap = kpool + Math.max(0, Math.round(numSpecTokens));
    const tailUnpaddedPage = 2 * tailRingCap * idxDim * 4;
    const smallPageSize = Math.max(idxUnpaddedPage, tailUnpaddedPage);

    glmKpoolUnpaddedBytesPerToken = Math.round(perTokenMainKv + perTokenIndexerKv);
    explicitPoolBytesPerBlock = mainSlotCount * mainPageSize + smallSlotCount * smallPageSize;
    linearStatePooledInBlocks = true;
    const activeMambaGroups = projectedMambaCounts.filter((c) => c > 0).length;
    sharedPoolExtraBlocksPerSeq = (smallSlotCount > 0 ? 1 : 0) + activeMambaGroups * linearStateBlocksPerSeq;
    const smallTotalBytes = smallSlotCount * smallPageSize;
    const mainTotalBytes = mainSlotCount * mainPageSize;
    perTokenMainKv = mainTotalBytes / virtualBlockTokens;
    perTokenIndexerKv = smallTotalBytes / virtualBlockTokens;
    localMainKvSlot = mainTotalBytes / blockSize;
  }

  const refAttn =
    primaryFullAttn ??
    spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention ??
    spec.layers[0]!.attention;
  const { localKvHeads: localKvHeadsPerRank } = getPerRankKvHeadLayout(refAttn, tpSize);

  const perTokenMainKvBytes = Math.round(perTokenMainKv);
  const perTokenIndexerKvBytes = Math.round(perTokenIndexerKv);
  const perTokenPagedKvBytes = Math.round(perTokenMainKv + perTokenIndexerKv);
  const localMainKvBytesPerSlot = Math.round(localMainKvSlot);
  const singleBlockFixedLinearStateBytes = Math.round(perSeqSingleBlockLinear);
  const perSeqFixedLinearStateBytes = Math.round(perSeqLinear);
  const totalFixedLinearStateBytes = linearStatePooledInBlocks ? 0 : perSeqFixedLinearStateBytes * maxNumSeqs;

  return {
    ...(v4 ? { v4 } : {}),
    ...(qsa ? { qsa } : {}),
    ...(hybrid ? { hybrid } : {}),
    perTokenPagedKvBytes,
    perTokenMainKvBytes,
    perTokenIndexerKvBytes,
    localMainKvBytesPerSlot,
    ...(explicitPoolBytesPerBlock !== undefined ? { explicitPoolBytesPerBlock } : {}),
    ...(sharedPoolExtraBlocksPerSeq !== undefined ? { sharedPoolExtraBlocksPerSeq } : {}),
    ...(linearStatePooledInBlocks !== undefined ? { linearStatePooledInBlocks } : {}),
    ...(glmKpoolUnpaddedBytesPerToken !== undefined ? { glmKpoolUnpaddedBytesPerToken } : {}),
    ...(cedKvSourceCount !== undefined ? { cedKvSourceCount } : {}),
    ...(cedUnpaddedBytesPerToken !== undefined ? { cedUnpaddedBytesPerToken } : {}),
    ...(usesA5PackedCedCache !== undefined ? { usesA5PackedCedCache } : {}),
    singleBlockFixedLinearStateBytes,
    linearStateBlocksPerSeq: localLinearLayerCount > 0 ? linearStateBlocksPerSeq : 0,
    perSeqFixedLinearStateBytes,
    totalFixedLinearStateBytes,
    localFullAttnLayerCount,
    localLinearLayerCount,
    localMlaLayerCount,
    localDsaLayerCount,
    localKvHeadsPerRank,
    primaryFullAttn: refAttn,
    firstLinearAttn,
    recurrentStateBytesPerLayerPerSeq,
    convStateBytesPerLayerPerSeq,
    latentBytesPerTokenPerLayer,
    indexerBytesPerTokenPerLayer,
  };
}

interface WeightBreakdownResult {
  lowBytes: number;
  pointBytes: number;
  highBytes: number;
  residentScaleBytes: number;
  activeScaleBytes: number;
  activeWeightBytesPerRank: number;
  effectiveWeightPrecision: string;
  effectiveLinearElemBytes: number;
  nzApplied: boolean;
  engramNpuWeightBytesPerRank: number;
  engramHostDramBytesPerNode: number;
  engramEtpSize: number;
  engramActuallyShared: boolean;
  anatomy: WeightAnatomyBreakdown;
  formula: string;
  notes: string[];
}

const STANDALONE_DRAFT_METHODS: ReadonlySet<string> = new Set([
  "draft_model",
  "eagle",
  "eagle3",
  "dflash",
  "dflash2",
  "dspark",
  "medusa",
  "mlp_speculator",
]);

function isExplicitMtpMethod(method: string | undefined): boolean {
  if (!method) return false;
  const m = method.trim().toLowerCase();
  return m === "mtp" || m === "deepseek_mtp" || m === "glm5_next_mtp" || m.endsWith("_mtp");
}

function isExplicitDsparkMethod(method: string | undefined): boolean {
  if (!method) return false;
  return method.trim().toLowerCase() === "dspark";
}

function isStandaloneDraftMethod(method: string | undefined): boolean {
  if (!method) return false;
  return STANDALONE_DRAFT_METHODS.has(method.trim().toLowerCase());
}

function mapSpecConfigQuantToWeightPrecision(raw: unknown): WeightPrecision | undefined {
  if (typeof raw !== "string") return undefined;
  const norm = raw.trim().toLowerCase();
  if (!norm || norm === "none" || norm === "null") return undefined;
  if (norm === "bf16" || norm === "bfloat16") return "bf16";
  if (norm === "fp16" || norm === "float16") return "fp16";
  if (norm.includes("w4a8")) return "w4a8";
  if (norm.includes("w8a8sc")) return "w8a8sc_310p";
  if (norm.includes("w8a8_dynamic") || norm.includes("w8a8s")) return "w8a8_dynamic";
  if (norm.includes("w8a8") || norm.includes("ascend")) return "w8a8_dynamic";
  if (norm.includes("fp8") || norm.includes("mxfp8")) return "fp8_block";
  return undefined;
}

function resolveDraftTpSize(
  tpSize: number,
  draftSpec: ModelSpec,
  speculativeConfig?: Readonly<Record<string, unknown>>,
): number {
  const raw = speculativeConfig?.draft_tensor_parallel_size;
  const parsed = raw !== undefined ? parseSpeculativePydanticInt(raw) : undefined;
  const baseTp = parsed !== undefined && parsed >= 1 ? Math.min(tpSize, parsed) : tpSize;
  const firstAttn = draftSpec.layers[0]?.attention;
  if (!firstAttn || baseTp <= 1) return Math.max(1, baseTp);
  const isMlaOrKda =
    firstAttn.kind === "mla" ||
    firstAttn.kind === "linear_kda" ||
    (firstAttn.kind === "dsa" && firstAttn.kvLoraRank !== undefined);
  for (let d = baseTp; d >= 1; d -= 1) {
    if (firstAttn.numHeads % d !== 0) continue;
    if (!isMlaOrKda) {
      const kvOk =
        firstAttn.numKvHeads >= d ? firstAttn.numKvHeads % d === 0 : d % firstAttn.numKvHeads === 0;
      if (!kvOk) continue;
    }
    return d;
  }
  return 1;
}

interface ModuleQuantProfile {
  kind: "float" | "int8" | "w4" | "mxfp8" | "fp8_block";
  /** 写入总权重字节的单价（MXFP8 为 33/32，含 E8M0 块缩放） */
  elemBytes: number;
  /** 写入 WeightAnatomyBreakdown 纯权重桶的单价（MXFP8 为 1，其余同 elemBytes） */
  anatomyWeightElemBytes: number;
  /** MXFP8 E8M0 块缩放每元素额外字节（1/32，其余为 0） */
  mxfp8ScaleElemBytes: number;
  /** 是否属于量化权重（决定 weightNzMode=1 下是否应用 FRACTAL_NZ） */
  isQuantized: boolean;
  /** W4A8 按通道时为 0。 */
  groupSize: number;
}

function resolveTokenQuantProfile(
  token: QuantPrecisionToken,
  fallback: ModuleQuantProfile,
  groupSize: number,
  card: AscendCalcCardSpec,
  version: RuleVersion,
): ModuleQuantProfile {
  const upper = token.trim().toUpperCase();
  if (
    upper === "FLOAT" ||
    upper === "BF16" ||
    upper === "FP16" ||
    upper === "BFLOAT16" ||
    upper === "FLOAT16"
  ) {
    return {
      kind: "float",
      elemBytes: 2,
      anatomyWeightElemBytes: 2,
      mxfp8ScaleElemBytes: 0,
      isQuantized: false,
      groupSize,
    };
  }
  if (upper === "FP32" || upper === "FLOAT32") {
    return {
      kind: "float",
      elemBytes: 4,
      anatomyWeightElemBytes: 4,
      mxfp8ScaleElemBytes: 0,
      isQuantized: false,
      groupSize,
    };
  }
  if (upper.startsWith("W4")) {
    return {
      kind: "w4",
      elemBytes: 0.5,
      anatomyWeightElemBytes: 0.5,
      mxfp8ScaleElemBytes: 0,
      isQuantized: true,
      groupSize,
    };
  }
  if (upper === "MXFP8") {
    return {
      kind: "mxfp8",
      elemBytes: 33 / 32,
      anatomyWeightElemBytes: 1,
      mxfp8ScaleElemBytes: 1 / 32,
      isQuantized: true,
      groupSize: 32,
    };
  }
  if (upper.startsWith("FP8")) {
    if (card.family === "A5") {
      return {
        kind: "mxfp8",
        elemBytes: 33 / 32,
        anatomyWeightElemBytes: 1,
        mxfp8ScaleElemBytes: 1 / 32,
        isQuantized: true,
        groupSize: 32,
      };
    }
    if ((card.family === "A2" || card.family === "A3") && version === "v0.30.0") {
      return {
        kind: "float",
        elemBytes: 2,
        anatomyWeightElemBytes: 2,
        mxfp8ScaleElemBytes: 0,
        isQuantized: false,
        groupSize,
      };
    }
    return {
      kind: "fp8_block",
      elemBytes: 1,
      anatomyWeightElemBytes: 1,
      mxfp8ScaleElemBytes: 0,
      isQuantized: true,
      groupSize: 128,
    };
  }
  if (upper.startsWith("W8") || upper.includes("INT8")) {
    return {
      kind: "int8",
      elemBytes: 1,
      anatomyWeightElemBytes: 1,
      mxfp8ScaleElemBytes: 0,
      isQuantized: true,
      groupSize,
    };
  }
  return fallback;
}

function computeLinearScaleBytes(params: number, outChannels: number, profile: ModuleQuantProfile): number {
  if (profile.kind === "int8") return outChannels * 8;
  // After ModelSlim post-load INT Linear keeps FP32 + INT64 scales,
  // FP32 offset and the reduced FP32 scale_bias. Exclude transient sums.
  if (profile.kind === "w4")
    return profile.groupSize === 0
      ? outChannels * 20
      : Math.ceil(params / profile.groupSize) * 4 + outChannels * 4;
  if (profile.kind === "fp8_block") return Math.ceil(params / (128 * 128)) * 4;
  return 0;
}

function computeMoeExpertScaleBytes(
  totalParams: number,
  expertSlots: number,
  localMoeI: number,
  hidden: number,
  profile: ModuleQuantProfile,
): number {
  if (profile.kind === "int8") {
    return expertSlots * (2 * localMoeI * 8 + hidden * 4);
  }
  if (profile.kind === "w4") {
    // Per-channel W4A8 MoE keeps the INT64 scale, FP32 offset and FP32
    // scale_bias per output. The 16 on-disk down-projection sums collapse.
    if (profile.groupSize === 0) return expertSlots * (2 * localMoeI + hidden) * 16;
    return Math.ceil(totalParams / profile.groupSize) * 4 + expertSlots * (2 * localMoeI + hidden) * 4;
  }
  if (profile.kind === "fp8_block") {
    return Math.ceil(totalParams / (128 * 128)) * 4;
  }
  return 0;
}

function computeWeightsPerRank(params: {
  sfaPath?: Parameters<typeof retainedSfaProjections>[4];
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  version: RuleVersion;
  weightPrecision: WeightPrecision;
  weightNzMode: 0 | 1 | 2;
  tpSize: number;
  ppSize: number;
  dpSize?: number;
  dpLocalSize?: number;
  pcpSize?: number;
  epWorldSize: number;
  enableEp: boolean;
  enableSharedExpertDp?: boolean;
  enableEplb?: boolean;
  dynamicEplb?: boolean;
  numRedundantExperts?: number;
  engramCpuOffload?: boolean;
  engramDpSharedMemory?: boolean;
  numSpecTokens?: number;
  speculativeMethod?: string | undefined;
  speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  quantPrecisionMap?: QuantPrecisionMap | undefined;
  draftModelSpec?: ModelSpec | undefined;
  draftWeightPrecision?: WeightPrecision | undefined;
  skipUniformDelta?: boolean;
  stage?: ContiguousPpStage;
}): WeightBreakdownResult {
  const {
    spec,
    card,
    version,
    weightPrecision,
    weightNzMode,
    tpSize,
    ppSize,
    dpSize = 1,
    dpLocalSize,
    pcpSize = 1,
    epWorldSize,
    enableEp,
    enableSharedExpertDp = false,
    enableEplb = false,
    dynamicEplb = false,
    numRedundantExperts = 0,
    engramCpuOffload,
    engramDpSharedMemory,
    numSpecTokens = 0,
    speculativeMethod,
    speculativeConfig,
    quantPrecisionMap,
    draftModelSpec,
    draftWeightPrecision,
    skipUniformDelta = false,
    stage,
  } = params;
  const safeDp = Math.max(1, dpSize);
  const safePcp = Math.max(1, pcpSize);
  const safeRedundantExperts = Math.max(0, Math.trunc(numRedundantExperts));
  // Per domain4CpPd.ts#L768-L770 & sequence-parallel.md#L219: enable_shared_expert_dp only takes effect when EP is enabled and TP > 1
  const effectiveSharedExpertDp = Boolean(enableSharedExpertDp && enableEp && tpSize > 1);
  const quantGroupSize = Math.max(0, Math.trunc(quantPrecisionMap?.groupSize ?? 0));

  const isFp8SilentBf16 =
    weightPrecision === "fp8_block" &&
    (card.family === "A2" || card.family === "A3") &&
    version === "v0.30.0";
  const isFp8Mxfp8 = weightPrecision === "fp8_block" && card.family === "A5" && spec.hidden % 32 === 0;
  const isInt8Quant =
    weightPrecision === "w8a8" || weightPrecision === "w8a8_dynamic" || weightPrecision === "w8a8sc_310p";
  const isW4a8 = weightPrecision === "w4a8";
  // w8a8_static.py#L33 仅注册 "linear"（不含 "moe"），未量化 MoE 专家走 AscendUnquantizedFusedMoEMethod (2 B/elem)
  const isStaticW8a8NoMoe = weightPrecision === "w8a8";
  const moeInfo = getMoeInfo(spec);

  const floatElemBytes = 2;
  let quantElemBytes = 2;
  let effectiveWeightPrecision: string = weightPrecision;
  if (isFp8Mxfp8) {
    quantElemBytes = 33 / 32; // 1.03125 B/elem (1B FP8 + 1B E8M0 per 32 elems)
    effectiveWeightPrecision = "mxfp8 (33/32 B/elem)";
  } else if (isFp8SilentBf16) {
    quantElemBytes = 2;
    effectiveWeightPrecision = "bf16 (FP8 静默反量化)";
  } else if (weightPrecision === "fp8_block") {
    quantElemBytes = 2;
    effectiveWeightPrecision = "unsupported-fp8";
  } else if (isStaticW8a8NoMoe && moeInfo.isMoe) {
    quantElemBytes = 1;
    effectiveWeightPrecision = "w8a8 (仅 Linear INT8，MoE 专家保持 FP16/BF16)";
  } else if (isInt8Quant) {
    quantElemBytes = 1;
  } else if (isW4a8) {
    quantElemBytes = 0.5;
  }

  const isQuantizedLinear = isInt8Quant || isW4a8 || isFp8Mxfp8;
  // Layer cost for contiguous PP stage
  const activeStage = stage ?? getContiguousPpStages(spec, ppSize)[0]!;
  // For MXFP8 (33/32 B/elem), split pure weight bytes (1 B/elem) vs E8M0 scale bytes (1/32 B/elem) in anatomy so there is zero double-counting
  const anatomyQuantWeightElemBytes = isFp8Mxfp8 ? 1 : quantElemBytes;
  const mxfp8ScaleElemBytes = isFp8Mxfp8 ? 1 / 32 : 0;

  const defaultLinearProfile: ModuleQuantProfile = {
    kind: isFp8Mxfp8 ? "mxfp8" : isInt8Quant ? "int8" : isW4a8 ? "w4" : "float",
    elemBytes: quantElemBytes,
    anatomyWeightElemBytes: anatomyQuantWeightElemBytes,
    mxfp8ScaleElemBytes,
    isQuantized: isQuantizedLinear,
    groupSize: quantGroupSize,
  };
  const floatProfile: ModuleQuantProfile = {
    kind: "float",
    elemBytes: floatElemBytes,
    anatomyWeightElemBytes: floatElemBytes,
    mxfp8ScaleElemBytes: 0,
    isQuantized: false,
    groupSize: quantGroupSize,
  };
  const defaultMoeProfile: ModuleQuantProfile = isStaticW8a8NoMoe ? floatProfile : defaultLinearProfile;

  let recalculatedLayerCount = 0;
  let recalculatedModuleCount = 0;
  let floatFallbackModuleCount = 0;
  let defaultAssumedLayerCount = 0;
  let hasAnyQuantizedWeight = isQuantizedLinear;

  const perLayerCost = (
    layer: LayerSpec,
    opts?: { hiddenOverride?: number; allowEplb?: boolean; trackMixedPrecision?: boolean },
  ): {
    nonQuantBytes: number;
    activeNonQuantBytes: number;
    quantWeightBytes: number;
    residentScaleBytes: number;
    activeScaleBytes: number;
    activeQuantWeightBytes: number;
    unquantLinearNzBytes: number;
    attentionBytes: number;
    denseMlpBytes: number;
    routedExpertBytes: number;
    eplbRedundantBytes: number;
    sharedExpertBytes: number;
    normRouterBytes: number;
    mxfp8ExtraScaleBytes: number;
  } => {
    const H = opts?.hiddenOverride ?? spec.hidden;
    const allowEplb = opts?.allowEplb ?? true;
    const trackMixed = opts?.trackMixedPrecision ?? true;
    const a = layer.attention;
    const layerEntry = quantPrecisionMap?.layers[layer.index];
    const hasLayerMap = layerEntry !== undefined;
    if (trackMixed && quantPrecisionMap) {
      if (hasLayerMap) {
        recalculatedLayerCount += 1;
      } else {
        defaultAssumedLayerCount += 1;
      }
    }

    const resolveRoleProfile = (
      roles: readonly QuantModuleRole[],
      fallback: ModuleQuantProfile,
    ): ModuleQuantProfile => {
      if (!layerEntry) return fallback;
      for (const r of roles) {
        const tok = layerEntry.modules[r];
        if (tok !== undefined) {
          const prof = resolveTokenQuantProfile(tok, fallback, quantGroupSize, card, version);
          if (trackMixed) {
            recalculatedModuleCount += 1;
            if (!prof.isQuantized && fallback.isQuantized) {
              floatFallbackModuleCount += 1;
            }
          }
          if (prof.isQuantized) hasAnyQuantizedWeight = true;
          return prof;
        }
      }
      return fallback;
    };

    let normRouterParams = 2 * H * (layer.hyperConnection?.streams ?? 1);
    let attnNonQuantParams = 0;
    let activeNonQuantParams = normRouterParams;
    const ple = layer.hyperConnection?.ple;
    // Saved int64 multipliers, head vocabulary sizes and offsets.
    if (ple) normRouterParams += ((ple.size + 2 * ple.heads) * 8) / floatElemBytes;
    let quantWeightBytes = 0;
    let activeQuantWeightBytes = 0;
    let nonQuantLinearBytes = 0;
    let activeNonQuantLinearBytes = 0;
    let unquantLinearNzBytes = 0;
    let residentScaleBytes = 0;
    let activeScaleBytes = 0;
    let mxfp8ExtraScaleBytes = 0;
    let attentionBytes = 0;
    let denseMlpBytes = 0;
    let routedExpertBytes = 0;
    let eplbRedundantBytes = 0;
    let sharedExpertBytes = 0;

    const addLinearProj = (
      pParams: number,
      pOutChannels: number,
      profile: ModuleQuantProfile,
      bucket: "attn" | "dense" | "shared" | "routed",
    ): void => {
      const wBytes = pParams * profile.elemBytes;
      const anatBytes = pParams * profile.anatomyWeightElemBytes;
      const scBytes = computeLinearScaleBytes(pParams, pOutChannels, profile);
      const mxBytes = pParams * profile.mxfp8ScaleElemBytes;
      if (profile.isQuantized) {
        quantWeightBytes += wBytes;
        activeQuantWeightBytes += wBytes;
        residentScaleBytes += scBytes;
        activeScaleBytes += scBytes;
        mxfp8ExtraScaleBytes += mxBytes;
      } else {
        nonQuantLinearBytes += wBytes;
        activeNonQuantLinearBytes += wBytes;
        unquantLinearNzBytes += wBytes;
      }
      if (bucket === "attn") attentionBytes += anatBytes;
      else if (bucket === "dense") denseMlpBytes += anatBytes;
      else if (bucket === "routed") routedExpertBytes += anatBytes;
      else sharedExpertBytes += anatBytes;
    };

    const projections = rankProjections(
      layer,
      H,
      tpSize,
      a.kind === "linear_kda" ? linearShards(spec, version, tpSize, safePcp) : tpSize,
    );
    const { attnProjs } = projections;
    normRouterParams += projections.normRouterParams;
    attnNonQuantParams += projections.attnNonQuantParams;
    activeNonQuantParams += projections.activeNonQuantParams;
    for (const p of projections.routed) {
      const profile = hasLayerMap ? resolveRoleProfile(p.roles, defaultLinearProfile) : defaultLinearProfile;
      addLinearProj(p.params, p.out, profile, "routed");
    }
    attentionBytes += attnNonQuantParams * floatElemBytes;
    if (!hasLayerMap) {
      let attnLinearParams = 0;
      let attnOutChannels = 0;
      for (const p of attnProjs) {
        attnLinearParams += p.params;
        attnOutChannels += p.out;
      }
      addLinearProj(attnLinearParams, attnOutChannels, defaultLinearProfile, "attn");
    } else {
      for (const p of attnProjs) {
        addLinearProj(p.params, p.out, resolveRoleProfile(p.roles, defaultLinearProfile), "attn");
      }
    }

    if (layer.mlp.kind === "dense") {
      const localI = layer.mlp.intermediate / tpSize;
      if (!hasLayerMap) {
        addLinearProj(3 * H * localI, 2 * localI + H, defaultLinearProfile, "dense");
      } else {
        addLinearProj(
          H * localI,
          localI,
          resolveRoleProfile(["mlp.gate_proj", "mlp.gate_up_proj"], defaultLinearProfile),
          "dense",
        );
        addLinearProj(
          H * localI,
          localI,
          resolveRoleProfile(["mlp.up_proj", "mlp.gate_up_proj"], defaultLinearProfile),
          "dense",
        );
        addLinearProj(localI * H, H, resolveRoleProfile(["mlp.down_proj"], defaultLinearProfile), "dense");
      }
    } else {
      const m = layer.mlp;
      // Router gate replicated in FP16/BF16
      const routerParams = H * (m.numExperts * (m.routerFp32 ? 2 : 1) + (m.sharedGate ? 1 : 0));
      normRouterParams += routerParams;
      activeNonQuantParams += routerParams;
      const baseLocalExperts = enableEp ? Math.ceil(m.numExperts / epWorldSize) : m.numExperts;
      const effectiveRedundant = allowEplb ? safeRedundantExperts : 0;
      const totalLocalSlots =
        enableEp && effectiveRedundant > 0
          ? Math.ceil((m.numExperts + effectiveRedundant) / epWorldSize)
          : baseLocalExperts;
      const redundantLocalExperts = Math.max(0, totalLocalSlots - baseLocalExperts);
      // Upstream FusedMoE flattens TP × DP × PCP when enable_expert_parallel is false
      const expertSliceDiv = enableEp ? 1 : tpSize * safeDp * safePcp;
      const localMoeI = m.moeIntermediate / expertSliceDiv;
      const routedHidden = m.routedHidden ?? H;
      const perExpertParams = 3 * routedHidden * localMoeI;
      const baseRoutedParams = baseLocalExperts * perExpertParams;
      const eplbRedundantParams = redundantLocalExperts * perExpertParams;
      const routedParams = baseRoutedParams + eplbRedundantParams;
      // Redundant copies add resident HBM + scale + NZ, not per-token active FLOPs/reads (router still selects topK logical experts)
      const activeLocalExperts = Math.min(baseLocalExperts, m.topK);
      const activeRoutedParams = activeLocalExperts * perExpertParams;

      const addRoutedSlice = (
        fraction: number,
        profile: ModuleQuantProfile,
        gateUp = fraction,
        down = fraction,
      ): void => {
        const bParams = baseRoutedParams * fraction;
        const eParams = eplbRedundantParams * fraction;
        const rParams = routedParams * fraction;
        const aParams = activeRoutedParams * fraction;
        const wBytes = rParams * profile.elemBytes;
        const awBytes = aParams * profile.elemBytes;
        if (profile.isQuantized) {
          hasAnyQuantizedWeight = true;
          quantWeightBytes += wBytes;
          activeQuantWeightBytes += awBytes;
          residentScaleBytes += computeMoeExpertScaleBytes(
            rParams,
            totalLocalSlots,
            localMoeI * gateUp,
            routedHidden * down,
            profile,
          );
          activeScaleBytes += computeMoeExpertScaleBytes(
            aParams,
            activeLocalExperts,
            localMoeI * gateUp,
            routedHidden * down,
            profile,
          );
          mxfp8ExtraScaleBytes += rParams * profile.mxfp8ScaleElemBytes;
        } else {
          nonQuantLinearBytes += wBytes;
          activeNonQuantLinearBytes += awBytes;
          unquantLinearNzBytes += wBytes;
        }
        routedExpertBytes += bParams * profile.anatomyWeightElemBytes;
        eplbRedundantBytes += eParams * profile.anatomyWeightElemBytes;
      };

      if (
        layerEntry?.expertPrecisionCounts &&
        layerEntry.expertTotalCount &&
        layerEntry.expertTotalCount > 0
      ) {
        const totalCnt = layerEntry.expertTotalCount;
        const layout = layerEntry.expertLayout;
        for (const [tok, cnt] of Object.entries(layerEntry.expertPrecisionCounts)) {
          if (cnt <= 0) continue;
          const prof = resolveTokenQuantProfile(tok, defaultMoeProfile, quantGroupSize, card, version);
          if (trackMixed) {
            recalculatedModuleCount += cnt;
            if (!prof.isQuantized && defaultMoeProfile.isQuantized) {
              floatFallbackModuleCount += cnt;
            }
          }
          if (!layout) addRoutedSlice(cnt / totalCnt, prof);
        }
        if (layout) {
          const slices = routedFractions(layout, m.numExperts, layerEntry.modules.experts!);
          for (const { gateUp, down, tag } of slices) {
            const profile = tag
              ? resolveTokenQuantProfile(tag, defaultMoeProfile, quantGroupSize, card, version)
              : defaultMoeProfile;
            addRoutedSlice((gateUp * 2 + down) / 3, profile, gateUp, down);
          }
        }
      } else if (layerEntry?.modules.experts !== undefined) {
        addRoutedSlice(1, resolveRoleProfile(["experts"], defaultMoeProfile));
      } else {
        addRoutedSlice(1, defaultMoeProfile);
      }

      if (m.numSharedExperts > 0) {
        const localSharedI = effectiveSharedExpertDp ? m.sharedIntermediate : m.sharedIntermediate / tpSize;
        const sharedParams = m.numSharedExperts * 3 * H * localSharedI;
        const sharedOut = m.numSharedExperts * (2 * localSharedI + H);
        if (
          !layerEntry?.modules["shared_experts.gate_proj"] &&
          !layerEntry?.modules["shared_experts.up_proj"] &&
          !layerEntry?.modules["shared_experts.down_proj"] &&
          layerEntry?.sharedExpertPrecisionCounts &&
          layerEntry.sharedExpertTotalCount &&
          layerEntry.sharedExpertTotalCount > 0
        ) {
          const totalSharedCnt = layerEntry.sharedExpertTotalCount;
          for (const [tok, cnt] of Object.entries(layerEntry.sharedExpertPrecisionCounts)) {
            if (cnt <= 0) continue;
            const prof = resolveTokenQuantProfile(tok, defaultMoeProfile, quantGroupSize, card, version);
            if (trackMixed) {
              recalculatedModuleCount += cnt;
              if (!prof.isQuantized && defaultMoeProfile.isQuantized) {
                floatFallbackModuleCount += cnt;
              }
            }
            const frac = cnt / totalSharedCnt;
            addLinearProj(sharedParams * frac, sharedOut * frac, prof, "shared");
          }
        } else if (
          hasLayerMap &&
          (layerEntry.modules["shared_experts.gate_proj"] !== undefined ||
            layerEntry.modules["shared_experts.up_proj"] !== undefined ||
            layerEntry.modules["shared_experts.down_proj"] !== undefined)
        ) {
          addLinearProj(
            m.numSharedExperts * H * localSharedI,
            m.numSharedExperts * localSharedI,
            resolveRoleProfile(["shared_experts.gate_proj"], defaultMoeProfile),
            "shared",
          );
          addLinearProj(
            m.numSharedExperts * H * localSharedI,
            m.numSharedExperts * localSharedI,
            resolveRoleProfile(["shared_experts.up_proj"], defaultMoeProfile),
            "shared",
          );
          addLinearProj(
            m.numSharedExperts * localSharedI * H,
            m.numSharedExperts * H,
            resolveRoleProfile(["shared_experts.down_proj"], defaultMoeProfile),
            "shared",
          );
        } else if (layerEntry?.modules.shared_experts !== undefined) {
          addLinearProj(
            sharedParams,
            sharedOut,
            resolveRoleProfile(["shared_experts"], defaultMoeProfile),
            "shared",
          );
        } else {
          addLinearProj(sharedParams, sharedOut, defaultMoeProfile, "shared");
        }
      }
    }

    const nonQuantParams = normRouterParams + attnNonQuantParams;
    return {
      nonQuantBytes: nonQuantParams * floatElemBytes + nonQuantLinearBytes,
      activeNonQuantBytes: activeNonQuantParams * floatElemBytes + activeNonQuantLinearBytes,
      quantWeightBytes,
      residentScaleBytes,
      activeScaleBytes,
      activeQuantWeightBytes,
      unquantLinearNzBytes,
      attentionBytes,
      denseMlpBytes,
      routedExpertBytes,
      eplbRedundantBytes,
      sharedExpertBytes,
      normRouterBytes: normRouterParams * floatElemBytes,
      mxfp8ExtraScaleBytes,
    };
  };

  const rankLayers = activeStage.layers.map((layer) => perLayerCost(layer));

  let nonQuantBytes = 0;
  let activeNonQuantBytes = 0;
  let quantWeightBytes = 0;
  let residentScaleBytes = 0;
  let activeScaleBytes = 0;
  let activeQuantWeightBytes = 0;
  let unquantLinearNzBytes = 0;
  let anatomyAttentionRaw = 0;
  let anatomyDenseMlpRaw = 0;
  let anatomyRoutedRaw = 0;
  let anatomyEplbRaw = 0;
  let anatomySharedRaw = 0;
  let anatomyNormRouterRaw = 0;
  let anatomyMxfp8ScaleRaw = 0;
  for (const c of rankLayers) {
    nonQuantBytes += c.nonQuantBytes;
    activeNonQuantBytes += c.activeNonQuantBytes;
    quantWeightBytes += c.quantWeightBytes;
    residentScaleBytes += c.residentScaleBytes;
    activeScaleBytes += c.activeScaleBytes;
    activeQuantWeightBytes += c.activeQuantWeightBytes;
    unquantLinearNzBytes += c.unquantLinearNzBytes;
    anatomyAttentionRaw += c.attentionBytes;
    anatomyDenseMlpRaw += c.denseMlpBytes;
    anatomyRoutedRaw += c.routedExpertBytes;
    anatomyEplbRaw += c.eplbRedundantBytes;
    anatomySharedRaw += c.sharedExpertBytes;
    anatomyNormRouterRaw += c.normRouterBytes;
    anatomyMxfp8ScaleRaw += c.mxfp8ExtraScaleBytes;
  }

  const sfaProjectionBytes = params.sfaPath
    ? retainedSfaProjections(activeStage.layers, spec.hidden, tpSize, quantPrecisionMap, params.sfaPath)
    : 0;
  // Already transformed into NZ, no additional generic padding.
  anatomyAttentionRaw += sfaProjectionBytes;
  nonQuantBytes += sfaProjectionBytes;
  // Embeddings, final norm & lm_head (default floatElemBytes; override if quantPrecisionMap specifies topLevel quant)
  const isFirstStage = activeStage.stageCount <= 1 || activeStage.stageIndex === 0;
  const isLastStage = activeStage.stageCount <= 1 || activeStage.stageIndex === activeStage.stageCount - 1;
  const embedParamsPerRank = (spec.vocab * spec.hidden) / tpSize;
  const resolveTopLevelProfile = (role: "embed_tokens" | "lm_head"): ModuleQuantProfile => {
    const tok = quantPrecisionMap?.topLevel[role];
    if (tok === undefined) return floatProfile;
    recalculatedModuleCount += 1;
    const prof = resolveTokenQuantProfile(tok, floatProfile, quantGroupSize, card, version);
    if (prof.isQuantized) hasAnyQuantizedWeight = true;
    return prof;
  };
  let embedLmHeadRaw = 0;
  const addVocabTensor = (role: "embed_tokens" | "lm_head", outCh: number): void => {
    const prof = resolveTopLevelProfile(role);
    const wBytes = embedParamsPerRank * prof.elemBytes;
    const anatBytes = embedParamsPerRank * prof.anatomyWeightElemBytes;
    embedLmHeadRaw += anatBytes;
    if (prof.isQuantized) {
      const scBytes = computeLinearScaleBytes(embedParamsPerRank, outCh, prof);
      quantWeightBytes += wBytes;
      activeQuantWeightBytes += wBytes;
      residentScaleBytes += scBytes;
      activeScaleBytes += scBytes;
      anatomyMxfp8ScaleRaw += embedParamsPerRank * prof.mxfp8ScaleElemBytes;
    } else {
      nonQuantBytes += wBytes;
      activeNonQuantBytes += wBytes;
    }
  };
  if (activeStage.stageCount <= 1) {
    addVocabTensor("embed_tokens", spec.hidden);
    if (!spec.tieWordEmbeddings) {
      addVocabTensor("lm_head", spec.vocab / tpSize);
    }
  } else {
    if (isFirstStage) addVocabTensor("embed_tokens", spec.hidden);
    if (isLastStage) {
      addVocabTensor(spec.tieWordEmbeddings ? "embed_tokens" : "lm_head", spec.vocab / tpSize);
    }
  }
  const finalNormBytes =
    outputNormCount(spec.layers[0]!, spec.hidden) * floatElemBytes +
    4 * groupedHeadCount(spec.layers[0]!, spec.hidden);
  const stageFinalNormRaw = isLastStage ? finalNormBytes : 0;
  anatomyNormRouterRaw += stageFinalNormRaw;
  nonQuantBytes += stageFinalNormRaw;
  activeNonQuantBytes += stageFinalNormRaw;

  // Speculative decoding draft weights (placed on last PP stage; strict conservation via specDraftBytes + quantScaleBytes + nzPaddingBytes)
  let specDraftPureRaw = 0;
  let specDraftScaleRaw = 0;
  let specDraftNzTargetRaw = 0;
  function chargeDraftProjection(params: number, channels: number, profile: ModuleQuantProfile) {
    const bytes = params * profile.elemBytes;
    if (profile.isQuantized) {
      const scale = computeLinearScaleBytes(params, channels, profile);
      const mx = params * profile.mxfp8ScaleElemBytes;
      quantWeightBytes += bytes;
      residentScaleBytes += scale;
      anatomyMxfp8ScaleRaw += mx;
      specDraftScaleRaw += scale + mx;
    } else {
      nonQuantBytes += bytes;
      unquantLinearNzBytes += bytes;
    }
    if (profile.isQuantized || card.forceWeightNz || weightNzMode === 2) specDraftNzTargetRaw += bytes;
    specDraftPureRaw += params * profile.anatomyWeightElemBytes;
  }
  let specDraftEvidence: CalcEvidenceLevel = "C";
  let specDraftMeta:
    | {
        mode: SpecDraftWeightMode;
        label: string;
        layerCount: number;
        evidenceNote: string;
      }
    | undefined;
  let draftRotationBytes = 0;
  let draftHeadBytes = 0;
  const safeNumSpecTokens = Math.max(0, Math.round(numSpecTokens));
  let standaloneDraftBaseExtra = 0;
  let standaloneDraftScaleExtra = 0;
  let standaloneDraftNzPointExtra = 0;
  let standaloneDraftNzHighExtra = 0;
  if (isLastStage && safeNumSpecTokens > 0) {
    if (isExplicitMtpMethod(speculativeMethod) && spec.numMtpLayers > 0 && spec.layers.length > 0) {
      // The GLM ModelSlim checkpoints carry one rot.weight per model.
      // Ascend's deepseek_mtp.py maps it to the first MTP layer, with
      // nn.Linear rather than a sharded projection. Count only on its owner.
      if (
        (spec.modelType === "glm5_next_text" || spec.modelType === "glm_moe_dsa") &&
        quantPrecisionMap?.rotation
      ) {
        draftRotationBytes = spec.hidden * spec.hidden * floatElemBytes;
        specDraftPureRaw += draftRotationBytes;
        nonQuantBytes += draftRotationBytes;
      }
      const mtpAttention = mtpWeights(spec, 0).layer.attention;
      for (let k = 0; k < spec.numMtpLayers; k += 1) {
        const mtpLayerIdx = spec.numLayers + k;
        const draft = mtpWeights(spec, k, tpSize);
        const mtpNormBytes = draft.normParams * floatElemBytes + draft.fp32Params * 4;
        nonQuantBytes += mtpNormBytes;
        specDraftPureRaw += mtpNormBytes;
        const mtpLayerEntry = quantPrecisionMap?.layers[mtpLayerIdx];
        // GLM exports can carry a distinct ParallelLMHead even though
        // the parent module is named shared_head. Only charge a head
        // declared at this draft layer. Runtime FLOAT follows the model
        // dtype, including checkpoints with a float32 target on disk.
        const headToken = mtpLayerEntry?.modules["shared_head.head"];
        if (
          headToken !== undefined &&
          (spec.modelType === "glm_moe_dsa" || spec.modelType === "glm5_next_text")
        ) {
          const head = resolveTokenQuantProfile(headToken, floatProfile, quantGroupSize, card, version);
          recalculatedModuleCount++;
          const size = embedParamsPerRank * head.anatomyWeightElemBytes;
          draftHeadBytes += size;
          if (head.isQuantized) {
            hasAnyQuantizedWeight = true;
            chargeDraftProjection(embedParamsPerRank, spec.vocab / tpSize, head);
          } else {
            nonQuantBytes += size;
            specDraftPureRaw += size;
          }
        }
        const ehTok = mtpLayerEntry?.modules.eh_proj;
        let ehProf: ModuleQuantProfile;
        if (ehTok !== undefined) {
          ehProf = resolveTokenQuantProfile(ehTok, defaultLinearProfile, quantGroupSize, card, version);
          recalculatedModuleCount += 1;
          if (!ehProf.isQuantized && defaultLinearProfile.isQuantized) {
            floatFallbackModuleCount += 1;
          }
          if (ehProf.isQuantized) hasAnyQuantizedWeight = true;
        } else {
          ehProf = mtpLayerEntry?.floatFraction === 1 ? floatProfile : defaultLinearProfile;
        }
        if (draft.projectionParams)
          chargeDraftProjection(draft.projectionParams, draft.projectionChannels, ehProf);

        const dec = perLayerCost(draft.layer, { trackMixedPrecision: true });
        nonQuantBytes += dec.nonQuantBytes;
        quantWeightBytes += dec.quantWeightBytes;
        residentScaleBytes += dec.residentScaleBytes;
        unquantLinearNzBytes += dec.unquantLinearNzBytes;
        anatomyMxfp8ScaleRaw += dec.mxfp8ExtraScaleBytes;
        const decPureWeight =
          dec.attentionBytes +
          dec.denseMlpBytes +
          dec.routedExpertBytes +
          dec.eplbRedundantBytes +
          dec.sharedExpertBytes +
          dec.normRouterBytes;
        specDraftPureRaw += decPureWeight;
        specDraftScaleRaw += dec.residentScaleBytes + dec.mxfp8ExtraScaleBytes;
        specDraftNzTargetRaw +=
          card.forceWeightNz || weightNzMode === 2
            ? dec.quantWeightBytes + dec.unquantLinearNzBytes
            : dec.quantWeightBytes;
      }
      specDraftEvidence = "C";
      specDraftMeta = {
        mode: "mtp",
        label: `MTP 草稿层 ×${spec.numMtpLayers}`,
        layerCount: spec.numMtpLayers,
        evidenceNote: `MTP 驻留 PP 末段，包含输入投影、输入与输出归一化、${mtpAttention.v4 ? "滑窗注意力与 mHC 输出混合" : mtpAttention.qsa ? "QSA 与多路残差混合" : mtpAttention.kind === "dsa" ? "Sparse MLA" : mtpAttention.kind === "mla" ? "MLA" : mtpAttention.kind === "linear_kda" ? "线性注意力" : "全注意力"}及前馈层。${draftHeadBytes > 0 ? `量化描述含独立词表头，按 TP 切分计入 ${(draftHeadBytes / MIB).toFixed(1)} MiB，输入嵌入按共享计。` : "嵌入与词表头按共享计一次。"}`,
      };
    } else if (
      isExplicitDsparkMethod(speculativeMethod) &&
      spec.bundledDspark &&
      spec.bundledDspark.numLayers > 0 &&
      !draftModelSpec
    ) {
      const ds = spec.bundledDspark;
      for (let k = 0; k < ds.numLayers; k += 1) {
        const draftLayer: LayerSpec = {
          index: spec.numLayers + k,
          attention: ds.attention,
          mlp: ds.mlp,
        };
        const dec = perLayerCost(draftLayer, {
          hiddenOverride: ds.hidden,
          allowEplb: ds.mlp.kind === "moe",
          trackMixedPrecision: false,
        });
        nonQuantBytes += dec.nonQuantBytes;
        quantWeightBytes += dec.quantWeightBytes;
        residentScaleBytes += dec.residentScaleBytes;
        unquantLinearNzBytes += dec.unquantLinearNzBytes;
        anatomyMxfp8ScaleRaw += dec.mxfp8ExtraScaleBytes;
        const decPureWeight =
          dec.attentionBytes +
          dec.denseMlpBytes +
          dec.routedExpertBytes +
          dec.eplbRedundantBytes +
          dec.sharedExpertBytes +
          dec.normRouterBytes;
        specDraftPureRaw += decPureWeight;
        specDraftScaleRaw += dec.residentScaleBytes + dec.mxfp8ExtraScaleBytes;
        specDraftNzTargetRaw +=
          card.forceWeightNz || weightNzMode === 2
            ? dec.quantWeightBytes + dec.unquantLinearNzBytes
            : dec.quantWeightBytes;
      }
      const heads = dsparkHeads(ds, spec.hidden, tpSize);
      if (heads.projectionParams)
        chargeDraftProjection(heads.projectionParams, heads.projectionChannels, defaultLinearProfile);
      const dsparkHeadsBytes = heads.normAndHeads * floatElemBytes + heads.fp32Params * 4;
      nonQuantBytes += dsparkHeadsBytes;
      specDraftPureRaw += dsparkHeadsBytes;
      specDraftEvidence = ds.evidenceLevel;
      const headSummary = [
        ds.markovHead.enabled ? `DSparkMarkovHead(rank=${ds.markovHead.rank})` : "",
        ds.confidenceHead.enabled ? "ConfidenceHead" : "",
      ]
        .filter(Boolean)
        .join(" + ");
      specDraftMeta = {
        mode: "bundled_dspark",
        label: `一体打包 DSpark 草稿 ×${ds.numLayers} 层`,
        layerCount: ds.numLayers,
        evidenceNote: `驻留 PP 末段：${ds.numLayers} 层草稿主干${headSummary ? ` + ${headSummary}` : ""}（${ds.sharesEmbedTokens && ds.sharesLmHead ? "共享主干 embed/lm_head" : "含独立词表投影"}）；${ds.sourceNote}`,
      };
    } else if (draftModelSpec && (isStandaloneDraftMethod(speculativeMethod) || !speculativeMethod)) {
      const draftTpSize = resolveDraftTpSize(tpSize, draftModelSpec, speculativeConfig);
      const draftIsMoe = getMoeInfo(draftModelSpec).isMoe;
      const draftEpWorldSize = draftIsMoe && enableEp ? safeDp * draftTpSize * safePcp : 1;
      const resolvedDraftPrec: WeightPrecision =
        draftWeightPrecision ??
        mapSpecConfigQuantToWeightPrecision(speculativeConfig?.quantization) ??
        weightPrecision;
      const draftW = computeWeightsPerRank({
        spec: draftModelSpec,
        card,
        version,
        weightPrecision: resolvedDraftPrec,
        weightNzMode,
        tpSize: draftTpSize,
        ppSize: 1,
        dpSize: safeDp,
        pcpSize: safePcp,
        epWorldSize: draftEpWorldSize,
        enableEp: draftIsMoe && enableEp,
        enableSharedExpertDp,
        skipUniformDelta: true,
      });
      const draftScale = draftW.anatomy.quantScaleBytes;
      const draftNzPt = draftW.anatomy.nzPaddingBytes;
      const draftNzHi = Math.max(0, draftW.highBytes - draftW.lowBytes);
      const draftPure = Math.max(0, draftW.pointBytes - draftScale - draftNzPt);
      standaloneDraftBaseExtra = draftW.lowBytes;
      standaloneDraftScaleExtra = draftScale;
      standaloneDraftNzPointExtra = draftNzPt;
      standaloneDraftNzHighExtra = draftNzHi;
      specDraftPureRaw += draftPure;
      specDraftScaleRaw += draftScale;
      specDraftEvidence = draftModelSpec.id.startsWith("skeleton-") ? "I" : "C";
      specDraftMeta = {
        mode: "standalone_draft",
        label: `独立草稿模型 · ${draftModelSpec.name}`,
        layerCount: draftModelSpec.numLayers,
        evidenceNote: `已按草稿 config.json 计入 PP 末段（${draftModelSpec.numLayers} 层，TP=${draftTpSize}，精度 ${draftW.effectiveWeightPrecision}，含草稿 Scale 与 NZ 填充）。`,
      };
    }
  }

  const engramEtpSize = spec.engram?.etpSize ?? tpSize;
  const resolvedEngramCpuOffload = spec.engram?.enabled
    ? (engramCpuOffload ?? spec.engram.cpuOffload ?? true)
    : false;
  const tableMemory = conditionalMemory({
    spec,
    card,
    tp: tpSize,
    pp: ppSize,
    dp: safeDp,
    pcp: safePcp,
    localDp: dpLocalSize,
    cpuOffload: resolvedEngramCpuOffload,
    share: engramDpSharedMemory ?? spec.engram?.dpSharedMemory ?? false,
    tables: quantPrecisionMap?.conditionalTables,
  });
  const engramNpuWeightBytesPerRank = Math.ceil(tableMemory?.stageBytes.get(activeStage.stageIndex) ?? 0);
  const engramHostDramBytesPerNode = tableMemory?.hostPeak ?? 0;
  nonQuantBytes += engramNpuWeightBytesPerRank;

  const forceAllNz = card.forceWeightNz || weightNzMode === 2;
  const mainNzApplied =
    forceAllNz || (weightNzMode === 1 && (isInt8Quant || isW4a8 || (hasAnyQuantizedWeight && !isFp8Mxfp8)));
  const nzTargetBytes = forceAllNz
    ? quantWeightBytes + unquantLinearNzBytes
    : mainNzApplied
      ? quantWeightBytes
      : 0;
  const nzLow = 0;
  const mainNzPoint = mainNzApplied ? Math.round(nzTargetBytes * 0.014) : 0;
  const mainNzHigh = mainNzApplied ? Math.round(nzTargetBytes * 0.03) : 0;
  const nzPoint = mainNzPoint + standaloneDraftNzPointExtra;
  const nzHigh = mainNzHigh + standaloneDraftNzHighExtra;
  const nzApplied = (mainNzApplied && nzTargetBytes > 0) || standaloneDraftNzPointExtra > 0;

  const baseNdBytes =
    Math.round(nonQuantBytes + quantWeightBytes + residentScaleBytes) + standaloneDraftBaseExtra;
  const lowBytes = baseNdBytes + nzLow;
  const pointBytes = baseNdBytes + nzPoint;
  const highBytes = baseNdBytes + nzHigh;
  const activeWeightBytesPerRank = Math.round(
    activeNonQuantBytes + activeQuantWeightBytes + activeScaleBytes,
  );

  // Build exact 11-bucket HBM WeightAnatomyBreakdown reconciling any sub-byte rounding delta to pointBytes
  const roundedBuckets = {
    attentionBytes: Math.round(anatomyAttentionRaw),
    denseMlpBytes: Math.round(anatomyDenseMlpRaw),
    routedExpertBytes: Math.round(anatomyRoutedRaw),
    eplbRedundantBytes: Math.round(anatomyEplbRaw),
    sharedExpertBytes: Math.round(anatomySharedRaw),
    embedLmHeadBytes: Math.round(embedLmHeadRaw),
    normRouterBytes: Math.round(anatomyNormRouterRaw),
    quantScaleBytes: Math.round(residentScaleBytes + anatomyMxfp8ScaleRaw + standaloneDraftScaleExtra),
    nzPaddingBytes: nzPoint,
    engramNpuBytes: engramNpuWeightBytesPerRank,
    specDraftBytes: Math.round(specDraftPureRaw),
  };
  const hbmBucketSum =
    roundedBuckets.attentionBytes +
    roundedBuckets.denseMlpBytes +
    roundedBuckets.routedExpertBytes +
    roundedBuckets.eplbRedundantBytes +
    roundedBuckets.sharedExpertBytes +
    roundedBuckets.embedLmHeadBytes +
    roundedBuckets.normRouterBytes +
    roundedBuckets.quantScaleBytes +
    roundedBuckets.nzPaddingBytes +
    roundedBuckets.engramNpuBytes +
    roundedBuckets.specDraftBytes;
  const roundingDelta = pointBytes - hbmBucketSum;
  if (roundingDelta !== 0) {
    const bucketKeys = [
      "routedExpertBytes",
      "denseMlpBytes",
      "attentionBytes",
      "embedLmHeadBytes",
      "sharedExpertBytes",
      "specDraftBytes",
      "eplbRedundantBytes",
      "quantScaleBytes",
      "normRouterBytes",
      "engramNpuBytes",
      "nzPaddingBytes",
    ] as const;
    let largestKey: (typeof bucketKeys)[number] = "attentionBytes";
    let largestVal = -1;
    for (const k of bucketKeys) {
      if (roundedBuckets[k] > largestVal) {
        largestVal = roundedBuckets[k];
        largestKey = k;
      }
    }
    roundedBuckets[largestKey] = Math.max(0, roundedBuckets[largestKey] + roundingDelta);
  }

  let specDraftDetail: SpecDraftWeightDetail | undefined;
  if (specDraftMeta) {
    const draftNzBytes =
      specDraftMeta.mode === "standalone_draft"
        ? standaloneDraftNzPointExtra
        : mainNzApplied
          ? Math.round(specDraftNzTargetRaw * 0.014)
          : 0;
    const draftPureBytes = roundedBuckets.specDraftBytes;
    const draftScaleBytes = Math.round(specDraftScaleRaw);
    specDraftDetail = {
      mode: specDraftMeta.mode,
      label: specDraftMeta.label,
      layerCount: specDraftMeta.layerCount,
      pureWeightBytes: draftPureBytes,
      scaleBytes: draftScaleBytes,
      nzBytes: draftNzBytes,
      totalDeltaBytes: draftPureBytes + draftScaleBytes + draftNzBytes,
      evidenceNote: specDraftMeta.evidenceNote,
    };
  }

  let mixedPrecisionDetail: MixedPrecisionRecalcDetail | undefined;
  if (quantPrecisionMap && !skipUniformDelta && recalculatedModuleCount > 0) {
    const uniformBaseline = computeWeightsPerRank({
      ...params,
      quantPrecisionMap: undefined,
      skipUniformDelta: true,
    });
    const byteDeltaVsUniform = pointBytes - uniformBaseline.pointBytes;
    const scaleByteDeltaVsUniform = roundedBuckets.quantScaleBytes - uniformBaseline.anatomy.quantScaleBytes;
    const sign = byteDeltaVsUniform >= 0 ? "+" : "";
    const deltaGiB = (byteDeltaVsUniform / GIB).toFixed(3);
    mixedPrecisionDetail = {
      applied: true,
      recalculatedLayerCount,
      recalculatedModuleCount,
      floatFallbackModuleCount,
      defaultAssumedLayerCount,
      byteDeltaVsUniform,
      scaleByteDeltaVsUniform,
      summary: `已按 quant_model_description.json 重算 ${recalculatedLayerCount} 层（${recalculatedModuleCount} 个模块，其中 ${floatFallbackModuleCount} 个回退 FLOAT 2B），相对均匀量化 ${sign}${deltaGiB} GiB${defaultAssumedLayerCount > 0 ? `（其余 ${defaultAssumedLayerCount} 层沿用默认 ${weightPrecision}）` : ""}。`,
    };
  }

  const isSkeletonEstimate = spec.id.startsWith("skeleton-");
  const capTag = (tag: CalcEvidenceLevel): CalcEvidenceLevel => (isSkeletonEstimate ? "I" : tag);
  const anatomy: WeightAnatomyBreakdown = {
    ...roundedBuckets,
    ...(sfaProjectionBytes ? { sfaProjectionBytes } : {}),
    engramHostDramBytes: engramHostDramBytesPerNode,
    totalPointBytes: pointBytes,
    ...(specDraftDetail ? { specDraftDetail } : {}),
    ...(mixedPrecisionDetail ? { mixedPrecisionDetail } : {}),
    evidenceTags: {
      attentionBytes: capTag("C"),
      denseMlpBytes: capTag("C"),
      routedExpertBytes: capTag("C"),
      eplbRedundantBytes: capTag(safeRedundantExperts > 0 ? "D" : "C"),
      sharedExpertBytes: capTag("C"),
      embedLmHeadBytes: capTag("C"),
      normRouterBytes: capTag("C"),
      quantScaleBytes: capTag("C"),
      nzPaddingBytes: capTag("D"),
      engramNpuBytes: capTag("C"),
      specDraftBytes: capTag(specDraftEvidence),
      engramHostDramBytes: capTag("C"),
    },
  };

  const notes: string[] = [];
  if (isFp8SilentBf16) {
    notes.push("v0.30.0 在 A2/A3 上加载原生分块 FP8 时静默反量化回 BF16（2 B/elem），权重显存未减半。");
  } else if (isFp8Mxfp8) {
    notes.push(
      "Ascend 950 加载期将原生分块 FP8 重分组为 MXFP8（33/32 = 1.03125 B/elem）；词表/norm/router 保持 BF16。",
    );
  } else if (isStaticW8a8NoMoe && moeInfo.isMoe) {
    notes.push(
      "v0.30.0 静态 W8A8（w8a8_static.py）仅注册于 linear 层：仅注意力与稠密 MLP 按 INT8+scale 计费，MoE 路由/共享专家保持 FP16/BF16（2 B/elem，不加 MoE INT8 scale）；如需压缩专家请改用 w8a8_dynamic。",
    );
  } else if (isInt8Quant || isW4a8) {
    notes.push(
      "线性投影与专家权重按量化位宽计（含逐通道/分组 scale）；embed_tokens、lm_head、norm 与 MoE router 保持 FP16/BF16。",
    );
  }
  if (sfaProjectionBytes > 0)
    notes.push(
      `静态 W8A8 的稀疏注意力融合投影（MLAPO）额外常驻 ${(sfaProjectionBytes / MIB).toFixed(1)} MiB，已计入注意力权重。矩阵按 TP 分片和复制关系核算，未重复加入单步读取。`,
    );
  if (draftRotationBytes > 0)
    notes.push(
      `MTP 加载未切分的 QuaRot 旋转矩阵，每 rank 计入 ${(draftRotationBytes / 2 ** 20).toFixed(1)} MiB。`,
    );
  if (isW4a8 && quantGroupSize === 0) {
    notes.push(
      "W4A8 按通道估算加载后的常驻开销。每个输出通道的缩放、偏移与归并偏置在专家中计 16 B，在 INT4 线性层中计 20 B。未含加载瞬时副本和可选 MegaMoE 副本。",
    );
  }
  if (moeInfo.isMoe && enableEp && safeRedundantExperts > 0 && anatomy.eplbRedundantBytes > 0) {
    notes.push(
      `EPLB 冗余专家（num_redundant_experts=${safeRedundantExperts}）：每卡额外常驻 ${(anatomy.eplbRedundantBytes / GIB).toFixed(2)} GiB 副本权重（不含动态搬运单层接收区）；单步激活权重仍按逻辑 top-k 计算。`,
    );
  } else if (moeInfo.isMoe && enableEp && (enableEplb || dynamicEplb)) {
    notes.push(
      "EPLB 已启用（num_redundant_experts=0，仅做专家换位均衡，无常驻冗余副本权重；MRV1 一代动态轨另需 1 层接收区缓冲）。",
    );
  }
  if (moeInfo.isMoe && effectiveSharedExpertDp) {
    notes.push(
      "enable_shared_expert_dp=true（EP+TP>1 生效）：共享专家权重按每卡全量复制（不按 TP 切分），免去共享分支跨 TP 规约通信。",
    );
  }
  if (spec.engram?.enabled && tableMemory) {
    const name = spec.engram.kind === "ple" ? "PLE" : "Engram";
    const where = resolvedEngramCpuOffload
      ? tableMemory.shared
        ? "主机内存，节点内共享"
        : "主机内存，按本地分片占用"
      : "NPU 常驻";
    const assumption = tableMemory.assumed ? "。未声明精度的词表按配置默认字宽估算" : "";
    notes.push(
      `${name} ${spec.engram.layerIds.length} 层，${tableMemory.formats.join("/").toUpperCase()}，${where}（dp_shared_memory=${tableMemory.shared}）。主机内存最高 ${(engramHostDramBytesPerNode / GIB).toFixed(2)} GiB/节点，本段 NPU 额外常驻 ${(engramNpuWeightBytesPerRank / GIB).toFixed(2)} GiB/逻辑卡${assumption}。`,
    );
  }
  if (specDraftDetail) {
    notes.push(
      `${specDraftDetail.label}：本段单卡额外常驻 ${(specDraftDetail.totalDeltaBytes / GIB).toFixed(2)} GiB（纯权重 ${(specDraftDetail.pureWeightBytes / GIB).toFixed(2)} GiB + Scale ${(specDraftDetail.scaleBytes / MIB).toFixed(1)} MiB + NZ ${(specDraftDetail.nzBytes / MIB).toFixed(1)} MiB）；${specDraftDetail.evidenceNote}`,
    );
  }
  if (mixedPrecisionDetail) {
    notes.push(mixedPrecisionDetail.summary);
  }
  if (nzApplied) {
    notes.push("FRACTAL_NZ 分块重排引入 [1.00×, 1.03×] 对齐填充区间。");
  } else {
    notes.push("weight_nz_mode=1 下 BF16/FP16 保持 ND 布局，无 NZ 对齐膨胀。");
  }

  const totalParams = analyzeParams(spec).total;
  const formula =
    `总参 ${(totalParams / 1e9).toFixed(2)}B → 单卡分片 (TP=${tpSize}, PP=${ppSize}${safeDp > 1 && !enableEp && moeInfo.isMoe ? `, DP=${safeDp}(MoE展平)` : ""}${enableEp ? `, EP=${epWorldSize}` : ""}${spec.engram?.enabled ? (resolvedEngramCpuOffload ? ", Engram=Host DRAM" : `, ETP=${engramEtpSize}`) : ""}), ` +
    `有效精度 ${effectiveWeightPrecision}${nzApplied ? ", FRACTAL_NZ [1.00×, 1.03×]" : ", ND"}`;

  return {
    lowBytes,
    pointBytes,
    highBytes,
    residentScaleBytes: Math.round(residentScaleBytes),
    activeScaleBytes: Math.round(activeScaleBytes),
    activeWeightBytesPerRank,
    effectiveWeightPrecision,
    effectiveLinearElemBytes: quantElemBytes,
    nzApplied,
    engramNpuWeightBytesPerRank,
    engramHostDramBytesPerNode,
    engramEtpSize,
    engramActuallyShared: tableMemory?.shared ?? false,
    anatomy,
    formula,
    notes,
  };
}

function selectBottleneckPpStage(params: {
  sfaPath: Pick<Parameters<typeof retainedSfaProjections>[4], "enabled" | "plainKv" | "consumer">;
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  version: RuleVersion;
  weightPrecision: WeightPrecision;
  weightNzMode: 0 | 1 | 2;
  tpSize: number;
  ppSize: number;
  dpSize: number;
  dpLocalSize?: number;
  pcpSize: number;
  dcpSize: number;
  epWorldSize: number;
  enableEp: boolean;
  enableSharedExpertDp?: boolean;
  enableEplb?: boolean;
  dynamicEplb?: boolean;
  numRedundantExperts?: number;
  engramCpuOffload: boolean;
  engramDpSharedMemory?: boolean;
  useV2ModelRunner?: boolean;
  kvElemBytes: number;
  effectiveBlockSize: number;
  maxModelLen: number;
  maxNumSeqs: number;
  maxNumBatchedTokens?: number;
  numSpecTokens: number;
  speculativeMethod?: string | undefined;
  speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  quantPrecisionMap?: QuantPrecisionMap | undefined;
  draftModelSpec?: ModelSpec | undefined;
  draftWeightPrecision?: WeightPrecision | undefined;
}): {
  stage: ContiguousPpStage;
  w: WeightBreakdownResult;
  kvState: PerRankKvAndStateResult;
  allStages: ReadonlyArray<{
    stage: ContiguousPpStage;
    w: WeightBreakdownResult;
    kvState: PerRankKvAndStateResult;
  }>;
} {
  const {
    spec,
    card,
    version,
    weightPrecision,
    weightNzMode,
    tpSize,
    ppSize,
    dpSize,
    dpLocalSize,
    pcpSize,
    dcpSize,
    epWorldSize,
    enableEp,
    enableSharedExpertDp,
    enableEplb,
    dynamicEplb,
    numRedundantExperts,
    engramCpuOffload,
    engramDpSharedMemory,
    useV2ModelRunner,
    kvElemBytes,
    effectiveBlockSize,
    maxModelLen,
    maxNumSeqs,
    maxNumBatchedTokens,
    numSpecTokens,
    speculativeMethod,
    speculativeConfig,
    quantPrecisionMap,
    draftModelSpec,
    draftWeightPrecision,
  } = params;
  const safeDcp = Math.max(1, dcpSize);
  const virtualBlockTokens = effectiveBlockSize * safeDcp;
  const kvFactor = card.halvesKvForWorkspace ? 2 : 1;
  const stages = getContiguousPpStages(spec, ppSize);

  const evaluated = stages.map((stage) => {
    const w = computeWeightsPerRank({
      sfaPath: {
        ...params.sfaPath,
        family: card.family,
        pcp: pcpSize,
        dcp: dcpSize,
        budget: maxNumBatchedTokens ?? Infinity,
      },
      spec,
      card,
      version,
      weightPrecision,
      weightNzMode,
      tpSize,
      ppSize,
      dpSize,
      ...(dpLocalSize !== undefined ? { dpLocalSize } : {}),
      pcpSize,
      epWorldSize,
      enableEp,
      ...(enableSharedExpertDp !== undefined ? { enableSharedExpertDp } : {}),
      ...(enableEplb !== undefined ? { enableEplb } : {}),
      ...(dynamicEplb !== undefined ? { dynamicEplb } : {}),
      ...(numRedundantExperts !== undefined ? { numRedundantExperts } : {}),
      engramCpuOffload,
      ...(engramDpSharedMemory !== undefined ? { engramDpSharedMemory } : {}),
      numSpecTokens,
      ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
      ...(speculativeConfig !== undefined ? { speculativeConfig } : {}),
      ...(quantPrecisionMap !== undefined ? { quantPrecisionMap } : {}),
      ...(draftModelSpec !== undefined ? { draftModelSpec } : {}),
      ...(draftWeightPrecision !== undefined ? { draftWeightPrecision } : {}),
      stage,
    });
    const kvState = computePerRankKvAndState({
      stateShards: linearShards(spec, version, tpSize, pcpSize),
      spec,
      tpSize,
      ppSize,
      dcpSize,
      kvElemBytes,
      maxNumSeqs,
      numSpecTokens,
      ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
      stageLayers: stage.layers,
      hardwareFamily: card.family,
      effectiveBlockSize,
      maxModelLen,
      ...(maxNumBatchedTokens !== undefined ? { maxNumBatchedTokens } : {}),
      ...(useV2ModelRunner !== undefined ? { useV2ModelRunner } : {}),
    });
    const kvBytesPerBlock =
      kvState.explicitPoolBytesPerBlock ??
      Math.round(
        kvState.localMainKvBytesPerSlot * effectiveBlockSize +
          kvState.perTokenIndexerKvBytes * virtualBlockTokens,
      );
    const blocksPerMaxSeq =
      kvBytesPerBlock > 0 ? admissionBlocks(kvState, maxModelLen, virtualBlockTokens) : 0;
    const minPagedKvBytes = blocksPerMaxSeq > 0 ? (blocksPerMaxSeq + 1) * kvBytesPerBlock : 0;
    const demandBytes = w.pointBytes + kvFactor * (kvState.totalFixedLinearStateBytes + minPagedKvBytes);
    return { stage, w, kvState, demandBytes };
  });

  let best = evaluated[0]!;
  for (const cand of evaluated) {
    if (cand.demandBytes > best.demandBytes) {
      best = cand;
    }
  }
  return {
    stage: best.stage,
    w: best.w,
    kvState: best.kvState,
    allStages: evaluated,
  };
}

function computeProfileRunTorchPeak(params: {
  graphCapture: GraphCapture;
  dcpSize: number;
  numSpecTokens: number;
  speculativeMethod: string | undefined;
  quantPrecisionMap: QuantPrecisionMap | undefined;
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  version: RuleVersion;
  weightPrecision: WeightPrecision;
  tpSize: number;
  ppSize: number;
  dpSize: number;
  pcpSize: number;
  enableEp: boolean;
  maxNumBatchedTokens: number;
  maxNumSeqs: number;
}): {
  paths: ProfilePaths | undefined;
  mc2TokensCapacity: number | null;
  lowBytes: number;
  pointBytes: number;
  highBytes: number;
  formula: string;
  notes: string[];
} {
  const {
    spec,
    card,
    version,
    weightPrecision,
    tpSize,
    ppSize,
    dpSize,
    pcpSize,
    enableEp,
    maxNumBatchedTokens,
    maxNumSeqs,
  } = params;
  const T = Math.max(1, maxNumBatchedTokens);
  const H = spec.hidden;
  const moe = getMoeInfo(spec);
  const epWorld = enableEp ? dpSize * tpSize * pcpSize : 1;

  // Permutation-invariant per-layer activation peak across ALL layers (covers hybrid KDA+GQA & Dense+MoE stacks)
  let layerCombinedPeakBytes = 0;
  if (spec.layers.length === 0) {
    const fallbackAttn = T * (6 * H + 6 * (H / tpSize)) * 2;
    const fallbackFfn = 3 * T * ((4 * H) / tpSize) * 2;
    layerCombinedPeakBytes = fallbackAttn + fallbackFfn;
  } else {
    for (const layer of spec.layers) {
      const a = layer.attention;
      let layerHiddenAttn: number;
      if (a.kind === "linear_kda") {
        // KDA / GatedDeltaNet: Q/K projections (localKDim each) + V/Z(gate)/recurrent-out (localVDim each) + residual/norm
        const localKHeads = Math.max(1, Math.ceil((a.linearNumKeyHeads ?? a.numHeads) / tpSize));
        const localVHeads = Math.max(1, Math.ceil((a.linearNumValueHeads ?? a.numHeads) / tpSize));
        const localKDim = localKHeads * (a.linearKeyHeadDim ?? a.headDim);
        const localVDim = localVHeads * (a.linearValueHeadDim ?? a.headDim);
        layerHiddenAttn = T * (6 * H + 3 * localKDim + 3 * localVDim) * 2;
      } else {
        const qDimPerRank =
          a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined)
            ? Math.max(1, (a.numHeads / tpSize) * ((a.qkNopeHeadDim ?? 128) + (a.qkRopeHeadDim ?? 64)))
            : attnQDim(a) / tpSize;
        const kvDimPerRank = getPerRankKvHeadLayout(a, tpSize).localKvDim;
        layerHiddenAttn = T * (6 * H + 2 * qDimPerRank + 4 * kvDimPerRank) * 2;
      }

      let layerFfnPeak: number;
      if (layer.mlp.kind === "moe") {
        const routedTokens = (enableEp ? dpSize * pcpSize : 1) * T * layer.mlp.topK;
        const perRankRouted = enableEp
          ? Math.max(T, Math.ceil((routedTokens * 1.4) / epWorld))
          : routedTokens;
        const localMoeInter = enableEp
          ? layer.mlp.moeIntermediate
          : Math.max(1, Math.ceil(layer.mlp.moeIntermediate / (tpSize * dpSize * pcpSize)));
        layerFfnPeak = perRankRouted * (2 * localMoeInter + H) * 2;
      } else {
        layerFfnPeak = 3 * T * (layer.mlp.intermediate / tpSize) * 2;
      }
      layerCombinedPeakBytes = Math.max(layerCombinedPeakBytes, layerHiddenAttn + layerFfnPeak);
    }
  }

  const notes: string[] = [];
  let sparse: ReturnType<typeof sfaProfilePeak>;
  let mc2TokensCapacity: number | null = null;
  const paths: ProfilePaths | undefined = version === "rfork" ? undefined : { mc2: false, allToAll: false };
  if (moe.isMoe) {
    const path = {
      hardwareFamily: card.family,
      tpSize,
      ppSize,
      dpSize,
      pcpSize,
      isMoe: true,
      enableExpertParallel: enableEp,
      numExperts: moe.numExperts,
      numExpertsPerTok: moe.topK,
      maxNumBatchedTokens: T,
      maxNumSeqs,
      uniformDecodeQueryLen: 1 + params.numSpecTokens,
      ...(version !== "rfork" && params.graphCapture.sharedTokenLimit !== undefined
        ? { maxCudagraphCaptureSize: params.graphCapture.sharedTokenLimit }
        : {}),
    };
    const main = selectMoeCommMethod({ ...path, numTokens: T }, version);
    mc2TokensCapacity = main.mc2TokensCapacity;
    const warm = mc2TokensCapacity ?? 0;
    const preview =
      warm > 0 && warm < T ? selectMoeCommMethod({ ...path, numTokens: warm }, version).method : null;
    if (paths) {
      paths.mc2 = [main.method, preview].some((x) => x === "MC2" || x === "FUSED_MC2");
      paths.allToAll = main.method === "ALLTOALL";
    }
    if (preview === "MC2" || preview === "FUSED_MC2") {
      notes.push(
        `MoE 试跑先用 ${preview} 预热 ${warm} 个 token，再用 ${main.method ?? "ALLGATHER"} 执行 ${T} 个 token。两次试跑取较高峰值。`,
      );
      if (
        card.family === "A3" &&
        version !== "rfork" &&
        preview === "MC2" &&
        main.method === "ALLTOALL" &&
        ppSize === 1 &&
        pcpSize === 1 &&
        params.dcpSize === 1 &&
        params.quantPrecisionMap &&
        (params.numSpecTokens === 0 || isExplicitMtpMethod(params.speculativeMethod))
      ) {
        sparse = sfaProfilePeak({
          spec,
          map: params.quantPrecisionMap,
          tp: tpSize,
          dp: dpSize,
          tokens: T,
          sequences: maxNumSeqs,
          warmup: warm,
          draft: params.numSpecTokens > 0,
        });
      }
    } else {
      notes.push(`MoE 试跑 ${T} 个 token，通信路径估计为 ${main.method ?? "ALLGATHER"}（${main.reason}）。`);
    }
  }

  // Last-PP-stage (or PP=1) vocab logits peak (FP32)
  const logitTokensLow = Math.min(T, maxNumSeqs);
  const logitTokensHigh = Math.min(T, Math.max(maxNumSeqs * 2, Math.min(T, 1024)));
  const logitsLowBytes = logitTokensLow * (spec.vocab / tpSize) * 4;
  const logitsHighBytes = logitTokensHigh * (spec.vocab / tpSize) * 4;

  // Ascend operator workspace + PyTorch NPU caching allocator peak overhead
  const quantWorkspaceFactor =
    weightPrecision === "w8a8" ||
    weightPrecision === "w8a8_dynamic" ||
    weightPrecision === "w4a8" ||
    weightPrecision === "w8a8sc_310p"
      ? 1.18
      : 1.0;
  const baseWorkspaceLow = (card.family === "310P" ? 0.3 : 0.65) * GIB;
  const baseWorkspaceHigh = (card.family === "310P" ? 0.9 : 1.55) * GIB;
  const scaleWithModel = Math.min(1.6, Math.max(0.55, (H / 4096) * 0.75 + (moe.isMoe ? 0.45 : 0.25)));

  const lowBytes = Math.round(
    (layerCombinedPeakBytes + logitsLowBytes + baseWorkspaceLow * scaleWithModel) * quantWorkspaceFactor,
  );
  const highBytes = Math.round(
    (layerCombinedPeakBytes * 1.65 + logitsHighBytes + baseWorkspaceHigh * scaleWithModel) *
      quantWorkspaceFactor,
  );
  if (sparse) {
    const mib = (b: number) => (b / MIB).toFixed(1);
    const draft = params.numSpecTokens > 0 ? `、含 MTP 的前向 ${mib(sparse.transformerBytes)}` : "";
    notes.push(
      `A3 稀疏注意力试跑 [I]。预热 ${mib(sparse.warmupBytes)}、主模型 ${mib(sparse.targetBytes)}${draft}、采样 ${mib(sparse.samplerBytes)} MiB。按无注意力元数据的假前向和均衡专家路由估算同时存活的张量。`,
      "高值保留通用工作区假设。通信域缓冲计入非 Torch 增量。这里不覆盖运行时路由倾斜、长上下文或图捕获。",
    );
    return {
      paths,
      mc2TokensCapacity,
      lowBytes: sparse.lowBytes,
      pointBytes: sparse.pointBytes,
      highBytes: Math.max(highBytes, sparse.pointBytes),
      formula: `profile_run = max(MC2, ALLTOALL, logits) · T=${T}, B=${maxNumSeqs}`,
      notes,
    };
  }
  const pointBytes = Math.round(lowBytes * 0.42 + highBytes * 0.58);

  notes.push(
    `区间估计 [I]：按 max_num_batched_tokens=${T}、max_num_seqs=${maxNumSeqs} 估算前向激活、末段词表 logits 峰值与 CANN/PyTorch 工作区；真实值受 CANN 版本与算子 tiling 影响，需以 Mode B 启动日志复核。`,
  );

  const formula = `profile_run(T=${T}, B_seq=${maxNumSeqs}, H=${H}, V/TP=${Math.round(spec.vocab / tpSize)}) 激活 + 算子工作区区间`;
  return { paths, mc2TokensCapacity, lowBytes, pointBytes, highBytes, formula, notes };
}

function computeNonTorchIncrease(params: {
  paths: ProfilePaths | undefined;
  card: AscendCalcCardSpec;
  hccl: HcclMemoryEstimate;
  isMoe: boolean;
  enableEp: boolean;
  worldSize: number;
  hcclBuffsizeMiB?: number;
}): {
  lowBytes: number;
  pointBytes: number;
  highBytes: number;
  formula: string;
  notes: string[];
} {
  const { card, hccl, isMoe, enableEp, worldSize, hcclBuffsizeMiB } = params;
  const hcclReuseFloorBytes = hccl.conditionalReuseLowerBoundMiB * MIB;
  // Multi-rank groups whose nested `hccl_config.group_name` keeps them distinct at runtime (when not stripped)
  const multiRankDedupMiB = hccl.logicalGroups
    .filter((g) => g.deduplicatedInto !== undefined && (g.rankCount ?? 1) > 1)
    .reduce((sum, g) => sum + (g.bufferSizeMiB ?? 0), 0);
  const hcclNestedNonReuseExtraBytes = multiRankDedupMiB * MIB;
  // MC2 buffer governed by CANN HCCL_BUFFSIZE (when multi-card MoE/EP active; default 200 MiB/dir -> [100, 400] MiB)
  const mc2Active = isMoe && enableEp && worldSize > 1 && card.family !== "310P";
  const mc2BuffMiB =
    hcclBuffsizeMiB !== undefined && Number.isFinite(hcclBuffsizeMiB) && hcclBuffsizeMiB > 0
      ? hcclBuffsizeMiB
      : 200;
  const mc2ExtraLow = mc2Active ? Math.round(mc2BuffMiB * 0.5) * MIB : 0;
  const mc2ExtraHigh = mc2Active ? Math.round(mc2BuffMiB * 2.0) * MIB : 0;
  // CANN runtime / ACL streams / driver non-torch context
  const cannLowBytes = (card.family === "310P" ? 0.18 : 0.25) * GIB;
  const cannHighBytes = (card.family === "310P" ? 0.45 : 0.65) * GIB;

  const lowBytes = Math.round(hcclReuseFloorBytes + mc2ExtraLow + cannLowBytes);
  const highBytes = Math.round(
    hcclReuseFloorBytes + hcclNestedNonReuseExtraBytes + mc2ExtraHigh + cannHighBytes,
  );
  const pointBytes = Math.round(
    hcclReuseFloorBytes + (mc2ExtraLow + mc2ExtraHigh) * 0.35 + (cannLowBytes + cannHighBytes) * 0.38,
  );

  const formula =
    `HCCL 配置字段和 ${hccl.totalConfiguredMiB.toLocaleString()} MiB (${hccl.configuredGroupCount} 组) · ` +
    `条件复用下界 ${hccl.conditionalReuseLowerBoundMiB} MiB (${hccl.uniqueMaterializedGroups.length} 域) + CANN 流/上下文` +
    `${mc2ExtraHigh > 0 ? " + MC2(HCCL_BUFFSIZE)" : ""}`;
  const notes = [
    `三层口径分离（hcclAccounting 单真源）：① Python 逐组配置字段和 ${hccl.totalConfiguredMiB.toLocaleString()} MiB（共 ${hccl.configuredGroupCount} 个显式缓冲组，create_hccl_pg_options 向 Options.hccl_config 写入嵌套 group_name）；② 移除 group_name 差异的反事实复用下界 ${hccl.conditionalReuseLowerBoundMiB} MiB（合并为 ${hccl.uniqueMaterializedGroups.length} 个复用域）；③ mc2 组传 pg_options=None，由 CANN HCCL_BUFFSIZE 管控，实际设备驻留以启动试跑实测 non_torch_increase 为准。`,
    `严禁双重扣减：init_snapshot 拍在分布式建组之前，profile_run() 结束后测得的 non_torch_increase 与 non_kv_cache_memory 已包含实际驻留的 HCCL/MC2 缓冲与共享工作区，Mode B 日志对账绝不能在其上再手工减一遍 HCCL（worker.py 仅额外保留 ${HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB} MiB 低估安全裕度）。`,
  ];

  const active = profileDomains(card.family, hccl, params.paths, mc2BuffMiB);
  if (active)
    return {
      lowBytes: active.lowBytes,
      pointBytes: active.pointBytes,
      highBytes: active.highBytes,
      formula: active.formula,
      notes: [...notes, active.note],
    };
  return { lowBytes, pointBytes, highBytes, formula, notes };
}

function computeAclGraphRange(params: {
  graphCapture: GraphCapture;
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  cudagraphMode: CudaGraphMode;
  cudagraphCaptureCount: number;
  enforceEager: boolean;
  isMoe: boolean;
}): {
  lowBytes: number;
  pointBytes: number;
  highBytes: number;
  effectiveCount: number;
  notes: string[];
} {
  const { spec, card, cudagraphMode, cudagraphCaptureCount, enforceEager, isMoe } = params;
  if (enforceEager || cudagraphMode === "NONE") {
    return {
      lowBytes: 0,
      pointBytes: 0,
      highBytes: 0,
      effectiveCount: 0,
      notes: ["已启用 --enforce-eager 或 CUDAGraphMode.NONE，跳过 capture_model()，图显存为 0。"],
    };
  }
  const modeMultiplier: Record<CudaGraphMode, number> = {
    NONE: 0,
    PIECEWISE: 1.0,
    FULL_DECODE_ONLY: 0.85,
    FULL: 1.25,
    FULL_AND_PIECEWISE: 1.4,
  };
  const effectiveCount = Math.max(1, cudagraphCaptureCount);
  const isFullCapture = cudagraphMode === "FULL" || cudagraphMode === "FULL_AND_PIECEWISE";
  const layerScale = Math.max(isFullCapture ? 0.85 : 0.65, spec.numLayers / 36);
  const moeScale = isMoe ? 1.25 : 1.0;
  const perGraphLowMiB = 38 * modeMultiplier[cudagraphMode] * layerScale * moeScale;
  const perGraphHighMiB = 115 * modeMultiplier[cudagraphMode] * layerScale * moeScale;
  // FULL / FULL_AND_PIECEWISE capture on Ascend allocates FIA workspace (~1.98 GiB) + allocator split reserve during capture_model()
  const fullCaptureTransientHighMiB = isFullCapture && card.family !== "310P" ? 3100 : 0;

  const reference =
    (card.family === "A2" || card.family === "A3") &&
    (params.graphCapture.source === "configured" || params.graphCapture.source === "automatic") &&
    !params.graphCapture.error
      ? graphPoolTransfer(effectiveCount)
      : undefined;
  const lowBytes = reference ? reference.low : Math.round((200 + effectiveCount * perGraphLowMiB) * MIB);
  // All ACL graphs share a graph pool (vllm-ascend c09d3e20, compilation/acl_graph.py).
  // Within the measured Qwen3 GQA envelope use a single retained-pool high
  // and one transient, not one independent workspace for each descriptor.
  // FULL may reserve the shared workspace even with a small list.
  const withinGraphSample =
    reference &&
    ((spec.modelType === "qwen3" && spec.numLayers <= 36 && spec.hidden <= 4096) ||
      (spec.modelType === "qwen3_moe" && spec.numLayers <= 48 && spec.hidden <= 2048)) &&
    spec.layers.every((l) => l.attention.kind === "gqa");
  const retainedCeiling = withinGraphSample
    ? Math.max(reference.high, isFullCapture ? graphPoolTransfer(70).high : 0)
    : effectiveCount * perGraphHighMiB * MIB;
  const highBytes = Math.round((400 + fullCaptureTransientHighMiB) * MIB + retainedCeiling);
  const pointBytes =
    reference?.point ?? Math.round(lowBytes * 0.65 + (highBytes - fullCaptureTransientHighMiB * MIB) * 0.35);

  const notes = [
    `ACLGraph (${cudagraphMode}, 录制 ${effectiveCount} 档尺寸) 在切完 KV 池之后执行 capture_model()，由第 2 级预算外 1−u 余量支付，不扣减 KV 池预算。`,
    `worker.py 录完图后另在建议值中扣留 ${HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB} MiB（redundancy_buffer）兜底非 Torch 少量低估。`,
  ];
  if (reference)
    notes.push(
      `图池常驻增量 [I]。参考 910B3 的 6 次 Qwen 启动，假设每次混合与解码各 35 档，按总档数比例外推至 ${effectiveCount} 档，约 ${(reference.low / GIB).toFixed(2)}–${(reference.high / GIB).toFixed(2)} GiB。高值另保留工作区与捕获瞬时开销情景。不同设备、图模式和运行时会改变内存复用。`,
    );
  if (withinGraphSample)
    notes.push(
      `Qwen3 GQA 共享图池情景 [I]。图池高值 ${(retainedCeiling / GIB).toFixed(2)} GiB，另预留 400 MiB 基础开销${isFullCapture ? " 和 3,100 MiB 捕获瞬时开销" : ""}。参考样本来自 A2，跨设备、模式和投机方式仅供敏感性对照。`,
    );
  if (!card.supportsNpugraphEx) {
    notes.push("310P 不支持 NPUGRAPH_EX，自动禁用 npugraph_ex / static_kernel / super_kernel。");
  }
  return { lowBytes, pointBytes, highBytes, effectiveCount, notes };
}

function gemmArithmeticIntensity(
  M: number,
  K: number,
  N: number,
  actInBytes: number,
  weightBytes: number,
  actOutBytes: number,
): number {
  const flops = 2 * M * K * N;
  const bytes = M * K * actInBytes + K * N * weightBytes + M * N * actOutBytes;
  return bytes > 0 ? flops / bytes : 0;
}

function computeRoofline(params: {
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  weightInfo: WeightBreakdownResult;
  weightPrecision: WeightPrecision;
  kvElemBytes: number;
  kvState: PerRankKvAndStateResult;
  tpSize: number;
  dpSize: number;
  pcpSize: number;
  dcpSize: number;
  epWorldSize: number;
  enableEp: boolean;
  prefillTokens: number;
  decodeBatchSize: number;
  decodeContextLen: number;
}): RooflineAnalysis {
  const {
    spec,
    card,
    weightInfo,
    weightPrecision,
    kvElemBytes,
    kvState,
    tpSize,
    dpSize,
    pcpSize,
    dcpSize,
    epWorldSize,
    enableEp,
    prefillTokens,
    decodeBatchSize,
    decodeContextLen,
  } = params;
  const a = kvState.primaryFullAttn;
  const moe = getMoeInfo(spec);
  const hasMla = kvState.localMlaLayerCount > 0;
  const hasCsa2 = kvState.localDsaLayerCount > 0;
  const hasKda = kvState.localLinearLayerCount > 0;

  const isStaticW8a8UnquantMoe = moe.isMoe && weightPrecision === "w8a8";
  const linearWBytes = weightInfo.effectiveLinearElemBytes;
  const actOutBytes = 2;

  // 1. Attention / Dense Linear execution precision (e.g. INT8 for static w8a8 q_proj)
  let linearPeakTflops: number;
  let linearPrecisionLabel: string;
  let linearActInBytes = 2;
  if (linearWBytes <= 1.05 && weightPrecision === "fp8_block" && card.supportsNativeFp8) {
    linearPeakTflops = card.peakFp8Tflops ?? card.peakInt8Tops;
    linearPrecisionLabel = "MXFP8 / FP8 Cube";
    linearActInBytes = 1;
  } else if (linearWBytes <= 1.05) {
    linearPeakTflops = card.peakInt8Tops;
    linearPrecisionLabel = linearWBytes < 1 ? "W4A8 / INT8 Cube" : "INT8 W8A8 Cube";
    linearActInBytes = 1;
  } else {
    linearPeakTflops = card.peakBf16Tflops ?? card.peakFp16Tflops;
    linearPrecisionLabel = card.supportsBf16 ? "BF16/FP16 Cube" : "FP16 Cube";
    linearActInBytes = 2;
  }
  const prefillRidgePointFlopsPerByte = (linearPeakTflops * 1000) / card.hbmBandwidthGBs;

  // 2. Decode Linear / MoE Expert execution precision (BF16/FP16 when static w8a8 leaves MoE experts unquantized)
  const decodeWBytes = isStaticW8a8UnquantMoe ? 2 : linearWBytes;
  const decodeActInBytes = isStaticW8a8UnquantMoe ? 2 : linearActInBytes;
  const peakComputeTflops = isStaticW8a8UnquantMoe
    ? (card.peakBf16Tflops ?? card.peakFp16Tflops)
    : linearPeakTflops;
  const computePrecisionLabel = isStaticW8a8UnquantMoe
    ? card.supportsBf16
      ? "BF16/FP16 Cube（MoE 专家未量化；注意力 Linear 为 INT8）"
      : "FP16 Cube（MoE 专家未量化；注意力 Linear 为 INT8）"
    : linearPrecisionLabel;
  const ridgePointFlopsPerByte = (peakComputeTflops * 1000) / card.hbmBandwidthGBs;

  // Representative per-rank linear GEMM shapes (actual TP-sharded Q / MLP / expert dims, never clamped up to hidden size)
  const K = spec.hidden;
  const localQProjN =
    a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined)
      ? Math.max(1, Math.round((a.numHeads / tpSize) * ((a.qkNopeHeadDim ?? 128) + (a.qkRopeHeadDim ?? 64))))
      : a.kind === "linear_kda"
        ? Math.max(
            1,
            Math.round(((a.linearNumKeyHeads ?? a.numHeads) / tpSize) * (a.linearKeyHeadDim ?? a.headDim)),
          )
        : Math.max(1, Math.round(attnQDim(a) / tpSize));
  const expertSliceDiv = enableEp ? 1 : tpSize * Math.max(1, dpSize) * Math.max(1, pcpSize);
  const N = moe.isMoe ? Math.max(1, Math.round(moe.moeIntermediate / expertSliceDiv)) : localQProjN;
  const prefillN = localQProjN;

  const prefillIntensityFlopsPerByte = gemmArithmeticIntensity(
    prefillTokens,
    K,
    prefillN,
    linearActInBytes,
    linearWBytes,
    actOutBytes,
  );
  const prefillRegime =
    prefillIntensityFlopsPerByte >= prefillRidgePointFlopsPerByte ? "compute-bound" : "memory-bound";

  const localExpertsPerRank = moe.isMoe
    ? enableEp
      ? Math.ceil(moe.numExperts / epWorldSize)
      : moe.numExperts
    : null;

  // MoE router dilution: (DP × B × topK) / E_total rows per expert on average; touched experts process >= 1 row
  const moeRouterDilutedRows = moe.isMoe ? (dpSize * decodeBatchSize * moe.topK) / moe.numExperts : null;
  const decodeLinearMEff = moe.isMoe ? Math.max(1, moeRouterDilutedRows!) : decodeBatchSize;

  const decodeLinearIntensityFlopsPerByte = gemmArithmeticIntensity(
    decodeLinearMEff,
    K,
    N,
    decodeActInBytes,
    decodeWBytes,
    actOutBytes,
  );
  const decodeLinearRegime =
    decodeLinearIntensityFlopsPerByte >= ridgePointFlopsPerByte ? "compute-bound" : "memory-bound";

  const safeDcp = Math.max(1, dcpSize);
  const localNumHeads = Math.max(1, a.numHeads / tpSize);
  // Under DCP > 1, decode attention all_gathers Q heads across the DCP group before attending to local sequence-sharded KV
  const effectiveAttnQHeads = Math.min(a.numHeads, localNumHeads * safeDcp);
  const { localKvHeads } = getPerRankKvHeadLayout(a, tpSize);
  const gqaGroupSize = hasMla ? effectiveAttnQHeads : effectiveAttnQHeads / localKvHeads;
  const sparseTopK = hasCsa2 ? (a.sparseTopK ?? 2048) : null;
  const effectiveDecodeContextLen =
    sparseTopK !== null ? Math.min(decodeContextLen, sparseTopK) : decodeContextLen;

  let decodeKvAttnIntensityFlopsPerByte: number;
  let attentionModeLabel: string;
  if (hasMla) {
    // MLA Decode matrix absorption (mlapo): W_UK absorbed into Q, W_UV into O; all effective Q heads share 1 latent vector (kv_lora_rank + qk_rope_head_dim)
    const kvLora = a.kvLoraRank ?? 512;
    const qkRope = a.qkRopeHeadDim ?? 64;
    decodeKvAttnIntensityFlopsPerByte =
      (2 * effectiveAttnQHeads * (2 * kvLora + qkRope)) / mlaSlotBytes(a, kvElemBytes);
    attentionModeLabel = hasCsa2
      ? `CSA2 稀疏 MLA 吸收 (top-${sparseTopK})`
      : `MLA 矩阵吸收 mlapo (${effectiveAttnQHeads} Q头共享单潜向量)`;
  } else if (hasKda && kvState.localFullAttnLayerCount === 0) {
    // Pure linear/KDA recurrent state update S_t = alpha * S_{t-1} + k_t v_t^T (read + write S in FP32)
    const lin = kvState.firstLinearAttn ?? a;
    const stateElem = lin.linearStateDtypeBytes ?? 4;
    decodeKvAttnIntensityFlopsPerByte = 4 / (2 * stateElem);
    attentionModeLabel = `${lin.linearVariant === "gdn" ? "GDN" : "KDA"} 纯线性递推态 (O(1))`;
  } else {
    decodeKvAttnIntensityFlopsPerByte = (2 * gqaGroupSize) / kvElemBytes;
    attentionModeLabel = hasCsa2
      ? `CSA2 稀疏 GQA (top-${sparseTopK})`
      : hasKda
        ? `${kvState.firstLinearAttn?.linearVariant === "gdn" ? "GDN" : "KDA"} + GQA 混合 (全注意组=${gqaGroupSize})`
        : `GQA Decode KV (组=${gqaGroupSize})`;
  }

  const decodeKvAttnRegime =
    decodeKvAttnIntensityFlopsPerByte >= ridgePointFlopsPerByte ? "compute-bound" : "memory-bound";

  // Decode HBM traffic per step:
  // - CSA2/DSA: main KV read drops to Math.min(decodeContextLen, indexTopk) + full-context lightweight indexer scan
  // - KDA: full-attention paged KV + O(1) fixed recurrent state read/write per sequence (independent of decodeContextLen)
  const mainKvTraffic = decodeBatchSize * effectiveDecodeContextLen * kvState.perTokenMainKvBytes;
  const indexerTraffic = hasCsa2 ? decodeBatchSize * decodeContextLen * kvState.perTokenIndexerKvBytes : 0;
  const linearStateTraffic = hasKda ? decodeBatchSize * kvState.perSeqFixedLinearStateBytes * 2 : 0; // read + write recurrent state S
  const decodeKvTrafficBytesPerStep = Math.round(mainKvTraffic + indexerTraffic + linearStateTraffic);

  const prefillAchievedTflops = Math.min(
    linearPeakTflops,
    (prefillIntensityFlopsPerByte * card.hbmBandwidthGBs) / 1000,
  );
  const decodeLinearAchievedTflops = Math.min(
    peakComputeTflops,
    (decodeLinearIntensityFlopsPerByte * card.hbmBandwidthGBs) / 1000,
  );
  const decodeKvAttnAchievedTflops = Math.min(
    peakComputeTflops,
    (decodeKvAttnIntensityFlopsPerByte * card.hbmBandwidthGBs) / 1000,
  );
  const maxPeakComputeTflops = Math.max(linearPeakTflops, peakComputeTflops);
  const hasSplitStagePrecision = Math.abs(prefillRidgePointFlopsPerByte - ridgePointFlopsPerByte) > 1e-6;

  const notes: string[] = [
    hasSplitStagePrecision
      ? `分阶段有效脊点：Prefill 注意力/稠密线性层 I_ridge = ${linearPeakTflops} T / ${(card.hbmBandwidthGBs / 1000).toFixed(2)} TB/s = ${prefillRidgePointFlopsPerByte.toFixed(1)} FLOP/B（${linearPrecisionLabel}）；Decode MoE 专家 I_ridge = ${peakComputeTflops} T / ${(card.hbmBandwidthGBs / 1000).toFixed(2)} TB/s = ${ridgePointFlopsPerByte.toFixed(1)} FLOP/B（BF16/FP16 Cube）。`
      : `硬件脊点 I_ridge = ${peakComputeTflops} T / ${(card.hbmBandwidthGBs / 1000).toFixed(2)} TB/s = ${ridgePointFlopsPerByte.toFixed(1)} FLOP/B（${computePrecisionLabel}）。`,
  ];
  if (hasMla) {
    const kvLora = a.kvLoraRank ?? 512;
    const qkRope = a.qkRopeHeadDim ?? 64;
    notes.push(
      `MLA Decode 矩阵吸收（mlapo）：${safeDcp > 1 ? `DCP=${safeDcp} 沿头维 all_gather Q 后单卡以 ${effectiveAttnQHeads} 个 Q 头` : `单卡 ${localNumHeads} 个 Q 头`}共用 1 份潜向量 (${kvLora}+${qkRope})×${kvElemBytes}B，注意力算术强度跃升至 ${decodeKvAttnIntensityFlopsPerByte.toFixed(1)} FLOP/B（远高于 GQA 的 4–8 FLOP/B）；${safeDcp > 1 ? `已启用 DCP=${safeDcp} 沿序列轴切分潜向量 KV。` : `注意 TP=${tpSize} 无法切分单潜向量头，每卡均持完整潜向量副本，开启 DCP>1 可减半读取。`}`,
    );
  } else {
    notes.push(
      `GQA Decode KV 读取强度锁定在 2 × (${effectiveAttnQHeads}/${localKvHeads}) / ${kvElemBytes}B = ${decodeKvAttnIntensityFlopsPerByte.toFixed(1)} FLOP/B${safeDcp > 1 ? `（DCP=${safeDcp} 沿头维 all_gather Q 将单卡历史注意力 Q 头从 ${localNumHeads} 扩至 ${effectiveAttnQHeads}）` : tpSize > a.numKvHeads ? `（TP=${tpSize} > KV头=${a.numKvHeads} 触发 KV 头复制，单卡有效分组从 ${a.numHeads / Math.max(1, a.numKvHeads)} 降至 ${gqaGroupSize}）` : ""}，不随并发数 B 增长。`,
    );
  }
  if (hasCsa2 && sparseTopK !== null) {
    const denseTraffic = decodeBatchSize * decodeContextLen * kvState.perTokenMainKvBytes;
    const savingsRatio = decodeKvTrafficBytesPerStep > 0 ? denseTraffic / decodeKvTrafficBytesPerStep : 1;
    notes.push(
      `CSA2/DSA 稀疏读取：主 KV 每步读取上下文从 ${decodeContextLen} 骤降至 min(${decodeContextLen}, ${sparseTopK}) = ${effectiveDecodeContextLen}（叠加全长轻量索引器扫描后，综合带宽压缩约 ${savingsRatio.toFixed(1)}×）。`,
    );
  }
  if (hasKda) {
    notes.push(
      `KDA 混合栈带宽特征：${kvState.localLinearLayerCount} 层线性注意力每步仅读写固定状态 S（单序列 ${(kvState.perSeqFixedLinearStateBytes / MIB).toFixed(2)} MiB，不随上下文长度增长），仅 ${kvState.localFullAttnLayerCount} 层全注意力按 ctx=${decodeContextLen} 扫分页 KV。`,
    );
  }
  if (moe.isMoe && moeRouterDilutedRows !== null) {
    notes.push(
      `MoE 路由稀释：单专家平均行数为 (DP=${dpSize} × B=${decodeBatchSize} × topK=${moe.topK}) / ${moe.numExperts} = ${moeRouterDilutedRows.toFixed(2)} 行（单卡本地 ${localExpertsPerRank} 个专家，活跃专家至少 1 行 → M_eff=${decodeLinearMEff.toFixed(2)}）。`,
    );
  }
  if (weightPrecision === "fp8_block" && (card.family === "A2" || card.family === "A3")) {
    notes.push("注意：原生分块 FP8 在 A2/A3 上被反量化回 2 B BF16，不会获得 1 B 权重右移省带宽增益。");
  }

  return {
    computePrecisionLabel,
    peakComputeTflops,
    hbmBandwidthGBs: card.hbmBandwidthGBs,
    ridgePointFlopsPerByte,
    prefillPrecisionLabel: linearPrecisionLabel,
    prefillPeakComputeTflops: linearPeakTflops,
    prefillRidgePointFlopsPerByte,
    prefillAchievedTflops,
    decodePeakComputeTflops: peakComputeTflops,
    decodeRidgePointFlopsPerByte: ridgePointFlopsPerByte,
    decodeLinearAchievedTflops,
    decodeKvAttnAchievedTflops,
    maxPeakComputeTflops,
    prefillTokens,
    prefillIntensityFlopsPerByte,
    prefillRegime,
    decodeBatchSize,
    decodeLinearMEff,
    moeRouterDilutedRows,
    localExpertsPerRank,
    decodeLinearIntensityFlopsPerByte,
    decodeLinearRegime,
    gqaGroupSize,
    attentionModeLabel,
    decodeKvAttnIntensityFlopsPerByte,
    decodeKvAttnRegime,
    decodeContextLen,
    effectiveDecodeContextLen,
    decodeKvTrafficBytesPerStep,
    activeWeightBytesPerRank: weightInfo.activeWeightBytesPerRank,
    evidenceLevel: "D",
    notes,
  };
}

function buildRelatedWikiIds(params: {
  card: AscendCalcCardSpec;
  isMoe: boolean;
  hasMla: boolean;
  hasCsa2: boolean;
  hasKda: boolean;
  hasEngram: boolean;
  weightPrecision: WeightPrecision;
  kvCacheDtype: KvCacheDtype;
  tpSize: number;
  ppSize: number;
  dpSize: number;
  pcpSize: number;
  dcpSize: number;
  worldSize: number;
  enforceEager: boolean;
  cudagraphMode: CudaGraphMode;
}): string[] {
  const ids = new Set<string>([
    "hf-model-anatomy",
    "kv-cache-memory-profiling",
    "roofline-and-metrics",
    "hardware-devices",
  ]);
  if (params.hasMla) {
    ids.add("mla");
    ids.add("kv-cache-spec");
  }
  if (params.hasCsa2) {
    ids.add("sparse-attention");
    ids.add("kv-cache-spec");
  }
  if (params.hasKda) {
    ids.add("linear-attention");
    ids.add("kv-cache-spec");
  }
  if (params.hasEngram) {
    ids.add("engram-conditional-memory");
    ids.add("ascend-model-onboarding");
    ids.add("kv-cache-spec");
  }
  if (params.isMoe) {
    ids.add("moe");
    ids.add("expert-parallel");
  }
  if (params.tpSize > 1) ids.add("tensor-parallel");
  if (params.ppSize > 1) ids.add("pipeline-parallel");
  if (params.dpSize > 1) ids.add("data-parallel");
  if (params.dcpSize > 1 || params.pcpSize > 1) ids.add("context-parallel");
  if (params.weightPrecision !== "bf16" && params.weightPrecision !== "fp16") {
    ids.add("quantization");
    ids.add("low-precision-formats");
  }
  if (params.kvCacheDtype !== "auto") ids.add("kv-cache-quantization");
  if (params.card.family === "A5") ids.add("ascend-950-architecture");
  if (params.worldSize > 1) ids.add("hccl-buffer");
  if (!params.enforceEager && params.cudagraphMode !== "NONE" && params.card.supportsNpugraphEx) {
    ids.add("acl-graph");
  }
  return Array.from(ids);
}

interface MinCardsRecommendation {
  minCards: number | null;
  recommendedTp: number | null;
  recommendedPp: number | null;
  recommendedDp: number | null;
  recommendedPcp: number | null;
  recommendedDcp: number | null;
  recommendedEnableEp: boolean;
  feasible: boolean;
  unsolvable: boolean;
}

function shouldAutoDeriveEngramDpSharedMemory(params: {
  spec: ModelSpec;
  version: RuleVersion;
  engramCpuOffload: boolean;
  useV2ModelRunner: boolean;
  dpSize: number;
  pcpSize: number;
}): boolean {
  // v0.30.0@c09d3e20 derives dp_shared_memory=True whenever MRV2 && (DP>1 || PCP>1) without checking cpu_offload;
  // main@8d6180e2 (and rfork tracking main) requires cpu_offload=True before auto-deriving.
  return Boolean(
    params.spec.engram?.enabled &&
      (params.version === "v0.30.0" || params.engramCpuOffload) &&
      !params.spec.engram.dpSharedMemory &&
      params.useV2ModelRunner &&
      (params.dpSize > 1 || params.pcpSize > 1),
  );
}

function recommendMinCards(params: {
  graphCapture: GraphCapture;
  sfaPath: Pick<Parameters<typeof retainedSfaProjections>[4], "enabled" | "plainKv" | "consumer">;
  totalHbmBytes: number;
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  version: RuleVersion;
  weightPrecision: WeightPrecision;
  activationDtype?: "bfloat16" | "float16";
  kvCacheDtype: KvCacheDtype;
  requestedBlockSize: number;
  userSpecifiedBlockSize: boolean;
  weightNzMode: 0 | 1 | 2;
  kvElemBytes: number;
  gpuMemoryUtilization: number;
  maxModelLen: number;
  isAutoMaxModelLen?: boolean | undefined;
  allowLongMaxModelLen?: boolean | undefined;
  invalidPlanInputReason?: string | undefined;
  maxNumBatchedTokens: number;
  maxNumSeqs: number;
  numSpecTokens: number;
  speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  rawSpeculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  speculativeMethod?: string | undefined;
  rawSpeculativeMethod?: string | undefined;
  quantPrecisionMap?: QuantPrecisionMap | undefined;
  draftModelSpec?: ModelSpec | undefined;
  draftWeightPrecision?: WeightPrecision | undefined;
  engramCpuOffload: boolean;
  useV2ModelRunner: boolean;
  userSpecifiedUseV2ModelRunner?: boolean | undefined;
  hcclBuffsizeMiB?: number | undefined;
  cudagraphMode: CudaGraphMode;
  enforceEager: boolean;
  headroomStatus: HeadroomStatus;
  hasMla: boolean;
  hasCsa2: boolean;
  hasKda: boolean;
  isMoe: boolean;
  currentFeasibleTopology?: {
    tpSize: number;
    ppSize: number;
    dpSize: number;
    pcpSize: number;
    dcpSize: number;
    enableEp: boolean;
    worldSize: number;
  };
}): MinCardsRecommendation {
  const {
    spec,
    card,
    version,
    weightPrecision,
    activationDtype,
    kvCacheDtype,
    requestedBlockSize,
    userSpecifiedBlockSize,
    weightNzMode,
    kvElemBytes,
    gpuMemoryUtilization,
    maxModelLen,
    isAutoMaxModelLen,
    allowLongMaxModelLen,
    invalidPlanInputReason,
    maxNumBatchedTokens,
    maxNumSeqs,
    numSpecTokens,
    speculativeConfig,
    rawSpeculativeConfig,
    speculativeMethod,
    rawSpeculativeMethod,
    quantPrecisionMap,
    draftModelSpec,
    draftWeightPrecision,
    engramCpuOffload,
    useV2ModelRunner,
    userSpecifiedUseV2ModelRunner,
    hcclBuffsizeMiB,
    cudagraphMode,
    enforceEager,
    headroomStatus,
    hasMla,
    hasCsa2,
    hasKda,
    isMoe,
    currentFeasibleTopology,
  } = params;
  // Stage-7 headroom overflow blocks every candidate via calc-stage7-headroom-overflow;
  // short-circuit before enumerating n=1..64 topologies.
  if (headroomStatus === "overflow" && !currentFeasibleTopology) {
    return {
      minCards: null,
      recommendedTp: null,
      recommendedPp: null,
      recommendedDp: null,
      recommendedPcp: null,
      recommendedDcp: null,
      recommendedEnableEp: false,
      feasible: false,
      unsolvable: true,
    };
  }
  const firstAttn = spec.layers[0]!.attention;
  const fullAttn = spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention ?? firstAttn;
  const moeInfo = getMoeInfo(spec);
  const moeIntermediates = spec.layers
    .filter((l): l is LayerSpec & { mlp: Extract<MlpSpec, { kind: "moe" }> } => l.mlp.kind === "moe")
    .map((l) => l.mlp.moeIntermediate);
  const requestedBytes = Math.floor(params.totalHbmBytes * gpuMemoryUtilization);
  const maxLayers = Math.max(1, spec.numLayers);
  const searchUpper = currentFeasibleTopology ? Math.min(64, currentFeasibleTopology.worldSize - 1) : 64;

  const isGlmNextSpec = (spec.modelType ?? "").toLowerCase().startsWith("glm5_next");
  const isValidTp = (tpCand: number): boolean => {
    if (isGlmNextSpec && spec.numAttentionHeads !== undefined && spec.numAttentionHeads % tpCand !== 0) {
      return false;
    }
    if (firstAttn.numHeads % tpCand !== 0) return false;
    if (fullAttn.kind !== "linear_kda" && fullAttn.numHeads % tpCand !== 0) return false;
    if (!hasMla && fullAttn.kind !== "linear_kda") {
      return fullAttn.numKvHeads >= tpCand
        ? fullAttn.numKvHeads % tpCand === 0
        : tpCand % fullAttn.numKvHeads === 0;
    }
    return true;
  };

  const requiresDpSharedGroup = Boolean(spec.engram?.enabled && spec.engram.dpSharedMemory);
  const supportsDcp = (tpCand: number): boolean =>
    tpCand > 1 && (hasMla || (fullAttn.kind !== "linear_kda" && tpCand > fullAttn.numKvHeads));

  const tryCandidate = (
    n: number,
    tp: number,
    pp: number,
    dp: number,
    dcp: number,
    enableEp: boolean,
  ): boolean => {
    const pcp = 1;
    const epWorld = enableEp ? dp * tp * pcp : 1;
    const candUseV2 = version !== "v0.30.0" ? true : Boolean(useV2ModelRunner);
    const candEngramDpSharedDerived = shouldAutoDeriveEngramDpSharedMemory({
      spec,
      version,
      engramCpuOffload,
      useV2ModelRunner: candUseV2,
      dpSize: dp,
      pcpSize: pcp,
    });
    const candEngramDpShared = spec.engram?.enabled
      ? spec.engram.dpSharedMemory || candEngramDpSharedDerived
      : false;
    const candEffectiveBlockSize = resolveEffectiveBlockSizeForTopology({
      version,
      pcpSize: pcp,
      spec,
      kvCacheDtype,
      kvElemBytes,
      requestedBlockSize,
      userSpecifiedBlockSize,
      tpSize: tp,
      numSpecTokens,
    });
    const candMaxModelLen = isAutoMaxModelLen
      ? candEffectiveBlockSize
      : Math.max(candEffectiveBlockSize, maxModelLen);
    const candQ1 = collectQ1Findings({
      quantPrecisionMap,
      spec,
      card,
      version,
      weightPrecision,
      ...(activationDtype !== undefined ? { activationDtype } : {}),
      kvCacheDtype,
      requestedBlockSize,
      effectiveBlockSize: candEffectiveBlockSize,
      userSpecifiedBlockSize,
      weightNzMode,
      tpSize: tp,
      ppSize: pp,
      dpSize: dp,
      pcpSize: pcp,
      dcpSize: dcp,
      epWorldSize: epWorld,
      enableEp,
      engramCpuOffload,
      engramDpSharedMemoryDerived: candEngramDpSharedDerived,
      tablePrecisions: quantPrecisionMap?.conditionalTables,
      useV2ModelRunner: candUseV2,
      ...(userSpecifiedUseV2ModelRunner !== undefined ? { userSpecifiedUseV2ModelRunner } : {}),
      gpuMemoryUtilization,
      ...(isAutoMaxModelLen ? { isAutoMaxModelLen: true } : { maxModelLen: candMaxModelLen }),
      maxNumBatchedTokens,
      maxNumSeqs,
      allowLongMaxModelLen,
      invalidPlanInputReason,
      cudagraphMode,
      enforceEager,
      oomStatus: "fits",
      headroomStatus,
      hasMla,
      hasCsa2,
      hasKda,
      numSpecTokens,
      ...(speculativeConfig ? { speculativeConfig } : {}),
      ...(rawSpeculativeConfig ? { rawSpeculativeConfig } : {}),
      ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
      ...(rawSpeculativeMethod !== undefined ? { rawSpeculativeMethod } : {}),
    });
    if (candQ1.blockers.length > 0) return false;

    const stageEval = selectBottleneckPpStage({
      sfaPath: params.sfaPath,
      spec,
      card,
      version,
      weightPrecision,
      weightNzMode,
      tpSize: tp,
      ppSize: pp,
      dpSize: dp,
      pcpSize: pcp,
      dcpSize: dcp,
      epWorldSize: epWorld,
      enableEp,
      engramCpuOffload,
      engramDpSharedMemory: candEngramDpShared,
      useV2ModelRunner: candUseV2,
      kvElemBytes,
      effectiveBlockSize: candEffectiveBlockSize,
      maxModelLen: candMaxModelLen,
      maxNumSeqs,
      maxNumBatchedTokens,
      numSpecTokens,
      ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
      ...(speculativeConfig !== undefined ? { speculativeConfig } : {}),
      ...(quantPrecisionMap !== undefined ? { quantPrecisionMap } : {}),
      ...(draftModelSpec !== undefined ? { draftModelSpec } : {}),
      ...(draftWeightPrecision !== undefined ? { draftWeightPrecision } : {}),
    });
    const act = computeProfileRunTorchPeak({
      graphCapture: params.graphCapture,
      numSpecTokens,
      speculativeMethod,
      dcpSize: dcp,
      quantPrecisionMap,
      spec,
      card,
      version,
      weightPrecision,
      tpSize: tp,
      ppSize: pp,
      dpSize: dp,
      pcpSize: pcp,
      enableEp,
      maxNumBatchedTokens,
      maxNumSeqs,
    });
    const hccl = estimateHcclDomainMemory(
      {
        hardwareFamily: card.family,
        tpSize: tp,
        ppSize: pp,
        dpSize: dp,
        pcpSize: pcp,
        dcpSize: dcp,
        isMoe,
        enableExpertParallel: enableEp,
        ...(spec.engram?.enabled
          ? {
              engramEnabled: true,
              engramDpSharedMemory: candEngramDpShared,
              etpSize: stageEval.w.engramEtpSize,
            }
          : {}),
      },
      version,
    );
    const nonTorch = computeNonTorchIncrease({
      paths: act.paths,
      card,
      hccl,
      isMoe,
      enableEp,
      worldSize: n,
      ...(hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB } : {}),
    });
    const virtualBlockTokens = candEffectiveBlockSize * dcp;
    return stageEval.allStages.every(({ w, kvState }) => {
      if (w.lowBytes >= requestedBytes) return false;
      if (w.pointBytes + act.pointBytes >= requestedBytes) return false;
      const rawKvLow = requestedBytes - (w.highBytes + act.highBytes + nonTorch.highBytes);
      const rawKvPoint = requestedBytes - (w.pointBytes + act.pointBytes + nonTorch.pointBytes);
      if (rawKvLow <= 0 || rawKvPoint <= 0) return false;
      const kvPoolLow = card.halvesKvForWorkspace ? Math.floor(rawKvLow / 2) : Math.floor(rawKvLow);
      const kvPoolPoint = card.halvesKvForWorkspace ? Math.floor(rawKvPoint / 2) : Math.floor(rawKvPoint);
      const kvPerBlock =
        kvState.explicitPoolBytesPerBlock ??
        Math.round(
          kvState.localMainKvBytesPerSlot * candEffectiveBlockSize +
            kvState.perTokenIndexerKvBytes * virtualBlockTokens,
        );
      const blocksPerMaxSeq =
        kvPerBlock > 0 ? admissionBlocks(kvState, candMaxModelLen, virtualBlockTokens) : 0;
      const unpooledLinearMin = kvState.linearStatePooledInBlocks
        ? 0
        : Math.max(kvState.totalFixedLinearStateBytes, kvState.perSeqFixedLinearStateBytes);
      const minSingleSeq = (blocksPerMaxSeq > 0 ? (blocksPerMaxSeq + 1) * kvPerBlock : 0) + unpooledLinearMin;
      if (kvPoolLow < minSingleSeq || kvPoolPoint < minSingleSeq) return false;
      if (blocksPerMaxSeq > 0) {
        const usableLow = Math.max(
          0,
          Math.floor((kvPoolLow - kvState.totalFixedLinearStateBytes) / kvPerBlock) - 1,
        );
        const usablePoint = Math.max(
          0,
          Math.floor((kvPoolPoint - kvState.totalFixedLinearStateBytes) / kvPerBlock) - 1,
        );
        return usableLow >= blocksPerMaxSeq && usablePoint >= blocksPerMaxSeq;
      }
      return true;
    });
  };

  for (let n = 1; n <= searchUpper; n += 1) {
    const dpOptions: number[] = [];
    if (requiresDpSharedGroup) {
      for (let dpCand = 2; dpCand <= n; dpCand += 1) {
        if (n % dpCand === 0) dpOptions.push(dpCand);
      }
    } else {
      dpOptions.push(1);
    }

    for (const useDcp of [false, true] as const) {
      for (const dp of dpOptions) {
        const modelWorld = n / dp;
        const validTps: number[] = [];
        for (let tpCand = 1; tpCand <= modelWorld; tpCand += 1) {
          if (modelWorld % tpCand === 0 && isValidTp(tpCand) && modelWorld / tpCand <= maxLayers) {
            validTps.push(tpCand);
          }
        }
        // Prefer intra-node TP <= 8 descending (e.g. 8, 4, 2, 1), then cross-node TP > 8 ascending
        validTps.sort((a, b) => {
          const aIntra = a <= 8 ? 0 : 1;
          const bIntra = b <= 8 ? 0 : 1;
          if (aIntra !== bIntra) return aIntra - bIntra;
          return aIntra === 0 ? b - a : a - b;
        });

        for (const tp of validTps) {
          const pp = modelWorld / tp;
          const epDiv = dp * tp;
          const canEp = isMoe && epDiv > 1 && epDiv <= moeInfo.numExperts;
          const canNoEp = !isMoe || moeIntermediates.every((inter) => inter % epDiv === 0);
          const epOptions: boolean[] = isMoe
            ? [...(canEp ? [true] : []), ...(canNoEp ? [false] : [])]
            : [false];
          const dcpOptions: number[] = [];
          if (!useDcp) {
            dcpOptions.push(1);
          } else if (supportsDcp(tp)) {
            for (let d = 2; d <= tp; d += 1) {
              if (tp % d === 0) dcpOptions.push(d);
            }
          }

          for (const dcp of dcpOptions) {
            for (const enableEp of epOptions) {
              if (tryCandidate(n, tp, pp, dp, dcp, enableEp)) {
                return {
                  minCards: n,
                  recommendedTp: tp,
                  recommendedPp: pp,
                  recommendedDp: dp,
                  recommendedPcp: 1,
                  recommendedDcp: dcp,
                  recommendedEnableEp: enableEp,
                  feasible: true,
                  unsolvable: false,
                };
              }
            }
          }
        }
      }
    }
  }
  if (currentFeasibleTopology) {
    return {
      minCards: currentFeasibleTopology.worldSize,
      recommendedTp: currentFeasibleTopology.tpSize,
      recommendedPp: currentFeasibleTopology.ppSize,
      recommendedDp: currentFeasibleTopology.dpSize,
      recommendedPcp: currentFeasibleTopology.pcpSize,
      recommendedDcp: currentFeasibleTopology.dcpSize,
      recommendedEnableEp: currentFeasibleTopology.enableEp,
      feasible: true,
      unsolvable: false,
    };
  }
  return {
    minCards: null,
    recommendedTp: null,
    recommendedPp: null,
    recommendedDp: null,
    recommendedPcp: null,
    recommendedDcp: null,
    recommendedEnableEp: false,
    feasible: false,
    unsolvable: true,
  };
}

function collectQ1Findings(params: {
  quantPrecisionMap?: QuantPrecisionMap | undefined;
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  version: RuleVersion;
  weightPrecision: WeightPrecision;
  activationDtype?: "bfloat16" | "float16";
  kvCacheDtype: KvCacheDtype;
  requestedBlockSize: number;
  effectiveBlockSize: number;
  userSpecifiedBlockSize: boolean;
  weightNzMode: 0 | 1 | 2;
  tpSize: number;
  ppSize: number;
  dpSize: number;
  pcpSize: number;
  dcpSize: number;
  epWorldSize: number;
  enableEp: boolean;
  enableEplb?: boolean;
  dynamicEplb?: boolean;
  numRedundantExperts?: number;
  engramCpuOffload: boolean;
  engramDpSharedMemoryDerived: boolean;
  tablePrecisions?: QuantPrecisionMap["conditionalTables"];
  localDp?: number | undefined;
  useV2ModelRunner: boolean;
  userSpecifiedUseV2ModelRunner?: boolean;
  gpuMemoryUtilization: number;
  maxModelLen?: number | undefined;
  isAutoMaxModelLen?: boolean | undefined;
  maxNumBatchedTokens?: number | undefined;
  maxNumSeqs?: number | undefined;
  allowLongMaxModelLen?: boolean | undefined;
  invalidPlanInputReason?: string | undefined;
  cudagraphMode: CudaGraphMode;
  enforceEager: boolean;
  oomStatus: KvOomStatus;
  headroomStatus: HeadroomStatus;
  hasMla: boolean;
  hasCsa2: boolean;
  hasKda: boolean;
  numSpecTokens?: number;
  speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  rawSpeculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  speculativeMethod?: string | undefined;
  rawSpeculativeMethod?: string | undefined;
}): {
  blockers: DeployPlanFinding[];
  silentRewrites: SilentRewriteItem[];
  warnings: DeployPlanFinding[];
} {
  const {
    spec,
    card,
    version,
    weightPrecision,
    activationDtype,
    kvCacheDtype,
    requestedBlockSize,
    effectiveBlockSize,
    userSpecifiedBlockSize,
    weightNzMode,
    tpSize,
    ppSize,
    dpSize,
    pcpSize,
    dcpSize,
    epWorldSize,
    enableEp,
    enableEplb = false,
    dynamicEplb = false,
    numRedundantExperts = 0,
    engramCpuOffload,
    engramDpSharedMemoryDerived,
    useV2ModelRunner,
    userSpecifiedUseV2ModelRunner,
    gpuMemoryUtilization,
    maxModelLen,
    isAutoMaxModelLen,
    maxNumBatchedTokens,
    maxNumSeqs,
    allowLongMaxModelLen,
    invalidPlanInputReason,
    cudagraphMode,
    enforceEager,
    oomStatus,
    headroomStatus,
    hasMla,
    hasCsa2,
    hasKda: _hasKda,
    numSpecTokens = 0,
    speculativeConfig,
    rawSpeculativeConfig,
    speculativeMethod,
    rawSpeculativeMethod,
  } = params;

  const blockers: DeployPlanFinding[] = [];
  const silentRewrites: SilentRewriteItem[] = [];
  const warnings: DeployPlanFinding[] = [];
  if (params.quantPrecisionMap) {
    const entries = params.quantPrecisionMap.layers;
    const incomplete = spec.layers.filter((l) => {
      if (l.mlp.kind !== "moe") return false;
      const grid = entries[l.index]?.expertLayout;
      return grid && !fullExpertCoverage(grid, l.mlp.numExperts);
    });
    if (incomplete.length)
      warnings.push({
        id: "calc-expert-layout-incomplete",
        severity: "warn",
        title: "部分专家投影缺少精度记录",
        message:
          incomplete.length +
          " 层的专家描述不完整。未声明的投影沿用方案精度" +
          (enableEp ? "，按专家均分估计每个 rank，实际峰值和专家放置有关。" : "。"),
        remediation: "请补全量化描述中每个专家的 gate、up、down 投影。",
        sources: ["quant_model_description.json"],
      });
  }
  const firstAttn = spec.layers[0]!.attention;
  const fullAttn = spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention ?? firstAttn;
  const moe = getMoeInfo(spec);

  if (spec.engram?.enabled) {
    const layout = conditionalMemory({
      spec,
      card,
      tp: tpSize,
      pp: ppSize,
      dp: dpSize,
      pcp: pcpSize,
      localDp: params.localDp,
      cpuOffload: engramCpuOffload,
      share: spec.engram.dpSharedMemory || engramDpSharedMemoryDerived,
      tables: params.tablePrecisions,
    });
    if (layout?.issues.length)
      blockers.push({
        id: "calc-conditional-table-layout",
        severity: "error",
        title: "条件嵌入表的精度或分片不兼容",
        message: layout.issues.join("。"),
        remediation: "核对词表分片的量化描述和 TP、DP 配置。",
        sources: [
          spec.engram.kind === "ple"
            ? "vllm-ascend@4fdaeb39:vllm_ascend/models/qwen4_exp/ple_quant.py#L96-L116"
            : "vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/engram/embedding.py#L150-L192",
        ],
      });
  }
  if (invalidPlanInputReason) {
    blockers.push({
      id: "calc-invalid-plan-input",
      severity: "error",
      title: "部署计划输入参数超出合法有限数值范围",
      message: `${invalidPlanInputReason}，vLLM 参数校验会直接拒绝启动。`,
      remediation: "请将 gpuMemoryUtilization 设为 (0, 1] 有限浮点数，并将长度与批大小设为正整数。",
      sources: [`vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/cache.py#L103-L126`],
    });
  }
  const specCfgToValidate = speculativeConfig ?? rawSpeculativeConfig;
  if (specCfgToValidate !== undefined) {
    const serializedSpecBytes = JSON.stringify(specCfgToValidate).length;
    const specConfigErr =
      serializedSpecBytes > 2048
        ? `ValueError: --speculative-config 合并后的 JSON 长度 ${serializedSpecBytes} 字节超出上限 2048 字节，无法无损透传至 CLI 与分享链接。`
        : validateSpeculativeConfigSemantics(specCfgToValidate, {
            targetTpSize: tpSize,
            version,
            draftVocabSize: spec.vocab,
          });
    if (specConfigErr) {
      blockers.push({
        id: "calc-invalid-speculative-config",
        severity: "error",
        title: "投机解码配置 --speculative-config 参数越界或矛盾",
        message: specConfigErr,
        remediation:
          "确保 method 区分大小写合法、num_speculative_tokens >= 1，且 prompt_lookup_min/max >= 1 且 min <= max。",
        sources: [`vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/speculative.py#L1102-L1205`],
      });
    } else if (rawSpeculativeConfig !== undefined && !speculativeConfig) {
      blockers.push({
        id: "calc-invalid-speculative-config",
        severity: "error",
        title: "投机解码配置 --speculative-config 结构非法或为空",
        message: "--speculative-config 须为非空合法 JSON 键值对象且包含有效投机参数。",
        remediation: "提供包含有效 method 与 num_speculative_tokens 的非空 JSON 对象。",
        sources: [`vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/speculative.py#L1102-L1205`],
      });
    }
  }
  if (specCfgToValidate !== undefined || numSpecTokens > 0) {
    const effectiveSpecMethod =
      speculativeMethod ?? (numSpecTokens > 0 ? (spec.numMtpLayers > 0 ? "mtp" : "ngram") : undefined);
    const mrv2SpecErr = checkMrv2SpeculativeSupport({
      version,
      useV2ModelRunner,
      effectiveMethod: effectiveSpecMethod,
      rawMethod: rawSpeculativeMethod,
    });
    if (mrv2SpecErr) {
      const mrv2Anchor =
        version === "v0.30.0"
          ? `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/worker/v2/spec_decode/__init__.py#L25-L78`
          : `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/worker/v2/spec_decode/__init__.py#L25-L84`;
      blockers.push({
        id: "calc-mrv2-spec-method-unsupported",
        severity: "error",
        title: `Model Runner V2 在 ${version} 基线下暂不支持投机解码方法 ${mrv2SpecErr.methodLabel}`,
        message: `vllm_ascend/worker/v2/spec_decode/__init__.py 在启用 MRV2 时对 method=${mrv2SpecErr.methodLabel} 直接抛出 NotImplementedError。`,
        remediation:
          version === "v0.30.0"
            ? "在 v0.30.0 下关闭 VLLM_USE_V2_MODEL_RUNNER=1（回退 MRV1），或改用 mtp / eagle / eagle3 / dspark / dflash / extract_hidden_states，或升级至 main 基线。"
            : "改用 MRV2 已支持的 mtp / eagle / eagle3 / ngram / ngram_gpu / draft_model / dspark / dflash / extract_hidden_states。",
        sources: [mrv2Anchor, "wiki:model-runner-v2"],
      });
    }
  }
  if (firstAttn.v4 && ![32, 64, 128].includes(effectiveBlockSize)) {
    blockers.push({
      id: "calc-v4-block-size",
      severity: "error",
      title: "DeepSeek V4 块大小无对应的昇腾缓存布局",
      message: `当前 block_size=${effectiveBlockSize}，已核对的滑窗和压缩状态页仅覆盖 32、64、128。`,
      remediation: "将 block_size 设为 128 或移除显式设置。",
      sources: ["vllm-ascend@4fdaeb39:vllm_ascend/models/layer/attention/layer.py#L33-L65"],
    });
  }
  if (firstAttn.v4 && dcpSize > 1) {
    blockers.push({
      id: "calc-v4-window-dcp",
      severity: "error",
      title: "DeepSeek V4 滑窗缓存要求 DCP=1",
      message: "滑窗准入计算不支持跨 DCP 分片。",
      remediation: "将 decode_context_parallel_size 设为 1。",
      sources: ["vllm@ced6857a:vllm/v1/kv_cache_interface.py#L816-L840"],
    });
  }
  if (fullAttn.qsa) {
    const legacyPle = version === "v0.30.0" || version === "v0.32.0rc";
    const core =
      version === "v0.30.0"
        ? VERIFIED_COMMITS.vllmV030
        : version === "v0.32.0rc"
          ? VERIFIED_COMMITS.vllmV032
          : VERIFIED_COMMITS.vllmV034;
    const configSource = `vllm@${core}:vllm/model_executor/models/config.py:Qwen4ExpForConditionalGenerationConfig`;
    const layoutSource = "vllm-ascend@4fdaeb39:vllm_ascend/models/qwen4_exp/cache_config.py#L234-L319";
    if (legacyPle && ppSize > 1)
      blockers.push({
        id: "calc-ple-pp",
        severity: "error",
        title: `${version} 的 PLE 查表要求 PP=1`,
        message: "流水线后续阶段无法获得 PLE 所需的原始输入 token ID。",
        remediation: "将 pipeline_parallel_size 设为 1。",
        sources: [configSource],
      });
    if (ppSize > 1 && !legacyPle) {
      const missing = getContiguousPpStages(spec, ppSize).find(
        (stage) =>
          !stage.layers.some((l) => l.attention.linearVariant === "gdn") ||
          (!stage.layers.some((l) => l.attention.qsa) &&
            !(
              stage.stageIndex === stage.stageCount - 1 &&
              numSpecTokens > 0 &&
              spec.numMtpLayers > 0 &&
              isExplicitMtpMethod(speculativeMethod)
            )),
      );
      if (missing)
        blockers.push({
          id: "calc-qsa-pp-layout",
          severity: "error",
          title: "流水段超出已验证的 QSA 布局",
          message: `第 ${missing.stageIndex + 1} 段不能同时提供 QSA 和 GDN 状态，当前无法核实该段的物理页。`,
          remediation: "减少流水段数量，让每段至少包含一层 QSA 和一层 GDN。",
          sources: ["vllm-ascend@4fdaeb39:vllm_ascend/models/qwen4_exp/cache_config.py#L203-L214"],
        });
    }
    const method = speculativeMethod ?? (spec.numMtpLayers ? "mtp" : "ngram");
    if (numSpecTokens > 0 && !["mtp", "ngram", "ngram_gpu"].includes(method))
      blockers.push({
        id: "calc-qsa-spec",
        severity: "error",
        title: "QSA 不支持所选投机方法",
        message: `当前方法为 ${method}。`,
        remediation: "使用原生 MTP、ngram 或 ngram_gpu。",
        sources: [configSource],
      });
    if (pcpSize > 1 || dcpSize > 1 || kvCacheDtype !== "auto")
      blockers.push({
        id: "calc-qsa-pool-domain",
        severity: "error",
        title: "超出当前可核算的 QSA 缓存布局",
        message: "本计算器只验证了未切分上下文的 BF16 主缓存，当前结果不能用作部署依据。",
        remediation: "使用 PCP=1、DCP=1 和自动缓存类型，或另行核实此版本的物理页布局。",
        sources: [layoutSource],
      });
    const ring = qsaRing(fullAttn.qsa, numSpecTokens);
    if (effectiveBlockSize % ring.tokens)
      blockers.push({
        id: "calc-qsa-ring",
        severity: "error",
        title: "QSA 环形缓存长度无法整除逻辑块",
        message: `逻辑块为 ${effectiveBlockSize}，投机窗口需要 ${ring.tokens} 个 token 的环形缓存。`,
        remediation: "减少投机长度，或选取满足环长与 128 对齐的逻辑块。",
        sources: [`vllm@${core}:vllm/models/qwen4_exp/common/${legacyPle ? "qsa_cache" : "qsa_indexer"}.py`],
      });
    if (userSpecifiedBlockSize && effectiveBlockSize !== requestedBlockSize)
      silentRewrites.push({
        id: "calc-qsa-block-size",
        title: "按 GDN 状态页对齐 QSA 逻辑块",
        param: "block_size",
        fromValue: String(requestedBlockSize),
        toValue: String(effectiveBlockSize),
        message: `本次每个逻辑块按 ${effectiveBlockSize} 个 token 估算，底层以 128 个 token 为一页。`,
        sources: [layoutSource, "vllm@ced6857a:vllm/platforms/interface.py"],
      });
  }
  if (
    userSpecifiedBlockSize &&
    effectiveBlockSize > requestedBlockSize &&
    !fullAttn.qsa &&
    spec.layers.some((l) => l.attention.linearVariant === "gdn")
  ) {
    silentRewrites.push({
      id: "calc-gdn-block-size",
      title: "按 GDN 状态页对齐全注意力逻辑块",
      param: "block_size",
      fromValue: String(requestedBlockSize),
      toValue: String(effectiveBlockSize),
      message: `按单层状态页宽度将逻辑块对齐至 ${effectiveBlockSize} 个 token，底层内核页为 128 个 token。`,
      sources: [
        "vllm@ced6857a:vllm/platforms/interface.py#L881-L937",
        "vllm-ascend@4fdaeb39:vllm_ascend/attention/attention_v1.py#L141-L142",
      ],
    });
  }
  if (ppSize > 1) {
    const cut = getContiguousPpStages(spec, ppSize)
      .map((s) => s.layers[0])
      .find((l) => l?.attention.reusedIndexFrom !== undefined);
    if (cut)
      blockers.push({
        id: "calc-index-cache-pp",
        severity: "error",
        title: "分段起点依赖前一段的索引结果",
        message: `L${cut.index} 需要 L${cut.attention.reusedIndexFrom} 筛选的位置。本布局无法保证跨流水段传递这份索引。`,
        remediation: "使用 PP=1 或让每一段从独立索引层开始。",
        sources: ["vllm@ced6857a:vllm/model_executor/models/deepseek_v2.py#L1136-L1187"],
      });
  }
  if (
    userSpecifiedBlockSize &&
    effectiveBlockSize > requestedBlockSize &&
    (isGlmKpoolHybridSpec(spec) || spec.layers[0]?.attentionResidual)
  ) {
    silentRewrites.push({
      id: spec.layers[0]?.attentionResidual
        ? "calc-kimi-hybrid-block-size-rewrite"
        : "calc-glm-hybrid-block-size-rewrite",
      title: "混合 MLA + KDA 模型自动上调 block_size 以容纳单请求线性状态页",
      param: "block_size",
      fromValue: String(requestedBlockSize),
      toValue: String(effectiveBlockSize),
      message: `vLLM _align_hybrid_block_size 要求单逻辑块的注意力页容量不小于单请求 KDA 状态页，已将 block_size 从 ${requestedBlockSize} 上调至 ${effectiveBlockSize}。`,
      sources: spec.layers[0]?.attentionResidual
        ? ["vllm@v0.34.0:vllm/platforms/interface.py#L1080-L1141"]
        : [`vllm@${VERIFIED_COMMITS.vllmV030}:vllm/platforms/interface.py#L920-L944`],
    });
  }
  if (spec.startupConfigErrors && spec.startupConfigErrors.length > 0) {
    for (const err of spec.startupConfigErrors) {
      blockers.push({
        id: err.id,
        severity: "error",
        title: err.title,
        message: err.message,
        remediation: err.remediation,
        sources: [err.source],
      });
    }
  }
  if (maxNumBatchedTokens !== undefined && maxNumSeqs !== undefined && maxNumBatchedTokens < maxNumSeqs) {
    blockers.push({
      id: "calc-batched-tokens-lt-max-seqs",
      severity: "error",
      title: "max_num_batched_tokens 小于 max_num_seqs 触发 SchedulerConfig 报错",
      message: `当前 max_num_batched_tokens=${maxNumBatchedTokens} < max_num_seqs=${maxNumSeqs}，vLLM SchedulerConfig 要求每步至少可为所有并发序列调度 1 个 token。`,
      remediation: `将 max_num_batched_tokens 调高至 >= ${maxNumSeqs}，或将 max_num_seqs 调低至 <= ${maxNumBatchedTokens}。`,
      sources: [`vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/scheduler.py#L309-L314`],
    });
  }
  const specExt = spec as ModelSpec & {
    derivedMaxPosition?: number | undefined;
    modelMaxLength?: number | undefined;
  };
  const effectiveMaxPosBound =
    specExt.derivedMaxPosition !== undefined
      ? Math.max(specExt.derivedMaxPosition, specExt.modelMaxLength ?? 0)
      : !spec.hasRopeScaling
        ? Math.max(spec.maxPosition, specExt.modelMaxLength ?? 0)
        : undefined;
  if (
    !isAutoMaxModelLen &&
    maxModelLen !== undefined &&
    !allowLongMaxModelLen &&
    effectiveMaxPosBound !== undefined &&
    effectiveMaxPosBound > 0 &&
    maxModelLen > effectiveMaxPosBound
  ) {
    blockers.push({
      id: "calc-max-model-len-exceeds-pos-embeddings",
      severity: "error",
      title: "目标上下文长度超过模型派生位置编码上限",
      message: `当前 max_model_len=${maxModelLen} 超过模型有效位置编码上限 derived_max_model_len=${effectiveMaxPosBound}（max_position_embeddings=${spec.maxPosition}${spec.hasRopeScaling ? "，含 rope_scaling 派生上限" : ""}），vLLM _get_and_verify_max_len 校验会直接抛 ValueError。`,
      remediation: `将 max_model_len 调回 <= ${effectiveMaxPosBound}，或在确认风险后显式设置 VLLM_ALLOW_LONG_MAX_MODEL_LEN=1。`,
      sources: [`vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/model.py#L2446-L2542`],
    });
  }
  const indivisibleDenseLayer = spec.layers.find(
    (l) => l.mlp.kind === "dense" && l.mlp.intermediate % tpSize !== 0,
  );
  if (indivisibleDenseLayer && indivisibleDenseLayer.mlp.kind === "dense") {
    blockers.push({
      id: "calc-tp-intermediate-indivisible",
      severity: "error",
      title: "稠密 FFN intermediate_size 不能被 TP 整除",
      message: `intermediate_size=${indivisibleDenseLayer.mlp.intermediate} 无法被 TP=${tpSize} 整除，ColumnParallelLinear / MergedColumnParallelLinear 初始化即报错。`,
      remediation: "选择能整除 intermediate_size 的 TP 并行度。",
      sources: ["wiki:tensor-parallel"],
    });
  }
  const kpoolAttn = spec.layers.find((l) => l.attention.indexKpool !== undefined)?.attention;
  const isGlmNextModel = (spec.modelType ?? "").toLowerCase().startsWith("glm5_next");
  const kdaShards = linearShards(spec, version, tpSize, pcpSize);
  const kimiKda =
    spec.layers[0]?.attentionResidual &&
    spec.layers.find((l) => l.attention.kind === "linear_kda")?.attention;
  if (kimiKda && kimiKda.numHeads % kdaShards !== 0)
    blockers.push({
      id: "calc-kimi-kda-heads",
      severity: "error",
      title: "KDA 头数无法均分",
      message: `KDA 的 ${kimiKda.numHeads} 个头无法均分到 ${kdaShards} 个并行分片。`,
      remediation: "调整 TP 和 PCP，使头数可以均分。",
      sources: ["vllm-ascend@4fdaeb39:vllm_ascend/ops/head_parallel.py#L14-L30"],
    });
  if (isGlmNextModel) {
    const glmKdaAttn = spec.layers.find((l) => l.attention.kind === "linear_kda")?.attention;
    if (glmKdaAttn) {
      const kdaSrc = `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/glm5next/kda.py#L148-L162`;
      const kdaHeads = glmKdaAttn.linearNumKeyHeads ?? glmKdaAttn.numHeads;
      if (kdaHeads % kdaShards !== 0) {
        blockers.push({
          id: "calc-glm-kda-heads-tp-indivisible",
          severity: "error",
          title: "GLM-5.3 KDA linear_num_heads 无法均分",
          message: `Glm5NextLinearAttention 断言失败：linear_num_heads=${kdaHeads} 无法均分到 ${kdaShards} 个并行分片。`,
          remediation: "调整 TP 和 PCP，使 KDA 头数可以均分。",
          sources: [kdaSrc],
        });
      }
      if (
        weightPrecision === "fp16" ||
        activationDtype === "float16" ||
        (activationDtype !== "bfloat16" && spec.dtype !== "bfloat16") ||
        card.family === "310P"
      ) {
        blockers.push({
          id: "calc-glm-kda-requires-bf16",
          severity: "error",
          title: "GLM-5.3 AscendC KDA 算子要求 BF16 激活",
          message:
            "Glm5NextLinearAttention 校验：GLM AscendC KDA 要求 model_config.dtype=bfloat16 且 head_dim=128，不支持 FP16 激活。",
          remediation: "切换到支持 BF16 的 A2/A3/A5 卡型并保持 BF16 或 W8A8/FP8（BF16 激活）方案。",
          sources: [kdaSrc],
        });
      }
      if (numSpecTokens > 7) {
        blockers.push({
          id: "calc-glm-kda-spec-tokens-limit",
          severity: "error",
          title: "GLM-5.3 AscendC KDA 投机步数上限为 7",
          message: `Glm5NextLinearAttention 校验：num_speculative_tokens=${numSpecTokens} 超过上限 7（num_spec + 1 <= 8）。`,
          remediation: "将 num_speculative_tokens 调低至 <= 7。",
          sources: [kdaSrc],
        });
      }
      if (numSpecTokens > 0 && (glmKdaAttn.linearConvKernelDim ?? 4) !== 4) {
        blockers.push({
          id: "calc-glm-kda-mtp-conv4",
          severity: "error",
          title: "GLM-5.3 KDA 开启 MTP 投机解码时要求卷积核宽度为 4",
          message: `Glm5NextLinearAttention 校验：开启投机解码（num_spec=${numSpecTokens}）时要求 linear_conv_kernel_dim=4，当前为 ${glmKdaAttn.linearConvKernelDim ?? 4}。`,
          remediation: "将 linear_conv_kernel_dim 恢复为 4，或关闭投机解码。",
          sources: [kdaSrc],
        });
      }
    }
  }
  const hasKpoolCompressBlocker = Boolean(
    spec.startupConfigErrors?.some((e) => e.id === "calc-glm-kpool-compress-required"),
  );
  if (
    isGlmNextModel &&
    hasCsa2 &&
    !hasKpoolCompressBlocker &&
    (kpoolAttn?.indexKpool === undefined || kpoolAttn.indexKpool <= 1)
  ) {
    blockers.push({
      id: "calc-glm-kpool-invalid-ratio",
      severity: "error",
      title: "GLM-Next 索引压缩比 index_kpool 必须大于 1",
      message: `当前 index_kpool=${kpoolAttn?.indexKpool ?? "未设置"}，GLM-Next 索引缓存初始化要求 compress_ratio > 1，否则直接抛 ValueError。`,
      remediation: "将 index_kpool 设为大于 1 且能整除 block_size 与 index_topk 的整数（如 4）。",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/glm5next/kv_cache.py#L86-L91`,
      ],
    });
  } else if (kpoolAttn?.indexKpool !== undefined && kpoolAttn.indexKpool > 1) {
    const kpool = kpoolAttn.indexKpool;
    if (requestedBlockSize % kpool !== 0 || effectiveBlockSize % kpool !== 0) {
      const failingBlockSize = requestedBlockSize % kpool !== 0 ? requestedBlockSize : effectiveBlockSize;
      blockers.push({
        id: "calc-glm-kpool-block-size-indivisible",
        severity: "error",
        title: "block_size 不能被 index_kpool 整除触发 GLM-Next ValueError",
        message: `当前 block_size=${failingBlockSize}（初始=${requestedBlockSize}，混合对齐后=${effectiveBlockSize}）无法被 index_kpool=${kpool} 整除，vllm_ascend/models/glm5next/kv_cache.py 启动即抛出 ValueError。`,
        remediation:
          "调整 index_kpool（如 2 / 4 / 8）或显式指定 block_size，使模型初始化与混合对齐后的 block_size 均能被 index_kpool 整除。",
        sources: [
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/glm5next/kv_cache.py#L86-L91`,
        ],
      });
    }
    if (kpoolAttn.sparseTopK !== undefined && kpoolAttn.sparseTopK % kpool !== 0) {
      blockers.push({
        id: "calc-glm-kpool-topk-indivisible",
        severity: "error",
        title: "index_topk 不能被 index_kpool 整除触发稀疏索引器 ValueError",
        message: `当前 index_topk=${kpoolAttn.sparseTopK} 无法被 index_kpool=${kpool} 整除，sparse_attn_indexer_kpool 初始化直接报错。`,
        remediation: `调整 index_topk 使其为 index_kpool=${kpool} 的正整数倍。`,
        sources: [
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/glm5next/sparse_attn_indexer_kpool.py#L88-L90`,
        ],
      });
    }
  }
  const cedSourceLayers = spec.layers.filter((l) => l.attention.isKvSource === true);
  if (cedSourceLayers.length > 0) {
    const badRatioLayer = cedSourceLayers.find(
      (l) => effectiveBlockSize % Math.max(1, l.attention.kvCompressRatio ?? 1) !== 0,
    );
    if (badRatioLayer) {
      const badR = Math.max(1, badRatioLayer.attention.kvCompressRatio ?? 1);
      blockers.push({
        id: "calc-ced-block-size-indivisible",
        severity: "error",
        title: "block_size 不能被 CED kvCompressRatio 整除",
        message: `当前 block_size=${effectiveBlockSize} 无法被层 #${badRatioLayer.index} 的 compress_ratio=${badR} 整除，CED storage_block_size 对齐失败。`,
        remediation: `将 block_size 设为 ${badR}（A5 需同时为 8）的整数倍（如 128）。`,
        sources: [
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/deepseek_v41/cache_config.py#L65-L116`,
        ],
      });
    }
    if (card.family === "A5") {
      if (effectiveBlockSize % 8 !== 0) {
        blockers.push({
          id: "calc-ced-a5-folded-block-size",
          severity: "error",
          title: "Ascend 950 (A5) CED 折叠索引页要求 block_size 为 8 的倍数",
          message: `当前 block_size=${effectiveBlockSize} 不是 8 的倍数，make_folded_index_cache_spec 会抛 ValueError: A5 folded index page must contain full 8-token groups。`,
          remediation: "将 block_size 设为 8 的整数倍（推荐 128）。",
          sources: [
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/deepseek_v41/cache_config.py#L106-L116`,
          ],
        });
      }
      const sampleCed = cedSourceLayers[0]!.attention;
      const cedHeadDim = sampleCed.kvHeadDim ?? sampleCed.kvLoraRank ?? 512;
      const cedIdxDim = sampleCed.indexHeadDim ?? 128;
      if (cedHeadDim !== 512 || cedIdxDim !== 128) {
        blockers.push({
          id: "calc-ced-a5-packed-head-dim",
          severity: "error",
          title: "Ascend 950 (A5) CED 打包缓存仅支持固定维度 (512 / 128)",
          message: `当前 CED 主 KV 维度=${cedHeadDim}、索引维度=${cedIdxDim}；A5 硬件打包缓存要求 MLA_HEAD_DIM=512 且 INDEX_HEAD_DIM=128，否则抛 ValueError。`,
          remediation: "在 A5 上保持标准 512/128 维度，或切换到 A2/A3 通用缓存布局。",
          sources: [
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/deepseek_v41/cache_config.py#L64-L90`,
          ],
        });
      }
    }
  }

  // 1. 310P BF16 blocker & v0.34.0 / main MRV1-removed blocker
  if (isV034OrMain(version) && userSpecifiedUseV2ModelRunner && !useV2ModelRunner) {
    blockers.push({
      id: "calc-main-mrv1-removed",
      severity: "error",
      title: `${version} 基线已移除 Model Runner V1（禁止显式设 VLLM_USE_V2_MODEL_RUNNER=0）`,
      message: `vllm-ascend@${version} 已物理移除 Model Runner V1，显式传入 VLLM_USE_V2_MODEL_RUNNER=0 无法回退 MRV1（在旧过渡提交上直接抛 ValueError，在 v0.34.0 / main 中 worker.py 无条件构造 MRV2 且 vllm/envs.py 已删除该环境变量）。`,
      remediation: "移除 VLLM_USE_V2_MODEL_RUNNER=0（默认运行 MRV2），或切换回 v0.30.0 / v0.32.0rc 基线。",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/mrv2_utils.py#L28-L82`,
        "wiki:model-runner-v2",
      ],
    });
  }
  if (card.family === "310P" && weightPrecision === "bf16") {
    blockers.push({
      id: "calc-310p-no-bf16",
      severity: "error",
      title: "Atlas 300I DUO (310P) 不支持 BF16",
      message: "310P 硬件仅支持 FP16 / ModelSlim INT8（如 W8A8SC），不能运行 BF16 权重。",
      remediation: "改选 fp16 或 w8a8sc_310p，并在 vllm serve 中显式传入 --dtype float16。",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/device/hardware_profile.py#L310-L332`,
        "wiki:hardware-devices",
      ],
    });
  }

  if (
    weightPrecision === "w4a8" &&
    (params.quantPrecisionMap?.groupSize ?? 0) > 0 &&
    (card.family === "A2" || card.family === "A3")
  ) {
    blockers.push({
      id: "calc-w4a8-group-size",
      severity: "error",
      title: "W4A8 权重采用了分组量化",
      message: `量化描述声明 group_size=${params.quantPrecisionMap?.groupSize}，当前版本的昇腾 INT4 路径要求按通道量化。`,
      remediation: "选择按通道的 W4A8 权重并核对量化描述。仅修改 group_size 字段不会转换权重。",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/quantization/methods/w4a8/w4a8.py#L122-L131`,
        "vllm-ascend@4fdaeb39:vllm_ascend/quantization/methods/w4a8/w4a8.py#L127-L138",
      ],
    });
  }
  // 2. Domain 3 quantization rules (FP8 block & MXFP8 KV block_size)
  const d3Matches = evaluateDomain3Rules(
    {
      hardwareFamily: card.family,
      ...(weightPrecision === "fp8_block"
        ? {
            quantMethod: "fp8",
            hasWeightBlockSize: true,
            activationScheme: "dynamic",
          }
        : {}),
      modelDtype: card.family === "310P" ? "float16" : "bfloat16",
      inFeatures: spec.hidden,
      ...(kvCacheDtype === "mxfp8" ? { cacheDtype: "mxfp8" } : {}),
      blockSize: requestedBlockSize,
      userSpecifiedBlockSize,
    },
    version,
  );
  for (const m of d3Matches) {
    if (m.judgment === "error") {
      const finding: DeployPlanFinding = {
        id: m.ruleId,
        severity: "error",
        title: m.title,
        message: m.message,
        sources: m.sources,
      };
      if (m.remediation !== undefined) finding.remediation = m.remediation;
      blockers.push(finding);
    } else if (m.judgment === "silent-rewrite") {
      silentRewrites.push({
        id: m.ruleId,
        title: m.title,
        param: m.ruleId.includes("block-size") ? "block_size" : "weight_format",
        fromValue: m.ruleId.includes("block-size") ? String(requestedBlockSize) : weightPrecision,
        toValue: m.ruleId.includes("block-size")
          ? String(effectiveBlockSize)
          : String(m.effectiveMutation?.resolvedWeightFormat ?? "bfloat16"),
        message: m.message,
        sources: m.sources,
      });
    } else if (m.judgment === "warn") {
      warnings.push({
        id: m.ruleId,
        severity: "warn",
        title: m.title,
        message: m.message,
        sources: m.sources,
      });
    }
  }

  if (kvCacheDtype === "int8") {
    const invalid = spec.layers.find(
      ({ attention: a }) => packedScaleBytes(a, 1) > 0 && a.kvLoraRank! % QSFA_TILE !== 0,
    );
    if (invalid)
      blockers.push({
        id: "calc-sparse-c8-tile",
        severity: "error",
        title: "稀疏 C8 不支持当前潜向量宽度",
        message: `第 ${invalid.index} 层的 kv_lora_rank=${invalid.attention.kvLoraRank}，无法按 ${QSFA_TILE} 元素分组。显存数值仅用于诊断。`,
        remediation: "将 KV 精度切换为 auto。",
        sources: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/attention/utils.py#L275-L286`],
      });
  }
  // 3. GQA + INT8 (C8) checkpoint requirement
  const hasModelSlimWeights =
    weightPrecision === "w8a8" ||
    weightPrecision === "w8a8_dynamic" ||
    weightPrecision === "w4a8" ||
    weightPrecision === "w8a8sc_310p";
  if (kvCacheDtype === "int8" && !hasModelSlimWeights && !hasMla) {
    blockers.push({
      id: "calc-gqa-c8-requires-quant-weights",
      severity: "error",
      title: "GQA/MHA INT8 (C8) KV Cache 需要 ModelSlim 量化权重包",
      message:
        "attention_v1.py 校验：标准 GQA/MHA 开启 --kv-cache-dtype int8 必须配合包含 C8 scale 的 ModelSlim 量化权重（w8a8 / w8a8_dynamic / w4a8 / w8a8sc_310p），不能直接用于纯 BF16/FP16 权重。",
      remediation: "将权重精度切换为 ModelSlim 量化方案（含 C8 描述文件），或将 KV 精度保持 auto。",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/attention/attention_v1.py#L570-L587`,
      ],
    });
  }
  if (kvCacheDtype === "int8" && effectiveBlockSize % 32 !== 0) {
    warnings.push({
      id: "calc-c8-block-size-32",
      severity: "warn",
      title: "C8 INT8 KV Cache 要求 block_size 为 32 的倍数",
      message: `当前 block_size=${effectiveBlockSize} 不是 32 的倍数，C8 分页 Decode 核函数要求 32 对齐。`,
      remediation: "将 block_size 设为 128（昇腾默认）或 32 的整数倍。",
      sources: ["wiki:kv-cache-quantization"],
    });
  }

  // 4. MXFP8 KV hardware & MLA/DSA attention check
  if (kvCacheDtype === "mxfp8" && card.family !== "A5") {
    blockers.push({
      id: "calc-mxfp8-kv-requires-a5",
      severity: "error",
      title: "MXFP8 (C8_MXFP) KV Cache 仅支持 Ascend 950 (A5)",
      message: `当前卡型 ${card.shortName} (${card.family}) 不支持硬件原生 MXFP8 KV Cache。`,
      remediation: "切换到 Ascend 950DT，或在 A2/A3 上改用 auto / int8 (C8)。",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/quantization/methods/kv_cache/mxfp_c8.py#L51-L103`,
      ],
    });
  }
  if (kvCacheDtype === "mxfp8" && hasMla) {
    if (hasCsa2) {
      blockers.push({
        id: "calc-mxfp8-kv-unsupported-dsa",
        severity: "error",
        title: "DSA / CSA2 稀疏 MLA 不支持 MXFP8 KV Cache",
        message:
          "vllm-ascend 的 C8-MXFP (33/32 B/elem) 仅限非 MLA 全注意力 (FullAttentionSpec)；DSA 后端的 supported_kv_cache_dtypes 明确排除 mxfp8，因此本账本不按 33/32 B 计价（仍按模型 dtype 2 B/elem 估算）。",
        remediation: "将 KV 精度切换为 auto / bfloat16，或按 DSA 硬件能力选用 fp8 (A5) / int8 (A3)。",
        sources: [
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/worker/model_runner_v1.py#L4699-L4700`,
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/attention/dsa_v1.py#L252-L282`,
          "wiki:kv-cache-quantization",
        ],
      });
    } else {
      silentRewrites.push({
        id: "calc-mxfp8-kv-mla-fallback",
        title: "MXFP8 (C8_MXFP) 仅适用非 MLA 全注意力，MLA 潜向量 KV 回退模型 dtype",
        param: "kv_cache_dtype",
        fromValue: "mxfp8",
        toValue: `${card.family === "310P" ? "float16" : "bfloat16"} (2 B/elem)`,
        message:
          "model_runner_v1.py 仅对 FullAttentionSpec 启用 C8-MXFP (33/32 B/elem)，MLA 潜向量不满足该分支，mla_v1.py 会回退到 model_config.dtype (2 B/elem)；本账本已按 2 B/elem 计价。",
        sources: [
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/worker/model_runner_v1.py#L4699-L4700`,
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/attention/mla_v1.py#L1044-L1049`,
          "wiki:kv-cache-quantization",
          "wiki:mla",
        ],
      });
    }
  }

  // 5. TP / PP / CP (PCP+DCP) topology legality & Wave 4 MLA/CSA2/KDA/Engram architecture checks
  const outputGroups = (firstAttn.v4 ?? firstAttn.v41)?.groups;
  if (outputGroups !== undefined && outputGroups % tpSize !== 0) {
    blockers.push({
      id: firstAttn.v4 ? "calc-v4-output-groups" : "calc-v41-output-groups",
      severity: "error",
      title: "分组输出投影无法按当前 TP 切分",
      message: `o_groups=${outputGroups} 无法被 TP=${tpSize} 整除。每个 Rank 需要完整的输出投影组。`,
      remediation: "选择能整除 o_groups 的 TP，并复核 DP 和专家并行规模。",
      sources: [
        firstAttn.v4
          ? "vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v4/model.py"
          : "vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/model.py#L434-L495",
      ],
    });
  }
  if (ppSize > spec.numLayers) {
    blockers.push({
      id: "calc-pp-exceeds-layers",
      severity: "error",
      title: "流水线并行 PP 段数超过模型总层数",
      message: `PP=${ppSize} 超过模型总层数 num_hidden_layers=${spec.numLayers}，会产生无层驻留的空流水段，vLLM get_pp_indices 要求每个 PP 段至少分配 1 层。`,
      remediation: `将 PP 调小至 <= ${spec.numLayers}。`,
      sources: ["wiki:pipeline-parallel"],
    });
  }
  const badQHeadCount =
    firstAttn.numHeads % tpSize !== 0
      ? firstAttn.numHeads
      : fullAttn.kind !== "linear_kda" && fullAttn.numHeads % tpSize !== 0
        ? fullAttn.numHeads
        : isGlmNextModel && spec.numAttentionHeads !== undefined && spec.numAttentionHeads % tpSize !== 0
          ? spec.numAttentionHeads
          : undefined;
  if (badQHeadCount !== undefined) {
    blockers.push({
      id: "calc-tp-q-heads-indivisible",
      severity: "error",
      title: "Q 头数不能被 TP 整除",
      message: `num_attention_heads=${badQHeadCount} 无法被 TP=${tpSize} 整除，模型或 ColumnParallelLinear 切分断言报错。`,
      remediation: "选择能整除 num_attention_heads 的 TP 大小（如 1/2/4/8）。",
      sources: isGlmNextModel
        ? [
            `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/models/glm5next/model.py#L625-L626`,
            "wiki:tensor-parallel",
          ]
        : ["wiki:tensor-parallel"],
    });
  }
  if (!hasMla && fullAttn.kind !== "linear_kda") {
    const kvHeadValid =
      fullAttn.numKvHeads >= tpSize ? fullAttn.numKvHeads % tpSize === 0 : tpSize % fullAttn.numKvHeads === 0;
    if (!kvHeadValid) {
      blockers.push({
        id: "calc-tp-kv-heads-indivisible",
        severity: "error",
        title: "KV 头数与 TP 无法对齐",
        message: `num_key_value_heads=${fullAttn.numKvHeads} 与 TP=${tpSize} 既不整除也不能按整数倍复制。`,
        remediation: "调整 TP 使其整除 KV 头数或为 KV 头数的整数倍。",
        sources: ["wiki:tensor-parallel"],
      });
    }
  }

  // Shared Domain 4 CP / DCP / PCP topology legality rules (d4-pcp-requires-mrv2, d4-pcp-dcp-sizing & d4-pcp-full-cudagraph-unsupported)
  const cpMatches = evaluateCpTopologyRules(
    {
      hardwareFamily: card.family,
      tpSize,
      pcpSize,
      dcpSize,
      useV2ModelRunner,
      cudagraphMode,
      useMla: hasMla,
      sfaDcpReplicatedIndexer: hasCsa2 && hasMla && dcpSize > 1,
      ...(fullAttn.kind !== "linear_kda"
        ? {
            numAttentionHeads: fullAttn.numHeads,
            numKvHeads: fullAttn.numKvHeads,
          }
        : {}),
    },
    version,
  );
  for (const m of cpMatches) {
    if (m.judgment === "error") {
      const finding: DeployPlanFinding = {
        id: m.ruleId,
        severity: "error",
        title: m.title,
        message: m.message,
        sources: m.sources,
      };
      if (m.remediation !== undefined) finding.remediation = m.remediation;
      blockers.push(finding);
    } else if (m.judgment === "warn") {
      warnings.push({
        id: m.ruleId,
        severity: "warn",
        title: m.title,
        message: m.message,
        sources: m.sources,
      });
    }
  }

  if (hasMla && tpSize > 1 && dcpSize === 1) {
    const mlaLayer = spec.layers.find((l) => l.attention.kvLoraRank !== undefined)?.attention ?? firstAttn;
    const kvLora = mlaLayer.kvLoraRank ?? 512;
    const qkRope = mlaLayer.qkRopeHeadDim ?? 64;
    warnings.push({
      id: "calc-mla-tp-kv-replicated",
      severity: "warn",
      title: `MLA 潜向量 KV 在 TP=${tpSize} 下全量复制（TP 无法切分单潜向量头）`,
      message:
        `MLA 将 KV 压缩为单一共享潜向量头（num_kv_heads_effective=1，每层每 token 占 (${kvLora}+${qkRope}) 维），` +
        `因此 TP=${tpSize} 不能分摊潜向量 KV 显存，每张 TP 卡均保存 1 份完整潜向量副本；如需沿序列轴切分请启用 DCP>1（--decode-context-parallel-size）。`,
      remediation: "超长上下文场景可启用 DCP=2/4 沿序列轴切分潜向量 KV，或配合 DP+EP 扩展并发。",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/attention/mla_v1.py#L126-L154`,
        "wiki:mla",
      ],
    });
  }
  if (hasCsa2 && card.family === "310P") {
    warnings.push({
      id: "calc-csa2-310p-caution",
      severity: "warn",
      title: "CSA2 / SFA 稀疏注意力主要面向 Atlas A2/A3/A5",
      message:
        "310P 缺少 SparseFlashMla / npu_mla_prolog_v3 稀疏融合算子，建议在 Atlas A2/A3/950 上部署 CSA2/DSA 模型。",
      sources: ["wiki:sparse-attention"],
    });
  }
  if (engramDpSharedMemoryDerived) {
    const isV030 = version === "v0.30.0";
    silentRewrites.push({
      id: "calc-engram-mrv2-auto-dp-shared",
      title: "昇腾 MRV2 自动启用 Engram 节点内共享（dp_shared_memory=true）",
      param: "engram_config.dp_shared_memory",
      fromValue: "false",
      toValue: "true",
      message: !isV030
        ? `AscendConfig.derive_and_validate 在 MRV2 + cpu_offload=true 且 DP×PCP=${dpSize * pcpSize} > 1 时自动置 dp_shared_memory=True，同机共享 1 份 Host DRAM 表。`
        : engramCpuOffload
          ? `v0.30.0 的 AscendConfig.derive_and_validate 在 MRV2 且 DP×PCP=${dpSize * pcpSize} > 1 时自动置 dp_shared_memory=True，同机共享 1 份 Host DRAM 表。`
          : `v0.30.0 的 AscendConfig.derive_and_validate 未检查 cpu_offload，在 MRV2 且 DP×PCP=${dpSize * pcpSize} > 1 时仍自动把 dp_shared_memory 改写为 True，随后触发 cpu_offload=True 校验冲突（main 已补齐 cpu_offload 前提）。`,
      sources: [
        !isV030
          ? `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L810-L818`
          : `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/ascend_config.py#L681-L689`,
        "wiki:engram-conditional-memory",
      ],
    });
  }
  const effectiveQ1EngramDpShared = Boolean(
    spec.engram?.enabled && (spec.engram.dpSharedMemory || engramDpSharedMemoryDerived),
  );
  if (effectiveQ1EngramDpShared && !engramCpuOffload) {
    const v030WouldAutoDerive = version === "v0.30.0" && useV2ModelRunner && (dpSize > 1 || pcpSize > 1);
    const explicitlyRequestedShare = Boolean(spec.engram?.dpSharedMemory);
    blockers.push({
      id: "calc-engram-dp-shared-requires-cpu-offload",
      severity: "error",
      title: "engram_dp_shared_memory=true 必须同时开启 engram_cpu_offload=true",
      message: engramDpSharedMemoryDerived
        ? "v0.30.0 在 MRV2 + DP/PCP>1 下未检查 cpu_offload 即把 dp_shared_memory 改写为 True，与 EngramConfig 的 dp_shared_memory requires cpu_offload=True 校验冲突报错阻断（main@8d6180e2 已修复该推导条件）。"
        : "vllm/config/engram.py 与 embedding.py 校验：dp_shared_memory 通过 /dev/shm 在同节点共享 Host DRAM 词表，禁止在 cpu_offload=false（NPU HBM 常驻）时启用。",
      remediation: v030WouldAutoDerive
        ? explicitlyRequestedShare
          ? pcpSize > 1
            ? "开启 engram_cpu_offload=true，或切至 main 基线并同时将 engram_dp_shared_memory 设为 false（PCP>1 强制要求 MRV2，v0.30.0 下仅关闭 dp_shared_memory 仍会被自动改回 true）。"
            : "开启 engram_cpu_offload=true，或同时将 engram_dp_shared_memory 设为 false 并关闭 MRV2（或切至 main 基线，v0.30.0 在 MRV2+DP>1 下仅关闭 dp_shared_memory 仍会被自动改回 true）。"
          : pcpSize > 1
            ? "开启 engram_cpu_offload=true，或切至 main 基线（PCP>1 强制要求 MRV2，v0.30.0 下关闭 dp_shared_memory 仍会被自动改回 true）。"
            : "开启 engram_cpu_offload=true，或关闭 MRV2（VLLM_USE_V2_MODEL_RUNNER=0）/ 切至 main 基线（v0.30.0 在 MRV2+DP>1 下关闭 dp_shared_memory 仍会被自动改回 true）。"
        : "开启 engram_cpu_offload=true，或关闭 engram_dp_shared_memory。",
      sources: [
        `vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/engram.py#L51-L86`,
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/ascend_config.py#L681-L689`,
        "wiki:engram-conditional-memory",
      ],
    });
  } else if (spec.engram?.enabled && spec.engram.dpSharedMemory && dpSize * pcpSize <= 1) {
    blockers.push({
      id: "calc-engram-dp-shared-mem-dp1",
      severity: "error",
      title: "engram_dp_shared_memory=true 禁止单成员共享组（DP×PCP=1）",
      message:
        "vllm/config/engram.py 与 embedding.py 校验：显式启用 dp_shared_memory 时要求共享组大小 DP×PCP > 1，单成员共享组启动期直接报错阻断。",
      remediation: "将 DP 或 PCP 调整为 2 或更大，或关闭 engram_dp_shared_memory。",
      sources: [
        `vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/engram.py#L51-L86`,
        "wiki:engram-conditional-memory",
      ],
    });
  }

  // 6. MoE / 310P / OOM / Headroom checks
  if (moe.isMoe && !enableEp) {
    const expertSliceDiv = tpSize * dpSize * pcpSize;
    const badMoeLayer = spec.layers.find(
      (l) => l.mlp.kind === "moe" && l.mlp.moeIntermediate % expertSliceDiv !== 0,
    );
    if (badMoeLayer && badMoeLayer.mlp.kind === "moe") {
      blockers.push({
        id: "calc-moe-no-ep-intermediate-indivisible",
        severity: "error",
        title: "MoE 关闭 EP 时 moe_intermediate_size 无法被 TP×DP×PCP 整除",
        message: `EP=off 时 FusedMoEConfig 将专家按 TP×DP×PCP = ${tpSize}×${dpSize}×${pcpSize} = ${expertSliceDiv} 展平切分，层 ${badMoeLayer.index} 的 moe_intermediate_size=${badMoeLayer.mlp.moeIntermediate} 无法整除（${(badMoeLayer.mlp.moeIntermediate / expertSliceDiv).toFixed(2)}），启动期断言报错。`,
        remediation: `调整 TP/DP/PCP 使乘积整除 ${badMoeLayer.mlp.moeIntermediate}，或开启 --enable-expert-parallel。`,
        sources: ["wiki:expert-parallel", "wiki:moe"],
      });
    }
  }
  if (moe.isMoe && enableEp && epWorldSize > moe.numExperts) {
    blockers.push({
      id: "calc-ep-exceeds-experts",
      severity: "error",
      title: "EP 并行度超过路由专家总数",
      message: `EP=${epWorldSize} > num_experts=${moe.numExperts}。`,
      remediation: "降低 DP/TP 或关闭 EP。",
      sources: ["wiki:expert-parallel"],
    });
  } else if (moe.isMoe && enableEp && moe.numExperts % epWorldSize !== 0) {
    warnings.push({
      id: "calc-ep-uneven-experts",
      severity: "warn",
      title: "专家数不能被 EP 整除",
      message: `${moe.numExperts} 个路由专家分配到 EP=${epWorldSize} 时各卡专家数不均，显存按最重卡 ceil 计算。`,
      sources: ["wiki:expert-parallel"],
    });
  }
  const safeRedundant = Math.max(0, Math.trunc(numRedundantExperts));
  if (moe.isMoe && safeRedundant > 0) {
    if (!enableEplb && !dynamicEplb) {
      blockers.push({
        id: "calc-eplb-redundant-without-eplb",
        severity: "error",
        title: "配置了冗余专家数但未开启 EPLB",
        message: `num_redundant_experts=${safeRedundant} > 0，但未开启 --enable-eplb（或 dynamic_eplb），上游启动校验直接报错。`,
        remediation: "添加 --enable-eplb，或将 num_redundant_experts 设为 0。",
        sources: ["wiki:eplb", `vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/parallel.py#L525-L565`],
      });
    }
    if (!enableEp) {
      blockers.push({
        id: "calc-eplb-redundant-without-ep",
        severity: "error",
        title: "EPLB 冗余专家要求开启专家并行（EP）",
        message: `num_redundant_experts=${safeRedundant} > 0 时必须启用 --enable-expert-parallel。`,
        remediation: "添加 --enable-expert-parallel，或将 num_redundant_experts 设为 0。",
        sources: ["wiki:eplb"],
      });
    }
    if (card.family === "A2" || card.family === "310P") {
      blockers.push({
        id: "calc-eplb-redundant-unsupported-hardware",
        severity: "error",
        title: `${card.shortName} 不支持 EPLB 冗余专家副本`,
        message: `官方文档明确规定 Atlas A2 与 310P 不支持冗余专家（num_redundant_experts=${safeRedundant} 仅 Atlas A3 / 昇腾 950 支持）。`,
        remediation: "将 num_redundant_experts 改为 0（仅做专家换位均衡），或切换至 Atlas A3 / Ascend 950。",
        sources: [
          "wiki:eplb",
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L24-L90`,
        ],
      });
    }
    if (enableEp && (moe.numExperts + safeRedundant) % epWorldSize !== 0) {
      blockers.push({
        id: "calc-eplb-redundant-indivisible",
        severity: "error",
        title: "EPLB 总物理专家槽位无法被 EP 整除",
        message: `(num_experts=${moe.numExperts} + num_redundant_experts=${safeRedundant}) = ${moe.numExperts + safeRedundant} 无法被 EP=${epWorldSize} 整除，启动期断言 (n_expert + n_redundant) % ep_size == 0 失败。`,
        remediation: `将 num_redundant_experts 调整为满足 (${moe.numExperts} + n) % ${epWorldSize} == 0 的值。`,
        sources: [
          "wiki:eplb",
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/eplb/core/eplb_utils.py#L50-L162`,
        ],
      });
    }
  }
  if (moe.isMoe && weightPrecision === "w8a8") {
    warnings.push({
      id: "calc-static-w8a8-linear-only",
      severity: "warn",
      title: "v0.30.0 静态 W8A8 仅覆盖线性层，不含 MoE 专家",
      message: "MoE 路由专家在 v0.30.0 通常使用 W8A8_DYNAMIC；静态 W8A8 仅注册在 linear 层。",
      remediation: "MoE 模型推荐选用 w8a8_dynamic。",
      sources: ["wiki:quantization"],
    });
  }
  if (card.family !== "310P" && weightPrecision === "w8a8sc_310p") {
    warnings.push({
      id: "calc-w8a8sc-310p-only",
      severity: "warn",
      title: "W8A8SC 面向 Atlas 300I DUO (310P)",
      message: `当前卡型为 ${card.shortName}，推荐使用 w8a8_dynamic 而非 310P 专用 W8A8SC 权重包。`,
      sources: ["wiki:hardware-devices"],
    });
  }
  if (card.family === "310P") {
    if (weightNzMode !== 2) {
      silentRewrites.push({
        id: "calc-310p-force-nz",
        title: "310P 自动启用 FORCE_NZ 且 KV 预算减半",
        param: "weight_nz_mode / kv_budget",
        fromValue: `nz=${weightNzMode}, kv=100%`,
        toValue: "FORCE_NZ, kv=available//2",
        message: "Atlas 300I DUO 强制 FRACTAL_NZ，且 worker_310p.py 将可用 KV 显存除以 2 留作算子工作区。",
        sources: [
          `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/_310p/worker_310p.py#L140-L153`,
        ],
      });
    }
    if (!enforceEager && cudagraphMode !== "NONE") {
      warnings.push({
        id: "calc-310p-no-npugraph-ex",
        severity: "warn",
        title: "310P 不支持 NPUGRAPH_EX",
        message: "310P 自动禁用 npugraph_ex / static_kernel / super_kernel，生产常直接开启 --enforce-eager。",
        sources: ["wiki:hardware-devices"],
      });
    }
  }
  if (moe.isMoe && ppSize > 1 && dpSize > 1) {
    warnings.push({
      id: "calc-moe-pp-dp-caution",
      severity: "warn",
      title: "MoE 同时开启 PP>1 与 DP>1 存在并行约束",
      message: "vllm-ascend 多版本中 MoE 同时启用 PP>1 与 DP>1 受限于通信组编排，建议优先 TP+EP 或 DP+EP。",
      sources: ["wiki:expert-parallel"],
    });
  }
  if (gpuMemoryUtilization >= 0.95) {
    warnings.push({
      id: "calc-high-gpu-util",
      severity: "warn",
      title: `gpu_memory_utilization=${gpuMemoryUtilization.toFixed(2)} 过高`,
      message: "预算外 1−u 余量过薄，切完 KV 后的 ACLGraph capture_model() 与运行期延迟缓冲极易 OOM。",
      remediation: "建议保持默认 0.92，大批量或长上下文部署保守降至 0.90 或 0.85。",
      sources: ["wiki:kv-cache-memory-profiling"],
    });
  }

  if (oomStatus === "weights_exceed_budget") {
    blockers.push({
      id: "calc-oom-stage3-weights",
      severity: "error",
      title: "第 3 级权重超出单卡显存预算（加载期 OOM）",
      message: "仅常驻模型权重就超过 total_memory × u，无法完成 load_model()。",
      remediation: "增加 TP/PP/EP 卡数，或改用 W8A8 / W4A8 量化权重。",
      sources: ["wiki:kv-cache-memory-profiling"],
    });
  } else if (oomStatus === "weights_plus_activation_exceed_budget" || oomStatus === "non_kv_exceeds_budget") {
    blockers.push({
      id: "calc-oom-stage45-profile",
      severity: "error",
      title:
        oomStatus === "weights_plus_activation_exceed_budget"
          ? "第 4 级试跑激活峰值打爆单卡预算（profile_run OOM）"
          : "第 5 级非 Torch 增量（含 HCCL）叠加后打爆单卡预算",
      message: "权重 + 试跑激活峰值 + 非 Torch 增量已耗尽 total_memory × u，无可用 KV 显存。",
      remediation: "增加卡数、降低 max_num_batched_tokens 或采用权重量化。",
      sources: ["wiki:kv-cache-memory-profiling"],
    });
  } else if (oomStatus === "insufficient_for_single_max_len_seq") {
    blockers.push({
      id: "calc-oom-stage6-single-seq",
      severity: "error",
      title: "第 6 级 KV 池不足以容纳 1 条 max_model_len 请求",
      message: "扣除 1 个 null block 后剩余 KV 块数不足 1 条满长上下文，vLLM 准入校验将直接报错退出。",
      remediation: "调小 --max-model-len、开启 C8 KV 量化或增加卡数。",
      sources: ["wiki:kv-cache-memory-profiling"],
    });
  } else if (oomStatus === "tight_budget_oom_risk") {
    warnings.push({
      id: "calc-tight-kv-budget",
      severity: "warn",
      title: "显存预算偏紧：上界开销存在 OOM 风险",
      message: "按点估计可切出 KV 块，但若实机激活/非 Torch 落到区间上界可能触发 OOM。",
      remediation: "建议用 Mode B 启动日志实测复核或预留更多卡数。",
      sources: ["wiki:kv-cache-memory-profiling"],
    });
  }

  if (headroomStatus === "overflow") {
    blockers.push({
      id: "calc-stage7-headroom-overflow",
      severity: "error",
      title: "第 7 级 ACLGraph + 150 MiB 裕度超出预算外 1−u 余量",
      message: "切完 KV 后录图阶段（capture_model）下界需求已超过 M_total × (1 − u)，大概率录图 OOM。",
      remediation:
        "降低 gpu_memory_utilization（如 0.88/0.85）、减少 cudagraph 录制档数或启用 --enforce-eager。",
      sources: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/worker/worker.py#L907-L949`],
    });
  } else if (headroomStatus === "risk") {
    warnings.push({
      id: "calc-stage7-headroom-risk",
      severity: "warn",
      title: "第 7 级 ACLGraph 上界接近或超出预算外 1−u 余量",
      message: "若同卡有少量启动前占用或录图偏大，可能击穿 1−u 预算外余量。",
      remediation: "可将 gpu_memory_utilization 降至 0.90，或通过 Mode B 核对实际 NPU graph memory。",
      sources: [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/worker/worker.py#L907-L949`],
    });
  }

  return { blockers, silentRewrites, warnings };
}

export interface DoctorModelTraitOverride {
  isMoe?: boolean;
  useMla?: boolean;
  sfaDcpReplicatedIndexer?: boolean;
  numExperts?: number;
  numExpertsPerTok?: number;
  numAttentionHeads?: number;
  numKvHeads?: number;
  headDim?: number;
  modelType?: string;
  hasKda?: boolean;
  linearNumHeads?: number;
}

export function extractDoctorModelTraitsFromSpec(spec: ModelSpec): DoctorModelTraitOverride {
  const moe = getMoeInfo(spec);
  const fullAttn =
    spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention ?? spec.layers[0]?.attention;
  const kdaAttn = spec.layers.find((l) => l.attention.kind === "linear_kda")?.attention;
  const hasMla = spec.layers.some(
    (l) => l.attention.kind === "mla" || (l.attention.kind === "dsa" && l.attention.kvLoraRank !== undefined),
  );
  const isGlmNext = (spec.modelType ?? "").toLowerCase().startsWith("glm5_next");
  const resolvedNumAttnHeads = isGlmNext
    ? (spec.numAttentionHeads ?? fullAttn?.numHeads)
    : fullAttn?.numHeads;
  return {
    isMoe: moe.isMoe,
    useMla: hasMla,
    hasKda: Boolean(kdaAttn),
    ...(spec.modelType ? { modelType: spec.modelType } : {}),
    ...(kdaAttn ? { linearNumHeads: kdaAttn.linearNumKeyHeads ?? kdaAttn.numHeads } : {}),
    ...(moe.isMoe ? { numExperts: moe.numExperts, numExpertsPerTok: moe.topK } : {}),
    ...(fullAttn
      ? {
          ...(resolvedNumAttnHeads !== undefined ? { numAttentionHeads: resolvedNumAttnHeads } : {}),
          numKvHeads: fullAttn.numKvHeads,
          headDim: fullAttn.headDim,
        }
      : {}),
  };
}

export function resolveDoctorModelTraits(
  modelId?: string,
  override?: { [K in keyof DoctorModelTraitOverride]?: DoctorModelTraitOverride[K] | undefined },
): DoctorModelTraitOverride | undefined {
  let base: DoctorModelTraitOverride | undefined;
  const trimmed = modelId?.trim();
  if (trimmed && trimmed.toLowerCase() !== "auto") {
    const gate = evaluateWave3ModelGate(trimmed);
    if (gate.ok && gate.supportedInWave3) {
      base = extractDoctorModelTraitsFromSpec(gate.spec);
    }
  }
  const merged: Record<string, unknown> = {};
  if (base) {
    for (const [k, v] of Object.entries(base)) {
      if (v !== undefined) merged[k] = v;
    }
  }
  if (override) {
    for (const [k, v] of Object.entries(override)) {
      if (v !== undefined) merged[k] = v;
    }
    if (override.hasKda === false && override.linearNumHeads === undefined) {
      delete merged.linearNumHeads;
    }
  }
  return Object.keys(merged).length > 0 ? (merged as DoctorModelTraitOverride) : undefined;
}

function selectRecommendedPrecision(params: {
  card: AscendCalcCardSpec;
  isMoe: boolean;
  weightPrecision: WeightPrecision;
  minCards: MinCardsRecommendation;
}): WeightPrecision {
  const { card, isMoe, weightPrecision, minCards } = params;
  const isUnsolvable =
    minCards.unsolvable ||
    minCards.minCards === null ||
    minCards.recommendedTp === null ||
    minCards.recommendedPp === null;
  return card.family === "310P"
    ? weightPrecision === "fp16" || weightPrecision === "w8a8sc_310p"
      ? weightPrecision
      : "w8a8sc_310p"
    : card.family === "A5" && weightPrecision === "fp8_block"
      ? "fp8_block"
      : isMoe &&
          (weightPrecision === "bf16" || weightPrecision === "fp8_block") &&
          (isUnsolvable || minCards.minCards! >= 4)
        ? "w8a8_dynamic"
        : weightPrecision === "fp8_block"
          ? "bf16"
          : weightPrecision;
}

function formatUtilCliValue(u: number): string {
  const fixed2 = Number(u.toFixed(2));
  return Math.abs(u - fixed2) < 1e-9 ? u.toFixed(2) : String(Number(u.toFixed(4)));
}

export function sanitizeCliModelName(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 240 || /[\0\r\n]/.test(trimmed)) return undefined;
  return trimmed;
}

function quoteCliModelArg(name: string): string {
  if (!name || name.startsWith("-") || !/^[A-Za-z0-9_./:@+-]+$/.test(name)) {
    return `'${name.replace(/'/g, "'\\''")}'`;
  }
  return name;
}

const SPECULATIVE_INT_FIELDS = new Set([
  "num_speculative_tokens",
  "prompt_lookup_min",
  "prompt_lookup_max",
  "draft_tensor_parallel_size",
  "max_model_len",
  "dspark_draft_topk",
  "suffix_decoding_max_tree_depth",
  "suffix_decoding_max_cached_requests",
  "suffix_decoding_corpus_tokens",
  "xpress_topc",
  "fly_window_size",
  "fly_entropy_top_k",
]);

export function sanitizeSpeculativeConfigRecord(
  raw: unknown,
  opts?: { maxJsonChars?: number | undefined },
): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const maxJsonChars = opts?.maxJsonChars ?? 2048;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > 32) return undefined;
  if (entries.length === 0) return {};
  const defineOwnField = (target: Record<string, unknown>, key: string, value: unknown): void => {
    if (Object.hasOwn(target, key)) {
      target[key] = value;
    } else {
      Object.defineProperty(target, key, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  };
  const isSafeStr = (v: unknown): v is string =>
    typeof v === "string" && v.length <= 160 && !/[\0\r\n]/.test(v);
  const sanitizeNestedValue = (val: unknown, depth: number): unknown => {
    if (depth > 3) return undefined;
    if (val === null || typeof val === "boolean") return val;
    if (typeof val === "number") return Number.isFinite(val) ? val : undefined;
    if (isSafeStr(val)) return val;
    if (Array.isArray(val) && val.length <= 64) {
      const arr: unknown[] = [];
      for (const el of val) {
        const cleanEl = sanitizeNestedValue(el, depth + 1);
        if (cleanEl === undefined) return undefined;
        arr.push(cleanEl);
      }
      return arr;
    }
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const subEntries = Object.entries(val as Record<string, unknown>);
      if (subEntries.length > 16) return undefined;
      const subOut: Record<string, unknown> = {};
      for (const [sk, sv] of subEntries) {
        if (!/^[A-Za-z0-9_.-]{1,64}$/.test(sk)) return undefined;
        if (sv === undefined) continue;
        const cleanSv = sanitizeNestedValue(sv, depth + 1);
        if (cleanSv === undefined) return undefined;
        defineOwnField(subOut, sk, cleanSv);
      }
      return subOut;
    }
    return undefined;
  };
  const out: Record<string, unknown> = {};
  for (const [rawKey, v] of entries) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(rawKey)) return undefined;
    const k = rawKey.replace(/-/g, "_");
    if (v === undefined) continue;
    if (SPECULATIVE_INT_FIELDS.has(k) && v !== null) {
      const parsedInt = parseSpeculativePydanticInt(v);
      if (parsedInt !== undefined) {
        defineOwnField(out, k, parsedInt);
        continue;
      }
    }
    const cleanVal = sanitizeNestedValue(v, 1);
    if (cleanVal === undefined) return undefined;
    defineOwnField(out, k, cleanVal);
  }
  if (JSON.stringify(out).length > maxJsonChars) return undefined;
  return out;
}

function buildServeCliCommand(
  params: CaptureSettings & {
    indexerKvDtype?: "int8" | undefined;
    enableMlapo?: boolean | undefined;
    modelName: string;
    cardFamily: AscendFamily;
    tpSize: number;
    ppSize: number;
    dpSize: number;
    dpLocalSize?: number | undefined;
    pcpSize: number;
    dcpSize: number;
    enableEp: boolean;
    enableSharedExpertDp?: boolean | undefined;
    enableEplb?: boolean | undefined;
    numRedundantExperts?: number | undefined;
    weightPrecision: WeightPrecision;
    activationDtype?: "bfloat16" | "float16" | undefined;
    specDtype?: Dtype | undefined;
    numSpecTokens?: number | undefined;
    speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
    specNumMtpLayers?: number | undefined;
    kvCacheDtype: KvCacheDtype;
    weightNzMode: 0 | 1 | 2;
    useV2ModelRunner: boolean;
    userSpecifiedUseV2ModelRunner: boolean;
    repairForRecommendation?: boolean;
    requestedBlockSize: number;
    userSpecifiedBlockSize: boolean;
    maxModelLen: number;
    autoMaxModelLen?: "auto" | "-1" | undefined;
    allowLongMaxModelLen?: boolean | undefined;
    effectiveMaxPosBound?: number | undefined;
    hcclBuffsizeMiB?: number | undefined;
    userSpecifiedMaxModelLen: boolean;
    specMaxPosition: number;
    maxNumBatchedTokens: number;
    maxNumSeqs: number;
    gpuMemoryUtilizationStr: string;
    enforceEager: boolean;
    cudagraphMode: CudaGraphMode;
  },
): string {
  const {
    modelName,
    cardFamily,
    tpSize,
    ppSize,
    dpSize,
    dpLocalSize,
    pcpSize,
    dcpSize,
    enableEp,
    enableSharedExpertDp,
    enableEplb,
    numRedundantExperts,
    weightPrecision,
    activationDtype,
    specDtype,
    numSpecTokens,
    speculativeConfig,
    specNumMtpLayers = 0,
    kvCacheDtype,
    weightNzMode,
    useV2ModelRunner,
    userSpecifiedUseV2ModelRunner,
    repairForRecommendation = false,
    requestedBlockSize,
    userSpecifiedBlockSize,
    maxModelLen,
    autoMaxModelLen,
    allowLongMaxModelLen,
    effectiveMaxPosBound,
    hcclBuffsizeMiB,
    userSpecifiedMaxModelLen,
    specMaxPosition,
    maxNumBatchedTokens,
    maxNumSeqs,
    gpuMemoryUtilizationStr,
    enforceEager,
    cudagraphMode,
  } = params;
  const defaultGraphMode: CudaGraphMode = cardFamily === "310P" ? "NONE" : "PIECEWISE";
  // A blocked plan can still be inspected. Do not interpolate unvalidated
  // settings into a shell command or quietly substitute the defaults.
  if (!validCaptureSettings(cudagraphMode, params)) return "";
  const graphFields = {
    cudagraph_mode: cudagraphMode,
    ...(params.maxCudagraphCaptureSize !== undefined
      ? { max_cudagraph_capture_size: params.maxCudagraphCaptureSize }
      : {}),
    ...(params.cudagraphCaptureSizes !== undefined
      ? { cudagraph_capture_sizes: Array.from(params.cudagraphCaptureSizes) }
      : {}),
  };
  const graphFlag =
    enforceEager || (cudagraphMode === "NONE" && cardFamily !== "310P")
      ? "--enforce-eager"
      : (cudagraphMode !== defaultGraphMode ||
            params.maxCudagraphCaptureSize !== undefined ||
            params.cudagraphCaptureSizes !== undefined) &&
          cudagraphMode !== "NONE"
        ? `--compilation-config '${JSON.stringify(graphFields)}'`
        : "";
  const v2EnvFlag = repairForRecommendation
    ? pcpSize > 1 || useV2ModelRunner
      ? "VLLM_USE_V2_MODEL_RUNNER=1"
      : userSpecifiedUseV2ModelRunner
        ? "VLLM_USE_V2_MODEL_RUNNER=0"
        : ""
    : userSpecifiedUseV2ModelRunner
      ? useV2ModelRunner
        ? "VLLM_USE_V2_MODEL_RUNNER=1"
        : "VLLM_USE_V2_MODEL_RUNNER=0"
      : "";
  const dtypeFlag =
    !repairForRecommendation && activationDtype === "float16"
      ? "--dtype float16"
      : !repairForRecommendation && activationDtype === "bfloat16"
        ? "--dtype bfloat16"
        : weightPrecision === "bf16"
          ? repairForRecommendation && cardFamily === "310P"
            ? "--dtype float16"
            : !repairForRecommendation && specDtype && specDtype !== "bfloat16"
              ? ""
              : "--dtype bfloat16"
          : cardFamily === "310P" || weightPrecision === "fp16"
            ? "--dtype float16"
            : "";
  const specFlag = (() => {
    if (repairForRecommendation) return "";
    const cleanSc = sanitizeSpeculativeConfigRecord(speculativeConfig, { maxJsonChars: 4096 });
    if (cleanSc) {
      const scEffMethod = inferEffectiveSpeculativeMethod(cleanSc);
      const hasExplicitSt = Object.hasOwn(cleanSc, "num_speculative_tokens");
      const existingValidSt = hasExplicitSt
        ? parseSpeculativePydanticInt(cleanSc.num_speculative_tokens)
        : undefined;
      const shouldMergeSt =
        numSpecTokens !== undefined &&
        numSpecTokens > 0 &&
        (hasExplicitSt
          ? existingValidSt !== undefined && existingValidSt >= 1
          : scEffMethod !== "suffix" || resolveEffectiveSpeculativeTokens(cleanSc) !== numSpecTokens);
      const merged = shouldMergeSt ? { ...cleanSc, num_speculative_tokens: numSpecTokens } : cleanSc;
      return `--speculative-config '${JSON.stringify(merged).replace(/'/g, "'\\''")}'`;
    }
    if (speculativeConfig === undefined && numSpecTokens !== undefined && numSpecTokens > 0) {
      const defaultMethod = specNumMtpLayers > 0 ? "mtp" : "ngram";
      return `--speculative-config '${JSON.stringify({ method: defaultMethod, num_speculative_tokens: numSpecTokens })}'`;
    }
    return "";
  })();
  const additionalConfigObj: Record<string, unknown> = {};
  if (params.enableMlapo === false) additionalConfigObj.enable_mlapo = false;
  if (weightNzMode === 0 || weightNzMode === 2) {
    additionalConfigObj.weight_nz_mode = weightNzMode;
  }
  if (!repairForRecommendation && enableSharedExpertDp) {
    additionalConfigObj.enable_shared_expert_dp = true;
  }
  const nzFlag =
    Object.keys(additionalConfigObj).length > 0
      ? `--additional-config '${JSON.stringify(additionalConfigObj)}'`
      : "";
  const eplbConfigFlag =
    !repairForRecommendation && numRedundantExperts !== undefined && numRedundantExperts > 0
      ? `--eplb-config '{"num_redundant_experts":${Math.trunc(numRedundantExperts)}}'`
      : "";
  const hcclEnvFlag =
    hcclBuffsizeMiB !== undefined && Number.isFinite(hcclBuffsizeMiB) && hcclBuffsizeMiB > 0
      ? `HCCL_BUFFSIZE=${Math.round(hcclBuffsizeMiB)}`
      : "";
  const posBound = effectiveMaxPosBound ?? specMaxPosition;
  const allowLongEnvFlag =
    allowLongMaxModelLen && !autoMaxModelLen && posBound > 0 && maxModelLen > posBound
      ? "VLLM_ALLOW_LONG_MAX_MODEL_LEN=1"
      : "";
  const maxLenFlag = autoMaxModelLen
    ? `--max-model-len ${autoMaxModelLen}`
    : userSpecifiedMaxModelLen || maxModelLen !== specMaxPosition
      ? `--max-model-len ${maxModelLen}`
      : "";
  return [
    hcclEnvFlag,
    allowLongEnvFlag,
    v2EnvFlag,
    `vllm serve ${quoteCliModelArg(modelName)}`,
    `-tp ${tpSize}`,
    ppSize > 1 ? `-pp ${ppSize}` : "",
    dpSize > 1 ? `-dp ${dpSize}` : "",
    dpSize > 1 &&
    dpLocalSize !== undefined &&
    dpLocalSize >= 1 &&
    dpLocalSize < dpSize &&
    dpSize % dpLocalSize === 0
      ? `--data-parallel-size-local ${dpLocalSize}`
      : "",
    pcpSize > 1 ? `--prefill-context-parallel-size ${pcpSize}` : "",
    dcpSize > 1 ? `--decode-context-parallel-size ${dcpSize}` : "",
    enableEp ? "--enable-expert-parallel" : "",
    enableEplb ? "--enable-eplb" : "",
    eplbConfigFlag,
    dtypeFlag,
    weightPrecision === "w8a8_dynamic" ||
    weightPrecision === "w8a8" ||
    weightPrecision === "w4a8" ||
    weightPrecision === "w8a8sc_310p"
      ? "--quantization ascend"
      : weightPrecision === "fp8_block"
        ? "--quantization fp8"
        : "",
    kvCacheDtype !== "auto" ? `--kv-cache-dtype ${kvCacheDtype}` : "",
    params.indexerKvDtype === "int8" ? "--attention-config.indexer_kv_dtype int8" : "",
    nzFlag,
    specFlag,
    userSpecifiedBlockSize ? `--block-size ${requestedBlockSize}` : "",
    maxLenFlag,
    maxNumBatchedTokens !== DEFAULT_MAX_NUM_BATCHED_TOKENS
      ? `--max-num-batched-tokens ${maxNumBatchedTokens}`
      : "",
    maxNumSeqs !== DEFAULT_MAX_NUM_SEQS ? `--max-num-seqs ${maxNumSeqs}` : "",
    graphFlag,
    `--gpu-memory-utilization ${gpuMemoryUtilizationStr}`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Build a complete `vllm serve` CLI replaying the exact currently evaluated plan verbatim (never silently repairing user mistakes). */
export function buildCurrentPlanCliHint(plan: DeployPlanReport): string {
  const s = plan.inputSummary;
  const specExt = plan.spec as ModelSpec & {
    derivedMaxPosition?: number | undefined;
    modelMaxLength?: number | undefined;
  };
  const effectiveMaxPosBound =
    specExt.derivedMaxPosition !== undefined
      ? Math.max(specExt.derivedMaxPosition, specExt.modelMaxLength ?? 0)
      : !plan.spec.hasRopeScaling
        ? Math.max(plan.spec.maxPosition, specExt.modelMaxLength ?? 0)
        : undefined;
  const command = buildServeCliCommand({
    enableMlapo: s.enableMlapo,
    modelName: s.cliModelName ?? plan.spec.name,
    cardFamily: plan.card.family,
    tpSize: s.tpSize,
    ppSize: s.ppSize,
    dpSize: s.dpSize,
    dpLocalSize: s.dpLocalSize,
    pcpSize: s.pcpSize,
    dcpSize: s.dcpSize,
    enableEp: s.requestedEnableEp ?? s.enableEp,
    enableSharedExpertDp: s.enableSharedExpertDp,
    enableEplb: s.enableEplb,
    numRedundantExperts: s.numRedundantExperts,
    weightPrecision: s.weightPrecision,
    activationDtype: s.activationDtype,
    specDtype: plan.spec.dtype,
    numSpecTokens: s.numSpecTokens,
    speculativeConfig: s.speculativeConfig,
    specNumMtpLayers: plan.spec.numMtpLayers,
    kvCacheDtype: s.kvCacheDtype,
    indexerKvDtype: s.indexerKvDtype,
    weightNzMode: s.weightNzMode,
    useV2ModelRunner: Boolean(s.useV2ModelRunner),
    userSpecifiedUseV2ModelRunner: Boolean(s.userSpecifiedUseV2ModelRunner),
    repairForRecommendation: false,
    requestedBlockSize: s.requestedBlockSize,
    userSpecifiedBlockSize: Boolean(s.userSpecifiedBlockSize),
    maxModelLen: s.maxModelLen,
    autoMaxModelLen: s.autoMaxModelLen,
    allowLongMaxModelLen: s.allowLongMaxModelLen,
    effectiveMaxPosBound,
    hcclBuffsizeMiB: s.hcclBuffsizeMiB,
    userSpecifiedMaxModelLen: true,
    specMaxPosition: plan.spec.maxPosition,
    maxNumBatchedTokens: s.maxNumBatchedTokens,
    maxNumSeqs: s.maxNumSeqs,
    gpuMemoryUtilizationStr: formatUtilCliValue(s.gpuMemoryUtilization),
    enforceEager: s.enforceEager,
    cudagraphMode: s.cudagraphMode,
    ...captureSettings(s),
  });
  return plan.placement.order
    ? `export ASCEND_RT_VISIBLE_DEVICES=${plan.placement.order.join(",")}\n${command}`
    : command;
}

function buildRecommendation(
  params: CaptureSettings & {
    indexerKvDtype?: "int8" | undefined;
    enableMlapo?: boolean | undefined;
    spec: ModelSpec;
    cliModelName?: string | undefined;
    card: AscendCalcCardSpec;
    isMoe: boolean;
    hasMla: boolean;
    hasCsa2: boolean;
    hasKda: boolean;
    hasEngram: boolean;
    minCards: MinCardsRecommendation;
    recPrec: WeightPrecision;
    weightPrecision: WeightPrecision;
    kvCacheDtype: KvCacheDtype;
    weightNzMode: 0 | 1 | 2;
    useV2ModelRunner: boolean;
    userSpecifiedUseV2ModelRunner: boolean;
    requestedBlockSize: number;
    userSpecifiedBlockSize: boolean;
    maxModelLen: number;
    autoMaxModelLen?: "auto" | "-1" | undefined;
    allowLongMaxModelLen?: boolean | undefined;
    effectiveMaxPosBound?: number | undefined;
    hcclBuffsizeMiB?: number | undefined;
    userSpecifiedMaxModelLen: boolean;
    maxNumBatchedTokens: number;
    maxNumSeqs: number;
    tpSize: number;
    ppSize: number;
    dpSize: number;
    pcpSize: number;
    dcpSize: number;
    worldSize: number;
    gpuMemoryUtilization: number;
    canUseRecommendedUtil: (util: number, precision: WeightPrecision) => boolean;
    enforceEager: boolean;
    cudagraphMode: CudaGraphMode;
  },
): FourQuestionsReport["q4Recommendation"] {
  const {
    spec,
    cliModelName,
    card,
    isMoe,
    hasMla,
    hasCsa2,
    hasKda,
    hasEngram,
    minCards,
    recPrec,
    weightPrecision,
    kvCacheDtype,
    weightNzMode,
    useV2ModelRunner,
    userSpecifiedUseV2ModelRunner,
    requestedBlockSize,
    userSpecifiedBlockSize,
    maxModelLen,
    autoMaxModelLen,
    allowLongMaxModelLen,
    effectiveMaxPosBound,
    hcclBuffsizeMiB,
    userSpecifiedMaxModelLen,
    maxNumBatchedTokens,
    maxNumSeqs,
    tpSize,
    ppSize,
    dpSize,
    pcpSize,
    dcpSize,
    worldSize,
    gpuMemoryUtilization,
    canUseRecommendedUtil,
    enforceEager,
    cudagraphMode,
  } = params;
  const isUnsolvable =
    minCards.unsolvable ||
    minCards.minCards === null ||
    minCards.recommendedTp === null ||
    minCards.recommendedPp === null;

  const defaultRecUtil = card.family === "310P" ? 0.85 : isMoe ? 0.9 : 0.92;
  let recUtil = defaultRecUtil;
  if (!isUnsolvable && !canUseRecommendedUtil(defaultRecUtil, recPrec)) {
    const candidates = [
      Number(gpuMemoryUtilization.toFixed(2)),
      Number(gpuMemoryUtilization.toFixed(3)),
      Number(gpuMemoryUtilization.toFixed(4)),
      Math.min(0.99, Math.ceil(gpuMemoryUtilization * 10000) / 10000),
    ];
    recUtil =
      candidates.find((c) => canUseRecommendedUtil(c, recPrec)) ?? Number(gpuMemoryUtilization.toFixed(4));
  }
  const recUtilStr = formatUtilCliValue(recUtil);
  const recTp = minCards.recommendedTp;
  const recPp = minCards.recommendedPp;
  const recDp = minCards.recommendedDp;
  const recPcp = minCards.recommendedPcp;
  const recDcp = minCards.recommendedDcp;
  const cliHint = isUnsolvable
    ? ""
    : buildServeCliCommand({
        enableMlapo: params.enableMlapo,
        modelName: cliModelName ?? spec.name,
        cardFamily: card.family,
        tpSize: recTp!,
        ppSize: recPp!,
        dpSize: recDp ?? 1,
        pcpSize: recPcp ?? 1,
        dcpSize: recDcp ?? 1,
        enableEp: minCards.recommendedEnableEp,
        weightPrecision: recPrec,
        kvCacheDtype,
        indexerKvDtype: params.indexerKvDtype,
        weightNzMode,
        useV2ModelRunner,
        userSpecifiedUseV2ModelRunner,
        repairForRecommendation: true,
        requestedBlockSize:
          kvCacheDtype === "mxfp8" && requestedBlockSize % 512 !== 0 ? 512 : requestedBlockSize,
        userSpecifiedBlockSize:
          kvCacheDtype === "mxfp8" && requestedBlockSize % 512 !== 0 ? false : userSpecifiedBlockSize,
        maxModelLen,
        autoMaxModelLen,
        allowLongMaxModelLen,
        effectiveMaxPosBound,
        hcclBuffsizeMiB,
        userSpecifiedMaxModelLen,
        specMaxPosition: spec.maxPosition,
        maxNumBatchedTokens,
        maxNumSeqs,
        gpuMemoryUtilizationStr: recUtilStr,
        ...captureSettings(params),
        enforceEager,
        cudagraphMode,
      });

  const physCards = isUnsolvable ? null : Math.ceil(minCards.minCards! / card.diesPerPhysicalCard);
  const rationale = isUnsolvable
    ? `在 ${card.shortName} 上遍历 1–64 逻辑设备内的全部合法并行组合均无法同时满足当前 max_model_len 与 max_num_seqs 固定状态/分页预算，故停止输出推荐卡数与启动命令；请降低 max_num_seqs / max_model_len、启用权重量化或更换大显存卡型。`
    : `在 ${card.shortName} 上建议起步 ${minCards.minCards} 逻辑设备（${physCards} 张物理卡，TP=${recTp}` +
      `${recPp! > 1 ? `, PP=${recPp}` : ""}` +
      `${recDp !== null && recDp > 1 ? `, DP=${recDp}` : ""}` +
      `${recPcp !== null && recPcp > 1 ? `, PCP=${recPcp}` : ""}` +
      `${recDcp !== null && recDcp > 1 ? `, DCP=${recDcp}` : ""}` +
      `${minCards.recommendedEnableEp ? ", 开启 EP" : ""}），精度优先 ${recPrec}，预算比例 ${recUtilStr}。`;

  return {
    feasible: minCards.feasible,
    unsolvable: isUnsolvable,
    recommendedTp: recTp,
    recommendedPp: recPp,
    recommendedDp: recDp,
    recommendedPcp: recPcp,
    recommendedDcp: recDcp,
    recommendedEnableEp: minCards.recommendedEnableEp,
    recommendedPrecision: recPrec,
    recommendedGpuMemoryUtilization: recUtil,
    cliHint,
    rationale,
    relatedWikiIds: buildRelatedWikiIds({
      card,
      isMoe,
      hasMla,
      hasCsa2,
      hasKda,
      hasEngram,
      weightPrecision,
      kvCacheDtype,
      tpSize,
      ppSize,
      dpSize,
      pcpSize,
      dcpSize,
      worldSize,
      enforceEager: params.enforceEager,
      cudagraphMode: params.cudagraphMode,
    }),
  };
}

function resolveSpecWithSource(model: DeployPlanInput["model"]): {
  spec: ModelSpec;
  inferredCustomJson: boolean;
} {
  if (isModelSpec(model)) return { spec: model, inferredCustomJson: false };
  const gate = evaluateWave3ModelGate(model);
  if (!gate.ok) throw new Error(gate.error);
  if (!gate.supportedInWave3) throw new Error(gate.reason);
  return { spec: gate.spec, inferredCustomJson: gate.sourceKind === "custom-json" };
}

function resolveSpecOrThrow(model: DeployPlanInput["model"]): ModelSpec {
  return resolveSpecWithSource(model).spec;
}

/** Validate a candidate with exactly the same PP stages, KV pages and startup rules
 * as a detailed report, without recursively searching for another topology. */
export interface DeployFit {
  verdict: FourQuestionsReport["q1Fit"]["verdict"];
  blockers: readonly DeployPlanFinding[];
  warnings: readonly DeployPlanFinding[];
  silentRewrites: readonly SilentRewriteItem[];
  oomStatus: KvOomStatus;
  headroomStatus: HeadroomStatus;
}
export function evaluateDeployFit(input: DeployPlanInput): DeployFit {
  return evaluate(input, true);
}
export function evaluateDeployPlan(input: DeployPlanInput): DeployPlanReport {
  return evaluate(input, false);
}
function evaluate(input: DeployPlanInput, fitOnly: true): DeployFit;
function evaluate(input: DeployPlanInput, fitOnly: false): DeployPlanReport;
function evaluate(input: DeployPlanInput, fitOnly: boolean): DeployPlanReport | DeployFit {
  const version: RuleVersion = input.version ?? DEFAULT_RULE_VERSION;
  const { spec: baseSpec, inferredCustomJson } = resolveSpecWithSource(input.model);
  const isCustomConfigJson = input.isCustomConfigJson ?? inferredCustomJson;
  const safeCliModelName = sanitizeCliModelName(input.cliModelName);
  const card = getAscendCalcCard(input.cardId);
  const { spec, layout: indexerLayout } = resolveSparseIndexer(
    baseSpec,
    version,
    card.family === "A3",
    input.indexerKvDtype,
    input.quantPrecisionMap,
  );
  const moe = getMoeInfo(spec);

  const weightPrecision: WeightPrecision = input.weightPrecision ?? "bf16";
  const kvCacheDtype: KvCacheDtype = input.kvCacheDtype ?? "auto";
  const requestedBlockSize = Math.max(16, Math.round(input.blockSize ?? DEFAULT_BLOCK_SIZE));
  const userSpecifiedBlockSize =
    input.userSpecifiedBlockSize ?? (input.blockSize !== undefined && input.blockSize !== DEFAULT_BLOCK_SIZE);
  const weightNzMode: 0 | 1 | 2 = input.weightNzMode ?? 1;

  const tpSize = Math.max(1, Math.round(input.tpSize ?? 1));
  const ppSize = Math.max(1, Math.round(input.ppSize ?? 1));
  const dpSize = Math.max(1, Math.round(input.dpSize ?? 1));
  const pcpSize = Math.max(1, Math.round(input.pcpSize ?? 1));
  const dcpSize = Math.max(1, Math.round(input.dcpSize ?? 1));
  const enableEp = Boolean(input.enableEp && moe.isMoe);
  const epWorldSize = enableEp ? dpSize * tpSize * pcpSize : 1;
  const worldSize = tpSize * ppSize * dpSize * pcpSize;
  const maxRanksPerNode = getCardMaxRanksPerNode(card.id);
  const rawDpLocal =
    input.dpLocalSize !== undefined && Number.isSafeInteger(input.dpLocalSize)
      ? input.dpLocalSize
      : undefined;
  const dpLocalSize =
    rawDpLocal !== undefined &&
    rawDpLocal >= 1 &&
    rawDpLocal <= dpSize &&
    dpSize % rawDpLocal === 0 &&
    rawDpLocal * tpSize * ppSize * pcpSize <= maxRanksPerNode
      ? rawDpLocal
      : undefined;

  const autoMaxModelLen: "auto" | "-1" | undefined =
    input.autoMaxModelLen === "auto" || input.autoMaxModelLen === "-1"
      ? input.autoMaxModelLen
      : input.maxModelLen === -1
        ? "-1"
        : undefined;
  const placement = placeDevices(
    card,
    worldSize,
    dpLocalSize ? dpLocalSize * tpSize * ppSize * pcpSize : undefined,
    input.visibleDevices,
  );
  const linearName = spec.layers.some((l) => l.attention.linearVariant === "gdn") ? "GDN" : "KDA";
  const isAutoMaxModelLen = autoMaxModelLen !== undefined;
  const specExt = spec as ModelSpec & {
    derivedMaxPosition?: number | undefined;
    autoDefaultMaxPosition?: number | undefined;
    modelMaxLength?: number | undefined;
  };
  const effectiveMaxPosBound =
    specExt.derivedMaxPosition !== undefined
      ? Math.max(specExt.derivedMaxPosition, specExt.modelMaxLength ?? 0)
      : !spec.hasRopeScaling
        ? Math.max(spec.maxPosition, specExt.modelMaxLength ?? 0)
        : undefined;
  const autoFitUpperBound = Math.max(
    1,
    specExt.autoDefaultMaxPosition !== undefined
      ? specExt.autoDefaultMaxPosition
      : specExt.derivedMaxPosition !== undefined
        ? Math.max(specExt.derivedMaxPosition, specExt.modelMaxLength ?? 0)
        : Math.max(spec.maxPosition, specExt.modelMaxLength ?? 0),
  );

  let invalidPlanInputReason: string | undefined;
  const validTotal = input.totalDeviceGiB === undefined || validDeviceTotal(card.id, input.totalDeviceGiB);
  if (!validTotal) {
    invalidPlanInputReason = `单逻辑 NPU 可见显存总量应为正数，且不得超过标称 ${card.hbmGiB} GiB`;
  } else if (
    input.gpuMemoryUtilization !== undefined &&
    (!Number.isFinite(input.gpuMemoryUtilization) ||
      input.gpuMemoryUtilization <= 0 ||
      input.gpuMemoryUtilization > 1)
  ) {
    invalidPlanInputReason = `gpuMemoryUtilization=${String(input.gpuMemoryUtilization)} 非法（须满足 0 < u <= 1）`;
  } else if (
    !isAutoMaxModelLen &&
    input.maxModelLen !== undefined &&
    (!Number.isFinite(input.maxModelLen) || input.maxModelLen <= 0)
  ) {
    invalidPlanInputReason = `maxModelLen=${String(input.maxModelLen)} 非法（须为正整数）`;
  } else if (
    input.maxNumBatchedTokens !== undefined &&
    (!Number.isFinite(input.maxNumBatchedTokens) || input.maxNumBatchedTokens <= 0)
  ) {
    invalidPlanInputReason = `maxNumBatchedTokens=${String(input.maxNumBatchedTokens)} 非法（须为正整数）`;
  } else if (
    input.maxNumSeqs !== undefined &&
    (!Number.isFinite(input.maxNumSeqs) || input.maxNumSeqs <= 0)
  ) {
    invalidPlanInputReason = `maxNumSeqs=${String(input.maxNumSeqs)} 非法（须为正整数）`;
  }

  const rawGpuUtil =
    input.gpuMemoryUtilization !== undefined && Number.isFinite(input.gpuMemoryUtilization)
      ? input.gpuMemoryUtilization
      : DEFAULT_GPU_MEMORY_UTILIZATION;
  const gpuMemoryUtilization = Math.min(0.99, Math.max(0.1, rawGpuUtil));
  const explicitInputSpecTokens =
    input.numSpecTokens !== undefined && Number.isFinite(input.numSpecTokens) && input.numSpecTokens >= 1
      ? Math.round(input.numSpecTokens)
      : undefined;
  const rawCleanSpeculativeConfig =
    input.speculativeConfig === undefined && explicitInputSpecTokens
      ? { method: defaultSpeculativeMethod(spec), num_speculative_tokens: explicitInputSpecTokens }
      : sanitizeSpeculativeConfigRecord(input.speculativeConfig);
  const rawSpeculativeMethod =
    typeof input.speculativeConfig?.method === "string" ? input.speculativeConfig.method : undefined;
  const speculativeMethod = rawCleanSpeculativeConfig
    ? inferEffectiveSpeculativeMethod(rawCleanSpeculativeConfig)
    : undefined;
  const rawSpecTokensFromCfg = rawCleanSpeculativeConfig
    ? resolveEffectiveSpeculativeTokens(rawCleanSpeculativeConfig)
    : undefined;
  const numSpecTokens = Math.max(0, Math.round(input.numSpecTokens ?? rawSpecTokensFromCfg ?? 0));
  const cleanSpeculativeConfig = (() => {
    if (!rawCleanSpeculativeConfig || explicitInputSpecTokens === undefined) {
      return rawCleanSpeculativeConfig;
    }
    const hasExplicitSt = Object.hasOwn(rawCleanSpeculativeConfig, "num_speculative_tokens");
    if (hasExplicitSt) {
      const existingSt = parseSpeculativePydanticInt(rawCleanSpeculativeConfig.num_speculative_tokens);
      if (existingSt !== undefined && existingSt >= 1 && existingSt !== explicitInputSpecTokens) {
        return { ...rawCleanSpeculativeConfig, num_speculative_tokens: explicitInputSpecTokens };
      }
      return rawCleanSpeculativeConfig;
    }
    if (speculativeMethod !== "suffix" || rawSpecTokensFromCfg !== explicitInputSpecTokens) {
      return { ...rawCleanSpeculativeConfig, num_speculative_tokens: explicitInputSpecTokens };
    }
    return rawCleanSpeculativeConfig;
  })();

  const activeWave4Features = extractWave4FeaturesFromSpec(spec);
  const hasMla = activeWave4Features.includes("MLA");
  const hasCsa2 = activeWave4Features.includes("CSA2");
  const hasKda = activeWave4Features.includes("KDA");
  const hasEngram = activeWave4Features.includes("Engram");
  // C8-MXFP (33/32 B/elem) is restricted to non-MLA FullAttentionSpec; MLA falls back to model dtype (2 B/elem)
  const kvElemBytes = kvCacheDtype === "auto" ? 2 : kvCacheDtype === "int8" ? 1 : hasMla ? 2 : 33 / 32;
  const effectiveBlockSize = resolveEffectiveBlockSizeForTopology({
    version,
    pcpSize,
    spec,
    kvCacheDtype,
    kvElemBytes,
    requestedBlockSize,
    userSpecifiedBlockSize,
    tpSize,
    numSpecTokens,
  });
  const rawMaxModelLen = isAutoMaxModelLen
    ? autoFitUpperBound
    : input.maxModelLen !== undefined && Number.isFinite(input.maxModelLen)
      ? input.maxModelLen
      : Math.min(spec.maxPosition, 32768);
  let maxModelLen = Math.max(1, Math.round(rawMaxModelLen));
  const rawBatched =
    input.maxNumBatchedTokens !== undefined && Number.isFinite(input.maxNumBatchedTokens)
      ? input.maxNumBatchedTokens
      : DEFAULT_MAX_NUM_BATCHED_TOKENS;
  const maxNumBatchedTokens = Math.max(1, Math.round(rawBatched));
  const rawSeqs =
    input.maxNumSeqs !== undefined && Number.isFinite(input.maxNumSeqs)
      ? input.maxNumSeqs
      : DEFAULT_MAX_NUM_SEQS;
  const maxNumSeqs = Math.max(1, Math.round(rawSeqs));
  const allowLongMaxModelLen = Boolean(input.allowLongMaxModelLen);
  const enforceEager = Boolean(input.enforceEager ?? false);
  const cudagraphMode: CudaGraphMode = enforceEager
    ? "NONE"
    : (input.cudagraphMode ?? (card.family === "310P" ? "NONE" : "PIECEWISE"));
  const decodeBatchSize = Math.max(1, Math.round(input.decodeBatchSize ?? 16));
  const prefillTokens = Math.max(1, Math.round(input.prefillTokens ?? 512));
  let decodeContextLen = Math.max(1, Math.round(input.decodeContextLen ?? Math.min(maxModelLen, 4096)));

  const engramCpuOffload = spec.engram?.enabled
    ? (input.engramCpuOffload ?? spec.engram.cpuOffload ?? true)
    : false;
  // AscendConfig.derive_and_validate: main@8d6180e2 checks cpu_offload=true; v0.30.0@c09d3e20 derives dp_shared_memory=True whenever MRV2 & (DP>1 || PCP>1)
  // Note: platform.py#L1650-L1657 does NOT implicitly enable MRV2 for PCP>1; PCP>1 without useV2ModelRunner triggers d4-pcp-requires-mrv2.
  const rawUseV2ModelRunner = input.useV2ModelRunner ?? input.enableModelRunnerV2;
  const userSpecifiedUseV2ModelRunner = rawUseV2ModelRunner !== undefined;
  const useV2ModelRunner = rawUseV2ModelRunner ?? version !== "v0.30.0";
  const graphCapture = planGraphCapture({
    ...captureSettings(input),
    version,
    mode: cudagraphMode,
    budget: maxNumBatchedTokens,
    sequences: maxNumSeqs,
    query: 1 + numSpecTokens,
    v2: useV2ModelRunner,
    count: input.cudagraphCaptureCount,
  });
  if (graphCapture.error) invalidPlanInputReason ??= graphCapture.error;
  const cudagraphCaptureCount = graphCapture.count;
  const engramDpSharedMemoryDerived = shouldAutoDeriveEngramDpSharedMemory({
    spec,
    version,
    engramCpuOffload,
    useV2ModelRunner,
    dpSize,
    pcpSize,
  });
  const effectiveEngramDpSharedMemory = spec.engram?.enabled
    ? spec.engram.dpSharedMemory || engramDpSharedMemoryDerived
    : false;

  // Stage 1 & 2
  const totalDeviceGiB = validTotal ? (input.totalDeviceGiB ?? card.hbmGiB) : card.hbmGiB;
  const totalHbmBytes = Math.floor(totalDeviceGiB * GIB);
  const requestedBytes = Math.floor(totalHbmBytes * gpuMemoryUtilization);
  const unbudgetedHeadroomBytes = totalHbmBytes - requestedBytes;

  // Stage 3 & Stage 6 bottleneck contiguous PP stage evaluation (ensures weights & KV come from the same PP stage)
  const sfaPath = {
    enabled: input.enableMlapo !== false,
    plainKv: kvCacheDtype === "auto",
    consumer: !!input.kvConsumer,
  };
  const evalBottleneckPp = (lenForPp: number) =>
    selectBottleneckPpStage({
      sfaPath,
      spec,
      card,
      version,
      weightPrecision,
      weightNzMode,
      tpSize,
      ppSize,
      dpSize,
      ...(dpLocalSize !== undefined ? { dpLocalSize } : {}),
      pcpSize,
      dcpSize,
      epWorldSize,
      enableEp,
      ...(input.enableSharedExpertDp !== undefined
        ? { enableSharedExpertDp: input.enableSharedExpertDp }
        : {}),
      ...(input.enableEplb !== undefined ? { enableEplb: input.enableEplb } : {}),
      ...(input.dynamicEplb !== undefined ? { dynamicEplb: input.dynamicEplb } : {}),
      ...(input.numRedundantExperts !== undefined && input.numRedundantExperts > 0
        ? { numRedundantExperts: Math.trunc(input.numRedundantExperts) }
        : {}),
      engramCpuOffload,
      engramDpSharedMemory: effectiveEngramDpSharedMemory,
      useV2ModelRunner,
      kvElemBytes,
      effectiveBlockSize,
      maxModelLen: lenForPp,
      maxNumSeqs,
      maxNumBatchedTokens,
      numSpecTokens,
      ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
      ...(cleanSpeculativeConfig !== undefined ? { speculativeConfig: cleanSpeculativeConfig } : {}),
      ...(input.quantPrecisionMap !== undefined ? { quantPrecisionMap: input.quantPrecisionMap } : {}),
      ...(input.draftModelSpec !== undefined ? { draftModelSpec: input.draftModelSpec } : {}),
      ...(input.draftWeightPrecision !== undefined
        ? { draftWeightPrecision: input.draftWeightPrecision }
        : {}),
    });
  let bottleneckPp = evalBottleneckPp(maxModelLen);
  let w = bottleneckPp.w;
  let kvState = bottleneckPp.kvState;
  let localLayersPerRank = bottleneckPp.stage.layers.length;
  let localKvHeadsPerRank = kvState.localKvHeadsPerRank;

  // Stage 4: profile_run torch peak
  const act = computeProfileRunTorchPeak({
    graphCapture,
    numSpecTokens,
    speculativeMethod,
    dcpSize,
    quantPrecisionMap: input.quantPrecisionMap,
    spec,
    card,
    version,
    weightPrecision,
    tpSize,
    ppSize,
    dpSize,
    pcpSize,
    enableEp,
    maxNumBatchedTokens,
    maxNumSeqs,
  });

  // Stage 5: non_torch_increase via hcclAccounting single source of truth
  const hcclEstimate = estimateHcclDomainMemory(
    {
      hardwareFamily: card.family,
      tpSize,
      ppSize,
      dpSize,
      pcpSize,
      dcpSize,
      isMoe: moe.isMoe,
      enableExpertParallel: enableEp,
      ...(spec.engram?.enabled
        ? {
            engramEnabled: true,
            engramDpSharedMemory: engramCpuOffload && effectiveEngramDpSharedMemory,
            etpSize: w.engramEtpSize,
          }
        : {}),
      ...(input.enableEplb !== undefined ? { enableEplb: input.enableEplb } : {}),
      ...(input.dynamicEplb !== undefined ? { dynamicEplb: input.dynamicEplb } : {}),
    },
    version,
  );
  const nonTorch = computeNonTorchIncrease({
    paths: act.paths,
    card,
    hccl: hcclEstimate,
    isMoe: moe.isMoe,
    enableEp,
    worldSize,
    ...(input.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: input.hcclBuffsizeMiB } : {}),
  });
  if (spec.engram?.enabled) {
    nonTorch.notes.push(
      engramCpuOffload && effectiveEngramDpSharedMemory
        ? `Engram 通信域（engram_dp_shared_memory=true${engramDpSharedMemoryDerived ? "，MRV2 自动推导" : ""}）：etp 建 HCCL 域（ETP=${w.engramEtpSize}），edp 走 Gloo + /dev/shm 共享内存，不额外消耗 HCCL edp 缓冲。`
        : effectiveEngramDpSharedMemory
          ? `Engram 通信域（dp_shared_memory=true 与 cpu_offload=false 校验冲突，未进入 /dev/shm Gloo 共享）：按未卸载状态将 etp (ETP=${w.engramEtpSize}) 与 edp 纳入 hcclAccounting 去重核算。`
          : `Engram 通信域（engram_dp_shared_memory=false）：已将 etp (ETP=${w.engramEtpSize}) 与 edp 纳入 hcclAccounting 去重核算。`,
    );
  }

  // Stage 6: KV cache pool (+ KDA fixed recurrent state reservation)
  // Evaluate every PP stage independently so heterogeneous PP takes min concurrency & worst OOM status across all stages
  const scaleKv = (v: number): number =>
    v <= 0 ? 0 : card.halvesKvForWorkspace ? Math.floor(v / 2) : Math.floor(v);
  // Under DCP > 1, each physical block on a rank holds effectiveBlockSize local main-KV slots,
  // while 1 virtual block spans effectiveBlockSize * dcpSize global tokens (block_table.py#L251-L275).
  const virtualBlockTokens = effectiveBlockSize * dcpSize;
  const oomSeverityRank: Record<KvOomStatus, number> = {
    fits: 0,
    tight_budget_oom_risk: 1,
    insufficient_for_single_max_len_seq: 2,
    non_kv_exceeds_budget: 3,
    weights_plus_activation_exceed_budget: 4,
    weights_exceed_budget: 5,
  };

  const evaluateStageCapacity = (stageW: WeightBreakdownResult, stageKv: PerRankKvAndStateResult) => {
    const sRawKvLow = requestedBytes - (stageW.highBytes + act.highBytes + nonTorch.highBytes);
    const sRawKvPoint = requestedBytes - (stageW.pointBytes + act.pointBytes + nonTorch.pointBytes);
    const sRawKvHigh = requestedBytes - (stageW.lowBytes + act.lowBytes + nonTorch.lowBytes);
    const sKvPoolLow = scaleKv(sRawKvLow);
    const sKvPoolPoint = scaleKv(sRawKvPoint);
    const sKvPoolHigh = scaleKv(sRawKvHigh);
    const sKvBytesPerBlock =
      stageKv.explicitPoolBytesPerBlock ??
      Math.round(
        stageKv.localMainKvBytesPerSlot * effectiveBlockSize +
          stageKv.perTokenIndexerKvBytes * virtualBlockTokens,
      );
    const sPagedLow = Math.max(0, sKvPoolLow - stageKv.totalFixedLinearStateBytes);
    const sPagedPoint = Math.max(0, sKvPoolPoint - stageKv.totalFixedLinearStateBytes);
    const sPagedHigh = Math.max(0, sKvPoolHigh - stageKv.totalFixedLinearStateBytes);
    const sRawBlocksLow = sKvBytesPerBlock > 0 ? Math.floor(sPagedLow / sKvBytesPerBlock) : 0;
    const sRawBlocksPoint = sKvBytesPerBlock > 0 ? Math.floor(sPagedPoint / sKvBytesPerBlock) : 0;
    const sRawBlocksHigh = sKvBytesPerBlock > 0 ? Math.floor(sPagedHigh / sKvBytesPerBlock) : 0;
    const sUsableLow = sKvBytesPerBlock > 0 ? Math.max(0, sRawBlocksLow - 1) : 0;
    const sUsablePoint = sKvBytesPerBlock > 0 ? Math.max(0, sRawBlocksPoint - 1) : 0;
    const sUsableHigh = sKvBytesPerBlock > 0 ? Math.max(0, sRawBlocksHigh - 1) : 0;
    const sBlocksPerMaxSeq =
      sKvBytesPerBlock > 0 ? admissionBlocks(stageKv, maxModelLen, virtualBlockTokens) : 0;

    const stageConc = (usableBlocks: number, poolBytes: number): number => {
      const pagedCap = sBlocksPerMaxSeq > 0 ? usableBlocks / sBlocksPerMaxSeq : Number.POSITIVE_INFINITY;
      const linearCap =
        !stageKv.linearStatePooledInBlocks && stageKv.perSeqFixedLinearStateBytes > 0
          ? poolBytes / stageKv.perSeqFixedLinearStateBytes
          : Number.POSITIVE_INFINITY;
      const cap = Math.min(pagedCap, linearCap);
      return Number.isFinite(cap) ? cap : 0;
    };
    const sMaxConcLow = stageConc(sUsableLow, sKvPoolLow);
    const sMaxConcPoint = stageConc(sUsablePoint, sKvPoolPoint);
    const sMaxConcHigh = stageConc(sUsableHigh, sKvPoolHigh);

    const sUnpooledLinearMin = stageKv.linearStatePooledInBlocks
      ? 0
      : Math.max(stageKv.totalFixedLinearStateBytes, stageKv.perSeqFixedLinearStateBytes);
    const sMinSingleSeq =
      (sBlocksPerMaxSeq > 0 ? (sBlocksPerMaxSeq + 1) * sKvBytesPerBlock : 0) + sUnpooledLinearMin;
    let sOom: KvOomStatus = "fits";
    if (stageW.lowBytes >= requestedBytes) {
      sOom = "weights_exceed_budget";
    } else if (stageW.pointBytes + act.pointBytes >= requestedBytes) {
      sOom = "weights_plus_activation_exceed_budget";
    } else if (sRawKvPoint <= 0) {
      sOom = "non_kv_exceeds_budget";
    } else if ((sBlocksPerMaxSeq > 0 && sUsablePoint < sBlocksPerMaxSeq) || sKvPoolPoint < sMinSingleSeq) {
      sOom = "insufficient_for_single_max_len_seq";
    } else if (
      sRawKvLow <= 0 ||
      (sBlocksPerMaxSeq > 0 && sUsableLow < sBlocksPerMaxSeq) ||
      sKvPoolLow < sMinSingleSeq
    ) {
      sOom = "tight_budget_oom_risk";
    }
    return {
      sKvPoolLow,
      sKvPoolPoint,
      sKvPoolHigh,
      sKvBytesPerBlock,
      sRawBlocksLow,
      sRawBlocksPoint,
      sRawBlocksHigh,
      sUsableLow,
      sUsablePoint,
      sUsableHigh,
      sBlocksPerMaxSeq,
      sMaxConcLow,
      sMaxConcPoint,
      sMaxConcHigh,
      sOom,
    };
  };

  if (isAutoMaxModelLen) {
    let lo = 1;
    let hi = autoFitUpperBound;
    let bestFitLen = 0;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const fitsAllStages = bottleneckPp.allStages.every((st) => {
        if (st.w.lowBytes >= requestedBytes || st.w.pointBytes + act.pointBytes >= requestedBytes)
          return false;
        const rawPt = requestedBytes - (st.w.pointBytes + act.pointBytes + nonTorch.pointBytes);
        if (rawPt <= 0) return false;
        const poolPt = scaleKv(rawPt);
        const bBytes =
          st.kvState.explicitPoolBytesPerBlock ??
          Math.round(
            st.kvState.localMainKvBytesPerSlot * effectiveBlockSize +
              st.kvState.perTokenIndexerKvBytes * virtualBlockTokens,
          );
        const bPerSeq = bBytes > 0 ? admissionBlocks(st.kvState, mid, virtualBlockTokens) : 0;
        const usablePt =
          bBytes > 0
            ? Math.max(0, Math.floor((poolPt - st.kvState.totalFixedLinearStateBytes) / bBytes) - 1)
            : 0;
        const unpooledMin = st.kvState.linearStatePooledInBlocks
          ? 0
          : Math.max(st.kvState.totalFixedLinearStateBytes, st.kvState.perSeqFixedLinearStateBytes);
        const minSeqBytes = (bPerSeq > 0 ? (bPerSeq + 1) * bBytes : 0) + unpooledMin;
        return poolPt >= minSeqBytes && (bPerSeq === 0 || usablePt >= bPerSeq);
      });
      if (fitsAllStages) {
        bestFitLen = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (bestFitLen >= 1) {
      maxModelLen = bestFitLen;
      bottleneckPp = evalBottleneckPp(maxModelLen);
      w = bottleneckPp.w;
      kvState = bottleneckPp.kvState;
      localLayersPerRank = bottleneckPp.stage.layers.length;
      localKvHeadsPerRank = kvState.localKvHeadsPerRank;
      decodeContextLen = Math.max(1, Math.round(input.decodeContextLen ?? Math.min(maxModelLen, 4096)));
    }
  }

  const allStageCaps = bottleneckPp.allStages.map((st) => ({
    stage: st.stage,
    w: st.w,
    kvState: st.kvState,
    cap: evaluateStageCapacity(st.w, st.kvState),
  }));
  const ppStageSlices: PpStageCapacitySlice[] = allStageCaps.map((entry) => {
    const layerCount = entry.stage.layers.length;
    const layerStart = layerCount > 0 ? entry.stage.layers[0]!.index : spec.numLayers;
    const layerEnd = layerCount > 0 ? entry.stage.layers[layerCount - 1]!.index : spec.numLayers - 1;
    return {
      stageIndex: entry.stage.stageIndex,
      oomStatus: entry.cap.sOom,
      isBottleneck: entry.stage.stageIndex === bottleneckPp.stage.stageIndex,
      layerStart,
      layerEnd,
      layerCount,
      hasEmbedding: entry.stage.stageIndex === 0 && layerCount > 0,
      hasLmHead: entry.stage.stageIndex === entry.stage.stageCount - 1 && layerCount > 0,
      wLowBytes: entry.w.lowBytes,
      wPointBytes: entry.w.pointBytes,
      wHighBytes: entry.w.highBytes,
      weightAnatomy: entry.w.anatomy,
      kvPoolLowBytes: entry.cap.sKvPoolLow,
      kvPoolPointBytes: entry.cap.sKvPoolPoint,
      kvPoolHighBytes: entry.cap.sKvPoolHigh,
      fixedLinearStateBytes: entry.kvState.totalFixedLinearStateBytes,
      kvBytesPerBlock: entry.cap.sKvBytesPerBlock,
      layout: pageLayout(entry.kvState, virtualBlockTokens),
      perSeqFixedLinearStateBytes: entry.kvState.linearStatePooledInBlocks
        ? 0
        : entry.kvState.perSeqFixedLinearStateBytes,
      blocksPerMaxSeq: entry.cap.sBlocksPerMaxSeq,
    };
  });
  const primaryCap =
    allStageCaps.find((entry) => entry.stage.stageIndex === bottleneckPp.stage.stageIndex)?.cap ??
    allStageCaps[0]!.cap;

  const kvPoolLowBytes = primaryCap.sKvPoolLow;
  const kvPoolPointBytes = primaryCap.sKvPoolPoint;
  const kvPoolHighBytes = primaryCap.sKvPoolHigh;
  const kvBytesPerTokenPerRank = kvState.perTokenPagedKvBytes;
  const perSeqFixedLinearStateBytes = kvState.perSeqFixedLinearStateBytes;
  const totalFixedLinearStateBytes = kvState.totalFixedLinearStateBytes;
  const kvBytesPerBlock = primaryCap.sKvBytesPerBlock;
  const rawBlocksLow = primaryCap.sRawBlocksLow;
  const rawBlocksHigh = primaryCap.sRawBlocksHigh;
  const usableBlocksLow = primaryCap.sUsableLow;
  const usableBlocksPoint = primaryCap.sUsablePoint;
  const usableBlocksHigh = primaryCap.sUsableHigh;
  // Heterogeneous PP: global paged KV token slots take the minimum across PP stages that actually hold paged attention
  // (ignoring pure linear-state stages whose sKvBytesPerBlock === 0).
  const pagedStageCaps = allStageCaps.filter((e) => e.cap.sKvBytesPerBlock > 0);
  const totalKvTokenSlotsLow =
    pagedStageCaps.length > 0
      ? Math.min(...pagedStageCaps.map((e) => e.cap.sUsableLow)) * virtualBlockTokens
      : 0;
  const totalKvTokenSlotsPoint =
    pagedStageCaps.length > 0
      ? Math.min(...pagedStageCaps.map((e) => e.cap.sUsablePoint)) * virtualBlockTokens
      : 0;
  const totalKvTokenSlotsHigh =
    pagedStageCaps.length > 0
      ? Math.min(...pagedStageCaps.map((e) => e.cap.sUsableHigh)) * virtualBlockTokens
      : 0;
  const blocksPerMaxSeq = primaryCap.sBlocksPerMaxSeq;

  // Whole-system full-length concurrency is capped by the tightest PP stage
  const maxConcLow = Math.min(...allStageCaps.map((e) => e.cap.sMaxConcLow));
  const maxConcPoint = Math.min(...allStageCaps.map((e) => e.cap.sMaxConcPoint));
  const maxConcHigh = Math.min(...allStageCaps.map((e) => e.cap.sMaxConcHigh));
  const concurrencyLimitingStage = allStageCaps.reduce((minEntry, cur) =>
    cur.cap.sMaxConcPoint < minEntry.cap.sMaxConcPoint ? cur : minEntry,
  );
  const oomStatus: KvOomStatus = allStageCaps.reduce<KvOomStatus>(
    (worst, cur) => (oomSeverityRank[cur.cap.sOom] > oomSeverityRank[worst] ? cur.cap.sOom : worst),
    "fits",
  );

  // Stage 7: Post-KV ACLGraph & 150 MiB safety redundancy paid from 1 - u headroom
  const acl = computeAclGraphRange({
    graphCapture,
    spec,
    card,
    cudagraphMode,
    cudagraphCaptureCount,
    enforceEager,
    isMoe: moe.isMoe,
  });
  if (graphCapture.source === "configured" || graphCapture.source === "automatic")
    acl.notes.push(
      `目标模型按 ${graphCapture.mixedTokens.length} 档混合、${graphCapture.decodeTokens.length} 档独立解码估算，未包含 LoRA、序列并行对齐和额外草稿图。录图档位与图显存估算分别计算。`,
    );
  const draftGather =
    version === "v0.30.0" &&
    !useV2ModelRunner &&
    card.family === "A3" &&
    dpSize > 1 &&
    enableEp &&
    ppSize === 1 &&
    pcpSize === 1 &&
    dcpSize === 1 &&
    isExplicitMtpMethod(speculativeMethod) &&
    !input.speculativeConfig?.parallel_drafting
      ? draftGatherPressure(spec, maxNumBatchedTokens, maxNumSeqs, tpSize, numSpecTokens)
      : undefined;
  if (draftGather)
    acl.notes.push(
      `运行期压力 [I]。MRv1 的空闲 DP 若按 ${maxNumBatchedTokens} 个 token 补齐，MTP 的词表聚合可能从试跑的 ${draftGather.profileRows} 行增至 ${draftGather.rows} 行。按 16 位常规 TP 聚合，单份 ${(draftGather.gatherBytes / MIB).toFixed(1)} MiB，含本地分片和重排临时副本约 ${(draftGather.reshapePeakBytes / MIB).toFixed(1)} MiB。仅供负载风险排查，未重复计入启动 KV 预算。`,
    );
  const redundancyBufferBytes = HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB * MIB;
  const stage7Low = acl.lowBytes + redundancyBufferBytes;
  const stage7Point = acl.pointBytes + redundancyBufferBytes;
  const stage7High = acl.highBytes + redundancyBufferBytes;

  const headroomStatus: HeadroomStatus =
    stage7Low > unbudgetedHeadroomBytes ? "overflow" : stage7High > unbudgetedHeadroomBytes ? "risk" : "safe";

  const v030Worker = `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/worker/worker.py`;
  const v030Worker310p = `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/_310p/worker_310p.py`;

  const stage6Notes: string[] = [];
  if (kvState.v4) {
    const layout = kvState.v4,
      pages = v4Blocks(layout, maxModelLen);
    stage6Notes.push(
      `DeepSeek V4 · ${layout.c4} 层 CSA 4:1，${layout.c128} 层 HCA 128:1。共享池每块 ${layout.slots} 组槽，${layout.bytesPerBlock.toLocaleString()} B。按标准布局和最多 ${layout.inFlight} 个在途 token 估算，每请求长历史 ${pages.c4} + ${pages.c128} 块，滑窗 ${pages.swa} 块，压缩状态 ${pages.state4} + ${pages.state128} 块。物理分配随引擎版本和调度策略变化。`,
    );
  } else if (kvState.cedKvSourceCount !== undefined) {
    stage6Notes.push(
      `CED/YOCO 跨层共享 KV（vllm_ascend/models/deepseek_v41/cache_config.py）：本段仅 ${kvState.cedKvSourceCount} 个全局 KV 来源层产出长历史主 KV + 稀疏索引 K（前半 2:1 压缩、后半 1:1，裸主+索引约 ${kvState.cedUnpaddedBytesPerToken ?? 0} B/tok${kvState.usesA5PackedCedCache ? "，A5 FP4+BF16 打包布局" : "，BF16 主 KV + INT8 索引"}），按 4 槽与 SWA 滑窗 / 压缩环复用对齐后单块 ${kvBytesPerBlock.toLocaleString()} B（折合 ${kvBytesPerTokenPerRank} B/tok）；单请求准入共需 ${blocksPerMaxSeq} 块（含长历史 ${Math.ceil(maxModelLen / virtualBlockTokens)} 块 + 压缩环与滑窗组 ${kvState.sharedPoolExtraBlocksPerSeq ?? 0} 块）。`,
    );
  } else if (kvState.qsa) {
    const q = kvState.qsa;
    stage6Notes.push(
      `QSA 与 GDN 共享缓存。每块 ${q.slots} 个槽，每槽 ${q.mainBytes} B 主缓存、${q.indexBytes} B 压缩索引和 ${q.ringBytes} B 环形缓冲，另有 ${q.pleBytes} B 独立 PLE 卷积状态。单请求按 ${blocksPerMaxSeq - q.extraBlocks} 块长历史和 ${q.extraBlocks} 块固定状态估算，包含 ${q.gdnGroups} 组 GDN、${q.pleGroups} 组 PLE 与原始索引环。未重复预留线性状态。`,
    );
  } else if (kvState.hybrid) {
    const g = kvState.hybrid;
    stage6Notes.push(
      `${linearName} 与全注意力共用物理块。每块 ${g.slots} 个槽，按 ${effectiveBlockSize} 个 token 对齐。每请求 ${g.fullGroups} 组全注意力占 ${blocksPerMaxSeq - g.extraBlocks} 块，${g.stateGroups} 组 ${linearName} 占 ${g.extraBlocks} 块。按 mamba_cache_mode=none 估算，未重复预留线性状态。`,
    );
  } else if (kvState.linearStatePooledInBlocks) {
    stage6Notes.push(
      `GLM-Next KPool 双页类统一块池（vllm_ascend/models/glm5next/cache_config.py）：逻辑净载荷 ${kvState.glmKpoolUnpaddedBytesPerToken ?? 0} B/tok，经主状态槽（MLA 潜向量与 KDA 线性状态对齐）+ 小页槽（KPool 索引与尾环对齐）物理页填充后单块 ${kvBytesPerBlock.toLocaleString()} B（折合 ${kvBytesPerTokenPerRank} B/tok）；单请求准入共需 ${blocksPerMaxSeq} 块（含长历史 ${Math.ceil(maxModelLen / virtualBlockTokens)} 块 + 尾环与 KDA 状态组 ${kvState.sharedPoolExtraBlocksPerSeq ?? 0} 块）。`,
    );
  } else if (hasMla) {
    const mlaA = kvState.primaryFullAttn;
    const vDim = mlaA.vHeadDim ?? 128;
    const equivMha = 2 * mlaA.numHeads * vDim * kvElemBytes;
    const ratio =
      kvState.latentBytesPerTokenPerLayer > 0 ? equivMha / kvState.latentBytesPerTokenPerLayer : 1;
    stage6Notes.push(
      `MLA 潜向量压缩：单层每 token = ${mlaSlotFormula(mlaA, kvElemBytes)} = ${kvState.latentBytesPerTokenPerLayer} B（较等效 MHA ${equivMha.toLocaleString()} B 压缩 ${ratio.toFixed(1)}×）；` +
        `单潜向量头（num_kv_heads_effective=1）在 TP=${tpSize} 下每卡全量复制，${dcpSize > 1 ? `经 DCP=${dcpSize} 沿序列轴切分后单卡均摊 ${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/tok` : `开启 DCP>1 方可沿序列轴切分（当前单卡 ${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/tok）`}。`,
    );
  }
  if (spec.layers.some((l) => l.attention.reusedIndexFrom !== undefined)) {
    const shared = spec.layers.filter((l) => l.attention.reusedIndexFrom !== undefined).length;
    stage6Notes.push(
      `IndexCache 仅复用入选位置。主干 ${spec.numLayers - shared} 层独立索引，${shared} 层复用，每一层均独立存储 MLA 主 KV。MTP 层单独索引。`,
    );
  } else if (hasCsa2 && !kvState.v4 && kvState.cedKvSourceCount === undefined) {
    const dsaA = kvState.primaryFullAttn;
    const kpoolTxt = (dsaA.indexKpool ?? 1) > 1 ? `（含 KPool ${dsaA.indexKpool}:1 池化压缩）` : "";
    stage6Notes.push(
      indexerLayout && indexerLayout.basis !== "unsupported"
        ? `全模型稀疏索引器共有 ${indexerLayout.owners} 层独立保存索引，${indexerLayout.reused} 层复用。INT8 索引 ${indexerLayout.int8} 层，合计每 token ${indexerLayout.bytesPerToken} B（含缩放值）。`
        : `CSA2/DSA 稀疏索引器缓存，除主 KV/潜向量外，每个索引层每 token 额外保存 ${kvState.indexerBytesPerTokenPerLayer} B 索引器 k_cache${kpoolTxt}（index_head_dim=${dsaA.indexHeadDim ?? 128}, index_n_heads=${dsaA.indexNumHeads ?? 64}, top-k=${dsaA.sparseTopK ?? 2048}）。`,
    );
  }
  if (hasKda && !kvState.linearStatePooledInBlocks) {
    stage6Notes.push(
      `KDA 混合状态拆账：每卡 ${kvState.localLinearLayerCount} 层线性注意力单状态块 ${(kvState.singleBlockFixedLinearStateBytes / MIB).toFixed(2)} MiB × ${kvState.linearStateBlocksPerSeq} 块/seq${numSpecTokens > 0 ? `（含 1 + num_spec_tokens=${numSpecTokens} 完整状态块）` : ""} = ${(perSeqFixedLinearStateBytes / MIB).toFixed(2)} MiB/seq（按 max_num_seqs=${maxNumSeqs} 预留 ${(totalFixedLinearStateBytes / GIB).toFixed(2)} GiB，与 max_model_len 无关）；仅 ${kvState.localFullAttnLayerCount} 层全注意力消耗按 token 分页 KV = ${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/tok。`,
    );
  }
  if (!hasMla && !hasKda && !kvState.v4) {
    stage6Notes.push(
      dcpSize > 1
        ? `每卡 2 × ${localLayersPerRank} 层 × ${localKvHeadsPerRank} 本地 KV 头 × head_dim=${kvState.primaryFullAttn.headDim} × ${kvElemBytes} B ÷ DCP(${dcpSize}) = ${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/全局tok；单卡物理槽 ${(kvState.localMainKvBytesPerSlot / KIB).toFixed(1)} KiB × ${effectiveBlockSize} 槽 = ${(kvBytesPerBlock / MIB).toFixed(3)} MiB/块（跨 ${virtualBlockTokens} 全局tok）。`
        : `每卡 2 × ${localLayersPerRank} 层 × ${localKvHeadsPerRank} 本地 KV 头 × head_dim=${kvState.primaryFullAttn.headDim} × ${kvElemBytes} B = ${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/tok；${effectiveBlockSize}-tok 块 = ${(kvBytesPerBlock / MIB).toFixed(3)} MiB。`,
    );
  }
  stage6Notes.push(
    kvBytesPerBlock > 0
      ? `可用块数区间 [${usableBlocksLow}, ${usableBlocksHigh}]（点估 ${usableBlocksPoint} 块，已扣 1 个 BlockPool null block），整机 ${maxModelLen} 上下文并发 [${maxConcLow.toFixed(2)}x, ${maxConcHigh.toFixed(2)}x]${allStageCaps.length > 1 && concurrencyLimitingStage.stage.stageIndex !== bottleneckPp.stage.stageIndex ? `（由 PP Stage ${concurrencyLimitingStage.stage.stageIndex} 封顶）` : ""}。`
      : `当前最重段无按 token 分页 KV 块，整机满长并发受全 PP 阶段取最小约束 [${maxConcLow.toFixed(2)}x, ${maxConcHigh.toFixed(2)}x]${allStageCaps.length > 1 && concurrencyLimitingStage.stage.stageIndex !== bottleneckPp.stage.stageIndex ? `（由 PP Stage ${concurrencyLimitingStage.stage.stageIndex} 分页/状态上限封顶）` : "（与上下文长度无关）"}。`,
  );
  if (card.halvesKvForWorkspace) {
    stage6Notes.push("Atlas 300I DUO (310P) 源码 worker_310p.py 将剩余预算 // 2 留作算子工作区。");
  }

  const blockBytesBreakdown = kvState.v4
    ? `按共享池分配，单请求 ${blocksPerMaxSeq} 块，预留 1 个空块`
    : dcpSize > 1
      ? `全局 ${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/tok × ${virtualBlockTokens} 全局tok/块 = 物理 ${(kvBytesPerBlock / effectiveBlockSize / KIB).toFixed(1)} KiB/槽 × ${effectiveBlockSize} 本地槽/块，扣 1 null block`
      : `${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/tok × ${effectiveBlockSize} tok/块，扣 1 null block`;
  const stage6Formula =
    kvBytesPerBlock > 0
      ? `[预算 − (第3+4+5级)]${card.halvesKvForWorkspace ? " ÷ 2 (310P)" : ""}${totalFixedLinearStateBytes > 0 ? ` − 线性固定态 ${(totalFixedLinearStateBytes / GIB).toFixed(2)} GiB` : ""} ÷ ${(kvBytesPerBlock / MIB).toFixed(3)} MiB/块（${blockBytesBreakdown}）`
      : `[预算 − (第3+4+5级)] ÷ ${(perSeqFixedLinearStateBytes / MIB).toFixed(2)} MiB/seq（纯线性递推状态，0 B/tok 分页 KV）`;

  const stages: DeployPlanReport["stages"] = [
    {
      stageIndex: 1,
      id: "total_hbm",
      title: "第 1 级 · 单逻辑 NPU 总显存（init_snapshot）",
      lowBytes: totalHbmBytes,
      highBytes: totalHbmBytes,
      pointEstimateBytes: totalHbmBytes,
      formula: `${totalDeviceGiB} GiB × 1024³ B`,
      evidenceLevel: "C",
      sources: [`${v030Worker}#L460-L463`, ...card.sources],
      notes: [
        card.specNote,
        input.totalDeviceGiB !== undefined && validTotal
          ? `本方案按每个逻辑设备可见总量 ${totalDeviceGiB} GiB 试算，未改变硬件标称规格。`
          : "未指定运行时可见总量，暂按标称值估算。实际预算可能更低。",
        "运行时 torch.npu.mem_get_info() 返回扣除系统/驱动预留后的设备可见总量，并区分标称十进制 GB 与二进制 GiB。",
      ],
    },
    {
      stageIndex: 2,
      id: "budget_split",
      title: "第 2 级 · 实例预算与预算外 1−u 余量切分",
      lowBytes: requestedBytes,
      highBytes: requestedBytes,
      pointEstimateBytes: requestedBytes,
      formula: `预算 = ${totalDeviceGiB} GiB × ${gpuMemoryUtilization.toFixed(2)} = ${(requestedBytes / GIB).toFixed(2)} GiB；预算外 1−u = ${(unbudgetedHeadroomBytes / GIB).toFixed(2)} GiB`,
      evidenceLevel: "C",
      sources: [
        `${v030Worker}#L461-L473`,
        `vllm@${VERIFIED_COMMITS.vllmV030}:vllm/config/cache.py#L103-L126`,
      ],
      notes: [
        `v0.30.0 CacheConfig 默认 gpu_memory_utilization=0.92；启动前若 init_snapshot.free_memory < requested_memory 会当场抛 ValueError。`,
        `预算外 ${(unbudgetedHeadroomBytes / GIB).toFixed(2)} GiB 专门承接快照前已有占用、第 7 级 ACLGraph 录图与运行期延迟缓冲。`,
      ],
    },
    {
      stageIndex: 3,
      id: "weights_per_rank",
      title: "第 3 级 · 单卡常驻模型权重（load_model）",
      lowBytes: w.lowBytes,
      highBytes: w.highBytes,
      pointEstimateBytes: w.pointBytes,
      formula: w.formula,
      evidenceLevel: spec.id.startsWith("skeleton-") || w.nzApplied ? "I" : "D",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/worker/model_runner_v1.py#L4372-L4478`,
        "wiki:hf-model-anatomy",
        "wiki:quantization",
      ],
      notes: w.notes,
    },
    {
      stageIndex: 4,
      id: "profile_run_torch_peak",
      title: "第 4 级 · 试跑激活与算子工作区峰值（profile_run torch_peak_increase）",
      lowBytes: act.lowBytes,
      highBytes: act.highBytes,
      pointEstimateBytes: act.pointBytes,
      formula: act.formula,
      evidenceLevel: "I",
      sources: [`${v030Worker}#L601-L623`, "wiki:kv-cache-memory-profiling"],
      notes: act.notes,
    },
    {
      stageIndex: 5,
      id: "non_torch_increase",
      title: "第 5 级 · 非 Torch 增量（含已具象化 HCCL 缓冲与 CANN 上下文）",
      lowBytes: nonTorch.lowBytes,
      highBytes: nonTorch.highBytes,
      pointEstimateBytes: nonTorch.pointBytes,
      formula: nonTorch.formula,
      evidenceLevel: "I",
      sources: [...hcclEstimate.profileRunOverlap.anchors],
      notes: nonTorch.notes,
    },
    {
      stageIndex: 6,
      id: "kv_cache_pool",
      title: hasKda
        ? `第 6 级 · 可用 KV Cache 分页池 + ${linearName} 固定递推状态池`
        : "第 6 级 · 可用 KV Cache 块池与物理分页切分",
      lowBytes: kvPoolLowBytes,
      highBytes: kvPoolHighBytes,
      pointEstimateBytes: kvPoolPointBytes,
      formula: stage6Formula,
      evidenceLevel: spec.id.startsWith("skeleton-") ? "I" : "D",
      sources: [
        `${v030Worker}#L634-L666`,
        ...(card.halvesKvForWorkspace ? [`${v030Worker310p}#L140-L153`] : []),
        ...(hasMla
          ? [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/attention/mla_v1.py#L126-L154`]
          : []),
        ...(hasCsa2
          ? [`vllm-ascend@${VERIFIED_COMMITS.vllmAscendV030}:vllm_ascend/attention/sfa_v1.py#L870-L885`]
          : []),
        ...(hasKda
          ? [`vllm@${VERIFIED_COMMITS.vllmV030}:vllm/model_executor/layers/mamba/mamba_utils.py#L298-L321`]
          : []),
        `vllm@${VERIFIED_COMMITS.vllmV030}:vllm/v1/core/kv_cache_utils.py#L2386-L2403`,
      ],
      notes: stage6Notes,
    },
    {
      stageIndex: 7,
      id: "post_kv_aclgraph_and_headroom",
      title: "第 7 级 · 切完 KV 后的 ACLGraph 录图与 150 MiB 裕度（预算外 1−u 支付）",
      lowBytes: stage7Low,
      highBytes: stage7High,
      pointEstimateBytes: stage7Point,
      formula:
        `ACLGraph [${(acl.lowBytes / GIB).toFixed(2)}, ${(acl.highBytes / GIB).toFixed(2)}] GiB + 150 MiB 裕度` +
        ` vs 预算外 1−u = ${(unbudgetedHeadroomBytes / GIB).toFixed(2)} GiB`,
      evidenceLevel: "I",
      sources: [`${v030Worker}#L879-L950`, "wiki:kv-cache-memory-profiling"],
      notes: acl.notes,
    },
  ];

  const roofline = computeRoofline({
    spec,
    card,
    weightInfo: w,
    weightPrecision,
    kvElemBytes,
    kvState,
    tpSize,
    dpSize,
    pcpSize,
    dcpSize,
    epWorldSize,
    enableEp,
    prefillTokens,
    decodeBatchSize,
    decodeContextLen,
  });

  const q1 = collectQ1Findings({
    quantPrecisionMap: input.quantPrecisionMap,
    spec,
    card,
    version,
    weightPrecision,
    ...(input.activationDtype !== undefined ? { activationDtype: input.activationDtype } : {}),
    kvCacheDtype,
    requestedBlockSize,
    effectiveBlockSize,
    userSpecifiedBlockSize,
    weightNzMode,
    tpSize,
    ppSize,
    dpSize,
    pcpSize,
    dcpSize,
    epWorldSize,
    enableEp,
    ...(input.enableEplb !== undefined ? { enableEplb: input.enableEplb } : {}),
    ...(input.dynamicEplb !== undefined ? { dynamicEplb: input.dynamicEplb } : {}),
    ...(input.numRedundantExperts !== undefined && input.numRedundantExperts > 0
      ? { numRedundantExperts: Math.trunc(input.numRedundantExperts) }
      : {}),
    engramCpuOffload,
    engramDpSharedMemoryDerived,
    tablePrecisions: input.quantPrecisionMap?.conditionalTables,
    localDp: dpLocalSize,
    useV2ModelRunner,
    userSpecifiedUseV2ModelRunner,
    gpuMemoryUtilization,
    maxModelLen,
    ...(isAutoMaxModelLen ? { isAutoMaxModelLen: true } : {}),
    maxNumBatchedTokens,
    maxNumSeqs,
    allowLongMaxModelLen,
    invalidPlanInputReason,
    cudagraphMode,
    enforceEager,
    oomStatus,
    headroomStatus,
    hasMla,
    hasCsa2,
    hasKda,
    numSpecTokens,
    ...(cleanSpeculativeConfig ? { speculativeConfig: cleanSpeculativeConfig } : {}),
    ...(input.speculativeConfig ? { rawSpeculativeConfig: input.speculativeConfig } : {}),
    ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
    ...(rawSpeculativeMethod !== undefined ? { rawSpeculativeMethod } : {}),
  });

  if (input.indexerKvDtype && indexerLayout) {
    const unavailable = indexerLayout.basis === "unsupported";
    const none = !indexerLayout.int8;
    if (unavailable || none || indexerLayout.basis === "unfiltered")
      q1.warnings.push({
        id: unavailable
          ? "calc-indexer-c8-unmodeled"
          : none
            ? "calc-indexer-c8-empty"
            : "calc-indexer-c8-assumed",
        severity: "warn",
        title: unavailable
          ? "当前架构的索引缓存 INT8 尚未建模"
          : none
            ? "量化描述中没有命中 INT8 索引缓存的层"
            : "按全部独立索引层使用 INT8 估算",
        message: unavailable
          ? "容量沿用原始索引布局。"
          : none
            ? "仅设置 indexer_kv_dtype 不会覆盖权重的逐层筛选，索引缓存仍按浮点计算。"
            : "未核实运行时逐层过滤规则，实际容量可能更小。",
        remediation: "核对量化描述中的 indexer.quant_type 和 indexer.wq_b.weight，并检查实际缓存配置。",
        sources: ["vllm_ascend/ascend_config.py · is_sparse_li_c8_layer"],
      });
  }
  if (placement.invalid)
    q1.blockers.push({
      id: "VISIBLE_DEVICES",
      severity: "error",
      title: "可见设备与节点布局不一致",
      message: `每个节点至少需要 ${Math.min(worldSize, placement.perNode)} 个可见设备，编号需在 0–${maxRanksPerNode - 1} 之间且不能重复。暂按连续放置估算。`,
      remediation: "在高级参数中调整可见设备列表，或留空按连续编号放置。",
      sources: ["ASCEND_RT_VISIBLE_DEVICES"],
    });
  const q1Verdict: "pass" | "warn" | "blocked" =
    q1.blockers.length > 0
      ? "blocked"
      : q1.warnings.length > 0 || q1.silentRewrites.length > 0
        ? "warn"
        : "pass";

  if (fitOnly)
    return {
      verdict: q1Verdict,
      blockers: q1.blockers,
      warnings: q1.warnings,
      silentRewrites: q1.silentRewrites,
      oomStatus,
      headroomStatus,
    };

  // A replacement precision names a different export. Never reuse its
  // predecessor's expert layout or table formats in the candidate search.
  const mapFor = (p: WeightPrecision) => (p === weightPrecision ? input.quantPrecisionMap : undefined);
  const baseSearchPrecision: WeightPrecision =
    card.family === "310P" && weightPrecision === "bf16" ? "fp16" : weightPrecision;
  const currentTopologyFeasible = oomStatus === "fits" && q1.blockers.length === 0;
  const minCards: MinCardsRecommendation = input.skipRecommendation
    ? {
        minCards: currentTopologyFeasible ? worldSize : null,
        recommendedTp: currentTopologyFeasible ? tpSize : null,
        recommendedPp: currentTopologyFeasible ? ppSize : null,
        recommendedDp: currentTopologyFeasible ? dpSize : null,
        recommendedPcp: currentTopologyFeasible ? pcpSize : null,
        recommendedDcp: currentTopologyFeasible ? dcpSize : null,
        recommendedEnableEp: currentTopologyFeasible ? enableEp : false,
        feasible: currentTopologyFeasible,
        unsolvable: !currentTopologyFeasible,
      }
    : recommendMinCards({
        graphCapture,
        sfaPath,
        totalHbmBytes,
        spec,
        card,
        version,
        weightPrecision: baseSearchPrecision,
        ...(input.activationDtype !== undefined ? { activationDtype: input.activationDtype } : {}),
        kvCacheDtype,
        requestedBlockSize,
        userSpecifiedBlockSize,
        weightNzMode,
        kvElemBytes,
        gpuMemoryUtilization,
        maxModelLen: Math.max(1, Math.round(rawMaxModelLen)),
        ...(isAutoMaxModelLen ? { isAutoMaxModelLen: true } : {}),
        allowLongMaxModelLen,
        invalidPlanInputReason,
        maxNumBatchedTokens,
        maxNumSeqs,
        numSpecTokens,
        ...(cleanSpeculativeConfig ? { speculativeConfig: cleanSpeculativeConfig } : {}),
        ...(input.speculativeConfig ? { rawSpeculativeConfig: input.speculativeConfig } : {}),
        ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
        ...(rawSpeculativeMethod !== undefined ? { rawSpeculativeMethod } : {}),
        quantPrecisionMap: mapFor(baseSearchPrecision),
        ...(input.draftModelSpec !== undefined ? { draftModelSpec: input.draftModelSpec } : {}),
        ...(input.draftWeightPrecision !== undefined
          ? { draftWeightPrecision: input.draftWeightPrecision }
          : {}),
        engramCpuOffload,
        useV2ModelRunner: version !== "v0.30.0" ? true : useV2ModelRunner,
        userSpecifiedUseV2ModelRunner,
        ...(input.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: input.hcclBuffsizeMiB } : {}),
        cudagraphMode,
        enforceEager,
        headroomStatus,
        hasMla,
        hasCsa2,
        hasKda,
        isMoe: moe.isMoe,
        ...(oomStatus === "fits" && q1.blockers.length === 0
          ? {
              currentFeasibleTopology: {
                tpSize,
                ppSize,
                dpSize,
                pcpSize,
                dcpSize,
                enableEp,
                worldSize,
              },
            }
          : {}),
      });

  const primaryBottleneck: "memory-bound" | "compute-bound" | "kv-bandwidth-bound" =
    roofline.decodeKvTrafficBytesPerStep > roofline.activeWeightBytesPerRank
      ? "kv-bandwidth-bound"
      : roofline.decodeLinearRegime === "memory-bound"
        ? "memory-bound"
        : "compute-bound";

  let q4: FourQuestionsReport["q4Recommendation"];
  if (input.skipRecommendation) {
    q4 = {
      feasible: currentTopologyFeasible,
      unsolvable: !currentTopologyFeasible,
      recommendedTp: currentTopologyFeasible ? tpSize : null,
      recommendedPp: currentTopologyFeasible ? ppSize : null,
      recommendedDp: currentTopologyFeasible ? dpSize : null,
      recommendedPcp: currentTopologyFeasible ? pcpSize : null,
      recommendedDcp: currentTopologyFeasible ? dcpSize : null,
      recommendedEnableEp: currentTopologyFeasible ? enableEp : false,
      recommendedPrecision: weightPrecision,
      recommendedGpuMemoryUtilization: gpuMemoryUtilization,
      cliHint: "",
      rationale: "",
      relatedWikiIds: [],
    };
  } else {
    const recPrec = selectRecommendedPrecision({
      card,
      isMoe: moe.isMoe,
      weightPrecision,
      minCards,
    });

    const defaultRecUtil = card.family === "310P" ? 0.85 : moe.isMoe ? 0.9 : 0.92;
    const headroomForUtil = (u: number): HeadroomStatus => {
      const req = Math.floor(totalHbmBytes * u);
      const hr = totalHbmBytes - req;
      return stage7Low > hr ? "overflow" : stage7High > hr ? "risk" : "safe";
    };
    const runCandidateSearch = (prec: WeightPrecision, util: number): MinCardsRecommendation =>
      recommendMinCards({
        graphCapture,
        sfaPath,
        totalHbmBytes,
        spec,
        card,
        version,
        weightPrecision: prec,
        ...(input.activationDtype !== undefined ? { activationDtype: input.activationDtype } : {}),
        kvCacheDtype,
        requestedBlockSize,
        userSpecifiedBlockSize,
        weightNzMode,
        kvElemBytes,
        gpuMemoryUtilization: util,
        maxModelLen: Math.max(1, Math.round(rawMaxModelLen)),
        ...(isAutoMaxModelLen ? { isAutoMaxModelLen: true } : {}),
        allowLongMaxModelLen,
        invalidPlanInputReason,
        maxNumBatchedTokens,
        maxNumSeqs,
        numSpecTokens,
        ...(cleanSpeculativeConfig ? { speculativeConfig: cleanSpeculativeConfig } : {}),
        ...(input.speculativeConfig ? { rawSpeculativeConfig: input.speculativeConfig } : {}),
        ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
        ...(rawSpeculativeMethod !== undefined ? { rawSpeculativeMethod } : {}),
        quantPrecisionMap: mapFor(prec),
        ...(input.draftModelSpec !== undefined ? { draftModelSpec: input.draftModelSpec } : {}),
        ...(input.draftWeightPrecision !== undefined
          ? { draftWeightPrecision: input.draftWeightPrecision }
          : {}),
        engramCpuOffload,
        useV2ModelRunner,
        userSpecifiedUseV2ModelRunner,
        ...(input.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: input.hcclBuffsizeMiB } : {}),
        cudagraphMode,
        enforceEager,
        headroomStatus: headroomForUtil(util),
        hasMla,
        hasCsa2,
        hasKda,
        isMoe: moe.isMoe,
        ...(prec === weightPrecision &&
        Math.abs(util - gpuMemoryUtilization) < 1e-9 &&
        oomStatus === "fits" &&
        q1.blockers.length === 0
          ? {
              currentFeasibleTopology: {
                tpSize,
                ppSize,
                dpSize,
                pcpSize,
                dcpSize,
                enableEp,
                worldSize,
              },
            }
          : {}),
      });

    let q4MinCards: MinCardsRecommendation;
    if (recPrec !== baseSearchPrecision || Math.abs(gpuMemoryUtilization - defaultRecUtil) > 1e-9) {
      const candDefault =
        headroomForUtil(defaultRecUtil) !== "overflow"
          ? recPrec === baseSearchPrecision && Math.abs(gpuMemoryUtilization - defaultRecUtil) < 1e-9
            ? minCards
            : runCandidateSearch(recPrec, defaultRecUtil)
          : null;
      const candInput =
        headroomStatus !== "overflow"
          ? recPrec === baseSearchPrecision
            ? minCards
            : Math.abs(gpuMemoryUtilization - defaultRecUtil) > 1e-9
              ? runCandidateSearch(recPrec, gpuMemoryUtilization)
              : null
          : null;
      if (
        candDefault &&
        !candDefault.unsolvable &&
        candDefault.minCards !== null &&
        (!candInput ||
          candInput.unsolvable ||
          candInput.minCards === null ||
          candDefault.minCards <= candInput.minCards)
      ) {
        q4MinCards = candDefault;
      } else if (candInput && !candInput.unsolvable) {
        q4MinCards = candInput;
      } else {
        q4MinCards = candDefault ?? candInput ?? minCards;
      }
    } else {
      q4MinCards = minCards;
    }

    const canUseRecommendedUtil = (candUtil: number, candPrec: WeightPrecision): boolean => {
      if (q4MinCards.unsolvable || q4MinCards.recommendedTp === null || q4MinCards.recommendedPp === null)
        return false;
      const recTp = q4MinCards.recommendedTp;
      const recPp = q4MinCards.recommendedPp;
      const recDp = q4MinCards.recommendedDp ?? 1;
      const recPcp = q4MinCards.recommendedPcp ?? 1;
      const recDcp = q4MinCards.recommendedDcp ?? 1;
      const recEnableEp = q4MinCards.recommendedEnableEp;
      const recEpWorld = recEnableEp ? recDp * recTp * recPcp : 1;
      const recWorld = recTp * recPp * recDp * recPcp;
      const candRequested = Math.floor(totalHbmBytes * candUtil);
      const candHeadroom = totalHbmBytes - candRequested;
      const candHeadroomStatus: HeadroomStatus =
        stage7Low > candHeadroom ? "overflow" : stage7High > candHeadroom ? "risk" : "safe";
      const candUseV2 = version !== "v0.30.0" ? true : useV2ModelRunner;
      const candEngramDerived = shouldAutoDeriveEngramDpSharedMemory({
        spec,
        version,
        engramCpuOffload,
        useV2ModelRunner: candUseV2,
        dpSize: recDp,
        pcpSize: recPcp,
      });
      const candEngramShared = spec.engram?.enabled ? spec.engram.dpSharedMemory || candEngramDerived : false;
      const recEffBlockSize = resolveEffectiveBlockSizeForTopology({
        version,
        pcpSize: recPcp,
        spec,
        kvCacheDtype,
        kvElemBytes,
        requestedBlockSize,
        userSpecifiedBlockSize,
        tpSize: recTp,
        numSpecTokens,
      });
      const recMaxModelLen = isAutoMaxModelLen ? recEffBlockSize : Math.max(1, Math.round(rawMaxModelLen));
      const candQ1 = collectQ1Findings({
        quantPrecisionMap: mapFor(candPrec),
        spec,
        card,
        version,
        weightPrecision: candPrec,
        ...(input.activationDtype !== undefined ? { activationDtype: input.activationDtype } : {}),
        kvCacheDtype,
        requestedBlockSize,
        effectiveBlockSize: recEffBlockSize,
        userSpecifiedBlockSize,
        weightNzMode,
        tpSize: recTp,
        ppSize: recPp,
        dpSize: recDp,
        pcpSize: recPcp,
        dcpSize: recDcp,
        epWorldSize: recEpWorld,
        enableEp: recEnableEp,
        engramCpuOffload,
        engramDpSharedMemoryDerived: candEngramDerived,
        tablePrecisions: mapFor(candPrec)?.conditionalTables,
        useV2ModelRunner: candUseV2,
        userSpecifiedUseV2ModelRunner,
        gpuMemoryUtilization: candUtil,
        ...(isAutoMaxModelLen ? { isAutoMaxModelLen: true } : { maxModelLen: recMaxModelLen }),
        maxNumBatchedTokens,
        maxNumSeqs,
        allowLongMaxModelLen,
        invalidPlanInputReason,
        cudagraphMode,
        enforceEager,
        oomStatus: "fits",
        headroomStatus: candHeadroomStatus,
        hasMla,
        hasCsa2,
        hasKda,
        numSpecTokens,
        ...(cleanSpeculativeConfig ? { speculativeConfig: cleanSpeculativeConfig } : {}),
        ...(input.speculativeConfig ? { rawSpeculativeConfig: input.speculativeConfig } : {}),
        ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
        ...(rawSpeculativeMethod !== undefined ? { rawSpeculativeMethod } : {}),
      });
      if (candQ1.blockers.length > 0) return false;
      const recStages = selectBottleneckPpStage({
        sfaPath,
        spec,
        card,
        version,
        weightPrecision: candPrec,
        weightNzMode,
        tpSize: recTp,
        ppSize: recPp,
        dpSize: recDp,
        pcpSize: recPcp,
        dcpSize: recDcp,
        epWorldSize: recEpWorld,
        enableEp: recEnableEp,
        engramCpuOffload,
        engramDpSharedMemory: candEngramShared,
        useV2ModelRunner: candUseV2,
        kvElemBytes,
        effectiveBlockSize: recEffBlockSize,
        maxModelLen: recMaxModelLen,
        maxNumSeqs,
        maxNumBatchedTokens,
        numSpecTokens,
        ...(speculativeMethod !== undefined ? { speculativeMethod } : {}),
        ...(cleanSpeculativeConfig !== undefined ? { speculativeConfig: cleanSpeculativeConfig } : {}),
        quantPrecisionMap: mapFor(candPrec),
        ...(input.draftModelSpec !== undefined ? { draftModelSpec: input.draftModelSpec } : {}),
        ...(input.draftWeightPrecision !== undefined
          ? { draftWeightPrecision: input.draftWeightPrecision }
          : {}),
      });
      const recAct = computeProfileRunTorchPeak({
        graphCapture,
        numSpecTokens,
        speculativeMethod,
        dcpSize: recDcp,
        quantPrecisionMap: mapFor(candPrec),
        spec,
        card,
        version,
        weightPrecision: candPrec,
        tpSize: recTp,
        ppSize: recPp,
        dpSize: recDp,
        pcpSize: recPcp,
        enableEp: recEnableEp,
        maxNumBatchedTokens,
        maxNumSeqs,
      });
      const recHccl = estimateHcclDomainMemory(
        {
          hardwareFamily: card.family,
          tpSize: recTp,
          ppSize: recPp,
          dpSize: recDp,
          pcpSize: recPcp,
          dcpSize: recDcp,
          isMoe: moe.isMoe,
          enableExpertParallel: recEnableEp,
          ...(spec.engram?.enabled
            ? {
                engramEnabled: true,
                engramDpSharedMemory: candEngramShared,
                etpSize: recStages.w.engramEtpSize,
              }
            : {}),
        },
        version,
      );
      const recNonTorch = computeNonTorchIncrease({
        paths: recAct.paths,
        card,
        hccl: recHccl,
        isMoe: moe.isMoe,
        enableEp: recEnableEp,
        worldSize: recWorld,
        ...(input.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: input.hcclBuffsizeMiB } : {}),
      });
      const recVirtTokens = recEffBlockSize * recDcp;
      return recStages.allStages.every(({ w: sw, kvState: sk }) => {
        if (sw.lowBytes >= candRequested || sw.pointBytes + recAct.pointBytes >= candRequested) return false;
        const rawLow = candRequested - (sw.highBytes + recAct.highBytes + recNonTorch.highBytes);
        const rawPt = candRequested - (sw.pointBytes + recAct.pointBytes + recNonTorch.pointBytes);
        if (rawLow <= 0 || rawPt <= 0) return false;
        const poolLow = scaleKv(rawLow);
        const poolPt = scaleKv(rawPt);
        const bBytes =
          sk.explicitPoolBytesPerBlock ??
          Math.round(
            sk.localMainKvBytesPerSlot * recEffBlockSize + sk.perTokenIndexerKvBytes * recVirtTokens,
          );
        const bMax = bBytes > 0 ? admissionBlocks(sk, recMaxModelLen, recVirtTokens) : 0;
        const skUnpooledLinMin = sk.linearStatePooledInBlocks
          ? 0
          : Math.max(sk.totalFixedLinearStateBytes, sk.perSeqFixedLinearStateBytes);
        const minOne = (bMax > 0 ? (bMax + 1) * bBytes : 0) + skUnpooledLinMin;
        if (poolLow < minOne || poolPt < minOne) return false;
        if (bMax > 0) {
          return Math.max(0, Math.floor((poolLow - sk.totalFixedLinearStateBytes) / bBytes) - 1) >= bMax;
        }
        return true;
      });
    };

    q4 = buildRecommendation({
      indexerKvDtype: input.indexerKvDtype,
      ...captureSettings(input),
      spec,
      cliModelName: safeCliModelName,
      card,
      isMoe: moe.isMoe,
      hasMla,
      hasCsa2,
      hasKda,
      hasEngram,
      minCards: q4MinCards,
      enableMlapo: input.enableMlapo,
      recPrec,
      weightPrecision,
      kvCacheDtype,
      weightNzMode,
      useV2ModelRunner: version !== "v0.30.0" ? true : useV2ModelRunner,
      userSpecifiedUseV2ModelRunner: version !== "v0.30.0" ? false : userSpecifiedUseV2ModelRunner,
      requestedBlockSize,
      userSpecifiedBlockSize,
      maxModelLen,
      ...(autoMaxModelLen !== undefined ? { autoMaxModelLen } : {}),
      allowLongMaxModelLen,
      effectiveMaxPosBound,
      ...(input.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: input.hcclBuffsizeMiB } : {}),
      userSpecifiedMaxModelLen: input.maxModelLen !== undefined || autoMaxModelLen !== undefined,
      maxNumBatchedTokens,
      maxNumSeqs,
      tpSize,
      ppSize,
      dpSize,
      pcpSize,
      dcpSize,
      worldSize,
      gpuMemoryUtilization,
      canUseRecommendedUtil,
      enforceEager,
      cudagraphMode,
    });
  }

  // Build structured Wave 4 architecture summary for UI banner & tests
  const mlaSummary = hasMla
    ? (() => {
        const a = kvState.primaryFullAttn;
        const kvLora = a.kvLoraRank ?? 512;
        const qkRope = a.qkRopeHeadDim ?? 64;
        const vDim = a.vHeadDim ?? 128;
        const equivMha = 2 * a.numHeads * vDim * kvElemBytes;
        const latentBytes = kvState.latentBytesPerTokenPerLayer;
        return {
          kvLoraRank: kvLora,
          qkRopeHeadDim: qkRope,
          qLoraRank: a.qLoraRank ?? null,
          qkNopeHeadDim: a.qkNopeHeadDim ?? 128,
          vHeadDim: vDim,
          latentBytesPerTokenPerLayer: latentBytes,
          equivalentMhaBytesPerTokenPerLayer: equivMha,
          compressionRatio: latentBytes > 0 ? equivMha / latentBytes : 1,
          replicatedAcrossTp: tpSize > 1,
          dcpSize,
        };
      })()
    : undefined;

  const csa2Summary = hasCsa2
    ? (() => {
        const a = kvState.primaryFullAttn;
        const topk = a.sparseTopK ?? 2048;
        const denseMain = decodeBatchSize * decodeContextLen * kvState.perTokenMainKvBytes;
        const savingsRatio =
          roofline.decodeKvTrafficBytesPerStep > 0 ? denseMain / roofline.decodeKvTrafficBytesPerStep : 1;
        return {
          indexTopk: topk,
          indexHeadDim: a.indexHeadDim ?? 128,
          indexNumHeads: a.indexNumHeads ?? 64,
          indexerKvElemBytes: a.indexerKvElemBytes ?? (a.indexerQuantEnabled ? 1 : 2),
          indexerBytesPerTokenPerLayer: kvState.indexerBytesPerTokenPerLayer,
          effectiveDecodeContextLen: roofline.effectiveDecodeContextLen,
          decodeBandwidthSavingsRatio: savingsRatio,
        };
      })()
    : undefined;

  const kdaSummary = hasKda
    ? {
        linearLayerCount: spec.layers.filter((l) => l.attention.kind === "linear_kda").length,
        fullAttnLayerCount: spec.layers.filter((l) => l.attention.kind !== "linear_kda").length,
        localLinearLayerCount: kvState.localLinearLayerCount,
        localFullAttnLayerCount: kvState.localFullAttnLayerCount,
        recurrentStateBytesPerLayerPerSeq: kvState.recurrentStateBytesPerLayerPerSeq,
        convStateBytesPerLayerPerSeq: kvState.convStateBytesPerLayerPerSeq,
        perSeqFixedLinearStateBytes,
        totalFixedLinearStateBytes,
        perTokenPagedKvBytes: kvBytesPerTokenPerRank,
      }
    : undefined;

  const engramSummary = spec.engram?.enabled
    ? {
        vocabSize: spec.engram.vocabSize,
        hiddenSize: spec.engram.hiddenSize,
        layerCount: spec.engram.layerIds.length,
        cpuOffload: engramCpuOffload,
        dpSharedMemory: w.engramActuallyShared,
        etpSize: w.engramEtpSize,
        npuWeightBytesPerRank: w.engramNpuWeightBytesPerRank,
        hostDramBytesPerNode: w.engramHostDramBytesPerNode,
      }
    : undefined;

  const wave4Arch: Wave4ArchitectureSummary = {
    activeFeatures: activeWave4Features,
    hasMla,
    hasCsa2,
    hasKda,
    hasEngram,
    ...(mlaSummary ? { mla: mlaSummary } : {}),
    ...(csa2Summary ? { csa2: csa2Summary } : {}),
    ...(kdaSummary ? { kda: kdaSummary } : {}),
    ...(engramSummary ? { engram: engramSummary } : {}),
  };

  const minPhysicalCardsRecommended =
    minCards.minCards !== null ? Math.ceil(minCards.minCards / card.diesPerPhysicalCard) : null;
  const q2Summary =
    oomStatus === "fits"
      ? hasKda
        ? `单卡可用池 [${(kvPoolLowBytes / GIB).toFixed(2)}, ${(kvPoolHighBytes / GIB).toFixed(2)}] GiB，${linearName} 固定状态 ${(perSeqFixedLinearStateBytes / MIB).toFixed(2)} MiB/seq（预留 ${(totalFixedLinearStateBytes / GIB).toFixed(2)} GiB）+ 全注意分页 KV ${(kvBytesPerTokenPerRank / KIB).toFixed(1)} KiB/tok，约 [${usableBlocksLow}, ${usableBlocksHigh}] 可用块，${maxModelLen} 上下文并发 [${maxConcLow.toFixed(1)}x, ${maxConcHigh.toFixed(1)}x]。`
        : `单卡可用 KV 池 [${(kvPoolLowBytes / GIB).toFixed(2)}, ${(kvPoolHighBytes / GIB).toFixed(2)}] GiB（点估 ${(kvPoolPointBytes / GIB).toFixed(2)} GiB），约 [${usableBlocksLow}, ${usableBlocksHigh}] 可用块，${maxModelLen} 上下文并发 [${maxConcLow.toFixed(1)}x, ${maxConcHigh.toFixed(1)}x]。`
      : minCards.unsolvable || minCards.minCards === null
        ? `当前拓扑（${worldSize} 逻辑卡）容量状态：${oomStatus}；在 ${card.shortName} 上即使扩展至 64 逻辑设备仍无解（请降低 max_num_seqs / max_model_len 或改换卡型/量化）。`
        : `当前拓扑（${worldSize} 逻辑卡）容量状态：${oomStatus}；建议至少 ${minCards.minCards} 逻辑设备（${minPhysicalCardsRecommended} 物理卡）。`;

  const fourQuestions: FourQuestionsReport = {
    q1Fit: {
      verdict: q1Verdict,
      blockers: q1.blockers,
      silentRewrites: q1.silentRewrites,
      warnings: q1.warnings,
      summary:
        q1Verdict === "blocked"
          ? `存在 ${q1.blockers.length} 项硬阻塞问题（${q1.blockers[0]?.title}），当前配置无法直接启动。`
          : q1Verdict === "warn"
            ? `架构与精度可运行，但存在 ${q1.silentRewrites.length} 项静默改写与 ${q1.warnings.length} 项风险提示。`
            : `${spec.name} 与 ${card.shortName}（${w.effectiveWeightPrecision} / KV ${kvCacheDtype}）兼容通过，无阻塞项。`,
    },
    q2Capacity: {
      feasible: minCards.feasible,
      unsolvable: minCards.unsolvable,
      minCardsRecommended: minCards.minCards,
      minPhysicalCardsRecommended,
      currentTotalCards: worldSize,
      currentPhysicalCards: placement.cards,
      oomStatus,
      kvPoolLowBytes,
      kvPoolPointBytes,
      kvPoolHighBytes,
      kvBytesPerTokenPerRank,
      perTokenPagedKvBytes: kvBytesPerTokenPerRank,
      perSeqFixedLinearStateBytes,
      totalFixedLinearStateBytes,
      ...(kvState.linearStatePooledInBlocks ? { linearStatePooledInBlocks: true } : {}),
      kvBytesPerBlock,
      effectiveBlockSize,
      rawBlocksRange: [rawBlocksLow, rawBlocksHigh],
      usableBlocksRange: [usableBlocksLow, usableBlocksHigh],
      usableBlocksPoint,
      totalKvTokenSlotsRange: [totalKvTokenSlotsLow, totalKvTokenSlotsHigh],
      totalKvTokenSlotsPoint,
      blocksPerMaxSeq,
      maxConcurrencyRange: [maxConcLow, maxConcHigh],
      maxConcurrencyPoint: maxConcPoint,
      ppStageSlices,
      summary: q2Summary,
    },
    q3Roofline: (() => {
      const hasSplitStageRidge =
        Math.abs(roofline.prefillRidgePointFlopsPerByte - roofline.ridgePointFlopsPerByte) > 1e-6;
      const usePrefillCeiling =
        hasSplitStageRidge &&
        primaryBottleneck !== "kv-bandwidth-bound" &&
        roofline.prefillAchievedTflops > roofline.decodeLinearAchievedTflops;
      const effectivePeakComputeTflops = usePrefillCeiling
        ? roofline.prefillPeakComputeTflops
        : roofline.decodePeakComputeTflops;
      const effectiveRidgePointFlopsPerByte = usePrefillCeiling
        ? roofline.prefillRidgePointFlopsPerByte
        : roofline.decodeRidgePointFlopsPerByte;
      const ridgePrefix = hasSplitStageRidge
        ? `Prefill 硬件脊点 ${roofline.prefillRidgePointFlopsPerByte.toFixed(1)} FLOP/B（峰值 ${roofline.prefillPeakComputeTflops.toFixed(0)} TFLOPS），Decode 硬件脊点 ${roofline.decodeRidgePointFlopsPerByte.toFixed(1)} FLOP/B（峰值 ${roofline.decodePeakComputeTflops.toFixed(0)} TFLOPS）；`
        : `硬件脊点 ${effectiveRidgePointFlopsPerByte.toFixed(1)} FLOP/B；`;
      return {
        primaryBottleneck,
        effectivePeakComputeTflops,
        effectiveRidgePointFlopsPerByte,
        roofline,
        summary:
          ridgePrefix +
          `Prefill(${prefillTokens}) 强度 ${roofline.prefillIntensityFlopsPerByte.toFixed(1)} FLOP/B（实得 ${roofline.prefillAchievedTflops.toFixed(1)} TFLOPS，${roofline.prefillRegime}），` +
          `Decode(B=${decodeBatchSize}, M_eff=${roofline.decodeLinearMEff.toFixed(2)}) 线性层 ${roofline.decodeLinearIntensityFlopsPerByte.toFixed(1)} FLOP/B、${roofline.attentionModeLabel} ${roofline.decodeKvAttnIntensityFlopsPerByte.toFixed(1)} FLOP/B。`,
      };
    })(),
    q4Recommendation: q4,
  };

  // Build structured weight boundary honesty metadata (0 notices on normal built-in presets)
  const usesBundledDspark = Boolean(
    isExplicitDsparkMethod(speculativeMethod) && spec.bundledDspark && spec.bundledDspark.numLayers > 0,
  );
  const draftModelPath =
    typeof cleanSpeculativeConfig?.model === "string" && cleanSpeculativeConfig.model.trim().length > 0
      ? cleanSpeculativeConfig.model.trim()
      : undefined;
  const standaloneDraftOmitted: BoundaryNoticeStandaloneDraftOmitted | undefined =
    numSpecTokens > 0 &&
    isStandaloneDraftMethod(speculativeMethod) &&
    !usesBundledDspark &&
    !input.draftModelSpec
      ? {
          method: rawSpeculativeMethod ?? speculativeMethod ?? "draft_model",
          ...(draftModelPath ? { draftModelPath } : {}),
          numSpecTokens,
        }
      : undefined;
  const isQuantPrecisionSelected = weightPrecision !== "bf16" && weightPrecision !== "fp16";
  const hasMappedQuantDesc = Boolean(
    input.quantPrecisionMap && input.quantPrecisionMap.mappedModuleCount > 0,
  );
  const uniformQuantAssumed: BoundaryNoticeUniformQuantAssumed | undefined =
    isCustomConfigJson && isQuantPrecisionSelected && !hasMappedQuantDesc
      ? {
          weightPrecision,
          isCustomConfigJson: true,
        }
      : undefined;
  const isMultimodalUnwrapped = Boolean(
    spec.isMultimodalTextOnly || spec.visionConfigOmitted || spec.source.note?.includes("text_config"),
  );
  const multimodalTextOnly: BoundaryNoticeMultimodalTextOnly | undefined = isMultimodalUnwrapped
    ? {
        visionConfigOmitted: Boolean(spec.visionConfigOmitted),
        ...(spec.source.note ? { sourceNote: spec.source.note } : {}),
      }
    : undefined;
  const unrecognizedFields: BoundaryNoticeUnrecognizedFields | undefined =
    spec.unrecognized.length > 0
      ? {
          fields: spec.unrecognized,
          count: spec.unrecognized.length,
        }
      : undefined;
  const weightBoundaryMetadata: WeightBoundaryMetadata = {
    ...(standaloneDraftOmitted ? { standaloneDraftOmitted } : {}),
    ...(uniformQuantAssumed ? { uniformQuantAssumed } : {}),
    ...(multimodalTextOnly ? { multimodalTextOnly } : {}),
    ...(unrecognizedFields ? { unrecognizedFields } : {}),
    hasAnyNotice: Boolean(
      standaloneDraftOmitted || uniformQuantAssumed || multimodalTextOnly || unrecognizedFields,
    ),
  };

  return {
    version,
    spec,
    card,
    isMoe: moe.isMoe,
    wave4Arch,
    graphCapture,
    ...(draftGather ? { draftGather } : {}),
    placement,
    ...(input.quantPrecisionMap ? { quantPrecisionMap: input.quantPrecisionMap } : {}),
    ...(indexerLayout ? { indexerLayout } : {}),
    inputSummary: {
      ...(input.indexerKvDtype ? { indexerKvDtype: input.indexerKvDtype } : {}),
      ...(safeCliModelName ? { cliModelName: safeCliModelName } : {}),
      weightPrecision,
      ...(input.activationDtype !== undefined ? { activationDtype: input.activationDtype } : {}),
      effectiveWeightPrecision: w.effectiveWeightPrecision,
      kvCacheDtype,
      requestedBlockSize,
      effectiveBlockSize,
      userSpecifiedBlockSize,
      requestedEnableEp: Boolean(input.enableEp),
      ...(input.enableMlapo !== undefined ? { enableMlapo: input.enableMlapo } : {}),
      weightNzMode,
      tpSize,
      ppSize,
      dpSize,
      ...(dpLocalSize !== undefined ? { dpLocalSize } : {}),
      pcpSize,
      dcpSize,
      enableEp,
      ...(input.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
      ...(input.enableEplb ? { enableEplb: true } : {}),
      ...(input.numRedundantExperts !== undefined && input.numRedundantExperts > 0
        ? { numRedundantExperts: Math.trunc(input.numRedundantExperts) }
        : {}),
      epWorldSize,
      localKvHeadsPerRank,
      localLayersPerRank,
      numSpecTokens,
      ...(cleanSpeculativeConfig ? { speculativeConfig: cleanSpeculativeConfig } : {}),
      gpuMemoryUtilization,
      ...(validTotal && input.totalDeviceGiB !== undefined ? { totalDeviceGiB } : {}),
      maxModelLen,
      ...(autoMaxModelLen !== undefined ? { autoMaxModelLen } : {}),
      ...(allowLongMaxModelLen ? { allowLongMaxModelLen: true } : {}),
      ...(input.hcclBuffsizeMiB !== undefined && input.hcclBuffsizeMiB > 0
        ? { hcclBuffsizeMiB: Math.round(input.hcclBuffsizeMiB) }
        : {}),
      maxNumBatchedTokens,
      maxNumSeqs,
      cudagraphMode,
      ...captureSettings(input),
      cudagraphCaptureCount: graphCapture.count,
      mc2TokensCapacity: act.mc2TokensCapacity,
      enforceEager,
      useV2ModelRunner,
      userSpecifiedUseV2ModelRunner,
    },
    totalHbmBytes,
    requestedBytes,
    unbudgetedHeadroomBytes,
    stages,
    hcclEstimate,
    workspaceHcclOverlap: {
      ...hcclEstimate.profileRunOverlap,
      explanation:
        `HCCL 通信域（Python 逐组配置字段和 ${hcclEstimate.totalConfiguredMiB.toLocaleString()} MiB / 条件复用下界 ${hcclEstimate.conditionalReuseLowerBoundMiB} MiB）的实际设备驻留及共享算子工作区均重叠落在 profile_run() 的 non_torch_increase / non_kv_cache_memory 内，` +
        `Mode B 日志对账绝不可二次扣减 HCCL；worker.py 仅在建议值中额外留出 ${HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB} MiB 安全裕度。`,
      redundancyBufferBytes,
    },
    headroomStatus,
    aclGraphRangeBytes: [acl.lowBytes, acl.highBytes],
    aclGraphPointBytes: acl.pointBytes,
    redundancyBufferBytes,
    roofline,
    weightAnatomy: w.anatomy,
    weightBoundaryMetadata,
    fourQuestions,
  };
}

const FAST_DEPLOY_PLAN_CACHE_LIMIT = 128;
const fastDeployPlanCache = new Map<string, DeployPlanReport>();
const fastDeployPlanObjectIds = new WeakMap<object, number>();
let nextFastDeployPlanObjectId = 1;

function isParsedModelSpecObject(value: unknown): value is ModelSpec {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as Partial<ModelSpec>).layers) &&
    typeof (value as Partial<ModelSpec>).numLayers === "number" &&
    typeof (value as Partial<ModelSpec>).hidden === "number"
  );
}

function encodeFastCacheValue(value: unknown): string {
  if (value === undefined) return "u";
  if (value === null) return "n";
  const t = typeof value;
  if (t === "string") return `s:${JSON.stringify(value)}`;
  if (t === "number") return `d:${Object.is(value, -0) ? "-0" : String(value)}`;
  if (t === "boolean") return value ? "b:1" : "b:0";
  if (Array.isArray(value)) {
    return `[${value.map((item) => encodeFastCacheValue(item)).join(",")}]`;
  }
  if (t === "object") {
    const obj = value as object;
    let id = fastDeployPlanObjectIds.get(obj);
    if (id === undefined) {
      id = nextFastDeployPlanObjectId++;
      fastDeployPlanObjectIds.set(obj, id);
    }
    return `o:${id}`;
  }
  return `x:${String(value)}`;
}

function buildFastDeployPlanCacheKey(input: DeployPlanInput): string | null {
  // Raw mutable JSON config objects bypass cache (still run fast skipRecommendation path).
  if (typeof input.model !== "string" && !isParsedModelSpecObject(input.model)) {
    return null;
  }
  const rec = input as unknown as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  const parts: string[] = [];
  for (const key of keys) {
    if (key === "skipRecommendation") continue;
    const val = rec[key];
    if (val === undefined) continue;
    parts.push(`${key}=${encodeFastCacheValue(val)}`);
  }
  return parts.join("|");
}

/**
 * 实时交互快路径（LabSpecimen / FormulaRuler 专用）：
 * 强制 `skipRecommendation: true` 跳过 1..64 卡 Q4 组合穷举，并辅以 128 槽有界 LRU 缓存。
 * Stages 1–7、Q1 体检、Q2 当前拓扑容量与 Q3 Roofline 与完整版 `evaluateDeployPlan` 1:1 全等。
 */
export function evaluateDeployPlanFast(input: DeployPlanInput): DeployPlanReport {
  const cacheKey = buildFastDeployPlanCacheKey(input);
  if (cacheKey !== null) {
    const cached = fastDeployPlanCache.get(cacheKey);
    if (cached !== undefined) {
      fastDeployPlanCache.delete(cacheKey);
      fastDeployPlanCache.set(cacheKey, cached);
      return cached;
    }
  }
  const report = evaluateDeployPlan({ ...input, skipRecommendation: true });
  if (cacheKey !== null) {
    if (fastDeployPlanCache.size >= FAST_DEPLOY_PLAN_CACHE_LIMIT) {
      const oldestKey = fastDeployPlanCache.keys().next().value;
      if (oldestKey !== undefined) fastDeployPlanCache.delete(oldestKey);
    }
    fastDeployPlanCache.set(cacheKey, report);
  }
  return report;
}

export function clearEvaluateDeployPlanFastCache(): void {
  fastDeployPlanCache.clear();
}

export function getEvaluateDeployPlanFastCacheSize(): number {
  return fastDeployPlanCache.size;
}

// ─── 智能起步默认值 & 混部单池一键修成最小可行配比 ──────────────────────────

export interface SmartStarterOptions {
  /** 用户当前/偏好的昇腾卡型（默认 a2-64g） */
  cardId?: AscendCalcCardId | undefined;
  /** 规则基线版本（默认 DEFAULT_RULE_VERSION） */
  version?: RuleVersion | undefined;
  /** 可选目标上下文长度 */
  maxModelLen?: number | undefined;
}

export interface ColocatedStarterDefaults {
  cardId: AscendCalcCardId;
  weightPrecision: WeightPrecision;
  kvCacheDtype: KvCacheDtype;
  tpSize: number;
  ppSize: number;
  dpSize: number;
  pcpSize: number;
  dcpSize: number;
  enableEp: boolean;
  gpuMemoryUtilization: number;
  maxModelLen: number;
  cudagraphMode: CudaGraphMode;
  rationale: string;
}

export interface ColocatedAutoFixResult {
  solved: boolean;
  changed: boolean;
  patch: Partial<DeployPlanInput>;
  report: DeployPlanReport;
  summary: string;
  changes: readonly string[];
}

function isDeployPlanHealthy(report: DeployPlanReport): boolean {
  return (
    report.fourQuestions.q1Fit.verdict !== "blocked" &&
    report.fourQuestions.q2Capacity.oomStatus === "fits" &&
    report.headroomStatus !== "overflow"
  );
}

function sanitizePrecisionForCard(
  precision: WeightPrecision,
  card: AscendCalcCardSpec,
  isMoe: boolean,
): WeightPrecision {
  if (card.family === "310P") {
    return precision === "fp16" || precision === "w8a8sc_310p" ? precision : "w8a8sc_310p";
  }
  if (precision === "w8a8sc_310p") {
    return isMoe ? "w8a8_dynamic" : "w8a8";
  }
  if (precision === "fp8_block" && !card.supportsNativeFp8) {
    return isMoe ? "w8a8_dynamic" : "w8a8";
  }
  return precision;
}

function buildColocatedDiff(
  original: DeployPlanInput,
  resolved: DeployPlanReport,
): { patch: Partial<DeployPlanInput>; changes: string[] } {
  const s = resolved.inputSummary;
  const patch: Partial<DeployPlanInput> = {};
  const changes: string[] = [];

  if ((original.weightPrecision ?? "bf16") !== s.weightPrecision) {
    patch.weightPrecision = s.weightPrecision;
    changes.push(`精度 ${original.weightPrecision ?? "bf16"} → ${s.weightPrecision}`);
  }
  if ((original.kvCacheDtype ?? "auto") !== s.kvCacheDtype) {
    patch.kvCacheDtype = s.kvCacheDtype;
    changes.push(`KV 精度 ${original.kvCacheDtype ?? "auto"} → ${s.kvCacheDtype}`);
  }
  if ((original.tpSize ?? 1) !== s.tpSize) {
    patch.tpSize = s.tpSize;
    changes.push(`TP=${original.tpSize ?? 1} → ${s.tpSize}`);
  }
  if ((original.ppSize ?? 1) !== s.ppSize) {
    patch.ppSize = s.ppSize;
    changes.push(`PP=${original.ppSize ?? 1} → ${s.ppSize}`);
  }
  if ((original.dpSize ?? 1) !== s.dpSize) {
    patch.dpSize = s.dpSize;
    changes.push(`DP=${original.dpSize ?? 1} → ${s.dpSize}`);
  }
  if ((original.pcpSize ?? 1) !== s.pcpSize) {
    patch.pcpSize = s.pcpSize;
    changes.push(`PCP=${original.pcpSize ?? 1} → ${s.pcpSize}`);
  }
  if ((original.dcpSize ?? 1) !== s.dcpSize) {
    patch.dcpSize = s.dcpSize;
    changes.push(`DCP=${original.dcpSize ?? 1} → ${s.dcpSize}`);
  }
  if (Boolean(original.enableEp) !== s.enableEp) {
    patch.enableEp = s.enableEp;
    changes.push(s.enableEp ? "开启 EP" : "关闭 EP");
  }
  if (original.enableSharedExpertDp && !s.enableSharedExpertDp) {
    patch.enableSharedExpertDp = false;
    changes.push("清理 shared_expert_dp");
  }
  if (original.enableEplb && !s.enableEplb) {
    patch.enableEplb = false;
    patch.dynamicEplb = false;
    patch.numRedundantExperts = 0;
    changes.push("关闭当前机型不支持的 EPLB");
  } else {
    const origRedundant = Math.max(0, Math.trunc(original.numRedundantExperts ?? 0));
    const nextRedundant = Math.max(0, Math.trunc(s.numRedundantExperts ?? 0));
    if (origRedundant !== nextRedundant) {
      patch.numRedundantExperts = nextRedundant;
      changes.push(`冗余专家 ${origRedundant} → ${nextRedundant}`);
    }
  }
  if (
    Math.abs((original.gpuMemoryUtilization ?? DEFAULT_GPU_MEMORY_UTILIZATION) - s.gpuMemoryUtilization) >
    1e-4
  ) {
    patch.gpuMemoryUtilization = s.gpuMemoryUtilization;
    changes.push(`显存预算 u → ${s.gpuMemoryUtilization.toFixed(2)}`);
  }
  if (original.cudagraphMode !== undefined && original.cudagraphMode !== s.cudagraphMode) {
    patch.cudagraphMode = s.cudagraphMode;
    changes.push(`图模式 → ${s.cudagraphMode}`);
  }
  if (original.maxModelLen !== undefined && original.maxModelLen !== s.maxModelLen) {
    patch.maxModelLen = s.maxModelLen;
    changes.push(`max_model_len → ${s.maxModelLen}`);
  }

  return { patch, changes };
}

function computeAlignedRedundantCandidates(params: {
  numExperts: number;
  requested: number;
  epWorldSize: number;
  canUseEplb: boolean;
  enableEp: boolean;
  hasEplbFlag: boolean;
}): number[] {
  const { numExperts, requested, epWorldSize, canUseEplb, enableEp, hasEplbFlag } = params;
  const safe = Math.max(0, Math.trunc(requested));
  if (safe === 0) return [0];
  if (!canUseEplb || !enableEp || !hasEplbFlag || numExperts <= 0 || epWorldSize <= 1) return [0];
  if ((numExperts + safe) % epWorldSize === 0) return [safe];
  const rem = (numExperts + safe) % epWorldSize;
  const down = safe - rem;
  const up = safe + (epWorldSize - rem);
  const cands: number[] = [];
  if (down > 0 && up - safe >= safe - down) {
    cands.push(down, up, 0);
  } else {
    if (up > 0) cands.push(up);
    if (down > 0) cands.push(down);
    cands.push(0);
  }
  return Array.from(new Set(cands));
}

/**
 * 混部单池「一键修成最小可行配比」：保留用户卡型与尽可能多的参数意图，自动消除规则硬阻断、OOM 与 1-u 余量溢出。
 */
export function solveMinimalViableColocatedPlan(input: DeployPlanInput): ColocatedAutoFixResult {
  const initial = evaluateDeployPlan(input);
  if (isDeployPlanHealthy(initial)) {
    return {
      solved: true,
      changed: false,
      patch: {},
      report: initial,
      summary: "当前混部配置无阻塞且显存余量充足，无需调整。",
      changes: [],
    };
  }

  const spec = initial.spec;
  const card = initial.card;
  const isMoe = initial.isMoe;
  const moeInfo = getMoeInfo(spec);
  const maxPos = spec.maxPosition > 0 ? spec.maxPosition : 32768;
  const baseCudagraph: CudaGraphMode = card.family === "310P" ? "NONE" : (input.cudagraphMode ?? "PIECEWISE");
  const baseKv: KvCacheDtype =
    (input.kvCacheDtype ?? "auto") === "mxfp8" && card.family !== "A5"
      ? "auto"
      : (input.kvCacheDtype ?? "auto");
  const baseUtil =
    initial.headroomStatus === "overflow"
      ? card.family === "310P"
        ? 0.85
        : 0.9
      : Math.min(
          card.family === "310P" ? 0.85 : 0.94,
          Math.max(0.75, input.gpuMemoryUtilization ?? (card.family === "310P" ? 0.85 : isMoe ? 0.9 : 0.92)),
        );
  const canUseEplb = card.family === "A3" || card.family === "A5";
  const hasEplbFlag = Boolean(input.enableEplb || input.dynamicEplb);
  const origRedundant = Math.max(0, Math.trunc(input.numRedundantExperts ?? 0));
  const initialMaxLen =
    input.maxModelLen !== undefined && input.maxModelLen > maxPos && !input.allowLongMaxModelLen
      ? maxPos
      : (input.maxModelLen ?? Math.min(maxPos, 32768));

  const sanitizedPrec = sanitizePrecisionForCard(input.weightPrecision ?? "bf16", card, isMoe);
  const precisionOrder: WeightPrecision[] =
    card.family === "310P"
      ? Array.from(new Set<WeightPrecision>([sanitizedPrec, "w8a8sc_310p"]))
      : Array.from(
          new Set<WeightPrecision>([
            sanitizedPrec,
            ...(isMoe ? (["w8a8_dynamic", "w4a8"] as const) : (["w8a8", "w8a8_dynamic", "w4a8"] as const)),
          ]),
        );

  const maxLenCandidates = Array.from(
    new Set<number>([initialMaxLen, Math.min(initialMaxLen, 8192), Math.min(initialMaxLen, 4096)]),
  ).filter((n) => n >= 512);

  for (const candMaxLen of maxLenCandidates) {
    for (const prec of precisionOrder) {
      const sanitizedInput: DeployPlanInput = {
        ...input,
        model: spec,
        weightPrecision: prec,
        kvCacheDtype: baseKv,
        cudagraphMode: baseCudagraph,
        gpuMemoryUtilization: baseUtil,
        maxModelLen: candMaxLen,
        enableEp: isMoe,
        ...((input.tpSize ?? 1) <= 1 ? { enableSharedExpertDp: false } : {}),
        ...(!canUseEplb ? { enableEplb: false, dynamicEplb: false, numRedundantExperts: 0 } : {}),
      };

      const directEpWorld = isMoe
        ? Math.max(1, Math.round(input.tpSize ?? 1)) *
          Math.max(1, Math.round(input.dpSize ?? 1)) *
          Math.max(1, Math.round(input.pcpSize ?? 1))
        : 1;
      const directRedundantCands = computeAlignedRedundantCandidates({
        numExperts: moeInfo.numExperts,
        requested: origRedundant,
        epWorldSize: directEpWorld,
        canUseEplb,
        enableEp: isMoe,
        hasEplbFlag,
      });

      let directProbe: DeployPlanReport | null = null;
      for (const candRedundant of directRedundantCands) {
        const direct = evaluateDeployPlan({
          ...sanitizedInput,
          numRedundantExperts: candRedundant,
        });
        if (!directProbe) directProbe = direct;
        if (isDeployPlanHealthy(direct)) {
          const { patch, changes } = buildColocatedDiff(input, direct);
          return {
            solved: true,
            changed: changes.length > 0,
            patch,
            report: direct,
            summary:
              changes.length > 0 ? `已自动修成最小可行配比：${changes.join("，")}。` : "已修成可行配比。",
            changes,
          };
        }
      }

      const q4 = directProbe!.fourQuestions.q4Recommendation;
      if (q4.feasible && !q4.unsolvable && q4.recommendedTp !== null && q4.recommendedPp !== null) {
        const recTp = q4.recommendedTp;
        const recPp = q4.recommendedPp;
        const recDp = q4.recommendedDp ?? 1;
        const recPcp = q4.recommendedPcp ?? 1;
        const recDcp = q4.recommendedDcp ?? 1;
        const recPrec = sanitizePrecisionForCard(q4.recommendedPrecision, card, isMoe);
        const recUtil = q4.recommendedGpuMemoryUtilization;
        // Prefer EP=on for multi-rank MoE when equally healthy (Ascend MoE production standard)
        const epPreference: boolean[] =
          isMoe && recTp * recDp * recPcp > 1 && !q4.recommendedEnableEp
            ? [true, false]
            : [q4.recommendedEnableEp];

        for (const recEp of epPreference) {
          const recEpWorld = recEp ? recTp * recDp * recPcp : 1;
          const recRedundantCands = computeAlignedRedundantCandidates({
            numExperts: moeInfo.numExperts,
            requested: origRedundant,
            epWorldSize: recEpWorld,
            canUseEplb,
            enableEp: recEp,
            hasEplbFlag,
          });
          for (const candRedundant of recRedundantCands) {
            const candidate: DeployPlanInput = {
              ...sanitizedInput,
              weightPrecision: recPrec,
              tpSize: recTp,
              ppSize: recPp,
              dpSize: recDp,
              pcpSize: recPcp,
              dcpSize: recDcp,
              enableEp: recEp,
              ...(recTp <= 1 || !recEp ? { enableSharedExpertDp: false } : {}),
              numRedundantExperts: candRedundant,
              gpuMemoryUtilization: recUtil,
            };
            const candReport = evaluateDeployPlan(candidate);
            if (isDeployPlanHealthy(candReport)) {
              const { patch, changes } = buildColocatedDiff(input, candReport);
              return {
                solved: true,
                changed: changes.length > 0,
                patch,
                report: candReport,
                summary:
                  changes.length > 0 ? `已自动修成最小可行配比：${changes.join("，")}。` : "已修成可行配比。",
                changes,
              };
            }
          }
        }
      }
    }
  }

  return {
    solved: false,
    changed: false,
    patch: {},
    report: initial,
    summary: `在 ${card.shortName} 上即使降精并扩展至 64 逻辑卡仍无可行解，建议改换更大显存卡型（如 Atlas A2 64G / A3 / 950DT）。`,
    changes: [],
  };
}

/**
 * 切换模型时的智能合理起步默认值（混部单池）：
 * 依据模型规模、MoE/MLA 架构与目标卡型，优先给出生产常见且经 `evaluateDeployPlan` 验证可直接启动的精度与并行配比。
 */
export function getSmartColocatedStarterDefaults(
  model: string | ModelSpec | Record<string, unknown>,
  options?: SmartStarterOptions,
): ColocatedStarterDefaults {
  const spec = resolveSpecOrThrow(model);
  const cardId: AscendCalcCardId = options?.cardId ?? "a2-64g";
  const version: RuleVersion = options?.version ?? DEFAULT_RULE_VERSION;
  const card = getAscendCalcCard(cardId);
  const moe = getMoeInfo(spec);
  const paramsB = analyzeParams(spec).total / 1e9;
  const maxPos = spec.maxPosition > 0 ? spec.maxPosition : 32768;
  const starterMaxLen = Math.min(maxPos, options?.maxModelLen ?? (card.family === "310P" ? 8192 : 32768));
  const defaultUtil = card.family === "310P" ? 0.85 : moe.isMoe ? 0.9 : 0.92;
  const cudagraphMode: CudaGraphMode = card.family === "310P" ? "NONE" : "PIECEWISE";

  const starterPrecision: WeightPrecision =
    card.family === "310P"
      ? paramsB >= 10
        ? "w8a8sc_310p"
        : "fp16"
      : moe.isMoe
        ? "w8a8_dynamic"
        : paramsB >= 55
          ? "w8a8_dynamic"
          : card.hbmGiB <= 32 && paramsB >= 20
            ? "w8a8"
            : "bf16";

  // 1. Check curated Wave4 demo preset recommendation first (verified via evaluateDeployPlan)
  const matchedWave4 =
    typeof model === "string" ? findWave4DemoPreset(model) : WAVE4_DEMO_PRESETS.find((w) => w.id === spec.id);
  if (matchedWave4) {
    const curatedPrec = sanitizePrecisionForCard(matchedWave4.recommendedPrecision, card, moe.isMoe);
    const curatedTp = matchedWave4.recommendedTp;
    const curatedPp =
      card.id === "a3-die64g" && matchedWave4.id === "deepseek-v3-mla" ? 1 : matchedWave4.recommendedPp;
    const curatedDp =
      card.id === "a3-die64g" && matchedWave4.id === "deepseek-v3-mla" ? 2 : matchedWave4.recommendedDp;
    const curatedEp = matchedWave4.recommendedEnableEp && moe.isMoe;
    const curatedReport = evaluateDeployPlan({
      model: spec,
      cardId,
      version,
      weightPrecision: curatedPrec,
      kvCacheDtype: "auto",
      tpSize: curatedTp,
      ppSize: curatedPp,
      dpSize: curatedDp,
      pcpSize: 1,
      dcpSize: 1,
      enableEp: curatedEp,
      gpuMemoryUtilization: defaultUtil,
      maxModelLen: starterMaxLen,
      cudagraphMode,
    });
    if (isDeployPlanHealthy(curatedReport)) {
      return {
        cardId,
        weightPrecision: curatedPrec,
        kvCacheDtype: "auto",
        tpSize: curatedTp,
        ppSize: curatedPp,
        dpSize: curatedDp,
        pcpSize: 1,
        dcpSize: 1,
        enableEp: curatedEp,
        gpuMemoryUtilization: defaultUtil,
        maxModelLen: starterMaxLen,
        cudagraphMode,
        rationale: `已按 ${spec.name} 推荐生产起步配比载入（${curatedPrec.toUpperCase()} · TP=${curatedTp}${curatedPp > 1 ? ` PP=${curatedPp}` : ""}${curatedDp > 1 ? ` DP=${curatedDp}` : ""}${curatedEp ? " · EP=开" : ""}），可直接启动。`,
      };
    }
  }

  // 2. Search clean power-of-2 production topologies (preferring PP=1 and EP=on for multi-rank MoE)
  const firstAttn = spec.layers[0]?.attention;
  const fullAttn = spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention ?? firstAttn;
  const hasMla = spec.layers.some(
    (l) => l.attention.kind === "mla" || (l.attention.kind === "dsa" && l.attention.kvLoraRank !== undefined),
  );
  const isGlmNext = (spec.modelType ?? "").toLowerCase().startsWith("glm5_next");
  const validTps = [1, 2, 4, 8, 16].filter((tp) => {
    if (isGlmNext && spec.numAttentionHeads !== undefined && spec.numAttentionHeads % tp !== 0) {
      return false;
    }
    if (firstAttn && firstAttn.numHeads % tp !== 0) return false;
    if (fullAttn && fullAttn.kind !== "linear_kda" && fullAttn.numHeads % tp !== 0) return false;
    if (!hasMla && fullAttn && fullAttn.kind !== "linear_kda") {
      return fullAttn.numKvHeads >= tp ? fullAttn.numKvHeads % tp === 0 : tp % fullAttn.numKvHeads === 0;
    }
    return true;
  });

  const numKvHeads = fullAttn && fullAttn.kind !== "linear_kda" ? fullAttn.numKvHeads : 8;
  const prodCandidates: Array<{ tp: number; pp: number; dp: number; enableEp: boolean }> = [];
  if (moe.isMoe) {
    // Power-of-2 worlds [1, 2, 4, 8, 16, 32], preferring PP=1 and EP=on (and avoiding KV replication when DP can share EP)
    for (const world of [1, 2, 4, 8, 16, 32]) {
      const combosForWorld: Array<{ tp: number; pp: number; dp: number; enableEp: boolean; score: number }> =
        [];
      for (const pp of [1, 2, 4]) {
        if (world % pp !== 0) continue;
        const perStage = world / pp;
        for (const tp of validTps) {
          if (perStage % tp !== 0) continue;
          const dp = perStage / tp;
          if (dp < 1 || (dp & (dp - 1)) !== 0) continue;
          if (world === 1) {
            combosForWorld.push({ tp: 1, pp: 1, dp: 1, enableEp: false, score: 0 });
          } else {
            const kvRepPenalty = !hasMla && tp > numKvHeads ? 2 : 0;
            const ppPenalty = (pp - 1) * 10;
            const tpTooSmallPenalty = tp === 1 && dp > 4 ? 3 : 0;
            combosForWorld.push({
              tp,
              pp,
              dp,
              enableEp: true,
              score: ppPenalty + kvRepPenalty + tpTooSmallPenalty,
            });
          }
        }
      }
      combosForWorld.sort((a, b) => a.score - b.score || b.tp - a.tp);
      for (const c of combosForWorld) {
        prodCandidates.push({ tp: c.tp, pp: c.pp, dp: c.dp, enableEp: c.enableEp });
      }
    }
  } else {
    for (const pp of [1, 2, 4]) {
      for (const tp of validTps) {
        if (tp * pp > 32) continue;
        prodCandidates.push({ tp, pp, dp: 1, enableEp: false });
      }
    }
  }

  for (const cand of prodCandidates) {
    const rep = evaluateDeployPlan({
      model: spec,
      cardId,
      version,
      weightPrecision: starterPrecision,
      kvCacheDtype: "auto",
      tpSize: cand.tp,
      ppSize: cand.pp,
      dpSize: cand.dp,
      pcpSize: 1,
      dcpSize: 1,
      enableEp: cand.enableEp,
      gpuMemoryUtilization: defaultUtil,
      maxModelLen: starterMaxLen,
      cudagraphMode,
    });
    if (isDeployPlanHealthy(rep)) {
      const s = rep.inputSummary;
      return {
        cardId,
        weightPrecision: s.weightPrecision,
        kvCacheDtype: s.kvCacheDtype,
        tpSize: s.tpSize,
        ppSize: s.ppSize,
        dpSize: s.dpSize,
        pcpSize: s.pcpSize,
        dcpSize: s.dcpSize,
        enableEp: s.enableEp,
        gpuMemoryUtilization: s.gpuMemoryUtilization,
        maxModelLen: s.maxModelLen,
        cudagraphMode: s.cudagraphMode,
        rationale: `已为 ${spec.name} 自动匹配 ${card.shortName} 合理起步配比（${s.weightPrecision.toUpperCase()} · TP=${s.tpSize}${s.ppSize > 1 ? ` PP=${s.ppSize}` : ""}${s.dpSize > 1 ? ` DP=${s.dpSize}` : ""}${s.enableEp ? " · EP=开" : ""}），避免默认沿用高精/低卡导致爆红 OOM。`,
      };
    }
  }

  // 3. Fallback to full solver (handles quantization downgrade / constrained cards / non-standard heads)
  const solved = solveMinimalViableColocatedPlan({
    model: spec,
    cardId,
    version,
    weightPrecision: starterPrecision,
    kvCacheDtype: "auto",
    tpSize: 1,
    ppSize: 1,
    dpSize: 1,
    pcpSize: 1,
    dcpSize: 1,
    enableEp: moe.isMoe,
    gpuMemoryUtilization: defaultUtil,
    maxModelLen: starterMaxLen,
    cudagraphMode,
  });

  const s = solved.report.inputSummary;
  return {
    cardId,
    weightPrecision: s.weightPrecision,
    kvCacheDtype: s.kvCacheDtype,
    tpSize: s.tpSize,
    ppSize: s.ppSize,
    dpSize: s.dpSize,
    pcpSize: s.pcpSize,
    dcpSize: s.dcpSize,
    enableEp: s.enableEp,
    gpuMemoryUtilization: s.gpuMemoryUtilization,
    maxModelLen: s.maxModelLen,
    cudagraphMode: s.cudagraphMode,
    rationale: solved.solved
      ? `已为 ${spec.name} 自动匹配 ${card.shortName} 合理起步配比（${s.weightPrecision.toUpperCase()} · TP=${s.tpSize}${s.ppSize > 1 ? ` PP=${s.ppSize}` : ""}${s.dpSize > 1 ? ` DP=${s.dpSize}` : ""}${s.enableEp ? " · EP=开" : ""}），避免默认沿用高精/低卡导致爆红 OOM。`
      : `当前卡型 ${card.shortName} 无法装下 ${spec.name}，已填入最保守量化起步值，建议改换更大显存卡型。`,
  };
}
