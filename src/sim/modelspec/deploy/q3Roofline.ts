import { mlaSlotBytes, mlaSlotFormula } from "../analyze";
import type { KvCacheDtype } from "../precisions";
import { getWeightPrecisionSpec, isNativeFloat } from "../precisions";
import { getPerRankKvHeadLayout } from "../rankProjections";
import { attnQDim, type ModelSpec } from "../types";
import { getMoeInfo } from "./presetsGate";
import type { WeightBreakdownResult } from "./q1Weights";
import type { PerRankKvAndStateResult } from "./q2Capacity";
import { type AscendCalcCardSpec, MIB, type RooflineAnalysis, type WeightPrecision } from "./types";

export function gemmArithmeticIntensity(
  M: number,
  K: number,
  N: number,
  actInBytes: number,
  weightBytes: number,
  actOutBytes: number,
): number {
  const flops = 2 * M * K * N;
  const bytes = M * K * actInBytes + K * N * weightBytes + M * N * actOutBytes;
  return bytes > 0 ? flops / bytes : 0;
}

export function computeRoofline(params: {
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  weightInfo: WeightBreakdownResult;
  weightPrecision: WeightPrecision;
  kvElemBytes: number;
  kvCacheDtype?: KvCacheDtype | undefined;
  kvState: PerRankKvAndStateResult;
  tpSize: number;
  dpSize: number;
  pcpSize: number;
  dcpSize: number;
  epWorldSize: number;
  enableEp: boolean;
  prefillTokens: number;
  decodeBatchSize: number;
  decodeContextLen: number;
}): RooflineAnalysis {
  const {
    spec,
    card,
    weightInfo,
    weightPrecision,
    kvElemBytes,
    kvState,
    tpSize,
    dpSize,
    pcpSize,
    dcpSize,
    epWorldSize,
    enableEp,
    prefillTokens,
    decodeBatchSize,
    decodeContextLen,
  } = params;
  const a = kvState.primaryFullAttn;
  const moe = getMoeInfo(spec);
  const hasMla = kvState.localMlaLayerCount > 0;
  const hasCsa2 = kvState.localDsaLayerCount > 0;
  const hasKda = kvState.localLinearLayerCount > 0;

  const isStaticW8a8UnquantMoe = moe.isMoe && weightPrecision === "w8a8";
  const linearWBytes = weightInfo.effectiveLinearElemBytes;
  const actOutBytes = 2;

  // 1. Attention / Dense Linear execution precision (e.g. INT8 for static w8a8 q_proj)
  let linearPeakTflops: number;
  let linearPrecisionLabel: string;
  let linearActInBytes = 2;
  if (isNativeFloat(weightPrecision) && card.supportsNativeFp8) {
    linearPeakTflops = weightPrecision === "mxfp4" ? card.peakMxfp4Tflops! : card.peakFp8Tflops!;
    linearPrecisionLabel =
      getWeightPrecisionSpec(weightPrecision).shortLabel +
      (weightPrecision !== "mxfp4" && card.id === "950pr-128g" ? " Cube+Vector" : " Cube");
    linearActInBytes = 1;
  } else if (linearWBytes <= 1.05 && weightPrecision === "fp8_block" && card.supportsNativeFp8) {
    linearPeakTflops = card.peakFp8Tflops ?? card.peakInt8Tops;
    linearPrecisionLabel = card.id === "950pr-128g" ? "MXFP8 / FP8 Cube+Vector" : "MXFP8 / FP8 Cube";
    linearActInBytes = 1;
  } else if (linearWBytes <= 1.05) {
    linearPeakTflops = card.peakInt8Tops;
    linearPrecisionLabel = linearWBytes < 1 ? "W4A8 / INT8 Cube" : "INT8 W8A8 Cube";
    if (card.id === "950pr-128g") linearPrecisionLabel += "+Vector";
    linearActInBytes = 1;
  } else {
    linearPeakTflops = card.peakBf16Tflops ?? card.peakFp16Tflops;
    linearPrecisionLabel = card.supportsBf16 ? "BF16/FP16 Cube" : "FP16 Cube";
    linearActInBytes = 2;
  }
  const prefillRidgePointFlopsPerByte = (linearPeakTflops * 1000) / card.hbmBandwidthGBs;

  // 2. Decode Linear / MoE Expert execution precision (BF16/FP16 when static w8a8 leaves MoE experts unquantized)
  const decodeWBytes = isStaticW8a8UnquantMoe ? 2 : linearWBytes;
  const decodeActInBytes = isStaticW8a8UnquantMoe ? 2 : linearActInBytes;
  const peakComputeTflops = isStaticW8a8UnquantMoe
    ? (card.peakBf16Tflops ?? card.peakFp16Tflops)
    : linearPeakTflops;
  const computePrecisionLabel = isStaticW8a8UnquantMoe
    ? card.supportsBf16
      ? "BF16/FP16 Cube（MoE 专家未量化；注意力 Linear 为 INT8）"
      : "FP16 Cube（MoE 专家未量化；注意力 Linear 为 INT8）"
    : linearPrecisionLabel;
  const ridgePointFlopsPerByte = (peakComputeTflops * 1000) / card.hbmBandwidthGBs;

  // Representative per-rank linear GEMM shapes (actual TP-sharded Q / MLP / expert dims, never clamped up to hidden size)
  const K = spec.hidden;
  const localQProjN =
    a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined)
      ? Math.max(1, Math.round((a.numHeads / tpSize) * ((a.qkNopeHeadDim ?? 128) + (a.qkRopeHeadDim ?? 64))))
      : a.kind === "linear_kda"
        ? Math.max(
            1,
            Math.round(((a.linearNumKeyHeads ?? a.numHeads) / tpSize) * (a.linearKeyHeadDim ?? a.headDim)),
          )
        : Math.max(1, Math.round(attnQDim(a) / tpSize));
  const expertSliceDiv = enableEp ? 1 : tpSize * Math.max(1, dpSize) * Math.max(1, pcpSize);
  const N = moe.isMoe ? Math.max(1, Math.round(moe.moeIntermediate / expertSliceDiv)) : localQProjN;
  const prefillN = localQProjN;

  const prefillIntensityFlopsPerByte = gemmArithmeticIntensity(
    prefillTokens,
    K,
    prefillN,
    linearActInBytes,
    linearWBytes,
    actOutBytes,
  );
  const prefillRegime =
    prefillIntensityFlopsPerByte >= prefillRidgePointFlopsPerByte ? "compute-bound" : "memory-bound";

  const localExpertsPerRank = moe.isMoe
    ? enableEp
      ? Math.ceil(moe.numExperts / epWorldSize)
      : moe.numExperts
    : null;

  // MoE router dilution: (DP × B × topK) / E_total rows per expert on average; touched experts process >= 1 row
  const moeRouterDilutedRows = moe.isMoe ? (dpSize * decodeBatchSize * moe.topK) / moe.numExperts : null;
  const decodeLinearMEff = moe.isMoe ? Math.max(1, moeRouterDilutedRows!) : decodeBatchSize;

  const decodeLinearIntensityFlopsPerByte = gemmArithmeticIntensity(
    decodeLinearMEff,
    K,
    N,
    decodeActInBytes,
    decodeWBytes,
    actOutBytes,
  );
  const decodeLinearRegime =
    decodeLinearIntensityFlopsPerByte >= ridgePointFlopsPerByte ? "compute-bound" : "memory-bound";

  const safeDcp = Math.max(1, dcpSize);
  const localNumHeads = Math.max(1, a.numHeads / tpSize);
  // Under DCP > 1, decode attention all_gathers Q heads across the DCP group before attending to local sequence-sharded KV
  const effectiveAttnQHeads = Math.min(a.numHeads, localNumHeads * safeDcp);
  const { localKvHeads } = getPerRankKvHeadLayout(a, tpSize);
  const gqaGroupSize = hasMla ? effectiveAttnQHeads : effectiveAttnQHeads / localKvHeads;
  const sparseTopK = hasCsa2 ? (a.sparseTopK ?? 2048) : null;
  const effectiveDecodeContextLen =
    sparseTopK !== null ? Math.min(decodeContextLen, sparseTopK) : decodeContextLen;

  let decodeKvAttnIntensityFlopsPerByte: number;
  let attentionModeLabel: string;
  if (hasMla) {
    // MLA Decode matrix absorption (mlapo): W_UK absorbed into Q, W_UV into O; all effective Q heads share 1 latent vector (kv_lora_rank + qk_rope_head_dim)
    const kvLora = a.kvLoraRank ?? 512;
    const qkRope = a.qkRopeHeadDim ?? 64;
    decodeKvAttnIntensityFlopsPerByte =
      (2 * effectiveAttnQHeads * (2 * kvLora + qkRope)) /
      mlaSlotBytes(a, kvElemBytes, undefined, params.kvCacheDtype);
    attentionModeLabel = hasCsa2
      ? `CSA2 稀疏 MLA 吸收 (top-${sparseTopK})`
      : `MLA 矩阵吸收 mlapo (${effectiveAttnQHeads} Q头共享单潜向量)`;
  } else if (hasKda && kvState.localFullAttnLayerCount === 0) {
    // Pure linear/KDA recurrent state update S_t = alpha * S_{t-1} + k_t v_t^T (read + write S in FP32)
    const lin = kvState.firstLinearAttn ?? a;
    const stateElem = lin.linearStateDtypeBytes ?? 4;
    decodeKvAttnIntensityFlopsPerByte = 4 / (2 * stateElem);
    attentionModeLabel = `${lin.linearVariant === "gdn" ? "GDN" : "KDA"} 纯线性递推态 (O(1))`;
  } else {
    decodeKvAttnIntensityFlopsPerByte = (2 * gqaGroupSize) / kvElemBytes;
    attentionModeLabel = hasCsa2
      ? `CSA2 稀疏 GQA (top-${sparseTopK})`
      : hasKda
        ? `${kvState.firstLinearAttn?.linearVariant === "gdn" ? "GDN" : "KDA"} + GQA 混合 (全注意组=${gqaGroupSize})`
        : `GQA Decode KV (组=${gqaGroupSize})`;
  }

  const decodeKvAttnRegime =
    decodeKvAttnIntensityFlopsPerByte >= ridgePointFlopsPerByte ? "compute-bound" : "memory-bound";

  // Decode HBM traffic per step:
  // - CSA2/DSA: main KV read drops to Math.min(decodeContextLen, indexTopk) + full-context lightweight indexer scan
  // - SWA / compressedIndexer (e.g. Hy4-flash): compute exact per-layer read windows & compressed index ratios
  // - Looped models (e.g. GLM-5.4 executionSchedule): scale runtime pass traffic by totalSteps / numLayers
  const hasPerLayerSwaOrCompressed = spec.layers.some(
    (l) =>
      (l.attention.slidingWindow !== undefined && !l.attention.v4 && !l.attention.v41) ||
      l.attention.compressedIndexer !== undefined ||
      l.attention.kvSharedFrom !== undefined,
  );
  const loopPassMultiplier =
    spec.executionSchedule && spec.executionSchedule.cycles > 1 && spec.numLayers > 0
      ? spec.executionSchedule.totalSteps / spec.numLayers
      : 1;
  let mainKvTraffic: number;
  let indexerTraffic: number;
  if (hasPerLayerSwaOrCompressed) {
    let perTokWeightedMain = 0;
    let perTokWeightedIdx = 0;
    for (const l of spec.layers) {
      const la = l.attention;
      if (la.kind === "linear_kda") continue;
      const srcA = la.kvSharedFrom !== undefined ? (spec.layers[la.kvSharedFrom]?.attention ?? la) : la;
      const mainSlot =
        srcA.kvLoraRank !== undefined
          ? mlaSlotBytes(srcA, kvElemBytes, undefined, params.kvCacheDtype) / safeDcp
          : (2 * getPerRankKvHeadLayout(srcA, tpSize).localKvDim * kvElemBytes) / safeDcp;
      const layerLen = la.slidingWindow
        ? Math.min(decodeContextLen, la.slidingWindow)
        : la.sparseTopK
          ? Math.min(decodeContextLen, la.sparseTopK)
          : decodeContextLen;
      perTokWeightedMain += layerLen * mainSlot;
      if (la.kind === "dsa" && la.reusedIndexFrom === undefined) {
        if (la.compressedIndexer) {
          perTokWeightedIdx +=
            (decodeContextLen / la.compressedIndexer.ratio) *
            la.compressedIndexer.dim *
            (la.indexerKvElemBytes ?? 2);
        } else {
          const idxElem = la.indexerKvElemBytes ?? 2;
          const idxDim = la.indexHeadDim ?? 128;
          perTokWeightedIdx += (decodeContextLen / Math.max(1, la.indexKpool ?? 1)) * idxDim * idxElem;
        }
      }
    }
    const localLayerScale =
      spec.numLayers > 0
        ? kvState.localFullAttnLayerCount /
          Math.max(1, spec.layers.filter((l) => l.attention.kind !== "linear_kda").length)
        : 1;
    mainKvTraffic = decodeBatchSize * perTokWeightedMain * localLayerScale;
    indexerTraffic = decodeBatchSize * perTokWeightedIdx * localLayerScale;
  } else {
    mainKvTraffic = decodeBatchSize * effectiveDecodeContextLen * kvState.perTokenMainKvBytes;
    indexerTraffic = hasCsa2 ? decodeBatchSize * decodeContextLen * kvState.perTokenIndexerKvBytes : 0;
  }
  const linearStateTraffic = hasKda ? decodeBatchSize * kvState.perSeqFixedLinearStateBytes * 2 : 0; // read + write recurrent state S
  const decodeKvTrafficBytesPerStep = Math.round(
    (mainKvTraffic + indexerTraffic + linearStateTraffic) * loopPassMultiplier,
  );

  // Batch-level per-rank HBM weight traffic in one Decode step:
  // For MoE, activeWeightBytesPerRank reflects a single global token's expected local experts,
  // whereas a batch of N = dp * pcp * decodeBatchSize global tokens touches U(N) = 1 - (1 - topK/E)^N of local routed experts.
  let decodeWeightTrafficBytesPerStep = weightInfo.activeWeightBytesPerRank;
  if (moe.isMoe && moe.numExperts > 0 && moe.topK > 0) {
    const wa = weightInfo.anatomy;
    const routedBaseBytes = wa.routedExpertBytes;
    if (routedBaseBytes > 0) {
      const totalQuantPool =
        routedBaseBytes + wa.eplbRedundantBytes + wa.attentionBytes + wa.denseMlpBytes + wa.sharedExpertBytes;
      const routedScaleBytes =
        totalQuantPool > 0 ? wa.quantScaleBytes * (routedBaseBytes / totalQuantPool) : 0;
      const residentRoutedBytes = routedBaseBytes + routedScaleBytes;
      const singleTokRoutedBytes = residentRoutedBytes * Math.min(1, moe.topK / moe.numExperts);
      const nonRoutedActiveBytes = Math.max(0, weightInfo.activeWeightBytesPerRank - singleTokRoutedBytes);
      const globalTokens = Math.max(1, dpSize) * Math.max(1, pcpSize) * Math.max(1, decodeBatchSize);
      const touchedFrac = 1 - (1 - Math.min(1, moe.topK / moe.numExperts)) ** globalTokens;
      decodeWeightTrafficBytesPerStep = Math.round(nonRoutedActiveBytes + residentRoutedBytes * touchedFrac);
    }
  }
  if (loopPassMultiplier > 1) {
    const embedBytes = weightInfo.anatomy.embedLmHeadBytes;
    const layerWeightTraffic = Math.max(0, decodeWeightTrafficBytesPerStep - embedBytes);
    decodeWeightTrafficBytesPerStep = Math.round(embedBytes + layerWeightTraffic * loopPassMultiplier);
  }

  const prefillAchievedTflops = Math.min(
    linearPeakTflops,
    (prefillIntensityFlopsPerByte * card.hbmBandwidthGBs) / 1000,
  );
  const decodeLinearAchievedTflops = Math.min(
    peakComputeTflops,
    (decodeLinearIntensityFlopsPerByte * card.hbmBandwidthGBs) / 1000,
  );
  const decodeKvAttnAchievedTflops = Math.min(
    peakComputeTflops,
    (decodeKvAttnIntensityFlopsPerByte * card.hbmBandwidthGBs) / 1000,
  );
  const maxPeakComputeTflops = Math.max(linearPeakTflops, peakComputeTflops);
  const hasSplitStagePrecision = Math.abs(prefillRidgePointFlopsPerByte - ridgePointFlopsPerByte) > 1e-6;

  const notes: string[] = [
    hasSplitStagePrecision
      ? `分阶段有效脊点：Prefill 注意力/稠密线性层 I_ridge = ${linearPeakTflops} T / ${(card.hbmBandwidthGBs / 1000).toFixed(2)} TB/s = ${prefillRidgePointFlopsPerByte.toFixed(1)} FLOP/B（${linearPrecisionLabel}）；Decode MoE 专家 I_ridge = ${peakComputeTflops} T / ${(card.hbmBandwidthGBs / 1000).toFixed(2)} TB/s = ${ridgePointFlopsPerByte.toFixed(1)} FLOP/B（BF16/FP16 Cube）。`
      : `硬件脊点 I_ridge = ${peakComputeTflops} T / ${(card.hbmBandwidthGBs / 1000).toFixed(2)} TB/s = ${ridgePointFlopsPerByte.toFixed(1)} FLOP/B（${computePrecisionLabel}）。`,
  ];
  if (hasMla) {
    notes.push(
      `MLA Decode 矩阵吸收（mlapo）：${safeDcp > 1 ? `DCP=${safeDcp} 沿头维 all_gather Q 后单卡以 ${effectiveAttnQHeads} 个 Q 头` : `单卡 ${localNumHeads} 个 Q 头`}共用 1 份潜向量 ${mlaSlotFormula(a, kvElemBytes, params.kvCacheDtype)}，注意力算术强度跃升至 ${decodeKvAttnIntensityFlopsPerByte.toFixed(1)} FLOP/B（远高于 GQA 的 4–8 FLOP/B）；${safeDcp > 1 ? `已启用 DCP=${safeDcp} 沿序列轴切分潜向量 KV。` : `注意 TP=${tpSize} 无法切分单潜向量头，每卡均持完整潜向量副本，开启 DCP>1 可减半读取。`}`,
    );
  } else {
    notes.push(
      `GQA Decode KV 读取强度锁定在 2 × (${effectiveAttnQHeads}/${localKvHeads}) / ${kvElemBytes}B = ${decodeKvAttnIntensityFlopsPerByte.toFixed(1)} FLOP/B${safeDcp > 1 ? `（DCP=${safeDcp} 沿头维 all_gather Q 将单卡历史注意力 Q 头从 ${localNumHeads} 扩至 ${effectiveAttnQHeads}）` : tpSize > a.numKvHeads ? `（TP=${tpSize} > KV头=${a.numKvHeads} 触发 KV 头复制，单卡有效分组从 ${a.numHeads / Math.max(1, a.numKvHeads)} 降至 ${gqaGroupSize}）` : ""}，不随并发数 B 增长。`,
    );
  }
  if (hasCsa2 && sparseTopK !== null) {
    const denseTraffic = decodeBatchSize * decodeContextLen * kvState.perTokenMainKvBytes;
    const savingsRatio = decodeKvTrafficBytesPerStep > 0 ? denseTraffic / decodeKvTrafficBytesPerStep : 1;
    notes.push(
      `CSA2/DSA 稀疏读取：主 KV 每步读取上下文从 ${decodeContextLen} 骤降至 min(${decodeContextLen}, ${sparseTopK}) = ${effectiveDecodeContextLen}（叠加全长轻量索引器扫描后，综合带宽压缩约 ${savingsRatio.toFixed(1)}×）。`,
    );
  }
  if (hasKda) {
    notes.push(
      `KDA 混合栈带宽特征：${kvState.localLinearLayerCount} 层线性注意力每步仅读写固定状态 S（单序列 ${(kvState.perSeqFixedLinearStateBytes / MIB).toFixed(2)} MiB，不随上下文长度增长），仅 ${kvState.localFullAttnLayerCount} 层全注意力按 ctx=${decodeContextLen} 扫分页 KV。`,
    );
  }
  if (moe.isMoe && moeRouterDilutedRows !== null) {
    notes.push(
      `MoE 路由稀释：单专家平均行数为 (DP=${dpSize} × B=${decodeBatchSize} × topK=${moe.topK}) / ${moe.numExperts} = ${moeRouterDilutedRows.toFixed(2)} 行（单卡本地 ${localExpertsPerRank} 个专家，活跃专家至少 1 行 → M_eff=${decodeLinearMEff.toFixed(2)}）。`,
    );
  }
  if (weightPrecision === "fp8_block" && (card.family === "A2" || card.family === "A3")) {
    notes.push("注意：原生分块 FP8 在 A2/A3 上被反量化回 2 B BF16，不会获得 1 B 权重右移省带宽增益。");
  }

  return {
    computePrecisionLabel,
    peakComputeTflops,
    hbmBandwidthGBs: card.hbmBandwidthGBs,
    ridgePointFlopsPerByte,
    prefillPrecisionLabel: linearPrecisionLabel,
    prefillPeakComputeTflops: linearPeakTflops,
    prefillRidgePointFlopsPerByte,
    prefillAchievedTflops,
    decodePeakComputeTflops: peakComputeTflops,
    decodeRidgePointFlopsPerByte: ridgePointFlopsPerByte,
    decodeLinearAchievedTflops,
    decodeKvAttnAchievedTflops,
    maxPeakComputeTflops,
    prefillTokens,
    prefillIntensityFlopsPerByte,
    prefillRegime,
    decodeBatchSize,
    decodeLinearMEff,
    moeRouterDilutedRows,
    localExpertsPerRank,
    decodeLinearIntensityFlopsPerByte,
    decodeLinearRegime,
    gqaGroupSize,
    attentionModeLabel,
    decodeKvAttnIntensityFlopsPerByte,
    decodeKvAttnRegime,
    decodeContextLen,
    effectiveDecodeContextLen,
    decodeKvTrafficBytesPerStep,
    decodeWeightTrafficBytesPerStep,
    activeWeightBytesPerRank: weightInfo.activeWeightBytesPerRank,
    evidenceLevel: "D",
    notes,
  };
}
