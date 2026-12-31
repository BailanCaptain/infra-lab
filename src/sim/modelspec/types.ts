/**
 * ModelSpec：从 HuggingFace config.json 归一化得到的模型结构描述。
 * 它是全站唯一的形状来源：教学章时间轴、画面图元、工作台数字都从它派生。
 */

export type AttentionKind = "mha" | "gqa" | "mqa" | "mla" | "linear_kda" | "dsa";

export interface AttentionSpec {
  kind: AttentionKind;
  numHeads: number;
  numKvHeads: number;
  headDim: number;
  /** Qwen3 系列在 RoPE 前对 q/k 做 per-head RMSNorm */
  qkNorm: boolean;
  /** MiniMax M2 normalizes across projected head channels. */
  qkNormPerLayer?: boolean;
  /** Gated attention projects [Q, gate] and applies the gate before o_proj. */
  outputGate?: boolean;
  /** Independent g_proj in Kimi K3 / gated_mla linear_gate in HY4, not a doubling of query width. */
  separateGate?: boolean;
  /** Non-CED cross-layer KV sharing (e.g. Mistral-Large-4 L39..71 sharing L35 KV; omits kv_a_proj/kv_a_norm). */
  kvSharedFrom?: number;
  /** Per-head learnable attention sink vector (HY4 / HY4-Flash, FP32 [numHeads]). */
  learnableSink?: boolean;
  /** Mistral-Large-4 ssmax_scaling.{b,s} + indexer q_input_norm/ssmax_scaling. */
  ssmaxScaling?: boolean;
  /** HY4-Flash compressed indexer (4:1 token-key pooling with gated key/value projections). */
  compressedIndexer?: { heads: number; dim: number; ratio: number; topK: number };
  /** HY4-Flash sandwich_norm post_proj_norm.weight [H] after o_proj. */
  postProjNorm?: boolean;
  linearVariant?: "gdn" | "kda";
  msa?: { heads: number; dim: number; block: number; topK: number };
  qsa?: { heads: number; kvHeads: number; dim: number; ratio: number; budget: number; mrope: boolean };
  bias: boolean;
  ropeTheta: number;
  /** MLA 专用（Wave 4 解锁） */
  qLoraRank?: number;
  kvLoraRank?: number;
  qkRopeHeadDim?: number;
  qkNopeHeadDim?: number;
  vHeadDim?: number;
  /** CSA2 / DSA 稀疏索引器专用（Wave 4 解锁） */
  sparseTopK?: number;
  /** DSA IndexCache reuses the selected positions only. This layer owns its main KV. */
  reusedIndexFrom?: number;
  indexHeadDim?: number;
  indexNumHeads?: number;
  indexerKvDtype?: string;
  indexerKvElemBytes?: number;
  indexerQuantEnabled?: boolean;
  /** GLM-5.3-Flash KPool 索引器压缩率（tokens_per_state，默认 1） */
  indexKpool?: number;
  /** DeepSeek-V4.1 CED/YOCO 跨层共享主 KV 与压缩比（vllm_ascend/models/deepseek_v41） */
  kvSourceLayer?: number;
  isKvSource?: boolean;
  kvCompressRatio?: number;
  isCandidateSource?: boolean;
  kvHeadDim?: number;
  slidingWindow?: number;
  /** V4 uses its own compressor per layer, without V4.1 cross-layer sharing. */
  v4?: {
    groups: number;
    outputRank: number;
    streams: number;
    ratio: 0 | 4 | 128;
    hashVocab?: number;
  };
  /** DeepSeek V4.1 uses a shared 512-wide K/V vector, grouped output
   * projections and an index refreshed only on specified layers. */
  v41?: {
    groups: number;
    outputRank: number;
    streams: number;
    indexLayer?: number;
    /** Later index refreshes refine this source's candidate blocks. */
    candidateSourceLayerId?: number;
    candidateTopkBlocks?: number;
    candidateBlockSize?: number;
    engramColumns?: number;
    visionBias: boolean;
  };
  /** KDA / 线性注意力递推状态专用（Wave 4 解锁） */
  linearNumKeyHeads?: number;
  linearNumValueHeads?: number;
  linearKeyHeadDim?: number;
  linearValueHeadDim?: number;
  linearConvKernelDim?: number;
  linearStateDtypeBytes?: number;
  linearConvDtypeBytes?: number;
}

