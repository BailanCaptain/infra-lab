/**
 * Pure deployment overlay wire parser, custom HF model override resolver,
 * rank shard calculator, intra-node communication arcs, and rear RoCE exits.
 *
 * Shared directly by `experiences/hardware/viewer.js` and unit tests
 * (eliminating brittle source-slice `new Function` evaluation).
 */

export const DEPLOY_CARDS = {
  'a2-64g': { model: 'atlas-800t-a2', slots: 8, dies: 1, ranks: 8, gib: 64, prefix: 'npu', dieWord: 'Rank' },
  'a2-32g': { model: 'atlas-800t-a2', slots: 8, dies: 1, ranks: 8, gib: 32, prefix: 'npu', dieWord: 'Rank' },
  'a3-die64g': { model: 'atlas-800i-a3', slots: 8, dies: 2, ranks: 16, gib: 64, prefix: 'npu', dieWord: 'Die' },
  '310p-24g': { model: 'atlas-800-3000', slots: 4, dies: 2, ranks: 8, gib: 24, prefix: 'card', dieWord: 'Chip' },
  '950pr-128g': { model: 'ascend-950dt', slots: 8, dies: 1, ranks: 8, gib: 119.21, prefix: 'npu', dieWord: 'Rank' },
  '950dt-128g': { model: 'ascend-950dt', slots: 8, dies: 1, ranks: 8, gib: 144, prefix: 'npu', dieWord: 'Rank' },
};

export const DEPLOY_MODEL_NAMES = {
  'qwen3-0.6b': 'Qwen3-0.6B',
  'qwen3-8b': 'Qwen3-8B',
  'qwen3-vl-8b-instruct': 'Qwen3-VL-8B-Instruct',
  'qwen3-30b-a3b': 'Qwen3-30B-A3B',
  'qwen3-32b': 'Qwen3-32B',
  'qwen3.5-397b-a17b': 'Qwen3.5-397B-A17B',
  'qwen4-35b-a3b': 'Qwen4-35B-A3B',
  'deepseek-v3-mla': 'DeepSeek-V3 MLA 样例',
  'deepseek-v3.2': 'DeepSeek-V3.2',
  'deepseek-v4-1-flash': 'DeepSeek-V4.1-Flash',
  'deepseek-v4-1-flash-1017': 'DeepSeek-V4.1-Flash-1017',
  'deepseek-v4-1-flash-1214': 'DeepSeek-V4.1-Flash-1214',
  'glm-5-3-flash': 'GLM-5.3-Flash',
  'glm-5.4': 'GLM-5.4',
  'glm-5.2-w8a8-challenge': 'GLM-5.2 (W8A8 实测基线包)',
  'hy4': 'HY4',
  'hy4-flash': 'Hy4-flash',
  'minimax-m3.1-flash': 'MiniMax-M3.1-Flash',
  'kimi-k3.1-pro': 'Kimi-K3.1-Pro',
  'custom-dense': '自定义稠密模型',
  'custom-moe': '自定义 MoE 模型',
  'custom-mla': '自定义 MLA 模型',
  'custom-kda': '自定义线性注意力模型',
};

const LEGACY_WIRE_MODEL_MAP = {
  'qwen3-235b-a22b': 'qwen3-30b-a3b',
  'hybrid-kda-gqa': 'glm-5-3-flash',
  'csa2-sparse-mla': 'glm-5-3-flash',
  'engram-conditional': 'deepseek-v4-1-flash',
};

const KIMI_K31_LINEAR_MASK = Array.from({ length: 93 }, (_, i) => (i === 92 ? 0 : ((i + 1) % 4 === 0 ? 0 : 1)));

export const DEPLOY_MODEL_SPECS = {
  'qwen3-0.6b': { L: 28, nH: 16, nKv: 8, moe: 0, fDense: 28, nExp: 0, topK: 0, nShared: 0, mla: 0, csa2: 0, kda: 0, engram: 0, tie: 1, tpl: 0 },
  'qwen3-8b': { L: 36, nH: 32, nKv: 8, moe: 0, fDense: 36, nExp: 0, topK: 0, nShared: 0, mla: 0, csa2: 0, kda: 0, engram: 0, tie: 0, tpl: 0 },
  'qwen3-vl-8b-instruct': { L: 36, nH: 32, nKv: 8, moe: 0, fDense: 36, nExp: 0, topK: 0, nShared: 0, mla: 0, csa2: 0, kda: 0, engram: 0, tie: 0, tpl: 0 },
  'qwen3-32b': { L: 64, nH: 64, nKv: 8, moe: 0, fDense: 64, nExp: 0, topK: 0, nShared: 0, mla: 0, csa2: 0, kda: 0, engram: 0, tie: 0, tpl: 0 },
  'qwen3-30b-a3b': { L: 48, nH: 32, nKv: 4, moe: 1, fDense: 0, nExp: 128, topK: 8, nShared: 0, mla: 0, csa2: 0, kda: 0, engram: 0, tie: 0, tpl: 0 },
  'qwen3.5-397b-a17b': { L: 60, nH: 32, nKv: 2, moe: 1, fDense: 0, nExp: 512, topK: 10, nShared: 1, mla: 0, csa2: 0, kda: 1, engram: 0, tie: 0, tpl: 0 },
  'qwen4-35b-a3b': { L: 40, nH: 16, nKv: 2, moe: 1, fDense: 0, nExp: 256, topK: 8, nShared: 1, mla: 0, csa2: 0, kda: 1, engram: 1, tie: 0, tpl: 0 },
  'deepseek-v3-mla': { L: 61, nH: 128, nKv: 1, moe: 1, fDense: 3, nExp: 256, topK: 8, nShared: 1, mla: 1, kvLora: 512, qkRope: 64, csa2: 0, kda: 0, engram: 0, tie: 0, tpl: 0 },
  'deepseek-v3.2': { L: 61, nH: 128, nKv: 1, moe: 1, fDense: 3, nExp: 256, topK: 8, nShared: 1, mla: 1, kvLora: 512, qkRope: 64, csa2: 1, kda: 0, engram: 0, tie: 0, tpl: 0 },
  'deepseek-v4-1-flash': { L: 40, nH: 64, nKv: 1, moe: 1, fDense: 0, nExp: 384, topK: 6, nShared: 1, mla: 1, kvLora: 512, qkRope: 64, kvSrc: 4, kvDim: 512, csa2: 1, kda: 0, engram: 1, tie: 0, tpl: 0 },
  'deepseek-v4-1-flash-1017': { L: 40, nH: 64, nKv: 1, moe: 1, fDense: 0, nExp: 384, topK: 6, nShared: 1, mla: 1, kvLora: 512, qkRope: 64, kvSrc: 4, kvDim: 512, csa2: 1, kda: 0, engram: 1, tie: 0, tpl: 0 },
  'deepseek-v4-1-flash-1214': { L: 40, nH: 64, nKv: 1, moe: 1, fDense: 0, nExp: 384, topK: 6, nShared: 1, mla: 1, kvLora: 512, qkRope: 64, kvSrc: 4, kvDim: 512, csa2: 1, kda: 0, engram: 1, tie: 0, tpl: 0 },
  'glm-5-3-flash': { L: 45, nH: 64, nKv: 1, moe: 1, fDense: 3, nExp: 288, topK: 8, nShared: 1, mla: 1, kvLora: 512, qkRope: 0, csa2: 1, kda: 1, engram: 0, tie: 0, tpl: 0 },
  'glm-5.4': { L: 78, nH: 64, nKv: 1, moe: 1, fDense: 3, nExp: 256, topK: 8, nShared: 1, mla: 1, kvLora: 512, qkRope: 64, csa2: 1, kda: 0, engram: 0, tie: 0, tpl: 0 },
  'glm-5.2-w8a8-challenge': { L: 78, nH: 64, nKv: 1, moe: 1, fDense: 3, nExp: 256, topK: 8, nShared: 1, mla: 1, kvLora: 512, qkRope: 64, csa2: 1, kda: 0, engram: 0, tie: 0, tpl: 0 },
  'hy4': { L: 78, nH: 64, nKv: 1, moe: 1, fDense: 1, nExp: 256, topK: 8, nShared: 1, mla: 1, kvLora: 512, qkRope: 64, csa2: 1, kda: 0, engram: 0, tie: 0, tpl: 0 },
  'hy4-flash': { L: 42, nH: 32, nKv: 1, moe: 1, fDense: 1, nExp: 512, topK: 16, nShared: 1, mla: 1, kvLora: 512, qkRope: 64, csa2: 1, kda: 0, engram: 1, tie: 0, tpl: 0 },
  'minimax-m3.1-flash': { L: 60, nH: 64, nKv: 4, moe: 1, fDense: 3, nExp: 128, topK: 4, nShared: 1, mla: 0, csa2: 0, kda: 0, engram: 0, tie: 0, tpl: 0 },
  'kimi-k3.1-pro': { L: 93, nH: 96, nKv: 1, moe: 1, fDense: 1, nExp: 896, topK: 16, nShared: 2, mla: 1, kvLora: 512, qkRope: 64, csa2: 1, kda: 1, linearMask: KIMI_K31_LINEAR_MASK, engram: 0, tie: 0, tpl: 0 },
  'custom-dense': { L: 32, nH: 32, nKv: 8, moe: 0, fDense: 32, nExp: 0, topK: 0, nShared: 0, mla: 0, csa2: 0, kda: 0, engram: 0, tie: 0, tpl: 1 },
  'custom-moe': { L: 48, nH: 32, nKv: 4, moe: 1, fDense: 0, nExp: 128, topK: 8, nShared: 0, mla: 0, csa2: 0, kda: 0, engram: 0, tie: 0, tpl: 1 },
  'custom-mla': { L: 61, nH: 128, nKv: 1, moe: 1, fDense: 3, nExp: 256, topK: 8, nShared: 1, mla: 1, kvLora: 512, qkRope: 64, csa2: 0, kda: 0, engram: 0, tie: 0, tpl: 1 },
  'custom-kda': { L: 32, nH: 32, nKv: 8, moe: 0, fDense: 32, nExp: 0, topK: 0, nShared: 0, mla: 0, csa2: 0, kda: 1, engram: 0, tie: 0, tpl: 1 },
};

