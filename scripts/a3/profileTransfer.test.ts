import { beforeAll, describe, expect, it } from "vitest";
import { corpus } from "../../src/sim/pareto/a3/corpus";
import { profileEvidence } from "../../src/sim/pareto/a3/publishedReports";
import { decodeTransfer } from "./decodeTransfer";
import { profileTransfer } from "./profileTransfer";

describe("anchoring A3 simulation from separate public runs", () => {
  let result: ReturnType<typeof profileTransfer>;
  beforeAll(() => {
    result = profileTransfer(corpus);
  }, 60000);
  it("replays the prompt order and holds back both later repeats, even when tails disagree", () => {
    const d = result.decode;
    expect(d.heldRepeats).toEqual([2, 3]);
    expect(d.controls).toHaveLength(6);
    expect(d.conditions).toHaveLength(5);
    for (const r of d.conditions) {
      expect(r.raw.mean.anchors).toEqual([]);
      expect(r.phases.mean.anchors).toEqual(["repeat-1"]);
      expect(r.phases.mean.trials).toHaveLength(2);
      expect(r.raw.chunks.reduce((a, b) => a + b)).toBe(48);
      expect(r.raw.cost.withPromptMs + r.raw.cost.decodeOnlyMs).toBeCloseTo(
        (48 * 2048 * 1000) / r.raw.mean.estimate.outputTps,
        5,
      );
    }
    const last = d.conditions.at(-1)!;
    expect(last.raw.chunks.slice(0, 5)).toEqual([1, 4, 4, 4, 3]);
    expect(last.phases.mean.allPass).toBe(true);
    expect(last.phases.p95.allPass).toBe(false);
    expect(last.phases.p95.pass).toBe(true);
  });
  it("later outcomes cannot influence any calibration coefficients or schedules", () => {
    const changed = structuredClone(corpus);
    const item = changed.series.find((s) => s.id === result.decode.reference)!;
    const held = item.points.find((p) => p.repeat === 3)!;
    held.ttftMs *= 2;
    held.tpotMs *= 1.5;
    held.outputTps /= 2;
    const control = decodeTransfer(changed);
    for (const [i, c] of control.conditions.entries())
      for (const k of ["raw", "global", "phases"] as const) {
        expect(c[k].mean.estimate).toEqual(result.decode.conditions[i]![k].mean.estimate);
        expect(c[k].p95.estimate).toEqual(result.decode.conditions[i]![k].p95.estimate);
        expect(c[k].mean.truth).not.toEqual(result.decode.conditions[i]![k].mean.truth);
      }
    item.cards = 2;
    expect(() => decodeTransfer(changed)).toThrow(/条件/);
  }, 60000);
  it("separates profile shapes, never applies an eager residual to the draft model", () => {
    const { profile, tests } = result.eager;
    expect(profile.load).toEqual({ input: 11, output: 32, requests: 1, concurrency: 1 });
    const split = tests.find((t) => t.name === "split")!;
    expect(profile.durationMs * split.variant.factor + profile.steps * split.variant.gapMs).toBeCloseTo(
      profileEvidence.eager.spanMs,
      8,
    );
    expect(split.rows.map((r) => r.target)).toEqual([1, 4, 8, 16]);
    expect(
      split.rows.every((r) => r.id === "qwen3-4b-baseline" && r.stat === "p95/mean" && r.trials.length === 2),
    ).toBe(true);
    expect(split.summary!.tpotMs.mean).toBeLessThan(4);
    expect(split.summary!.pass).toBe(0);
    expect(tests[0]!.summary!.tpotMs.mean).toBeGreaterThan(70);
  });
  it("separates planner, independent pilot, new inputs, and all repeats across the whole startup interval", () => {
    const { planned, band, conditions } = result.glm;
    expect(conditions).toMatchObject({
      plannerVersion: "v0.30.0",
      sourceVersion: "0.24.0",
      blockSize: 128,
      blocksPerMaxSeq: 524,
    });
    expect(planned.cold.summary!.pass).toBe(0);
    expect(band.map((r) => r.blocks)).toEqual([715, 716, 717, 718, 719]);
    for (const r of band) {
      expect(r.cross.rows.map((row) => row.input)).toEqual([1024, 4096, 16384]);
      expect(r.cross.rows.map((row) => row.allPass)).toEqual([false, true, true]);
      expect(r.pilot.trialPass).toBe(9);
      expect(r.pilot.trialCount).toBe(12);
      expect(r.pilot.rows[0]!.errors.ttftMs).toBeGreaterThan(20);
      expect(r.pilot.rows[3]!.estimate.outputTps).toBeCloseTo((256 * 1024) / 9676.4, 9);
      for (const row of r.pilot.rows) {
        expect(row.perCard.estimate).toBeCloseTo(row.estimate.outputTps / 8, 8);
        expect(row.anchors).toEqual(["pilot-64k"]);
      }
      expect(r.tail.stat).toBe("p99");
      expect(r.tail.summary!.pass).toBeLessThan(4);
    }
  });
  it("runs the metadata-only KV comparison without consuming pilot or target capacity", () => {
    const m = result.glm.mapped;
    expect([m.anchor.blocks, m.blocks]).toEqual([824, 716]);
    expect(m.status).toBe("tight_budget_oom_risk");
    expect(m.cold.rows.every((r) => !r.anchors.length && r.factor === 1)).toBe(true);
    expect(m.cross.rows.map((r) => r.input)).toEqual([1024, 4096, 65536]);
    expect(m.cross.rows.every((r) => r.anchors.join() === "003-16k-time")).toBe(true);
    expect(m.cold.summary!.pass).toBe(0);
    expect(m.cross.summary!.pass).toBe(1);
    expect(m.cross.rows[2]!.allPass).toBe(true);
    expect(m.tail.summary!.pass).toBe(0);
  });
  it("carries the pre-restart 16K anchor through every possible DP pool without choosing a winning pair", () => {
    const { anchor, factor, tests } = result.glm.earlier;
    expect(anchor.load.input).toBe(16384);
    expect(anchor.blocks).toBe(823);
    expect((factor * anchor.durationMs) / 1000).toBeCloseTo(2105.75, 7);
    expect(tests.map((t) => t.pools)).toEqual([
      [716, 715],
      [716, 716],
      [717, 715],
      [717, 716],
    ]);
    expect(tests.map((t) => t.cross.summary!.pass)).toEqual([2, 1, 2, 2]);
    for (const t of tests) {
      expect(t.cold.summary!.pass).toBe(0);
      expect(t.cross.rows.map((r) => r.input)).toEqual([1024, 4096, 65536]);
      for (const r of t.full.rows) {
        expect(r.factor).toBe(factor);
        expect(r.anchors).toEqual(["003-16k"]);
        expect(r.perCard.estimate).toBeCloseTo(r.estimate.outputTps / 8, 9);
      }
      expect(t.cross.rows[0]!.errors.ttftMs).toBeGreaterThan(18);
      expect(t.cross.rows[2]!.allPass).toBe(true);
    }
  });
  it("keeps all repeats of the validation load out of the three-anchor fit", () => {
    for (const x of [
      result.eager.leaveOut,
      result.glm.planned.leaveOut,
      ...result.glm.band.map((x) => x.leaveOut),
    ]) {
      for (const r of x.rows) {
        expect(new Set(r.anchors).size).toBe(3);
        expect(r.anchors).not.toContain(r.id + "/" + r.target);
        const factors = x.rows
          .filter((o) => o !== r)
          .map((o) => o.trace.outputTps / o.truth.outputTps)
          .sort((a, b) => a - b);
        expect(r.factor).toBeCloseTo(factors[1]!, 10);
      }
    }
  });
});
