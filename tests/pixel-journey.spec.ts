import { expect, test } from "@playwright/test";

test("技师的昼夜八向动作保持脸型，眨眼只改变可见眼睛", async ({ page }) => {
  await page.goto("/experiences/pixel-journey/technician.png");
  const changes = await page.locator("img").evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const ctx = new OffscreenCanvas(img.naturalWidth, img.naturalHeight).getContext("2d", {
      willReadFrequently: true,
    })!;
    ctx.drawImage(img, 0, 0);
    const frame = (row: number, col: number) =>
      new Uint32Array(ctx.getImageData(col * 42, row * 60, 42, 60).data.buffer);
    return Array.from({ length: 16 }, (_, row) => {
      const idle = frame(row, 12);
      // Align to the first hair pixel. Compare the solid part of the face
      // through the mouth, leaving the moving collar and reaching hand free.
      const anchor = idle.findIndex(Boolean);
      const end = (Math.floor(anchor / 42) + 18) * 42;
      for (let col = 0; col < 20; col++) {
        if (col === 14) continue;
        const pose = frame(row, col);
        const top = pose.findIndex(Boolean);
        if (top < 0) throw new Error(`第 ${row + 1} 行第 ${col + 1} 帧为空`);
        for (let i = anchor; i < end; i++) {
          if (idle[i] && pose[top + i - anchor] !== idle[i]) {
            throw new Error(`第 ${row + 1} 行第 ${col + 1} 帧五官错位`);
          }
        }
      }
      const blink = frame(row, 14);
      const changed = [];
      for (let i = 0; i < idle.length; i++) {
        if (idle[i] === blink[i]) continue;
        if (i >= 20 * 42 || !idle[i] || !blink[i]) throw new Error(`第 ${row + 1} 行眨眼时轮廓错位`);
        changed.push(i);
      }
      return changed;
    });
  });
  // One 2 × 3 patch per visible eye. Rear views have no eyes to animate.
  expect(changes.slice(0, 8).map((pixels) => pixels.length)).toEqual([6, 12, 12, 12, 6, 0, 0, 0]);
  expect(changes.slice(8)).toEqual(changes.slice(0, 8));
});

test("工位只通过点击开播和继续，键盘不能重新触发上一次选择", async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1271 });
  await page.goto("/#/journey");
  const host = page.getByTestId("pixel-journey-host");
  const screen = host.locator("#stationTheaterDock");
  const pause = host.locator("#cinemaPauseBtn");
  const station = host.getByRole("button", { name: /走到第一幕/ });
  await station.click();
  await expect(screen).toHaveAttribute("aria-hidden", "false");
  await page.keyboard.press("Escape");
  await expect(station).toBeVisible();
  for (const key of ["e", "Shift+E", "1", "Enter", "Space"]) {
    await station.press(key);
    expect(await screen.getAttribute("aria-hidden"), key).toBe("true");
  }
  await expect(host.locator("#strollPromptText")).toContainText("点击工位播放");
  await station.click();
  await expect(screen).toHaveAttribute("aria-hidden", "false");
  await pause.click();
  for (const key of ["e", "Space", "Enter"]) {
    await pause.press(key);
    expect(await pause.getAttribute("aria-label"), key).toBe("播放");
  }
  await pause.click();
  await expect(pause).toHaveAttribute("aria-label", "暂停");
});

