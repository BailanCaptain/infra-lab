import { expect, test } from "@playwright/test";
import { setThemeMode } from "./helpers/v25-visual-metrics";

test("910B3 archive, local summary and Workshop handoff", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/#/tools?fromPage=gqa");
  const trigger = page.getByRole("button", { name: "异常档案" });
  await expect(trigger).toBeVisible();
  const bar = page.getByTestId("wb25-workbench-bar");
  expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const dialog = page.getByRole("dialog", { name: "异常档案" });
  await trigger.click();
  await expect(dialog.getByText("hcom_allReduce_")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("tp4.png") });
  await dialog.getByRole("button", { name: /144 次 Slice/ }).click();
  await expect(dialog.getByText("aclnnContiguous_SliceAiCore_Slice")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await setThemeMode(page, "basalt");
  await page.setViewportSize({ width: 1440, height: 900 });
  await trigger.click();
  await dialog.getByRole("button", { name: /4P4D/ }).click();
  await expect(dialog.getByText("307.83")).toBeVisible();
  await dialog.screenshot({ path: testInfo.outputPath("pd.png") });
  const file = dialog.locator("input[type=file]");
  await file.setInputFiles({ name: "raw.json", mimeType: "application/json", buffer: Buffer.alloc(5242881) });
  await expect(dialog.getByRole("alert")).toContainText("summarize-trace");
  const dataTransfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(
      new File(['[{"name":"local_event","count":3,"totalUs":2.5}]'], "summary.json", {
        type: "application/json",
      }),
    );
    return data;
  });
  await dialog.getByRole("button", { name: /拖入/ }).dispatchEvent("drop", { dataTransfer });
  await expect(dialog.getByRole("rowheader", { name: "local_event" })).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByText(/\[M\]/)).toHaveCount(0);
  await dialog.getByRole("button", { name: /TP4/ }).click();
  await dialog.getByRole("link", { name: "前往工坊" }).click();
  await expect(page).toHaveURL(/journey\?node=tensor-parallel/);
  await expect(page.getByRole("status").filter({ hasText: "工作台 · tensor-parallel" })).toBeVisible();
});

test("opens the anchored article and its Workshop node", async ({ page }) => {
  await page.goto("/#/tools");
  await page.getByRole("button", { name: "异常档案" }).click();
  const dialog = page.getByRole("dialog", { name: "异常档案" });
  await dialog.getByRole("button", { name: /144 次 Slice/ }).click();
  await dialog.getByRole("link", { name: "性能分析" }).click();
  await expect(page.locator('[id="怎样验证瓶颈判断"]')).toBeInViewport();
  await page.getByTestId("article-open-journey").click();
  await expect(page).toHaveURL(/journey\?node=inference-performance-analysis/);
});
