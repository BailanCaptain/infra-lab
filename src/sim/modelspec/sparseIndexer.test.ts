import { expect, it } from "vitest";
import type { AscendTargetVersion } from "../rules/types";
import { indexerBytesPerTokenLayer } from "./analyze";
import { getCatalogModel } from "./catalog";
import { evaluateDeployPlan } from "./deployCalculator";
import { parseQuantModelDescription } from "./modelResolution";
import { bindCheckpoint, checkpoints } from "./modelslim";
import { globalKvLayout } from "./pdPayload";

function weights(id: string, label: string) {
  const m = getCatalogModel(id)!;
  return bindCheckpoint(m, checkpoints(m).find((e) => e.label === label)!.revision);
}
function example(id: string, version: AscendTargetVersion, label = "W8A8C8", int8 = true) {
  const m = weights(id, label);
  return evaluateDeployPlan({
    model: m.spec,
    version,
    cardId: "a3-die64g",
    weightPrecision: "w8a8_dynamic",
    tpSize: 16,
    enableEp: true,
    quantPrecisionMap: m.source.quantPrecisionMap,
    ...(int8 ? { indexerKvDtype: "int8" as const } : {}),
    kvCacheDtype: "int8",
  });
}
it("retains the projection tag independent of an explicit indexer cache rollback", () => {
  const p = "model.layers.0.self_attn.indexer.";
  const dict = { [p + "wq_b.weight"]: "W8A8_DYNAMIC", [p + "quant_type"]: "FLOAT" };
  for (const d of [dict, Object.fromEntries(Object.entries(dict).reverse())]) {
    const map = parseQuantModelDescription(JSON.stringify(d))!.precisionMap!;
    expect(map.sparseIndexer).toEqual({ 0: { projection: "W8A8_DYNAMIC", cache: "FLOAT" } });
    expect(map.layers[0]!.modules.indexer).toBe("W8A8_DYNAMIC");
    expect(map.mappedModuleCount).toBe(1);
  }
});
it.each([
  ["glm-5.2", "v0.30.0", 16],
  ["glm-5.2", "v0.34.0", 16],
  ["glm-5.3", "v0.30.0", 16],
  ["glm-5.3", "v0.32.0rc", 16],
  ["glm-5.3", "v0.34.0", 21],
  ["glm-5.3", "main", 21],
] as const)("checks A3 indexer layout for %s on %s", (id, version, n) => {
  const s = example(id, version),
    off = example(id, version, "W8A8C8", false);
  const owning = s.spec.layers.filter((l) => l.attention.reusedIndexFrom === undefined);
  expect(owning).toHaveLength(21);
  expect(owning.filter((l) => indexerBytesPerTokenLayer(l.attention) === 130)).toHaveLength(n);
  expect(off.spec.layers.filter((l) => indexerBytesPerTokenLayer(l.attention) === 130)).toHaveLength(0);
  expect(s.fourQuestions.q2Capacity.kvBytesPerTokenPerRank).toBe(78 * 656 + 21 * 256 - n * 126);
  expect(globalKvLayout(off, 1).kvBytesPerTokenGlobal - globalKvLayout(s, 1).kvBytesPerTokenGlobal).toBe(
    n * 126,
  );
  expect(s.inputSummary.indexerKvDtype).toBe("int8");
});
it("does not shrink the index cache just because the projections have static W8A8 weights", () => {
  const s = example("glm-5.2", "v0.34.0", "W8A8");
  expect(s.spec.layers.reduce((n, l) => n + indexerBytesPerTokenLayer(l.attention), 0)).toBe(21 * 256);
  expect(s.fourQuestions.q1Fit.warnings.some((w) => w.id === "calc-indexer-c8-empty")).toBe(true);
});
