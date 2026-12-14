import { describe, expect, it } from "vitest";
import { corpus } from "../../src/sim/pareto/a3/corpus";
import { latencyShapeAudit, shapeGap } from "./latencyShape";

describe("case-level clock diagnostic", () => {
  const observed = { ttftMs: 50, tpotMs: 2, outputTps: 200 };
  it("cancels a pure time dilation and detects opposite latency residuals", () => {
    expect(shapeGap({ ttftMs: 75, tpotMs: 3, outputTps: 200 / 1.5 }, observed).minimumPercent).toBeCloseTo(0);
    const q = shapeGap({ ttftMs: 75, tpotMs: 1, outputTps: 200 }, observed);
    expect(q).toMatchObject({ ttftPercent: 50, tpotPercent: -50, minimumPercent: 50 });
  });
  it("bounds fractional rate error in its own units, including errors over 100%", () => {
    for (const rate of [16, 2.25, 1.02, 0.64, 0.001]) {
      const q = shapeGap({ ...observed, outputTps: 200 * rate }, observed);
      expect(q.minimumPercent).toBeCloseTo(100 * Math.abs(Math.sqrt(rate) - 1));
    }
    for (const outputTps of [0, -1, Number.POSITIVE_INFINITY, Number.NaN])
      expect(() => shapeGap({ ...observed, outputTps }, observed)).toThrow();
  });
  it("retains both arms and all factors, without using observations to select the queue assumptions", () => {
    const audit = latencyShapeAudit(corpus);
    expect(audit.length).toBe(8);
    for (const s of audit) {
      expect(s.rows.length).toBe(40);
      expect(s.groups.all.n).toBe(40);
      expect(s.groups.short.n).toBe(28);
      expect(s.groups.long.n).toBe(12);
      for (const r of s.rows) {
        const opposite = s.rows.find(
          (k) => k.key === r.key && k.input === r.input && k.c === r.c && k.id !== r.id,
        )!;
        expect(opposite.estimate).toEqual(r.estimate);
        expect(opposite.queue).toEqual(r.queue);
        for (const p of ["p50", "p95"] as const) {
          const stat = r[p];
          expect(stat.minimumPercent).toBeLessThanOrEqual(Math.max(...Object.values(stat.raw)) + 1e-7);
        }
      }
    }
    const base = audit[0]!;
    expect(base.firstSpacingMs + base.turnaroundMs).toBe(0);
    expect(base.prequeue).toBe(false);
    expect(base.groups.all.p50.impossible).toBeGreaterThan(0);
    const refill = audit.find((s) => s.turnaroundMs === 1 && s.prequeue && !s.firstSpacingMs)!;
    const pick = (r: typeof base) => r.rows.find((row) => row.c === 8 && row.id === "qwen-base-8k")!;
    expect(pick(base).queue.p50).toBe(0);
    expect(pick(refill).queue.p50).toBeGreaterThan(0);
    expect(pick(base).p50.raw.ttftMs).toBeGreaterThan(50);
  }, 60000);
});
