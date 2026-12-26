import { expect, type Page, test } from "@playwright/test";
import { attachErrorCollector } from "./helpers/e2e-assertions";
import { setThemeMode } from "./helpers/v25-visual-metrics";

async function conserve(page: Page, target?: number) {
  const data = await page.getByTestId("wb2-conservation").evaluate((node) => {
    const { count, buckets, arrived, completed } = (node as HTMLElement).dataset;
    const ids = (JSON.parse(buckets!) as number[][]).flat();
    return {
      count: Number(count),
      net: Number(arrived) - Number(completed),
      total: ids.length,
      unique: new Set(ids).size,
    };
  });
  expect(data.unique).toBe(data.count);
  expect(data.net).toBe(data.count);
  expect(data.total).toBe(data.count);
  if (target !== undefined) expect(data.count).toBe(target);
}

test("2A · PD 现场、守恒、时钟、负载点双向联动与昼夜同轴曲线", async ({ page }) => {
  test.setTimeout(130000);
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1672, height: 941 });
  await page.goto("/#/tools");
  const id = (s: string) => page.getByTestId(`wb2-${s}`);
  await page.getByTestId("wb25-tab-live").click();
  const pd = id("pd-flow");
  const runtime = id("runtime");
  await expect(pd).toBeVisible({ timeout: 35000 });
  await expect(pd.locator(".wb2-prefill")).toHaveCount(3);
  await expect(pd.locator(".wb2-decode")).toHaveCount(2);
  await expect(pd.locator(".wb2-bridge [data-history=true]").first()).toBeVisible();
  await expect(pd.locator(".wb2-seats i")).toHaveCount(20);
  await expect(pd.locator(".wb2-bridge")).toHaveCount(3);
  await expect(id("plot-throughput")).toHaveAttribute("data-ready", "7", { timeout: 45000 });
  await expect(id("plot-throughput").locator("[data-axis=right]")).toHaveCount(1);
  await expect(id("plot-throughput").locator("[data-series=goodputReqPerSec] path")).toHaveAttribute(
    "stroke-dasharray",
    "7 5",
  );
  await expect(id("plot-ttft").locator("[data-slo]")).toHaveAttribute("data-slo", "3000");
  await expect(id("plot-tpot").locator("[data-slo]")).toHaveAttribute("data-slo", "50");
  await expect(id("plot-tpot").locator("[data-series]")).toHaveCount(1);
  await conserve(page, 32);
  const initial = await runtime.getAttribute("data-run");
  const t = async () => Number(await runtime.getAttribute("data-clock"));
  console.log(
    "2A",
    await id("conservation").textContent(),
    await t(),
    await id("plot-throughput").locator("[data-series=outputTokPerSec]").getAttribute("data-value"),
  );
  for (const theme of ["porcelain", "basalt"] as const) {
    await setThemeMode(page, theme);
    await expect(runtime).toHaveAttribute("data-night", String(theme === "basalt"));
    await page.mouse.move(5, 5);
    await page.screenshot({ path: `test-results/batch2-final/2A-${theme}.png` });
  }
  await id("requests").locator("button").first().click();
  await expect(page.locator(".wb2-focus")).toBeVisible();
  await page.locator(".wb2-focus").click();
  await page.getByText("卡内层计算", { exact: true }).first().click();
  await expect(page.getByRole("dialog")).toContainText("Step");
  await page.keyboard.press("Escape");
  const clock = await t();
  await page.getByRole("button", { name: "单步", exact: true }).click();
  expect(await t()).toBeGreaterThan(clock);
  await conserve(page);
  await page.getByRole("button", { name: "播放倍速" }).click();
  await id("play").click();
  await expect.poll(t).toBeGreaterThan(clock + 70);
  await id("play").click();
  await expect(runtime).toHaveAttribute("data-playing", "false");
  const slider = id("scrub");
  for (const f of [0.09, 0.61, 0.34, 0.98, 0, 0.22]) {
    await slider.evaluate((input, fraction) => {
      const el = input as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        el,
        String(Number(el.max) * fraction),
      );
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, f);
    await conserve(page);
  }
  const paused = await t();
  for (const [name, at] of [
    ["throughput", 8],
    ["ttft", 16],
    ["tpot", 32],
  ] as const) {
    await id(`plot-${name}`).locator(`[data-load="${at}"]`).click();
    await expect(id("plot-throughput")).toHaveAttribute("data-x", String(at), { timeout: 30000 });
    await expect(id("load")).toContainText(`C=${at}`);
    await expect(id("performance")).toHaveAttribute("data-run", (await runtime.getAttribute("data-run"))!);
    await conserve(page, at);
    if (at !== 32) expect(await runtime.getAttribute("data-run")).not.toBe(initial);
  }
  expect(await t()).toBeCloseTo(paused, 3);
  await expect(page.getByRole("button", { name: "播放倍速" })).toHaveText("2×");
  await page.getByText("展开完整压测表").click();
  await expect(page.getByRole("dialog")).toContainText("MeanConcurrency");
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByText("调参 A/B 对比").click();
  await expect(page.getByRole("dialog")).toContainText("当前基线");
  await page.keyboard.press("Escape");
  await page.getByTestId("wb25-tab-deploy").click();
  await page.getByTestId("wb25-tab-live").click();
  await expect(pd).toBeVisible({ timeout: 35000 });
  expect(await t()).toBeCloseTo(paused, 3);
  expect(errors).toEqual([]);
});

test("负载、开环 QPS、SLO 与网关策略从部署页贯通到运行页", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools");
  const load = page.getByTestId("wb2-load");
  await load.click();
  await page.getByLabel("发压模式").selectOption("open");
  await page.getByLabel("到达率 QPS").fill("3.5");
  await page.getByLabel("TTFT ≤").fill("2570");
  await page.getByLabel("TPOT ≤").fill("45");
  await page.getByText("应用负载与 SLO").click();
  await expect(load).toContainText("3.5 QPS");
  await page.getByTestId("wb25-enter-live-btn").click();
  await expect(load).toContainText("开环 3.5 QPS");
  await expect(page.locator('[data-slo="2570"]')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('[data-slo="45"]')).toBeVisible();
  await conserve(page);
  await page.getByLabel("网关策略").selectOption("round-robin-proxy");
  await expect(page.locator(".wb2-proxy")).toContainText("Round Robin", { timeout: 30000 });
  await load.click();
  await page.getByLabel("发压模式").selectOption("closed");
  await page.getByLabel("并发 C", { exact: true }).fill("12");
  await page.getByText("应用负载与 SLO").click();
  await expect(page.getByTestId("wb2-plot-ttft")).toHaveAttribute("data-x", "12", { timeout: 30000 });
  await conserve(page, 12);
  await page.getByTestId("wb25-tab-deploy").click();
  await expect(load).toContainText("C=12");
  expect(errors).toEqual([]);
});
