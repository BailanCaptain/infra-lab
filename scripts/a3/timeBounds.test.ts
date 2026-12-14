import { expect, it } from "vitest";
import { corpus } from "../../src/sim/pareto/a3/corpus";
import { type Limits, simulate } from "../../src/sim/pareto/a3/events";
import { clockAudit, clockFeasibility, closedBasis } from "./clockFeasibility";
import {
  bestSharedClock,
  type Constraint,
  compatibleScale,
  dot,
  residual,
  statisticBasis,
  type Vector,
} from "./timeBounds";

const row = (basis: Vector, observedMs: number, metric: Constraint["metric"] = "ttftMs"): Constraint => ({
  load: "x",
  metric,
  basis,
  observedMs,
});
it("fits elapsed time and inverse throughput with different constraints, including at the 3% boundary", () => {
  const forward = [row([1, 0, 0], 97), row([1, 0, 0], 103)];
  const reverse = forward.map((r) => ({ ...r, metric: "outputTps" as const }));
  const a = bestSharedClock(forward, "global"),
    b = bestSharedClock(reverse, "global");
  for (const fit of [a, b]) {
    expect(fit.worst).toBeCloseTo(3, 6);
    expect(fit.meets3).toBe(true);
  }
  expect(a.scale[0]).toBeCloseTo(99.91, 6);
  expect(b.scale[0]).toBeCloseTo(100, 6);
  expect(residual(reverse[0]!, b.scale)).toBeCloseTo(-3, 6);
  expect(compatibleScale(reverse, "global", 2.999999)).toBeNull();
  expect(compatibleScale(forward, "global", 2.999999)).toBeNull();
  expect(() => compatibleScale([row([0, 0, 1], 1)], "global", 3)).toThrow();
  expect(() => bestSharedClock([row([1, 1, 1], -1)], "phasesGap")).toThrow();
});
it("recovers three independent nonnegative timing terms without assuming the measured percentile position", () => {
  const samples: Vector[] = [
    [10, 0, 1],
    [0, 20, 1],
    [10, 30, 4],
    [100, 10, 8],
  ];
  const trueScale: Vector = [1.31, 2.4, 4.82];
  const constraints = samples.map((x, i) => row(x, dot(x, trueScale), i === 2 ? "outputTps" : "ttftMs"));
  const fit = bestSharedClock(constraints, "phasesGap");
  expect(fit.worst).toBeLessThan(1e-6);
  for (const [i, n] of trueScale.entries()) expect(fit.scale[i]).toBeCloseTo(n, 6);
  expect(bestSharedClock(constraints, "phases").meets3).toBe(false);
  expect(
    statisticBasis(
      [
        [1, 1, 2],
        [3, 5, 2],
      ],
      0.25,
    ),
  ).toEqual([1.5, 2, 2]);
  expect(
    statisticBasis(
      [
        [1, 5, 1],
        [6, 3, 1],
      ],
      "mean",
    ),
  ).toEqual([3.5, 4, 1]);
  expect(() =>
    statisticBasis(
      [
        [1, 5, 1],
        [6, 3, 1],
      ],
      0.5,
    ),
  ).toThrow(/次序/);
});
it("brackets the feasible radius for 120 known clocks, independent of constraint order", () => {
  let seed = 717;
  function random() {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 2 ** 32;
  }
  for (let k = 0; k < 120; k++) {
    const trueScale: Vector = [0.1 + random() * 2, 0.1 + random() * 3, random() * 20];
    const constraints = Array.from({ length: 9 }, (_, i) => {
      const v: Vector = [random() * 100, random() * 100, 1 + Math.floor(random() * 10)];
      const error = (random() - 0.5) * 0.06;
      return row(
        v,
        dot(v, trueScale) * (i % 2 ? 1 + error : 1 / (1 + error)),
        i % 2 ? "outputTps" : "ttftMs",
      );
    });
    const fit = bestSharedClock(constraints, "phasesGap");
    expect(fit.meets3).toBe(true);
    expect(fit.worst).toBeLessThanOrEqual(3.000001);
    expect(compatibleScale([...constraints].reverse(), "phasesGap", fit.worst + 1e-5)).not.toBeNull();
    expect(compatibleScale([...constraints].reverse(), "phasesGap", fit.worst - 1e-5)).toBeNull();
  }
});
it("reconstructs every closed-loop latency over multiple DP lanes, with and without prequeued work", () => {
  const limits: Limits = {
    cards: 2,
    dp: 2,
    blockSize: 8,
    maxLength: 128,
    blocks: 64,
    budget: 32,
    maxSeqs: 4,
  };
  const jobs = Array.from({ length: 26 }, (_, i) => ({
    input: 12 + ((7 * i) % 47),
    output: 4 + (i % 9),
    arrivalMs: 0,
  }));
  for (const prequeue of [true, false]) {
    const b = closedBasis(limits, jobs, (_batch, n, sum) => ({ ms: n + sum! / 10 }), 7, prequeue);
    const factor: Vector = [2, 2, 1.4];
    const sim = simulate(limits, jobs, (_batch, n, sum) => ({ ms: (n + sum! / 10) * 2 + 1.4 }), {
      clientConcurrency: 7,
      prequeue,
    });
    expect(dot(b.elapsed, factor)).toBeCloseTo(sim.elapsedMs, 8);
    for (const r of sim.requests) {
      expect(dot(b.ttft[r.id]!, factor)).toBeCloseTo(r.ttftMs, 8);
      expect(dot(b.tpot[r.id]!, factor)).toBeCloseTo(r.tpotMs!, 8);
    }
  }
  expect(() => closedBasis(limits, [{ ...jobs[0]!, arrivalMs: 1 }], () => ({ ms: 1 }), 1, true)).toThrow(
    /同时到达/,
  );
});
it("isolates the omitted load completely from its calibration and matches the independent linear program", () => {
  const { repeated, paired } = clockFeasibility(corpus);
  for (const [i, report] of repeated.entries()) {
    expect(report.full.worst).toBeCloseTo([6.936872, 5.426037, 27.953748][i]!, 3);
    expect(report.full.meets3).toBe(false);
    expect(report.folds).toHaveLength(4);
    expect(
      report.folds.every(
        (f) => f.anchors.length === 3 && f.tests.length === 1 && !f.anchors.includes(f.tests[0]!.target),
      ),
    ).toBe(true);
  }
  const g = repeated[1]!;
  expect(g.folds.filter((f) => f.fit.meets3)).toHaveLength(2);
  const changed = structuredClone(g.loads);
  changed[0]!.rows.forEach((r) => {
    r.observedMs *= 10;
  });
  const after = clockAudit(g.name, changed);
  expect(after.folds[0]!.fit).toEqual(g.folds[0]!.fit);
  expect(after.folds[0]!.tests).not.toEqual(g.folds[0]!.tests);
  expect(paired).toHaveLength(4);
  for (const report of paired) {
    expect(report.metrics).toEqual(["ttftMs", "outputTps"]);
    expect(report.folds).toHaveLength(25);
    expect(report.throughput.meets3).toBe(false);
  }
}, 60000);
