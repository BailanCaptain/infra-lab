import type { AttentionSpec, BundledDsparkSpec, EngramSpec, LayerSpec, MlpSpec } from "./types";

type Json = Record<string, unknown>;

export const glmLoopKeys = [
  "loop_prelude_layers",
  "loop_layers",
  "loop_cycles",
  "loop_coda_layers",
  "loop_swa_window",
  "indexer_rope_interleave",
  "index_share_for_mtp_iteration",
  "moe_router_dtype",
] as const;

export const mistralLarge4ScalarKeys = [
  "no_rope_layer_interval",
  "final_logit_softcapping",
  "n_group",
  "topk_group",
  "qk_head_dim",
] as const;

export const hyV4ScalarKeys = [
  "enable_ihc",
  "gated_mla",
  "gating_type",
  "hc_magnitude",
  "learnable_sink",
  "learnable_sink_init",
  "sandwich_norm",
  "use_compressed_indexer",
  "use_dsa",
  "use_mla",
  "compressed_indexer_candidate_topk",
  "compressed_indexer_compress_ratio",
  "compressed_indexer_group_topk",
  "compressed_indexer_head_dim",
  "compressed_indexer_key_pooling",
  "compressed_indexer_num_attention_heads",
  "compressed_indexer_reuse_fine_indexer",
  "compressed_indexer_skip_fine_select",
  "compressed_indexer_stage2_query_block_size",
  "compressed_indexer_teacher_pooling_type",
  "compressed_indexer_triton_pooling_min_groups",
  "compressed_indexer_use_triton_pooling",
  "engram_n_embed_per_ngram",
  "engram_n_head_per_ngram",
  "swa_num_attention_heads",
  "swa_qk_head_dim",
  "swa_qk_nope_head_dim",
  "swa_qk_rope_head_dim",
  "swa_v_head_dim",
  "moe_router_enable_expert_bias",
  "moe_router_use_sigmoid",
  "routed_expert_hidden_size",
  "gate_groups",
  "gate_lora_op",
  "gate_lora_rank",
  "o_lora_op",
  "full_nope",
  "dsa_skip_attn_post_norm",
] as const;

export const hyDflyScalarKeys = [
  "dfly_num_hidden_layers",
  "dfly_block_size",
  "dfly_enable_hidden_correction",
  "dfly_enable_ihc",
  "dfly_mtp_fusion",
  "dfly_target_index_topk",
  "dfly_mlp_type",
  "dfly_attn_causal",
] as const;

function posInt(c: Json, key: string, max: number): number {
  const v = c[key];
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1 || v > max) {
    throw Error(`缺少有效配置字段 ${key}`);
  }
  return v;
}

export function attachGlmLoop(cfg: Json, layers: LayerSpec[], hidden: number, used: Set<string>) {
  const prelude = posInt(cfg, "loop_prelude_layers", layers.length);
  const loopLayers = posInt(cfg, "loop_layers", layers.length);
  const cycles = posInt(cfg, "loop_cycles", 16);
  const coda = posInt(cfg, "loop_coda_layers", layers.length);
  if (prelude + loopLayers + coda !== layers.length) {
    throw Error("glm_loop_text 的 prelude + loop_layers + coda 必须等于物理层数");
  }
  const swaWindow = typeof cfg.loop_swa_window === "number" ? cfg.loop_swa_window : undefined;
  for (const k of glmLoopKeys) used.add(k);
  const totalSteps = prelude + loopLayers * cycles + coda;
  // Checkpoint stores (cycles - 1) pairs of loop_region_gate_{cycle}_{0,1}.{weight [1,H], bias [1]}
  const loopGateParams = (cycles - 1) * 2 * (hidden + 1);
  return {
    executionSchedule: {
      prelude,
      loopLayers,
      cycles,
      coda,
      ...(swaWindow !== undefined ? { swaWindow } : {}),
      totalSteps,
      loopGateParams,
    },
    topLevelExtraParams: loopGateParams,
  };
}