export interface EngramSpec {
  kind?: "ple";
  enabled: boolean;
  vocabSize: number;
  hiddenSize: number;
  layerIds: number[];
  cpuOffload?: boolean;
  dpSharedMemory: boolean;
  etpSize?: number;
  dtypeBytes: number;
  /** Physical row counts in layerIds order, including per-hash padding. */
  numEmbeddings?: number[];
}

export function engramParameters(t: EngramSpec, layers?: ReadonlySet<number>) {
  return t.layerIds.reduce(
    (sum, id, i) =>
      sum + (!layers || layers.has(id) ? (t.numEmbeddings?.[i] ?? t.vocabSize) * t.hiddenSize : 0),
    0,
  );
}

export interface DsparkMarkovHeadSpec {
  enabled: boolean;
  /** 低秩马尔可夫头秩 r（E, W 两组 [vocabSize, rank] 矩阵） */
  rank: number;
  /** rank 是否在 config.json 中显式声明（false 表示按常规低秩默认推导） */
  rankDeclared: boolean;
  /** 草稿词表大小（默认复用主干 vocab） */
  vocabSize: number;
  /** markov_w2 在 vllm-ascend 中以 disable_tp=True 构造（跨 TP 复制） */
  replicatedAcrossTp: boolean;
}

export interface DsparkConfidenceHeadSpec {
  enabled: boolean;
  /** 置信头隐层宽度（0 表示单层线性投影 -> 1） */
  hiddenDim: number;
  /** 输入是否拼接马尔可夫嵌入 e_i（C(h_i, e_i) vs C(h_i)） */
  inputIncludesMarkovEmbed: boolean;
  declared: boolean;
}

export interface BundledDsparkSpec {
  /** Draft architecture variant (default "dspark" = DeepSeek-V4/V4.1). */
  kind?: "dspark" | "dfly" | "mistral_dspark";
  /** Hidden states concatenated for the single TP-sharded main_proj. */
  targetLayerIds?: readonly number[];
  /** 打包在主模型权重内的 DSpark 草稿层数（如 DeepSeek-V4.1-Flash 为 3，不计入主干 40 层） */
  numLayers: number;
  /** 单轮最多提出的候选 token 数（DeepSeek-V4.1-Flash 为 5） */
  maxDraftTokens: number;
  /** 草稿层隐层宽度（默认与主干 hidden 一致） */
  hidden: number;
  /** 单层草稿注意力结构 */
  attention: AttentionSpec;
  /** 单层草稿 FFN / MoE 结构 */
  mlp: MlpSpec;
  /** 是否与主干共享 embed_tokens（共享时不重复计入草稿权重） */
  sharesEmbedTokens: boolean;
  /** 是否与主干共享 lm_head（共享时不重复计入草稿权重） */
  sharesLmHead: boolean;
  /** 独立草稿词表大小（sharesEmbedTokens/sharesLmHead 为 false 时生效） */
  vocabSize: number;
  /** DSpark 低秩马尔可夫偏置头配置 */
  markovHead: DsparkMarkovHeadSpec;
  /** DSpark 置信头配置（驱动 MRV2 动态验证预算） */
  confidenceHead: DsparkConfidenceHeadSpec;
  /** HY4 / HY4-Flash DFLY hidden_correction SwiGLU adapter (5*H*H + 2*H). */
  dflyHiddenCorrection?: boolean;
  /** Mistral-Large-4 mtp_dspark autoregressive joint_proj output width (3 * markovRank). */
  mistralJointHidden?: number;
  /** 是否由 config.json 显式字段声明（false 表示按 deepseek_v41 已知 3 层架构默认补全） */
  declaredInConfig: boolean;
  /** 证据等级 */
  evidenceLevel: "C" | "D" | "I";
  /** 结构来源与边界说明 */
  sourceNote: string;
}

