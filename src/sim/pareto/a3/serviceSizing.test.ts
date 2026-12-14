import { describe, expect, it } from "vitest";
import { getCatalogModel } from "../../modelspec/catalog";
import { evaluateDeployPlan } from "../../modelspec/deployCalculator";
import { evaluatePdDeployPlan, type PoolDeployInput } from "../../modelspec/pdDeployCalculator";
import { type Burst, fleetQuantile } from "./closedFleet";
import { describe as stats } from "./events";
import { simulateFleet } from "./fleet";
import { comparePullPlan } from "./pullPlan";
import { sizeMixed, sizePoolsByReplay } from "./serviceSizing";
import { latencyWindow, scoreService } from "./serviceWindow";

const side = {
  cardId: "a3-die64g",
  instanceCount: 1,
  weightPrecision: "bf16",
  kvCacheDtype: "auto",
  tpSize: 2,
  dpSize: 1,
  ppSize: 1,
  pcpSize: 1,
  dcpSize: 1,
  enableEp: false,
  gpuMemoryUtilization: 0.9,
  maxModelLen: 8192,
  maxNumBatchedTokens: 2048,
  maxNumSeqs: 64,
  cudagraphMode: "FULL_DECODE_ONLY",
} satisfies PoolDeployInput;
const common = { model: getCatalogModel("qwen3-8b")!.source, version: "v0.34.0" as const };
const plan = evaluateDeployPlan({
  version: common.version,
  model: getCatalogModel("qwen3-8b")!.spec,
  ...side,
});
const pd = evaluatePdDeployPlan({ ...common, connector: "MooncakeConnectorV1", prefill: side, decode: side });
const target: Burst = {
  input: 257,
  output: 7,
  concurrency: 11,
  waves: 3,
  budget: 4,
  isolated: false,
  qps: 2,
  first: 500,
  next: 100,
  reserve: 20,
  percentile: "P95",
};
const requests = (g: Burst) =>
  Array.from({ length: g.waves * g.concurrency }, () => ({ arrivalMs: 0, input: g.input, output: g.output }));
