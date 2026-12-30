import { expect, type Page, test } from "@playwright/test";
import { attachErrorCollector } from "./helpers/e2e-assertions";
import { setThemeMode } from "./helpers/v25-visual-metrics";

const sizes = [
  [1280, 800],
  [1440, 900],
  [1672, 941],
  [1920, 1080],
  [2560, 1440],
] as const;
const themes = ["porcelain", "basalt"] as const;

function measure() {
  const root = document.querySelector<HTMLElement>(".wb2")!;
  const visible = (el: Element) =>
    el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible";
  const small = new Set<string>();
  let minSize = Infinity;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || !n.textContent?.trim() || !visible(el)) continue;
    const matrix = el instanceof SVGGraphicsElement ? el.getScreenCTM() : null;
    const font = parseFloat(getComputedStyle(el).fontSize) * (matrix ? Math.hypot(matrix.c, matrix.d) : 1);
    minSize = Math.min(minSize, font);
    if (font < 12 - 0.001)
      small.add(
        `${el.tagName}.${el.getAttribute("class") ?? ""} ${n.textContent.slice(0, 20)} ${font.toFixed(3)}`,
      );
  }
  const tables = Array.from(root.querySelectorAll<HTMLTableElement>(".wb5-table, .wb2-metrics"))
    .filter(visible)
    .map((table) => {
      const container = table.parentElement!;
      const bounds = container.getBoundingClientRect();
      let gap = Infinity,
        numericGap = Infinity,
        padding = Infinity,
        clip = 0;
      for (const row of table.rows) {
        let end = -Infinity,
          lastNumber = -Infinity;
        for (const cell of row.cells) {
          const style = getComputedStyle(cell);
          padding = Math.min(padding, parseFloat(style.paddingLeft), parseFloat(style.paddingRight));
          const range = document.createRange();
          range.selectNodeContents(cell);
          const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0);
          const left = Math.min(...rects.map((r) => r.left)),
            right = Math.max(...rects.map((r) => r.right));
          gap = Math.min(gap, left - end);
          clip = Math.max(clip, bounds.left - left, right - bounds.right);
          end = right;
          if (cell.tagName === "TD" && row.parentElement?.tagName === "TBODY") {
            const numbers = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
            const textRects: DOMRect[] = [];
            for (let t = numbers.nextNode(); t; t = numbers.nextNode()) {
              if (!t.textContent?.trim()) continue;
              range.selectNodeContents(t);
              textRects.push(...range.getClientRects());
            }
            if (!textRects.length) throw Error("表格数值不可见");
            numericGap = Math.min(numericGap, Math.min(...textRects.map((r) => r.left)) - lastNumber);
            lastNumber = Math.max(...textRects.map((r) => r.right));
          }
        }
      }
      return {
        gap,
        numericGap,
        padding,
        clip,
        width: container.clientWidth,
        scroll: container.scrollWidth,
        headers: Array.from(table.rows[0]!.cells, (c) => c.textContent),
      };
    });
  let pointGap = Infinity,
    labelGap = Infinity,
    axisGap = Infinity;
  const annotations: number[] = [];
  const gap = (a: DOMRect, b: DOMRect) =>
    Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom);
  const rect = (el: Element) => el.getBoundingClientRect();
  for (const plot of Array.from(root.querySelectorAll(".wb5-plot")).filter(visible)) {
    const labels = Array.from(plot.querySelectorAll("[data-annotation] text"), rect);
    annotations.push(labels.length);
    for (const el of plot.querySelectorAll<SVGGElement>("[data-annotation]")) {
      const path = el.querySelector<SVGPathElement>("path")!;
      const dot = plot.querySelector<SVGCircleElement>(
        `[data-series="${el.dataset.annotation}"][data-side="${el.dataset.side}"] [data-selected=true]`,
      )!;
      const origin = path.getPointAtLength(0);
      if (
        !(path.getTotalLength() > 0) ||
        !(Math.hypot(origin.x - dot.cx.baseVal.value, origin.y - dot.cy.baseVal.value) < 0.1)
      )
        throw Error("标注引线没有接到选中数据点");
    }
    for (const [i, box] of labels.entries()) {
      for (const other of labels.slice(i + 1)) labelGap = Math.min(labelGap, gap(box, other));
      for (const point of plot.querySelectorAll("circle"))
        pointGap = Math.min(pointGap, gap(box, rect(point)));
      for (const tick of plot.querySelectorAll("svg text:not(.wb5-halo),.wb5-slo"))
        axisGap = Math.min(axisGap, gap(box, rect(tick)));
    }
  }

  // Parse the computed CSS (including color-mix) using the browser's own sRGB compositor.
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const luminance = () => {
    const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), (v) => v / 255).map((v) =>
      v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  function contrast(el: Element, stroke: boolean) {
    const ancestors: Element[] = [];
    for (let p = el.parentElement; p; p = p.parentElement) ancestors.unshift(p);
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 1, 1);
    for (const node of ancestors) {
      ctx.fillStyle = getComputedStyle(node).backgroundColor;
      ctx.fillRect(0, 0, 1, 1);
    }
    const bg = luminance();
    ctx.globalAlpha = [el, ...ancestors].reduce((v, e) => v * Number(getComputedStyle(e).opacity), 1);
    ctx.fillStyle = stroke
      ? getComputedStyle(el).stroke
      : el instanceof SVGElement
        ? getComputedStyle(el).fill
        : getComputedStyle(el).color;
    ctx.fillRect(0, 0, 1, 1);
    const fg = luminance();
    return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
  }
  const ratios = (selector: string, stroke = false) =>
    Array.from(root.querySelectorAll(selector))
      .filter(visible)
      .map((el) => contrast(el, stroke));
  const text = ratios(
    "nav button[aria-current=page], .wb5-table th, .wb5-table td[data-stat=P95],.wb5-halo, .wb5-station strong, .wb5-station em",
  );
  const lines = ratios(
    ".wb5-plot [data-series] path,.wb5-plot [data-slo] path,.wb2-plot [data-series] path,.wb5-connector",
    true,
  );
  const inline = Array.from(
    root.querySelectorAll<HTMLElement>(".wb2-summary,.wb2-cards,.wb5,.wb5-config,.wb5-legend"),
  )
    .filter(visible)
    .map((el) => el.scrollWidth - el.clientWidth);
  const pipeline = Array.from(
    root.querySelectorAll<HTMLElement>(".wb5-trace,.wb5-trace-path,.wb5-trace-path>div,.wb5-station"),
    (el) => el.scrollWidth - el.clientWidth,
  );
  return {
    minSize,
    small: [...small],
    tables,
    annotations,
    labelGap,
    pointGap,
    axisGap,
    overflow: document.documentElement.scrollWidth - innerWidth,
    ink: Math.min(...text),
    graph: Math.min(...lines),
    lines: lines.length,
    inline: Math.max(0, ...inline),
    pipeline: Math.max(0, ...pipeline),
  };
}

