import { describe, expect, it } from "vitest";
import { parseQuantModelDescription, resolveModelFromPreset } from "./modelResolution";
import {
  applyPdPoolPatch,
  buildPdServeCliCommands,
  evaluatePdDeployPlan,
  getSmartPdStarterDefaults,
  type PoolDeployInput,
  sanitizePoolDeployInput,
  solveMinimalViablePdPlan,
} from "./pdDeployCalculator";
import { getPresetSpec } from "./presets";

function makePool(overrides: Partial<PoolDeployInput> = {}): PoolDeployInput {
  return {
    cardId: "a2-64g",
    instanceCount: 1,
    weightPrecision: "w8a8_dynamic",
    kvCacheDtype: "auto",
    tpSize: 4,
    ppSize: 1,
    dpSize: 1,
    pcpSize: 1,
    dcpSize: 1,
    enableEp: true,
    gpuMemoryUtilization: 0.9,
    maxModelLen: 8192,
    maxNumBatchedTokens: 2048,
    maxNumSeqs: 128,
    cudagraphMode: "PIECEWISE",
    ...overrides,
  };
}

describe("pdDeployCalculator: PD 分离双池算账与跨池联检", () => {
  it("支持异构硬件 (Atlas A3 2P -> Atlas A2 4D) 并精确汇总总逻辑卡/物理卡/节点数", () => {
    const model = resolveModelFromPreset("deepseek-v3-mla");
    const report = evaluatePdDeployPlan({
      model,
      connector: "MooncakeConnectorV1",
      prefill: makePool({
        cardId: "a3-die64g",
        instanceCount: 2,
        tpSize: 8,
        dpSize: 2,
        enableEp: true,
        gpuMemoryUtilization: 0.9,
      }),
      decode: makePool({
        cardId: "a2-64g",
        instanceCount: 4,
        tpSize: 4,
        dpSize: 4,
        enableEp: true,
        gpuMemoryUtilization: 0.92,
      }),
    });

    expect(report.crossPoolChecks.verdict).toBe("pass");
    expect(report.crossPoolChecks.tpDivisible).toBe(true);
    expect(report.crossPoolChecks.decodePpIsOne).toBe(true);
    expect(report.crossPoolChecks.decodePcpIsOne).toBe(true);
    expect(report.crossPoolChecks.ppPcpMutexOk).toBe(true);
    expect(report.clusterTotals.isHeterogeneousHardware).toBe(true);
    // P: 2 instances × 16 ranks (A3: 16 ranks/node, 2 dies/card => 8 phys cards, 1 node per instance)
    expect(report.clusterTotals.prefillTotalRanks).toBe(32);
    expect(report.clusterTotals.prefillTotalPhysicalCards).toBe(16);
    expect(report.clusterTotals.prefillTotalNodes).toBe(2);
    // D: 4 instances × 16 ranks (A2: 8 ranks/node, 1 die/card => 16 phys cards, 2 nodes per instance)
    expect(report.clusterTotals.decodeTotalRanks).toBe(64);
    expect(report.clusterTotals.decodeTotalPhysicalCards).toBe(64);
    expect(report.clusterTotals.decodeTotalNodes).toBe(8);
    expect(report.clusterTotals.totalRanks).toBe(96);
    expect(report.clusterTotals.totalPhysicalCards).toBe(80);
    expect(report.clusterTotals.totalNodes).toBe(10);

    // MLA TP8 -> TP4 MUST have kvHeadMergeRatio = 1 (never 2:1!)
    expect(report.kvHandoffAccounting.kvHeadMergeRatio).toBe(1);
    expect(report.kvHandoffAccounting.transferDirection).toBe("d-pull");
    expect(report.kvHandoffAccounting.prefillHeldWindowGiB).toBeGreaterThan(0);

    const cmds = buildPdServeCliCommands(report);
    expect(cmds.prefillCommand).toContain('"kv_role":"kv_producer"');
    expect(cmds.decodeCommand).toContain('"kv_role":"kv_consumer"');
  });

  it("区分 MooncakeLayerwiseConnector (p-push, 无请求后押块) 与 MooncakeConnectorV1 (d-pull, P 延迟押块)", () => {
    const model = resolveModelFromPreset("qwen3-32b");
    const v1 = evaluatePdDeployPlan({
      model,
      connector: "MooncakeConnectorV1",
      prefill: makePool({ tpSize: 8, enableEp: false }),
      decode: makePool({ tpSize: 4, enableEp: false }),
    });
    const lw = evaluatePdDeployPlan({
      model,
      connector: "MooncakeLayerwiseConnector",
      prefill: makePool({ tpSize: 8, enableEp: false }),
      decode: makePool({ tpSize: 4, enableEp: false }),
    });

    expect(v1.kvHandoffAccounting.transferDirection).toBe("d-pull");
    expect(v1.kvHandoffAccounting.prefillHeldWindowGiB).toBeGreaterThan(0);
    expect(v1.kvHandoffAccounting.handoffMechanismNote).toContain("主动拉取");

    expect(lw.kvHandoffAccounting.transferDirection).toBe("p-push");
    expect(lw.kvHandoffAccounting.prefillHeldWindowGiB).toBe(0);
    expect(lw.kvHandoffAccounting.handoffMechanismNote).toContain("逐层推送");

    // Qwen3-32B has numKvHeads=8: TP_P=8 -> TP_D=4 => min(8,8)/min(4,8) = 2
    expect(v1.kvHandoffAccounting.kvHeadMergeRatio).toBe(2);
  });

  it("跨池硬约束联检：TP_P%TP_D!=0、PP_D>1、PCP_D>1、PP+PCP 互斥、GQA+C8 禁用、kv_dtype/block_size 失配", () => {
    const qwen32 = resolveModelFromPreset("qwen3-32b");

    // TP_P=4, TP_D=8 blocked
    const badTp = evaluatePdDeployPlan({
      model: qwen32,
      connector: "MooncakeConnectorV1",
      prefill: makePool({ tpSize: 4, enableEp: false }),
      decode: makePool({ tpSize: 8, enableEp: false }),
    });
    expect(badTp.crossPoolChecks.verdict).toBe("blocked");
    expect(badTp.crossPoolChecks.tpDivisible).toBe(false);

    // PP_D=2 blocked
    const badDecodePp = evaluatePdDeployPlan({
      model: qwen32,
      connector: "MooncakeConnectorV1",
      prefill: makePool({ tpSize: 4, ppSize: 2, enableEp: false }),
      decode: makePool({ tpSize: 4, ppSize: 2, enableEp: false }),
    });
    expect(badDecodePp.crossPoolChecks.verdict).toBe("blocked");
    expect(badDecodePp.crossPoolChecks.decodePpIsOne).toBe(false);

    // PCP_D=2 blocked & P side PP>1 + PCP>1 mutex blocked
    const badPcp = evaluatePdDeployPlan({
      model: qwen32,
      connector: "MooncakeConnectorV1",
      prefill: makePool({ tpSize: 4, ppSize: 2, pcpSize: 2, enableEp: false, useV2ModelRunner: true }),
      decode: makePool({ tpSize: 4, ppSize: 1, pcpSize: 2, enableEp: false, useV2ModelRunner: true }),
    });
    expect(badPcp.crossPoolChecks.decodePcpIsOne).toBe(false);
    expect(badPcp.crossPoolChecks.ppPcpMutexOk).toBe(false);

    // GQA + int8 (C8) forbidden on MooncakeConnectorV1, allowed on MooncakeLayerwiseConnector
    const badC8 = evaluatePdDeployPlan({
      model: qwen32,
      connector: "MooncakeConnectorV1",
      prefill: makePool({ tpSize: 4, kvCacheDtype: "int8", enableEp: false }),
      decode: makePool({ tpSize: 4, kvCacheDtype: "int8", enableEp: false }),
    });
    expect(badC8.crossPoolChecks.gqaC8Allowed).toBe(false);
    expect(badC8.crossPoolChecks.verdict).toBe("blocked");

    const okC8Layerwise = evaluatePdDeployPlan({
      model: qwen32,
      connector: "MooncakeLayerwiseConnector",
      prefill: makePool({ tpSize: 4, kvCacheDtype: "int8", enableEp: false }),
      decode: makePool({ tpSize: 4, kvCacheDtype: "int8", enableEp: false }),
    });
    expect(okC8Layerwise.crossPoolChecks.gqaC8Allowed).toBe(true);
    expect(okC8Layerwise.crossPoolChecks.verdict).toBe("pass");

    // kv_dtype mismatch + block_size mismatch
    const mismatch = evaluatePdDeployPlan({
      model: qwen32,
      connector: "MooncakeLayerwiseConnector",
      prefill: makePool({
        tpSize: 4,
        kvCacheDtype: "auto",
        blockSize: 128,
        userSpecifiedBlockSize: true,
        enableEp: false,
      }),
      decode: makePool({
        tpSize: 4,
        kvCacheDtype: "int8",
        blockSize: 64,
        userSpecifiedBlockSize: true,
        enableEp: false,
      }),
    });
    expect(mismatch.crossPoolChecks.kvDtypeAligned).toBe(false);
    expect(mismatch.crossPoolChecks.blockSizeAligned).toBe(false);
    expect(mismatch.crossPoolChecks.verdict).toBe("blocked");
  });

  it("跨池单请求 KV 传输量对 TP 复制头去重，且 GQA KV 复制场景 kvHeadMergeRatio=1", () => {
    // Qwen3-30B-A3B has numKvHeads=4: TP_P=8 replicates KV heads 2x, TP_D=4 has 1 head/rank
    const qwen30b = resolveModelFromPreset("qwen3-30b-a3b");
    const rTp8 = evaluatePdDeployPlan({
      model: qwen30b,
      connector: "MooncakeConnectorV1",
      prefill: makePool({ tpSize: 8 }),
      decode: makePool({ tpSize: 4 }),
    });
    const rTp4 = evaluatePdDeployPlan({
      model: qwen30b,
      connector: "MooncakeConnectorV1",
      prefill: makePool({ tpSize: 4 }),
      decode: makePool({ tpSize: 4 }),
    });
    // Unique KV transfer size MUST NOT double when TP_P increases from 4 to 8
    expect(rTp8.kvHandoffAccounting.singleReqTransferMiBAtMaxLen).toBeCloseTo(
      rTp4.kvHandoffAccounting.singleReqTransferMiBAtMaxLen,
      4,
    );
    expect(rTp8.kvHandoffAccounting.kvHeadMergeRatio).toBe(1);
  });

  it("P2 回归：MLA int8 保留 rope 2B、MLA mxfp8 回退 2B，且识别 auto 下 BF16 与 FP16 异构失配", () => {
    const ds = resolveModelFromPreset("deepseek-v3-mla");
    const mlaInt8 = evaluatePdDeployPlan({
      model: ds,
      connector: "MooncakeLayerwiseConnector",
      prefill: makePool({ tpSize: 8, kvCacheDtype: "int8" }),
      decode: makePool({ tpSize: 4, kvCacheDtype: "int8" }),
    });
    // 61 layers × (512 * 1 + 64 * 2) = 61 * 640 = 39040 B/tok (NOT 61 * 576)
    expect(mlaInt8.kvHandoffAccounting.kvBytesPerTokenGlobal).toBe(61 * 640);

    const mlaMxfp8 = evaluatePdDeployPlan({
      model: ds,
      connector: "MooncakeConnectorV1",
      prefill: makePool({ cardId: "950dt-128g", tpSize: 8, kvCacheDtype: "mxfp8" }),
      decode: makePool({ cardId: "950dt-128g", tpSize: 4, kvCacheDtype: "mxfp8" }),
    });
    // MLA falls back to 2 B/elem under mxfp8: 61 × (512 + 64) × 2 = 70272 B/tok
    expect(mlaMxfp8.kvHandoffAccounting.kvBytesPerTokenGlobal).toBe(61 * 576 * 2);

    // "auto" on A2 (BF16) vs "auto" on 310P (FP16) MUST flag kvDtypeAligned = false
    const qwen8 = resolveModelFromPreset("qwen3-8b");
    const autoMismatch = evaluatePdDeployPlan({
      model: qwen8,
      connector: "MooncakeConnectorV1",
      prefill: makePool({
        cardId: "a2-64g",
        weightPrecision: "bf16",
        kvCacheDtype: "auto",
        tpSize: 4,
        enableEp: false,
      }),
      decode: makePool({
        cardId: "310p-24g",
        weightPrecision: "fp16",
        kvCacheDtype: "auto",
        tpSize: 2,
        enableEp: false,
      }),
    });
    expect(autoMismatch.crossPoolChecks.kvDtypeAligned).toBe(false);
    expect(autoMismatch.crossPoolChecks.verdict).toBe("blocked");
  });

  it("Gate 2 P1/P2 回归：纯 MLA 允许 TP_P=4 -> TP_D=8、混合 MLA+KDA 阻断，且 DeepSeek-V3 PD 命令输出规范模型名", () => {
    const ds = resolveModelFromPreset("deepseek-v3-mla");
    const pureMla = evaluatePdDeployPlan({
      model: ds,
      connector: "MooncakeConnectorV1",
      prefill: makePool({ cardId: "a3-die64g", tpSize: 4, dpSize: 2, enableEp: true }),
      decode: makePool({ cardId: "a2-64g", tpSize: 8, dpSize: 2, enableEp: true }),
    });
    expect(pureMla.crossPoolChecks.tpDivisible).toBe(true);
    expect(pureMla.crossPoolChecks.verdict).toBe("pass");

    const cmds = buildPdServeCliCommands(pureMla);
    expect(cmds.prefillCommand).toContain("deepseek-ai/DeepSeek-V3");
    expect(cmds.decodeCommand).toContain("deepseek-ai/DeepSeek-V3");
    expect(cmds.prefillCommand).not.toContain("DeepseekV3ForCausalLM");

    // Hybrid MLA + KDA (GLM-5.3-Flash): TP_P=4 -> TP_D=8 MUST be blocked
    const glm53 = resolveModelFromPreset("glm-5-3-flash");
    const hybridMlaKda = evaluatePdDeployPlan({
      model: glm53,
      connector: "MooncakeConnectorV1",
      prefill: makePool({ cardId: "a3-die64g", tpSize: 4, dpSize: 2, enableEp: true }),
      decode: makePool({ cardId: "a2-64g", tpSize: 8, dpSize: 2, enableEp: true }),
    });
    expect(hybridMlaKda.crossPoolChecks.tpDivisible).toBe(false);
    expect(hybridMlaKda.crossPoolChecks.verdict).toBe("blocked");
  });

  it("P3 收口：PD 池 TP 设为 1 或关闭 EP 时自动清理残留 enableSharedExpertDp", () => {
    const initial = makePool({
      tpSize: 4,
      enableEp: true,
      enableSharedExpertDp: true,
    });
    const patchedTp1 = applyPdPoolPatch(initial, { tpSize: 1 });
    expect(patchedTp1.tpSize).toBe(1);
    expect(patchedTp1.enableSharedExpertDp).toBeUndefined();

    const sanitized = sanitizePoolDeployInput(
      makePool({ tpSize: 1, enableEp: true, enableSharedExpertDp: true }),
    );
    expect(sanitized.enableSharedExpertDp).toBeUndefined();

    const epOff = applyPdPoolPatch(initial, { enableEp: false });
    expect(epOff.enableSharedExpertDp).toBeUndefined();
    expect(epOff.enableEplb).toBeUndefined();

    // Direct call into evaluatePdDeployPlan also strips stale enableSharedExpertDp when TP=1
    const ds = resolveModelFromPreset("deepseek-v3-mla");
    const rep = evaluatePdDeployPlan({
      model: ds,
      connector: "MooncakeConnectorV1",
      prefill: makePool({ tpSize: 1, dpSize: 16, enableEp: true, enableSharedExpertDp: true }),
      decode: makePool({ tpSize: 4, dpSize: 4, enableEp: true, enableSharedExpertDp: true }),
    });
    expect(rep.prefillPlan.inputSummary.enableSharedExpertDp).toBeUndefined();
    expect(rep.decodePlan.inputSummary.enableSharedExpertDp).toBe(true);
  });

  it("getSmartPdStarterDefaults 为所有主力模型给出通过显存与 domain4CpPd 全检的合理起步配比", () => {
    const models = [
      "deepseek-v3-mla",
      "qwen3.5-397b-a17b",
      "qwen4-35b-a3b",
      "qwen3-32b",
      "qwen3-8b",
      "qwen3-30b-a3b",
      "glm-5-3-flash",
    ] as const;

    for (const id of models) {
      const resolved = resolveModelFromPreset(id);
      const starter = getSmartPdStarterDefaults(resolved);
      const rep = evaluatePdDeployPlan({
        model: resolved,
        connector: starter.connector,
        prefill: starter.prefill,
        decode: starter.decode,
        prefillInflightTokensPerInstance: starter.prefillInflightTokensPerInstance,
      });
      expect(rep.crossPoolChecks.verdict).not.toBe("blocked");
      expect(rep.prefillPlan.fourQuestions.q1Fit.verdict).not.toBe("blocked");
      expect(rep.decodePlan.fourQuestions.q1Fit.verdict).not.toBe("blocked");
      expect(rep.prefillPlan.fourQuestions.q2Capacity.oomStatus).toBe("fits");
      expect(rep.decodePlan.fourQuestions.q2Capacity.oomStatus).toBe("fits");
      expect(rep.kvHandoffAccounting.prefillPoolMarginAfterHoldGiB).toBeGreaterThanOrEqual(0);
    }

    const dsStarter = getSmartPdStarterDefaults(resolveModelFromPreset("deepseek-v3-mla"));
    expect(dsStarter.prefill.weightPrecision).toBe("w8a8_dynamic");
    expect(dsStarter.decode.weightPrecision).toBe("w8a8_dynamic");
    expect(dsStarter.prefill.enableEp).toBe(true);
    expect(dsStarter.decode.enableEp).toBe(true);

    // Constrained card override (A2-32G on Qwen3-32B) still resolves to a feasible PD config
    const qwen32 = resolveModelFromPreset("qwen3-32b");
    const constrainedStarter = getSmartPdStarterDefaults(qwen32, {
      prefillCardId: "a2-32g",
      decodeCardId: "a2-32g",
    });
    const constrainedRep = evaluatePdDeployPlan({
      model: qwen32,
      connector: constrainedStarter.connector,
      prefill: constrainedStarter.prefill,
      decode: constrainedStarter.decode,
      prefillInflightTokensPerInstance: constrainedStarter.prefillInflightTokensPerInstance,
    });
    expect(constrainedRep.crossPoolChecks.verdict).not.toBe("blocked");
    expect(constrainedRep.prefillPlan.fourQuestions.q2Capacity.oomStatus).toBe("fits");
    expect(constrainedRep.decodePlan.fourQuestions.q2Capacity.oomStatus).toBe("fits");
  });

  it("solveMinimalViablePdPlan 一键修复 PD 双池 OOM 与跨池硬阻断（TP_P%TP_D、PP_D>1、PCP_D>1、GQA+C8、KV 精度失配）", () => {
    // Case 1: DeepSeek-V3 severe OOM (BF16 TP=4 EP=off on both pools)
    const ds = resolveModelFromPreset("deepseek-v3-mla");
    const oomFix = solveMinimalViablePdPlan({
      model: ds,
      connector: "MooncakeConnectorV1",
      prefill: makePool({
        cardId: "a3-die64g",
        instanceCount: 2,
        weightPrecision: "bf16",
        tpSize: 4,
        dpSize: 1,
        enableEp: false,
        maxModelLen: 32768,
      }),
      decode: makePool({
        cardId: "a2-64g",
        instanceCount: 4,
        weightPrecision: "bf16",
        tpSize: 4,
        dpSize: 1,
        enableEp: false,
        maxModelLen: 32768,
      }),
    });
    expect(oomFix.solved).toBe(true);
    expect(oomFix.changed).toBe(true);
    expect(oomFix.report.crossPoolChecks.verdict).not.toBe("blocked");
    expect(oomFix.report.prefillPlan.fourQuestions.q2Capacity.oomStatus).toBe("fits");
    expect(oomFix.report.decodePlan.fourQuestions.q2Capacity.oomStatus).toBe("fits");
    expect(oomFix.decode.ppSize).toBe(1);
    expect(oomFix.prefill.enableEp).toBe(true);
    expect(oomFix.decode.enableEp).toBe(true);
    expect(oomFix.prefill.instanceCount).toBe(2);
    expect(oomFix.decode.instanceCount).toBe(4);

    // Case 2: Cross-pool blockers on Qwen3-32B (TP_P=4 < TP_D=8, PP_D=2, PCP_D=2, GQA+int8 on MooncakeV1)
    const qwen32 = resolveModelFromPreset("qwen3-32b");
    const crossFix = solveMinimalViablePdPlan({
      model: qwen32,
      connector: "MooncakeConnectorV1",
      prefill: makePool({
        weightPrecision: "bf16",
        kvCacheDtype: "int8",
        tpSize: 4,
        ppSize: 2,
        pcpSize: 2,
        enableEp: false,
        maxModelLen: 16384,
      }),
      decode: makePool({
        weightPrecision: "bf16",
        kvCacheDtype: "int8",
        tpSize: 8,
        ppSize: 2,
        pcpSize: 2,
        enableEp: false,
        maxModelLen: 16384,
      }),
    });
    expect(crossFix.solved).toBe(true);
    expect(crossFix.changed).toBe(true);
    expect(crossFix.report.crossPoolChecks.verdict).not.toBe("blocked");
    expect(crossFix.report.crossPoolChecks.tpDivisible).toBe(true);
    expect(crossFix.report.crossPoolChecks.decodePpIsOne).toBe(true);
    expect(crossFix.report.crossPoolChecks.decodePcpIsOne).toBe(true);
    expect(crossFix.report.crossPoolChecks.ppPcpMutexOk).toBe(true);
    expect(crossFix.report.crossPoolChecks.gqaC8Allowed).toBe(true);
    expect(crossFix.prefill.tpSize % crossFix.decode.tpSize).toBe(0);
    expect(crossFix.decode.ppSize).toBe(1);
    expect(crossFix.decode.pcpSize).toBe(1);

    // Case 3: Heterogeneous A2 (BF16 auto) vs 310P (FP16 auto) KV dtype mismatch + block_size mismatch
    const qwen8 = resolveModelFromPreset("qwen3-8b");
    const heteroMismatchFix = solveMinimalViablePdPlan({
      model: qwen8,
      connector: "MooncakeConnectorV1",
      prefill: makePool({
        cardId: "a2-64g",
        weightPrecision: "bf16",
        kvCacheDtype: "auto",
        tpSize: 2,
        enableEp: false,
        blockSize: 128,
        userSpecifiedBlockSize: true,
        maxModelLen: 4096,
      }),
      decode: makePool({
        cardId: "310p-24g",
        weightPrecision: "fp16",
        kvCacheDtype: "auto",
        tpSize: 2,
        enableEp: false,
        blockSize: 64,
        userSpecifiedBlockSize: true,
        cudagraphMode: "PIECEWISE",
        maxModelLen: 4096,
      }),
    });
    expect(heteroMismatchFix.solved).toBe(true);
    expect(heteroMismatchFix.report.crossPoolChecks.kvDtypeAligned).toBe(true);
    expect(heteroMismatchFix.report.crossPoolChecks.blockSizeAligned).toBe(true);
    expect(heteroMismatchFix.report.crossPoolChecks.verdict).not.toBe("blocked");
    expect(heteroMismatchFix.report.prefillPlan.fourQuestions.q2Capacity.oomStatus).toBe("fits");
    expect(heteroMismatchFix.report.decodePlan.fourQuestions.q2Capacity.oomStatus).toBe("fits");
  });

  it("Carbon P1/P2 回归：非 310P fp16 vs bf16/w8a8 auto KV 失配、保护健康池不降级 w4a8、无噪音 block=128 与 A3 EPLB 冗余专家对齐", () => {
    // P1 #1: Non-310P fp16 vs bf16 / w8a8 "auto" KV cache dtype mismatch
    const qwen8 = resolveModelFromPreset("qwen3-8b");
    for (const dPrec of ["bf16", "w8a8"] as const) {
      const fp16MismatchFix = solveMinimalViablePdPlan({
        model: qwen8,
        connector: "MooncakeConnectorV1",
        prefill: makePool({
          cardId: "a2-64g",
          weightPrecision: "fp16",
          kvCacheDtype: "auto",
          tpSize: 2,
          enableEp: false,
          maxModelLen: 16384,
        }),
        decode: makePool({
          cardId: "a2-64g",
          weightPrecision: dPrec,
          kvCacheDtype: "auto",
          tpSize: 1,
          enableEp: false,
          maxModelLen: 16384,
        }),
      });
      expect(fp16MismatchFix.solved).toBe(true);
      expect(fp16MismatchFix.report.crossPoolChecks.kvDtypeAligned).toBe(true);
      expect(fp16MismatchFix.report.crossPoolChecks.verdict).not.toBe("blocked");
      expect(fp16MismatchFix.report.prefillPlan.fourQuestions.q2Capacity.oomStatus).toBe("fits");
      expect(fp16MismatchFix.report.decodePlan.fourQuestions.q2Capacity.oomStatus).toBe("fits");
    }

    // P1 #2: DeepSeek-V3 2P(A3 bf16 OOM) -> 4D(A2 w8a8_dynamic TP4 DP4 healthy) MUST keep D untouched & NOT downgrade to w4a8 or emit block=128
    const ds = resolveModelFromPreset("deepseek-v3-mla");
    const preserveHealthyFix = solveMinimalViablePdPlan({
      model: ds,
      connector: "MooncakeConnectorV1",
      prefill: makePool({
        cardId: "a3-die64g",
        instanceCount: 2,
        weightPrecision: "bf16",
        tpSize: 8,
        dpSize: 2,
        enableEp: true,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 32768,
      }),
      decode: makePool({
        cardId: "a2-64g",
        instanceCount: 4,
        weightPrecision: "w8a8_dynamic",
        tpSize: 4,
        dpSize: 4,
        enableEp: true,
        gpuMemoryUtilization: 0.92,
        maxModelLen: 32768,
      }),
    });
    expect(preserveHealthyFix.solved).toBe(true);
    expect(preserveHealthyFix.decode.weightPrecision).toBe("w8a8_dynamic");
    expect(preserveHealthyFix.decode.tpSize).toBe(4);
    expect(preserveHealthyFix.decode.dpSize).toBe(4);
    expect(preserveHealthyFix.prefill.weightPrecision).toBe("w8a8_dynamic");
    expect(preserveHealthyFix.summary).not.toContain("w4a8");
    expect(preserveHealthyFix.summary).not.toContain("block=128");

    // P2 #3: A3 unaligned numRedundantExperts (7 and 8 under TP8 DP2 EP=16) auto-aligns cleanly
    for (const badRedundant of [7, 8]) {
      const eplbPdFix = solveMinimalViablePdPlan({
        model: ds,
        connector: "MooncakeConnectorV1",
        prefill: makePool({
          cardId: "a3-die64g",
          instanceCount: 2,
          weightPrecision: "w8a8_dynamic",
          tpSize: 8,
          dpSize: 2,
          enableEp: true,
          enableEplb: true,
          numRedundantExperts: badRedundant,
          gpuMemoryUtilization: 0.9,
          maxModelLen: 32768,
        }),
        decode: makePool({
          cardId: "a2-64g",
          instanceCount: 4,
          weightPrecision: "w8a8_dynamic",
          tpSize: 4,
          dpSize: 4,
          enableEp: true,
          gpuMemoryUtilization: 0.92,
          maxModelLen: 32768,
        }),
      });
      expect(eplbPdFix.solved).toBe(true);
      expect(eplbPdFix.report.prefillPlan.fourQuestions.q1Fit.verdict).not.toBe("blocked");
      expect(eplbPdFix.report.crossPoolChecks.verdict).not.toBe("blocked");
      const alignedRed = eplbPdFix.report.prefillPlan.inputSummary.numRedundantExperts ?? 0;
      const epWorld = eplbPdFix.report.prefillPlan.inputSummary.epWorldSize;
      expect((256 + alignedRed) % epWorld).toBe(0);
    }
  });

  it("PD 双池透传 quantPrecisionMap 与 D 池独立草稿模型（draftModelSpec）并保持权重解剖守恒", () => {
    const qwen32 = resolveModelFromPreset("qwen3-32b");
    const descEntries: Record<string, string> = { model_quant_type: "W8A8_DYNAMIC" };
    for (const proj of [
      "self_attn.q_proj",
      "self_attn.k_proj",
      "self_attn.v_proj",
      "self_attn.o_proj",
      "mlp.gate_proj",
      "mlp.up_proj",
      "mlp.down_proj",
    ]) {
      descEntries[`model.layers.0.${proj}.weight`] = "FLOAT";
    }
    const qHint = parseQuantModelDescription(JSON.stringify(descEntries))!;
    const draftSpec = getPresetSpec("qwen3-0.6b");

    const basePd = evaluatePdDeployPlan({
      model: qwen32,
      connector: "MooncakeConnectorV1",
      prefill: makePool({ tpSize: 4, enableEp: false }),
      decode: makePool({
        tpSize: 2,
        enableEp: false,
        speculativeConfig: { method: "draft_model", model: "Qwen/Qwen3-0.6B", num_speculative_tokens: 3 },
      }),
    });
    expect(basePd.prefillPlan.weightBoundaryMetadata.standaloneDraftOmitted).toBeUndefined();
    expect(basePd.decodePlan.weightBoundaryMetadata.standaloneDraftOmitted?.method).toBe("draft_model");
    expect(basePd.decodePlan.weightAnatomy.specDraftBytes).toBe(0);

    const upgradedPd = evaluatePdDeployPlan({
      model: { ...qwen32, quantHint: qHint, quantPrecisionMap: qHint.precisionMap },
      connector: "MooncakeConnectorV1",
      prefill: makePool({ tpSize: 4, enableEp: false }),
      decode: makePool({
        tpSize: 2,
        enableEp: false,
        speculativeConfig: { method: "draft_model", model: "Qwen/Qwen3-0.6B", num_speculative_tokens: 3 },
      }),
      draftModelSpec: draftSpec,
      draftWeightPrecision: "bf16",
    });

    // Both P & D pick up quantPrecisionMap from model
    expect(upgradedPd.prefillPlan.weightAnatomy.mixedPrecisionDetail?.applied).toBe(true);
    expect(upgradedPd.decodePlan.weightAnatomy.mixedPrecisionDetail?.applied).toBe(true);
    expect(upgradedPd.prefillPlan.stages[2].pointEstimateBytes).toBeGreaterThan(
      basePd.prefillPlan.stages[2].pointEstimateBytes,
    );
    // D pool accounts standalone draft weights and clears omitted notice; P pool has zero draft bytes
    expect(upgradedPd.prefillPlan.weightAnatomy.specDraftBytes).toBe(0);
    expect(upgradedPd.decodePlan.weightAnatomy.specDraftBytes).toBeGreaterThan(0);
    expect(upgradedPd.decodePlan.weightAnatomy.specDraftDetail?.mode).toBe("standalone_draft");
    expect(upgradedPd.decodePlan.weightBoundaryMetadata.standaloneDraftOmitted).toBeUndefined();

    // P2 #4a regression: symmetric PD scripts with speculativeConfig on BOTH Prefill and Decode
    const symmetricSpec = { method: "draft_model", model: "Qwen/Qwen3-0.6B", num_speculative_tokens: 3 };
    const symmetricPd = evaluatePdDeployPlan({
      model: qwen32,
      connector: "MooncakeConnectorV1",
      prefill: makePool({ tpSize: 4, enableEp: false, speculativeConfig: symmetricSpec }),
      decode: makePool({ tpSize: 2, enableEp: false, speculativeConfig: symmetricSpec }),
      draftModelSpec: draftSpec,
      draftWeightPrecision: "bf16",
    });
    expect(symmetricPd.prefillPlan.weightAnatomy.specDraftBytes).toBeGreaterThan(0);
    expect(symmetricPd.decodePlan.weightAnatomy.specDraftBytes).toBeGreaterThan(0);
    expect(symmetricPd.prefillPlan.weightBoundaryMetadata.standaloneDraftOmitted).toBeUndefined();
    expect(symmetricPd.decodePlan.weightBoundaryMetadata.standaloneDraftOmitted).toBeUndefined();
  });
});
