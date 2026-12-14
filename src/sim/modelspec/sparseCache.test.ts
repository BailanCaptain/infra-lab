import { expect, it } from "vitest";
import { analyzeKvPerToken, indexerBytesPerTokenLayer, kvBytesPerTokenLayer } from "./analyze";
import { getCatalogModel } from "./catalog";
import { evaluateDeployPlan } from "./deployCalculator";
import { globalKvLayout } from "./pdPayload";

const model = getCatalogModel("glm-5.2")!;
const a = model.spec.layers[0]!.attention;
const plan = (card: "auto" | "int8") =>
  evaluateDeployPlan({
    model: model.spec,
    cardId: "a3-die64g",
    tpSize: 16,
    enableEp: true,
    weightPrecision: "w8a8_dynamic",
    version: "v0.34.0",
    kvCacheDtype: card,
  });
it("sparse C8 packs FP32 scales per 128 latent elements, leaving RoPE at two bytes", () => {
  const indexed = { ...a, kvLoraRank: 512, qkRopeHeadDim: 64 };
  expect(kvBytesPerTokenLayer(indexed, 1)).toBe(656 + indexerBytesPerTokenLayer(indexed));
  expect(kvBytesPerTokenLayer({ ...indexed, reusedIndexFrom: 0 }, 1)).toBe(656);
  expect(kvBytesPerTokenLayer({ ...indexed, reusedIndexFrom: 0, qkRopeHeadDim: 0 }, 1)).toBe(528);
  expect(kvBytesPerTokenLayer({ ...indexed, reusedIndexFrom: 0 }, 2)).toBe(1152);
  expect(kvBytesPerTokenLayer({ ...indexed, kind: "mla" }, 1)).toBe(640);
});
it("counts the embedded SFA scale vector identically in capacity and P/D payload, without duplicating shared indices", () => {
  const p = plan("int8"),
    f = plan("auto");
  const latent = a.kvLoraRank! + 2 * a.qkRopeHeadDim! + (4 * a.kvLoraRank!) / 128;
  const indices = model.spec.layers.reduce((b, l) => b + indexerBytesPerTokenLayer(l.attention), 0);
  const expected = model.spec.numLayers * latent + indices;
  expect(p.wave4Arch.mla!.latentBytesPerTokenPerLayer).toBe(latent);
  expect(p.fourQuestions.q2Capacity.kvBytesPerTokenPerRank).toBe(expected);
  expect(globalKvLayout(p, 1).kvBytesPerTokenGlobal).toBe(expected);
  expect(analyzeKvPerToken(model.spec, 1).perLayer.reduce((n, v) => n + v.bytes, 0)).toBe(expected);
  expect(f.fourQuestions.q2Capacity.kvBytesPerTokenPerRank - expected).toBe(
    model.spec.numLayers * (a.kvLoraRank! - (4 * a.kvLoraRank!) / 128),
  );
});

it("does not approve unaligned sparse C8 latent dimensions", () => {
  const unaligned = {
    ...model.spec,
    layers: model.spec.layers.map((l) => ({ ...l, attention: { ...l.attention, kvLoraRank: 504 } })),
  };
  const result = evaluateDeployPlan({
    model: unaligned,
    cardId: "a3-die64g",
    tpSize: 16,
    weightPrecision: "w8a8_dynamic",
    kvCacheDtype: "int8",
  });
  expect(result.fourQuestions.q1Fit.blockers.map((b) => b.id)).toContain("calc-sparse-c8-tile");
});
