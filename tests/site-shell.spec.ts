import { expect, test } from "@playwright/test";

test("旧课程地址重定向至全书目录，未知地址显示 404", async ({ page }) => {
  await page.goto("/#/chapters");
  await expect(page).toHaveURL(/#\/\?section=toc$/);
  await expect(page.getByTestId("knowledge-topics")).toBeVisible();

  await page.goto("/#/chapters/03");
  await expect(page).toHaveURL(/#\/\?section=toc$/);
  await expect(page.getByTestId("knowledge-topics")).toBeVisible();

  await page.goto("/#/no-such-route");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("没有找到这个页面");
  await page.getByRole("link", { name: "进入知识库主章节" }).click();
  await expect(page).toHaveURL(/#\/\?section=toc$/);
});

test("硬件各入口复用已认可的整机母版并支持返回知识库", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/#/hardware");
  const whole = page.locator('.experience-frame[aria-label="硬件 3D · 机柜与整机"]');
  await expect(whole.locator("#loading")).toBeHidden({ timeout: 60000 });
  await whole.getByRole("button", { name: "NVIDIA", exact: true }).click();
  await expect(whole.locator("#title")).toHaveText("NVIDIA DGX H100");
  await whole.getByRole("button", { name: "华为 ASCEND" }).click();
  await expect(whole.locator("#title")).toHaveText("华为 Atlas 800T A2");
  await expect(whole.locator("#source")).toHaveAttribute("href", /^https:\/\/e\.huawei\.com\//);
  await whole.getByRole("button", { name: "抽出服务器 →", exact: true }).click();
  await whole.getByRole("button", { name: "打开机箱 →", exact: true }).click();
  await expect(whole.locator("#components button").first()).toBeVisible();
  await page.waitForTimeout(1000);
  await whole.locator(".panel").evaluate((panel) => {
    panel.scrollTop = 0;
  });
  await page.screenshot({ path: "test-results/site-hardware.png" });
  await page.getByTestId("experience-back-link").click();
  await expect(page).toHaveURL(/#\/\?section=toc$/);

  await page.goto("/#/hardware?view=npu");
  const npu = page.locator(".experience-frame");
  await expect(npu).toHaveAttribute("data-ready", "true", { timeout: 60000 });
  await expect(npu.locator("#loading")).toBeHidden({ timeout: 60000 });
  await expect(npu.locator(".hw-root")).toHaveAttribute("data-platform", "ascend");
  await expect(npu.locator(".hw-root")).toHaveAttribute("data-level", "3");
  const canvas = await npu.locator("canvas").boundingBox();
  const panel = await npu.locator(".panel").boundingBox();
  expect(canvas!.x + canvas!.width).toBeLessThanOrEqual(panel!.x);
  expect(panel!.x + panel!.width).toBeLessThanOrEqual(1440);
  await expect(npu.locator(".brand")).toBeHidden();
  await expect(page.locator(".reader-header")).toBeVisible();
  await expect(page.getByRole("link", { name: "NPU 模组与内部", exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("窄屏硬件的说明与控件不遮挡画布", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/hardware?view=npu");
  const hardware = page.locator(".experience-frame");
  await expect(hardware.locator("#loading")).toBeHidden({ timeout: 60000 });
  const canvas = await hardware.locator("canvas").boundingBox();
  const panel = await hardware.locator(".panel").boundingBox();
  const controls = await hardware.locator(".viewtools").boundingBox();
  expect(canvas!.y + canvas!.height).toBeLessThanOrEqual(controls!.y);
  expect(canvas!.y + canvas!.height).toBeLessThanOrEqual(panel!.y);
  expect(canvas!.width).toBeLessThanOrEqual(390);
  await hardware.getByRole("button", { name: "NVIDIA", exact: true }).click();
  await expect(hardware.locator("#title")).toHaveText("H100 GPU 模组 1");
});
