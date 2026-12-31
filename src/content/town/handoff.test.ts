import { describe, expect, it } from "vitest";
import { getCatalogModel } from "../../sim/modelspec/catalog";
import { defaults } from "../../sim/town/samples";
import { wikiTargetVersion } from "../wiki/versionWindow";
import { binding } from "./binding";
import { mainSite, siteAt, sites } from "./catalogue";
import { sitePracticeDestination, workshopLink } from "./handoff";
import { type Lesson, lessonSites } from "./lessons";

function practice(...args: Parameters<typeof sitePracticeDestination>) {
  const { href, label } = sitePracticeDestination(...args);
  const [path, query] = href.split("?");
  return { path, label, params: Object.fromEntries(new URLSearchParams(query)) };
}

describe("溪谷工坊实践入口", () => {
  it("全部 213 站都有明确目标，来源、预设、阶段和入口文案一致", () => {
    expect(sites).toHaveLength(213);
    for (const site of sites) {
      const { path, label, params } = practice(site);
      expect(params.fromPage, site.id).toBe(site.id);
      expect(label, site.id).not.toContain("↗");
      if (path === "#/tools") {
        expect(params.stage, site.id).toMatch(/^(live|perf|deploy)$/);
        const labels: Record<string, string> = {
          live: "运行性能仿真",
          perf: "压测曲线仿真",
          deploy: "显存与部署试算",
        };
        expect(label, site.id).toBe(labels[params.stage!]);
        expect(params.version, site.id).toBe(wikiTargetVersion(site.id));
        expect(getCatalogModel(params.preset!), site.id).toBeDefined();
        const expected = new URLSearchParams(workshopLink(site).split("?")[1]);
        expect(expected.get("card"), site.id).toBe("a2-64g");
        if (params.stage !== "deploy") expected.set("card", "a3-die64g");
        if (site.id === "dyntra-lb") expected.set("connector", "MooncakeConnectorV1");
        if (site.id === "one-request") {
          expected.set("load.input", "4");
          expected.set("load.output", "16");
          expected.set("load.concurrency", "1");
        }
        expect(sitePracticeDestination(site).href, site.id).toBe(`#/tools?${expected}&stage=${params.stage}`);
      } else if (path === "#/hardware") {
        expect(label, site.id).toBe("3D 硬件拆解");
        expect(params.vendor).toBe("ascend");
        expect(params.model).toMatch(/^(atlas-800t-a2|atlas-800i-a3|atlas-950)$/);
        expect(params.level).toMatch(/^[0-4]$/);
      } else {
        expect(path, site.id).toBe("#/model");
        if (params.catalog === "1") {
          expect(label).toBe("模型架构图谱");
          expect(getCatalogModel(params.id!), site.id).toBeDefined();
          expect(params.step).toBeUndefined();
        } else {
          expect(label).toBe("模型计算演示");
          expect(params).toMatchObject({ model: "qwen3-8b", view: "play" });
          expect(params.step).toMatch(/^([1-9]|1[0-6])$/);
        }
      }
    }
  });

  it("40 章逐章匹配计算步、硬件、架构和工作台阶段", () => {
    const steps = [16, 1, 2, 10, 8, 6, 4, 12, 14, 12, 15, 16];
    for (const [i, step] of steps.entries()) {
      const target = practice(mainSite(i + 1));
      expect(target.path).toBe("#/model");
      expect(target.params).toMatchObject({ step: String(step), variant: i + 1 === 10 ? "30b-a3b" : "8b" });
    }
    expect(practice(mainSite(23)).params).toMatchObject({ catalog: "1", id: "qwen3-8b" });
    expect(practice(mainSite(26)).params).toMatchObject({ model: "atlas-800t-a2", level: "2" });
    expect(practice(mainSite(39)).params.stage).toBe("perf");
    for (const n of [13, 15, 16, 17, 18, 19, 20, 21, 22, 25, 27, 28, 29, 30]) {
      expect(practice(mainSite(n)).params.stage, String(n)).toBe("live");
    }
    for (const n of [14, 24, 31, 32, 33, 34, 35, 36, 37, 38, 40]) {
      expect(practice(mainSite(n)).params.stage, String(n)).toBe("deploy");
    }
  });

  it("延伸专题、参数阀与档案屏按主题选择实验，独立于主院章号", () => {
    const cases = {
      live: [
        "acl-graph",
        "ops-and-kernels",
        "speculative-decoding",
        "request-call-chain",
        "inference-performance-analysis",
        "async-scheduling",
        binding.V1,
        binding.V51,
      ],
      deploy: ["kv-pool", "mooncake-connector", "kv-cache-quantization", "hccl-buffer", "rfork", binding.V40],
      perf: ["aisbench-and-evalscope", "inference-capacity-and-reliability", binding.V14, binding.A1],
    };
    for (const [stage, ids] of Object.entries(cases)) {
      for (const id of ids) expect(practice(siteAt(id)!).params.stage, id).toBe(stage);
    }
    for (const [id, preset] of Object.entries({
      mla: "deepseek-v3-mla",
      "linear-attention": "glm-5-3-flash",
      "sparse-attention": "glm-5-3-flash",
      "glm-5-3-flash-mhc-and-moe": "glm-5-3-flash",
      [binding.A2]: "glm-5-3-flash",
      "deepseek-v4-1-flash": "deepseek-v4-1-flash",
      "engram-conditional-memory": "deepseek-v4-1-flash",
      [binding.V29]: "deepseek-v4-1-flash",
      "multimodal-inference": "qwen3-vl-8b-instruct",
    })) {
      expect(practice(siteAt(id)!).params, id).toMatchObject({ catalog: "1", id: preset });
    }
    for (const id of ["ascend-950-architecture", "ascend-950-execution-interconnect"]) {
      expect(practice(siteAt(id)!).params, id).toMatchObject({ model: "atlas-950", level: "4" });
    }
    for (const id of ["cluster-infrastructure-and-storage", "ai-qos"]) {
      expect(practice(siteAt(id)!).params.model, id).toBe("atlas-800i-a3");
    }
  });

  it("保留匠人调参、异常案例版本与预设，以及部署专题的连接器", () => {
    expect(practice(mainSite(20), { batchTokens: 1024 }).params).toMatchObject({
      stage: "live",
      batchTokens: "1024",
      "load.input": "8192",
    });
    expect(practice(mainSite(37), { u: 0.85 }).params).toMatchObject({ stage: "deploy", u: "0.85" });
    expect(practice(mainSite(31), { version: "main", preset: "qwen3-32b" }).params).toMatchObject({
      stage: "deploy",
      version: "main",
      preset: "qwen3-32b",
      tp: "4",
    });
    expect(practice(siteAt("glm-5-3-flash-pd-and-offload")!).params).toMatchObject({
      stage: "deploy",
      preset: "glm-5-3-flash",
      topology: "pd",
      connector: "MooncakeLayerwiseConnector",
    });
    expect(practice(siteAt("mooncake-connector")!).params.connector).toBe("MooncakeConnectorV1");
    const dyntra = siteAt("dyntra-lb")!;
    expect(workshopLink(dyntra)).toContain("connector=MooncakeLayerwiseConnector");
    expect(practice(dyntra).params).toMatchObject({
      stage: "live",
      topology: "pd",
      connector: "MooncakeConnectorV1",
      card: "a3-die64g",
    });
    const mixed = workshopLink(dyntra, undefined, { topology: "mixed" });
    expect(mixed).not.toMatch(/topology=pd|connector=|pCount=|dCount=/);
    for (const id of ["netloader-guide", "rfork-transfer", binding.V34]) {
      expect(practice(siteAt(id)!).params.topology, id).toBeUndefined();
    }
  });

  it("四门专题带入各自的实验输入，显存预算课与第 27 章的目标独立", () => {
    const inputs = {
      ...defaults,
      network: { ...defaults.network, ranks: 8 },
      hardware: { ...defaults.hardware, context: 8192, bits: 4 },
    };
    const lesson = (key: Lesson) => practice(mainSite(lessonSites[key]), undefined, { key, inputs }).params;
    expect(lesson("request")).toMatchObject({ stage: "live", "load.input": "8", "load.concurrency": "1" });
    expect(lesson("network")).toMatchObject({ stage: "live", tp: "8" });
    expect(lesson("hardware")).toMatchObject({ stage: "deploy", maxLen: "8192", precision: "w4a8" });
    expect(lesson("benchmark")).toMatchObject({
      stage: "perf",
      "wb.axis": "open",
      "wb.x": "3",
      "load.qps": "3",
      "load.concurrency": "4",
    });
    const closed = practice(mainSite(39), undefined, {
      key: "benchmark",
      inputs: { ...inputs, benchmark: { ...inputs.benchmark, closed: true } },
    }).params;
    expect(closed).toMatchObject({ stage: "perf", "wb.axis": "closed", "wb.x": "4" });
    expect(closed["load.qps"]).toBeUndefined();
  });
});