export function attachMistralLarge4(
  cfg: Json,
  layers: LayerSpec[],
  hidden: number,
  vocab: number,
  used: Set<string>,
): { topLevelExtraParams: number; bundledDspark?: BundledDsparkSpec } {
  const kvSources = cfg.kv_source_layers;
  const noRope = cfg.no_rope_layers;
  if (!Array.isArray(kvSources) || kvSources.length !== layers.length) {
    throw Error("mistral_large4_text 需要与层数一致的 kv_source_layers");
  }
  if (!Array.isArray(noRope) || noRope.length !== layers.length) {
    throw Error("mistral_large4_text 需要与层数一致的 no_rope_layers");
  }
  const firstFull = layers[0]!.attention;
  const ropeDim = firstFull.qkRopeHeadDim ?? 64;
  const nopeDim = firstFull.qkNopeHeadDim ?? 64;
  const fullQkDim = ropeDim + nopeDim;

  for (const layer of layers) {
    const i = layer.index;
    const src = kvSources[i];
    if (typeof src !== "number" || !Number.isSafeInteger(src) || src < 0 || src > i) {
      throw Error(`mistral_large4_text 第 ${i} 层 kv_source_layers 无效`);
    }
    if (src !== i && kvSources[src] !== src) {
      throw Error(`mistral_large4_text 第 ${i} 层 kv_source_layers 指向非独立 KV 源层 L${src}`);
    }
    const usesRope = noRope[i] === 1;
    const nextAttn: AttentionSpec = {
      ...layer.attention,
      qkNopeHeadDim: usesRope ? nopeDim : fullQkDim,
      qkRopeHeadDim: usesRope ? ropeDim : 0,
      ssmaxScaling: true,
      ...(src !== i ? { kvSharedFrom: src } : {}),
    };
    layer.attention = nextAttn;
  }

  for (const k of ["kv_source_layers", "no_rope_layers", ...mistralLarge4ScalarKeys]) used.add(k);

  // Mistral-Large-4 (72L) bundles 3 dense RoPE-MLA mtp_dspark layers (verified in consolidated shards & params.json)
  let bundledDspark: BundledDsparkSpec | undefined;
  if (layers.length === 72) {
    const denseMlp: MlpSpec =
      layers[0]?.mlp.kind === "dense"
        ? layers[0].mlp
        : { kind: "dense", intermediate: hidden * 4, act: "silu" };
    const draftAttn: AttentionSpec = {
      kind: "mla",
      numHeads: firstFull.numHeads,
      numKvHeads: 1,
      headDim: fullQkDim,
      qkNorm: false,
      bias: false,
      ropeTheta: firstFull.ropeTheta,
      kvLoraRank: firstFull.kvLoraRank ?? 512,
      qkNopeHeadDim: nopeDim,
      qkRopeHeadDim: ropeDim,
      vHeadDim: firstFull.vHeadDim ?? 128,
    };
    const markovRank = 512;
    bundledDspark = {
      kind: "mistral_dspark",
      targetLayerIds: [1, 18, 36, 54, 71],
      numLayers: 3,
      maxDraftTokens: 4,
      hidden,
      attention: draftAttn,
      mlp: denseMlp,
      sharesEmbedTokens: true,
      sharesLmHead: true,
      vocabSize: vocab,
      markovHead: {
        enabled: true,
        rank: markovRank,
        rankDeclared: false,
        vocabSize: vocab,
        replicatedAcrossTp: true,
      },
      confidenceHead: { enabled: false, hiddenDim: 0, inputIncludesMarkovEmbed: false, declared: false },
      mistralJointHidden: markovRank * 3,
      declaredInConfig: false,
      evidenceLevel: "C",
      sourceNote: "Mistral-Large-4 consolidated.safetensors mtp_dspark (3 层稠密 MLA + 512 秩自回归草稿头)",
    };
  }
  // lerope.alpha [qk_rope_head_dim / 2]
  return { topLevelExtraParams: ropeDim / 2, ...(bundledDspark ? { bundledDspark } : {}) };
}

