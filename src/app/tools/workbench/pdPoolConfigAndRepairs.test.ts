import { describe, expect, it } from "vitest";
import { buildDeploymentPrescriptionsV25 } from "../../../sim/modelspec/deploymentPrescriptions";
import { deployPackTar } from "../../../sim/pareto/a3/deployPackTar";
import { buildPoolPatch, buildSmartXpydPatch } from "../../../sim/pareto/a3/pdPoolConfig";
import { evaluateWorkbenchDeployment } from "../../../sim/pareto/a3/trace/deploymentEvaluator";
import { restoreExperiment, saveExperiment } from "../../../sim/pareto/a3/workbenchExperiment";
import { defaultRuntimeLoad } from "../../../sim/pareto/a3/workbenchSnapshots";
import { computeEffectiveInputKey } from "../../../sim/pareto/a3/workbenchV2Deployment";
import { parseV25UrlParams, serializeV25UrlParams } from "./v25/shell/urlCodecV25";
import { resolveWorkbenchUrlSnapshot } from "./v25/shell/urlSnapshotResolver";
import { listWorkbenchModelPresets } from "./workbenchDeployBridge";

describe("GPT P2-1..P2-5: PD pool decoupling, persistence, sweep identity, smart xPyD & Decode capacity repair", () => {
  const presets = listWorkbenchModelPresets();

  it("P2-1: ordinary Prefill/Decode edits via buildPoolPatch survive URL sharing, experiment save/restore, and deployPackTar", () => {
    const baseOverrides = {
      topology: "pd" as const,
      cardId: "a3-die64g" as const,
      tpSize: 2,
      ppSize: 1,
      dpSize: 1,
      prefillInstances: 2,
      decodeInstances: 2,
      decodeTpSize: 1,
      decodePpSize: 1,
      decodeDpSize: 1,
      maxModelLen: 8192,
      decodeMaxModelLen: 8192,
    };
    const baseReport = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: baseOverrides,
    });
    const editedB = { ...baseOverrides, ...buildPoolPatch(baseReport, "prefill", { tpSize: 4 }) };
    const shared = serializeV25UrlParams({
      stage: "deploy",
      side: "B",
      experimentId: "exp-pd-edit",
      axis: null,
      pointId: null,
      runId: null,
      focus: null,
      align: "absolute",
      recipe: null,
      presetId: "qwen3-8b",
      overridesA: baseOverrides,
      overridesB: editedB,
      modern: true,
    });
    expect(shared.get("wb.source")).toBeNull();
    expect(parseV25UrlParams(shared).parseError).toBeNull();
    const restoredSnap = resolveWorkbenchUrlSnapshot(shared, presets);
    expect(restoredSnap.parseError).toBeNull();
    expect(restoredSnap.overridesB?.tpSize).toBe(4);
    expect(restoredSnap.overridesB?.decodeTpSize).toBe(1);

    const editedReport = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: editedB,
    });
    const savedJson = saveExperiment(editedReport, { presetId: "qwen3-8b" }, defaultRuntimeLoad("pd"));
    const restoredExp = restoreExperiment(JSON.parse(savedJson));
    expect(restoredExp.overrides.tpSize).toBe(4);
    expect(restoredExp.overrides.decodeCardId).toBe("a3-die64g");
    expect(deployPackTar(editedReport).byteLength).toBeGreaterThan(0);
  });

  it("P2-2: Prefill HBM edit does not mutate Decode HBM and selecting nominal HBM clears override cleanly", () => {
    const base = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        tpSize: 2,
        decodeTpSize: 1,
        prefillInstances: 2,
        decodeInstances: 2,
        maxModelLen: 8192,
        decodeMaxModelLen: 8192,
      },
    });
    const initialDecodeBlocks = base.decodePlan!.fourQuestions.q2Capacity.usableBlocksPoint;

    // Lower Prefill HBM to 60.96 GiB -> Decode must stay at nominal 64 GiB with identical blocks!
    const prefillHbmPatch = buildPoolPatch(base, "prefill", { totalDeviceGiB: 60.96 });
    const afterPrefillHbm = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { ...base.effectiveConfig, ...prefillHbmPatch },
    });
    expect(afterPrefillHbm.primaryPlan.totalHbmBytes / 1024 ** 3).toBeCloseTo(60.96, 2);
    expect(afterPrefillHbm.decodePlan!.totalHbmBytes / 1024 ** 3).toBeCloseTo(64, 2);
    expect(afterPrefillHbm.decodePlan!.fourQuestions.q2Capacity.usableBlocksPoint).toBe(initialDecodeBlocks);

    // Selecting nominal HBM on Prefill explicitly emits own key `totalDeviceGiB: undefined`
    const clearPrefillHbm = buildPoolPatch(afterPrefillHbm, "prefill", { totalDeviceGiB: undefined });
    expect(Object.hasOwn(clearPrefillHbm, "totalDeviceGiB")).toBe(true);
    expect(clearPrefillHbm.totalDeviceGiB).toBeUndefined();

    // Selecting nominal HBM on Decode while Prefill is 60.96 pins Decode to nominal 64 GiB (does not inherit 60.96)
    const clearDecodeHbm = buildPoolPatch(afterPrefillHbm, "decode", { totalDeviceGiB: undefined });
    expect(clearDecodeHbm.decodeTotalDeviceGiB).toBe(64);
  });

  it("P2-3: distinct Decode HBM and cudagraph settings produce distinct computeEffectiveInputKey identities", () => {
    const makePd = (decodeTotalDeviceGiB: number, decodeCudagraphMode?: "NONE" | "PIECEWISE") =>
      evaluateWorkbenchDeployment({
        model: { presetId: "qwen3-8b" },
        overrides: {
          topology: "pd",
          cardId: "a3-die64g",
          tpSize: 2,
          decodeTpSize: 1,
          prefillInstances: 2,
          decodeInstances: 2,
          maxModelLen: 8192,
          decodeMaxModelLen: 8192,
          decodeTotalDeviceGiB,
          ...(decodeCudagraphMode ? { decodeCudagraphMode } : {}),
        },
      });
    const d40 = makePd(40);
    const d50 = makePd(50);
    const d50Eager = makePd(50, "NONE");
    expect(computeEffectiveInputKey(d40)).not.toBe(computeEffectiveInputKey(d50));
    expect(computeEffectiveInputKey(d50)).not.toBe(computeEffectiveInputKey(d50Eager));
  });

  it("P2-4: buildSmartXpydPatch validates parallelism & memory so bootable qwen4-35b-a3b, deepseek-v4-1-flash-1214, and glm-5.4 never become blocked", () => {
    const cases = [
      {
        presetId: "qwen4-35b-a3b",
        tpSize: 4,
        dpSize: 1,
        enableEp: true,
        maxModelLen: 8192,
        weightPrecision: "w8a8_dynamic" as const,
      },
      {
        presetId: "deepseek-v4-1-flash-1214",
        tpSize: 8,
        dpSize: 2,
        enableEp: true,
        maxModelLen: 8192,
        weightPrecision: "w4a8" as const,
      },
      {
        presetId: "glm-5.4",
        tpSize: 16,
        dpSize: 1,
        enableEp: true,
        maxModelLen: 8192,
        weightPrecision: "w4a8" as const,
      },
      {
        presetId: "qwen3-8b",
        tpSize: 2,
        dpSize: 1,
        enableEp: false,
        maxModelLen: 8192,
        weightPrecision: "bf16" as const,
      },
      {
        presetId: "qwen3-30b-a3b",
        tpSize: 4,
        dpSize: 1,
        enableEp: true,
        maxModelLen: 8192,
        weightPrecision: "bf16" as const,
      },
    ] as const;

    for (const item of cases) {
      const base = evaluateWorkbenchDeployment({
        model: { presetId: item.presetId },
        overrides: {
          topology: "mixed",
          cardId: "a3-die64g",
          weightPrecision: item.weightPrecision,
          tpSize: item.tpSize,
          dpSize: item.dpSize,
          enableEp: item.enableEp,
          maxModelLen: item.maxModelLen,
        },
      });
      expect(base.canBoot, `${item.presetId} baseline should boot`).toBe(true);
      const patch = buildSmartXpydPatch(base);
      const merged = { ...base.effectiveConfig, ...patch };
      const after = evaluateWorkbenchDeployment({
        model: { presetId: item.presetId },
        overrides: merged,
      });
      expect(after.canBoot, `${item.presetId} after buildSmartXpydPatch must remain bootable`).toBe(true);
      expect(after.effectiveConfig.topology).toBe("pd");
    }
  });

  it("P2-5: Decode-only capacity failure proposes decodeMaxModelLen repair (not Prefill maxModelLen)", () => {
    const failing = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        weightPrecision: "bf16",
        tpSize: 2,
        prefillInstances: 1,
        maxModelLen: 8192,
        decodeCardId: "a3-die64g",
        decodeWeightPrecision: "bf16",
        decodeTpSize: 1,
        decodeInstances: 1,
        decodeTotalDeviceGiB: 24,
        decodeMaxModelLen: 32768,
      },
    });
    expect(failing.primaryPlan.fourQuestions.q2Capacity.oomStatus).toBe("fits");
    expect(failing.decodePlan!.fourQuestions.q2Capacity.oomStatus).toBe(
      "insufficient_for_single_max_len_seq",
    );
    expect(failing.recommendedAction.kind).toBe("adjust-max-model-len");
    expect(failing.recommendedAction.patch?.decodeMaxModelLen).toBeDefined();
    expect(failing.recommendedAction.patch?.maxModelLen).toBeUndefined();

    const repaired = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { ...failing.effectiveConfig, ...failing.recommendedAction.patch },
    });
    expect(repaired.canBoot).toBe(true);
  });

  it("Follow-up GPT P1-3/P1-5 & P2: prescriptions preserve export blockers, heterogeneous PD blocks Motor TAR, smart xPyD handles 16 GiB Decode, and speculative configs have distinct sweep keys", () => {
    // Follow-up P1-3: GLM repair prescriptions preserve incoming exportBlockReasons (cannot bypass unsupported connector!)
    const glmBlocked = evaluateWorkbenchDeployment({
      model: { presetId: "glm-5.2-w8a8-challenge" },
      overrides: {
        topology: "mixed",
        maxModelLen: 70_000,
        exportBlockReasons: ['不支持的 P/D KV 连接器 "MooncakeConnectorV2"'],
      },
    });
    const rxs = buildDeploymentPrescriptionsV25(glmBlocked, glmBlocked);
    expect(rxs.length).toBeGreaterThanOrEqual(3);
    for (const rx of rxs) {
      expect(rx.targetOverrides?.exportBlockReasons?.length).toBeGreaterThan(0);
      const rxRep = evaluateWorkbenchDeployment({
        model: { presetId: "glm-5.2-w8a8-challenge" },
        overrides: rx.targetOverrides!,
      });
      expect(() => deployPackTar(rxRep)).toThrow(/部署包导出受阻/);
    }

    // Follow-up P1-5: Heterogeneous P (A3) + D (A2) blocks single-hardware_type Motor TAR export
    const heteroPd = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        decodeCardId: "a2-64g",
        tpSize: 2,
        decodeTpSize: 2,
        prefillInstances: 1,
        decodeInstances: 1,
        maxModelLen: 8192,
        decodeMaxModelLen: 8192,
      },
    });
    expect(heteroPd.canBoot).toBe(true);
    expect(() => deployPackTar(heteroPd)).toThrow(/异构硬件卡型/);

    // Follow-up P2: smart xPyD respects constrained 16 GiB Decode HBM and picks a bootable Decode TP
    const constrainedDecode = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        cardId: "a3-die64g",
        tpSize: 2,
        decodeTpSize: 2,
        prefillInstances: 1,
        decodeInstances: 1,
        maxModelLen: 8192,
        decodeMaxModelLen: 8192,
        decodeTotalDeviceGiB: 16,
      },
    });
    expect(constrainedDecode.canBoot).toBe(true);
    const smartPatch = buildSmartXpydPatch(constrainedDecode);
    const smartAfter = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { ...constrainedDecode.effectiveConfig, ...smartPatch },
    });
    expect(smartAfter.canBoot).toBe(true);
    expect(smartAfter.effectiveConfig.decodeTpSize).toBeGreaterThanOrEqual(2);

    // Follow-up P2: different speculative configurations produce distinct sweep identities
    const specNgram = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        tpSize: 2,
        decodeTpSize: 1,
        maxModelLen: 8192,
        decodeMaxModelLen: 8192,
        decodeNumSpecTokens: 2,
        decodeSpeculativeConfig: { method: "ngram", num_speculative_tokens: 2 },
      },
    });
    const specMtp = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        tpSize: 2,
        decodeTpSize: 1,
        maxModelLen: 8192,
        decodeMaxModelLen: 8192,
        decodeNumSpecTokens: 2,
        decodeSpeculativeConfig: { method: "mtp", num_speculative_tokens: 2 },
      },
    });
    expect(computeEffectiveInputKey(specNgram)).not.toBe(computeEffectiveInputKey(specMtp));
  });
});
