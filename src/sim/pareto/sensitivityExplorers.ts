/**
 * Honest 4-Tier Physics Explorers (`T4-parametric-envelope`).
 *
 * Pure deterministic parametric models exposing structural phase transitions:
 * 1. 128-token block-quantized Prefix-Cache reuse (`H = B * floor(min(S, L - 1) / B)`)
 *    — block-boundary step cliffs, last-token recompute law, attention KV-read retention, & P:D ratio shift.
 * 2. Full-cycle MTP / Eagle speculative speedup & Goodput crossover
 *    — `R_K(alpha, B) = E[progress(alpha, K)] * T_base(B) / (T_draft + T_verify + T_overhead)`
 *    across acceptance rate `alpha` and batch size `B`.
 *
 * Guardrail: Every output is strictly tagged `evidenceTier: "T4-parametric-envelope"` and NEVER
 * fabricates uncalibrated microsecond wall-clock percentiles (`T1/T2`).
 */

import { analyzeParams } from "../modelspec/analyze";
import type { DeployPlanReport } from "../modelspec/deployCalculator";

export const T4_EVIDENCE_TIER = "T4-parametric-envelope" as const;
export type ParametricEvidenceTier = typeof T4_EVIDENCE_TIER;

export interface PrefixCacheSensitivityInput {
  /** Total prompt length L in tokens (>= 1). */
  readonly promptTokens: number;
  /** Shared prefix length S in tokens (0 <= S <= L). */
  readonly sharedPrefixTokens: number;
  /** Physical KV block size B in tokens (Ascend default = 128). */
  readonly blockSize?: number;
  /** Fraction of uncached Prefill cost spent in attention vs linear GEMMs (default derived from L, clamped [0.05, 0.75]). */
  readonly attentionWorkShare?: number;
  /** Baseline P:D instance ratio at 0% prefix hit (e.g. 1.0 for 1P1D, 2.0 for 2P1D; default 1.0). */
  readonly baselinePdRatio?: number;
  /** Optional explicit shared-prefix sample points for the sweep curve. */
  readonly sweepSharedTokens?: readonly number[];
}

export interface PrefixCachePoint {
  readonly sharedPrefixTokens: number;
  readonly effectiveMaxHitTokens: number;
  readonly hitBlocks: number;
  readonly hitTokens: number;
  readonly recomputedTokens: number;
  /** Tokens matching prefix that fell inside an incomplete trailing block and cannot be reused. */
  readonly wastedPartialBlockTokens: number;
  /** Fraction of prompt skipped from Prefill (`hitTokens / promptTokens`). */
  readonly effectiveHitRatio: number;
  /** Linear GEMM work relative to 0-cache baseline (`recomputedTokens / promptTokens`). */
  readonly linearWorkRatio: number;
  /**
   * Attention work relative to 0-cache baseline.
   * Recomputed suffix queries still attend over ALL visible history (`H` cached + `L_comp` suffix):
   * `L_comp * (H + 0.5 * L_comp) / (0.5 * L^2)`.
   */
  readonly attentionWorkRatio: number;
  /** Combined Prefill work ratio relative to 0-cache baseline (strictly in (0, 1]). */
  readonly prefillWorkRatio: number;
  /** Parametric relative TTFT speedup (`1 / prefillWorkRatio`, >= 1.0). */
  readonly relativeTtftSpeedup: number;
  /** Shifted P:D ratio needed to maintain decode-matched balance (`baselinePdRatio * prefillWorkRatio`). */
  readonly effectivePdRatio: number;
  /** True when `sharedPrefixTokens` sits exactly on a block-boundary step cliff (`k * B` or `L - 1`). */
  readonly isBlockCliff: boolean;
}

export interface PrefixCacheCliff {
  readonly atSharedTokens: number;
  readonly hitTokensBefore: number;
  readonly hitTokensAfter: number;
  readonly prefillWorkDropPct: number;
  readonly note: string;
}

