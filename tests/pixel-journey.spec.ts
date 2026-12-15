import { expect, test } from "@playwright/test";

test("漫步到工位后在设备屏幕推演，缩放和调整窗口保留字幕和暂停位置", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.goto("/#/journey");
  const host = page.getByTestId("pixel-journey-host");
  const world = host.locator("#worldCanvas");
  const film = host.locator("#skyCinemaCanvas");
  const zoom = host.locator("#cinemaZoomBtn");
  const phase = host.locator(".phase-pill.active");
  await expect(world).toBeVisible();
  expect((await world.boundingBox())!.width).toBeGreaterThan(2000);
  await expect(host.locator("#actNavRail button").last()).toBeInViewport({ ratio: 1 });
  const monitor = host.locator(".monitor");
  const stage = host.locator(".stage-card");
  const overview = await world.boundingBox();
  await host.locator("#actNavRail button").first().click();
  await expect(film).toBeVisible();
  await expect(monitor).toHaveCSS("opacity", "1");
  await expect(host.locator(".workbench img")).toHaveCount(0);
  expect(await world.boundingBox()).toEqual(overview);
  const checkWorkshop = async () => {
    await expect(monitor).toHaveCSS("transform", "none");
    const screen = (await host.locator("#stationTheaterDock").boundingBox())!;
    const frame = (await stage.boundingBox())!;
    const bezel = (await monitor.boundingBox())!;
    expect(screen.x).toBeGreaterThan(bezel.x);
    expect(screen.width).toBeGreaterThan(frame.width * 0.79);
    expect(screen.x + screen.width).toBeLessThan(bezel.x + bezel.width);
    expect(screen.y + screen.height).toBeLessThan(bezel.y + bezel.height);
    // Check that the original live floor is still reachable below the monitor.
    await expect(world).toBeInViewport({ ratio: 1 });
    expect(
      await world.evaluate((canvas) => {
        const r = canvas.getBoundingClientRect();
        const root = canvas.getRootNode() as ShadowRoot;
        return root.elementFromPoint(r.x + r.width * 0.5, r.y + r.height * 0.82) === canvas;
      }),
    ).toBe(true);
    expect(frame.y + frame.height - screen.y - screen.height).toBeGreaterThan(frame.height * 0.35);
    expect(await stage.evaluate((el) => el.scrollLeft)).toBe(0);
    await expect(host.locator("#cinemaCloseBtn")).toBeInViewport({ ratio: 1 });
    await expect(host.locator(".route")).toBeInViewport({ ratio: 1 });
    await expect(host.locator("#subText")).toBeInViewport({ ratio: 1 });
    await expect(host.locator("#chaptersBtn")).toBeInViewport({ ratio: 1 });
  };
  await host.locator("#cinemaPauseBtn").click();
  await host.locator(".phase-pill").last().click();
  await expect(phase).toHaveText("矩阵乘法");
  await expect(host.locator(".chapter-row[aria-current]")).toContainText("第 04 章");
  const elapsed = await host.locator("#cinemaTimeReadout").textContent();
  const pausedFrame = await film.evaluate(async (canvas: HTMLCanvasElement) => {
    // 先等矩阵使用的字体加载并完成一次重绘，再比较还原后的逐像素结果。
    await document.fonts.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return canvas.toDataURL();
  });

  // The HTML screen and its live Canvas must switch palettes together, even when paused.
  const themeToggle = page.getByTestId("theme-toggle");
  const screen = host.locator("#stationTheaterDock");
  const filmBackground = () =>
    film.evaluate((c: HTMLCanvasElement) => Array.from(c.getContext("2d")!.getImageData(1, 1, 1, 1).data));
  await expect(screen).toHaveCSS("background-color", "rgb(255, 252, 245)");
  await expect.poll(filmBackground).toEqual([255, 252, 245, 255]);
  await themeToggle.click();
  await expect(screen).toHaveCSS("background-color", "rgb(9, 21, 34)");
  await expect.poll(filmBackground).toEqual([9, 21, 34, 255]);
  await expect(host.locator("#cinemaTimeReadout")).toHaveText(elapsed!);
  await themeToggle.click();
  await expect.poll(filmBackground).toEqual([255, 252, 245, 255]);

  for (const width of [2560, 2048, 1920, 1366, 1280]) {
    await page.setViewportSize({ width, height: Math.round(width * 0.5625) });
    const box = await film.boundingBox();
    expect(box!.width).toBeGreaterThan(width * 0.66);
    expect(box!.width / box!.height).toBeCloseTo(860 / 236, 2);
    await checkWorkshop();
    await expect(film).toBeInViewport({ ratio: 0.99 });
    if (width === 2560) {
      expect(box!.width).toBeGreaterThan(1780);
      const subtitleSize = await host
        .locator("#subText")
        .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      expect(subtitleSize).toBe(24);
      await expect(host.locator("#cinemaActName")).toHaveCSS("font-size", "30px");
      await host.locator("#chaptersBtn").click();
      await expect(host.locator(".stop-chip")).toHaveCount(4);
      await host.locator(".stop-chip").last().click();
      await expect(host.locator("#stopDetailTitle")).toContainText("04");
      await expect(host.locator("#dockNextBtn")).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");
      await expect(host.locator("#chapters")).toBeHidden();
    }
    await zoom.click();
    await expect(zoom).toHaveAttribute("aria-pressed", "true");
    await checkWorkshop();
    expect((await film.boundingBox())!.width).toBeGreaterThan(box!.width * 1.25);
    const viewport = host.locator(".cinema-canvas-wrap");
    const scrollLeft = () => viewport.evaluate((element) => element.scrollLeft);
    const start = await scrollLeft();
    await page.mouse.move(width / 2, box!.y + 60);
    await page.mouse.down();
    await page.mouse.move(width / 2 - 100, box!.y + 60, { steps: 4 });
    await page.mouse.up();
    expect(await scrollLeft()).toBeGreaterThan(start);
    await zoom.click();
    await expect(host.locator("#cinemaTimeReadout")).toHaveText(elapsed!);
    if (width === 2560) {
      await expect
        .poll(() =>
          film.evaluate((canvas: HTMLCanvasElement, frame) => canvas.toDataURL() === frame, pausedFrame),
        )
        .toBe(true);
    }
  }
  await host.locator(".scrubber-track").click();
  await expect(phase).toHaveText("查表");
  await expect(host.locator("#readChapter")).toHaveAttribute("href", "#/wiki/embedding");
  await host.locator("#actNavRail button").nth(1).click();
  await expect(host.locator("#cinemaActName")).toContainText("读懂前文");
  await expect(host.locator("#cinemaAct")).toHaveValue("2");
  await checkWorkshop();
  await page.keyboard.press("Escape");
  await expect(film).toBeHidden();
  await expect(world).toBeVisible();
  await expect(host.getByRole("button", { name: "全览" })).toHaveAttribute("aria-pressed", "true");
  await expect(host.locator("#progressPill")).toContainText("2 / 8");
  await host.locator("#viewModeBtn").click();
  await page.keyboard.press("2");
  await expect(monitor).toHaveCSS("opacity", "1");
  await page.keyboard.press("a");
  await expect(film).toBeHidden();
  await expect(host.locator("#viewModeBtn")).toHaveAttribute("aria-pressed", "true");
  expect(errors).toEqual([]);
});

