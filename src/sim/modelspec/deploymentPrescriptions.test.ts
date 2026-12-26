import { describe, expect, it } from "vitest";
import { S1_70K_BLOCKED_FIXTURE } from "../../../tests/fixtures/workbench-v25/goldenFixturesV25";
import { evaluateWorkbenchDeployment } from "../pareto/a3/workbenchTrace";
import { buildDeploymentPrescriptionsV25 } from "./deploymentPrescriptions";

describe("buildDeploymentPrescriptionsV25 (V25 Stage 01 Three Intent Prescriptions)", () => {
  it("reproduces all three S1_70K_BLOCKED_FIXTURE prescriptions with exact numbers and honest trade-offs", () => {
    const report = evaluateWorkbenchDeployment();
    const prescriptions = buildDeploymentPrescriptionsV25(report);

    expect(prescriptions.length).toBe(3);

    const [keep70k, keepBudget, fitBatch] = prescriptions;
    const ref = S1_70K_BLOCKED_FIXTURE.prescriptions;

    // 1. Keep 70K context
    expect(keep70k!.id).toBe(ref.keep70k.id);
    expect(keep70k!.label).toBe(ref.keep70k.label);
    expect(keep70k!.enabled).toBe(true);
    expect(keep70k!.patch).toEqual(ref.keep70k.patch);
    expect(keep70k!.changeCount).toBe(ref.keep70k.changeCount);
    expect(keep70k!.projectedUsableBlocksPoint).toBe(ref.keep70k.usableBlocksPoint);
    expect(keep70k!.projectedUsableBlocksRange).toEqual(ref.keep70k.usableBlocksRange);
    expect(keep70k!.projectedRequiredBlocks).toBe(ref.keep70k.requiredBlocks);
    expect(keep70k!.projectedUsableBlocksRange![0] - keep70k!.projectedRequiredBlocks!).toBe(
      ref.keep70k.lowerBoundHeadroomBlocks,
    );
    expect(keep70k!.tradeOff).toContain("3.84 GiB");
    expect(keep70k!.tradeOff).toContain("下界余 22 块");
    expect(keep70k!.tradeOff).toContain("两项修改");
    expect(keep70k!.changeSummary).toContain("90%→94%");
    expect(keep70k!.changeSummary).toContain("8192→2048");
    expect(keep70k!.baseConfigKey).toBeTruthy();
    expect(keep70k!.targetOverrides?.gpuMemoryUtilization).toBe(0.94);
    expect(keep70k!.targetOverrides?.maxNumBatchedTokens).toBe(2048);
    expect(keep70k!.requiresEmpiricalVerification).toBe(true);

    // 2. Keep runtime budget
    expect(keepBudget!.id).toBe(ref.keepBudget.id);
    expect(keepBudget!.label).toBe(ref.keepBudget.label);
    expect(keepBudget!.enabled).toBe(true);
    expect(keepBudget!.patch).toEqual(ref.keepBudget.patch);
    expect(keepBudget!.changeCount).toBe(ref.keepBudget.changeCount);
    expect(keepBudget!.projectedUsableBlocksPoint).toBe(ref.keepBudget.usableBlocksPoint);
    expect(keepBudget!.projectedUsableBlocksRange).toEqual(ref.keepBudget.usableBlocksRange);
    expect(keepBudget!.projectedRequiredBlocks).toBe(ref.keepBudget.requiredBlocks);
    expect(keepBudget!.tradeOff).toContain("49,264");
    expect(keepBudget!.requiresEmpiricalVerification).toBe(true);

    // 3. Fit current batch only
    expect(fitBatch!.id).toBe(ref.fitCurrentBatch.id);
    expect(fitBatch!.label).toBe(ref.fitCurrentBatch.label);
    expect(fitBatch!.enabled).toBe(true);
    expect(fitBatch!.patch).toEqual(ref.fitCurrentBatch.patch);
    expect(fitBatch!.changeCount).toBe(ref.fitCurrentBatch.changeCount);
    expect(fitBatch!.projectedUsableBlocksPoint).toBe(ref.fitCurrentBatch.usableBlocksPoint);
    expect(fitBatch!.projectedUsableBlocksRange).toEqual(ref.fitCurrentBatch.usableBlocksRange);
    expect(fitBatch!.projectedRequiredBlocks).toBe(ref.fitCurrentBatch.requiredBlocks);
    expect(fitBatch!.tradeOff).toContain("6,336");
    expect(fitBatch!.requiresEmpiricalVerification).toBe(true);
  });

  it("generates dynamic prescriptions for other models without hardcoding GLM-5.2 constants", () => {
    const report = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-32b" },
      scriptText: "",
      overrides: {
        tpSize: 2,
        weightPrecision: "bf16",
        gpuMemoryUtilization: 0.85,
        maxModelLen: 32768,
        maxNumBatchedTokens: 8192,
      },
    });
    const prescriptions = buildDeploymentPrescriptionsV25(report);
    expect(prescriptions.length).toBe(3);
    expect(prescriptions.every((p) => p.requiresEmpiricalVerification)).toBe(true);
    expect(prescriptions[0]!.id).toBe("keep-context");
    expect(prescriptions[2]!.patch.maxModelLen).toBe(8192);
  });

  it("disables prescriptions cleanly with an explicit first failure reason on hard OOM / PP2 blocker", () => {
    const bf16Report = evaluateWorkbenchDeployment({
      overrides: { weightPrecision: "bf16", maxModelLen: 70_000 },
    });
    const bf16Prescriptions = buildDeploymentPrescriptionsV25(bf16Report);
    expect(bf16Prescriptions.every((p) => p.enabled === false)).toBe(true);
    expect(bf16Prescriptions.every((p) => Boolean(p.disabledReason))).toBe(true);

    const pp2Report = evaluateWorkbenchDeployment({
      overrides: { tpSize: 8, ppSize: 2, maxModelLen: 8192 },
    });
    const pp2Prescriptions = buildDeploymentPrescriptionsV25(pp2Report);
    expect(pp2Prescriptions.every((p) => p.enabled === false)).toBe(true);
    expect(pp2Prescriptions.every((p) => Boolean(p.disabledReason))).toBe(true);
  });

  it("P1-10: stays strictly idempotent when re-evaluated against baseline A or already-applied Side B", () => {
    const reportA = evaluateWorkbenchDeployment();
    const firstBatch = buildDeploymentPrescriptionsV25(reportA);
    const rxKeep70kA = firstBatch[0]!;
    expect(rxKeep70kA.patch).toEqual({ gpuMemoryUtilization: 0.94, maxNumBatchedTokens: 2048 });

    // Apply keep-70k onto A to produce B
    const reportB = evaluateWorkbenchDeployment({ overrides: { ...rxKeep70kA.patch } });
    expect(reportB.canBoot).toBe(true);
    expect(reportB.canSimulateLive).toBe(true);

    // 1. Anchored 2-arg call (baseline A + active B): keeps full non-empty patch, changeCount=2, marks hit
    const anchoredOnB = buildDeploymentPrescriptionsV25(reportA, reportB);
    expect(anchoredOnB[0]!.patch).toEqual({ gpuMemoryUtilization: 0.94, maxNumBatchedTokens: 2048 });
    expect(anchoredOnB[0]!.changeCount).toBe(2);
    expect(anchoredOnB[0]!.changeSummary).toContain("90%→94%");
    expect(anchoredOnB[0]!.changeSummary).toContain("已命中");
    expect(anchoredOnB[0]!.tradeOff).toContain("3.84 GiB");
    expect(anchoredOnB[0]!.tradeOff).toContain("下界余 22 块");

    // 2. Even 1-arg call on already-applied B MUST NEVER return `{}` (clicking twice cannot revert B to blocked A)
    const unanchoredOnB = buildDeploymentPrescriptionsV25(reportB);
    expect(unanchoredOnB[0]!.enabled).toBe(true);
    expect(unanchoredOnB[0]!.patch).toEqual({ gpuMemoryUtilization: 0.94, maxNumBatchedTokens: 2048 });
    expect(Object.keys(unanchoredOnB[0]!.patch).length).toBeGreaterThan(0);

    // Re-applying second-click patch onto baseline A keeps B legal and unblocked
    const reportBAfterSecondClick = evaluateWorkbenchDeployment({
      overrides: { ...unanchoredOnB[0]!.patch },
    });
    expect(reportBAfterSecondClick.canBoot).toBe(true);
    expect(reportBAfterSecondClick.canSimulateLive).toBe(true);

    // Same idempotency guarantee for keep-budget & fit-current-batch
    const reportBudgetB = evaluateWorkbenchDeployment({ overrides: { maxModelLen: 20_736 } });
    const rxBudgetAgain = buildDeploymentPrescriptionsV25(reportBudgetB)[1]!;
    expect(rxBudgetAgain.patch).toEqual({ maxModelLen: 20_736 });

    const reportFitB = evaluateWorkbenchDeployment({ overrides: { maxModelLen: 8192 } });
    const rxFitAgain = buildDeploymentPrescriptionsV25(reportFitB)[2]!;
    expect(rxFitAgain.patch).toEqual({ maxModelLen: 8192 });
  });
});