export interface PrefixCacheSensitivityResult {
  readonly evidenceTier: ParametricEvidenceTier;
  readonly disclaimer: string;
  readonly promptTokens: number;
  readonly blockSize: number;
  readonly attentionWorkShare: number;
  readonly baselinePdRatio: number;
  readonly current: PrefixCachePoint;
  readonly sweep: readonly PrefixCachePoint[];
  readonly cliffs: readonly PrefixCacheCliff[];
  /** Explicit last-token boundary diagnostic when `promptTokens` is an exact multiple of `blockSize`. */
  readonly lastTokenBoundaryNote: string;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function defaultAttentionShare(promptTokens: number): number {
  // Approximate attention share growing smoothly with prompt length (O(L^2) vs O(L)):
  // ~10% at 1K, ~28% at 4K, ~55% at 16K, capped at 0.75.
  const s = promptTokens / (promptTokens + 10_240);
  return round4(Math.min(0.75, Math.max(0.08, s)));
}

function evalPrefixPoint(
  promptTokens: number,
  sharedRaw: number,
  blockSize: number,
  attnShare: number,
  baselinePdRatio: number,
): PrefixCachePoint {
  const L = Math.max(1, Math.trunc(promptTokens));
  const B = Math.max(1, Math.trunc(blockSize));
  const S = Math.max(0, Math.min(L, Math.trunc(sharedRaw)));
  // Iron law (`KVCacheManager.get_computed_blocks`): max_cache_hit_length = L - 1 so last token produces logits.
  const effectiveMaxHitTokens = Math.min(S, Math.max(0, L - 1));
  const hitBlocks = Math.floor(effectiveMaxHitTokens / B);
  const hitTokens = hitBlocks * B;
  const recomputedTokens = Math.max(1, L - hitTokens);
  const wastedPartialBlockTokens = Math.max(0, effectiveMaxHitTokens - hitTokens);

  const linearWorkRatio = recomputedTokens / L;
  // Causal attention FLOP/KV-read integral:
  // Full prompt: 0.5 * L^2. Suffix of length L_c after H cached tokens: L_c * H + 0.5 * L_c^2.
  const attentionWorkRatio =
    (recomputedTokens * (hitTokens + 0.5 * recomputedTokens)) / Math.max(0.5, 0.5 * L * L);
  const prefillWorkRatio = Math.min(
    1,
    Math.max(1e-4, (1 - attnShare) * linearWorkRatio + attnShare * attentionWorkRatio),
  );
  const relativeTtftSpeedup = 1 / prefillWorkRatio;
  const effectivePdRatio = baselinePdRatio * prefillWorkRatio;
  const isBlockCliff = S > 0 && S <= L - 1 && (S % B === 0 || (S === L - 1 && L % B === 1));

  return {
    sharedPrefixTokens: S,
    effectiveMaxHitTokens,
    hitBlocks,
    hitTokens,
    recomputedTokens,
    wastedPartialBlockTokens,
    effectiveHitRatio: round4(hitTokens / L),
    linearWorkRatio: round4(linearWorkRatio),
    attentionWorkRatio: round4(attentionWorkRatio),
    prefillWorkRatio: round4(prefillWorkRatio),
    relativeTtftSpeedup: round2(relativeTtftSpeedup),
    effectivePdRatio: round4(effectivePdRatio),
    isBlockCliff,
  };
}

/**
 * Evaluate 128-token block-quantized Prefix-Cache reuse (`H = B * floor(min(S, L - 1) / B)`),
 * exposing exact step cliffs, last-token recompute law, and P:D pool ratio shift.
 */
export function evaluatePrefixCacheSensitivity(
  input: PrefixCacheSensitivityInput,
): PrefixCacheSensitivityResult {
  const promptTokens = Math.max(1, Math.trunc(input.promptTokens));
  const blockSize = Math.max(1, Math.trunc(input.blockSize ?? 128));
  const attnShare =
    input.attentionWorkShare !== undefined && Number.isFinite(input.attentionWorkShare)
      ? Math.min(0.95, Math.max(0, input.attentionWorkShare))
      : defaultAttentionShare(promptTokens);
  const baselinePdRatio =
    input.baselinePdRatio !== undefined && Number.isFinite(input.baselinePdRatio) && input.baselinePdRatio > 0
      ? input.baselinePdRatio
      : 1;

  const current = evalPrefixPoint(
    promptTokens,
    input.sharedPrefixTokens,
    blockSize,
    attnShare,
    baselinePdRatio,
  );

  const sampleSet = new Set<number>();
  if (input.sweepSharedTokens && input.sweepSharedTokens.length > 0) {
    for (const s of input.sweepSharedTokens) {
      if (Number.isFinite(s)) sampleSet.add(Math.max(0, Math.min(promptTokens, Math.trunc(s))));
    }
  } else {
    sampleSet.add(0);
    sampleSet.add(promptTokens);
    sampleSet.add(Math.max(0, promptTokens - 1));
    sampleSet.add(current.sharedPrefixTokens);
    const maxFullBlocks = Math.floor(Math.max(0, promptTokens - 1) / blockSize);
    // Include up to 24 evenly spaced block cliffs + immediate pre-cliff points (k*B - 1, k*B)
    const blockStride = Math.max(1, Math.ceil(maxFullBlocks / 24));
    for (let k = 1; k <= maxFullBlocks; k += blockStride) {
      const boundary = k * blockSize;
      if (boundary - 1 >= 0) sampleSet.add(boundary - 1);
      sampleSet.add(boundary);
    }
    if (maxFullBlocks >= 1) {
      const lastBoundary = maxFullBlocks * blockSize;
      if (lastBoundary - 1 >= 0) sampleSet.add(lastBoundary - 1);
      sampleSet.add(lastBoundary);
    }
    // Always include first block boundary when prompt > blockSize
    if (promptTokens > blockSize) {
      sampleSet.add(blockSize - 1);
      sampleSet.add(blockSize);
    }
  }

  const sortedSamples = Array.from(sampleSet).sort((a, b) => a - b);
  const sweep = sortedSamples.map((s) =>
    evalPrefixPoint(promptTokens, s, blockSize, attnShare, baselinePdRatio),
  );

  const cliffs: PrefixCacheCliff[] = [];
  const maxFullBlocks = Math.floor(Math.max(0, promptTokens - 1) / blockSize);
  const cliffBlockIndices = new Set<number>();
  if (maxFullBlocks >= 1) cliffBlockIndices.add(1);
  if (maxFullBlocks >= 2) cliffBlockIndices.add(2);
  if (maxFullBlocks >= 3) cliffBlockIndices.add(maxFullBlocks);

  for (const k of Array.from(cliffBlockIndices).sort((a, b) => a - b)) {
    const at = k * blockSize;
    const before = evalPrefixPoint(promptTokens, at - 1, blockSize, attnShare, baselinePdRatio);
    const after = evalPrefixPoint(promptTokens, at, blockSize, attnShare, baselinePdRatio);
    const dropPct = round2((before.prefillWorkRatio - after.prefillWorkRatio) * 100);
    cliffs.push({
      atSharedTokens: at,
      hitTokensBefore: before.hitTokens,
      hitTokensAfter: after.hitTokens,
      prefillWorkDropPct: dropPct,
      note:
        k === 1
          ? `首次跨过整块门槛 B=${blockSize}：S=${at - 1} 命中 0 词，S=${at} 跃升命中 ${at} 词（Prefill 计算量骤降 ${dropPct}%）`
          : `第 ${k} 块边界 S=${at}：命中由 ${before.hitTokens} 跃升至 ${after.hitTokens} 词（降幅 ${dropPct}%）`,
    });
  }

  const isExactMultiple = promptTokens % blockSize === 0;
  const maxHit = Math.floor(Math.max(0, promptTokens - 1) / blockSize) * blockSize;
  const lastTokenBoundaryNote = isExactMultiple
    ? `当前总长 L=${promptTokens} 恰好是块长 B=${blockSize} 的整数倍：受末词 logits 重算铁律（上限 L-1=${promptTokens - 1}）约束，即使 100% 重复也最多命中 ${maxHit} 词，末尾整块 ${blockSize} 词必须重算（改为 L=${promptTokens + 1} 可跃升命中 ${promptTokens} 词）。`
    : `受末词 logits 重算铁律（上限 L-1=${promptTokens - 1}）与 B=${blockSize} 对齐约束，最高可复用 ${maxHit} 词，至少重算 ${promptTokens - maxHit} 词。`;

  return {
    evidenceTier: T4_EVIDENCE_TIER,
    disclaimer: `T4 参数化物理包络：仅刻画 ${blockSize}-token 整块对齐与注意力访存保留的结构拐点与相对倍率，不代表已校准真机微秒分位。`,
    promptTokens,
    blockSize,
    attentionWorkShare: attnShare,
    baselinePdRatio,
    current,
    sweep,
    cliffs,
    lastTokenBoundaryNote,
  };
}

/** Build default Prefix-Cache explorer inputs anchored to a live `DeployPlanReport`. */
export function buildPrefixCacheInputFromPlan(
  plan: DeployPlanReport,
  opts?: {
    readonly promptTokens?: number;
    readonly sharedPrefixTokens?: number;
    readonly baselinePdRatio?: number;
  },
): PrefixCacheSensitivityInput {
  const promptTokens = opts?.promptTokens ?? Math.min(plan.inputSummary.maxModelLen, 4096);
  const sharedPrefixTokens = opts?.sharedPrefixTokens ?? Math.floor(promptTokens * 0.5);
  const dcpSize = Math.max(1, plan.inputSummary.dcpSize ?? 1);
  return {
    promptTokens,
    sharedPrefixTokens,
    blockSize: plan.inputSummary.effectiveBlockSize * dcpSize,
    baselinePdRatio: opts?.baselinePdRatio ?? 1,
  };
}

/* ==========================================================================
   Explorer 2: Full-Cycle MTP / Eagle Speculative Speedup & Goodput Crossover
   ========================================================================== */

export interface SpeculativeMoeRoutingConfig {
  /** Total routed experts per MoE layer (E). */
  readonly numExperts: number;
  /** Routed experts selected per token (k = topK). */
  readonly topK: number;
  /** Non-routed per-rank weight bytes read once per step across all PP stages (attention, shared experts, dense layers, embed/lm_head, norms/routers). */
  readonly denseWeightBytesPerRank: number;
  /** Resident base routed-expert weight + scale bytes per rank across all PP stages (excluding EPLB redundant copies). */
  readonly residentRoutedWeightBytesPerRank: number;
  /** Tokens entering the expert layer per unit per-lane batch B (dpSize * pcpSize). */
  readonly expertBatchMultiplier?: number;
}

export interface SpeculativeCrossoverInput {
  /** Number of speculative draft tokens proposed per cycle K (>= 1, e.g. 1..8). */
  readonly draftTokensK: number;
  /** Target per-token acceptance rate alpha in [0, 1] for single-point readout. */
  readonly acceptanceRateAlpha: number;
  /** Target decode batch size B (>= 1) for single-point readout. */
  readonly batchSize: number;
  /** Active per-rank model weight bytes read per 1-token-per-lane decode step (main model). */
  readonly activeWeightBytesPerRank: number;
  /** Active parameters per decode token (full model, divided by tpSize). */
  readonly activeParamsPerRank: number;
  /** Per-sequence KV bytes read per decode step on one rank (at representative context length). */
  readonly kvBytesPerSeqPerStep: number;
  /** Effective HBM bandwidth (GB/s) per rank. */
  readonly effectiveHbmBandwidthGBs: number;
  /** Effective compute throughput (TFLOP/s) per rank. */
  readonly effectiveComputeTflops: number;
  /** Fixed host dispatch / ACLGraph replay overhead per baseline step (relative time unit = ms). */
  readonly dispatchOverheadMs?: number;
  /** Draft model weight size as fraction of main active weights per draft step (default 0.04 for 1-layer MTP / Eagle). */
  readonly draftWeightFraction?: number;
  /** Draft model FLOP cost as fraction of main active FLOPs per draft step (default 0.04). */
  readonly draftFlopFraction?: number;
  /** Rejection sampling + scheduler lookahead + KV rollback fixed cycle overhead as fraction of base step (default 0.08). */
  readonly verifyOverheadFraction?: number;
  /** Whether draft steps execute in parallel instead of K sequential autoregressive passes (default false). */
  readonly parallelDrafting?: boolean;
  /** Optional MoE coupon-collector touched-expert scaling across batch size (`U(n) = E_local * (1 - (1 - k/E)^n)`). */
  readonly moeRouting?: SpeculativeMoeRoutingConfig;
  /** Optional custom alpha grid (default [0.2, 0.35, 0.5, 0.65, 0.75, 0.85, 0.95]). */
  readonly alphaGrid?: readonly number[];
  /** Optional custom batch size grid (default [1, 2, 4, 8, 16, 32, 64, 128]). */
  readonly batchGrid?: readonly number[];
}

export interface SpeculativeGridCell {
  readonly alpha: number;
  readonly batchSize: number;
  readonly expectedProgressTokens: number;
  /** Normalized cycle time components relative to baseline 1-token decode step `T_base(B) = 1.0`. */
  readonly draftTimeRatio: number;
  readonly verifyTimeRatio: number;
  readonly overheadTimeRatio: number;
  readonly totalCycleTimeRatio: number;
  /** `R_K(alpha, B) = E[progress] / totalCycleTimeRatio` (> 1.0 means net speedup & Goodput gain). */
  readonly speedupRatio: number;
  readonly verifyRegime: "memory-bound" | "compute-bound";
  readonly netBeneficial: boolean;
}

export interface SpeculativeBatchBreakEven {
  readonly batchSize: number;
  /** Minimum acceptance rate alpha* where `R_K(alpha*, B) = 1.0`; null if even alpha=1 cannot break even. */
  readonly breakEvenAlpha: number | null;
  readonly verifyRegime: "memory-bound" | "compute-bound";
  readonly maxSpeedupAtAlpha1: number;
}

export interface SpeculativeAlphaCrossover {
  readonly alpha: number;
  readonly expectedProgressTokens: number;
  /** Highest batch size on the scanned axis [1..maxBatch] where `R_K(alpha, B) >= 1.0`; null if never beneficial. */
  readonly crossoverBatchSize: number | null;
  /** Lowest batch size in [1..maxBatch] where `R_K(alpha, B) >= 1.0` (captures non-monotonic rising curves). */
  readonly minBeneficialBatchSize?: number | null;
  /** True when `R_K(alpha, maxBatch + 1) >= 1.0`, indicating the true crossover exceeds the scanned cap. */
  readonly crossoverExceedsCap?: boolean;
}

export interface SpeculativeCrossoverResult {
  readonly evidenceTier: ParametricEvidenceTier;
  readonly disclaimer: string;
  readonly draftTokensK: number;
  readonly ridgeTokensPerRank: number;
  readonly current: SpeculativeGridCell;
  readonly alphaGrid: readonly number[];
  readonly batchGrid: readonly number[];
  readonly grid: readonly SpeculativeGridCell[];
  readonly breakEvenByBatch: readonly SpeculativeBatchBreakEven[];
  readonly crossoverByAlpha: readonly SpeculativeAlphaCrossover[];
}

/** Exact geometric expected accepted tokens per verify cycle: sum_{j=0}^{K} alpha^j in [1, K + 1]. */
export function expectedSpeculativeProgress(alpha: number, draftTokensK: number): number {
  const k = Math.max(1, Math.trunc(draftTokensK));
  const a = Math.min(1, Math.max(0, alpha));
  if (Math.abs(1 - a) < 1e-9) return k + 1;
  return (1 - a ** (k + 1)) / (1 - a);
}

function weightBytesReadForBatch(input: SpeculativeCrossoverInput, batchTokensPerLane: number): number {
  const moe = input.moeRouting;
  if (!moe || moe.numExperts <= 0 || moe.topK <= 0 || moe.residentRoutedWeightBytesPerRank <= 0) {
    return input.activeWeightBytesPerRank;
  }
  const n = Math.max(1, batchTokensPerLane * Math.max(1, moe.expertBatchMultiplier ?? 1));
  const p = Math.min(1, Math.max(0, moe.topK / moe.numExperts));
  const touchedFrac = 1 - (1 - p) ** n;
  return moe.denseWeightBytesPerRank + moe.residentRoutedWeightBytesPerRank * touchedFrac;
}

function evalSpeculativeCell(
  input: SpeculativeCrossoverInput,
  alpha: number,
  batchSize: number,
): SpeculativeGridCell {
  const K = Math.max(1, Math.trunc(input.draftTokensK));
  const B = Math.max(1, Math.trunc(batchSize));
  const a = Math.min(1, Math.max(0, alpha));
  const bwBytesPerMs = Math.max(1e6, input.effectiveHbmBandwidthGBs * 1e6); // GB/s -> B/ms
  const flopsPerMs = Math.max(1e9, input.effectiveComputeTflops * 1e9); // TFLOP/s -> FLOP/ms
  const dispatchMs = Math.max(0, input.dispatchOverheadMs ?? 0.35);
  const draftWeightFrac = Math.min(0.5, Math.max(0.005, input.draftWeightFraction ?? 0.04));
  const draftFlopFrac = Math.min(0.5, Math.max(0.005, input.draftFlopFraction ?? 0.04));
  const verifyOverheadFrac = Math.min(0.5, Math.max(0.01, input.verifyOverheadFraction ?? 0.08));

  // Baseline 1-token decode step T_base(B)
  const baseWeightBytes = weightBytesReadForBatch(input, B);
  const baseMemMs = (baseWeightBytes + B * input.kvBytesPerSeqPerStep) / bwBytesPerMs;
  const baseCompMs = (2 * input.activeParamsPerRank * B) / flopsPerMs;
  const tBaseMs = Math.max(1e-6, Math.max(baseMemMs, baseCompMs) + dispatchMs);

  // Main-model parallel verify of B * (1 + K) tokens
  const verifyTokens = B * (1 + K);
  const verifyWeightBytes = weightBytesReadForBatch(input, verifyTokens);
  const verifyMemMs = (verifyWeightBytes + B * input.kvBytesPerSeqPerStep * (1 + 0.06 * K)) / bwBytesPerMs;
  const verifyCompMs = (2 * input.activeParamsPerRank * verifyTokens) / flopsPerMs;
  const verifyRegime: "memory-bound" | "compute-bound" =
    verifyCompMs > verifyMemMs ? "compute-bound" : "memory-bound";
  const tVerifyMs = Math.max(verifyMemMs, verifyCompMs) + dispatchMs;

  // Draft pass: K sequential autoregressive steps (or 1 batched step if parallelDrafting)
  const draftPasses = input.parallelDrafting ? 1 : K;
  const draftTokensPerPass = input.parallelDrafting ? B * K : B;
  const draftWeightBytes = weightBytesReadForBatch(input, draftTokensPerPass) * draftWeightFrac;
  const draftMemPerPassMs =
    (draftWeightBytes + B * input.kvBytesPerSeqPerStep * draftWeightFrac) / bwBytesPerMs;
  const draftCompPerPassMs =
    (2 * input.activeParamsPerRank * draftFlopFrac * draftTokensPerPass) / flopsPerMs;
  const tDraftMs = draftPasses * (Math.max(draftMemPerPassMs, draftCompPerPassMs) + dispatchMs * 0.18);

  // Rejection sampling + KV rollback / scheduler overhead
  const tOverheadMs = tBaseMs * verifyOverheadFrac * (1 + 0.15 * (K - 1));

  const draftTimeRatio = tDraftMs / tBaseMs;
  const verifyTimeRatio = tVerifyMs / tBaseMs;
  const overheadTimeRatio = tOverheadMs / tBaseMs;
  const totalCycleTimeRatio = draftTimeRatio + verifyTimeRatio + overheadTimeRatio;
  const expectedProgressTokens = expectedSpeculativeProgress(a, K);
  const speedupRatio = expectedProgressTokens / Math.max(1e-6, totalCycleTimeRatio);

  return {
    alpha: round4(a),
    batchSize: B,
    expectedProgressTokens: round4(expectedProgressTokens),
    draftTimeRatio: round4(draftTimeRatio),
    verifyTimeRatio: round4(verifyTimeRatio),
    overheadTimeRatio: round4(overheadTimeRatio),
    totalCycleTimeRatio: round4(totalCycleTimeRatio),
    speedupRatio: round4(speedupRatio),
    verifyRegime,
    netBeneficial: speedupRatio > 1.0,
  };
}

function solveBreakEvenAlpha(input: SpeculativeCrossoverInput, batchSize: number): number | null {
  const atZero = evalSpeculativeCell(input, 0, batchSize);
  if (atZero.speedupRatio >= 1.0) return 0;
  const atOne = evalSpeculativeCell(input, 1, batchSize);
  if (atOne.speedupRatio < 1.0) return null;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) * 0.5;
    if (evalSpeculativeCell(input, mid, batchSize).speedupRatio >= 1.0) hi = mid;
    else lo = mid;
  }
  return round4(hi);
}

