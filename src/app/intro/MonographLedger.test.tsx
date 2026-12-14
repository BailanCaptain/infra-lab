import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { getReaderState } from "../../content/wiki/index";
import { registeredInteractiveDiagramIds } from "../../content/wiki/interactive-diagrams";
import { UNIFIED_ASCEND_CATALOG } from "../../sim/catalog";
import { HomePage } from "../pages/HomePage";
import { resolveLabSpecimenVariant } from "../wiki/labSpecimenVariant";
import { getLedgerMicroTags, INTERACTIVE_DIAGRAM_PAGE_IDS, SCENE_3D_PAGE_IDS } from "./MonographLedger";

function collectMarkdownFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "raw" || entry.name === "_drafts") continue;
      results.push(...collectMarkdownFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      results.push(full);
    }
  }
  return results;
}

describe("HomePage 3D Inference City Cover & 2-Column Swiss Monograph Ledger", () => {
  it("renders 3D Inference City cover hero, 6 landmarks, 导览星图 entrances, and real 206-page ledger", () => {
    const { pages } = getReaderState();
    const html = renderToStaticMarkup(
      createElement(MemoryRouter, { initialEntries: ["/"] }, createElement(HomePage)),
    );

    expect(html).toContain("大模型");
    expect(html).toContain("推理之旅");
    expect(html).toContain("从一次矩阵乘加，走进昇腾多卡推理的真实世界");
    expect(html).not.toContain("工程专著");
    expect(html).not.toContain("因果诊断台");
    expect(html).toContain('data-testid="city-scene"');
    expect(html).toContain('data-testid="wiki-start-link"');
    expect(html).toContain('data-testid="home-jump-directory"');
    expect(html).toContain('data-testid="home-open-causal-graph"');
    expect(html).toContain('data-testid="ledger-open-causal-graph"');
    expect(html).toContain('data-testid="knowledge-topics"');
    expect(html).toContain("LANDMARKS");
    for (const lmId of ["scheduler", "engine", "cache", "gpu", "npu", "fabric"]) {
      expect(html).toContain(`data-testid="city-legend-${lmId}"`);
    }
    expect(html).toContain("导览星图");
    expect(html).toContain(`${pages.length} 篇`);
    expect(html).toContain(`${UNIFIED_ASCEND_CATALOG.length} 项`);
    expect(html).toContain("v0.30 → main");
    expect(html).toContain("顺读主线");
    expect(html).toContain('data-testid="home-spine40-ledger"');
    expect(html).toContain('data-testid="reading-path-start"');
    expect(html).toContain('data-testid="ledger-open-spine40-graph"');
    for (let n = 1; n <= 8; n += 1) {
      expect(html).toContain(`data-testid="reading-path-act-${n}"`);
    }
    expect(html).not.toContain("核心 26 篇");
    expect(html).toContain("四幕两馆");
    expect(html).toContain("昇腾参数词典");
    expect(html).toContain("reader-evidence-guide");
    expect(html).toContain('data-testid="evidence-legend"');

    const allModeHtml = renderToStaticMarkup(
      createElement(MemoryRouter, { initialEntries: ["/?mode=all"] }, createElement(HomePage)),
    );
    expect(allModeHtml).toContain("PAVILION I");
    expect(allModeHtml).toContain("PAVILION II");
    expect(allModeHtml).not.toContain("ACT V");
    expect(allModeHtml).not.toContain("ACT VI");
  });

  it("derives 3D, CALIPER, and LAB micro-tags with 100% parity against disk wiki-scene & registries", () => {
    const files = collectMarkdownFiles("wiki");
    const diskSceneIds = new Set<string>();
    const registeredDiagrams = new Set(registeredInteractiveDiagramIds());
    const diskInteractiveIds = new Set<string>();

    for (const file of files) {
      const text = readFileSync(file, "utf8");
      const idMatch = /^id:\s*([a-z0-9-]+)\s*$/m.exec(text);
      if (!idMatch?.[1]) continue;
      const pageId = idMatch[1];
      if (/^```wiki-scene\b/m.test(text)) {
        diskSceneIds.add(pageId);
      }
      for (const m of text.matchAll(/^file:\s*([a-z0-9-]+)\s*$/gm)) {
        if (m[1] && registeredDiagrams.has(m[1])) {
          diskInteractiveIds.add(pageId);
        }
      }
    }

    expect([...SCENE_3D_PAGE_IDS].sort()).toEqual([...diskSceneIds].sort());
    expect([...INTERACTIVE_DIAGRAM_PAGE_IDS].sort()).toEqual([...diskInteractiveIds].sort());

    // Verify zero false badges on non-3D pages and exact tags on real hosts
    expect(
      getLedgerMicroTags({ id: "request-overview", type: "concept", evidence: "C" }).map((t) => t.label),
    ).not.toContain("3D");
    expect(
      getLedgerMicroTags({ id: "one-request", type: "concept", evidence: "C" }).map((t) => t.label),
    ).toContain("3D");
    expect(
      getLedgerMicroTags({ id: "glm-5-3-flash", type: "concept", evidence: "C" }).map((t) => t.label),
    ).toContain("3D");
    expect(
      getLedgerMicroTags({ id: "kv-cache-memory-profiling", type: "concept", evidence: "C" }).map(
        (t) => t.label,
      ),
    ).toContain("CALIPER");
    expect(resolveLabSpecimenVariant("kv-cache-memory-profiling")).not.toBeNull();
    expect(
      getLedgerMicroTags({ id: "acl-graph", type: "concept", evidence: "C" }).map((t) => t.label),
    ).toContain("LAB");
  });
});
