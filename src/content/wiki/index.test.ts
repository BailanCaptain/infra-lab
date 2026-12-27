import { describe, expect, it } from "vitest";
import {
  ensurePage,
  findByAlias,
  getPage,
  listPages,
  pageHref,
  rewriteRelativeLink,
  sourceUrl,
} from "./index";
import { pageDisplayTitle } from "./param-display";
import { parseRepoRef } from "./refs";

describe("读取器", () => {
  it("registry 与 wiki/ 下的 md 文件集合一致", async () => {
    const pages = listPages();
    expect(pages.length).toBeGreaterThan(0);
    // 构建快照覆盖全部正式页，不依赖另一份手动维护的 glob 清单。
    // Load independent page chunks together, as separate readers can; don't serialize Vite's module transforms.
    await Promise.all(pages.map((p) => ensurePage(p.id)));
    for (const p of pages) {
      const full = getPage(p.id);
      expect(full, `registry 有 ${p.id} 但找不到对应 md`).toBeTruthy();
      expect(full?.body.length ?? 0).toBeGreaterThan(0);
    }
  }, 30_000);

  it("getPage 返回 frontmatter 与正文，正文不含 frontmatter 分隔符", async () => {
    await ensurePage("block-table");
    const page = getPage("block-table");
    expect(page).toBeTruthy();
    expect(page?.fm.title).toMatch(/^Block Table/);
    expect(page?.body.startsWith("---")).toBe(false);

    // 写作标准（docs/wiki-writing-standard.md）：不设「## 一句话」H2，教学主干自适应展开且零证据角标，
    // 页末以「## 对照源码」收束源码锚点与版本核验矩阵，其后不再新增 H2。
    const body = page?.body ?? "";
    const lines = body.split(/\r?\n/);
    expect(lines.some((l) => /^## 一句话\s*$/.test(l))).toBe(false);
    expect(lines[0]).toMatch(/^## \S/);
    const sourceH2 = lines.indexOf("## 对照源码");
    expect(sourceH2).toBeGreaterThan(0);
    expect(lines.slice(sourceH2 + 1).filter((l) => /^##\s+/.test(l))).toEqual([]);
    const factHeaders = lines.slice(0, sourceH2).filter((l) => /^\|.*\|\s*意味着什么\s*\|\s*$/.test(l));
    expect(factHeaders.every((l) => !/\|\s*来源\s*\|/.test(l))).toBe(true);
  });

  it("getPage 对不存在的 id 返回 undefined", () => {
    expect(getPage("no-such-page")).toBeUndefined();
  });

  it("listPages 按 displayTitle 严格稳定升序排列，重复调用结果一致", () => {
    const first = listPages();
    const second = listPages();
    expect(first.map((p) => p.id)).toEqual(second.map((p) => p.id));
    expect(first.length).toBeGreaterThan(100);
    for (let i = 1; i < first.length; i++) {
      const prev = pageDisplayTitle(first[i - 1]!);
      const curr = pageDisplayTitle(first[i]!);
      expect(prev.localeCompare(curr, "en")).toBeLessThanOrEqual(0);
    }
  });

  it("findByAlias 命中 id、title 与 aliases，忽略大小写", () => {
    expect(findByAlias("block-table")?.id).toBe("block-table");
    expect(findByAlias("Block Table")?.id).toBe("block-table");
    expect(findByAlias("BLOCK TABLE")?.id).toBe("block-table");
    expect(findByAlias("块表")?.id).toBe("block-table");
    expect(findByAlias("完全不存在的词")).toBeUndefined();
  });

  it("pageHref 生成 hash 路由", () => {
    expect(pageHref("kv-cache")).toBe("#/wiki/kv-cache");
  });

  it("sourceUrl 把 repo@commit:path#L起-L止 变成 GitHub 链接", () => {
    const ref = parseRepoRef("vllm-ascend@28bf3a2e:vllm_ascend/worker/block_table.py#L84-L98");
    expect(ref).toBeTruthy();
    expect(sourceUrl(ref!)).toBe(
      "https://github.com/vllm-project/vllm-ascend/blob/28bf3a2e/vllm_ascend/worker/block_table.py#L84-L98",
    );
  });

  it("sourceUrl 支持单行与无行号", () => {
    const one = parseRepoRef("vllm-ascend@28bf3a2e:a/b.py#L5");
    expect(sourceUrl(one!)).toBe("https://github.com/vllm-project/vllm-ascend/blob/28bf3a2e/a/b.py#L5");
    const none = parseRepoRef("vllm-ascend@28bf3a2e:a/b.py");
    expect(sourceUrl(none!)).toBe("https://github.com/vllm-project/vllm-ascend/blob/28bf3a2e/a/b.py");
  });

  it("sourceUrl 对未知 repo 返回 null，不猜 URL", () => {
    const ref = parseRepoRef("infra-lab@abc1234:src/x.ts#L1-L2");
    expect(sourceUrl(ref!)).toBeNull();
  });

  it("rewriteRelativeLink 把页面间相对链接改写成 hash 路由", () => {
    expect(rewriteRelativeLink("paged-attention.md")).toBe("#/wiki/paged-attention");
    expect(rewriteRelativeLink("../sources/some-doc.md")).toBe("#/wiki/some-doc");
    expect(rewriteRelativeLink("https://example.com/a")).toBe("https://example.com/a");
    expect(rewriteRelativeLink("#anchor")).toBe("#anchor");
  });

  it("rewriteRelativeLink 保留跨页链接的 #锚点，页内锚点挂到当前页的路由上", () => {
    // one-request.md 里的真实写法；以前只认结尾是 .md 的链接，这条原样留着，点开是 404
    expect(rewriteRelativeLink("glm-5-3-flash-two-node.md#剩下的显存变成多少-kv-cache")).toBe(
      "#/wiki/glm-5-3-flash-two-node#剩下的显存变成多少-kv-cache",
    );
    // react-markdown 交给 <a> 的 href 已经百分号编码过，锚点原样带过去
    expect(rewriteRelativeLink("../concepts/two-node.md#%E5%89%A9%E4%B8%8B-kv")).toBe(
      "#/wiki/two-node#%E5%89%A9%E4%B8%8B-kv",
    );
    // hash 路由下裸 #frag 会被当成路径；知道当前页时改写成「当前页 + 锚点」
    expect(rewriteRelativeLink("#对照源码", "one-request")).toBe("#/wiki/one-request#对照源码");
    // 已经是站内路由的不再动
    expect(rewriteRelativeLink("#/wiki/kv-cache", "one-request")).toBe("#/wiki/kv-cache");
  });

  it("rewriteRelativeLink 把 raw: 与 ../raw/ 快照链接映射到静态原文页", () => {
    const hash = "a".repeat(64);
    expect(rewriteRelativeLink(`raw:sha256-${hash}.md#L10-L20`)).toBe(
      `./wiki-raw/sha256-${hash}.html?lines=10-20#L10`,
    );
    expect(rewriteRelativeLink(`../raw/sha256-${hash}.md#L7`)).toBe(
      `./wiki-raw/sha256-${hash}.html?lines=7#L7`,
    );
    expect(rewriteRelativeLink(`../raw/sha256-${hash}.md`)).toBe(`./wiki-raw/sha256-${hash}.html?lines=1#L1`);
  });
});