function solveCrossoverBatch(
  input: SpeculativeCrossoverInput,
  alpha: number,
  maxSearchBatch: number,
): {
  readonly minBeneficialBatchSize: number | null;
  readonly crossoverBatchSize: number | null;
  readonly crossoverExceedsCap: boolean;
} {
  const cap = Math.max(64, Math.trunc(maxSearchBatch));
  let minBeneficial: number | null = null;
  let maxBeneficial: number | null = null;
  // Scan full integer range [1..cap] so non-monotonic speedup(B) curves (e.g. MoE coupon-collector
  // saturation or dispatch amortization rising past 1.0 at mid-B before falling at compute-bound B)
  // are bracketed accurately.
  for (let b = 1; b <= cap; b++) {
    if (evalSpeculativeCell(input, alpha, b).speedupRatio >= 1.0) {
      if (minBeneficial === null) minBeneficial = b;
      maxBeneficial = b;
    }
  }
  const crossoverExceedsCap =
    maxBeneficial === cap && evalSpeculativeCell(input, alpha, cap + 1).speedupRatio >= 1.0;
  return {
    minBeneficialBatchSize: minBeneficial,
    crossoverBatchSize: maxBeneficial,
    crossoverExceedsCap,
  };
}

/**
 * Evaluate full-cycle MTP / Eagle speculative speedup `R_K(alpha, B)` and Goodput crossover
 * across acceptance rate `alpha` and batch size `B`.
 */
