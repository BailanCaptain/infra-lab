import { mlaSlotBytes, mlaSlotFormula } from "../analyze";
import { cedRows } from "../deepseekV41";
import { expectedExpertCoverage, layerVisitCount } from "../executionSchedule";
import type { KvCacheDtype } from "../precisions";
import { getWeightPrecisionSpec, isNativeFloat } from "../precisions";
import { getPerRankKvHeadLayout } from "../rankProjections";
import { attnQDim, type LayerSpec, type ModelSpec } from "../types";
import { decodeKvReadPerSeq, kpoolDecodeRows } from "./decodeKvTraffic";
import { getMoeInfo } from "./presetsGate";
import { computeLinearScaleBytes, type WeightBreakdownResult } from "./q1Weights";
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
  /** Layers of the inspected (bottleneck) PP stage; defaults to the whole model. */
  stageLayers?: readonly LayerSpec[];
  /** Recurrent-state shards (`linearShards`); defaults to TP. */
  stateShards?: number;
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
  const recurrent = kvState.firstLinearAttn?.linearVariant === "gdn" ? "GDN" : "KDA";
  const ced = a.isKvSource !== undefined ? cedRows(a, card.family === "A5") : null;

  const isStaticW8a8UnquantMoe = moe.isMoe && weightPrecision === "w8a8";
  const linearWBytes = weightInfo.effectiveLinearElemBytes;
  const actOutBytes = 2;

  // 1. Attention / Dense Linear execution precision (e.g. INT8 for static w8a8 q_proj)
  let linearPeakTflops: number;
  let linearPrecisionLabel: string;
  let linearActInBytes = 2;
  // Top-level native precision, or the dominant per-tensor tier of a quant_model_description on A5.
  const gemmNative = isNativeFloat(weightPrecision) ? weightPrecision : weightInfo.gemmNativeFloat;
  if (gemmNative && card.supportsNativeFp8) {
    linearPeakTflops = gemmNative === "mxfp4" ? card.peakMxfp4Tflops! : card.peakFp8Tflops!;
    linearPrecisionLabel =
      getWeightPrecisionSpec(gemmNative).shortLabel +
      (gemmNative !== "mxfp4" && card.id === "950pr-128g" ? " Cube+Vector" : " Cube");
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

  const globalTokens = dpSize * pcpSize * decodeBatchSize;
  const moeRouterDilutedRows = moe.isMoe ? (globalTokens * moe.topK) / moe.numExperts : null;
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
  const sparseTopK = hasCsa2
    ? (a.sparseTopK ?? 2048)
    : a.qsa
      ? a.qsa.budget
      : a.msa
        ? a.msa.topK * a.msa.block
        : null;
  const kpool = kpoolDecodeRows(a, decodeContextLen);
  const effectiveDecodeContextLen =
    kpool?.mainTokens ?? (sparseTopK !== null ? Math.min(decodeContextLen, sparseTopK) : decodeContextLen);

  let decodeKvAttnIntensityFlopsPerByte: number;
  let attentionModeLabel: string;
  if (ced) {
    // Global source attention, QK and AV over the same vector. The local
    // window uses a different ABI, accounted separately in kvRead below.
    const width = a.kvHeadDim ?? a.headDim;
    decodeKvAttnIntensityFlopsPerByte = (4 * effectiveAttnQHeads * width) / ced.main;
    attentionModeLabel = `CED 全局共享 KV（Top-${sparseTopK}）`;
  } else if (hasMla) {
    // MLA Decode matrix absorption (mlapo): W_UK absorbed into Q, W_UV into O; all effective Q heads share 1 latent vector (kv_lora_rank + qk_rope_head_dim)
    const kvLora = a.kvLoraRank ?? 512;
    const qkRope = a.qkRopeHeadDim ?? 64;
    decodeKvAttnIntensityFlopsPerByte =
      (2 * effectiveAttnQHeads * (2 * kvLora + qkRope)) /
      mlaSlotBytes(a, kvElemBytes, undefined, params.kvCacheDtype);
    attentionModeLabel = hasCsa2
      ? `${hasKda ? `${recurrent} 混合栈的 ` : ""}DSA 主 KV（Top-${sparseTopK}）`
      : `MLA 矩阵吸收 mlapo (${effectiveAttnQHeads} Q头共享单潜向量)`;
  } else if (hasKda && kvState.localFullAttnLayerCount === 0) {
    // Pure linear/KDA recurrent state update S_t = alpha * S_{t-1} + k_t v_t^T (read + write S in FP32)
    const lin = kvState.firstLinearAttn ?? a;
    const stateElem = lin.linearStateDtypeBytes ?? 4;
    decodeKvAttnIntensityFlopsPerByte = 4 / (2 * stateElem);
    attentionModeLabel = `${lin.linearVariant === "gdn" ? "GDN" : "KDA"} 纯线性递推态 (O(1))`;
  } else {
    decodeKvAttnIntensityFlopsPerByte = (2 * gqaGroupSize) / (a.qsa ? 2 : kvElemBytes);
    attentionModeLabel = hasCsa2
      ? `CSA2 稀疏 GQA (top-${sparseTopK})`
      : hasKda
        ? `${recurrent} 混合栈的 ${a.qsa ? "QSA" : "GQA"} 主 KV（组=${gqaGroupSize}）`
        : `${a.msa ? "MSA" : "GQA"} Decode KV (组=${gqaGroupSize})`;
  }

  const decodeKvAttnRegime =
    decodeKvAttnIntensityFlopsPerByte >= ridgePointFlopsPerByte ? "compute-bound" : "memory-bound";

  // Decode HBM traffic per step, summed per executed layer of the inspected PP stage
  // (decoupled from unified allocator page padding in q2Capacity):
  // - sliding windows, DSA / QSA / MSA sparse budgets cap each layer's main KV rows,
  // - index owners scan complete pools or the candidate subset once per visit,
  // - GDN / KDA read and write their O(1) recurrent state,
  // - V4.1 CED: 40 local windows + Top-K reads of the shared compressed sources,
  // - looped checkpoints (GLM-5.4) repeat the looped layers' reads per visit.
  const kvRead = decodeKvReadPerSeq({
    spec,
    ...(params.stageLayers ? { stageLayers: params.stageLayers } : {}),
    tpSize,
    dcpSize,
    stateShards: params.stateShards ?? tpSize,
    kvElemBytes,
    kvCacheDtype: params.kvCacheDtype,
    hardwareFamily: card.family,
    decodeContextLen,
  });
  const decodeKvTrafficBytesPerStep = Math.round(decodeBatchSize * kvRead.totalBytes);

  // A tied tensor has one resident copy but two accesses: input lookup and
  // final vocabulary projection. Bound the lookup by B distinct local rows.
  const { embedding, localVocabRows, outputBytes, layers } = weightInfo.decodeWeights;
  const lookupRows = embedding ? Math.min(decodeBatchSize, localVocabRows) : 0;
  const lookupParams = lookupRows * spec.hidden;
  const lookupBytes = embedding
    ? lookupParams * embedding.elemBytes + computeLinearScaleBytes(lookupParams, spec.hidden, embedding)
    : 0;
  let weightRead = lookupBytes + outputBytes;
  for (const { index, alwaysBytes, routedBytes } of layers) {
    const m = spec.layers[index]!.mlp;
    const coverage = m.kind === "moe" ? expectedExpertCoverage(m.topK, m.numExperts, globalTokens) : 0;
    weightRead += layerVisitCount(spec, index) * (alwaysBytes + routedBytes * coverage);
  }
  const decodeWeightTrafficBytesPerStep = Math.round(weightRead);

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
  if (ced) {
    notes.push(
      `CED 跨层共享 ${a.kvHeadDim ?? a.headDim} 维 K/V，位置通道已包含在向量内。${card.family} 全局主 KV 每行 ${ced.main} B，索引每行 ${ced.index} B，局部滑窗每行 ${ced.swa} B。全局主 KV 的计算强度为 ${decodeKvAttnIntensityFlopsPerByte.toFixed(1)} FLOP/B。`,
    );
  } else if (hasMla) {
    notes.push(
      `MLA 矩阵吸收时，${effectiveAttnQHeads} 个 Q 头共用潜向量 ${mlaSlotFormula(a, kvElemBytes, params.kvCacheDtype)}，主 KV 计算强度为 ${decodeKvAttnIntensityFlopsPerByte.toFixed(1)} FLOP/B。${safeDcp > 1 ? `DCP=${safeDcp} 沿序列轴切分历史。` : `TP=${tpSize} 时每卡保留完整潜向量。`}`,
    );
  } else if (kvState.localFullAttnLayerCount > 0) {
    notes.push(
      `GQA 主 KV 计算强度为 2 × (${effectiveAttnQHeads}/${localKvHeads}) / ${a.qsa ? 2 : kvElemBytes} B = ${decodeKvAttnIntensityFlopsPerByte.toFixed(1)} FLOP/B${safeDcp > 1 ? `（DCP=${safeDcp} 沿头维 all_gather Q 将单卡历史注意力 Q 头从 ${localNumHeads} 扩至 ${effectiveAttnQHeads}）` : tpSize > a.numKvHeads ? `（TP=${tpSize} > KV头=${a.numKvHeads} 触发 KV 头复制，单卡有效分组从 ${a.numHeads / Math.max(1, a.numKvHeads)} 降至 ${gqaGroupSize}）` : ""}，不随并发数 B 增长。`,
    );
  }
  if (sparseTopK !== null) {
    notes.push(
      `稀疏层主 KV 读取预算为 Top-${sparseTopK}${kpool ? "，另读未成池的尾部位置" : ""}，保存容量仍按实际历史长度和窗口计算。本段每序列执行 ${kvRead.indexScans} 次索引扫描，约读 ${(kvRead.indexBytes / MIB).toFixed(2)} MiB 索引。`,
    );
  }
  if (hasKda) {
    notes.push(
      `${recurrent} 的 ${kvState.localLinearLayerCount} 层按序列读写定长状态，每步合计 ${(kvRead.stateBytes / MIB).toFixed(2)} MiB。${kvState.localFullAttnLayerCount ? `另有 ${kvState.localFullAttnLayerCount} 层按各自的注意力机制读取历史。` : ""}`,
    );
  }
  if (moe.isMoe && moeRouterDilutedRows !== null) {
    notes.push(
      `按均匀独立路由估算，DP × PCP × B = ${globalTokens} 个 token，每个专家平均处理 ${moeRouterDilutedRows.toFixed(2)} 行（本地最多 ${localExpertsPerRank} 个专家，M_eff=${decodeLinearMEff.toFixed(2)}）。`,
    );
  }
  notes.push(
    `按容量瓶颈 PP 段的单卡估算主干权重读取。${pcpSize > 1 ? "词表按 TP × PCP 切分。" : ""}输入词表按最多 ${lookupRows} 行查表，输出词表按完整本地投影计，层权重和量化尺度按实际执行次数累计。未计缓存命中及草稿推理。`,
  );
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
