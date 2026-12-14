import { describe, expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { buildCurrentPlanCliHint, evaluateDeployPlan } from "../../../sim/modelspec/deployCalculator";
import { bindCheckpoint, checkpoints } from "../../../sim/modelspec/modelslim";
import { pack, unpack } from "./archive";
import { defaultLoad } from "./performance";
import { solve, starter } from "./plan";
import { importPlan, scripts } from "./scripts";

const base = getCatalogModel("glm-5.2")!;
const source = checkpoints(base).find((x) => x.label === "W8A8")!;
const m = bindCheckpoint(base, source.revision);
const map = m.source.quantPrecisionMap!;
const s = {
  ...starter(m),
  tpSize: 8,
  ppSize: 1,
  dpSize: 2,
  enableEp: true,
  enableEplb: false,
  maxModelLen: 70000,
  maxNumSeqs: 48,
  maxNumBatchedTokens: 4096,
  gpuMemoryUtilization: 0.97,
  totalDeviceGiB: 61.27,
};
const bytes = 78 * (6144 * (2048 + 512 + 64) + 2048 * 8 * (192 + 64));

describe("GLM-5.2 mixed A3 deployment", () => {
  it("accounts for the original and the prepared projection, without charging it twice on MTP or decode", () => {
    expect(map.layers[78]!.modules.experts).toBe("FLOAT");
    for (const version of ["v0.30.0", "v0.32.0rc", "v0.34.0", "main"] as const) {
      const run = (enableMlapo: boolean, mtp: number) =>
        solve(m, {
          ...s,
          version,
          enableMlapo,
          numSpecTokens: mtp,
          ...(mtp ? { speculativeConfig: { method: "mtp", num_speculative_tokens: mtp } } : {}),
        }).plans[0]!;
      const a = run(true, 0),
        b = run(false, 0),
        draft = run(true, 3);
      expect(a.weightAnatomy.totalPointBytes - b.weightAnatomy.totalPointBytes).toBe(bytes);
      expect(a.weightAnatomy.attentionBytes - b.weightAnatomy.attentionBytes).toBe(bytes);
      expect(a.weightAnatomy.sfaProjectionBytes).toBe(bytes);
      expect(draft.weightAnatomy.sfaProjectionBytes).toBe(bytes);
      expect(a.fourQuestions.q2Capacity.usableBlocksPoint).toBeLessThan(
        b.fourQuestions.q2Capacity.usableBlocksPoint,
      );
      expect(buildCurrentPlanCliHint(b)).toContain('"enable_mlapo":false');
      expect(buildCurrentPlanCliHint(a)).not.toContain('"enable_mlapo":false');
    }
  });
  it("carries a disabled setting and distinct P/D limits through a portable plan", () => {
    const pair = {
      ...s,
      split: true,
      enableMlapo: false,
      decode: {
        ...s.decode,
        cardId: s.cardId,
        weightPrecision: s.weightPrecision,
        tpSize: 8,
        dpSize: 2,
        enableEp: true,
        maxNumBatchedTokens: 1024,
        maxNumSeqs: 32,
      },
    };
    const state = unpack(pack({ m, s: pair, w: defaultLoad }, "A3"));
    expect(state.s.enableMlapo).toBe(false);
    const run = (n: number) =>
      solve(m, { ...state.s, enableMlapo: true, decode: { ...state.s.decode, maxNumBatchedTokens: n } });
    const [p, d] = run(1024).plans;
    expect(p!.weightAnatomy.sfaProjectionBytes).toBe(bytes);
    expect(d!.weightAnatomy.sfaProjectionBytes ?? 0).toBe(0);
    expect(run(1025).plans[1]!.weightAnatomy.sfaProjectionBytes).toBe(bytes);
  });
  it("separates eager profile, distributed warmup and the MTP phase from runtime scratch", () => {
    const peak = (n: number, budget = 4096) => {
      const a = evaluateDeployPlan({
        model: m.spec,
        cardId: "a3-die64g",
        tpSize: 8,
        dpSize: 2,
        enableEp: true,
        version: "v0.30.0",
        weightPrecision: source.hint.suggestedPrecision!,
        quantPrecisionMap: map,
        maxModelLen: 70000,
        maxNumBatchedTokens: budget,
        maxNumSeqs: 48,
        ...(n ? { speculativeConfig: { method: "mtp", num_speculative_tokens: n } } : {}),
      });
      return a.stages.find((x) => x.id === "profile_run_torch_peak")!;
    };
    const target = peak(0);
    expect(target.notes.join(" ")).toMatch(/MC2.+48.+ALLTOALL.+4096/);
    expect(target.formula).toContain("max(");
    expect(target.lowBytes).toBeLessThanOrEqual(target.pointEstimateBytes);
    expect(target.highBytes).toBeGreaterThanOrEqual(target.pointEstimateBytes);
    // GLM 5.2 public profile on an earlier stack reported 0.26 / 0.44–0.46 GiB.
    // Regression bands for the mechanism, not a tolerance for other releases.
    expect(target.pointEstimateBytes / 2 ** 30).toBeGreaterThan(0.21);
    expect(target.pointEstimateBytes / 2 ** 30).toBeLessThan(0.31);
    const draft = peak(3);
    expect(draft.notes.join(" ")).toMatch(/MC2.+192.+ALLTOALL.+4096/);
    expect(draft.pointEstimateBytes / 2 ** 30).toBeGreaterThan(0.37);
    expect(draft.pointEstimateBytes / 2 ** 30).toBeLessThan(0.53);
    expect(draft.pointEstimateBytes).toBe(peak(1).pointEstimateBytes);
    expect(peak(0, 2048).pointEstimateBytes).toBeLessThan(target.pointEstimateBytes);
  });
  it("retains launch overrides through imported commands, saved plans and both PD roles", () => {
    const a = {
      ...s,
      version: "v0.30.0" as const,
      maxCudagraphCaptureSize: 96,
      cudagraphMode: "FULL_DECODE_ONLY" as const,
      enableMlapo: false,
    };
    const cmd = solve(m, a).commands[0]!;
    const imported = importPlan(m, scripts(cmd, undefined, a.version).bundle, a.version, a.cardId);
    expect(imported.enableMlapo).toBe(false);
    expect(imported.maxCudagraphCaptureSize).toBe(96);
    const right = { ...a.decode, cudagraphMode: a.cudagraphMode, cudagraphCaptureSizes: [1, 2, 4, 8, 16] };
    const saved = unpack(pack({ m, s: { ...a, split: true, decode: right }, w: defaultLoad }, "图"));
    expect(saved.s.maxCudagraphCaptureSize).toBe(96);
    expect(saved.s.decode.cudagraphCaptureSizes).toEqual([1, 2, 4, 8, 16]);
    const out = solve(m, saved.s);
    expect(out.plans[0]!.graphCapture.decodeTokens).toHaveLength(9);
    expect(out.commands[0]).toContain('"max_cudagraph_capture_size":96');
    expect(out.commands[1]).toContain('"cudagraph_capture_sizes":[1,2,4,8,16]');
  });
  it("does not infer static W8A8 from a label or another architecture", () => {
    const bare = evaluateDeployPlan({
      model: base.spec,
      cardId: "a3-die64g",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
    });
    expect(bare.weightAnatomy.sfaProjectionBytes ?? 0).toBe(0);
  });
});
