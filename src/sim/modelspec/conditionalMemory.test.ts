import { expect, it } from "vitest";
import { conditionalMemory } from "./conditionalMemory";
import { evaluateDeployPlan } from "./deployCalculator";
import { getAscendCalcCard } from "./deployCards";
import { parseQuantModelDescription } from "./modelResolution";
import { parseHfConfig } from "./parseHfConfig";
import { computePpLayerRange } from "./placement";
import deepseek from "./presets/DeepSeek-V4.1-Flash.config.json";
import qwen from "./presets/Qwen3.8-Flash-Next.config.json";

const card = getAscendCalcCard("a3-die64g");
const spec = parseHfConfig(qwen);
const ds = parseHfConfig(deepseek);
const codes = 51_200_245_760;
const model = {
  model: spec,
  cardId: card.id,
  version: "v0.34.0",
  weightPrecision: "w4a8",
  tpSize: 8,
  enableEp: true,
  maxModelLen: 32768,
} as const;
const base = { spec: ds, tp: 4, pp: 1, dp: 4, pcp: 1, card, cpuOffload: true, share: true };
const prefix = "model.language_model.ple_embedding.ngram_embedding.shard_";
const desc = (description: Record<string, string>) =>
  parseQuantModelDescription(JSON.stringify(description))?.precisionMap;

it("keeps group-32 PLE scales in local HBM even when DP shares the host table", () => {
  const quantPrecisionMap = desc({
    [prefix + "0.quant_type"]: "INT8_SYM",
    [prefix + "1.quant_type"]: "INT8_SYM",
  });
  const out = evaluateDeployPlan({ ...model, dpSize: 2, quantPrecisionMap });
  const instead = evaluateDeployPlan({ ...model, dpSize: 2 });
  expect(out.weightAnatomy.engramHostDramBytes).toBe(codes);
  expect(out.weightAnatomy.engramNpuBytes).toBe(((codes / 32) * 4) / 8);
  expect(out.weightAnatomy.totalPointBytes - instead.weightAnatomy.totalPointBytes).toBe(
    ((codes / 32) * 4) / 8,
  );
  expect(out.stages[2].pointEstimateBytes).toBe(out.weightAnatomy.totalPointBytes);
  const mx = desc({ [prefix + "0.weight"]: "W8A8_MXFP8" });
  expect(
    conditionalMemory({
      ...base,
      spec,
      card: getAscendCalcCard("950dt-128g"),
      tables: mx?.conditionalTables,
    })?.stageBytes.get(0),
  ).toBe(codes / 32 / 4);
  expect(instead.weightAnatomy.engramHostDramBytes).toBe(codes * 2);
  expect(instead.weightAnatomy.engramNpuBytes).toBe(0);
});

it("blocks conflicting PLE descriptions independently of key order and ignores general quantization labels", () => {
  const entries = [
    [prefix + "0.weight", "W8A8_MXFP8"],
    [prefix + "1.quant_type", "INT8_SYM"],
  ];
  for (const list of [entries, [...entries].reverse()]) {
    const quantPrecisionMap = desc(Object.fromEntries(list));
    expect(
      evaluateDeployPlan({ ...model, quantPrecisionMap }).fourQuestions.q1Fit.blockers.map((b) => b.id),
    ).toContain("calc-conditional-table-layout");
  }
  expect(
    desc({ model_quant_type: "W4A8", "model.layers.1.engram.wkv.weight": "W8A8" })?.conditionalTables,
  ).toBeUndefined();
});

it("accounts for Engram codes plus scales and avoids duplicating a remote PP stage", () => {
  const tables = desc({
    "layers.1.engram.embed.weight": "MXFP8",
    "model.layers.14.engram.embed.weight": "MXFP8",
  })?.conditionalTables;
  const a = 384006168 * 256,
    b = 384016682 * 256;
  expect(conditionalMemory({ ...base, tables })?.hostPeak).toBe(((a + b) * 36) / 32);
  expect(conditionalMemory({ ...base, tables, card: getAscendCalcCard("950dt-128g") })?.hostPeak).toBe(
    ((a + b) * 33) / 32,
  );
  const split = conditionalMemory({ ...base, tables, pp: 4, tp: 16, dp: 1 });
  expect(split?.hostPeak).toBe((b * 36) / 32);
  expect(split?.issues[0]).toContain("24 个哈希头");
  const resident = conditionalMemory({ ...base, tables, pp: 4, tp: 8, dp: 1, cpuOffload: false });
  expect(resident?.hostPeak).toBe(0);
  expect(resident?.stageBytes.get(0)).toBe((a * 36) / 32 / 8);
  expect(resident?.stageBytes.get(1)).toBe((b * 36) / 32 / 8);
  expect(resident?.stageBytes.has(2)).toBe(false);
  expect(resident?.issues).toEqual([]);
});

it("matches independent rank-by-rank private placement, including partial nodes and local DP limits", () => {
  for (const tp of [1, 2, 4, 6, 8, 16, 24])
    for (const dp of [1, 2, 3, 5, 18])
      for (const pp of [1, 2, 3, 4, 7])
        for (const pcp of [1, 2]) {
          const lane = tp * pcp;
          const localDp = dp === 2 && lane * pp <= 16 ? 1 : undefined;
          const nodeLimit = localDp ? pp * lane : 16;
          const nodes: number[] = [];
          for (let r = 0; r < dp * pp * lane; r++) {
            const node = Math.floor(r / nodeLimit);
            if (Math.floor(r / lane) % pp === 0) nodes[node] = (nodes[node] ?? 0) + (codes * 2) / tp;
          }
          const actual = conditionalMemory({ ...base, spec, tp, pp, dp, pcp, share: false, localDp });
          expect(actual?.hostPeak).toBe(Math.ceil(Math.max(...nodes.filter(Boolean))));
        }
});
it("distributes leftover layers backwards from the penultimate stage", () => {
  for (let total = 1; total <= 96; total++)
    for (let pp = 1; pp <= Math.min(total, 24); pp++) {
      const counts = Array<number>(pp).fill(Math.floor(total / pp));
      for (let i = 0; i < total % pp; i++) counts[pp - 2 - i]!++;
      const calculated = counts.map((_, i) => computePpLayerRange(total, pp, i));
      expect(calculated.map((s) => s.layerCount)).toEqual(counts);
      expect(
        calculated.flatMap((s) => Array.from({ length: s.layerCount }, (_, i) => s.startLayer + i)),
      ).toEqual(Array.from({ length: total }, (_, i) => i));
    }
});