describe("closed-loop size search", () => {
  it("computes exact repeated order statistics instead of averaging per-instance quantiles", () => {
    for (let i = 1; i < 8; i++)
      for (let j = 1; j < 9; j++) {
        const parts = [
          { count: i, times: [1, 2, 3, 10] },
          { count: j, times: [3, 4, 40] },
        ];
        const truth = stats(parts.flatMap((p) => Array.from({ length: p.count }, () => p.times).flat()))!;
        expect(fleetQuantile(parts, 0.5)).toBeCloseTo(truth.p50, 10);
        expect(fleetQuantile(parts, 0.95)).toBeCloseTo(truth.p95, 10);
        expect(fleetQuantile(parts, 0.99)).toBeCloseTo(truth.p99, 10);
      }
    expect(fleetQuantile([{ count: 1, times: [] }], 0.5)).toBeNull();
  });
  it("matches every direct multi-replica run with sticky slots, uneven client quotas and an idle board", () => {
    for (const g of [
      target,
      { ...target, first: 36, next: 12 },
      { ...target, output: 1, first: 30, percentile: "P50" as const },
    ]) {
      const execution = { prequeue: true };
      const r = sizeMixed(plan, 12, g, { execution });
      expect(r.total).toBe(11);
      expect(r.complete).toBe(true);
      expect(r.base.active).toBe(11);
      for (const x of [r.base, ...r.rows]) {
        const ref = simulateFleet(plan, x.instances, requests(g), g.concurrency, execution);
        expect(x.cards).toBe(ref.cards);
        expect(x.qps).toBeCloseTo(ref.qps, 10);
        expect(x.outputPerCard).toBeCloseTo(ref.outputPerCard, 10);
        expect(x.score).toEqual(scoreService(latencyWindow(ref, false), g));
        expect(x.stableBlocks).toEqual(ref.stableBlocks);
      }
    }
  });
  it("reports the minimum passing card count for the tested scope, distinguishing sampled coverage, latency and rate", () => {
    const good = sizeMixed(plan, 1, target);
    expect(good.chosen?.instances).toBe(1);
    expect(good.kvStableChoice?.instances).toBe(1);
    const qps = good.rows[0]!.qps;
    const high = sizeMixed(plan, 3, { ...target, qps, reserve: 20 });
    expect(high.chosen!.instances).toBeGreaterThan(1);
    expect(high.chosen!.cards).toBe(Math.min(...high.rows.filter((r) => r.fits).map((r) => r.cards)));
    const impossible = sizeMixed(plan, 1, { ...target, first: 0.1, isolated: true });
    expect(impossible.rows).toHaveLength(4);
    expect(impossible.fastest).toBeNull();
    expect(impossible.chosen).toBeNull();
    const sampled = sizeMixed(plan, 7, target, { maxLayouts: 3 });
    expect(sampled.complete).toBe(false);
    expect(sampled.rows.map((x) => x.instances)).toEqual([1, 7, 11]);
    expect(() => sizeMixed(plan, 1, { ...target, waves: 0.5 })).toThrow();
    expect(() => sizeMixed(plan, 1, target, { overheadMs: 1 })).toThrow();
  });
  it("shows balanced concurrency separately and verifies every proposed change against full fleet replay", () => {
    const g = { ...target, concurrency: 1, qps: 21, first: 140, next: 22 };
    const fixed = sizeMixed(plan, 1, g);
    const flexible = sizeMixed(plan, 1, g, { varyConcurrency: true, maxLayouts: 12 });
    expect(fixed.alternative).toBeNull();
    expect(fixed.rows).toEqual(flexible.rows);
    expect(fixed.chosen).toBeNull();
    const trials = flexible.alternative!;
    expect(trials.chosen).not.toBeNull();
    expect(trials.complete).toBe(false);
    for (const x of trials.rows) {
      expect(x.concurrency).toBe(x.instances * x.perInstance);
      expect(x.requestCount).toBe(x.concurrency * g.waves);
      const jobs = requests({ ...g, concurrency: x.concurrency });
      const full = simulateFleet(plan, x.instances, jobs, x.concurrency);
      expect(x.score).toEqual(scoreService(latencyWindow(full, false), g));
      if (x.fits) {
        expect(x.score.goodQps).toBeGreaterThanOrEqual(trials.required);
        expect(x.instances).toBe(x.neededForRate);
      }
    }
    expect(() => sizePoolsByReplay(pd, g, { varyConcurrency: true })).toThrow(/总并发/);
  });
  it("scans every P/D allocation within the node cap at unchanged shared bandwidth, including all one-step alternatives", () => {
    const g = { ...target, isolated: true };
    const all = sizePoolsByReplay(pd, g, { payloadGiBps: 10, overheadMs: 2 });
    expect(all.total).toBe(6);
    expect(all.complete).toBe(true);
    const direct = comparePullPlan(pd, requests(g), {
      clientConcurrency: g.concurrency,
      payloadGiBps: 10,
      overheadMs: 2,
      nodeBudget: g.budget,
      sweep: true,
    });
    for (const b of direct.sensitivity) {
      const test = all.bands.find((y) => y.ratio === b.ratio)!;
      expect(test.payloadGiBps).toBe(b.payloadGiBps);
      for (const s of b.scenarios) {
        const result = test.rows.find((y) => y.P === s.P && y.D === s.D)!;
        expect(result.score).toEqual(scoreService(s.profile, g));
        expect(result.nodes).toBe(s.nodes);
        expect(result.cards).toBe(s.cards);
        expect(result.outputPerCard).toBe(s.outputPerCard);
      }
    }
    const small = sizePoolsByReplay(pd, { ...g, budget: 1 });
    expect(small.total).toBe(0);
    expect(small.chosen).toBeNull();
    expect(small.assumed).toBe(true);
    expect(() => sizePoolsByReplay(pd, g, { overheadMs: 2000 })).toThrow(/带宽/);
  });
});
