/**
 * 从 ModelSpec 推导参数量、激活参数量、每 token KV Cache 字节数。
 * 每个数字都附带公式项，供工作台展开显示与证据标注：
 * - 参数量公式为 [D]（由 config 形状直接推导）
 * - KV 公式 [D]：MHA/GQA/MQA 每层每 token = 2 · n_kv · d_head · bytes
 * - 假设 [A]：权重字节按 config torch_dtype 统一换算；不含优化器/激活
 */
import { groupedHeadCount, groupedTensors } from "./deepseekV41";
import { layerTensors, outputNormCount } from "./layerTensors";
import type { KvCacheDtype } from "./precisions";
import { plePageBytes, qsaRing } from "./qwenFlashNext";
import {
  type AttentionSpec,
  attnKvDim,
  attnQDim,
  engramParameters,
  type LayerSpec,
  type ModelSpec,
} from "./types";

export interface ParamItem {
  id: string;
  label: string;
  formula: string;
  count: number;
  /** 该项在一次前向中是否对每个 token 都参与计算（MoE 非激活专家为 false） */
  active: boolean;
}

export interface ParamBreakdown {
  total: number;
  active: number;
  nonEmbedding: number;
  items: ParamItem[];
  perLayer: { index: number; total: number; active: number }[];
}

