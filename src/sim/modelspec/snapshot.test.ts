import { expect, it } from "vitest";
import { analyzeParams } from "./analyze";
import { catalog } from "./catalog";
import { resolveModelFromHfConfigJson } from "./customConfigResolution";
import { evaluateWave3ModelGate } from "./deployCalculator";
import { matchExtendedPresetId, resolveModelFromPreset } from "./modelResolution";
import { parseHfConfig, UnsupportedModelError } from "./parseHfConfig";

it("preserves Qwen3.5 GDN, gated attention and the separate MTP declaration across import and export", () => {
  const q = resolveModelFromPreset("qwen3.5-397b-a17b");
  const spec = q.spec;
  expect(matchExtendedPresetId("/models/Qwen3.5-397B-A17B-W4A8")).toBe(q.presetId);
  expect(spec.layers.filter((l) => l.attention.kind === "linear_kda")).toHaveLength(45);
  expect(spec.layers[0]?.attention).toMatchObject({
    linearVariant: "gdn",
    linearNumValueHeads: 64,
    linearStateDtypeBytes: 4,
  });
  expect(spec.layers[3]?.attention).toMatchObject({
    kind: "gqa",
    outputGate: true,
    qkNorm: true,
    ropeTheta: 10000000,
  });
  expect(spec.numMtpLayers).toBe(1);
  expect(spec.visionConfigOmitted).toBe(true);
  const params = analyzeParams(spec);
  // Text backbone only. Counts independently from the [out,in] projections in Qwen3_5Moe.
  const H = 4096,
    qdim = 8192,
    kvdim = 512;
  const gdn = H * (2 * 2048 + 3 * 8192 + 2 * 64) + 4 * (2 * 2048 + 8192) + 2 * 64 + 128;
  const full = H * (3 * qdim + 2 * kvdim) + 2 * 256;
  const mlp = H * (512 + 1) + 513 * 3 * H * 1024;
  expect(params.total).toBe(2 * 248320 * H + H + 60 * (mlp + 2 * H) + 45 * gdn + 15 * full);
  const copy = resolveModelFromHfConfigJson(q.compactConfigJson!);
  expect(copy.ok && copy.resolved.spec.layers).toEqual(spec.layers);
  expect(copy.ok && copy.resolved.spec.numMtpLayers).toBe(1);
});
it("keeps the vision omission visible for the full GLM snapshot", () => {
  const glm = resolveModelFromPreset("glm-5-3-flash");
  expect(glm.spec.visionConfigOmitted).toBe(true);
  expect(glm.spec.isMultimodalTextOnly).toBe(true);
});
it("distinguishes DeepSeek V3.2 DSA from V3, including CLI paths", () => {
  const m = resolveModelFromPreset("deepseek-v3.2");
  expect(matchExtendedPresetId(m.cliModelHint)).toBe(m.presetId);
  expect(matchExtendedPresetId("deepseek-ai/DeepSeek-V3.2-Exp")).toBeNull();
  expect(m.spec.layers[0]).toMatchObject({
    attention: { kind: "dsa", sparseTopK: 2048 },
    mlp: { kind: "dense" },
  });
  expect(m.spec.layers[3]?.mlp).toMatchObject({ kind: "moe", numExperts: 256, topK: 8 });
});
it("keeps every locked repository addressable by the catalog, command importer and calculator", () => {
  const pinned = catalog.filter((m) => m.origin.revision);
  expect(pinned.length).toBeGreaterThanOrEqual(15);
  for (const m of pinned) {
    expect(m.origin.kind, m.id).toBe("snapshot");
    expect(m.spec.source.url).toContain(m.origin.revision!);
    expect(m.source.cliModelHint).toBe(m.origin.repo);
    expect(matchExtendedPresetId(m.origin.repo)).toBe(m.id);
    expect(
      matchExtendedPresetId(
        "/data/models--" + m.origin.repo!.replace("/", "--") + "/snapshots/" + m.origin.revision,
      ),
    ).toBe(m.id);
    for (const input of [m.id, m.origin.repo]) {
      const result = evaluateWave3ModelGate(input);
      expect(result.ok && result.supportedInWave3 && result.spec, input).toEqual(m.spec);
    }
  }
});
it("does not substitute V4.1 or the teaching model for other V4 checkpoints", () => {
  for (const name of [
    "DeepSeek-V4",
    "DeepSeek-V4.2-Flash",
    "DeepSeek-V4-Unknown",
    "DeepSeek-V3.20",
    "GLM-5.3-Pro",
  ]) {
    expect(matchExtendedPresetId(name), name).toBeNull();
  }
  expect(matchExtendedPresetId("deepseek-ai/DeepSeek-V4-Flash")).not.toBe("deepseek-v4-1-flash");
  expect(matchExtendedPresetId("deepseek-ai/DeepSeek-V4-Pro")).not.toBe("csa2-sparse-mla");
});
it("rejects incomplete PLE and QSA configurations instead of inferring a linear-only model", () => {
  const config = {
    model_type: "qwen4_exp_text",
    hidden_size: 1024,
    num_hidden_layers: 2,
    num_attention_heads: 8,
    intermediate_size: 2048,
    vocab_size: 32000,
    layer_types: ["linear_attention", "full_attention"],
    linear_num_heads: 8,
    linear_head_dim: 128,
    hc_count: 4,
    hc_lowrank: 64,
    ple_layer_ids: [0],
    indexer_compress_ratio: 8,
  };
  expect(() => parseHfConfig(config)).toThrow(UnsupportedModelError);
  expect(() => parseHfConfig({ ...config, model_type: "qwen3_5_text" })).toThrow(/ple_layer_ids/);
});