test("2K 桌面退出推演时镜头连续拉远，工坊保持同一张像素画布", async ({ page }) => {
  // A 2560 × 1440 desktop with the browser's tabs, bookmarks and taskbar visible.
  await page.setViewportSize({ width: 2560, height: 1271 });
  await page.goto("/#/journey");
  const host = page.getByTestId("pixel-journey-host");
  const plane = host.locator(".workshop-plane");
  const room = host.locator("#workshopRoom");
  await expect(host).toHaveAttribute("data-ready", "true");
  const surface = () => room.evaluate((c: HTMLCanvasElement) => [c.width, c.height]);
  const scale = () => plane.evaluate((p) => new DOMMatrix(p.style.transform).a);
  const overview = await surface();
  const wide = await scale();
  await expect(room).toHaveCSS("image-rendering", "pixelated");
  expect(await room.evaluate((c: HTMLCanvasElement) => c.getContext("2d")!.getTransform().a)).toBe(2);
  await host.locator(".chapter-row").nth(2).click();
  await expect(host.locator("#stationTheaterDock")).toHaveAttribute("aria-hidden", "false");
  // Chapter 03 starts at one third. The playhead advances after the approach finishes.
  const progress = host.locator("#cinemaScrubber");
  await expect.poll(async () => Number(await progress.getAttribute("aria-valuenow"))).toBeGreaterThan(35);
  await expect.poll(scale).toBeGreaterThan(wide + 0.1);
  const pause = host.locator("#cinemaPauseBtn");
  await pause.click();
  // A cropped screenshot or a canvas readback misses compositor seams. Hiding
  // the paused film must leave the exposed room beside its bezel unchanged.
  const stage = (await host.locator("#worldCanvas").boundingBox())!;
  const monitor = (await host.locator(".monitor").boundingBox())!;
  const film = (await page.screenshot({ scale: "css" })).toString("base64");
  const paper = (
    await page.screenshot({ scale: "css", style: "#skyCinemaCanvas { visibility: hidden !important; }" })
  ).toString("base64");
  const seam = await page.evaluate(
    async ({ stage, monitor, film, paper }) => {
      const strip = async (png: string) => {
        const img = new Image();
        img.src = `data:image/png;base64,${png}`;
        await img.decode();
        const width = Math.floor((monitor.x - stage.x) / 2);
        const height = Math.floor(monitor.height);
        const ctx = new OffscreenCanvas(width, height).getContext("2d")!;
        ctx.drawImage(img, -Math.ceil(stage.x), -Math.ceil(monitor.y));
        return ctx.getImageData(0, 0, width, height).data;
      };
      const before = await strip(film);
      const after = await strip(paper);
      return before.some((value, i) => Math.abs(value - after[i]!) > 4);
    },
    { stage, monitor, film, paper },
  );
  expect(seam).toBe(false);
  const track = (await host.locator(".scrubber-track").boundingBox())!;
  await page.mouse.click(track.x + track.width - 2, track.y + track.height / 2);
  await expect(progress).toHaveAttribute("aria-valuenow", "100");
  const closeUp = await scale();
  await pause.click();
  await expect(progress).toHaveAttribute("aria-valuenow", /^[0-9]$/);
  await pause.click();
  expect(await scale()).toBeCloseTo(closeUp, 4);
  expect(await surface()).toEqual(overview);
  // The playhead links the directory to the first phase on wraparound.
  // Return to the same device and chapter as the original exit case.
  await expect(host.locator(".chapter-row[aria-current]")).toContainText("第 02 章");
  await host.locator(".chapter-row").nth(2).click();
  await expect(host.locator(".chapter-row[aria-current]")).toContainText("第 03 章");

  const exit = room.evaluate(async (canvas: HTMLCanvasElement, target) => {
    const plane = canvas.parentElement!;
    const sizes = new Set<string>();
    const poses: number[] = [];
    const deadline = performance.now() + 3500;
    do {
      const k = new DOMMatrix(plane.style.transform).a;
      if (poses.at(-1) !== k) poses.push(k);
      sizes.add([canvas.width, canvas.height].join("x"));
      if (Math.abs(k - target) < 0.00001) break;
      await new Promise(requestAnimationFrame);
    } while (performance.now() < deadline);
    return { sizes: [...sizes], poses };
  }, wide);
  await page.keyboard.press("Escape");
  const { sizes, poses } = await exit;
  expect(sizes).toEqual([overview.join("x")]);
  expect(poses.length).toBeGreaterThan(2);
  expect(poses).toEqual([...poses].sort((a, b) => b - a));
  expect(poses.at(-1)).toBeCloseTo(wide, 4);
  await expect(host.locator(".chapter-row[aria-current]")).toContainText("第 03 章");
});