function isTruthyHfFlag(v) {
  if (v === true) return true;
  if (typeof v === 'number') return Number.isFinite(v) && v > 0;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    return s.length > 0 && s !== 'false' && s !== '0' && s !== 'none' && s !== 'null';
  }
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object' && v !== null) return Object.keys(v).length > 0;
  return false;
}

function isLinearLayerTypeToken(t) {
  return /(linear|kda|gdn|deltanet)/i.test(String(t || '').trim());
}

export function resolveLinearLayerMask(cfg, mType, L) {
  if (mType === 'glm5_next' || mType === 'glm5_next_text') {
    const glmTypes = Array.isArray(cfg.layer_types) ? cfg.layer_types : null;
    return Array.from({ length: L }, (_, i) => (glmTypes && i < glmTypes.length && glmTypes[i] === 'linear_attention' ? 1 : 0));
  }
  const hasLinCfg = Boolean(cfg.linear_attn_config && typeof cfg.linear_attn_config === 'object' && !Array.isArray(cfg.linear_attn_config));
  const explicitTypes = Array.isArray(cfg.layer_types) ? cfg.layer_types : (Array.isArray(cfg.hybrid_layer_pattern) ? cfg.hybrid_layer_pattern : null);
  const kdaModel = ['kimi_linear', 'qwen3_next', 'linear_kda', 'kda', 'bailing_moe_v3'].includes(mType) || hasLinCfg || isTruthyHfFlag(cfg.kda) || isTruthyHfFlag(cfg.linear_kda) || isTruthyHfFlag(cfg.kimi_linear) || isTruthyHfFlag(cfg.use_kda) || (explicitTypes ? explicitTypes.some(isLinearLayerTypeToken) : false) || (typeof cfg.hybrid_override_pattern === 'string' && /(linear|kda|gdn)/i.test(cfg.hybrid_override_pattern));
  if (!kdaModel) return Array.from({ length: L }, () => 0);
  if (explicitTypes && explicitTypes.length > 0) {
    return Array.from({ length: L }, (_, i) => (isLinearLayerTypeToken(explicitTypes[i % explicitTypes.length]) ? 1 : 0));
  }
  if (typeof cfg.hybrid_override_pattern === 'string' && cfg.hybrid_override_pattern.trim().length > 0) {
    const rawPat = cfg.hybrid_override_pattern.trim();
    const toks = rawPat.includes(',') || /\s/.test(rawPat) ? rawPat.split(/[\s,]+/).filter(Boolean) : Array.from(rawPat);
    if (toks.length > 0) {
      return Array.from({ length: L }, (_, i) => {
        const tok = toks[i % toks.length].toLowerCase();
        return tok === 'm' || tok === 'l' || isLinearLayerTypeToken(tok) ? 1 : 0;
      });
    }
  }
  if (cfg.all_linear === true || cfg.full_attention_interval === 0) return Array.from({ length: L }, () => 1);
  const interval = Number.isInteger(cfg.full_attention_interval) && cfg.full_attention_interval >= 1 ? cfg.full_attention_interval : 4;
  return Array.from({ length: L }, (_, i) => ((i + 1) % interval === 0 ? 0 : 1));
}

