import { expect, type Page, test } from "@playwright/test";
import { attachErrorCollector } from "./helpers/e2e-assertions";
import { setThemeMode } from "./helpers/v25-visual-metrics";

test.use({ viewport: { width: 1672, height: 941 } });
async function ready(page: Page, n = 7) {
  await expect(page.getByTestId("wb5-ready")).toBeVisible({ timeout: 40000 });
  await expect(page.getByTestId("wb5-throughput")).toHaveAttribute("data-ready", String(n), {
    timeout: 65000,
  });
}
async function capture(page: Page, name: string) {
  for (const theme of ["porcelain", "basalt"] as const) {
    await setThemeMode(page, theme);
    await expect(page.getByTestId("wb2-runtime")).toHaveAttribute("data-night", String(theme === "basalt"));
    await page.mouse.move(4, 4);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    await page.screenshot({ path: `test-results/batch4-final/${name}-${theme}.png` });
  }
}

test("5A · 独立报告、变量冻结、四台 32 卡拓扑、负载联动", async ({ page }) => {
  test.setTimeout(210000);
  const errors = attachErrorCollector(page),
    id = (s: string) => page.getByTestId(`wb5-${s}`);
  await page.goto("/#/tools");
  await page.getByTestId("wb25-tab-live").click();
  await expect(page.getByTestId("wb2-conservation")).toBeVisible({ timeout: 35000 });
  const before = await page.getByTestId("wb2-runtime").getAttribute("data-clock");
  await page.getByText("展开完整压测表").click();
  await ready(page);
  await expect(id("analysis")).toHaveAttribute("data-mode", "report");
  await expect(id("topology-B")).toHaveCount(0);
  for (const name of ["Avg", "P50", "P90", "P95", "P99", "Token Goodput", "抢占", "截断", "MeanConcurrency"])
    await expect(id("report")).toContainText(name);
  await page.getByText(/窗口与工具/).click();
  await expect(page.getByRole("region", { name: "样本与统计口径" })).toContainText("TotalGeneratedTokens");
  await page.getByText("收起明细").click();
  await id("report")
    .getByText(/开环 QPS/)
    .click();
  await ready(page);
  await expect(id("ttft")).toHaveAttribute("data-axis", "open");
  await page.getByRole("button", { name: "ttft · QPS=2", exact: true }).click();
  await ready(page);
  await expect(id("tpot")).toHaveAttribute("data-x", "2");
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByText("调参 A/B 对比").click();
  await ready(page);
  await expect(id("analysis")).toHaveAttribute("data-x", "32");
  await expect(id("topology-A")).toContainText("4,096 tok");
  await expect(id("topology-B")).toContainText("8,192 tok");
  for (const v of ["slots", "gateway", "memory"]) {
    await page.getByLabel("对比变量").selectOption(v);
    await expect(id("ready")).toBeVisible({ timeout: 35000 });
    await expect(id("topology-A")).toContainText("3P + 2D");
  }
  await page.getByLabel("对比变量").selectOption("parallel");
  await expect(id("analysis")).toHaveAttribute("data-variable", "parallel");
  await page.getByRole("button", { name: "确认风险，按点估推演 B" }).click();
  await expect(id("topology-B")).toContainText("TP8 · DP2", { timeout: 35000 });
  await expect(id("analysis")).toContainText("条件仿真");
  await page.getByRole("button", { name: "4 台配比" }).click();
  await ready(page);
  const a = id("topology-A"),
    b = id("topology-B");
  await expect(a).toContainText("3P + 1D");
  await expect(b).toContainText("2P + 2D");
  for (const column of [a, b]) await expect(column).toContainText("4 台 · 32 卡");
  await expect(a.locator(".wb5-slots")).toHaveAttribute("data-count", "16");
  await expect(b.locator(".wb5-slots")).toHaveCount(2);
  await expect(a).toContainText("待交接 KV 积压");
  await expect(b).toContainText("等槽 0 条");
  await expect(a.locator(".wb5-cells i").first()).toHaveCSS("background-color", "rgb(96, 101, 110)");
  await expect(b.locator(".wb5-cells i[data-filled=true]").first()).toHaveCSS(
    "background-color",
    "rgb(66, 127, 122)",
  );
  await expect(id("throughput").locator('[data-series="goodputReqPerSec"] path')).toHaveCount(2);
  await expect(id("throughput").locator('[data-series="outputTokPerSec"] path')).toHaveCount(2);
  await expect(id("ttft").locator("[data-slo]")).toHaveAttribute("data-slo", "3000");
  await expect(id("tpot").locator("[data-slo]")).toHaveAttribute("data-slo", "50");
  const cell = id("report").locator('[data-metric="TTFT"][data-stat="P95"]');
  expect(Number(await cell.getAttribute("data-a"))).toBeGreaterThan(
    Number(await cell.getAttribute("data-b")),
  );
  console.log("5A", await a.innerText(), await b.innerText(), await cell.innerText());
  await capture(page, "5A");
  await id("throughput").locator('[data-point="16"]').click();
  await ready(page);
  for (const name of ["ttft", "tpot", "analysis"]) await expect(id(name)).toHaveAttribute("data-x", "16");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("wb2-runtime")).toHaveAttribute("data-clock", before!);
  expect(errors).toEqual([]);
});