test("播放中拖动进度条后松手继续播放，暂停时拖动保留暂停", async ({ page }) => {
  await page.goto("/#/journey");
  const host = page.getByTestId("pixel-journey-host");
  await host.locator(".chapter-row").nth(2).click();
  const progress = host.locator("#cinemaScrubber");
  await expect.poll(async () => Number(await progress.getAttribute("aria-valuenow"))).toBeGreaterThan(35);
  const track = (await host.locator(".scrubber-track").boundingBox())!;
  const drag = async (percent: number) => {
    const y = track.y + track.height / 2;
    await page.mouse.move(track.x + track.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(track.x + (percent / 100) * track.width, y);
    // Hold until the requested frame is painted and the animation loop goes idle.
    await expect(progress).toHaveAttribute("aria-valuenow", String(percent));
    await page.mouse.up();
  };
  await drag(84);
  await expect(progress).not.toHaveAttribute("aria-valuenow", "84", { timeout: 3000 });
  await host.locator("#cinemaPauseBtn").click();
  await drag(20);
  const time = host.locator("#cinemaTimeReadout");
  const pausedAt = await time.textContent();
  await page.waitForTimeout(250);
  await expect(time).toHaveText(pausedAt!);
});

test("漫步到工位后在固定屏幕推演，调整窗口保留字幕和暂停位置", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.goto("/#/journey");
  const host = page.getByTestId("pixel-journey-host");
  const world = host.locator("#worldCanvas");
  const film = host.locator("#skyCinemaCanvas");
  await expect(host.locator("#cinemaZoomBtn")).toHaveCount(0);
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
  await expect(screen).toHaveCSS("background-color", "rgb(250, 248, 236)");
  await expect.poll(filmBackground).toEqual([250, 248, 236, 255]);
  await themeToggle.click();
  await expect(screen).toHaveCSS("background-color", "rgb(16, 27, 41)");
  await expect.poll(filmBackground).toEqual([16, 27, 41, 255]);
  await expect(host.locator("#cinemaTimeReadout")).toHaveText(elapsed!);
  await themeToggle.click();
  await expect.poll(filmBackground).toEqual([250, 248, 236, 255]);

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
    const viewport = host.locator(".cinema-canvas-wrap");
    expect(await viewport.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await viewport.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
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
  await expect(host.locator("#stationTheaterDock")).toHaveAttribute("aria-hidden", "true");
  await host.locator("#actNavRail button").nth(1).click();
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
  await expect(host.locator("#directory")).toHaveCSS("width", "344px");
  await expect(host.locator(".act-heading").first()).toHaveCSS("font-size", "17px");
  await expect(current).toHaveCSS("font-size", "15px");
  await expect(host.locator(".act-heading")).toHaveCount(8);
  await expect(rows).toHaveCount(40);
  await expect(host.locator("#chapterList canvas, #chapterList img, #chapterList svg")).toHaveCount(0);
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
  await expect(search).toHaveValue("AI Core");
  await expect(current).toContainText("第 01 章");
  await host.locator(".chapter-row:visible").click();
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

test("首屏直达楼下专题，寻路途中改道也保留原来选择的主线章节", async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1271 });
  await page.goto("/#/journey");
  const host = page.getByTestId("pixel-journey-host");
  const topics = host.getByRole("navigation", { name: "楼下实验室" });
  const selected = host.locator(".chapter-row[aria-current]");
  const currentTopic = topics.locator("[aria-current]");
  await expect(host.getByRole("button", { name: "从楼梯口进入楼下探索" })).toBeInViewport();
  await expect(topics).toBeInViewport({ ratio: 1 });
  await expect(topics.getByRole("button")).toHaveText(["请求时延", "网络通信", "显存与带宽", "性能压测"]);
  await host.locator(".act-heading").nth(5).click();
  await expect(host.locator(".act-heading").last()).toBeInViewport({ ratio: 1 });
  await host.locator(".chapter-row").nth(27).click();
  await expect(selected).toContainText("第 28 章");
  await topics.getByText("性能压测").click();
  await expect(currentTopic).toHaveText("性能压测");
  await expect(selected).toHaveCount(0);
  await expect(host.locator(".act-heading[aria-expanded=true]")).toContainText("昇腾与 AI Core");
  await expect(host.locator("#chapterQuestion")).toBeHidden();
  await expect(host.locator("#actNavRail .active")).toHaveCount(0);
  await expect(host.locator("#cinemaActName")).toContainText("流式推理");
  await host.locator("#cinemaPauseBtn").click();
  await host.locator(".phase-pill").nth(2).click();
  await expect(host.locator("#lessonPosition")).toHaveText("03 / 06");
  await expect(host.locator("#lessonStep")).toContainText("首词 TTFT");
  await expect(host.locator("#lessonQuestion")).toContainText("首词时延");
  await topics.getByText("网络通信").click();
  await expect(host.locator("#lessonPosition")).toHaveText("01 / 03");
  await expect(currentTopic).toHaveText("网络通信");
  await host.locator("#resumeChapter").click();
  await expect(currentTopic).toHaveCount(0);
  await expect(selected).toContainText("第 28 章");
  await expect(host.locator("#chapterPosition")).toBeVisible();
  await expect(host.locator("#chapterPosition")).toHaveText("28 / 40");
  await expect(host.locator(".phase-pill.active")).toHaveText("双缓冲", { timeout: 15000 });
});