export function resolveCustomSpecOverride(baseSpec, customModelRaw = null) {
  if (!baseSpec?.tpl) return baseSpec;
  try {
    const raw = typeof customModelRaw === 'string' ? customModelRaw : null;
    if (!raw || raw.length > 4096) return baseSpec;
    const root = JSON.parse(raw);
    const cfg = (root && typeof root.text_config === 'object' && !Array.isArray(root.text_config) && root.text_config) ? root.text_config : root;
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return baseSpec;
    const optInt = (o, k, lo, hi, fb) => {
      const v = o[k];
      if (v === undefined || v === null) return fb;
      if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < lo || v > hi) throw new Error(k);
      return v;
    };
    const optBool = (o, k, fb) => {
      const v = o[k];
      if (v === undefined || v === null) return fb;
      if (typeof v !== 'boolean') throw new Error(k);
      return v;
    };
    const optIntArr = (o, k, lo, hi, nonEmpty) => {
      const v = o[k];
      if (v === undefined || v === null) return null;
      if (!Array.isArray(v) || (nonEmpty && v.length === 0)) throw new Error(k);
      return v.map((el) => {
        if (typeof el !== 'number' || !Number.isSafeInteger(el) || el < lo || el > hi) throw new Error(k);
        return el;
      });
    };
    const mType = String(cfg.model_type || root.model_type || '').trim().toLowerCase();
    const isGlm5Next = mType === 'glm5_next' || mType === 'glm5_next_text';
    optInt(cfg, 'hidden_size', 1, 65536, 4096);
    optInt(cfg, 'vocab_size', 1, 2000000, isGlm5Next ? 154880 : 32000);
    optInt(cfg, 'intermediate_size', 1, 262144, isGlm5Next ? 12288 : 4096);
    optInt(cfg, 'moe_intermediate_size', 1, 262144, isGlm5Next ? 2048 : 1024);
    const headDimExplicit = optInt(cfg, 'head_dim', 0, 8192, null);
    optInt(cfg, 'max_position_embeddings', 1, 100000000, isGlm5Next ? 1048576 : 32768);
    optInt(cfg, 'full_attention_interval', 0, 512, 4);
    const L = optInt(cfg, 'num_hidden_layers', 1, 512, isGlm5Next ? 45 : baseSpec.L);
    if (cfg.layer_types !== undefined && cfg.layer_types !== null) {
      if (!Array.isArray(cfg.layer_types) || (!isGlm5Next && cfg.layer_types.length === 0) || cfg.layer_types.some((t) => typeof t !== 'string' || !t.trim())) throw new Error('layer_types');
    }
    if (cfg.mlp_layer_types !== undefined && cfg.mlp_layer_types !== null) {
      if (!Array.isArray(cfg.mlp_layer_types) || (!isGlm5Next && cfg.mlp_layer_types.length === 0) || cfg.mlp_layer_types.some((t) => typeof t !== 'string' || (!isGlm5Next && !['dense', 'sparse', 'moe', 'mlp'].includes(t.trim().toLowerCase())))) throw new Error('mlp_layer_types');
    }
    optIntArr(cfg, 'index_source_layer_ids', 0, L - 1, true);
    if (cfg.compress_ratios !== undefined && cfg.compress_ratios !== null) {
      const cr = optIntArr(cfg, 'compress_ratios', 0, 4096, true);
      if (cr.length < L) throw new Error('compress_ratios');
    }
    const linearMask = resolveLinearLayerMask(cfg, mType, L);
    const hasFullLayer = linearMask.some((v) => !v);
    const kda = linearMask.some(Boolean) ? 1 : 0;
    const baseHeads = optInt(cfg, 'num_attention_heads', 1, 512, isGlm5Next ? 64 : baseSpec.nH);
    const linCfg = (cfg.linear_attn_config && typeof cfg.linear_attn_config === 'object' && !Array.isArray(cfg.linear_attn_config) && Object.keys(cfg.linear_attn_config).length > 0) ? cfg.linear_attn_config : null;
    const linCfgHeads = linCfg ? optInt(linCfg, 'num_heads', 1, 65536, null) : null;
    const glmLinHeads = linCfg && 'num_heads' in linCfg && linCfg.num_heads !== undefined ? (linCfgHeads ?? 64) : (cfg.linear_num_heads !== undefined ? optInt(cfg, 'linear_num_heads', 1, 65536, 64) : 64);
    const linValHeads = isGlm5Next ? glmLinHeads : (cfg.linear_num_value_heads != null ? optInt(cfg, 'linear_num_value_heads', 1, 65536, baseHeads) : (cfg.num_v_heads != null ? optInt(cfg, 'num_v_heads', 1, 65536, baseHeads) : (linCfgHeads ?? baseHeads)));
    const linKeyHeads = isGlm5Next ? glmLinHeads : (cfg.linear_num_key_heads != null ? optInt(cfg, 'linear_num_key_heads', 1, 65536, baseHeads) : (cfg.num_k_heads != null ? optInt(cfg, 'num_k_heads', 1, 65536, baseHeads) : (linCfgHeads ?? baseHeads)));
    const nH = hasFullLayer ? baseHeads : linValHeads;
    const kvLoraExplicit = optInt(cfg, 'kv_lora_rank', 1, 65536, null);
    optInt(cfg, 'q_lora_rank', 1, 65536, null);
    const qkRopeExplicit = optInt(cfg, 'qk_rope_head_dim', 0, 8192, null);
    optInt(cfg, 'qk_nope_head_dim', 1, 8192, null);
    optInt(cfg, 'v_head_dim', 1, 8192, null);
    optInt(cfg, 'index_topk', isGlm5Next ? 0 : 1, 1048576, null);
    optInt(cfg, 'index_head_dim', 1, 8192, null);
    optInt(cfg, 'index_n_heads', 1, 4096, null);
    optInt(cfg, 'index_num_heads', 1, 4096, null);
    optInt(cfg, 'index_kpool', 1, 1024, null);
    const mla = (hasFullLayer && (kvLoraExplicit !== null || ['deepseek_v2', 'deepseek_v3', 'deepseek_v32', 'deepseek_v4', 'deepseek_v41', 'deepseek_v41_text', 'glm4_moe_lite', 'glm5', 'glm5_next', 'glm5_next_text'].includes(mType))) ? 1 : 0;
    const csa2 = (hasFullLayer && (isGlm5Next ? (cfg.index_topk !== undefined && cfg.index_topk !== null) : (isTruthyHfFlag(cfg.index_topk) || isTruthyHfFlag(cfg.dsa) || isTruthyHfFlag(cfg.csa2) || isTruthyHfFlag(cfg.use_csa2) || isTruthyHfFlag(cfg.cross_stage_attention) || isTruthyHfFlag(cfg.uses_sfa_sparse) || ['deepseek_v4', 'deepseek_v41', 'deepseek_v41_text', 'glm5'].includes(mType) || mType.includes('csa2')))) ? 1 : 0;
    const rawKvHeads = optInt(cfg, 'num_key_value_heads', 1, 512, nH);
    if (hasFullLayer && !mla && nH % rawKvHeads !== 0) throw new Error('num_key_value_heads');
    const nKv = !hasFullLayer ? linKeyHeads : (mla ? 1 : rawKvHeads);
    const rawExp = isGlm5Next ? (cfg.n_routed_experts === undefined ? 288 : (cfg.n_routed_experts === null ? 0 : optInt(cfg, 'n_routed_experts', 0, 4096, 0))) : (cfg.n_routed_experts != null ? optInt(cfg, 'n_routed_experts', 0, 4096, 0) : (cfg.num_experts != null ? optInt(cfg, 'num_experts', 0, 4096, 0) : optInt(cfg, 'num_local_experts', 0, 4096, 0)));
    if (['qwen3_moe', 'qwen2_moe', 'mixtral'].includes(mType) && rawExp < 1) throw new Error('num_experts');
    const rawMlpTypes = Array.isArray(cfg.mlp_layer_types) ? cfg.mlp_layer_types : null;
    const fDenseRaw = optInt(cfg, 'first_k_dense_replace', 0, 512, 0);
    const mlpOnlyArr = !isGlm5Next ? optIntArr(cfg, 'mlp_only_layers', 0, L - 1, false) : null;
    const mlpOnlySet = new Set(mlpOnlyArr || []);
    const moeFreqArr = !isGlm5Next && Array.isArray(cfg.moe_layer_freq) ? optIntArr(cfg, 'moe_layer_freq', 0, 1, false) : null;
    const hasMoeFreq = !isGlm5Next && !moeFreqArr && cfg.moe_layer_freq !== undefined && cfg.moe_layer_freq !== null && cfg.decoder_sparse_step === undefined;
    const sparseStep = isGlm5Next || moeFreqArr ? 1 : (cfg.decoder_sparse_step != null ? optInt(cfg, 'decoder_sparse_step', 1, 512, 1) : optInt(cfg, 'moe_layer_freq', 1, 512, 1));
    const rawMoeMask = rawExp > 0 ? Array.from({ length: L }, (_, idx) => {
      if (isGlm5Next) {
        if (rawMlpTypes !== null) {
          const mt = idx < rawMlpTypes.length ? rawMlpTypes[idx] : (rawMlpTypes.length > 0 ? rawMlpTypes[rawMlpTypes.length - 1] : 'sparse');
          return mt === 'sparse' ? 1 : 0;
        }
        return cfg.first_k_dense_replace === null ? 1 : (idx >= fDenseRaw ? 1 : 0);
      }
      if (moeFreqArr !== null) {
        if (mlpOnlySet.has(idx)) return 0;
        return idx < moeFreqArr.length ? (moeFreqArr[idx] ? 1 : 0) : (moeFreqArr.length > 0 && moeFreqArr[moeFreqArr.length - 1] ? 1 : 0);
      }
      if (rawMlpTypes !== null) {
        const mt = String(idx < rawMlpTypes.length ? rawMlpTypes[idx] : (rawMlpTypes.length > 0 ? rawMlpTypes[rawMlpTypes.length - 1] : 'sparse')).trim().toLowerCase();
        return (!mlpOnlySet.has(idx) && (mt === 'sparse' || mt === 'moe')) ? 1 : 0;
      }
      if (idx < fDenseRaw || mlpOnlySet.has(idx)) return 0;
      return sparseStep > 1 ? ((hasMoeFreq ? idx : idx + 1) % sparseStep === 0 ? 1 : 0) : 1;
    }) : null;
    const anySparseLayer = Boolean(rawMoeMask && rawMoeMask.some(Boolean));
    const moe = rawExp > 0 && anySparseLayer ? 1 : 0;
    const nExp = moe ? rawExp : 0;
    const moeMask = moe ? rawMoeMask : null;
    const firstMoeIdx = moeMask ? moeMask.indexOf(1) : -1;
    const fDense = moe && firstMoeIdx >= 0 ? firstMoeIdx : L;
    const topK = moe ? (isGlm5Next ? (cfg.num_experts_per_tok != null ? Math.min(nExp, optInt(cfg, 'num_experts_per_tok', 1, 4096, 7)) : (cfg.num_experts_per_token != null ? Math.min(nExp, optInt(cfg, 'num_experts_per_token', 1, 4096, 7)) : Math.min(7, nExp))) : (cfg.num_experts_per_tok != null ? optInt(cfg, 'num_experts_per_tok', 1, nExp, 1) : optInt(cfg, 'num_selected_experts', 1, nExp, Math.min(8, nExp)))) : 0;
    const shInter = optInt(cfg, 'shared_expert_intermediate_size', 0, 262144, 0);
    const nShared = !isGlm5Next && cfg.num_shared_experts != null ? optInt(cfg, 'num_shared_experts', 0, 1024, 0) : (cfg.n_shared_experts != null ? optInt(cfg, 'n_shared_experts', 0, 1024, 0) : (isGlm5Next && cfg.n_shared_experts === undefined ? 1 : (shInter > 0 ? 1 : 0)));
    const kvLora = kvLoraExplicit ?? (isGlm5Next ? 512 : (baseSpec.kvLora ?? 512));
    const qkRope = qkRopeExplicit ?? (isGlm5Next ? 0 : (baseSpec.qkRope ?? 64));
    const kvSrcArr = optIntArr(cfg, 'kv_source_layer_ids', 0, L - 1, true);
    const kvSrc = kvSrcArr ? new Set(kvSrcArr).size : ((mType === 'deepseek_v41' || mType === 'deepseek_v41_text') && L === 40 ? 4 : 0);
    const kvDim = kvSrc > 0 ? ((headDimExplicit !== null && headDimExplicit > 0) ? headDimExplicit : kvLora) : kvLora;
    const engram = (isTruthyHfFlag(cfg.use_engram) || isTruthyHfFlag(cfg.engram) || isTruthyHfFlag(cfg.engram_layers) || isTruthyHfFlag(cfg.engram_layer_ids) || isTruthyHfFlag(cfg.engram_config) || isTruthyHfFlag(cfg.engram_vocab_size) || mType.includes('engram')) ? 1 : 0;
    if (engram) {
      const ec = (cfg.engram_config && typeof cfg.engram_config === 'object' && !Array.isArray(cfg.engram_config)) ? cfg.engram_config : ((cfg.engram && typeof cfg.engram === 'object' && !Array.isArray(cfg.engram)) ? cfg.engram : {});
      const rawEngramLayers = cfg.engram_layers ?? cfg.engram_layer_ids ?? ec.engram_layers ?? ec.layer_ids;
      if (Array.isArray(rawEngramLayers)) {
        optIntArr({ engram_layers: rawEngramLayers }, 'engram_layers', 0, L - 1, true);
      } else if (rawEngramLayers !== undefined && rawEngramLayers !== null) {
        optInt({ engram_layers: rawEngramLayers }, 'engram_layers', 1, L, 1);
      }
      if (cfg.engram_vocab_size !== undefined && cfg.engram_vocab_size !== null) optInt(cfg, 'engram_vocab_size', 1, 100000000, null);
      else optInt(ec, 'vocab_size', 1, 100000000, null);
      if (cfg.engram_hidden_size !== undefined && cfg.engram_hidden_size !== null) optInt(cfg, 'engram_hidden_size', 1, 65536, null);
      else optInt(ec, 'hidden_size', 1, 65536, null);
    }
    const tie = (cfg.tie_word_embeddings != null ? optBool(cfg, 'tie_word_embeddings', false) : optBool(root, 'tie_word_embeddings', false)) ? 1 : 0;
    return { ...baseSpec, L, nH, nKv, moe, fDense, moeMask, linearMask, nExp, topK, nShared, mla, kvLora, qkRope, kvSrc, kvDim, csa2, kda, engram, tie, tpl: 0 };
  } catch {
    return baseSpec;
  }
}