test("5B · 真实 #09 分歧、8px 逐请求守恒、共同时间轴与原位返回", async ({ page }) => {
  test.setTimeout(170000);
  const errors = attachErrorCollector(page),
    id = (s: string) => page.getByTestId(`wb5-${s}`);
  await page.goto("/#/tools");
  await page.getByTestId("wb25-tab-live").click();
  await expect(page.getByTestId("wb2-conservation")).toBeVisible({ timeout: 35000 });
  await page.getByText("调参 A/B 对比").click();
  await page.getByRole("button", { name: "2.84s 算例" }).click();
  await ready(page, 8);
  const t = id("divergence");
  await expect(t).toHaveAttribute("data-at", "2840");
  await expect(t).toContainText("#09");
  await expect(t).toContainText("6,144 tok");
  await expect(t).toContainText("4,096 tok");
  await expect(t).toContainText("余 2,048 tok");
  await expect(id("tradeoff")).toContainText("P99 上升");
  const strip = id("distribution");
  await expect(strip).toHaveCSS("height", "8px");
  const counts = await strip
    .locator("i")
    .evaluateAll((nodes) => nodes.map((n) => Number(n.getAttribute("data-count"))));
  expect(counts.reduce((s, v) => s + v, 0)).toBe(Number(await strip.getAttribute("data-total")));
  expect(counts).toEqual([41, 12, 19]);
  await page.getByRole("button", { name: "收起 ↑" }).click();
  await expect(page.locator(".wb5-chips")).toHaveCount(0);
  await page.getByRole("button", { name: "查看退化 ↓" }).click();
  await page.getByText("点击回放分歧帧").click();
  for (const s of ["divergence", "topology-A", "topology-B"])
    await expect(id(s)).toHaveAttribute("data-clock", "2840");
  console.log("5B", await t.innerText(), counts, await id("tradeoff").innerText());
  await capture(page, "5B");
  await setThemeMode(page, "porcelain");
  await page.getByTestId("wb25-model-badge").click();
  await expect(page.getByRole("menuitem")).toHaveCount(4);
  await page.screenshot({ path: "test-results/batch4-final/5B-menu-porcelain.png" });
  await page.keyboard.press("Escape");
  const chips = page.locator(".wb5-chips button");
  await expect(chips).toHaveCount(counts[2]!);
  const key = await chips.first().getAttribute("data-key");
  const x = await id("analysis").getAttribute("data-x");
  await chips.first().click();
  await expect(id("trace")).toHaveAttribute("data-key", key!);
  const gantt = page.getByTestId("wb3-gantt");
  await expect(gantt.locator("[data-track=reference]")).toBeVisible({ timeout: 30000 });
  const widths = await gantt.evaluate((svg) =>
    Array.from(svg.querySelectorAll("[data-track]"), (g) => {
      const rects = Array.from(g.querySelectorAll("rect.wb3-time,rect.wb3-prefix,rect.wb3-idle"));
      return {
        expected:
          (Number(g.getAttribute("data-e2e")) / Number(svg.getAttribute("data-domain"))) *
          Number(svg.getAttribute("data-width")),
        width: rects.reduce((t, r) => t + Number(r.getAttribute("width")), 0),
      };
    }),
  );
  expect(widths).toHaveLength(3);
  for (const v of widths) expect(v.width).toBeCloseTo(v.expected, 4);
  console.log("3 A/B", key, widths);
  await capture(page, "3-ab-dual");
  await page.getByRole("button", { name: "返回 A/B 对比" }).click();
  await expect(id("analysis")).toHaveAttribute("data-x", x!);
  await expect(t).toHaveAttribute("data-clock", "2840");
  await expect(chips).toHaveCount(counts[2]!);
  expect(errors).toEqual([]);
});

test("2B · 冻结混部配置，切换负载后重用基线，退出保留原帧", async ({ page }) => {
  test.setTimeout(140000);
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools");
  await page.getByTestId("wb2-mixed").click();
  await page.getByTestId("wb25-tab-live").click();
  await expect(page.getByTestId("wb2-mixed-flow")).toBeVisible({ timeout: 35000 });
  const before = await page.getByTestId("wb2-runtime").getAttribute("data-clock");
  await page.getByText("展开完整压测表").click();
  await ready(page);
  await expect(page.getByTestId("wb5-analysis")).toContainText("单机混部");
  await page.getByRole("button", { name: "调参 A/B 对比" }).click();
  await ready(page);
  await expect(page.getByLabel("对比变量").locator('option[value="ratio"]')).toBeDisabled();
  await expect(page.getByTestId("wb5-topology-A")).toContainText("4,096 tok");
  await expect(page.getByTestId("wb5-topology-B")).toContainText("8,192 tok");
  for (const x of [16, 24, 16]) {
    await page.getByTestId("wb5-throughput").locator(`[data-point="${x}"]`).click();
    await ready(page);
    await expect(page.getByTestId("wb5-analysis")).toHaveAttribute("data-x", String(x));
    await expect(page.getByTestId("wb5-topology-A")).toContainText("统一调度");
  }
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("wb2-runtime")).toHaveAttribute("data-clock", before!);
  await expect(page.getByTestId("wb2-conservation")).toContainText("C=24");
  expect(errors).toEqual([]);
});
