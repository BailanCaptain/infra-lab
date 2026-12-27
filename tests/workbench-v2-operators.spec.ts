import { expect, type Page, test } from "@playwright/test";
import { assertNoHorizontalOverflow, attachErrorCollector } from "./helpers/e2e-assertions";
import { setThemeMode } from "./helpers/v25-visual-metrics";

test.use({ viewport: { width: 1672, height: 941 } });

async function inspect(page: Page, mixed = false) {
  await page.goto("/#/tools");
  if (mixed) await page.getByTestId("wb2-mixed").click();
  await page.getByTestId("wb25-tab-live").click();
  await expect(page.getByTestId("wb2-plot-throughput")).toHaveAttribute("data-ready", "7", {
    timeout: 45000,
  });
  const clock = await page.getByTestId("wb2-runtime").getAttribute("data-clock");
  await page
    .locator(`${mixed ? ".wb2-engine" : ".wb2-prefill"} header button`)
    .first()
    .click();
  await expect(page.getByTestId("wb4-bands")).toBeVisible();
  return clock;
}

async function screenshot(page: Page, stage: "4A" | "4B") {
  await page.mouse.move(1, 1);
  for (const theme of ["porcelain", "basalt"] as const) {
    await setThemeMode(page, theme);
    await expect(page.getByTestId("wb2-runtime")).toHaveAttribute("data-night", String(theme === "basalt"));
    await assertNoHorizontalOverflow(page);
    await page.screenshot({
      path: `test-results/batch3-final/${stage}-${theme}.png`,
      animations: "disabled",
    });
  }
}
async function checkColumns(page: Page) {
  const rows = await page.locator(".wb4-bands .wb4-cols").evaluateAll((cols) =>
    cols.map((row) =>
      Array.from(row.children, (cell) => {
        const b = cell.getBoundingClientRect();
        return b.x + b.width / 2;
      }),
    ),
  );
  expect(rows).toHaveLength(4);
  for (const r of rows) {
    expect(r).toHaveLength(8);
    for (const [i, x] of r.entries()) expect(Math.abs(x - rows[0]![i]!)).toBeLessThan(1);
  }
}
async function dispatch(page: Page) {
  const el = page.getByTestId("wb4-dispatch");
  await expect(el).toBeVisible();
  const data = await el.evaluate((d) => {
    const cards = Array.from(document.querySelectorAll<HTMLElement>(".wb4-histograms button"));
    return {
      focus: Number(d.dataset.focus),
      tokens: Number(d.dataset.tokens),
      k: Number(d.dataset.topk),
      total: Number(d.dataset.total),
      counts: cards.map((c) => Number(c.dataset.total)),
      slow: cards.findIndex((c) => c.dataset.slow === "true"),
      bins: cards.map((c) =>
        Array.from(c.querySelectorAll<HTMLElement>("[data-count]")).reduce(
          (s, i) => s + Number(i.dataset.count),
          0,
        ),
      ),
      flows: Array.from(d.querySelectorAll("path"), (p) => Number(p.dataset.count)),
    };
  });
  expect(data.total).toBe(data.tokens * data.k);
  expect(data.counts.reduce((s, n) => s + n, 0)).toBe(data.total);
  expect(data.bins).toEqual(data.counts);
  expect(data.flows.length).toBeLessThanOrEqual(8);
  expect(data.flows.reduce((s, n) => s + n, 0)).toBe(data.counts[data.focus]);
  return data;
}
test("4A → 4B · 同步关键路径、聚合扇入、分片归约和逐 Rank 空等", async ({ page }) => {
  test.setTimeout(100000);
  const errors = attachErrorCollector(page);
  const clock = await inspect(page);
  const stage = page.getByTestId("wb4-stage"),
    cost = page.getByTestId("wb4-cost"),
    lesson = page.getByTestId("wb4-lesson");
  await expect(stage).toHaveAttribute("data-expanded", "false");
  await expect(stage).toHaveAttribute("data-layer", "34");
  await expect(page.locator(".wb4-heads button").first()).toContainText("R1");
  await expect(page.locator(".wb4-kv [data-new=true]").first()).toBeVisible();
  for (const lane of ["P02", "P03", "D01", "D02", "P01"]) {
    await page.getByTestId(`wb4-lane-${lane}`).click();
    await expect(stage).toHaveAttribute("data-lane", lane);
    await expect(page.locator(".wb4-bands>h3")).toContainText(lane);
    await dispatch(page);
  }
  const layers = page.getByLabel("选择模型层");
  await layers.selectOption("0");
  await expect(page.locator(".wb4-dense")).toBeVisible();
  await expect(page.getByTestId("wb4-dispatch")).toHaveCount(0);
  await layers.selectOption("35");
  await page.getByLabel("上一层").click();
  await expect(stage).toHaveAttribute("data-layer", "34");
  await page.getByRole("button", { name: /下一算子/ }).click();
  await expect(stage).toHaveAttribute("data-op", "3");
  await page.getByLabel("播放算子").click();
  await expect(stage).toHaveAttribute("data-op", "4");
  await page.getByLabel("复位算子").click();
  await checkColumns(page);
  const a = await dispatch(page);
  expect(a.focus).toBe(a.slow);
  expect([a.tokens, a.k, a.total]).toEqual([4096, 8, 32768]);
  const target = (a.slow + 1) % 8;
  await page.getByTestId(`wb4-card-${target}`).hover();
  expect((await dispatch(page)).focus).toBe(target);
  await page.mouse.move(2, 2);
  expect((await dispatch(page)).focus).toBe(a.slow);
  await screenshot(page, "4A");
  const critical = Number(await cost.getAttribute("data-ms"));
  const parts = await cost
    .locator(".wb4-parts span")
    .evaluateAll((els) => els.reduce((sum, el) => sum + Number(el.getAttribute("data-ms")), 0));
  expect(critical).toBeCloseTo(parts, 8);
  const checkCostBarGeometry = async (laneLabel: string) => {
    const geom = await cost.locator(".wb4-parts").evaluate((bar) => {
      const barRect = bar.getBoundingClientRect();
      const style = getComputedStyle(bar);
      const innerWidth =
        barRect.width - parseFloat(style.borderLeftWidth || "0") - parseFloat(style.borderRightWidth || "0");
      const spans = Array.from(bar.querySelectorAll<HTMLElement>(":scope > span")).map((s) => ({
        key: s.dataset.key ?? "",
        ms: Number(s.dataset.ms ?? "0"),
        width: s.getBoundingClientRect().width,
      }));
      return { innerWidth, spans };
    });
    const totalW = geom.spans.reduce((s, p) => s + p.width, 0);
    const totalMs = geom.spans.reduce((s, p) => s + p.ms, 0);
    expect(totalW, `${laneLabel} 比例条总宽度应填满容器`).toBeGreaterThan(geom.innerWidth - 2);
    expect(totalW, `${laneLabel} 比例条总宽度不应溢出容器`).toBeLessThanOrEqual(geom.innerWidth + 2);
    const attn = geom.spans.find((p) => p.key === "attention");
    expect(attn, `${laneLabel} 应包含 attention 分段`).toBeTruthy();
    const expectedRatio = attn!.ms / totalMs;
    const actualRatio = attn!.width / totalW;
    expect(
      Math.abs(actualRatio - expectedRatio),
      `${laneLabel} attention 视觉占比应与耗时比例一致`,
    ).toBeLessThan(0.04);
    return { totalMs, expectedRatio, actualRatio };
  };
  await checkCostBarGeometry("P01 L34");
  // P2-9: Switch to Decode D01 L34 (< 1 ms total critical path) and verify no Flexbox <1 blank gap
  await page.getByTestId("wb4-lane-D01").click();
  await expect(stage).toHaveAttribute("data-lane", "D01");
  await expect(stage).toHaveAttribute("data-layer", "34");
  const decodeBar = await checkCostBarGeometry("D01 L34");
  expect(decodeBar.totalMs).toBeLessThan(1);
  expect(decodeBar.actualRatio).toBeGreaterThan(0.4);
  expect(decodeBar.actualRatio).toBeLessThan(0.5);
  await page.getByTestId("wb4-lane-P01").click();
  await expect(stage).toHaveAttribute("data-lane", "P01");
  await page.getByTestId("wb4-open-matrix").click();
  await expect(stage).toHaveAttribute("data-expanded", "true");
  await expect(lesson).toHaveAttribute("data-phase", "3");
  await checkColumns(page);
  expect(Number(await cost.getAttribute("data-ms"))).toBe(critical);
  expect((await dispatch(page)).counts).toEqual(a.counts);
  const shapes = page.getByTestId("wb4-shapes");
  for (const text of ["TP16", "16384", "1024", "6144"]) await expect(shapes).toContainText(text);
  const products = await lesson
    .locator("[data-partial]")
    .evaluateAll((els) => els.map((el) => Number(el.getAttribute("data-partial"))));
  expect(products).toEqual([7, 5, 4, 3, 2, 2, 3, 6]);
  await expect(page.getByTestId("wb4-sum")).toHaveAttribute("data-sum", "32");
  await expect(lesson.locator(".wb4-arrow em")).toHaveCount(8);
  const ranks = await page
    .getByTestId("wb4-barrier")
    .locator("[data-rank]")
    .evaluateAll((els) =>
      els.map((el) => ({
        compute: Number(el.getAttribute("data-compute")),
        wait: Number(el.getAttribute("data-wait")),
        limit: Number(el.getAttribute("data-limit")),
      })),
    );
  expect(ranks).toHaveLength(16);
  expect(Math.max(...ranks.map((x) => x.wait))).toBeGreaterThan(0);
  for (const r of ranks) expect(r.compute + r.wait).toBe(Math.max(...ranks.map((x) => x.compute)));
  const limit = ranks[0]!.limit;
  expect(limit).toBe(Math.max(...ranks.map((x) => x.compute)));
  expect(Number(await cost.getAttribute("data-mean"))).toBeLessThan(limit / 1e6);
  console.log(
    "P01 L34",
    JSON.stringify({
      a,
      critical,
      products,
      limit,
      idleMax: Math.max(...ranks.map((r) => r.wait)),
      slowRank: ranks.findIndex((r) => !r.wait),
    }),
  );
  await screenshot(page, "4B");
  await page.getByTestId("wb4-term-0").click();
  await expect(page.getByTestId("wb4-sum")).toContainText("2×3 + 1×1");
  await page.getByLabel("复位矩阵").click();
  await expect(lesson).toHaveAttribute("data-phase", "0");
  const scalarValues = () =>
    lesson
      .locator("[data-scalar]")
      .evaluateAll((els) =>
        Object.fromEntries(els.map((el) => [el.getAttribute("data-scalar"), el.textContent])),
      );
  const input = await scalarValues();
  expect(Object.keys(input)).toHaveLength(32);
  await page.getByLabel("播放矩阵").click();
  for (const phase of [1, 2, 3]) {
    await expect(lesson).toHaveAttribute("data-phase", String(phase));
    expect(await scalarValues()).toEqual(input);
    await expect(lesson.locator(".wb4-arrow em")).toHaveCount(phase === 3 ? 8 : 0);
    if (phase === 1) await expect(page.getByTestId("wb4-sum")).not.toHaveAttribute("data-sum", "32");
    else await expect(page.getByTestId("wb4-sum")).toHaveAttribute("data-sum", "32");
  }
  await expect(lesson).toHaveAttribute("data-playing", "false");
  await page.getByTestId("wb4-phase-1").click();
  await expect(lesson).toHaveAttribute("data-phase", "1");
  await lesson.getByRole("button", { name: /O_proj/ }).click();
  await expect(stage).toHaveAttribute("data-expanded", "false");
  await page.getByRole("button", { name: "返回总览" }).click();
  await expect(page.getByTestId("wb2-runtime")).toHaveAttribute("data-clock", clock!);
  await expect(page.getByTestId("wb2-performance")).toBeVisible();
  expect(errors).toEqual([]);
});

