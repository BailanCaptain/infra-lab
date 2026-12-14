import type { AttentionSpec, LayerSpec } from "./types";

type Config = Record<string, unknown>;

export const kimiKeys = [
  "routed_expert_hidden_size",
  "attn_res_block_size",
  "latent_moe_use_norm",
  "mla_use_output_gate",
  "mla_use_nope",
] as const;
export const kimiIndexKeys = [
  "index_topk",
  "index_head_dim",
  "index_num_heads",
  "index_rope_dim",
  "index_k_norm_type",
  "index_topk_freq",
  "index_skip_topk_offset",
] as const;

function size(c: Config, key: string, max: number): number {
  const n = c[key];
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1 || n > max)
    throw Error(`Kimi K3 缺少有效的 ${key}`);
  return n;
}
function layerIds(c: Config, key: string, depth: number) {
  const ids = c[key];
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > depth ||
    ids.some((n) => !Number.isInteger(n) || n < 1 || n > depth) ||
    new Set(ids).size !== ids.length
  )
    throw Error(`Kimi K3 的 ${key} 需要从 1 开始且不重复的层号`);
  return new Set<number>(ids);
}

/** K3/K3.1 checkpoint layer IDs are 1-based. The irregular final full layer cannot be inferred from a period. */
export function attachKimiK3(
  cfg: Config,
  model: unknown,
  layers: LayerSpec[],
  full: AttentionSpec,
  linear: AttentionSpec | undefined,
  used: Set<string>,
) {
  const c = cfg.linear_attn_config as Config | undefined;
  if (
    (model !== "kimi_k3" && model !== "kimi_k31") ||
    !c ||
    !linear ||
    full.kind !== "mla" ||
    !full.qLoraRank ||
    !full.vHeadDim ||
    !full.kvLoraRank ||
    cfg.latent_moe_use_norm !== true ||
    cfg.mla_use_output_gate !== true ||
    cfg.mla_use_nope !== true ||
    c.use_full_rank_gate !== true ||
    cfg.topk_method !== "noaux_tc" ||
    c.num_heads !== linear.numHeads ||
    linear.numHeads !== linear.numKvHeads ||
    c.head_dim !== linear.headDim ||
    c.short_conv_kernel_size !== linear.linearConvKernelDim ||
    linear.linearKeyHeadDim !== linear.headDim
  )
    throw Error("Kimi K3 需要完整的 KDA、MLA 独立门和压缩专家配置");
  const routedHidden = size(cfg, "routed_expert_hidden_size", cfg.hidden_size as number);
  const blockSize = size(cfg, "attn_res_block_size", layers.length);
  const fullIds = layerIds(c, "full_attn_layers", layers.length);
  const kdaIds = layerIds(c, "kda_layers", layers.length);
  const fullSpec: AttentionSpec = { ...full, separateGate: true };
  const kdaSpec: AttentionSpec = { ...linear, linearVariant: "kda", separateGate: true };
  if (model === "kimi_k31") {
    const index = cfg.dsa_config as Config | undefined;
    if (
      !index ||
      index.index_k_norm_type !== "layernorm" ||
      index.index_rope_dim !== 0 ||
      index.index_topk_freq !== 1 ||
      index.index_skip_topk_offset !== 1
    )
      throw Error("Kimi K3.1 的 dsa_config 索引布局不受支持");
    const dsaIds = layerIds(index, "dsa_layers", layers.length);
    if (dsaIds.size !== fullIds.size || [...dsaIds].some((n) => !fullIds.has(n)))
      throw Error("Kimi K3.1 dsa_layers 应与全注意力层一致");
    fullSpec.kind = "dsa";
    fullSpec.indexNumHeads = size(index, "index_num_heads", 4096);
    fullSpec.indexHeadDim = size(index, "index_head_dim", 8192);
    fullSpec.sparseTopK = size(index, "index_topk", 1048576);
    used.add("dsa_config");
  } else if (cfg.dsa_config != null) throw Error("Kimi K3 未识别的 dsa_config");
  for (const layer of layers) {
    const id = layer.index + 1;
    if (fullIds.has(id) === kdaIds.has(id)) throw Error(`Kimi K3 第 ${id} 层的注意力类型重复或缺失`);
    layer.attention = fullIds.has(id) ? fullSpec : kdaSpec;
    layer.attentionResidual = { blockSize };
    if (layer.mlp.kind === "moe") layer.mlp = { ...layer.mlp, routedHidden };
  }
  for (const k of [
    ...kimiKeys,
    "activation_situ_beta",
    "activation_situ_linear_beta",
    "moe_renormalize",
    "moe_router_activation_func",
    "num_expert_group",
    "use_grouped_topk",
  ])
    used.add(k);
}

// Only for the older Kimi PretrainedConfig exports. Reject non-default structural switches.
const generationKeys = new Set(
  "_attn_implementation_autoset _name_or_path bad_words_ids begin_suppress_tokens chunk_size_feed_forward decoder_start_token_id diversity_penalty do_sample early_stopping encoder_no_repeat_ngram_size exponential_decay_length_penalty finetuning_task forced_bos_token_id forced_eos_token_id id2label is_decoder label2id length_penalty max_length min_length no_repeat_ngram_size num_beam_groups num_beams num_return_sequences output_attentions output_hidden_states output_scores prefix problem_type remove_invalid_values repetition_penalty return_dict return_dict_in_generate sep_token_id suppress_tokens task_specific_params temperature tf_legacy_loss tokenizer_class top_k top_p torchscript typical_p use_bfloat16".split(
    " ",
  ),
);
export function markKimiMetadata(cfg: Config, used: Set<string>) {
  for (const key of generationKeys) used.add(key);
  for (const key of ["add_cross_attention", "is_encoder_decoder", "tie_encoder_decoder"]) {
    if (cfg[key] != null && cfg[key] !== false) throw Error("未支持的 Kimi 编解码结构 " + key);
    used.add(key);
  }
  if (cfg.cross_attention_hidden_size != null) throw Error("Kimi 未支持 cross_attention_hidden_size");
  if (
    cfg.pruned_heads != null &&
    (typeof cfg.pruned_heads !== "object" ||
      Array.isArray(cfg.pruned_heads) ||
      Object.keys(cfg.pruned_heads).length > 0)
  )
    throw Error("Kimi 未支持剪枝结构 pruned_heads");
  used.add("cross_attention_hidden_size");
  used.add("pruned_heads");
}
