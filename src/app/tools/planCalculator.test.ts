import { expect, it } from "vitest";
import { getCatalogModel } from "../../sim/modelspec/catalog";
import { models } from "../../sim/pareto/a3/planning";
import { defaultLoad, referenceSettings } from "./studio/performance";
import { changePlan, solve, starter } from "./studio/plan";
import { planParams, readModel, readPlan } from "./studio/route";

it.each(["qwen", "glm", "deepseek"] as const)(
  "keeps %s topology and precision from performance to memory and share",
  (key) => {
    const target = models[key],
      m = getCatalogModel(target.id)!;
    const patch = referenceSettings(m, defaultLoad);
    const s = changePlan(starter(m), patch);
    expect(s).toMatchObject({
      cardId: "a3-die64g",
      tpSize: target.tp,
      dpSize: target.dp,
      enableEp: true,
      weightPrecision: key === "qwen" ? "w4a8" : "w8a8_dynamic",
    });
    if (key === "deepseek") expect(patch).toEqual({});
    else expect(s.maxModelLen).toBe(key === "qwen" ? 262144 : 8448);
    if (key === "qwen")
      expect(s).toMatchObject({ enableEplb: true, numRedundantExperts: 16, gpuMemoryUtilization: 0.9 });
    if (key === "glm") expect(s.kvCacheDtype).toBe("int8");
    const params = planParams(m, s, defaultLoad);
    expect(params.has("customModel")).toBe(false);
    expect(readModel(params)).toBe(m);
    const report = solve(m, readPlan(m, params)).plans[0]!;
    expect(report.spec.numLayers).toBe(key === "qwen" ? 60 : key === "glm" ? 45 : 61);
    expect(report.stages[2].pointEstimateBytes).toBe(solve(m, s).plans[0]!.stages[2].pointEstimateBytes);
  },
);