/** 归一化后的量化精度标记（保留 ModelSlim 原始大写 token） */
export type QuantPrecisionToken =
  | "FLOAT"
  | "BF16"
  | "FP16"
  | "FP32"
  | "W8A8"
  | "W8A8_DYNAMIC"
  | "W8A8S"
  | "W8A8SC"
  | "W8A16"
  | "W4A8"
  | "W4A8_DYNAMIC"
  | "W4A16"
  | "FP8"
  | "FP8_DYNAMIC"
  | "HIF8"
  | "MXFP4"
  | "MXFP8"
  | (string & {});

/** 逐层可回算的模块/投影角色 */
export type QuantModuleRole =
  | "q_proj"
  | "k_proj"
  | "v_proj"
  | "o_proj"
  | "o_a_proj"
  | "o_b_proj"
  | "engram.wkv"
  | "qkv_proj"
  | "q_a_proj"
  | "q_b_proj"
  | "kv_a_proj_with_mqa"
  | "kv_b_proj"
  | "qkv_a_proj"
  | "indexer"
  | "ple.key_proj"
  | "ple.value_proj"
  | "compressor.wkv"
  | "compressor.wgate"
  | "indexer.compressor.wkv"
  | "indexer.compressor.wgate"
  | "linear_qkvz_proj"
  | "linear_z_proj"
  | "linear_ba_proj"
  | "linear_a_proj"
  | "linear_b_proj"
  | "linear_gate_proj"
  | "b_proj"
  | "f_a_proj"
  | "f_b_proj"
  | "g_proj"
  | "routed_expert_down_proj"
  | "routed_expert_up_proj"
  | "g_a_proj"
  | "g_b_proj"
  | "mlp.gate_proj"
  | "mlp.up_proj"
  | "mlp.down_proj"
  | "mlp.gate_up_proj"
  | "mlp.router"
  | "experts"
  | "shared_experts"
  | "shared_experts.gate_proj"
  | "shared_experts.up_proj"
  | "shared_experts.down_proj"
  | "shared_head.head"
  | "eh_proj";

/** 顶层非层内模块角色 */
export type QuantTopLevelRole = "embed_tokens" | "lm_head";

/** 单层量化精度明细 */
export interface ExpertLayout {
  /** Maximum expert ID plus one. Zero denotes a fused projection across all experts. */
  span: number;
  complete: boolean;
  conflict?: boolean;
  /** Number of gate/up and down projections per precision when not uniform. */
  projections?: Readonly<Record<string, readonly [number, number]>>;
}
export interface QuantLayerPrecisionEntry {
  expertLayout?: ExpertLayout;
  layerIndex: number;
  /** 本层各模块角色 -> 精度 token（若专家内部混精度，写入占比最高 token 并附精确计数） */
  modules: Partial<Record<QuantModuleRole, QuantPrecisionToken>>;
  /** MoE 路由专家内部各精度条目数 */
  expertPrecisionCounts?: Readonly<Record<string, number>>;
  /** MoE 路由专家总条目数 */
  expertTotalCount?: number;
  /** 共享专家内部各精度条目数 */
  sharedExpertPrecisionCounts?: Readonly<Record<string, number>>;
  /** 共享专家总条目数 */
  sharedExpertTotalCount?: number;
  /** 本层线性/专家条目中量化条目数 */
  quantizedCount: number;
  /** 本层线性/专家条目中 FLOAT/BF16/FP16 条目数 */
  floatCount: number;
  /** 本层浮点回退比例（floatCount / (quantizedCount + floatCount)，范围 [0, 1]） */
  floatFraction: number;
}