export function computeDeployRankShard(plan, rankIdx, activeNodeIdx, customModelRaw = null) {
  const baseSpec =
    (plan.presetId && DEPLOY_MODEL_SPECS[plan.presetId]) ||
    DEPLOY_MODEL_SPECS[plan.modelKey] ||
    DEPLOY_MODEL_SPECS['qwen3-8b'];
  const spec = resolveCustomSpecOverride(baseSpec, customModelRaw);
  const r = Math.max(0, Math.min(plan.totalRanks - 1, Math.trunc(rankIdx)));
  const { tp, pp, dp, pcp, dcp, ep } = plan;
  const isMultiNode = plan.totalRanks > plan.ranksPerNode;
  const nodeIdx = Math.floor(r / plan.ranksPerNode);
  const isLocal = activeNodeIdx !== undefined ? nodeIdx === activeNodeIdx : nodeIdx === 0;
  const localR = r % plan.ranksPerNode;
  const nodeStart = nodeIdx * plan.ranksPerNode;
  const nodeLocalRanks = Math.max(1, Math.min(plan.totalRanks - nodeStart, plan.ranksPerNode));
  const localActiveRanks = Math.min(plan.totalRanks, plan.ranksPerNode);
  const hasVd = Array.isArray(plan.visibleDevices) && plan.visibleDevices.length >= localActiveRanks;
  const physUnit = (hasVd && localR < plan.visibleDevices.length) ? plan.visibleDevices[localR] : localR;
  const slotIdx = Math.floor(physUnit / plan.diesPerSlot);
  const dieIdx = physUnit % plan.diesPerSlot;
  const slotCode = `${plan.partPrefix}${slotIdx}`;
  const nodeLabel = isMultiNode ? `节点 #${nodeIdx} · ` : '';
  const budget = `设备预算 ${plan.cardGiB} GiB`;
  const slotLabel = plan.diesPerSlot === 2
    ? (plan.partPrefix === 'card'
      ? `${nodeLabel}PCIe 标卡 ${slotCode} · Chip ${dieIdx}（第 ${slotIdx + 1} 张 · ${budget}）`
      : `${nodeLabel}双芯模组 ${slotCode} · Die ${dieIdx}（ACU${slotIdx + 1} · ${budget}）`)
    : `${nodeLabel}物理模组 ${slotCode}（第 ${slotIdx + 1} 个 · ${budget}）`;
  const multiNodeNote = isMultiNode
    ? (activeNodeIdx !== undefined
      ? `跨 ${plan.nodeCount} 台整机共 ${plan.totalRanks} Ranks；3D 舞台当前渲染节点 #${nodeIdx}（R${nodeStart}–R${nodeStart + nodeLocalRanks - 1}）`
      : (isLocal
        ? `跨 ${plan.nodeCount} 台整机共 ${plan.totalRanks} Ranks；当前选中本机（节点 #0）槽位`
        : `跨 ${plan.nodeCount} 台整机共 ${plan.totalRanks} Ranks；Rank ${r} 位于远端节点 #${nodeIdx}（3D 舞台仅渲染第 0 台整机）`))
    : null;
  const inner = tp * pcp;
  const repStride = inner * pp;
  const dpRep = Math.floor(r / repStride);
  const ppStage = Math.floor((r % repStride) / inner);
  const tpRank = r % tp;
  const pcpRank = Math.floor((r % inner) / tp);
  const epWorld = spec.moe && ep ? tp * dp * pcp : 1;
  const epRank = dpRep * inner + pcpRank * tp + tpRank;
  const gParts = [`DP 副本 #${dpRep}`, `PP 段 #${ppStage}`, `TP 秩 #${tpRank}`];
  if (pcp > 1) gParts.push(`PCP 秩 #${pcpRank}`);
  if (dcp > 1) gParts.push(`DCP=${dcp}`);
  const effStages = Math.min(Math.max(1, pp), spec.L);
  const baseL = Math.floor(spec.L / effStages);
  const remL = spec.L % effStages;
  const partsL = Array.from({ length: effStages }, () => baseL);
  for (let i = 2; i < remL + 2; i++) partsL[effStages - i] += 1;
  let lStart = spec.L;
  let lCount = 0;
  if (ppStage < effStages) {
    lStart = 0;
    for (let s = 0; s < ppStage; s++) lStart += partsL[s];
    lCount = partsL[ppStage];
  }
  const lEnd = lStart + lCount - 1;
  const tplNote = spec.tpl ? `（按 ${spec.L} 层代表结构示意）` : '';
  const endp = pp <= 1 ? (spec.tie ? ' + 共享词表/LM Head' : ' + embed_tokens + lm_head') : (ppStage === 0 ? ' + 输入词表 embed_tokens' : (ppStage === effStages - 1 ? ' + final_norm / lm_head' : ''));
  const remTxt = pp > 1 && remL > 0 ? `；余 ${remL} 层自倒数第 2 段往前分配` : '';
  const ppText = lCount > 0 ? `第 ${lStart}–${lEnd} 层（共 ${lCount}/${spec.L} 层${endp}${remTxt}）${tplNote}` : `空流水段（PP=${pp} 超过模型总层数 ${spec.L}）`;
  const qPer = Math.max(1, Math.ceil(spec.nH / tp));
  const q0 = Math.min(spec.nH - 1, tpRank * qPer);
  const q1 = Math.min(spec.nH - 1, q0 + qPer - 1);
  const tpText = tp === 1
    ? `TP=1 整份常驻（QKV / GateUp / O / Down 矩阵不切分，Q 头 H0–H${spec.nH - 1}）`
    : `QKV / GateUp 按列切 1/${tp}（分片 #${tpRank}/${tp}，Q 头 H${q0}–H${q1}）；O / Down 按行切 1/${tp}`;
  const dcpTxt = dcp > 1 ? `；DCP=${dcp} 按历史序列位置切 1/${dcp}` : '';
  let kdaInStage = 0;
  let fullInStage = Math.max(0, lCount);
  if (lCount > 0 && spec.kda) {
    kdaInStage = 0;
    const hasMask = Array.isArray(spec.linearMask) && spec.linearMask.length === spec.L;
    for (let l = lStart; l <= lEnd; l++) {
      const isLin = hasMask ? Boolean(spec.linearMask[l]) : (l + 1) % 4 !== 0;
      if (isLin) kdaInStage++;
    }
    fullInStage = lCount - kdaInStage;
  }
  let kvText = '';
  let kvWarnBadge = null;
  if (lCount === 0) {
    kvText = '空流水段：本卡无层驻留（不承载 KV 缓存或线性状态）';
  } else if (spec.kda && fullInStage === 0) {
    kvText = tp === 1
      ? `本流水段（第 ${lStart}–${lEnd} 层）全为 KDA 线性层（${kdaInStage} 层）：无全注意力 KV Cache；KDA 固定状态整份常驻`
      : `本流水段（第 ${lStart}–${lEnd} 层）全为 KDA 线性层（${kdaInStage} 层）：无全注意力 KV Cache；KDA 递归/卷积状态按 1/${tp} 切头`;
  } else {
    const kdaSuffix = kdaInStage > 0
      ? (spec.mla
        ? `；本段另含 ${kdaInStage} 层 KDA 线性层，${tp === 1 ? '固定状态整份常驻' : `递归/卷积状态按 1/${tp} 切头`}（其余 ${fullInStage} 层为 MLA）`
        : `；KDA 线性层${tp === 1 ? '固定状态整份常驻' : `递归/卷积状态按 1/${tp} 切头`}（本段 ${kdaInStage} 层 KDA + ${fullInStage} 层 GQA）`)
      : '';
    if (spec.mla) {
      kvWarnBadge = 'MLA 潜向量全卡驻留';
      const kvLora = spec.kvLora ?? 512;
      const qkRope = spec.qkRope ?? 64;
      const cedDim = spec.kvDim ?? kvLora;
      const latentVec = spec.kvSrc > 0 ? `${cedDim} 维（含 ${qkRope} 维 RoPE）` : (qkRope > 0 ? `c_KV(${kvLora}) + k_R(${qkRope})` : `c_KV(${kvLora})`);
      const csa2Note = spec.kvSrc > 0 ? `（CED ${spec.kvSrc} 源跨层共享长历史 KV + SWA 滑窗，含稀疏索引缓存全卡驻留）` : (spec.csa2 ? '（含 Lightning Indexer 索引缓存全卡驻留）' : '');
      kvText = `MLA 潜向量全卡驻留：单头低秩潜向量 ${latentVec} 在 TP 各卡完整驻留，不随 TP 切头${csa2Note}${kdaSuffix}${dcpTxt}`;
    } else if (tp > spec.nKv) {
      const rep = Math.max(1, Math.floor(tp / spec.nKv));
      const kvIdx = Math.min(spec.nKv - 1, Math.floor(tpRank / rep));
      kvWarnBadge = `KV 头复制 (TP=${tp} > KV=${spec.nKv})`;
      kvText = `KV 头复制 (TP > numKvHeads)：总 KV 头仅 ${spec.nKv} 个 < TP=${tp}，本卡驻留 KV${kvIdx} 完整副本（每 ${rep} 张 TP 卡共享同一 KV 头，不额外省单卡 KV 显存）${kdaSuffix}${dcpTxt}`;
    } else if (tp === 1) {
      kvText = `完整持有全部 ${spec.nKv} 个 KV 头（KV0–KV${spec.nKv - 1}）${kdaSuffix}${dcpTxt}`;
    } else {
      const kvPer = Math.max(1, Math.ceil(spec.nKv / tp));
      const k0 = Math.min(spec.nKv - 1, tpRank * kvPer);
      const k1 = Math.min(spec.nKv - 1, k0 + kvPer - 1);
      kvText = `持有 ${kvPer}/${spec.nKv} 个 KV 头（${k0 === k1 ? `KV${k0}` : `KV${k0}–KV${k1}`}）${kdaSuffix}${dcpTxt}`;
    }
  }
  let mInStage = 0;
  let dInStage = 0;
  if (lCount > 0 && spec.moe) {
    if (Array.isArray(spec.moeMask) && spec.moeMask.length === spec.L) {
      for (let l = lStart; l <= lEnd; l++) if (spec.moeMask[l]) mInStage++;
      dInStage = lCount - mInStage;
    } else {
      dInStage = Math.max(0, Math.min(lEnd + 1, spec.fDense) - lStart);
      mInStage = Math.max(0, lCount - dInStage);
    }
  } else {
    dInStage = Math.max(0, lCount);
  }
  let moeText = '';
  const sharedDpEffective = Boolean(plan.enableSharedExpertDp && ep && tp > 1);
  const redExp = Math.max(0, Math.trunc(plan.numRedundantExperts || 0));
  if (!spec.moe) {
    moeText = tp === 1
      ? `稠密 FFN（无路由专家）：Gate / Up / Down 整份驻留${spec.engram ? '；Engram 条件记忆表默认卸载至主机内存' : ''}`
      : `稠密 FFN（无路由专家）：Gate / Up 按列切 1/${tp}，Down 按行切 1/${tp}${spec.engram ? '；Engram 条件记忆表默认卸载至主机内存' : ''}`;
  } else if (lCount === 0) {
    moeText = '空流水段：本卡无层驻留（不承载路由专家或共享专家）';
  } else if (mInStage === 0) {
    const denseSlice = tp === 1 ? 'Gate / Up / Down 整份驻留' : `Gate / Up 按列切 1/${tp}，Down 按行切 1/${tp}`;
    moeText = `本流水段（第 ${lStart}–${lEnd} 层）全为稠密 FFN 层：本卡不驻留 MoE 路由专家或共享专家（${denseSlice}）`;
  } else {
    const dHint = dInStage > 0 ? `（本段含 ${dInStage} 层稠密 + ${mInStage} 层 MoE）` : '';
    const shTxt = spec.nShared > 0
      ? (sharedDpEffective
        ? `；${spec.nShared} 个共享专家开启 enable_shared_expert_dp，按 DP 各卡完整复制（不按 TP 切分，免共享分支跨 TP 规约）`
        : `；${spec.nShared} 个共享专家各卡常驻、内部矩阵按 1/${tp} 切分`)
      : '；无独立共享专家，Router 门控各卡完整常驻';
    if (ep) {
      const cap = Math.ceil(spec.nExp / epWorld);
      const baseE = Math.floor(spec.nExp / epWorld);
      const remE = spec.nExp % epWorld;
      const cnt = epRank < remE ? baseE + 1 : baseE;
      const e0 = epRank < remE ? epRank * (baseE + 1) : remE * (baseE + 1) + (epRank - remE) * baseE;
      const e1 = e0 + cnt - 1;
      const eRange = cnt > 0 ? (e0 === e1 ? `E${e0}` : `E${e0}–E${e1}`) : '无分配槽';
      const capTxt = cnt !== cap ? `本卡 ${cnt} 个、容量上限 ${cap} 个/卡` : `容量 ${cap} 个/卡`;
      const eplbRedundantNote = redExp > 0
        ? `；EPLB 另增 ${redExp} 个冗余副本（总物理槽 ${Math.ceil((spec.nExp + redExp) / epWorld)} 个/卡）`
        : '';
      moeText = `EP 开启（EP 域=${epWorld}）：本卡承载 ${eRange}（${capTxt}，共 ${spec.nExp} 专家每词激活 Top-${spec.topK}）${eplbRedundantNote}${shTxt}${dHint}`;
    } else {
      moeText = `EP 关闭：全部 ${spec.nExp} 个路由专家均驻留本卡，专家内部 GateUp/Down 按 1/${tp * dp * pcp} 张量切分${shTxt}${dHint}`;
    }
  }
  const comm = [];
  if (tp > 1) comm.push(`TP 组内 All-Reduce（${tp} 卡同组归约）`);
  if (pcp > 1) comm.push(`PCP 上下文并行（Query 序列按 1/${pcp} 切分，${pcp} 卡跨组聚合 KV 上下文注意力）`);
  if (dcp > 1 && pcp <= 1) comm.push(`DCP 解码上下文并行（KV 历史按 1/${dcp} 切分并跨卡归约注意力）`);
  if (spec.moe && ep && epWorld > 1 && mInStage > 0) comm.push(`EP 组内 All-to-All 或 MC2（${epWorld} 卡专家分发/合并）`);
  if (pp > 1) {
    const pDir = ppStage >= effStages ? `空流水段（有效层段仅 #0–#${effStages - 1}，配置阻断态无有效层间激活接力）` : (effStages <= 1 ? '单层模型占满 PP 段 #0（其余流水段为空阻断态）' : (ppStage === 0 ? '向 PP 段 #1 点对点传激活' : (ppStage === effStages - 1 ? `接收 PP 段 #${ppStage - 1} 激活并输出 logits` : `在 PP 段 #${ppStage - 1} → #${ppStage + 1} 间 P2P 接力传激活`)));
    comm.push(`PP 段间 P2P（${pDir}）`);
  }
  if (dp > 1 && spec.moe && !ep && mInStage > 0) {
    const flatDiv = tp * dp * pcp;
    comm.push(`EP=off + DP=${dp} 跨 DP 展平 MoE（TP×DP${pcp > 1 ? '×PCP' : ''}=${flatDiv} 卡 All-Gather / Reduce-Scatter 协同算专家；注意力层各 DP 独立，空闲组须 dummy batch 同步）`);
  } else if (dp > 1 && !(spec.moe && ep && mInStage > 0)) {
    comm.push(`DP 副本 #${dpRep} 独立承载请求批次（推理期无梯度同步）`);
  }
  if (!comm.length) comm.push('单卡独立完成全部层前向，无跨卡集合通信');
  const stageBar = Array.isArray(plan.ppStageBars) && plan.ppStageBars.length
    ? (plan.ppStageBars.find((b) => b.stage === ppStage) || (ppStage >= 0 && ppStage < plan.ppStageBars.length ? plan.ppStageBars[ppStage] : null))
    : null;
  const hasRealStageBars = Boolean(stageBar);
  const stageW = stageBar ? stageBar.wGiB : plan.weightGiB;
  const stageKv = stageBar ? stageBar.kvGiB : plan.kvGiB;
  return {
    rank: r, nodeIdx, isLocal, slotIdx, dieIdx,
    slotLabel: plan.totalDeviceGiB === undefined ? slotLabel : `${slotLabel} · 单 Rank 可见 ${plan.totalDeviceGiB} GiB`,
    multiNodeNote, ppStage,
    stageBar, anatomy: stageBar?.anatomy || plan.weightAnatomy || null,
    groupBadge: gParts.join(' · '), ppText, tpText, kvText, kvWarnBadge, moeText,
    commText: comm.join(' · '),
    ppBudgetNote: pp > 1
      ? (hasRealStageBars
        ? `本 Rank 位于 PP 段 #${ppStage}，柱高按该段预算绘制（权重 ${stageW.toFixed(2)} GiB · KV ${stageKv.toFixed(2)} GiB / ${plan.totalDeviceGiB ?? plan.cardGiB} GiB）。`
        : '注：旧版 v1 链接未含分 PP 段柱高，3D 显存柱按瓶颈 PP 段的单卡峰值预算水位绘制；本卡实际驻留层段见上方「PP 流水层区间」。')
      : null,
    boundaryNote: '注：3D 连线表达逻辑并行分组与数据交接关系，不冒充交换芯片物理走线或真实包序。',
  };
}

