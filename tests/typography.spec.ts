import { expect, test } from "@playwright/test";

test("手机首页文字不小于 10px，操作文字不小于 12px", async ({ page }) => {
  await page.setViewportSize({ width: 359, height: 646 });
  await page.goto("/#/wiki");
  for (const selector of [".home-cover-kicker", ".home-metric-lbl", ".home-ledger-title"]) {
    expect(
      await page
        .locator(selector)
        .first()
        .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize)),
      selector,
    ).toBeGreaterThanOrEqual(10);
  }
  expect(
    await page
      .locator(".reader-header .site-nav strong")
      .first()
      .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize)),
  ).toBeGreaterThanOrEqual(12);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("主章节导航与正文说明保持可读对比度", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/#/chapters");
  for (const selector of [
    ".home-cover-thesis",
    ".home-cover-subtitle",
    ".home-ledger-title",
    ".wiki-start-link",
  ]) {
    const contrast = await page
      .locator(selector)
      .first()
      .evaluate((element) => {
        const luminance = (color: string) => {
          const channels = color
            .match(/[\d.]+/g)!
            .slice(0, 3)
            .map(Number)
            .map((channel) => {
              const srgb = channel / 255;
              return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
            });
          return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
        };
        const isOpaque = (color: string) => {
          if (!color || color === "transparent") return false;
          const parts = color.match(/[\d.]+/g);
          if (!parts) return false;
          return parts.length < 4 || Number(parts[3]) > 0.05;
        };
        let bg = "";
        for (let cur: Element | null = element; cur; cur = cur.parentElement) {
          const candidate = getComputedStyle(cur).backgroundColor;
          if (isOpaque(candidate)) {
            bg = candidate;
            break;
          }
        }
        const style = getComputedStyle(element);
        const a = luminance(style.color);
        const b = luminance(bg || getComputedStyle(document.body).backgroundColor);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      });
    expect(contrast, selector).toBeGreaterThanOrEqual(4.5);
  }
  await page.screenshot({ path: "test-results/typography-course.png" });
});

test("GLM 嵌套画布和硬件正文加载同一套中西文字体", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const failedFonts: string[] = [];
  page.on("response", (response) => {
    if (/\.(woff2?|css)(\?|$)/.test(response.url()) && response.status() >= 400)
      failedFonts.push(response.url());
  });
  await page.goto("/#/model");
  const chapter = page.locator(".experience-frame");
  await expect(chapter.locator("#play")).toBeEnabled({ timeout: 60000 });
  for (const target of [chapter, chapter.locator("#stage")]) {
    await expect(target).toHaveCSS("font-family", /Inter Variable.*Noto Sans SC/);
  }
  await expect
    .poll(() =>
      page.evaluate(async () => {
        await document.fonts.ready;
        return [...document.fonts].filter((font) => font.status === "loaded").map((font) => font.family);
      }),
    )
    .toEqual(expect.arrayContaining(["Inter Variable", "Noto Sans SC"]));
  await page.screenshot({ path: "test-results/typography-glm.png" });
  await page.goto("/#/hardware");
  const hardware = page.locator(".experience-frame");
  await expect(hardware.locator("#loading")).toBeHidden({ timeout: 60000 });
  await expect(hardware.locator(".hw-root")).toHaveCSS("font-family", /Inter Variable.*Noto Sans SC/);
  // Inspect the actual HTML diagram labels, including their Chinese fallback font.
  const rows = hardware.locator("#diagram .arch-step-row");
  await expect(rows).toHaveCount(5);
  for (const label of [".arch-step-title", ".arch-step-sub"]) {
    const text = rows.first().locator(label);
    await expect(text).toBeVisible();
    await expect(text).toHaveCSS("font-family", /Noto Sans SC/);
    expect(
      await text.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
    ).toBeGreaterThanOrEqual(12);
  }
  for (const selector of [".vendors button", ".dock button b", ".viewtools button"]) {
    expect(
      await hardware
        .locator(selector)
        .first()
        .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize)),
    ).toBeGreaterThanOrEqual(12);
  }
  await page.screenshot({ path: "test-results/typography-hardware.png" });
  expect(failedFonts).toEqual([]);
});