function buildDflySpec(
  root: Json,
  numLayers: number,
  hidden: number,
  vocab: number,
  attn: AttentionSpec,
  denseIntermediate: number,
): BundledDsparkSpec | undefined {
  const n = root.dfly_num_hidden_layers;
  if (n === undefined || n === null || n === 0) return undefined;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1 || n > 64) {
    throw Error(`dfly_num_hidden_layers 超出安全整数范围 [1, 64]（收到 ${String(n)}）`);
  }
  const rawBlockSize = root.dfly_block_size;
  let blockSize = Math.min(64, n + 1);
  if (rawBlockSize !== undefined && rawBlockSize !== null) {
    if (
      typeof rawBlockSize !== "number" ||
      !Number.isSafeInteger(rawBlockSize) ||
      rawBlockSize < 1 ||
      rawBlockSize > 64
    ) {
      throw Error(`dfly_block_size 超出安全整数范围 [1, 64]（收到 ${String(rawBlockSize)}）`);
    }
    blockSize = rawBlockSize;
  }
  let targetIds: number[] | undefined;
  const rawTargets = root.dfly_target_kv_layers;
  if (rawTargets !== undefined && rawTargets !== null) {
    if (!Array.isArray(rawTargets) || rawTargets.length === 0 || rawTargets.length > 64) {
      throw Error("dfly_target_kv_layers 必须为 1..64 项合法层号数组");
    }
    const seen = new Set<number>();
    const checked: number[] = [];
    for (const el of rawTargets) {
      if (typeof el !== "number" || !Number.isSafeInteger(el) || el < 0 || el >= numLayers) {
        throw Error(`dfly_target_kv_layers 包含越界或非法层号: ${String(el)}`);
      }
      if (seen.has(el)) throw Error(`dfly_target_kv_layers 包含重复层号: ${el}`);
      seen.add(el);
      checked.push(el);
    }
    targetIds = checked;
  }
  return {
    kind: "dfly",
    ...(targetIds?.length ? { targetLayerIds: targetIds } : {}),
    numLayers: n,
    maxDraftTokens: blockSize,
    hidden,
    attention: attn,
    mlp: { kind: "dense", intermediate: denseIntermediate, act: "silu" },
    sharesEmbedTokens: true,
    sharesLmHead: true,
    vocabSize: vocab,
    markovHead: { enabled: false, rank: 0, rankDeclared: false, vocabSize: vocab, replicatedAcrossTp: false },
    confidenceHead: { enabled: true, hiddenDim: 0, inputIncludesMarkovEmbed: false, declared: true },
    dflyHiddenCorrection: root.dfly_enable_hidden_correction === true,
    declaredInConfig: true,
    evidenceLevel: "C",
    sourceNote: `HY-V4 DFLY 打包草稿层（${n} 层稠密门控 MLA + MTP 融合与隐状态修正）`,
  };
}

