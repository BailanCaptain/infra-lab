import { analyzeParams, type ParamBreakdown } from "../modelspec/analyze";
import { decodeKvReadPerSeq } from "../modelspec/deploy/decodeKvTraffic";
import { extractWave4FeaturesFromSpec } from "../modelspec/deploy/presetsGate";
import { type DeployPlanReport, GIB } from "../modelspec/deployCalculator";
import { executedLayerSequence, executionCounts, layerVisitCount } from "../modelspec/executionSchedule";
import { linearShards } from "../modelspec/hybridCache";
import { residentCapacity } from "../modelspec/kvAdmission";
import type { PdDeployPlanReport } from "../modelspec/pdDeployCalculator";
import { pdRequestShape } from "../modelspec/pdPayload";
import { replicaPlacement } from "../modelspec/placement";
import { kvDtypeBytes } from "../modelspec/precisions";
import { rankMemoryBudget } from "../modelspec/rankMemory";
import type { LayerSpec, ModelSpec } from "../modelspec/types";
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

/** Active parameter executions across `spec.executionSchedule` (prelude + cycles × loop + coda). */
export function executedActiveParams(spec: ModelSpec, paramBreakdown: ParamBreakdown): number {
  if (!spec.executionSchedule || spec.executionSchedule.cycles <= 1) {
    return paramBreakdown.active;
  }
  let extraActive = 0;
  for (const entry of paramBreakdown.perLayer) {
    const visits = layerVisitCount(spec, entry.index);
    if (visits > 1) {
      extraActive += (visits - 1) * entry.active;
    }
  }
  return paramBreakdown.active + extraActive;
}

export function layerResidualStreams(layer: LayerSpec | undefined): number {
  if (!layer) return 1;
  const grouped = layer.attention.v4 ?? layer.attention.v41;
  const streams =
    layer.residualStreams ?? layer.ihcStreams ?? grouped?.streams ?? layer.hyperConnection?.streams ?? 1;
  return Math.max(1, streams);
}

function estimatePrefillAttentionFlops(plan: DeployPlanReport, inputLen: number): number {
  let attnFlops = 0;
  for (const layer of executedLayerSequence(plan.spec)) {
    const a = layer.attention;
    if (a.kind === "linear_kda") continue;
    const cap =
      a.isKvSource !== undefined
        ? (a.slidingWindow ?? 128) + (a.kvSourceLayer !== undefined ? (a.sparseTopK ?? 512) : 0)
        : (a.slidingWindow ??
          (a.kind === "dsa" ? a.sparseTopK : undefined) ??
          a.qsa?.budget ??
          (a.msa ? a.msa.topK * a.msa.block : undefined));
    // Full causal attention has S^2/2 visible pairs (2 * H * d * S^2 FLOPs);
    // window/sparse cap W < S retains 2*S*W - W^2 (4 * H * d * (S*W - W^2/2) FLOPs).
    const effCausalArea =
      cap === undefined || inputLen <= cap ? inputLen * inputLen : 2 * inputLen * cap - cap * cap;
    const headDim = a.kind === "mla" ? (a.qkNopeHeadDim ?? 128) + (a.qkRopeHeadDim ?? 64) : a.headDim;
    attnFlops += 2 * a.numHeads * headDim * effCausalArea;
  }
  return attnFlops;
}

/** Per-token-expert Dispatch + Combine byte width (aligned with FormulaRuler MoeEpDispatchLens). */
export function moeEpPairBytes(
  routedWidth: number,
  weightPrecision: string,
): {
  dispatchBytes: number;
  combineBytes: number;
} {
  // Static w8a8 leaves MoE routed experts in BF16/FP16; dynamic w8a8/w4a8 attach 4B per-token scale;
  // native float / block-FP8 quantize dispatch activations to 1B; combine always returns BF16/FP16.
  const isFloatDispatch =
    weightPrecision === "bf16" || weightPrecision === "fp16" || weightPrecision === "w8a8";
  const hasPerTokScale = weightPrecision === "w8a8_dynamic" || weightPrecision === "w4a8";
  const dispatchBytes = isFloatDispatch ? routedWidth * 2 : routedWidth + (hasPerTokScale ? 4 : 0);
  return { dispatchBytes, combineBytes: routedWidth * 2 };
}

