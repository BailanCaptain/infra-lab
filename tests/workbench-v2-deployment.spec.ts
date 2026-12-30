import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { assertNoHorizontalOverflow, attachErrorCollector } from "./helpers/e2e-assertions";

test("1A 异构 EP32、双 EP16、双行 16px 容量尺与两个一级入口", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools");
  await page.setViewportSize({ width: 1672, height: 941 });
  const summary = page.locator(".wb2-summary");
  await expect(page.getByTestId("wb2-load")).toContainText("长短混合 (C=32 · SLO)");
  const layout = await summary.evaluate((el) => {
    const nodes = [...el.querySelectorAll("button,select")];
    const mid = el.getBoundingClientRect();
    return {
      wraps: nodes.some(
        (n) => getComputedStyle(n).whiteSpace !== "nowrap" || n.getBoundingClientRect().height > 36,
      ),
      overflow: el.scrollWidth - el.clientWidth,
      center: Math.max(
        ...nodes.map((n) =>
          Math.abs(
            n.getBoundingClientRect().top + n.getBoundingClientRect().height / 2 - mid.top - mid.height / 2,
          ),
        ),
      ),
    };
  });
  console.log("summary", layout);
  expect(layout.wraps).toBe(false);
  expect(layout.overflow).toBe(0);
  expect(layout.center).toBeLessThanOrEqual(2);
  const tabs = page.getByTestId("wb25-stage-tabs");
  await expect(tabs.getByRole("button")).toHaveText(["01 物理部署", "02 运行与性能"]);
  await expect(page.locator("[data-host]")).toHaveCount(5);
  await expect(page.getByTestId("wb2-hardware")).toHaveAttribute("data-links", "1");
  await expect(page.getByTestId("wb2-binding")).toContainText("EP4 E064–079");
  const rows = await page.locator(".wb2-ruler").evaluateAll((nodes) =>
    nodes.map((el) => {
      const track = el.querySelector(".wb2-track")!.getBoundingClientRect();
      const runtime = el.querySelector('[data-hbm-seg-label="runtime"]')!.getBoundingClientRect();
      const labels = [...el.querySelectorAll(".wb2-seg-label,.wb2-ruler-name")].map((e) =>
        e.getBoundingClientRect(),
      );
      return {
        height: track.height,
        external: runtime.bottom <= track.top,
        weight: Number(el.getAttribute("data-weight")),
        kv: Number(el.getAttribute("data-kv")),
        collision: labels.some((a, i) =>
          labels
            .slice(i + 1)
            .some((b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top),
        ),
      };
    }),
  );
  expect(rows).toHaveLength(2);
  for (const row of rows) expect(row).toMatchObject({ height: 16, external: true, collision: false });
  expect(rows[1]!.kv).toBeGreaterThan(3 * rows[0]!.kv);
  expect(rows[1]!.weight).toBeLessThan(0.56 * rows[0]!.weight);
  await page.getByTestId("wb25-pool-decode").click();
  await page.getByTestId("wb2-ep31").click();
  await expect(page.getByTestId("wb2-binding")).toContainText("EP31 E248–255");
  await expect(page.getByTestId("wb2-ruler-decode")).toContainText("D02 Card 7 / Die 1");
  const mode = page.getByLabel("Decode 并行方案");
  await mode.selectOption("dp4");
  await expect(page.getByTestId("wb25-pool-decode")).toContainText("DP4 · TP8 · EP32");
  await mode.selectOption("dual");
  await expect(page.getByTestId("wb2-hardware")).toHaveAttribute("data-links", "0");
  await expect(page.getByTestId("wb2-ep31")).toHaveCount(0);
  await mode.selectOption("dp2");
  await expect(page.getByTestId("wb2-deployment")).toContainText("保留 A 侧 EP32 并在 B 侧提供双 EP16 对照");
  await page.getByTestId("wb25-tab-live").click();
  await expect(page.getByTestId("wb2-pd-flow")).toContainText("D02", { timeout: 30000 });
  await expect(tabs.getByRole("button")).toHaveCount(2);
  await expect(page.getByTestId("wb2-canvas")).toHaveCount(0);
  await page.getByTestId("wb25-tab-deploy").click();
  await expect(mode).toHaveValue("dual");
  await page.getByTestId("wb2-mixed").click();
  await expect(page.locator("[data-host]")).toHaveCount(1);
  await page.getByTestId("wb25-enter-live-btn").click();
  await expect(page.getByTestId("wb2-mixed-flow")).toBeVisible({ timeout: 30000 });
  expect(errors).toEqual([]);
});

