import { describe, expect, it } from "vitest";
import { shiftStartupBlocks } from "../../src/sim/modelspec/startupTransfer";
import { limitsFromPlan } from "../../src/sim/pareto/a3/events";
import { earlier16k, startupPlan, startupStudy } from "./startupEvidence";

describe("boot evidence separated from serving performance", () => {
  it("obtains the two page geometries from model metadata before consulting printed concurrency", () => {
    const r = startupStudy();
    expect([r.bytesPerBlock, r.draftBytesPerBlock]).toEqual([12189696, 12369920]);
    expect(r.needed.toFixed(2)).toBe("6.30");
    expect(r.rows.filter((x) => x.stage === "passed").map((r) => r.id)).toEqual(["003"]);
    expect(earlier16k.perDp).toEqual([824, 823]);
    expect(((earlier16k.requests * earlier16k.output) / earlier16k.seconds).toFixed(2)).toBe(
      String(earlier16k.outputTps),
    );
    expect(r.rows.map((x) => x.mapped.graphs)).toEqual([25, 25, 13, 13, 9]);
    expect(r.rows.map((x) => x.mapped.planned)).toEqual([543, 703, 650, 650, 824]);
    expect(r.rows[0]!.mapped.capacity).toEqual("insufficient_for_single_max_len_seq");
    expect(r.rows[1]!.mapped.headroom).not.toBe("safe");
    expect(r.rows[2]!.mapped.allocationMiB).toBe(304);
    expect(r.mappedPilot).toBeGreaterThanOrEqual(r.read.low);
    expect(r.mappedPilot).toBeLessThanOrEqual(r.read.high);
    expect(r.band).toEqual([
      { low: 716, high: 717 },
      { low: 715, high: 716 },
    ]);
    expect(r.compatible).toBe(true);
    expect(r.read).toMatchObject({ low: 715, high: 719 });
    expect(r.reverse).toEqual({ low: 543, high: 544 });
    expect(r.changedCapture.high).toBeLessThan(703);
  });
  it("admits only complete per-DP evidence, never promotes conditional service to a deployable plan", () => {
    const p = startupPlan(0, 0.97);
    expect(p.fourQuestions.q2Capacity.oomStatus).toBe("tight_budget_oom_risk");
    expect(() => limitsFromPlan(p)).toThrow();
    expect(limitsFromPlan(p, earlier16k.perDp)).toMatchObject({ blocks: 823, blockOffsets: [1, 0] });
    for (const invalid of [[], [823], [824, 2], [824, NaN], [824, 823.5]])
      expect(() => limitsFromPlan(p, invalid)).toThrow();
    expect(() => limitsFromPlan(startupPlan(3, 0.97), earlier16k.perDp)).toThrow();
  });

  it("encloses arbitrary fractional residues, including changes with opposite sign", () => {
    const p = { blocks: 823, bytesPerBlock: 12189696, from: 0.97, visibleGiB: [61.265, 61.285] as const };
    for (const to of [0.92, 0.95, 0.97, 0.98, 0.99, 1])
      for (const h of [61.265, 61.27, 61.28, 61.285]) {
        const r = shiftStartupBlocks({ ...p, to });
        for (let k = 0; k < 1000; k++) {
          const exact = p.blocks + Math.floor(k / 1000 + ((to - p.from) * h * 2 ** 30) / p.bytesPerBlock);
          expect(exact >= r.low && exact <= r.high).toBe(true);
        }
        if (to === p.from) expect(r).toEqual({ low: p.blocks, high: p.blocks });
      }
    for (const to of [0, -1, 1.1, Number.NaN, Infinity])
      expect(() => shiftStartupBlocks({ ...p, to })).toThrow();
    expect(() => shiftStartupBlocks({ ...p, to: 0.95, visibleGiB: [62, 61] })).toThrow();
    expect(() => shiftStartupBlocks({ ...p, to: 0.95, bytesPerBlock: 0 })).toThrow();
  });
});
