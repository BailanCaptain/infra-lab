import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const scope = window as unknown as { frameCallbacks: number };
    scope.frameCallbacks = 0;
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) =>
      request((time) => {
        scope.frameCallbacks++;
        callback(time);
      });
  });
});

test("切换测量：共享页头，硬件静止时不持续绘制", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const begin = Date.now();
  await page.goto("/#/wiki");
  await expect(page.getByTestId("knowledge-topics")).toBeVisible();
  const readingMs = Date.now() - begin;
  const header = await page.locator(".reader-header").boundingBox();
  let beginSwitch = Date.now();
  await page.getByRole("link", { name: "模型", exact: true }).click();
  await expect(page).toHaveURL(/\/model$/);
  const modelSwitchMs = Date.now() - beginSwitch;
  const modelHeaderCount = await page.locator(".reader-header").count();
  await expect(page.locator(".experience-frame").locator("#play")).toBeEnabled();
  const modelReadyMs = Date.now() - beginSwitch;
  const modelPixels = await page
    .locator(".experience-frame")
    .locator("#stage canvas")
    .evaluate((canvas: HTMLCanvasElement) => ({
      pixels: canvas.width * canvas.height,
      css: canvas.clientWidth * canvas.clientHeight,
    }));
  beginSwitch = Date.now();
  await page.getByRole("link", { name: "硬件", exact: true }).click();
  await expect(page).toHaveURL(/\/hardware$/);
  const hardwareSwitchMs = Date.now() - beginSwitch;
  const hardwareHeaderCount = await page.locator(".reader-header").count();
  const hardware = page.locator(".experience-frame");
  await expect(hardware.locator("#loading")).toBeHidden();
  const hardwareReadyMs = Date.now() - beginSwitch;
  await page.waitForTimeout(2200);
  const count = () => page.evaluate(() => (window as unknown as { frameCallbacks: number }).frameCallbacks);
  const before = await count();
  await page.waitForTimeout(1000);
  const idleFrames = (await count()) - before;
  beginSwitch = Date.now();
  await page.getByRole("link", { name: "主章节", exact: true }).click();
  await expect(page).toHaveURL(/\/wiki\/request-overview$/);
  await expect(page.getByTestId("wiki-body")).toBeVisible();
  console.log(
    JSON.stringify({
      readingMs,
      modelSwitchMs,
      modelReadyMs,
      hardwareSwitchMs,
      hardwareReadyMs,
      returnMs: Date.now() - beginSwitch,
      idleFrames,
      modelPixels,
      modelHeaderCount,
      hardwareHeaderCount,
      header,
    }),
  );
  expect(modelHeaderCount).toBe(1);
  expect(hardwareHeaderCount).toBe(1);
  expect(idleFrames).toBe(0);
  expect(modelPixels.pixels).toBeLessThanOrEqual(2_500_000);
  // This context uses DPR 1; do not supersample it at a forced DPR of 1.5 or 2.
  expect(modelPixels.pixels).toBeLessThanOrEqual(modelPixels.css);
});

test("宽屏阅读使用可用宽度，常见宽图完整显示", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/#/wiki/embedding");
  const article = page.locator(".wiki-article");
  await expect(article).toBeVisible();
  const box = (await article.boundingBox())!;
  const diagrams = await page
    .locator(".wiki-diagram-svg")
    .evaluateAll((elements) => elements.map((el) => ({ width: el.clientWidth, scroll: el.scrollWidth })));
  const hasMarginRail = await page.locator(".wiki-reading[data-page-toc]").count();
  console.log(JSON.stringify({ articleWidth: box.width, hasMarginRail, diagrams }));
  expect(diagrams.length).toBeGreaterThan(0);
  expect(box.width).toBeGreaterThanOrEqual(hasMarginRail > 0 ? 860 : 1050);
  expect(diagrams.every(({ width, scroll }) => scroll <= width + 1)).toBe(true);
  await page.locator(".wiki-diagram").first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/reader-wide.png" });
});

test("硬件按需绘制仍响应柜门、视角、自动环绕与展开", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/hardware");
  const hardware = page.locator(".experience-frame");
  await expect(hardware.locator("#loading")).toBeHidden();
  const count = () => page.evaluate(() => (window as unknown as { frameCallbacks: number }).frameCallbacks);
  await page.waitForTimeout(1500);
  const closed = await hardware.locator("canvas").screenshot();
  await hardware.locator("#door").click();
  await expect(hardware.locator("#door")).toHaveAttribute("aria-expanded", "true");
  await expect
    .poll(async () => !(await hardware.locator("canvas").screenshot()).equals(closed), { timeout: 10_000 })
    .toBe(true);
  await expect
    .poll(
      async () => {
        const snap = await count();
        await page.waitForTimeout(300);
        return (await count()) === snap;
      },
      { timeout: 8_000 },
    )
    .toBe(true);
  let before = await count();
  await page.screenshot({ path: "test-results/reader-hardware.png" });
  await hardware.locator("#top").click();
  await expect.poll(count).toBeGreaterThan(before);
  const top = await hardware.locator("canvas").screenshot();
  await hardware.locator("#rotate").click();
  before = await count();
  await expect.poll(count).toBeGreaterThan(before + 3);
  expect((await hardware.locator("canvas").screenshot()).equals(top)).toBe(false);
  await hardware.locator("#rotate").click();
  await hardware.locator('[data-level="2"]').click();
  // Opening the spread slider changes the stage's height without a window resize.
  await expect
    .poll(async () => {
      const canvas = (await hardware.locator("canvas").boundingBox())!;
      const controls = (await hardware.locator(".viewtools").boundingBox())!;
      return canvas.y + canvas.height - controls.y;
    })
    .toBeLessThanOrEqual(0);
  await page.waitForTimeout(1500);
  const together = await hardware.locator("canvas").screenshot();
  await hardware.locator("#spread").press("End");
  await expect(hardware.locator("#amount")).toHaveText("100%");
  await page.waitForTimeout(300);
  expect((await hardware.locator("canvas").screenshot()).equals(together)).toBe(false);
  before = await count();
  await page.waitForTimeout(500);
  expect(await count()).toBe(before);
  await page.screenshot({ path: "test-results/ai-infra-hardware.png" });
  expect(errors).toEqual([]);
});

test("模型四种视图沿用统一顶栏，切换不挤出横向页面", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/model");
  await expect(page.locator(".experience-frame").locator("#play")).toBeEnabled();
  const header = (await page.locator(".reader-header").boundingBox())!;
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/reader-model.png" });
  for (const name of ["整个模型", "单层结构", "二维架构"]) {
    await page.getByRole("link", { name, exact: true }).click();
    const frame = page.locator(".experience-frame");
    await expect(frame.locator(name === "二维架构" ? "svg" : "canvas").first()).toBeVisible();
    expect(await page.locator(".reader-header").boundingBox()).toEqual(header);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