test("目录可检索 40 章，选章、寻路、播放步骤和正文双向联动", async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.goto("/#/journey");
  const host = page.getByTestId("pixel-journey-host");
  const rows = host.locator(".chapter-row");
  const current = host.locator(".chapter-row[aria-current]");
  const search = host.getByRole("searchbox");
  const read = host.locator("#readChapter");
  const phase = host.locator(".phase-pill.active");
  await expect(host.locator("#directory")).toHaveCSS("width", "400px");
  await expect(host.locator(".act-heading")).toHaveCount(8);
  await expect(rows).toHaveCount(40);
  await expect(current).toContainText("第 01 章");
  await rows.nth(2).click();
  await expect(phase).toHaveText("查表");
  await host.locator("#cinemaPauseBtn").click();
  await expect(read).toHaveAttribute("href", "#/wiki/embedding");
  await host.locator(".phase-pill").first().click();
  await expect(current).toContainText("第 02 章");
  await rows.first().click();
  await expect(read).toHaveAttribute("href", "#/wiki/request-overview");
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  await page.keyboard.type("wasd1");
  await expect(search).toHaveValue("wasd1");
  await expect(host.getByText("没有匹配的章节")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(phase).toHaveText("分词");
  await expect(current).toContainText("第 01 章");
  await search.fill("AI Core");
  await expect(host.locator(".chapter-row:visible")).toHaveCount(1);
  await search.press("Enter");
  await expect(phase).toHaveText("双缓冲", { timeout: 35000 });
  await host.locator("#cinemaPauseBtn").click();
  await expect(current).toContainText("第 28 章");
  await expect(read).toHaveAttribute("href", "#/wiki/ai-core");
  await expect(host.locator(".chapter-row:visible")).toHaveCount(7);
  await expect(host.locator(".act-heading").last()).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(current).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 2560, height: 1440 });
  const time = await host.locator("#cinemaTimeReadout").textContent();
  await host.getByRole("button", { name: "收起目录" }).click();
  await expect(host.locator("#worldCanvas")).toHaveCSS("width", "2560px");
  await host.getByRole("button", { name: "展开目录" }).click();
  await expect(host.locator("#cinemaTimeReadout")).toHaveText(time!);
  await host.locator("#chaptersBtn").click();
  await expect(host.locator("#stopDetailTitle")).toContainText("AI Core");
  await page.keyboard.press("Escape");
  await read.click();
  await expect(page).toHaveURL(/#\/wiki\/ai-core$/);
});