function computeCommOverheadMs(params: {
  plan: DeployPlanReport;
  tokensPerStep: number;
  cardsPerNode: number;
  isDecode: boolean;
}): number {
  const { plan, tokensPerStep, cardsPerNode, isDecode } = params;
  const s = plan.inputSummary;
  const safePerNode = Math.max(1, cardsPerNode);
  const lane = Math.max(1, s.tpSize * s.pcpSize);
  const ppStride = Math.max(1, s.ppSize) * lane;
  const intraBwBytesPerSec = plan.card.intraNodeLinkGBs * 1e9;
  const roceBwBytesPerSec = CROSS_NODE_ROCE_GBS * 1e9;
  // Canonical placement order is [DP, PP, PCP, TP] (placement.ts:parallelCoordinates).
  // A collective / P2P hop uses intra-node bandwidth iff every participating group stays within one host.
  const tpCrossNode = (() => {
    if (s.tpSize <= 1) return false;
    if (s.tpSize > safePerNode) return true;
    const totalGroups = Math.max(1, s.dpSize * s.ppSize * s.pcpSize);
    for (let g = 0; g < totalGroups; g += 1) {
      const r0 = g * s.tpSize;
      if (Math.floor(r0 / safePerNode) !== Math.floor((r0 + s.tpSize - 1) / safePerNode)) return true;
    }
    return false;
  })();
  const linkBwBytesPerSec = tpCrossNode ? roceBwBytesPerSec : intraBwBytesPerSec;
  // Stage-`pp` EP collective spans all DP replicas at fixed `pp`: ranks `dp * ppStride + pp * lane + [0..lane-1]`.
  const epCrossNodeForStage = (ppStage: number): boolean => {
    if (s.epWorldSize <= 1) return false;
    const rMin = ppStage * lane;
    const rMax = (Math.max(1, s.dpSize) - 1) * ppStride + ppStage * lane + (lane - 1);
    return Math.floor(rMin / safePerNode) !== Math.floor(rMax / safePerNode);
  };
  const ppHopCrossNode = (stCur: number, stNxt: number): boolean => {
    for (let dp = 0; dp < Math.max(1, s.dpSize); dp += 1) {
      const base = dp * ppStride;
      const curStart = base + stCur * lane;
      const curEnd = curStart + lane - 1;
      const nxtStart = base + stNxt * lane;
      const nxtEnd = nxtStart + lane - 1;
      if (
        Math.floor(curStart / safePerNode) !== Math.floor(nxtStart / safePerNode) ||
        Math.floor(curEnd / safePerNode) !== Math.floor(nxtEnd / safePerNode)
      ) {
        return true;
      }
    }
    return false;
  };

  const counts = executionCounts(plan.spec);
  const execSeq = executedLayerSequence(plan.spec);
  const hidden = plan.spec.hidden;
  const slices = plan.fourQuestions.q2Capacity.ppStageSlices;
  const stageByLayer = new Map<number, number>();
  if (slices && slices.length > 0) {
    for (const sl of slices) {
      for (let idx = sl.layerStart; idx <= sl.layerEnd; idx += 1) {
        stageByLayer.set(idx, sl.stageIndex);
      }
    }
  }
  let commMs = 0;

  // 1. TP AllReduce (2 AllReduces per executed Transformer step: after Attention o_proj & after FFN/MoE)
  if (s.tpSize > 1) {
    const ringFactor = (2 * (s.tpSize - 1)) / s.tpSize;
    const msgBytes = tokensPerStep * hidden * 2; // BF16/FP16 activations
    const perAllReduceLatencyMs = tpCrossNode ? 0.045 : 0.012;
    const bwTimeMs = ((ringFactor * msgBytes) / linkBwBytesPerSec) * 1000;
    commMs += 2 * counts.steps * (perAllReduceLatencyMs + bwTimeMs);
  }

  // 2. MoE EP All-to-All / MC2 dispatch + combine (Latent-MoE projects to routedHidden before dispatch)
  if (plan.isMoe && s.enableEp && s.epWorldSize > 1) {
    const remoteFraction = (s.epWorldSize - 1) / s.epWorldSize;
    const perStepSyncMs = isDecode && s.cudagraphMode === "FULL_DECODE_ONLY" ? 0.018 : 0.032;
    for (const layer of execSeq) {
      if (layer.mlp.kind !== "moe") continue;
      const ppStage = stageByLayer.get(layer.index) ?? 0;
      const epBw = epCrossNodeForStage(ppStage) ? roceBwBytesPerSec : intraBwBytesPerSec;
      const topK = layer.mlp.topK;
      const routedWidth = layer.mlp.routedHidden ?? hidden;
      const { dispatchBytes, combineBytes } = moeEpPairBytes(routedWidth, s.weightPrecision);
      const roundTripBytes = tokensPerStep * topK * (dispatchBytes + combineBytes) * remoteFraction;
      const bwTimeMs = (roundTripBytes / epBw) * 1000;
      commMs += perStepSyncMs + bwTimeMs;
    }
  }

  // 3. PP stage-to-stage P2P activation handoff across executed layer sequence (carries [T × streams × H])
  if (s.ppSize > 1) {
    if (slices && slices.length > 1) {
      for (let t = 0; t < execSeq.length - 1; t += 1) {
        const cur = execSeq[t]!;
        const nxt = execSeq[t + 1]!;
        const stCur = stageByLayer.get(cur.index);
        const stNxt = stageByLayer.get(nxt.index);
        if (stCur !== undefined && stNxt !== undefined && stCur !== stNxt) {
          const hopBw = ppHopCrossNode(stCur, stNxt) ? roceBwBytesPerSec : intraBwBytesPerSec;
          const streams = layerResidualStreams(cur);
          const p2pBytes = tokensPerStep * streams * hidden * 2;
          commMs += 0.04 + (p2pBytes / hopBw) * 1000;
        }
      }
    } else {
      const streams = layerResidualStreams(plan.spec.layers[0]);
      const p2pBytes = tokensPerStep * streams * hidden * 2;
      for (let st = 0; st < s.ppSize - 1; st += 1) {
        const hopBw = ppHopCrossNode(st, st + 1) ? roceBwBytesPerSec : intraBwBytesPerSec;
        commMs += 0.04 + (p2pBytes / hopBw) * 1000;
      }
    }
  }

  return commMs;
}

