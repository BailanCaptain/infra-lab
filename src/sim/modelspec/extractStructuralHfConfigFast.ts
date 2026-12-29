import { redactDiagnosticCredentialsFast } from "../shared/fastCredentialRedactor";
import { glmLoopKeys, hyDflyScalarKeys, hyV4ScalarKeys, mistralLarge4ScalarKeys } from "./frontier2026";
import { kimiIndexKeys, kimiKeys } from "./kimiK3";
import { m3SparseKeys } from "./miniMaxM3";
import {
  cleanVisionSubdict,
  isPlainJsonObject,
  isTruthyFlag,
  parseHfConfig,
  ROPE_SCALING_SUBCONFIG_KEYS,
  unwrapTextConfig,
} from "./parseHfConfig";
import { flashNextKeys } from "./qwenFlashNext";
import type { ModelSpec } from "./types";

type Json = Record<string, unknown>;

const STRUCTURAL_SCALAR_KEYS = new Set<string>([
  ...kimiKeys,
  ...glmLoopKeys,
  ...mistralLarge4ScalarKeys,
  ...hyV4ScalarKeys,
  ...hyDflyScalarKeys,
  "use_gated_attention",
  "dense_intermediate_size",
  "use_gemma_norm",
  "attention_output_gate",
  ...flashNextKeys,
  "qk_norm_type",
  "shared_intermediate_size",
  "use_routing_bias",
  "rotary_dim",
  "num_mtp_modules",
  "mtp_transformer_layers",
  "use_mtp",
  "mtp_use_dedicated_embeddings",
  "output_gate_type",
  "partial_rotary_factor",
  "model_type",
  "hidden_size",
  "num_hidden_layers",
  "num_attention_heads",
  "num_key_value_heads",
  "vocab_size",
  "torch_dtype",
  "dtype",
  "intermediate_size",
  "moe_intermediate_size",
  "rope_theta",
  "attention_bias",
  "qkv_bias",
  "use_qk_norm",
  "qk_norm",
  "attn_output_gate",
  "mamba_ssm_dtype",
  "mtp_num_hidden_layers",
  "head_dim",
  "mla",
  "kv_lora_rank",
  "q_lora_rank",
  "qk_rope_head_dim",
  "qk_nope_head_dim",
  "v_head_dim",
  "index_topk",
  "index_topk_freq",
  "index_skip_topk_offset",
  "index_head_dim",
  "index_n_heads",
  "index_num_heads",
  "index_kpool",
  "index_kpool_compress",
  "index_kpool_always_select_tail",
  "index_dsa_use_layernorm",
  "mhc",
  "hres_vwnstyle",
  "mhc_no_norm_weight",
  "topk_method",
  "scoring_func",
  "candidate_source_layer_id",
  "candidate_topk_blocks",
  "candidate_block_size",
  "o_lora_rank",
  "o_groups",
  "hc_mult",
  "num_hash_layers",
  "engram_n_heads",
  "engram_max_ngram_size",
  "engram_head_dim",
  "dspark_block_size",
  "indexer_kv_dtype",
  "indexer_cache_dtype",
  "indexer_quant",
  "use_indexer_quant",
  "lightning_indexer_quant",
  "enable_indexer_quant",
  "dsa",
  "csa2",
  "use_csa2",
  "cross_stage_attention",
  "uses_sfa_sparse",
  "kda",
  "linear_kda",
  "kimi_linear",
  "use_kda",
  "hybrid_override_pattern",
  "linear_head_dim",
  "linear_num_heads",
  "linear_lower_bound",
  "linear_num_key_heads",
  "num_k_heads",
  "linear_num_value_heads",
  "num_v_heads",
  "linear_key_head_dim",
  "head_k_dim",
  "linear_value_head_dim",
  "head_v_dim",
  "linear_conv_kernel_dim",
  "conv_kernel_size",
  "linear_state_dtype",
  "mamba_ssm_cache_dtype",
  "full_attention_interval",
  "all_linear",
  "hidden_act",
  "hidden_activation",
  "n_routed_experts",
  "num_experts",
  "num_local_experts",
  "num_experts_per_tok",
  "num_experts_per_token",
  "num_selected_experts",
  "shared_expert_intermediate_size",
  "num_shared_experts",
  "n_shared_experts",
  "norm_topk_prob",
  "decoder_sparse_step",
  "moe_layer_freq",
  "first_k_dense_replace",
  "use_engram",
  "engram_vocab_size",
  "engram_hidden_size",
  "engram_cpu_offload",
  "cpu_offload",
  "engram_dp_shared_memory",
  "etp_size",
  "engram_tp_size",
  "num_nextn_predict_layers",
  "n_mtp_layers",
  "dspark_num_mtp_layers",
  "num_dspark_layers",
  "dspark_num_hidden_layers",
  "dspark_layers",
  "dspark_max_draft_tokens",
  "dspark_num_speculative_tokens",
  "dspark_hidden_size",
  "dspark_num_attention_heads",
  "dspark_num_key_value_heads",
  "dspark_head_dim",
  "dspark_intermediate_size",
  "dspark_moe_intermediate_size",
  "dspark_n_routed_experts",
  "dspark_num_experts",
  "dspark_num_experts_per_tok",
  "dspark_num_experts_per_token",
  "dspark_n_shared_experts",
  "dspark_num_shared_experts",
  "dspark_shared_expert_intermediate_size",
  "dspark_enable_markov_head",
  "dspark_markov_rank",
  "markov_rank",
  "dspark_vocab_size",
  "draft_vocab_size",
  "dspark_enable_confidence_head",
  "enable_confidence_head",
  "dspark_confidence_hidden_size",
  "confidence_head_hidden_size",
  "dspark_shares_embed_tokens",
  "dspark_shares_lm_head",
  "tie_word_embeddings",
  "rms_norm_eps",
  "initializer_range",
  "max_position_embeddings",
  "original_max_position_embeddings",
  "model_max_length",
  "n_positions",
  "max_seq_len",
  "seq_length",
  "max_target_positions",
  "max_sequence_length",
  "max_seq_length",
  "seq_len",
  "sliding_window",
  "use_sliding_window",
  "max_window_layers",
]);

