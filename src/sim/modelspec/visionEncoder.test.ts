import { describe, expect, it } from "vitest";
import { buildMeasurementContext } from "../pareto/a3/aisBenchReconcile";
import { buildRoleServeCommand, deployPackTar } from "../pareto/a3/deployPackTar";
import { GLM52_CHALLENGE_ID } from "../pareto/a3/glm52ChallengePreset";
import {
  clearWorkbenchDeploymentCache,
  computeEffectiveInputKey,
  evaluateWorkbenchDeployment,
  resolveWorkbenchModel,
} from "../pareto/a3/workbenchTrace";
import { DEFAULT_V25_SLO } from "../pareto/a3/workbenchV25Contracts";
import { computeSweepConfigKey, resolveCapability } from "../pareto/a3/workloadSweepEngine";
import { catalog } from "./catalog";
import {
  computeVisionEncoderLedger,
  evaluateDeployPlan,
  MIB,
  type WeightAnatomyBreakdown,
} from "./deployCalculator";
import { extractStructuralHfConfig } from "./extractStructuralHfConfig";
import { resolveModelFromPreset } from "./modelResolution";
import { parseHfConfig } from "./parseHfConfig";
import { evaluatePdDeployPlan } from "./pdDeployCalculator";
import { rankMemoryBudget } from "./rankMemory";

function sumAllHbmBuckets(a: WeightAnatomyBreakdown): number {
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
    a.specDraftBytes +
    (a.visionEncoderBytes ?? 0)
  );
}

