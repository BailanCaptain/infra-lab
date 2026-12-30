import { residualMixers, type Tensor } from "./layerTensors";
import type { AttentionSpec, LayerSpec, QuantModuleRole } from "./types";

/** V4.1 CED cache ABI (vllm-ascend models/deepseek_v41/cache_config.py L38–115).
 * Row sizes before source compression, shared by logical storage and Decode traffic. */
export function cedRows(a: AttentionSpec, a5: boolean) {
  const width = a.kvHeadDim ?? a.kvLoraRank ?? 512;
  const idx = a.indexHeadDim ?? 128;
  return {
    main: a5 ? Math.floor(width / 2) + Math.floor(width / 16) * 2 : width * 2,
    index: a5 ? Math.floor(idx / 2) + Math.floor(idx / 32) : idx + 2,
    swa: a5 ? width + Math.floor(width / 32) * 2 : width * 2,
  };
}

/** Text attention, residual mixers and the learned part of the Engram path.
 * Tables and FFN/expert tensors are accounted separately. See
 * deepseek-ai/DeepSeek-V4.1-Flash@314113f8:inference/model.py and
 * vllm-ascend@4fdaeb39:vllm_ascend/models/deepseek_v41/model.py#L434-L495.
 * At tp=1 the same tensor list drives the structural views. */
export function groupedTensors(layer: LayerSpec, h: number, tp = 1) {
  const a = layer.attention;
  const common = (a.v4 ?? a.v41)!;
  const d = a.headDim;
  const q = a.qLoraRank!;
  const groups = common.groups / tp;
  const heads = a.numHeads / tp;
  const mult = common.streams;
  const items: Tensor[] = [];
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
  function fixed(id: string, label: string, formula: string, count: number, fixedBytes: number) {
    items.push({ id, label, formula, count, out: 0, fixedBytes });
  }
  linear("q_a_proj", "wq_a", "H × r_q", h, q, "q_a_proj");
  fixed("q_a_norm", "q_norm", "r_q", q, 2);
  linear("q_b_proj", "wq_b", "r_q × n_heads × d_head", q, heads * d, "q_b_proj");
  fixed("sink", "attn_sink", "n_heads", heads, 4);
  linear("kv_a_proj", "wkv", "H × d_head", h, d, "kv_a_proj_with_mqa");
  fixed("kv_a_norm", "kv_norm", "d_head", d, 2);
  linear(
    "o_a",
    "wo_a",
    "n_heads × d_head × r_o",
    (a.numHeads * d) / common.groups,
    groups * common.outputRank,
    "o_a_proj",
  );
  linear("o_b", "wo_b", "G × r_o × H", groups * common.outputRank, h, "o_b_proj");
  // DeepSeek V4 Flash/Pro have no cross-layer reuse. Each CSA layer
  // owns two overlapping compressors. HCA owns one non-overlapping path.
  // vllm-ascend@4fdaeb39 models/deepseek_v4/{model,compressor,indexer}.py.
  if (a.v4) {
    const { ratio } = a.v4;
    function compressor(width: number, index: boolean) {
      const columns = (ratio === 4 ? 2 : 1) * width;
      const id = index ? "index_" : "";
      const prefix = index ? "indexer.compressor" : "compressor";
      linear(
        id + "compressor",
        prefix + ".wkv",
        "H × c × d",
        h,
        columns,
        index ? "indexer.compressor.wkv" : "compressor.wkv",
      );
      linear(
        id + "compressor_gate",
        prefix + ".wgate",
        "H × c × d",
        h,
        columns,
        index ? "indexer.compressor.wgate" : "compressor.wgate",
      );
      fixed(id + "compressor_ape", prefix + ".ape", "r × c × d", ratio * columns, 4);
      fixed(id + "compressor_norm", prefix + ".norm", "d", width, 4);
    }
    if (ratio) compressor(d, false);
    if (ratio === 4) {
      const n = a.indexNumHeads!,
        width = a.indexHeadDim!;
      linear("dsa_indexer", "indexer.wq_b", "r_q × n_idx × d_idx", q, n * width, "indexer");
      fixed("index_weight", "indexer.weights_proj", "H × n_idx", h * n, 2);
      compressor(width, true);
    }
    items.push(...residualMixers(mult, h));
    return items;
  }
  const v = a.v41!;
  if (a.isKvSource) {
    const compressed = (a.kvCompressRatio ?? 1) > 1;
    fixed("compressor", "compressor.wkv", "H × d_head", h * d, compressed ? 4 : 2);
    if (compressed) fixed("compressor_gate", "compressor.wgate", "H × d_head", h * d, 4);
    fixed("compressor_norm", "compressor.norm", "d_head", d, 2);
  }
  if (v.indexLayer === layer.index) {
    // vllm-ascend@4fdaeb39 deepseek_v41/indexer.py constructs both of these as ReplicatedLinear.
    const keys = a.indexNumHeads!;
    const width = a.indexHeadDim!;
    linear("dsa_indexer", "indexer.wq_b", "r_q × n_idx × d_idx", q, keys * width, "indexer");
    fixed("index_weight", "indexer.weights_proj", "H × n_idx", h * keys, 2);
    if (a.isKvSource) fixed("index_k", "indexer.wk + k_norm", "(d_head + 1) × d_idx", (d + 1) * width, 2);
  }
  if (v.engramColumns) {
    linear(
      "engram_wkv",
      "engram.wkv",
      "(N − 1) × n_hash × d_hash × (m + 1) × H",
      v.engramColumns,
      (mult + 1) * h,
      "engram.wkv",
    );
    fixed("engram_qk", "engram.q_weight + k_weight", "2 × m × H", 2 * mult * h, 2);
  }
  items.push(...residualMixers(mult, h));
  if (layer.mlp.kind === "moe")
    fixed(
      "gate_bias",
      "router bias",
      v.visionBias ? "2 × E" : "E",
      layer.mlp.numExperts * (v.visionBias ? 2 : 1),
      4,
    );
  return items;
}

/** Final residual contraction is learned on V4 and HY4 IHC. The hash router's
 * int32 lookup buffer is a separate allocation, not a trainable tensor. */
export function groupedHeadCount(layer: LayerSpec, h: number) {
  const streams = layer.attention.v4?.streams ?? layer.ihcStreams;
  return streams ? streams * (streams * h + 1) + 1 : 0;
}
