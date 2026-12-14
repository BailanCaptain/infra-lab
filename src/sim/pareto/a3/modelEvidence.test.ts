import { expect, it } from "vitest";
import { catalog } from "../../modelspec/catalog";
import { corpus } from "./corpus";
import { modelEvidence, publicModelName } from "./evidence";

const model = (name: string) => catalog.find((m) => m.name === name)!;

it("catalog coverage follows the serving corpus, not just the dual-version capacity sweep", () => {
  const glm = model("GLM-5.2");
  const result = modelEvidence(glm);
  expect(result.a3).toMatchObject({ points: 40, related: 0 });
  expect(result.a3.series).toBe(
    corpus.series.filter((s) => s.model === glm.name && s.platform === "A3").length,
  );
  expect(modelEvidence(model("Kimi-K3"))).toMatchObject({ a3: { points: 0 }, otherPlatforms: ["910B2C"] });
  expect(modelEvidence(model("GLM-5.1"))).toMatchObject({ a3: { points: 0 }, traces: 1 });
});
it("keeps dated variants distinct, and a borrowed label cannot acquire evidence", () => {
  const ds = model("DeepSeek-V4.1-Flash");
  expect(modelEvidence(ds).a3).toMatchObject({ points: 24, related: 6 });
  const local = { ...ds, origin: { ...ds.origin, kind: "local" as const } };
  expect(publicModelName(local)).toBeUndefined();
  expect(modelEvidence(local)).toMatchObject({ a3: { points: 0, related: 0 }, traces: 0, available: false });
});