const STRUCTURAL_INT_ARRAY_KEYS = new Set<string>([
  "attn_type_list",
  "ple_layer_ids",
  "engram_num_embeddings",
  "engram_vocab_size",
  "dspark_target_layer_ids",
  "dfly_target_index_layer",
  "dfly_target_kv_layers",
  "kv_source_layers",
  "no_rope_layers",
  "swa_pattern",
  "mlp_only_layers",
  "engram_layers",
  "engram_layer_ids",
  "kv_source_layer_ids",
  "index_source_layer_ids",
  "compress_ratios",
]);

const ENGRAM_SUBCONFIG_KEYS = new Set<string>([
  "enabled",
  "vocab_size",
  "hidden_size",
  "engram_layers",
  "layer_ids",
  "cpu_offload",
  "engram_cpu_offload",
  "dp_shared_memory",
  "etp_size",
]);

const QUANT_SUBCONFIG_KEYS = new Set<string>([
  "quant_method",
  "bits",
  "group_size",
  "activation_scheme",
  "fmt",
  "weight_block_size",
  "is_checkpoint_fp8_serialized",
]);

const DSPARK_SUBCONFIG_KEYS = new Set<string>([
  "enabled",
  "method",
  "num_hidden_layers",
  "num_layers",
  "num_dspark_layers",
  "max_draft_tokens",
  "num_speculative_tokens",
  "hidden_size",
  "num_attention_heads",
  "num_key_value_heads",
  "head_dim",
  "intermediate_size",
  "moe_intermediate_size",
  "n_routed_experts",
  "num_experts",
  "num_local_experts",
  "num_experts_per_tok",
  "num_experts_per_token",
  "n_shared_experts",
  "num_shared_experts",
  "shared_expert_intermediate_size",
  "shares_embed_tokens",
  "tie_embed_tokens",
  "shares_lm_head",
  "tie_lm_head",
  "vocab_size",
  "draft_vocab_size",
  "enable_markov_head",
  "has_markov_head",
  "markov_rank",
  "dspark_markov_rank",
  "enable_confidence_head",
  "has_confidence_head",
  "confidence_head_hidden_size",
  "confidence_hidden_size",
]);

