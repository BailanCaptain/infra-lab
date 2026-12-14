import { expect, it } from "vitest";
import { validateBenchmarks } from "../../src/sim/pareto/a3/benchmarks";
import raw from "../../src/sim/pareto/a3/public.json";
import { lengthStudy, predictLong, probeLong } from "./lengthTransfer";

const corpus = validateBenchmarks(raw);
const kernels = corpus.series
  .filter((s) => s.platform === "A3" && s.source === "22911")
  .flatMap((s) =>
    s.points.map((p) => ({
      id: s.id,
      c: p.concurrency,
      estimate: { ttftMs: s.input! * 0.1, tpotMs: 15, outputTps: p.concurrency * 10 },
    })),
  );

it("keeps the exploratory C4 fit distinct from perturbations, C2 and 950DT", () => {
  const r = probeLong(corpus, "A3", 2);
  expect(r.anchors).toEqual([
    [8192, 1],
    [131072, 1],
    [131072, 2],
  ]);
  expect(r.corrected).toMatchObject({ n: 4, pass: 4 });
  expect(r.control.pass).toBe(2);
  expect(r.cornerChecks.map((x) => x.pass)).toEqual([4, 2, 0, 0, 0]);
  expect(r.cornerChecks[0]?.worst).toBeCloseTo(2.97, 2);
  expect(r.corrected.worst.map((x) => +x.toFixed(2))).toEqual([2.84, 2.39, 1.49]);
  expect(probeLong(corpus, "A3", 4).corrected.pass).toBe(1);
  expect(probeLong(corpus, "950DT", 2).corrected).toMatchObject({ n: 10, pass: 2 });
  for (const row of r.corrected.rows) expect(row.perCard.estimate * row.cards).toBe(row.estimate.outputTps);
});
it("withholds the complete 128K sweep and any input not explicitly named by the estimator", () => {
  const changed = structuredClone(corpus);
  for (const series of changed.series)
    if (series.input === 131072 && series.source === "22911") {
      for (const p of series.points) {
        p.ttftMs *= 1.2;
        p.tpotMs *= 1.5;
        p.outputTps *= 0.9;
      }
    }
  const forecast = (data: typeof corpus) =>
    lengthStudy(data, kernels)
      .studies.filter((s) => !s.knownLong)
      .map((s) => s.rows.map((t) => t.estimate));
  expect(forecast(changed)).toEqual(forecast(corpus));
  const c4 = structuredClone(corpus);
  for (const s of c4.series)
    if (s.input === 131072 && s.source === "22911") {
      const p = s.points.find((t) => t.concurrency === 4)!;
      p.ttftMs *= 3;
      p.tpotMs *= 2;
      p.outputTps *= 0.5;
    }
  const estimate = (data: typeof corpus) => probeLong(data, "A3", 2).corrected.rows.map((r) => r.estimate);
  expect(estimate(c4)).toEqual(estimate(corpus));
  expect(probeLong(c4, "A3", 2).corrected.pass).toBe(0);
});
it("fails closed on an unmatched revision or unusable aggregate slopes", () => {
  const changed = structuredClone(corpus);
  changed.series.find((s) => s.id === "glm-base-128k")!.revision = "other";
  expect(() => probeLong(changed, "A3", 2)).toThrow("未对齐");
  expect(() => predictLong({ firstMs: 2000, soloRate: 30, otherRate: 61, shortTpot: 30 }, 2, true)).toThrow(
    "周期斜率",
  );
  expect(() => lengthStudy(corpus, [])).toThrow(/算子对照/);
});
