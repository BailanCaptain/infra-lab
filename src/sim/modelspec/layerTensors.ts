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
    id: "hc_" + part,
    label: "mHC · " + part,
    formula: "m(m + 2) × (mH + 1) + 3",
    count,
    out: 0,
    fixedBytes: 4,
    bucket: "norm",
  }));
}

/** Extra weights absent from ordinary QKV / MLP projections.
 * Shapes follow vllm-ascend@4fdaeb39 models/glm5next/{model,kda,attention}.py
 * and vllm@ced6857a deepseek_v2.py. Counts are logical tensors at TP=1. */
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
      fixed("hc_" + part, "Attention Residual · " + part, "2 × H", 2 * h, 2, "norm");
  }
  if (m.kind === "moe" && m.routedHidden) {
    const r = m.routedHidden;
    linear("routed_down", "routed_expert_down_proj", "H × R", h, r, "routed_expert_down_proj");
    linear("routed_up", "routed_expert_up_proj", "R × H", r, h, "routed_expert_up_proj");
    fixed("routed_norm", "routed_expert_norm", "R", r, 2, "norm");
  }
  if (a.separateGate)
    linear("g_proj", "g_proj", "H × n × d_v", h, (a.numHeads / tp) * (a.vHeadDim ?? a.headDim), "g_proj");
  if (layer.residualStreams) items.push(...residualMixers(layer.residualStreams, h));
  if (layer.hyperConnection) {
    const { streams, rank, ple } = layer.hyperConnection;
    const width = streams * h;
    for (const group of ["attn", "ffn"])
      fixed(
        "hc_" + group,
        "Gated Residual · " + group,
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
      linear("kda_" + proj + "_a", proj + "_a_proj", "H × d", h, d, `${proj}_a_proj`);
      linear("kda_" + proj + "_b", proj + "_b_proj", "d × n × d", d, w, `${proj}_b_proj`);
    }
    fixed("kda_decay", "dt_bias + A_log", "n × d + n", w + n, 4);
    fixed("kda_norm", "o_norm", "d", d, 2);
  }
  if (a.kind === "dsa" && !a.v41 && !a.v4 && a.reusedIndexFrom === undefined) {
    const d = a.indexHeadDim ?? 128,
      n = a.indexNumHeads ?? 64;
    linear("dsa_indexer", "indexer.wq_b", "r_q × n_idx × d_idx", a.qLoraRank ?? h, n * d, "indexer");
    fixed("index_weight", "indexer.wk + weights_proj", "H × (d_idx + n_idx)", h * (d + n), 2);
    fixed("index_norm", "indexer.k_norm.weight + bias", "2 × d_idx", 2 * d, a.indexKpool ? 4 : 2);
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