export function layerParams(l: LayerSpec, hidden: number): ParamItem[] {
  const a = l.attention;
  const normWidth = (l.hyperConnection?.streams ?? 1) * hidden;
  const normShape = l.hyperConnection ? "m × H" : "H";
  const items: ParamItem[] = [
    {
      id: "ln1",
      label: l.hyperConnection ? "attn_hyper_connection.hc_norm" : "input_layernorm",
      formula: normShape,
      count: normWidth,
      active: true,
    },
  ];

  if (a.v41 || a.v4) {
    for (const { id, label, formula, count } of groupedTensors(l, hidden))
      items.push({ id, label, formula, count, active: true });
  } else if (a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined)) {
    const kvLora = a.kvLoraRank ?? 512;
    const qkRope = a.qkRopeHeadDim ?? 64;
    const qkNope = a.qkNopeHeadDim ?? 128;
    const vDim = a.vHeadDim ?? 128;
    const qkHead = qkNope + qkRope;
    if (a.qLoraRank && a.qLoraRank > 0) {
      items.push(
        {
          id: "q_a_proj",
          label: "q_a_proj",
          formula: "H × d_q_lora",
          count: hidden * a.qLoraRank,
          active: true,
        },
        {
          id: "q_a_norm",
          label: "q_a_layernorm",
          formula: "d_q_lora",
          count: a.qLoraRank,
          active: true,
        },
        {
          id: "q_b_proj",
          label: "q_b_proj",
          formula: "d_q_lora × n_q·(d_nope+d_rope)",
          count: a.qLoraRank * a.numHeads * qkHead,
          active: true,
        },
      );
    } else {
      items.push({
        id: "q",
        label: "q_proj",
        formula: "H × n_q·(d_nope+d_rope)",
        count: hidden * a.numHeads * qkHead,
        active: true,
      });
    }
    if (a.kvSharedFrom === undefined) {
      items.push(
        {
          id: "kv_a_proj",
          label: "kv_a_proj_with_mqa",
          formula: "H × (d_c + d_rope)",
          count: hidden * (kvLora + qkRope),
          active: true,
        },
        {
          id: "kv_a_norm",
          label: "kv_a_layernorm",
          formula: "d_c",
          count: kvLora,
          active: true,
        },
      );
    }
    items.push(
      {
        id: "kv_b_proj",
        label: "kv_b_proj",
        formula: "d_c × n_q·(d_nope+d_v)",
        count: kvLora * a.numHeads * (qkNope + vDim),
        active: true,
      },
      {
        id: "o",
        label: "o_proj",
        formula: "(n_q·d_v) × H",
        count: a.numHeads * vDim * hidden,
        active: true,
      },
    );
  } else if (a.kind === "linear_kda") {
    const nK = a.linearNumKeyHeads ?? a.numHeads;
    const nV = a.linearNumValueHeads ?? a.numHeads;
    const dK = a.linearKeyHeadDim ?? a.headDim;
    const dV = a.linearValueHeadDim ?? a.headDim;
    const convK = a.linearConvKernelDim ?? 4;
    const gdn = a.linearVariant === "gdn";
    const kDim = nK * dK;
    const vDim = nV * dV;
    items.push(
      { id: "kda_q", label: "kda.q_proj", formula: "H × (n_k·d_k)", count: hidden * kDim, active: true },
      { id: "kda_k", label: "kda.k_proj", formula: "H × (n_k·d_k)", count: hidden * kDim, active: true },
      { id: "kda_v", label: "kda.v_proj", formula: "H × (n_v·d_v)", count: hidden * vDim, active: true },
      ...(a.linearVariant === "kda"
        ? []
        : [
            {
              id: "kda_gate",
              label: gdn ? "in_proj_z + in_proj_b + in_proj_a" : "kda.gate_beta_proj",
              formula: gdn ? "H × (n_v·d_v + 2n_v)" : "H × (n_v·d_v + n_v)",
              count: hidden * (vDim + (gdn ? 2 : 1) * nV),
              active: true,
            },
          ]),
      {
        id: "kda_conv",
        label: "kda.short_conv",
        formula: "(n_v·d_v + 2·n_k·d_k) × k_conv",
        count: (vDim + 2 * kDim) * convK,
        active: true,
      },
      { id: "kda_o", label: "kda.o_proj", formula: "(n_v·d_v) × H", count: vDim * hidden, active: true },
    );
    if (gdn)
      items.push({
        id: "gdn_norm",
        label: "dt_bias + A_log + norm",
        formula: "2n_v + d_v",
        count: 2 * nV + dV,
        active: true,
      });
  } else {
    const qd = attnQDim(a);
    if (a.outputGate)
      items.push({
        id: "output_gate",
        label: "q_proj (gate)",
        formula: "H × n_q·d_h",
        count: (hidden + (a.bias ? 1 : 0)) * qd,
        active: true,
      });
    const kd = attnKvDim(a);
    items.push(
      {
        id: "q",
        label: "q_proj",
        formula: "H × (n_q·d_h)",
        count: hidden * qd + (a.bias ? qd : 0),
        active: true,
      },
      {
        id: "k",
        label: "k_proj",
        formula: "H × (n_kv·d_h)",
        count: hidden * kd + (a.bias ? kd : 0),
        active: true,
      },
      {
        id: "v",
        label: "v_proj",
        formula: "H × (n_kv·d_h)",
        count: hidden * kd + (a.bias ? kd : 0),
        active: true,
      },
      { id: "o", label: "o_proj", formula: "(n_q·d_h) × H", count: qd * hidden, active: true },
    );
    if (a.qkNorm) {
      items.push({
        id: "qn",
        label: "q_norm",
        formula: a.qkNormPerLayer ? "n_q × d_h" : "d_h",
        count: a.qkNormPerLayer ? qd : a.headDim,
        active: true,
      });
      items.push({
        id: "kn",
        label: "k_norm",
        formula: a.qkNormPerLayer ? "n_kv × d_h" : "d_h",
        count: a.qkNormPerLayer ? kd : a.headDim,
        active: true,
      });
    }
  }

  for (const { id, label, formula, count } of layerTensors(l, hidden))
    items.push({ id, label, formula, count, active: true });

  items.push({
    id: "ln2",
    label: l.hyperConnection ? "mlp_hyper_connection.hc_norm" : "post_attention_layernorm",
    formula: normShape,
    count: normWidth,
    active: true,
  });
  if (l.mlp.kind === "dense") {
    const I = l.mlp.intermediate;
    items.push({ id: "gate", label: "gate_proj", formula: "H × I", count: hidden * I, active: true });
    items.push({ id: "up", label: "up_proj", formula: "H × I", count: hidden * I, active: true });
    items.push({ id: "down", label: "down_proj", formula: "I × H", count: I * hidden, active: true });
  } else {
    const m = l.mlp;
    const perExpert = 3 * (m.routedHidden ?? hidden) * m.moeIntermediate;
    items.push({
      id: "router",
      label: "mlp.gate (router)",
      formula: "H × E",
      count: hidden * m.numExperts,
      active: true,
    });
    items.push({
      id: "experts_active",
      label: `激活专家 ×${m.topK}`,
      formula: m.routedHidden ? "k × 3 × R × I_moe" : "k × 3 × H × I_moe",
      count: m.topK * perExpert,
      active: true,
    });
    items.push({
      id: "experts_idle",
      label: `未激活专家 ×${m.numExperts - m.topK}`,
      formula: m.routedHidden ? "(E − k) × 3 × R × I_moe" : "(E − k) × 3 × H × I_moe",
      count: (m.numExperts - m.topK) * perExpert,
      active: false,
    });
    if (m.sharedGate)
      items.push({
        id: "shared_gate",
        label: "shared_expert_gate",
        formula: "H",
        count: hidden,
        active: true,
      });
    if (m.numSharedExperts > 0) {
      items.push({
        id: "shared",
        label: `共享专家 ×${m.numSharedExperts}`,
        formula: "n_s × 3 × H × I_s",
        count: m.numSharedExperts * 3 * hidden * m.sharedIntermediate,
        active: true,
      });
    }
  }
  return items;
}

