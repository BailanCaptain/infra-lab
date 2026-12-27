import { expect, it } from "vitest";
import { catalog, getCatalogModel } from "./catalog";
import { evaluateDeployPlan } from "./deployCalculator";
import { draftParameters, getCatalogDraftLayerCount, resolveCatalogLayerSpec } from "./draftWeights";
import { buildLayerGraph, logicalOutput } from "./graph";
import { buildLayerExecution } from "./layerExecution";
import { parseHfConfig } from "./parseHfConfig";
import { expertPlacement, rankLocation } from "./placement";

it.each(catalog.map((m) => [m.name, m] as const))(
  "accounts for every parameter once in each %s layer and leaves no orphan outputs",
  (_, model) => {
    for (const layer of model.spec.layers) {
      const graph = buildLayerGraph(model.spec, layer.index);
      const weights = graph.ops.flatMap((op) => op.weights);
      const ids = new Set<string>();
      const links = new Set<string>();
      for (const op of graph.ops) {
        if (ids.has(op.id) || op.inputs.some((k) => !ids.has(k))) throw new Error(op.id);
        const out = logicalOutput(op, 4);
        if ((op.output.includes("T ×") && !op.output.endsWith("≤K")) !== Boolean(out))
          throw Error(model.id + " " + op.id + " " + op.output);
        ids.add(op.id);
        for (const k of op.inputs) links.add(k);
      }
      expect([...ids].filter((k) => !links.has(k))).toEqual([graph.ops.at(-1)!.id]);
      expect(weights.reduce((s, w) => s + w.count, 0)).toBe(model.params.perLayer[layer.index]?.total);
      expect(weights.filter((w) => w.active).reduce((s, w) => s + w.count, 0)).toBe(
        model.params.perLayer[layer.index]?.active,
      );
    }
  },
);

it("handles an unseen MQA model without matching its name or layer count", () => {
  const spec = parseHfConfig({
    model_type: "llama",
    hidden_size: 384,
    num_attention_heads: 6,
    num_key_value_heads: 1,
    vocab_size: 2048,
    intermediate_size: 512,
    num_hidden_layers: 7,
  });
  const graph = buildLayerGraph(spec, 6);
  expect(graph.attention).toBe("MQA");
  expect(graph.kvBytesPerToken).toBe(256);
  expect(graph.ops.at(-1)?.output).toBe("T × 384");
  expect(() => buildLayerGraph(spec, 7)).toThrow();
});

it("maps routed experts to the right pipeline stage, physical card and die", () => {
  const model = catalog[0]!.spec;
  const config = {
    model,
    cardId: "a3-die64g" as const,
    weightPrecision: "w4a8" as const,
    enableEp: true,
    tpSize: 4,
    dpSize: 2,
  };
  const plan = evaluateDeployPlan(config);
  const mapping = expertPlacement(plan, 0);
  expect(mapping.rankFor?.(211)).toBe(3);
  expect(mapping.rangeFor?.(3)).toEqual({ start: 192, end: 255 });
  expect(rankLocation(plan, 3)).toMatchObject({ node: 0, card: 1, die: 1, dp: 0, tp: 3 });
  const pipelined = evaluateDeployPlan({ ...config, ppSize: 2 });
  const last = expertPlacement(pipelined, 59);
  expect(last.rankFor?.(211)).toBe(7);
  expect(last.rankFor?.(511)).toBe(15);
  expect(last.rangeFor?.(3)).toBeNull();
  for (const i of [0, 59]) {
    const ep = expertPlacement(pipelined, i);
    for (let expert = 0; expert < 512; expert++) {
      const rank = ep.rankFor!(expert);
      const range = ep.rangeFor!(rank)!;
      if (expert < range.start || expert > range.end) throw Error("inconsistent EP mapping");
    }
  }
  expect(
    expertPlacement(evaluateDeployPlan({ ...config, enableEplb: true, numRedundantExperts: 16 }), 0).reason,
  ).toMatch(/EPLB/);
});