function unrollStageWeightPools(
  spec: ModelSpec,
  stageLayers: readonly LayerSpec[],
  a: DeployPlanReport["weightAnatomy"],
): { nonRoutedBytes: number; residentRoutedBytes: number } {
  const counts = executionCounts(spec, stageLayers);
  const moePhysical = stageLayers.filter((l) => l.mlp.kind === "moe").length;
  const densePhysical = counts.physicalLayers - moePhysical;
  const denseSteps = counts.steps - counts.moeSteps;

  const allMult = counts.physicalLayers > 0 ? counts.steps / counts.physicalLayers : 1;
  const moeMult = moePhysical > 0 ? counts.moeSteps / moePhysical : 1;
  const denseMult = densePhysical > 0 ? denseSteps / densePhysical : 1;

  const routedBasePhys = a.routedExpertBytes;
  const nonRoutedQuantPhys = a.attentionBytes + a.denseMlpBytes + a.sharedExpertBytes;
  const totalQuantPhys = routedBasePhys + a.eplbRedundantBytes + nonRoutedQuantPhys;
  const routedScaleExec =
    totalQuantPhys > 0 ? a.quantScaleBytes * (routedBasePhys / totalQuantPhys) * moeMult : 0;
  const nonRoutedQuantExec =
    a.attentionBytes * allMult + a.denseMlpBytes * denseMult + a.sharedExpertBytes * moeMult;
  const nonRoutedScaleExec =
    totalQuantPhys > 0
      ? a.quantScaleBytes * (nonRoutedQuantExec / totalQuantPhys)
      : a.quantScaleBytes * allMult;

  return {
    residentRoutedBytes: routedBasePhys * moeMult + routedScaleExec,
    nonRoutedBytes:
      a.embedLmHeadBytes + a.normRouterBytes * allMult + nonRoutedQuantExec + nonRoutedScaleExec,
  };
}