export function evaluateSpeculativeCrossover(input: SpeculativeCrossoverInput): SpeculativeCrossoverResult {
  const K = Math.max(1, Math.trunc(input.draftTokensK));
  const alphaGrid =
    input.alphaGrid && input.alphaGrid.length > 0
      ? input.alphaGrid.map((a) => round4(Math.min(1, Math.max(0, a))))
      : [0.2, 0.35, 0.5, 0.65, 0.75, 0.85, 0.95];
  const batchGrid =
    input.batchGrid && input.batchGrid.length > 0
      ? input.batchGrid.map((b) => Math.max(1, Math.trunc(b)))
      : [1, 2, 4, 8, 16, 32, 64, 128];

  const ridgeFlopsPerByte =
    (input.effectiveComputeTflops * 1e12) / Math.max(1e9, input.effectiveHbmBandwidthGBs * 1e9);
  const bytesPerParamEff = input.activeWeightBytesPerRank / Math.max(1, input.activeParamsPerRank);
  const ridgeTokensPerRank = round2((ridgeFlopsPerByte * bytesPerParamEff) / 2);

  const current = evalSpeculativeCell(input, input.acceptanceRateAlpha, input.batchSize);
  const grid: SpeculativeGridCell[] = [];
  for (const b of batchGrid) {
    for (const a of alphaGrid) {
      grid.push(evalSpeculativeCell(input, a, b));
    }
  }

  const breakEvenByBatch: SpeculativeBatchBreakEven[] = batchGrid.map((b) => {
    const atOne = evalSpeculativeCell(input, 1, b);
    return {
      batchSize: b,
      breakEvenAlpha: solveBreakEvenAlpha(input, b),
      verifyRegime: atOne.verifyRegime,
      maxSpeedupAtAlpha1: atOne.speedupRatio,
    };
  });

  const maxBatch = Math.max(512, ...batchGrid);
  const crossoverByAlpha: SpeculativeAlphaCrossover[] = alphaGrid.map((a) => {
    const solved = solveCrossoverBatch(input, a, maxBatch);
    return {
      alpha: a,
      expectedProgressTokens: round4(expectedSpeculativeProgress(a, K)),
      crossoverBatchSize: solved.crossoverBatchSize,
      minBeneficialBatchSize: solved.minBeneficialBatchSize,
      crossoverExceedsCap: solved.crossoverExceedsCap,
    };
  });

  return {
    evidenceTier: T4_EVIDENCE_TIER,
    disclaimer:
      "T4 参数化物理包络：基于 Roofline 访存/算力脊点与几何接受率推导全周期投机加速比与拐点批大小，不代表真机实测微秒分位。",
    draftTokensK: K,
    ridgeTokensPerRank,
    current,
    alphaGrid,
    batchGrid,
    grid,
    breakEvenByBatch,
    crossoverByAlpha,
  };
}

