import { ExpertCoverage } from "./expertLayout";
/**
 * 三阶模型权重解析层（L1 扩展预设库 -> L2 HF config.json + 量化描述 -> L3 最小骨架估算器）。
 * 所有路径均产出统一的 `ResolvedModelSource`（含 `ModelSpec` 与诚实置信度标识），供单池与 PD 双池算账共享。
 */

import { evaluateWave3ModelGate, WAVE4_DEMO_PRESETS, type WeightPrecision } from "./deployCalculator";
import { extractStructuralHfConfig, parseHfConfig } from "./parseHfConfig";
import { getPresetSpec, MODEL_PRESETS } from "./presets";
import { findSnapshot, snapshots } from "./presets/snapshots";
import type {
  ConditionalTableFormat,
  ModelSpec,
  QuantLayerPrecisionEntry,
  QuantModuleRole,
  QuantPrecisionMap,
  QuantPrecisionToken,
  QuantTopLevelRole,
} from "./types";

export type ModelResolutionTier = "preset" | "hf-config-json" | "quick-skeleton";
export type ModelResolutionConfidence = "exact-config" | "matched-preset" | "skeleton-estimate";

export interface QuickModelSkeletonInput {
  displayName?: string | undefined;
  /** 模型总参数量（单位 B，例如 72 / 671） */
  totalParamsB: number;
  /** MoE 激活参数量（单位 B，可选，用于校核专家宽度） */
  activeParamsB?: number | undefined;
  numLayers: number;
  hiddenSize: number;
  numAttentionHeads: number;
  numKvHeads: number;
  headDim?: number | undefined;
  archKind: "dense" | "moe" | "mla-moe" | "hybrid-kda";
  numExperts?: number | undefined;
  numExpertsPerTok?: number | undefined;
  numSharedExperts?: number | undefined;
  kvLoraRank?: number | undefined;
  qkRopeHeadDim?: number | undefined;
  vocabSize?: number | undefined;
  maxPositionEmbeddings?: number | undefined;
}

export interface QuantDescriptionHint {
  suggestedPrecision?: WeightPrecision | undefined;
  quantizedModuleCount: number;
  floatModuleCount: number;
  mixedPrecisionNote: string;
  /** 结构化逐层/逐模块精度映射（供权重引擎精确回算混合精度字节与 Scale 差额） */
  precisionMap?: QuantPrecisionMap | undefined;
}

export interface ParsedDraftModelConfig {
  spec: ModelSpec;
  displayName: string;
  compactConfigJson: string;
  rawConfigJson: string;
  draftArchHint: "dspark" | "dflash" | "eagle" | "mtp" | "generic";
}

export interface PathClueSkeletonGuess {
  /** 原始输入路径/模型名 */
  rawModelHint: string;
  /** 检测到的参数量级（单位 B，例如 7 / 8 / 14 / 32 / 70 / 72 / 235 / 671） */
  detectedParamsB: number;
  /** 检测到的激活参数量（如 A22B / A3B / A37B，可选） */
  detectedActiveParamsB?: number | undefined;
  /** 推断出的架构类型 */
  archKind: QuickModelSkeletonInput["archKind"];
  /** 简短标签，用于主按钮与芯片，如 "72B" / "235B MoE" / "671B MLA+MoE" */
  shortLabel: string;
  /** 提取到的线索列表（诚实告知用户推断依据） */
  detectedClues: readonly string[];
  /** 估算说明文案 */
  rationale: string;
  /** 估算置信度标记（永远为 "[I]"，不冒充 L1/L2 精确结构） */
  evidenceTag: "[I]";
  /** 可直接传入 resolveModelFromQuickSkeleton 的骨架参数 */
  skeleton: QuickModelSkeletonInput;
}

export interface ResolvedModelSource {
  tier: ModelResolutionTier;
  spec: ModelSpec;
  displayName: string;
  /** 明确标注准确度级别，避免把估算伪装成实测 */
  confidence: ModelResolutionConfidence;
  presetId?: string | undefined;
  rawConfigJson?: string | undefined;
  compactConfigJson?: string | undefined;
  skeleton?: QuickModelSkeletonInput | undefined;
  /** 从脚本 --model 路径推断出的原始名称与提示 */
  cliModelHint?: string | undefined;
  /** 可选：从 quant_model_description.json 提取的混合精度说明 */
  quantHint?: QuantDescriptionHint | undefined;
  /** 可选：从 quant_model_description.json 提取的逐层/逐模块精度映射 */
  quantPrecisionMap?: QuantPrecisionMap | undefined;
  /** 可选：当由路径线索自动猜骨架生成时附带诚实估算标识（如 "[I] 估算态 · 72B"） */
  estimationBadge?: string | undefined;
  /** 可选：路径线索估算详情 */
  pathClueGuess?: PathClueSkeletonGuess | undefined;
  /** 为 true 时 UI 应醒目提示用户确认或补齐 config.json */
  needsWeightConfirmation: boolean;
}

export interface ExtendedModelPresetItem {
  readonly id: string;
  readonly name: string;
  readonly family: "qwen" | "deepseek" | "glm" | "llama" | "wave4-demo" | "other";
  readonly isMoe: boolean;
  readonly hasMla: boolean;
  readonly hasKda: boolean;
  readonly overlayModelKey:
    | "qwen3-0.6b"
    | "qwen3-8b"
    | "qwen3-30b-a3b"
    | "qwen3-32b"
    | "qwen3-235b-a22b"
    | "deepseek-v3-mla"
    | "deepseek-v4-1-flash"
    | "glm-5-3-flash"
    | "hybrid-kda-gqa"
    | "csa2-sparse-mla"
    | "engram-conditional"
    | "custom-dense"
    | "custom-moe"
    | "custom-mla"
    | "custom-kda";
  readonly rawConfig?: Record<string, unknown> | undefined;
  readonly builtinPresetId?: string | undefined;
  readonly wave4DemoId?: string | undefined;
}

const EXTRA_MAINSTREAM_PRESETS: readonly ExtendedModelPresetItem[] = [
  ...snapshots
    .filter(
      (s) => !MODEL_PRESETS.some((p) => p.id === s.id) && !WAVE4_DEMO_PRESETS.some((p) => p.id === s.id),
    )
    .map(({ id, name, raw, repo }): ExtendedModelPresetItem => {
      const { layers } = getPresetSpec(id);
      const hasKda = layers.some((l) => l.attention.kind === "linear_kda");
      const hasMla = layers.some((l) => l.attention.kind === "mla" || l.attention.kind === "dsa");
      const isMoe = layers.some((l) => l.mlp.kind === "moe");
      const family = repo.startsWith("Qwen/")
        ? "qwen"
        : repo.startsWith("deepseek-ai/")
          ? "deepseek"
          : repo.startsWith("zai-org/GLM")
            ? "glm"
            : repo.startsWith("meta-llama/")
              ? "llama"
              : "other";
      return {
        id,
        name,
        family,
        isMoe,
        hasMla,
        hasKda,
        rawConfig: raw,
        overlayModelKey: hasKda
          ? "custom-kda"
          : hasMla
            ? "custom-mla"
            : isMoe
              ? "custom-moe"
              : "custom-dense",
      };
    }),
  {
    id: "llama3.1-8b",
    name: "Llama-3.1-8B",
    family: "llama",
    isMoe: false,
    hasMla: false,
    hasKda: false,
    overlayModelKey: "custom-dense",
    rawConfig: {
      architectures: ["LlamaForCausalLM"],
      model_type: "llama",
      hidden_size: 4096,
      num_hidden_layers: 32,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      intermediate_size: 14336,
      vocab_size: 128256,
      max_position_embeddings: 131072,
      tie_word_embeddings: false,
      attention_bias: false,
      rms_norm_eps: 1e-5,
      rope_theta: 500000,
      torch_dtype: "bfloat16",
    },
  },
  {
    id: "llama3.1-70b",
    name: "Llama-3.1-70B",
    family: "llama",
    isMoe: false,
    hasMla: false,
    hasKda: false,
    overlayModelKey: "custom-dense",
    rawConfig: {
      architectures: ["LlamaForCausalLM"],
      model_type: "llama",
      hidden_size: 8192,
      num_hidden_layers: 80,
      num_attention_heads: 64,
      num_key_value_heads: 8,
      head_dim: 128,
      intermediate_size: 28672,
      vocab_size: 128256,
      max_position_embeddings: 131072,
      tie_word_embeddings: false,
      attention_bias: false,
      rms_norm_eps: 1e-5,
      rope_theta: 500000,
      torch_dtype: "bfloat16",
    },
  },
];

