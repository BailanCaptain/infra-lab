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
  it("binds verified v0.34.0 910B3 measured pins to active reading targets", () => {
    expect(anomalyCases).toHaveLength(3);
    expect(measuredContext).toMatchObject({
      version: "v0.34.0",
      cann: "9.3.0",
      ascend: "4fdaeb39",
      vllm: "62d4bc3c",
      device: "Ascend 910B3",
    });
    const source = page(measuredSource);
    expect(source).toContain("releases/v0.34.0");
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
  it("retains measured denominators and resolved v0.34.0 confounder boundaries", () => {
    const [tp, kv, pd] = anomalyCases;
    expect(tp!.kernels.map((k) => [k.name, k.totalUs])).toEqual([
      ["MatMulV3", 70.56],
      ["hcom_allReduce_", 864.88],
      ["AddRmsNorm", 73.62],
    ]);
    expect(tp!.observation).toContain("0.0 µs");
    expect(kv!.kernels.map((k) => [k.name, k.count, k.totalUs])).toEqual([
      ["aclnnContiguous_SliceAiCore_Slice", 72, 190.68],
      ["FIA", 144, 4355.72],
    ]);
    expect(kv!.observation).toContain("whole_pool_kv_slice_detected=false");
    expect(kv!.observation).toContain("570.32 tok/s");
    expect(pd!.kernels).toEqual([]);
    expect(pd!.tpot?.map((r) => r.ms)).toEqual([37.23, 317.07, 36.77, 446.52, 34.59]);
    expect(pd!.observation).toContain("11.44 ms");
    expect(pd!.observation).toContain("0.412 ms");
    expect(pd!.boundary).toMatch(/u=0\.85.*16384.*528\.81/);
  });
  it("never promotes a matching local name to measured evidence", () => {
    const item = localAnomaly({
      version: 1,
      topKernels: [{ name: "hcom_allReduce_", count: 1, totalUs: 864.88 }],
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
