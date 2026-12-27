import { expect, it } from "vitest";
import { operatorFacts } from "../workbenchOperatorFacts";
import { representativeClock, runtimeFacts } from "../workbenchRuntime";
import { runtimeFixture } from "./runtimeFixture";

it.each(["pd", "mixed"] as const)(
  "%s 不同实例与层共享同一真实算子时钟",
  (topology) => {
    const src = runtimeFixture(topology);
    const snap = runtimeFacts(src, representativeClock(src));
    let checkedLanes = 0;
    let checkedPrefill = 0;
    for (const l of snap.lanes) {
      if (!l.step) continue;
      checkedLanes++;
      const clock = src.resolveCompiledClock(l.ld.lane, l.step.stepIndex)!;
      for (const index of [0, 34, 77]) {
        const slice = clock.layers[index]!,
          f = operatorFacts(src, l, slice);
        expect(f.cards).toHaveLength(8);
        expect(f.cards.every((c) => c.ranks.length === 2)).toBe(true);
        expect(f.split.reduce((s, v) => s + v.ms, 0)).toBeCloseTo(slice.durationMs, 9);
        if (l.ld.role === "prefill" && l.step.scheduledTokens === 4096) {
          checkedPrefill++;
          expect(f.written.length).toBeGreaterThan(0);
        }
        expect(new Set(f.written).size).toBe(f.written.length);
        expect(f.criticalMs).toBe(slice.durationMs);
        expect(f.dims.weight).toMatch(/\d+/);
        expect(f.totals.ffn).toBeGreaterThanOrEqual(0);
        expect(f.plan.effectiveTokens).toBe(l.step.scheduledTokens);
        if (index === 0) expect(f.route).toBeNull();
        else {
          expect(f.cards.reduce((s, c) => s + c.total, 0)).toBe(8 * l.step.scheduledTokens);
          expect(f.cards.flatMap((c) => c.experts).map((e) => e.id)).toEqual(
            Array.from({ length: 256 }, (_, i) => i),
          );
          expect(f.slow.computeNs).toBe(Math.round(f.totals.ffn * 1e6));
          expect(f.meanRankMs).toBeLessThanOrEqual(f.totals.ffn + 1e-6);
        }
        for (const r of f.cards.flatMap((c) => c.ranks)) expect(r.computeNs + r.waitNs).toBe(r.barrierNs);
      }
    }
    expect(checkedLanes).toBeGreaterThan(0);
    if (topology === "pd") expect(checkedPrefill).toBeGreaterThan(0);
  },
  30000,
);