export function attachHyV4(
  cfg: Json,
  root: Json,
  layers: LayerSpec[],
  hidden: number,
  vocab: number,
  used: Set<string>,
): { bundledDspark?: BundledDsparkSpec } {
  const streams = cfg.enable_ihc === true ? posInt(cfg, "hc_mult", 64) : undefined;
  const gated = cfg.gated_mla === true;
  const sink = cfg.learnable_sink === true;
  for (const layer of layers) {
    layer.attention = {
      ...layer.attention,
      ...(gated ? { separateGate: true } : {}),
      ...(sink ? { learnableSink: true } : {}),
    };
    if (streams) layer.ihcStreams = streams;
    if (layer.mlp.kind === "moe") layer.mlp = { ...layer.mlp, correctionBias: true };
  }
  for (const k of [
    ...hyV4ScalarKeys,
    ...hyDflyScalarKeys,
    "bitwise_backward_align",
    "enable_lm_head_fp32",
    "image_newline_token_id",
    "video_token_id",
    "hc_mult",
    "hc_eps",
    "qk_head_dim",
    "swiglu_limit",
    "n_group",
    "topk_group",
  ])
    used.add(k);

  const first = layers[0]!.attention;
  const draftAttn: AttentionSpec = {
    kind: "mla",
    numHeads: first.numHeads,
    numKvHeads: 1,
    headDim: first.headDim,
    qkNorm: false,
    bias: false,
    ropeTheta: first.ropeTheta,
    ...(first.qLoraRank !== undefined ? { qLoraRank: first.qLoraRank } : {}),
    ...(first.kvLoraRank !== undefined ? { kvLoraRank: first.kvLoraRank } : {}),
    ...(first.qkNopeHeadDim !== undefined ? { qkNopeHeadDim: first.qkNopeHeadDim } : {}),
    ...(first.qkRopeHeadDim !== undefined ? { qkRopeHeadDim: first.qkRopeHeadDim } : {}),
    ...(first.vHeadDim !== undefined ? { vHeadDim: first.vHeadDim } : {}),
    ...(gated ? { separateGate: true } : {}),
    ...(sink ? { learnableSink: true } : {}),
  };
  const denseI = layers[0]?.mlp.kind === "dense" ? layers[0].mlp.intermediate : hidden * 3;
  const bundledDspark = buildDflySpec(root, layers.length, hidden, vocab, draftAttn, denseI);
  return { ...(bundledDspark ? { bundledDspark } : {}) };
}

