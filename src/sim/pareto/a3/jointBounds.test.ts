import { expect, it } from "vitest";
import { describe as measure } from "./events";
import { combineSupport, pairedBounds, passedBounds, revisionSupport, thresholdSupport } from "./jointBounds";
import { example, planCapacity } from "./planning";

it("contains the observed joint count with finite samples, arbitrary dependence and rounded P50/P95", () => {
  const round = (n: number) => Math.round(n * 100) / 100;
  let seed = 947;
  const draw = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed % 10000) / 1000 + 0.1;
  };
  for (let n = 1; n <= 256; n++) {
    const xs = Array.from({ length: n }, () => [draw(), draw()] as const);
    const f = measure(xs.map((x) => x[0]))!,
      t = measure(xs.map((x) => x[1]))!;
    const p = {
      P50: { first: round(f.p50), next: round(t.p50), rate: 256 },
      P95: { first: round(f.p95), next: round(t.p95), rate: 256 },
    };
    for (const delta of [-0.006, 0, 0.004, 0.01, 1]) {
      const goal = { ...example, first: p.P95.first + delta, next: p.P95.next + delta };
      const bounds = pairedBounds(2 * n, p, p, goal);
      const actual = xs.filter(([x, y]) => x <= goal.first && y <= goal.next).length;
      expect(bounds.base.low).toBeLessThanOrEqual(actual);
      expect(bounds.base.high).toBeGreaterThanOrEqual(actual);
      expect(bounds.lowQps).toBeLessThanOrEqual(actual / n);
      expect(bounds.highQps).toBeGreaterThanOrEqual(actual / n);
    }
  }
});

it("retains aggregate counts without asserting equal per-arm requests as a measured fact", () => {
  const r = planCapacity(example)!.best!;
  expect(r.joint).toMatchObject({
    assumedPerArm: 64,
    base: { low: 56, high: 64 },
    fused: { low: 56, high: 64 },
    minReplicas: 5,
    conservativeReplicas: 6,
  });
  expect(r.joint.lowQps).toBeCloseTo(0.878435, 6);
  const threshold = planCapacity({ ...example, first: 5963.06, next: 58.46 })!.rows.find(
    (row) => row.concurrency === 16,
  )!;
  expect(threshold.support).toBe("unknown");
  expect(threshold.joint.conservativeReplicas).toBeNull();
  const p = { p50: 5, p95: 7 };
  expect(passedBounds(64, p, 7)).toEqual({ low: 32, high: 64 });
  expect(passedBounds(64, p, 7.01)).toEqual({ low: 60, high: 64 });
  expect(passedBounds(64, p, 4)).toEqual({ low: 0, high: 32 });
  expect(() => passedBounds(0, p, 1)).toThrow();
  expect(() => passedBounds(64, { p50: 8, p95: 5 }, 1)).toThrow();
});

it("keeps a rounded tie at the latency target undecided instead of passing it", () => {
  expect(thresholdSupport(58.454, 58.46)).toBe("pass");
  expect(thresholdSupport(58.46, 58.46)).toBe("unknown");
  expect(thresholdSupport(58.464, 58.46)).toBe("unknown");
  expect(thresholdSupport(58.466, 58.46)).toBe("miss");
  expect(combineSupport(["pass", "pass"])).toBe("pass");
  expect(combineSupport(["pass", "unknown"])).toBe("unknown");
  expect(combineSupport(["unknown", "miss", "pass"])).toBe("miss");
  const rev = { P50: { first: 3000, next: 40, rate: 200 }, P95: { first: 5963.06, next: 58.46, rate: 200 } };
  const at = { first: 5963.06, next: 58.46 };
  expect(revisionSupport(64, rev, at, "P95")).toBe("unknown");
  expect(revisionSupport(64, rev, { first: 5963.07, next: 58.47 }, "P95")).toBe("pass");
  expect(revisionSupport(64, rev, { first: 5963.06, next: 58.44 }, "P95")).toBe("miss");
  // The lower quantile cannot rescue a tied P95, but a passing P95 settles P50.
  expect(revisionSupport(64, rev, at, "P50")).toBe("pass");
  const tie = { P50: { first: 3000, next: 58.46, rate: 200 }, P95: { first: 5963.06, next: 70, rate: 200 } };
  expect(revisionSupport(64, tie, { first: 6000, next: 58.46 }, "P50")).toBe("unknown");
  expect(revisionSupport(64, tie, { first: 6000, next: 58.4 }, "P50")).toBe("miss");
});

it("handles exact 0.005 ms decimal endpoints without IEEE-754 drift while keeping zero-resolution exact", () => {
  expect(thresholdSupport(16.01, 16.005)).toBe("unknown");
  expect(thresholdSupport(16.01, 16.004999)).toBe("miss");
  expect(thresholdSupport(5963.06, 5963.065)).toBe("pass");
  expect(thresholdSupport(5963.06, 5963.064999)).toBe("unknown");
  expect(thresholdSupport(10, 10, 0)).toBe("pass");
  expect(thresholdSupport(10 + 1e-12, 10, 0)).toBe("miss");

  const rev = { P50: { first: 3000, next: 12, rate: 200 }, P95: { first: 5963.06, next: 16.01, rate: 200 } };
  expect(revisionSupport(64, rev, { first: 5963.065, next: 16.015 }, "P95")).toBe("pass");
  expect(revisionSupport(64, rev, { first: 5963.065, next: 16.005 }, "P95")).toBe("unknown");
  expect(revisionSupport(64, rev, { first: 5963.065, next: 16.004999 }, "P95")).toBe("miss");
  expect(passedBounds(64, { p50: 3000, p95: 5963.06 }, 5963.065)).toEqual({ low: 60, high: 64 });
  expect(passedBounds(64, { p50: 12, p95: 16.01 }, 16.005)).toEqual({ low: 32, high: 64 });
});
