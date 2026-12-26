import { expect, type Page, test } from "@playwright/test";
import { attachErrorCollector } from "./helpers/e2e-assertions";
import { setThemeMode } from "./helpers/v25-visual-metrics";

async function verifyProjection(page: Page, label: string) {
  const canvas = page.getByTestId("wb2-canvas");
  await expect(canvas).toHaveAttribute("data-renderer", "webgl");
  const result = await canvas.evaluate((node) => {
    const c = node as HTMLCanvasElement;
    const world = JSON.parse(c.dataset.anchorWorld!) as number[];
    const matrix = JSON.parse(c.dataset.viewProjection!) as number[];
    const dot = (row: number) =>
      world.reduce((sum, v, col) => sum + v * matrix[4 * col + row]!, matrix[row + 12]!);
    const rect = c.getBoundingClientRect();
    const x = rect.left + ((dot(0) / dot(3) + 1) * rect.width) / 2;
    const y = rect.top + ((1 - dot(1) / dot(3)) * rect.height) / 2;
    const circle = document.querySelector("[data-leader-end]")!.getBoundingClientRect();
    const path = document.querySelector<SVGPathElement>("[data-leader-line]")!;
    const point = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM()!);
    return {
      context: !!c.getContext("webgl2"),
      triangles: Number(c.dataset.triangles),
      error: Math.max(
        Math.hypot(circle.left + circle.width / 2 - x, circle.top + circle.height / 2 - y),
        Math.hypot(point.x - x, point.y - y),
      ),
      x,
      y,
      frame: Number(c.dataset.frame),
      zoom: Number(c.dataset.zoom),
      angle: Number(c.dataset.azimuth),
    };
  });
  console.log(label, JSON.stringify(result));
  expect(result.context).toBe(true);
  expect(result.triangles).toBeGreaterThan(0);
  expect(result.error).toBeLessThanOrEqual(2);
  return result;
}

async function checkLabels(page: Page, complete = false) {
  const result = await page.getByTestId("wb2-hardware").evaluate((root) => {
    const shown = [...root.querySelectorAll<HTMLElement>("[data-card]")].filter(
      (n) => n.getBoundingClientRect().width > 0,
    );
    const boxes = [...root.querySelectorAll(".wb2-host-title"), ...shown].map((node) => ({
      name: node.textContent,
      r: node.getBoundingClientRect(),
    }));
    const collisions = boxes.flatMap(({ r: a, name }, i) =>
      boxes
        .slice(i + 1)
        .filter(({ r: b }) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)
        .map((b) => [name, b.name]),
    );
    const canvas = root.querySelector("canvas")!;
    const pipes = JSON.parse(canvas.dataset.bridges!) as Array<Array<{ x: number; y: number }>>;
    const origin = canvas.getBoundingClientRect();
    const host = root
      .querySelector(".is-decode .wb2-slot:last-child .wb2-host-title")!
      .getBoundingClientRect();
    return {
      collisions,
      active: shown.some((n) => n.dataset.active === "true"),
      labels: shown.map((n) => n.dataset.card),
      tops: shown.map((n) => n.getBoundingClientRect().bottom),
      pipes: pipes.map((p) => ({
        dx: Math.abs(p[0]!.x - p[1]!.x),
        clear: origin.left + p[0]!.x > host.right + 2,
      })),
    };
  });
  console.log("ridge", JSON.stringify(result));
  expect(result.active).toBe(true);
  expect(result.collisions).toEqual([]);
  expect(result.pipes).toHaveLength(2);
  for (const pipe of result.pipes) {
    expect(pipe.dx).toBeLessThan(0.01);
    expect(pipe.clear).toBe(true);
  }
  if (complete) {
    expect(result.labels).toEqual(["0", "1", "2", "3", "4", "5", "6", "7"]);
    expect(result.tops).toEqual([...result.tops].sort((a, b) => b - a));
  }
}
async function shot(page: Page, name: string) {
  await page.screenshot({ path: `test-results/batch2-final/${name}.png` });
}

