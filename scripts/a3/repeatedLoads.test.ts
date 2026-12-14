import { describe, expect, it } from "vitest";
import { corpus } from "../../src/sim/pareto/a3/corpus";
import { repeatedLoads } from "./repeatedLoads";

const report = repeatedLoads(corpus);
describe("separate uncalibrated transfer, calibration and repeat bounds", () => {
  it("keeps eligibility, coverage and raw round failures visible", () => {
    expect(
      Object.values(report.variability).map((rows) => [rows.length, rows.filter((r) => !r.possible).length]),
    ).toEqual([
      [8, 4],
      [4, 0],
      [90, 32],
    ]);
    const pick = (k: string) => report.tests.find((t) => t.name === "910B4-1 " + k && t.stat === "mean")!;
    expect(pick("C / 3").summary).toMatchObject({ targets: 54, rows: 108, pass: 14 });
    expect(pick("C / 4").summary).toMatchObject({ targets: 54, rows: 54, pass: 16 });
    expect(pick("/ equivalent").summary?.rows).toBe(72);
    expect(pick("/ equivalent").total).toBe(90);
    expect(pick("/ maxSeqs").all).toBe(12);
    expect(pick("/ maxSeqs").summary?.pass).toBe(45);
    for (const trial of report.tests) {
      expect(trial.all).toBeLessThanOrEqual(trial.summary!.pass);
      expect(trial.trialCount).toBe(trial.rows.length * 3);
      expect(trial.rows.every((r) => r.anchors.length && !r.anchors.includes(r.id))).toBe(true);
    }
  });
  it("an unseen matrix cell and all of its repeats cannot supply their own prediction", () => {
    const changed = structuredClone(corpus);
    const loads = changed.series.filter((x) => x.source === "qwen36-serving").slice(0, 1);
    const length = changed.series.find((x) => x.id === "glm52-matrix-4k")!;
    const id = loads[0]!.id;
    for (const s of [...loads, length])
      for (const p of s.points) {
        if (s === length || p.concurrency === 10) {
          p.ttftMs *= 1.5;
          p.tpotMs *= 1.5;
          p.outputTps /= 1.5;
          p.p99!.ttftMs *= 1.5;
          p.p99!.tpotMs *= 1.5;
        }
      }
    const changedReport = repeatedLoads(changed);
    for (const [i, experiment] of report.tests.entries()) {
      const selected = (t: typeof experiment) =>
        t.rows.filter((r) => r.id === length.id || (r.id === id && r.target === 10));
      const a = selected(experiment),
        b = selected(changedReport.tests[i]!);
      expect(a.length).toBeGreaterThan(0);
      expect(b.map((r) => r.estimate)).toEqual(a.map((r) => r.estimate));
      expect(b.map((r) => r.errors)).not.toEqual(a.map((r) => r.errors));
    }
  });
  it("refuses mismatched fixed loads and pooled engines", () => {
    const missing = structuredClone(corpus);
    const s = missing.series.find((x) => x.source === "qwen36-serving")!;
    s.points.pop();
    expect(() => repeatedLoads(missing)).toThrow("调度实验");
    const moved = structuredClone(corpus);
    moved.series.find((x) => x.source === "glm52-matrix")!.engine = "xllm";
    expect(() => repeatedLoads(moved)).toThrow("跨长度");
  });
});
