import { describe, expect, it } from "vitest";
import {
  computeWindow,
  FFN,
  GATE_WEIGHT,
  SWIGLU_DOWN_SUMS,
  swigluFocus,
  swigluTimeline,
  UP_WEIGHT,
} from "../src/app/wiki/scene-compute-data";
import { spatialTeaching } from "../src/app/wiki/scene-teaching";

describe("spatial computation represents the article's complete arithmetic", () => {
  it("retains signed contributions and their exact cumulative sums in down", () => {
    for (let j = 0; j < 4; j++) {
      for (let k = 0; k < 6; k++) {
        expect(SWIGLU_DOWN_SUMS[j]![k + 1]! - SWIGLU_DOWN_SUMS[j]![k]!).toBeCloseTo(
          FFN.product[k]! * FFN.down[k]![j]!,
        );
      }
      expect(swigluFocus(1, 0, j).sum).toBeCloseTo(FFN.output[j]!);
    }
  });
  it("both projections, the gate, paired multiplication and down connect without invented values", () => {
    const round = (n: number) => Number(n.toFixed(2));
    const project = (row: number[], weight: number[][]) =>
      weight[0]!.map((_, j) => round(row.reduce((sum, x, k) => sum + x * weight[k]![j]!, 0)));
    expect(project(FFN.input, GATE_WEIGHT)).toEqual(FFN.gate);
    expect(project(FFN.input, UP_WEIGHT)).toEqual(FFN.up);
    expect(FFN.gate.map((g) => round(g * Number((1 / (1 + Math.exp(-g))).toFixed(3))))).toEqual(FFN.silu);
    expect(FFN.silu.map((s, j) => round(s * FFN.up[j]!))).toEqual(FFN.product);
    expect(project(FFN.product, FFN.down)).toEqual(FFN.output);
    expect(FFN.product[0]).toBeGreaterThan(FFN.up[0]!);
    expect(Math.abs(FFN.product[1]!)).toBeLessThan(Math.abs(FFN.up[1]!) * 0.1);
    expect(Math.sign(FFN.product[1]!)).not.toBe(Math.sign(FFN.up[1]!));
  });
  it("scrubbing is bounded and headings follow the same stages as geometry", () => {
    for (const p of [0, 0.15, 0.29, 0.48, 0.5, 0.74, 0.87, 1]) {
      const phase = swigluTimeline(p).phase;
      expect(phase).toBeGreaterThanOrEqual(0);
      expect(phase).toBeLessThan(4);
      expect(spatialTeaching(p).title).toBeTruthy();
    }
    expect(computeWindow(0, 0.2, 0.8)).toBe(0);
    expect(computeWindow(1, 0.2, 0.8)).toBe(1);
    expect(computeWindow(0.5, 0.2, 0.8)).toBeCloseTo(0.5);
  });
});
