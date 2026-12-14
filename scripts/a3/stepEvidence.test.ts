import { expect, it } from "vitest";
import {
  fixedSupport,
  kernelEffect,
  releaseTrials,
  scaleService,
  scoreStep,
  stepSummary,
  stepTrials,
  transferStep,
} from "../../src/sim/pareto/a3/deviceSteps";
import { auditProjection } from "../../src/sim/pareto/a3/projectionAudit";
import { registeredSteps as data } from "../../src/sim/pareto/a3/registeredSteps";
import { pins } from "../../src/sim/pareto/a3/stepSources";

it("checks the full comparison set and never promotes per-metric medians to per-request passes", () => {
  expect(Object.values(pins)).toHaveLength(11);
  expect(data.zstep).toHaveLength(18);
  const rows = stepTrials(data.zstep, "aligned");
  const full = stepTrials(data.zstep, "available");
  const base = stepTrials(data.zstep, "unchanged");
  const proxy = stepTrials(data.zstep, "peak");
  expect(stepSummary(base)).toMatchObject({ n: 12, complete: 5, passed: 0 });
  expect(stepSummary(rows)).toMatchObject({
    n: 6,
    complete: 4,
    passed: 2,
    ttftMs: { n: 4, passed: 2 },
    tpotMs: { n: 6, passed: 6 },
    outputTps: { n: 6, passed: 6 },
  });
  expect(stepSummary(rows.flatMap((x) => x.rounds))).toMatchObject({
    n: 9,
    complete: 0,
    passed: 0,
    ttftMs: { n: 0, mean: null, worst: null },
    tpotMs: { passed: 6 },
    outputTps: { passed: 5 },
  });
  expect(stepSummary(full)).toMatchObject({
    n: 12,
    complete: 5,
    passed: 2,
    tpotMs: { passed: 11 },
    outputTps: { passed: 11 },
  });
  expect(stepSummary(proxy)).toMatchObject({
    n: 12,
    complete: 5,
    passed: 3,
    tpotMs: { passed: 7 },
    outputTps: { passed: 7 },
  });
  const high = rows.find((x) => x.dp === 2 && x.to === 185 && x.concurrency === 64)!;
  expect(high.ratio).toBeCloseTo(82.45 / 88.22, 10);
  expect(high.perCard.estimate).toBeCloseTo(1103.78 / high.ratio / 8, 9);
  expect(high.errors.ttftMs).toBeCloseTo(-2.47, 2);
  expect(high.rounds.every((x) => x.pass === null)).toBe(true);
  expect(rows.find((x) => x.dp === 4 && x.to === 185)!.errors.ttftMs).toBeCloseTo(4.2, 2);
  expect(rows.find((x) => x.dp === 2 && x.concurrency === 10)!.pass).toBeNull();
});
it("can run every transfer with all newer endpoint measurements hidden", () => {
  for (const release of [179, 182] as const)
    for (const m of ["aligned", "available", "peak", "unchanged"] as const) {
      const original = stepTrials(data.zstep, m, release);
      const onlyDevices = data.zstep.map((x) =>
        x.release <= release
          ? x
          : {
              dp: x.dp,
              release: x.release,
              concurrency: x.concurrency,
              ...(x.verify ? { verify: x.verify } : {}),
              ...(x.prefill4Ms ? { prefill4Ms: x.prefill4Ms } : {}),
              service: { outputTps: 1 },
            },
      );
      const hidden = stepTrials(onlyDevices, m, release);
      expect(hidden.map((x) => x.estimate)).toEqual(original.map((x) => x.estimate));
      expect(hidden.map((x) => x.prefill)).toEqual(original.map((x) => x.prefill));
      expect(hidden.every((r) => r.pass === null)).toBe(true);
    }
  const first = data.zstep[0]!,
    last = data.zstep.find(
      (x) => x.dp === first.dp && x.concurrency === first.concurrency && x.release === 185,
    )!;
  expect(() => transferStep(first, { ...last, dp: 4 }, "aligned")).toThrow();
  expect(() => transferStep(first, { ...last, concurrency: 10 }, "aligned")).toThrow();
  expect(() => transferStep(last, first, "aligned")).toThrow();
  expect(() => transferStep(first, { ...last, verify: { batch: 2, ms: 3 } }, "aligned")).toThrow();
  expect(() => scaleService(first.service, Infinity)).toThrow();
  expect(() => scoreStep(first.service, { outputTps: 0 })).toThrow();
  expect(
    transferStep(first, { dp: last.dp, concurrency: last.concurrency, release: last.release }, "aligned"),
  ).toBeUndefined();
});
it("keeps 9392 separate from 9362 and does not interpret P99 ITL or kernel totals as per-token latency", () => {
  const rows = data.ablation.map(kernelEffect);
  expect(rows).toHaveLength(4);
  const c = rows.find((x) => x.concurrency === 10 && x.dp === 2)!;
  expect(c.attributed).toBeCloseTo((43 * (237.6 - 223.51) + 86 * (120.47 - 113.78)) / 1000, 8);
  expect(c.base.tpotMs).toBeUndefined();
  expect(c.summed.errors.tpotMs).toBeNull();
  expect(c.summed.errors.outputTps).toBeCloseTo(-19.94, 2);
  expect(c.operators.pass).toBeNull();
  expect(c.summed.rounds).toHaveLength(2);
});
it("checks the numerical scope of the one-rank KPool profile and reports the contradictory TPOT delta", () => {
  const q = auditProjection(data.kpool);
  expect(q.split.shape).toEqual([4, 4096, 128]);
  expect(q.fused.shape).toEqual([4, 4096, 256]);
  expect(q.observedMatmulDeltaUs).toBeCloseTo(-163.35, 7);
  expect(q.itlDeltaMs).toBeCloseTo(-0.25, 8);
  expect(q.tpotDeltaMs).toBeCloseTo(-0.1, 8);
  expect(q.tpotConsistent).toBe(false);
  expect(q.reportedTpotDeltaMs).toBe(-0.08);
  expect(q.estimatedMatmulDeltaUs).toBeCloseTo(-67.32, 4);
});

