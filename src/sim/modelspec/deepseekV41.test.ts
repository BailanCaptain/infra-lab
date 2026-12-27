import { expect, it } from "vitest";
import { analyzeKvPerToken, analyzeParams, indexerBytesPerTokenLayer } from "./analyze";
import { groupedTensors } from "./deepseekV41";
import { evaluateDeployPlan } from "./deployCalculator";
import { extractStructuralHfConfig } from "./extractStructuralHfConfig";
import { buildLayerGraph } from "./graph";
import { parseQuantModelDescription, resolveModelFromPreset } from "./modelResolution";
import { parseHfConfig } from "./parseHfConfig";
import config from "./presets/DeepSeek-V4.1-Flash.config.json";

const spec = parseHfConfig(config);
const totalRows = 384006168 + 384016682;
const shape = analyzeParams(spec);

it("reconciles the 552B text backbone and separate 196B Engram embeddings with the published shapes", () => {
  // Independent count of the named tensors in inference/model.py at 314113f8.
  const params = (id: string) => shape.items.find((x) => x.id === id)?.count;
  expect(params("engram_tables")).toBe(totalRows * 256);
  expect(params("layers.experts_active")).toBe(40 * 6 * 3 * 5120 * 2304);
  expect(params("layers.experts_idle")).toBe(40 * 378 * 3 * 5120 * 2304);
  const expertsAndRouter = 40 * (385 * 3 * 5120 * 2304 + 5122 * 384);
  const attention =
    40 * (5120 * 1280 + 1280 + 1280 * 64 * 512 + 5120 * 512 + 512 + 64 * 512 * 1024 + 5120 * 8 * 1024 + 64);
  const norms = (40 * 2 + 1) * 5120;
  const mhc = 40 * 2 * (24 * (4 * 5120 + 1) + 3);
  const indexer = 8 * (1280 * 32 * 128 + 5120 * 32) + 4 * (512 * 128 + 128);
  const compressor = 3 * (2 * 512 * 5120 + 512) + 512 * 5120 + 512;
  const engramProjection = 2 * (24 * 256 * 5120 * 5 + 4 * 5120 * 2);
  const text =
    expertsAndRouter + attention + norms + mhc + indexer + compressor + engramProjection + 2 * 129280 * 5120;
  expect(text).toBe(551880835184);
  expect(shape.total).toBe(text + totalRows * 256);
  expect(shape.items.reduce((sum, x) => sum + x.count, 0)).toBe(shape.total);
  expect(spec.bundledDspark).toMatchObject({ numLayers: 3, maxDraftTokens: 5 });
  expect(spec.visionConfigOmitted).toBe(true);
  const compact = parseHfConfig(extractStructuralHfConfig(config));
  expect(compact.engram).toEqual(spec.engram);
  expect(compact.layers).toEqual(spec.layers);
  expect(analyzeParams(compact)).toEqual(shape);
  expect(resolveModelFromPreset("deepseek-v4-1-flash").spec.layers).toEqual(spec.layers);
});

it("uses the Ascend INT8 index with one FP16 scale per row for the A3 logical payload", () => {
  const source = spec.layers[2]!.attention;
  expect(indexerBytesPerTokenLayer(source)).toBe(128 + 2);
  expect(analyzeKvPerToken(spec).bytesPerToken).toBe((512 * 2 + 128 + 2) * (3 / 2 + 1));
});

it("distinguishes local windows, global KV sources, reindex and reuse in a single model graph", () => {
  expect(spec.layers.filter((l) => l.attention.isKvSource).map((l) => l.index)).toEqual([2, 8, 14, 20]);
  const indexers: number[] = [];
  for (const l of spec.layers) {
    const g = buildLayerGraph(spec, l.index);
    const weights = g.ops.flatMap((n) => n.weights);
    expect(weights.reduce((sum, w) => sum + w.count, 0)).toBe(shape.perLayer[l.index]!.total);
    expect(JSON.stringify(g)).not.toMatch(/undefined|NaN/);
    if (weights.some((w) => w.id === "dsa_indexer")) indexers.push(l.index);
  }
  expect(indexers).toEqual([2, 8, 14, 20, 24, 28, 32, 36]);
  const names = (index: number) => buildLayerGraph(spec, index).ops.map((x) => x.name);
  expect(names(0)).toContain("滑窗 KV");
  expect(names(2)).toContain("稀疏索引");
  expect(names(24)).toContain("重新索引");
  expect(names(25)).toContain("复用索引");
  expect(names(1)).toContain("Engram");
  expect(names(14)).toContain("Engram");
  expect(names(31)).not.toContain("Engram");
});