export function analyzeParams(spec: ModelSpec): ParamBreakdown {
  const items: ParamItem[] = [];
  const emb = spec.vocab * spec.hidden;
  items.push({ id: "embed", label: "embed_tokens", formula: "V × H", count: emb, active: true });
  const perLayer: ParamBreakdown["perLayer"] = [];
  let layerTotal = 0;
  let layerActive = 0;
  const allLayerItems: ParamItem[][] = [];
  for (const l of spec.layers) {
    const li = layerParams(l, spec.hidden);
    allLayerItems.push(li);
    const t = li.reduce((s, x) => s + x.count, 0);
    const act = li.filter((x) => x.active).reduce((s, x) => s + x.count, 0);
    perLayer.push({ index: l.index, total: t, active: act });
    layerTotal += t;
    layerActive += act;
  }
  // 合并所有层出现的参数项（兼容异构层如 DeepSeek-V3 first_k_dense_replace 与 KDA+GQA 混合栈）
  const seenIds = new Map<string, { template: ParamItem; count: number; layersWithId: number }>();
  for (const li of allLayerItems) {
    for (const it of li) {
      const existing = seenIds.get(it.id);
      if (existing) {
        existing.count += it.count;
        existing.layersWithId += 1;
      } else {
        seenIds.set(it.id, { template: it, count: it.count, layersWithId: 1 });
      }
    }
  }
  for (const [id, entry] of seenIds) {
    const sameAcrossLayers = entry.layersWithId === spec.numLayers;
    items.push({
      ...entry.template,
      id: `layers.${id}`,
      label: `${entry.template.label} × ${entry.layersWithId} 层${sameAcrossLayers ? "" : "（异构层）"}`,
      formula: `${entry.layersWithId} × ${entry.template.formula}`,
      count: entry.count,
    });
  }
  let engramTotal = 0;
  if (spec.engram?.enabled) {
    engramTotal = engramParameters(spec.engram);
    const isOffloaded = spec.engram.cpuOffload ?? true;
    items.push({
      id: "engram_tables",
      label: `${spec.engram.kind === "ple" ? "PLE n-gram" : "engram_tables"}（${spec.engram.layerIds.length} 层，${isOffloaded ? "Host DRAM 卸载" : "NPU HBM 常驻"}）`,
      formula: spec.engram.numEmbeddings
        ? `(${spec.engram.numEmbeddings.join(" + ")}) × ${spec.engram.hiddenSize}`
        : `${spec.engram.layerIds.length} × V_engram × H_engram`,
      count: engramTotal,
      active: false,
    });
  }
  const norm = outputNormCount(spec.layers[0]!, spec.hidden);
  items.push({
    id: "norm",
    label: norm === spec.hidden ? "model.norm" : "hyper_connection_mixer",
    formula: norm === spec.hidden ? "H" : "mH × (2r + 1)",
    count: norm,
    active: true,
  });
  const lmHead = spec.tieWordEmbeddings ? 0 : spec.vocab * spec.hidden;
  items.push({
    id: "lm_head",
    label: spec.tieWordEmbeddings ? "lm_head（与 embed 共享，不重复计）" : "lm_head",
    formula: spec.tieWordEmbeddings ? "0（tie_word_embeddings）" : "H × V",
    count: lmHead,
    active: true,
  });
  const hcHead = groupedHeadCount(spec.layers[0]!, spec.hidden);
  if (hcHead)
    items.push({
      id: "hc_head",
      label: spec.layers[0]?.ihcStreams ? "IHC 输出混合" : "mHC 输出混合",
      formula: "m × (mH + 1) + 1",
      count: hcHead,
      active: true,
    });
  const topExtra = spec.topLevelExtraParams ?? 0;
  if (topExtra)
    items.push({
      id: "top_level_extra",
      label: spec.executionSchedule ? "loop_region_gate" : "top_level_params",
      formula: spec.executionSchedule ? "2 × (cycles − 1) × (H + 1)" : "extra",
      count: topExtra,
      active: true,
    });
  const total = emb + layerTotal + engramTotal + norm + lmHead + hcHead + topExtra;
  const active = emb + layerActive + norm + lmHead + hcHead + topExtra;
  return {
    total,
    active,
    nonEmbedding: layerTotal + engramTotal + norm + hcHead + topExtra,
    items,
    perLayer,
  };
}

