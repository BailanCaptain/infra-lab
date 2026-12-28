import { describe, expect, it } from "vitest";
import type { AisBenchPerfReport, Cell, MetricRow, Stat, StatMetric } from "@/sim/pareto/a3/aisBenchTypes";
import { evaluateWorkbenchDeployment } from "@/sim/pareto/a3/workbenchTrace";
import { summarizeTradeoff } from "./AnalysisCharts";
import { analysisChoices } from "./AnalysisStage";
import type { ReplaySource } from "./useRuntimeSweep";

function cell(value: number | null): Cell {
  return value === null
    ? { value: null, origin: null, links: null, missing: "not-collected" }
    : { value, origin: "simulated", links: null, missing: null };
}

function row(p95: number | null, p99: number | null): MetricRow {
  const cells: Record<Stat, Cell> = {
    Avg: cell(p95),
    Min: cell(p95),
    Max: cell(p99),
    P50: cell(p95),
    P75: cell(p95),
    P90: cell(p95),
    P95: cell(p95),
    P99: cell(p99),
  };
  return {
    unit: "ms",
    sampleUnit: "request",
    sampleCount: 10,
    requestCount: 10,
    sourceN: 10,
    cells,
  };
}

type LatencyMetric = Extract<StatMetric, "TTFT" | "TPOT" | "ITL" | "E2EL">;

function fakeSource(
  p95s: Record<LatencyMetric, number | null>,
  p99s: Record<LatencyMetric, number | null>,
  throughput: number,
): ReplaySource {
  const report = {
    sampleRows: {
      TTFT: row(p95s.TTFT, p99s.TTFT),
      TPOT: row(p95s.TPOT, p99s.TPOT),
      ITL: row(p95s.ITL, p99s.ITL),
      E2EL: row(p95s.E2EL, p99s.E2EL),
    },
    totals: {
      OutputTokenThroughput: { scalar: cell(throughput) },
    },
  } as unknown as AisBenchPerfReport;
  return { report } as ReplaySource;
}

