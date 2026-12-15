import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";

const SHOT_DIR = process.env.TROUBLESHOOT_SHOT_DIR || "test-results/troubleshoot-3d-shots";

async function ensureDetailsOpen(details: Locator) {
  if ((await details.getAttribute("open")) === null) {
    await details.locator(":scope > summary").click();
  }
}

test.describe("日志证据与硬件定位", () => {
  test("首错与连带超时可回到原文，纯 EI0006 不猜根因，窄屏在 A3 视图定位", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/#/tools?tab=troubleshoot&fixture=multi-rank-hccl-rank3-fault");
    const evidence = page.locator(".wt-rank-evidence");
    await expect(evidence).toHaveAttribute("data-hardware-model", "atlas-800i-a3");
    await expect(evidence).toHaveAttribute("data-mapping", "single-node-schematic");
    await expect(page.getByTestId("log-rank-3")).toHaveAttribute("data-state", "root-cause");
    await expect(page.getByTestId("log-rank-3")).toContainText("L8");
    await expect(evidence.locator("button[data-state=root-cause]")).toHaveCount(1);
    await page.getByTestId("log-rank-1").click();
    const details = page.getByTestId("troubleshoot-collateral-details");
    await expect(details).toHaveJSProperty("open", true);
    const line6 = page.locator('[data-evidence-line="6"]');
    await expect(line6).toHaveAttribute("data-highlighted", "true");

    // 5. Switch to pure EI0006 timeout fixture -> clears root-cause highlight
    await ensureDetailsOpen(page.getByTestId("troubleshoot-intake-drawer"));
    await ensureDetailsOpen(page.getByTestId("troubleshoot-all-fixtures-drawer"));
    await page.getByTestId("troubleshoot-fixture-pure-hccl-timeout-no-primary").click();
    await expect(page.getByTestId("log-rank-0")).toHaveAttribute("data-state", "unattributed-timeout");
    await expect(evidence.locator("[data-state=root-cause]")).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("troubleshoot-fixture-multi-rank-hccl-rank3-fault").click();
    await page.getByTestId("log-rank-3").click();
    await page.getByTestId("log-show-hardware").click();
    await expect(page.getByTestId("hardware-workspace")).toHaveAttribute("data-mode", "ready", {
      timeout: 40000,
    });
    await expect(page.getByRole("button", { name: "Rank 3", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.locator(".st-ranks")).toContainText(/卡 1\s*\/\s*Die 1/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    expect(errors).toEqual([]);
  });
  test("renders the shared GLB cutaway diagram in /#/wiki/hardware-devices and clears CASE-07 in /#/tools?tab=wargame", async ({
    page,
  }) => {
    mkdirSync(SHOT_DIR, { recursive: true });
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));

    await page.setViewportSize({ width: 1360, height: 900 });
    await page.goto("/#/wiki/hardware-devices");
    for (const [id, label, file] of [
      ["cutaway-specimen", "从昇腾模组到整机和机柜的设备映射图", "ascend-four-hardware-cutaway"],
      ["slot-die-cutaway", "三类昇腾服务器整机拆解与逻辑设备映射图", "atlas-slot-die-cutaway"],
    ] as const) {
      const fig = page.locator(`figure[data-diagram="hardware-plate-${id}"]`);
      await fig.scrollIntoViewIfNeeded();
      const svg = fig.locator(`svg[aria-label="${label}"]`);
      await expect(svg).toBeVisible({ timeout: 15_000 });
      const image = svg.locator("image");
      await expect(image).toHaveAttribute("href", new RegExp(`${file}\\.webp`));
      await image.evaluate(async (el) => {
        const bitmap = new Image();
        bitmap.src = el.getAttribute("href")!;
        await bitmap.decode();
      });
      await svg.screenshot({ path: join(SHOT_DIR, `06-wiki-hardware-${id}.png`) });
    }

    await page.goto("/#/tools?tab=wargame&case=a3-dual-die-static-kernel-trap");
    const wgView = page.getByTestId("wargame-view");
    await expect(wgView).toBeVisible();
    await expect(wgView).toHaveAttribute("data-active-case", "a3-dual-die-static-kernel-trap");
    await expect(page.getByTestId("wargame-provenance-pill")).toContainText("社区案例脱敏改编");

    await page.getByTestId("wargame-option-C").click();
    const cmdInput = page.getByTestId("wargame-cmd-input");
    await cmdInput.fill(
      [
        "export ASCEND_RT_VISIBLE_DEVICES=0,1",
        "vllm serve /models/Qwen3-30B-A3B-W8A8 \\",
        "    --served-model-name qwen3-30b-a3b \\",
        "    --tensor-parallel-size 2 \\",
        "    --enable-expert-parallel \\",
        "    --quantization ascend \\",
        "    --max-model-len 16384 \\",
        "    --gpu-memory-utilization 0.88 \\",
        '    --compilation-config \'{"cudagraph_mode":"FULL_DECODE_ONLY"}\' \\',
        '    --additional-config \'{"ascend_compilation_config":{"enable_npugraph_ex":true,"enable_static_kernel":true}}\'',
      ].join("\n"),
    );
    await page.getByTestId("wargame-submit-btn").click();
    await expect(page.getByTestId("wargame-debrief-card")).toBeVisible();
    await page.getByTestId("wargame-debrief-card").scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(SHOT_DIR, "07-wargame-case07-cleared.png") });

    expect(errors).toEqual([]);
  });

  test("maps physical slots via ASCEND_RT_VISIBLE_DEVICES and degrades gracefully when WebGL is disabled", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const origGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
        if (type === "webgl" || type === "webgl2" || type === "experimental-webgl") {
          return null;
        }
        return origGetContext.apply(this, [type, ...rest] as Parameters<typeof origGetContext>);
      } as typeof HTMLCanvasElement.prototype.getContext;
    });

    await page.goto("/#/tools?tab=troubleshoot&card=a2-64g&tp=4&dp=1");
    const stage = page.locator(".wt-rank-evidence");
    await ensureDetailsOpen(page.getByTestId("troubleshoot-intake-drawer"));
    const logInput = page.getByTestId("troubleshoot-log-input");
    await logInput.fill(
      [
        "export ASCEND_RT_VISIBLE_DEVICES=4,5,6,7",
        "2026-04-12 10:11:05.214 ERROR [Worker_TP0] [Rank 0] RuntimeError: NPU out of memory. Tried to allocate 1.80 GiB",
        "2026-04-12 10:12:35.100 ERROR [Worker_TP1] [Rank 1] EI0006 Notify wait execute timeout",
      ].join("\n"),
    );
    await expect(stage).toHaveAttribute("data-mapping", "single-node-mapped");
    await expect(stage).toHaveAttribute("data-hardware-model", "atlas-800t-a2");
    await expect(page.getByTestId("log-rank-0")).toHaveAttribute("data-state", "root-cause");
    await page.getByTestId("log-rank-0").click();
    await expect(stage.getByRole("alert")).toContainText("设备 4");
    await expect(page.getByTestId("log-show-hardware")).toHaveCount(0);
    await expect(page.locator('[data-evidence-line="2"]')).toHaveAttribute("data-highlighted", "true");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "部署拓扑", exact: true }).click();
    await expect(page.getByTestId("hardware-workspace")).toHaveAttribute("data-mode", "flat");
    await expect(page.getByText(/无法载入 3D 视图/)).toBeVisible();
    await page.getByRole("button", { name: "Rank 3", exact: true }).click();
    await expect(page.locator(".st-ranks")).toContainText("卡 3");
  });
});
