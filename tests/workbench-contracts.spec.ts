import { expect, test } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  assertSvgTextsInsideViewBox,
  assertSvgTextsNoPairwiseCollision,
  attachErrorCollector,
} from "./helpers/e2e-assertions";

test("1. 模型优先的工作台和首页入口（1440 & 359/375 零横向溢出）", async ({ page }) => {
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
  await expect(page.getByTestId("tools-workbench")).toBeVisible();
  await expect(page.locator(".reader-header.is-optical")).toBeVisible();
  await expect(page.locator(".wt-header")).toHaveCount(0);
  const contextBar = page.locator(".mc-head");
  await expect(contextBar).toBeVisible();
  const barBox = await contextBar.boundingBox();
  expect(barBox?.height ?? 999).toBeLessThanOrEqual(52);
  await expect(contextBar).toContainText("Qwen3.5-397B-A17B");
  await expect(contextBar).toContainText("W4A8");
  for (const name of ["部署拓扑", "模型结构", "性能分析", "配置检查"])
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(page.locator(".st-inspect")).toContainText("物理卡");
  await expect(page.getByLabel("目标硬件")).toHaveValue("a3-die64g");
  await assertNoHorizontalOverflow(page, "tools-workbench@1440");

  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByTestId("tools-workbench")).toBeVisible();
  await assertNoHorizontalOverflow(page, "tools-workbench@375");
  expect(errors).toEqual([]);
});

test("2. 站内 4 处内嵌 wiki-tool 围栏真实交互与零知识倒挂", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  // (a) hf-model-anatomy: deploy-calculator quick-screen
  await page.goto("/#/wiki/hf-model-anatomy");
  const calcQuick = page.getByTestId("deploy-calculator-view");
  await expect(calcQuick).toBeVisible();
  await expect(calcQuick).toHaveAttribute("data-mode", "quick-screen");
  await expect(calcQuick.getByTestId("calc-model-select")).toHaveValue("qwen3-8b");

  await calcQuick.getByTestId("calc-model-select").selectOption("qwen3-30b-a3b");
  await calcQuick.getByLabel("昇腾硬件卡型").selectOption("310p-24g");
  await expect(calcQuick).toContainText(/BF16|float16|310P/i);

  // (b) roofline-and-metrics: deploy-calculator minimal
  await page.goto("/#/wiki/roofline-and-metrics");
  const calcMinimal = page.getByTestId("deploy-calculator-view");
  await expect(calcMinimal).toBeVisible();
  await expect(calcMinimal).toHaveAttribute("data-mode", "minimal");
  await assertSvgTextsInsideViewBox(page, 'svg[aria-label*="Roofline"]', "roofline minimal initial", 1);

  await calcMinimal.getByTestId("calc-model-select").selectOption("qwen3-30b-a3b");
  await expect(calcMinimal).toContainText(/M_eff|路由稀释/);
  await assertSvgTextsInsideViewBox(page, 'svg[aria-label*="Roofline"]', "roofline minimal Qwen3-30B-A3B", 1);

  // (c) ascend-env-and-serve: config-doctor minimal (zero DAG inversion)
  await page.goto("/#/wiki/ascend-env-and-serve");
  const doctorMin = page.getByTestId("config-doctor-view");
  await expect(doctorMin).toBeVisible();
  await expect(doctorMin).toHaveAttribute("data-mode", "minimal");

  await doctorMin
    .getByTestId("doctor-preset-select")
    .selectOption("minimal-pitfall-310p-dtype-tp-retired-env");
  await expect(doctorMin).toContainText("float16");
  await expect(doctorMin).toContainText("ASCEND_RT_VISIBLE_DEVICES");
  await expect(doctorMin).toContainText("VLLM_ASCEND_ENABLE_NZ");

  const cmdInput = doctorMin.getByTestId("doctor-cmd-input");
  const baseCmd = await cmdInput.inputValue();
  await cmdInput.fill(
    `${baseCmd} \\\n    --kv-transfer-config '{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_producer"}'`,
  );
  await expect(doctorMin.getByTestId("doctor-deferred-notice")).toBeVisible();
  await expect(doctorMin.getByTestId("doctor-deferred-notice")).toContainText("完整配置体检台");
  await expect(doctorMin.locator('[data-testid^="doctor-finding-d4-"]')).toHaveCount(0);
  await expect(doctorMin.locator('[data-testid^="doctor-finding-pd-"]')).toHaveCount(0);

  // (d) core-cli-params: config-doctor minimal (single-instance CLI params; full P/D lives in /#/tools?tab=doctor)
  await page.goto("/#/wiki/core-cli-params");
  const doctorCore = page.getByTestId("config-doctor-view");
  await expect(doctorCore).toBeVisible();
  await expect(doctorCore).toHaveAttribute("data-mode", "minimal");
  await expect(doctorCore.getByTestId("doctor-cmd-input")).toBeVisible();
  await expect(doctorCore.getByTestId("doctor-preset-select")).toBeVisible();
  await expect(doctorCore.getByRole("link", { name: "打开完整体检工作台 →" })).toHaveAttribute(
    "href",
    "#/tools?tab=doctor",
  );

  expect(errors).toEqual([]);
});

