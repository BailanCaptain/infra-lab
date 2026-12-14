import path from "node:path";
import { expect, type Page, test } from "@playwright/test";

const ARTIFACT_DIR = path.join(process.cwd(), "test-results", "evidence", "tools-handoff");

async function waitForHardwareExperienceReady(page: Page) {
  const frame = page.locator(".experience-frame").first();
  await expect(frame).toBeVisible({ timeout: 30_000 });
  await expect(frame).toHaveAttribute("data-ready", "true", { timeout: 45_000 });
  await expect(frame.locator("#deploy-banner")).toBeVisible({ timeout: 20_000 });
  return { frameEl: frame, frame };
}

test.describe("模型部署与硬件模块联动", () => {
  test("(a) Ctrl+K 2-letter search ('ds' & 'kv') ranks primary concepts #1 and expands domain abbreviations", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/#/wiki");
    await expect(page.locator("body")).toBeVisible();

    await page.keyboard.press("Control+k");
    const input = page.getByTestId("wiki-quick-search-input");
    await expect(input).toBeVisible();

    // 1. 2-letter 'ds' must return DeepSeek-V4.1-Flash & DeepSeek Serving Case (previously 0 results)
    await input.fill("ds");
    const items = page.getByTestId("wiki-quick-search-item");
    await expect(items.first()).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#wiki-quick-search-option-deepseek-v4-1-flash")).toBeVisible();

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "s1-quicksearch-ds-desktop-1440x900.png"),
    });

    // 2. Short-term 'kv' must rank primary concept `kv-cache` #1 ahead of `kv-cache-quantization`
    await input.fill("kv");
    await expect(items.first()).toHaveAttribute("id", "wiki-quick-search-option-kv-cache");

    // Narrow mobile viewport check (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(items.first()).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "s1-quicksearch-kv-mobile-390x844.png"),
    });
  });

  test("(b) Studio Atlas 800I A3 TP=16 -> Send to 3D renders 16-Die overlay & round-trips back", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/#/tools?tab=calculator&preset=qwen3-32b&card=a3-die64g&tp=16&maxLen=16384");

    const calcView = page.getByTestId("tools-workbench");
    await expect(calcView.getByLabel("TP", { exact: true })).toHaveValue("16");
    await expect(calcView.locator(".st-chips button:enabled")).toHaveCount(16);
    await expect(calcView.locator(".st-inspect .st-values b")).toHaveText(["1", "8", "16"]);
    await expect(calcView.getByTestId("hardware-workspace")).toHaveAttribute("data-mode", "ready", {
      timeout: 40000,
    });
    await calcView.getByRole("button", { name: "Rank 15", exact: true }).click();
    await expect(calcView.locator(".st-ranks")).toContainText(/卡 7\s*\/\s*Die 1/);
    const open3dLink = page.getByTestId("calc-open-3d-hardware").first();
    await expect(open3dLink).toBeVisible();
    const href = await open3dLink.getAttribute("href");
    expect(href).toContain("/hardware?");
    expect(href).toContain("deploy=");

    await open3dLink.click();
    const { frame } = await waitForHardwareExperienceReady(page);

    await expect(frame.locator("#deploy-banner")).toContainText(/TP=?16/);
    await expect(frame.locator("#deploy-banner")).toContainText("16/16");

    const rank0 = frame.getByTestId("deploy-rank-pill-0");
    await rank0.click();
    await expect(frame.locator("#deploy-shard-card")).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "s2-a3-tp16-3d-overlay-1440x900.png"),
    });

    // Check mobile viewport (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(frame.locator("#deploy-banner")).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "s2-a3-tp16-3d-overlay-390x844.png"),
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("link", { name: "返回推理工作台" }).click();
    await expect(calcView.getByLabel("TP", { exact: true })).toHaveValue("16");
    await expect(calcView.getByLabel("目标硬件")).toHaveValue("a3-die64g");
  });

  test("(c) Custom config.json (hybrid KDA + Engram) -> 3D handoff forwards customModel into native stage", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });

    const customCfg = JSON.stringify({
      model_type: "qwen3_next",
      architectures: ["Qwen3NextForCausalLM"],
      hidden_size: 2048,
      num_hidden_layers: 8,
      num_attention_heads: 16,
      num_key_value_heads: 4,
      head_dim: 128,
      intermediate_size: 6144,
      vocab_size: 151936,
      max_position_embeddings: 32768,
      kda: true,
      layer_types: [
        "linear_attention",
        "linear_attention",
        "linear_attention",
        "full_attention",
        "linear_attention",
        "linear_attention",
        "linear_attention",
        "full_attention",
      ],
      engram_layer_ids: [1, 5],
      engram_vocab_size: 500000,
      engram_hidden_size: 1024,
      torch_dtype: "bfloat16",
    });

    await page.goto(
      `/#/tools?tab=calculator&card=a2-64g&tp=2&maxLen=8192&customModel=${encodeURIComponent(customCfg)}`,
    );
    await expect(page.getByTestId("tools-workbench")).toBeVisible();

    const open3dLink = page.getByTestId("calc-open-3d-hardware").first();
    await expect(open3dLink).toBeVisible();
    await open3dLink.click();

    const { frame } = await waitForHardwareExperienceReady(page);
    expect(page.url()).toContain("customModel=");
    await expect(frame.getByTestId("deploy-rank-pill-0")).toHaveAttribute("aria-pressed", "true");
    await frame.getByTestId("deploy-rank-pill-1").click();
    await expect(frame.getByTestId("deploy-rank-pill-1")).toHaveAttribute("aria-pressed", "true");
    await expect(frame.locator("#deploy-shard-card")).toContainText("KDA");
    await expect(frame.locator("#deploy-shard-card")).toContainText("Engram");

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "s2-custom-kda-engram-3d-1440x900.png"),
    });
  });

  test("(d) ConfigDoctor DeepSeek-V4.1-Flash with export preamble & OOM/blockers -> 3D handoff", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/#/tools?tab=doctor");

    const cmdInput = page.getByTestId("doctor-cmd-input");
    await expect(cmdInput).toBeVisible();
    const deepseekCmd = [
      "export HCCL_BUFFSIZE=512",
      "export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3,4,5,6,7",
      "vllm serve deepseek-ai/DeepSeek-V4.1-Flash -tp 8 --enable-expert-parallel --quantization ascend --gpu-memory-utilization 0.96",
    ].join("\n");
    await cmdInput.fill(deepseekCmd);

    const doctor3dBtn = page.getByTestId("doctor-open-3d-sharding");
    await expect(doctor3dBtn).toBeVisible();
    await doctor3dBtn.click();

    const { frame } = await waitForHardwareExperienceReady(page);
    await expect(frame.locator("#deploy-banner")).toContainText("DeepSeek-V4.1-Flash");
    await expect(frame.locator("#deploy-banner")).toContainText(/TP=?8/);

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "s2-doctor-deepseek-v4-flash-3d-1440x900.png"),
    });

    // Reload 3D page and verify session-persisted Doctor return still restores our command
    await page.reload();
    await waitForHardwareExperienceReady(page);
    await page.getByTestId("experience-back-link").click();
    await expect(page.getByTestId("doctor-cmd-input")).toHaveValue(/DeepSeek-V4\.1-Flash/);
  });
  test("(e) A3 拓扑仅加载硬件模块的整机资产，板卡、模组和晶粒可往返", async ({ page }) => {
    const sources = new Set<string>();
    page.on("request", (req) => {
      if (/\.glb(?:\?|$)/i.test(req.url())) sources.add(new URL(req.url()).pathname);
    });
    await page.goto("/#/tools");
    const hw = page.getByTestId("hardware-workspace");
    await expect(hw).toHaveAttribute("data-mode", "ready", { timeout: 40000 });
    await expect(hw.locator("canvas")).toHaveCount(1);
    const level = page.getByLabel("硬件层级");
    for (const target of ["1", "2", "3", "4", "2"]) {
      await level.selectOption(target);
      await expect(hw).toHaveAttribute("data-level", target);
    }
    expect([...sources]).toContain("/experiences/whole/assets/atlas-800i-a3.glb");
    expect([...sources].every((url) => url.startsWith("/experiences/whole/assets/"))).toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Rank 3", exact: true }).click();
    await expect(page.locator(".st-ranks")).toContainText(/卡 1\s*\/\s*Die 1/);
  });
  test("(f) DeployCalculator maxLen=auto and maxLen=-1 accept digit-by-digit typing to 8192", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const sentinel of ["auto", "-1"] as const) {
      await page.goto(`/#/tools?tab=calculator&preset=qwen3-8b&card=a2-64g&tp=2&maxLen=${sentinel}`);
      await expect(page.getByLabel("最大序列长度")).toHaveValue(sentinel);
      await page.getByRole("button", { name: "高级参数" }).click();
      const panel = page.getByRole("dialog");
      const maxLenInput = panel.getByLabel("最大序列长度");
      await maxLenInput.selectText();
      await maxLenInput.pressSequentially("8192");
      await expect(maxLenInput).toHaveValue("8192");
      await panel.getByRole("button", { name: "应用参数" }).click();
      await expect(panel).toHaveCount(0);
      await expect(page.locator(".st-settings").getByLabel("最大序列长度")).toHaveValue("8192");
      await page.getByRole("button", { name: "配置检查", exact: true }).click();
      await expect(page.locator(".st-command pre")).toContainText("--max-model-len 8192");
    }
  });
});
