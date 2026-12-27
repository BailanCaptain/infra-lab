import { expect, test } from "@playwright/test";
import { attachErrorCollector, scrubScene } from "./helpers/e2e-assertions";

/**
 * Fast CI PR smoke test (<60s against built `dist/` preview) covering all major
 * user-facing surfaces without heavy multi-scene WebGL audits.
 */
test("PR preview smoke: Home, Ctrl+K worker search, 2D PD scene, Model host, Workbench URL round-trip", async ({
  page,
}) => {
  test.setTimeout(45_000);
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  await test.step("1. Home 3D Compute City & 6-entrance navigation", async () => {
    await page.goto("/");
    await expect(page.getByTestId("city-scene")).toHaveAttribute("data-scene-ready", "true", {
      timeout: 20_000,
    });
    const navLinks = page.getByRole("navigation", { name: "全站导航" }).getByRole("link");
    await expect(navLinks).toHaveCount(6);
  });

  await test.step("2. Ctrl+K two-tier worker search -> body shard + kv-cache", async () => {
    const workerUrls: string[] = page.workers().map((w) => w.url());
    const onWorker = (w: { url(): string }) => workerUrls.push(w.url());
    page.on("worker", onWorker);
    try {
      const shardResponsePromise = page.waitForResponse(
        (res) =>
          /(?:wiki-search\/shard-[0-9a-f]{2}-.*\.json|\/api\/wiki\/pages\?view=search-shard)/.test(
            res.url(),
          ) && res.ok(),
        { timeout: 10_000 },
      );

      await page.keyboard.press("Control+k");
      const input = page.getByTestId("wiki-quick-search-input");
      await expect(input).toBeVisible();
      await input.fill("KV cache");

      const shardRes = await shardResponsePromise;
      expect(shardRes.ok()).toBe(true);
      await expect
        .poll(() => workerUrls.some((u) => /search\.worker/.test(u)), { timeout: 5_000 })
        .toBe(true);

      const kvOption = page.locator("#wiki-quick-search-option-kv-cache");
      await expect(kvOption).toBeVisible({ timeout: 10_000 });
      await kvOption.click();
      await expect(page).toHaveURL(/#\/wiki\/kv-cache\b/);
      await expect(page.getByTestId("wiki-body")).toBeVisible();
    } finally {
      page.off("worker", onWorker);
    }
  });

  await test.step("3. 2D PD disaggregation scene playback & counterfactual hybrid toggle", async () => {
    await page.goto("/#/wiki/pd-disaggregation#scene-inference-mechanism-2");
    const scene = page.getByTestId("scene-inference-mechanism-2");
    await scene.scrollIntoViewIfNeeded();
    await expect(scene).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
    await expect(scene).toHaveAttribute("data-media", "2d");
    await expect(scene.locator('[data-scene-2d="pd-disaggregation"]')).toBeVisible();
    const maxSec = Number(await scene.getByRole("slider").getAttribute("max"));
    await scrubScene(scene, maxSec);
    await expect(scene.locator(".wiki-scene-canvas")).toHaveAttribute("data-result", "P=released;D=ready");
    await scene.getByTestId("pd-mode-hybrid").click();
    await expect(scene.locator(".wiki-scene-canvas")).toHaveAttribute("data-result", "P=released;D=ready-s4");
  });

  await test.step("4. /#/model 3D stage host ready", async () => {
    await page.goto("/#/model");
    const frame = page.locator('.experience-frame[data-ready="true"]');
    await expect(frame).toBeVisible({ timeout: 20_000 });
    await expect(frame.locator("#play")).toBeEnabled();
  });

  await test.step("5. Unified Two-Act Inference Workbench deploy -> live URL round-trip", async () => {
    await page.goto("/#/tools?stage=deploy&preset=qwen3-30b-a3b&card=a3-die64g&tp=4&ep=1");
    const workbench = page.getByTestId("tools-workbench");
    await expect(workbench).toBeVisible();
    await expect(workbench).toHaveAttribute("data-stage", "deploy");
    await expect(page.getByTestId("wb2-deployment")).toBeVisible();

    await page.getByTestId("wb25-tab-live").click();
    await expect(workbench).toHaveAttribute("data-stage", "live");
    await expect(page.getByTestId("wb2-runtime")).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/stage=live/);

    const liveUrl = page.url();
    await page.reload();
    await expect(page).toHaveURL(liveUrl);
    await expect(page.getByTestId("tools-workbench")).toHaveAttribute("data-stage", "live");
    await expect(page.getByTestId("wb2-runtime")).toBeVisible({ timeout: 15_000 });
  });

  expect(errors).toEqual([]);
});
