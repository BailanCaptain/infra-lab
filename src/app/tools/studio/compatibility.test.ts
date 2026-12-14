import { expect, it } from "vitest";
import { catalog, getCatalogModel } from "../../../sim/modelspec/catalog";
import { ASCEND_CALC_CARDS } from "../../../sim/modelspec/deployCards";
import { ascendSupport } from "../../../sim/modelspec/support";
import { ASCEND_TARGET_VERSIONS } from "../../../sim/rules/types";
import { importConfig } from "./importModel";
import { starter } from "./plan";

const q = catalog[0]!;
const initial = starter(q);

it("links all four versions to immutable build inputs and board-specific recipes", () => {
  const commits = new Set<string>();
  for (const v of ASCEND_TARGET_VERSIONS) {
    for (const card of ASCEND_CALC_CARDS) {
      const { env, source } = ascendSupport(q, v, { ...initial, cardId: card.id }, false);
      expect(env.commit).toMatch(/^[a-f\d]{40}$/);
      commits.add(env.commit);
      expect(source).toContain("/blob/" + env.commit + "/docs/source/");
      expect(env.image).toContain("/blob/" + env.commit + "/Dockerfile");
      expect(env.npu).toMatch(/^2\./);
      expect(env.dependencies).toContain("/blob/" + env.commit + "/requirements.txt");
    }
    const info = ascendSupport(q, v, initial, false);
    expect(info.state).toBe("yes");
    expect(info.weights?.repo).toBe("Eco-Tech/Qwen3.5-397B-A17B-w4a8-mtp");
    expect(info.weights?.source).toMatch(/Qwen3\.5-397B-A17B\.md\?plain=1#L\d+/);
  }
  expect(commits.size).toBe(4);
});

it("distinguishes a documented model, unverified graph, unsupported context parallel and missing data", () => {
  const v = "v0.34.0";
  const info = ascendSupport(q, v, { ...initial, pcpSize: 2, ppSize: 2 }, true);
  expect(info.unsupported).toBe(true);
  expect(Object.fromEntries(info.features.map((x) => [x.key, x.state]))).toEqual({
    TP: "yes",
    DP: "yes",
    EP: "yes",
    PP: "unverified",
    PCP: "no",
    PD: "unknown",
    PIECEWISE: "unverified",
  });
  const a2 = ascendSupport(q, v, { ...initial, cardId: "a2-64g", pcpSize: 2 }, false);
  expect(a2.a2Restricted).toBe(true);
  expect(a2.features.every((x) => x.state === "unknown")).toBe(true);
  expect(a2.weights).toBeDefined();
  const old = ascendSupport(q, "v0.30.0", { ...initial, cardId: "a2-64g" }, false);
  expect(old.a2Restricted).toBe(false);
  expect(old.features.find((x) => x.key === "TP")?.state).toBe("yes");
  expect(ascendSupport(q, v, { ...initial, cardId: "950dt-128g" }, false).weights).toBeUndefined();
});

it("distinguishes discontinued guides from trusted examples and user declarations", () => {
  for (const id of ["qwen3-235b-a22b", "deepseek-v3.2"]) {
    const model = getCatalogModel(id)!;
    for (const v of ASCEND_TARGET_VERSIONS) {
      const info = ascendSupport(model, v, starter(model), false);
      expect(info.state).toBe("retired");
      expect(info.matching).toHaveLength(0);
      expect(info.features.some((x) => x.state === "yes")).toBe(false);
    }
  }
  const local = importConfig(JSON.stringify(q.raw), { ...q.origin, kind: "local" }, q.name);
  expect(ascendSupport(local, "main", initial, false).state).toBe("unknown");
  const glm = getCatalogModel("glm-5-3-flash")!;
  const alt = ascendSupport(glm, "main", starter(glm), false);
  expect(alt.weights?.repo).toBe("Eco-Tech/GLM-5.3-Flash-w8a8");
});

it("keeps 310P sparse W8A8SC distinct from ordinary W8A8", () => {
  const model = getCatalogModel("qwen3-8b")!;
  const s = { ...starter(model), cardId: "310p-24g" as const };
  expect(ascendSupport(model, "main", s, false).weightMark).toBe("no");
  expect(
    ascendSupport(model, "main", { ...s, weightPrecision: "w8a8_dynamic" }, false).weights,
  ).toBeUndefined();
  expect(
    ascendSupport(model, "main", { ...s, weightPrecision: "w8a8sc_310p" }, false).weights?.repo,
  ).toContain("w8a8sc-310");
});

it("only connects dated checkpoints to examples identified in the selected official guide", () => {
  for (const [base, suffix, mode] of [
    ["deepseek-v4-flash", "0731", "w8a8_dynamic"],
    ["deepseek-v4-1-flash", "1017", "w4a8"],
    ["deepseek-v4-pro", "0813", "w4a8"],
  ] as const) {
    const m = getCatalogModel(base + "-" + suffix)!;
    const p = { ...starter(m), weightPrecision: mode, cardId: "a3-die64g" as const };
    const info = ascendSupport(m, "v0.34.0", p, false);
    expect(info.state).toBe("yes");
    expect(info.weights?.variant).toBe(suffix);
    expect(info.weights?.repo).toContain("-" + suffix + "-");
    expect(ascendSupport(getCatalogModel(base)!, "v0.34.0", p, false).weights?.variant).toBeUndefined();
    expect(
      ascendSupport(
        { ...m, origin: { ...m.origin, repo: m.origin.repo!.replace(suffix, "9999") } },
        "v0.34.0",
        p,
        false,
      ).state,
    ).toBe("unknown");
  }
});
