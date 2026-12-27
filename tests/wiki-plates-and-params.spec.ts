import { expect, test } from "@playwright/test";
import {
  assertCutawayPlateLoaded,
  assertDiagramSvgsClean,
  assertNoHorizontalOverflow,
  attachErrorCollector,
  collectDiagramSvgIssues,
  expandAndVerifySourceMatrix,
  scrubScene,
} from "./helpers/e2e-assertions";

test.use({ trace: { mode: "retain-on-failure", screenshots: false, snapshots: true } });

test("1. PD 分离 Cutaway PLATE 与 2D 交互场景全程播放/拖动/混合模式切换验收", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = attachErrorCollector(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/wiki/pd-disaggregation");
  await expect(page.locator("article h1").first()).toBeVisible();

  await assertCutawayPlateLoaded(page, "pd-plate-mooncake-cutaway");
  await assertDiagramSvgsClean(page, "pd-disaggregation");

  // Play, scrub, and toggle architecture branch on the migrated 2D <WikiScene>
  const scene = page.locator(".wiki-scene").first();
  await expect(scene).toBeVisible({ timeout: 30_000 });
  await scene.locator(".wiki-scene-player").scrollIntoViewIfNeeded();
  await expect(scene).toHaveAttribute("data-ready", "true", { timeout: 45_000 });
  await expect(scene).toHaveAttribute("data-media", "2d");
  await expect(scene.locator("canvas")).toHaveCount(0);
  await expect(scene.locator('[data-scene-2d="pd-disaggregation"]')).toBeVisible();
  const playBtn = scene.getByRole("button", { name: "连续播放", exact: true });
  await expect(playBtn).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByText("图解暂未载入，步骤讲解仍可阅读。")).toHaveCount(0);

  const stageHost = scene.locator(".wiki-scene-canvas");

  // Start frame (t = 0)
  await scrubScene(scene, 0);
  await expect
    .poll(async () => Number(await stageHost.getAttribute("data-progress")))
    .toBeLessThanOrEqual(0.05);
  const startProgress = Number(await stageHost.getAttribute("data-progress"));

  // Live playback advancing timeline
  await playBtn.click();
  await expect(scene).toHaveAttribute("data-playing", "true");
  await expect
    .poll(async () => Number(await stageHost.getAttribute("data-progress")), { timeout: 10_000 })
    .toBeGreaterThan(startProgress);
  await scene.getByRole("button", { name: "暂停", exact: true }).click();
  await expect(scene).toHaveAttribute("data-playing", "false");

  // Mid frame scrub
  const maxSeconds = Number(await scene.getByRole("slider").getAttribute("max"));
  expect(maxSeconds).toBeGreaterThan(1);
  await scrubScene(scene, Number((maxSeconds * 0.5).toFixed(2)));
  await expect.poll(async () => Number(await stageHost.getAttribute("data-progress"))).toBeGreaterThan(0.4);
  expect(Number(await stageHost.getAttribute("data-progress"))).toBeLessThan(0.6);

  // End frame scrub + counterfactual hybrid-state branch toggle
  await scrubScene(scene, maxSeconds);
  await expect
    .poll(async () => Number(await stageHost.getAttribute("data-progress")))
    .toBeGreaterThanOrEqual(0.95);
  await expect(stageHost).toHaveAttribute("data-result", "P=released;D=ready");

  await scene.getByTestId("pd-mode-hybrid").click();
  await expect(scene.getByTestId("pd-mode-hybrid")).toHaveAttribute("aria-pressed", "true");
  await expect(stageHost).toHaveAttribute("data-result", "P=released;D=ready-s4");

  // Live Dock -> Undock continuity: hybrid mode & end-state survive portal transfer without resetting
  await scene.getByTestId("scene-dock-scene-inference-mechanism-2").click();
  const dockStage = page.getByTestId("wiki-dock-stage");
  await expect(dockStage).toBeVisible();
  await expect(dockStage.getByTestId("pd-mode-hybrid")).toHaveAttribute("aria-pressed", "true");
  await expect(dockStage.locator(".wiki-scene-canvas")).toHaveAttribute(
    "data-result",
    "P=released;D=ready-s4",
  );
  await page
    .getByTestId("scene-docked-stub-scene-inference-mechanism-2")
    .getByRole("button", { name: /收回正文/ })
    .click();
  await expect(dockStage).toBeHidden();
  await expect(scene.getByTestId("pd-mode-hybrid")).toHaveAttribute("aria-pressed", "true");
  await expect(stageHost).toHaveAttribute("data-result", "P=released;D=ready-s4");

  await scene.getByTestId("pd-mode-attention").click();
  await expect(stageHost).toHaveAttribute("data-result", "P=released;D=ready");

  await expect(page.getByText("图解暂未载入，步骤讲解仍可阅读。")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("2. 三页 Cutaway PLATE + 原生 SVG 零越界 + 对照源码四版本矩阵展开", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  const targets = [
    { pageId: "vllm-v1-shape", plateId: "vllm-v1-plate-cutaway" },
    { pageId: "npugraph-ex", plateId: "npugraph-plate-three-tier" },
    { pageId: "speculative-decoding", plateId: "speculative-plate-mtp-cutaway" },
  ] as const;

  for (const { pageId, plateId } of targets) {
    await page.goto(`/#/wiki/${pageId}`);
    await expect(page.locator("article h1").first()).toBeVisible();
    await assertCutawayPlateLoaded(page, plateId);
    await assertDiagramSvgsClean(page, pageId);
    await expandAndVerifySourceMatrix(page, pageId);
  }

  expect(errors).toEqual([]);
});

test("3. v0.30.0 升级参数页零 rc2 劫持、四版本演进矩阵置顶与对照源码顺序", async ({ page }) => {
  test.setTimeout(90_000);
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  for (const pageId of ["enable-super-kernel-ce990e186bfa", "stair-config-cca9e594a052"] as const) {
    await page.goto(`/#/wiki/${pageId}`);
    await expect(page.locator("article h1").first()).toBeVisible();
    await assertNoHorizontalOverflow(page, `${pageId}@1440`);

    // Zero v0.30.0rc2 hijack
    await expect(page.locator("body")).not.toContainText("v0.30.0rc2 对照");
    await expect(page.locator("h1, h2, h3, summary").filter({ hasText: "v0.30.0rc2" })).toHaveCount(0);
    await expect(page.getByTestId("wiki-versions")).toContainText("v0.30.0");

    // Hoisted 4-version matrix strictly above collapsed 对照源码
    const hoistedHeading = page.getByTestId("wiki-param-version-matrix");
    await expect(hoistedHeading).toBeVisible();
    const hoistedTable = page
      .locator("article table")
      .filter({ has: page.locator("th", { hasText: "v0.32.0rc" }) })
      .first();
    await expect(hoistedTable).toBeVisible();
    await expect(hoistedTable).toContainText("v0.30.0");
    await expect(hoistedTable).toContainText("v0.32.0rc");
    await expect(hoistedTable).toContainText("v0.34.0");
    await expect(hoistedTable).toContainText("main");

    const sourceDetails = page.getByTestId("wiki-source-check");
    const summary = sourceDetails.locator("summary").first();
    await expect(summary).toBeVisible();
    await summary.scrollIntoViewIfNeeded();
    if ((await sourceDetails.getAttribute("open")) === null) {
      await summary.click();
    }
    await expect(sourceDetails).toHaveAttribute("open", "");
    await expect(page.locator("h2", { hasText: "参数定义（自动生成）" })).toHaveCount(0);

    const hoistedBox = await hoistedHeading.boundingBox();
    const sourceBox = await summary.boundingBox();
    expect(hoistedBox).not.toBeNull();
    expect(sourceBox).not.toBeNull();
    expect(sourceBox!.y, `${pageId}: 对照源码 below 四版本演进对照`).toBeGreaterThan(hoistedBox!.y);
  }

  expect(errors).toEqual([]);
});

test("4. sampling 旧锚点跳转、learning-guide 首页回退、GLM-5.3-Flash 活跃食谱增量与核心页桌面零溢出", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  // (a) sampling legacy anchor scroll & handoff to sampling-advanced
  await page.goto("/#/wiki/sampling#beam-search为什么同时保留几条没写完的候选");
  await expect(page.locator("article h1").first()).toBeVisible();

  const handoffHeading = page
    .locator("h2", { hasText: "高阶采样、Beam、Logprobs 与生成式评分延伸导览" })
    .first();
  await expect(handoffHeading).toBeVisible();

  await expect
    .poll(async () => {
      const box = await handoffHeading.boundingBox();
      return box ? box.y : 9999;
    })
    .toBeLessThan(480);

  const beamLink = page
    .locator('article a[href*="sampling-advanced"]')
    .filter({ hasText: /Beam Search/ })
    .first();
  await expect(beamLink).toBeVisible();
  await beamLink.click();

  await expect(page).toHaveURL(/#\/wiki\/sampling-advanced/);
  await expect(page.locator("article h1").first()).toBeVisible();

  const beamDiagram = page.locator('figure.wiki-diagram[data-diagram="sampling-beam-search"]');
  await expect(beamDiagram).toBeVisible();
  await expect(beamDiagram).toHaveAttribute("data-status", "ok");
  await beamDiagram.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);

  const diagramBox = await beamDiagram.locator("svg").boundingBox();
  expect(diagramBox?.width ?? 0).toBeGreaterThan(400);
  expect(diagramBox?.height ?? 0).toBeGreaterThan(150);
  await assertDiagramSvgsClean(page, "sampling-advanced");

  // (b) Retired /#/wiki/learning-guide redirects cleanly to /#/?section=toc
  await page.goto("/#/wiki/learning-guide");
  await expect(page).toHaveURL(/#\/\?section=toc$/);
  await expect(page.locator("main h1").first()).toBeVisible();
  await expect(page.getByTestId("wiki-start-link")).toBeVisible();
  await expect(page.getByTestId("knowledge-topics")).toBeVisible();
  await assertNoHorizontalOverflow(page, "learning-guide-redirect@1440");

  // (c) glm-5-3-flash-two-node: v0.30.0 / main recipe delta section
  await page.goto("/#/wiki/glm-5-3-flash-two-node");
  await expect(page.locator("article h1, .wiki-article h1, main h1").first()).toBeVisible();
  const deltaHeading = page.locator("h2, h3").filter({ hasText: "活跃食谱增量对照" }).first();
  await expect(deltaHeading).toBeVisible();
  await expect(page.locator("body")).toContainText("glm5next");

  // (d) Representative upgraded pages render cleanly with collapsible 对照源码
  for (const pageId of [
    "pd-disaggregation",
    "ascend-950-architecture",
    "sampling",
    "eplb",
    "npu-model-runner",
    "inference-performance-analysis",
  ]) {
    await page.goto(`/#/wiki/${pageId}`);
    await expect(page.locator("article h1, .wiki-article h1, main h1").first()).toBeVisible();
    await assertNoHorizontalOverflow(page, `${pageId}@1440`);
    const sourceSummary = page.locator("details summary").filter({ hasText: "对照源码" }).first();
    await expect(sourceSummary).toBeVisible();
  }

  await page.goto("/#/wiki/npu-model-runner");
  await page.locator("details summary").filter({ hasText: "对照源码" }).first().click();
  await expect(page.locator("body")).toContainText("model_runner_v1.py");

  // (e) Core polished pages: desktop 1440 zero horizontal overflow
  for (const slug of ["ai-core", "ascend-env-and-serve", "core-cli-params", "quantization"]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/#/wiki/${slug}`);
    await expect(page.locator("article h1").first()).toBeVisible();
    await assertNoHorizontalOverflow(page, `${slug}@1440`);
  }

  expect(errors).toEqual([]);
});

const BATCH_MONOGRAPH_PAGE_IDS = [
  "mla",
  "sparse-attention",
  "linear-attention",
  "kv-cache-spec",
  "engram-conditional-memory",
  "multimodal-inference",
  "sampling-advanced",
  "pooling-and-non-ar",
  "moe-comm-dispatch",
  "epd-disaggregation",
  "model-runner-v2",
  "dev-new-model-and-custom-op",
  "v030-release-baseline",
  "aisbench-and-evalscope",
  "msprobe-accuracy-debug",
  "cluster-serving",
] as const;

test("5. 16 篇核心架构与工程专著页全量 SVG 零越界零重叠、对照源码展开与 1440 桌面零横向溢出", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  const allOverflows: string[] = [];
  const allCollisions: string[] = [];

  for (const pageId of BATCH_MONOGRAPH_PAGE_IDS) {
    await page.goto(`/#/wiki/${pageId}`);
    await expect(page.locator("article h1, .wiki-article h1, main h1").first()).toBeVisible();
    await assertNoHorizontalOverflow(page, `${pageId}@1440`);

    const issues = await collectDiagramSvgIssues(page, pageId);
    allOverflows.push(...issues.overflows);
    allCollisions.push(...issues.collisions);

    const sourceDetails = page
      .locator("details")
      .filter({ has: page.locator("summary", { hasText: "对照源码" }) })
      .first();
    const sourceToggle = sourceDetails.locator("summary").first();
    await expect(sourceToggle, `${pageId}: 对照源码 summary visible`).toBeVisible();
    if ((await sourceDetails.getAttribute("open")) === null) {
      await sourceToggle.click();
    }
    await expect(sourceDetails, `${pageId}: 对照源码 expanded`).toHaveAttribute("open", "");
    await expect(sourceDetails, `${pageId}: contains v0.30.0`).toContainText("v0.30.0");
  }

  expect({
    allOverflows,
    allCollisions,
    errors,
  }).toEqual({
    allOverflows: [],
    allCollisions: [],
    errors: [],
  });
});