export function attachHyV4Flash(
  cfg: Json,
  root: Json,
  layers: LayerSpec[],
  hidden: number,
  vocab: number,
  dtypeBytes: number,
  used: Set<string>,
): { engram?: EngramSpec; bundledDspark?: BundledDsparkSpec } {
  const streams = cfg.enable_ihc === true ? posInt(cfg, "hc_mult", 64) : undefined;
  const gated = cfg.gated_mla === true;
  const sink = cfg.learnable_sink === true;
  const sandwich = cfg.sandwich_norm === true;
  const routedHidden = posInt(cfg, "routed_expert_hidden_size", hidden);
  const swaHeads = posInt(cfg, "swa_num_attention_heads", 1024);
  const slidingWindow = posInt(cfg, "sliding_window", 1_048_576);
  const layerTypes = Array.isArray(cfg.layer_types) ? (cfg.layer_types as string[]) : [];
  if (layerTypes.length !== layers.length) throw Error("hy_v4_flash 需要逐层 layer_types");

  const compHeads = posInt(cfg, "compressed_indexer_num_attention_heads", 1024);
  const compDim = posInt(cfg, "compressed_indexer_head_dim", 8192);
  const compRatio = posInt(cfg, "compressed_indexer_compress_ratio", 64);
  const compTopK = posInt(cfg, "compressed_indexer_candidate_topk", 1_048_576);
  const compressedIndexer =
    cfg.use_compressed_indexer === true
      ? { heads: compHeads, dim: compDim, ratio: compRatio, topK: compTopK }
      : undefined;

  // HY4-Flash engram_layer_ids are 1-based ([2, 12, 22, 32] -> physical layers 1, 11, 21, 31)
  let engram: EngramSpec | undefined;
  let engramEmbedDim = 0;
  const hasEngramDecl =
    cfg.engram_layer_ids !== undefined ||
    (typeof cfg.engram_vocab_size === "number" && cfg.engram_vocab_size > 0);
  const rawEngramIds = Array.isArray(cfg.engram_layer_ids) ? (cfg.engram_layer_ids as unknown[]) : [];
  if (cfg.engram_layer_ids !== undefined && !Array.isArray(cfg.engram_layer_ids)) {
    throw Error("hy_v4_flash engram_layer_ids 必须为数组");
  }
  const headVocabMap =
    cfg.engram_layer_head_vocab_sizes &&
    typeof cfg.engram_layer_head_vocab_sizes === "object" &&
    !Array.isArray(cfg.engram_layer_head_vocab_sizes)
      ? (cfg.engram_layer_head_vocab_sizes as Record<string, number[][]>)
      : null;
  if (rawEngramIds.length > 0) {
    if (!headVocabMap) {
      throw Error("hy_v4_flash 声明了 engram_layer_ids 但缺少 engram_layer_head_vocab_sizes");
    }
    const maxNgram = posInt(cfg, "engram_max_ngram_size", 16);
    const nEmbedPerNgram = posInt(cfg, "engram_n_embed_per_ngram", 65536);
    const nHeadPerNgram = posInt(cfg, "engram_n_head_per_ngram", 256);
    if (nEmbedPerNgram % nHeadPerNgram !== 0) throw Error("hy_v4_flash engram 嵌入维须能被头数整除");
    const headDim = nEmbedPerNgram / nHeadPerNgram;
    engramEmbedDim = (maxNgram - 1) * nEmbedPerNgram;
    const layerIds: number[] = [];
    const seenLayerIds = new Set<number>();
    const numEmbeddings: number[] = [];
    for (const oneBased of rawEngramIds) {
      if (
        typeof oneBased !== "number" ||
        !Number.isSafeInteger(oneBased) ||
        oneBased < 1 ||
        oneBased > layers.length
      ) {
        throw Error(`hy_v4_flash engram_layer_ids 超出范围: ${String(oneBased)}`);
      }
      if (seenLayerIds.has(oneBased)) {
        throw Error(`hy_v4_flash engram_layer_ids 包含重复层号: ${oneBased}`);
      }
      seenLayerIds.add(oneBased);
      const perNgram = headVocabMap[String(oneBased)];
      if (!Array.isArray(perNgram) || perNgram.length !== maxNgram - 1) {
        throw Error(`hy_v4_flash 缺少层 ${oneBased} 的 engram_layer_head_vocab_sizes`);
      }
      let rows = 0;
      for (const heads of perNgram) {
        if (!Array.isArray(heads) || heads.length !== nHeadPerNgram) {
          throw Error(`hy_v4_flash 层 ${oneBased} 词表头数不匹配`);
        }
        for (const v of heads) {
          if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1) {
            throw Error(`hy_v4_flash 层 ${oneBased} 存在非法词表行数`);
          }
          rows += v;
        }
      }
      layerIds.push(oneBased - 1);
      numEmbeddings.push(rows);
    }
    engram = {
      enabled: true,
      vocabSize: Math.round(numEmbeddings.reduce((a, b) => a + b, 0) / numEmbeddings.length),
      hiddenSize: headDim,
      layerIds,
      numEmbeddings,
      cpuOffload: true,
      dpSharedMemory: false,
      dtypeBytes,
    };
  } else if (hasEngramDecl && cfg.engram_vocab_size) {
    throw Error("hy_v4_flash 声明了 engram_vocab_size 但缺少 engram_layer_ids");
  }

  const ropeParams =
    cfg.rope_parameters && typeof cfg.rope_parameters === "object" && !Array.isArray(cfg.rope_parameters)
      ? (cfg.rope_parameters as Record<string, Record<string, unknown>>)
      : null;

  const engramLayerSet = new Set(engram?.layerIds ?? []);
  const baseFull = layers[0]!.attention;
  for (const layer of layers) {
    const lt = layerTypes[layer.index]!;
    const isSwa = lt === "sliding_attention";
    const typedRope = ropeParams?.[lt]?.rope_theta;
    const layerRopeTheta =
      typeof typedRope === "number" && Number.isFinite(typedRope) && typedRope > 0
        ? typedRope
        : baseFull.ropeTheta;
    const attn: AttentionSpec = {
      ...baseFull,
      kind: isSwa ? "mla" : "dsa",
      numHeads: isSwa ? swaHeads : baseFull.numHeads,
      ropeTheta: layerRopeTheta,
      ...(isSwa ? { slidingWindow } : {}),
      ...(gated ? { separateGate: true } : {}),
      ...(sink ? { learnableSink: true } : {}),
      ...(sandwich ? { postProjNorm: true } : {}),
      ...(!isSwa && compressedIndexer ? { compressedIndexer } : {}),
    };
    if (isSwa) {
      delete attn.sparseTopK;
      delete attn.indexHeadDim;
      delete attn.indexNumHeads;
      delete attn.indexerKvDtype;
      delete attn.indexerKvElemBytes;
      delete attn.indexerQuantEnabled;
    }
    layer.attention = attn;
    if (streams) layer.ihcStreams = streams;
    if (sandwich) layer.postMlpNorm = true;
    if (engramLayerSet.has(layer.index) && engramEmbedDim > 0 && streams) {
      layer.hyEngram = { embedDim: engramEmbedDim, streams };
    }
    if (layer.mlp.kind === "moe") {
      layer.mlp = { ...layer.mlp, routedHidden, routedNorm: false, correctionBias: true };
    }
  }

  for (const k of [
    ...hyV4ScalarKeys,
    ...hyDflyScalarKeys,
    "bitwise_backward_align",
    "enable_lm_head_fp32",
    "engram_embed_random_seed",
    "engram_fp8_embedding",
    "engram_isolate_fffd_namespace",
    "engram_layer_head_vocab_sizes",
    "engram_layer_ids",
    "engram_max_ngram_size",
    "engram_pad_id",
    "engram_seed",
    "engram_tokenizer_name_or_path",
    "engram_vocab_map_path",
    "engram_vocab_size",
    "fast_op_fp32_linear_gemm",
    "hc_mult",
    "hc_eps",
    "ihc_kernel_backend",
    "indexer_types",
    "moe_aux_loss_coeff",
    "o_groups",
    "o_lora_rank",
    "qk_head_dim",
    "return_bos_score",
    "return_max_logit",
    "swa_pattern",
    "swiglu_limit",
    "use_grouped_mm",
    "window_size",
    "n_group",
    "topk_group",
  ])
    used.add(k);

  const draftAttn: AttentionSpec = {
    kind: "mla",
    numHeads: baseFull.numHeads,
    numKvHeads: 1,
    headDim: baseFull.headDim,
    qkNorm: false,
    bias: false,
    ropeTheta: baseFull.ropeTheta,
    ...(baseFull.qLoraRank !== undefined ? { qLoraRank: baseFull.qLoraRank } : {}),
    ...(baseFull.kvLoraRank !== undefined ? { kvLoraRank: baseFull.kvLoraRank } : {}),
    ...(baseFull.qkNopeHeadDim !== undefined ? { qkNopeHeadDim: baseFull.qkNopeHeadDim } : {}),
    ...(baseFull.qkRopeHeadDim !== undefined ? { qkRopeHeadDim: baseFull.qkRopeHeadDim } : {}),
    ...(baseFull.vHeadDim !== undefined ? { vHeadDim: baseFull.vHeadDim } : {}),
    ...(gated ? { separateGate: true } : {}),
    ...(sink ? { learnableSink: true } : {}),
    ...(sandwich ? { postProjNorm: true } : {}),
  };
  // Verified from Hy4-flash dfly_layers.0..4.mlp.{gate,up,down}_proj shape [9216, 3072] = 3 * H
  const bundledDspark = buildDflySpec(root, layers.length, hidden, vocab, draftAttn, hidden * 3);
  return { ...(engram ? { engram } : {}), ...(bundledDspark ? { bundledDspark } : {}) };
}
