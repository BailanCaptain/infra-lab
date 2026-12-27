import { expect, test } from "@playwright/test";

test("硬件图解分包晚于正文稳定时，深链接仍落在图解并加载 A2", async ({ page }) => {
  // 延迟实际分包，覆盖开发服务器和构建产物。正文的一般布局复对齐窗口为 1500 ms。
  await page.route(/\/WikiScene(?:-[\w-]+\.js|\.tsx)(?:\?.*)?$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3500));
    await route.continue();
  });
  await page.goto("/#/wiki/tensor-parallel#scene-parallel-mechanism-5");
  await expect(page.locator(".wiki-body .reader-loading").first()).toBeVisible();
  const figure = page.getByTestId("scene-parallel-mechanism-5");
  await expect(figure).toBeInViewport({ timeout: 45000 });
  await expect(figure).toHaveAttribute("data-ready", "true", { timeout: 45000 });
  await expect(figure.locator('[data-asset*="atlas-800t-a2"]').first()).toBeAttached();
});

test("hardware frame cost baseline", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/#/wiki/tensor-parallel#scene-parallel-mechanism-5");
  const figure = page.getByTestId("scene-parallel-mechanism-5");
  await expect(figure).toHaveAttribute("data-ready", "true", { timeout: 45000 });
  // X and W each have 32 values. Batching must keep all 64 labels attached to their cells.
  const values = figure.locator(".wiki-scene-canvas .pp-number:visible");
  await expect(values).toHaveCount(64);
  expect((await values.allTextContents()).every((text) => text.trim().length > 0)).toBe(true);
  await figure.getByRole("button", { name: "连续播放", exact: true }).click();
  const result = await figure.locator(".wiki-scene-canvas").evaluate(async (host) => {
    const times: number[] = [],
      gaps: number[] = [];
    let last = performance.now();
    const end = last + 3000;
    await new Promise<void>((resolve) => {
      const sample = (now: number) => {
        gaps.push(now - last);
        last = now;
        times.push(Number((host as HTMLElement).dataset.renderMs));
        if (now >= end) resolve();
        else requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    times.sort((a, b) => a - b);
    gaps.sort((a, b) => a - b);
    return {
      drawCalls: (host as HTMLElement).dataset.drawCalls,
      triangles: (host as HTMLElement).dataset.triangles,
      renderMedianMs: times[Math.floor(times.length / 2)],
      renderP95Ms: times[Math.floor(times.length * 0.95)],
      rafP95Ms: gaps[Math.floor(gaps.length * 0.95)],
    };
  });
  console.log("HARDWARE_FRAME", JSON.stringify(result));
  expect(Number(result.drawCalls)).toBeLessThan(100);
});

// Measure glyphs, not the extra padding used to make individual TP cells clickable.
for (const [pageId, kind, checkpoints] of [
  ["pipeline-parallel", 0, [0.6, 0.8]],
  ["tensor-parallel", 5, [0.16, 0.21]],
  ["data-parallel", 6, [0.84, 0.89, 0.93]],
  ["expert-parallel", 7, [0.21, 0.36, 0.89, 0.93]],
] as const) {
  test(`${pageId} 的 A2 卡号、数据和交接说明在 1280px 桌面下不重叠`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 980 });
    const id = `scene-parallel-mechanism-${kind}`;
    await page.goto(`/#/wiki/${pageId}#${id}`);
    const figure = page.getByTestId(id);
    const canvas = figure.locator(".wiki-scene-canvas");
    await expect(figure).toHaveAttribute("data-ready", "true", { timeout: 45000 });
    await expect(canvas).toHaveAttribute("data-asset", "atlas-800t-a2.glb:npu×8");
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const checkLabels = async (progress: number) => {
      const hits = await canvas.locator(".wiki-mechanism-label:visible").evaluateAll((nodes) => {
        const range = document.createRange();
        const labels = nodes
          .filter((el) => el.textContent?.trim() && Number(getComputedStyle(el).opacity) > 0)
          .map((el) => {
            range.selectNodeContents(el);
            return { text: el.textContent, rect: range.getBoundingClientRect() };
          });
        return labels.flatMap(({ text, rect: a }, i) =>
          labels
            .slice(i + 1)
            .filter(
              ({ rect: b }) =>
                Math.min(a.right, b.right) - Math.max(a.left, b.left) > 3 &&
                Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3,
            )
            .map((other) => [text, other.text]),
        );
      });
      await expect(canvas.locator(".wiki-mechanism-label.heading")).toBeVisible();
      if (kind >= 6) await expect(canvas.locator(".card-chip:visible")).toHaveCount(16);
      expect(hits, `${pageId}, ${progress}`).toEqual([]);
    };
    for (const fraction of checkpoints) {
      const progress = await figure.getByRole("slider").evaluate((el, p) => {
        const input = el as HTMLInputElement;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          String(Number(input.max) * p),
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
        return Number(input.value) / Number(input.max);
      }, fraction);
      await expect(canvas).toHaveAttribute("data-progress", progress.toFixed(3));
      await checkLabels(progress);
      if (kind === 7 && fraction === 0.36) {
        // With the expert tags in view, tilt the tray in both directions.
        for (const sign of [-1, 1]) {
          await canvas.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
          const box = (await canvas.boundingBox())!;
          const x = box.x + box.width * 0.55,
            y = box.y + box.height * 0.37;
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + sign * 230, y - sign * 145, { steps: 5 });
          await page.mouse.up();
          await expect(canvas.locator(".expert-pill:visible").first()).toBeVisible();
          await checkLabels(progress);
          await figure.getByRole("button", { name: "复位图解视角" }).click();
        }
      }
    }
  });
}
