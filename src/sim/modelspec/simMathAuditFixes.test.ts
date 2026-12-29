import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveCedOrV4LatentSummary } from "../../app/tools/FormulaRulerStage";
import { getCatalogModel } from "./catalog";
import { evaluateDeployPlan } from "./deployCalculator";
import { qsaLayout } from "./hybridCache";
import { blocksAtLength, residentCapacity } from "./kvAdmission";
import { buildLayerExecution } from "./layerExecution";
import {
  parseQuantModelDescription,
  resolveModelFromHfConfigJsonFast,
  resolveModelFromPreset,
} from "./modelResolution";
import {
  buildPdServeCliCommands,
  evaluatePdDeployPlan,
  solveMinimalViablePdPlan,
} from "./pdDeployCalculator";
import { globalKvLayout, logicalPayload, pullBoundary } from "./pdPayload";
import { importSingleDeployScript } from "./scriptImporter";
import { parseAscendStartupLog, reconcileStartupLog } from "./startupLogParser";
import type { QuantPrecisionMap, QuantPrecisionToken } from "./types";

function buildUniformLinearQuantMap(numLayers: number, token: QuantPrecisionToken): QuantPrecisionMap {
  const raw: Record<string, string> = { model_quant_type: token, group_size: "32" };
  for (let i = 0; i < numLayers; i += 1) {
    for (const sub of [
      "self_attn.q_proj",
      "self_attn.k_proj",
      "self_attn.v_proj",
      "self_attn.o_proj",
      "mlp.gate_proj",
      "mlp.up_proj",
      "mlp.down_proj",
    ]) {
      raw[`model.layers.${i}.${sub}.weight`] = token;
    }
  }
  return parseQuantModelDescription(JSON.stringify(raw))!.precisionMap!;
}

