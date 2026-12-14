import { expect, test } from "@playwright/test";
import { assertNoHorizontalOverflow, attachErrorCollector } from "./helpers/e2e-assertions";

const ACTIVE_INTERACTIVE_SANDBOXES = [
  { pageId: "chunked-prefill", diagramId: "chunked-prefill-fig-budget-game" },
  { pageId: "acl-graph", diagramId: "acl-graph-fig-mode-budget" },
  { pageId: "token", diagramId: "token-bpe" },
  { pageId: "moe", diagramId: "moe-router-calc-qwen3" },
  { pageId: "speculative-decoding", diagramId: "speculative-decoding" },
  { pageId: "roofline-and-metrics", diagramId: "roofline-matmul-intensity" },
  { pageId: "kv-cache-memory-profiling", diagramId: "mem-prof-fig-qwen3-waterfall" },
  { pageId: "context-parallel", diagramId: "context-parallel-fig-interleave-slots" },
] as const;

const RETIRED_STATIC_DIAGRAMS = [
  { pageId: "gqa", diagramId: "gqa-fig-shared-kv-cost-split" },
  { pageId: "prefill", diagramId: "prefill-fig-compute-vs-bw" },
  { pageId: "low-precision-formats", diagramId: "low-prec-specimen-bits" },
  { pageId: "ascend-model-onboarding", diagramId: "onboarding-four-gates" },
  { pageId: "tensor-layout", diagramId: "tensor-layout-fig-nd-nz-cube" },
  { pageId: "engram-conditional-memory", diagramId: "engram-fig-lookup-flow" },
  { pageId: "pd-disaggregation", diagramId: "pd-disaggregation-intuition" },
] as const;

test("1. 三座精选 2D 交互沙盘（Roofline / ACLGraph / Context Parallel）核心因果联动与静态图切换（1440 & 375）", async ({
  page,
}) => {
  const errors = attachErrorCollector(page);

  // (a) roofline-matmul-intensity on /#/wiki/roofline-and-metrics
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/wiki/roofline-and-metrics");
  const rooflineBox = page.locator(
    '[data-testid="interactive-diagram-root"][data-diagram-id="roofline-matmul-intensity"]',
  );
  await rooflineBox.scrollIntoViewIfNeeded();
  await expect(rooflineBox).toHaveAttribute("data-mode", "sandbox");
  const roofBefore = await rooflineBox.getByTestId("diagram-step-readout").textContent();
  await rooflineBox.getByTestId("roofline-prec-W8A8").click();
  await expect(rooflineBox).toHaveAttribute("data-precision", "W8A8");
  expect(await rooflineBox.getByTestId("diagram-step-readout").textContent()).not.toBe(roofBefore);
  await rooflineBox.getByTestId("diagram-mode-svg").click();
  await expect(rooflineBox).toHaveAttribute("data-mode", "svg");
  await rooflineBox.getByTestId("diagram-mode-sandbox").click();
  await expect(rooflineBox).toHaveAttribute("data-mode", "sandbox");
  await page.setViewportSize({ width: 375, height: 812 });
  await assertNoHorizontalOverflow(page, "roofline-and-metrics@375");

  // (b) acl-graph-fig-mode-budget on /#/wiki/acl-graph (910B3 OOM repro + one-click recovery)
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/wiki/acl-graph");
  const aclBox = page.locator(
    '[data-testid="interactive-diagram-root"][data-diagram-id="acl-graph-fig-mode-budget"]',
  );
  await aclBox.scrollIntoViewIfNeeded();
  await expect(aclBox).toHaveAttribute("data-mode", "sandbox");
  await aclBox.getByTestId("acl-u-oom").click();
  await expect(aclBox).toHaveAttribute("data-oom", "true");
  await aclBox.getByTestId("acl-apply-remediation").click();
  await expect(aclBox).toHaveAttribute("data-oom", "false");
  await aclBox.getByTestId("diagram-mode-svg").click();
  await expect(aclBox).toHaveAttribute("data-mode", "svg");
  await aclBox.getByTestId("diagram-mode-sandbox").click();
  await expect(aclBox).toHaveAttribute("data-mode", "sandbox");
  await page.setViewportSize({ width: 375, height: 812 });
  await assertNoHorizontalOverflow(page, "acl-graph@375");

  // (c) context-parallel-fig-interleave-slots on /#/wiki/context-parallel (SFA relaxed gran + PD whole-block)
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/wiki/context-parallel");
  const cpBox = page.locator(
    '[data-testid="interactive-diagram-root"][data-diagram-id="context-parallel-fig-interleave-slots"]',
  );
  await cpBox.scrollIntoViewIfNeeded();
  await expect(cpBox).toHaveAttribute("data-mode", "sandbox");
  await cpBox.getByTestId("cp-preset-sfa-replicated-dcp4").click();
  await expect(cpBox).toHaveAttribute("data-interleave", "1");
  await cpBox.getByTestId("cp-toggle-whole-block").click();
  await expect(cpBox).toHaveAttribute("data-interleave", "16");
  await cpBox.getByTestId("diagram-mode-svg").click();
  await expect(cpBox).toHaveAttribute("data-mode", "svg");
  await cpBox.getByTestId("diagram-mode-sandbox").click();
  await expect(cpBox).toHaveAttribute("data-mode", "sandbox");
  await page.setViewportSize({ width: 375, height: 812 });
  await assertNoHorizontalOverflow(page, "context-parallel@375");

  expect(errors).toEqual([]);
});

