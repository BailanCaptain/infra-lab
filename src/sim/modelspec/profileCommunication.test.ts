import { describe, expect, it } from "vitest";
import { evaluateDeployPlan } from "./deployCalculator";

function profile(a3: boolean, tp: number, dp: number, ep: boolean, buff = 200, t = 4096) {
  const r = evaluateDeployPlan({
    model: ep ? "Qwen3-30B-A3B" : "Qwen3-8B",
    cardId: a3 ? "a3-die64g" : "a2-64g",
    version: "v0.30.0",
    tpSize: tp,
    dpSize: dp,
    enableEp: ep,
    hcclBuffsizeMiB: buff,
    maxNumBatchedTokens: t,
    maxNumSeqs: 48,
    enableEplb: false,
  });
  const x = r.stages[4]!;
  expect(x.lowBytes).toBeLessThanOrEqual(x.pointEstimateBytes);
  expect(x.highBytes).toBeGreaterThanOrEqual(x.pointEstimateBytes);
  return x.pointEstimateBytes / 2 ** 30;
}
describe("startup communication residency", () => {
  it("keeps unused singleton groups out of the baseline and reproduces the measured 910B3 TP and DP jumps", () => {
    // wiki/sources/ascend-910b3-measured-baseline.md. Only TP=1 sets the runtime prior.
    for (const [tp, dp, ep, gib] of [
      [1, 1, false, 0.03],
      [2, 1, false, 0.43],
      [4, 1, false, 0.435],
      [8, 1, false, 0.44],
      [4, 1, true, 0.45],
      [4, 2, true, 0.55],
    ] as const) {
      expect(Math.abs(profile(false, tp, dp, ep) - gib)).toBeLessThan(0.04);
    }
  });
  it("applies a two-way HCCL_BUFFSIZE only on a materialized MC2 path", () => {
    expect(profile(true, 1, 1, false)).toBeCloseTo(0.07, 6);
    const delta = (a3: boolean, ep: boolean) => profile(a3, 4, 2, ep, 512) - profile(a3, 4, 2, ep);
    expect(delta(false, true)).toBe(0);
    expect(delta(true, false)).toBe(0);
    expect(delta(true, true)).toBeCloseTo((2 * (512 - 200)) / 1024, 7);
    // MC2-only omits the separate expert AllToAll.
    expect(profile(true, 4, 2, true) - profile(true, 4, 2, true, 200, 48)).toBeCloseTo(400 / 1024, 7);
  });
});