it("compares on fixed support and retains floors when per-round TTFT is unavailable", () => {
  const aligned = stepTrials(data.zstep, "aligned");
  const control = fixedSupport(aligned);
  expect(control.prior).toMatchObject({ n: 6, complete: 4, passed: 0 });
  expect(control.repeated.n).toBe(9);
  expect(control.prior.outputTps.mean).toBeCloseTo(5.17, 2);
  expect(control.prior.tpotMs.mean).toBeCloseTo(5.47, 2);
  expect(control.phases).toHaveLength(1);
  expect(control.phases[0]).toMatchObject({ dp: 4, before: 195.93, after: 182.19 });
  expect(control.phases[0]!.prefillError).toBeCloseTo(3.11, 2);
  const newer = fixedSupport(stepTrials(data.zstep, "aligned", 182));
  expect(newer.phases).toHaveLength(1);
  expect(newer.phases[0]).toMatchObject({ dp: 2, before: 143.36, after: 142.2 });
  expect(newer.phases[0]!.prefillError).toBeCloseTo(-1.96, 2);
  const c64 = aligned.filter((x) => x.to === 185 && x.concurrency === 64);
  expect(c64[0]!.floor.tpotMs).toBeCloseTo(3.15, 2);
  expect(c64[1]!.floor.tpotMs).toBeCloseTo(3.81, 2);
  expect(c64[1]!.floor.outputTps).toBeCloseTo(3.53, 2);
  expect(aligned.every((x) => x.floor.ttftMs === null)).toBe(true);
  expect(aligned.filter((x) => !x.rounds.length).every((x) => x.floor.tpotMs === null)).toBe(true);
});

it("keeps Wave 5 out of the earlier study and never substitutes a best trial for a median", () => {
  expect(data.holdout).toHaveLength(6);
  const rows = releaseTrials(data, "aligned", 185);
  expect(rows.map((r) => r.to)).toEqual([191, 191, 191, 191, 191]);
  expect(releaseTrials(data, "aligned", 179)).toHaveLength(6);
  expect(releaseTrials(data, "aligned", 182)).toHaveLength(2);
  expect(rows.some((r) => r.dp === 4 && r.concurrency === 10)).toBe(false);
  const s = stepSummary(rows);
  expect(s).toMatchObject({
    n: 5,
    complete: 3,
    passed: 3,
    ttftMs: { n: 5, passed: 4 },
    tpotMs: { n: 3, passed: 3 },
    outputTps: { n: 5, passed: 4 },
  });
  expect(s.outputTps.mean).toBeCloseTo(1.99, 2);
  expect(fixedSupport(rows).prior.outputTps.mean).toBeCloseTo(2.21, 2);
  const bad = rows.find((x) => x.concurrency === 32)!;
  expect(bad.reportedBestTpot).toBe(36);
  expect(bad.truth.tpotMs).toBeUndefined();
  expect(bad.errors.ttftMs).toBeCloseTo(3.44, 2);
  expect(bad.errors.outputTps).toBeCloseTo(3.13, 2);
  const hidden = releaseTrials(
    {
      ...data,
      holdout: data.holdout.map(({ dp, release, concurrency, verify, prefill4Ms }) => ({
        dp,
        release,
        concurrency,
        service: { outputTps: 1 },
        ...(verify ? { verify } : {}),
        ...(prefill4Ms ? { prefill4Ms } : {}),
      })),
    },
    "aligned",
    185,
  );
  expect(hidden.map((x) => x.estimate)).toEqual(rows.map((x) => x.estimate));
  expect(hidden.map((x) => x.prefill)).toEqual(rows.map((x) => x.prefill));
});