test("1B 拖放与粘贴、脚本覆盖、未知项、OOM 预览与回滚", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools");
  await page.getByTestId("wb2-model").click();
  const input = page.getByRole("textbox", { name: "config.json" });
  await input.fill("{");
  await page.getByText("解析并部署").click();
  await expect(page.getByTestId("wb2-import").getByRole("alert")).toBeVisible();
  await expect(page.locator("[data-host]")).toHaveCount(5);
  const raw = JSON.parse(readFileSync("src/sim/modelspec/presets/DeepSeek-V3.2.config.json", "utf8"));
  delete raw.quantization_config;
  raw.custom_sparse_indexer = true;
  const text = JSON.stringify(raw);
  const transfer = await page.evaluateHandle((json) => {
    const data = new DataTransfer();
    data.items.add(new File([json], "config.json", { type: "application/json" }));
    return data;
  }, text);
  await input.dispatchEvent("drop", { dataTransfer: transfer });
  await expect(input).toHaveValue(text);
  await input.fill(JSON.stringify({ ...raw, moe_intermediate_size: 1408 }));
  await page
    .getByRole("textbox", { name: "vllm serve" })
    .fill(
      "vllm serve ./private-checkpoint --tp 16 --enable-ep --max-model-len 71680 --dtype bfloat16 --unknown-knob 3",
    );
  await page.getByText("解析并部署").click();
  const drawer = page.getByTestId("wb2-import");
  await expect(drawer).toContainText("custom_sparse_indexer");
  await expect(drawer).toContainText("[未建模参数]");
  await expect(drawer).toContainText("71,680 覆盖 config");
  await expect(page.getByTestId("wb25-tab-live")).toBeDisabled();
  await expect(page.getByTestId("wb25-enter-live-btn")).toBeDisabled();
  const ruler = page.getByTestId("wb2-ruler-mixed");
  const gap = Number(await ruler.getAttribute("data-gap"));
  const overflow = Number(await ruler.getAttribute("data-overflow"));
  expect(overflow).toBeGreaterThan(0);
  const hard = await ruler.locator(".wb2-hard-limit").boundingBox();
  const line = await ruler.locator(".wb2-physical").boundingBox();
  const demand = await ruler.locator(".wb2-demand").boundingBox();
  expect(hard!.y + hard!.height).toBeLessThan(line!.y);
  expect(hard!.y + hard!.height).toBeLessThan(demand!.y);
  expect(demand!.y + demand!.height).toBeLessThanOrEqual(line!.y + 1);
  await expect(ruler.locator(".wb2-demand")).toContainText((overflow / 2 ** 30 + 64).toFixed(2));
  expect((gap - overflow) / 2 ** 30).toBeCloseTo(6.4, 6);
  await page.getByTestId("wb2-repair").click();
  await expect(ruler).toHaveAttribute("data-gap", "0");
  await expect(page.getByTestId("wb25-enter-live-btn")).toBeEnabled();
  await page.getByTestId("wb25-revert-b").click();
  await expect(ruler).toHaveAttribute("data-overflow", String(overflow));
  await page.getByTestId("wb2-repair").click();
  await page.getByTestId("wb25-promote-b").click();
  await expect(page.getByTestId("wb25-ab-switch")).toHaveCount(0);
  await expect(ruler).toHaveAttribute("data-gap", "0");
  await page.getByTestId("wb25-enter-live-btn").click();
  await expect(page.getByTestId("wb2-mixed-flow")).toBeVisible({ timeout: 30000 });
  expect(page.url()).not.toContain("private-checkpoint");
  await expect(page.getByTestId("wb25-model-badge")).not.toContainText("GLM-5.2");
  await page.reload();
  await expect(page.getByTestId("wb25-unrecoverable-reason")).toContainText("私有导入");
  await page.getByTestId("wb25-unrecoverable-reset").click();
  await expect(page.getByTestId("wb2-ruler-decode")).toContainText("EP32");
  expect(errors).toEqual([]);
});