test("2. 全量 8 座已注册 2D 交互教学沙盘的渲染、工具栏交互、详情折叠、Escape 键盘退回与双视口零溢出", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = attachErrorCollector(page, { ignoreFailedResource: true });

  for (const { pageId, diagramId } of ACTIVE_INTERACTIVE_SANDBOXES) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/#/wiki/${pageId}`);

    const root = page.locator(`[data-testid="interactive-diagram-root"][data-diagram-id="${diagramId}"]`);
    await expect(root, `${diagramId} mounted in sandbox mode`).toBeVisible();
    await expect(root).toHaveAttribute("data-mode", "sandbox");
    await root.scrollIntoViewIfNeeded();
    await assertNoHorizontalOverflow(page, `${pageId}@1440`);

    // Toolbar exposes enabled interactive controls and responds cleanly
    const enabledToolbarBtns = root.locator('[role="toolbar"] button:not([disabled])');
    const btnCount = await enabledToolbarBtns.count();
    expect(btnCount, `${diagramId} enabled toolbar button count`).toBeGreaterThanOrEqual(1);
    const clickTarget = btnCount >= 2 ? enabledToolbarBtns.nth(1) : enabledToolbarBtns.first();
    await clickTarget.click();

    // Collapsible details section opens & closes cleanly
    const details = root.locator("details.wiki-edu-details");
    await details.locator(":scope > summary").click();
    await expect(details).toHaveAttribute("open", "");
    await details.locator(":scope > summary").click();
    await expect(details).not.toHaveAttribute("open", "");

    // Pressing Escape on root falls back to static SVG, and "返回交互版" restores sandbox
    await enabledToolbarBtns.first().focus();
    await page.keyboard.press("Escape");
    await expect(root).toHaveAttribute("data-mode", "svg");
    await root.getByTestId("diagram-mode-sandbox").click();
    await expect(root).toHaveAttribute("data-mode", "sandbox");

    // Narrow mobile 375×812 layout has zero horizontal overflow
    await page.setViewportSize({ width: 375, height: 812 });
    await root.scrollIntoViewIfNeeded();
    await assertNoHorizontalOverflow(page, `${pageId}@375`);
  }

  expect(errors).toEqual([]);
});

test("3. 已退回静态 SVG 的 7 处图例保持纯净静态渲染（零交互壳挂载）与 1440/375 零横向溢出", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const errors = attachErrorCollector(page, { ignoreFailedResource: true });

  for (const { pageId, diagramId } of RETIRED_STATIC_DIAGRAMS) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/#/wiki/${pageId}`);

    await expect(
      page.locator(`[data-testid="interactive-diagram-root"][data-diagram-id="${diagramId}"]`),
      `${diagramId} should not mount retired interactive shell`,
    ).toHaveCount(0);
    const staticFigure = page.locator(`figure.wiki-diagram[data-diagram="${diagramId}"]`);
    await expect(staticFigure, `${diagramId} static figure visible`).toBeVisible();
    await expect(staticFigure).toHaveAttribute("data-status", "ok");
    await assertNoHorizontalOverflow(page, `${pageId}@1440`);

    await page.setViewportSize({ width: 375, height: 812 });
    await assertNoHorizontalOverflow(page, `${pageId}@375`);
  }

  expect(errors).toEqual([]);
});