describe("AnalysisStage P2-03 & AnalysisCharts tradeoff integrity", () => {
  it("P2-03: heterogeneous PD ratio choices use decodeCardId maxRanksPerNode (2P1D on A3+A2 = 4 nodes never recommends 5-node 1P2D)", () => {
    const dep4 = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-30b-a3b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g", // 16 ranks/node -> tp16 = 1 node/P
        decodeCardId: "a2-64g", // 8 ranks/node -> tp16 = 2 nodes/D
        tpSize: 16,
        decodeTpSize: 16,
        prefillInstances: 2,
        decodeInstances: 1, // 2*1 + 1*2 = 4 nodes total
      },
    });
    const ratioOpts4 = analysisChoices(dep4.effectiveConfig, "ratio");
    expect(ratioOpts4.map((o) => o.name)).not.toContain("1P + 2D");
    expect(ratioOpts4.map((o) => o.name)).toEqual(["2P + 1D"]);

    const dep6 = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-30b-a3b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        decodeCardId: "a2-64g",
        tpSize: 16,
        decodeTpSize: 16,
        prefillInstances: 4,
        decodeInstances: 1, // 4*1 + 1*2 = 6 nodes total
      },
    });
    const ratioOpts6 = analysisChoices(dep6.effectiveConfig, "ratio");
    expect(ratioOpts6.map((o) => o.name)).toEqual(["2P + 2D", "4P + 1D"]);

    // P2-01: 2P + 16D MUST NOT generate out-of-bounds 1P + 17D (> MAX_WORKBENCH_INSTANCES_PER_ROLE)
    const depMaxD = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        tpSize: 2,
        decodeTpSize: 2,
        prefillInstances: 2,
        decodeInstances: 16,
      },
    });
    const ratioMaxD = analysisChoices(depMaxD.effectiveConfig, "ratio");
    expect(ratioMaxD.map((o) => o.name)).not.toContain("1P + 17D");

    // P2-02: invalid decodeDpLocalSize=3 (does not divide decodeDpSize=4) is ignored like deploy/evaluator.ts
    const depInvalidDpLocal = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        tpSize: 2,
        decodeTpSize: 2,
        decodeDpSize: 4,
        decodeDpLocalSize: 3,
        prefillInstances: 3,
        decodeInstances: 1, // 3*1 + 1*1 = 4 nodes total
      },
    });
    const ratioInvalidDp = analysisChoices(depInvalidDpLocal.effectiveConfig, "ratio");
    expect(ratioInvalidDp.map((o) => o.name)).toEqual(["1P + 3D", "2P + 2D", "3P + 1D"]);
  });

  it("Chart integrity: missing P99 values never falsely report 'P99 未见上升' and zero-baseline rises report ms delta", () => {
    const aMissing = fakeSource(
      { TTFT: 200, TPOT: 40, ITL: 40, E2EL: 2000 },
      { TTFT: null, TPOT: null, ITL: null, E2EL: null },
      500,
    );
    const bMissing = fakeSource(
      { TTFT: 180, TPOT: 38, ITL: 38, E2EL: 1900 },
      { TTFT: null, TPOT: null, ITL: null, E2EL: null },
      600,
    );
    const msgMissing = summarizeTradeoff(aMissing, bMissing);
    expect(msgMissing).toContain("缺少 P99 尾时延数据");
    expect(msgMissing).not.toContain("未见上升");

    const aPartial = fakeSource(
      { TTFT: 200, TPOT: 40, ITL: 40, E2EL: 2000 },
      { TTFT: 260, TPOT: null, ITL: null, E2EL: null },
      500,
    );
    const bPartial = fakeSource(
      { TTFT: 180, TPOT: 38, ITL: 38, E2EL: 1900 },
      { TTFT: 240, TPOT: null, ITL: null, E2EL: null },
      600,
    );
    const msgPartial = summarizeTradeoff(aPartial, bPartial);
    expect(msgPartial).toContain("已采集指标（TTFT）");
    expect(msgPartial).toContain("缺少 P99 数据");

    const aFull = fakeSource(
      { TTFT: 200, TPOT: 40, ITL: 40, E2EL: 2000 },
      { TTFT: 260, TPOT: 50, ITL: 50, E2EL: 2500 },
      500,
    );
    const bFullBetter = fakeSource(
      { TTFT: 180, TPOT: 38, ITL: 38, E2EL: 1900 },
      { TTFT: 240, TPOT: 48, ITL: 48, E2EL: 2300 },
      600,
    );
    expect(summarizeTradeoff(aFull, bFullBetter)).toContain("当前样本的时延 P99 未见上升");

    const bFullWorse = fakeSource(
      { TTFT: 180, TPOT: 38, ITL: 38, E2EL: 1900 },
      { TTFT: 320, TPOT: 48, ITL: 48, E2EL: 2300 },
      600,
    );
    expect(summarizeTradeoff(aFull, bFullWorse)).toContain("TTFT P99 上升");

    // P3-04: zero baseline (0 -> 1 ms) is not "missing data"
    const aZero = fakeSource(
      { TTFT: 200, TPOT: 40, ITL: 0, E2EL: 2000 },
      { TTFT: 260, TPOT: 50, ITL: 0, E2EL: 2500 },
      500,
    );
    const bZeroRise = fakeSource(
      { TTFT: 180, TPOT: 38, ITL: 1, E2EL: 1900 },
      { TTFT: 240, TPOT: 48, ITL: 1, E2EL: 2300 },
      600,
    );
    const zeroMsg = summarizeTradeoff(aZero, bZeroRise);
    expect(zeroMsg).toContain("ITL P99 由 0 ms 升至 1 ms");
    expect(zeroMsg).not.toContain("缺少 P99");
  });
});
