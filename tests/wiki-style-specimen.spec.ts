import { expect, type Page, test } from "@playwright/test";

/**
 * 知识页排版与算式块样式验收：
 * - 常规桌面正文 16.5px / 1.78（src/design/wiki.css），行内代码具独立语义底色；表格无竖线、隔行底色、数字列右对齐；
 * - 生产页已全面迁移至标准 KaTeX 公式 + Markdown 表格 + 2D 矢量图（stage2-no-calc）；
 * - 旧版 ```calc 围栏兼容试样仅在 DEV 路由 `/#/dev/wiki-specimen` 验证。
 */

const IS_PREVIEW = process.env.PLAYWRIGHT_PREVIEW === "1";

async function openSpecimen(page: Page) {
  await page.goto("/#/dev/wiki-specimen");
  await expect(page.locator('[data-specimen="table"] table').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function openWiki(page: Page, id: string, query = "") {
  await page.goto(`/#/wiki/${id}${query}`);
  await expect(page.locator('[data-testid="wiki-body"] h2[id]').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

/** 这个元素里的字实际用了哪些字体（Chromium 的 CSS.getPlatformFontsForNode） */
async function platformFonts(page: Page, selector: string): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
  await cdp.detach();
  return fonts.map((f: { familyName: string }) => f.familyName);
}

// ---------- 正文、行内代码、表格与 KaTeX ----------

test("正文遵循 16.5px / 1.78 排版尺度；行内代码具独立底色，KaTeX 公式与表格正常渲染", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWiki(page, "one-request");
  const body = page.getByTestId("wiki-body");
  const typography = await body.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      fontSize: Number.parseFloat(cs.fontSize),
      lineHeight: Number.parseFloat(cs.lineHeight),
    };
  });
  expect(typography.fontSize).toBeCloseTo(16.5, 1);
  expect(typography.lineHeight / typography.fontSize).toBeCloseTo(1.78, 1);

  const code = body.locator("p code").first();
  await expect(code).toBeVisible();
  await expect(code).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const [codeBg, canvas] = await Promise.all([
    code.evaluate((el) => getComputedStyle(el).backgroundColor),
    page.evaluate(() => getComputedStyle(document.querySelector(".wiki-shell") as Element).backgroundColor),
  ]);
  expect(codeBg).not.toBe(canvas);

  // 二阶段页面使用标准 KaTeX 公式 + Markdown 表格 + 2D 矢量图（不再使用已停用 .wiki-calc）
  expect(await body.locator("table").count()).toBeGreaterThan(0);
  expect(await body.locator(".wiki-diagram").count()).toBeGreaterThan(0);
  expect(await body.locator(".katex").count()).toBeGreaterThan(0);
});

test("生产页表格无竖线、隔行底色、首列全加粗的表不当合计行", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openWiki(page, "glm-5-3-flash-two-node");
  const dims = page.getByTestId("wiki-body").locator("table").first();
  await expect(dims).toBeVisible();
  const cell = dims.locator("tbody tr").first().locator("td").first();
  await expect(cell).toHaveCSS("border-left-width", "0px");
  const [odd, even] = await Promise.all(
    [0, 1].map((i) =>
      dims
        .locator("tbody tr")
        .nth(i)
        .evaluate((el) => getComputedStyle(el).backgroundColor),
    ),
  );
  expect(odd).toBe("rgba(0, 0, 0, 0)");
  expect(even).not.toBe(odd);
  // All rows use the same subtle 6% hairline separator (not elevated to the 45% dark total-row border-top-color)
  const midRowTopColor = await dims
    .locator("tbody tr")
    .nth(1)
    .locator("td")
    .first()
    .evaluate((el) => getComputedStyle(el).borderTopColor);
  const lastRowTopColor = await dims
    .locator("tbody tr")
    .last()
    .locator("td")
    .first()
    .evaluate((el) => getComputedStyle(el).borderTopColor);
  expect(lastRowTopColor).toBe(midRowTopColor);
});

test("淘汰的试样参数都已删掉：style / table / measure / base / calc / calcbox 不再改变页面", async ({
  page,
}) => {
  await openWiki(page, "one-request");
  const plain = await page.getByTestId("wiki-body").innerHTML();
  await openWiki(page, "one-request", "?style=f&table=1&measure=narrow&base=1&calc=g1&calcbox=1");
  expect(await page.getByTestId("wiki-body").innerHTML()).toBe(plain);
  await expect(page.locator(".wiki-shell")).not.toHaveAttribute("data-wiki-base");
});

// ---------- DEV 样式试样与旧版 ```calc 兼容验证（仅开发服务器挂载） ----------

test.describe("DEV /#/dev/wiki-specimen 样式与旧版 calc 兼容试样", () => {
  test.skip(IS_PREVIEW, "/#/dev/wiki-specimen 仅在开发服务器挂载，生产构建已摇树移除");

  test("试样页表格数字列右对齐且合计行带顶线", async ({ page }) => {
    await openSpecimen(page);
    const parts = page.locator('[data-specimen="table"] table').nth(1);
    await expect(parts.locator("td.is-num").first()).toHaveCSS("text-align", "right");
    await expect(parts.locator("tbody tr").last().locator("td").first()).toHaveCSS("border-top-width", "1px");
  });

  test("代码与算式里的中文不回退到新宋体；算式采用等宽数字", async ({ page }) => {
    await openSpecimen(page);
    const code = (await platformFonts(page, '[data-specimen="code"] .wiki-body p:nth-of-type(1) code')).join(
      ",",
    );
    expect(code).not.toMatch(/SimSun/i);
    const expr = page
      .locator(".wiki-calc")
      .first()
      .locator(".wiki-calc-row")
      .nth(1)
      .locator(".wiki-calc-expr");
    await expect(expr).toHaveCSS("font-variant-numeric", "tabular-nums");
    await expect(expr).toContainText("卷积");
    const fonts = (
      await platformFonts(
        page,
        '[data-specimen="calc"] .wiki-calc .wiki-calc-row:nth-of-type(2) .wiki-calc-expr',
      )
    ).join(",");
    expect(fonts).not.toMatch(/SimSun|JetBrains/i);
  });

  test("旧版 ```calc 围栏试样：写了 title 才有框下标题，无 title 的 ```text 算式不拼标题", async ({
    page,
  }) => {
    await openSpecimen(page);
    const textCalcs = page
      .locator('[data-specimen="calc"] .wiki-calc')
      .filter({ hasNot: page.locator(".wiki-calc-caption") });
    await expect(textCalcs).toHaveCount(4);
    const fence = page.locator('[data-specimen="calc"] .wiki-calc').last();
    await expect(fence.locator(".wiki-calc-caption")).toHaveText("KV 块的大小是怎么定的");
    await expect(page.locator('[data-specimen="calc"] .wiki-calc-caption')).toHaveCount(1);
  });
});
