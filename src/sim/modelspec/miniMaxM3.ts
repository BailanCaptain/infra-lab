import type { LayerSpec } from "./types";

type Config = Record<string, unknown>;

function mask(value: unknown, depth: unknown, key: string): number[] {
  if (
    !Array.isArray(value) ||
    value.length !== depth ||
    value.length > 512 ||
    value.some((n) => n !== 0 && n !== 1)
  )
    throw Error(`MiniMax M3 的 ${key} 必须逐层标记 0 或 1`);
  return value;
}
function scalar(c: Config, k: string, max: number): number {
  const v = c[k];
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1 || v > max)
    throw Error("MiniMax M3 缺少有效的 " + k);
  return v;
}

/** MiniMax uses intermediate_size for the routed path, and an independent width for dense layers.
 * The M3 release declares draft settings but its public weight headers contain no draft module. */
export function m3TextConfig(text: Config): Config {
  const layers = mask(text.moe_layer_freq, text.num_hidden_layers, "moe_layer_freq");
  if (
    text.qk_norm_type !== "per_head" ||
    text.use_qk_norm !== true ||
    text.use_gemma_norm !== true ||
    text.n_shared_experts !== 1 ||
    text.attention_output_gate !== false ||
    typeof text.use_routing_bias !== "boolean" ||
    text.dense_intermediate_size == null ||
    text.shared_intermediate_size == null ||
    text.intermediate_size == null ||
    text.mlp_layer_types != null ||
    text.moe_intermediate_size != null ||
    text.shared_expert_intermediate_size != null ||
    text.mtp_num_hidden_layers != null ||
    text.mtp != null ||
    !(
      (text.num_nextn_predict_layers === 1 && text.num_mtp_modules === 7) ||
      (text.num_nextn_predict_layers == null && text.num_mtp_modules == null)
    )
  )
    throw Error("MiniMax M3 的归一化、专家或草稿结构超出可核算布局");
  return {
    ...text,
    intermediate_size: scalar(text, "dense_intermediate_size", 1048576),
    moe_intermediate_size: scalar(text, "intermediate_size", 1048576),
    shared_expert_intermediate_size: scalar(text, "shared_intermediate_size", 1048576),
    moe_layer_freq: 1,
    mlp_layer_types: layers.map((n) => (n ? "moe" : "dense")),
    num_nextn_predict_layers: 0,
  };
}

export const m3SparseKeys = [
  "use_sparse_attention",
  "sparse_index_dim",
  "sparse_num_index_heads",
  "sparse_topk_blocks",
  "sparse_block_size",
  "sparse_score_type",
  "sparse_init_block",
  "sparse_local_block",
] as const;

// vllm-ascend@4fdaeb39 models/minimax_m3/{minimax_m3,msa_m3}.py.
// MSA ranks blocks with projected index queries and one replicated key per token.
export function attachM3(cfg: Config, layers: LayerSpec[], used: Set<string>) {
  const c = cfg.sparse_attention_config as Config | undefined;
  if (
    !c ||
    c.use_sparse_attention !== true ||
    c.sparse_score_type !== "max" ||
    c.sparse_init_block !== 0 ||
    c.sparse_local_block !== 1
  )
    throw Error("MiniMax M3 的 sparse_attention_config 不是已核对的 MSA 布局");
  const flags = mask(c.sparse_attention_freq, layers.length, "sparse_attention_freq");
  const noValue = mask(c.sparse_disable_index_value, layers.length, "sparse_disable_index_value");
  const msa = {
    heads: scalar(c, "sparse_num_index_heads", 4096),
    dim: scalar(c, "sparse_index_dim", 8192),
    block: scalar(c, "sparse_block_size", 65536),
    topK: scalar(c, "sparse_topk_blocks", 65536),
  };
  for (const l of layers) {
    if (
      l.attention.kind !== "gqa" ||
      l.attention.numKvHeads !== msa.heads ||
      flags[l.index] !== noValue[l.index]
    )
      throw Error("MiniMax M3 需要索引头数与 KV 头数相同，且稀疏层不存索引 V");
    if (flags[l.index]) l.attention = { ...l.attention, msa };
    if (l.mlp.kind === "moe")
      l.mlp = { ...l.mlp, routerFp32: true, correctionBias: cfg.use_routing_bias === true };
  }
  for (const key of [
    "qk_norm_type",
    "rotary_dim",
    "shared_intermediate_size",
    "dense_intermediate_size",
    "use_routing_bias",
    "num_mtp_modules",
    "sparse_attention_config",
    "use_gemma_norm",
    "attention_output_gate",
    "swiglu_alpha",
    "swiglu_limit",
  ])
    used.add(key);
}