it("charges the full shared embedding tables to the host and conserves resident weights on every PP stage", () => {
  const plan = evaluateDeployPlan({
    model: spec,
    cardId: "a3-die64g",
    version: "v0.34.0",
    tpSize: 4,
    dpSize: 4,
    enableEp: true,
    weightPrecision: "w4a8",
    engramCpuOffload: true,
    maxModelLen: 8192,
  });
  expect(plan.weightAnatomy.engramHostDramBytes).toBe(totalRows * 256 * 2);
  expect(plan.weightAnatomy.engramNpuBytes).toBe(0);
  expect(plan.weightAnatomy.totalPointBytes).toBe(plan.stages[2].pointEstimateBytes);
  expect(plan.weightAnatomy.totalPointBytes / 2 ** 30).toBeGreaterThan(15);
  expect(plan.weightAnatomy.totalPointBytes / 2 ** 30).toBeLessThan(32);
  const desc = parseQuantModelDescription(
    JSON.stringify({
      "model.layers.0.attn.wq_a.weight": "W8A8",
      "model.layers.0.attn.wq_b.weight": "W8A8",
      "model.layers.0.attn.wkv.weight": "FLOAT",
      "model.layers.0.attn.wo_a.weight": "FLOAT",
      "model.layers.0.attn.wo_b.weight": "W8A8",
      "model.layers.1.engram.wkv.weight": "W8A8",
    }),
  );
  expect(desc?.precisionMap?.mappedModuleCount).toBe(6);
});

it("rejects inconsistent source layers, output groups and physical table sizes", () => {
  const custom = (override: object) => () =>
    parseHfConfig({ ...config, text_config: { ...config.text_config, ...override } });
  expect(custom({ engram_num_embeddings: [384006168] })).toThrow(/engram/);
  expect(custom({ engram_num_embeddings: [1.5, 100] })).toThrow(/engram/);
  expect(custom({ o_groups: 7 })).toThrow(/o_groups/);
  expect(custom({ index_source_layer_ids: [0, 2, 8, 14, 20] })).toThrow(/index_source/);
});

it("replicates the index projections per Rank and rejects TP wider than the output groups", () => {
  for (const tp of [1, 2, 4, 8]) {
    const items = groupedTensors(spec.layers[2]!, spec.hidden, tp);
    expect(items.find((t) => t.id === "dsa_indexer")?.count).toBe(1280 * 32 * 128);
    expect(items.find((t) => t.id === "index_weight")?.count).toBe(5120 * 32);
    expect(items.find((t) => t.id === "o_a")?.count).toBe((64 * 512 * 1024) / tp);
  }
  const bad = evaluateDeployPlan({
    model: spec,
    cardId: "a3-die64g",
    weightPrecision: "w4a8",
    tpSize: 16,
    enableEp: true,
  });
  expect(bad.fourQuestions.q1Fit.blockers.map((x) => x.id)).toContain("calc-v41-output-groups");
});

it("counts the input projection of the first DSpark layer once, with the configured target layers", () => {
  const draft = (ids: number[]) =>
    evaluateDeployPlan({
      model: parseHfConfig({
        ...config,
        text_config: { ...config.text_config, dspark_target_layer_ids: ids },
      }),
      cardId: "a3-die64g",
      tpSize: 4,
      dpSize: 4,
      weightPrecision: "bf16",
      weightNzMode: 0,
      enableEp: true,
      speculativeConfig: { method: "dspark", num_speculative_tokens: 5 },
    });
  const full = draft([37, 38, 39]);
  const less = draft([38, 39]);
  expect(full.spec.bundledDspark?.targetLayerIds).toEqual([37, 38, 39]);
  expect(full.weightAnatomy.specDraftBytes - less.weightAnatomy.specDraftBytes).toBe((5120 * 5120 * 2) / 4);
  expect(full.stages[2].pointEstimateBytes - less.stages[2].pointEstimateBytes).toBe((5120 * 5120 * 2) / 4);
  expect(() => draft([40])).toThrow(/dspark_target_layer_ids/);
});
