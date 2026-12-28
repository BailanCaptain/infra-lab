import { describe, expect, it } from "vitest";
import { evaluateDeployPlan } from "../../src/sim/modelspec/deployCalculator";
import { CALIBRATION_CONFIGS } from "../../src/sim/pareto/a3/calibrationFixtures";
import { corpus } from "../../src/sim/pareto/a3/corpus";
import type { Batch } from "../../src/sim/pareto/a3/events";
import { operatorClock } from "../../src/sim/pareto/a3/operatorClock";
import type { MeasuredHistoricalVersion } from "../../src/sim/rules/types";
import { resolveHistoricalReplayVersion } from "../../src/sim/rules/versionNormalization";
import { expectedPeak } from "./expertOccupancy";
import { sparseTransfer } from "./profileTransfer";
import { sparseShapeStudy, sparseStudyClock } from "./sparseStudy";

describe("expert occupancy under uniform routing", () => {
  it("matches the distinct expert count on the busiest rank exhaustively in small top-k cases", () => {
    const pairs = [
      [0, 1],
      [0, 2],
      [0, 3],
      [1, 2],
      [1, 3],
      [2, 3],
    ];
    const peak = expectedPeak(4, 2, 2);
    expect(peak(0)).toBe(0);
    function brute(left: number, seen: Set<number>): number {
      if (left === 0) {
        const a = [...seen].filter((e) => e < 2).length;
        return Math.max(a, seen.size - a);
      }
      return pairs.reduce((s, p) => s + brute(left - 1, new Set([...seen, ...p])), 0) / pairs.length;
    }
    for (let n = 1; n <= 4; n++) expect(peak(n)).toBeCloseTo(brute(n, new Set()), 12);
    expect(peak(1)).toBeCloseTo(4 / 3, 12);
    expect(peak(8192)).toBe(2);
    expect(() => peak(-1)).toThrow();
    expect(() => expectedPeak(4, 5, 2)).toThrow();
    expect(() => expectedPeak(4, 1, 3)).toThrow();
  });
  it("bounds the expected peak between average occupancy and per-rank capacity", () => {
    const peak = expectedPeak(256, 8, 16);
    for (const n of [1, 2, 8, 32, 64, 128, 256, 4096]) {
      const a = 16 * (1 - (1 - 8 / 256) ** n);
      expect(peak(n)).toBeGreaterThanOrEqual(a - 1e-10);
      expect(peak(n)).toBeLessThanOrEqual(Math.min(16, n * 8));
      expect(peak(n)).toBeGreaterThanOrEqual(peak(n - 1) - 1e-10);
    }
    expect(peak(64)).toBeCloseTo(15.838, 3);
  });
});

it("compares version-matched single-query curves to independent multi-query labels only", () => {
  const { rows, total, common, short } = sparseShapeStudy();
  expect(total).toBe(362);
  expect(common.map((x) => x.n)).toEqual([307, 307, 307]);
  expect(short.map((x) => x.n)).toEqual([75, 75, 75]);
  expect(rows.every((r) => r.total % r.b === 0 && r.b > 1 && r.mean >= 128)).toBe(true);
  const sample = rows.find((r) => r.heads === 8 && r.total === 4100 && r.b === 4)!;
  expect(sample.observedUs).toBeCloseTo(4677.04, 2);
  expect(sample.packed!).toBeGreaterThan(9500);
  expect(sample.sum!).toBeGreaterThan(sample.observedUs);
  expect(short[1]!.median).toBeLessThan(15);
  expect(short[1]!.pass).toBeLessThan(short[0]!.pass!);
});

it("only substitutes the SFA charge and keeps split decode, prefix and missing-shape controls intact", () => {
  const historicalVersion: MeasuredHistoricalVersion = "v0.30.0";
  const stack = evaluateDeployPlan({
    model: CALIBRATION_CONFIGS["GLM-5.2"],
    cardId: "a3-die64g",
    version: resolveHistoricalReplayVersion(historicalVersion),
    weightPrecision: "w8a8_dynamic",
    tpSize: 8,
    dpSize: 2,
    enableEp: true,
    maxModelLen: 67000,
    maxNumBatchedTokens: 4096,
    maxNumSeqs: 48,
  });
  const clock = operatorClock(stack);
  const group = sparseStudyClock(clock, "same-batch", 8, 512, 2048);
  const split = sparseStudyClock(clock, "sum", 8, 512, 2048);
  const capped = sparseStudyClock(clock, "capped", 8, 512, 2048);
  const sample: Batch = {
    chunks: Array.from({ length: 4 }, () => ({ tokens: 1024, prefix: 0 })),
    contexts: [],
    logits: 4,
  };
  const ref = clock(sample, 2);
  const old = ref.charges
    .filter((x) => x.operator === "SparseFlashAttention")
    .reduce((s, x) => s + x.us / 1000, 0);
  expect(old).toBeGreaterThan(750);
  expect(capped(sample, 2).ms).toBeCloseTo(ref.ms - old / 2, 8);
  expect(group(sample, 2).ms).toBeLessThan(ref.ms - 350);
  expect(split(sample, 2).ms).toBeLessThan(ref.ms - 300);
  expect(clock(sample, 2)).toEqual(ref);
  for (const other of [
    { chunks: [], contexts: [1024, 1025], logits: 2 },
    { ...sample, chunks: sample.chunks.map((c) => ({ ...c, prefix: 2048 })) },
  ]) {
    for (const check of [group, split, capped]) expect(check(other, 2).ms).toBeCloseTo(clock(other, 2).ms, 8);
  }
});

it("uses one earlier pilot with fixed clock speed across the full sensitivity grid; feedback remains in physical ms", () => {
  const { scenarios, setup } = sparseTransfer(corpus);
  expect(new Set(scenarios.map((s) => s.name)).size).toBe(16);
  expect(setup.blocks).toBe(717);
  const scenario = (name: string) => scenarios.find((x) => x.name === name)!;
  const base = scenario("packed/0/avg");
  const delayed = scenario("capped/1/avg");
  const instant = scenario("capped/0/avg");
  expect(base.mean.rows[0]!.errors.ttftMs).toBeCloseTo(22.1924, 3);
  expect(instant.mean.rows[0]!.errors.ttftMs).toBeGreaterThan(15);
  expect(delayed.mean.rows[0]!.errors.ttftMs).toBeLessThan(2);
  expect(delayed.mean.rows[0]!.errors.tpotMs).toBeGreaterThan(5);
  expect(scenario("capped/1/max").mean.rows.map((x) => x.allPass)).toEqual([true, false, false]);
  for (const r of scenarios) {
    expect(r.mean.rows.map((x) => x.input)).toEqual([1024, 4096, 16384]);
    expect(r.repeat.rows[0]!.input).toBe(65536);
    expect(r.mean.rows.every((x) => x.anchors.length === 1 && x.anchors[0] === "pilot-64k")).toBe(true);
    expect(r.mean.trialCount).toBe(9);
  }
  expect(base.repeat.rows[0]!.estimate.outputTps).toBeCloseTo((256 * 1024) / 9676.4, 7);
}, 60000);
