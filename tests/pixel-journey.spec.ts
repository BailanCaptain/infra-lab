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

test("四台楼下设备在原屏播放并按需加载，往返保留主线章节和播放位置", async ({ page }) => {
  const errors: string[] = [];
  const art: string[] = [];
  const sprites: string[] = [];
  const lessons: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (req) => {
    if (req.url().endsWith("/jensen_iso8_sheet.png")) sprites.push(req.url());
    if (req.resourceType() === "script" && /workshop-lessons[^/]*\.js/.test(req.url()))
      lessons.push(req.url());
    if (req.resourceType() === "image" && /(?:porcelain|basalt)[^/]*\.webp/.test(req.url())) {
      art.push(new URL(req.url()).pathname.split("/").at(-1)!);
    }
  });
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.goto("/#/journey");
  const host = page.getByTestId("pixel-journey-host");
  const actor = host.locator("#workshopActor");
  const screen = host.locator("#stationTheaterDock");
  const player = host.locator("#skyCinemaCanvas");
  const pause = host.locator("#cinemaPauseBtn");
  const name = host.locator("#cinemaActName");
  const select = host.locator("#cinemaAct");
  const info = host.locator("#chaptersBtn");
  const links = host.locator("#lessonDetails a");
  const phase = host.locator(".phase-pill.active");
  const chapter = host.locator("#chapterPosition");
  const guide = host.locator(".explore");
  const time = host.locator("#cinemaTimeReadout");
  await expect(actor).toHaveAttribute("data-floor", "upper");
  await host.locator(".mini-map summary").click();
  await expect(host.locator("#minimapCanvas")).toBeVisible();
  await host.locator(".chapter-row").nth(2).click();
  await expect(phase).toHaveText("查表");
  await expect(host.locator(".mini-map")).toHaveJSProperty("open", false);
  await host.locator("#cinemaPauseBtn").click();
  const phaseStart = await time.textContent();
  await host.locator("#cinemaScrubber").press("ArrowRight");
  await expect(time).not.toHaveText(phaseStart!);
  const pos = await time.textContent();
  await page.keyboard.press("Escape");
  await expect(host.locator("#stationTheaterDock")).toHaveAttribute("aria-hidden", "true");
  expect(lessons).toHaveLength(0);
  expect(sprites).toHaveLength(1);
  expect(art).toHaveLength(1);
  expect(art[0]).toMatch(/^porcelain/);
  // Arrive before either optional download. The pins belong to the painted
  // room, even if the character has already reached the lower aisle.
  let showRoom!: () => void;
  let startLesson!: () => void;
  const roomGate = new Promise<void>((resolve) => {
    showRoom = resolve;
  });
  const lessonGate = new Promise<void>((resolve) => {
    startLesson = resolve;
  });
  await page.route(/under-porcelain[^/]*\.webp/, async (route) => {
    if (route.request().resourceType() === "image") await roomGate;
    await route.continue();
  });
  await page.route(/workshop-lessons[^/]*\.js/, async (route) => {
    await lessonGate;
    await route.continue();
  });
  await guide.locator("summary").click();
  await guide.getByRole("button", { name: /推理基础/ }).click();
  try {
    await expect(actor).toHaveAttribute("data-floor", "stairs");
    await expect(host.locator("#strollPromptText")).toHaveText("正在载入推演…");
    const pins = host.locator(".station-pin.nook:not(.portal):visible");
    await expect(pins).toHaveCount(0);
    showRoom();
    await expect(pins).toHaveCount(4);
  } finally {
    showRoom();
    startLesson();
  }
  await expect(name).toHaveText("一条请求怎样生成回答");
  await expect(screen).toHaveAttribute("aria-hidden", "false");
  await expect(actor).toHaveAttribute("data-floor", "lower");
  await expect(select).toHaveValue("request");
  await expect(phase).toHaveText("排队");
  await expect(player).toBeInViewport({ ratio: 0.99 });
  await expect(host.locator(".monitor")).toHaveCSS("opacity", "1");
  const first = await player.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  await expect
    .poll(() => player.evaluate((c: HTMLCanvasElement, data) => c.toDataURL() !== data, first))
    .toBe(true);
  await expect(chapter).toHaveText("03 / 40");
  await expect(host.locator("#readChapter")).toHaveAttribute("href", "#/wiki/embedding");
  expect(art.filter((x) => x.startsWith("under-porcelain"))).toHaveLength(1);
  await expect(links).toHaveCount(0);
  await info.click();
  await expect(pause).toHaveAttribute("aria-label", "播放");
  await expect(links.first()).toHaveAttribute("href", "#/wiki/request-overview");
  await page.keyboard.press("Escape");
  await expect(pause).toHaveAttribute("aria-label", "暂停");
  await page.keyboard.press("Escape");
  await expect(screen).toHaveAttribute("aria-hidden", "true");
  await expect(host.getByRole("button", { name: /走到第一幕/ })).toBeHidden();
  await page.keyboard.press("e");
  await expect(screen).toHaveAttribute("aria-hidden", "false");
  await expect(select).toHaveValue("request");
  await page.keyboard.press("Escape");
  await host.getByRole("button", { name: /走到.*配线架/ }).click();
  await expect(name).toHaveText("两张卡怎样合并计算结果");
  await info.click();
  await expect(links).toHaveCount(3);
  await expect(links.first()).toHaveAttribute("href", "#/wiki/collective-communication");
  await expect(links.first()).toHaveAttribute("target", "_blank");
  await page.keyboard.press("Escape");
  await page.getByTestId("theme-toggle").click();
  await expect.poll(() => art.filter((x) => x.startsWith("under-basalt")).length).toBe(1);
  await expect(actor).toHaveAttribute("data-floor", "lower");
  await select.selectOption("hardware");
  await expect(name).toContainText("显存能装多少");
  await expect(host.locator(".phase-pill")).toHaveCount(4);
  await pause.click();
  // The selected option can be clipped inside a native select even when the title bar fits.
  const label = await select.evaluate(async (el: HTMLSelectElement) => {
    await document.fonts.ready;
    const style = getComputedStyle(el);
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.font = style.font;
    ctx.letterSpacing = style.letterSpacing;
    const text = el.selectedOptions[0].text;
    const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    return { text, width: el.clientWidth, required: Math.round(ctx.measureText(text).width + padding) };
  });
  expect(label.text).toBe("显存与带宽");
  expect(label.width).toBeGreaterThanOrEqual(label.required);
  await host.locator(".phase-pill").nth(2).click();
  await expect(phase).toHaveText("HBM 带宽");
  await expect(host.locator("#subText")).toContainText("20 毫秒");
  await host.locator("#cinemaExpBtn").click();
  await expect(host.locator("#subText")).toContainText("10 毫秒");
  await info.click();
  await expect(links.nth(1)).toHaveAttribute("href", "#/wiki/device-memory");
  await page.keyboard.press("Escape");
  await expect(pause).toHaveAttribute("aria-label", "播放");
  await select.selectOption("benchmark");
  await expect(name).toHaveText("怎样测一次流式推理");
  await expect(host.locator(".phase-pill")).toHaveCount(6);
  await expect(chapter).toHaveText("03 / 40");
  await expect(host.locator("#actNavRail button")).toHaveCount(8);
  expect(lessons).toHaveLength(1);
  await page.keyboard.press("Escape");
  await host.getByRole("button", { name: "沿楼梯返回二层" }).click();
  await expect(actor).toHaveAttribute("data-floor", "upper");
  await expect(host.getByRole("button", { name: /走到第一幕/ })).toBeVisible();
  await expect(host.locator("#progressPill")).toContainText("1 / 8");
  await host.locator(".chapter-row").nth(2).click();
  await expect(host.locator("#stationTheaterDock")).toHaveAttribute("aria-hidden", "false");
  await host.locator("#cinemaPauseBtn").press("Space");
  await expect(phase).toHaveText("查表");
  await expect(chapter).toHaveText("03 / 40");
  await expect(time).toHaveText(pos!);
  expect(sprites).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("首屏等待角色，图像下载失败时在原场景重试", async ({ page }) => {
  let fail!: () => void;
  const pending = new Promise<void>((resolve) => {
    fail = resolve;
  });
  let attempts = 0;
  await page.route(/jensen_iso8_sheet\.png$/, async (route) => {
    if (++attempts === 1) {
      await pending;
      await route.abort("failed");
    } else await route.continue();
  });
  await page.goto("/#/journey", { waitUntil: "domcontentloaded" });
  const host = page.getByTestId("pixel-journey-host");
  const actor = host.locator("#workshopActor");
  const retry = host.getByRole("button", { name: "重新加载工坊画面" });
  try {
    await expect(actor).toHaveAttribute("data-floor", "upper");
    await expect(host).not.toHaveAttribute("data-ready", "true");
  } finally {
    fail();
  }
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(retry).toBeHidden();
  // Check the torso, above both ground shadows.
  await expect
    .poll(() =>
      actor.evaluate((c: HTMLCanvasElement) =>
        c
          .getContext("2d")!
          .getImageData(50, 34, 28, 26)
          .data.some((n, i) => i % 4 === 3 && n > 200),
      ),
    )
    .toBe(true);
  expect(attempts).toBe(2);
  await expect(host.locator("#chapterPosition")).toHaveText("01 / 40");
});

test("楼下课程比场景先到时，角色在入口等待，楼板移开后才开始播放", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/under-porcelain[^/]*\.webp/, async (route) => {
    if (route.request().resourceType() === "image") await gate;
    await route.continue();
  });
  await page.goto("/#/journey");
  const host = page.getByTestId("pixel-journey-host");
  const screen = host.locator("#stationTheaterDock");
  await host.locator(".explore summary").click();
  const lesson = page.waitForResponse(/workshop-lessons[^/]*\.js/);
  await host.getByRole("button", { name: /显存与带宽/ }).click();
  try {
    expect((await lesson).ok()).toBe(true);
    await expect(host.locator("#workshopActor")).toHaveAttribute("data-floor", "lower");
    await expect(host.locator("#strollPromptText")).toHaveText("正在载入推演…");
    await expect(screen).toHaveAttribute("aria-hidden", "true");
    await expect(host.locator(".station-pin.nook:not(.portal):visible")).toHaveCount(0);
  } finally {
    release();
  }
  await expect(screen).toHaveAttribute("aria-hidden", "false");
  await expect(host.locator("#cinemaAct")).toHaveValue("hardware");
  await expect(host.locator("#cinemaActName")).toContainText("显存能装多少");
  await expect(host.locator(".phase-pill.active")).toHaveText("显存分配");
});

