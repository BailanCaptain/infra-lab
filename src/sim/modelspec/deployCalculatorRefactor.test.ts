import { describe, expect, it } from "vitest";
import { parseDraftModelConfigJson } from "./customConfigResolution";
import {
  evaluateDeployPlan,
  GIB,
  getSmartColocatedStarterDefaults,
  solveMinimalViableColocatedPlan,
  type WeightAnatomyBreakdown,
} from "./deployCalculator";
import {
  parseQuantModelDescription,
  resolveEstimatedSkeletonFromPath,
  resolveModelFromPreset,
} from "./modelResolution";
import { getPresetSpec } from "./presets";

function sumHbmAnatomyBuckets(a: WeightAnatomyBreakdown): number {
  return (
    a.attentionBytes +
    a.denseMlpBytes +
    a.routedExpertBytes +
    a.eplbRedundantBytes +
    a.sharedExpertBytes +
    a.embedLmHeadBytes +
    a.normRouterBytes +
    a.quantScaleBytes +
    a.nzPaddingBytes +
    a.engramNpuBytes +
    a.specDraftBytes
  );
}

describe("deployCalculator refactor: EPLB 冗余专家、shared_expert_dp 与 WeightAnatomyBreakdown 守恒", () => {
  it("EPLB 冗余专家准确计入常驻权重与 scale，保持单步激活权重不变，并校验 A2/310P 与整除约束", () => {
    const base = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      dpSize: 2,
      ppSize: 1,
      enableEp: true,
      enableEplb: true,
      numRedundantExperts: 0,
    });
    const withRedundant = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      dpSize: 2,
      ppSize: 1,
      enableEp: true,
      enableEplb: true,
      numRedundantExperts: 16, // (256 + 16) / 16 = 17 slots/rank (+1 extra expert/rank)
    });

    expect(base.weightAnatomy.eplbRedundantBytes).toBe(0);
    expect(withRedundant.weightAnatomy.eplbRedundantBytes).toBeGreaterThan(0);
    // 1 extra expert out of 16 base experts per rank => ~1/16 of routedExpertBytes
    expect(
      withRedundant.weightAnatomy.eplbRedundantBytes / withRedundant.weightAnatomy.routedExpertBytes,
    ).toBeCloseTo(1 / 16, 4);
    expect(withRedundant.stages[2].pointEstimateBytes).toBeGreaterThan(base.stages[2].pointEstimateBytes);
    // Active weight per token for Roofline MUST remain identical (router still picks logical top-k)
    expect(withRedundant.roofline.activeWeightBytesPerRank).toBe(base.roofline.activeWeightBytesPerRank);
    // A3 with divisible redundant experts has no EPLB blockers
    expect(withRedundant.fourQuestions.q1Fit.blockers.some((b) => b.id.startsWith("calc-eplb-"))).toBe(false);

    // Atlas A2 does NOT support redundant experts
    const onA2 = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a2-64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      enableEplb: true,
      numRedundantExperts: 16,
    });
    expect(
      onA2.fourQuestions.q1Fit.blockers.some((b) => b.id === "calc-eplb-redundant-unsupported-hardware"),
    ).toBe(true);

    // Indivisible (256 + 10) % 16 !== 0 blocked
    const indivisible = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      enableEplb: true,
      numRedundantExperts: 10,
    });
    expect(
      indivisible.fourQuestions.q1Fit.blockers.some((b) => b.id === "calc-eplb-redundant-indivisible"),
    ).toBe(true);

    // numRedundantExperts > 0 without enableEplb blocked
    const noEplbFlag = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      enableEplb: false,
      numRedundantExperts: 16,
    });
    expect(
      noEplbFlag.fourQuestions.q1Fit.blockers.some((b) => b.id === "calc-eplb-redundant-without-eplb"),
    ).toBe(true);
  });

  it("enable_shared_expert_dp 仅在 EP=true 且 TP>1 时令共享专家全量复制", () => {
    const sharded = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      enableEp: true,
      enableSharedExpertDp: false,
    });
    const dpReplicated = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      enableEp: true,
      enableSharedExpertDp: true,
    });
    expect(
      dpReplicated.weightAnatomy.sharedExpertBytes / sharded.weightAnatomy.sharedExpertBytes,
    ).toBeCloseTo(8, 3);

    // When EP is off, enable_shared_expert_dp does NOT activate (per domain4CpPd.ts#L768-L770)
    const noEpOff = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      enableEp: false,
      enableSharedExpertDp: false,
    });
    const noEpOn = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      enableEp: false,
      enableSharedExpertDp: true,
    });
    expect(noEpOn.weightAnatomy.sharedExpertBytes).toBe(noEpOff.weightAnatomy.sharedExpertBytes);
  });

  it("WeightAnatomyBreakdown 10 桶 HBM 严格守恒（覆盖 BF16 / 静态 W8A8 / W8A8_DYNAMIC / W4A8 / A5 MXFP8 / A2 FP8反量化 / Engram / PP分段）", () => {
    const cases = [
      {
        model: "qwen3-32b",
        cardId: "a2-64g" as const,
        weightPrecision: "bf16" as const,
        tpSize: 4,
        ppSize: 2,
      },
      {
        model: "qwen3-30b-a3b",
        cardId: "a2-64g" as const,
        weightPrecision: "w8a8" as const,
        tpSize: 4,
        enableEp: true,
      },
      {
        model: "deepseek-v3-mla",
        cardId: "a3-die64g" as const,
        weightPrecision: "w8a8_dynamic" as const,
        tpSize: 8,
        ppSize: 2,
        enableEp: true,
        enableEplb: true,
        numRedundantExperts: 8,
        enableSharedExpertDp: true,
      },
      {
        model: "qwen3.5-397b-a17b",
        cardId: "a3-die64g" as const,
        weightPrecision: "w4a8" as const,
        tpSize: 8,
        enableEp: true,
      },
      {
        model: "deepseek-v3-mla",
        cardId: "950dt-128g" as const,
        weightPrecision: "fp8_block" as const,
        tpSize: 8,
        enableEp: true,
      },
      { model: "qwen3-32b", cardId: "a2-64g" as const, weightPrecision: "fp8_block" as const, tpSize: 4 },
      {
        model: "deepseek-v4-1-flash",
        cardId: "a3-die64g" as const,
        weightPrecision: "w4a8" as const,
        tpSize: 8,
        enableEp: true,
        engramCpuOffload: true,
      },
      {
        model: "deepseek-v4-1-flash",
        cardId: "a3-die64g" as const,
        weightPrecision: "w4a8" as const,
        tpSize: 8,
        enableEp: true,
        engramCpuOffload: false,
      },
      {
        model: "glm-5-3-flash",
        cardId: "a3-die64g" as const,
        weightPrecision: "w8a8_dynamic" as const,
        tpSize: 8,
        enableEp: true,
      },
      {
        model: "glm-5.4",
        cardId: "a3-die64g" as const,
        weightPrecision: "w8a8_dynamic" as const,
        tpSize: 16,
        enableEp: true,
      },
    ];

    for (const c of cases) {
      const plan = evaluateDeployPlan(c);
      expect(sumHbmAnatomyBuckets(plan.weightAnatomy)).toBe(plan.weightAnatomy.totalPointBytes);
      expect(plan.weightAnatomy.totalPointBytes).toBe(plan.stages[2].pointEstimateBytes);

      for (const slice of plan.fourQuestions.q2Capacity.ppStageSlices ?? []) {
        expect(sumHbmAnatomyBuckets(slice.weightAnatomy)).toBe(slice.weightAnatomy.totalPointBytes);
        expect(slice.weightAnatomy.totalPointBytes).toBe(slice.wPointBytes);
      }
    }

    // Specific checks: A5 MXFP8 splits 1/32 E8M0 scale into quantScaleBytes without double-counting
    const mxfp8Plan = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "950dt-128g",
      weightPrecision: "fp8_block",
      tpSize: 8,
      enableEp: true,
    });
    expect(mxfp8Plan.weightAnatomy.quantScaleBytes).toBeGreaterThan(0);
    expect(sumHbmAnatomyBuckets(mxfp8Plan.weightAnatomy)).toBe(mxfp8Plan.stages[2].pointEstimateBytes);

    // Engram cpu_offload true vs false
    const engramOff = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "a3-die64g",
      weightPrecision: "w4a8",
      tpSize: 8,
      enableEp: true,
      engramCpuOffload: true,
    });
    const engramOn = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "a3-die64g",
      weightPrecision: "w4a8",
      tpSize: 8,
      enableEp: true,
      engramCpuOffload: false,
    });
    expect(engramOff.weightAnatomy.engramNpuBytes).toBe(0);
    expect(engramOff.weightAnatomy.engramHostDramBytes).toBeGreaterThan(0);
    expect(engramOn.weightAnatomy.engramNpuBytes).toBeGreaterThan(0);
    expect(engramOn.weightAnatomy.engramHostDramBytes).toBe(0);

    // PP=2 on DeepSeek-V3: stage 0 has 3 dense layers + 28 MoE layers + embed_tokens; stage 1 has 0 dense + 30 MoE + lm_head
    const dsPp2 = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a2-64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      ppSize: 2,
      enableEp: true,
    });
    const slices = dsPp2.fourQuestions.q2Capacity.ppStageSlices!;
    expect(slices.length).toBe(2);
    expect(slices[0]!.weightAnatomy.denseMlpBytes).toBeGreaterThan(0);
    expect(slices[1]!.weightAnatomy.denseMlpBytes).toBe(0);
    expect(slices[0]!.wPointBytes).not.toBe(slices[1]!.wPointBytes);
  });

  it("getSmartColocatedStarterDefaults 为主力模型给出可直接启动的合理起步配比（避免 BF16+TP4 满屏爆红）", () => {
    const keyModels = [
      "deepseek-v3-mla",
      "qwen3.5-397b-a17b",
      "qwen4-35b-a3b",
      "qwen3-32b",
      "qwen3-8b",
      "qwen3-30b-a3b",
      "glm-5-3-flash",
    ] as const;

    for (const modelId of keyModels) {
      const starter = getSmartColocatedStarterDefaults(modelId, { cardId: "a2-64g" });
      const report = evaluateDeployPlan({
        model: modelId,
        cardId: starter.cardId,
        weightPrecision: starter.weightPrecision,
        kvCacheDtype: starter.kvCacheDtype,
        tpSize: starter.tpSize,
        ppSize: starter.ppSize,
        dpSize: starter.dpSize,
        pcpSize: starter.pcpSize,
        dcpSize: starter.dcpSize,
        enableEp: starter.enableEp,
        gpuMemoryUtilization: starter.gpuMemoryUtilization,
        maxModelLen: starter.maxModelLen,
        cudagraphMode: starter.cudagraphMode,
      });
      expect(report.fourQuestions.q1Fit.verdict).not.toBe("blocked");
      expect(report.fourQuestions.q2Capacity.oomStatus).toBe("fits");
      expect(report.headroomStatus).not.toBe("overflow");
    }

    // Specific realism expectations
    const dsStarter = getSmartColocatedStarterDefaults("deepseek-v3-mla", { cardId: "a2-64g" });
    expect(dsStarter.weightPrecision).toBe("w8a8_dynamic");
    expect(dsStarter.enableEp).toBe(true);
    expect(dsStarter.tpSize * dsStarter.ppSize * dsStarter.dpSize).toBeGreaterThanOrEqual(16);

    const qwen397Starter = getSmartColocatedStarterDefaults("qwen3.5-397b-a17b", { cardId: "a2-64g" });
    expect(qwen397Starter.weightPrecision).toBe("w8a8_dynamic");
    expect(qwen397Starter.enableEp).toBe(true);

    const qwen32Starter = getSmartColocatedStarterDefaults("qwen3-32b", { cardId: "a2-64g" });
    expect(qwen32Starter.weightPrecision).toBe("bf16");
    expect(qwen32Starter.enableEp).toBe(false);

    const qwen8Starter = getSmartColocatedStarterDefaults("qwen3-8b", { cardId: "a2-64g" });
    expect(qwen8Starter.weightPrecision).toBe("bf16");
    expect(qwen8Starter.tpSize).toBe(1);

    // Works with ModelSpec (e.g. extended preset qwen4-35b-a3b) & constrained cards
    const qwen4 = resolveModelFromPreset("qwen4-35b-a3b");
    const qwen4Starter = getSmartColocatedStarterDefaults(qwen4.spec, { cardId: "a2-32g" });
    const qwen4Rep = evaluateDeployPlan({
      model: qwen4.spec,
      cardId: qwen4Starter.cardId,
      weightPrecision: qwen4Starter.weightPrecision,
      tpSize: qwen4Starter.tpSize,
      ppSize: qwen4Starter.ppSize,
      dpSize: qwen4Starter.dpSize,
      enableEp: qwen4Starter.enableEp,
      gpuMemoryUtilization: qwen4Starter.gpuMemoryUtilization,
      maxModelLen: qwen4Starter.maxModelLen,
      cudagraphMode: qwen4Starter.cudagraphMode,
    });
    expect(qwen4Rep.fourQuestions.q1Fit.verdict).not.toBe("blocked");
    expect(qwen4Rep.fourQuestions.q2Capacity.oomStatus).toBe("fits");
  });

  it("solveMinimalViableColocatedPlan 一键修复 OOM、310P 阻断与余量溢出，并保留健康配置不变", () => {
    // DeepSeek-V3 BF16 TP=4 EP=off -> severe OOM -> auto-fix solves into feasible W8A8_DYNAMIC + EP=on
    const fixedDs = solveMinimalViableColocatedPlan({
      model: "deepseek-v3-mla",
      cardId: "a2-64g",
      weightPrecision: "bf16",
      tpSize: 4,
      ppSize: 1,
      dpSize: 1,
      enableEp: false,
      gpuMemoryUtilization: 0.92,
      maxModelLen: 32768,
    });
    expect(fixedDs.solved).toBe(true);
    expect(fixedDs.changed).toBe(true);
    expect(fixedDs.report.fourQuestions.q1Fit.verdict).not.toBe("blocked");
    expect(fixedDs.report.fourQuestions.q2Capacity.oomStatus).toBe("fits");
    expect(fixedDs.report.inputSummary.enableEp).toBe(true);
    expect(fixedDs.changes.length).toBeGreaterThan(0);

    // 310P BF16 + PIECEWISE blocked -> fixed to fp16/w8a8sc + NONE
    const fixed310p = solveMinimalViableColocatedPlan({
      model: "qwen3-8b",
      cardId: "310p-24g",
      weightPrecision: "bf16",
      tpSize: 1,
      cudagraphMode: "PIECEWISE",
      gpuMemoryUtilization: 0.95,
      maxModelLen: 8192,
    });
    expect(fixed310p.solved).toBe(true);
    expect(fixed310p.report.fourQuestions.q1Fit.verdict).not.toBe("blocked");
    expect(fixed310p.report.fourQuestions.q2Capacity.oomStatus).toBe("fits");
    expect(fixed310p.report.inputSummary.cudagraphMode).toBe("NONE");

    // Already healthy config -> no-op
    const healthy = solveMinimalViableColocatedPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      weightPrecision: "bf16",
      tpSize: 1,
      gpuMemoryUtilization: 0.92,
      maxModelLen: 32768,
    });
    expect(healthy.solved).toBe(true);
    expect(healthy.changed).toBe(false);
  });

  it("Carbon P2 回归：A3/950DT 未对齐 numRedundantExperts 可自动修齐，且 L3 骨架估算权重/KV 证据标签封顶 [I]", () => {
    // P2 #3: DeepSeek-V3 on A3 with unaligned numRedundantExperts (7 and 8 under TP8 DP2 EP=16)
    for (const badRedundant of [7, 8]) {
      const fixedEplb = solveMinimalViableColocatedPlan({
        model: "deepseek-v3-mla",
        cardId: "a3-die64g",
        weightPrecision: "w8a8_dynamic",
        tpSize: 8,
        ppSize: 1,
        dpSize: 2,
        enableEp: true,
        enableEplb: true,
        numRedundantExperts: badRedundant,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 32768,
      });
      expect(fixedEplb.solved).toBe(true);
      expect(fixedEplb.changed).toBe(true);
      expect(fixedEplb.report.fourQuestions.q1Fit.verdict).not.toBe("blocked");
      expect(fixedEplb.report.fourQuestions.q2Capacity.oomStatus).toBe("fits");
      const alignedRed = fixedEplb.report.inputSummary.numRedundantExperts ?? 0;
      const epWorld = fixedEplb.report.inputSummary.epWorldSize;
      expect((256 + alignedRed) % epWorld).toBe(0);
    }

    // P2 #4: L3 skeleton-estimated spec MUST cap WeightAnatomy evidenceTags and Stage 3/6 at "I"
    const skel72 = resolveEstimatedSkeletonFromPath("/mnt/nfs/corp-llm-72b-v2-ckpt")!;
    const skelPlan = evaluateDeployPlan({
      model: skel72.spec,
      cardId: "a2-64g",
      weightPrecision: "w8a8_dynamic",
      weightNzMode: 0, // even with NZ disabled, skeleton estimate MUST NOT claim "D" or "C"
      tpSize: 4,
      gpuMemoryUtilization: 0.9,
      maxModelLen: 16384,
    });
    for (const tag of Object.values(skelPlan.weightAnatomy.evidenceTags)) {
      expect(tag).toBe("I");
    }
    expect(skelPlan.stages[2].evidenceLevel).toBe("I");
    expect(skelPlan.stages[5].evidenceLevel).toBe("I");
  });

  it("MTP 草稿层权重精确入账：DeepSeek-V3 PP=2 仅末段增加同构 Decoder + enorm/hnorm/eh_proj，不重复计 embed/lm_head 且严格守恒", () => {
    const off = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      ppSize: 2,
      enableEp: true,
    });
    const onMtp = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      ppSize: 2,
      enableEp: true,
      speculativeConfig: { method: "deepseek_mtp", num_speculative_tokens: 2 },
    });
    const onNgram = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      ppSize: 2,
      enableEp: true,
      speculativeConfig: { method: "ngram", num_speculative_tokens: 2, prompt_lookup_max: 4 },
    });

    const offSlices = off.fourQuestions.q2Capacity.ppStageSlices!;
    const mtpSlices = onMtp.fourQuestions.q2Capacity.ppStageSlices!;
    // Stage 0 unaffected; Stage 1 (last PP stage) gains 1 MTP layer (~10.8B / 8 EP -> ~1.5+ GiB/card)
    expect(mtpSlices[0]!.wPointBytes).toBe(offSlices[0]!.wPointBytes);
    expect(mtpSlices[0]!.weightAnatomy.specDraftBytes).toBe(0);
    expect(mtpSlices[1]!.wPointBytes).toBeGreaterThan(offSlices[1]!.wPointBytes);
    const stage1Delta = mtpSlices[1]!.wPointBytes - offSlices[1]!.wPointBytes;
    expect(stage1Delta).toBeGreaterThan(1.3 * GIB);
    expect(stage1Delta).toBeLessThan(1.9 * GIB);
    expect(mtpSlices[1]!.weightAnatomy.embedLmHeadBytes).toBe(offSlices[1]!.weightAnatomy.embedLmHeadBytes);
    expect(mtpSlices[1]!.weightAnatomy.specDraftDetail?.mode).toBe("mtp");
    expect(mtpSlices[1]!.weightAnatomy.specDraftDetail?.layerCount).toBe(1);
    expect(onMtp.weightBoundaryMetadata.standaloneDraftOmitted).toBeUndefined();

    // Non-parametric ngram adds zero draft weights
    expect(onNgram.fourQuestions.q2Capacity.ppStageSlices![1]!.wPointBytes).toBe(offSlices[1]!.wPointBytes);
    expect(onNgram.weightBoundaryMetadata.standaloneDraftOmitted).toBeUndefined();

    // GLM-5.3-Flash glm5_next_mtp also accounts MTP on last PP stage with strict conservation
    const glmOff = evaluateDeployPlan({
      model: "glm-5-3-flash",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
    });
    const glmMtp = evaluateDeployPlan({
      model: "glm-5-3-flash",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      speculativeConfig: { method: "glm5_next_mtp", num_speculative_tokens: 3 },
    });
    expect(glmMtp.weightAnatomy.specDraftBytes).toBeGreaterThan(0);
    expect(glmMtp.weightAnatomy.specDraftDetail?.mode).toBe("mtp");
    expect(glmMtp.stages[2].pointEstimateBytes).toBeGreaterThan(glmOff.stages[2].pointEstimateBytes);

    for (const plan of [off, onMtp, onNgram, glmOff, glmMtp]) {
      expect(sumHbmAnatomyBuckets(plan.weightAnatomy)).toBe(plan.weightAnatomy.totalPointBytes);
      expect(plan.weightAnatomy.totalPointBytes).toBe(plan.stages[2].pointEstimateBytes);
      for (const sl of plan.fourQuestions.q2Capacity.ppStageSlices ?? []) {
        expect(sumHbmAnatomyBuckets(sl.weightAnatomy)).toBe(sl.weightAnatomy.totalPointBytes);
        expect(sl.weightAnatomy.totalPointBytes).toBe(sl.wPointBytes);
      }
    }
  });

  it("一体打包 DSpark 权重入账：DeepSeek-V4.1-Flash 3 层草稿 + MarkovHead + ConfidenceHead 驻留 PP 末段且严格守恒", () => {
    const off = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 4,
      ppSize: 2,
      dpSize: 4,
      enableEp: true,
    });
    const onDspark = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 4,
      ppSize: 2,
      dpSize: 4,
      enableEp: true,
      speculativeConfig: { method: "dspark", num_speculative_tokens: 5 },
    });

    const offSlices = off.fourQuestions.q2Capacity.ppStageSlices!;
    const dsSlices = onDspark.fourQuestions.q2Capacity.ppStageSlices!;
    expect(dsSlices[0]!.wPointBytes).toBe(offSlices[0]!.wPointBytes);
    expect(dsSlices[0]!.weightAnatomy.specDraftBytes).toBe(0);
    expect(dsSlices[1]!.weightAnatomy.specDraftBytes).toBeGreaterThan(0);
    expect(dsSlices[1]!.weightAnatomy.specDraftDetail?.mode).toBe("bundled_dspark");
    expect(dsSlices[1]!.weightAnatomy.specDraftDetail?.layerCount).toBe(3);
    expect(dsSlices[1]!.weightAnatomy.specDraftDetail?.evidenceNote).toContain("DSparkMarkovHead");
    expect(dsSlices[1]!.weightAnatomy.specDraftDetail?.evidenceNote).toContain("ConfidenceHead");
    expect(dsSlices[1]!.wPointBytes).toBeGreaterThan(offSlices[1]!.wPointBytes);
    expect(onDspark.weightBoundaryMetadata.standaloneDraftOmitted).toBeUndefined();

    for (const sl of dsSlices) {
      expect(sumHbmAnatomyBuckets(sl.weightAnatomy)).toBe(sl.weightAnatomy.totalPointBytes);
      expect(sl.weightAnatomy.totalPointBytes).toBe(sl.wPointBytes);
    }
    expect(sumHbmAnatomyBuckets(onDspark.weightAnatomy)).toBe(onDspark.weightAnatomy.totalPointBytes);
  });

  it("独立草稿模型：未提供 draftModelSpec 时输出 standaloneDraftOmitted 诚实标记，提供后精确求和且守恒", () => {
    const omitted = evaluateDeployPlan({
      model: "qwen3-32b",
      cardId: "a2-64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 4,
      speculativeConfig: {
        method: "eagle3",
        model: "/models/Qwen3-32B-Eagle3",
        num_speculative_tokens: 3,
      },
    });
    expect(omitted.weightAnatomy.specDraftBytes).toBe(0);
    expect(omitted.weightBoundaryMetadata.standaloneDraftOmitted).toEqual({
      method: "eagle3",
      draftModelPath: "/models/Qwen3-32B-Eagle3",
      numSpecTokens: 3,
    });
    expect(omitted.weightBoundaryMetadata.hasAnyNotice).toBe(true);

    const parsedDraft = parseDraftModelConfigJson(
      JSON.stringify({
        model_type: "qwen3_dspark",
        architectures: ["Qwen3DSparkDraftModel"],
        hidden_size: 5120,
        num_hidden_layers: 2,
        num_attention_heads: 40,
        num_key_value_heads: 8,
        head_dim: 128,
        intermediate_size: 13824,
        vocab_size: 151936,
        max_position_embeddings: 40960,
        torch_dtype: "bfloat16",
      }),
      { displayName: "Qwen3-32B-Eagle3" },
    );
    expect(parsedDraft.ok).toBe(true);
    if (!parsedDraft.ok) return;

    const withDraft = evaluateDeployPlan({
      model: "qwen3-32b",
      cardId: "a2-64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 4,
      speculativeConfig: {
        method: "eagle3",
        model: "/models/Qwen3-32B-Eagle3",
        num_speculative_tokens: 3,
      },
      draftModelSpec: parsedDraft.draft.spec,
      draftWeightPrecision: "bf16",
    });
    expect(withDraft.weightAnatomy.specDraftBytes).toBeGreaterThan(0);
    expect(withDraft.weightAnatomy.specDraftDetail?.mode).toBe("standalone_draft");
    expect(withDraft.weightAnatomy.specDraftDetail?.layerCount).toBe(2);
    expect(withDraft.stages[2].pointEstimateBytes).toBeGreaterThan(omitted.stages[2].pointEstimateBytes);
    expect(withDraft.weightBoundaryMetadata.standaloneDraftOmitted).toBeUndefined();
    expect(withDraft.weightBoundaryMetadata.hasAnyNotice).toBe(false);
    expect(sumHbmAnatomyBuckets(withDraft.weightAnatomy)).toBe(withDraft.weightAnatomy.totalPointBytes);

    // Independent dspark on a model without bundledDspark also reports omitted draft when unprovided
    const standaloneDspark = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      weightPrecision: "bf16",
      tpSize: 1,
      speculativeConfig: { method: "dspark", num_speculative_tokens: 4 },
    });
    expect(standaloneDspark.weightBoundaryMetadata.standaloneDraftOmitted?.method).toBe("dspark");
  });

  it("quant_model_description.json 逐层混合精度回算：FLOAT 保留层精确增加权重字节、减少 Scale 并保持守恒", () => {
    const q8 = getPresetSpec("qwen3-8b");
    const descEntries: Record<string, string> = { model_quant_type: "W8A8_DYNAMIC" };
    // Layer 0 & last layer (35) kept in FLOAT; middle layers W8A8_DYNAMIC
    for (let i = 0; i < q8.numLayers; i += 1) {
      const tok = i === 0 || i === q8.numLayers - 1 ? "FLOAT" : "W8A8_DYNAMIC";
      for (const proj of [
        "self_attn.q_proj",
        "self_attn.k_proj",
        "self_attn.v_proj",
        "self_attn.o_proj",
        "mlp.gate_proj",
        "mlp.up_proj",
        "mlp.down_proj",
      ]) {
        descEntries[`model.layers.${i}.${proj}.weight`] = tok;
      }
    }
    descEntries["lm_head.weight"] = "FLOAT";
    const quantHint = parseQuantModelDescription(JSON.stringify(descEntries));
    expect(quantHint?.precisionMap).toBeDefined();

    const uniform = evaluateDeployPlan({
      model: q8,
      cardId: "a2-64g",
      weightPrecision: "w8a8_dynamic",
      weightNzMode: 0,
      tpSize: 1,
    });
    const mixed = evaluateDeployPlan({
      model: q8,
      cardId: "a2-64g",
      weightPrecision: "w8a8_dynamic",
      weightNzMode: 0,
      tpSize: 1,
      quantPrecisionMap: quantHint!.precisionMap,
    });

    const detail = mixed.weightAnatomy.mixedPrecisionDetail;
    expect(detail?.applied).toBe(true);
    expect(detail?.recalculatedLayerCount).toBe(36);
    expect(detail?.floatFallbackModuleCount).toBe(14); // 2 FLOAT layers * 7 projections
    expect(detail?.byteDeltaVsUniform).toBeGreaterThan(300 * 1024 * 1024); // ~2 layers * ~193M params * +1B ≈ +386 MB
    expect(detail?.scaleByteDeltaVsUniform).toBeLessThan(0); // 2 FLOAT layers drop INT8 scales
    expect(mixed.stages[2].pointEstimateBytes - uniform.stages[2].pointEstimateBytes).toBe(
      detail?.byteDeltaVsUniform,
    );
    expect(mixed.weightAnatomy.quantScaleBytes).toBeLessThan(uniform.weightAnatomy.quantScaleBytes);
    expect(sumHbmAnatomyBuckets(mixed.weightAnatomy)).toBe(mixed.weightAnatomy.totalPointBytes);
    expect(mixed.weightAnatomy.totalPointBytes).toBe(mixed.stages[2].pointEstimateBytes);

    // MoE layer routed experts falling back to FLOAT increases routedExpertBytes & drops quantScaleBytes
    const moeDesc: Record<string, string> = { model_quant_type: "W8A8_DYNAMIC" };
    moeDesc["model.layers.0.mlp.experts.0.gate_proj.weight"] = "FLOAT";
    moeDesc["model.layers.0.mlp.experts.0.up_proj.weight"] = "FLOAT";
    moeDesc["model.layers.0.mlp.experts.0.down_proj.weight"] = "FLOAT";
    const moeQuantHint = parseQuantModelDescription(JSON.stringify(moeDesc));
    const moeUniform = evaluateDeployPlan({
      model: "qwen3-30b-a3b",
      cardId: "a2-64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 4,
      enableEp: true,
    });
    const moeMixed = evaluateDeployPlan({
      model: "qwen3-30b-a3b",
      cardId: "a2-64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 4,
      enableEp: true,
      quantPrecisionMap: moeQuantHint!.precisionMap,
    });
    expect(moeMixed.weightAnatomy.routedExpertBytes).toBeGreaterThan(
      moeUniform.weightAnatomy.routedExpertBytes,
    );
    expect(moeMixed.weightAnatomy.quantScaleBytes).toBeLessThan(moeUniform.weightAnatomy.quantScaleBytes);
    expect(sumHbmAnatomyBuckets(moeMixed.weightAnatomy)).toBe(moeMixed.weightAnatomy.totalPointBytes);
  });

  it("按配置内容提示核算边界，内置多模态快照与导入配置采用相同口径", () => {
    for (const presetId of [
      "qwen3-8b",
      "qwen3-32b",
      "deepseek-v3-mla",
      "deepseek-v4-1-flash",
      "glm-5-3-flash",
    ]) {
      const plan = evaluateDeployPlan({
        model: presetId,
        cardId: "a3-die64g",
        weightPrecision: "w8a8_dynamic",
        tpSize: 8,
        enableEp: presetId !== "qwen3-8b" && presetId !== "qwen3-32b",
      });
      if (presetId === "deepseek-v4-1-flash" || presetId === "glm-5-3-flash") {
        expect(plan.weightBoundaryMetadata).toEqual({
          hasAnyNotice: true,
          multimodalTextOnly: expect.objectContaining({ visionConfigOmitted: true }),
        });
      } else expect(plan.weightBoundaryMetadata.hasAnyNotice).toBe(false);
    }

    // Custom JSON + quantized without quantPrecisionMap + multimodal text_config + unrecognized field
    const customMultimodal = evaluateDeployPlan({
      model: {
        architectures: ["Qwen2_5_VLForConditionalGeneration"],
        vision_config: { depth: 32, hidden_size: 1280 },
        text_config: {
          model_type: "qwen2",
          hidden_size: 3584,
          num_hidden_layers: 28,
          num_attention_heads: 28,
          num_key_value_heads: 4,
          intermediate_size: 18944,
          vocab_size: 152064,
          max_position_embeddings: 32768,
          torch_dtype: "bfloat16",
          vendor_custom_bypass_dim: 256,
        },
      },
      cardId: "a2-64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 2,
    });
    expect(customMultimodal.weightBoundaryMetadata.hasAnyNotice).toBe(true);
    expect(customMultimodal.weightBoundaryMetadata.uniformQuantAssumed).toEqual({
      weightPrecision: "w8a8_dynamic",
      isCustomConfigJson: true,
    });
    expect(customMultimodal.weightBoundaryMetadata.multimodalTextOnly?.visionConfigOmitted).toBe(true);
    expect(customMultimodal.weightBoundaryMetadata.unrecognizedFields?.fields).toContain(
      "vendor_custom_bypass_dim",
    );
    expect(sumHbmAnatomyBuckets(customMultimodal.weightAnatomy)).toBe(
      customMultimodal.weightAnatomy.totalPointBytes,
    );
  });

  it("GLM-5.3-Flash MTP 走 Sparse MLA，V4.1 区分配置声明和默认 DSpark，eh_proj 和独立草稿按分片核算", () => {
    // P2 #1: GLM-5.3-Flash last main layer (L44) is linear_kda, but MTP (L45) MUST use Sparse MLA (dsa) + MoE
    const glmMtp = evaluateDeployPlan({
      model: "glm-5-3-flash",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      weightNzMode: 0,
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      speculativeConfig: { method: "glm5_next_mtp", num_speculative_tokens: 3 },
    });
    expect(glmMtp.weightAnatomy.specDraftDetail?.evidenceNote).toContain("Sparse MLA");
    // Compare against a synthetic all-KDA clone at identical TP and precision.
    const glmLastLayer = glmMtp.spec.layers[glmMtp.spec.layers.length - 1]!;
    expect(glmLastLayer.attention.kind).toBe("linear_kda");
    const glmAllKdaSpec = {
      ...glmMtp.spec,
      layers: glmMtp.spec.layers.map((l) => ({ ...l, attention: glmLastLayer.attention })),
    };
    const glmKdaOnlyMtp = evaluateDeployPlan({
      model: glmAllKdaSpec,
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      weightNzMode: 0,
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      speculativeConfig: { method: "glm5_next_mtp", num_speculative_tokens: 3 },
    });
    const h = 4096,
      d = 128,
      n = 64 / 8,
      w = n * d;
    const mla = h * 1536 + 1536 * n * 256 + h * 512 + 512 * n * 512 + n * 256 * h + 2 * (1536 + 512);
    const index = 1536 * 32 * d + 2 * h * (d + 32) + 4 * (2 * d + 4 * d) + 2 * d * h;
    const kda = h * (4 * w + n + 2 * d) + 2 * d * w + 3 * w * 4 * 2 + 4 * (w + n) + d * 2;
    expect(glmMtp.weightAnatomy.specDraftBytes - glmKdaOnlyMtp.weightAnatomy.specDraftBytes).toBe(
      mla + index - kda,
    );
    expect(sumHbmAnatomyBuckets(glmMtp.weightAnatomy)).toBe(glmMtp.weightAnatomy.totalPointBytes);

    // The pinned HF snapshot declares both the draft layers and Markov rank.
    const v41PresetDspark = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 4,
      dpSize: 4,
      enableEp: true,
      speculativeConfig: { method: "dspark", num_speculative_tokens: 5 },
    });
    expect(v41PresetDspark.spec.bundledDspark?.evidenceLevel).toBe("C");
    expect(v41PresetDspark.weightAnatomy.evidenceTags.specDraftBytes).toBe("C");

    const dsparkPlan = (draft: Record<string, number>) =>
      evaluateDeployPlan({
        model: {
          model_type: "deepseek_v41",
          hidden_size: 5120,
          num_hidden_layers: 40,
          num_attention_heads: 64,
          kv_lora_rank: 512,
          q_lora_rank: 1536,
          qk_nope_head_dim: 128,
          qk_rope_head_dim: 64,
          v_head_dim: 128,
          intermediate_size: 13824,
          moe_intermediate_size: 1536,
          n_routed_experts: 384,
          num_experts_per_tok: 6,
          n_shared_experts: 1,
          vocab_size: 129280,
          max_position_embeddings: 163840,
          ...draft,
        },
        cardId: "a3-die64g",
        weightPrecision: "w8a8_dynamic",
        tpSize: 4,
        dpSize: 4,
        enableEp: true,
        speculativeConfig: { method: "dspark", num_speculative_tokens: 5 },
      });
    const implicitDspark = dsparkPlan({});
    expect(implicitDspark.spec.bundledDspark?.evidenceLevel).toBe("D");
    expect(implicitDspark.weightAnatomy.evidenceTags.specDraftBytes).toBe("D");
    const explicitDsparkCustom = dsparkPlan({ num_dspark_layers: 3, dspark_markov_rank: 128 });
    expect(explicitDsparkCustom.spec.bundledDspark?.evidenceLevel).toBe("C");
    expect(explicitDsparkCustom.weightAnatomy.evidenceTags.specDraftBytes).toBe("C");

    // P3 #7: Per-module eh_proj FLOAT override on DeepSeek-V3 MTP (layer 61)
    const dsMtpUniform = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      weightNzMode: 0,
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      speculativeConfig: { method: "deepseek_mtp", num_speculative_tokens: 1 },
    });
    const ehFloatMap = parseQuantModelDescription(
      JSON.stringify({
        model_quant_type: "W8A8_DYNAMIC",
        "model.layers.61.eh_proj.weight": "FLOAT",
      }),
    )!.precisionMap!;
    const dsMtpEhFloat = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      weightNzMode: 0,
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      speculativeConfig: { method: "deepseek_mtp", num_speculative_tokens: 1 },
      quantPrecisionMap: ehFloatMap,
    });
    const H = 7168;
    expect(dsMtpEhFloat.weightAnatomy.specDraftBytes - dsMtpUniform.weightAnatomy.specDraftBytes).toBe(
      2 * H * H,
    );
    expect(dsMtpUniform.weightAnatomy.quantScaleBytes - dsMtpEhFloat.weightAnatomy.quantScaleBytes).toBe(
      H * 8,
    );
    expect(sumHbmAnatomyBuckets(dsMtpEhFloat.weightAnatomy)).toBe(dsMtpEhFloat.weightAnatomy.totalPointBytes);

    // P2 #4b: MoE standalone draft uses draftEp = dp * draftTpSize * pcp (NOT main epWorldSize)
    const moeDraftSpec = getPresetSpec("qwen3-30b-a3b");
    const moeDraftTp2 = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      weightNzMode: 0,
      tpSize: 8,
      dpSize: 1,
      enableEp: true,
      speculativeConfig: {
        method: "draft_model",
        num_speculative_tokens: 3,
        draft_tensor_parallel_size: 2,
      },
      draftModelSpec: moeDraftSpec,
    });
    const moeDraftTp8 = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      weightNzMode: 0,
      tpSize: 8,
      dpSize: 1,
      enableEp: true,
      speculativeConfig: {
        method: "draft_model",
        num_speculative_tokens: 3,
        draft_tensor_parallel_size: 8,
      },
      draftModelSpec: moeDraftSpec,
    });
    expect(
      moeDraftTp2.weightAnatomy.specDraftBytes / moeDraftTp8.weightAnatomy.specDraftBytes,
    ).toBeGreaterThan(3.5);
    expect(sumHbmAnatomyBuckets(moeDraftTp2.weightAnatomy)).toBe(moeDraftTp2.weightAnatomy.totalPointBytes);

    // P3 #8: Tiny draft model with 2 Q/KV heads under main TP=8 clamps draftTpSize to 2 (no fractional heads)
    const tinyDraftParsed = parseDraftModelConfigJson(
      JSON.stringify({
        model_type: "qwen3_dspark",
        hidden_size: 1024,
        num_hidden_layers: 1,
        num_attention_heads: 2,
        num_key_value_heads: 2,
        head_dim: 128,
        intermediate_size: 2048,
        vocab_size: 151936,
        max_position_embeddings: 32768,
        torch_dtype: "bfloat16",
      }),
    );
    expect(tinyDraftParsed.ok).toBe(true);
    if (!tinyDraftParsed.ok) return;
    const tinyAutoTp = evaluateDeployPlan({
      model: "qwen3-32b",
      cardId: "a2-64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      speculativeConfig: { method: "eagle3", num_speculative_tokens: 2 },
      draftModelSpec: tinyDraftParsed.draft.spec,
    });
    const tinyExplicitTp2 = evaluateDeployPlan({
      model: "qwen3-32b",
      cardId: "a2-64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      speculativeConfig: { method: "eagle3", num_speculative_tokens: 2, draft_tensor_parallel_size: 2 },
      draftModelSpec: tinyDraftParsed.draft.spec,
    });
    expect(tinyAutoTp.weightAnatomy.specDraftDetail?.evidenceNote).toContain("TP=2");
    expect(tinyAutoTp.weightAnatomy.specDraftBytes).toBe(tinyExplicitTp2.weightAnatomy.specDraftBytes);
  });
});