/**
 * 稀疏索引器单层每 token 字节（对齐 vllm_ascend@4fdaeb39:vllm_ascend/worker/v2/attn_utils.py#L215-L224, #L322）：
 * - 未开启 LI 量化（默认 BF16/FP16，2 B/elem）：index_head_dim × elemBytes（128 × 2 = 256 B）
 * - C8 量化固定 scale_dim = 1（每 token 仅 1 个 scale，与 index_head_dim 无关）：
 *   - INT8：index_head_dim × 1 B + 2 B (FP16 scale) -> 128 维 130 B、256 维 258 B
 *   - FP8：index_head_dim × 1 B + 4 B (FP32 scale) -> 128 维 132 B、256 维 260 B
 */
export function indexerBytesPerTokenLayer(a: AttentionSpec): number {
  if (a.kind !== "dsa" || a.reusedIndexFrom !== undefined) return 0;
  const idxDim = a.compressedIndexer?.dim ?? a.indexHeadDim ?? 128;
  const isFp8 = typeof a.indexerKvDtype === "string" && /(?:fp8|float8|e4m3)/i.test(a.indexerKvDtype);
  const isInt8 = typeof a.indexerKvDtype === "string" && /(?:int8|uint8|c8)/i.test(a.indexerKvDtype);
  const isQuant =
    Boolean(a.indexerQuantEnabled) ||
    isFp8 ||
    isInt8 ||
    (a.indexerKvElemBytes !== undefined && a.indexerKvElemBytes <= 1);
  const kpool = Math.max(1, a.compressedIndexer?.ratio ?? a.indexKpool ?? 1);
  if (isQuant) {
    const scaleBytes = isFp8 ? 4 : 2;
    return (idxDim + scaleBytes) / kpool;
  }
  const idxElem = a.indexerKvElemBytes ?? 2;
  return (idxDim * idxElem) / kpool;
}

