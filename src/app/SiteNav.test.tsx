import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { getReaderState } from "../content/wiki/index";
import { SiteNav } from "./SiteNav";
import { FIRST_PAGE_ID, lastReadPageStore, setLastReadPageId } from "./wiki/readingProgressStore";

function renderNavAt(entry: string): string {
  return renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: [entry] }, createElement(SiteNav)),
  );
}

describe("SiteNav 全站导航与推理工作台入口", () => {
  afterEach(() => {
    lastReadPageStore.reload();
  });

  it("包含五大入口（含推理工作台：选模型、设计昇腾部署、分析性能与检查配置），主章节默认直达第 01 篇", () => {
    const html = renderNavAt("/wiki/request-overview");
    expect(html).toContain('aria-label="全站导航"');
    expect(html).toContain("首页");
    expect(html).toContain("主章节");
    expect(html).toContain(`href="/wiki/${FIRST_PAGE_ID}"`);
    expect(html).toContain("硅基算力工坊巡礼");
    expect(html).toContain('href="/journey"');
    expect(html).toContain("推理工作台");
    expect(html).toContain("选模型、设计昇腾部署、分析性能与检查配置");
    expect(html).toContain("模型探索");
    expect(html).toContain("硬件探索");
  });

  it("在各路由下精准高亮当前入口，且主章节一键直达最近阅读页", () => {
    const { pages, skipped } = getReaderState();
    setLastReadPageId("kv-cache", pages, skipped);

    const journeyHtml = renderNavAt("/journey");
    expect(journeyHtml).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/journey"/);
    expect(journeyHtml).not.toMatch(/<a[^>]*aria-current="page"[^>]*href="\/tools"/);

    const toolsHtml = renderNavAt("/tools?tab=doctor");
    expect(toolsHtml).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/tools"/);
    expect(toolsHtml).not.toMatch(/<a[^>]*aria-current="page"[^>]*href="\/wiki\//);
    expect(toolsHtml).toContain('href="/wiki/kv-cache"');
    expect(toolsHtml).toContain('href="/model"');
    expect(toolsHtml).not.toContain("catalog=1");

    const wikiHtml = renderNavAt("/wiki/kv-cache");
    expect(wikiHtml).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/wiki\/kv-cache"/);
    expect(wikiHtml).not.toMatch(/<a[^>]*aria-current="page"[^>]*href="\/tools"/);

    const legacyChaptersHtml = renderNavAt("/chapters");
    expect(legacyChaptersHtml).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/wiki\/kv-cache"/);

    const legacyChapterIdHtml = renderNavAt("/chapters/03");
    expect(legacyChapterIdHtml).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/wiki\/kv-cache"/);

    for (const homePath of ["/", "/home", "/archive/home"]) {
      const homeHtml = renderNavAt(homePath);
      expect(homeHtml, homePath).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/home"/);
    }

    // 恢复为无历史页/已删旧 ID 时安全回退至第 01 篇
    setLastReadPageId("deleted-legacy-page-id");
    const fallbackHtml = renderNavAt("/");
    expect(fallbackHtml).toContain(`href="/wiki/${FIRST_PAGE_ID}"`);
  });

  it("采用单行精密顶栏结构，不再渲染双行副标题 <small>", () => {
    const html = renderNavAt("/wiki/request-overview");
    expect(html).not.toContain("<small>");
    expect(html).toContain('title="选模型、设计昇腾部署、分析性能与检查配置"');
    const navSrc = readFileSync(resolve("src/app/SiteNav.tsx"), "utf8");
    expect(navSrc).not.toMatch(/from\s+["'][^"']*content\/wiki\/index["']/);
  });
});
