import { expect, it } from "vitest";
import { analyzeChange, transferByLength } from "../../src/sim/pareto/a3/deviceTransfer";
import { registeredSteps } from "../../src/sim/pareto/a3/registeredSteps";

const sample = registeredSteps.transfer;
it("scores each direction once, withholding all target measurements", () => {
  const result = analyzeChange(sample);
  expect(result.pairs.length).toBe(6);
  expect(result.pairs.some((x) => x.pass)).toBe(false);
  for (const from of sample.long) {
    for (const to of sample.long) {
      if (from === to) {
        expect(() => transferByLength(from, to)).toThrow();
        continue;
      }
      const x = transferByLength(from, { input: to.input, before: to.before });
      expect(x).toEqual(result.pairs.find((p) => p.from === from.input && p.to === to.input)!.predicted);
    }
  }
  expect(result.minimum.ttftMs).toBeCloseTo(3.45, 2);
  expect(result.minimum.tpotMs).toBeCloseTo(3.29, 2);
  expect(result.minimum.reportedTps).toBeCloseTo(2.01, 2);
  const x = result.pairs.find((r) => r.from === 7451 && r.to === 14892)!;
  expect(x.errors.tpotMs).toBeCloseTo(5.64, 2);
  expect(x.errors.ttftMs).toBeCloseTo(-0.9, 2);
  const scaled = structuredClone(sample);
  scaled.prefill.after *= 10;
  for (const t of scaled.long) t.verify.after *= 4;
  expect(analyzeChange(scaled).pairs).toEqual(result.pairs);
});
it("separates mixed prefill timing and uncapped short verification from request-level transfer", () => {
  const result = analyzeChange(sample);
  expect(result.phases[0]!.ttftError).toBeCloseTo(5.99, 2);
  expect(result.phases[1]!.tpotError).toBeCloseTo(-5.26, 2);
  expect(result.phases[2]!.ttftError).toBeCloseTo(-1.08, 2);
  const c32 = result.speed[2]!;
  expect(c32.concurrency).toBe(32);
  expect(c32.mismatchedError).toBeCloseTo(-24.7, 2);
  expect(c32.alignedError).toBeCloseTo(0.29, 2);
  expect(c32.truth).toBe(1578.15 / 8);
  expect(result.outputMAPE.aligned).toBeGreaterThan(result.outputMAPE.baseline);
  const wrong = structuredClone(sample);
  wrong.short[0]!.batch = 4;
  expect(() => analyzeChange(wrong)).toThrow();
  wrong.short[0]!.batch = 1;
  wrong.long[0]!.verify.context = 8192;
  expect(() => analyzeChange(wrong)).toThrow();
  expect(() => analyzeChange({ ...sample, prefill: { before: 1, after: NaN } })).toThrow();
});