test("压测推演把实际并发、首词、逐词、完成 QPS 和达标吞吐联动到同一份样本", async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.goto("/#/journey");
  const host = page.getByTestId("pixel-journey-host");
  await host.locator(".explore summary").click();
  await host.getByRole("button", { name: /性能压测/ }).click();
  await expect(host.locator("#cinemaActName")).toContainText("流式推理");
  await host.locator("#cinemaPauseBtn").click();
  const phases = host.locator(".phase-pill");
  const subtitle = host.locator("#subText");
  await expect(phases).toHaveText(["发压方式", "实际并发", "首词 TTFT", "逐词间隔", "吞吐 QPS", "达标吞吐"]);
  const compare = host.locator("#cinemaExpBtn");
  const details = host.locator("#chaptersBtn");
  const trace = host.locator(".lesson-table");
  await phases.nth(1).click();
  await expect(subtitle).toContainText("3 条");
  await compare.click();
  await expect(subtitle).toContainText("4 条");
  await phases.nth(2).click();
  await expect(subtitle).toContainText("840");
  await details.click();
  await expect(trace.locator("tbody tr")).toHaveCount(6);
  await expect(trace.locator("tr[data-focus] td")).toHaveText(["0", "600", "840", "1200", "840"]);
  await page.keyboard.press("Escape");
  await compare.click();
  await expect(subtitle).toContainText("440");
  await details.click();
  await expect(trace.locator("tr[data-focus] td")).toHaveText(["400", "600", "840", "1200", "440"]);
  await expect(host.locator("#lessonDetails")).toContainText("窗口结束后");
  await page.keyboard.press("Escape");
  await phases.nth(3).click();
  await expect(subtitle).toContainText("TPOT 为 120");
  await phases.nth(4).click();
  await expect(subtitle).toContainText("QPS 为 2.5");
  await phases.nth(5).click();
  await expect(subtitle).toContainText("每秒 2 条");
  await compare.click();
  await expect(subtitle).toContainText("每秒 1 条");
  await phases.nth(4).click();
  await expect(subtitle).toContainText("QPS 为 3");
  await expect(host.locator("#chapterPosition")).toHaveText("01 / 40");
});

