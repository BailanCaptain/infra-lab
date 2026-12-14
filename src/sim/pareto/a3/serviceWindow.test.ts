import { describe, expect, it } from "vitest";
import { describe as distribution } from "./events";
import { assessScale, latencyWindow, scoreService } from "./serviceWindow";

const goal = { percentile: "P95" as const, first: 100, next: 10, qps: 10, reserve: 20, budget: 3 };
function windowFor(samples: [number, number | null, number?][], elapsedMs = 1000, fromArrival = false) {
  const requests = samples.map(([ttftMs, tpotMs, clientWaitMs = 0]) => ({ ttftMs, tpotMs, clientWaitMs }));
  return latencyWindow(
    {
      requests,
      elapsedMs,
      ttftMs: distribution(samples.map(([x]) => x))!,
      tpotMs: distribution(samples.flatMap(([, y]) => (y === null ? [] : [y]))),
    },
    fromArrival,
  );
}
function row(P: number, D: number, qps: number, first = 70, next = 9, misses = 0) {
  const samples = Array.from({ length: 100 }, (_, i): [number, number] => [i < misses ? 110 : first, next]);
  return { P, D, nodes: P + D, cards: 4 * P + D, profile: windowFor(samples, 100000 / qps) };
}
const base = row(1, 1, 8);
const p = row(2, 1, 10);
const d = row(1, 2, 13);
const group = (scenarios: ReturnType<typeof row>[], ratio = 1) => ({
  ratio,
  payloadGiBps: 5 * ratio,
  scenarios,
});
const run = (rows: ReturnType<typeof row>[], changes = {}, arrival: "burst" | "target" | "trace" = "burst") =>
  assessScale([group(rows)], { ...goal, ...changes }, arrival).groups[0]!;

describe("request-level SLO accounting", () => {
  it("preserves the intersection, exclusive misses and one-token responses", () => {
    const t = windowFor(
      [
        [100, null],
        [100, 10],
        [101, 10],
        [100, 11],
        [120, 12],
      ],
      2000,
    );
    expect(scoreService(t, goal)).toMatchObject({
      total: 5,
      pass: 2,
      goodQps: 1,
      firstOnly: 1,
      nextOnly: 1,
      both: 1,
      meetsLatency: false,
    });
    expect(scoreService(windowFor([[100, null]]), goal)).toMatchObject({
      pass: 1,
      nextMs: null,
      meetsLatency: true,
    });
    expect(scoreService(t, { ...goal, percentile: "P50" })).toMatchObject({ pass: 2, meetsLatency: false });
  });
  it("two passing marginal P95s can have fewer than 95% jointly passing", () => {
    const samples = Array.from({ length: 100 }, (_, i): [number, number] => [
      i < 4 ? 101 : 99,
      i >= 96 ? 11 : 9,
    ]);
    expect(scoreService(windowFor(samples), goal)).toMatchObject({
      meetsLatency: true,
      pass: 92,
      goodQps: 92,
    });
  });
  it("accounts for client backpressure on the actual request before taking a percentile", () => {
    const times: [number, number, number][] = [
      [80, 4, 0],
      [50, 4, 60],
      [20, 4, 70],
    ];
    expect(scoreService(windowFor(times), goal)).toMatchObject({ pass: 3, firstMs: 77 });
    expect(scoreService(windowFor(times, 1000, true), goal)).toMatchObject({ pass: 2, firstMs: 108 });
  });
});

describe("P/D one-instance sensitivity", () => {
  it("excludes over-budget, TTFT and TPOT misses even when those rows are fastest", () => {
    expect(run([base, p, d], { budget: 1 }).reason).toBe("over-budget");
    expect(run([base, p, d], { budget: 2 }).reason).toBe("no-room");
    expect(run([base, p, d], { first: 1 }).reason).toBe("latency");
    expect(run([base, p, row(1, 2, 13, 101)]).choice).toBe("prefill");
    expect(run([base, p, row(1, 2, 13, 99, 11)]).choice).toBe("prefill");
    expect(run([base, p, d]).choice).toBe("decode");
  });
  it("uses jointly successful QPS, not raw throughput, and ties prefer lower resource use", () => {
    const r = run([base, p, row(1, 2, 10.2, 90, 10, 4)]);
    expect(r.choice).toBe("prefill");
    expect(r.scenarios[2]!.score.goodQps).toBeCloseTo(9.792);
    expect(run([base, row(2, 1, 13), d]).choice).toBe("decode");
    expect(run([base, p, d], { qps: 6.4 }).reason).toBe("sufficient");
    expect(run([base, row(2, 1, 8), row(1, 2, 8)]).reason).toBe("no-gain");
    expect(run([base, p, d], { qps: 14 }).reason).toBe("improve");
    expect(run([base, p, d]).reason).toBe("reaches-rate");
  });
  it("for a finite arrival trace, prefer rescuing requests over draining faster", () => {
    expect(run([base, p, d], {}, "target").reason).toBe("served");
    const r = run([row(1, 1, 8, 80, 9, 5), row(2, 1, 10, 84, 9, 1), row(1, 2, 13, 85, 9, 3)], {}, "trace");
    expect(r.choice).toBe("prefill");
    expect(r.requiredQps).toBeNull();
    expect(r.reason).toBe("more-served");
  });
  it("only reports a stable direction if every tested link agrees", () => {
    const x = group([base, p, d]);
    expect(assessScale([x], goal, "burst").agreement).toBe("single");
    const many = [group([base, p, row(1, 2, 6)], 0.5), x, group([base, p, d], 2)];
    expect(assessScale(many, goal, "burst").agreement).toBe("changes");
    expect(assessScale(many, { ...goal, budget: 2 }, "burst").agreement).toBe("same");
  });
});