test("1A 实际 WebGL · 两池拾取、阻尼旋转、缩放、复位和双主题投影", async ({ page }, info) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1672, height: 941 });
  await page.goto("/#/tools");
  const canvas = page.getByTestId("wb2-canvas");
  const initial = await verifyProjection(page, "1A porcelain");
  await checkLabels(page, true);
  for (const theme of ["porcelain", "basalt"] as const) {
    await setThemeMode(page, theme);
    await expect(canvas).toHaveAttribute("data-night", String(theme === "basalt"));
    await checkLabels(page, true);
    await shot(page, `1A-${theme}`);
    await page.mouse.move(initial.x, initial.y);
    await page.mouse.down();
    await page.mouse.move(initial.x + 220, initial.y - 16, { steps: 4 });
    await page.mouse.up();
    await expect
      .poll(async () => Number(await canvas.getAttribute("data-azimuth")))
      .toBeLessThan(initial.angle - 0.425);
    await page.mouse.move(18, 18);
    await checkLabels(page);
    await verifyProjection(page, `1A rotated ${theme}`);
    await shot(page, `1A-rotated-${theme}`);
    await page.getByRole("button", { name: "复位视角" }).click();
    await expect
      .poll(async () => Number(await canvas.getAttribute("data-azimuth")))
      .toBeCloseTo(initial.angle, 4);
  }
  await setThemeMode(page, "porcelain");
  await page.getByTestId("wb25-pool-decode").click();
  await expect
    .poll(async () => Number(await canvas.getAttribute("data-frame")))
    .toBeGreaterThan(initial.frame);
  const decode = await verifyProjection(page, "1A decode");
  expect(decode.x).toBeGreaterThan(initial.x);
  await page.mouse.move(decode.x, decode.y);
  await page.mouse.down();
  await page.mouse.move(decode.x - 180, decode.y - 30, { steps: 5 });
  await page.mouse.up();
  await expect
    .poll(async () => Number(await canvas.getAttribute("data-azimuth")))
    .toBeGreaterThan(initial.angle + 0.01);
  const rotated = await verifyProjection(page, "1A orbit");
  await checkLabels(page);
  expect(Math.abs(rotated.angle - initial.angle)).toBeLessThanOrEqual((Math.PI * 25) / 180 + 1e-5);
  await page.mouse.wheel(0, -180);
  await expect.poll(async () => Number(await canvas.getAttribute("data-zoom"))).toBeGreaterThan(1);
  await verifyProjection(page, "1A zoom");
  await page.getByRole("button", { name: "复位视角" }).click();
  await expect(canvas).toHaveAttribute("data-zoom", "1");
  await page.setViewportSize({ width: 1366, height: 768 });
  await setThemeMode(page, "basalt");
  await expect(canvas).toHaveAttribute("data-night", "true");
  await verifyProjection(page, "1A basalt resized");
  await page.screenshot({ path: info.outputPath("1A-basalt.png") });
  await expect(page.locator(".wb2-hardware canvas")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("1B 两个 Die 独立射线拾取、实物溢出笼、修复和重建", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1672, height: 941 });
  await page.goto("/#/tools");
  await page.getByTestId("wb2-model").click();
  await page.getByTestId("wb2-oom-example").click();
  const canvas = page.getByTestId("wb2-canvas");
  await expect(canvas).toHaveAttribute("data-cages", "16");
  await expect(page.locator("[data-die-key]:visible")).toHaveCount(16);
  const die0 = await verifyProjection(page, "1B porcelain");
  await shot(page, "1B-porcelain");
  const intersections = await page.locator(".wb2-die-legend").evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const path = document.querySelector<SVGPathElement>("[data-leader-line]")!;
    const ctm = path.getScreenCTM()!;
    const hits = [];
    for (let d = 0; d < path.getTotalLength(); d += 1) {
      const p = path.getPointAtLength(d).matrixTransform(ctm);
      if (p.x > rect.left + 1 && p.x < rect.right - 1 && p.y > rect.top + 1 && p.y < rect.bottom - 1)
        hits.push(p.x);
    }
    return hits.length;
  });
  expect(intersections).toBe(0);
  const die1 = page.locator('[data-die-key$=":2:1"]');
  const rect = await die1.boundingBox();
  await page.mouse.click(rect!.x + rect!.width / 2, rect!.y + rect!.height / 2);
  await expect(page.getByTestId("wb2-binding")).toContainText("Die 1 → Rank 5");
  await expect.poll(async () => Number(await canvas.getAttribute("data-frame"))).toBeGreaterThan(die0.frame);
  await verifyProjection(page, "1B die1");
  await page.mouse.click(die0.x, die0.y);
  await expect(page.getByTestId("wb2-binding")).toContainText("Die 0 → Rank 4");
  await setThemeMode(page, "basalt");
  await expect(canvas).toHaveAttribute("data-night", "true");
  await verifyProjection(page, "1B basalt");
  await shot(page, "1B-basalt");
  await page.getByTestId("wb2-repair").click();
  await expect(canvas).toHaveAttribute("data-cages", "0");
  await verifyProjection(page, "1B after W8A8");
  await page.getByTestId("wb25-revert-b").click();
  await expect(canvas).toHaveAttribute("data-cages", "16");
  expect(errors).toEqual([]);
});

test("WebGL 不可用时仍可用正视图与分片树完成选卡", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.addInitScript(() =>
    Object.defineProperty(window, "WebGL2RenderingContext", { value: undefined }),
  );
  await page.goto("/#/tools");
  await expect(page.getByTestId("wb2-hardware")).toHaveAttribute("data-mode", "fallback");
  await page.getByRole("button", { name: "P02 Card 3 Die 1", exact: true }).click();
  await expect(page.getByTestId("wb2-ruler-prefill")).toContainText("P02 Card 3 / Die 1");
  await page.getByTestId("wb2-tp4").click();
  await expect(page.getByTestId("wb2-binding")).toContainText("Rank 4");
  expect(errors).toEqual([]);
});