export const EXTENDED_MODEL_PRESETS: readonly ExtendedModelPresetItem[] = [
  ...MODEL_PRESETS.map((p) => {
    const id = p.id as "qwen3-0.6b" | "qwen3-8b" | "qwen3-30b-a3b" | "qwen3-32b" | "qwen3-235b-a22b";
    const isMoe = id === "qwen3-30b-a3b" || id === "qwen3-235b-a22b";
    return {
      id,
      name: p.name,
      family: "qwen" as const,
      isMoe,
      hasMla: false,
      hasKda: false,
      overlayModelKey: id,
      builtinPresetId: p.id,
    };
  }),
  ...WAVE4_DEMO_PRESETS.map((w) => ({
    id: w.id,
    name: w.shortLabel,
    family: w.id.startsWith("deepseek")
      ? ("deepseek" as const)
      : w.id.startsWith("glm")
        ? ("glm" as const)
        : ("wave4-demo" as const),
    isMoe:
      w.id === "deepseek-v3-mla" ||
      w.id === "deepseek-v4-1-flash" ||
      w.id === "glm-5-3-flash" ||
      w.id === "csa2-sparse-mla",
    hasMla: w.features.includes("MLA"),
    hasKda: w.features.includes("KDA"),
    overlayModelKey: w.id,
    wave4DemoId: w.id,
  })),
  ...EXTRA_MAINSTREAM_PRESETS,
];

const NEUTRAL_PATH_LEAF_RE =
  /^(?:snapshots|[0-9a-f]{7,64}|main|master|latest|v\d+(?:\.\d+)*|checkpoint(?:[-_]\d+)?|step[-_]\d+|epoch[-_]\d+|weights|safetensors|pytorch|hf|model|models|instruct|chat|base)$/i;

/**
 * L1 扩展匹配：从 CLI `--model` 路径或模型名匹配扩展预设库。
 * 拒绝 `<placeholder>`、`$VAR` 未展开变量及未锁定的多模态 VL/Audio/Omni（提示用户通过 L2 config.json 补齐）。
 */
export function matchExtendedPresetId(modelText: string | null | undefined): string | null {
  if (!modelText) return null;
  const trimmed = modelText.trim();
  if (!trimmed || trimmed.includes("<") || trimmed.includes(">") || trimmed.includes("$")) return null;
  const lower = trimmed.toLowerCase();

  // Direct ID match first
  const exact = EXTENDED_MODEL_PRESETS.find(
    (p) => p.id.toLowerCase() === lower || p.name.toLowerCase() === lower,
  );
  if (exact) return exact.id;

  const segments = lower.split(/[\\/]+/).filter(Boolean);
  if (segments.length === 0) return null;
  let seg = segments[segments.length - 1]!;
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    if (!NEUTRAL_PATH_LEAF_RE.test(segments[i]!)) {
      seg = segments[i]!;
      break;
    }
  }

  // Hugging Face cache directories, plain model names and known precision suffixes.
  // A version is part of a checkpoint's identity. Never trim an arbitrary tail.
  const leaf = seg.replace(/^models--[^/]+?--/, "");
  const plain = leaf.replace(
    /(?:[-_.](?:w[48]a(?:8|16)(?:sc|[-_]dynamic)?|fp8|bf16|fp16|int8|awq|gptq))+(?:[-_.]v\d+)?$/i,
    "",
  );
  const snapshot = findSnapshot(leaf) ?? findSnapshot(plain);
  if (snapshot) return snapshot.id;
  // No family fallback for an unregistered vision, audio or retrieval checkpoint.
  if (/(?:^|[^a-z0-9])(?:vl|audio|omni|embedding|reranker|whisper|vit)(?:$|[^a-z0-9])/.test(lower)) {
    return null;
  }

  if (/(?:^|[^a-z0-9])(?:distill|distilled|lite|coder[-_.\s]?v2)(?:$|[^a-z0-9])/.test(seg)) return null;
  const qwen = /^qwen(?:2\.5|3)[-_.\s]?(?:[0-9.]+b)(?:[-_.\s]?a\d+b)?(?:[-_.](?:chat|instruct|base))?$/i;
  if (qwen.test(plain)) {
    const alias = plain.replace(/[-_.](?:chat|instruct|base)$/, "").replace(/[-_\s]/g, "");
    return snapshots.find((s) => s.id.replace(/[-_\s]/g, "") === alias)?.id ?? null;
  }

  // Llama 3.1 / 3.3 family
  if (/(?:^|[^a-z0-9])llama[-_.\s]?3(?:\.[123])?[-_.\s]?70b(?![0-9a-z])/.test(seg)) return "llama3.1-70b";
  if (/(?:^|[^a-z0-9])llama[-_.\s]?3(?:\.[12])?[-_.\s]?8b(?![0-9a-z])/.test(seg)) return "llama3.1-8b";

  if (seg === "deepseekv3forcausallm") return "deepseek-v3-mla";
  if (seg === "deepseekv41forcausallm") return "deepseek-v4-1-flash";
  if (seg === "glm5nextforconditionalgeneration" || /^(?:glm5[-_]?next(?:[-_]text)?)$/.test(seg))
    return "glm-5-3-flash";

  return null;
}

const FLOAT_PRECISION_TOKENS = new Set(["FLOAT", "BF16", "FP16", "FP32", "BFLOAT16", "FLOAT16", "FLOAT32"]);

const QUANT_DESC_METADATA_KEYS = new Set([
  "model_quant_type",
  "version",
  "group_size",
  "kv_cache_type",
  "fa_quant_type",
  "format",
  "quant_method",
]);

const AUX_TENSOR_SUFFIX_RE =
  /\.(?:bias|input_scale|input_offset|weight_scale|weight_offset|deq_scale|quant_bias|scale|offset|smooth_scale)$/i;

/** 判断量化描述中的精度 token 是否属于未量化浮点（FLOAT / BF16 / FP16 / FP32） */
export function isFloatPrecisionToken(token: string | undefined): boolean {
  if (!token) return false;
  return FLOAT_PRECISION_TOKENS.has(token.trim().toUpperCase());
}

function classifyTopLevelQuantRole(rawKey: string): QuantTopLevelRole | null {
  const normalized = rawKey.trim().replace(/\.weight$/i, "");
  if (/(?:^|\.)(?:embed_tokens|tok_embeddings|wte)$/.test(normalized)) return "embed_tokens";
  if (/(?:^|\.)(?:lm_head|output)$/.test(normalized)) return "lm_head";
  return null;
}