/** 从 quant_model_description.json 提取的结构化逐层/逐模块精度映射 */
export type ConditionalTableFormat = "bf16" | "int8" | "mxfp8" | "unsupported";
export interface QuantPrecisionMap {
  /** ModelSlim LI cache override and its independent projection fallback.
   * These tags do not select the main SFA cache dtype. */
  sparseIndexer?: Readonly<Record<number, { projection?: string; cache?: string }>>;
  /** An explicit is_rot_used marker in a ModelSlim descriptor. */
  rotation?: boolean;
  /** Conditional tables have independent scales and checkpoint markers. */
  conditionalTables?: {
    ple?: ConditionalTableFormat;
    engram: Readonly<Record<number, ConditionalTableFormat>>;
  };
  /** 顶层 model_quant_type（大写，可选） */
  modelQuantType?: QuantPrecisionToken;
  /** 描述文件中声明的分组大小。0 表示按通道，与未声明分开保留。 */
  groupSize?: number;
  /** 顶层模块精度（embed_tokens / lm_head） */
  topLevel: Partial<Record<QuantTopLevelRole, QuantPrecisionToken>>;
  /** 逐层精度映射（key 为 0-based 层号） */
  layers: Readonly<Record<number, QuantLayerPrecisionEntry>>;
  /** 已识别到逐层条目的层数 */
  mappedLayerCount: number;
  /** 全部可回算模块条目总数（含 topLevel 与各层线性/专家条目） */
  mappedModuleCount: number;
  /** 全部条目中 FLOAT/BF16/FP16 的条目数 */
  floatModuleCount: number;
  /** 全部条目中量化条目数 */
  quantizedModuleCount: number;
  /** 至少包含 1 个 FLOAT 线性/专家条目的层号列表（升序） */
  floatFallbackLayers: readonly number[];
  /** 全层所有线性/专家条目均为 FLOAT 的层号列表（升序） */
  fullyFloatLayers: readonly number[];
  /** 出现过的所有非浮点量化精度 token 集合 */
  quantTokens: readonly QuantPrecisionToken[];
  /** 汇总说明 */
  summary: string;
}

export type MlpSpec =
  | { kind: "dense"; intermediate: number; act: string }
  | {
      kind: "moe";
      numExperts: number;
      topK: number;
      moeIntermediate: number;
      numSharedExperts: number;
      sharedIntermediate: number;
      sharedGate?: boolean;
      correctionBias?: boolean;
      routerFp32?: boolean;
      /** Kimi K3 / HY4-Flash projects routed experts into a smaller hidden space. */
      routedHidden?: number;
      /** Kimi K3 carries routed_expert_norm [R]; HY4-Flash omits it in favor of combine_output_norm [H]. */
      routedNorm?: boolean;
      normTopkProb: boolean;
      act: string;
    };

export interface LayerSpec {
  index: number;
  /** mHC residual streams on the main transformer layers only. */
  residualStreams?: number;
  /** HY4 / HY4-Flash IHC residual streams (2*m*(m*H+1)+2 per attn/mlp + m*(m*H+1)+1 head). */
  ihcStreams?: number;
  /** HY4-Flash sandwich_norm post-MLP norm (post_fc2_norm / combine_output_norm [H]). */
  postMlpNorm?: boolean;
  /** HY4-Flash per-layer Engram projections & per-stream norms. */
  hyEngram?: { embedDim: number; streams: number };
  attentionResidual?: { blockSize: number };
  hyperConnection?: {
    streams: number;
    rank: number;
    ple?: { width: number; conv: number; size: number; heads: number };
  };
  attention: AttentionSpec;
  mlp: MlpSpec;
}

export type Dtype = "bfloat16" | "float16" | "float32" | "int8" | "fp8";

export interface ModelStartupConfigError {
  id: string;
  title: string;
  message: string;
  remediation: string;
  source: string;
}

