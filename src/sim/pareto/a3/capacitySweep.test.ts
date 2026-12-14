import { describe, expect, it } from "vitest";
import { evaluateDeployPlan } from "../../modelspec/deployCalculator";
import { assessCapacity, type CapacitySweep, compareCapacity, exploreBlocks } from "./capacitySweep";
import { simulateFleet } from "./fleet";
import { latencyWindow } from "./serviceWindow";

describe("costing a KV pool without a device", () => {
  it("splits at actual branches including nonmonotone outcomes", () => {
    const data = [
      { low: 1, high: 6, value: 40 },
      { low: 7, high: 7, value: 18 },
      { low: 8, high: 64, value: 43 },
      { low: 65, high: null, value: 40 },
    ];
    const order: number[] = [];
    const result = exploreBlocks({ low: 3, high: 65536, point: 33 }, 9, (n) => {
      order.push(n);
      const hit = data.find((i) => i.low <= n && (i.high ?? Infinity) >= n)!;
      return { stableBlocks: hit, value: hit.value };
    });
    expect(order).toEqual([33, 3, 65536, 7]);
    expect(result.rows.map((r) => [r.low, r.high, r.result.value])).toEqual([
      [3, 6, 40],
      [7, 7, 18],
      [8, 64, 43],
      [65, 65536, 40],
    ]);
    expect(result.missing).toEqual([]);
  });
  it("does not fill gaps with interpolation or count missing integer ranges twice", () => {
    const { rows, missing } = exploreBlocks({ low: 10, high: 70, point: 35 }, 4, (n) => ({
      stableBlocks: { low: n, high: n },
    }));
    expect(rows.map((r) => r.blocks)).toEqual([10, 35, 52, 70]);
    const seen = [...rows, ...missing].flatMap((r) =>
      Array.from({ length: r.high - r.low + 1 }, (_, i) => i + r.low),
    );
    expect(seen).toHaveLength(61);
    expect(new Set(seen).size).toBe(61);
    expect(() =>
      exploreBlocks({ low: 1, high: 4, point: 5 }, 1, (n) => ({ stableBlocks: { low: 1, high: n } })),
    ).toThrow();
    expect(() =>
      exploreBlocks({ low: 1, high: 4, point: 1 }, 1, (n) => ({ stableBlocks: { low: n + 1, high: null } })),
    ).toThrow();
  });
  const base = (first: number, instances = 1) => {
    const profile = latencyWindow(
      {
        requests: [{ clientWaitMs: 0, ttftMs: first, tpotMs: 10 }],
        elapsedMs: 200,
        ttftMs: { mean: first, p50: first, p95: first, p99: first },
        tpotMs: { mean: 10, p50: 10, p95: 10, p99: 10 },
      },
      false,
    );
    return {
      instances,
      nodes: instances,
      cards: instances * 4,
      profile,
      qps: 5,
      outputPerCard: 100,
      stableBlocks: { low: 1, high: null },
      deferred: 0,
      preemptions: 0,
    };
  };
  const first = base(130),
    second = base(90),
    more = base(80, 2);
  const sweep: CapacitySweep = {
    basis: "plan",
    conditional: false,
    assumedDp: false,
    primary: first,
    low: 10,
    high: 12,
    point: 11,
    minimum: 8,
    startupRisk: false,
    missing: [],
    groups: [
      { low: 10, high: 11, blocks: 11, current: first, expanded: more },
      { low: 12, high: 12, blocks: 12, current: second, expanded: more },
    ],
  };
  const goals = { percentile: "P95" as const, first: 100, next: 12, qps: 4, budget: 2, reserve: 20 };
  it("withholds an unconditional decision on unsampled intervals, startup risk or contradictory service outcomes", () => {
    const a = assessCapacity(sweep, goals, "burst");
    expect(a.scenarios.map((r) => r.action)).toEqual(["expand", "keep"]);
    expect(a).toMatchObject({ required: 5, covered: 3, changes: true, decision: null, complete: true });
    const easy = { ...goals, first: 200 };
    expect(assessCapacity(sweep, easy, "burst")).toMatchObject({ stable: true, decision: "keep" });
    expect(assessCapacity({ ...sweep, conditional: true }, easy, "burst").decision).toBeNull();
    expect(assessCapacity({ ...sweep, assumedDp: true }, easy, "burst").decision).toBeNull();
    expect(assessCapacity({ ...sweep, startupRisk: true }, easy, "burst").decision).toBeNull();
    expect(
      assessCapacity(
        { ...sweep, groups: sweep.groups.slice(1), missing: [{ low: 10, high: 11 }] },
        easy,
        "burst",
      ).decision,
    ).toBeNull();
    expect(assessCapacity(sweep, { ...goals, budget: 1 }, "burst").scenarios[0]!.action).toBe("no-room");
    expect(assessCapacity(sweep, { ...easy, qps: 6 }, "burst").decision).toBe("both-miss");
    expect(assessCapacity(sweep, { ...easy, qps: 6 }, "trace")).toMatchObject({
      decision: "keep",
      required: null,
    });
  });

  it("inherits base execution when compareCapacity omits execution and rejects conflicting execution", () => {
    const plan = evaluateDeployPlan({
      model: "Qwen3-8B",
      cardId: "a3-die64g",
      version: "v0.34.0",
      weightPrecision: "bf16",
      tpSize: 2,
      dpSize: 1,
      enableEp: false,
      enableEplb: false,
      maxModelLen: 16384,
      maxNumSeqs: 64,
      maxNumBatchedTokens: 8192,
      cudagraphMode: "FULL_AND_PIECEWISE",
      gpuMemoryUtilization: 0.9,
      kvCacheDtype: "auto",
    });
    const jobs = Array.from({ length: 25 }, () => ({ arrivalMs: 0, input: 128, output: 5 }));
    const padded = { graphPadding: true } as const;
    const baseFleet = simulateFleet(plan, 1, jobs, 5, padded);
    const goal = { percentile: "P95" as const, first: 6000, next: 60, qps: 100, budget: 4, reserve: 0 };

    const explicitSweep = compareCapacity(plan, baseFleet, jobs, 5, {
      exclusive: false,
      fromArrival: false,
      execution: padded,
    });
    const inheritedSweep = compareCapacity(plan, baseFleet, jobs, 5, {
      exclusive: false,
      fromArrival: false,
    });
    const explicitAssessed = assessCapacity(explicitSweep, goal, "burst");
    const inheritedAssessed = assessCapacity(inheritedSweep, goal, "burst");

    expect(inheritedAssessed.decision).toBe("expand");
    expect(inheritedAssessed.decision).toBe(explicitAssessed.decision);
    expect(inheritedAssessed.scenarios[0]!.more!.qps).toBeCloseTo(
      explicitAssessed.scenarios[0]!.more!.qps,
      6,
    );
    expect(() =>
      compareCapacity(plan, baseFleet, jobs, 5, {
        exclusive: false,
        fromArrival: false,
        execution: { graphPadding: false },
      }),
    ).toThrow(/执行配置/);
  });
});