function classifyLayerQuantRole(subpath: string): QuantModuleRole | null {
  const s = subpath
    .trim()
    .replace(/\.weight$/i, "")
    .replace(/^ffn\./, "mlp.");
  if (s === "shared_head.head") return "shared_head.head";
  if (s === "attn.wq_a") return "q_a_proj";
  if (s === "attn.wq_b") return "q_b_proj";
  if (s === "attn.wkv") return "kv_a_proj_with_mqa";
  if (s === "attn.wo_a") return "o_a_proj";
  if (s === "attn.wo_b") return "o_b_proj";
  if (/^self_attn\.index_[qk]_proj$/.test(s)) return "indexer";
  if (s === "self_attn.forget_gate.f_a_proj") return "f_a_proj";
  if (s === "self_attn.forget_gate.f_b_proj") return "f_b_proj";
  if (s === "attn.indexer.wq_b") return "indexer";
  if (s === "ple.key_proj" || s === "ple.value_proj") return s;
  const compressor = /^attn\.((?:indexer\.)?compressor\.(?:wkv|wgate))$/.exec(s);
  if (compressor) return compressor[1] as QuantModuleRole;
  if (s === "engram.wkv") return "engram.wkv";

  // Shared experts first so mlp.shared_experts.gate_proj does not collide with dense mlp.gate_proj
  if (/^(?:mlp|feed_forward|block_sparse_moe)\.shared_experts?\.(?:gate_proj|w1)$/.test(s)) {
    return "shared_experts.gate_proj";
  }
  if (/^(?:mlp|feed_forward|block_sparse_moe)\.shared_experts?\.(?:up_proj|w3)$/.test(s)) {
    return "shared_experts.up_proj";
  }
  if (/^(?:mlp|feed_forward|block_sparse_moe)\.shared_experts?\.(?:down_proj|w2)$/.test(s)) {
    return "shared_experts.down_proj";
  }
  if (/^(?:mlp|feed_forward|block_sparse_moe)\.shared_experts?(?:\.[a-z0-9_]+)?$/.test(s)) {
    return "shared_experts";
  }

  // Routed MoE experts (individual experts.<i>.<proj> or fused experts.<proj> / .w13_weight / .w2_weight)
  if (
    /^(?:mlp|feed_forward|block_sparse_moe)\.experts(?:\.\d+)?(?:\.(?:gate_proj|up_proj|down_proj|gate_up_proj|w1|w2|w3|w13|w13_weight|w2_weight|w1_weight|w3_weight))?$/.test(
      s,
    )
  ) {
    return "experts";
  }

  // MoE router gate (exact mlp.gate / mlp.router, distinct from mlp.gate_proj)
  if (/^(?:mlp|feed_forward|block_sparse_moe)\.(?:gate|router)$/.test(s)) {
    return "mlp.router";
  }

  // Dense MLP projections
  if (/^(?:mlp|feed_forward)\.(?:gate_proj|w1)$/.test(s)) return "mlp.gate_proj";
  if (/^(?:mlp|feed_forward)\.(?:up_proj|w3)$/.test(s)) return "mlp.up_proj";
  if (/^(?:mlp|feed_forward)\.(?:down_proj|w2)$/.test(s)) return "mlp.down_proj";
  if (/^(?:mlp|feed_forward)\.gate_up_proj$/.test(s)) return "mlp.gate_up_proj";

  // MLA / DSA attention projections
  if (/^(?:self_attn|attention)\.q_a_proj$/.test(s)) return "q_a_proj";
  if (/^(?:self_attn|attention)\.q_b_proj$/.test(s)) return "q_b_proj";
  if (/^(?:self_attn|attention)\.(?:kv_a_proj_with_mqa|kv_a_proj)$/.test(s)) return "kv_a_proj_with_mqa";
  if (/^(?:self_attn|attention)\.kv_b_proj$/.test(s)) return "kv_b_proj";
  if (/^(?:self_attn|attention)\.(?:fused_qkv_a_proj|qkv_a_proj)$/.test(s)) return "qkv_a_proj";
  if (/^(?:self_attn|attention)\.(?:indexer|sparse_indexer)\./.test(s) || /^indexer\./.test(s)) {
    return "indexer";
  }

  // Standard GQA/MHA & linear/KDA attention projections
  const latent = /^(?:block_sparse_moe|mlp)\.(routed_expert_(?:down|up)_proj)$/.exec(s);
  if (latent) return latent[1] as QuantModuleRole;
  if (/^(?:self_attn|attention)\.g_proj$/.test(s)) return "g_proj";
  const kda = /^(?:self_attn|attention|linear_attn)\.(b_proj|[fg]_[ab]_proj)$/.exec(s);
  if (kda) return kda[1] as QuantModuleRole;
  if (/^(?:self_attn|attention|linear_attn)\.q_proj$/.test(s)) return "q_proj";
  if (/^(?:self_attn|attention|linear_attn)\.k_proj$/.test(s)) return "k_proj";
  if (/^(?:self_attn|attention|linear_attn)\.v_proj$/.test(s)) return "v_proj";
  if (/^(?:self_attn|attention|linear_attn)\.(?:o_proj|out_proj)$/.test(s)) return "o_proj";
  if (/^linear_attn\.in_proj_qkv$/.test(s)) return "qkv_proj";
  if (s === "linear_attn.in_proj_qkvz") return "linear_qkvz_proj";
  if (s === "linear_attn.in_proj_ba") return "linear_ba_proj";
  if (s === "linear_attn.in_proj_z") return "linear_z_proj";
  if (s === "linear_attn.in_proj_b") return "linear_b_proj";
  if (s === "linear_attn.in_proj_a") return "linear_a_proj";
  if (/^(?:self_attn|attention)\.(?:qkv_proj|W_pack|query_key_value)$/.test(s)) return "qkv_proj";
  if (
    /^linear_attn\.(?:gate_proj|g_proj|b_proj|a_proj|dt_proj|f_a_proj|f_b_proj|in_proj_[a-z0-9_]+)$/.test(s)
  ) {
    return "linear_gate_proj";
  }

  // MTP projection (enorm/hnorm concat -> eh_proj)
  if (/^eh_proj$/.test(s)) return "eh_proj";

  return null;
}

function pickDominantPrecisionToken(
  counts: Readonly<Record<string, number>>,
): QuantPrecisionToken | undefined {
  let bestToken: QuantPrecisionToken | undefined;
  let bestCount = -1;
  for (const [tok, count] of Object.entries(counts)) {
    if (
      count > bestCount ||
      (count === bestCount &&
        bestToken !== undefined &&
        isFloatPrecisionToken(bestToken) &&
        !isFloatPrecisionToken(tok))
    ) {
      bestToken = tok;
      bestCount = count;
    }
  }
  return bestToken;
}

/**
 * 解析可选的 Ascend ModelSlim `quant_model_description.json`（或量化描述 JSON），
 * 提取混合精度提示与结构化逐层/逐模块精度映射（`QuantPrecisionMap`）。
 */
// ModelSlim may number the draft head from zero in a separate namespace.
// Auxiliary towers have independent layers and must not overwrite decoder roles.
const otherTower =
  /(?:^|\.)(?:visual|vision|vision_tower|vision_model|vision_encoder|audio|audio_model|audio_tower|audio_encoder)\./;
const draftPrefix = /(?:^|\.)mtp\.layers\./;
const draftProjection = /^(?:model\.)?mtp\.(?:fc|eh_proj)\.weight$/;
const tableMarker =
  /(?:^|\.)(?:(ple_embedding\.ngram_embedding\.shard_\d+)|layers\.(\d+)\.engram\.embed)\.(weight|quant_type)$/;
