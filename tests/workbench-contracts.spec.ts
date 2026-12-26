import { expect, test } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  assertSvgTextsInsideViewBox,
  attachErrorCollector,
} from "./helpers/e2e-assertions";

test("1. 首页入口与统一两幕推理工作台（1440 & 375 零横向溢出，无 classic 回退）", async ({ page }) => {
  const errors = attachErrorCollector(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/wiki");
  await expect(page.getByTestId("wiki-start-link")).toBeVisible();
  await expect(page.getByTestId("knowledge-topics")).toBeVisible();
  await expect(page.getByTestId("city-scene")).toBeVisible();
  await expect(page.getByRole("link", { name: /打开推理工作台/ })).toBeVisible();
  await assertNoHorizontalOverflow(page, "home-via-wiki@1440");

  await page.setViewportSize({ width: 359, height: 844 });
  await expect(page.getByTestId("knowledge-topics")).toBeVisible();
  await assertNoHorizontalOverflow(page, "home-via-wiki@359");

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/tools");
  const workbench = page.getByTestId("tools-workbench");
  await expect(workbench).toBeVisible();
  await expect(workbench).toHaveAttribute("data-workbench", "v25");
  await expect(page.getByTestId("wb25-workbench-bar")).toBeVisible();
  await expect(page.getByTestId("wb25-tab-deploy")).toContainText("01 物理部署");
  await expect(page.getByTestId("wb25-tab-live")).toContainText("02 运行与性能");
  await expect(page.getByTestId("wb2-deployment")).toBeVisible();
  await expect(page.getByTestId("wb2-ruler-prefill")).toBeVisible();
  await expect(page.getByTestId("wb2-ruler-decode")).toBeVisible();

  await page.getByTestId("wb25-open-settings").click();
  await expect(page.getByTestId("wb-switch-classic-studio")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await assertNoHorizontalOverflow(page, "v25-workbench-deploy@1440");

  await page.setViewportSize({ width: 375, height: 812 });
  await expect(workbench).toBeVisible();
  await assertNoHorizontalOverflow(page, "v25-workbench-deploy@375");

  expect(errors).toEqual([]);
});

test("2. 旧工具链接统一落入两幕工作台（零 classic=1 / 旧四标签回退）", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  for (const legacyUrl of [
    "/#/tools?view=check",
    "/#/tools?tab=doctor",
    "/#/tools?tab=knobs",
    "/#/tools?classic=1",
    "/#/tools?tab=calculator&preset=qwen3-30b-a3b&card=a2-64g&tp=4&ep=1",
  ]) {
    await page.goto(legacyUrl);
    const workbench = page.getByTestId("tools-workbench");
    await expect(workbench, legacyUrl).toBeVisible();
    await expect(workbench, legacyUrl).toHaveAttribute("data-workbench", "v25");
    await expect(page.getByTestId("wb25-tab-deploy"), legacyUrl).toContainText("01 物理部署");
    await expect(page.getByTestId("wb25-tab-live"), legacyUrl).toContainText("02 运行与性能");
    await expect(page.getByTestId("deploy-calculator-view"), legacyUrl).toHaveCount(0);
    await expect(page.getByTestId("config-doctor-view"), legacyUrl).toHaveCount(0);
    await expect(page.getByRole("button", { name: "配置检查", exact: true }), legacyUrl).toHaveCount(0);
  }

  await expect(page.getByTestId("wb2-deployment")).toContainText(/Qwen3-30B-A3B/i);
  expect(errors).toEqual([]);
});

test("3. Wiki 页内沙盘（formula-ruler & paged-micro-pool）交互与返回原章节闭环", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  // (a) /#/wiki/gqa inline formula-ruler -> workbench handoff -> 返回原 Wiki 页
  await page.goto("/#/wiki/gqa");
  const ruler = page.getByTestId("formula-ruler-view").first();
  await expect(ruler).toBeVisible();
  await expect(ruler).toHaveAttribute("data-mode", "gqa-ratio");

  const openWbLink = ruler.getByTestId("formula-ruler-open-calculator");
  await expect(openWbLink).toBeVisible();
  const href = await openWbLink.getAttribute("href");
  expect(href).toContain("#/tools?");
  expect(href).toContain("fromPage=gqa");
  expect(href).not.toContain("tab=calculator");

  await openWbLink.click();
  await expect(page.getByTestId("tools-workbench")).toHaveAttribute("data-workbench", "v25");
  await expect(page.getByTestId("wb2-deployment")).toBeVisible();

  const backToWiki = page.getByTestId("wb2-back-to-wiki");
  await expect(backToWiki).toBeVisible();
  await expect(backToWiki).toContainText("返回");
  await backToWiki.click();
  await expect(page).toHaveURL(/#\/wiki\/gqa/);

  // (b) /#/wiki/paged-attention inline paged-micro-pool interactive step switching
  await page.goto("/#/wiki/paged-attention");
  await expect(page.getByRole("tab", { name: /1\. A、C 退场后的 16 格/ })).toBeVisible();
  await page.getByRole("tab", { name: /2\. 接纳 5 词请求 E/ }).click();
  await expect(page.locator("body")).toContainText("逻辑 0 号块");

  expect(errors).toEqual([]);
});

test("4. 排障机制图与 Ctrl+K 快捷搜索（HCCL 优先知识页 + vllm serve 密钥脱敏入工作台）", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto("/#/wiki/inference-troubleshooting");
  for (const diagramId of ["troubleshooting-fig-first-fault", "troubleshooting-fig-myths"]) {
    const fig = page.locator(`figure.wiki-diagram[data-diagram="${diagramId}"]`);
    await expect(fig).toBeVisible();
    await fig.scrollIntoViewIfNeeded();
    await assertSvgTextsInsideViewBox(
      page,
      `figure.wiki-diagram[data-diagram="${diagramId}"] svg`,
      `diagram ${diagramId}`,
    );
  }

  await page.goto("/#/wiki");
  await page.keyboard.press("Control+KeyK");
  const dialog = page.getByTestId("wiki-quick-search-dialog");
  await expect(dialog).toBeVisible();
  const input = dialog.getByTestId("wiki-quick-search-input");

  await input.fill("HCCL 超时原理");
  const items = dialog.getByTestId("wiki-quick-search-item");
  await expect(items.first()).toBeVisible();
  await expect(items.first()).toContainText(/CANN 与 HCCL|HCCL/);

  await input.fill("vllm serve Qwen/Qwen3-8B -tp 2 --api-key sk-secret1234567890");
  await expect(dialog.getByTestId("wiki-quick-search-action-badge").first()).toBeVisible();
  expect(await dialog.textContent()).not.toContain("sk-secret1234567890");

  await input.press("Enter");
  await expect(page).toHaveURL(/#\/tools\?/);
  expect(page.url()).not.toContain("sk-secret1234567890");
  // P3-9: verify Base64URL-encoded `cmd` (if retained) has credentials redacted inside the decoded payload
  const hashQuery = page.url().split("#")[1]?.split("?")[1] ?? "";
  const urlCmd = new URLSearchParams(hashQuery).get("cmd");
  if (urlCmd !== null) {
    const decodedCmd = Buffer.from(urlCmd, "base64url").toString("utf8");
    expect(decodedCmd).not.toContain("sk-secret1234567890");
    expect(decodedCmd).toContain("[REDACTED]");
  }
  await expect(page.getByTestId("tools-workbench")).toHaveAttribute("data-workbench", "v25");
  await expect(page.getByTestId("wb2-deployment")).toBeVisible();
  await expect(page.getByTestId("wb2-model")).toContainText(/Qwen3-8B/i);
  await expect(page.getByTestId("wb2-model")).toContainText("36 层");

  await page.setViewportSize({ width: 375, height: 812 });
  await assertNoHorizontalOverflow(page, "tools-after-quicksearch@375");
  expect(errors).toEqual([]);
});

test("5. 非法/越界深链可恢复降级与 Wiki 行内工作台链接自动携带 fromPage 返回原章节", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  // (a) Malformed ?cmd=aGVsbG8 ("hello") renders recoverable error state & resets cleanly to /#/tools
  await page.goto("/#/tools?cmd=aGVsbG8");
  await expect(page.getByTestId("wb25-unrecoverable-state")).toBeVisible();
  await page.getByTestId("wb25-unrecoverable-reset").click();
  await expect(page.getByTestId("wb2-deployment")).toBeVisible();
  expect(page.url()).not.toContain("cmd=aGVsbG8");

  // (b) Oversized ?tp=129 fails closed with recoverable error state & resets cleanly to /#/tools
  await page.goto("/#/tools?preset=qwen3-8b&tp=129");
  await expect(page.getByTestId("wb25-unrecoverable-state")).toBeVisible();
  await page.getByTestId("wb25-unrecoverable-reset").click();
  await expect(page.getByTestId("wb2-deployment")).toBeVisible();
  expect(page.url()).not.toContain("tp=129");

  // (c) Inline Wiki link on /#/wiki/hf-model-anatomy carries fromPage and renders working 返回章节 button
  await page.goto("/#/wiki/hf-model-anatomy");
  const inlineToolsLink = page.locator('a[href*="/tools"][href*="fromPage=hf-model-anatomy"]').first();
  await inlineToolsLink.scrollIntoViewIfNeeded();
  await expect(inlineToolsLink).toBeVisible();
  await inlineToolsLink.click();

  await expect(page).toHaveURL(/#\/tools\?.*fromPage=hf-model-anatomy/);
  await expect(page.getByTestId("wb2-deployment")).toBeVisible();
  await expect(page.getByTestId("wb2-model")).toContainText(/Qwen3-8B/i);

  const backToWiki = page.getByTestId("wb2-back-to-wiki");
  await expect(backToWiki).toBeVisible();
  await expect(backToWiki).toContainText("返回章节");
  await backToWiki.click();
  await expect(page).toHaveURL(/#\/wiki\/hf-model-anatomy/);

  expect(errors).toEqual([]);
});