const STRUCTURAL_TRUTHY_FLAG_KEYS = new Set<string>([
  "dsa",
  "csa2",
  "use_csa2",
  "cross_stage_attention",
  "uses_sfa_sparse",
  "kda",
  "linear_kda",
  "kimi_linear",
  "use_kda",
  "use_engram",
]);

function isSafePrimitive(val: unknown): val is string | number | boolean {
  if (typeof val === "boolean") return true;
  if (typeof val === "number") return Number.isFinite(val);
  if (typeof val === "string") return val.length <= 120;
  return false;
}

function cleanDsparkSubdict(obj: Json): Json {
  const cleanDspark: Json = {};
  for (const [dk, dv] of Object.entries(obj)) {
    if (!DSPARK_SUBCONFIG_KEYS.has(dk)) continue;
    if (dv === null || isSafePrimitive(dv)) cleanDspark[dk] = dv;
  }
  return cleanDspark;
}

function cleanRopeSubdict(obj: Json): Json {
  const cleanRope: Json = {};
  for (const [rk, rv] of Object.entries(obj)) {
    if (!ROPE_SCALING_SUBCONFIG_KEYS.has(rk)) continue;
    if (rv === null || isSafePrimitive(rv)) {
      cleanRope[rk] = rv;
    } else if (
      (rk === "mrope_section" || rk === "xdrope_section") &&
      Array.isArray(rv) &&
      rv.length <= 16 &&
      rv.every((x) => Number.isSafeInteger(x))
    ) {
      cleanRope[rk] = [...rv];
    }
  }
  return cleanRope;
}

const SAFE_HF_ARCHITECTURE_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const SECRET_LIKE_ARCH_RE =
  /^(?:sk|pk|ghp|gho|ghu|ghs|ghr|hf|xox[baprs]|akia|asia)_|(?:api[_-]?key|secret|token|password|passwd|bearer|credential)/i;

function makeArchNameValidator(isRedacted: (candidate: string) => boolean): (x: unknown) => x is string {
  return (x: unknown): x is string => {
    if (typeof x !== "string" || !SAFE_HF_ARCHITECTURE_NAME_RE.test(x)) return false;
    if (SECRET_LIKE_ARCH_RE.test(x)) return false;
    if (isRedacted(x)) return false;
    return true;
  };
}

