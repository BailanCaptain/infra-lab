import { describe, expect, it } from "vitest";
import { diagnoseClockSupport } from "../pareto/a3/clockSupport";
import { priceLayers } from "../pareto/a3/layerPricing";
import { analyzeKvPerToken, analyzeParams } from "./analyze";
import { catalog, DEFAULT_MODEL_ID, getCatalogModel } from "./catalog";
import { evaluateDeployPlan } from "./deployCalculator";
import { extractStructuralHfConfigFast } from "./extractStructuralHfConfigFast";
import { buildLayerExecution } from "./layerExecution";
import {
  formatLegacyPresetRedirectNotice,
  LEGACY_PRESET_REDIRECTS,
  resolveLegacyPresetRedirect,
} from "./legacyRedirects";
import { EXTENDED_MODEL_PRESETS } from "./modelResolution";
import { parseHfConfig } from "./parseHfConfig";
import { requireSnapshot } from "./presets/snapshots";
import { matrixRepos } from "./support/identity";

const APPROVED_18_IDS = [
  // Group 1 — 10 Core Teaching & Calibration Rulers
  "qwen3-0.6b",
  "qwen3-8b",
  "qwen3-30b-a3b",
  "qwen3-32b",
  "glm-5-3-flash",
  "deepseek-v4-1-flash",
  "deepseek-v3-mla",
  "deepseek-v3.2",
  "qwen3.5-397b-a17b",
  "qwen3-vl-8b-instruct",
  // Group 2 — 4 Existing Oct-Dec 2026 Flagships
  "qwen4-35b-a3b",
  "kimi-k3.1-pro",
  "minimax-m3.1-flash",
  "deepseek-v4-1-flash-1017",
  // Group 4 — 4 New Domestic Tier-1 Oct-Dec 2026 Flagships
  "deepseek-v4-1-flash-1214",
  "glm-5.4",
  "hy4",
  "hy4-flash",
] as const;

const NEW_4_IDS = ["deepseek-v4-1-flash-1214", "glm-5.4", "hy4", "hy4-flash"] as const;