describe("War-Zone 2/4/6 Modelspec & Deploy Math Audit Regressions", () => {
  it("WZ2 P1-01: per-tensor quantPrecisionMap (MXFP4/MXFP8/HiF8) gates non-A5 hardware and unlocks 1,730 TFLOPS on 950PR", () => {
    const qwen8b = getCatalogModel("qwen3-8b")!.spec;
    const mxfp4Map = buildUniformLinearQuantMap(qwen8b.numLayers, "W4A4_MXFP4");

    for (const nonA5Card of ["a2-64g", "a3-die64g", "310p-24g"] as const) {
      const plan = evaluateDeployPlan({
        model: qwen8b,
        cardId: nonA5Card,
        tpSize: 1,
        weightNzMode: 0,
        weightPrecision: "bf16",
        quantPrecisionMap: mxfp4Map,
      });
      expect(plan.fourQuestions.q1Fit.verdict).toBe("blocked");
      expect(plan.fourQuestions.q1Fit.blockers.map((b) => b.id)).toContain("calc-native-float-requires-a5");
    }

    const prPlan = evaluateDeployPlan({
      model: qwen8b,
      cardId: "950pr-128g",
      tpSize: 1,
      weightNzMode: 0,
      weightPrecision: "bf16",
      prefillTokens: 512,
      quantPrecisionMap: mxfp4Map,
    });
    expect(prPlan.fourQuestions.q1Fit.blockers).toEqual([]);
    expect(prPlan.stages[2].pointEstimateBytes).toBe(6_179_874_816);
    expect(prPlan.weightAnatomy.quantScaleBytes).toBe(217_055_232);
    expect(prPlan.roofline.peakComputeTflops).toBe(1730);
    expect(prPlan.roofline.prefillPeakComputeTflops).toBe(1730);
    expect(prPlan.roofline.prefillIntensityFlopsPerByte).toBeCloseTo(1129.93, 2);

    const hif8Plan = evaluateDeployPlan({
      model: qwen8b,
      cardId: "950pr-128g",
      tpSize: 1,
      weightNzMode: 0,
      weightPrecision: "bf16",
      quantPrecisionMap: buildUniformLinearQuantMap(qwen8b.numLayers, "W8A8_HIF8"),
    });
    expect(hif8Plan.roofline.peakComputeTflops).toBe(919);

    // Asymmetric P/D: nominal BF16 + MXFP4 quantPrecisionMap fits 950PR Prefill but blocks A3 Decode
    const resolved8b = resolveModelFromPreset("qwen3-8b")!;
    const pd = evaluatePdDeployPlan({
      model: resolved8b,
      connector: "MooncakeConnectorV1",
      quantPrecisionMap: mxfp4Map,
      prefill: {
        cardId: "950pr-128g",
        weightPrecision: "bf16",
        kvCacheDtype: "auto",
        tpSize: 1,
        ppSize: 1,
        dpSize: 1,
        pcpSize: 1,
        dcpSize: 1,
        instanceCount: 1,
        enableEp: false,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 8192,
        maxNumBatchedTokens: 2048,
        maxNumSeqs: 64,
        cudagraphMode: "PIECEWISE",
      },
      decode: {
        cardId: "a3-die64g",
        weightPrecision: "bf16",
        kvCacheDtype: "auto",
        tpSize: 1,
        ppSize: 1,
        dpSize: 1,
        pcpSize: 1,
        dcpSize: 1,
        instanceCount: 1,
        enableEp: false,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 8192,
        maxNumBatchedTokens: 2048,
        maxNumSeqs: 64,
        cudagraphMode: "PIECEWISE",
      },
    });
    expect(pd.prefillPlan.fourQuestions.q1Fit.verdict).not.toBe("blocked");
    expect(pd.prefillPlan.roofline.peakComputeTflops).toBe(1730);
    expect(pd.decodePlan.fourQuestions.q1Fit.verdict).toBe("blocked");
    expect(pd.decodePlan.fourQuestions.q1Fit.blockers.map((b) => b.id)).toContain(
      "calc-native-float-requires-a5",
    );

    // Repair cleanly falls back on A3 when model.quantHint suggests mxfp4
    const hintedModel = {
      ...resolved8b,
      quantHint: { ...resolved8b.quantHint!, suggestedPrecision: "mxfp4" as const, precisionMap: mxfp4Map },
    };
    const repaired = solveMinimalViablePdPlan({
      model: hintedModel,
      connector: "MooncakeConnectorV1",
      prefill: {
        cardId: "950pr-128g",
        weightPrecision: "mxfp4",
        kvCacheDtype: "auto",
        tpSize: 1,
        ppSize: 1,
        dpSize: 1,
        pcpSize: 1,
        dcpSize: 1,
        instanceCount: 1,
        enableEp: false,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 8192,
        maxNumBatchedTokens: 2048,
        maxNumSeqs: 64,
        cudagraphMode: "PIECEWISE",
      },
      decode: {
        cardId: "a3-die64g",
        weightPrecision: "mxfp4",
        kvCacheDtype: "auto",
        tpSize: 1,
        ppSize: 1,
        dpSize: 1,
        pcpSize: 1,
        dcpSize: 1,
        instanceCount: 1,
        enableEp: false,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 8192,
        maxNumBatchedTokens: 2048,
        maxNumSeqs: 64,
        cudagraphMode: "PIECEWISE",
      },
    });
    expect(repaired.report.decodePlan.fourQuestions.q1Fit.verdict).not.toBe("blocked");
  });

  it("WZ2 P1-02 & P2-04: DeepSeek-V4.1-Flash* blocks A5<->A3 heterogeneous CED cache ABI and includes 40x128 SWA windows in pdPayload", () => {
    for (const presetId of [
      "deepseek-v4-1-flash",
      "deepseek-v4-1-flash-1017",
      "deepseek-v4-1-flash-1214",
    ] as const) {
      const model = resolveModelFromPreset(presetId)!;
      const poolBase = {
        weightPrecision: "w8a8_dynamic" as const,
        kvCacheDtype: "auto" as const,
        tpSize: 8,
        ppSize: 1,
        dpSize: 1,
        pcpSize: 1,
        dcpSize: 1,
        instanceCount: 1,
        enableEp: true,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 8192,
        maxNumBatchedTokens: 2048,
        maxNumSeqs: 64,
        cudagraphMode: "PIECEWISE" as const,
      };
      const hetero = evaluatePdDeployPlan({
        model,
        connector: "MooncakeConnectorV1",
        prefill: { ...poolBase, cardId: "950pr-128g" },
        decode: { ...poolBase, cardId: "a3-die64g" },
      });
      expect(hetero.prefillPlan.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(462_848);
      expect(hetero.decodePlan.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(540_928);
      expect(hetero.crossPoolChecks.cacheAbiAligned).toBe(false);
      expect(hetero.crossPoolChecks.verdict).toBe("blocked");
      expect(hetero.crossPoolChecks.findings.map((f) => f.id)).toContain("pd-ced-cache-abi-mismatch");

      const homoA3 = evaluatePdDeployPlan({
        model,
        connector: "MooncakeConnectorV1",
        prefill: { ...poolBase, cardId: "a3-die64g" },
        decode: { ...poolBase, cardId: "a3-die64g" },
      });
      expect(homoA3.crossPoolChecks.cacheAbiAligned).toBe(true);
      expect(homoA3.crossPoolChecks.verdict).toBe("pass");
      // 4096 prefill tokens on A3: 4 CED sources (2,885 B/tok * 4,096 = 11,816,960 B) + 40 * 128 * 1,024 B SWA (5,242,880 B)
      expect(pullBoundary(homoA3, 4097).payload.uniqueBytes).toBe(17_059_840);
    }
  });

  it("WZ2 P1-03: Hy4-flash bounds 30x512 SWA layers across pdPayload, q2Capacity & kvAdmission, and handles mxfp4 / mxfp4_mla consistently", () => {
    const hy4Flash = getCatalogModel("hy4-flash")!.spec;
    const layout = globalKvLayout(
      { spec: hy4Flash, card: { family: "A3" }, inputSummary: { kvCacheDtype: "auto" } },
      2,
    );
    expect(layout.kvBytesPerTokenGlobal).toBe(12 * 1216);
    expect(layout.windows).toEqual([{ size: 512, bytesPerToken: 30 * 1152 }]);
    expect(logicalPayload(layout, 32_768)).toBe(472.875 * 1024 * 1024);
    expect(logicalPayload(layout, 131_072)).toBe(1840.875 * 1024 * 1024);

    const plan32k = evaluateDeployPlan({
      model: hy4Flash,
      cardId: "a3-die64g",
      tpSize: 8,
      enableEp: true,
      weightPrecision: "bf16",
      maxModelLen: 32_768,
    });
    const q2 = plan32k.fourQuestions.q2Capacity;
    expect(q2.kvBytesPerBlock).toBe(12 * 1216 * 128); // 1,867,776 B
    expect(q2.blocksPerMaxSeq).toBe(367); // 256 full + 111 bounded SWA (653.86 MiB << 1,536 MiB unbounded)
    const stageLayout = q2.ppStageSlices![0]!.layout;
    // Extending sequence 32K -> 128K adds only 768 full-attention blocks; SWA blocks stay constant at 111
    expect(blocksAtLength(stageLayout, 131_072) - blocksAtLength(stageLayout, 32_768)).toBe(1024 - 256);
    expect(residentCapacity(plan32k, 32_768).point).toBeGreaterThan(25);

    // MXFP4 MLA KV (17/32 B kv_nope + 2 B BF16 k_pe = 400 B MLA slot + 64 B compressed DSA index = 464 B/tok)
    const mxfp4Plan = evaluateDeployPlan({
      model: hy4Flash,
      cardId: "950pr-128g",
      tpSize: 4,
      enableEp: true,
      weightPrecision: "mxfp4",
      kvCacheDtype: "mxfp4",
      maxModelLen: 32_768,
    });
    expect(mxfp4Plan.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(12 * 464 * 128); // 712,704 B
    const imported = importSingleDeployScript(
      "vllm serve tencent/HY4-Flash -tp 4 --enable-expert-parallel --kv-cache-dtype mxfp4_mla",
    );
    expect(imported.extractedParams.kvCacheDtype).toBe("mxfp4");
    expect(imported.parseWarnings.some((w) => w.includes("mxfp4_mla"))).toBe(false);
  });

  it("WZ2 P1-04 & P3-05 + WZ4 P1-03: q3Roofline decouples Decode KV traffic from page-padding (QSA/MSA/CED/GDN/GLM-5.4 exact 28 index scans) & qsaLayout promotes block=1152", () => {
    const qwen4 = getCatalogModel("qwen4-35b-a3b")!.spec;
    // WZ4 P1-03: composite manager block promoted 128 -> 1152 at TP=1
    const qsaK0 = qsaLayout(qwen4, qwen4.layers, { tp: 1, k: 0, block: 128, globalMtp: 0 })!;
    const qsaK1 = qsaLayout(qwen4, qwen4.layers, { tp: 1, k: 1, block: 128, globalMtp: qwen4.numMtpLayers })!;
    expect(qsaK0.effectiveBlock).toBe(1152);
    expect(qsaK0.indexBytes).toBe(73_728);
    expect(qsaK0.bytesPerBlock).toBe(24_488_896);
    expect(qsaK1.bytesPerBlock).toBe(26_951_744);

    // WZ2 P1-04: Qwen4-35B-A3B 16K -> 32K delta reflects only 10 QSA compressed index scans (10 * 64 * 16384 = 10,485,760 B)
    const q4At16k = evaluateDeployPlan({
      model: qwen4,
      cardId: "a3-die64g",
      tpSize: 8,
      enableEp: true,
      decodeBatchSize: 1,
      decodeContextLen: 16_384,
      maxModelLen: 32_768,
    });
    const q4At32k = evaluateDeployPlan({
      model: qwen4,
      cardId: "a3-die64g",
      tpSize: 8,
      enableEp: true,
      decodeBatchSize: 1,
      decodeContextLen: 32_768,
      maxModelLen: 32_768,
    });
    expect(q4At32k.roofline.decodeKvTrafficBytesPerStep - q4At16k.roofline.decodeKvTrafficBytesPerStep).toBe(
      10_485_760,
    );
    expect(q4At32k.roofline.effectiveDecodeContextLen).toBe(2048);
    const q4Tp1 = evaluateDeployPlan({
      model: qwen4,
      cardId: "a3-die64g",
      tpSize: 1,
      decodeBatchSize: 1,
      decodeContextLen: 16_384,
      maxModelLen: 32_768,
    });
    expect(q4Tp1.fourQuestions.q3Roofline.primaryBottleneck).not.toBe("kv-bandwidth-bound");

    // MiniMax-M3.1-Flash: 60 MSA layers cap main KV read at 16*128=2048; 16K->32K adds only 60 * 128 * 2 * 16384 = 251,658,240 B
    const minimax = getCatalogModel("minimax-m3.1-flash")!.spec;
    const mm16k = evaluateDeployPlan({
      model: minimax,
      cardId: "a3-die64g",
      tpSize: 8,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      decodeBatchSize: 1,
      decodeContextLen: 16_384,
      maxModelLen: 32_768,
    });
    const mm32k = evaluateDeployPlan({
      model: minimax,
      cardId: "a3-die64g",
      tpSize: 8,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      decodeBatchSize: 1,
      decodeContextLen: 32_768,
      maxModelLen: 32_768,
    });
    expect(mm32k.roofline.decodeKvTrafficBytesPerStep - mm16k.roofline.decodeKvTrafficBytesPerStep).toBe(
      251_658_240,
    );

    // DeepSeek-V4.1-Flash: 40 SWA windows (5,242,880 B) + 38 CED Top-512 reads (19,922,944 B) + 8 index scans (3,461,120 B) = 28,626,944 B
    const v41 = getCatalogModel("deepseek-v4-1-flash")!.spec;
    const v41A3 = evaluateDeployPlan({
      model: v41,
      cardId: "a3-die64g",
      tpSize: 8,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      decodeBatchSize: 1,
      decodeContextLen: 4096,
    });
    expect(v41A3.roofline.decodeKvTrafficBytesPerStep).toBe(28_626_944);
    const v41A5 = evaluateDeployPlan({
      model: v41,
      cardId: "950pr-128g",
      tpSize: 8,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      decodeBatchSize: 1,
      decodeContextLen: 4096,
    });
    expect(v41A5.roofline.decodeKvTrafficBytesPerStep).toBe(10_821_632);

    // Qwen3.5-397B-A17B PP=2: Stage 0 has 7 local GQA layers (7 * 2 * 1 * 256 * 2 = 7,168 B/tok, never GDN-padded 8,192 B/tok)
    const q35 = getCatalogModel("qwen3.5-397b-a17b")!.spec;
    const q35a = evaluateDeployPlan({
      model: q35,
      cardId: "a3-die64g",
      tpSize: 8,
      ppSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      decodeBatchSize: 1,
      decodeContextLen: 2048,
    });
    const q35b = evaluateDeployPlan({
      model: q35,
      cardId: "a3-die64g",
      tpSize: 8,
      ppSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      decodeBatchSize: 1,
      decodeContextLen: 4096,
    });
    const bottleneckGqaCount = q35b.fourQuestions.q2Capacity.ppStageSlices!.find((s) => s.isBottleneck)!;
    const stageGqa = q35.layers.filter(
      (l) =>
        l.index >= bottleneckGqaCount.layerStart &&
        l.index <= bottleneckGqaCount.layerEnd &&
        l.attention.kind !== "linear_kda",
    ).length;
    expect(q35b.roofline.decodeKvTrafficBytesPerStep - q35a.roofline.decodeKvTrafficBytesPerStep).toBe(
      stageGqa * 1024 * 2048,
    );

    // WZ2 P3-05: GLM-5.4 exact 106 MLA Top-2048 reads + (21 + 7 = 28) DSA index reads = 279,445,504 B
    const glm54 = getCatalogModel("glm-5.4")!.spec;
    const glmPlan = evaluateDeployPlan({
      model: glm54,
      cardId: "950dt-128g",
      tpSize: 8,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      decodeBatchSize: 1,
      decodeContextLen: 4096,
    });
    expect(glmPlan.roofline.decodeKvTrafficBytesPerStep).toBe(279_445_504);
  });

  it("WZ2 P2-01 + WZ6 P1-05, P2-10, P2-11: visionEncoderLedger uses globalKvLayout, mxfp8 KV blocks PCP/DCP & non-V1 PD, and CLI emits --limit-mm-per-prompt & PIECEWISE", () => {
    // WZ2 P2-01: multimodal EPD equivalentLlmKvBytesPerImage
    const v41A5 = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "950pr-128g",
      tpSize: 8,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
    });
    const v41Tokens = v41A5.visionEncoderLedger!.visualTokensPerImage;
    expect(v41A5.visionEncoderLedger!.equivalentLlmKvBytesPerImage).toBe(
      Math.round(970 * v41Tokens + 40 * Math.min(v41Tokens, 128) * 544),
    );
    const hy4 = evaluateDeployPlan({ model: "hy4-flash", cardId: "a3-die64g", tpSize: 4, enableEp: true });
    const hyTokens = hy4.visionEncoderLedger!.visualTokensPerImage;
    expect(hy4.visionEncoderLedger!.equivalentLlmKvBytesPerImage).toBe(
      12 * 1216 * hyTokens + 30 * 1152 * Math.min(hyTokens, 512),
    );
    const q4 = evaluateDeployPlan({ model: "qwen4-35b-a3b", cardId: "a3-die64g", tpSize: 4, enableEp: true });
    expect(q4.visionEncoderLedger!.equivalentLlmKvBytesPerImage).toBe(
      21_120 * q4.visionEncoderLedger!.visualTokensPerImage,
    );
    const mm = evaluateDeployPlan({
      model: "minimax-m3.1-flash",
      cardId: "a3-die64g",
      tpSize: 8,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
    });
    expect(mm.visionEncoderLedger!.equivalentLlmKvBytesPerImage).toBe(
      138_240 * mm.visionEncoderLedger!.visualTokensPerImage,
    );

    // WZ6 P1-05: mxfp8 KV + PCP/DCP > 1 & non-MooncakeConnectorV1 PD blocked
    for (const cp of [
      { pcpSize: 2, dcpSize: 1 },
      { pcpSize: 1, dcpSize: 2 },
    ]) {
      const blocked = evaluateDeployPlan({
        model: "qwen3-8b",
        cardId: "950pr-128g",
        weightPrecision: "w8a8_dynamic",
        kvCacheDtype: "mxfp8",
        blockSize: 512,
        tpSize: 2,
        ...cp,
      });
      expect(blocked.fourQuestions.q1Fit.verdict).toBe("blocked");
      expect(blocked.fourQuestions.q1Fit.blockers.map((b) => b.id)).toContain(
        "calc-mxfp8-kv-pcp-dcp-unsupported",
      );
    }
    const pdMxfp8Lw = evaluatePdDeployPlan({
      model: resolveModelFromPreset("qwen3-8b")!,
      connector: "MooncakeLayerwiseConnector",
      prefill: {
        cardId: "950pr-128g",
        weightPrecision: "w8a8_dynamic",
        kvCacheDtype: "mxfp8",
        blockSize: 512,
        userSpecifiedBlockSize: true,
        tpSize: 1,
        ppSize: 1,
        dpSize: 1,
        pcpSize: 1,
        dcpSize: 1,
        instanceCount: 1,
        enableEp: false,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 8192,
        maxNumBatchedTokens: 2048,
        maxNumSeqs: 64,
        cudagraphMode: "PIECEWISE",
      },
      decode: {
        cardId: "950pr-128g",
        weightPrecision: "w8a8_dynamic",
        kvCacheDtype: "mxfp8",
        blockSize: 512,
        userSpecifiedBlockSize: true,
        tpSize: 1,
        ppSize: 1,
        dpSize: 1,
        pcpSize: 1,
        dcpSize: 1,
        instanceCount: 1,
        enableEp: false,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 8192,
        maxNumBatchedTokens: 2048,
        maxNumSeqs: 64,
        cudagraphMode: "PIECEWISE",
      },
    });
    expect(pdMxfp8Lw.crossPoolChecks.verdict).toBe("blocked");
    expect(pdMxfp8Lw.crossPoolChecks.findings.map((f) => f.id)).toContain(
      "pd-mxfp8-kv-connector-unsupported",
    );

    // WZ6 P2-10 & P2-11: --limit-mm-per-prompt & explicit PIECEWISE --compilation-config
    const vlModel = resolveModelFromPreset("qwen3-vl-8b-instruct")!;
    const vlPool = {
      cardId: "a2-64g" as const,
      weightPrecision: "bf16" as const,
      kvCacheDtype: "auto" as const,
      tpSize: 1,
      ppSize: 1,
      dpSize: 1,
      pcpSize: 1,
      dcpSize: 1,
      instanceCount: 1,
      enableEp: false,
      gpuMemoryUtilization: 0.9,
      maxModelLen: 8192,
      maxNumBatchedTokens: 2048,
      maxNumSeqs: 64,
      cudagraphMode: "PIECEWISE" as const,
    };
    const vlOff = evaluatePdDeployPlan({
      model: vlModel,
      connector: "MooncakeConnectorV1",
      prefill: vlPool,
      decode: vlPool,
    });
    const cmdsOff = buildPdServeCliCommands(vlOff);
    expect(cmdsOff.prefillCommand).toContain(`--limit-mm-per-prompt '{"image":0,"video":0}'`);
    expect(cmdsOff.decodeCommand).toContain(`--limit-mm-per-prompt '{"image":0,"video":0}'`);
    expect(cmdsOff.prefillCommand).toContain(`--compilation-config '{"cudagraph_mode":"PIECEWISE"}'`);
    expect(cmdsOff.decodeCommand).toContain(`--compilation-config '{"cudagraph_mode":"PIECEWISE"}'`);
    expect(vlOff.prefillPlan.fourQuestions.q4Recommendation.cliHint).toContain(
      `--compilation-config '{"cudagraph_mode":"PIECEWISE"}'`,
    );

    const vlOn = evaluatePdDeployPlan({
      model: vlModel,
      connector: "MooncakeConnectorV1",
      includeVisionEncoder: true,
      prefill: vlPool,
      decode: vlPool,
    });
    const cmdsOn = buildPdServeCliCommands(vlOn);
    expect(cmdsOn.prefillCommand).not.toContain("--limit-mm-per-prompt");
    expect(cmdsOn.decodeCommand).not.toContain("--limit-mm-per-prompt");
  });

  it("GPT-6.3 Review #1, #2, #7, #8, #14: V4 A5<->A3 cache ABI gate, 1-tensor MXFP4 plurality guard, Hy4-flash PP4 global SWA projection, unified PP Q4 admission & V4 logical ratio", () => {
    const v4RawText = readFileSync("src/sim/modelspec/__fixtures__/deepseek-v4-flash.json", "utf8");
    const v4Res = resolveModelFromHfConfigJsonFast(v4RawText);
    if (!v4Res.ok) throw new Error(v4Res.error);
    const v4Resolved = v4Res.resolved;
    const v4Pool = {
      cardId: "950pr-128g" as const,
      weightPrecision: "w4a8" as const,
      kvCacheDtype: "auto" as const,
      tpSize: 8,
      ppSize: 1,
      dpSize: 1,
      pcpSize: 1,
      dcpSize: 1,
      instanceCount: 1,
      enableEp: true,
      gpuMemoryUtilization: 0.9,
      maxModelLen: 8192,
      maxNumBatchedTokens: 2048,
      maxNumSeqs: 64,
      cudagraphMode: "PIECEWISE" as const,
    };
    const v4Pd = evaluatePdDeployPlan({
      model: v4Resolved,
      connector: "MooncakeConnectorV1",
      prefill: v4Pool,
      decode: { ...v4Pool, cardId: "a3-die64g" },
    });
    expect(v4Pd.crossPoolChecks.cacheAbiAligned).toBe(false);
    expect(v4Pd.crossPoolChecks.verdict).toBe("blocked");
    expect(v4Pd.crossPoolChecks.findings.map((f) => f.id)).toContain("pd-ced-cache-abi-mismatch");
    const v4Latent = resolveCedOrV4LatentSummary(v4Pd.decodePlan)!;
    expect(v4Latent.currentWholeBytes).toBeCloseTo(6218.5, 1);

    const qwen8b = getCatalogModel("qwen3-8b")!.spec;
    const rawDesc: Record<string, string> = {};
    for (let i = 0; i < qwen8b.numLayers; i += 1) {
      for (const s of [
        "self_attn.q_proj",
        "self_attn.k_proj",
        "self_attn.v_proj",
        "self_attn.o_proj",
        "mlp.up_proj",
        "mlp.down_proj",
        "mlp.gate_proj",
      ]) {
        rawDesc[`model.layers.${i}.${s}.weight`] = "BF16";
      }
    }
    rawDesc["model.layers.35.self_attn.k_proj.weight"] = "W4A4_MXFP4";
    const oneMxfp4Map = parseQuantModelDescription(JSON.stringify(rawDesc))!.precisionMap!;
    const prMixed = evaluateDeployPlan({
      model: qwen8b,
      cardId: "950pr-128g",
      tpSize: 1,
      weightNzMode: 0,
      weightPrecision: "bf16",
      prefillTokens: 512,
      quantPrecisionMap: oneMxfp4Map,
    });
    expect(prMixed.roofline.peakComputeTflops).toBe(432);
    const a3Mixed = evaluateDeployPlan({
      model: qwen8b,
      cardId: "a3-die64g",
      tpSize: 1,
      weightNzMode: 0,
      weightPrecision: "bf16",
      quantPrecisionMap: oneMxfp4Map,
    });
    expect(a3Mixed.fourQuestions.q1Fit.blockers.map((b) => b.id)).toContain("calc-native-float-requires-a5");

    const hy4Pp4 = evaluateDeployPlan({
      model: "hy4-flash",
      cardId: "a3-die64g",
      tpSize: 4,
      ppSize: 4,
      enableEp: true,
      maxModelLen: 32_768,
      maxNumBatchedTokens: 2048,
    });
    expect(hy4Pp4.fourQuestions.q2Capacity.blocksPerMaxSeq).toBe(511);

    const v41Long = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "950pr-128g",
      enforceEager: true,
      gpuMemoryUtilization: 0.9,
      maxModelLen: 1_048_576,
      maxNumBatchedTokens: 17_408,
      maxNumSeqs: 64,
    });
    const q4Rec = v41Long.fourQuestions.q4Recommendation;
    if (q4Rec.feasible && q4Rec.recommendedTp && q4Rec.recommendedPp) {
      const recheck = evaluateDeployPlan({
        model: "deepseek-v4-1-flash",
        cardId: "950pr-128g",
        enforceEager: true,
        weightPrecision: q4Rec.recommendedPrecision,
        tpSize: q4Rec.recommendedTp,
        ppSize: q4Rec.recommendedPp,
        dpSize: q4Rec.recommendedDp ?? 1,
        pcpSize: q4Rec.recommendedPcp ?? 1,
        dcpSize: q4Rec.recommendedDcp ?? 1,
        enableEp: q4Rec.recommendedEnableEp,
        gpuMemoryUtilization: q4Rec.recommendedGpuMemoryUtilization,
        maxModelLen: 1_048_576,
        maxNumBatchedTokens: 17_408,
        maxNumSeqs: 64,
        skipRecommendation: true,
      });
      expect(recheck.fourQuestions.q2Capacity.oomStatus).toBe("fits");
    }
  });

  it("GPT-6.3 Review #6, #9, #10, #11, #12, #13: DCP spanning TPxPCP, V4/V4.1 compressed FLOPs & 130B index, unified PP startup tokens, metadata-only bucket & GLM-5.4 headroom parity", () => {
    const glm = getCatalogModel("glm-5.4")!.spec;
    const glmDcp4 = buildLayerExecution(glm, 0, {
      phase: "decode",
      prefillTokens: 4096,
      decodeBatch: 1,
      contextLen: 4095,
      sharded: true,
      tp: 2,
      pcp: 2,
      dcp: 4,
      ep: 4,
      weightBytes: 2,
      kvBytes: 2,
    });
    expect(glmDcp4.kvAfterBytesPerRank).toBe(2_228_224);
    expect(glmDcp4.steps.find((s) => s.kind === "attention")!.kvTrafficBytes).toBe(589_824);

    const v41 = getCatalogModel("deepseek-v4-1-flash")!.spec;
    const l2 = buildLayerExecution(v41, 2, {
      phase: "decode",
      prefillTokens: 4096,
      decodeBatch: 1,
      contextLen: 4095,
      sharded: true,
      tp: 4,
      ep: 4,
      weightBytes: 2,
      kvBytes: 2,
    });
    const l20 = buildLayerExecution(v41, 20, {
      phase: "decode",
      prefillTokens: 4096,
      decodeBatch: 1,
      contextLen: 4095,
      sharded: true,
      tp: 4,
      ep: 4,
      weightBytes: 2,
      kvBytes: 2,
    });
    expect(l2.steps.find((s) => s.kind === "attention")!.flops).toBe(20_971_520);
    expect(l20.steps.find((s) => s.kind === "attention")!.flops).toBe(20_971_520);

    const v4SpecRes = resolveModelFromHfConfigJsonFast(
      readFileSync("src/sim/modelspec/__fixtures__/deepseek-v4-flash.json", "utf8"),
    );
    if (!v4SpecRes.ok) throw new Error(v4SpecRes.error);
    const v4Spec = v4SpecRes.resolved.spec;
    const v4L2 = buildLayerExecution(v4Spec, 2, {
      phase: "decode",
      prefillTokens: 4096,
      decodeBatch: 1,
      contextLen: 131_071,
      sharded: true,
      tp: 4,
      ep: 4,
      weightBytes: 2,
      kvBytes: 2,
    });
    const v4L3 = buildLayerExecution(v4Spec, 3, {
      phase: "decode",
      prefillTokens: 4096,
      decodeBatch: 1,
      contextLen: 131_071,
      sharded: true,
      tp: 4,
      ep: 4,
      weightBytes: 2,
      kvBytes: 2,
    });
    expect(v4L2.steps.find((s) => s.kind === "index")!.kvTrafficBytes).toBe(4_259_840);
    expect(v4L3.steps.find((s) => s.kind === "attention")!.kvTrafficBytes).toBe(1_179_648);

    const v41Pp4 = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "950pr-128g",
      weightPrecision: "bf16",
      enforceEager: true,
      tpSize: 4,
      ppSize: 4,
      enableEp: true,
      gpuMemoryUtilization: 0.9,
      maxModelLen: 32_768,
      maxNumBatchedTokens: 2048,
      maxNumSeqs: 64,
      skipRecommendation: true,
    });
    const recPp4 = reconcileStartupLog(v41Pp4, parseAscendStartupLog("GPU KV cache size: 4833599 tokens"));
    expect(recPp4.byKey.kvTokens.predictedPoint).toBe(4_833_599);
    expect(recPp4.byKey.kvTokens.status).toBe("within-interval");

    const parsedMixed = parseAscendStartupLog(
      [
        "Model loading took 15.0 GiB memory and 4.2 seconds",
        "Available KV cache memory: 36.50 GiB",
        "GPU KV cache size: 128,000 tokens",
        "(EngineCore_DP0 pid=3481) kv_cache_dtype=auto",
      ].join("\n"),
    );
    expect(parsedMixed.weightsGiB).toBe(15);
    expect(parsedMixed.availableKvGiB).toBe(36.5);
    expect(parsedMixed.kvCacheTokens).toBe(128_000);

    const glmGraphPlan = evaluateDeployPlan({
      model: "glm-5.4",
      cardId: "950dt-128g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      enableEp: true,
      maxModelLen: 32_768,
      maxNumBatchedTokens: 16_384,
      cudagraphMode: "PIECEWISE",
      cudagraphCaptureCount: 16,
      gpuMemoryUtilization: 0.96,
      skipRecommendation: true,
    });
    const glmEmptyRec = reconcileStartupLog(glmGraphPlan, parseAscendStartupLog(""));
    expect(glmEmptyRec.byKey.aclGraph.predictedHigh).toBeCloseTo(
      glmGraphPlan.aclGraphRangeBytes[1] / 2 ** 30,
      2,
    );
  });
});
