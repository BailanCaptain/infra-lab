import { expect, it } from "vitest";
import { CALIBRATION_CONFIGS } from "../pareto/a3/calibrationFixtures";
import { analyzeKvPerToken, analyzeParams } from "./analyze";
import { evaluateDeployPlan } from "./deployCalculator";
import { extractStructuralHfConfig } from "./extractStructuralHfConfig";
import { parseHfConfig } from "./parseHfConfig";
import qwen from "./presets/Qwen3.5-397B-A17B.config.json";
import type { ModelSpec } from "./types";

const glm52 = CALIBRATION_CONFIGS["GLM-5.2"];
const glm53 = CALIBRATION_CONFIGS["GLM-5.3"];

const plan = (model: ModelSpec, ppSize = 1, k = 0) =>
  evaluateDeployPlan({
    model,
    cardId: "a3-die64g",
    version: "v0.34.0",
    weightPrecision: "w4a8",
    tpSize: 4,
    dpSize: 2,
    ppSize,
    enableEp: true,
    maxModelLen: 32768,
    maxNumBatchedTokens: 8192,
    maxNumSeqs: 64,
    ...(k ? { speculativeConfig: { method: "mtp", num_speculative_tokens: k } } : {}),
  }).fourQuestions;

it("projects 45 GDN plus 15 full attention layers onto Qwen3.5-397B ranks and accounts for the draft only on the last one", () => {
  const spec = parseHfConfig(qwen);
  const bytesPerToken = 2 * 256 * 2;
  const gdnPage = 16 * 128 ** 2 * 4 + (16 + 2 * 4) * 128 * 3 * 2;
  const block = 128 * Math.ceil(gdnPage / (128 * bytesPerToken));
  expect(block).toBe(1152);
  const slot = bytesPerToken * block;
  for (const k of [0, 1]) {
    const q = plan(spec, 1, k);
    expect(q.q1Fit.blockers).toEqual([]);
    const blocksPerMaxSeq = Math.ceil(32768 / block) + 3 * (1 + k);
    expect(q.q2Capacity).toMatchObject({
      effectiveBlockSize: block,
      kvBytesPerBlock: (15 + k) * slot,
      linearStatePooledInBlocks: true,
      totalFixedLinearStateBytes: 0,
      blocksPerMaxSeq,
    });
    expect(plan(spec, 2, k).q2Capacity.ppStageSlices).toMatchObject([
      { kvBytesPerBlock: 8 * slot, blocksPerMaxSeq },
      { kvBytesPerBlock: (8 + k) * slot, blocksPerMaxSeq },
    ]);
  }
});

it.each([glm52, glm53])("accounts for 21 index layers and 57 consumers in $model_type", (cfg) => {
  const spec = parseHfConfig(cfg);
  const owners = spec.layers.filter((l) => l.attention.reusedIndexFrom === undefined).map((l) => l.index);
  expect(owners).toEqual([0, 1, ...Array.from({ length: 19 }, (_, i) => 2 + i * 4)]);
  expect(spec.layers[77]?.attention.reusedIndexFrom).toBe(74);
  const compact = parseHfConfig(extractStructuralHfConfig(cfg));
  expect(compact.layers.map((l) => l.attention)).toEqual(spec.layers.map((l) => l.attention));
  expect(analyzeParams(spec).total).toBe(743377019904);
  const bytes = 78 * 1152 + 21 * 256;
  expect(analyzeKvPerToken(spec, 2).bytesPerToken).toBe(bytes);
  expect(plan(spec).q2Capacity.kvBytesPerBlock).toBe(128 * bytes);
  expect(plan(spec, 1, 1).q2Capacity.kvBytesPerBlock).toBe(128 * (bytes + 1152 + 256));
  expect(plan(spec, 2).q1Fit.blockers.map((f) => f.id)).toContain("calc-index-cache-pp");
  expect(() => parseHfConfig({ ...cfg, index_topk_freq: 2 })).toThrow(/indexer_types/);
  expect(() => parseHfConfig({ ...cfg, index_topk_pattern: "S".repeat(78) })).toThrow(/index_topk_pattern/);
});