export function computeDeployArcsForNode(plan, nodeStart, nodeEnd) {
  const tp = plan.tp ?? 1;
  const pcp = plan.pcp ?? 1;
  const pp = plan.pp ?? 1;
  const dp = plan.dp ?? 1;
  const ep = Boolean(plan.ep);
  const innerGroup = tp * pcp;
  const repStride = innerGroup * pp;
  const arcs = [];
  const inNode = (r) => r >= nodeStart && r < nodeEnd;
  if (tp > 1) {
    for (let r = nodeStart; r + 1 < nodeEnd; r++) {
      if (Math.floor(r / tp) === Math.floor((r + 1) / tp)) arcs.push({ fromRank: r, toRank: r + 1, kind: 'tp' });
    }
  }
  if (pcp > 1) {
    for (let r = nodeStart; r + tp < nodeEnd; r++) {
      if (Math.floor(r / innerGroup) === Math.floor((r + tp) / innerGroup)) arcs.push({ fromRank: r, toRank: r + tp, kind: 'pcp' });
    }
  }
  if (pp > 1) {
    for (let r = nodeStart; r < nodeEnd; r++) {
      const nxt = r + innerGroup;
      if (r % innerGroup === 0 && inNode(nxt) && Math.floor(r / repStride) === Math.floor(nxt / repStride)) {
        arcs.push({ fromRank: r, toRank: nxt, kind: 'pp' });
      }
    }
  }
  if (dp > 1) {
    const dpKind = ep ? 'ep' : 'dp';
    for (let r = nodeStart; r < nodeEnd; r++) {
      const nxt = r + repStride;
      if (r % repStride === 0 && inNode(nxt)) arcs.push({ fromRank: r, toRank: nxt, kind: dpKind });
    }
  }
  return arcs;
}