describe("Qwen3-VL & Multimodal ViT + EC-Cache EPD Ledger", () => {
  it("extracts structured visionSpec from Qwen3-VL-8B, Qwen3-VL-30B-A3B, and all VLM presets while keeping visionConfigOmitted true", () => {
    const qwen3Vl8b = resolveModelFromPreset("qwen3-vl-8b-instruct").spec;
    const qwen3Vl30b = resolveModelFromPreset("qwen3-vl-30b-a3b-instruct").spec;

    expect(qwen3Vl8b.visionConfigOmitted).toBe(true);
    expect(qwen3Vl8b.visionSpec).toMatchObject({
      modelType: "qwen3_vl",
      depth: 27,
      hiddenSize: 1152,
      intermediateSize: 4304,
      numHeads: 16,
      patchSize: 16,
      spatialMergeSize: 2,
      temporalPatchSize: 2,
      outHiddenSize: 4096,
      numPositionEmbeddings: 2304,
      deepstackVisualIndexes: [8, 16, 24],
    });

    expect(qwen3Vl30b.visionConfigOmitted).toBe(true);
    expect(qwen3Vl30b.visionSpec).toMatchObject({
      modelType: "qwen3_vl_moe",
      depth: 27,
      hiddenSize: 1152,
      outHiddenSize: 2048,
      patchSize: 16,
      spatialMergeSize: 2,
      deepstackVisualIndexes: [8, 16, 24],
    });

    // All 20 VLM catalog entries still carry visionConfigOmitted and structured visionSpec
    const vlmEntries = catalog.filter((m) => m.spec.visionConfigOmitted);
    expect(vlmEntries.length).toBe(20);
    for (const m of vlmEntries) {
      expect(m.spec.visionSpec, `${m.id} should have structured visionSpec`).toBeDefined();
      expect(m.spec.visionSpec!.depth).toBeGreaterThan(0);
    }

    // Custom VLM config round-trips visionSpec through extractStructuralHfConfig
    const rawCustom = {
      model_type: "qwen3_vl",
      architectures: ["Qwen3VLForConditionalGeneration"],
      vision_config: {
        model_type: "qwen3_vl",
        depth: 27,
        hidden_size: 1152,
        intermediate_size: 4304,
        num_heads: 16,
        patch_size: 16,
        spatial_merge_size: 2,
        temporal_patch_size: 2,
        out_hidden_size: 4096,
        deepstack_visual_indexes: [8, 16, 24],
      },
      text_config: {
        model_type: "qwen3_vl_text",
        hidden_size: 4096,
        num_hidden_layers: 36,
        num_attention_heads: 32,
        num_key_value_heads: 8,
        head_dim: 128,
        intermediate_size: 12288,
        vocab_size: 151936,
        max_position_embeddings: 262144,
        dtype: "bfloat16",
      },
    };
    const compacted = extractStructuralHfConfig(rawCustom);
    const reparsed = parseHfConfig(compacted);
    expect(reparsed.visionSpec).toEqual(parseHfConfig(rawCustom).visionSpec);
  });

  it("computes exact ViT + Merger + DeepStack + EC-Cache footprints and matches wiki 448x448 2 MiB EPD transfer formula", () => {
    // 448x448 with patch=14, merge=2, outHidden=4096, BF16 -> 256 visual tokens = exactly 2.00 MiB (epd-disaggregation.md)
    const ledger448 = computeVisionEncoderLedger(
      {
        modelType: "glm5_next_vision",
        depth: 24,
        hiddenSize: 1024,
        intermediateSize: 4096,
        numHeads: 16,
        patchSize: 14,
        spatialMergeSize: 2,
        temporalPatchSize: 2,
        inChannels: 3,
        outHiddenSize: 4096,
      },
      {
        includeInBudget: true,
        tpSize: 1,
        referenceImageEdge: 448,
        llmKvBytesPerTokenGlobal: 36 * 2 * 8 * 128 * 2, // Qwen3-8B: 144 KiB/tok -> 36 MiB for 256 tokens
      },
    );
    expect(ledger448.rawPatchesPerImage).toBe(1024);
    expect(ledger448.visualTokensPerImage).toBe(256);
    expect(ledger448.ecBytesPerImage).toBe(2 * MIB);
    expect(ledger448.equivalentLlmKvBytesPerImage).toBe(36 * MIB);
    expect(ledger448.epdKvToEcTransferRatio).toBe(18);

    // Qwen3-VL-8B TP=1 vs TP=4 sharding reduces sharded weights while preserving replicated patch/pos/norms
    const vlSpec = resolveModelFromPreset("qwen3-vl-8b-instruct").spec.visionSpec!;
    const tp1 = computeVisionEncoderLedger(vlSpec, { includeInBudget: true, tpSize: 1 });
    const tp4 = computeVisionEncoderLedger(vlSpec, { includeInBudget: true, tpSize: 4 });
    expect(tp1.deepstackBranchCount).toBe(3);
    expect(tp1.deepstackMergerParams).toBeGreaterThan(0);
    expect(tp1.deepstackExtraBytesPerImage).toBe(3 * tp1.ecBytesPerImage);
    // DeepStack EC-Cache pool reserves (1 + 3) = 4 branches per token (256 MiB at 8,192 tokens, outHidden=4096 BF16)
    expect(tp1.ecCachePoolBytes).toBe(8192 * 4096 * 2 * 4);
    expect(tp4.weightsPerRankBytes).toBeLessThan(tp1.weightsPerRankBytes);
    expect(tp4.replicatedWeightParamsPerRank).toBe(tp1.replicatedWeightParamsPerRank);
    expect(tp4.weightsPerRankBytes).toBeGreaterThan(tp1.weightsTotalBytes / 4);

    // Axis-wise spatial merge check on odd patch grid (48px / 16 = 3 -> ceil(3/2)^2 = 4 tokens)
    const oddGrid = computeVisionEncoderLedger(vlSpec, {
      includeInBudget: true,
      tpSize: 1,
      referenceImageEdge: 48,
    });
    expect(oddGrid.rawPatchesPerImage).toBe(9);
    expect(oddGrid.visualTokensPerImage).toBe(4);
  });

  it("opt-in includeVisionEncoder updates Stage 3/4 with strict HBM conservation and clears multimodalTextOnly warning", () => {
    const textOnly = evaluateDeployPlan({
      model: "qwen3-vl-8b-instruct",
      cardId: "a2-64g",
      weightPrecision: "bf16",
      tpSize: 1,
      includeVisionEncoder: false,
    });
    const withVit = evaluateDeployPlan({
      model: "qwen3-vl-8b-instruct",
      cardId: "a2-64g",
      weightPrecision: "bf16",
      tpSize: 1,
      includeVisionEncoder: true,
    });

    // Default text-only keeps preview ledger but does not alter budget
    expect(textOnly.visionEncoderAvailable).toBe(true);
    expect(textOnly.visionEncoderLedger?.includedInBudget).toBe(false);
    expect(textOnly.weightAnatomy.visionEncoderBytes).toBeUndefined();
    expect(textOnly.weightBoundaryMetadata.multimodalTextOnly?.visionConfigOmitted).toBe(true);

    // Opt-in ViT adds exact Stage 3 weight + Stage 4 activation/EC-Cache and shrinks Stage 6 KV pool identically
    expect(withVit.visionEncoderLedger?.includedInBudget).toBe(true);
    expect(withVit.weightBoundaryMetadata.multimodalTextOnly).toBeUndefined();
    const expectedVitWeights = withVit.visionEncoderLedger!.weightsPerRankBytes;
    const expectedVitRuntime =
      withVit.visionEncoderLedger!.activationPeakBytes + withVit.visionEncoderLedger!.ecCachePoolBytes;

    expect(withVit.weightAnatomy.visionEncoderBytes).toBe(expectedVitWeights);
    expect(sumAllHbmBuckets(withVit.weightAnatomy)).toBe(withVit.weightAnatomy.totalPointBytes);
    expect(withVit.weightAnatomy.totalPointBytes).toBe(withVit.stages[2].pointEstimateBytes);
    expect(withVit.stages[2].pointEstimateBytes - textOnly.stages[2].pointEstimateBytes).toBe(
      expectedVitWeights,
    );
    expect(withVit.stages[3].pointEstimateBytes - textOnly.stages[3].pointEstimateBytes).toBe(
      expectedVitRuntime,
    );

    const bBase = rankMemoryBudget(textOnly);
    const bVit = rankMemoryBudget(withVit);
    expect(bVit.weight + bVit.runtime + bVit.kv).toBe(withVit.requestedBytes);
    expect(bBase.kv - bVit.kv).toBe(expectedVitWeights + expectedVitRuntime);
  });

  it("in PP=2 and PD disaggregated deployments, charges ViT only to PP-0 / Prefill pool and skips Decode pool", () => {
    const pp2 = evaluateDeployPlan({
      model: "qwen3-vl-8b-instruct",
      cardId: "a2-64g",
      weightPrecision: "bf16",
      tpSize: 1,
      ppSize: 2,
      includeVisionEncoder: true,
    });
    const slices = pp2.fourQuestions.q2Capacity.ppStageSlices ?? [];
    expect(slices.length).toBe(2);
    expect(slices[0]!.weightAnatomy.visionEncoderBytes).toBeGreaterThan(0);
    expect(slices[1]!.weightAnatomy.visionEncoderBytes).toBeUndefined();
    expect(slices[0]!.kvPoolPointBytes).toBeLessThan(slices[1]!.kvPoolPointBytes);
    // Per-stage rankMemoryBudget conservation holds on BOTH PP-0 (with ViT runtime) and PP-1 (no ViT runtime)
    const b0 = rankMemoryBudget(pp2, slices[0]);
    const b1 = rankMemoryBudget(pp2, slices[1]);
    expect(b0.weight + b0.runtime + b0.kv).toBe(pp2.requestedBytes);
    expect(b1.weight + b1.runtime + b1.kv).toBe(pp2.requestedBytes);
    expect(b0.runtime).toBeGreaterThan(b1.runtime);

    // PD disaggregated: Prefill pool includes ViT, Decode pool skips ViT
    const modelSrc = resolveModelFromPreset("qwen3-vl-8b-instruct");
    const pd = evaluatePdDeployPlan({
      model: modelSrc,
      connector: "MooncakeConnectorV1",
      includeVisionEncoder: true,
      prefill: {
        cardId: "a3-die64g",
        instanceCount: 1,
        weightPrecision: "bf16",
        kvCacheDtype: "auto",
        tpSize: 2,
        ppSize: 1,
        dpSize: 1,
        pcpSize: 1,
        dcpSize: 1,
        enableEp: false,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 8192,
        maxNumBatchedTokens: 8192,
        maxNumSeqs: 32,
        cudagraphMode: "PIECEWISE",
      },
      decode: {
        cardId: "a3-die64g",
        instanceCount: 1,
        weightPrecision: "bf16",
        kvCacheDtype: "auto",
        tpSize: 2,
        ppSize: 1,
        dpSize: 1,
        pcpSize: 1,
        dcpSize: 1,
        enableEp: false,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 8192,
        maxNumBatchedTokens: 8192,
        maxNumSeqs: 32,
        cudagraphMode: "PIECEWISE",
      },
    });
    expect(pd.prefillPlan.visionEncoderLedger?.includedInBudget).toBe(true);
    expect(pd.prefillPlan.weightAnatomy.visionEncoderBytes).toBeGreaterThan(0);
    expect(pd.decodePlan.visionEncoderLedger?.includedInBudget).toBe(false);
    expect(pd.decodePlan.visionEncoderLedger?.skippedForDecodePool).toBe(true);
    expect(pd.decodePlan.weightAnatomy.visionEncoderBytes).toBeUndefined();

    // Workbench deployment propagates includeVisionEncoder cleanly across deployPackTar, identity keys, & reconcile
    const wbOff = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-vl-8b-instruct" },
      overrides: { cardId: "a2-64g", tpSize: 1, includeVisionEncoder: false },
    });
    const wbDefault = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-vl-8b-instruct" },
      overrides: { cardId: "a2-64g", tpSize: 1 },
    });
    const wbOn = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-vl-8b-instruct" },
      overrides: { cardId: "a2-64g", tpSize: 1, includeVisionEncoder: true },
    });
    expect(wbOn.effectiveConfig.includeVisionEncoder).toBe(true);
    expect(wbOn.primaryPlan.visionEncoderLedger?.includedInBudget).toBe(true);

    // Identity keys: undefined === false, while true !== false
    expect(computeEffectiveInputKey(wbDefault)).toBe(computeEffectiveInputKey(wbOff));
    expect(computeEffectiveInputKey(wbOn)).not.toBe(computeEffectiveInputKey(wbOff));
    expect(computeSweepConfigKey(wbOn)).not.toBe(computeSweepConfigKey(wbOff));
    const load = { kind: "closed" as const, concurrency: 4, qps: 1, slo: DEFAULT_V25_SLO };
    expect(buildMeasurementContext(wbOn, load).fingerprint).not.toBe(
      buildMeasurementContext(wbOff, load).fingerprint,
    );

    // deployPackTar succeeds for BOTH includeVisionEncoder=false and true, toggling --limit-mm-per-prompt
    expect(() => deployPackTar(wbOff)).not.toThrow();
    expect(() => deployPackTar(wbOn)).not.toThrow();
    expect(buildRoleServeCommand(wbOff, wbOff.roles[0]!)).toContain("--limit-mm-per-prompt");
    expect(buildRoleServeCommand(wbOn, wbOn.roles[0]!)).not.toContain("--limit-mm-per-prompt");

    // P1 #3 + Round-2 #3: Unverified weightRevision on fixed GLM-5.2 challenge preset is NOT accepted as verified-checkpoint
    // and must NOT attach GLM52 mixed quantPrecisionMap while reporting quantSource="uniform-estimate"
    const forgedGlm = resolveWorkbenchModel({
      presetId: GLM52_CHALLENGE_ID,
      weightRevision: "deadbeef1234",
    });
    expect(forgedGlm.weightRevision).toBeUndefined();
    expect(forgedGlm.quantPrecisionMap).toBeUndefined();
    expect(forgedGlm.quantSource).toBe("uniform-estimate");

    // Round-2 #1: Auto-placement (no explicit tpSize) accounts for includeVisionEncoder on tight HBM
    const autoTextWb = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-vl-8b-instruct" },
      overrides: {
        cardId: "a2-32g",
        totalDeviceGiB: 22,
        weightPrecision: "bf16",
        gpuMemoryUtilization: 0.92,
        maxModelLen: 4096,
        maxNumBatchedTokens: 4096,
        maxNumSeqs: 4,
        includeVisionEncoder: false,
      },
    });
    const autoVitWb = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-vl-8b-instruct" },
      overrides: {
        cardId: "a2-32g",
        totalDeviceGiB: 22,
        weightPrecision: "bf16",
        gpuMemoryUtilization: 0.92,
        maxModelLen: 4096,
        maxNumBatchedTokens: 4096,
        maxNumSeqs: 4,
        includeVisionEncoder: true,
      },
    });
    expect(autoTextWb.effectiveConfig.tpSize).toBe(1);
    expect(autoVitWb.effectiveConfig.tpSize).toBeGreaterThanOrEqual(2);
    expect(autoVitWb.primaryPlan.fourQuestions.q2Capacity.oomStatus).toBe("fits");

    // P2 #7: Q4 recommender accounts for ViT + EC-Cache so tight HBM never recommends a ViT-OOM 1-card topology
    const q4TextOnly = evaluateDeployPlan({
      model: "qwen3-vl-8b-instruct",
      cardId: "a2-32g",
      totalDeviceGiB: 22,
      weightPrecision: "bf16",
      tpSize: 1,
      gpuMemoryUtilization: 0.92,
      maxModelLen: 4096,
      maxNumBatchedTokens: 4096,
      maxNumSeqs: 4,
      includeVisionEncoder: false,
    });
    const q4WithVit = evaluateDeployPlan({
      model: "qwen3-vl-8b-instruct",
      cardId: "a2-32g",
      totalDeviceGiB: 22,
      weightPrecision: "bf16",
      tpSize: 1,
      gpuMemoryUtilization: 0.92,
      maxModelLen: 4096,
      maxNumBatchedTokens: 4096,
      maxNumSeqs: 4,
      includeVisionEncoder: true,
      visionEcCacheBudgetTokens: 32768,
    });
    expect(q4TextOnly.fourQuestions.q2Capacity.feasible).toBe(true);
    expect(q4TextOnly.fourQuestions.q2Capacity.minCardsRecommended).toBe(1);
    expect(q4WithVit.fourQuestions.q2Capacity.minCardsRecommended).toBeGreaterThan(1);
    const recTp = q4WithVit.fourQuestions.q4Recommendation.recommendedTp ?? 1;
    const recPp = q4WithVit.fourQuestions.q4Recommendation.recommendedPp ?? 1;
    expect(recTp * recPp).toBeGreaterThanOrEqual(2);
    const q4Verified = evaluateDeployPlan({
      model: "qwen3-vl-8b-instruct",
      cardId: "a2-32g",
      totalDeviceGiB: 22,
      weightPrecision: q4WithVit.fourQuestions.q4Recommendation.recommendedPrecision,
      tpSize: recTp,
      ppSize: recPp,
      gpuMemoryUtilization: q4WithVit.fourQuestions.q4Recommendation.recommendedGpuMemoryUtilization,
      maxModelLen: 4096,
      maxNumBatchedTokens: 4096,
      maxNumSeqs: 4,
      includeVisionEncoder: true,
      visionEcCacheBudgetTokens: 32768,
    });
    expect(q4Verified.fourQuestions.q2Capacity.feasible).toBe(true);

    // P2 #8: Deployment LRU clones jobs so caller mutation cannot corrupt cache, and unsupported connector blocks sweep sim
    clearWorkbenchDeploymentCache();
    const mutableJobs = [{ arrivalMs: 0, input: 512, output: 128 }];
    const cachedA = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: { cardId: "a2-64g", tpSize: 1 },
      jobs: mutableJobs,
    });
    mutableJobs[0]!.input = 99999;
    expect(cachedA.jobs[0]!.input).toBe(512);

    const unsupportedPd = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      scriptText: `vllm serve /models/Qwen3-8B --tensor-parallel-size 1 --kv-transfer-config '{"kv_connector":"MooncakeConnectorV2","kv_role":"kv_producer"}'`,
      overrides: { topology: "pd", cardId: "a3-die64g", tpSize: 1 },
    });
    const cap = resolveCapability(unsupportedPd, { kind: "closed", concurrency: 4 }, {});
    expect(cap.kind).not.toBe("sim");

    // Round-2 #2: Mixed topology carrying an unsupported PD KV connector blocker also blocks sim
    const unsupportedMixed = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      scriptText: `vllm serve /models/Qwen3-8B --tensor-parallel-size 1 --kv-transfer-config '{"kv_connector":"MooncakeConnectorV2","kv_role":"kv_producer"}'`,
      overrides: { topology: "mixed", cardId: "a3-die64g", tpSize: 1 },
    });
    const capMixed = resolveCapability(unsupportedMixed, { kind: "closed", concurrency: 4 }, {});
    expect(capMixed.kind).not.toBe("sim");
  });
});