// A portable plan only needs module precision tags. Drop arbitrary metadata,
// paths, tensors and other unrelated entries from ModelSlim files.
export function compactQuantDescription(rawJson: string): string {
  let input: unknown;
  try {
    input = JSON.parse(rawJson);
  } catch {
    throw Error("量化描述不是有效的 JSON。");
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("量化描述需要 JSON 对象。");
  const entries = Object.entries(input).filter(([name, value]) => {
    if (name === "is_rot_used") return typeof value === "boolean";
    if (name === "group_size") return /^\d{1,9}$/.test(String(value));
    if (typeof value !== "string" || !/^[A-Z][A-Z0-9_-]{0,63}$/i.test(value.trim())) return false;
    if (name === "model_quant_type") return true;
    if (!/^[\w.]{1,200}$/.test(name) || AUX_TENSOR_SUFFIX_RE.test(name)) return false;
    if (otherTower.test(name)) return false;
    if (tableMarker.test(name) || draftProjection.test(name)) return true;
    const match = /(?:^|\.)layers\.(\d+)\.(.+)$/.exec(name);
    return match ? !!classifyLayerQuantRole(match[2]!) : !!classifyTopLevelQuantRole(name);
  });
  return JSON.stringify(Object.fromEntries(entries));
}

export function parseQuantModelDescription(
  rawJson: string,
  decoderLayers?: number,
): QuantDescriptionHint | null {
  const trimmed = rawJson.trim();
  if (!trimmed || !trimmed.startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  let quantCount = 0;
  let floatCount = 0;
  const quantKinds = new Set<string>();
  const modelQuantTypeRaw =
    typeof obj.model_quant_type === "string" ? obj.model_quant_type.trim().toUpperCase() : "";
  if (modelQuantTypeRaw) quantKinds.add(modelQuantTypeRaw);

  const rawGroupSize = obj.group_size;
  const parsedGroupSize =
    typeof rawGroupSize === "number" && Number.isSafeInteger(rawGroupSize) && rawGroupSize >= 0
      ? rawGroupSize
      : typeof rawGroupSize === "string" && /^\d+$/.test(rawGroupSize.trim())
        ? Number.parseInt(rawGroupSize.trim(), 10)
        : undefined;
  const groupSize = parsedGroupSize;

  const topLevel: Partial<Record<QuantTopLevelRole, QuantPrecisionToken>> = {};
  interface MutableLayerAcc {
    layerIndex: number;
    modules: Partial<Record<QuantModuleRole, QuantPrecisionToken>>;
    expertCoverage?: ExpertCoverage;
    expertPrecisionCounts: Record<string, number>;
    expertTotalCount: number;
    sharedExpertPrecisionCounts: Record<string, number>;
    sharedExpertTotalCount: number;
    quantizedCount: number;
    floatCount: number;
  }
  const layerAccs = new Map<number, MutableLayerAcc>();
  const getOrCreateLayer = (idx: number): MutableLayerAcc => {
    let acc = layerAccs.get(idx);
    if (!acc) {
      acc = {
        layerIndex: idx,
        modules: {},
        expertPrecisionCounts: {},
        expertTotalCount: 0,
        sharedExpertPrecisionCounts: {},
        sharedExpertTotalCount: 0,
        quantizedCount: 0,
        floatCount: 0,
      };
      layerAccs.set(idx, acc);
    }
    return acc;
  };

  const tables: NonNullable<QuantPrecisionMap["conditionalTables"]> = { engram: {} };
  const tableEntries: Record<number, ConditionalTableFormat> = {};
  const mergeTable = (existing: ConditionalTableFormat | undefined, next: ConditionalTableFormat) =>
    existing && existing !== next ? "unsupported" : next;
  let mappedModuleCount = 0;
  let mappedFloatCount = 0;
  let mappedQuantCount = 0;
  const sparseIndexer: Record<number, { projection?: string; cache?: string }> = {};
  const LAYER_KEY_RE = /(?:^|\.)layers\.(\d+)\.(.+)$/;

  for (const [key, val] of Object.entries(obj)) {
    if (QUANT_DESC_METADATA_KEYS.has(key) || otherTower.test(key)) continue;
    const draft = draftPrefix.test(key) || draftProjection.test(key);
    if (draft && decoderLayers === undefined) continue;
    if (typeof val !== "string") continue;
    const upper = val.trim().toUpperCase();
    if (!upper) continue;
    // AscendConfig tests two literal suffixes. The per-layer quant_type
    // describes cache eligibility, never the dtype of a projection weight.
    if (key.endsWith(".indexer.quant_type") || key.endsWith(".indexer.wq_b.weight")) {
      const match = LAYER_KEY_RE.exec(key);
      if (match) {
        const idx = Number(match[1]) + (draft ? decoderLayers! : 0);
        if (Number.isSafeInteger(idx) && idx >= 0 && idx < 4096) {
          sparseIndexer[idx] ??= {};
          const tags = sparseIndexer[idx];
          const kind = key.endsWith(".quant_type") ? "cache" : "projection";
          const value = ["INT8_DYNAMIC", "W8A8_DYNAMIC", "W8A8_MXFP8", "W8A8", "FLOAT", "BF16"].includes(val)
            ? val
            : "OTHER";
          tags[kind] = tags[kind] && tags[kind] !== value ? "OTHER" : value;
        }
      }
      if (key.endsWith(".quant_type")) continue;
    }
    // ModelSlim uses a quant_type marker instead of a .weight for INT8 PLE.
    // Keep these markers out of the classifier for the main linear weights.
    const tableKey =
      /(?:^|\.)(?:(ple_embedding\.ngram_embedding\.shard_\d+)|layers\.(\d+)\.engram\.embed)\.(weight|quant_type)$/.exec(
        key,
      );
    if (tableKey) {
      const marker = tableKey[3] === "quant_type";
      const ple = Boolean(tableKey[1]);
      const format: ConditionalTableFormat = marker
        ? upper === "INT8_SYM"
          ? "int8"
          : "unsupported"
        : upper === "FLOAT" || (!ple && upper === "BF16")
          ? "bf16"
          : upper === "W8A8_MXFP8" || (!ple && upper === "MXFP8")
            ? "mxfp8"
            : !ple && ["INT8", "W8A8", "W8A16"].includes(upper)
              ? "int8"
              : "unsupported";
      if (ple) tables.ple = mergeTable(tables.ple, format);
      else {
        const id = Number(tableKey[2]);
        if (!Number.isSafeInteger(id) || id > 4095) continue;
        tableEntries[id] = mergeTable(tableEntries[id], format);
      }
      mappedModuleCount++;
      if (format === "bf16") {
        floatCount++;
        mappedFloatCount++;
      } else {
        quantCount++;
        mappedQuantCount++;
      }
      continue;
    }
    const isFloat = isFloatPrecisionToken(upper);
    if (isFloat) {
      floatCount += 1;
    } else {
      quantCount += 1;
      quantKinds.add(upper);
    }

    if (AUX_TENSOR_SUFFIX_RE.test(key)) continue;

    const layerMatch = LAYER_KEY_RE.exec(draftProjection.test(key) ? "layers.0.eh_proj.weight" : key);
    if (layerMatch) {
      const layerIdx = Number.parseInt(layerMatch[1]!, 10) + (draft ? decoderLayers! : 0);
      const subpath = layerMatch[2]!;
      const role = classifyLayerQuantRole(subpath);
      if (role && Number.isSafeInteger(layerIdx) && layerIdx >= 0 && layerIdx < 4096) {
        const acc = getOrCreateLayer(layerIdx);
        mappedModuleCount += 1;
        if (isFloat) {
          acc.floatCount += 1;
          mappedFloatCount += 1;
        } else {
          acc.quantizedCount += 1;
          mappedQuantCount += 1;
        }
        if (role === "experts") {
          acc.expertCoverage ??= new ExpertCoverage();
          acc.expertCoverage.add(subpath, upper);
          acc.expertPrecisionCounts[upper] = (acc.expertPrecisionCounts[upper] ?? 0) + 1;
          acc.expertTotalCount += 1;
        } else if (
          role === "shared_experts" ||
          role === "shared_experts.gate_proj" ||
          role === "shared_experts.up_proj" ||
          role === "shared_experts.down_proj"
        ) {
          acc.sharedExpertPrecisionCounts[upper] = (acc.sharedExpertPrecisionCounts[upper] ?? 0) + 1;
          acc.sharedExpertTotalCount += 1;
          if (role !== "shared_experts") {
            acc.modules[role] = upper;
          }
        } else {
          acc.modules[role] = upper;
        }
      }
      continue;
    }

    const topRole = classifyTopLevelQuantRole(key);
    if (topRole) {
      topLevel[topRole] = upper;
      mappedModuleCount += 1;
      if (isFloat) mappedFloatCount += 1;
      else mappedQuantCount += 1;
    }
  }

  let suggestedPrecision: WeightPrecision | undefined;
  if ([...quantKinds].some((k) => k.includes("W4A8"))) {
    suggestedPrecision = "w4a8";
  } else if ([...quantKinds].some((k) => k.includes("W8A8SC"))) {
    suggestedPrecision = "w8a8sc_310p";
  } else if ([...quantKinds].some((k) => k.includes("W8A8_DYNAMIC") || k.includes("W8A8S"))) {
    suggestedPrecision = "w8a8_dynamic";
  } else if ([...quantKinds].some((k) => k.includes("W8A8"))) {
    suggestedPrecision = "w8a8";
  } else if ([...quantKinds].some((k) => k.includes("FP8"))) {
    suggestedPrecision = "fp8_block";
  }

  const layersRecord: Record<number, QuantLayerPrecisionEntry> = {};
  const floatFallbackLayers: number[] = [];
  const fullyFloatLayers: number[] = [];
  const sortedLayerIndices = [...layerAccs.keys()].sort((a, b) => a - b);

  for (const idx of sortedLayerIndices) {
    const acc = layerAccs.get(idx)!;
    if (acc.expertTotalCount > 0) {
      const dom = pickDominantPrecisionToken(acc.expertPrecisionCounts);
      if (dom) acc.modules.experts = dom;
    }
    if (acc.sharedExpertTotalCount > 0) {
      const dom = pickDominantPrecisionToken(acc.sharedExpertPrecisionCounts);
      if (dom) acc.modules.shared_experts = dom;
    }
    const layerTotal = acc.quantizedCount + acc.floatCount;
    const floatFraction = layerTotal > 0 ? acc.floatCount / layerTotal : 0;
    if (acc.floatCount > 0) {
      floatFallbackLayers.push(idx);
      if (acc.quantizedCount === 0) fullyFloatLayers.push(idx);
    }
    layersRecord[idx] = {
      layerIndex: idx,
      modules: acc.modules,
      ...(acc.expertTotalCount > 0
        ? {
            expertLayout: acc.expertCoverage!.summary(),
            expertPrecisionCounts: acc.expertPrecisionCounts,
            expertTotalCount: acc.expertTotalCount,
          }
        : {}),
      ...(acc.sharedExpertTotalCount > 0
        ? {
            sharedExpertPrecisionCounts: acc.sharedExpertPrecisionCounts,
            sharedExpertTotalCount: acc.sharedExpertTotalCount,
          }
        : {}),
      quantizedCount: acc.quantizedCount,
      floatCount: acc.floatCount,
      floatFraction,
    };
  }

  const quantTokens = [...quantKinds].filter((k) => !isFloatPrecisionToken(k));
  const kindsStr = quantKinds.size > 0 ? [...quantKinds].slice(0, 4).join(" / ") : "未知";
  const mappedLayerCount = sortedLayerIndices.length;
  const precisionMap: QuantPrecisionMap | undefined =
    mappedModuleCount > 0 || modelQuantTypeRaw
      ? {
          ...(modelQuantTypeRaw ? { modelQuantType: modelQuantTypeRaw } : {}),
          ...(groupSize !== undefined ? { groupSize } : {}),
          ...(obj.is_rot_used === true ? { rotation: true } : {}),
          topLevel,
          ...(Object.keys(sparseIndexer).length ? { sparseIndexer } : {}),
          ...(tables.ple || Object.keys(tableEntries).length
            ? { conditionalTables: { ...tables, engram: tableEntries } }
            : {}),
          layers: layersRecord,
          mappedLayerCount,
          mappedModuleCount,
          floatModuleCount: mappedFloatCount,
          quantizedModuleCount: mappedQuantCount,
          floatFallbackLayers,
          fullyFloatLayers,
          quantTokens,
          summary:
            mappedLayerCount > 0
              ? `已解析 ${mappedLayerCount} 层 / ${mappedModuleCount} 个模块精度（量化 ${mappedQuantCount}，保留浮点 ${mappedFloatCount}${floatFallbackLayers.length > 0 ? `，涉及 ${floatFallbackLayers.length} 层` : ""}）`
              : `已解析 ${mappedModuleCount} 个顶层模块精度（类型 ${kindsStr}）`,
        }
      : undefined;

  const mixedPrecisionNote =
    floatCount > 0 && quantCount > 0
      ? `检测到混合精度量化描述（${kindsStr}）：${quantCount} 个量化条目 + ${floatCount} 个保留浮点条目（如 lm_head/router/首尾敏感层）；实际权重会略高于纯全量化估算。`
      : quantCount > 0 || modelQuantTypeRaw
        ? `检测到量化描述（${kindsStr}，共 ${quantCount} 个量化条目）。`
        : "未在量化描述 JSON 中识别到逐层精度条目，沿用当前选定权重精度。";

  return {
    ...(suggestedPrecision ? { suggestedPrecision } : {}),
    quantizedModuleCount: quantCount,
    floatModuleCount: floatCount,
    mixedPrecisionNote,
    ...(precisionMap ? { precisionMap } : {}),
  };
}

const EXAMPLE_REPOS: Readonly<Record<string, string>> = {
  "llama3.1-8b": "meta-llama/Llama-3.1-8B-Instruct",
  "llama3.1-70b": "meta-llama/Llama-3.1-70B-Instruct",
};

/**
 * L1 解析：按预设 ID 返回 `ResolvedModelSource`。
 */
export function resolveModelFromPreset(
  presetId: string,
  cliModelHint?: string | undefined,
): ResolvedModelSource {
  const item = EXTENDED_MODEL_PRESETS.find((p) => p.id === presetId);
  if (!item) {
    throw new Error(`未知扩展模型预设：${presetId}`);
  }
  let spec: ModelSpec;
  let compactConfigJson: string | undefined;
  const snapshot = findSnapshot(item.id);
  if (snapshot) {
    spec = getPresetSpec(item.id);
    if (item.rawConfig) compactConfigJson = JSON.stringify(extractStructuralHfConfig(snapshot.raw));
  } else if (item.wave4DemoId) {
    const gate = evaluateWave3ModelGate(item.wave4DemoId);
    if (!gate.ok || !gate.supportedInWave3) {
      throw new Error(`无法加载 Wave 4 预设：${item.wave4DemoId}`);
    }
    spec = gate.spec;
  } else if (item.rawConfig) {
    spec = parseHfConfig(item.rawConfig, { id: item.id, name: item.name });
    compactConfigJson = JSON.stringify(extractStructuralHfConfig(item.rawConfig));
  } else {
    throw new Error(`预设 ${presetId} 缺少配置定义`);
  }

  const resolvedCliHint = cliModelHint ?? snapshot?.repo ?? EXAMPLE_REPOS[item.id];
  return {
    tier: "preset",
    spec,
    displayName: item.name,
    confidence: "matched-preset",
    presetId: item.id,
    ...(compactConfigJson ? { compactConfigJson } : {}),
    ...(resolvedCliHint ? { cliModelHint: resolvedCliHint } : {}),
    needsWeightConfirmation: false,
  };
}

/**
 * L2 解析：从用户粘贴/拖入的 HuggingFace `config.json`（及可选 `quant_model_description.json`）构造精确 `ResolvedModelSource`。
 */
export function resolveModelFromHfConfigJson(
  rawConfigJson: string,
  options?: {
    displayName?: string | undefined;
    cliModelHint?: string | undefined;
    quantDescriptionJson?: string | undefined;
  },
): { ok: true; resolved: ResolvedModelSource } | { ok: false; error: string } {
  const trimmed = rawConfigJson.trim();
  if (!trimmed) return { ok: false, error: "config.json 内容为空" };
  let parsedObj: unknown;
  try {
    parsedObj = JSON.parse(trimmed);
  } catch (err) {
    return {
      ok: false,
      error: `config.json 不是合法 JSON：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const gate = evaluateWave3ModelGate(parsedObj as Record<string, unknown>);
  if (!gate.ok) return { ok: false, error: gate.error };
  if (!gate.supportedInWave3) return { ok: false, error: gate.reason };

  const compact = JSON.stringify(extractStructuralHfConfig(parsedObj));
  const quantHint = options?.quantDescriptionJson
    ? (parseQuantModelDescription(options.quantDescriptionJson, gate.spec.numLayers) ?? undefined)
    : undefined;
  const displayName =
    options?.displayName?.trim() || options?.cliModelHint?.trim() || gate.spec.name || gate.spec.modelType;

  return {
    ok: true,
    resolved: {
      tier: "hf-config-json",
      spec: { ...gate.spec, name: displayName },
      displayName,
      confidence: "exact-config",
      rawConfigJson: trimmed,
      compactConfigJson: compact,
      ...(options?.cliModelHint ? { cliModelHint: options.cliModelHint } : {}),
      ...(quantHint ? { quantHint } : {}),
      ...(quantHint?.precisionMap ? { quantPrecisionMap: quantHint.precisionMap } : {}),
      needsWeightConfirmation: false,
    },
  };
}

function inferDraftArchHint(spec: ModelSpec): ParsedDraftModelConfig["draftArchHint"] {
  const tokens = [spec.modelType, ...spec.architectures].join(" ").toLowerCase();
  if (tokens.includes("dspark")) return "dspark";
  if (tokens.includes("dflash")) return "dflash";
  if (tokens.includes("eagle")) return "eagle";
  if (tokens.includes("mtp")) return "mtp";
  return "generic";
}

/**
 * 解析可选粘贴的独立草稿模型 `config.json`（如 DSpark / DFlash / Eagle3 / Draft Model）为标准 `ModelSpec`，
 * 失败时返回清晰的中文报错，供 UI 表单直接展示。
 */
export function parseDraftModelConfigJson(
  rawConfigJson: string,
  options?: { displayName?: string | undefined },
): { ok: true; draft: ParsedDraftModelConfig } | { ok: false; error: string } {
  const trimmed = rawConfigJson.trim();
  if (!trimmed) {
    return { ok: false, error: "草稿模型 config.json 内容为空，请粘贴合法的 HuggingFace config.json。" };
  }
  let parsedObj: unknown;
  try {
    parsedObj = JSON.parse(trimmed);
  } catch (err) {
    return {
      ok: false,
      error: `草稿模型 config.json 不是合法 JSON：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!parsedObj || typeof parsedObj !== "object" || Array.isArray(parsedObj)) {
    return { ok: false, error: "草稿模型 config.json 顶层必须是 JSON 对象（键值对结构）。" };
  }
  try {
    const parsedSpec = parseHfConfig(parsedObj);
    const compactConfigJson = JSON.stringify(extractStructuralHfConfig(parsedObj));
    const displayName =
      options?.displayName?.trim() || parsedSpec.architectures[0] || parsedSpec.name || parsedSpec.modelType;
    const spec: ModelSpec = { ...parsedSpec, name: displayName };
    return {
      ok: true,
      draft: {
        spec,
        displayName,
        compactConfigJson,
        rawConfigJson: trimmed,
        draftArchHint: inferDraftArchHint(spec),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: `草稿模型 config.json 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function roundUpToMultiple(v: number, mult: number, minVal: number): number {
  return Math.max(minVal, Math.round(v / mult) * mult);
}

/**
 * L3 兜底解析：仅凭最小架构骨架（总参 / 层数 / hidden / 注意力头 / KV 头 / 架构形态）反推等效 `ModelSpec`。
 * 明确标注 `confidence: "skeleton-estimate"` 与 `needsWeightConfirmation: true`。
 */
export function resolveModelFromQuickSkeleton(
  input: QuickModelSkeletonInput,
  cliModelHint?: string | undefined,
): ResolvedModelSource {
  const numLayers = Math.max(1, Math.min(512, Math.trunc(input.numLayers)));
  const hiddenSize = Math.max(256, Math.min(65_536, roundUpToMultiple(input.hiddenSize, 64, 256)));
  const numAttentionHeads = Math.max(1, Math.min(512, Math.trunc(input.numAttentionHeads)));
  const numKvHeads = Math.max(1, Math.min(numAttentionHeads, Math.trunc(input.numKvHeads)));
  const headDim = Math.max(
    32,
    Math.min(512, Math.trunc(input.headDim ?? Math.max(64, Math.floor(hiddenSize / numAttentionHeads)))),
  );
  const vocabSize = Math.max(1000, Math.min(2_000_000, Math.trunc(input.vocabSize ?? 151936)));
  const maxPos = Math.max(1024, Math.min(1_048_576, Math.trunc(input.maxPositionEmbeddings ?? 32768)));
  const totalParams = Math.max(0.1, input.totalParamsB) * 1e9;
  const embedParams = 2 * vocabSize * hiddenSize;

  let rawConfig: Record<string, unknown>;
  const displayName =
    input.displayName?.trim() ||
    cliModelHint?.trim() ||
    `骨架估算 · ${input.totalParamsB}B (${input.archKind})`;

  if (input.archKind === "mla-moe") {
    const kvLora = Math.max(128, Math.trunc(input.kvLoraRank ?? 512));
    const qkRope = Math.max(0, Math.trunc(input.qkRopeHeadDim ?? 64));
    const qLora = Math.min(hiddenSize, 1536);
    const qkNope = 128;
    const vDim = 128;
    const topK = Math.max(1, Math.min(64, Math.trunc(input.numExpertsPerTok ?? 8)));
    const numShared = Math.max(0, Math.min(8, Math.trunc(input.numSharedExperts ?? 1)));
    const attnPerLayer =
      hiddenSize * qLora +
      qLora * numAttentionHeads * (qkNope + qkRope) +
      hiddenSize * (kvLora + qkRope) +
      kvLora * numAttentionHeads * (qkNope + vDim) +
      numAttentionHeads * vDim * hiddenSize;
    // Derive numExperts from activeParamsB when caller supplies activeParamsB without explicit numExperts
    let numExperts: number;
    if (input.numExperts !== undefined) {
      numExperts = Math.max(2, Math.min(1024, Math.trunc(input.numExperts)));
    } else if (
      input.activeParamsB !== undefined &&
      input.activeParamsB > 0 &&
      input.activeParamsB < input.totalParamsB
    ) {
      const totalFfn = Math.max(1, (totalParams - embedParams) / numLayers - attnPerLayer);
      const activeFfn = Math.max(1, (input.activeParamsB * 1e9 - embedParams) / numLayers - attnPerLayer);
      const ratio = totalFfn / activeFfn;
      numExperts = Math.max(
        topK * 2,
        Math.min(1024, roundUpToMultiple(ratio * (topK + numShared) - numShared, 8, 16)),
      );
    } else {
      numExperts = 256;
    }
    const clampedTopK = Math.min(numExperts, topK);
    const remainingPerLayer = Math.max(
      0,
      (totalParams - embedParams) / numLayers - attnPerLayer - hiddenSize * numExperts,
    );
    const effectiveExpertUnits = numExperts + numShared;
    const derivedMoeI = roundUpToMultiple(
      remainingPerLayer / Math.max(1, 3 * hiddenSize * effectiveExpertUnits),
      128,
      512,
    );
    rawConfig = {
      model_type: "deepseek_v3",
      architectures: ["DeepseekV3ForCausalLM"],
      hidden_size: hiddenSize,
      num_hidden_layers: numLayers,
      num_attention_heads: numAttentionHeads,
      num_key_value_heads: numAttentionHeads,
      kv_lora_rank: kvLora,
      q_lora_rank: qLora,
      qk_nope_head_dim: qkNope,
      qk_rope_head_dim: qkRope,
      v_head_dim: vDim,
      intermediate_size: roundUpToMultiple(hiddenSize * 2.5, 256, 2048),
      moe_intermediate_size: derivedMoeI,
      n_routed_experts: numExperts,
      num_experts_per_tok: clampedTopK,
      n_shared_experts: numShared,
      first_k_dense_replace: 0,
      vocab_size: vocabSize,
      max_position_embeddings: maxPos,
      tie_word_embeddings: false,
      torch_dtype: "bfloat16",
    };
  } else if (input.archKind === "moe") {
    const topK = Math.max(1, Math.min(64, Math.trunc(input.numExpertsPerTok ?? 8)));
    const qDim = numAttentionHeads * headDim;
    const kvDim = numKvHeads * headDim;
    const attnPerLayer = hiddenSize * (qDim + 2 * kvDim) + qDim * hiddenSize;
    let numExperts: number;
    if (input.numExperts !== undefined) {
      numExperts = Math.max(2, Math.min(1024, Math.trunc(input.numExperts)));
    } else if (
      input.activeParamsB !== undefined &&
      input.activeParamsB > 0 &&
      input.activeParamsB < input.totalParamsB
    ) {
      const totalFfn = Math.max(1, (totalParams - embedParams) / numLayers - attnPerLayer);
      const activeFfn = Math.max(1, (input.activeParamsB * 1e9 - embedParams) / numLayers - attnPerLayer);
      numExperts = Math.max(
        topK * 2,
        Math.min(1024, roundUpToMultiple((totalFfn / activeFfn) * topK, 8, 16)),
      );
    } else {
      numExperts = 128;
    }
    const clampedTopK = Math.min(numExperts, topK);
    const remainingPerLayer = Math.max(
      0,
      (totalParams - embedParams) / numLayers - attnPerLayer - hiddenSize * numExperts,
    );
    const derivedMoeI = roundUpToMultiple(
      remainingPerLayer / Math.max(1, 3 * hiddenSize * numExperts),
      128,
      512,
    );
    rawConfig = {
      model_type: "qwen3_moe",
      architectures: ["Qwen3MoeForCausalLM"],
      hidden_size: hiddenSize,
      num_hidden_layers: numLayers,
      num_attention_heads: numAttentionHeads,
      num_key_value_heads: numKvHeads,
      head_dim: headDim,
      intermediate_size: derivedMoeI * 4,
      moe_intermediate_size: derivedMoeI,
      num_experts: numExperts,
      num_experts_per_tok: clampedTopK,
      decoder_sparse_step: 1,
      mlp_only_layers: [],
      vocab_size: vocabSize,
      max_position_embeddings: maxPos,
      tie_word_embeddings: false,
      torch_dtype: "bfloat16",
    };
  } else if (input.archKind === "hybrid-kda") {
    const qDim = numAttentionHeads * headDim;
    const kvDim = numKvHeads * headDim;
    const attnPerLayer = hiddenSize * (qDim + 2 * kvDim) + qDim * hiddenSize;
    const remainingPerLayer = Math.max(0, (totalParams - embedParams) / numLayers - attnPerLayer);
    const derivedI = roundUpToMultiple(remainingPerLayer / Math.max(1, 3 * hiddenSize), 256, 1024);
    rawConfig = {
      model_type: "kimi_linear",
      architectures: ["KimiLinearForCausalLM"],
      hidden_size: hiddenSize,
      num_hidden_layers: numLayers,
      num_attention_heads: numAttentionHeads,
      num_key_value_heads: numKvHeads,
      head_dim: headDim,
      intermediate_size: derivedI,
      linear_kda: true,
      linear_num_key_heads: numAttentionHeads,
      linear_num_value_heads: numAttentionHeads,
      linear_key_head_dim: headDim,
      linear_value_head_dim: headDim,
      linear_conv_kernel_dim: 4,
      layer_types: ["linear_kda", "linear_kda", "linear_kda", "full_attention"],
      vocab_size: vocabSize,
      max_position_embeddings: maxPos,
      tie_word_embeddings: false,
      torch_dtype: "bfloat16",
    };
  } else {
    const qDim = numAttentionHeads * headDim;
    const kvDim = numKvHeads * headDim;
    const attnPerLayer = hiddenSize * (qDim + 2 * kvDim) + qDim * hiddenSize;
    const remainingPerLayer = Math.max(0, (totalParams - embedParams) / numLayers - attnPerLayer);
    const derivedI = roundUpToMultiple(remainingPerLayer / Math.max(1, 3 * hiddenSize), 256, 1024);
    rawConfig = {
      model_type: "qwen3",
      architectures: ["Qwen3ForCausalLM"],
      hidden_size: hiddenSize,
      num_hidden_layers: numLayers,
      num_attention_heads: numAttentionHeads,
      num_key_value_heads: numKvHeads,
      head_dim: headDim,
      intermediate_size: derivedI,
      vocab_size: vocabSize,
      max_position_embeddings: maxPos,
      tie_word_embeddings: false,
      torch_dtype: "bfloat16",
    };
  }

  const spec = parseHfConfig(rawConfig, {
    id: `skeleton-${input.archKind}`,
    name: displayName,
  });
  const compactConfigJson = JSON.stringify(extractStructuralHfConfig(rawConfig));

  return {
    tier: "quick-skeleton",
    spec,
    displayName,
    confidence: "skeleton-estimate",
    compactConfigJson,
    skeleton: input,
    ...(cliModelHint ? { cliModelHint } : {}),
    needsWeightConfirmation: true,
  };
}

/**
 * 根据模型名提示自动尝试 L1 预设解析；未命中则返回 null，由 UI 展示 L2 config.json 补齐槽或 L3 骨架估算。
 */
export function tryResolveModelFromHint(modelHint: string | null | undefined): ResolvedModelSource | null {
  const presetId = matchExtendedPresetId(modelHint);
  if (!presetId) return null;
  return resolveModelFromPreset(presetId, modelHint ?? undefined);
}

const HEX_HASH_SEG_RE = /^[0-9a-f]{7,64}$/i;
const ENV_VAR_TOKEN_RE = /\$\{[^}]+\}|\$[A-Za-z_][A-Za-z0-9_]*/g;
const MULTIMODAL_REJECT_RE =
  /(?:^|[^a-z0-9])(?:vl|audio|omni|embedding|reranker|whisper|vit)(?:$|[^a-z0-9])/i;

function buildSkeletonTemplateForScale(params: {
  totalParamsB: number;
  activeParamsB?: number | undefined;
  archKind: QuickModelSkeletonInput["archKind"];
  family: "qwen" | "deepseek" | "llama" | "glm" | "generic";
  explicitNumExperts?: number | undefined;
  explicitTopK?: number | undefined;
  displayName: string;
}): QuickModelSkeletonInput {
  const { totalParamsB, activeParamsB, archKind, family, explicitNumExperts, explicitTopK, displayName } =
    params;
  const vocabSize = family === "llama" ? 128256 : family === "deepseek" ? 129280 : 151936;

  if (archKind === "mla-moe") {
    if (totalParamsB >= 400) {
      return {
        displayName,
        totalParamsB,
        ...(activeParamsB !== undefined ? { activeParamsB } : {}),
        numLayers: 61,
        hiddenSize: 7168,
        numAttentionHeads: 128,
        numKvHeads: 128,
        archKind: "mla-moe",
        numExperts: explicitNumExperts ?? 256,
        numExpertsPerTok: explicitTopK ?? 8,
        numSharedExperts: 1,
        kvLoraRank: 512,
        qkRopeHeadDim: 64,
        vocabSize: 129280,
        maxPositionEmbeddings: 163840,
      };
    }
    if (totalParamsB >= 100) {
      return {
        displayName,
        totalParamsB,
        ...(activeParamsB !== undefined ? { activeParamsB } : {}),
        numLayers: 60,
        hiddenSize: 5120,
        numAttentionHeads: 128,
        numKvHeads: 128,
        archKind: "mla-moe",
        numExperts: explicitNumExperts ?? 160,
        numExpertsPerTok: explicitTopK ?? 6,
        numSharedExperts: 2,
        kvLoraRank: 512,
        qkRopeHeadDim: 64,
        vocabSize: 129280,
        maxPositionEmbeddings: 131072,
      };
    }
    return {
      displayName,
      totalParamsB,
      ...(activeParamsB !== undefined ? { activeParamsB } : {}),
      numLayers: 32,
      hiddenSize: 2048,
      numAttentionHeads: 32,
      numKvHeads: 32,
      archKind: "mla-moe",
      numExperts: explicitNumExperts ?? 64,
      numExpertsPerTok: explicitTopK ?? 6,
      numSharedExperts: 2,
      kvLoraRank: 512,
      qkRopeHeadDim: 64,
      vocabSize: 129280,
      maxPositionEmbeddings: 65536,
    };
  }

  if (archKind === "moe") {
    if (totalParamsB >= 400) {
      return {
        displayName,
        totalParamsB,
        ...(activeParamsB !== undefined ? { activeParamsB } : {}),
        numLayers: 96,
        hiddenSize: 6144,
        numAttentionHeads: 64,
        numKvHeads: 8,
        headDim: 128,
        archKind: "moe",
        numExperts: explicitNumExperts ?? 256,
        numExpertsPerTok: explicitTopK ?? 8,
        vocabSize,
        maxPositionEmbeddings: 131072,
      };
    }
    if (totalParamsB >= 150) {
      return {
        displayName,
        totalParamsB,
        ...(activeParamsB !== undefined ? { activeParamsB } : {}),
        numLayers: 94,
        hiddenSize: 4096,
        numAttentionHeads: 64,
        numKvHeads: 4,
        headDim: 128,
        archKind: "moe",
        ...(explicitNumExperts !== undefined
          ? { numExperts: explicitNumExperts }
          : activeParamsB === undefined
            ? { numExperts: 128 }
            : {}),
        numExpertsPerTok: explicitTopK ?? 8,
        vocabSize,
        maxPositionEmbeddings: 40960,
      };
    }
    if (totalParamsB >= 50) {
      return {
        displayName,
        totalParamsB,
        ...(activeParamsB !== undefined ? { activeParamsB } : {}),
        numLayers: 64,
        hiddenSize: 4096,
        numAttentionHeads: 32,
        numKvHeads: 8,
        headDim: 128,
        archKind: "moe",
        ...(explicitNumExperts !== undefined
          ? { numExperts: explicitNumExperts }
          : activeParamsB === undefined
            ? { numExperts: 64 }
            : {}),
        numExpertsPerTok: explicitTopK ?? 8,
        vocabSize,
        maxPositionEmbeddings: 32768,
      };
    }
    return {
      displayName,
      totalParamsB,
      ...(activeParamsB !== undefined ? { activeParamsB } : {}),
      numLayers: 48,
      hiddenSize: 2048,
      numAttentionHeads: 32,
      numKvHeads: 4,
      headDim: 128,
      archKind: "moe",
      ...(explicitNumExperts !== undefined
        ? { numExperts: explicitNumExperts }
        : activeParamsB === undefined
          ? { numExperts: 128 }
          : {}),
      numExpertsPerTok: explicitTopK ?? 8,
      vocabSize,
      maxPositionEmbeddings: 40960,
    };
  }

  if (archKind === "hybrid-kda") {
    if (totalParamsB >= 50) {
      return {
        displayName,
        totalParamsB,
        numLayers: 64,
        hiddenSize: 7168,
        numAttentionHeads: 64,
        numKvHeads: 8,
        headDim: 128,
        archKind: "hybrid-kda",
        vocabSize,
        maxPositionEmbeddings: 131072,
      };
    }
    if (totalParamsB >= 20) {
      return {
        displayName,
        totalParamsB,
        numLayers: 48,
        hiddenSize: 5120,
        numAttentionHeads: 40,
        numKvHeads: 8,
        headDim: 128,
        archKind: "hybrid-kda",
        vocabSize,
        maxPositionEmbeddings: 131072,
      };
    }
    return {
      displayName,
      totalParamsB,
      numLayers: 32,
      hiddenSize: 4096,
      numAttentionHeads: 32,
      numKvHeads: 8,
      headDim: 128,
      archKind: "hybrid-kda",
      vocabSize,
      maxPositionEmbeddings: 131072,
    };
  }

  // Dense GQA scale table calibrated against Qwen2.5/Qwen3/Llama3.1 reference topologies
  if (totalParamsB >= 200) {
    return {
      displayName,
      totalParamsB,
      numLayers: 126,
      hiddenSize: 16384,
      numAttentionHeads: 128,
      numKvHeads: 8,
      headDim: 128,
      archKind: "dense",
      vocabSize,
      maxPositionEmbeddings: 131072,
    };
  }
  if (totalParamsB >= 46) {
    return {
      displayName,
      totalParamsB,
      numLayers: 80,
      hiddenSize: 8192,
      numAttentionHeads: 64,
      numKvHeads: 8,
      headDim: 128,
      archKind: "dense",
      vocabSize: family === "llama" ? 128256 : 152064,
      maxPositionEmbeddings: family === "llama" ? 131072 : 32768,
    };
  }
  if (totalParamsB >= 21) {
    return {
      displayName,
      totalParamsB,
      numLayers: 64,
      hiddenSize: 5120,
      numAttentionHeads: 40,
      numKvHeads: 8,
      headDim: 128,
      archKind: "dense",
      vocabSize,
      maxPositionEmbeddings: 40960,
    };
  }
  if (totalParamsB >= 11) {
    return {
      displayName,
      totalParamsB,
      numLayers: 40,
      hiddenSize: 5120,
      numAttentionHeads: 40,
      numKvHeads: 8,
      headDim: 128,
      archKind: "dense",
      vocabSize,
      maxPositionEmbeddings: 40960,
    };
  }
  if (totalParamsB >= 5.5) {
    if (family === "llama") {
      return {
        displayName,
        totalParamsB,
        numLayers: 32,
        hiddenSize: 4096,
        numAttentionHeads: 32,
        numKvHeads: 8,
        headDim: 128,
        archKind: "dense",
        vocabSize: 128256,
        maxPositionEmbeddings: 131072,
      };
    }
    const isSevenB = totalParamsB < 7.5;
    return {
      displayName,
      totalParamsB,
      numLayers: isSevenB ? 28 : 36,
      hiddenSize: isSevenB ? 3584 : 4096,
      numAttentionHeads: isSevenB ? 28 : 32,
      numKvHeads: isSevenB ? 4 : 8,
      headDim: 128,
      archKind: "dense",
      vocabSize: isSevenB ? 152064 : 151936,
      maxPositionEmbeddings: isSevenB ? 32768 : 40960,
    };
  }
  if (totalParamsB >= 2) {
    return {
      displayName,
      totalParamsB,
      numLayers: 36,
      hiddenSize: 2560,
      numAttentionHeads: 32,
      numKvHeads: 8,
      headDim: 128,
      archKind: "dense",
      vocabSize,
      maxPositionEmbeddings: 32768,
    };
  }
  return {
    displayName,
    totalParamsB,
    numLayers: 28,
    hiddenSize: 1024,
    numAttentionHeads: 16,
    numKvHeads: 8,
    headDim: 128,
    archKind: "dense",
    vocabSize,
    maxPositionEmbeddings: 32768,
  };
}

/**
 * 未知内网路径智能线索猜骨架：从 `--model` 路径中提取参数量（7B/8B/14B/32B/70B/72B/235B/671B/8x7B 等）
 * 与架构/家族线索（moe / mla / kda / qwen / deepseek / llama / glm），构造诚实标注 `[I]` 的 L3 近似骨架。
 * 绝不冒充 L1/L2 精确结构；无法识别参数量或遇到多模态/占位符路径时返回 null。
 */
export function inferSkeletonFromModelPath(
  modelPath: string | null | undefined,
): PathClueSkeletonGuess | null {
  if (!modelPath) return null;
  const trimmed = modelPath.trim();
  if (!trimmed || trimmed.includes("<") || trimmed.includes(">")) return null;

  const cleaned = trimmed.replace(ENV_VAR_TOKEN_RE, "").trim();
  if (!cleaned) return null;
  if (MULTIMODAL_REJECT_RE.test(cleaned)) return null;

  const rawSegments = cleaned
    .split(/[\\/]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !HEX_HASH_SEG_RE.test(s));
  if (rawSegments.length === 0) return null;

  // Prefer leaf-to-root scanning for scale so model folder beats parent mount dirs (e.g. /mnt/910b/corp-72b)
  let detectedParamsB: number | undefined;
  let detectedActiveParamsB: number | undefined;
  let explicitNumExperts: number | undefined;
  let explicitTopK: number | undefined;

  for (let i = rawSegments.length - 1; i >= 0; i -= 1) {
    const seg = rawSegments[i]!;
    if (detectedActiveParamsB === undefined) {
      const activeMatch = /(?:^|[^a-z0-9])a(\d+(?:\.\d+)?)b(?![a-z0-9])/i.exec(seg);
      if (activeMatch) {
        const val = Number(activeMatch[1]);
        if (Number.isFinite(val) && val > 0 && val <= 500) {
          detectedActiveParamsB = val;
        }
      }
    }
    if (detectedParamsB === undefined) {
      const mixtralMatch = /(?:^|[^a-z0-9])(\d{1,2})x(\d+(?:\.\d+)?)b(?![a-z0-9])/i.exec(seg);
      if (mixtralMatch) {
        const experts = Number(mixtralMatch[1]);
        const perExpertB = Number(mixtralMatch[2]);
        if (experts >= 2 && experts <= 64 && perExpertB >= 0.5 && perExpertB <= 200) {
          explicitNumExperts = experts;
          explicitTopK = 2;
          detectedParamsB =
            experts === 8 && perExpertB === 7 ? 47 : Math.round(experts * perExpertB * 0.8 * 10) / 10;
          continue;
        }
      }

      const scaleRe = /(?:^|[^a-z0-9])(\d+(?:\.\d+)?)(b|t)(?![a-z0-9])/gi;
      for (const m of seg.matchAll(scaleRe)) {
        const num = Number(m[1]);
        const unit = (m[2] ?? "b").toLowerCase();
        // Exclude Ascend NPU hardware identifier "910b" from being mistaken as a 910B model
        if (unit === "b" && num === 910) continue;
        const valB = unit === "t" ? num * 1000 : num;
        if (Number.isFinite(valB) && valB >= 0.5 && valB <= 2000) {
          detectedParamsB = valB;
          break;
        }
      }
    }
  }

  if (detectedParamsB === undefined) return null;
  if (detectedActiveParamsB !== undefined && detectedActiveParamsB >= detectedParamsB) {
    detectedActiveParamsB = undefined;
  }

  const scanText = rawSegments.join(" ");
  const hasMla = /(?:^|[^a-z0-9])mla(?:$|[^a-z0-9])/i.test(scanText);
  const hasKda = /(?:^|[^a-z0-9])(?:kda|kimi[-_.]?linear|linear[-_.]?attn)(?:$|[^a-z0-9])/i.test(scanText);
  const hasMoe =
    explicitNumExperts !== undefined ||
    detectedActiveParamsB !== undefined ||
    /(?:^|[^a-z0-9])(?:moe|mixtral|experts?)(?:$|[^a-z0-9])/i.test(scanText);
  const hasDense = /(?:^|[^a-z0-9])dense(?:$|[^a-z0-9])/i.test(scanText);
  const hasDistill = /(?:^|[^a-z0-9])distill(?:ed)?(?:$|[^a-z0-9])/i.test(scanText);
  const hasDeepseek = /(?:^|[^a-z0-9])deepseek(?:$|[^a-z0-9])/i.test(scanText);
  const hasQwen = /(?:^|[^a-z0-9])qwen(?:\d*(?:\.\d+)?)?(?:$|[^a-z0-9])/i.test(scanText);
  const hasLlama = /(?:^|[^a-z0-9])llama(?:\d*(?:\.\d+)?)?(?:$|[^a-z0-9])/i.test(scanText);
  const hasGlm = /(?:^|[^a-z0-9])glm(?:\d*(?:\.\d+)?)?(?:$|[^a-z0-9])/i.test(scanText);

  const family: "qwen" | "deepseek" | "llama" | "glm" | "generic" = hasDeepseek
    ? "deepseek"
    : hasQwen
      ? "qwen"
      : hasLlama
        ? "llama"
        : hasGlm
          ? "glm"
          : "generic";

  let archKind: QuickModelSkeletonInput["archKind"];
  if (hasKda) {
    archKind = "hybrid-kda";
  } else if (
    !hasDense &&
    (hasMla || (hasDeepseek && !hasDistill && (detectedParamsB >= 100 || hasMoe)) || detectedParamsB >= 500)
  ) {
    archKind = "mla-moe";
  } else if (
    !hasDense &&
    (hasMoe || (hasQwen && detectedParamsB >= 150) || (hasGlm && detectedParamsB >= 100))
  ) {
    archKind = "moe";
  } else {
    archKind = "dense";
  }

  const scaleLabel = `${detectedParamsB}B`;
  const shortLabel =
    archKind === "mla-moe"
      ? `${scaleLabel} MLA+MoE`
      : archKind === "moe"
        ? `${scaleLabel} MoE`
        : archKind === "hybrid-kda"
          ? `${scaleLabel} KDA`
          : scaleLabel;

  const detectedClues: string[] = [`参数量 ${scaleLabel}`];
  if (detectedActiveParamsB !== undefined) detectedClues.push(`激活参 A${detectedActiveParamsB}B`);
  if (explicitNumExperts !== undefined) detectedClues.push(`专家数 ${explicitNumExperts}E`);
  if (hasMla) detectedClues.push("MLA 线索");
  if (hasKda) detectedClues.push("KDA 线性注意线索");
  if (hasMoe && explicitNumExperts === undefined && detectedActiveParamsB === undefined) {
    detectedClues.push("MoE 线索");
  }
  if (hasDeepseek) detectedClues.push(hasDistill ? "DeepSeek 蒸馏线索" : "DeepSeek 家族线索");
  else if (hasQwen) detectedClues.push("Qwen 家族线索");
  else if (hasLlama) detectedClues.push("Llama 家族线索");
  else if (hasGlm) detectedClues.push("GLM 家族线索");

  const archSummary =
    archKind === "mla-moe"
      ? "MLA + MoE 近似骨架"
      : archKind === "moe"
        ? "稀疏 MoE 近似骨架"
        : archKind === "hybrid-kda"
          ? "混合 KDA + GQA 近似骨架"
          : "稠密 GQA 近似骨架";

  const displayName = `路径估算 · ${shortLabel} [I]`;
  const skeleton = buildSkeletonTemplateForScale({
    totalParamsB: detectedParamsB,
    activeParamsB: detectedActiveParamsB,
    archKind,
    family,
    explicitNumExperts,
    explicitTopK,
    displayName,
  });

  return {
    rawModelHint: trimmed,
    detectedParamsB,
    ...(detectedActiveParamsB !== undefined ? { detectedActiveParamsB } : {}),
    archKind,
    shortLabel,
    detectedClues,
    rationale: `基于路径线索（${detectedClues.join(" / ")}）构造 ${archSummary}（L=${skeleton.numLayers}, H=${skeleton.hiddenSize}, Q=${skeleton.numAttentionHeads}, KV=${skeleton.numKvHeads}），属 [I] 估算态，用于快速摸底显存；上线前建议贴入真实 config.json 精确覆盖。`,
    evidenceTag: "[I]",
    skeleton,
  };
}

/**
 * 一步从未知内网路径生成带诚实 `[I]` 估算标识的 `ResolvedModelSource`；若路径无可用线索则返回 null。
 */
export function resolveEstimatedSkeletonFromPath(
  modelPath: string | null | undefined,
): ResolvedModelSource | null {
  const guess = inferSkeletonFromModelPath(modelPath);
  if (!guess) return null;
  const base = resolveModelFromQuickSkeleton(guess.skeleton, guess.rawModelHint);
  return {
    ...base,
    estimationBadge: `[I] 估算态 · ${guess.shortLabel}`,
    pathClueGuess: guess,
  };
}