/** vllm-ascend d9945916 attention/utils.py:275-286. Sparse C8
 * interleaves one FP32 scale per QSFA tile. Dense FA quantization,
 * DeepSeek V4 and conditional KV sources use different cache layouts.
 * A partial tile is a startup blocker; round up for the diagnostic only.
 */
export const QSFA_TILE = 128;
export function packedScaleBytes(a: AttentionSpec, bytes: number, dtype?: KvCacheDtype) {
  // HiF8 uses per-tensor scales, not the per-tile INT8 QSFA layout.
  if (dtype === "hif8") return 0;
  return bytes === 1 && a.kind === "dsa" && a.kvLoraRank && !a.v4 && !a.v41 && a.isKvSource === undefined
    ? 4 * Math.ceil(a.kvLoraRank / QSFA_TILE)
    : 0;
}
export function mlaSlotBytes(
  a: AttentionSpec,
  bytes: number,
  ropeBytes = Math.max(2, bytes),
  dtype?: KvCacheDtype,
) {
  return (
    (a.kvLoraRank ?? 512) * bytes + (a.qkRopeHeadDim ?? 64) * ropeBytes + packedScaleBytes(a, bytes, dtype)
  );
}
export function mlaSlotFormula(a: AttentionSpec, bytes: number, dtype?: KvCacheDtype) {
  const scale = packedScaleBytes(a, bytes, dtype);
  const latent = a.kvLoraRank ?? 512,
    rope = a.qkRopeHeadDim ?? 64;
  if (bytes >= 2) return `(${latent} + ${rope}) × ${bytes} B`;
  return `${latent} × ${bytes} B + ${rope} × 2 B` + (scale ? ` + ${scale} B 缩放值` : "");
}

/** 单层每 token 的分页 KV 字节：
 * - MHA/GQA/MQA：2 · n_kv · d_h · bytes [D01]
 * - MLA：kv_lora_rank · bytes + qk_rope_head_dim · ropeBytes（ModelSlim C8 仅量化潜向量至 1B，RoPE 保持模型浮点 2B）
 * - DSA/CSA2：基线 KV/潜向量 + 稀疏索引器 k_cache（支持 KPool 压缩及 V4.1 CED 4 源跨层共享 2:1 / 1:1 压缩）
 * - linear_kda：0（无按 token 增长的 KV Cache，改为每并发序列固定递推状态）
 */
export function kvBytesPerTokenLayer(
  a: AttentionSpec,
  kvDtypeBytes: number,
  ropeDtypeBytes = Math.max(2, kvDtypeBytes),
  dtype?: KvCacheDtype,
): number {
  if (a.kind === "linear_kda") return 0;
  if (a.v4) {
    const ratio = a.v4.ratio;
    if (!ratio) return 0;
    const idx = ratio === 4 ? (a.indexHeadDim ?? 128) + 2 : 0;
    return (a.headDim * kvDtypeBytes + idx) / ratio;
  }
  if (a.isKvSource !== undefined) {
    if (!a.isKvSource) return 0;
    const ratio = Math.max(1, a.kvCompressRatio ?? 1);
    const kvWidth = Math.max(1, a.kvHeadDim ?? a.kvLoraRank ?? 512);
    const mainStateBytes = kvWidth * kvDtypeBytes;
    const idxStateBytes = a.kind === "dsa" ? Math.max(0, indexerBytesPerTokenLayer(a)) : 0;
    return (mainStateBytes + idxStateBytes) / ratio;
  }
  if (a.kind === "mla")
    return a.kvSharedFrom !== undefined ? 0 : mlaSlotBytes(a, kvDtypeBytes, ropeDtypeBytes, dtype);
  if (a.kind === "dsa") {
    const base =
      a.kvSharedFrom !== undefined
        ? 0
        : a.kvLoraRank !== undefined
          ? mlaSlotBytes(a, kvDtypeBytes, ropeDtypeBytes, dtype)
          : 2 * Math.max(1, a.numKvHeads) * Math.max(1, a.headDim) * kvDtypeBytes;
    return base + Math.max(0, indexerBytesPerTokenLayer(a));
  }
  const index = a.qsa ? (a.qsa.dim * 2) / a.qsa.ratio : a.msa ? a.msa.dim * kvDtypeBytes : 0;
  return 2 * Math.max(1, a.numKvHeads) * Math.max(1, a.headDim) * kvDtypeBytes + index;
}

