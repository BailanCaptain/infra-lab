import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mainSite, siteAt, sites } from "../../content/town/catalogue";
import { challenge } from "../../content/town/games";
import { workshopLink } from "../../content/town/handoff";
import { lessonNames, lessonSites } from "../../content/town/lessons";
import { type Settings, starting } from "../../sim/town/replay";
import { defaults } from "../../sim/town/samples";
import { readLoad, readModel, readPlan } from "../tools/studio/route";

function restored(link: string) {
  const params = new URLSearchParams(link.split("?")[1]);
  const model = readModel(params);
  return { params, model, plan: readPlan(model, params), load: readLoad(params) };
}
function gameLink(input: Settings) {
  return restored(workshopLink(mainSite(challenge(input.id).chapter), input));
}
describe("溪谷推理工坊正式入口", () => {
  it("正式入口直接挂载新园区，2D 矢量动画内聚于 viz2d/town/films 且旧目录已彻底退役", () => {
    const entry = readFileSync(resolve("src/app/pages/JourneyPage.tsx"), "utf8");
    expect(entry).toContain("<WaterTown");
    expect(entry).not.toContain("experiences/pixel-journey");
    const cinema = readFileSync(resolve("src/viz2d/town/cinema.ts"), "utf8");
    expect(cinema).toContain("./films/sky-cinema-1to4.js");
    expect(cinema).toContain("./films/sky-cinema-5to8.js");
    expect(cinema).not.toContain("experiences/pixel-journey");
    expect(existsSync(resolve("experiences/pixel-journey"))).toBe(false);
    expect(existsSync(resolve("public/experiences/pixel-journey"))).toBe(false);
  });
  it("206 个现场节点都能由工作台正式协议读取，保留模型与来源", () => {
    for (const site of sites) {
      const { params, model, plan } = restored(workshopLink(site));
      expect(params.get("fromPage")).toBe(site.id);
      expect(model.id, site.id).toBe(params.get("preset"));
      expect(plan.weightPrecision, site.id).toBe(params.get("precision"));
      expect(plan.tpSize).toBe(Number(params.get("tp")));
      expect(plan.enableEp).toBe(params.get("ep") === "1");
      expect(plan.split).toBe(params.get("topology") === "pd");
    }
    expect(restored(workshopLink(siteAt("glm-5-3-flash-baseline")!)).model.id).toBe("glm-5-3-flash");
    expect(restored(workshopLink(mainSite(37))).plan).toMatchObject({
      totalDeviceGiB: 60.96,
      gpuMemoryUtilization: 0.92,
    });
    expect(restored(workshopLink(mainSite(20))).plan.maxNumBatchedTokens).toBe(256);
  });
  it("五关旋钮与工作台模型、负载、并行和录图余量逐项对应", () => {
    const a = gameLink({ ...starting(1), budget: 224 });
    expect(a.plan).toMatchObject({ maxModelLen: 2048, maxNumBatchedTokens: 224, maxNumSeqs: 2 });
    expect(a.load).toMatchObject({ input: 1536, output: 2, concurrency: 2, first: 65, next: 12 });
    expect(gameLink({ ...starting(2), extra: 2 }).load).toMatchObject({
      input: 1024,
      output: 3,
      concurrency: 2,
    });
    expect(gameLink({ ...starting(3), tokens: 257 }).load.input).toBe(257);
    for (const docks of [1, 2] as const) {
      const pd = gameLink({ ...starting(4), docks });
      expect(pd.plan).toMatchObject({
        split: true,
        blockSize: 16,
        instanceCount: 1,
        decode: { instanceCount: docks },
        maxNumSeqs: 1,
        maxNumBatchedTokens: 4,
      });
      expect(pd.load).toMatchObject({ input: 4, output: 3, concurrency: 3 });
    }
    const b = gameLink({ ...starting(5), utilization: 88 });
    expect(b.model.id).toBe("qwen3-30b-a3b");
    expect(b.plan).toMatchObject({
      tpSize: 4,
      maxModelLen: 16384,
      cardId: "a2-64g",
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      gpuMemoryUtilization: 0.88,
      visibleDevices: [0, 1, 2, 3],
    });
  });
  it("四课使用各自的负载、精度或拓扑", () => {
    const inputs = { ...defaults, network: { ...defaults.network, ranks: 8 } };
    for (const key of lessonNames) {
      const { load, plan } = restored(workshopLink(mainSite(lessonSites[key]), undefined, { key, inputs }));
      if (key === "request") expect(load).toMatchObject({ concurrency: 1, input: inputs.request.input });
      if (key === "benchmark")
        expect(load).toMatchObject({ qps: inputs.benchmark.rate, concurrency: inputs.benchmark.limit });
      if (key === "network") expect(plan.tpSize).toBe(inputs.network.ranks);
      if (key === "hardware") expect(plan.maxModelLen).toBe(inputs.hardware.context);
    }
  });
});
