import { describe, expect, it } from "vitest";
import deepseekV4FlashRaw from "../../modelspec/__fixtures__/deepseek-v4-flash.json";
import { getCatalogModel } from "../../modelspec/catalog";
import { evaluateDeployPlan, WAVE4_DEMO_PRESETS } from "../../modelspec/deployCalculator";
import { parseHfConfig } from "../../modelspec/parseHfConfig";
import { diagnoseClockSupport, unsupportedClock } from "./clockSupport";

const base = {
  cardId: "a3-die64g",
  version: "v0.34.0",
  maxModelLen: 16384,
  maxNumBatchedTokens: 8192,
  maxNumSeqs: 64,
} as const;

describe("diagnoseClockSupport", () => {
  it("returns null for supported single-node A3 models including GLM-5.3-Flash mHC and Qwen3.5", () => {
    const qwen = evaluateDeployPlan({
      ...base,
      model: "Qwen3.5-397B-A17B",
      tpSize: 4,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w4a8",
    });
    expect(diagnoseClockSupport(qwen)).toBeNull();
    expect(unsupportedClock(qwen)).toBeUndefined();

    const glm = evaluateDeployPlan({
      ...base,
      model: "GLM-5.3-Flash",
      tpSize: 16,
      dpSize: 1,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
    });
    expect(diagnoseClockSupport(glm)).toBeNull();
  });

  it("pinpoints exact unmodeled mechanisms per model instead of bundling unrelated features", () => {
    const engram = evaluateDeployPlan({
      ...base,
      model: WAVE4_DEMO_PRESETS.find((p) => p.id === "engram-conditional")!.config,
      tpSize: 2,
      dpSize: 2,
      weightPrecision: "bf16",
    });
    const dEngram = diagnoseClockSupport(engram)!;
    expect(dEngram.summary).toBe("尚未覆盖条件嵌入搬运、压缩 KV 和多流残差");
    expect(dEngram.category).toBe("architecture");
    expect(dEngram.missingMechanisms.map((m) => m.id)).toEqual(["engram_offload"]);
    expect(dEngram.headline).not.toContain("压缩 KV");
    expect(dEngram.headline).not.toContain("多流");

    const v4Flash = evaluateDeployPlan({
      ...base,
      model: parseHfConfig(deepseekV4FlashRaw),
      tpSize: 16,
      dpSize: 1,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
    });
    const dV4 = diagnoseClockSupport(v4Flash)!;
    expect(dV4.summary).toBe("尚未覆盖条件嵌入搬运、压缩 KV 和多流残差");
    expect(dV4.missingMechanisms.map((m) => m.id)).toEqual(["v4_compressed_kv", "v4_stream_mixer"]);
    expect(dV4.headline).not.toContain("条件记忆");

    const v41 = evaluateDeployPlan({
      ...base,
      model: getCatalogModel("deepseek-v4-1-flash-1017")!.spec,
      tpSize: 4,
      dpSize: 4,
      enableEp: true,
      weightPrecision: "w4a8",
    });
    const dV41 = diagnoseClockSupport(v41)!;
    expect(dV41.summary).toBe("尚未覆盖条件嵌入搬运、压缩 KV 和多流残差");
    expect(dV41.missingMechanisms.map((m) => m.id)).toEqual([
      "engram_offload",
      "v41_ced_shared_kv",
      "v4_stream_mixer",
    ]);
    const ced = dV41.missingMechanisms.find((m) => m.id === "v41_ced_shared_kv")!;
    expect(ced.detail).toContain("4 层为 KV 源层");
    expect(ced.detail).toContain("34 层跨层复用");
    expect(ced.detail).toContain("2 层为纯本地滑窗");
    expect(dV41.coveredBackbone.length).toBeGreaterThan(0);
    expect(dV41.rulerModels.every((r) => !!getCatalogModel(r.id))).toBe(true);

    const qwen4 = evaluateDeployPlan({
      ...base,
      model: getCatalogModel("qwen4-35b-a3b")!.spec,
      tpSize: 2,
      dpSize: 1,
      enableEp: true,
      weightPrecision: "bf16",
    });
    const dQwen4 = diagnoseClockSupport(qwen4)!;
    expect(dQwen4.missingMechanisms.map((m) => m.id)).toEqual([
      "ple_ngram",
      "lowrank_hyper_connection",
      "qsa_compressed_index",
    ]);
    const qsa = dQwen4.missingMechanisms.find((m) => m.id === "qsa_compressed_index")!;
    expect(qsa.detail).toContain("4:1");
    expect(qsa.detail).toContain("Top-2048");
    expect(qsa.detail).not.toContain("undefined");

    const minimax = evaluateDeployPlan({
      ...base,
      model: getCatalogModel("minimax-m3.1-flash")!.spec,
      tpSize: 16,
      dpSize: 1,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
    });
    const dM3 = diagnoseClockSupport(minimax)!;
    expect(dM3.summary).toBe("缺少当前稀疏索引或跨层残差的执行成本");
    expect(dM3.missingMechanisms.map((m) => m.id)).toEqual(["msa_block_sparse"]);
    const msa = dM3.missingMechanisms.find((m) => m.id === "msa_block_sparse")!;
    expect(msa.detail).toContain("128");
    expect(msa.detail).toContain("Top-16");
    expect(msa.detail).not.toContain("undefined");

    const hy4 = evaluateDeployPlan({
      ...base,
      model: getCatalogModel("hy4")!.spec,
      tpSize: 16,
      dpSize: 1,
      enableEp: true,
      weightPrecision: "w4a8",
    });
    expect(diagnoseClockSupport(hy4)!.missingMechanisms.map((m) => m.id)).toEqual(["ihc_stream_mixer"]);

    const hy4Flash = evaluateDeployPlan({
      ...base,
      model: getCatalogModel("hy4-flash")!.spec,
      tpSize: 8,
      dpSize: 1,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
    });
    expect(diagnoseClockSupport(hy4Flash)!.missingMechanisms.map((m) => m.id)).toEqual([
      "engram_offload",
      "ihc_stream_mixer",
      "compressed_sparse_index",
    ]);
  });

  it("offers actionable quick fixes for configuration blockers on supported architectures", () => {
    const a2 = evaluateDeployPlan({
      ...base,
      cardId: "a2-64g",
      model: "Qwen3-8B",
      tpSize: 1,
      weightPrecision: "bf16",
    });
    expect(diagnoseClockSupport(a2)?.quickFixes.map((f) => f.kind)).toEqual(["switch_a3"]);

    const specPlan = evaluateDeployPlan({
      ...base,
      model: "Qwen3-8B",
      tpSize: 1,
      weightPrecision: "bf16",
      numSpecTokens: 2,
      speculativeConfig: { method: "ngram", num_speculative_tokens: 2 },
    });
    expect(diagnoseClockSupport(specPlan)?.quickFixes.map((f) => f.kind)).toEqual(["disable_speculation"]);

    const dsTwoNode = evaluateDeployPlan({
      ...base,
      model: getCatalogModel("deepseek-v3.2")!.spec,
      tpSize: 16,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
    });
    const dDs = diagnoseClockSupport(dsTwoNode)!;
    expect(dDs.category).toBe("topology");
    expect(dDs.quickFixes.map((f) => f.kind)).toEqual(["single_node_w4a8"]);

    const huge = evaluateDeployPlan({
      ...base,
      model: getCatalogModel("kimi-k3.1-pro")!.spec,
      tpSize: 16,
      dpSize: 4,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
    });
    const dHuge = diagnoseClockSupport(huge)!;
    expect(dHuge.category).toBe("topology");
    expect(dHuge.quickFixes).toEqual([]);
  });

  it("never advertises a config quick-fix that would still fail on an unmodeled architecture", () => {
    const v41OnA2 = evaluateDeployPlan({
      ...base,
      cardId: "a2-64g",
      model: getCatalogModel("deepseek-v4-1-flash-1017")!.spec,
      tpSize: 4,
      dpSize: 4,
      enableEp: true,
      weightPrecision: "w4a8",
    });
    const d = diagnoseClockSupport(v41OnA2)!;
    expect(d.category).toBe("hardware");
    expect(d.quickFixes).toEqual([]);
    expect(d.missingMechanisms.length).toBeGreaterThan(0);
  });

  it("never claims unsupported precision or topology inside coveredBackbone", () => {
    const fp16 = evaluateDeployPlan({
      ...base,
      model: "Qwen3-8B",
      tpSize: 2,
      weightPrecision: "fp16",
    });
    const dFp16 = diagnoseClockSupport(fp16)!;
    expect(dFp16.category).toBe("precision");
    expect(dFp16.coveredBackbone.join(" ")).not.toContain("FP16");

    const pp2 = evaluateDeployPlan({
      ...base,
      model: "Qwen3-8B",
      tpSize: 2,
      ppSize: 2,
      weightPrecision: "bf16",
    });
    const dPp2 = diagnoseClockSupport(pp2)!;
    expect(dPp2.category).toBe("parallelism");
    expect(dPp2.coveredBackbone.join(" ")).not.toContain("HCCL");
  });
});
