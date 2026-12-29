import { describe, expect, it } from "vitest";
import {
  buildParetoDataset,
  buildParetoSvgLayout,
  computeDiscreteParetoIndices,
  interactivityFromTpotMs,
  type ParetoRawPointInput,
  scaleThroughputByUnit,
} from "./paretoGeometry";

function makeInput(
  side: "A" | "B",
  slotValue: number,
  tpotP95Ms: number | null,
  outputTokPerSec: number | null,
  opts?: { chips?: number; dies?: number; selected?: boolean },
): ParetoRawPointInput {
  return {
    side,
    slotValue,
    slotLabel: `C=${slotValue}`,
    summary: {
      outputTokPerSec,
      tpotP95Ms,
      ttftP95Ms: 420,
      goodputReqPerSec: 2.5,
    },
    hardware: { chips: opts?.chips ?? 32, dies: opts?.dies ?? 64 },
    selected: opts?.selected,
  };
}

describe("paretoGeometry — 1000/TPOT_P95, Chip/Die/Cluster scaling, SLO gate, discrete hull & A→B vector", () => {
  it("computes exact interactivity 1000 / TPOT_P95 and guards invalid/zero values", () => {
    expect(interactivityFromTpotMs(50)).toBeCloseTo(20, 6);
    expect(interactivityFromTpotMs(25)).toBeCloseTo(40, 6);
    expect(interactivityFromTpotMs(0)).toBeNull();
    expect(interactivityFromTpotMs(-10)).toBeNull();
    expect(interactivityFromTpotMs(null)).toBeNull();
    expect(interactivityFromTpotMs(Number.NaN)).toBeNull();
  });

  it("scales throughput accurately across tok/s/Chip, tok/s/Die and tok/s/Cluster on dual-die A3", () => {
    const hw = { chips: 32, dies: 64 };
    expect(scaleThroughputByUnit(6400, "cluster", hw)).toBeCloseTo(6400, 6);
    expect(scaleThroughputByUnit(6400, "chip", hw)).toBeCloseTo(200, 6);
    expect(scaleThroughputByUnit(6400, "die", hw)).toBeCloseTo(100, 6);
  });

  it("extracts exact discrete upper-right Pareto frontier over feasible points only", () => {
    const indices = computeDiscreteParetoIndices([
      { x: 10, y: 900, feasible: false }, // infeasible (violates SLO), must never enter hull
      { x: 20, y: 400, feasible: true }, // frontier (highest Y among feasible)
      { x: 25, y: 300, feasible: true }, // dominated by (30, 350)
      { x: 30, y: 350, feasible: true }, // frontier
      { x: 40, y: 200, feasible: true }, // frontier (highest X)
      { x: 40, y: 180, feasible: true }, // dominated at same X
    ]);
    expect(indices).toEqual([1, 3, 4]);
  });

  it("partitions feasible vs infeasible points at the vertical TPOT SLO gate and classifies A→B vector crossings", () => {
    // TPOT SLO = 50 ms => X_gate = 20 tok/s/user
    const inputs: ParetoRawPointInput[] = [
      // Side A: C=8 (25ms -> 40 tok/s/u, 1600), C=16 (40ms -> 25 tok/s/u, 2800), C=32 (62.5ms -> 16 tok/s/u, 3600 INFEASIBLE)
      makeInput("A", 8, 25, 1600),
      makeInput("A", 16, 40, 2800),
      makeInput("A", 32, 62.5, 3600, { selected: true }),
      // Side B: C=8 (20ms -> 50, 1800), C=16 (33.3ms -> 30, 3200), C=32 (45ms -> 22.22, 4400 FEASIBLE!)
      makeInput("B", 8, 20, 1800),
      makeInput("B", 16, 33.3333, 3200),
      makeInput("B", 32, 45, 4400, { selected: true }),
    ];

    const dsChip = buildParetoDataset({ inputs, unit: "chip", sloTpotMs: 50 });
    expect(dsChip.sloGateInteractivity).toBeCloseTo(20, 6);
    expect(dsChip.feasibleCountA).toBe(2);
    expect(dsChip.feasibleCountB).toBe(3);

    // Every frontier point MUST be feasible
    expect(dsChip.frontierA.every((p) => p.feasible)).toBe(true);
    expect(dsChip.frontierB.every((p) => p.feasible)).toBe(true);
    expect(dsChip.combinedFrontier.every((p) => p.feasible)).toBe(true);
    // Side B strictly dominates Side A on the combined feasible frontier
    expect(dsChip.combinedFrontier.map((p) => p.id)).toEqual(["B-32", "B-16", "B-8"]);

    // Verify A -> B displacement vector at selected C=32: crosses INTO SLO feasible region & dominates
    const disp = dsChip.displacement!;
    expect(disp).not.toBeNull();
    expect(disp.from.id).toBe("A-32");
    expect(disp.to.id).toBe("B-32");
    expect(disp.sloTransition).toBe("entered-feasible");
    expect(disp.verdict).toBe("dominates");
    expect(disp.deltaInteractivity).toBeGreaterThan(0);
    expect(disp.deltaThroughput).toBeCloseTo((4400 - 3600) / 32, 6);
    expect(disp.deltaTpotMs).toBeCloseTo(-17.5, 6);

    // Tighten SLO to 40 ms (X_gate = 25 tok/s/user): both C=32 become infeasible, A->B still improves
    const dsTight = buildParetoDataset({ inputs, unit: "die", sloTpotMs: 40 });
    expect(dsTight.sloGateInteractivity).toBeCloseTo(25, 6);
    expect(dsTight.feasibleCountB).toBe(2);
    expect(dsTight.displacement?.sloTransition).toBe("both-infeasible");
    expect(dsTight.displacement?.deltaThroughput).toBeCloseTo((4400 - 3600) / 64, 6);

    // Verify SVG layout geometry: gate X inside plot, infeasible shade left of gate, arrow shaft + head present
    const layout = buildParetoSvgLayout(dsChip, { width: 520, height: 240 });
    expect(layout.sloGateX).not.toBeNull();
    expect(layout.infeasibleRect).not.toBeNull();
    expect(layout.infeasibleRect!.x).toBe(layout.plot.x);
    expect(layout.infeasibleRect!.x + layout.infeasibleRect!.width).toBeCloseTo(layout.sloGateX!, 6);
    expect(layout.combinedFrontierPath.startsWith("M")).toBe(true);
    expect(layout.vector).not.toBeNull();
    expect(layout.vector!.shaftPath.startsWith("M")).toBe(true);
    expect(layout.vector!.headPath.endsWith("Z")).toBe(true);
    // Point A (infeasible, x=16) is left of SLO gate; Point B (feasible, x=22.22) is right of SLO gate
    expect(layout.vector!.x1).toBeLessThan(layout.sloGateX!);
    expect(layout.vector!.x2).toBeGreaterThan(layout.sloGateX!);
  });

  it("classifies trade-off and SLO exit vectors accurately", () => {
    const inputs: ParetoRawPointInput[] = [
      makeInput("A", 16, 40, 2000, { selected: true }), // X=25 (feasible @ 50ms)
      makeInput("B", 16, 60, 3000, { selected: true }), // X=16.67 (infeasible @ 50ms), higher throughput
    ];
    const ds = buildParetoDataset({ inputs, unit: "cluster", sloTpotMs: 50 });
    expect(ds.displacement?.sloTransition).toBe("exited-feasible");
    expect(ds.displacement?.verdict).toBe("throughput-gain");
    expect(ds.displacement?.deltaThroughput).toBe(1000);
    expect(ds.displacement?.deltaInteractivity).toBeLessThan(0);
  });

  it("supports heterogeneous chip/die counts between Side A and Side B and null SLO gate", () => {
    const inputs: ParetoRawPointInput[] = [
      makeInput("A", 16, 40, 3200, { chips: 16, dies: 32, selected: true }), // 200/chip, 100/die
      makeInput("B", 16, 32, 4800, { chips: 32, dies: 64, selected: true }), // 150/chip, 75/die
      makeInput("A", 32, null, 4000, { chips: 16, dies: 32 }), // invalid TPOT -> ignored cleanly
    ];
    const dsChip = buildParetoDataset({ inputs, unit: "chip", sloTpotMs: null });
    expect(dsChip.points).toHaveLength(2);
    expect(dsChip.sloGateInteractivity).toBeNull();
    expect(dsChip.displacement?.sloTransition).toBe("no-gate");
    // B has higher cluster throughput (4800 vs 3200), but LOWER per-chip throughput (150 vs 200) and HIGHER interactivity (31.25 vs 25)
    expect(dsChip.displacement?.verdict).toBe("interactivity-gain");
    expect(dsChip.displacement?.deltaThroughput).toBeCloseTo(-50, 6);

    const dsCluster = buildParetoDataset({ inputs, unit: "cluster", sloTpotMs: null });
    expect(dsCluster.displacement?.verdict).toBe("dominates");
    expect(dsCluster.displacement?.deltaThroughput).toBeCloseTo(1600, 6);
  });

  it("preserves exact nondominated ties on frontier, enforces zero SLO gate, and uses strict dominance on SLO exits", () => {
    const tieInputs: ParetoRawPointInput[] = [
      makeInput("A", 16, 40, 2000, { selected: true }),
      makeInput("B", 16, 40, 2000, { selected: true }),
    ];
    const tieDs = buildParetoDataset({ inputs: tieInputs, unit: "cluster", sloTpotMs: 50 });
    expect(tieDs.points.every((p) => p.onCombinedFrontier)).toBe(true);
    expect(tieDs.combinedFrontier).toHaveLength(2);

    // Zero TPOT SLO is unsatisfiable: feasibleCount must be 0 without emitting Infinity into SVG coordinates
    const zeroSloDs = buildParetoDataset({ inputs: tieInputs, unit: "cluster", sloTpotMs: 0 });
    expect(zeroSloDs.feasibleCountA).toBe(0);
    expect(zeroSloDs.feasibleCountB).toBe(0);
    expect(zeroSloDs.points.every((p) => !p.feasible)).toBe(true);
    expect(zeroSloDs.sloGateInteractivity).toBeNull();

    // Crossing out of SLO by +0.05ms must NEVER claim "dominates"
    const exitDs = buildParetoDataset({
      inputs: [
        makeInput("A", 16, 50, 1000, { selected: true }),
        makeInput("B", 16, 50.05, 1100, { selected: true }),
      ],
      unit: "cluster",
      sloTpotMs: 50,
    });
    expect(exitDs.displacement?.sloTransition).toBe("exited-feasible");
    expect(exitDs.displacement?.verdict).toBe("throughput-gain");
  });
});
