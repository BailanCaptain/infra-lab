import { expect, it } from "vitest";
import { analyzeParams, layerParams } from "./analyze";
import { evaluateDeployPlan } from "./deployCalculator";
import { buildLayerGraph } from "./graph";
import { getPresetSpec } from "./presets";

it("matches an independent count of GLM-5.3 Flash replicated mHC, low-rank KDA gates, KPool and router bias", () => {
  const spec = getPresetSpec("glm-5-3-flash");
  const { hidden: h } = spec;
  const s = 4,
    n = 64,
    d = 128,
    width = n * d;
  const hc = 2 * (s * (s + 2) * (s * h + 1) + 3);
  const dense = 3 * h * 12288;
  const moe = h * 288 + 288 + 289 * 3 * h * 2048;
  const kda = 4 * h * width + h * n + 2 * d * (h + width) + 3 * width * 4 + width + n + d;
  const mla = h * 1536 + 1536 + 1536 * 64 * 256 + h * 512 + 512 + 512 * 64 * 512 + 64 * 256 * h;
  const indexer = 1536 * 32 * d + h * (d + 32) + 2 * d + d * (h + 4);
  const expected =
    2 * 154880 * h + h + 45 * (2 * h + hc) + 3 * dense + 42 * moe + 34 * kda + 11 * (mla + indexer);
  const p = analyzeParams(spec);
  expect(p.total).toBe(expected);
  const fixedFp32 = 45 * hc + 42 * 288 + 34 * (n + width) + 11 * (4 * d + 2 * d);
  const plan = evaluateDeployPlan({
    model: spec,
    cardId: "a3-die64g",
    tpSize: 1,
    dpSize: 1,
    weightPrecision: "bf16",
    weightNzMode: 0,
  });
  expect(plan.weightAnatomy.totalPointBytes - plan.weightAnatomy.nzPaddingBytes).toBe(
    2 * expected + 2 * fixedFp32,
  );
  const layer0 = buildLayerGraph(spec, 0);
  expect(
    layer0.ops.find((op) => op.id.endsWith(".linear_attn.gate"))?.weights.reduce((a, w) => a + w.count, 0),
  ).toBe(h * n + 2 * d * (h + width));
  expect(layerParams(spec.layers[3]!, h).find((w) => w.id === "gate_bias")?.count).toBe(288);
});
it("includes both affine terms of the DSA key norm and only the routed layers' correction biases", () => {
  const spec = getPresetSpec("deepseek-v3.2");
  const rows = analyzeParams(spec);
  expect(rows.total).toBe(671877913600 + 61 * 2 * 128 + 58 * 256);
  const plan = evaluateDeployPlan({
    model: spec,
    cardId: "a3-die64g",
    tpSize: 1,
    dpSize: 1,
    weightPrecision: "bf16",
    weightNzMode: 0,
  });
  expect(plan.weightAnatomy.totalPointBytes - plan.weightAnatomy.nzPaddingBytes).toBe(
    2 * rows.total + 2 * 58 * 256,
  );
});
it("uses Qwen3-Next's gated attention, 3:1 GDN schedule and shared gate", () => {
  const spec = getPresetSpec("qwen3-next-80b-a3b-instruct");
  expect(spec.layers.filter((l) => l.attention.linearVariant === "gdn")).toHaveLength(36);
  expect(spec.layers[3]?.attention.outputGate).toBe(true);
  expect(spec.layers[0]?.mlp).toMatchObject({ sharedGate: true });
  const hidden = 2048;
  const full = hidden * (3 * 4096 + 2 * 512) + 2 * 256;
  const gdn = hidden * (2 * 2048 + 3 * 4096 + 2 * 32) + 4 * (4096 + 4096) + 2 * 32 + 128;
  const ff = 513 * 3 * hidden * 512 + 513 * hidden;
  expect(analyzeParams(spec).total).toBe(
    2 * 151936 * hidden + hidden + 12 * full + 36 * gdn + 48 * (ff + 2 * hidden),
  );
});