function pickStructuralScope(scope: Json, isSafeArch: (x: unknown) => x is string): Json {
  const out: Json = {};
  for (const [key, val] of Object.entries(scope)) {
    if (key === "architectures" && Array.isArray(val)) {
      const archs = val.filter(isSafeArch).slice(0, 8);
      if (archs.length > 0) out.architectures = archs;
    } else if (key === "moe_layer_freq" && Array.isArray(val) && val.every((v) => v === 0 || v === 1)) {
      out[key] = val.slice(0, 512);
    } else if (key === "sparse_attention_config" && val && typeof val === "object") {
      const c = val as Json;
      const clean: Json = {};
      for (const k of m3SparseKeys) if (isSafePrimitive(c[k])) clean[k] = c[k];
      for (const k of ["sparse_disable_index_value", "sparse_attention_freq"]) {
        const flags = c[k];
        if (Array.isArray(flags) && flags.every((v) => v === 0 || v === 1)) clean[k] = flags.slice(0, 512);
      }
      out[key] = clean;
    } else if (STRUCTURAL_TRUTHY_FLAG_KEYS.has(key)) {
      if (val === null || isSafePrimitive(val)) {
        out[key] = val;
      } else if (val !== undefined) {
        out[key] = isTruthyFlag(val);
      }
    } else if (STRUCTURAL_SCALAR_KEYS.has(key) && (val === null || isSafePrimitive(val))) {
      out[key] = val;
    } else if (
      key === "mtp" &&
      (scope.model_type === "qwen4_exp_text" || scope.model_type === "qwen4_moe_text") &&
      val &&
      typeof val === "object"
    ) {
      // Only the verified draft shape. Arbitrary nested metadata must not enter shared plans.
      const draft = val as Json;
      if (typeof draft.num_hidden_layers === "number" && Array.isArray(draft.layer_types)) {
        out.mtp = {
          num_hidden_layers: draft.num_hidden_layers,
          layer_types: draft.layer_types.slice(0, 512).filter((t) => t === "full_attention"),
        };
      }
    } else if (key === "index_topk_pattern" && typeof val === "string" && /^[FS]{1,512}$/.test(val)) {
      out[key] = val;
    } else if (
      key === "layer_types" ||
      key === "mlp_layer_types" ||
      key === "index_topk_pattern" ||
      key === "indexer_types"
    ) {
      if (val === null) {
        out[key] = null;
      } else if (Array.isArray(val)) {
        out[key] = val.filter((x): x is string => typeof x === "string" && x.length <= 64).slice(0, 512);
      }
    } else if (STRUCTURAL_INT_ARRAY_KEYS.has(key)) {
      if (val === null) {
        out[key] = null;
      } else if (Array.isArray(val)) {
        const rawInts = val.filter((x): x is number => Number.isSafeInteger(x));
        const preserveOrder =
          key === "compress_ratios" ||
          key === "attn_type_list" ||
          key === "engram_num_embeddings" ||
          key === "engram_vocab_size" ||
          key === "kv_source_layers" ||
          key === "no_rope_layers" ||
          key === "swa_pattern";
        const ints = (preserveOrder ? rawInts : Array.from(new Set(rawInts))).slice(0, 512);
        if (ints.length > 0) out[key] = ints;
        else if (isTruthyFlag(val) && (key === "engram_layers" || key === "engram_layer_ids")) {
          out[key] = [1];
        }
      } else if (typeof val === "number" && Number.isFinite(val)) {
        out[key] = val;
      } else if (isTruthyFlag(val) && (key === "engram_layers" || key === "engram_layer_ids")) {
        out[key] = [1];
      }
    } else if (key === "engram_layer_head_vocab_sizes" && isPlainJsonObject(val)) {
      const cleanMap: Json = {};
      for (const [layerKey, perNgram] of Object.entries(val).slice(0, 64)) {
        if (!/^\d{1,4}$/.test(layerKey) || !Array.isArray(perNgram)) continue;
        const cleanNgrams: number[][] = [];
        for (const heads of perNgram.slice(0, 16)) {
          if (!Array.isArray(heads)) continue;
          const cleanHeads = heads.filter((x): x is number => Number.isSafeInteger(x) && x >= 1).slice(0, 64);
          if (cleanHeads.length > 0) cleanNgrams.push(cleanHeads);
        }
        if (cleanNgrams.length > 0) cleanMap[layerKey] = cleanNgrams;
      }
      if (Object.keys(cleanMap).length > 0) out[key] = cleanMap;
    } else if (key === "rope_scaling" || key === "rope_parameters") {
      if (val === null || isSafePrimitive(val)) {
        out[key] = val;
      } else if (Array.isArray(val)) {
        out[key] = [];
      } else if (val && typeof val === "object") {
        const ropeObj = val as Json;
        const rKeys = Object.keys(ropeObj);
        const isNested =
          rKeys.length > 0 &&
          !Object.hasOwn(ropeObj, "rope_type") &&
          !Object.hasOwn(ropeObj, "type") &&
          !rKeys.some((k) => ROPE_SCALING_SUBCONFIG_KEYS.has(k)) &&
          Object.values(ropeObj).every(
            (v) => v === null || (Boolean(v) && typeof v === "object" && !Array.isArray(v)),
          );
        if (isNested) {
          const nestedOut: Json = {};
          for (const [lk, lv] of Object.entries(ropeObj).slice(0, 16)) {
            if (lk.length > 64) continue;
            nestedOut[lk] = lv === null ? null : cleanRopeSubdict(lv as Json);
          }
          if (Object.keys(nestedOut).length > 0) out[key] = nestedOut;
        } else {
          const cleanRope = cleanRopeSubdict(ropeObj);
          if (Object.keys(cleanRope).length > 0) {
            out[key] = cleanRope;
          } else if (key === "rope_scaling") {
            out.rope_scaling = { rope_type: "custom" };
          } else {
            out.rope_parameters = {};
          }
        }
      }
    } else if (key === "engram_config" || key === "engram") {
      if (val === null || typeof val === "boolean") {
        out[key] = val;
      } else if (val && typeof val === "object" && !Array.isArray(val)) {
        const cleanSub: Json = {};
        for (const [sk, sv] of Object.entries(val as Json)) {
          if (!ENGRAM_SUBCONFIG_KEYS.has(sk)) continue;
          if (sv === null || isSafePrimitive(sv)) cleanSub[sk] = sv;
          else if (Array.isArray(sv)) {
            const subInts = Array.from(new Set(sv.filter((x): x is number => Number.isSafeInteger(x)))).slice(
              0,
              512,
            );
            cleanSub[sk] = subInts;
          }
        }
        if (Object.keys(cleanSub).length > 0) out[key] = cleanSub;
        else if (isTruthyFlag(val)) out[key] = key === "engram" ? true : { enabled: true };
      } else if (isTruthyFlag(val)) {
        out[key] = key === "engram" ? true : { enabled: true };
      }
    } else if (key === "dsa_config" && scope.model_type === "kimi_linear" && val && typeof val === "object") {
      const index = val as Json;
      const clean: Json = {};
      for (const k of kimiIndexKeys) if (isSafePrimitive(index[k])) clean[k] = index[k];
      if (Array.isArray(index.dsa_layers) && index.dsa_layers.every(Number.isSafeInteger))
        clean.dsa_layers = index.dsa_layers.slice(0, 512);
      out[key] = clean;
    } else if (key === "linear_attn_config") {
      if (val === null) {
        out.linear_attn_config = null;
      } else if (val && typeof val === "object" && !Array.isArray(val)) {
        const cleanLin: Json = {};
        for (const [lk, lv] of Object.entries(val as Json)) {
          if (
            lk === "num_heads" ||
            lk === "head_dim" ||
            lk === "short_conv_kernel_size" ||
            lk === "use_full_rank_gate" ||
            lk === "gate_lower_bound"
          ) {
            if (lv === null || isSafePrimitive(lv)) cleanLin[lk] = lv;
          } else if (
            scope.model_type === "kimi_linear" &&
            (lk === "full_attn_layers" || lk === "kda_layers") &&
            Array.isArray(lv) &&
            lv.every(Number.isSafeInteger)
          ) {
            cleanLin[lk] = lv.slice(0, 512);
          }
        }
        if (Object.keys(cleanLin).length > 0) out.linear_attn_config = cleanLin;
      }
    } else if (key === "quantization_config") {
      if (val === null) {
        out.quantization_config = null;
      } else if (val && typeof val === "object" && !Array.isArray(val)) {
        const cleanQuant: Json = {};
        for (const [qk, qv] of Object.entries(val as Json)) {
          if (!QUANT_SUBCONFIG_KEYS.has(qk)) continue;
          if (qv === null || isSafePrimitive(qv)) cleanQuant[qk] = qv;
          else if (Array.isArray(qv) && qv.length <= 8 && qv.every((x) => Number.isFinite(x))) {
            cleanQuant[qk] = qv;
          }
        }
        if (Object.keys(cleanQuant).length > 0) out.quantization_config = cleanQuant;
      }
    } else if (key === "dspark_config" || key === "dspark" || key === "draft_config") {
      if (val === null || typeof val === "boolean") {
        if (key !== "draft_config") out[key] = val;
      } else if (isPlainJsonObject(val)) {
        const cleanDspark = cleanDsparkSubdict(val);
        if (Object.keys(cleanDspark).length > 0) out[key] = cleanDspark;
      }
    }
  }
  return out;
}

