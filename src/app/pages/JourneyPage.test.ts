import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { worldMapAssetUrl } from "../../content/town/atlasMap";
import { mainSite, siteAt, sites } from "../../content/town/catalogue";
import { workshopLink } from "../../content/town/handoff";
import { lessonNames, lessonSites } from "../../content/town/lessons";
import { INITIAL_PROGRESSION } from "../../sim/town/progression";
import { defaults } from "../../sim/town/samples";
import { parseCalculatorQueryParams } from "../tools/workbenchHandoff";

function restored(link: string) {
  const params = new URLSearchParams(link.split("?")[1]);
  const parsed = parseCalculatorQueryParams(params);
  return { params, parsed };
}

describe("溪谷推理工坊正式入口", () => {
  it("正式入口直接挂载新园区，2D 矢量动画内聚于 viz2d/town/films，且所有街机与旧目录已彻底退役", () => {
    const entry = readFileSync(resolve("src/app/pages/JourneyPage.tsx"), "utf8");
    expect(entry).toContain("<WaterTown");
    expect(entry).not.toContain("experiences/pixel-journey");
    const cinema = readFileSync(resolve("src/viz2d/town/cinema.ts"), "utf8");
    expect(cinema).toContain("./films/sky-cinema-1to4.js");
    expect(cinema).toContain("./films/sky-cinema-5to8.js");
    expect(cinema).not.toContain("experiences/pixel-journey");
    expect(existsSync(resolve("experiences/pixel-journey"))).toBe(false);
    expect(existsSync(resolve("public/experiences/pixel-journey"))).toBe(false);

    // Zero arcade/game files and zero public/assets/town relative-path dependency
    for (const removed of [
      "src/sim/town/arcade.ts",
      "src/sim/town/replay.ts",
      "src/content/town/arcadeLevels.ts",
      "src/content/town/games.ts",
      "src/app/town/ArcadeHud.tsx",
      "src/app/town/GamePanel.tsx",
      "src/app/town/simulation.worker.ts",
      "src/design/town/arcade.css",
      "src/design/town/games.css",
      "public/assets/town/world-map-v2.webp",
    ]) {
      expect(existsSync(resolve(removed)), removed).toBe(false);
    }
    expect(existsSync(resolve("src/content/town/world-map-v2.webp"))).toBe(true);
    expect(worldMapAssetUrl()).toContain("world-map-v2");
    expect(INITIAL_PROGRESSION).toEqual({
      unlockedChapter: 1,
      completedChapters: [],
      freeRoam: false,
    });
  });

  it("213 个现场节点都能由工作台正式协议读取，保留模型与来源", () => {
    expect(sites).toHaveLength(213);
    for (const site of sites) {
      const link = workshopLink(site);
      expect(link, site.id).not.toContain("tab=calculator");
      const { params, parsed } = restored(link);
      expect(params.get("fromPage"), site.id).toBe(site.id);
      const main = site.id.startsWith("rfork") || site.id === "npu-op-timeout-seconds-b0b26172f243";
      expect(parsed.version, site.id).toBe(main ? "main" : "v0.34.0");
      expect(parsed.presetId, site.id).toBe(params.get("preset"));
      expect(parsed.cardId, site.id).toBe(params.get("card"));
      expect(parsed.weightPrecision, site.id).toBe(params.get("precision"));
      expect(parsed.tpSize, site.id).toBe(Number(params.get("tp")));
      expect(parsed.enableEp, site.id).toBe(params.get("ep") === "1");
      expect(parsed.topology === "pd" ? "pd" : "mixed", site.id).toBe(
        params.get("topology") === "pd" ? "pd" : "mixed",
      );
    }
    expect(restored(workshopLink(siteAt("glm-5-3-flash-baseline")!)).parsed.presetId).toBe("glm-5-3-flash");
    const s37 = restored(workshopLink(mainSite(37)));
    expect(s37.parsed.cardId).toBe("a2-64g");
    expect(s37.params.get("u")).toBe("0.92");
    expect(restored(workshopLink(mainSite(20))).params.get("batchTokens")).toBe("256");
    expect(restored(workshopLink(mainSite(35))).params.get("topology")).toBe("pd");
  });

  it("四课使用各自的负载、精度或拓扑", () => {
    const inputs = { ...defaults, network: { ...defaults.network, ranks: 8 } };
    for (const key of lessonNames) {
      const { params, parsed } = restored(workshopLink(mainSite(lessonSites[key]), { key, inputs }));
      if (key === "request") {
        expect(Number(params.get("load.concurrency"))).toBe(1);
        expect(Number(params.get("load.input"))).toBe(inputs.request.input);
      }
      if (key === "benchmark") {
        expect(Number(params.get("load.qps"))).toBe(inputs.benchmark.rate);
        expect(Number(params.get("load.concurrency"))).toBe(inputs.benchmark.limit);
      }
      if (key === "network") expect(parsed.tpSize).toBe(inputs.network.ranks);
      if (key === "hardware") expect(parsed.maxModelLen).toBe(inputs.hardware.context);
    }
  });
});