export function computeDeployArcs(plan) {
  return computeDeployArcsForNode(plan, 0, plan.localRanks ?? plan.localActiveRanks ?? 0);
}

export function computeRearCrossNodeExits(plan, nodeIdx, session, customModelRaw = null) {
  const exits = [];
  const baseSpec =
    (plan.presetId && DEPLOY_MODEL_SPECS[plan.presetId]) ||
    DEPLOY_MODEL_SPECS[plan.modelKey] ||
    DEPLOY_MODEL_SPECS['qwen3-8b'];
  const spec = resolveCustomSpecOverride(baseSpec, customModelRaw);
  const rpn = Math.max(1, plan.ranksPerNode);
  const nStart = nodeIdx * rpn;
  const nEnd = Math.min(plan.totalRanks, nStart + rpn);
  const tp = plan.tp ?? 1;
  const pcp = plan.pcp ?? 1;
  const pp = plan.pp ?? 1;
  const dp = plan.dp ?? 1;
  const ep = Boolean(plan.ep);
  const inner = tp * pcp;
  const repStride = inner * pp;
  const ppOutTargets = new Set();
  const ppInSources = new Set();
  let hasOffNodeTp = false;
  let hasOffNodeEp = false;
  let hasOffNodeDp = false;
  for (let r = nStart; r < nEnd; r++) {
    if (tp > 1) {
      const tpBase = Math.floor(r / tp) * tp;
      const tpEnd = Math.min(plan.totalRanks, tpBase + tp);
      if (tpBase < nStart || tpEnd > nEnd) hasOffNodeTp = true;
    }
    if (pcp > 1) {
      const igBase = Math.floor(r / inner) * inner;
      const igEnd = Math.min(plan.totalRanks, igBase + inner);
      if (igBase < nStart || igEnd > nEnd) hasOffNodeTp = true;
    }
    if (pp > 1) {
      const dpRep = Math.floor(r / repStride);
      const ppSt = Math.floor((r % repStride) / inner);
      const nxt = r + inner;
      const prv = r - inner;
      if (nxt < plan.totalRanks && Math.floor(nxt / repStride) === dpRep && Math.floor(nxt / rpn) !== nodeIdx) {
        ppOutTargets.add(`Node #${Math.floor(nxt / rpn)} (PP#${ppSt + 1})`);
      }
      if (prv >= 0 && Math.floor(prv / repStride) === dpRep && Math.floor(prv / rpn) !== nodeIdx) {
        ppInSources.add(`Node #${Math.floor(prv / rpn)} (PP#${ppSt - 1})`);
      }
    }
    if (dp > 1) {
      const peerUp = r + repStride;
      const peerDn = r - repStride;
      if ((peerUp < plan.totalRanks && Math.floor(peerUp / rpn) !== nodeIdx) || (peerDn >= 0 && Math.floor(peerDn / rpn) !== nodeIdx)) {
        if (ep) hasOffNodeEp = true;
        else hasOffNodeDp = true;
      }
    }
  }
  if (ppInSources.size) exits.push({ kind: 'pp', dir: 'in', label: `← RoCE 自 ${[...ppInSources][0]}` });
  if (ppOutTargets.size) exits.push({ kind: 'pp', dir: 'out', label: `→ RoCE 至 ${[...ppOutTargets][0]}` });
  if (hasOffNodeTp) exits.push({ kind: 'tp', dir: 'bi', label: `⇄ RoCE 跨机 TP/PCP 域` });
  if (hasOffNodeEp) exits.push({ kind: 'ep', dir: 'bi', label: `⇄ RoCE 跨机 EP (${tp * dp * pcp} 卡)` });
  if (hasOffNodeDp) {
    exits.push(spec.moe
      ? { kind: 'ep', dir: 'bi', label: `⇄ RoCE 跨机 MoE DP 展平通信 (${tp * dp * pcp} 卡)` }
      : { kind: 'dp', dir: 'bi', label: `⇄ RoCE 跨机 DP (${dp} 副本)` });
  }
  if (session?.mode === 'pd') {
    const conn = session.connector || 'MooncakeConnectorV1';
    const isPush = conn === 'MooncakeLayerwiseConnector';
    const blocked = Boolean(session.pdCrossBlocked);
    if (plan.role === 'prefill') {
      exits.push({
        kind: blocked ? 'oom' : 'pd',
        dir: 'out',
        label: blocked ? `⛔ ${conn} 跨池阻断` : (isPush ? `→ ${conn} 推送 KV 至 D 池` : `→ ${conn} 供 D 池拉取 KV`),
      });
    } else if (plan.role === 'decode') {
      exits.push({
        kind: blocked ? 'oom' : 'pd',
        dir: 'in',
        label: blocked ? `⛔ ${conn} 跨池阻断` : (isPush ? `← ${conn} 接收 P 池逐层 KV` : `← ${conn} 自 P 池 RDMA 拉取 KV`),
      });
    }
  }
  return exits.slice(0, 4);
}

