import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { describe, expect, it } from "vitest";
import { CHAPTER_TITLES } from "../../src/content/wiki/chapters";
import { compileMarkdown } from "./compile-markdown";
import { lintPages } from "./lint";
import { composeWikiPage, loadPages, loadVersionSlices, parsePage } from "./pages";
import { loadStandardConfig, measureStandard } from "./standard";

describe("wiki/concepts/paged-attention.md (原型 B 资源池机制样板页单篇快照回归)", () => {
  it("校验切片、配图与手动分块演示、页边注和历史锚点", () => {
    const root = process.cwd();
    const wikiRoot = join(root, "wiki");
    const rawPage = readFileSync(join(wikiRoot, "concepts/paged-attention.md"), "utf8");
    const parsed = parsePage("concepts/paged-attention.md", rawPage);
    expect(parsed.problems).toEqual([]);
    expect(parsed.page).toBeDefined();

    const { slices } = loadVersionSlices(wikiRoot);
    const slice = slices.get("paged-attention")?.slice;
    expect(slice).toBeDefined();
    const composed = composeWikiPage(parsed.page!, slice);

    const { pages } = loadPages(wikiRoot);
    const lintProblems = lintPages(pages, {
      chapterIds: Object.keys(CHAPTER_TITLES),
      knownRefs: ["releases/v0.30.0", "releases/v0.32.0rc", "releases/v0.34.0", "main"],
      existsFile: (rel) => existsSync(join(wikiRoot, rel)),
    }).filter((p) => p.file === "concepts/paged-attention.md");
    expect(lintProblems).toEqual([]);

    // 写作标准硬门禁：对照源码之上零证据角标、对照源码位于文末、图宽 <= 1160px（T1 宽图上限）
    const cfg = { ...loadStandardConfig(), maxDiagramWidth: 1160 };
    const std = measureStandard(composed.body, cfg, undefined, composed.bodyLine ?? 0);
    expect(std.marks).toBe(0);
    expect(std.sourceSections).toBeNull();

    const teachingProse = parsed.page!.body.split("## 对照源码")[0]!;
    expect(teachingProse).toContain("tool: paged-micro-pool");
    for (const figure of ["16slots-jam", "cutaway", "exec-flow", "qwen3-blocks"]) {
      expect(teachingProse).toContain(`file: paged-attention-specimen-${figure}`);
    }

    // 批注按定义数核对，不给作者设固定配额。
    const compiled = compileMarkdown(composed.body, composed.fm.legacyAnchors);
    const html = renderToStaticMarkup(
      createElement(
        ReactMarkdown,
        { remarkPlugins: [], rehypePlugins: [() => () => structuredClone(compiled) as never] },
        "",
      ),
    );
    const definitions = teachingProse.match(/^\[\^[^\]]+\]:/gm) ?? [];
    expect(definitions.length).toBeGreaterThan(0);
    expect(html.match(/class="wiki-sidenote"/g)).toHaveLength(definitions.length);
    expect(html).not.toContain("data-footnotes");
    for (const oldSlug of Object.keys(composed.fm.legacyAnchors ?? {})) {
      expect(html).toContain(`id="${oldSlug}"`);
    }
    expect(html).toContain('id="上机部署与排错核对"');
  }, 60_000);
});