/**
 * KDA / 线性注意力单层每条并发序列固定状态字节（S 递推矩阵 + short conv，与上下文长度无关）。
 * 对齐上游 vllm@62d4bc3c:vllm/model_executor/layers/mamba/mamba_utils.py#L324 与 abstract.py：
 * 开启投机解码（numSpecTokens > 0）时，单状态块短卷积窗口扩为 convKernel - 1 + numSpecTokens，
 * 且每请求预留 1 + numSpecTokens 个完整状态块。
 */
export function linearStateBytesPerSeqLayer(
  a: AttentionSpec,
  tpSize = 1,
  numSpecTokens = 0,
): {
  recurrentBytes: number;
  convBytes: number;
  singleBlockBytes: number;
  stateBlocksPerSeq: number;
  totalBytes: number;
} {
  if (a.kind !== "linear_kda") {
    return { recurrentBytes: 0, convBytes: 0, singleBlockBytes: 0, stateBlocksPerSeq: 0, totalBytes: 0 };
  }
  const safeTp = Math.max(1, tpSize);
  const safeSpecTokens = Math.max(0, Math.round(numSpecTokens));
  const localVHeads = Math.max(1, Math.ceil((a.linearNumValueHeads ?? a.numHeads) / safeTp));
  const localKHeads = Math.max(1, Math.ceil((a.linearNumKeyHeads ?? a.numHeads) / safeTp));
  const dK = a.linearKeyHeadDim ?? a.headDim;
  const dV = a.linearValueHeadDim ?? a.headDim;
  const convK = Math.max(2, a.linearConvKernelDim ?? 4);
  const stateElemBytes = a.linearStateDtypeBytes ?? 4;
  const convElemBytes = a.linearConvDtypeBytes ?? 2;
  const recurrentBytes = localVHeads * dK * dV * stateElemBytes;
  const convDim = localVHeads * dV + 2 * localKHeads * dK;
  const convBytes = convDim * (convK - 1 + safeSpecTokens) * convElemBytes;
  const singleBlockBytes = recurrentBytes + convBytes;
  const stateBlocksPerSeq = 1 + safeSpecTokens;
  return {
    recurrentBytes,
    convBytes,
    singleBlockBytes,
    stateBlocksPerSeq,
    totalBytes: singleBlockBytes * stateBlocksPerSeq,
  };
}

export interface KvBreakdown {
  /** 每 token（所有层合计）字节 */
  bytesPerToken: number;
  /** 每条并发序列固定线性状态字节（非 KDA 为 0） */
  fixedStateBytesPerSeq: number;
  /** 每层每 token 字节 */
  perLayer: { index: number; kind: string; bytes: number; formula: string }[];
  kvDtypeBytes: number;
  notes: string[];
}

/**
 * KV Cache 每 token 字节（Wave 4 支持 MHA/GQA/MQA + MLA + DSA/CSA2 + KDA 混合栈）。
 */
