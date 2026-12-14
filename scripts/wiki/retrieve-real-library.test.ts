import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deriveParamDisplayTitle } from "../../src/content/wiki/param-display";
import {
  buildIndex,
  deserializeSearchIndex,
  retrieve,
  serializeSearchIndex,
} from "../../src/content/wiki/retrieve";
import { registrySchema } from "../../src/content/wiki/schema";
import { createTieredIndexSession, encodeTieredSearchIndex } from "../../src/content/wiki/tiered-index";
import { loadPages } from "./pages";

/**
 * 真实知识库上的短查询 / 单复合标识符回归（2026-11 检索加固）：
 * 只断言产品明确要求的首位与「只返回真正相关页」，其余排序交给 engineering-eval 基准。
 */
describe("真实知识库检索回归：名称词首与单复合标识符", () => {
  const root = process.cwd();
  const registry = registrySchema.parse(
    JSON.parse(readFileSync(join(root, "src/content/wiki/registry.json"), "utf8")),
  );
  const bodyByFile = new Map(loadPages(join(root, "wiki")).pages.map((p) => [p.file, p.body.trim()]));
  const pages = registry.pages.map((page) => {
    const body = bodyByFile.get(page.file) ?? "";
    const derived = deriveParamDisplayTitle(page, body);
    return { ...page, ...(derived !== page.title ? { displayTitle: derived } : {}), text: body };
  });
  const fullIndex = buildIndex(pages);
  const rev = "e".repeat(64);
  const browserIndex = deserializeSearchIndex(
    JSON.parse(JSON.stringify(serializeSearchIndex(fullIndex, rev))),
  );
  const encodedTiered = encodeTieredSearchIndex(fullIndex, rev);
  const tieredSession = createTieredIndexSession({
    expectedRevision: rev,
    loadTier0: async () => JSON.parse(JSON.stringify(encodedTiered.tier0)),
    loadShard: async (hex) => JSON.parse(JSON.stringify(encodedTiered.shards[hex])),
  });
  const has = (id: string) => registry.pages.some((p) => p.id === id);

  it.each([
    ["DSP", "dspark"],
    ["dspa", "dspark"],
    ["dfl", "dspark"],
    ["moon", "mooncake-connector"],
    ["spec", "speculative-decoding"],
    ["chunk", "lmcache"],
    ["allreduce", "collective-communication"],
    ["AllReduce", "collective-communication"],
    ["静态大页", "host-memory-and-hugepages"],
    ["静态大页是什么", "host-memory-and-hugepages"],
    ["hugepage", "host-memory-and-hugepages"],
    ["jemalloc", "host-memory-and-hugepages"],
    ["TASK_QUEUE_ENABLE", "ascend-runtime-and-tuning"],
    ["npu-smi", "ascend-runtime-and-tuning"],
    ["DFlash", "dspark"],
    ["EncoderAclGraphManager", "multimodal-encoder-cache"],
  ])("%s 的首位是 %s，且构建索引与浏览器还原索引完全一致", async (query, expected) => {
    expect(has(expected), `目标页 ${expected} 必须存在`).toBe(true);
    const hits = retrieve(query, fullIndex, { limit: 20 });
    expect(hits[0]?.id).toBe(expected);
    expect(retrieve(query, browserIndex, { limit: 20 })).toEqual(hits);
    expect(await tieredSession.retrieve(query, { limit: 20 })).toEqual(hits);
  });

  it("3 字母前缀认领页超过扇出时若别无命中，仍给出低置信度候选（moo 不再零结果）", () => {
    expect(
      retrieve("moo", fullIndex, { limit: 5 })
        .slice(0, 3)
        .map((h) => h.id),
    ).toContain("mooncake-connector");
  });

  it("initial_verify_budget_per_req 在大 limit 下只返回 dspark 一个直接页", () => {
    expect(has("dspark")).toBe(true);
    const hits = retrieve("initial_verify_budget_per_req", fullIndex, { limit: 200 });
    expect(hits.map((h) => h.id)).toEqual(["dspark"]);
    expect(retrieve("initial_verify_budget_per_req", browserIndex, { limit: 200 })).toEqual(hits);
  });

  it("泛化短词不获得词首奖励，长句异常不被短名称劫持", () => {
    for (const q of ["npu", "api", "max", "num", "get", "llm"]) {
      expect(
        retrieve(q, fullIndex, { limit: 200 }).filter((h) => h.how === "fuzzy"),
        q,
      ).toEqual([]);
    }
    const trace = retrieve("NPU out of memory during capture_model", fullIndex, { limit: 3 }).map(
      (h) => h.id,
    );
    expect(trace).not.toContain("hardware-devices");
  });

  it("真实库回归：rfo/hcc 第 3 字母不归零、w8/w4/c8/a2/a3/l1/v1/v2/fp/bf/mx 精度短词命中、全角 ＴＰ 与零宽 k\\u200Bv 一致", async () => {
    for (const prefix of ["rfo", "hcc"]) {
      const hits = retrieve(prefix, fullIndex, { limit: 8 });
      expect(hits.length, prefix).toBeGreaterThan(0);
      expect(retrieve(prefix, browserIndex, { limit: 8 }), prefix).toEqual(hits);
      expect(await tieredSession.retrieve(prefix, { limit: 8 }), prefix).toEqual(hits);
    }
    expect(retrieve("rfo", fullIndex, { limit: 8 })[0]?.id).toBe("rfork");
    expect(retrieve("w8", fullIndex, { limit: 8 }).map((h) => h.id)).toContain("quantization");
    for (const shortQ of ["w8", "w4", "c8", "a2", "a3", "l1", "v1", "v2", "fp", "bf", "mx"]) {
      const hits = retrieve(shortQ, fullIndex, { limit: 5 });
      expect(hits.length, shortQ).toBeGreaterThan(0);
      expect(retrieve(shortQ, browserIndex, { limit: 5 }), shortQ).toEqual(hits);
      expect(await tieredSession.retrieve(shortQ, { limit: 5 }), shortQ).toEqual(hits);
    }
    expect(retrieve("ＴＰ", fullIndex, { limit: 5 })[0]?.id).toBe("tensor-parallel");
    expect(retrieve("k\u200Bv", fullIndex, { limit: 5 })[0]?.id).toBe("kv-cache");
  });
});
