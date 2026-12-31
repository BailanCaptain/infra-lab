import { describe, expect, it } from "vitest";
import { getCatalogModel } from "./catalog";
import { computeSupernodeEnvelope, evaluateDeployPlan, GIB, SUPERNODE_CARDS } from "./deployCalculator";
import { getAscendCalcCard, normalizeAscendCalcCardAlias } from "./deployCards";
import { residentCapacity } from "./kvAdmission";
import { kvDtypeBytes, weightPrecisionBytes } from "./layerExecution";
import { parseQuantModelDescription } from "./modelResolution";
import { globalKvLayout } from "./pdPayload";
import { getWeightPrecisionSpec, inferWeightPrecisionFromPath, MICROBLOCK_GROUP_SIZE } from "./precisions";
import { importSingleDeployScript } from "./scriptImporter";
import { ascendSupport } from "./support";

const cardId = "950pr-128g";
const base = {
  cardId,
  model: "qwen3-8b",
  blockSize: 512,
  maxModelLen: 32768,
  maxNumSeqs: 128,
  decodeBatchSize: 4,
  decodeContextLen: 4096,
} as const;
describe("Ascend 950 PR / DT", () => {
  it("separates Table 3-1 profiles and decimal capacities", () => {
    const pr = getAscendCalcCard(cardId);
    expect(pr).toMatchObject({
      family: "A5",
      supportMatrixHardwareKey: "950PR",
      provenance: "analytical",
      hbmGiB: 119.21,
      nominalHbmGiB: 119.21,
      typicalVisibleHbmGiB: 114,
      physicalCardHbmGiB: 119.21,
      hbmBandwidthGBs: 1600,
      peakBf16Tflops: 432,
      peakFp16Tflops: 432,
      peakFp8Tflops: 919,
      peakInt8Tops: 919,
      peakMxfp4Tflops: 1730,
      interconnectTier: "ub-mesh",
      intraNodeLinkGBs: 800,
      maxRanksPerNode: 8,
      diesPerPhysicalCard: 1,
      supportsNativeFp8: true,
      supportsBf16: true,
      supportsNpugraphEx: true,
    });
    expect(pr.hbmGiB).toBeCloseTo(128e9 / GIB, 2);
    expect(pr.specNote).toContain("128 GB decimal / 119.21 GiB binary");
    for (const alias of [cardId, "950pr", "ascend-950pr", "950pr-128gb"])
      expect(normalizeAscendCalcCardAlias(alias)).toBe(cardId);
    expect(getAscendCalcCard("950dt-128g")).toMatchObject({
      supportMatrixHardwareKey: "950DT",
      provenance: "analytical",
      hbmBandwidthGBs: 4000,
      peakMxfp4Tflops: 1946,
    });
  });
  it.each(["v0.34.0", "main"] as const)("never borrows DT support in %s", (version) => {
    const model = getCatalogModel("glm-5-3-flash")!;
    const pool = {
      cardId,
      instanceCount: 1,
      weightPrecision: "mxfp8",
      kvCacheDtype: "auto",
      tpSize: 4,
      ppSize: 1,
      dpSize: 1,
      pcpSize: 1,
      dcpSize: 1,
      enableEp: true,
      gpuMemoryUtilization: 0.9,
      maxModelLen: 16384,
      maxNumBatchedTokens: 8192,
      maxNumSeqs: 64,
      cudagraphMode: "PIECEWISE",
    } as const;
    expect(ascendSupport(model, version, { ...pool, cardId: "950dt-128g" }, false).state).toBe("yes");
    expect(ascendSupport(model, version, pool, false)).toMatchObject({
      hardware: "950PR",
      state: "unverified",
      weightMark: "unverified",
      weights: undefined,
      guide: undefined,
      matching: [],
    });
  });
  it("preserves explicit 950PR SKU in script importer instead of defaulting to 950DT", () => {
    for (const cmd of [
      "vllm serve /950PR/GLM-5.3-Flash",
      "vllm serve /950PR/GLM-5.3-Flash --kv-cache-dtype hif8",
    ]) {
      const imported = importSingleDeployScript(cmd);
      expect(imported.extractedParams.suggestedCardId).toBe("950pr-128g");
    }
    expect(importSingleDeployScript("vllm serve /950DT/GLM-5.3-Flash").extractedParams.suggestedCardId).toBe(
      "950dt-128g",
    );
  });
});