export const DEPLOY_OOM_LABELS = {
  fits: '装得下',
  tight_budget_oom_risk: '预算紧绷风险',
  insufficient_for_single_max_len_seq: '不足单条满长序列 KV',
  weights_exceed_budget: '权重超出可用预算',
  weights_plus_activation_exceed_budget: '权重+激活超出预算',
  non_kv_exceeds_budget: '非 KV 固定项超预算',
  headroom_overflow: '录图穿透 1−u 裕度',
  headroom_risk: '录图逼近 1−u 余量风险',
};

const DEPLOY_ALLOWED_PRECISIONS = new Set(['bf16', 'fp16', 'w8a8', 'w8a8_dynamic', 'w4a8', 'fp8_block', 'hif8', 'mxfp8', 'mxfp4', 'w8a8sc_310p']);
const DEPLOY_ALLOWED_KV_DTYPES = new Set(['auto', 'int8', 'hif8', 'mxfp8', 'mxfp4']);
const DEPLOY_ALLOWED_CUDAGRAPH = new Set(['NONE', 'PIECEWISE', 'FULL_DECODE_ONLY', 'FULL', 'FULL_AND_PIECEWISE']);
const DEPLOY_WIRE_TO_CONNECTOR = {
  mc1: 'MooncakeConnectorV1',
  mcl: 'MooncakeLayerwiseConnector',
  nx: 'NixlConnector',
  MooncakeConnectorV1: 'MooncakeConnectorV1',
  MooncakeLayerwiseConnector: 'MooncakeLayerwiseConnector',
  NixlConnector: 'NixlConnector',
};

function parseWeightAnatomyWire(raw) {
  const okG = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 4096;
  if (Array.isArray(raw) && raw.length === 10 && raw.every(okG)) {
    return {
      attn: Number(raw[0].toFixed(3)),
      dense: Number(raw[1].toFixed(3)),
      routed: Number(raw[2].toFixed(3)),
      eplb: Number(raw[3].toFixed(3)),
      shared: Number(raw[4].toFixed(3)),
      embed: Number(raw[5].toFixed(3)),
      norm: Number(raw[6].toFixed(3)),
      scale: Number(raw[7].toFixed(3)),
      nz: Number(raw[8].toFixed(3)),
      engram: Number(raw[9].toFixed(3)),
    };
  }
  return null;
}

function parsePoolSlice(o, modelKey, modelName, role, presetId = null) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const cardId = o.c;
  const card = DEPLOY_CARDS[cardId];
  const oom = o.oom;
  if (!card || typeof oom !== 'string' || !Object.hasOwn(DEPLOY_OOM_LABELS, oom)) return null;
  const okInt = (n, lo, hi) => typeof n === 'number' && Number.isSafeInteger(n) && n >= lo && n <= hi;
  const okBoolFlag = (v) => v === 0 || v === 1 || typeof v === 'boolean';
  const okP = (n) => okInt(n, 1, 64);
  const okG = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 4096;
  const weightPrecision = o.wp === undefined ? undefined : (typeof o.wp === 'string' && DEPLOY_ALLOWED_PRECISIONS.has(o.wp) ? o.wp : null);
  if (weightPrecision === null) return null;
  const tp = o.tp;
  const pp = o.pp;
  const dp = o.dp;
  const pcp = o.pcp === undefined ? 1 : o.pcp;
  const dcp = o.dcp === undefined ? 1 : o.dcp;
  if (!okP(tp) || !okP(pp) || !okP(dp) || !okP(pcp) || !okP(dcp)) return null;
  if (!okBoolFlag(o.ep)) return null;
  const totalRanks = o.r;
  if (!okInt(totalRanks, 1, 4096) || totalRanks !== tp * pp * dp * pcp) return null;
  const cg = o.cg;
  const okCg = cg === card.gib || (cardId === '950dt-128g' && cg === 128);
  if (!okCg || typeof o.u !== 'number' || !Number.isFinite(o.u) || o.u < 0.1 || o.u > 0.99) return null;
  if (!okG(o.w) || !okG(o.kv) || !okG(o.rt)) return null;
  if (o.vg !== undefined && (!okG(o.vg) || o.vg < 1 / 2 ** 30 || o.vg > cg)) return null;
  if (o.pk !== undefined && (!okG(o.pk) || o.pk > o.rt)) return null;
  if (o.ho !== undefined && !okBoolFlag(o.ho)) return null;
  if (o.hr !== undefined && !okBoolFlag(o.hr)) return null;
  if (o.qb !== undefined && !okBoolFlag(o.qb)) return null;
  let effRanksPerNode = card.ranks;
  if (o.dl !== undefined) {
    if (!okInt(o.dl, 1, dp) || dp % o.dl !== 0 || o.dl * tp * pp * pcp > card.ranks) return null;
    effRanksPerNode = o.dl * tp * pp * pcp;
  }
  if (o.sd !== undefined && !okBoolFlag(o.sd)) return null;
  if (o.eb !== undefined && !okBoolFlag(o.eb)) return null;
  if (o.re !== undefined && !okInt(o.re, 0, 4096)) return null;
  const ic = o.ic ?? 1;
  if (!okInt(ic, 1, 256)) return null;
  const localRanks = Math.min(totalRanks, effRanksPerNode);
  let visibleDevices = null;
  if (o.vd !== undefined) {
    if (!Array.isArray(o.vd) || o.vd.length === 0 || o.vd.length > card.ranks) return null;
    const seenVd = new Set();
    const vds = [];
    for (const v of o.vd) {
      if (!okInt(v, 0, card.ranks - 1) || seenVd.has(v)) return null;
      seenVd.add(v);
      vds.push(v);
    }
    visibleDevices = vds;
  }
  const activeSlotsSet = new Set();
  if (visibleDevices && visibleDevices.length >= localRanks) {
    for (let r = 0; r < localRanks; r++) activeSlotsSet.add(Math.floor(visibleDevices[r] / card.dies));
  }
  let ppStageBars = null;
  if (o.sb !== undefined) {
    if (!Array.isArray(o.sb) || o.sb.length === 0 || o.sb.length > 64) return null;
    const bars = [];
    for (const b of o.sb) {
      if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
      if (!okInt(b.s, 0, 63) || !okG(b.w) || !okG(b.kv)) return null;
      if (b.rt !== undefined && (!okG(b.rt) || b.rt < (o.pk ?? 0))) return null;
      if (b.oom !== undefined && (typeof b.oom !== 'string' || !Object.hasOwn(DEPLOY_OOM_LABELS, b.oom))) return null;
      let anatomy = null;
      if (b.an !== undefined) {
        anatomy = parseWeightAnatomyWire(b.an);
        if (!anatomy) return null;
      }
      bars.push({
        stage: b.s,
        wGiB: Number(b.w.toFixed(3)),
        kvGiB: Number(b.kv.toFixed(3)),
        rtGiB: b.rt,
        oomStatus: b.oom,
        anatomy,
      });
    }
    ppStageBars = bars;
  }
  return {
    role,
    modelKey, modelName, cardId, targetModel: card.model,
    ...(presetId ? { presetId } : {}),
    ...(weightPrecision !== undefined ? { weightPrecision } : {}),
    physicalSlots: card.slots, diesPerSlot: card.dies, ranksPerNode: effRanksPerNode,
    partPrefix: card.prefix, dieWord: card.dieWord,
    tp, pp, dp, pcp, dcp, ep: Boolean(o.ep),
    enableSharedExpertDp: Boolean(o.sd),
    enableEplb: Boolean(o.eb),
    numRedundantExperts: o.re ?? 0,
    totalRanks, localRanks, nodeCount: Math.max(1, Math.ceil(totalRanks / effRanksPerNode)),
    instanceCount: ic,
    activePhysicalSlots: activeSlotsSet.size > 0 ? activeSlotsSet.size : Math.ceil(localRanks / card.dies),
    visibleDevices,
    cardGiB: cg, totalDeviceGiB: o.vg, postKvGiB: o.pk, u: Number(o.u.toFixed(4)),
    weightGiB: Number(o.w.toFixed(3)), kvGiB: Number(o.kv.toFixed(3)), runtimeGiB: Number(o.rt.toFixed(3)),
    ppStageBars, weightAnatomy: ppStageBars?.[0]?.anatomy ?? null,
    oomStatus: oom,
    headroomOverflow: o.ho !== undefined ? Boolean(o.ho) : false,
    headroomRisk: o.hr !== undefined ? Boolean(o.hr) : oom === 'headroom_risk',
    q1Blocked: o.qb !== undefined ? Boolean(o.qb) : false,
  };
}

