import { describe, expect, it } from "vitest";
import { FFN, SWIGLU_DOWN_SUMS, swigluTimeline } from "../src/app/wiki/scene-compute-data";

describe("SwiGLU waits for the operands that each operation needs", () => {
  it("keeps channelwise gating separate from the subsequent weighted sum", () => {
    FFN.product.forEach((value, j) => {
      expect(Number((FFN.silu[j]! * FFN.up[j]!).toFixed(2))).toBe(value);
    });
    expect(FFN.product[0]!).toBeGreaterThan(FFN.up[0]!);
    expect(Math.abs(FFN.product[1]!)).toBeLessThan(FFN.up[1]! / 10);
    expect(FFN.product[1]!).toBeLessThan(0);
    expect(SWIGLU_DOWN_SUMS).toEqual([
      [0, 3.73, 3.66, 3.72, 3.73, 3.73, 3.44],
      [0, 0, -0.07, -0.13, -0.14, -1.13, -1.13],
      [0, 3.73, 3.73, 3.67, 3.68, 4.67, 4.38],
      [0, -3.73, -3.8, -3.8, -3.79, -4.78, -4.49],
    ]);
  });
  it("forms both projection terms before summing, then transforms, pairs, and sums down contributions", () => {
    for (let n = 0; n <= 1000; n++) {
      const t = swigluTimeline(n / 1000);
      if (t.silu > 0) expect(t.gateReady && t.upReady).toBe(true);
      if (t.pair > 0) expect(t.silu).toBe(1);
      if (t.operation === "down") expect(t.pair).toBe(1);
      if (t.reductions.some((at) => at > 0)) expect(t.arrivals.every((at) => at === 1)).toBe(true);
      expect(t.reductions.filter((at) => at > 0 && at < 1).length).toBeLessThanOrEqual(1);
    }
    expect(swigluTimeline(1).downSum).toBe(1);
    expect(swigluTimeline(0).downSum).toBe(0);
    expect(swigluTimeline(0).arrivals).toEqual([0, 0, 0, 0]);
  });
});
