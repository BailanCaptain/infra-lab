import { describe, expect, it } from "vitest";
import { CALIBRATION_CONFIGS } from "../pareto/a3/calibrationFixtures";
import { evaluateDeployPlan } from "./deployCalculator";
import { draftGatherPressure } from "./runtimePressure";
import { parseAscendStartupLog } from "./startupLogParser";

function plan(tokens = 4096, v2 = true, dp = 2, n = 3) {
  return evaluateDeployPlan({
    model: CALIBRATION_CONFIGS["GLM-5.2"],
    cardId: "a3-die64g",
    version: "v0.34.0",
    tpSize: 8,
    dpSize: dp,
    enableEp: true,
    weightPrecision: "w8a8_dynamic",
    maxModelLen: 70000,
    maxNumSeqs: 48,
    maxNumBatchedTokens: tokens,
    useV2ModelRunner: v2,
    ...(n ? { speculativeConfig: { method: "mtp", num_speculative_tokens: n } } : {}),
  });
}
const p1 = "(Worker_DP0_TP4_EP4 pid=704) ERROR ",
  p2 = "(Worker_DP1_TP4_EP12 pid=935) ERROR ";
const oom =
  "torch.OutOfMemoryError: NPU out of memory. Tried to allocate 304.00 MiB (NPU 4; 61.27 GiB total capacity; 58.39 GiB already allocated; 58.39 GiB current active; 296.57 MiB free; 58.77 GiB reserved in total by PyTorch).";
const stack = [
  "execute_dummy_batch",
  "_dummy_run",
  "_run_merged_draft",
  "compute_logits",
  "_gather_logits",
  "all_gather",
].map((f) => 'File "m.py", line 1, in ' + f);
describe("MTP runtime burst and attributed failures", () => {
  it("reconstructs the unbounded TP vocabulary gather on a DP padding step without turning it into a per-request charge", () => {
    const legacyGather = (budget: number) => draftGatherPressure(plan().spec, budget, 48, 8, 3);
    const r = legacyGather(4096)!;
    expect(r.rows).toBe(1024);
    expect(r.profileRows).toBe(48);
    expect(r.gatherBytes / 2 ** 20).toBe(302.5);
    expect(r.largeAllocationMiB).toBe(304);
    expect(r.reshapePeakBytes).toBe(r.gatherBytes * (2 + 1 / 8));
    expect(legacyGather(2048)!.rows).toBe(512);
    expect(legacyGather(192)).toBeUndefined();
    expect(plan().draftGather).toBeUndefined();
    expect(plan(4096, false, 1).draftGather).toBeUndefined();
    expect(plan(4096, false, 2, 0).draftGather).toBeUndefined();
  });
  it("never assembles a call stack from different pids or tracebacks", () => {
    const read = (l: string[]) => parseAscendStartupLog(l.join("\n"));
    const lines = stack.map((x) => p1 + x);
    const b = read([...lines, p1 + oom]);
    expect(b.allocationFailures).toEqual([
      expect.objectContaining({ kind: "draft-gather", requestMiB: 304, freeMiB: 296.57, line: 7 }),
    ]);
    expect(b.detectedErrors.join(" ")).toMatch(/词表.*304/);
    for (const sep of [
      p2 + oom,
      p1.replace("704", "705") + oom,
      p1 + "Traceback (most recent call last):\n" + p1 + oom,
    ]) {
      expect(read([...lines, sep]).detectedErrors.join(" ")).not.toMatch(/词表/);
    }
    expect(
      read([p1 + 'File "m.py", line 2, in capture_model', ...lines.slice(1), p1 + oom])
        .allocationFailures?.[0]?.kind,
    ).toBe("capture");
    expect(read([...lines, p1 + "OutOfMemoryError"]).detectedErrors).not.toHaveLength(0);
  });
});