describe("Point 6.2a: Approved 18-Model Famous-Only Oct-Dec 2026 Catalog", () => {
  it("contains the exact approved 18 models with zero synthetic, obscure, Mistral, or MiniCPM entries", () => {
    expect(DEFAULT_MODEL_ID).toBe("qwen3.5-397b-a17b");
    expect(catalog).toHaveLength(18);
    expect(EXTENDED_MODEL_PRESETS).toHaveLength(18);
    expect(catalog.map((m) => m.id).sort()).toEqual([...APPROVED_18_IDS].sort());
    expect(EXTENDED_MODEL_PRESETS.map((p) => p.id).sort()).toEqual([...APPROVED_18_IDS].sort());
    for (const forbidden of [
      "hybrid-kda-gqa",
      "csa2-sparse-mla",
      "engram-conditional",
      "qwen3-235b-a22b",
      "mistral-large-4-1t-a52b",
      "minicpm5-15b-a2.5b",
      "minicpm-v-4.7-35b-a3b",
      "agent-venus-125ba6b",
      "intellect-4",
      "sensenova-loop-9b",
      "nanbeige4.3-33b",
      "muse-glimmer-1.5-30b",
      "ling-3.3-flash",
    ]) {
      expect(getCatalogModel(forbidden)).toBeUndefined();
    }
  });

  it.each(NEW_4_IDS)("keeps parseHfConfig and extractStructuralHfConfigFast 100% consistent for %s", (id) => {
    const snap = requireSnapshot(id);
    const full = parseHfConfig(snap.raw, { id: snap.id, name: snap.name });
    const fast = extractStructuralHfConfigFast(snap.raw);
    const round = parseHfConfig(fast, { id: snap.id, name: snap.name });
    expect(round.layers).toEqual(full.layers);
    expect(round.executionSchedule).toEqual(full.executionSchedule);
    expect(round.engram).toEqual(full.engram);
    expect(round.numMtpLayers).toBe(full.numMtpLayers);
    expect(analyzeParams(round).total).toBe(analyzeParams(full).total);
  });

  it("models GLM-5.4 physical 78L weights + 106-step executionSchedule loop cleanly", () => {
    const glm54 = getCatalogModel("glm-5.4")!;
    expect(glm54.spec.layers).toHaveLength(78);
    expect(glm54.spec.numLayers).toBe(78);
    expect(glm54.spec.executionSchedule).toBeDefined();
    expect(glm54.spec.executionSchedule!.totalSteps).toBe(106);
    expect(glm54.spec.layers.filter((l) => l.attention.reusedIndexFrom === undefined)).toHaveLength(21);
    expect(glm54.spec.layers.filter((l) => l.attention.reusedIndexFrom !== undefined)).toHaveLength(57);
    const plan = evaluateDeployPlan({
      model: glm54.spec,
      cardId: "a3-die64g",
      version: "v0.34.0",
      weightPrecision: "w8a8_dynamic",
      tpSize: 16,
      enableEp: true,
    });
    const groups = priceLayers(plan);
    expect(groups.reduce((sum, g) => sum + g.count, 0)).toBe(106);
    // P2-02: clockSupport flags uncalibrated looped execution schedule & Q3 Roofline scales runtime passes
    expect(diagnoseClockSupport(plan)?.missingMechanisms.map((m) => m.id)).toContain(
      "looped_execution_schedule",
    );
    const glm54SingleCycle = parseHfConfig({
      ...requireSnapshot("glm-5.4").raw,
      text_config: {
        ...(requireSnapshot("glm-5.4").raw.text_config as Record<string, unknown>),
        loop_cycles: 1,
      },
    });
    const plan1Cycle = evaluateDeployPlan({
      model: glm54SingleCycle,
      cardId: "a3-die64g",
      version: "v0.34.0",
      weightPrecision: "w8a8_dynamic",
      tpSize: 16,
      enableEp: true,
      decodeBatchSize: 1,
      decodeContextLen: 2048,
    });
    const plan2Cycle = evaluateDeployPlan({
      model: glm54.spec,
      cardId: "a3-die64g",
      version: "v0.34.0",
      weightPrecision: "w8a8_dynamic",
      tpSize: 16,
      enableEp: true,
      decodeBatchSize: 1,
      decodeContextLen: 2048,
    });
    expect(plan2Cycle.fourQuestions.q3Roofline.roofline.decodeWeightTrafficBytesPerStep).toBeGreaterThan(
      plan1Cycle.fourQuestions.q3Roofline.roofline.decodeWeightTrafficBytesPerStep * 1.25,
    );
    expect(plan2Cycle.fourQuestions.q3Roofline.roofline.decodeKvTrafficBytesPerStep).toBeGreaterThan(
      plan1Cycle.fourQuestions.q3Roofline.roofline.decodeKvTrafficBytesPerStep * 1.25,
    );
  });

  it("models HY4, HY4-Flash (SWA, compressed indexer, rope_parameters, DFLY guards, Engram integrity), and DeepSeek-V4.1-Flash-1214", () => {
    const hy4 = getCatalogModel("hy4")!;
    expect(hy4.spec.layers).toHaveLength(78);
    expect(hy4.spec.layers[0]?.ihcStreams).toBe(4);
    expect(matrixRepos("Hy4")).toEqual(["tencent/HY4"]);
    expect(matrixRepos("Hy4-preview")).toEqual([]);
    expect(matrixRepos("Hy4-preview (Experimental)")).toEqual([]);

    const hy4f = getCatalogModel("hy4-flash")!;
    expect(hy4f.spec.layers).toHaveLength(42);
    expect(hy4f.spec.engram?.layerIds).toEqual([1, 11, 21, 31]);
    expect(hy4f.spec.layers.filter((l) => l.attention.kind === "dsa")).toHaveLength(12);
    expect(matrixRepos("Hy4-Flash")).toEqual(["tencent/Hy4-flash"]);
    // P3-01: DSA full_attention rope_theta=10_000_000 vs SWA sliding_attention rope_theta=10_000
    expect(hy4f.spec.layers[1]?.attention.ropeTheta).toBe(10_000_000);
    expect(hy4f.spec.layers[2]?.attention.ropeTheta).toBe(10_000);

    // P2-03: Hy4-flash L2 SWA caps KV read at 512 slots; L1 compressed indexer divides by ratio=4
    const execL2 = buildLayerExecution(hy4f.spec, 2, {
      phase: "decode",
      prefillTokens: 1,
      decodeBatch: 1,
      contextLen: 8191,
      tp: 1,
      ep: 1,
      weightBytes: 2,
      kvBytes: 2,
    });
    expect(execL2.kvMode).toBe("sliding_window");
    expect(execL2.steps.find((s) => s.kind === "attention")?.kvTrafficBytes).toBe(512 * 1152);
    const execL1 = buildLayerExecution(hy4f.spec, 1, {
      phase: "decode",
      prefillTokens: 1,
      decodeBatch: 1,
      contextLen: 8191,
      tp: 1,
      ep: 1,
      weightBytes: 2,
      kvBytes: 2,
    });
    expect(execL1.steps.find((s) => s.kind === "index")?.kvTrafficBytes).toBe(524_288);

    // P1-02 & P2-04: Reject unbounded DFLY fields, missing Engram map, and duplicate Engram layer IDs
    const hy4fRaw = requireSnapshot("hy4-flash").raw;
    const hy4fText = hy4fRaw.text_config as Record<string, unknown>;
    expect(() => parseHfConfig({ ...hy4fRaw, dfly_num_hidden_layers: 65 })).toThrow(/dfly_num_hidden_layers/);
    expect(() => parseHfConfig({ ...hy4fRaw, dfly_block_size: -1 })).toThrow(/dfly_block_size/);
    expect(() => parseHfConfig({ ...hy4fRaw, dfly_target_kv_layers: [0, 999] })).toThrow(
      /dfly_target_kv_layers/,
    );
    const { engram_layer_head_vocab_sizes: _omitted, ...textWithoutVocabMap } = hy4fText;
    expect(() => parseHfConfig({ ...hy4fRaw, text_config: textWithoutVocabMap })).toThrow(
      /engram_layer_head_vocab_sizes/,
    );
    expect(() =>
      parseHfConfig({ ...hy4fRaw, text_config: { ...hy4fText, engram_layer_ids: [2, 12, 22, 32, 2] } }),
    ).toThrow(/重复/);

    // P2-05: DFLY cross-PP target blocker & draft KV accounting
    const dflyPp4 = evaluateDeployPlan({
      model: hy4f.spec,
      cardId: "a3-die64g",
      version: "v0.34.0",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      ppSize: 4,
      enableEp: true,
      speculativeConfig: { method: "dspark", num_speculative_tokens: 2 },
    });
    expect(dflyPp4.fourQuestions.q1Fit.blockers.map((b) => b.id)).toContain("calc-dfly-target-pp");
    const dflyPp1Off = evaluateDeployPlan({
      model: hy4f.spec,
      cardId: "a3-die64g",
      version: "v0.34.0",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      ppSize: 1,
      enableEp: true,
    });
    const dflyPp1On = evaluateDeployPlan({
      model: hy4f.spec,
      cardId: "a3-die64g",
      version: "v0.34.0",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      ppSize: 1,
      enableEp: true,
      speculativeConfig: { method: "dspark", num_speculative_tokens: 2 },
    });
    expect(dflyPp1On.fourQuestions.q2Capacity.kvBytesPerTokenPerRank).toBeGreaterThan(
      dflyPp1Off.fourQuestions.q2Capacity.kvBytesPerTokenPerRank,
    );

    const ds1214 = getCatalogModel("deepseek-v4-1-flash-1214")!;
    expect(ds1214.spec.layers).toHaveLength(40);
    expect(analyzeParams(ds1214.spec).total).toBe(748_494_684_784);
  });

  it("supports custom-JSON mistral_large4_text (rejects chained kv_source_layers, accurate shared-KV read) and minicpm5_moe without catalog registration", () => {
    const mistralCustom = {
      model_type: "mistral_large4_text",
      hidden_size: 1024,
      intermediate_size: 2048,
      moe_intermediate_size: 512,
      num_hidden_layers: 4,
      first_k_dense_replace: 1,
      num_attention_heads: 16,
      num_key_value_heads: 16,
      q_lora_rank: 256,
      kv_lora_rank: 128,
      qk_nope_head_dim: 64,
      qk_rope_head_dim: 64,
      v_head_dim: 64,
      n_routed_experts: 8,
      n_shared_experts: 1,
      num_experts_per_tok: 2,
      vocab_size: 4096,
      index_n_heads: 8,
      index_head_dim: 64,
      index_topk: 512,
      no_rope_layers: [1, 0, 1, 0],
      kv_source_layers: [0, 1, 2, 1],
      indexer_types: ["full", "full", "shared", "full"],
    };
    const mSpec = parseHfConfig(mistralCustom);
    // P3-02: 4-layer custom fixture must NOT fabricate 72L Mistral bundledDspark
    expect(mSpec.bundledDspark).toBeUndefined();
    expect(mSpec.layers[3]?.attention.kvSharedFrom).toBe(1);
    expect(mSpec.layers[2]?.attention.reusedIndexFrom).toBe(1);
    const kv = analyzeKvPerToken(mSpec, 2);
    // L3 shares L1 KV and owns its own 64*2=128B indexer
    expect(kv.perLayer[3]?.bytes).toBe(128);
    expect(kv.perLayer[3]?.formula).toContain("复用 L1 主 KV");
    // P2-07: Decode Top-512 reads owner L1 main KV (128 * 2 = 256 B/tok -> 131,072 B), not index bytes
    const mExec = buildLayerExecution(mSpec, 3, {
      phase: "decode",
      prefillTokens: 1,
      decodeBatch: 1,
      contextLen: 1024,
      tp: 1,
      ep: 1,
      weightBytes: 2,
      kvBytes: 2,
    });
    expect(mExec.steps.find((s) => s.kind === "attention")?.kvTrafficBytes).toBe(512 * 256);
    expect(parseHfConfig(extractStructuralHfConfigFast(mistralCustom)).layers).toEqual(mSpec.layers);
    // P2-06: Reject chained kv_source_layers pointing to a non-owner
    expect(() => parseHfConfig({ ...mistralCustom, kv_source_layers: [0, 0, 0, 1] })).toThrow(
      /非独立 KV 源层/,
    );

    const minicpm5Custom = {
      model_type: "minicpm5_moe",
      hidden_size: 1024,
      intermediate_size: 2048,
      moe_intermediate_size: 512,
      num_hidden_layers: 2,
      first_k_dense_replace: 1,
      num_attention_heads: 16,
      num_key_value_heads: 4,
      head_dim: 64,
      num_experts: 8,
      num_experts_per_tok: 2,
      vocab_size: 4096,
      use_gated_attention: true,
    };
    const cSpec = parseHfConfig(minicpm5Custom);
    expect(cSpec.layers[0]?.attention.outputGate).toBe(true);
    expect(cSpec.layers[1]?.mlp).toMatchObject({ kind: "moe", correctionBias: true });
    expect(parseHfConfig(extractStructuralHfConfigFast(minicpm5Custom)).layers).toEqual(cSpec.layers);
  });

  it("resolves every LEGACY_PRESET_REDIRECTS target cleanly to a live 18-model catalog entry", () => {
    expect(resolveLegacyPresetRedirect("qwen3-14b", "catalog")).toMatchObject({ targetId: "qwen3-8b" });
    expect(resolveLegacyPresetRedirect("qwen3.5-4b", "catalog")).toMatchObject({ targetId: "qwen3-8b" });
    expect(resolveLegacyPresetRedirect("qwen3.5-9b", "catalog")).toMatchObject({ targetId: "qwen3-8b" });
    expect(resolveLegacyPresetRedirect("qwen3.5-27b", "catalog")).toMatchObject({
      targetId: "qwen4-35b-a3b",
    });
    expect(resolveLegacyPresetRedirect("qwen3.6-27b", "catalog")).toMatchObject({
      targetId: "qwen4-35b-a3b",
    });
    expect(resolveLegacyPresetRedirect("qwen3.8-27b", "catalog")).toMatchObject({
      targetId: "qwen4-35b-a3b",
    });
    expect(resolveLegacyPresetRedirect("deepseek-v4-flash", "catalog")).toMatchObject({
      targetId: "deepseek-v4-1-flash-1214",
    });
    expect(resolveLegacyPresetRedirect("glm-5.2", "catalog")).toMatchObject({ targetId: "glm-5.4" });
    expect(resolveLegacyPresetRedirect("glm-5.2", "workbench")).toMatchObject({
      targetId: "glm-5.2-w8a8-challenge",
    });
    for (const [legacyId, targetId] of Object.entries(LEGACY_PRESET_REDIRECTS)) {
      expect(getCatalogModel(targetId), `redirect ${legacyId} -> ${targetId}`).toBeDefined();
    }
    const notice = formatLegacyPresetRedirectNotice(resolveLegacyPresetRedirect("qwen3-14b", "catalog")!);
    expect(notice).toContain("qwen3-14b");
    expect(notice).toContain("qwen3-8b");
  });
});
