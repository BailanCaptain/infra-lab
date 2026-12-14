import { expect, it } from "vitest";
import { describe as stats } from "./events";
import { requestLimits, serviceMargin } from "./serviceMargin";
import { type Demand, scoreService } from "./serviceWindow";

const g: Demand = { first: 100, next: 20, qps: 8, reserve: 20, percentile: "P95", budget: 3 };
it("accounts for correlated latency failures, not only the two percentiles and total throughput", () => {
  const demand = { ...g, percentile: "P50" as const, qps: 2.4 };
  const times = Float64Array.of(50, 10, 50, 10, 50, 40, 200, 10);
  const marginal = { firstMs: 50, nextMs: 10 };
  const r = serviceMargin(1000, marginal, demand, { count: 1, limits: requestLimits(times, demand) });
  // Four raw requests per second, but only two meet both limits.
  expect(r.factor).toBeCloseTo(2 / 3, 12);
  expect(r.binding).toBe("达标 QPS");
  const sameOutlier = Float64Array.of(50, 10, 50, 10, 50, 10, 200, 40);
  const ok = serviceMargin(1000, marginal, demand, { count: 1, limits: requestLimits(sameOutlier, demand) });
  expect(ok.factor).toBeCloseTo(1, 12);
  expect(ok.ttft).toBe(r.ttft);
  expect(ok.tpot).toBe(r.tpot);
});

it("finds the exact scale boundary of explicit full traces with unequal quota multiplicities", () => {
  let seed = 15;
  const int = (cap: number) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed % cap;
  };
  for (let i = 0; i < 160; i++) {
    const demand = {
      ...g,
      percentile: i % 2 ? ("P50" as const) : ("P95" as const),
      reserve: int(75),
      qps: 0.1 + int(40),
    };
    const one = i % 5 === 0;
    const groups = Array.from({ length: 1 + (i % 2) }, () => ({
      count: 1 + int(6),
      rows: Array.from({ length: 1 + int(12) }, () => [1 + int(200), one ? 0 : 1 + int(45)] as const),
    }));
    const elapsed = 100 + int(4000);
    const all = groups.flatMap((a) => Array.from({ length: a.count }, () => a.rows).flat());
    const direct = (scale: number) =>
      scoreService(
        {
          elapsedMs: elapsed * scale,
          ttftMs: stats(all.map((x) => x[0] * scale))!,
          tpotMs: one ? null : stats(all.map((x) => x[1] * scale)),
          timings: Float64Array.from(all.flat(), (x) => x * scale),
        },
        demand,
      );
    const [a, b] = groups.map((x) => ({
      count: x.count,
      limits: requestLimits(Float64Array.from(x.rows.flat()), demand),
    }));
    const r = serviceMargin(elapsed, direct(1), demand, a!, b);
    const ok = (scale: number) => {
      const s = direct(scale);
      return s.meetsLatency && s.goodQps >= demand.qps / (1 - demand.reserve / 100);
    };
    expect(ok(r.factor * (1 - 1e-8))).toBe(true);
    expect(ok(r.factor * (1 + 1e-8))).toBe(false);
    if (one) expect(r.tpot).toBeNull();
  }
});
