import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { kvBytesPerTokenLayer } from "./analyze";
import { extractStructuralHfConfig } from "./extractStructuralHfConfig";
import { parseHfConfig } from "./parseHfConfig";

const validQwen3 = {
  model_type: "qwen3",
  architectures: ["Qwen3ForCausalLM"],
  hidden_size: 4096,
  num_hidden_layers: 36,
  num_attention_heads: 32,
  num_key_value_heads: 8,
  head_dim: 128,
  intermediate_size: 12288,
  vocab_size: 151936,
  max_position_embeddings: 32768,
  torch_dtype: "bfloat16",
};

const validMoe = {
  model_type: "qwen3_moe",
  architectures: ["Qwen3MoeForCausalLM"],
  hidden_size: 2048,
  num_hidden_layers: 48,
  num_attention_heads: 32,
  num_key_value_heads: 4,
  head_dim: 128,
  intermediate_size: 6144,
  moe_intermediate_size: 768,
  num_experts: 128,
  num_experts_per_tok: 8,
  vocab_size: 151936,
  torch_dtype: "bfloat16",
};

describe("parseHfConfig dimension bounds and safe integer validation", () => {
  it("parses valid dense and MoE configs within bounds", () => {
    const dense = parseHfConfig(validQwen3);
    expect(dense.numLayers).toBe(36);
    expect(dense.layers).toHaveLength(36);

    const moe = parseHfConfig(validMoe);
    expect(moe.numLayers).toBe(48);
    expect(moe.layers).toHaveLength(48);
  });

  it("rejects huge or non-integer num_hidden_layers immediately without allocating giant arrays", () => {
    for (const badLayers of [0, -4, 1.5, 513, 1_000_000_000, Number.POSITIVE_INFINITY, Number.NaN]) {
      expect(() => parseHfConfig({ ...validQwen3, num_hidden_layers: badLayers })).toThrow(
        /num_hidden_layers/,
      );
    }
  });

  it("rejects out-of-range or non-integer model dimensions", () => {
    expect(() => parseHfConfig({ ...validQwen3, vocab_size: 2_000_001 })).toThrow(/vocab_size/);
    expect(() => parseHfConfig({ ...validQwen3, vocab_size: 0 })).toThrow(/vocab_size/);
    expect(() => parseHfConfig({ ...validQwen3, hidden_size: 65_537 })).toThrow(/hidden_size/);
    expect(() => parseHfConfig({ ...validQwen3, hidden_size: 128.5 })).toThrow(/hidden_size/);
    expect(() => parseHfConfig({ ...validQwen3, intermediate_size: 262_145 })).toThrow(/intermediate_size/);
    expect(() => parseHfConfig({ ...validQwen3, num_attention_heads: 513 })).toThrow(/num_attention_heads/);
    expect(() => parseHfConfig({ ...validQwen3, num_key_value_heads: 513 })).toThrow(/num_key_value_heads/);
    expect(() => parseHfConfig({ ...validMoe, moe_intermediate_size: 262_145 })).toThrow(
      /moe_intermediate_size/,
    );
    expect(() => parseHfConfig({ ...validMoe, num_experts: 4_097 })).toThrow(
      /num_experts|n_routed_experts|num_local_experts/,
    );
    expect(() => parseHfConfig({ ...validMoe, num_experts: undefined, n_routed_experts: 5_000 })).toThrow(
      /n_routed_experts/,
    );
    expect(() => parseHfConfig({ ...validMoe, num_experts: undefined, num_local_experts: 5_000 })).toThrow(
      /num_local_experts/,
    );
  });

  it("Red-Team B1 P2-1..P2-4 & P2-8: parses official GLM-5.3-Flash head_dim=0 sentinel, rejects negative MLA/MoE/pos bounds, and resolves qwen3_next interval 0/1", () => {
    // P2-1: Bundled official GLM-5.3-Flash config with text_config.head_dim=0 parses 45 layers (34 KDA + 11 DSA)
    const officialGlmRaw = JSON.parse(
      readFileSync("public/experiences/glm-flow/reference/official-config.json", "utf8"),
    ) as unknown;
    const glmSpec = parseHfConfig(officialGlmRaw);
    expect(glmSpec.numLayers).toBe(45);
    expect(glmSpec.layers.filter((l) => l.attention.kind === "linear_kda")).toHaveLength(34);
    expect(glmSpec.layers.filter((l) => l.attention.kind === "dsa")).toHaveLength(11);
    expect(glmSpec.maxPosition).toBe(1_048_576);
    expect(glmSpec.vocab).toBe(154_880);
    const compactGlm = extractStructuralHfConfig(officialGlmRaw);
    expect(parseHfConfig(compactGlm).layers.filter((l) => l.attention.kind === "linear_kda")).toHaveLength(
      34,
    );

    // Generic GQA with head_dim=0 must still fail
    expect(() => parseHfConfig({ ...validQwen3, head_dim: 0 })).toThrow(/head_dim/);

    // P2-2: Reject nonpositive MLA kv_lora_rank / qk_nope_head_dim / v_head_dim and negative qk_rope_head_dim; preserve 0-width RoPE
    const baseMla = {
      model_type: "deepseek_v3",
      hidden_size: 128,
      num_hidden_layers: 2,
      num_attention_heads: 4,
      intermediate_size: 256,
      vocab_size: 256,
      kv_lora_rank: 64,
      qk_nope_head_dim: 32,
      qk_rope_head_dim: 16,
      v_head_dim: 32,
    };
    expect(() => parseHfConfig({ ...baseMla, kv_lora_rank: -64 })).toThrow(/kv_lora_rank/);
    expect(() => parseHfConfig({ ...baseMla, kv_lora_rank: 0 })).toThrow(/kv_lora_rank/);
    expect(() => parseHfConfig({ ...baseMla, qk_nope_head_dim: 0 })).toThrow(/qk_nope_head_dim/);
    expect(() => parseHfConfig({ ...baseMla, v_head_dim: -8 })).toThrow(/v_head_dim/);
    expect(() => parseHfConfig({ ...baseMla, qk_rope_head_dim: -1 })).toThrow(/qk_rope_head_dim/);
    const zeroRope = parseHfConfig({ ...baseMla, qk_rope_head_dim: 0 });
    expect(kvBytesPerTokenLayer(zeroRope.layers[0]!.attention, 2)).toBe(128);

    // P2-3: Require integer num_experts_per_tok in [1, num_experts]
    expect(() => parseHfConfig({ ...validMoe, num_experts: 2, num_experts_per_tok: 8 })).toThrow(
      /num_experts_per_tok/,
    );
    expect(() => parseHfConfig({ ...validMoe, num_experts_per_tok: 0 })).toThrow(/num_experts_per_tok/);
    expect(() => parseHfConfig({ ...validMoe, num_experts_per_tok: 2.5 })).toThrow(/num_experts_per_tok/);
    const twoExpDefault = parseHfConfig({ ...validMoe, num_experts: 2, num_experts_per_tok: undefined });
    expect(twoExpDefault.layers[0]!.mlp.kind === "moe" && twoExpDefault.layers[0]!.mlp.topK).toBe(2);

    // P2-4: Reject nonpositive explicit max_position_embeddings
    expect(() => parseHfConfig({ ...validQwen3, max_position_embeddings: -7 })).toThrow(
      /max_position_embeddings/,
    );
    expect(() => parseHfConfig({ ...validQwen3, max_position_embeddings: 0 })).toThrow(
      /max_position_embeddings/,
    );

    // P2-8: qwen3_next full_attention_interval = 1 (all full) vs 0 (all linear)
    const baseNext = {
      model_type: "qwen3_next",
      hidden_size: 1024,
      num_hidden_layers: 4,
      num_attention_heads: 8,
      num_key_value_heads: 2,
      head_dim: 128,
      linear_num_value_heads: 4,
      linear_num_key_heads: 1,
      linear_key_head_dim: 128,
      linear_value_head_dim: 128,
      intermediate_size: 2048,
      vocab_size: 32000,
    };
    const nextInt1 = parseHfConfig({ ...baseNext, full_attention_interval: 1 });
    expect(nextInt1.layers.every((l) => l.attention.kind === "gqa")).toBe(true);
    const nextInt0 = parseHfConfig({ ...baseNext, full_attention_interval: 0 });
    expect(nextInt0.layers.every((l) => l.attention.kind === "linear_kda")).toBe(true);
  });

  it("Round-12 Replay P1-5 & P1-7: emits calc-glm-kpool-compress-required on all-linear index_kpool=null and calc-glm-invalid-rope-params on invalid GLM rope_parameters (direct & shared)", () => {
    const officialGlm = JSON.parse(
      readFileSync("public/experiences/glm-flow/reference/official-config.json", "utf8"),
    ) as { text_config: Record<string, unknown>; [k: string]: unknown };

    // Replay P1-5: all 45 layers linear_attention + index_kpool=null + index_topk=2048
    const allLinearNullKpool = {
      ...officialGlm,
      text_config: {
        ...officialGlm.text_config,
        layer_types: Array.from({ length: 45 }, () => "linear_attention"),
        index_kpool: null,
        index_topk: 2048,
      },
    };
    const p15Direct = parseHfConfig(allLinearNullKpool);
    expect(p15Direct.startupConfigErrors?.map((e) => e.id)).toContain("calc-glm-kpool-compress-required");
    const p15Shared = parseHfConfig(extractStructuralHfConfig(allLinearNullKpool));
    expect(p15Shared.startupConfigErrors?.map((e) => e.id)).toContain("calc-glm-kpool-compress-required");

    // Replay P1-7: partial_rotary_factor=0 on GLM-5.3-Flash -> calc-glm-invalid-rope-params (direct & shared)
    const glmBadRope = {
      ...officialGlm,
      text_config: {
        ...officialGlm.text_config,
        rope_parameters: { rope_type: "default", partial_rotary_factor: 0 },
      },
    };
    const p17Direct = parseHfConfig(glmBadRope);
    expect(p17Direct.startupConfigErrors?.map((e) => e.id)).toContain("calc-glm-invalid-rope-params");
    expect(p17Direct.startupConfigErrors?.map((e) => e.id)).not.toContain(
      "calc-rope-partial-rotary-factor-invalid",
    );
    const p17Shared = parseHfConfig(extractStructuralHfConfig(glmBadRope));
    expect(p17Shared.startupConfigErrors?.map((e) => e.id)).toContain("calc-glm-invalid-rope-params");

    // Non-GLM still emits calc-rope-partial-rotary-factor-invalid
    const nonGlmBadRope = parseHfConfig({
      ...validQwen3,
      rope_parameters: { rope_type: "default", partial_rotary_factor: 0 },
    });
    expect(nonGlmBadRope.startupConfigErrors?.map((e) => e.id)).toContain(
      "calc-rope-partial-rotary-factor-invalid",
    );
  });

  it("Round-12 New S4: derives derivedMaxPosition and modelMaxLength per vLLM _get_and_verify_max_len (linear scaled, YaRN/LongRoPE unmultiplied, nested RoPE, round-trip)", () => {
    const qwen3Preset = JSON.parse(
      readFileSync("src/sim/modelspec/presets/Qwen3-8B.config.json", "utf8"),
    ) as Record<string, unknown>;

    // Exact S4 reproducer: Qwen3-8B (40960) + linear factor 2 -> derivedMaxPosition = 81920
    const qwenLinear = {
      ...qwen3Preset,
      rope_parameters: { rope_type: "linear", factor: 2 },
    };
    const s4Direct = parseHfConfig(qwenLinear);
    expect(s4Direct.maxPosition).toBe(40960);
    expect(s4Direct.derivedMaxPosition).toBe(81920);
    const s4Shared = parseHfConfig(extractStructuralHfConfig(qwenLinear));
    expect(s4Shared.derivedMaxPosition).toBe(81920);

    // YaRN / DeepSeek-YaRN / Llama3 are already scaled in max_position_embeddings -> do NOT multiply again
    const yarnSpec = parseHfConfig({
      ...qwen3Preset,
      max_position_embeddings: 131072,
      rope_scaling: { rope_type: "yarn", factor: 4, original_max_position_embeddings: 32768 },
    });
    expect(yarnSpec.derivedMaxPosition).toBe(131072);

    // Flat config with model_max_length=65536 overrides base max_len per model_arch_config_convertor.py#L422 -> 65536 * 2 = 131072
    const flatWithModelMaxLen = {
      ...qwen3Preset,
      rope_parameters: {
        full_attention: null,
        sliding_attention: { rope_type: "linear", factor: 2 },
      },
      model_max_length: 65536,
    };
    expect(parseHfConfig(flatWithModelMaxLen).derivedMaxPosition).toBe(131072);

    // Nested text_config with outer hf_config.model_max_length=65536 keeps text_config base 40960 * 2 = 81920 and modelMaxLength = 65536
    const nestedLinear = {
      model_type: "qwen3",
      architectures: ["Qwen3ForCausalLM"],
      model_max_length: 65536,
      text_config: {
        ...qwen3Preset,
        rope_parameters: {
          full_attention: null,
          sliding_attention: { rope_type: "linear", factor: 2 },
        },
      },
    };
    const nestedDirect = parseHfConfig(nestedLinear);
    expect(nestedDirect.derivedMaxPosition).toBe(81920);
    expect(nestedDirect.modelMaxLength).toBe(65536);
    const nestedShared = parseHfConfig(extractStructuralHfConfig(nestedLinear));
    expect(nestedShared.derivedMaxPosition).toBe(81920);
    expect(nestedShared.modelMaxLength).toBe(65536);

    // LongRoPE defaults maxPosition to original_max_position_embeddings while derivedMaxPosition stays max_position_embeddings
    const longRopeCfg = {
      ...validQwen3,
      max_position_embeddings: 4096,
      original_max_position_embeddings: 2048,
      rope_parameters: { rope_type: "longrope", factor: 2 },
    };
    const longRopeSpec = parseHfConfig(extractStructuralHfConfig(longRopeCfg));
    expect(longRopeSpec.maxPosition).toBe(2048);
    expect(longRopeSpec.derivedMaxPosition).toBe(4096);
  });

  it("parses bundled DSpark draft metadata for DeepSeek-V4.1-Flash and explicit flat/nested dspark configs with lossless compact round-trip", () => {
    const baseV41 = {
      architectures: ["DeepseekV41ForCausalLM"],
      model_type: "deepseek_v41",
      hidden_size: 5120,
      num_hidden_layers: 40,
      num_attention_heads: 64,
      kv_lora_rank: 512,
      q_lora_rank: 1536,
      qk_nope_head_dim: 128,
      qk_rope_head_dim: 64,
      v_head_dim: 128,
      kv_source_layer_ids: [2, 8, 14, 20],
      index_source_layer_ids: [2, 8, 14, 20, 24, 28, 32, 36],
      candidate_source_layer_id: 20,
      compress_ratios: [0, 0, ...Array.from({ length: 18 }, () => 2), ...Array.from({ length: 20 }, () => 1)],
      sliding_window: 128,
      uses_sfa_sparse: true,
      index_topk: 512,
      index_head_dim: 128,
      index_n_heads: 32,
      indexer_kv_dtype: "int8",
      intermediate_size: 13824,
      moe_intermediate_size: 1536,
      n_routed_experts: 384,
      num_experts_per_tok: 6,
      n_shared_experts: 1,
      first_k_dense_replace: 0,
      vocab_size: 129280,
      max_position_embeddings: 163840,
      tie_word_embeddings: false,
      torch_dtype: "bfloat16",
    };

    // Default DeepSeek-V4.1-Flash populates 3-layer DSpark (max 5 tokens) aligned with wiki/concepts/deepseek-v4-1-flash.md
    const v41Default = parseHfConfig(baseV41);
    expect(v41Default.bundledDspark).toBeDefined();
    expect(v41Default.bundledDspark?.numLayers).toBe(3);
    expect(v41Default.bundledDspark?.maxDraftTokens).toBe(5);
    expect(v41Default.bundledDspark?.hidden).toBe(5120);
    expect(v41Default.bundledDspark?.sharesEmbedTokens).toBe(true);
    expect(v41Default.bundledDspark?.sharesLmHead).toBe(true);
    expect(v41Default.bundledDspark?.markovHead).toMatchObject({
      enabled: true,
      rank: 128,
      rankDeclared: false,
      vocabSize: 129280,
      replicatedAcrossTp: true,
    });
    expect(v41Default.bundledDspark?.confidenceHead.enabled).toBe(true);
    expect(v41Default.bundledDspark?.declaredInConfig).toBe(false);
    expect(v41Default.unrecognized).toEqual([]);
    const v41Compact = parseHfConfig(extractStructuralHfConfig(baseV41));
    expect(v41Compact.bundledDspark).toEqual(v41Default.bundledDspark);

    // Explicit flat keys with MoE draft + custom Markov rank
    const v41Explicit = {
      ...baseV41,
      num_dspark_layers: 3,
      dspark_max_draft_tokens: 5,
      dspark_n_routed_experts: 64,
      dspark_num_experts_per_tok: 4,
      dspark_moe_intermediate_size: 1536,
      dspark_n_shared_experts: 1,
      dspark_markov_rank: 256,
      dspark_enable_confidence_head: true,
      dspark_confidence_hidden_size: 512,
    };
    const v41ExpSpec = parseHfConfig(v41Explicit);
    expect(v41ExpSpec.bundledDspark?.declaredInConfig).toBe(true);
    expect(v41ExpSpec.bundledDspark?.evidenceLevel).toBe("C");
    expect(v41ExpSpec.bundledDspark?.mlp).toMatchObject({
      kind: "moe",
      numExperts: 64,
      topK: 4,
      moeIntermediate: 1536,
      numSharedExperts: 1,
    });
    expect(v41ExpSpec.bundledDspark?.markovHead).toMatchObject({
      enabled: true,
      rank: 256,
      rankDeclared: true,
      replicatedAcrossTp: true,
    });
    expect(v41ExpSpec.bundledDspark?.confidenceHead).toMatchObject({
      enabled: true,
      hiddenDim: 512,
      declared: true,
    });
    expect(v41ExpSpec.unrecognized).toEqual([]);
    expect(parseHfConfig(extractStructuralHfConfig(v41Explicit)).bundledDspark).toEqual(
      v41ExpSpec.bundledDspark,
    );

    // Nested dspark_config on dense model + explicit disable via num_dspark_layers: 0
    const nestedDsparkRaw = {
      ...validQwen3,
      dspark_config: {
        num_hidden_layers: 4,
        max_draft_tokens: 6,
        intermediate_size: 6144,
        markov_rank: 64,
        enable_confidence_head: false,
        shares_lm_head: false,
      },
    };
    const nestedDsparkSpec = parseHfConfig(nestedDsparkRaw);
    expect(nestedDsparkSpec.bundledDspark).toMatchObject({
      numLayers: 4,
      maxDraftTokens: 6,
      mlp: { kind: "dense", intermediate: 6144 },
      sharesEmbedTokens: true,
      sharesLmHead: false,
      markovHead: { enabled: true, rank: 64, rankDeclared: true },
      confidenceHead: { enabled: false, declared: true },
      declaredInConfig: true,
    });
    expect(nestedDsparkSpec.unrecognized).toEqual([]);
    expect(parseHfConfig(extractStructuralHfConfig(nestedDsparkRaw)).bundledDspark).toEqual(
      nestedDsparkSpec.bundledDspark,
    );

    const disabledV41 = parseHfConfig({ ...baseV41, num_dspark_layers: 0 });
    expect(disabledV41.bundledDspark).toBeUndefined();
  });

  it("exposes structured isMultimodalTextOnly and visionConfigOmitted flags and round-trips through extractStructuralHfConfig", () => {
    // Plain text model has neither flag
    const plain = parseHfConfig(validQwen3);
    expect(plain.isMultimodalTextOnly).toBeUndefined();
    expect(plain.visionConfigOmitted).toBeUndefined();

    // Nested text_config + vision_config (e.g. official GLM-5.3-Flash / Qwen3-VL)
    const officialGlmRaw = JSON.parse(
      readFileSync("public/experiences/glm-flow/reference/official-config.json", "utf8"),
    ) as unknown;
    const glmSpec = parseHfConfig(officialGlmRaw);
    expect(glmSpec.isMultimodalTextOnly).toBe(true);
    expect(glmSpec.visionConfigOmitted).toBe(true);
    expect(glmSpec.source.note).toBe("text_config 嵌套");
    const glmCompactSpec = parseHfConfig(extractStructuralHfConfig(officialGlmRaw));
    expect(glmCompactSpec.isMultimodalTextOnly).toBe(true);
    expect(glmCompactSpec.visionConfigOmitted).toBe(true);

    // Nested text_config without vision_config
    const textOnlyNested = parseHfConfig({ architectures: ["Wrapped"], text_config: validQwen3 });
    expect(textOnlyNested.isMultimodalTextOnly).toBe(true);
    expect(textOnlyNested.visionConfigOmitted).toBeUndefined();

    // Flat config with top-level vision_config (Qwen2.5-VL layout)
    const flatVl = { ...validQwen3, vision_config: { depth: 32, hidden_size: 1280 } };
    const flatVlSpec = parseHfConfig(flatVl);
    expect(flatVlSpec.isMultimodalTextOnly).toBe(true);
    expect(flatVlSpec.visionConfigOmitted).toBe(true);
    expect(flatVlSpec.unrecognized).toEqual([]);
    const flatVlCompact = parseHfConfig(extractStructuralHfConfig(flatVl));
    expect(flatVlCompact.isMultimodalTextOnly).toBe(true);
    expect(flatVlCompact.visionConfigOmitted).toBe(true);
  });

  it("parses standalone draft model_types without erroneously attaching bundledDspark", () => {
    const dsparkDraft = parseHfConfig({
      model_type: "qwen3_dspark",
      architectures: ["Qwen3DSparkModel"],
      hidden_size: 4096,
      num_hidden_layers: 5,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      intermediate_size: 12288,
      vocab_size: 151936,
      markov_rank: 128,
      enable_confidence_head: true,
    });
    expect(dsparkDraft.numLayers).toBe(5);
    expect(dsparkDraft.bundledDspark).toBeUndefined();
    expect(dsparkDraft.unrecognized).toEqual([]);
  });
});