/** Unrolls per-step non-routed and resident-routed weight HBM pools across all PP stages & `executionSchedule`. */
export function unrollPlanWeightPools(plan: DeployPlanReport): {
  nonRoutedBytes: number;
  residentRoutedBytes: number;
} {
  const pp = Math.max(1, plan.inputSummary.ppSize);
  const slices = plan.fourQuestions.q2Capacity.ppStageSlices;
  if (slices && slices.length > 0) {
    let nonRoutedBytes = 0;
    let residentRoutedBytes = 0;
    for (const sl of slices) {
      const stageLayers = plan.spec.layers.filter((l) => l.index >= sl.layerStart && l.index <= sl.layerEnd);
      const u = unrollStageWeightPools(plan.spec, stageLayers, sl.weightAnatomy);
      nonRoutedBytes += u.nonRoutedBytes;
      residentRoutedBytes += u.residentRoutedBytes;
    }
    return { nonRoutedBytes, residentRoutedBytes };
  }
  const u = unrollStageWeightPools(plan.spec, plan.spec.layers, plan.weightAnatomy);
  const embed = plan.weightAnatomy.embedLmHeadBytes;
  return {
    nonRoutedBytes: embed + Math.max(0, u.nonRoutedBytes - embed) * pp,
    residentRoutedBytes: u.residentRoutedBytes * pp,
  };
}

/** Sum per-sequence Decode KV HBM read bytes across all physical layers (all PP stages) at `contextLen`. */
export function totalDecodeKvReadPerSeqAcrossPp(plan: DeployPlanReport, contextLen: number): number {
  const { spec, inputSummary: s } = plan;
  const hasMla = extractWave4FeaturesFromSpec(spec).includes("MLA");
  return decodeKvReadPerSeq({
    spec,
    stageLayers: spec.layers,
    tpSize: s.tpSize,
    dcpSize: s.dcpSize,
    stateShards: linearShards(spec, plan.version, s.tpSize, s.pcpSize),
    kvElemBytes: kvDtypeBytes(s.kvCacheDtype, hasMla),
    kvCacheDtype: s.kvCacheDtype,
    hardwareFamily: plan.card.family,
    decodeContextLen: contextLen,
  }).totalBytes;
}

function totalDecodeKvTrafficAcrossPp(
  plan: DeployPlanReport,
  batchPerRank: number,
  contextLen: number,
): number {
  return Math.round(Math.max(0, batchPerRank) * totalDecodeKvReadPerSeqAcrossPp(plan, contextLen));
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

  const linearFlops = 2 * executedActiveParams(plan.spec, paramBreakdown) * inputLen;
  const attnFlops = estimatePrefillAttentionFlops(plan, inputLen);
  const perRankFlops = (linearFlops + attnFlops) / parallelComputeRanks;

  const peakPrefillFlopsPerSec = Math.max(
    1e12,
    (plan.roofline.prefillPeakComputeTflops ?? plan.roofline.peakComputeTflops) * 1e12 * mfu,
  );
  const computeMs = (perRankFlops / peakPrefillFlopsPerSec) * 1000;

  // Chunked prefill executes `chunks` forward passes of `tokensPerChunk`, reading touched weights per chunk.
  const chunks = Math.max(1, Math.ceil(inputLen / Math.max(1, s.maxNumBatchedTokens)));
  const tokensPerChunk = Math.max(1, Math.ceil(inputLen / chunks));
  const weightReadBytes = chunks * estimateStepWeightTrafficBytesAcrossPp(plan, tokensPerChunk);
  const weightReadMs = (weightReadBytes / (plan.card.hbmBandwidthGBs * 1e9 * hbmEff)) * 1000;
  const commMs =
    chunks *
    computeCommOverheadMs({
      plan,
      tokensPerStep: inputLen / chunks,
      cardsPerNode,
      isDecode: false,
    });

  const chunkOverheadMs = (chunks - 1) * 0.45;
  return Math.max(computeMs, weightReadMs) + commMs + chunkOverheadMs;
}

function estimateStepWeightTrafficBytesAcrossPp(plan: DeployPlanReport, tokensPerDpLane: number): number {
  const s = plan.inputSummary;
  const pp = Math.max(1, s.ppSize);
  const firstMoeLayer = plan.spec.layers.find((l) => l.mlp.kind === "moe");
  const { nonRoutedBytes, residentRoutedBytes } = unrollPlanWeightPools(plan);
  if (firstMoeLayer && firstMoeLayer.mlp.kind === "moe") {
    const { numExperts, topK } = firstMoeLayer.mlp;
    if (residentRoutedBytes > 0 && numExperts > 0 && topK > 0) {
      const globalTokens = Math.max(1, s.dpSize) * Math.max(1, s.pcpSize) * Math.max(1, tokensPerDpLane);
      const touchedFrac = 1 - (1 - Math.min(1, topK / numExperts)) ** globalTokens;
      return Math.round(nonRoutedBytes + residentRoutedBytes * touchedFrac);
    }
  }
  if (nonRoutedBytes > 0) {
    return Math.round(nonRoutedBytes);
  }
  return plan.roofline.activeWeightBytesPerRank * pp;
}

