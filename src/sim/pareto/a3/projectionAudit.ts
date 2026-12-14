import type { ProjectionProfile } from "./deviceSteps";
import { lookupKernel } from "./kernels";
import { linearFallbackUs } from "./roofline";
export function auditProjection(p: ProjectionProfile) {
  const estimate = (n: number, observed: number, count: number) => {
    const h = lookupKernel("mm16", [4096, n], 4);
    const us = h?.us ?? linearFallbackUs(4, 4096, n, 2);
    return {
      shape: [4, 4096, n],
      count,
      observed,
      estimateUs: us,
      basis: h ? (h.lower === h.upper ? "sample" : "interpolation") : "estimate",
      errorPercent: 100 * (us / observed - 1),
    };
  };
  const split = estimate(128, p.split.matmulUs, 22),
    fused = estimate(256, p.fused.matmulUs, 11);
  const delta = p.tpot[1] - p.tpot[0];
  return {
    split,
    fused,
    observedMatmulDeltaUs: 11 * fused.observed - 22 * split.observed,
    estimatedMatmulDeltaUs: 11 * fused.estimateUs - 22 * split.estimateUs,
    partialSumUs: [22 * (p.split.matmulUs + p.split.castUs), 11 * (p.fused.matmulUs + p.fused.castUs)],
    observedTailTotalUs: [p.split.totalUs, p.fused.totalUs],
    itlDeltaMs: p.itl[1] - p.itl[0],
    tpotDeltaMs: delta,
    reportedTpotDeltaMs: p.reportedTpotDelta,
    tpotConsistent: Math.abs(delta - p.reportedTpotDelta) <= 0.015 + 1e-12,
  };
}
