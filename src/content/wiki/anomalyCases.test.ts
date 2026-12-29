import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { guildSlotForPage } from "../town/guildPavilions";
import { headingSlug } from "./anchors";
import { anomalyCases, localAnomaly, measuredContext, measuredSource } from "./anomalyCases";
import {
  type LabLearningIntentV1,
  parseLearningIntent,
  serializeLearningIntent,
  storeLearningIntent,
  takeLearningIntent,
  workshopLink,
} from "./labLearningIntent";
import { pageHref } from "./links";
import registry from "./registry.json";

describe("910B3 evidence", () => {
  const page = (id: string) => {
    const entry = registry.pages.find((p) => p.id === id);
    expect(entry).toBeDefined();
    expect(pageHref(id)).toBe(`#/wiki/${id}`);
    return readFileSync(`wiki/${entry!.file}`, "utf8");
  };
  it("keeps historical pins separate from reading targets", () => {
    expect(anomalyCases).toHaveLength(3);
    expect(measuredContext).toMatchObject({
      version: "v0.30.0",
      ascend: "c09d3e20",
      vllm: "ced6857a",
      device: "Ascend 910B3",
    });
    const source = page(measuredSource);
    expect(source).toContain("verified: []");
    const benchmark = readFileSync(measuredContext.benchmark, "utf8");
    for (const item of anomalyCases) {
      expect(item.provenance).toBe("M");
      for (const { name } of item.kernels) expect(benchmark).toContain(name);
      const { intent } = item;
      expect(intent.targetVersion).toBe("v0.34.0");
      expect(guildSlotForPage(intent.pageId)).toBeDefined();
      expect(
        page(intent.pageId)
          .split("\n")
          .filter((l) => l.startsWith("## "))
          .map((l) => headingSlug(l.slice(3))),
      ).toContain(intent.anchor);
      page(item.related.pageId);
      expect(workshopLink(intent).to).toBe(`/journey?node=${intent.pageId}`);
      expect(parseLearningIntent(workshopLink(intent).state.labLearningIntent)).toEqual(intent);
    }
  });
  it("retains measured denominators and confounders", () => {
    const [tp, kv, pd] = anomalyCases;
    expect(tp!.kernels.map((k) => [k.name, k.totalUs])).toEqual([
      ["MatMulV3", 70.66],
      ["hcom_allReduce_", 525.1],
      ["AddRmsNorm", 71.14],
    ]);
    expect(tp!.observation).toContain("0.0 µs");
    expect(kv!.kernels.map((k) => [k.name, k.count, k.totalUs])).toEqual([
      ["aclnnContiguous_SliceAiCore_Slice", 144, 92310.6],
      ["FIA", 108, 2356],
    ]);
    expect(kv!.observation).toContain("两个 Decode 步");
    expect(kv!.boundary).toMatch(/FULL.*待验证/);
    expect(pd!.kernels).toEqual([]);
    expect(pd!.tpot?.map((r) => r.ms)).toEqual([77.9, 307.83]);
    expect(pd!.observation).toContain("16.64 ms");
    expect(pd!.boundary).toMatch(/Eager.*前缀缓存.*16384.*0.88.*0.85/);
  });
  it("never promotes a matching local name to measured evidence", () => {
    const item = localAnomaly({
      version: 1,
      topKernels: [{ name: "hcom_allReduce_", count: 1, totalUs: 525.1 }],
      omittedKernels: 0,
    });
    expect(item.provenance).toBe("local");
    expect(item.intent.caseId).toBeUndefined();
    expect(item.context).toContain("未经核验");
  });
});

describe("LabLearningIntentV1", () => {
  const intent: LabLearningIntentV1 = {
    version: 1,
    pageId: "acl-graph",
    targetVersion: "main",
    presetId: "qwen3-8b",
    anchor: "对照源码",
  };
  it("supports concepts, one-shot storage and blocked storage", () => {
    const getItem = vi.fn(() => serializeLearningIntent(intent));
    const storage = { getItem, setItem: vi.fn(), removeItem: vi.fn() };
    expect(storeLearningIntent(intent, storage)).toBe(true);
    expect(takeLearningIntent(storage)).toEqual(intent);
    expect(storage.removeItem).toHaveBeenCalledWith(storage.setItem.mock.calls[0]![0]);
    expect(storeLearningIntent(intent)).toBe(false);
    expect(takeLearningIntent()).toBeNull();
  });
  it("rejects malformed, extra and unsupported values", () => {
    for (const patch of [
      { version: 2 },
      { pageId: "../wiki" },
      { targetVersion: "v0.30.0" },
      { caseId: 3 },
      { anchor: "#bad" },
      { presetId: "" },
      { trace: [] },
    ]) {
      expect(parseLearningIntent(JSON.stringify({ ...intent, ...patch }))).toBeNull();
    }
    expect(parseLearningIntent("{")).toBeNull();
    expect(() => serializeLearningIntent({ ...intent, pageId: "" })).toThrow();
  });
});