/** Build default MTP / Eagle crossover inputs anchored to a live `DeployPlanReport`. */
export function buildSpeculativeInputFromPlan(
  plan: DeployPlanReport,
  opts?: {
    readonly draftTokensK?: number;
    readonly acceptanceRateAlpha?: number;
    readonly batchSize?: number;
    readonly parallelDrafting?: boolean;
  },
): SpeculativeCrossoverInput {
  const s = plan.inputSummary;
  const params = analyzeParams(plan.spec);
  const pp = Math.max(1, s.ppSize);
  const tp = Math.max(1, s.tpSize);
  const dp = Math.max(1, s.dpSize ?? 1);
  const pcp = Math.max(1, s.pcpSize ?? 1);
  const singleGlobalTokActiveBytes = Math.max(1, plan.roofline.activeWeightBytesPerRank * pp);
  const activeParamsPerRank = Math.max(1, params.active / tp);

  // Derive MoE coupon-collector routing parameters when the model has routed experts.
  // Resident base routed bytes exclude EPLB redundant copies and include proportional quant scales.
  const firstMoeLayer = plan.spec.layers.find((l) => l.mlp.kind === "moe");
  const slices = plan.fourQuestions.q2Capacity.ppStageSlices;
  const sumAnatomy = (pick: (a: DeployPlanReport["weightAnatomy"]) => number): number =>
    slices && slices.length > 0
      ? slices.reduce((acc, sl) => acc + pick(sl.weightAnatomy), 0)
      : pick(plan.weightAnatomy) * pp;
  let moeRouting: SpeculativeMoeRoutingConfig | undefined;
  let activeWeightBytesPerRank = singleGlobalTokActiveBytes;
  if (firstMoeLayer && firstMoeLayer.mlp.kind === "moe") {
    const { numExperts, topK } = firstMoeLayer.mlp;
    const routedBaseBytes = sumAnatomy((a) => a.routedExpertBytes);
    if (routedBaseBytes > 0 && numExperts > 0 && topK > 0) {
      const nonRoutedWeightPool = sumAnatomy((a) => a.attentionBytes + a.denseMlpBytes + a.sharedExpertBytes);
      const totalQuantWeightPool =
        routedBaseBytes + sumAnatomy((a) => a.eplbRedundantBytes) + nonRoutedWeightPool;
      const totalScaleBytes = sumAnatomy((a) => a.quantScaleBytes);
      const routedScaleBytes =
        totalQuantWeightPool > 0 ? totalScaleBytes * (routedBaseBytes / totalQuantWeightPool) : 0;
      const nonRoutedScaleBytes =
        totalQuantWeightPool > 0 ? totalScaleBytes * (nonRoutedWeightPool / totalQuantWeightPool) : 0;
      const residentRoutedWeightBytesPerRank = routedBaseBytes + routedScaleBytes;
      // Sum actual non-routed weights across PP stages instead of scaling bottleneck stage by PP,
      // avoiding double-counting embed_tokens / lm_head that only reside on stage 0 / last stage.
      const denseWeightBytesPerRank =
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
              singleGlobalTokActiveBytes - residentRoutedWeightBytesPerRank * Math.min(1, topK / numExperts),
            );
      const expertBatchMultiplier = dp * pcp;
      moeRouting = {
        numExperts,
        topK,
        denseWeightBytesPerRank,
        residentRoutedWeightBytesPerRank,
        expertBatchMultiplier,
      };
      // 1-token-per-DP-lane active bytes (matching activeParamsPerRank = params.active / tp)
      const touched1PerLane = 1 - (1 - Math.min(1, topK / numExperts)) ** expertBatchMultiplier;
      activeWeightBytesPerRank = Math.max(
        1,
        denseWeightBytesPerRank + residentRoutedWeightBytesPerRank * touched1PerLane,
      );
    }
  } else if (slices && slices.length > 1) {
    // For dense models under PP > 1, sum per-stage active weights directly instead of multiplying bottleneck stage by PP.
    const totalDenseStageBytes = sumAnatomy(
      (a) =>
        a.attentionBytes +
        a.denseMlpBytes +
        a.sharedExpertBytes +
        a.embedLmHeadBytes +
        a.normRouterBytes +
        a.quantScaleBytes,
    );
    if (totalDenseStageBytes > 0) {
      activeWeightBytesPerRank = totalDenseStageBytes;
    }
  }

  const baseBatch = Math.max(1, plan.roofline.decodeBatchSize);
  const kvBytesPerSeqPerStep = Math.max(1, (plan.roofline.decodeKvTrafficBytesPerStep * pp) / baseBatch);
  const hbmEff = s.cudagraphMode === "NONE" ? 0.58 : 0.75;
  const mfuDecode = s.cudagraphMode === "FULL" || s.cudagraphMode === "FULL_DECODE_ONLY" ? 0.52 : 0.44;
  const draftRatio =
    plan.weightAnatomy.specDraftBytes > 0 && plan.weightAnatomy.totalPointBytes > 0
      ? Math.min(0.25, Math.max(0.02, plan.weightAnatomy.specDraftBytes / plan.weightAnatomy.totalPointBytes))
      : Math.min(0.15, Math.max(0.02, 1 / Math.max(16, plan.spec.numLayers)));

  return {
    draftTokensK: opts?.draftTokensK ?? Math.max(1, s.numSpecTokens || 3),
    acceptanceRateAlpha: opts?.acceptanceRateAlpha ?? 0.72,
    batchSize: opts?.batchSize ?? Math.max(1, Math.min(32, plan.roofline.decodeBatchSize)),
    activeWeightBytesPerRank,
    activeParamsPerRank,
    kvBytesPerSeqPerStep,
    effectiveHbmBandwidthGBs: Math.max(10, plan.card.hbmBandwidthGBs * hbmEff),
    effectiveComputeTflops: Math.max(1, plan.roofline.decodePeakComputeTflops * mfuDecode),
    dispatchOverheadMs: plan.spec.numLayers * (s.cudagraphMode === "NONE" ? 0.12 : 0.015),
    draftWeightFraction: round4(draftRatio),
    draftFlopFraction: round4(draftRatio),
    parallelDrafting: opts?.parallelDrafting ?? false,
    ...(moeRouting ? { moeRouting } : {}),
  };
}
