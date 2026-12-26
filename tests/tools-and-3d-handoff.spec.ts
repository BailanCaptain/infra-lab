import { expect, type Page, test } from "@playwright/test";
import { attachErrorCollector } from "./helpers/e2e-assertions";

function buildDeployOverlayHref(
  model: "atlas-800i-a3" | "atlas-800t-a2",
  payload: Record<string, string | number>,
): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `/#/hardware?vendor=ascend&model=${model}&level=2&deploy=${encoded}`;
}

async function waitForHardwareExperienceReady(page: Page) {
  const frame = page.locator(".experience-frame").first();
  await expect(frame).toBeVisible({ timeout: 30_000 });
  await expect(frame).toHaveAttribute("data-ready", "true", { timeout: 45_000 });
  await expect(frame.locator("#deploy-banner")).toBeVisible({ timeout: 20_000 });
  return { frame };
}

test.describe("工作台与 3D 硬件探索跨模块联动", () => {
  test("(a) Ctrl+K 2-letter search ('ds' & 'kv') ranks primary concepts #1 and expands domain abbreviations", async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/#/wiki");
    await expect(page.locator("body")).toBeVisible();

    await page.keyboard.press("Control+k");
    const input = page.getByTestId("wiki-quick-search-input");
    await expect(input).toBeVisible();

    await input.fill("ds");
    const items = page.getByTestId("wiki-quick-search-item");
    await expect(items.first()).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#wiki-quick-search-option-deepseek-v4-1-flash")).toBeVisible();

    await input.fill("kv");
    await expect(items.first()).toHaveAttribute("id", "wiki-quick-search-option-kv-cache");

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(items.first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("(b) /#/hardware?deploy=... Atlas 800I A3 TP=16 3D overlay renders & round-trips cleanly to unified /#/tools", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    const deployHref = buildDeployOverlayHref("atlas-800i-a3", {
      v: 1,
      m: "qwen3-32b",
      c: "a3-die64g",
      tp: 16,
      pp: 1,
      dp: 1,
      ep: 0,
      r: 16,
      cg: 64,
      u: 0.92,
      w: 3.893,
      kv: 52.915,
      rt: 3.611,
      oom: "headroom_risk",
      hr: 1,
      mn: "Qwen/Qwen3-32B",
      pr: "bf16",
      ml: 16384,
    });
    expect(deployHref).toContain("#/hardware?");
    expect(deployHref).toContain("deploy=");

    await page.goto(deployHref);
    const { frame } = await waitForHardwareExperienceReady(page);

    await expect(frame.locator("#deploy-banner")).toContainText(/TP=?16/);
    await expect(frame.locator("#deploy-banner")).toContainText("16/16");

    const rank0 = frame.getByTestId("deploy-rank-pill-0");
    await rank0.click();
    await expect(frame.locator("#deploy-shard-card")).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(frame.locator("#deploy-banner")).toBeVisible();

    await page.setViewportSize({ width: 1440, height: 900 });
    const backLink = page.getByTestId("experience-back-link");
    await expect(backLink).toBeVisible();
    await backLink.click();

    await expect(page).toHaveURL(/#\/tools\?/);
    await expect(page.getByTestId("tools-workbench")).toHaveAttribute("data-workbench", "v25");
    await expect(page.getByTestId("wb2-deployment")).toBeVisible();
    // P3-9: assert restored model identity, layer count & 16-Die placement (not default GLM-5.2)
    await expect(page.getByTestId("wb2-model")).toContainText(/Qwen3-32B/i);
    await expect(page.getByTestId("wb2-model")).toContainText("64 层");
    await expect(page.getByTestId("wb25-open-settings")).toContainText(/16 Die/);
    expect(errors).toEqual([]);
  });

  test("(c) Wiki code fence 3D sharding button -> /#/hardware?deploy=... -> unified /#/tools round-trip", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto("/#/wiki/cpu-binding");
    const sourceDetails = page.getByTestId("wiki-source-check");
    if ((await sourceDetails.getAttribute("open")) === null) {
      await sourceDetails.locator(":scope > summary").click();
    }

    const btn3d = page.getByTestId("wiki-code-3d-btn").first();
    await btn3d.scrollIntoViewIfNeeded();
    await expect(btn3d).toBeVisible();
    await btn3d.click();

    await expect(page).toHaveURL(/#\/hardware\?.*deploy=/);
    const { frame } = await waitForHardwareExperienceReady(page);
    const rank0 = frame.getByTestId("deploy-rank-pill-0");
    await expect(rank0).toBeVisible({ timeout: 30_000 });
    await rank0.click();
    await expect(frame.locator("#deploy-shard-card")).toBeVisible();

    const backLink = page.getByTestId("experience-back-link");
    await expect(backLink).toBeVisible();
    await backLink.click();
    await expect(page).toHaveURL(/#\/tools\?/);
    await expect(page.getByTestId("tools-workbench")).toHaveAttribute("data-workbench", "v25");
    await expect(page.getByTestId("wb2-deployment")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("(d) Unified workbench direct stage deep links (stage=deploy, stage=live, stage=perf) & deep-state model restoration", async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto("/#/tools?stage=deploy&preset=qwen3-30b-a3b&card=a2-64g&tp=4&ep=1");
    await expect(page.getByTestId("tools-workbench")).toHaveAttribute("data-stage", "deploy");
    await expect(page.getByTestId("wb2-deployment")).toBeVisible();
    await expect(page.getByTestId("wb2-model")).toContainText(/Qwen3-30B-A3B/i);
    await expect(page.getByTestId("wb2-model")).toContainText("48 层");

    // P3-9: CLI handoff for THUDM/GLM-5.3-Flash must restore 45-layer GLM-5.3-Flash (not 78-layer GLM-5.3 / GLM-5.2)
    const glmFlashCmd = Buffer.from(
      "vllm serve THUDM/GLM-5.3-Flash --tensor-parallel-size 2",
      "utf8",
    ).toString("base64url");
    await page.goto(`/#/tools?stage=deploy&cmd=${glmFlashCmd}`);
    await expect(page.getByTestId("wb2-deployment")).toBeVisible();
    await expect(page.getByTestId("wb2-model")).toContainText(/GLM-5\.3-Flash/i);
    await expect(page.getByTestId("wb2-model")).toContainText("45 层");
    await expect(page.getByTestId("wb2-model")).not.toContainText("78 层");

    // P3-9: customModel 12-layer config.json restores 12-layer custom model (not 78-layer GLM-5.2)
    const custom12Layer = JSON.stringify({
      architectures: ["Qwen2ForCausalLM"],
      model_type: "qwen2",
      hidden_size: 2048,
      intermediate_size: 5504,
      num_hidden_layers: 12,
      num_attention_heads: 16,
      num_key_value_heads: 4,
      vocab_size: 151936,
      max_position_embeddings: 32768,
      torch_dtype: "bfloat16",
    });
    await page.goto(
      `/#/tools?stage=deploy&customModel=${encodeURIComponent(custom12Layer)}&tp=2&card=a2-64g`,
    );
    await expect(page.getByTestId("wb2-deployment")).toBeVisible();
    await expect(page.getByTestId("wb2-model")).toContainText("12 层");
    await expect(page.getByTestId("wb2-model")).not.toContainText("78 层");
    await expect(page.getByTestId("wb2-model")).not.toContainText(/GLM-5\.2/i);

    await page.goto("/#/tools?stage=live");
    await expect(page.getByTestId("tools-workbench")).toHaveAttribute("data-stage", "live");
    await expect(page.getByTestId("v25-score-stage")).toBeVisible();

    await page.goto("/#/tools?stage=perf");
    await expect(page.getByTestId("tools-workbench")).toHaveAttribute("data-stage", "perf");
    await expect(page.getByTestId("wb25-perf-stage")).toBeVisible();

    expect(errors).toEqual([]);
  });
});