export function analyzeKvPerToken(
  spec: ModelSpec,
  kvDtypeBytes = spec.bytesPerParam,
  numSpecTokens = 0,
  dtype?: KvCacheDtype,
): KvBreakdown {
  const perLayer: KvBreakdown["perLayer"] = [];
  const notes: string[] = [];
  let sum = 0;
  let fixedStatePerSeq = 0;
  let linearCount = 0;
  let mlaCount = 0;
  let dsaCount = 0;
  const k = Math.max(0, Math.round(numSpecTokens));
  let qsaCount = 0;

  for (const l of spec.layers) {
    const a = l.attention;
    const bytes = kvBytesPerTokenLayer(a, kvDtypeBytes, undefined, dtype);
    fixedStatePerSeq += plePageBytes(l, spec.hidden, k) * (1 + k);
    if (a.qsa) {
      qsaCount++;
      fixedStatePerSeq += qsaRing(a.qsa, k).bytes;
    }
    if (a.kind === "mha" || a.kind === "gqa" || a.kind === "mqa") {
      perLayer.push({
        index: l.index,
        kind: a.kind,
        bytes,
        formula:
          `2 × ${a.numKvHeads} × ${a.headDim} × ${kvDtypeBytes} B` +
          (a.qsa
            ? ` + QSA 索引 ${a.qsa.dim} × 2 ÷ ${a.qsa.ratio} B`
            : a.msa
              ? ` + MSA 索引 ${a.msa.dim} × ${kvDtypeBytes} B`
              : ""),
      });
    } else if (a.kind === "mla") {
      mlaCount += 1;
      perLayer.push({
        index: l.index,
        kind: a.kind,
        bytes,
        formula:
          a.kvSharedFrom !== undefined
            ? `0 B/tok（复用 L${a.kvSharedFrom} 主 KV）`
            : `${mlaSlotFormula(a, kvDtypeBytes, dtype)}（潜向量单头，TP 复制${a.slidingWindow ? ` · 滑窗 ${a.slidingWindow}` : ""}）`,
      });
    } else if (a.kind === "dsa") {
      dsaCount += 1;
      const idxBytes = indexerBytesPerTokenLayer(a);
      let formula: string;
      if (a.v4) {
        const ratio = a.v4.ratio;
        formula = ratio
          ? `(${a.headDim} × ${kvDtypeBytes}${ratio === 4 ? " + INT8 索引及尺度" : ""}) ÷ ${ratio} · 另计滑窗`
          : "仅滑动窗口";
        fixedStatePerSeq += (a.slidingWindow ?? 128) * a.headDim * kvDtypeBytes;
      } else if (a.isKvSource !== undefined) {
        if (!a.isKvSource) {
          formula =
            a.kvSourceLayer !== undefined
              ? `0 B/tok（CED 复用来源层 #${a.kvSourceLayer} 共享主 KV，本层仅滑窗状态）`
              : "0 B/tok（前排纯 SWA 局部窗口层，不产出长历史主 KV）";
        } else {
          const ratio = Math.max(1, a.kvCompressRatio ?? 1);
          const kvWidth = a.kvHeadDim ?? a.kvLoraRank ?? 512;
          formula = `(${kvWidth} × ${kvDtypeBytes} B + 稀疏索引器 ${idxBytes} B)${ratio > 1 ? ` ÷ ${ratio} (CED ${ratio}:1 压缩)` : " (CED 1:1 来源层)"}`;
        }
      } else if (a.kvSharedFrom !== undefined) {
        formula =
          a.reusedIndexFrom !== undefined
            ? `0 B/tok（复用 L${a.kvSharedFrom} 主 KV + L${a.reusedIndexFrom} 索引）`
            : `复用 L${a.kvSharedFrom} 主 KV + 稀疏索引器 ${idxBytes} B`;
      } else {
        const baseFormula =
          a.kvLoraRank !== undefined
            ? mlaSlotFormula(a, kvDtypeBytes, dtype)
            : `2 × ${a.numKvHeads} × ${a.headDim} × ${kvDtypeBytes} B`;
        formula =
          a.reusedIndexFrom !== undefined
            ? `${baseFormula}（复用 L${a.reusedIndexFrom} 的索引位置）`
            : `${baseFormula} + 稀疏索引器 ${idxBytes} B${(a.indexKpool ?? 1) > 1 ? `（KPool ${a.indexKpool}:1 压缩）` : a.compressedIndexer ? `（${a.compressedIndexer.ratio}:1 压缩索引）` : ""}`;
      }
      perLayer.push({
        index: l.index,
        kind: a.kind,
        bytes,
        formula,
      });
    } else if (a.kind === "linear_kda") {
      linearCount += 1;
      const st = linearStateBytesPerSeqLayer(a, 1, numSpecTokens);
      fixedStatePerSeq += st.totalBytes;
      perLayer.push({
        index: l.index,
        kind: a.kind,
        bytes: 0,
        formula: `0 B/tok（固定递推态 ${(st.totalBytes / 1024).toFixed(1)} KiB/seq）`,
      });
    }
    sum += bytes;
  }

  if (mlaCount > 0) {
    notes.push(
      `MLA：${mlaCount} 层将 KV 压缩为单潜向量头 (kv_lora_rank + qk_rope_head_dim)，TP 无法切分该单头，仅 DCP>1 可按序列轴切分。`,
    );
  }
  if (spec.layers[0]?.attention.v4) {
    const c4 = spec.layers.filter((l) => l.attention.v4?.ratio === 4).length;
    const c128 = spec.layers.filter((l) => l.attention.v4?.ratio === 128).length;
    notes.push(
      `${dsaCount} 层保留滑窗，${c4} 层另存 4:1 压缩 KV 与稀疏索引，${c128} 层另存 128:1 压缩 KV。物理页对齐与在途压缩状态见部署核算。`,
    );
  } else if (spec.layers[0]?.attention.v41) {
    notes.push("CED 的长历史缓存由来源层写入，其他层只读复用。部署核算另计滑窗和压缩环。");
  } else if (spec.layers.some((l) => l.attention.reusedIndexFrom !== undefined)) {
    const reused = spec.layers.filter((l) => l.attention.reusedIndexFrom !== undefined).length;
    notes.push(`${dsaCount - reused} 层计算索引，${reused} 层复用历史位置。每层仍保留自己的主 KV。`);
  } else if (dsaCount > 0) {
    notes.push(`CSA2/DSA：${dsaCount} 层额外保存轻量稀疏索引器 k_cache，Decode 仅按 top-k 读取主 KV 块。`);
  }
  if (qsaCount)
    notes.push(
      `QSA 的 ${qsaCount} 个全注意力层保留完整主 KV，压缩仅影响索引 K。固定状态包含原始索引环与 PLE 短卷积，部署核算按实际页对齐。`,
    );
  if (linearCount > 0) {
    notes.push(
      `${spec.layers.some((l) => l.attention.linearVariant === "gdn") ? "GDN" : "KDA"} 混合栈中有 ${linearCount} 层线性注意力。TP=1 下每条序列的固定状态共 ${fmtBytes(fixedStatePerSeq)}，其余 ${spec.layers.length - linearCount} 层按 token 分页存储 KV。`,
    );
  } else if (spec.layers[0]?.attention.kind === "gqa") {
    const a = spec.layers[0].attention;
    notes.push(
      `GQA：${a.numHeads} 个 Q 头共享 ${a.numKvHeads} 个 KV 头，KV 比 MHA 少 ${a.numHeads / a.numKvHeads} 倍`,
    );
  }
  return { bytesPerToken: sum, fixedStateBytesPerSeq: fixedStatePerSeq, perLayer, kvDtypeBytes, notes };
}

/** 权重总字节（按 dtype） */
export function weightBytes(spec: ModelSpec): number {
  return analyzeParams(spec).total * spec.bytesPerParam;
}

/** 便于显示的单位换算 */
export function fmtBytes(b: number): string {
  if (b >= 1024 ** 4) return `${(b / 1024 ** 4).toFixed(2)} TiB`;
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GiB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(2)} MiB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KiB`;
  return `${b} B`;
}
export function fmtCount(n: number): string {
  if (n >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}