export interface ModelSpec {
  id: string;
  name: string;
  modelType: string;
  architectures: string[];
  hidden: number;
  numLayers: number;
  numAttentionHeads?: number;
  vocab: number;
  tieWordEmbeddings: boolean;
  rmsNormEps: number;
  dtype: Dtype;
  /** 权重每参数字节（按 dtype；量化模型在 M2 扩展为分模块） */
  bytesPerParam: number;
  initializerRange: number;
  maxPosition: number;
  /** 经 vLLM _get_and_verify_max_len 推导后的最大上下文上限（含 linear/dynamic 等未预乘 factor，YaRN/LongRoPE 不重复乘） */
  derivedMaxPosition?: number | undefined;
  /** vLLM --max-model-len auto / -1 的默认起始上限（LongRoPE 下取 original_max_position_embeddings，其余取 derivedMaxPosition） */
  autoDefaultMaxPosition?: number | undefined;
  /** config.json 顶层或 text_config 声明的 model_max_length（供 --max-model-len 校验优先级使用） */
  modelMaxLength?: number | undefined;
  /** 是否声明了 rope_scaling（如 YaRN / Dynamic NTK）以允许超过原始 max_position_embeddings */
  hasRopeScaling?: boolean;
  /** 模型自带 config.py 在冷启动初始化时直接抛出的不合法/未实现配置项 */
  startupConfigErrors?: readonly ModelStartupConfigError[];
  /** 逐层描述，支持异构模型（不同层不同注意力/MLP 类型） */
  layers: LayerSpec[];
  /** Physical-vs-runtime looped execution schedule (e.g. GLM-5.4: 26 + 28*2 + 24 = 106 steps over 78 physical layers). */
  executionSchedule?: {
    prelude: number;
    loopLayers: number;
    cycles: number;
    coda: number;
    swaWindow?: number;
    totalSteps: number;
    loopGateParams: number;
  };
  /** Top-level learned weights outside layers[] (e.g. GLM-5.4 loop_region_gate, Mistral-Large-4 lerope.alpha). */
  topLevelExtraParams?: number;
  /** MTP / NextN 预测层数 */
  numMtpLayers: number;
  /** 一体打包在主模型权重内的 DSpark 草稿配置（如 DeepSeek-V4.1-Flash 3 层 DSpark） */
  bundledDspark?: BundledDsparkSpec;
  /** Engram 外挂条件记忆配置（Wave 4 解锁） */
  engram?: EngramSpec;
  /** 是否从多模态 config.json 解包语言主干（text_config 嵌套或存在顶层 vision_config） */
  isMultimodalTextOnly?: boolean;
  /** 顶层存在 vision_config（ViT / Projector）且语言主干解析已省略视觉侧权重 */
  visionConfigOmitted?: boolean;
  /** 从 vision_config / visual / vision_tower 解析出的视觉编码器结构（供 opt-in ViT + EC-Cache 显存核算） */
  visionSpec?: VisionEncoderSpec;
  /** config 中存在但解析器未使用的字段，页面上显式列出 */
  unrecognized: string[];
  source: { url?: string; note?: string };
}

/** 多模态视觉编码器（ViT + Merger/Projector + DeepStack）结构规格 */
export interface VisionEncoderSpec {
  /** 视觉子模块 model_type（如 qwen3_vl / qwen3_vl_moe / qwen3_5 / glm5_next_vision / clip_vision_model） */
  modelType: string;
  /** ViT Transformer 堆叠层数 */
  depth: number;
  /** ViT 内部隐藏维度 */
  hiddenSize: number;
  /** ViT FFN 中间层维度 */
  intermediateSize: number;
  /** ViT 注意力头数 */
  numHeads: number;
  /** 空间 Patch 像素边长（Qwen3-VL 为 16，Qwen2.5-VL / GLM-5.3 为 14） */
  patchSize: number;
  /** 空间合并倍率（2 表示 2×2=4 个 Patch 合并为 1 个视觉词元槽） */
  spatialMergeSize: number;
  /** 时间 Patch 步长（Qwen3-VL 3D Conv 为 2） */
  temporalPatchSize: number;
  /** 输入图像通道数（通常为 3） */
  inChannels: number;
  /** 投影至语言主干隐藏空间的维度 */
  outHiddenSize: number;
  /** 2D 位置编码表行数（如 Qwen3-VL 为 2304） */
  numPositionEmbeddings?: number;
  /** Qwen3-VL DeepStack 跨层视觉特征注入索引（如 [8, 16, 24]） */
  deepstackVisualIndexes?: readonly number[];
  /** FFN 是否采用 3 矩阵门控（SwiGLU / SiLU-gate）而非 2 矩阵 GELU MLP */
  mlpGateUp?: boolean;
  /** 视觉编码器默认参考图像边长（像素，可选） */
  defaultImageSize?: number;
}

export const DTYPE_BYTES: Record<Dtype, number> = {
  bfloat16: 2,
  float16: 2,
  float32: 4,
  int8: 1,
  fp8: 1,
};

/** 便捷派生 */
export function attnQDim(a: AttentionSpec): number {
  return a.numHeads * a.headDim;
}
export function attnKvDim(a: AttentionSpec): number {
  return a.numKvHeads * a.headDim;
}