test("左栏部署快捷控制区 · 混部原地调参、双池独立隔离、抽屉池同步及脚本直达", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/tools");

  const quick = page.getByTestId("wb2-tree-quick-controls");
  await expect(quick).toBeVisible();
  await expect(quick).toContainText("P 池");

  // Select Decode pool + a 2nd-node Decode die (EP31), then shrink TP16 -> TP8:
  // active logical pool must remain D 池 (never fall back to Prefill P01), and P 池 stays untouched
  await page.getByTestId("wb25-pool-decode").click();
  await expect(quick).toContainText("D 池");
  await page.getByTestId("wb2-ep31").click();
  await page.getByTestId("wb2-tree-tp-select").selectOption("8");
  await expect(quick).toContainText("D 池");
  await expect(page.getByTestId("wb25-pool-decode")).toContainText("TP8");
  await expect(page.getByTestId("wb25-pool-prefill")).toContainText("TP16");

  // Clicking 参数 from left rail opens SettingsDrawer pre-focused on Decode pool
  await page.getByTestId("wb2-tree-open-settings").click();
  await expect(page.getByTestId("wb25-settings-drawer")).toBeVisible();
  await expect(page.getByTestId("wb25-edit-pool-decode")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("wb2-tree-open-settings")).toBeFocused();

  // Clicking 脚本 opens import tab and focuses startup script textarea directly
  await page.getByTestId("wb2-tree-open-script").click();
  await expect(page.getByTestId("wb25-drawer-import-panel")).toBeVisible();
  await expect(page.getByTestId("wb25-script-textarea")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("wb2-tree-open-script")).toBeFocused();

  // Switch to Mixed mode -> left rail provides 1-click TP/DP/PP/EP/card/version controls, caps >128-rank options, and reverts cleanly
  await page.getByTestId("wb2-mixed").click();
  await expect(quick).toContainText("混部");
  await page.getByTestId("wb2-tree-tp-select").selectOption("8");
  await expect(page.getByTestId("wb2-ruler-mixed")).toContainText("TP8");
  await page.getByTestId("wb2-tree-dp-select").selectOption("4");
  await page.getByTestId("wb2-tree-pp-select").selectOption("4");
  await expect(page.getByTestId("wb2-tree-tp-select").locator('option[value="16"]')).toBeDisabled();
  await page.getByTestId("wb2-tree-version-select").selectOption("main");
  await expect(page.getByTestId("wb2-tree-version-select")).toHaveValue("main");
  await page.getByTestId("wb2-tree-open-settings").click();
  await expect(page.getByTestId("wb25-version-select")).toHaveValue("main");
  await page.keyboard.press("Escape");
  await page.getByTestId("wb25-revert-b").click();
  await expect(page.getByTestId("wb2-ruler-decode")).toContainText("EP32");
  await assertNoHorizontalOverflow(page, "left-quick-controls@1440");

  // P2-1: Re-parsing default GLM-5.2 `/models/GLM-5.2-w8a8` script succeeds and resets baseline to mixed TP16
  await page.getByTestId("wb2-tree-open-script").click();
  await page.getByTestId("wb25-apply-script-btn").click();
  await expect(page.getByTestId("wb25-drawer-import-panel")).toContainText(
    "已重新解析启动脚本并更新基线核算",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("wb2-ruler-mixed")).toContainText("TP16");

  // P1-1: Auto-TP card switch at 128-rank boundary rejects out-of-bounds 256-rank derivation without throwing
  await page.goto("/#/tools?preset=qwen3-30b-a3b&topology=mixed&card=a2-64g&hbm=12&dp=4&pp=4");
  await expect(page.getByTestId("wb2-tree-card-select")).toHaveValue("a2-64g");
  await page.getByTestId("wb2-tree-card-select").selectOption("a3-die64g");
  await expect(page.getByTestId("wb2-tree-card-select")).toHaveValue("a2-64g");
  await expect(page.getByTestId("wb2-deployment")).toBeVisible();

  // P1-2: PD (64-rank Decode) -> Mixed (PP4) -> PD pins Decode PP1 cleanly and survives reload
  await page.goto("/#/tools?preset=qwen3-30b-a3b&topology=pd&tp=4&dp=1&d.tp=16&d.dp=4&ep=1&d.ep=1");
  await page.getByTestId("wb2-mixed").click();
  await page.getByTestId("wb2-tree-pp-select").selectOption("4");
  await page.getByTestId("wb2-pd").click();
  await expect(page.getByTestId("wb25-pool-prefill")).toContainText("PP4");
  await expect(page.getByTestId("wb25-pool-decode")).toContainText("DP4 · TP16");
  await page.reload();
  await expect(page.getByTestId("wb2-deployment")).toBeVisible();
  await expect(page.getByTestId("wb25-pool-prefill")).toContainText("PP4");

  // P1-3: Changing Prefill card preserves Decode pool's effective visible HBM (60.96 GiB -> 54.86 budget / 61.0 GiB ceiling)
  await page.goto("/#/tools?preset=qwen3-8b&topology=pd&tp=4&d.tp=2&card=a3-die64g&hbm=60.96");
  await expect(page.getByTestId("wb2-ruler-decode")).toContainText("54.86");
  await expect(page.getByTestId("wb2-ruler-decode")).toContainText("61.0 GiB");
  await page.getByTestId("wb2-tree-card-select").selectOption("a2-64g");
  await expect(page.getByTestId("wb2-ruler-decode")).toContainText("54.86");
  await expect(page.getByTestId("wb2-ruler-decode")).toContainText("61.0 GiB");

  expect(errors).toEqual([]);
});

