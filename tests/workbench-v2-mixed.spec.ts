import { expect, test } from "@playwright/test";
import { attachErrorCollector } from "./helpers/e2e-assertions";
import { setThemeMode } from "./helpers/v25-visual-metrics";

test("2B · 真实混批、预算比例、扩轴、Die 细槽、抢占回看与双主题", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1672, height: 941 });
  await page.goto("/#/tools");
  const id = (s: string) => page.getByTestId(`wb2-${s}`);
  await id("mixed").click();
  await expect(id("load")).toContainText("C=24");
  await page.getByTestId("wb25-tab-live").click();
  await expect(id("mixed-flow")).toBeVisible({ timeout: 35000 });
  await expect(id("plot-throughput")).toHaveAttribute("data-ready", "7", { timeout: 45000 });
  const stats = async () =>
    id("conservation").evaluate((el) => JSON.parse((el as HTMLElement).dataset.buckets!) as number[][]);
  const groups = await stats();
  expect(groups.flat()).toHaveLength(24);
  expect(new Set(groups.flat()).size).toBe(24);
  const budget = await id("batch-ruler").evaluate((el) => {
    const box = el.getBoundingClientRect();
    const data = (el as HTMLElement).dataset;
    return {
      decode: Number(data.decode),
      prefill: Number(data.prefill),
      budget: Number(data.budget),
      height: box.height,
      ratio: el.querySelector('[data-part="decode"]')!.getBoundingClientRect().width / box.width,
    };
  });
  expect(budget.height).toBe(12);
  expect(budget.decode).toBeGreaterThan(0);
  expect(budget.prefill + budget.decode).toBe(budget.budget);
  expect(budget.ratio).toBeCloseTo(budget.decode / budget.budget, 4);
  const rails = await id("step-rail").evaluateAll((els) =>
    els.map((el) => ({ h: el.getBoundingClientRect().height, w: el.getBoundingClientRect().width })),
  );
  expect(rails).toHaveLength(2);
  expect(rails[0]?.h).toBe(10);
  expect(rails[1]).toEqual(rails[0]);
  expect(Number(await id("stretch").getAttribute("data-domain"))).toBeGreaterThanOrEqual(100);
  await expect(id("stretch").locator(".wb2-stretch-extra")).toBeVisible();
  const slots = page.locator(".wb2-die-tracks [data-die]");
  await expect(slots).toHaveCount(16);
  expect(await slots.evaluateAll((ns) => new Set(ns.map((n) => n.getBoundingClientRect().top)).size)).toBe(2);
  await expect(id("preemption").locator("li")).toHaveCount(4);
  await expect(id("plot-tpot").locator("[data-series=itlP95Ms]")).toHaveCount(1);
  console.log("2B", budget, rails, await id("conservation").textContent());
  for (const theme of ["porcelain", "basalt"] as const) {
    await setThemeMode(page, theme);
    await expect(id("runtime")).toHaveAttribute("data-night", String(theme === "basalt"));
    await page.mouse.move(5, 5);
    await page.screenshot({ path: `test-results/batch2-final/2B-${theme}.png` });
  }
  await page.getByText("回看抢占", { exact: false }).click();
  const atPreempt = await stats();
  expect(atPreempt[2]?.length).toBeGreaterThan(0);
  expect(new Set(atPreempt.flat()).size).toBe(24);
  await expect(page.locator(".wb2-held")).toHaveAttribute("data-active", "true");
  await page.getByLabel("批预算", { exact: true }).selectOption("2048");
  await expect(id("batch-ruler")).toHaveAttribute("data-budget", "2048", { timeout: 30000 });
  await page.getByLabel("运行架构").selectOption("pd");
  await expect(id("pd-flow")).toBeVisible({ timeout: 30000 });
  await expect(id("conservation")).toHaveAttribute("data-count", "32");
  expect(errors).toEqual([]);
});
