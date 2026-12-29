import type { LayerSpec, QuantModuleRole } from "./types";

export interface Tensor {
  id: string;
  label: string;
  formula: string;
  count: number;
  out: number;
  role?: QuantModuleRole;
  fixedBytes?: number;
  bucket?: "norm" | "attention";
}

export function residualMixers(n: number, h: number): Tensor[] {
  const count = n * (n + 2) * (n * h + 1) + 3;
  return ["attn", "ffn"].map((part) => ({
    id: `hc_${part}`,
    label: `mHC · ${part}`,
    formula: "m(m + 2) × (mH + 1) + 3",
    count,
    out: 0,
    fixedBytes: 4,
    bucket: "norm",
  }));
}

/** Extra weights absent from ordinary QKV / MLP projections.
 * Shapes follow vllm-ascend@4fdaeb39 models/glm5next/{model,kda,attention}.py
 * and vllm@62d4bc3c deepseek_v2.py. Counts are logical tensors at TP=1. */
export function layerTensors(layer: LayerSpec, h: number, tp = 1) {
  const { attention: a, mlp: m } = layer;
  const items: Tensor[] = [];
  function fixed(
    id: string,
    label: string,
    formula: string,
    count: number,
    fixedBytes: number,
    bucket: Tensor["bucket"] = "attention",
  ) {
    items.push({ id, label, formula, count, out: 0, fixedBytes, bucket });
  }
  function linear(
    id: string,
    label: string,
    formula: string,
    input: number,
    out: number,
    role: QuantModuleRole,
  ) {
    items.push({ id, label, formula, count: input * out, out, role });
  }
  if (layer.attentionResidual) {
    for (const part of ["attn", "ffn"])
      fixed(`hc_${part}`, `Attention Residual · ${part}`, "2 × H", 2 * h, 2, "norm");
  }
  if (m.kind === "moe" && m.routedHidden) {
    const r = m.routedHidden;
    linear("routed_down", "routed_expert_down_proj", "H × R", h, r, "routed_expert_down_proj");
    linear("routed_up", "routed_expert_up_proj", "R × H", r, h, "routed_expert_up_proj");
    if (m.routedNorm !== false) fixed("routed_norm", "routed_expert_norm", "R", r, 2, "norm");
  }
  if (a.separateGate)
    linear("g_proj", "g_proj", "H × n × d_v", h, (a.numHeads / tp) * (a.vHeadDim ?? a.headDim), "g_proj");
  if (a.learnableSink) fixed("sink", "learnable_sink_param", "n_heads", a.numHeads / tp, 4, "attention");
  if (a.ssmaxScaling) fixed("ssmax_scaling", "ssmax_scaling.{b,s}", "2 × n_heads", (2 * a.numHeads) / tp, 2);
  if (a.postProjNorm) fixed("post_proj_norm", "self_attn.post_proj_norm", "H", h, 2, "norm");
  if (layer.postMlpNorm) fixed("post_mlp_norm", "mlp.post_norm", "H", h, 2, "norm");
  if (layer.residualStreams) items.push(...residualMixers(layer.residualStreams, h));
  if (layer.ihcStreams) {
    const n = layer.ihcStreams;
    const count = 2 * n * (n * h + 1) + 2;
    for (const part of ["attn", "ffn"])
      fixed(`hc_${part}`, `IHC · ${part}`, "2m × (mH + 1) + 2", count, 4, "norm");
  }
  if (layer.hyEngram) {
    const { embedDim: eDim, streams: s } = layer.hyEngram;
    linear(
      "engram_wkv",
      "engram.key_projs + value_proj",
      "(m + 1) × H × D_e",
      eDim,
      (s + 1) * h,
      "engram.wkv",
    );
    fixed(
      "engram_qk",
      "engram.biases + norms + scales",
      "(4m + 2) × H + D_e",
      (4 * s + 2) * h + eDim,
      2,
      "norm",
    );
  }
  if (layer.hyperConnection) {
    const { streams, rank, ple } = layer.hyperConnection;
    const width = streams * h;
    for (const group of ["attn", "ffn"])
      fixed(
        `hc_${group}`,
        `Gated Residual · ${group}`,
        "mH × (2r + m)",
        width * (2 * rank + streams),
        2,
        "norm",
      );
    if (ple) {
      linear("ple_key", "ple.key_proj", "D_ple × mH", ple.width, width, "ple.key_proj");
      linear("ple_value", "ple.value_proj", "D_ple × H", ple.width, h, "ple.value_proj");
      fixed("ple_conv", "ple.conv1d + norms", "mH × (K + 3)", width * (ple.conv + 3), 2);
    }
  }
  if (a.msa) {
    const { heads, dim } = a.msa;
    linear("msa_q", "index_q_proj", "H × n_idx × d_idx", h, Math.max(1, heads / tp) * dim, "indexer");
    linear("msa_k", "index_k_proj", "H × d_idx", h, dim, "indexer");
    fixed("msa_norm", "index Q/K norm", "2 × d_idx", 2 * dim, 2);
  }
  if (a.qsa) {
    const { heads, kvHeads, dim } = a.qsa;
    linear("qsa", "indexer.index_qk_proj", "H × (n_q + n_kv) × d_idx", h, (heads + kvHeads) * dim, "indexer");
    fixed("qsa_norm", "indexer Q/K norm", "2 × d_idx", 2 * dim, 2);
  }
  if (m.kind === "moe" && m.correctionBias)
    fixed("gate_bias", "gate.e_score_correction_bias", "E", m.numExperts, 4, "norm");
  if (a.kind === "linear_kda" && a.linearVariant === "kda") {
    const n = a.numHeads / tp,
      d = a.headDim,
      w = n * d;
    linear("kda_beta", "b_proj", "H × n", h, n, "b_proj");
    for (const proj of ["f", "g"] as const) {
      if (proj === "g" && a.separateGate) continue;
      // f_a and g_a are replicated; only f_b/g_b are column sharded.
      linear(`kda_${proj}_a`, `${proj}_a_proj`, "H × d", h, d, `${proj}_a_proj`);
      linear(`kda_${proj}_b`, `${proj}_b_proj`, "d × n × d", d, w, `${proj}_b_proj`);
    }
    fixed("kda_decay", "dt_bias + A_log", "n × d + n", w + n, 4);
    fixed("kda_norm", "o_norm", "d", d, 2);
  }
  if (a.compressedIndexer) {
    const { heads: n, dim: d, ratio } = a.compressedIndexer;
    linear(
      "dsa_indexer",
      "compressed_indexer.query_projection",
      "r_q × n_idx × d_idx",
      a.qLoraRank ?? h,
      n * d,
      "indexer",
    );
    fixed(
      "index_weight",
      "compressed_indexer.token_key + head_weight",
      "H × (d_idx + n_idx)",
      h * (d + n),
      2,
    );
    fixed("index_norm", "compressed_indexer.token_key_norm + key_norm", "2 × d_idx", 2 * d, 4);
    fixed("index_pool_gate", "compressed_indexer.key_{gate,value}_proj", "2 × d_idx × d_idx", 2 * d * d, 4);
    fixed("index_pool_ape", "compressed_indexer.intra_group_ape", "ratio × d_idx", ratio * d, 4);
  } else if (a.kind === "dsa" && !a.v41 && !a.v4 && a.reusedIndexFrom === undefined) {
    const d = a.indexHeadDim ?? 128,
      n = a.indexNumHeads ?? 64;
    linear("dsa_indexer", "indexer.wq_b", "r_q × n_idx × d_idx", a.qLoraRank ?? h, n * d, "indexer");
    fixed("index_weight", "indexer.wk + weights_proj", "H × (d_idx + n_idx)", h * (d + n), 2);
    fixed("index_norm", "indexer.k_norm.weight + bias", "2 × d_idx", 2 * d, a.indexKpool ? 4 : 2);
    if (a.ssmaxScaling) {
      fixed("index_q_norm", "indexer.q_input_norm.{weight,bias}", "2 × H", 2 * h, 2, "norm");
      fixed("index_ssmax", "indexer.ssmax_scaling.{b,s}", "2 × n_idx", 2 * n, 2);
    }
    if (a.indexKpool) {
      fixed("index_pool_gate", "index_kpool_compress_gate", "H × d_idx", h * d, 2);
      fixed("index_pool_ape", "index_kpool_compress_ape", "k_pool × d_idx", a.indexKpool * d, 4);
    }
  }
  return items;
}

export function outputNormCount(layer: LayerSpec, h: number) {
  if (layer.attentionResidual) return h * 3;
  const hc = layer.hyperConnection;
  return hc ? hc.streams * h * (2 * hc.rank + 1) : h;
}
