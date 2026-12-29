/**
 * Deterministic Multimodal Vision Encoder (ViT + Spatial Merger/Projector + DeepStack)
 * & Encoder Cache (EC-Cache) EPD Ledger.
 *
 * Aligns with `wiki/concepts/multimodal-encoder-cache.md` and `wiki/concepts/epd-disaggregation.md`:
 * - ViT + Merger weights stay BF16/FP16 float (2 B/param) even when LLM backbone is W8A8/W4A8.
 * - Attention/MLP projections shard across `tpSize` on PP Stage 0 (patch/pos embeddings & LayerNorm replicate).
 * - In PD disaggregated topology, Decode pool (`kvConsumer = true`) never executes ViT or holds EC-Cache.
 */

import type { ModelSpec, VisionEncoderSpec } from "../types";

export const DEFAULT_VISION_REFERENCE_IMAGE_EDGE = 896;
export const DEFAULT_EC_CACHE_BUDGET_TOKENS = 8192;

export interface VisionEncoderLedgerOptions {
  /** Whether ViT weights, activations, and EC-Cache pool are actually counted in this rank's HBM budget. */
  readonly includeInBudget: boolean;
  /** True on PD Decode pool (`kvConsumer`) where ViT never runs even when the user enables ViT globally. */
  readonly skippedForDecodePool?: boolean;
  /** Tensor parallelism degree on the stage hosting the ViT (PP Stage 0). */
  readonly tpSize: number;
  /** Pipeline stage index (ViT resides only on stage 0). */
  readonly ppStageIndex?: number;
  /** Weight & embedding element bytes (2 for BF16/FP16). */
  readonly floatElemBytes?: number;
  /** Reference image edge (pixels) for per-image visual token & EC-Cache footprint (default 896x896). */
  readonly referenceImageEdge?: number;
  /** NPU Encoder Cache token budget (default 8,192 slots, matching ECMemcacheConnector default). */
  readonly ecCacheBudgetTokens?: number;
  /** Optional LLM KV bytes per token globally (all layers) to compute EPD E->P vs P->D transfer ratio. */
  readonly llmKvBytesPerTokenGlobal?: number;
  /** Exact logical LLM KV bytes for N tokens (sliding windows / compressed sources capped);
   * takes precedence over the linear per-token figure. */
  readonly llmKvBytesForTokens?: (tokens: number) => number;
}

export interface VisionEncoderLedger {
  /** True when ViT + EC-Cache bytes are currently added into this rank's Stage 3/4 HBM ledger. */
  readonly includedInBudget: boolean;
  /** True when omitted because this pool is a PD Decode consumer (`kvConsumer`). */
  readonly skippedForDecodePool: boolean;
  readonly modelType: string;
  readonly depth: number;
  readonly hiddenSize: number;
  readonly outHiddenSize: number;
  readonly patchSize: number;
  readonly spatialMergeSize: number;
  readonly deepstackBranchCount: number;
  /** Parameter counts (full unsharded model). */
  readonly patchAndPosParams: number;
  readonly vitBlockParams: number;
  readonly mergerProjectorParams: number;
  readonly deepstackMergerParams: number;
  readonly totalVisionParams: number;
  /** Per-rank weight HBM bytes (TP-sharded on ViT Attention/MLP & Mergers; replicated on patch/pos/norms). */
  readonly shardedWeightParamsPerRank: number;
  readonly replicatedWeightParamsPerRank: number;
  readonly weightsPerRankBytes: number;
  /** Total unsharded ViT + Merger weight bytes (BF16/FP16). */
  readonly weightsTotalBytes: number;
  /** Estimated ViT forward peak activation delta during profile_run / reference image batch [D]. */
  readonly activationPeakBytes: number;
  /** Per-image visual token & EC-Cache footprint at `referenceImageEdge x referenceImageEdge`. */
  readonly referenceImageEdge: number;
  readonly rawPatchesPerImage: number;
  readonly visualTokensPerImage: number;
  readonly ecEmbeddingBytesPerToken: number;
  readonly ecBytesPerImage: number;
  /** Additional DeepStack multi-layer feature bytes per image when `deepstackVisualIndexes` is non-empty. */
  readonly deepstackExtraBytesPerImage: number;
  /** Reserved NPU EncoderCacheManager / ECMemcacheConnector pool bytes at `ecCacheBudgetTokens`. */
  readonly ecCacheBudgetTokens: number;
  readonly ecCachePoolBytes: number;
  /** Total per-rank HBM delta added when `includedInBudget === true` (weights + activation + EC-Cache). */
  readonly totalPerRankHbmDeltaBytes: number;
  /** Total E->P visual transfer bytes per reference image (`ecBytesPerImage + deepstackExtraBytesPerImage`). */
  readonly epdTransferBytesPerImage: number;
  /** Comparison: full-model LLM KV bytes for the same `visualTokensPerImage` tokens (null if unavailable). */
  readonly equivalentLlmKvBytesPerImage: number | null;
  /** Ratio `equivalentLlmKvBytesPerImage / epdTransferBytesPerImage` showing EPD transfer savings. */
  readonly epdKvToEcTransferRatio: number | null;
  readonly evidenceNote: string;
}

