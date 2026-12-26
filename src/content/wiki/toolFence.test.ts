import { describe, expect, it } from "vitest";
import { extractWikiToolFences, KNOWN_WIKI_TOOLS, parseWikiToolFence } from "./toolFence";

describe("parseWikiToolFence & extractWikiToolFences", () => {
  it("accepts all known tools with allowed modes and optional fields", () => {
    const validCases = [
      "tool: formula-ruler\nmode: kv-token-bytes\nmodel: qwen3-8b",
      "tool: formula-ruler\nmode: gqa-ratio\nmodel: qwen3-8b",
      "tool: formula-ruler\nmode: mla-compression\nmodel: deepseek-v3-mla",
      "tool: formula-ruler\nmode: tp-shard-comm\nmodel: qwen3-8b",
      "tool: formula-ruler\nmode: moe-ep-dispatch\nmodel: qwen3-30b-a3b",
      "tool: formula-ruler\nmode: cold-start-budget\nmodel: qwen3-8b",
      "tool: paged-micro-pool",
      "tool: paged-micro-pool\nmode: minimal\ntitle: 16 格微缩显存分页推演",
    ];
    for (const src of validCases) {
      const parsed = parseWikiToolFence(src);
      expect(parsed.ok, src).toBe(true);
    }
  });

  it("rejects empty fence, missing tool, retired/unknown tool, invalid mode, duplicate/unknown keys and malformed lines", () => {
    expect(parseWikiToolFence("   \n# only comment").ok).toBe(false);
    expect(parseWikiToolFence("mode: minimal").ok).toBe(false);
    expect(Object.keys(KNOWN_WIKI_TOOLS)).toEqual(["formula-ruler", "paged-micro-pool"]);
    expect(parseWikiToolFence("tool: unknown-tool").ok).toBe(false);
    expect(parseWikiToolFence("tool: deploy-calculator\nmode: quick-screen").ok).toBe(false);
    expect(parseWikiToolFence("tool: config-doctor\nmode: minimal").ok).toBe(false);
    expect(parseWikiToolFence("tool: knob-radar\nmode: minimal").ok).toBe(false);
    expect(parseWikiToolFence("tool: aicore-lab\nmode: single").ok).toBe(false);
    expect(parseWikiToolFence("tool: formula-ruler\nmode: minimal").ok).toBe(false);
    expect(parseWikiToolFence("tool: paged-micro-pool\nmode: full").ok).toBe(false);
    expect(parseWikiToolFence("tool: formula-ruler\ntool: paged-micro-pool").ok).toBe(false);
    expect(parseWikiToolFence("tool: formula-ruler\nextra: foo").ok).toBe(false);
    expect(parseWikiToolFence("tool: formula-ruler\nbad line").ok).toBe(false);
  });

  it("extracts top-level wiki-tool blocks while ignoring nested markdown fences", () => {
    const md = [
      "## 正文",
      "",
      "````md",
      "```wiki-tool",
      "tool: unknown",
      "```",
      "````",
      "",
      "```wiki-tool",
      "tool: formula-ruler",
      "mode: kv-token-bytes",
      "```",
    ].join("\n");
    const blocks = extractWikiToolFences(md);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toEqual({
      line: 9,
      source: "tool: formula-ruler\nmode: kv-token-bytes",
    });
  });
});
