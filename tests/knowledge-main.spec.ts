import { expect, test } from "@playwright/test";

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
]) {
  test(`${viewport.width}px 主题目录独立滚动到底，滚轮不带动正文`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/#/wiki/request-overview");
    await expect(page.getByTestId("wiki-body")).toBeVisible();
    const directory = page.getByTestId("wiki-toc");
    await expect(directory).toBeVisible();
    const tocInference = directory.getByTestId("toc-inference");
    if (!(await tocInference.evaluate((el: HTMLDetailsElement) => el.open))) {
      await tocInference.locator("summary").click();
    }
    const bounds = (await directory.boundingBox())!;
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
    const pageTop = await page.evaluate(() => window.scrollY);
    const before = await directory.evaluate((el) => el.scrollTop);
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.wheel(0, 600);
    await expect.poll(() => directory.evaluate((el) => el.scrollTop)).toBeGreaterThan(before);
    await page.mouse.wheel(0, 10000);
    await expect(directory.getByText("内容与版本", { exact: true })).toBeInViewport();
    await expect
      .poll(() => directory.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
      .toBeLessThanOrEqual(1);
    // At the lower boundary another wheel gesture must not spill into the article.
    await page.mouse.wheel(0, 600);
    await expect(page.getByTestId("wiki-body")).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(pageTop);
    await page.screenshot({ path: `test-results/directory-scroll-${viewport.width}.png` });
  });
}

for (const width of [1440, 1280]) {
  test(`${width}px 合体首页直达主章节阅读并可返回全书目录`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/#/wiki");
    await expect(page).toHaveURL(/#\/\?section=toc$/);
    await expect(page.getByTestId("knowledge-topics")).toBeVisible();
    const home = page
      .getByRole("navigation", { name: "全站导航" })
      .getByRole("link", { name: "首页", exact: true });
    await expect(home).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await home.click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page).toHaveTitle("infra-lab · 大模型推理之旅");
    await expect(page.getByTestId("city-scene")).toBeVisible();
    const entry = page.getByTestId("wiki-start-link");
    await expect(entry).toBeVisible();
    await entry.click();
    await expect(page).toHaveURL(/\/wiki\/request-overview$/);
    await expect(page.getByTestId("wiki-body")).toBeVisible();
    await expect(page.getByTestId("city-scene")).toHaveCount(0);
    await page.getByTestId("wiki-back-to-overview").click();
    await expect(page).toHaveURL(/#\/\?section=toc$/);
    await expect(page.getByTestId("knowledge-topics")).toBeVisible();
    await home.click();
    await page.reload();
    await expect(entry).toBeVisible();
    await expect(entry).toContainText("继续阅读");
    await entry.click();
    await expect(page).toHaveURL(/\/wiki\/request-overview$/);
    await expect(page.getByTestId("wiki-body")).toBeVisible();
  });
}

test("直入主章节正文不加载首页 3D 模型，全文与章节翻页使用知识库", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("/#/wiki/request-overview");
  await expect(
    page.getByRole("navigation", { name: "全站导航" }).getByRole("link", { name: "主章节", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  const directory = page.getByTestId("wiki-toc");
  await expect(directory).toBeVisible();
  await directory.getByRole("searchbox").fill("embedding");
  expect(await directory.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await directory.getByRole("link", { name: /^Embedding/ }).click();
  await expect(page).toHaveURL(/\/wiki\/embedding$/);
  await expect(
    page.getByTestId("wiki-body").getByRole("heading", { name: "对照源码", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("wiki-body").locator("figure svg").first()).toBeVisible();
  await expect(page.getByTestId("wiki-body").locator(".katex").first()).toBeVisible();
  await expect(directory.getByRole("link", { name: /^Embedding/ })).toHaveAttribute("aria-current", "page");
  await page
    .getByRole("navigation", { name: "章节翻页" })
    .getByRole("link", { name: /下一节/ })
    .click();
  await expect(page).toHaveURL(/\/wiki\/matmul-and-weights$/);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("矩阵");
  expect(requests.filter((url) => /\.glb(?:\?|$)|\/experiences\/.*\.html/.test(url))).toEqual([]);
  await page.screenshot({ path: "test-results/knowledge-reading-desktop.png" });

  // 返回全书目录呈现瑞士两栏总目与核心/全集/参数词典切换
  await page.getByTestId("wiki-back-to-overview").click();
  await expect(page).toHaveURL(/#\/\?section=toc$/);
  await expect(page.getByTestId("knowledge-topics")).toBeVisible();
  await expect(page.getByRole("tab", { name: /顺读主线/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: /四幕两馆/ })).toBeVisible();
  await page.screenshot({ path: "test-results/knowledge-home-desktop.png" });
});

test("辅助探索可以从全书目录进入并返回全书目录", async ({ page }) => {
  await page.goto("/#/wiki");
  await expect(page).toHaveURL(/#\/\?section=toc$/);
  await page
    .getByRole("navigation", { name: "全站导航" })
    .getByRole("link", { name: "模型", exact: true })
    .click();
  await expect(page).toHaveURL(/\/model$/);
  await expect(page.locator(".experience-frame").locator("#play")).toBeEnabled({ timeout: 60000 });
  await page.getByRole("link", { name: "返回主章节", exact: true }).click();
  await expect(page).toHaveURL(/#\/\?section=toc$/);
  await expect(page.getByTestId("knowledge-topics")).toBeVisible();
  await page
    .getByRole("navigation", { name: "全站导航" })
    .getByRole("link", { name: "硬件", exact: true })
    .click();
  await expect(page).toHaveURL(/\/hardware$/);
  await expect(page.locator(".experience-frame").locator("#loading")).toBeHidden({ timeout: 60000 });
  await page.getByRole("link", { name: "返回主章节", exact: true }).click();
  await expect(page).toHaveURL(/#\/\?section=toc$/);
  await expect(page.getByTestId("knowledge-topics")).toBeVisible();
});

test("直达 /#/?section=toc 自动滚至目录区；浏览深处再返回（POP）保留原滚动位置", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/?section=toc");
  await expect(page.getByTestId("knowledge-topics")).toBeVisible();
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBeGreaterThan(400);

  // 切到四幕两馆并滚到深处的第三幕，点击进入正文再浏览器后退（POP），必须恢复原深处位置而不是弹回目录顶
  await page.getByRole("tab", { name: /四幕两馆/ }).click();
  const act3Link = page.locator("#home-act-3-scale a.home-ledger-row").first();
  await act3Link.scrollIntoViewIfNeeded();
  const deepY = await page.evaluate(() => Math.round(window.scrollY));
  expect(deepY).toBeGreaterThan(1200);
  await act3Link.click();
  await expect(page.getByTestId("wiki-body")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/#\/\?section=toc$/);
  await expect
    .poll(async () => Math.abs((await page.evaluate(() => Math.round(window.scrollY))) - deepY))
    .toBeLessThanOrEqual(120);
});