export function computeVisionEncoderLedger(
  vision: VisionEncoderSpec,
  options: VisionEncoderLedgerOptions,
): VisionEncoderLedger {
  const tp = Math.max(1, Math.trunc(options.tpSize));
  const elemBytes = options.floatElemBytes ?? 2;
  const ppStageIndex = options.ppStageIndex ?? 0;
  const skippedForDecodePool = Boolean(options.skippedForDecodePool);
  const effectiveIncluded = Boolean(options.includeInBudget && !skippedForDecodePool && ppStageIndex === 0);

  const depth = Math.max(1, vision.depth);
  const h = Math.max(1, vision.hiddenSize);
  const inter = Math.max(1, vision.intermediateSize);
  const outH = Math.max(1, vision.outHiddenSize);
  const patch = Math.max(1, vision.patchSize);
  const merge = Math.max(1, vision.spatialMergeSize);
  const temporal = Math.max(1, vision.temporalPatchSize);
  const channels = Math.max(1, vision.inChannels);
  const deepstackCount = vision.deepstackVisualIndexes?.length ?? 0;

  // 1. Patch embedding (3D Conv kernel + bias) + learned 2D position embeddings (replicated across TP)
  const patchEmbedParams = channels * temporal * patch * patch * h + h;
  const posEmbedParams = (vision.numPositionEmbeddings ?? 0) * h;
  const patchAndPosParams = patchEmbedParams + posEmbedParams;

  // 2. ViT transformer blocks:
  //    - Sharded across TP: QKV (3 * h * h) + O (h * h) + MLP (2 or 3 * h * inter)
  //    - Replicated across TP: 2 LayerNorms/RMSNorms (4 * h) + QKV/O/MLP biases (4 * h + inter + h)
  const mlpMatrixCount = vision.mlpGateUp ? 3 : 2;
  const perLayerSharded = 4 * h * h + mlpMatrixCount * h * inter;
  const perLayerReplicated = 9 * h + inter;
  const vitBlockParams = depth * (perLayerSharded + perLayerReplicated);

  // 3. Spatial PatchMerger / Projector:
  //    Merges merge^2 patches -> hidden_merged = h * merge^2 -> linear_fc1(merged -> merged) + linear_fc2(merged -> outH) + norm
  const mergedDim = h * merge * merge;
  const singleMergerSharded = mergedDim * mergedDim + mergedDim * outH;
  const singleMergerReplicated = 2 * mergedDim + outH;
  const mergerProjectorParams = singleMergerSharded + singleMergerReplicated;

  // 4. Qwen3-VL DeepStack visual mergers (one per deepstack_visual_indexes entry, e.g. [8, 16, 24])
  const deepstackMergerSharded = deepstackCount * singleMergerSharded;
  const deepstackMergerReplicated = deepstackCount * singleMergerReplicated;
  const deepstackMergerParams = deepstackMergerSharded + deepstackMergerReplicated;

  const totalVisionParams =
    patchAndPosParams + vitBlockParams + mergerProjectorParams + deepstackMergerParams;

  const totalShardedParams = depth * perLayerSharded + singleMergerSharded + deepstackMergerSharded;
  const totalReplicatedParams =
    patchAndPosParams + depth * perLayerReplicated + singleMergerReplicated + deepstackMergerReplicated;

  const shardedWeightParamsPerRank = Math.ceil(totalShardedParams / tp);
  const replicatedWeightParamsPerRank = totalReplicatedParams;
  const weightsTotalBytes = Math.round(totalVisionParams * elemBytes);
  const weightsPerRankBytes =
    ppStageIndex === 0 && !skippedForDecodePool
      ? Math.round((shardedWeightParamsPerRank + replicatedWeightParamsPerRank) * elemBytes)
      : 0;

  // 5. Reference image visual tokens & EC-Cache footprint
  const referenceImageEdge = Math.max(
    patch * merge,
    Math.trunc(options.referenceImageEdge ?? vision.defaultImageSize ?? DEFAULT_VISION_REFERENCE_IMAGE_EDGE),
  );
  const gridSide = Math.ceil(referenceImageEdge / patch);
  const rawPatchesPerImage = gridSide * gridSide;
  const mergedSide = Math.max(1, Math.ceil(gridSide / merge));
  const visualTokensPerImage = mergedSide * mergedSide;
  const ecEmbeddingBytesPerToken = outH * elemBytes;
  const ecBytesPerImage = visualTokensPerImage * ecEmbeddingBytesPerToken;
  const deepstackExtraBytesPerImage = deepstackCount * ecBytesPerImage;
  const epdTransferBytesPerImage = ecBytesPerImage + deepstackExtraBytesPerImage;

  // 6. ViT forward peak activation delta (bounded single-image patch sequence working buffers, sharded on TP for MLP/QKV)
  //    FlashAttention avoids O(s^2) materialization: peak holds residual + QKV/MLP activations (~ (6*h + 2*inter/tp) per patch).
  const activationBytesPerPatch = (4 * h + (2 * h + 2 * inter) / tp) * elemBytes;
  const activationPeakBytes =
    ppStageIndex === 0 && !skippedForDecodePool
      ? Math.round(rawPatchesPerImage * activationBytesPerPatch)
      : 0;

  // 7. NPU EC-Cache pool reservation (replicated embedding buffer per TP rank when active on PP-0).
  //    When DeepStack visual branches are present (e.g. Qwen3-VL [8, 16, 24]), vLLM concatenates
  //    (1 + deepstackCount) visual feature vectors per token in the encoder cache.
  const ecCacheBudgetTokens = Math.max(
    visualTokensPerImage,
    Math.trunc(options.ecCacheBudgetTokens ?? DEFAULT_EC_CACHE_BUDGET_TOKENS),
  );
  const ecCachePoolBytes =
    ppStageIndex === 0 && !skippedForDecodePool
      ? ecCacheBudgetTokens * ecEmbeddingBytesPerToken * (1 + deepstackCount)
      : 0;

  const totalPerRankHbmDeltaBytes = weightsPerRankBytes + activationPeakBytes + ecCachePoolBytes;

  const equivalentLlmKvBytesPerImage =
    options.llmKvBytesForTokens !== undefined
      ? Math.round(options.llmKvBytesForTokens(visualTokensPerImage)) || null
      : options.llmKvBytesPerTokenGlobal !== undefined && options.llmKvBytesPerTokenGlobal > 0
        ? Math.round(visualTokensPerImage * options.llmKvBytesPerTokenGlobal)
        : null;
  const epdKvToEcTransferRatio =
    equivalentLlmKvBytesPerImage !== null && epdTransferBytesPerImage > 0
      ? Math.round((equivalentLlmKvBytesPerImage / epdTransferBytesPerImage) * 100) / 100
      : null;

  const tpNote = tp > 1 ? `ViT 注意力/MLP 按 TP=${tp} 切分，Patch/Pos/Norm 跨 TP 复制` : "单卡全量驻留 ViT";
  const dsNote = deepstackCount > 0 ? `含 ${deepstackCount} 路 DeepStack 融合投影` : "单路空间 Merger";
  const evidenceNote = skippedForDecodePool
    ? `PD Decode 池不执行视觉编码器，已跳过 ViT 权重与 EC-Cache 计费（由 Prefill / 独立 E 池承担，单图 ${referenceImageEdge}² 产出 ${visualTokensPerImage} 视觉槽）`
    : `${vision.modelType} ViT（${depth} 层, H=${h}, patch=${patch}, ${merge}×${merge} merge, ${dsNote}）保持浮点 ${elemBytes * 8}b 权重；${tpNote}；参考 ${referenceImageEdge}² 图像 = ${visualTokensPerImage} 视觉槽，EC-Cache 预算 ${ecCacheBudgetTokens.toLocaleString()} 槽`;

  return {
    includedInBudget: effectiveIncluded,
    skippedForDecodePool,
    modelType: vision.modelType,
    depth,
    hiddenSize: h,
    outHiddenSize: outH,
    patchSize: patch,
    spatialMergeSize: merge,
    deepstackBranchCount: deepstackCount,
    patchAndPosParams,
    vitBlockParams,
    mergerProjectorParams,
    deepstackMergerParams,
    totalVisionParams,
    shardedWeightParamsPerRank,
    replicatedWeightParamsPerRank,
    weightsPerRankBytes,
    weightsTotalBytes,
    activationPeakBytes,
    referenceImageEdge,
    rawPatchesPerImage,
    visualTokensPerImage,
    ecEmbeddingBytesPerToken,
    ecBytesPerImage,
    deepstackExtraBytesPerImage,
    ecCacheBudgetTokens,
    ecCachePoolBytes,
    totalPerRankHbmDeltaBytes,
    epdTransferBytesPerImage,
    equivalentLlmKvBytesPerImage,
    epdKvToEcTransferRatio,
    evidenceNote,
  };
}

/** Convenience helper to check whether a ModelSpec carries structured ViT specs for opt-in accounting. */
export function hasStructuredVisionEncoder(
  spec: ModelSpec,
): spec is ModelSpec & { visionSpec: VisionEncoderSpec } {
  return Boolean(spec.visionSpec && spec.visionSpec.depth > 0 && spec.visionSpec.hiddenSize > 0);
}