test("混部单机只呈现机内通信，返回保持当前帧", async ({ page }) => {
  test.setTimeout(80000);
  const errors = attachErrorCollector(page);
  const clock = await inspect(page, true);
  await expect(page.locator("[data-testid^=wb4-lane-]")).toHaveCount(1);
  await expect(page.locator(".wb4-network")).not.toContainText("Mooncake");
  const d = await dispatch(page);
  expect(d.total).toBe(32768);
  await page.getByTestId("wb4-open-matrix").click();
  await expect(page.getByTestId("wb4-barrier").locator("[data-rank]")).toHaveCount(16);
  await page.setViewportSize({ width: 1280, height: 900 });
  await assertNoHorizontalOverflow(page);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("wb4-lesson")).toHaveCount(0);
  await expect(page.getByTestId("wb4-stage")).toHaveAttribute("data-expanded", "false");
  await expect(page.getByTestId("wb4-bands")).toBeVisible();
  await expect(page.getByTestId("wb2-runtime")).toHaveAttribute("data-clock", clock!);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("wb4-stage")).toHaveCount(0);
  await expect(page.getByTestId("wb2-mixed-flow")).toBeVisible();
  await expect(page.getByTestId("wb2-runtime")).toHaveAttribute("data-clock", clock!);
  expect(errors).toEqual([]);
});
