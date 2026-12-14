import { expect, test } from "@playwright/test";

test.use({ trace: { mode: "retain-on-failure", screenshots: false, snapshots: true } });

test("合体首页：3D 算力之城、六大地标展签、导览星图入口、按需绘制与直通阅读", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const scene = page.getByTestId("city-scene");
  await expect(scene).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });
  await expect(page.locator("h1")).toContainText("大模型");
  await expect(page.locator("h1")).toContainText("推理之旅");
  await expect(page.getByTestId("theme-toggle")).toContainText("浅色");
  await expect(page.getByTestId("theme-toggle")).toContainText("深色");
  await expect(page.getByTestId("chat-open")).toContainText("源码与问答");
  await expect(page.getByTestId("home-open-causal-graph")).toBeVisible();
  await expect(page.getByTestId("ledger-open-causal-graph")).toBeVisible();

  // Initial gentle auto-orbit renders frames smoothly without flaking on CPU SwiftShader VMs
  const initialRenders = Number((await scene.getAttribute("data-render-count")) ?? "0");
  await expect
    .poll(async () => Number((await scene.getAttribute("data-render-count")) ?? "0") - initialRenders, {
      timeout: 8_000,
    })
    .toBeGreaterThan(2);

  // Escape settles camera to home pose; after settling, idle GPU renders drop to 0
  await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
  const idleCount = await scene.getAttribute("data-render-count");
  await page.waitForTimeout(500);
  expect(await scene.getAttribute("data-render-count")).toBe(idleCount);

  const calls = Number(await scene.getAttribute("data-draw-calls"));
  const triangles = Number(await scene.getAttribute("data-triangles"));
  expect(calls).toBeGreaterThan(0);
  expect(triangles).toBeGreaterThan(100);

  // Landmark legend click smoothly focuses tower & opens Swiss hairline specimen popover
  await page.getByTestId("city-legend-engine").click();
  await expect(page.getByTestId("city-legend-engine")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("city-placard-engine")).toBeVisible();
  await expect(page.getByTestId("city-placard-engine")).toContainText("查看对应篇章");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("city-placard-engine")).toHaveCount(0);

  // Dragging canvas rotates the 3D Inference City maquette
  const box = (await scene.boundingBox())!;
  const beforePos = await scene.getAttribute("data-camera-position");
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.45, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => scene.getAttribute("data-camera-position")).not.toBe(beforePos);

  // Primary CTA and Swiss Monograph Ledger contracts
  const startLink = page.getByTestId("wiki-start-link");
  await expect(startLink).toHaveAttribute("href", "#/wiki/request-overview");
  await expect(page.getByTestId("home-jump-directory")).toBeVisible();
  await expect(page.getByTestId("knowledge-topics")).toBeVisible();

  // Clicking primary CTA navigates to article and unmounts Home 3D cleanly
  await startLink.click();
  await expect(page).toHaveURL(/#\/wiki\/request-overview$/);
  await expect(page.getByTestId("wiki-body")).toBeVisible();
  await expect(scene).toHaveCount(0);

  // Back navigation restores Home and switches CTA to resume reading
  await page.goBack();
  await expect(page.getByTestId("city-scene")).toHaveAttribute("data-scene-ready", "true", {
    timeout: 30_000,
  });
  await expect(page.getByTestId("wiki-start-link")).toContainText("继续阅读");

  // Scrolling down to the ledger suspends 3D rAF
  await page.getByTestId("home-jump-directory").click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
  await page.waitForTimeout(400);
  const suspendedCount = await page.getByTestId("city-scene").getAttribute("data-render-count");
  await page.waitForTimeout(500);
  expect(await page.getByTestId("city-scene").getAttribute("data-render-count")).toBe(suspendedCount);

  expect(errors).toEqual([]);
});

test("手机合体首页：44px 精密顶栏零横向溢出，首屏主按钮与总目按钮立即可用", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/home");
  const scene = page.getByTestId("city-scene");
  await expect(scene).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 359, height: 646 },
  ]) {
    await page.setViewportSize(viewport);
    const header = (await page.locator(".reader-header").boundingBox())!;
    expect(header.height).toBeLessThanOrEqual(45);
    const entry = page.getByTestId("wiki-start-link");
    const jump = page.getByTestId("home-jump-directory");
    await expect(entry).toBeInViewport({ ratio: 1 });
    await expect(jump).toBeInViewport({ ratio: 1 });
    expect((await entry.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    expect((await jump.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight)).toBe(true);
  }

  // Under reduced motion, 0 idle renders occur
  const idle = await scene.getAttribute("data-render-count");
  await page.waitForTimeout(500);
  expect(await scene.getAttribute("data-render-count")).toBe(idle);

  const entry = page.getByTestId("wiki-start-link");
  await entry.focus();
  await expect(entry).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("wiki-body")).toBeVisible();
});

test("视口 Resize 保留用户旋转机位，滚轮向下正常滚动目录，Escape 可复位", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/home");
  const scene = page.getByTestId("city-scene");
  await expect(scene).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });

  await page.keyboard.press("Escape");
  await page.waitForTimeout(600);
  await expect(scene).toHaveAttribute("data-camera-position", /^-?\d+\.\d+,-?\d+\.\d+,-?\d+\.\d+$/);
  const homePosition = await scene.getAttribute("data-camera-position");

  const box = (await scene.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.42, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  await expect.poll(() => scene.getAttribute("data-camera-position")).not.toBe(homePosition);
  const rotatedPosition = await scene.getAttribute("data-camera-position");

  // Wheel over the 3D canvas scrolls the page cleanly without hijacking camera zoom
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.wheel(0, 360);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  await page.evaluate(() => window.scrollTo(0, 0));

  await page.setViewportSize({ width: 1120, height: 760 });
  await page.waitForTimeout(200);
  expect(await scene.getAttribute("data-camera-position")).toBe(rotatedPosition);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(200);
  expect(await scene.getAttribute("data-camera-position")).toBe(rotatedPosition);

  await page.keyboard.press("Escape");
  await expect.poll(() => scene.getAttribute("data-camera-position")).toBe(homePosition);
  expect(errors).toEqual([]);
});
