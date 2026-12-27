import { analyzeParams, type ParamBreakdown } from "../modelspec/analyze";
import { type DeployPlanReport, GIB } from "../modelspec/deployCalculator";
import { residentCapacity } from "../modelspec/kvAdmission";
import type { PdDeployPlanReport } from "../modelspec/pdDeployCalculator";
import { pdRequestShape } from "../modelspec/pdPayload";
import { replicaPlacement } from "../modelspec/placement";
import { rankMemoryBudget } from "../modelspec/rankMemory";
import type { CudaGraphMode } from "../rules/types";
import type { ParetoMetrics } from "./types";

/** Cross-node HCCL / RoCE effective link bandwidth per rank (GB/s). */
const CROSS_NODE_ROCE_GBS = 25;

/** Exploratory efficiency assumptions. Neither measured service rates nor percentile estimates. */
const PREFILL_MFU_BY_GRAPH: Readonly<Record<CudaGraphMode, number>> = {
  FULL: 0.58,
  FULL_DECODE_ONLY: 0.58,
  FULL_AND_PIECEWISE: 0.56,
  PIECEWISE: 0.55,
  NONE: 0.48,
};

const DECODE_HBM_EFF_BY_GRAPH: Readonly<Record<CudaGraphMode, number>> = {
  FULL: 0.78,
  FULL_DECODE_ONLY: 0.78,
  FULL_AND_PIECEWISE: 0.72,
  PIECEWISE: 0.7,
  NONE: 0.58,
};