test("独立硬件页与退役深链统一安全回落到 v25 推理工作台", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools");
  await expect(page.getByTestId("wb2-canvas")).toHaveAttribute("data-renderer", "webgl");
  for (const retiredQuery of [
    "tab=doctor",
    "tab=knobs",
    "tab=radar",
    "classic=1",
    "tab=troubleshoot",
    "tab=wargame",
  ] as const) {
    await page.goto(`/#/tools?${retiredQuery}`);
    await expect(page.getByTestId("tools-workbench")).toHaveAttribute("data-workbench", "v25", {
      timeout: 25000,
    });
    await expect(page.getByTestId("wb2-deployment")).toBeVisible();
    await expect(page.locator('[data-testid="config-doctor-view"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="knob-card-"]')).toHaveCount(0);
    await expect(page.locator(".mc-head")).toHaveCount(0);
  }
  await page.goto("/#/hardware");
  await expect(page.locator(".experience-frame")).toHaveAttribute("data-ready", "true", { timeout: 35000 });
  await expect(page.locator(".experience-frame canvas").first()).toBeVisible();
  await expect(page.getByTestId("wb2-canvas")).toHaveCount(0);
  await page.goto("/#/tools");
  await expect(page.getByTestId("wb2-deployment")).toBeVisible();
  await assertNoHorizontalOverflow(page, "1A desktop");
  expect(errors).toEqual([]);
});