const WIRE_ASCEND_VERSIONS = new Set(['v0.30.0', 'v0.32.0rc', 'v0.34.0', 'main']);
const LEGACY_WIRE_VERSION_REDIRECT = Object.freeze({ 'v0.30.0': 'v0.34.0', 'v0.32.0rc': 'v0.34.0' });

/**
 * Normalize compact hardware overlay `vr` field (mirrors `src/sim/rules/versionNormalization.ts`).
 * Accepts all 4 wire versions (including legacy `v0.30.0` / `v0.32.0rc`) and exposes provenance.
 */
export function normalizeDeployWireVersion(raw, activeWindow = ['v0.34.0', 'main']) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!WIRE_ASCEND_VERSIONS.has(trimmed)) return null;
  if (activeWindow.includes(trimmed)) {
    return {
      requestedVersion: trimmed,
      effectiveVersion: trimmed,
      versionSource: 'hardware-overlay',
      wasLegacyRedirect: false,
    };
  }
  const redirected = LEGACY_WIRE_VERSION_REDIRECT[trimmed];
  if (!redirected) return null;
  return {
    requestedVersion: trimmed,
    effectiveVersion: redirected,
    versionSource: 'legacy-redirect',
    wasLegacyRedirect: true,
  };
}

export function parseDeployParam(raw, opts) {
  const activeWindow = Array.isArray(opts?.activeWindow) ? opts.activeWindow : undefined;
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed || trimmed.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(trimmed) || trimmed.length % 4 === 1) return null;
  try {
    const pad = (4 - (trimmed.length % 4)) % 4;
    const bin = atob(trimmed.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(pad));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const txt = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (txt.includes('\0') || !txt.trim()) return null;
    const o = JSON.parse(txt);
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    const okInt = (n, lo, hi) => typeof n === 'number' && Number.isSafeInteger(n) && n >= lo && n <= hi;
    const okBoolFlag = (v) => v === 0 || v === 1 || typeof v === 'boolean';
    if (o.v === 1) {
      const resolvedModelKey = typeof o.m === 'string' ? (LEGACY_WIRE_MODEL_MAP[o.m] || o.m) : '';
      const mName = DEPLOY_MODEL_NAMES[resolvedModelKey];
      if (!mName) return null;
      if (o.bs !== undefined && !okInt(o.bs, 16, 1024)) return null;
      if (o.sm !== undefined && o.sm !== 'static' && o.sm !== 'reconcile') return null;
      if (o.pr !== undefined && (typeof o.pr !== 'string' || !DEPLOY_ALLOWED_PRECISIONS.has(o.pr))) return null;
      if (o.kd !== undefined && (typeof o.kd !== 'string' || !DEPLOY_ALLOWED_KV_DTYPES.has(o.kd))) return null;
      if (o.nz !== undefined && o.nz !== 0 && o.nz !== 1 && o.nz !== 2) return null;
      if (o.ml !== undefined && !okInt(o.ml, 64, 1048576)) return null;
      if (o.bt !== undefined && !okInt(o.bt, 1, 1048576)) return null;
      if (o.ms !== undefined && !okInt(o.ms, 1, 65536)) return null;
      if (o.cm !== undefined && (typeof o.cm !== 'string' || !DEPLOY_ALLOWED_CUDAGRAPH.has(o.cm))) return null;
      if (o.v2 !== undefined && !okBoolFlag(o.v2)) return null;
      if (o.pf !== undefined && !okInt(o.pf, 1, 1048576)) return null;
      if (o.db !== undefined && !okInt(o.db, 1, 65536)) return null;
      if (o.dc !== undefined && !okInt(o.dc, 1, 1048576)) return null;
      const normalizedVersion = o.vr !== undefined ? normalizeDeployWireVersion(o.vr, activeWindow) : null;
      if (o.vr !== undefined && !normalizedVersion) return null;
      const pool = parsePoolSlice(o, resolvedModelKey, mName, 'single');
      if (!pool) return null;
      return {
        ...pool,
        version: 1, mode: 'single',
        ...(normalizedVersion ? { ruleVersion: normalizedVersion.effectiveVersion, versionProvenance: normalizedVersion } : {}),
        pool, prefill: null, decode: null,
        connector: null, transferDirection: null, pdCrossBlocked: false, kvHeadMergeRatio: null, singleReqTransferMiB: null,
      };
    }
    if (o.v === 2) {
      const mode = o.md === 'pd' ? 'pd' : (o.md === 's' ? 'single' : null);
      const wireRedirected = typeof o.m === 'string' && Object.prototype.hasOwnProperty.call(LEGACY_WIRE_MODEL_MAP, o.m);
      const resolvedModelKey = typeof o.m === 'string' ? (LEGACY_WIRE_MODEL_MAP[o.m] || o.m) : '';
      const baseName = DEPLOY_MODEL_NAMES[resolvedModelKey];
      if (!baseName || !mode) return null;
      const modelName = (!wireRedirected && typeof o.dn === 'string' && o.dn.trim().length > 0 && o.dn.trim().length <= 96) ? o.dn.trim() : baseName;
      const rawV2Preset = (o.cc && typeof o.cc === 'object' && !Array.isArray(o.cc) && typeof o.cc.pid === 'string')
        ? o.cc.pid.trim()
        : null;
      const presetId = rawV2Preset && Object.hasOwn(DEPLOY_MODEL_SPECS, rawV2Preset) ? rawV2Preset : null;
      const rawV2Version = (o.cc && typeof o.cc === 'object' && !Array.isArray(o.cc) && o.cc.vr !== undefined)
        ? o.cc.vr
        : o.vr;
      const normalizedV2Version = rawV2Version !== undefined ? normalizeDeployWireVersion(rawV2Version, activeWindow) : null;
      if (rawV2Version !== undefined && !normalizedV2Version) return null;
      if (mode === 'single') {
        const pool = parsePoolSlice(o.pl, resolvedModelKey, modelName, 'single', presetId);
        if (!pool) return null;
        return {
          ...pool,
          version: 2, mode: 'single',
          ...(normalizedV2Version ? { ruleVersion: normalizedV2Version.effectiveVersion, versionProvenance: normalizedV2Version } : {}),
          pool, prefill: null, decode: null,
          connector: null, transferDirection: null, pdCrossBlocked: false, kvHeadMergeRatio: null, singleReqTransferMiB: null,
        };
      }
      const prefill = parsePoolSlice(o.pf, resolvedModelKey, modelName, 'prefill', presetId);
      const decode = parsePoolSlice(o.dc, resolvedModelKey, modelName, 'decode', presetId);
      if (!prefill || !decode) return null;
      const connector = o.cn !== undefined ? DEPLOY_WIRE_TO_CONNECTOR[o.cn] : 'MooncakeConnectorV1';
      if (!connector) return null;
      if (o.xb !== undefined && !okBoolFlag(o.xb)) return null;
      const transferDirection = o.td === 'push' ? 'p-push' : (o.td === 'pull' ? 'd-pull' : (connector === 'MooncakeLayerwiseConnector' ? 'p-push' : 'd-pull'));
      const kvHeadMergeRatio = (typeof o.mr === 'number' && Number.isFinite(o.mr) && o.mr > 0 && o.mr <= 64) ? o.mr : null;
      const singleReqTransferMiB = (typeof o.xm === 'number' && Number.isFinite(o.xm) && o.xm >= 0 && o.xm <= 1048576) ? o.xm : null;
      return {
        ...prefill,
        version: 2, mode: 'pd',
        ...(normalizedV2Version ? { ruleVersion: normalizedV2Version.effectiveVersion, versionProvenance: normalizedV2Version } : {}),
        pool: null, prefill, decode,
        connector, transferDirection, pdCrossBlocked: Boolean(o.xb), kvHeadMergeRatio, singleReqTransferMiB,
      };
    }
    return null;
  } catch {
    return null;
  }
}