async function inspect(page: Page, state: string) {
  const comparison = state === "5A" || state === "5B";
  const results = [];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const theme of themes) {
      await setThemeMode(page, theme);
      await page.mouse.move(1, 1);
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      });
      const title = `${state}-${width}x${height}-${theme}`;
      const tabs = page.locator('nav[aria-label="工作台视图"]:visible button');
      await expect(tabs, title).toHaveCount(2);
      await expect(tabs, title).toHaveText([/01 物理部署/, /02 运行与性能/]);
      const m = await page.evaluate(measure);
      const msg = `${title} ${JSON.stringify(m)}`;
      expect(m.overflow, msg).toBeLessThanOrEqual(0);
      if (theme === "basalt") {
        expect(m.ink, msg).toBeGreaterThanOrEqual(4.5);
        if (comparison || state === "3-ab-dual" || state === "2A" || state === "2B") {
          expect(m.lines, msg).toBeGreaterThan(0);
          expect(m.graph, msg).toBeGreaterThanOrEqual(3);
        }
      }
      if (state === "5B")
        expect(
          await page.getByTestId("wb5-distribution").evaluate((el) => el.getBoundingClientRect().height),
          msg,
        ).toBe(8);
      if (width >= 1280) {
        expect(m.small, msg).toEqual([]);
        expect(m.minSize, msg).toBeGreaterThanOrEqual(12 - 0.001);
        expect(m.pipeline, msg).toBe(0);
        expect(m.inline, msg).toBe(0);
        if (["2A", "2B", "report", "reconcile", "5A", "5B"].includes(state))
          expect(m.tables, msg).toHaveLength(1);
        for (const t of m.tables) {
          expect(t.padding, msg).toBeGreaterThanOrEqual(8);
          expect(t.gap, msg).toBeGreaterThanOrEqual(10);
          expect(t.numericGap, msg).toBeGreaterThanOrEqual(10);
          expect(t.scroll, msg).toBeLessThanOrEqual(t.width);
          expect(t.clip, msg).toBe(0);
          if (comparison)
            expect(t.headers.slice(1), msg).toEqual([
              "Avg",
              "P50",
              "P90",
              "P95 (A→B)",
              "P99 (A→B)",
              "Δ 变化",
            ]);
        }
        if (comparison) {
          expect(m.annotations, msg).toEqual([4, 2, 2]);
          expect(m.labelGap, msg).toBeGreaterThan(0);
          expect(m.pointGap, msg).toBeGreaterThan(0);
          expect(m.axisGap, msg).toBeGreaterThan(0);
        }
      }
      if (
        (width === 1280 &&
          ((theme === "porcelain" && ["1A", "2A", "5A", "3-ab-dual"].includes(state)) || state === "5B")) ||
        (width === 1672 && (comparison || state === "3-ab-dual")) ||
        (width === 1440 && state === "5B")
      ) {
        const png = await page.screenshot({
          path: `test-results/batch5-final/${title}.png`,
          animations: "disabled",
        });
        expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([width, height]);
        expect(png.length).toBeGreaterThan(30000);
      }
      results.push(m);
    }
  }
  console.log(state, `${sizes.length * themes.length} views`, {
    font: Math.min(...results.map((m) => m.minSize)),
    ink: Math.min(...results.filter((_, i) => i % 2).map((m) => m.ink)),
    lines: Math.min(...results.filter((_, i) => i % 2).map((m) => m.graph)),
    ...(comparison && { at1280: JSON.stringify(results.slice(0, 2)) }),
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await setThemeMode(page, "porcelain");
}

test("部署、运行、追踪及算子 · 五档桌面视口与昼夜", async ({ page }) => {
  test.setTimeout(300000);
  const errors = attachErrorCollector(page);
  const id = (s: string) => page.getByTestId(`wb${s}`);
  await page.goto("/#/tools");
  await expect(id("2-canvas")).toHaveAttribute("data-renderer", "webgl");
  await expect
    .poll(async () => Number(await id("2-canvas").getAttribute("data-triangles")))
    .toBeGreaterThan(0);
  await inspect(page, "1A");
  await id("2-model").click();
  await id("2-oom-example").click();
  await expect(id("2-repair")).toBeVisible();
  await inspect(page, "1B");
  await page.reload();
  await expect(id("25-unrecoverable-reset")).toBeVisible();
  await id("25-unrecoverable-reset").click();
  await id("25-tab-live").click();
  await expect(id("2-plot-throughput")).toHaveAttribute("data-ready", "7", { timeout: 50000 });
  await inspect(page, "2A");
  await page.getByLabel("追踪任意请求").selectOption("16");
  await expect(id("3-gantt").locator("[data-track=reference]")).toBeVisible({ timeout: 30000 });
  await inspect(page, "3");
  await page.keyboard.press("Escape");
  await page.locator(".wb2-prefill header button").first().click();
  await expect(id("4-bands")).toBeVisible();
  await inspect(page, "4A");
  await id("4-open-matrix").click();
  await expect(id("4-lesson")).toBeVisible();
  await inspect(page, "4B");
  await page.getByRole("button", { name: "返回总览" }).click();
  await page.getByLabel("运行架构").selectOption("mixed");
  await expect(id("2-mixed-flow")).toBeVisible({ timeout: 45000 });
  await expect(id("2-plot-throughput")).toHaveAttribute("data-ready", "7", { timeout: 50000 });
  await inspect(page, "2B");
  expect(errors).toEqual([]);
});
test("AISBench · 单侧全表与真机对账", async ({ page }) => {
  test.setTimeout(140000);
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools");
  await page.locator(".wb5-menu>button").click();
  await page.getByRole("menuitem").nth(3).click();
  await page.getByText("载入仓库真机样例").click();
  await expect(page.getByTestId("wb5-reconcile")).toContainText("GLM-5.3", { timeout: 45000 });
  await inspect(page, "reconcile");
  await page.getByText("查看推演估算").click();
  await expect(page.getByTestId("wb5-report")).toBeVisible();
  await inspect(page, "report");
  expect(errors).toEqual([]);
});
test("A/B · 真实 Range 间距、跨轴折线标注、8px 收益带和双轨", async ({ page }) => {
  test.setTimeout(260000);
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools");
  await page.getByTestId("wb25-tab-live").click();
  await expect(page.getByTestId("wb2-conservation")).toBeVisible({ timeout: 45000 });
  await page.getByText("调参 A/B 对比").click();
  for (const ratio of [true, false]) {
    await page.getByRole("button", { name: ratio ? "4 台配比" : "2.84s 算例" }).click();
    await expect(page.getByTestId("wb5-throughput")).toHaveAttribute("data-ready", ratio ? "7" : "8", {
      timeout: 60000,
    });
    const analysis = page.getByTestId("wb5-analysis");
    expect(Number(await analysis.getAttribute("data-x")).toFixed(3)).toBe(ratio ? "32.000" : "2.965");
    await expect(analysis).toContainText(ratio ? "C=32" : "QPS=2.965");
    await inspect(page, ratio ? "5A" : "5B");
  }
  await page.locator(".wb5-chips button").first().click();
  await expect(page.locator("[data-track=reference]")).toBeVisible({ timeout: 30000 });
  await expect(page.locator(".wb5-station")).toHaveCount(14);
  await inspect(page, "3-ab-dual");
  expect(errors).toEqual([]);
});

test("五轮部署 ⇄ 运行 · 实际 WebGL 上下文及资源回收", async ({ page }) => {
  test.setTimeout(180000);
  const errors = attachErrorCollector(page);
  // Retain actual context references after canvas removal, including short-lived mounts.
  await page.addInitScript(() => {
    const seen = new Set<WebGL2RenderingContext>();
    Object.assign(window, {
      deploymentResources: () =>
        Array.from(seen, (gl) => {
          const canvas = gl.canvas as HTMLCanvasElement;
          return {
            lost: gl.isContextLost(),
            connected: canvas.isConnected,
            disposed: canvas.dataset.disposed === "true",
            geometries: Number(canvas.dataset.geometries),
            textures: Number(canvas.dataset.textures),
            triangles: Number(canvas.dataset.triangles),
          };
        }),
    });
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = new Proxy(get, {
      apply(target, canvas, args) {
        const context = Reflect.apply(target, canvas, args);
        if (context instanceof WebGL2RenderingContext && canvas.dataset.testid === "wb2-canvas")
          seen.add(context);
        return context;
      },
    });
  });
  const resources = () =>
    page.evaluate(() =>
      (
        window as unknown as {
          deploymentResources: () => {
            lost: boolean;
            connected: boolean;
            disposed: boolean;
            geometries: number;
            textures: number;
            triangles: number;
          }[];
        }
      ).deploymentResources(),
    );
  await page.goto("/#/tools");
  const released = async () => {
    await expect
      .poll(async () =>
        (await resources()).filter(
          (r) => !r.lost || r.connected || !r.disposed || r.geometries !== 0 || r.textures !== 0,
        ),
      )
      .toEqual([]);
  };
  const mounts = [];
  for (let i = 0; i <= 5; i++) {
    const canvas = page.getByTestId("wb2-canvas");
    await expect(canvas).toHaveAttribute("data-renderer", "webgl");
    await expect.poll(async () => Number(await canvas.getAttribute("data-triangles"))).toBeGreaterThan(0);
    const all = await resources();
    const active = all.filter((r) => !r.lost);
    expect(active).toHaveLength(1);
    const current = active[0]!;
    expect(current.connected).toBe(true);
    expect(current.geometries).toBeGreaterThan(0);
    expect(current.textures).toBeGreaterThan(0);
    expect(current.triangles).toBeGreaterThan(0);
    mounts.push(current);
    // The initial EP32 view switches to the calibrated dual EP16 when entering 02.
    if (i > 1) expect(current).toEqual(mounts[1]);
    if (i === 5) break;
    await page.getByTestId("wb25-tab-live").click();
    await expect(page.getByTestId("wb2-conservation")).toBeVisible({ timeout: 45000 });
    await released();
    await page.getByTestId("wb25-tab-deploy").click();
  }
  await page.evaluate(() => {
    location.hash = "#/";
  });
  await expect(page.getByTestId("wb2-canvas")).toHaveCount(0);
  await released();
  const final = await resources();
  expect(final.length).toBeGreaterThanOrEqual(6);
  console.log(
    "WebGL mounts",
    mounts.map((r) => [r.geometries, r.textures, r.triangles]),
    "released",
    final.length,
    final.at(-1),
  );
  expect(errors).toEqual([]);
});