test("减少动态效果时全览和暂停画面停止重绘，切换步骤只按需刷新", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/journey");
  const host = page.getByTestId("pixel-journey-host");
  await expect(host.locator("#workshopActor")).toHaveAttribute("data-floor", "upper");
  const redraws = () =>
    host.evaluate(async (el) => {
      const contexts = Array.from(el.shadowRoot!.querySelectorAll("canvas")).map((c) => c.getContext("2d")!);
      await document.fonts.ready;
      const next = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await next();
      await next();
      const painted = new Set<string>();
      const restore = contexts.map((ctx) => {
        const clear = ctx.clearRect;
        const fill = ctx.fillRect;
        const record = () => painted.add(ctx.canvas.id || "machine");
        ctx.clearRect = (...args) => {
          record();
          clear.apply(ctx, args);
        };
        ctx.fillRect = (...args) => {
          record();
          fill.apply(ctx, args);
        };
        return () => {
          ctx.clearRect = clear;
          ctx.fillRect = fill;
        };
      });
      try {
        const start = performance.now();
        while (performance.now() - start < 400) await next();
        return [...painted];
      } finally {
        for (const reset of restore) reset();
      }
    });
  expect(await redraws()).toEqual([]);
  await host.locator(".chapter-row").nth(2).click();
  await expect(host.locator(".phase-pill.active")).toHaveText("查表");
  await host.locator("#cinemaPauseBtn").click();
  const film = host.locator("#skyCinemaCanvas");
  expect(await redraws()).toEqual([]);
  const before = await film.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await host.locator(".phase-pill").last().click();
  await expect
    .poll(() => film.evaluate((canvas: HTMLCanvasElement, frame) => canvas.toDataURL() !== frame, before))
    .toBe(true);
  expect(await redraws()).toEqual([]);
});