export function extractStructuralHfConfigWithSanitizer(
  raw: unknown,
  isRedacted: (candidate: string) => boolean,
): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("config 不是 JSON 对象");
  }
  const origSpec = parseHfConfig(raw);
  const root = raw as Json;
  const isSafeArch = makeArchNameValidator(isRedacted);
  const { cfg, nested, visionConfigOmitted, rawVisionConfig } = unwrapTextConfig(root);
  const compactVision = rawVisionConfig ? cleanVisionSubdict(rawVisionConfig) : {};
  const result: Json = !nested
    ? (() => {
        const flat = pickStructuralScope(cfg, isSafeArch);
        if (visionConfigOmitted) flat.vision_config = compactVision;
        return flat;
      })()
    : (() => {
        const top: Json = {};
        if (typeof root.model_type === "string" && root.model_type.length <= 80) {
          top.model_type = root.model_type;
        }
        if (Array.isArray(root.architectures)) {
          const archs = root.architectures.filter(isSafeArch).slice(0, 8);
          if (archs.length > 0) top.architectures = archs;
        }
        if (typeof root.tie_word_embeddings === "boolean" || root.tie_word_embeddings === null) {
          top.tie_word_embeddings = root.tie_word_embeddings;
        }
        if (typeof root.model_max_length === "number" && Number.isFinite(root.model_max_length)) {
          top.model_max_length = root.model_max_length;
        }
        if (visionConfigOmitted) {
          top.vision_config = compactVision;
        }
        for (const topDsparkKey of ["dspark_config", "dspark", "draft_config"] as const) {
          const dv = root[topDsparkKey];
          if ((dv === null || typeof dv === "boolean") && topDsparkKey !== "draft_config") {
            top[topDsparkKey] = dv;
          } else if (isPlainJsonObject(dv)) {
            const cleanSub = cleanDsparkSubdict(dv);
            if (Object.keys(cleanSub).length > 0) top[topDsparkKey] = cleanSub;
          }
        }
        for (const dflyKey of hyDflyScalarKeys) {
          const dv = root[dflyKey];
          if (dv === null || isSafePrimitive(dv)) top[dflyKey] = dv;
        }
        for (const dflyArrKey of ["dfly_target_index_layer", "dfly_target_kv_layers"] as const) {
          const dv = root[dflyArrKey];
          if (
            Array.isArray(dv) &&
            dv.length > 0 &&
            dv.length <= 64 &&
            dv.every((x) => Number.isSafeInteger(x))
          ) {
            top[dflyArrKey] = [...dv];
          }
        }
        top.text_config = pickStructuralScope(cfg, isSafeArch);
        return top;
      })();
  const cleanSpec = parseHfConfig(result);
  const origErrors = (origSpec.startupConfigErrors ?? []).map((e) => e.id).join("|");
  const cleanErrors = (cleanSpec.startupConfigErrors ?? []).map((e) => e.id).join("|");
  if (origErrors !== cleanErrors) {
    throw new Error("config 含非标量或超长启动校验字段，无法无损压缩进分享链接");
  }
  const canonicalSpecSnapshot = (s: ModelSpec) => ({
    modelType: s.modelType,
    hidden: s.hidden,
    numLayers: s.numLayers,
    numAttentionHeads: s.numAttentionHeads,
    hasRopeScaling: Boolean(s.hasRopeScaling),
    vocab: s.vocab,
    tieWordEmbeddings: s.tieWordEmbeddings,
    rmsNormEps: s.rmsNormEps,
    dtype: s.dtype,
    bytesPerParam: s.bytesPerParam,
    maxPosition: s.maxPosition,
    derivedMaxPosition: s.derivedMaxPosition ?? s.maxPosition,
    autoDefaultMaxPosition: s.autoDefaultMaxPosition ?? s.derivedMaxPosition ?? s.maxPosition,
    modelMaxLength: s.modelMaxLength ?? null,
    numMtpLayers: s.numMtpLayers,
    executionSchedule: s.executionSchedule ?? null,
    topLevelExtraParams: s.topLevelExtraParams ?? null,
    bundledDspark: s.bundledDspark ?? null,
    engram: s.engram ?? null,
    isMultimodalTextOnly: Boolean(s.isMultimodalTextOnly),
    visionConfigOmitted: Boolean(s.visionConfigOmitted),
    visionSpec: s.visionSpec ?? null,
    layers: s.layers,
  });
  if (JSON.stringify(canonicalSpecSnapshot(origSpec)) !== JSON.stringify(canonicalSpecSnapshot(cleanSpec))) {
    throw new Error("config 层级结构超过分享链接可无损表达的范围");
  }
  return result;
}

/**
 * 零 `yaml` 依赖的结构化 HF 配置提取器，仅用于内置预设快照、骨架估算与 Worker 内部解析。
 * 外部/用户导入路径请始终调用 `extractStructuralHfConfig`（含完整 `sanitizeDiagnosticText`）。
 */
export function extractStructuralHfConfigFast(raw: unknown): Record<string, unknown> {
  return extractStructuralHfConfigWithSanitizer(
    raw,
    (candidate) => redactDiagnosticCredentialsFast(candidate).count > 0,
  );
}