/** Per-layer host dispatch / ACLGraph replay overhead during decode (milliseconds). */
const DECODE_DISPATCH_MS_PER_LAYER: Readonly<Record<CudaGraphMode, number>> = {
  FULL: 0.012,
  FULL_DECODE_ONLY: 0.014,
  FULL_AND_PIECEWISE: 0.045,
  PIECEWISE: 0.06,
  NONE: 0.16,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Computes exact Stage-7 post-KV safety headroom (GiB) from `evaluateDeployPlan`:
 * unbudgeted HBM (`1 - u`) minus ACLGraph capture pool and HCCL profile-run overlap buffer.
 */
export function computeSafetyHeadroomGiB(plan: DeployPlanReport): number {
  const marginBytes = plan.unbudgetedHeadroomBytes - plan.aclGraphPointBytes - plan.redundancyBufferBytes;
  return round2(marginBytes / GIB);
}

function estimatePrefillAttentionFlops(plan: DeployPlanReport, inputLen: number): number {
  let attnFlops = 0;
  for (const layer of plan.spec.layers) {
    const a = layer.attention;
    if (a.kind === "linear_kda") continue;
    const effSeq = a.kind === "dsa" && a.sparseTopK ? Math.min(inputLen, a.sparseTopK) : inputLen;
    const headDim = a.kind === "mla" ? (a.qkNopeHeadDim ?? 128) + (a.qkRopeHeadDim ?? 64) : a.headDim;
    // Causal self-attention QK^T + PV ≈ 2 * numHeads * headDim * S * S_eff
    attnFlops += 2 * a.numHeads * headDim * inputLen * effSeq;
  }
  return attnFlops;
}

function computeCommOverheadMs(params: {
  plan: DeployPlanReport;
  tokensPerStep: number;
  cardsPerNode: number;
  isDecode: boolean;
}): number {
  const { plan, tokensPerStep, cardsPerNode, isDecode } = params;
  const s = plan.inputSummary;
  const localRanks = s.tpSize * s.ppSize * s.dpSize * s.pcpSize;
  const intraBwBytesPerSec = plan.card.intraNodeLinkGBs * 1e9;
  const linkBwBytesPerSec = s.tpSize > cardsPerNode ? CROSS_NODE_ROCE_GBS * 1e9 : intraBwBytesPerSec;
  const epLinkBwBytesPerSec = localRanks > cardsPerNode ? CROSS_NODE_ROCE_GBS * 1e9 : intraBwBytesPerSec;

  const numLayers = plan.spec.numLayers;
  const hidden = plan.spec.hidden;
  let commMs = 0;

  // 1. TP AllReduce (2 AllReduces per Transformer layer: after Attention o_proj & after FFN/MoE)
  if (s.tpSize > 1) {
    const ringFactor = (2 * (s.tpSize - 1)) / s.tpSize;
    const msgBytes = tokensPerStep * hidden * 2; // BF16/FP16 activations
    const perAllReduceLatencyMs = s.tpSize > cardsPerNode ? 0.045 : 0.012;
    const bwTimeMs = ((ringFactor * msgBytes) / linkBwBytesPerSec) * 1000;
    commMs += 2 * numLayers * (perAllReduceLatencyMs + bwTimeMs);
  }

  // 2. MoE EP All-to-All / MC2 dispatch + combine
  if (plan.isMoe && s.enableEp && s.epWorldSize > 1) {
    const moeLayer = plan.spec.layers.find((l) => l.mlp.kind === "moe");
    const topK = moeLayer && moeLayer.mlp.kind === "moe" ? moeLayer.mlp.topK : 2;
    const moeLayerCount = plan.spec.layers.filter((l) => l.mlp.kind === "moe").length;
    const remoteFraction = (s.epWorldSize - 1) / s.epWorldSize;
    const elemBytes = s.weightPrecision === "bf16" || s.weightPrecision === "fp16" ? 2 : 1;
    const payloadBytes = tokensPerStep * topK * hidden * elemBytes * remoteFraction;
    const perStepSyncMs = isDecode && s.cudagraphMode === "FULL_DECODE_ONLY" ? 0.018 : 0.032;
    const bwTimeMs = ((2 * payloadBytes) / epLinkBwBytesPerSec) * 1000;
    commMs += moeLayerCount * (perStepSyncMs + bwTimeMs);
  }

  // 3. PP stage-to-stage P2P activation handoff
  if (s.ppSize > 1) {
    const p2pBytes = tokensPerStep * hidden * 2;
    const hopBw = localRanks > cardsPerNode ? CROSS_NODE_ROCE_GBS * 1e9 : intraBwBytesPerSec;
    commMs += (s.ppSize - 1) * (0.04 + (p2pBytes / hopBw) * 1000);
  }

  return commMs;
}

function estimateSinglePoolPrefillMs(params: {
  plan: DeployPlanReport;
  paramBreakdown: ParamBreakdown;
  inputLen: number;
  cardsPerNode: number;
}): number {
  const { plan, paramBreakdown, inputLen, cardsPerNode } = params;
  const s = plan.inputSummary;
  // Single-request prefill executes serially across PP stages; only TP parallelizes one request's compute.
  const parallelComputeRanks = Math.max(1, s.tpSize);
  const mfu = PREFILL_MFU_BY_GRAPH[s.cudagraphMode];
  const hbmEff = DECODE_HBM_EFF_BY_GRAPH[s.cudagraphMode];

  const linearFlops = 2 * paramBreakdown.active * inputLen;
  const attnFlops = estimatePrefillAttentionFlops(plan, inputLen);
  const perRankFlops = (linearFlops + attnFlops) / parallelComputeRanks;

  const achievedFlopsPerSec = Math.max(1e12, plan.roofline.prefillAchievedTflops * 1e12 * mfu);
  const computeMs = (perRankFlops / achievedFlopsPerSec) * 1000;

  // activeWeightBytesPerRank covers 1/PP of layers; traversing all PP stages serially reads s.ppSize stages.
  const weightReadMs =
    ((plan.roofline.activeWeightBytesPerRank * s.ppSize) / (plan.card.hbmBandwidthGBs * 1e9 * hbmEff)) * 1000;
  const commMs = computeCommOverheadMs({
    plan,
    tokensPerStep: inputLen,
    cardsPerNode,
    isDecode: false,
  });

  // Chunked prefill adds tiny per-chunk scheduling overhead when inputLen > maxNumBatchedTokens
  const chunks = Math.max(1, Math.ceil(inputLen / Math.max(256, s.maxNumBatchedTokens)));
  const chunkOverheadMs = (chunks - 1) * 0.45;
  return Math.max(computeMs, weightReadMs) + commMs + chunkOverheadMs;
}

function estimateStepWeightTrafficBytesAcrossPp(plan: DeployPlanReport, tokensPerDpLane: number): number {
  const s = plan.inputSummary;
  const pp = Math.max(1, s.ppSize);
  const firstMoeLayer = plan.spec.layers.find((l) => l.mlp.kind === "moe");
  const slices = plan.fourQuestions.q2Capacity.ppStageSlices;
  const sumAnatomy = (pick: (a: DeployPlanReport["weightAnatomy"]) => number): number =>
    slices && slices.length > 0
      ? slices.reduce((acc, sl) => acc + pick(sl.weightAnatomy), 0)
      : pick(plan.weightAnatomy) * pp;
  if (firstMoeLayer && firstMoeLayer.mlp.kind === "moe") {
    const { numExperts, topK } = firstMoeLayer.mlp;
    const routedBaseBytes = sumAnatomy((a) => a.routedExpertBytes);
    if (routedBaseBytes > 0 && numExperts > 0 && topK > 0) {
      const nonRoutedWeightPool = sumAnatomy((a) => a.attentionBytes + a.denseMlpBytes + a.sharedExpertBytes);
      const totalQuantPool = routedBaseBytes + sumAnatomy((a) => a.eplbRedundantBytes) + nonRoutedWeightPool;
      const totalScaleBytes = sumAnatomy((a) => a.quantScaleBytes);
      const routedScaleBytes = totalQuantPool > 0 ? totalScaleBytes * (routedBaseBytes / totalQuantPool) : 0;
      const nonRoutedScaleBytes =
        totalQuantPool > 0 ? totalScaleBytes * (nonRoutedWeightPool / totalQuantPool) : 0;
      const residentRoutedBytes = routedBaseBytes + routedScaleBytes;
      const nonRoutedBytes =
        slices && slices.length > 0
          ? sumAnatomy(
              (a) =>
                a.attentionBytes +
                a.denseMlpBytes +
                a.sharedExpertBytes +
                a.embedLmHeadBytes +
                a.normRouterBytes,
            ) + nonRoutedScaleBytes
          : Math.max(
              0,
              plan.roofline.activeWeightBytesPerRank * pp -
                residentRoutedBytes * Math.min(1, topK / numExperts),
            );
      const globalTokens = Math.max(1, s.dpSize) * Math.max(1, s.pcpSize) * Math.max(1, tokensPerDpLane);
      const touchedFrac = 1 - (1 - Math.min(1, topK / numExperts)) ** globalTokens;
      return Math.round(nonRoutedBytes + residentRoutedBytes * touchedFrac);
    }
  }
  return plan.roofline.activeWeightBytesPerRank * pp;
}

function estimateSinglePoolDecodeTpotMs(params: {
  plan: DeployPlanReport;
  paramBreakdown: ParamBreakdown;
  batchPerDpRank: number;
  cardsPerNode: number;
}): number {
  const { plan, paramBreakdown, batchPerDpRank, cardsPerNode } = params;
  const s = plan.inputSummary;
  // One sequence's per-token latency traverses all PP stages sequentially; only TP splits within-stage work.
  const parallelComputeRanks = Math.max(1, s.tpSize);
  const hbmEff = DECODE_HBM_EFF_BY_GRAPH[s.cudagraphMode];
  const mfuDecode = s.cudagraphMode === "FULL_DECODE_ONLY" || s.cudagraphMode === "FULL" ? 0.52 : 0.44;

  const weightTrafficBytes = estimateStepWeightTrafficBytesAcrossPp(plan, batchPerDpRank);
  const memTrafficBytes = weightTrafficBytes + plan.roofline.decodeKvTrafficBytesPerStep * s.ppSize;
  const memMs = (memTrafficBytes / (plan.card.hbmBandwidthGBs * 1e9 * hbmEff)) * 1000;

  const perRankFlops = (2 * paramBreakdown.active * batchPerDpRank) / parallelComputeRanks;
  const computeTflops = Math.max(1, plan.roofline.decodeLinearAchievedTflops);
  const computeMs = (perRankFlops / (computeTflops * 1e12 * mfuDecode)) * 1000;

  const dispatchMs = plan.spec.numLayers * DECODE_DISPATCH_MS_PER_LAYER[s.cudagraphMode];
  const commMs = computeCommOverheadMs({
    plan,
    tokensPerStep: batchPerDpRank,
    cardsPerNode,
    isDecode: true,
  });

  return Math.max(memMs, computeMs) + dispatchMs + commMs;
}

/**
 * Evaluates analytical TTFT, TPOT, throughput, and safety headroom for a
 * colocated deployment plan using real `evaluateDeployPlan` outputs.
 */
export function evaluateColocatedPhysics(params: {
  plan: DeployPlanReport;
  paramBreakdown?: ParamBreakdown;
  replicaCount: number;
  concurrency: number;
  inputLen: number;
  outputLen: number;
  cardsPerNode: number;
}): ParetoMetrics {
  const { plan, replicaCount, concurrency, inputLen, outputLen, cardsPerNode } = params;
  const paramBreakdown = params.paramBreakdown ?? analyzeParams(plan.spec);
  const s = plan.inputSummary;
  const totalCardsUsed = replicaPlacement(plan, replicaCount, false, cardsPerNode).cards;

  const maxConcPerInstance =
    inputLen + outputLen > s.maxModelLen ? 0 : residentCapacity(plan, inputLen + outputLen).point;
  const maxSupportedConcurrency = Math.max(0, maxConcPerInstance * replicaCount);
  const effectiveConcurrency = Math.max(0, Math.min(concurrency, maxSupportedConcurrency));
  const perDpGroupCount = Math.max(1, replicaCount * s.dpSize);
  const batchPerDpRank = Math.max(1, effectiveConcurrency / perDpGroupCount);

  // Scale KV traffic cleanly when `plan` was evaluated at a different base decodeBatchSize (pool reuse across replicas)
  const kvTrafficScale =
    plan.roofline.decodeBatchSize > 0 ? batchPerDpRank / plan.roofline.decodeBatchSize : 1;
  const scaledPlan: DeployPlanReport =
    Math.abs(kvTrafficScale - 1) > 1e-6
      ? {
          ...plan,
          roofline: {
            ...plan.roofline,
            decodeKvTrafficBytesPerStep: Math.round(
              plan.roofline.decodeKvTrafficBytesPerStep * kvTrafficScale,
            ),
          },
        }
      : plan;

  const isolatedPrefillMs = estimateSinglePoolPrefillMs({
    plan: scaledPlan,
    paramBreakdown,
    inputLen,
    cardsPerNode,
  });
  const isolatedDecodeMs = estimateSinglePoolDecodeTpotMs({
    plan: scaledPlan,
    paramBreakdown,
    batchPerDpRank,
    cardsPerNode,
  });

  // Colocated chunked-prefill / decode contention factor:
  // While decoding outputLen tokens per request, concurrent prefills share iterations.
  const prefillToDecodeWorkRatio =
    (isolatedPrefillMs / Math.max(1, outputLen * isolatedDecodeMs)) *
    Math.min(1.5, Math.sqrt(batchPerDpRank / 8));
  const ttftContentionFactor = 1 + Math.min(1.8, (batchPerDpRank - 1) * 0.035);
  const decodeInterferenceFactor = 1 + Math.min(1.25, prefillToDecodeWorkRatio * 0.65);

  const estimatedTtftMs = round2(isolatedPrefillMs * ttftContentionFactor);
  const estimatedTpotMs = round2(isolatedDecodeMs * decodeInterferenceFactor);

  // Steady-state cluster output token throughput bounded by request cycle time
  const reqCycleSec = (estimatedTtftMs + (outputLen - 1) * estimatedTpotMs) / 1000;
  const steadyStateTokPerSec = (effectiveConcurrency * outputLen) / Math.max(1e-6, reqCycleSec);
  const estimatedThroughputTokPerSec = round2(steadyStateTokPerSec);

  const safetyHeadroomGiB = computeSafetyHeadroomGiB(plan);
  const kvPoolGiBPerRank = round2(plan.fourQuestions.q2Capacity.kvPoolPointBytes / GIB);
  const budget = rankMemoryBudget(plan);
  const hbmUsedBytes = budget.weight + budget.runtime + budget.kv + budget.postKv;

  return {
    estimatedTtftMs,
    estimatedTpotMs,
    estimatedThroughputTokPerSec,
    throughputPerCardTokPerSec: estimatedThroughputTokPerSec / Math.max(1, totalCardsUsed),
    safetyHeadroomGiB,
    kvPoolGiBPerRank,
    maxSupportedConcurrency,
    maxConcurrentRequests: maxSupportedConcurrency,
    kvTransferMs: 0,
    prefillRegime: plan.roofline.prefillRegime,
    decodeRegime: plan.roofline.decodeLinearRegime,
    hbmUtilizationRatio: round2(Math.min(1, hbmUsedBytes / Math.max(1, plan.totalHbmBytes))),
  };
}

/**
 * Evaluates physics-grounded TTFT, TPOT, KV handoff time, and balanced P/D throughput
 * for a disaggregated `mPnD` deployment plan using real `evaluatePdDeployPlan` outputs.
 */
export function evaluateDisaggregatedPdPhysics(params: {
  pdReport: PdDeployPlanReport;
  paramBreakdown?: ParamBreakdown;
  concurrency: number;
  inputLen: number;
  outputLen: number;
  cardsPerNode: number;
}): ParetoMetrics {
  const { pdReport, concurrency, inputLen, outputLen, cardsPerNode } = params;
  const pPlan = pdReport.prefillPlan;
  const dPlan = pdReport.decodePlan;
  const paramBreakdown = params.paramBreakdown ?? analyzeParams(pPlan.spec);
  const totals = pdReport.clusterTotals;

  const pInstances = totals.prefillInstances;
  const dInstances = totals.decodeInstances;
  const pDpTotal = Math.max(1, pInstances * pPlan.inputSummary.dpSize);
  const dDpTotal = Math.max(1, dInstances * dPlan.inputSummary.dpSize);

  const request = pdRequestShape(pdReport, inputLen, outputLen);
  const maxSupportedConcurrency =
    !request.prefillFits || !request.decodeFits
      ? 0
      : residentCapacity(dPlan, inputLen + outputLen).point * dInstances;
  const effectiveConcurrency = Math.max(0, Math.min(concurrency, maxSupportedConcurrency));
  const decodeBatchPerDpRank = Math.max(1, effectiveConcurrency / dDpTotal);

  const dKvScale =
    dPlan.roofline.decodeBatchSize > 0 ? decodeBatchPerDpRank / dPlan.roofline.decodeBatchSize : 1;
  const scaledDecodePlan: DeployPlanReport =
    Math.abs(dKvScale - 1) > 1e-6
      ? {
          ...dPlan,
          roofline: {
            ...dPlan.roofline,
            decodeKvTrafficBytesPerStep: Math.round(dPlan.roofline.decodeKvTrafficBytesPerStep * dKvScale),
          },
        }
      : dPlan;

  // 1. Clean Prefill pool compute time (zero decode stalls)
  const cleanPrefillMs = estimateSinglePoolPrefillMs({
    plan: pPlan,
    paramBreakdown,
    inputLen: request.prefillTokens,
    cardsPerNode,
  });

  // 2. Approximate KV transfer. Recurrent state is independent of prompt length.
  const { payload } = request;
  const transferBytes = payload.perRankBytes ?? payload.uniqueBytes;
  const rdmaLinkBytesPerSec =
    totals.totalNodes > 1 ? CROSS_NODE_ROCE_GBS * 1e9 : pPlan.card.intraNodeLinkGBs * 1e9 * 0.5;
  const rawTransferMs = (transferBytes / rdmaLinkBytesPerSec) * 1000 + 1.2;
  // Layerwise push overlaps KV transfer with prefill layers (only last-layer tail remains exposed)
  const kvTransferMs =
    pdReport.kvHandoffAccounting.transferDirection === "p-push"
      ? round2(Math.max(1.2, (rawTransferMs / Math.max(4, pPlan.spec.numLayers)) * 2))
      : round2(rawTransferMs);

  // 3. Clean Decode pool TPOT (zero prefill stalls!)
  const cleanDecodeTpotMs = estimateSinglePoolDecodeTpotMs({
    plan: scaledDecodePlan,
    paramBreakdown,
    batchPerDpRank: decodeBatchPerDpRank,
    cardsPerNode,
  });

  // 4. Prefill-pool queuing estimate based on decode-driven arrival rate
  // V1's P-side sample is discarded. D replays the final prompt
  // position before returning its first token to the client.
  const firstStepMs = request.firstOnDecode ? cleanDecodeTpotMs : 0;
  const decodeCycleReqPerSec =
    (effectiveConcurrency * 1000) /
    Math.max(0.001, cleanPrefillMs + kvTransferMs + firstStepMs + (outputLen - 1) * cleanDecodeTpotMs);
  const prefillCapacityReqPerSec = (pDpTotal * 1000) / Math.max(0.5, cleanPrefillMs);
  const prefillRho = Math.min(0.95, decodeCycleReqPerSec / Math.max(0.01, prefillCapacityReqPerSec));
  const prefillQueueMultiplier = 1 + ((prefillRho * prefillRho) / Math.max(0.15, 1 - prefillRho)) * 0.25;

  const estimatedTtftMs = round2(cleanPrefillMs * prefillQueueMultiplier + kvTransferMs + firstStepMs);
  const estimatedTpotMs = round2(cleanDecodeTpotMs);

  // Closed-loop clients cannot emit more than outputLen tokens per complete
  // response cycle. A per-request transfer competes for the same effective
  // link even when the layerwise path hides part of the exposed latency.
  const linkReqPerSec = transferBytes > 0 ? rdmaLinkBytesPerSec / transferBytes : Infinity;
  const cycleReqPerSec =
    (effectiveConcurrency * 1000) / Math.max(0.001, estimatedTtftMs + (outputLen - 1) * estimatedTpotMs);
  const estimatedThroughputTokPerSec = round2(
    outputLen * Math.min(prefillCapacityReqPerSec, linkReqPerSec, cycleReqPerSec),
  );

  const safetyHeadroomGiB = Math.min(
    computeSafetyHeadroomGiB(pPlan),
    computeSafetyHeadroomGiB(dPlan),
    round2(pdReport.kvHandoffAccounting.prefillPoolMarginAfterHoldGiB),
  );
  const kvPoolGiBPerRank = round2(dPlan.fourQuestions.q2Capacity.kvPoolPointBytes / GIB);
  const dBudget = rankMemoryBudget(dPlan);
  const dHbmUsed = dBudget.weight + dBudget.runtime + dBudget.kv + dBudget.postKv;

  return {
    estimatedTtftMs,
    estimatedTpotMs,
    estimatedThroughputTokPerSec,
    throughputPerCardTokPerSec: estimatedThroughputTokPerSec / Math.max(1, totals.totalPhysicalCards),
    safetyHeadroomGiB,
    kvPoolGiBPerRank,
    maxSupportedConcurrency,
    maxConcurrentRequests: maxSupportedConcurrency,
    kvTransferMs,
    prefillRegime: pPlan.roofline.prefillRegime,
    decodeRegime: dPlan.roofline.decodeLinearRegime,
    hbmUtilizationRatio: round2(Math.min(1, dHbmUsed / Math.max(1, dPlan.totalHbmBytes))),
  };
}
