import { expect, it } from "vitest";
import { fitCompletionClock, timed } from "../../src/sim/pareto/a3/completionClock";
import { corpus } from "../../src/sim/pareto/a3/corpus";
import { progressShapes, scoreProgress } from "./completionStudy";

it("learns the early 16K split from a partial closed loop and declines the collinear 64K grid", () => {
  const { early, tests } = progressShapes(true);
  const scale = { prefill: 1.1, decode: 1.4 };
  const marks = (x: typeof early) =>
    x.completed.flatMap((v, i) =>
      i % 7 === 0 || i === x.completed.length - 1 ? [{ count: i + 1, elapsedMs: timed(v, scale) }] : [],
    );
  const fit = fitCompletionClock(early.completed, marks(early));
  expect(fit.split!.scale.prefill).toBeCloseTo(scale.prefill, 8);
  expect(fit.split!.scale.decode).toBeCloseTo(scale.decode, 8);
  const pilot = tests[3]!;
  expect(fitCompletionClock(pilot.completed, marks(pilot)).split).toBeNull();
  const s = corpus.series.find((x) => x.id === "glm52-matrix-1k")!;
  const original = scoreProgress(tests[0]!, s, scale);
  const changed = scoreProgress(
    tests[0]!,
    { ...s, points: s.points.map((p) => ({ ...p, ttftMs: p.ttftMs * 2 })) },
    scale,
  );
  expect(original.mean.prediction).toEqual(changed.mean.prediction);
  expect(original.mean.errors.ttftMs).not.toBe(changed.mean.errors.ttftMs);
  expect(original.p99).toEqual(changed.p99);
  expect(original.p99.prediction.outputTps).toBe(original.mean.prediction.outputTps);
  expect(original.mean.outputPerCard).toBeCloseTo(original.mean.prediction.outputTps / 8, 10);
}, 30000);