describe("native weight and KV accounting", () => {
  // 36 layers of Q/K/V/O and gate/up/down. Norms, embedding and output head stay FP16/BF16.
  const linear = 36 * 4096 * (2 * 4096 + 2 * 1024 + 3 * 12288);
  const bf16 = evaluateDeployPlan({ ...base, weightPrecision: "bf16" });
  it.each([
    ["hif8", 1, 0],
    ["mxfp8", 1.03125, 1 / 32],
    ["mxfp4", 0.53125, 1 / 32],
  ] as const)("%s counts payload and shared scales once", (dtype, bytes, scale) => {
    expect(MICROBLOCK_GROUP_SIZE).toBe(32);
    expect(getWeightPrecisionSpec(dtype)).toMatchObject({
      bytesPerParam: bytes,
      weightBits: dtype === "mxfp4" ? 4 : 8,
      activationBits: 8,
      allowedFamilies: ["A5"],
    });
    expect(weightPrecisionBytes(dtype)).toBe(bytes);
    expect(kvDtypeBytes(dtype)).toBe(bytes);
    const plan = evaluateDeployPlan({ ...base, weightPrecision: dtype, kvCacheDtype: dtype });
    const q = plan.fourQuestions.q2Capacity;
    const saved = linear * (2 - bytes);
    expect(plan.weightAnatomy.quantScaleBytes).toBe(linear * scale);
    expect(plan.stages[2].pointEstimateBytes).toBe(16_381_470_720 - saved);
    expect(plan.roofline.decodeWeightTrafficBytesPerStep).toBe(
      bf16.roofline.decodeWeightTrafficBytesPerStep - saved,
    );
    expect(plan.roofline.peakComputeTflops).toBe(dtype === "mxfp4" ? 1730 : 919);
    const token = 36 * 2 * 8 * 128 * bytes;
    expect(q.kvBytesPerTokenPerRank).toBe(token);
    expect(q.kvBytesPerBlock).toBe(token * 512);
    expect(q.ppStageSlices?.[0]?.kvBytesPerBlock).toBe(token * 512);
    expect(residentCapacity(plan, 32768).point).toBe(
      Math.floor((Math.floor(q.kvPoolPointBytes / (token * 512)) - 1) / 64),
    );
    expect(plan.roofline.decodeKvTrafficBytesPerStep).toBe(token * 4096 * 4);
    expect(plan.roofline.decodeKvAttnIntensityFlopsPerByte).toBe(8 / bytes);
    expect(
      evaluateDeployPlan({ ...base, cardId: "a3-die64g", weightPrecision: dtype }).fourQuestions.q1Fit
        .verdict,
    ).not.toBe("pass");
  });
  it.each([
    ["hif8", 512],
    ["mxfp4", 272],
  ] as const)("prices MLA latent %s separately from floating RoPE", (kvCacheDtype, latent) => {
    const plan = evaluateDeployPlan({ model: "deepseek-v3-mla", cardId, kvCacheDtype, tpSize: 8 });
    expect(plan.fourQuestions.q2Capacity.kvBytesPerTokenPerRank).toBe(61 * (latent + 128));
  });
  it("keeps sparse INT8 scales out of HiF8 residency and P/D traffic", () => {
    const model = getCatalogModel("glm-5.4")!.spec;
    const calc = (kvCacheDtype: "int8" | "hif8") =>
      evaluateDeployPlan({
        model,
        cardId,
        tpSize: 16,
        enableEp: true,
        weightPrecision: "w8a8_dynamic",
        kvCacheDtype,
      });
    const hi = calc("hif8");
    const c8 = calc("int8");
    const a = model.layers[0]!.attention;
    const latent = a.kvLoraRank! + 2 * a.qkRopeHeadDim!;
    expect(hi.wave4Arch.mla!.latentBytesPerTokenPerLayer).toBe(latent);
    expect(c8.wave4Arch.mla!.latentBytesPerTokenPerLayer).toBe(latent + 4 * Math.ceil(a.kvLoraRank! / 128));
    expect(globalKvLayout(hi, 1).kvBytesPerTokenGlobal).toBe(
      hi.fourQuestions.q2Capacity.kvBytesPerTokenPerRank,
    );
  });
  it("distinguishes canonical mxfp8 from fp8_block inference and preserves non-MX widths", () => {
    expect(inferWeightPrecisionFromPath("checkpoint-fp8")).toBe("fp8_block");
    expect(inferWeightPrecisionFromPath("checkpoint-mxfp8")).toBe("mxfp8");
    expect(inferWeightPrecisionFromPath("checkpoint-mxfp4")).toBe("mxfp4");
    expect(inferWeightPrecisionFromPath("checkpoint-hif8")).toBe("hif8");
    expect(kvDtypeBytes("auto")).toBe(2);
    expect(kvDtypeBytes("int8")).toBe(1);
    expect(kvDtypeBytes("mxfp8", true)).toBe(2);
    expect(kvDtypeBytes("mxfp4_mla", true)).toBe(17 / 32);
  });
  it.each([
    ["W4A4_MXFP4", "mxfp4", 524_288, 17 / 32],
    ["W4A8_MXFP", "mxfp4", 524_288, 17 / 32],
    ["W8A8_MXFP8", "mxfp8", 524_288, 33 / 32],
    ["W8A8_HIF8", "hif8", 0, 1],
  ] as const)(
    "normalizes ModelSlim %s across description parsing, weight scales, and layer execution",
    (token, expectedPrecision, expectedScaleBytes, expectedElemBytes) => {
      const quantDesc = parseQuantModelDescription(
        JSON.stringify({
          "model.layers.0.self_attn.q_proj.weight": token,
        }),
      )!;
      expect(quantDesc.suggestedPrecision).toBe(expectedPrecision);
      expect(weightPrecisionBytes(token)).toBe(expectedElemBytes);

      const compoundPlan = evaluateDeployPlan({
        ...base,
        weightPrecision: "bf16",
        quantPrecisionMap: quantDesc.precisionMap!,
      });
      const canonicalDesc = parseQuantModelDescription(
        JSON.stringify({
          "model.layers.0.self_attn.q_proj.weight": expectedPrecision.toUpperCase(),
        }),
      )!;
      const canonicalPlan = evaluateDeployPlan({
        ...base,
        weightPrecision: "bf16",
        quantPrecisionMap: canonicalDesc.precisionMap!,
      });
      expect(compoundPlan.weightAnatomy.quantScaleBytes).toBe(expectedScaleBytes);
      expect(compoundPlan.stages[2].pointEstimateBytes).toBe(canonicalPlan.stages[2].pointEstimateBytes);
      expect(compoundPlan.roofline.decodeWeightTrafficBytesPerStep).toBe(
        canonicalPlan.roofline.decodeWeightTrafficBytesPerStep,
      );
    },
  );
});
describe("supernode comparison", () => {
  it("distinguishes the full 910C system from the EP320 example and comparator limit", () => {
    const [a3] = SUPERNODE_CARDS;
    expect(a3.physicalPackages).toBe(48 * 8);
    expect(a3.physicalComputeDies).toBe(a3.physicalPackages * 2);
    expect(a3.maxEp).toBe(20 * 8 * 2);
    expect(a3.maxComparatorRanks).toBe(384);
    expect(computeSupernodeEnvelope(1, "all-reduce", 384).activeRanks).toBe(384);
    expect(() => computeSupernodeEnvelope(1, "all-reduce", 385)).toThrow(RangeError);
  });
  it("uses symmetric one-way ceilings without adding shared ports", () => {
    const [a3, a5] = SUPERNODE_CARDS;
    expect(a3).toMatchObject({
      logicalDies: 384,
      maxEp: 320,
      bidirectionalGBs: 392,
      provenance: "analytical",
    });
    expect(a5).toMatchObject({ ports: 18, bidirectionalGBs: 2016, provenance: "analytical" });
    expect(a5.sharedPorts.map((x) => x.ports)).toEqual([2, 4]);
    expect(a5.devices.map((x) => x.gib)).toEqual([119.21, 134.11]);
    const e = computeSupernodeEnvelope(64, "all-reduce", 8);
    expect(e.provenance).toBe("analytical");
    expect(e.bytesPerRank).toBe(112 * 2 ** 20);
    expect(e.caveats.join("")).toMatch(/双向.*单向.*共享.*不可叠加.*无实测/);
    const twice = computeSupernodeEnvelope(128, "all-reduce", 8);
    for (const [i, domain] of e.domains.entries()) {
      expect(domain.provenance).toBe("analytical");
      expect(domain.idealTransferFloorMs).toBe(e.bytesPerRank / ((i ? 1008 : 196) * 1e6));
      expect(twice.domains[i]?.idealTransferFloorMs).toBe(2 * domain.idealTransferFloorMs);
    }
  });
  it("excludes local slices and rejects invalid ranks", () => {
    expect(computeSupernodeEnvelope(1, "all-to-all", 1).bytesPerRank).toBe(0);
    expect(computeSupernodeEnvelope(1, "all-gather", 4).bytesPerRank).toBe(3 * 2 ** 18);
    expect(() => computeSupernodeEnvelope(1, "reduce-scatter", 0)).toThrow(RangeError);
  });
});
