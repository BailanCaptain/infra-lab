import { expect, it } from "vitest";
import { analyzeParams, kvBytesPerTokenLayer } from "./analyze";
import { type DeployPlanInput, evaluateDeployFit, evaluateDeployPlan } from "./deployCalculator";
import { extractStructuralHfConfig } from "./extractStructuralHfConfig";
import { buildLayerGraph } from "./graph";
import { parseHfConfig } from "./parseHfConfig";
import { requireSnapshot } from "./presets/snapshots";

const read = (id: string) => requireSnapshot(id).raw;
const spec = (id: string) => parseHfConfig(read(id));
function patch(id: string, c: Record<string, unknown>) {
  const raw = read(id);
  return parseHfConfig({ ...raw, text_config: { ...(raw.text_config as object), ...c } });
}
const plan = (id: string, changes: Partial<DeployPlanInput> = {}) =>
  evaluateDeployPlan({
    model: spec(id),
    cardId: "a3-die64g",
    version: "v0.34.0",
    weightPrecision: "w4a8",
    tpSize: 8,
    dpSize: 8,
    enableEp: true,
    maxModelLen: 32768,
    ...changes,
  });
it.each([
  ["kimi-k2.6", 1026408232448],
  ["kimi-k3", 2779484476000],
  ["kimi-k3.1-pro", 2779663002208],
  ["minimax-m3", 426174572928],
  ["minimax-m3.1-flash", 426186370176],
] as const)("round trips %s against the public weight shapes", (id, total) => {
  const model = spec(id);
  expect(analyzeParams(model).total).toBe(total);
  const slim = parseHfConfig(extractStructuralHfConfig(read(id)));
  expect(slim.layers).toEqual(model.layers);
  expect(slim.numMtpLayers).toBe(0);
  expect(model.unrecognized.filter((k) => k !== "partial_rotary_factor")).toEqual([]);
});
it("tracks independent gates, reduced expert width and one-based K3.1 DSA positions", () => {
  const model = spec("kimi-k3.1-pro");
  expect(model.layers.filter((l) => l.attention.kind === "linear_kda")).toHaveLength(69);
  expect(model.layers.filter((l) => l.attention.kind === "dsa")).toHaveLength(24);
  expect(model.layers[3]?.attention).toMatchObject({
    kind: "dsa",
    indexNumHeads: 32,
    indexHeadDim: 128,
    sparseTopK: 2048,
  });
  expect(model.layers[92]?.attention.kind).toBe("dsa");
  expect(model.layers[1]).toMatchObject({
    attentionResidual: { blockSize: 12 },
    mlp: { routedHidden: 3584, numExperts: 896, topK: 16, numSharedExperts: 2, moeIntermediate: 3072 },
  });
  const ops = buildLayerGraph(model, 1).ops;
  const ws = ops.flatMap((op) => op.weights);
  expect(ws.find((w) => w.id === "g_proj")?.count).toBe(7168 * 96 * 128);
  expect(ws.some((w) => w.id === "kda_g_a")).toBe(false);
  expect(ws.find((w) => w.id === "experts_active")?.count).toBe(16 * 3 * 3584 * 3072);
  const weights = plan("kimi-k3.1-pro", { weightPrecision: "bf16", weightNzMode: 0 }).weightAnatomy;
  expect(weights.routedExpertBytes).toBe(92 * ((896 / 64) * 3 * 3584 * 3072 + 2 * 7168 * 3584) * 2);
});
it("overlays KDA states on MLA pages but reserves independent DSA index pages across PP", () => {
  const mla = 576 * 2,
    index = 128 * 2;
  const page = 128 * Math.ceil((12 * 128 ** 2 * 4 + 3 * 12 * 128 * 3 * 2) / (mla * 128));
  expect(page).toBe(768);
  for (const [id, bytes] of [
    ["kimi-k3", mla],
    ["kimi-k3.1-pro", mla + index],
  ] as const) {
    const q = plan(id).fourQuestions.q2Capacity;
    expect(q).toMatchObject({
      effectiveBlockSize: page,
      linearStatePooledInBlocks: true,
      totalFixedLinearStateBytes: 0,
      kvBytesPerBlock: 24 * bytes * page,
      blocksPerMaxSeq: Math.ceil(32768 / page) + 3,
    });
  }
  const pp = plan("kimi-k3.1-pro", { tpSize: 16, dpSize: 4, ppSize: 2 }).fourQuestions.q2Capacity;
  expect(pp.ppStageSlices).toMatchObject([
    { kvBytesPerBlock: 384 * (12 * mla + 11 * index) },
    { kvBytesPerBlock: 384 * 13 * (mla + index) },
  ]);
});
it("only counts PCP shards on backends that use head parallelism", () => {
  for (const [id, old, modern] of [
    ["glm-5-3-flash", 1152, 384],
    ["kimi-k3.1-pro", 1536, 384],
  ] as const) {
    const opts = { tpSize: 4, dpSize: 4, pcpSize: 4, useV2ModelRunner: true };
    const before = plan(id, { ...opts, version: "v0.30.0" });
    const after = plan(id, opts);
    expect(before.fourQuestions.q2Capacity.effectiveBlockSize).toBe(old);
    expect(after.fourQuestions.q2Capacity.effectiveBlockSize).toBe(modern);
    expect(after.weightAnatomy.attentionBytes).toBeLessThan(before.weightAnatomy.attentionBytes);
  }
  const bad = evaluateDeployFit({
    model: spec("kimi-k3.1-pro"),
    cardId: "a3-die64g",
    version: "v0.34.0",
    tpSize: 16,
    pcpSize: 4,
  });
  expect(bad.blockers.map((f) => f.id)).toContain("calc-kimi-kda-heads");
});
it("validates index coverage, cross-attention flags and latent architecture before graph building", () => {
  const id = "kimi-k3.1-pro";
  const c = read(id).text_config as Record<string, Record<string, unknown>>;
  expect(() => patch(id, { routed_expert_hidden_size: 8192 })).toThrow("routed_expert_hidden_size");
  expect(() => patch(id, { add_cross_attention: true })).toThrow("add_cross_attention");
  expect(() => patch(id, { pruned_heads: { 0: [2] } })).toThrow("pruned_heads");
  expect(() => patch(id, { dsa_config: { ...c.dsa_config, dsa_layers: [4] } })).toThrow("dsa_layers");
  expect(() => patch(id, { linear_attn_config: { ...c.linear_attn_config, kda_layers: [0, 3] } })).toThrow(
    "kda_layers",
  );
  expect(() => patch(id, { linear_attn_config: { ...c.linear_attn_config, kda_layers: [1, 2, 4] } })).toThrow(
    "重复或缺失",
  );
});
it("distinguishes per-layer QK normalization in M2 from per-head M3 and retains a replicated MSA key", () => {
  const m = parseHfConfig({
    model_type: "minimax_m2",
    hidden_size: 3072,
    num_hidden_layers: 2,
    num_attention_heads: 48,
    num_key_value_heads: 8,
    head_dim: 128,
    intermediate_size: 1536,
    num_local_experts: 256,
    num_experts_per_tok: 8,
    vocab_size: 200064,
    max_position_embeddings: 196608,
    attn_type_list: [1, 1],
    use_qk_norm: true,
    qk_norm_type: "per_layer",
    shared_intermediate_size: 0,
    use_routing_bias: true,
  });
  expect(m.layers[0]?.attention.qkNormPerLayer).toBe(true);
  for (const [id, sparse] of [
    ["minimax-m3", 57],
    ["minimax-m3.1-flash", 60],
  ] as const) {
    const model = spec(id);
    expect(model.layers.filter((l) => l.mlp.kind === "dense")).toHaveLength(3);
    expect(model.layers.filter((l) => l.attention.msa)).toHaveLength(sparse);
    expect(model.layers.at(-1)?.mlp).toMatchObject({
      kind: "moe",
      moeIntermediate: 3072,
      routerFp32: true,
      correctionBias: true,
    });
    expect(kvBytesPerTokenLayer(model.layers.at(-1)!.attention, 2)).toBe(2 * 4 * 128 * 2 + 128 * 2);
    // TP > KV heads replicates both the local KV head and the single index key.
    expect(plan(id).fourQuestions.q2Capacity.kvBytesPerBlock).toBe(
      128 * (60 * 2 * 128 * 2 + sparse * 128 * 2),
    );
  }
  expect(() => patch("minimax-m3", { moe_layer_freq: [1, 0] })).toThrow("moe_layer_freq");
  expect(() => patch("minimax-m3.1-flash", { qk_norm_type: "per_layer" })).toThrow("归一化");
});
