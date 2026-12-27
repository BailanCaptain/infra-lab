import { describe, expect, it } from "vitest";
import { computeYAxisScale, detectGoodputFeaturePoints, type SweepCurvePoint } from "./sweepPlotMath";

function makeCurvePoint(
  id: string,
  xValue: number,
  outTokPerSec: number,
  goodputReqPerSec: number,
): SweepCurvePoint {
  return {
    xValue,
    xLabel: `C=${xValue}`,
    point: {
      id,
      axis: { kind: "closed", value: xValue },
      tier: "full",
      n: Math.max(24, xValue),
      evidence: { kind: "sim" },
      configKey: "cfg",
      workloadKey: "wl",
    },
    summary: {
      outputTokPerSec: outTokPerSec,
      goodputReqPerSec,
      ttftP95Ms: 100,
      tpotP95Ms: 20,
    },
  } as unknown as SweepCurvePoint;
}

describe("sweepPlotMath", () => {
  it("P2-22: avoids duplicate Y-axis tick labels on short-second domains (e.g. 0..0.1 s)", () => {
    for (const tickCount of [3, 4]) {
      const scale = computeYAxisScale([0.08, 0.09], null, 180, "s", tickCount);
      const labels = scale.ticks.map((t) => t.label);
      expect(new Set(labels).size, `ticks=${labels.join(",")}`).toBe(labels.length);
      expect(labels[0]).toBe("0");
    }

    const tinyReqScale = computeYAxisScale([0.008, 0.009], null, 180, "req/s", 4);
    const reqLabels = tinyReqScale.ticks.map((t) => t.label);
    expect(new Set(reqLabels).size).toBe(reqLabels.length);
  });

  it("P3-15: formats negative output delta with Unicode minus and guards zero-baseline Goodput", () => {
    const aNeg = [makeCurvePoint("a1", 8, 200, 1.0)];
    const bNeg = [makeCurvePoint("b1", 8, 160, 1.4)];
    const annNeg = detectGoodputFeaturePoints(aNeg, bNeg);
    expect(annNeg).toHaveLength(1);
    expect(annNeg[0]!.detail).toContain("−20.0%");
    expect(annNeg[0]!.detail).not.toContain("-20.0%");
    expect(annNeg[0]!.detail).toContain("+40.0%");

    const aZero = [makeCurvePoint("a2", 8, 200, 0)];
    const bZero = [makeCurvePoint("b2", 8, 150, 0.5)];
    const annZero = detectGoodputFeaturePoints(aZero, bZero);
    expect(annZero).toHaveLength(1);
    expect(annZero[0]!.detail).toContain("+0.500 req/s");
    expect(annZero[0]!.detail).not.toContain("+0.0%");
  });
});
