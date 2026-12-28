import { describe, expect, it } from "vitest";
import { CALIBRATION_CONFIGS } from "../pareto/a3/calibrationFixtures";
import { buildCurrentPlanCliHint, type DeployPlanInput, evaluateDeployPlan } from "./deployCalculator";

const run = (n: number, cap: number | undefined, override: Partial<DeployPlanInput> = {}) =>
  evaluateDeployPlan({
    model: CALIBRATION_CONFIGS["GLM-5.2"],
    cardId: "a3-die64g",
    version: "v0.30.0",
    tpSize: 8,
    dpSize: 2,
    enableEp: true,
    maxNumSeqs: 48,
    maxNumBatchedTokens: 4096,
    cudagraphMode: "FULL_DECODE_ONLY",
    ...(n ? { speculativeConfig: { method: "mtp", num_speculative_tokens: n } } : {}),
    ...(cap ? { maxCudagraphCaptureSize: cap } : {}),
    ...override,
  });
describe("Ascend ACL graph capture grid", () => {
  it("reconstructs the 9,13,25 target descriptors in the public GLM launch attempts", () => {
    for (const [draft, cap, n] of [
      [0, 96, 9],
      [3, 96, 13],
      [3, 192, 25],
    ] as const) {
      const r = run(draft, cap);
      expect(r.inputSummary.cudagraphCaptureCount).toBe(n);
      expect(r.graphCapture?.decodeTokens.at(-1)).toBe(draft ? cap : 48);
      expect(buildCurrentPlanCliHint(r)).toContain('"max_cudagraph_capture_size":' + cap);
    }
  });
  it("rounds draft batches, deduplicates them, and distinguishes mixed and decode descriptors", () => {
    for (const version of ["v0.30.0", "v0.32.0rc", "v0.34.0", "main"] as const) {
      const r = run(3, undefined, { version, cudagraphCaptureSizes: [4, 2, 1, 1, 8, 16, 31, 32] });
      expect(r.graphCapture?.decodeTokens).toEqual([4, 8, 16, 32]);
      expect(r.inputSummary.cudagraphCaptureCount).toBe(4);
    }
    const pair = run(0, undefined, { cudagraphMode: "FULL_AND_PIECEWISE", maxNumSeqs: 7 });
    expect(pair.graphCapture?.mixedTokens).toEqual([1, 2, 4, 7]);
    expect(pair.inputSummary.cudagraphCaptureCount).toBe(8);
    expect(run(0, 96, { enforceEager: true }).inputSummary.cudagraphCaptureCount).toBe(0);
    expect(run(0, undefined, { cudagraphCaptureCount: 4 }).inputSummary.cudagraphCaptureCount).toBe(4);
  });
  it("does not fabricate a capturable size for impossible explicit lists", () => {
    for (const sizes of [[4097], [0], [], [1, 2]]) {
      const r = run(3, undefined, { cudagraphCaptureSizes: sizes });
      expect(r.fourQuestions.q1Fit.blockers.some((b) => b.message.includes("录图"))).toBe(true);
    }
  });
});

it("keeps malformed graph lists out of the shell command even for an invalid runtime input", () => {
  const r = run(0, undefined, { cudagraphCaptureSizes: [1, "invalid'size" as unknown as number] });
  expect(r.fourQuestions.q1Fit.verdict).toBe("blocked");
  expect(buildCurrentPlanCliHint(r)).not.toContain("invalid");
});

it("accounts for one shared Qwen3 GQA pool, a peak during full capture, and separate unbudgeted reserve", () => {
  const trial = (
    util: number,
    mode: "FULL_AND_PIECEWISE" | "FULL_DECODE_ONLY" | "PIECEWISE",
    model = "Qwen3-8B",
  ) =>
    evaluateDeployPlan({
      model,
      cardId: "a2-64g",
      version: "v0.30.0",
      gpuMemoryUtilization: util,
      maxModelLen: 8192,
      cudagraphMode: mode,
    });
  const both = trial(0.88, "FULL_AND_PIECEWISE");
  const decode = trial(0.9, "FULL_DECODE_ONLY");
  expect(both.graphCapture.count).toBe(70);
  expect(both.stages[6].highBytes / 2 ** 30).toBeCloseTo(3.21 + (3100 + 400 + 150) / 1024, 6);
  expect(both.headroomStatus).toBe("safe");
  expect(trial(0.9, "FULL_AND_PIECEWISE").headroomStatus).toBe("risk");
  expect(trial(0.95, "FULL_AND_PIECEWISE").headroomStatus).toBe("risk");
  expect(trial(0.99, "FULL_AND_PIECEWISE").headroomStatus).toBe("overflow");
  expect(decode.headroomStatus).toBe("safe");
  expect(trial(0.9, "FULL_AND_PIECEWISE").stages[5].pointEstimateBytes).toBe(
    decode.stages[5].pointEstimateBytes,
  );
  expect(trial(0.9, "PIECEWISE", "Qwen3-30B-A3B").stages[6].notes.join(" ")).toContain("共享图池情景");
  expect(trial(0.9, "PIECEWISE", "Qwen3-32B").stages[6].notes.join(" ")).not.toContain("共享图池情景");
});