it("counts each logical axis and preserves bounds without inventing KV history", () => {
  function inspect(id: string, layer: number) {
    const { spec } = catalog.find((x) => x.id === id)!;
    const graph = buildLayerGraph(spec, layer);
    return (key: string, tokens = 4) =>
      logicalOutput(graph.ops.find((x) => x.id.endsWith("." + key))!, tokens);
  }
  const qwen = inspect("qwen3.5-397b-a17b", 0);
  expect(qwen("linear_attn.qkv")).toMatchObject({ dims: [4, 12288], entries: 49152 });
  expect(qwen("mlp.router")).toMatchObject({ entries: 40, unit: "次路由" });
  expect(qwen("mlp.experts")).toMatchObject({ dims: [4, 10, 4096], entries: 163840 });
  for (const n of [-1, 0, 0.3, NaN, Number.MAX_SAFE_INTEGER]) expect(qwen("output", n)).toBeNull();
  const dense = inspect("qwen3-8b", 1);
  expect(dense("self_attn.kv")).toMatchObject({ dims: [2, 4, 8, 128], entries: 8192 });
  expect(dense("self_attn.cache")).toBeNull();
  const ds = inspect("deepseek-v4-1-flash", 14);
  for (const id of ["input", "engram", "residual.attn", "output"])
    expect(ds(id)).toMatchObject({ dims: [4, 4, 5120], entries: 81920 });
  expect(ds("input_layernorm")).toMatchObject({ dims: [4, 5120], entries: 20480 });
  expect(ds("self_attn.index")).toMatchObject({ upperBound: true, entries: 2048 });
});

it("Point 4(b) & 4(c): resolves GLM-5.3-Flash MTP L45 and DeepSeek-V4.1 DSpark draft layers without mutating backbone, and tags exact 20 VLM presets", () => {
  const glm = getCatalogModel("glm-5-3-flash")!;
  expect(glm.spec.numLayers).toBe(45);
  expect(glm.spec.layers).toHaveLength(45);
  expect(getCatalogDraftLayerCount(glm.spec)).toBe(1);

  const l45 = resolveCatalogLayerSpec(glm.spec, 45);
  expect(l45).not.toBeNull();
  expect(l45!.isDraft).toBe(true);
  expect(l45!.draftKind).toBe("mtp");
  expect(l45!.layer.index).toBe(45);

  const g45 = buildLayerGraph(glm.spec, 45);
  expect(g45.index).toBe(45);
  expect(g45.isDraft).toBe(true);
  expect(g45.draftKind).toBe("mtp");
  expect(g45.ops.length).toBeGreaterThanOrEqual(8);
  expect(glm.spec.layers).toHaveLength(45);
  expect(() => buildLayerGraph(glm.spec, 46)).toThrow();
  const g45TotalParams = g45.ops.flatMap((op) => op.weights).reduce((sum, w) => sum + w.count, 0);
  expect(g45TotalParams).toBe(draftParameters(glm.spec));
  expect(g45TotalParams).toBe(7_432_592_416);

  const exec45 = buildLayerExecution(glm.spec, 45, {
    phase: "decode",
    prefillTokens: 512,
    decodeBatch: 8,
    tp: 4,
    ep: 4,
    weightBytes: 2,
    kvBytes: 2,
  });
  expect(exec45.layerIndex).toBe(45);
  expect(exec45.steps.length).toBeGreaterThan(0);

  const glmPlan = evaluateDeployPlan({
    model: glm.spec,
    cardId: "a3-die64g",
    tpSize: 4,
    ppSize: 2,
    enableEp: true,
    weightPrecision: "w8a8_dynamic",
  });
  const ep45 = expertPlacement(glmPlan, 45);
  expect(ep45.reason).toBeUndefined();
  expect(ep45.pp).toBe(1);
  expect(ep45.rankFor?.(0)).toBe(4);
  expect(ep45.rangeFor?.(4)).toEqual({ start: 0, end: 71 });
  expect(ep45.rangeFor?.(0)).toBeNull();

  // DeepSeek-V4.1 bundled DSpark draft layers
  const v41 = getCatalogModel("deepseek-v4-1-flash")!;
  const dsDraftCount = getCatalogDraftLayerCount(v41.spec);
  expect(dsDraftCount).toBeGreaterThanOrEqual(1);
  const dsDraft = buildLayerGraph(v41.spec, v41.spec.numLayers);
  expect(dsDraft.isDraft).toBe(true);
  expect(dsDraft.draftKind).toBe("dspark");

  // Exact 20 VLM catalog presets carry visionConfigOmitted === true
  const vlmPresets = catalog.filter((m) => m.spec.visionConfigOmitted);
  expect(vlmPresets).toHaveLength(20);
});
