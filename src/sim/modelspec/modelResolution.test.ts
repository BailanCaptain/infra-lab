import { describe, expect, it } from "vitest";
import { analyzeParams } from "./analyze";
import { catalog, getCatalogModel } from "./catalog";
import { parseDraftModelConfigJson, resolveModelFromHfConfigJson } from "./customConfigResolution";
import {
  EXTENDED_MODEL_PRESETS,
  inferSkeletonFromModelPath,
  isFloatPrecisionToken,
  matchExtendedPresetId,
  parseQuantModelDescription,
  resolveEstimatedSkeletonFromPath,
  resolveModelFromPreset,
  resolveModelFromQuickSkeleton,
  tryResolveModelFromHint,
} from "./modelResolution";
import { ascendSupport } from "./support";
import { matrixRepos } from "./support/identity";

describe("modelResolution: 三阶模型权重解析 (L1 / L2 / L3)", () => {
  it("L1 扩展预设覆盖 Qwen / DeepSeek / GLM / HY4 / Kimi / MiniMax 旗舰模型并拒绝占位符、已下线旧模型与未登记路径", () => {
    expect(EXTENDED_MODEL_PRESETS.length).toBe(18);

    expect(matchExtendedPresetId("Qwen/Qwen3-8B")).toBe("qwen3-8b");
    expect(matchExtendedPresetId("/data/weights/Qwen3-32B-W8A8")).toBe("qwen3-32b");
    expect(matchExtendedPresetId("/models/Qwen4-35B-A3B/snapshots/abcdef1234")).toBe("qwen4-35b-a3b");
    expect(matchExtendedPresetId("deepseek-ai/DeepSeek-V3")).toBe("deepseek-v3-mla");
    expect(matchExtendedPresetId("deepseek-ai/DeepSeek-V3.2")).toBe("deepseek-v3.2");
    expect(matchExtendedPresetId("deepseek-ai/DeepSeek-V4.1-Flash-1214")).toBe("deepseek-v4-1-flash-1214");
    expect(resolveModelFromPreset("deepseek-v3.2").cliModelHint).toBe("deepseek-ai/DeepSeek-V3.2");
    expect(matchExtendedPresetId("/srv/models/GLM-5.3-Flash")).toBe("glm-5-3-flash");
    expect(matchExtendedPresetId("zai-org/GLM-5.4")).toBe("glm-5.4");
    expect(matchExtendedPresetId("tencent/HY4")).toBe("hy4");
    expect(matchExtendedPresetId("tencent/Hy4-flash")).toBe("hy4-flash");
    expect(matchExtendedPresetId("DeepseekV3ForCausalLM")).toBe("deepseek-v3-mla");
    expect(matchExtendedPresetId("DeepseekV41ForCausalLM")).toBe("deepseek-v4-1-flash");
    expect(matchExtendedPresetId("Glm5NextForConditionalGeneration")).toBe("glm-5-3-flash");

    // Excluded / retired entries resolve to null (handled via L2 config.json, L3 skeleton, or LEGACY_PRESET_REDIRECTS)
    expect(matchExtendedPresetId("mistralai/Mistral-Large-4-1T-A52B")).toBeNull();
    expect(matchExtendedPresetId("openbmb/MiniCPM5-15B-A2.5B")).toBeNull();
    expect(matchExtendedPresetId("openbmb/MiniCPM-V-4.7-35B-A3B")).toBeNull();
    expect(matchExtendedPresetId("Qwen/Qwen3-14B")).toBeNull();
    expect(matchExtendedPresetId("deepseek-ai/DeepSeek-R1")).toBeNull();
    expect(matchExtendedPresetId("/data/weights/Qwen2.5-72B-Instruct-W8A8")).toBeNull();
    expect(matchExtendedPresetId("/models/Qwen2.5-32B-Instruct/snapshots/abcdef1234")).toBeNull();
    expect(matchExtendedPresetId("deepseek-ai/DeepSeek-R1-Distill-Qwen-32B")).toBeNull();
    expect(matchExtendedPresetId("meta-llama/Llama-3.1-70B-Instruct")).toBeNull();
    expect(matchExtendedPresetId("meta-llama/Llama-3.1-8B-Instruct")).toBeNull();

    // Reject placeholders, env vars, and unregistered multimodal VL/Omni models
    expect(matchExtendedPresetId("$MODEL_PATH")).toBeNull();
    expect(matchExtendedPresetId("<model-path>")).toBeNull();
    expect(matchExtendedPresetId("Qwen/Qwen2.5-VL-72B-Instruct")).toBeNull();
    expect(matchExtendedPresetId("Qwen/Qwen2.5-Omni-7B")).toBeNull();
    expect(matchExtendedPresetId("/internal/my-custom-ckpt-v2")).toBeNull();

    const rQwen4 = resolveModelFromPreset("qwen4-35b-a3b");
    expect(rQwen4.tier).toBe("preset");
    expect(rQwen4.confidence).toBe("matched-preset");
    expect(rQwen4.needsWeightConfirmation).toBe(false);
    expect(analyzeParams(rQwen4.spec).total / 1e9).toBeCloseTo(55.5, 0);

    const r8 = tryResolveModelFromHint("Qwen/Qwen3-8B");
    expect(r8?.presetId).toBe("qwen3-8b");
    expect(r8?.spec.maxPosition).toBe(40960);
  });

  it("L2 解析 HF config.json 与可选 quant_model_description.json 混合精度提示", () => {
    const cfg = JSON.stringify({
      model_type: "llama",
      hidden_size: 4096,
      num_hidden_layers: 32,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      intermediate_size: 14336,
      vocab_size: 128256,
      max_position_embeddings: 65536,
      torch_dtype: "bfloat16",
    });
    const quantDesc = JSON.stringify({
      model_quant_type: "W8A8_DYNAMIC",
      "model.layers.0.self_attn.q_proj": "W8A8_DYNAMIC",
      "model.layers.0.mlp.gate_proj": "W8A8_DYNAMIC",
      lm_head: "FLOAT",
    });

    const res = resolveModelFromHfConfigJson(cfg, {
      cliModelHint: "/internal/company-8b",
      quantDescriptionJson: quantDesc,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.resolved.tier).toBe("hf-config-json");
      expect(res.resolved.confidence).toBe("exact-config");
      expect(res.resolved.needsWeightConfirmation).toBe(false);
      expect(res.resolved.quantHint?.suggestedPrecision).toBe("w8a8_dynamic");
      expect(res.resolved.quantHint?.floatModuleCount).toBe(1);
      expect(res.resolved.quantHint?.quantizedModuleCount).toBe(2);
      expect(res.resolved.quantHint?.mixedPrecisionNote).toContain("混合精度");
    }

    expect(parseQuantModelDescription("not-json")).toBeNull();
    const bad = resolveModelFromHfConfigJson("{bad");
    expect(bad.ok).toBe(false);
  });

  it("L3 最小骨架估算器覆盖 dense / moe / mla-moe / hybrid-kda 并诚实标记 skeleton-estimate", () => {
    const dense = resolveModelFromQuickSkeleton({
      displayName: "Internal-70B",
      totalParamsB: 70,
      numLayers: 80,
      hiddenSize: 8192,
      numAttentionHeads: 64,
      numKvHeads: 8,
      archKind: "dense",
    });
    expect(dense.tier).toBe("quick-skeleton");
    expect(dense.confidence).toBe("skeleton-estimate");
    expect(dense.needsWeightConfirmation).toBe(true);
    const denseParamsB = analyzeParams(dense.spec).total / 1e9;
    expect(denseParamsB).toBeGreaterThan(65);
    expect(denseParamsB).toBeLessThan(76);

    const mlaMoe = resolveModelFromQuickSkeleton({
      totalParamsB: 671,
      numLayers: 61,
      hiddenSize: 7168,
      numAttentionHeads: 128,
      numKvHeads: 128,
      archKind: "mla-moe",
      numExperts: 256,
      numExpertsPerTok: 8,
      numSharedExperts: 1,
      kvLoraRank: 512,
      qkRopeHeadDim: 64,
    });
    expect(mlaMoe.spec.layers[0]?.attention.kind).toBe("mla");
    expect(mlaMoe.spec.layers[0]?.mlp.kind).toBe("moe");
    expect(analyzeParams(mlaMoe.spec).total / 1e9).toBeGreaterThan(600);

    const kda = resolveModelFromQuickSkeleton({
      totalParamsB: 16,
      numLayers: 32,
      hiddenSize: 4096,
      numAttentionHeads: 32,
      numKvHeads: 8,
      archKind: "hybrid-kda",
    });
    expect(kda.spec.layers.some((l) => l.attention.kind === "linear_kda")).toBe(true);
    expect(kda.spec.layers.some((l) => l.attention.kind === "gqa")).toBe(true);

    // P3 regression: activeParamsB drives derived numExperts when numExperts is omitted
    const moeDerivedExperts = resolveModelFromQuickSkeleton({
      totalParamsB: 235,
      activeParamsB: 22,
      numLayers: 94,
      hiddenSize: 4096,
      numAttentionHeads: 64,
      numKvHeads: 4,
      archKind: "moe",
      numExpertsPerTok: 8,
    });
    const firstMlp = moeDerivedExperts.spec.layers[0]?.mlp;
    expect(firstMlp?.kind).toBe("moe");
    if (firstMlp?.kind === "moe") {
      expect(firstMlp.numExperts).toBeGreaterThanOrEqual(64);
      expect(firstMlp.numExperts).toBeLessThanOrEqual(256);
    }
  });

  it("未知内网路径线索猜骨架：覆盖 7B/8B/14B/32B/70B/72B/235B/671B、moe/mla/qwen/deepseek/llama 与 910b 过滤", () => {
    const g72 = inferSkeletonFromModelPath("/mnt/nfs/corp-llm-72b-v2-ckpt");
    expect(g72).not.toBeNull();
    expect(g72?.detectedParamsB).toBe(72);
    expect(g72?.archKind).toBe("dense");
    expect(g72?.shortLabel).toBe("72B");
    expect(g72?.evidenceTag).toBe("[I]");
    const r72 = resolveEstimatedSkeletonFromPath("/mnt/nfs/corp-llm-72b-v2-ckpt");
    expect(r72?.tier).toBe("quick-skeleton");
    expect(r72?.confidence).toBe("skeleton-estimate");
    expect(r72?.needsWeightConfirmation).toBe(true);
    expect(r72?.estimationBadge).toContain("[I]");
    const r72ParamsB = analyzeParams(r72!.spec).total / 1e9;
    expect(r72ParamsB).toBeGreaterThan(66);
    expect(r72ParamsB).toBeLessThan(78);

    // Must NOT mistake Ascend 910b directory name as 910B model
    const g910bPath = inferSkeletonFromModelPath("/mnt/910b/corp-llm-72b-v2-ckpt");
    expect(g910bPath?.detectedParamsB).toBe(72);
    expect(inferSkeletonFromModelPath("/mnt/910b/my-secret-ckpt")).toBeNull();

    // Small / medium dense scales + family vocab cues
    const g7 = inferSkeletonFromModelPath("/data/qwen-finance-7b-sft");
    expect(g7?.detectedParamsB).toBe(7);
    expect(g7?.archKind).toBe("dense");
    expect(g7?.skeleton.vocabSize).toBe(152064);

    const g8Llama = inferSkeletonFromModelPath("/data/custom-llama-8b-chat");
    expect(g8Llama?.detectedParamsB).toBe(8);
    expect(g8Llama?.skeleton.vocabSize).toBe(128256);

    const g14 = inferSkeletonFromModelPath("/models/corp-14b-instruct");
    expect(g14?.detectedParamsB).toBe(14);
    expect(g14?.skeleton.numLayers).toBe(40);

    const g32 = inferSkeletonFromModelPath("/models/corp-32b-v1");
    expect(g32?.detectedParamsB).toBe(32);
    expect(g32?.skeleton.numLayers).toBe(64);

    const g70Llama = inferSkeletonFromModelPath("/models/fin-llama-70b");
    expect(g70Llama?.detectedParamsB).toBe(70);
    expect(g70Llama?.skeleton.vocabSize).toBe(128256);

    // 235B MoE & active param extraction
    const g235 = inferSkeletonFromModelPath("/mnt/nfs/internal-235b-a22b-moe");
    expect(g235?.detectedParamsB).toBe(235);
    expect(g235?.detectedActiveParamsB).toBe(22);
    expect(g235?.archKind).toBe("moe");
    expect(g235?.shortLabel).toBe("235B MoE");
    const r235 = resolveEstimatedSkeletonFromPath("/mnt/nfs/internal-235b-a22b-moe");
    expect(r235?.spec.layers[0]?.mlp.kind).toBe("moe");

    // 671B MLA + DeepSeek cue
    const g671 = inferSkeletonFromModelPath("/mnt/nfs/corp-deepseek-671b-mla-ckpt");
    expect(g671?.detectedParamsB).toBe(671);
    expect(g671?.archKind).toBe("mla-moe");
    expect(g671?.shortLabel).toBe("671B MLA+MoE");
    const r671 = resolveEstimatedSkeletonFromPath("/mnt/nfs/corp-deepseek-671b-mla-ckpt");
    expect(r671?.spec.layers[0]?.attention.kind).toBe("mla");
    expect(r671?.spec.layers[0]?.mlp.kind).toBe("moe");
    expect(analyzeParams(r671!.spec).total / 1e9).toBeGreaterThan(600);

    // Mixtral-style 8x7B MoE
    const g8x7 = inferSkeletonFromModelPath("/models/corp-8x7b-chat");
    expect(g8x7?.archKind).toBe("moe");
    expect(g8x7?.skeleton.numExperts).toBe(8);

    // Reject multimodal, placeholders, pure env vars, and opaque paths without scale clues
    expect(inferSkeletonFromModelPath("Qwen/Qwen2.5-VL-72B-Instruct")).toBeNull();
    expect(inferSkeletonFromModelPath("Qwen/Qwen2.5-Omni-7B")).toBeNull();
    expect(inferSkeletonFromModelPath("<model-path>")).toBeNull();
    expect(inferSkeletonFromModelPath("$MODEL_PATH")).toBeNull();
    expect(inferSkeletonFromModelPath("/internal/my-custom-ckpt-v2")).toBeNull();
  });

  it("parseQuantModelDescription 提取结构化 QuantPrecisionMap（含逐层回退、MLA/MoE 专家混合计数与 group_size）", () => {
    expect(isFloatPrecisionToken("FLOAT")).toBe(true);
    expect(isFloatPrecisionToken("bf16")).toBe(true);
    expect(isFloatPrecisionToken("FP16")).toBe(true);
    expect(isFloatPrecisionToken("W8A8_DYNAMIC")).toBe(false);
    expect(isFloatPrecisionToken(undefined)).toBe(false);

    const moeQuantDesc = JSON.stringify({
      model_quant_type: "W4A8_DYNAMIC",
      group_size: 128,
      version: "1.0.0",
      "model.embed_tokens.weight": "FLOAT",
      "lm_head.weight": "FLOAT",
      // Layer 0: fully FLOAT sensitive first layer
      "model.layers.0.self_attn.q_a_proj.weight": "FLOAT",
      "model.layers.0.self_attn.q_b_proj.weight": "FLOAT",
      "model.layers.0.self_attn.kv_a_proj_with_mqa.weight": "FLOAT",
      "model.layers.0.self_attn.kv_b_proj.weight": "FLOAT",
      "model.layers.0.self_attn.o_proj.weight": "FLOAT",
      "model.layers.0.mlp.gate_proj.weight": "FLOAT",
      "model.layers.0.mlp.up_proj.weight": "FLOAT",
      "model.layers.0.mlp.down_proj.weight": "FLOAT",
      "model.layers.0.input_layernorm.weight": "FLOAT",
      // Layer 3: MoE layer with mixed W8A8_DYNAMIC attention + partial-FLOAT routed experts + shared experts
      "model.layers.3.self_attn.q_a_proj.weight": "W8A8_DYNAMIC",
      "model.layers.3.self_attn.q_b_proj.weight": "W8A8_DYNAMIC",
      "model.layers.3.self_attn.kv_a_proj_with_mqa.weight": "FLOAT",
      "model.layers.3.self_attn.kv_b_proj.weight": "W8A8_DYNAMIC",
      "model.layers.3.self_attn.o_proj.weight": "W8A8_DYNAMIC",
      "model.layers.3.self_attn.o_proj.input_scale": "W8A8_DYNAMIC",
      "model.layers.3.mlp.gate.weight": "FLOAT",
      "model.layers.3.mlp.shared_experts.gate_proj.weight": "W8A8_DYNAMIC",
      "model.layers.3.mlp.shared_experts.up_proj.weight": "W8A8_DYNAMIC",
      "model.layers.3.mlp.shared_experts.down_proj.weight": "FLOAT",
      "model.layers.3.mlp.experts.0.gate_proj.weight": "FLOAT",
      "model.layers.3.mlp.experts.0.up_proj.weight": "FLOAT",
      "model.layers.3.mlp.experts.0.down_proj.weight": "FLOAT",
      "model.layers.3.mlp.experts.1.gate_proj.weight": "W4A8_DYNAMIC",
      "model.layers.3.mlp.experts.1.up_proj.weight": "W4A8_DYNAMIC",
      "model.layers.3.mlp.experts.1.down_proj.weight": "W4A8_DYNAMIC",
      "model.layers.3.mlp.experts.2.gate_proj.weight": "W4A8_DYNAMIC",
      "model.layers.3.mlp.experts.2.up_proj.weight": "W4A8_DYNAMIC",
      "model.layers.3.mlp.experts.2.down_proj.weight": "W4A8_DYNAMIC",
    });

    const hint = parseQuantModelDescription(moeQuantDesc);
    expect(hint).not.toBeNull();
    expect(hint?.suggestedPrecision).toBe("w4a8");
    const pm = hint?.precisionMap;
    expect(pm).toBeDefined();
    expect(pm?.modelQuantType).toBe("W4A8_DYNAMIC");
    expect(pm?.groupSize).toBe(128);
    expect(pm?.topLevel).toEqual({ embed_tokens: "FLOAT", lm_head: "FLOAT" });
    expect(pm?.mappedLayerCount).toBe(2);
    expect(pm?.fullyFloatLayers).toEqual([0]);
    expect(pm?.floatFallbackLayers).toEqual([0, 3]);
    expect(pm?.layers[0]?.floatFraction).toBe(1);
    expect(pm?.layers[0]?.modules).toMatchObject({
      q_a_proj: "FLOAT",
      q_b_proj: "FLOAT",
      kv_a_proj_with_mqa: "FLOAT",
      kv_b_proj: "FLOAT",
      o_proj: "FLOAT",
      "mlp.gate_proj": "FLOAT",
      "mlp.up_proj": "FLOAT",
      "mlp.down_proj": "FLOAT",
    });
    expect(pm?.layers[3]?.modules).toMatchObject({
      q_a_proj: "W8A8_DYNAMIC",
      kv_a_proj_with_mqa: "FLOAT",
      "mlp.router": "FLOAT",
      experts: "W4A8_DYNAMIC",
      shared_experts: "W8A8_DYNAMIC",
      "shared_experts.down_proj": "FLOAT",
    });
    expect(pm?.layers[3]?.expertTotalCount).toBe(9);
    expect(pm?.layers[3]?.expertPrecisionCounts).toEqual({ FLOAT: 3, W4A8_DYNAMIC: 6 });
    expect(pm?.layers[3]?.sharedExpertTotalCount).toBe(3);
    expect(pm?.layers[3]?.sharedExpertPrecisionCounts).toEqual({ W8A8_DYNAMIC: 2, FLOAT: 1 });
    // Layer 3 mapped modules: 5 attn (1 FLOAT, 4 quant) + 1 router (FLOAT) + 3 shared (1 FLOAT, 2 quant) + 9 experts (3 FLOAT, 6 quant) = 18 (6 FLOAT, 12 quant)
    expect(pm?.layers[3]?.floatCount).toBe(6);
    expect(pm?.layers[3]?.quantizedCount).toBe(12);
    expect(pm?.layers[3]?.floatFraction).toBeCloseTo(6 / 18, 6);

    // resolveModelFromHfConfigJson threads quantPrecisionMap onto ResolvedModelSource
    const cfg = JSON.stringify({
      model_type: "llama",
      hidden_size: 4096,
      num_hidden_layers: 4,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      intermediate_size: 14336,
      vocab_size: 128256,
      torch_dtype: "bfloat16",
    });
    const resolved = resolveModelFromHfConfigJson(cfg, { quantDescriptionJson: moeQuantDesc });
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.resolved.quantPrecisionMap).toEqual(pm);
    }

    // P3 #7: MTP eh_proj role & fused MoE experts.w13_weight / experts.w2_weight keys
    const mtpFusedQuantDesc = JSON.stringify({
      model_quant_type: "W8A8_DYNAMIC",
      "model.layers.61.eh_proj.weight": "FLOAT",
      "model.layers.61.self_attn.q_a_proj.weight": "W8A8_DYNAMIC",
      "model.layers.61.mlp.experts.w13_weight": "W8A8_DYNAMIC",
      "model.layers.61.mlp.experts.w2_weight": "W8A8_DYNAMIC",
    });
    const mtpHint = parseQuantModelDescription(mtpFusedQuantDesc);
    expect(mtpHint?.precisionMap?.layers[61]?.modules).toMatchObject({
      eh_proj: "FLOAT",
      q_a_proj: "W8A8_DYNAMIC",
      experts: "W8A8_DYNAMIC",
    });
    expect(mtpHint?.precisionMap?.layers[61]?.expertTotalCount).toBe(2);
    expect(mtpHint?.precisionMap?.layers[61]?.expertPrecisionCounts).toEqual({ W8A8_DYNAMIC: 2 });
    expect(mtpHint?.precisionMap?.layers[61]?.floatCount).toBe(1);
    expect(mtpHint?.precisionMap?.layers[61]?.quantizedCount).toBe(3);
  });

  it("parseDraftModelConfigJson 解析独立草稿模型 config.json 并给出清晰报错", () => {
    const dsparkJson = JSON.stringify({
      model_type: "qwen3_dspark",
      architectures: ["Qwen3DSparkModel"],
      hidden_size: 4096,
      num_hidden_layers: 5,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      intermediate_size: 12288,
      vocab_size: 151936,
      torch_dtype: "bfloat16",
    });
    const okDspark = parseDraftModelConfigJson(dsparkJson);
    expect(okDspark.ok).toBe(true);
    if (okDspark.ok) {
      expect(okDspark.draft.draftArchHint).toBe("dspark");
      expect(okDspark.draft.displayName).toBe("Qwen3DSparkModel");
      expect(okDspark.draft.spec.numLayers).toBe(5);
      expect(okDspark.draft.spec.hidden).toBe(4096);
      expect(okDspark.draft.compactConfigJson.length).toBeGreaterThan(20);
    }

    const eagleJson = JSON.stringify({
      model_type: "llama",
      architectures: ["LlamaForCausalLMEagle3"],
      hidden_size: 4096,
      num_hidden_layers: 1,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      intermediate_size: 14336,
      vocab_size: 128256,
      torch_dtype: "bfloat16",
    });
    const okEagle = parseDraftModelConfigJson(eagleJson, { displayName: "Llama3-Eagle3" });
    expect(okEagle.ok).toBe(true);
    if (okEagle.ok) {
      expect(okEagle.draft.draftArchHint).toBe("eagle");
      expect(okEagle.draft.displayName).toBe("Llama3-Eagle3");
    }

    const emptyRes = parseDraftModelConfigJson("   ");
    expect(emptyRes.ok).toBe(false);
    if (!emptyRes.ok) expect(emptyRes.error).toContain("为空");

    const badJsonRes = parseDraftModelConfigJson("{invalid");
    expect(badJsonRes.ok).toBe(false);
    if (!badJsonRes.ok) expect(badJsonRes.error).toContain("合法 JSON");

    const arrayRes = parseDraftModelConfigJson("[1, 2]");
    expect(arrayRes.ok).toBe(false);
    if (!arrayRes.ok) expect(arrayRes.error).toContain("JSON 对象");

    const unsupportedRes = parseDraftModelConfigJson(JSON.stringify({ model_type: "unknown_arch" }));
    expect(unsupportedRes.ok).toBe(false);
    if (!unsupportedRes.ok) expect(unsupportedRes.error).toContain("解析失败");
  });

  it("目录包含 18 个唯一模型，且 Qwen4-35B-A3B / Hy4 / Hy4-Flash 身份映射与支持度正确", () => {
    expect(catalog).toHaveLength(18);
    expect(new Set(catalog.map((m) => m.id)).size).toBe(18);

    expect(matrixRepos("Qwen4-35B-A3B (Experimental)")).toEqual(["Qwen/Qwen4-35B-A3B"]);
    expect(matrixRepos("Hy4")).toEqual(["tencent/HY4"]);
    expect(matrixRepos("Hy4-Flash")).toEqual(["tencent/Hy4-flash"]);
    expect(matrixRepos("Hy4-preview (Experimental)")).toEqual([]);

    const qwen4 = getCatalogModel("qwen4-35b-a3b")!;
    expect(qwen4).toBeDefined();
    const basePool = {
      cardId: "a3-die64g" as const,
      instanceCount: 1,
      weightPrecision: "bf16" as const,
      kvCacheDtype: "auto" as const,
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
      cudagraphMode: "PIECEWISE" as const,
    };
    expect(ascendSupport(qwen4, "main", basePool, false).state).toBe("experimental");
    expect(ascendSupport(qwen4, "main", { ...basePool, cardId: "950dt-128g" }, false).state).toBe(
      "experimental",
    );
    expect(ascendSupport(qwen4, "v0.34.0", basePool, false).state).toBe("unknown");
  });
});
