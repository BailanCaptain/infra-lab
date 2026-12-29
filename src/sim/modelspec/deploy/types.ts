import type { HcclMemoryEstimate, ProfileRunOverlapInfo } from "../../rules/hcclAccounting";
import type { CudaGraphMode, RuleVersion } from "../../rules/types";
import {
  ASCEND_CALC_CARDS,
  type AscendCalcCardId,
  type AscendCalcCardSpec,
  getAscendCalcCard,
  getCardMaxRanksPerNode,
} from "../deployCards";
import type { CaptureSettings, GraphCapture } from "../graphCapture";
import type { BlockLayout } from "../kvAdmission";
import type { placeDevices } from "../placement";
import type { WeightPrecision } from "../precisions";
import { getPerRankKvHeadLayout } from "../rankProjections";
import type { draftGatherPressure } from "../runtimePressure";
import type { IndexerLayout } from "../sparseIndexer";
import type { ModelSpec, QuantPrecisionMap } from "../types";
import type { VisionEncoderLedger } from "./visionEncoder";

export type { VisionEncoderLedger };
export { getPerRankKvHeadLayout };

export const KIB = 1024;
export const MIB = 1024 ** 2;
export const GIB = 1024 ** 3;
export const DEFAULT_GPU_MEMORY_UTILIZATION = 0.92;
export const DEFAULT_BLOCK_SIZE = 128;
export const DEFAULT_MAX_NUM_BATCHED_TOKENS = 2048;
export const DEFAULT_MAX_NUM_SEQS = 256;

export type CalcEvidenceLevel = "C" | "D" | "I";
export type { WeightPrecision } from "../precisions";
export {
  ASCEND_CALC_CARDS,
  type AscendCalcCardId,
  type AscendCalcCardSpec,
  getAscendCalcCard,
  getCardMaxRanksPerNode,
};
/** hif8 (v0.34.0+) is outside the Workbench KV capacity model. */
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
  /** 可选：开启 includeVisionEncoder 时 PP 首段单卡常驻的视觉编码器（ViT + Merger/DeepStack）浮点权重 [C/D] */
  visionEncoderBytes?: number;
  /** Engram 卸载至 Host DRAM（每节点，不计入 HBM totalPointBytes）[C] */
  engramHostDramBytes: number;
  /** 单卡 HBM 权重总点估（严格等于上述 HBM 桶之和）[C/D] */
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
    visionEncoderBytes?: CalcEvidenceLevel;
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
  /** Opt-in：将多模态视觉编码器（ViT + Merger/Projector + DeepStack 权重、激活与 EC-Cache 缓冲）纳入显存核算（默认 false，仅文本主干）。 */
  includeVisionEncoder?: boolean | undefined;
  /** 可选：视觉编码器参考图像边长（像素，默认 896）。 */
  visionReferenceImageEdge?: number | undefined;
  /** 可选：NPU EC-Cache 视觉嵌入槽位预算（默认 8192）。 */
  visionEcCacheBudgetTokens?: number | undefined;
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
  /** Expected per-rank HBM weight bytes read in one Decode step at `decodeBatchSize` (coupon-collector touched experts for MoE). */
  decodeWeightTrafficBytesPerStep: number;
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
  /** Optional stage-specific Stage-4 activation/EC-Cache point bytes (when PP-0 carries ViT runtime delta). */
  actPointBytes?: number;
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
    includeVisionEncoder?: boolean;
  };
  /** 模型是否携带结构化视觉编码器配置（可供 UI 展示「仅文本主干 ↔ 含视觉编码器 ViT + EC-Cache」一键切换）。 */
  visionEncoderAvailable: boolean;
  /** 多模态视觉编码器 + EC-Cache 逐项显存与 EPD 传输账单（含 visionSpec 时始终产出，通过 `includedInBudget` 区分预览与计入态）。 */
  visionEncoderLedger?: VisionEncoderLedger;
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