test("3. 旧链接走新工作台，复核推荐配置、通过分享链接复现、命令检查与 950DT", async ({ page, context }) => {
  const errors = attachErrorCollector(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/tools?tab=calculator&preset=qwen3-235b-a22b&card=a2-64g&precision=bf16&tp=1");
  const calc = page.getByTestId("tools-workbench");
  const panel = page.locator("dialog.st-panel[open]");
  await expect(calc).toBeVisible();
  await expect(calc.locator(".st-inspect")).toContainText("存在阻断");
  await expect(calc.getByLabel("TP", { exact: true })).toHaveValue("1");
  await assertNoHorizontalOverflow(page, "tools-qwen235@1440");
  await page.setViewportSize({ width: 375, height: 812 });
  await assertNoHorizontalOverflow(page, "tools-qwen235@375");
  await page.setViewportSize({ width: 1440, height: 900 });
  await calc.getByRole("button", { name: "查看显存明细" }).click();
  await expect(panel).toContainText("可复核的配置");
  await panel.getByRole("button", { name: "应用并复核" }).click();
  await expect(calc.getByLabel("TP", { exact: true })).toHaveValue("8");
  await expect(calc.locator(".st-context")).toContainText("W8A8");
  await page.getByRole("button", { name: "方案", exact: true }).click();
  await panel.getByRole("button", { name: "复制分享链接" }).click();
  await expect(panel).toContainText("方案链接已复制");
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toContain("qwen3-235b-a22b");
  expect(url).toContain("tp=8");
  expect(url).toContain("precision=w8a8_dynamic");
  await page.goto(url);
  await page.reload();
  await expect(calc.getByLabel("TP", { exact: true })).toHaveValue("8");
  await calc.getByRole("button", { name: "配置检查", exact: true }).click();
  await expect(calc.locator(".st-middle")).toContainText("-tp 8");
  await calc.getByRole("button", { name: /逐项检查与修正命令/ }).click();
  const doctor = page.getByTestId("config-doctor-view");
  await expect(doctor.getByTestId("doctor-cmd-input")).toHaveValue(/-tp 8/);
  await doctor.getByTestId("doctor-open-3d-sharding").click();
  await expect(page).toHaveURL(/#\/hardware\?.*fromTools=doctor/);
  await page.getByTestId("experience-back-link").click();
  await expect(doctor.getByTestId("doctor-cmd-input")).toHaveValue(/-tp 8/);
  await doctor.getByTestId("doctor-cmd-input").fill("vllm serve Qwen/Qwen3-8B -tp 2");
  await expect(page).not.toHaveURL(/hint=qwen3-235b-a22b/);

  // Ascend 950DT 144G spec display + production /#/dev/spike-c route isolation
  await page.goto("/#/tools?tab=calculator&preset=qwen3-8b&card=950dt-128g&tp=1");
  await expect(calc).toBeVisible();
  await expect(calc).toContainText("144G");
  await assertNoHorizontalOverflow(page, "tools-950dt@1440");

  if (process.env.PLAYWRIGHT_PREVIEW === "1") {
    await page.goto("/#/dev/spike-c");
    await expect(page.locator("body")).not.toContainText("Spike C");
  }

  expect(errors).toEqual([]);
});

test("4. 七阶段明细、架构缓存及知识库链接和日志对账", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/tools?tab=calculator&preset=qwen3-30b-a3b&precision=w8a8_dynamic&tp=4&ep=1");
  const tools = page.getByTestId("tools-workbench");
  const calc = page.locator("dialog.st-panel[open]");
  await expect(tools.getByLabel("TP", { exact: true })).toHaveValue("4");
  await expect(tools.getByLabel("专家并行 EP")).toBeChecked();
  await tools.getByRole("button", { name: "查看显存明细" }).click();
  await expect(calc).toBeVisible();

  await expect(calc.locator(".wt-calc-stages")).toContainText(/7\.\d{2}\s*GiB/);
  await expect(calc.locator(".wt-calc-hccl-box")).toContainText("严禁在 profile_run 峰值之上二次重扣 HCCL");
  await calc.getByText(/计算强度与带宽上限/).click();
  await assertSvgTextsInsideViewBox(page, 'svg[aria-label*="Roofline"]', "calc mode A roofline", 1);

  // Verified v0.30.0 deep-links
  for (const linkTestId of ["tool-deeplink-hccl-buffer", "tool-deeplink-kv-cache-memory-profiling"]) {
    const link = calc.getByTestId(linkTestId).first();
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("data-legacy-baseline", "false");
    await expect(link.getByTestId("legacy-baseline-badge")).toHaveCount(0);
  }

  // Heterogeneous architecture unlocked demos: MLA / KDA+GQA / Engram
  for (const [preset, feature, unit, linkTestId] of [
    ["deepseek-v3-mla", "MLA", "1152 B/tok/层", "tool-deeplink-mla"],
    ["hybrid-kda-gqa", "KDA", "MiB/seq", "tool-deeplink-linear-attention"],
    ["engram-conditional", "Engram", "ETP", "tool-deeplink-engram-conditional-memory"],
  ] as const) {
    await page.goto("/#/tools?view=check&task=memory&id=" + preset);
    const summary = calc.getByTestId("wave4-arch-active");
    await expect(summary).toBeVisible();
    await expect(summary).toContainText(feature);
    await expect(summary).toContainText(unit);
    await expect(calc.getByTestId("wave3-arch-intercept")).toHaveCount(0);
    const link = summary.getByTestId(linkTestId);
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("data-legacy-baseline", "false");
    await expect(link.getByTestId("legacy-baseline-badge")).toHaveCount(0);
    const chart = calc.getByText(/计算强度与带宽上限/);
    if (!(await chart.evaluate((el) => el.parentElement?.hasAttribute("open")))) await chart.click();
    await assertSvgTextsInsideViewBox(page, 'svg[aria-label*="Roofline"]', feature, 1);
  }
  await page.goto("/#/tools?tab=calculator&preset=qwen3-8b&panel=reconcile");
  await calc.locator(".wt-calc-reconcile .wt-presets .wt-preset-btn").first().click();
  await expect(calc.getByTestId("hccl-no-double-count-guard")).toBeVisible();
  await expect(calc.getByTestId("hccl-no-double-count-guard")).toContainText("hcclDoubleCounted: false");
  await expect(calc.locator(".wt-calc-reconcile tbody tr")).toHaveCount(6);

  const logInput = calc.getByTestId("calc-log-input");
  const origLog = await logInput.inputValue();
  const mutatedLog = origLog.replace(
    /Available KV cache memory:\s*[\d.]+\s*GiB/i,
    "Available KV cache memory: 12.00 GiB",
  );
  expect(mutatedLog).not.toBe(origLog);
  await logInput.fill(mutatedLog);
  await expect(calc.locator(".wt-calc-reconcile")).toContainText(/偏低|偏高|超限|偏差/);

  expect(errors).toEqual([]);
});

test("5. ConfigDoctor P/D 双实例联检、Wiki 代码块双动作按钮、3D 单卡切分往返与问答联动", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  // (a) Standalone /#/tools?tab=doctor P/D pitfall -> healthy -> ChatDrawer handoff
  await page.goto("/#/tools?tab=doctor");
  const doctor = page.getByTestId("config-doctor-view");
  await expect(doctor).toBeVisible();
  await expect(doctor).toHaveAttribute("data-mode", "full");

  const secOptions = doctor.getByTestId("doctor-secondary-options");
  await expect(secOptions).not.toHaveAttribute("open", "");
  await doctor.getByTestId("doctor-secondary-summary").click();
  await expect(secOptions).toHaveAttribute("open", "");
  await doctor.getByTestId("doctor-secondary-summary").click();

  await doctor.getByTestId("doctor-topology-pd").click();
  await doctor.getByTestId("doctor-preset-select").selectOption("pd-pitfall-mooncake-tp-pp-recompute");
  await expect(doctor.getByTestId("doctor-blocked-banner")).toBeVisible();
  await expect(doctor.getByTestId("doctor-finding-d4-mooncake-tp-p-divisible-tp-d")).toBeVisible();
  await expect(doctor.getByTestId("doctor-finding-d4-mooncake-decode-pp-eq-1")).toBeVisible();
  await expect(doctor.getByTestId("doctor-finding-d4-recompute-scheduler-p-node-disable")).toBeVisible();

  for (const linkTestId of ["tool-deeplink-pd-disaggregation", "tool-deeplink-mooncake-connector"]) {
    const link = doctor.getByTestId(linkTestId).first();
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("data-legacy-baseline", "false");
    await expect(link.getByTestId("legacy-baseline-badge")).toHaveCount(0);
  }

  await doctor.getByTestId("doctor-preset-select").selectOption("pd-healthy-mooncake-tp4-to-tp2-pp1");
  await expect(doctor.getByTestId("doctor-pass-banner")).toBeVisible();
  await expect(doctor.getByTestId("doctor-blocked-banner")).toHaveCount(0);

  await doctor.getByTestId("doctor-ask-assistant").click();
  await expect(page.getByTestId("chat-drawer")).toBeVisible();
  const drafted = await page.getByTestId("chat-input").inputValue();
  expect(drafted).toContain("MooncakeConnectorV1");
  expect(drafted).toContain("vllm serve");
  const closeBtn = page.getByTestId("chat-close");
  if (await closeBtn.isVisible()) {
    await closeBtn.click();
  }

  // (b) Wiki code fence dual actions (送去体检 / 看 3D 切分) -> Doctor -> 3D Rank pill -> return & clear share
  await page.goto("/#/wiki/cpu-binding");
  await assertNoHorizontalOverflow(page, "cpu-binding@1440");
  const sourceDetails = page.getByTestId("wiki-source-check");
  if ((await sourceDetails.getAttribute("open")) === null) {
    await sourceDetails.locator(":scope > summary").click();
  }

  const fenceWithServe = page
    .getByTestId("wiki-code-fence")
    .filter({ has: page.getByTestId("wiki-code-doctor-btn") })
    .filter({ has: page.getByTestId("wiki-code-3d-btn") })
    .first();
  await fenceWithServe.scrollIntoViewIfNeeded();
  await expect(fenceWithServe.getByTestId("wiki-code-doctor-btn")).toBeVisible();
  await expect(fenceWithServe.getByTestId("wiki-code-3d-btn")).toBeVisible();

  await fenceWithServe.getByTestId("wiki-code-doctor-btn").click();
  await expect(page).toHaveURL(/#\/tools\?tab=doctor&fromPage=cpu-binding/);
  await expect(doctor.getByTestId("doctor-cmd-input")).toHaveValue(/vllm serve Qwen\/Qwen3-(?:0\.6B|8B)/);

  const customCmd = "vllm serve Qwen/Qwen3-8B -tp 2 --max-model-len 16384";
  await doctor.getByTestId("doctor-cmd-input").fill(customCmd);
  await doctor.getByTestId("doctor-open-3d-sharding").click();

  await expect(page).toHaveURL(/#\/hardware\?.*deploy=.*fromTools=doctor/);
  const hwFrame = page.locator(".experience-frame");
  const rank1Pill = hwFrame.getByTestId("deploy-rank-pill-1");
  await expect(rank1Pill).toBeVisible({ timeout: 30_000 });
  await rank1Pill.click();
  await expect(hwFrame).toContainText("单卡权重与缓存切分卡");

  const backToDoctor = page.getByTestId("experience-back-link");
  await expect(backToDoctor).toContainText("返回配置体检台");
  await backToDoctor.click();
  await expect(page).toHaveURL(/#\/tools\?tab=doctor/);
  await expect(doctor.getByTestId("doctor-cmd-input")).toHaveValue(customCmd);

  const clearShareBtn = doctor.getByTestId("doctor-clear-share-params").first();
  await expect(clearShareBtn).toBeVisible();
  await clearShareBtn.click();
  await expect(doctor.getByTestId("doctor-cmd-input")).not.toHaveValue(customCmd);

  expect(errors).toEqual([]);
});

test("6. 排障工作台内嵌与独立页：首错 Rank 3 判定、/metrics KV 抢占风暴、问答联动与 Panel B 六场景零重叠", async ({
  page,
}) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  // (a) Embedded troubleshoot workbench + 2 native diagrams on /#/wiki/inference-troubleshooting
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

  const embeddedTool = page.getByTestId("wiki-tool-troubleshoot-workbench");
  await expect(embeddedTool).toBeVisible();
  await expect(embeddedTool).not.toHaveClass(/wiki-tool-placeholder/);
  await embeddedTool.scrollIntoViewIfNeeded();

  const embeddedView = embeddedTool.getByTestId("troubleshoot-workbench-view");
  await expect(embeddedView).toHaveAttribute("data-mode", "logs");
  await expect(embeddedView.getByTestId("troubleshoot-panel-a")).toBeVisible();
  await embeddedView.getByTestId("troubleshoot-fixture-multi-rank-hccl-rank3-fault").click();
  await expect(embeddedView.getByTestId("first-fault-verdict")).toContainText("Rank 3");
  await expect(embeddedView.getByRole("link", { name: "打开完整排障工作台 →" })).toHaveAttribute(
    "href",
    "#/tools?tab=troubleshoot",
  );

  // (b) Standalone /#/tools?tab=troubleshoot Panel A first-fault verdict + /metrics + ChatDrawer handoff
  await page.goto("/#/tools?tab=troubleshoot");
  const view = page.getByTestId("troubleshoot-workbench-view");
  await expect(view).toBeVisible();
  await expect(view).toHaveAttribute("data-mode", "full");

  await view.getByTestId("troubleshoot-fixture-multi-rank-hccl-rank3-fault").click();
  const verdict = view.getByTestId("first-fault-verdict");
  await expect(verdict).toBeVisible();
  await expect(verdict).toContainText("Rank 3");
  await expect(verdict).toContainText("置信度: 高");
  await expect(verdict).toContainText(/Rank\s*0|0\s*\/\s*1\s*\/\s*2|0、1、2|0,\s*1,\s*2/);
  const collateralDetails = verdict.getByTestId("troubleshoot-collateral-details");
  await expect(collateralDetails).not.toHaveAttribute("open", "");
  await verdict.getByTestId("troubleshoot-collateral-summary").click();
  await expect(collateralDetails).toHaveAttribute("open", "");
  await expect(collateralDetails).toContainText("EI0002");

  await view.getByTestId("troubleshoot-fixture-metrics-kv-preemption").click();
  await expect(view.getByTestId("troubleshoot-metrics-snapshot")).toBeVisible();
  await expect(view.getByTestId("troubleshoot-finding-metrics-kv-preemption-storm")).toBeVisible();

  await view.getByTestId("troubleshoot-fixture-multi-rank-hccl-rank3-fault").click();
  await view.getByTestId("troubleshoot-ask-assistant").click();
  await expect(page.getByTestId("chat-drawer")).toBeVisible();
  expect(await page.getByTestId("chat-input").inputValue()).toContain("Rank 3");
  const closeBtn = page.getByTestId("chat-close");
  if (await closeBtn.isVisible()) {
    await closeBtn.click();
  }

  // (c) Panel B schematic relative timeline sandbox: all 6 scenarios (default & counterfactual fixed)
  await view.getByTestId("troubleshoot-tab-timeline").click();
  await expect(view.getByTestId("troubleshoot-panel-b")).toBeVisible();
  await expect(view.getByTestId("schematic-trace-badge")).toContainText("示意相对时序 · 非真机实测 Trace");

  const panelBScenarios = [
    "proxy-buffering",
    "host-dispatch-bubble",
    "rank-straggler-hccl",
    "unbounded-prefill-head-of-line",
    "kv-preemption-storm",
    "moe-ep-straggler-dummy",
  ] as const;
  const cfToggle = view.getByTestId("counterfactual-toggle");
  for (const scenarioId of panelBScenarios) {
    await view.getByTestId(`timeline-scenario-${scenarioId}`).click();
    if (await cfToggle.isChecked()) await cfToggle.uncheck();
    await assertSvgTextsInsideViewBox(
      page,
      '[data-testid="schematic-swimlane-svg"] svg',
      `Panel B ${scenarioId} fault`,
    );
    await assertSvgTextsNoPairwiseCollision(
      page,
      '[data-testid="schematic-swimlane-svg"] svg',
      `Panel B ${scenarioId} fault markers`,
      { textStartsWith: "▲" },
    );
    await cfToggle.check();
    await assertSvgTextsInsideViewBox(
      page,
      '[data-testid="schematic-swimlane-svg"] svg',
      `Panel B ${scenarioId} fixed`,
    );
    await assertSvgTextsNoPairwiseCollision(
      page,
      '[data-testid="schematic-swimlane-svg"] svg',
      `Panel B ${scenarioId} fixed markers`,
      { textStartsWith: "▲" },
    );
  }

  await view.getByTestId("timeline-scenario-rank-straggler-hccl").click();
  if (await cfToggle.isChecked()) await cfToggle.uncheck();
  const beforeSvgText = await view.getByTestId("schematic-swimlane-svg").textContent();
  await cfToggle.check();
  await expect(cfToggle).toBeChecked();
  const afterSvgText = await view.getByTestId("schematic-swimlane-svg").textContent();
  expect(afterSvgText).not.toBe(beforeSvgText);

  expect(errors).toEqual([]);
});

test("7. Ctrl+K QuickSearch：「HCCL 超时原理」保底知识页排第一；vllm serve 含 --api-key 展示双动作并彻底脱敏", async ({
  page,
}) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/wiki");

  await page.keyboard.press("Control+KeyK");
  const dialog = page.getByTestId("wiki-quick-search-dialog");
  await expect(dialog).toBeVisible();
  const input = dialog.getByTestId("wiki-quick-search-input");

  // (a) "HCCL 超时原理" keeps Wiki hit #1
  await input.fill("HCCL 超时原理");
  const items = dialog.getByTestId("wiki-quick-search-item");
  await expect(items.first()).toBeVisible();
  await expect(items.first()).toContainText(/CANN 与 HCCL|HCCL/);
  await expect(items.first().getByTestId("wiki-quick-search-action-badge")).toHaveCount(0);

  // (b) Clean vllm serve command shows both Doctor ("工具") & 3D ("3D") actions
  await input.fill("vllm serve Qwen/Qwen3-8B -tp 2");
  const cleanBadges = dialog.getByTestId("wiki-quick-search-action-badge");
  await expect(cleanBadges).toHaveCount(2);
  await expect(cleanBadges.nth(0)).toHaveText("工具");
  await expect(cleanBadges.nth(1)).toHaveText("3D");

  // (c) Literal vllm serve with secret key -> strict redaction in dialog, URL & ConfigDoctor input
  const rawSecretCmd = "vllm serve Qwen/Qwen3-8B -tp 2 --api-key sk-secret1234567890";
  await input.fill(rawSecretCmd);
  const actionBadges = dialog.getByTestId("wiki-quick-search-action-badge");
  await expect(actionBadges.first()).toHaveText("工具");
  expect(await dialog.textContent()).not.toContain("sk-secret1234567890");

  await input.press("Enter");
  await expect(page).toHaveURL(/#\/tools\?.*tab=doctor/);
  expect(page.url()).not.toContain("sk-secret1234567890");
  const doctorInputVal = await page
    .getByTestId("config-doctor-view")
    .getByTestId("doctor-cmd-input")
    .inputValue();
  expect(doctorInputVal).not.toContain("sk-secret1234567890");
  expect(doctorInputVal).toMatch(/--api-key \[REDACTED(?:_KEY)?\]/);

  await page.setViewportSize({ width: 375, height: 812 });
  await assertNoHorizontalOverflow(page, "tools-doctor-after-quicksearch@375");
  expect(errors).toEqual([]);
});
