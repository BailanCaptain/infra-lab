import type { EngramSpec, LayerSpec } from "./types";

/** vllm@ced6857a models/qwen4_exp/amd/ple_layer.py L146-232.
 * Consecutive primes are assigned across ALL heads, in dense layer order.
 * Only the final sum per PLE layer is padded. */
export function pleRows(base: number, heads: number, count: number, alignment: number) {
  if (
    ![base, heads, count, alignment].every((n) => Number.isSafeInteger(n) && n > 0) ||
    base > 1_000_000_000 ||
    heads * count > 1024 ||
    alignment > 65536
  )
    throw Error("PLE 词表布局超出可验证范围");
  function prime(value: number) {
    if (value <= 3) return value >= 2;
    if (value % 2 === 0 || value % 3 === 0) return false;
    for (let i = 5; i * i <= value; i += 6) if (value % i === 0 || value % (i + 2) === 0) return false;
    return true;
  }
  let next = base;
  return Array.from({ length: count }, () => {
    let rows = 0;
    for (let i = 0; i < heads; i++) {
      while (!prime(next)) next++;
      rows += next++;
    }
    return Math.ceil(rows / alignment) * alignment;
  });
}

export const flashNextKeys = [
  "indexer_budget",
  "indexer_compress_ratio",
  "indexer_head_dim",
  "indexer_kv_heads",
  "indexer_n_heads",
  "hc_lowrank",
  "hc_count",
  "ngram_size",
  "heads_per_ngram",
  "ngram_vocab_size_base",
  "ple_embed_dim",
  "make_ngram_vocab_size_divisible_by",
  "ple_conv_kernel_size",
  "split_ngram_parts",
] as const;
export function attachFlashNext(
  cfg: Record<string, unknown>,
  layers: LayerSpec[],
  used: Set<string>,
  sourceIds: number[],
): EngramSpec {
  const read = (key: (typeof flashNextKeys)[number], limit = 65536) => {
    const n = cfg[key];
    used.add(key);
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1 || n > limit) throw Error("无效的 " + key);
    return n;
  };
  const streams = read("hc_count", 64),
    rank = read("hc_lowrank");
  if (streams < 2) throw Error("Qwen4Exp 要求 hc_count > 1");
  const size = read("ngram_size", 32),
    heads = (size - 1) * read("heads_per_ngram", 128);
  const width = read("ple_embed_dim"),
    conv = read("ple_conv_kernel_size", 128);
  const parts = read("split_ngram_parts");
  if (!heads || width % heads || new Set(sourceIds).size !== sourceIds.length)
    throw Error("PLE 表宽或层编号无效");
  const ids = sourceIds.map((i) => i - 1).sort((a, b) => a - b);
  const rows = pleRows(
    read("ngram_vocab_size_base", 1_000_000_000),
    heads,
    ids.length,
    read("make_ngram_vocab_size_divisible_by"),
  );
  if (rows.some((n) => n % parts)) throw Error("PLE 表行数不能均分到 split_ngram_parts");
  const rope = (cfg.rope_parameters ?? cfg.rope_scaling) as Record<string, unknown> | undefined;
  const qsa = {
    heads: read("indexer_n_heads", 4096),
    kvHeads: read("indexer_kv_heads", 4096),
    dim: read("indexer_head_dim", 8192),
    ratio: read("indexer_compress_ratio"),
    budget: read("indexer_budget", 1_048_576),
    mrope: Array.isArray(rope?.mrope_section),
  };
  if (qsa.kvHeads !== 1 || qsa.ratio !== 4 || qsa.budget % qsa.ratio)
    throw Error("QSA 暂仅支持单 KV 头和 4 倍索引压缩，预算须整除压缩比");
  if (cfg.output_gate_type !== undefined && cfg.output_gate_type !== "sigmoid")
    throw Error("QSA output_gate_type 暂仅支持 sigmoid");
  if (cfg.mtp !== undefined || cfg.mtp_num_hidden_layers) {
    const m = cfg.mtp as Record<string, unknown>;
    if (
      !m ||
      m.num_hidden_layers !== cfg.mtp_num_hidden_layers ||
      !Array.isArray(m.layer_types) ||
      m.layer_types.length !== m.num_hidden_layers ||
      m.layer_types.some((t) => t !== "full_attention") ||
      m.mtp_use_hidden_state_from_layer != null
    )
      throw Error("当前无法还原此 MTP 层布局");
  }
  if (
    !layers.some((l) => l.attention.linearVariant === "gdn") ||
    !layers.some((l) => l.attention.kind === "gqa")
  )
    throw Error("Qwen4Exp 需要完整的 GDN 与 QSA 层布局");
  for (const key of ["output_gate_type", "ple_layer_ids", "mtp"]) used.add(key);
  for (const l of layers) {
    l.hyperConnection = {
      streams,
      rank,
      ...(ids.includes(l.index) ? { ple: { width, conv, size, heads } } : {}),
    };
    if (l.attention.kind !== "linear_kda") {
      l.attention = { ...l.attention, qsa };
    }
  }
  return {
    kind: "ple",
    enabled: true,
    layerIds: ids,
    vocabSize: Math.max(...rows),
    hiddenSize: width / heads,
    numEmbeddings: rows,
    cpuOffload: true,
    dpSharedMemory: false,
    dtypeBytes: 2,
  };
}

/** vllm@ced6857a qwen4_exp/amd/ple_layer.py L515–527. Short-conv is TP-replicated. */
export function plePageBytes(layer: LayerSpec, hidden: number, k: number) {
  const hc = layer.hyperConnection;
  if (!hc?.ple) return 0;
  return hc.streams * hidden * ((hc.ple.conv - 1) * hc.ple.size + k) * 2;
}

/** vllm@ced6857a qwen4_exp/common/qsa_cache.py L811–874. Raw BF16 K
 * and 3 optional int64 MRoPE positions, alongside a compressed K slab. */
export function qsaRing(q: NonNullable<LayerSpec["attention"]["qsa"]>, k: number) {
  const tokens = q.ratio * Math.ceil((q.ratio + k) / q.ratio);
  const width = q.mrope ? Math.ceil(q.dim / 4) * 4 * 2 + 3 * 8 : q.dim * 2;
  return { tokens, bytes: tokens * width };
}