test("四台楼下设备在原屏播放并按需加载，往返保留主线章节和播放位置", async ({ page }) => {
  const errors: string[] = [];
  const art: string[] = [];
  const sprites: string[] = [];
  const lessons: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (req) => {
    if (req.url().endsWith("/technician.png")) sprites.push(req.url());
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
  await guide.getByRole("button", { name: /请求时延/ }).click();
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
  await expect(name).toHaveText("复用前缀，首词能快多少");
  await expect(screen).toHaveAttribute("aria-hidden", "false");
  await expect(actor).toHaveAttribute("data-floor", "lower");
  await expect(select).toHaveValue("request");
  await expect(host.locator(".topic-list [aria-current]")).toHaveText("请求时延");
  await expect(host.locator("#chapterQuestion")).toBeHidden();
  await expect(phase).toHaveText("等待拆分");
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
  await expect(host.locator(".topic-list [aria-current]")).toHaveCount(0);
  await expect(screen).toHaveAttribute("aria-hidden", "true");
  await host.getByRole("button", { name: /走到.*请求终端/ }).click();
  await expect(screen).toHaveAttribute("aria-hidden", "false");
  await expect(select).toHaveValue("request");
  await page.keyboard.press("Escape");
  await host.getByRole("button", { name: /走到.*配线架/ }).click();
  await expect(name).toHaveText("多卡求和，传输要多久");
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
  await expect(host.locator("#lessonPosition")).toHaveText("03 / 04");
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
  await host.locator("#cinemaPauseBtn").click();
  await expect(phase).toHaveText("查表");
  await expect(chapter).toHaveText("03 / 40");
  await expect(time).toHaveText(pos!);
  expect(sprites).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("连续下楼拐角没有穿模，键盘走到终端后仅点击设备才播放", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/#/journey");
  const host = page.getByTestId("pixel-journey-host");
  const actor = host.locator("#workshopActor");
  const sound = host.locator("#workshopSound");
  const prompt = host.locator("#strollPromptText");
  const screen = host.locator("#stationTheaterDock");
  await expect(host).toHaveAttribute("data-ready", "true");
  await expect(host.locator(".station-pin:not(.nook):visible")).toHaveCount(8);
  await expect(sound).toHaveAttribute("aria-pressed", "false");
  await sound.click();
  await expect(sound).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.down("s");
  await expect(actor).toHaveAttribute("data-floor", "stairs");
  // Read the actor's own tiny canvas. At the bend a misplaced foreground
  // railing used to cut through the head and jacket instead of the boots.
  const silhouette = actor.evaluate(async (el: HTMLCanvasElement) => {
    const context = el.getContext("2d")!;
    let minimum = Infinity;
    while (el.dataset.floor === "stairs") {
      const foot = new DOMMatrixReadOnly(el.style.transform).m42 + 106;
      if (foot >= 476 && foot <= 620) {
        const pixels = context.getImageData(28, 0, 72, 72).data;
        let solid = 0;
        for (let i = 3; i < pixels.length; i += 4) if (pixels[i]! > 200) solid++;
        minimum = Math.min(minimum, solid);
      }
      await new Promise(requestAnimationFrame);
    }
    return Number.isFinite(minimum) ? minimum : 0;
  });
  await expect(actor).toHaveAttribute("data-floor", "lower");
  await page.keyboard.up("s");
  expect(await silhouette).toBeGreaterThan(2000);
  await expect(prompt).toContainText("W 穿过楼梯下方");
  await sound.click();
  await expect(sound).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.down("w");
  await expect(host.locator("#floorName")).toContainText("请求终端");
  await page.keyboard.up("w");
  await expect(prompt).toContainText("点击设备播放");
  await expect(screen).toHaveAttribute("aria-hidden", "true");
  await page.keyboard.press("e");
  await page.keyboard.press("Shift+E");
  await expect(host.locator(".topic-list [aria-current]")).toHaveCount(0);
  await expect(screen).toHaveAttribute("aria-hidden", "true");
  await host.getByRole("button", { name: /走到.*请求终端/ }).click();
  await expect(host.locator("#cinemaAct")).toHaveValue("request");
  await expect(screen).toHaveAttribute("aria-hidden", "false");
  await page.keyboard.press("Escape");
  await host.getByRole("button", { name: "沿楼梯返回二层" }).click();
  await expect(actor).toHaveAttribute("data-floor", "upper");
  await expect(screen).toHaveAttribute("aria-hidden", "true");
});

test("首屏等待角色，图像下载失败时在原场景重试", async ({ page }) => {
  let fail!: () => void;
  const pending = new Promise<void>((resolve) => {
    fail = resolve;
  });
  let attempts = 0;
  await page.route(/technician\.png$/, async (route) => {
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
  await host
    .locator(".explore")
    .getByRole("button", { name: /显存与带宽/ })
    .click();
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
  await host
    .locator(".explore")
    .getByRole("button", { name: /性能压测/ })
    .click();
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

test("八幕对比在原屏展示两种结果，收起后返回同一帧和章节", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto("/#/journey");
  const host = page.getByTestId("pixel-journey-host");
  const dock = host.locator("#stationTheaterDock");
  const toggle = host.locator("#cinemaExpBtn");
  const pause = host.locator("#cinemaPauseBtn");
  const scrubber = host.locator("#cinemaScrubber");
  const time = host.locator("#cinemaTimeReadout");
  const caption = host.locator("#subText");
  const chapter = host.locator("#chapterPosition");
  const canvas = host.locator("#skyCinemaCanvas");
  const frame = () =>
    canvas.evaluate((el: HTMLCanvasElement) => {
      const thumbnail = document.createElement("canvas");
      thumbnail.width = 172;
      thumbnail.height = 47;
      thumbnail.getContext("2d")!.drawImage(el, 0, 0, 172, 47);
      return thumbnail.toDataURL();
    });
  const names = ["查表行数", "KV 头数", "采样温度", "缓存复用", "长短输入", "双缓冲", "结果分片", "启动预算"];
  for (const [i, name] of names.entries()) {
    if (i === 0) await host.locator("#actNavRail button").first().click();
    else await host.locator("#cinemaAct").selectOption(String(i + 1));
    await expect(dock).toHaveAttribute("aria-hidden", "false");
    await expect(toggle).toContainText(name);
    await pause.click();
    await expect(pause).toHaveAttribute("aria-label", "播放");
    const before = await frame();
    const line = await caption.textContent(),
      position = await time.textContent(),
      selected = await chapter.textContent();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(toggle).toHaveText("返回推演");
    await expect(scrubber).toBeHidden();
    await expect(caption).not.toHaveText(line!);
    await expect.poll(frame).not.toBe(before);
    await expect(chapter).toHaveText(selected!);
    if (i === 2) await page.keyboard.press("Escape");
    else await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(scrubber).toBeVisible();
    await expect(pause).toHaveAttribute("aria-label", "播放");
    await expect(time).toHaveText(position!);
    await expect(caption).toHaveText(line!);
    await expect.poll(frame).toBe(before);
  }
  await pause.click();
  await toggle.click();
  const frozen = await time.textContent();
  await page.getByTestId("theme-toggle").click();
  await expect(toggle).toHaveText("返回推演");
  await expect(time).toHaveText(frozen!);
  await toggle.click();
  await expect(time).not.toHaveText(frozen!);
});

test("第七幕六章分别播放，选择其他章节会收起当前对比", async ({ page }) => {
  await page.goto("/#/journey");
  const host = page.getByTestId("pixel-journey-host");
  const toggle = host.locator("#cinemaExpBtn");
  await host.locator(".act-heading").nth(6).click();
  const phases = ["集合通信", "TP", "PP", "DP", "EP", "PD 分离"];
  const comparisons = ["结果分片", "TP 和 PP", "TP 和 PP", "DP 和 EP", "DP 和 EP", "部署方式"];
  for (const [index, phase] of phases.entries()) {
    await host
      .locator(".chapter-row")
      .nth(29 + index)
      .click();
    await expect(host.locator(".phase-pill.active")).toHaveText(phase);
    if (index === 0) await host.locator("#cinemaPauseBtn").click();
    await expect(toggle).toContainText(comparisons[index]!);
    await expect(host.locator("#chapterPosition")).toHaveText(`${30 + index} / 40`);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
  }
  await expect(host.locator("#subText")).toContainText("KV 交接");
});

test("四个实验暂停时调参、对比和复位即时更新，保留主线选章", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/#/journey");
  const host = page.getByTestId("pixel-journey-host");
  const pause = host.locator("#cinemaPauseBtn");
  const select = host.locator("#cinemaAct");
  const controls = host.locator("#labControls");
  const result = controls.locator(".lab-result output");
  const compare = host.locator("#cinemaExpBtn");
  const time = host.locator("#cinemaTimeReadout");
  const reset = controls.getByRole("button", { name: "复位" });
  const cases = [
    ["request", "320 ms", "320 → 440 ms", "wait", "920 ms"],
    ["network", "2 ms", "2 → 4 ms", "ranks", "3.5 ms"],
    ["hardware", "2 条", "2 → 3 条", "size", "12 GiB"],
    ["benchmark", "2 req/s", "2 → 1 req/s", "input", "0 req/s"],
  ] as const;
  for (const [id, initial, comparison, key, changed] of cases) {
    if (id === "request") await host.locator(".topic-list button").first().click();
    else await select.selectOption(id);
    await expect(select).toHaveValue(id);
    await expect(result).toHaveText(initial);
    await pause.click();
    const t = await time.textContent();
    await compare.click();
    await expect(result).toHaveText(comparison);
    await compare.click();
    await expect(result).toHaveText(initial);
    const input = controls.locator(`input[name="${key}"]`);
    const box = (await input.boundingBox())!;
    await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
    await expect(result).toHaveText(changed);
    if (id === "network") {
      await host.locator(".phase-pill").last().click();
      await expect(host.locator("#subText")).toContainText("14 轮");
    } else await expect(time).toHaveText(t!);
    await reset.click();
    await expect(result).toHaveText(initial);
    await expect(pause).toHaveAttribute("aria-label", "播放");
    await expect(host.locator("#chapterPosition")).toHaveText("01 / 40");
  }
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
  await host.locator("#cinemaPauseBtn").click();
  await host.locator("#cinemaExpBtn").click();
  await expect(host.locator("#cinemaExpBtn")).toHaveAttribute("aria-pressed", "true");
  expect(await redraws()).toEqual([]);
});