function estimateSinglePoolDecodeTpotMs(params: {
  plan: DeployPlanReport;
  paramBreakdown: ParamBreakdown;
  batchPerDpRank: number;
  cardsPerNode: number;
  decodeContextLen: number;
}): number {
  const { plan, paramBreakdown, batchPerDpRank, cardsPerNode, decodeContextLen } = params;
  const s = plan.inputSummary;
  // One sequence's per-token latency traverses all PP stages sequentially; only TP splits within-stage work.
  const parallelComputeRanks = Math.max(1, s.tpSize);
  const hbmEff = DECODE_HBM_EFF_BY_GRAPH[s.cudagraphMode];
  const mfuDecode = s.cudagraphMode === "FULL_DECODE_ONLY" || s.cudagraphMode === "FULL" ? 0.52 : 0.44;

  const weightTrafficBytes = estimateStepWeightTrafficBytesAcrossPp(plan, batchPerDpRank);
  const kvTrafficBytesAcrossPp = totalDecodeKvTrafficAcrossPp(plan, batchPerDpRank, decodeContextLen);
  const memTrafficBytes = weightTrafficBytes + kvTrafficBytesAcrossPp;
  const memMs = (memTrafficBytes / (plan.card.hbmBandwidthGBs * 1e9 * hbmEff)) * 1000;

  const perRankFlops =
    (2 * executedActiveParams(plan.spec, paramBreakdown) * batchPerDpRank) / parallelComputeRanks;
  const computeTflops = Math.max(1, plan.roofline.decodePeakComputeTflops ?? plan.roofline.peakComputeTflops);
  const computeMs = (perRankFlops / (computeTflops * 1e12 * mfuDecode)) * 1000;

  const dispatchMs = executionCounts(plan.spec).steps * DECODE_DISPATCH_MS_PER_LAYER[s.cudagraphMode];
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

  // Recompute Decode KV HBM read traffic across all PP stages at steady-state context `inputLen + (outputLen - 1) / 2`
  const steadyDecodeContextLen = Math.max(1, inputLen + Math.max(0, outputLen - 1) / 2);

  const isolatedPrefillMs = estimateSinglePoolPrefillMs({
    plan,
    paramBreakdown,
    inputLen,
    cardsPerNode,
  });
  const isolatedDecodeMs = estimateSinglePoolDecodeTpotMs({
    plan,
    paramBreakdown,
    batchPerDpRank,
    cardsPerNode,
    decodeContextLen: steadyDecodeContextLen,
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
  decodeCardsPerNode?: number;
}): ParetoMetrics {
  const { pdReport, concurrency, inputLen, outputLen, cardsPerNode } = params;
  const pPlan = pdReport.prefillPlan;
  const dPlan = pdReport.decodePlan;
  const decodeCardsPerNode =
    params.decodeCardsPerNode ?? (pPlan.card.id !== dPlan.card.id ? dPlan.placement.perNode : cardsPerNode);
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

  const steadyDecodeContextLen = Math.max(1, inputLen + Math.max(0, outputLen - 1) / 2);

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

  // 3. Clean Decode pool TPOT at steady-state decode context (zero prefill stalls!)
  const cleanDecodeTpotMs = estimateSinglePoolDecodeTpotMs({
    plan: dPlan,
    paramBreakdown,
    batchPerDpRank: decodeBatchPerDpRank,
    cardsPerNode: decodeCardsPerNode,
    decodeContextLen: steadyDecodeContextLen,
  });

  // 4. Prefill-pool queuing estimate based on decode-driven arrival rate
  // V1's P-side sample is discarded. D replays the final prompt position at prompt context `inputLen`
  // before returning its first token to the client (never reading future generated output tokens).
  const firstStepMs = request.firstOnDecode
    ? estimateSinglePoolDecodeTpotMs({
        plan: dPlan,
        paramBreakdown,
        batchPerDpRank: decodeBatchPerDpRank,
        cardsPerNode: decodeCardsPerNode,
        decodeContextLen: Math.max(1, inputLen),
      })
    : 0;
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
