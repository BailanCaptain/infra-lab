import { mkdirSync } from "node:fs";
import { expect, type Locator, test } from "@playwright/test";

const evidence = process.env.WIKI_SCENE_EVIDENCE_DIR
  ? `${process.env.WIKI_SCENE_EVIDENCE_DIR}/optimization`
  : "tools/wiki-runtime/optimization-2026-11-10";
const scenes = [{ kind: 6, page: "kv-cache-cpu-offload", phases: 8, result: "host=ready;gpu=9,10;next=4" }];
async function seek(f: Locator, p: number) {
  await f.getByRole("slider").evaluate((node, progress) => {
    const input = node as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      input,
      String(Number(input.max) * progress),
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, p);
}
async function legibility(canvas: Locator) {
  return canvas.evaluate((host) => {
    const bounds = host.getBoundingClientRect();
    const labels = [...host.querySelectorAll<HTMLElement>(".wiki-inference-label,svg text")]
      .filter((n) => !n.hidden && n.textContent?.trim() && getComputedStyle(n).visibility !== "hidden")
      .map((n) => ({
        text: n.textContent,
        r: n.getBoundingClientRect(),
        value: n.classList.contains("value"),
      }));
    return {
      clipped: labels
        .filter(
          ({ r }) =>
            r.left < bounds.left - 1 ||
            r.right > bounds.right + 1 ||
            r.top < bounds.top - 1 ||
            r.bottom > bounds.bottom + 1,
        )
        .map((n) => n.text),
      overlaps: labels.flatMap((a, i) =>
        labels
          .slice(i + 1)
          .filter(
            (b) =>
              Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 3 &&
              Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 4,
          )
          .map((b) => `${a.text}/${b.text}`),
      ),
    };
  });
}
test.beforeAll(() => {
  mkdirSync(evidence, { recursive: true });
});
for (const scene of scenes) {
  const kind = scene.kind - 4;
  test(`${scene.page}: full playback, handoffs, replay, narrow view and rotation`, async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error" || /buffer.*small|THREE.*warn/i.test(m.text())) errors.push(m.text());
    });
    await page.setViewportSize({ width: 1600, height: 1100 });
    await page.goto(`/#/wiki/${scene.page}#scene-inference-mechanism-${scene.kind}`);
    const f = page.getByTestId(`scene-inference-mechanism-${scene.kind}`),
      canvas = f.locator(".wiki-scene-canvas");
    await f.scrollIntoViewIfNeeded();
    await expect(f).toHaveAttribute("data-ready", "true");
    // #8 Offload migrated to a 2D DOM manipulative (A4): no WebGL canvas, no orbit drag, full-state Reset.
    const is3D = (await f.getAttribute("data-media")) !== "2d";
    if (!is3D) await expect(f.locator("canvas")).toHaveCount(0);
    await f.screenshot({ path: `${evidence}/${kind}-opening.png` });
    await f.getByRole("combobox", { name: "播放速度" }).selectOption("2");
    await f.getByRole("button", { name: "连续播放", exact: true }).click();
    for (let phase = 0; phase < scene.phases; phase++) {
      await expect
        .poll(async () => Number(await canvas.getAttribute("data-progress")), { timeout: 15000 })
        .toBeGreaterThanOrEqual((phase + 0.46) / scene.phases);
      await canvas.screenshot({ path: `${evidence}/${kind}-played-${phase}.png` });
    }
    await expect(f.getByRole("button", { name: "重新播放", exact: true })).toBeVisible();
    await expect(canvas).toHaveAttribute("data-result", scene.result);
    await f.screenshot({ path: `${evidence}/${kind}-end.png` });
    for (const width of [1600, 1100]) {
      await page.setViewportSize({ width, height: 1100 });
      if (width === 1100 && is3D) {
        await canvas.scrollIntoViewIfNeeded();
        const b = (await canvas.boundingBox())!;
        await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.45);
        await page.mouse.down();
        await page.mouse.move(b.x + b.width * 0.75, b.y + b.height * 0.53, { steps: 12 });
        await page.mouse.up();
      }
      for (let phase = 0; phase < scene.phases; phase++) {
        for (const local of [0.2, 0.44, 0.6, 0.69, 0.71, 0.86, 0.99]) {
          await seek(f, (phase + local) / scene.phases);
          expect(await legibility(canvas), `${width} phase ${phase} ${local}`).toEqual({
            clipped: [],
            overlaps: [],
          });
          if (local === 0.69 || local === 0.71)
            await canvas.screenshot({ path: `${evidence}/${kind}-${width}-handoff-${phase}-${local}.png` });
        }
      }
      await seek(f, 1);
      await canvas.screenshot({ path: `${evidence}/${kind}-end-${width}.png` });
    }
    if (is3D) {
      await f.getByRole("button", { name: "复位图解视角" }).click();
    } else {
      // 2D Reset restores the whole experiment: paused, progress 0, default (released) barrier.
      await f.getByTestId("offload-barrier-hold").click();
      await f.getByRole("button", { name: "复位图解视角" }).click();
      await expect(canvas).toHaveAttribute("data-phase", "0");
      await expect(f.getByTestId("offload-barrier-release")).toHaveAttribute("aria-pressed", "true");
      await expect(f).toHaveAttribute("data-playing", "false");
      await seek(f, 1);
      await expect(canvas).toHaveAttribute("data-result", scene.result);
    }
    await f.getByRole("button", { name: "重新播放", exact: true }).click();
    await expect.poll(async () => Number(await canvas.getAttribute("data-progress"))).toBeGreaterThan(0.01);
    await f.getByRole("button", { name: "暂停", exact: true }).click();
    const frozen = await canvas.getAttribute("data-progress");
    await page.waitForTimeout(200);
    expect(await canvas.getAttribute("data-progress")).toBe(frozen);
    await f.locator(".wiki-inference-chapters button").first().click();
    await expect(canvas).toHaveAttribute("data-phase", "0");
    const slider = f.getByRole("slider");
    await slider.focus();
    await page.keyboard.press("End");
    await expect(canvas).toHaveAttribute("data-result", scene.result);
    await page.keyboard.press("Home");
    await expect(canvas).toHaveAttribute("data-phase", "0");
    await seek(f, 1);
    await f.getByRole("button", { name: "放大观看图解" }).click();
    expect(await legibility(canvas)).toEqual({ clipped: [], overlaps: [] });
    await canvas.screenshot({ path: `${evidence}/${kind}-fullscreen.png` });
    await f.getByRole("button", { name: "退出放大观看" }).click();
    expect(errors).toEqual([]);
  });
}
test("offload separates data arrival and completion, while tensor-layout and chunked-prefill use 2D sandboxes", async ({
  page,
}) => {
  await page.goto("/#/wiki/kv-cache-cpu-offload");
  const f = page.getByTestId("scene-inference-mechanism-6");
  await f.scrollIntoViewIfNeeded();
  await expect(f).toHaveAttribute("data-ready", "true");
  const ledger = f.locator(".wiki-inference-ledger");
  await seek(f, 2.75 / 8);
  await expect(ledger).toContainText("2 / 2 页到达");
  await expect(ledger).not.toContainText("完整段已就绪");
  await seek(f, 2.9 / 8);
  await expect(ledger).toContainText("完整段已就绪");
  await seek(f, 6.75 / 8);
  await expect(ledger).toContainText("等待加载完成");
  await seek(f, 6.9 / 8);
  await expect(ledger).toContainText("完成通知已到达");
  const cols = f.locator(".wiki-inference-label.status");
  await expect(cols.filter({ hasText: /^K₀$/ })).toHaveCount(4);

  // 2D barrier control: holding the whole-segment completion notification keeps the host segment
  // unregistered across every later phase (no prefix hit, no new pages, no H2D, no p4) until released.
  const canvas = f.locator(".wiki-scene-canvas");
  await expect(f).toHaveAttribute("data-media", "2d");
  await f.getByTestId("offload-barrier-hold").click();
  for (const p of [0.375, 0.5, 0.61, 1]) {
    await seek(f, p);
    await expect(canvas).toHaveAttribute("data-result", "barrier-held");
    await expect(ledger).toContainText("0 / 2 页");
    await expect(ledger).not.toContainText("页 9、10 已分配");
  }
  await expect(f.locator(".wiki-inference-current h4")).toContainText("整段完成通知已暂扣");
  await f.getByTestId("offload-barrier-release").click();
  await expect(canvas).toHaveAttribute("data-result", "host=ready;gpu=9,10;next=4");
  await expect(ledger).toContainText("完成通知已到达");

  await page.goto("/#/wiki/tensor-layout");
  await expect(page.getByTestId("scene-inference-mechanism-4")).toHaveCount(0);
  await expect(page.locator('figure.wiki-diagram[data-diagram="tensor-layout-intuition"]')).toBeVisible();

  await page.goto("/#/wiki/chunked-prefill");
  await expect(page.getByTestId("scene-inference-mechanism-7")).toHaveCount(0);
  await expect(page.locator('figure.wiki-diagram[data-diagram="chunked-prefill"]')).toBeVisible();
});

test("rendered final matrices preserve every element of the offload page example", async ({ page }) => {
  const kv = [0, 1, 2, 3, 1, 2, 3, 4, 2, 3, 4, 5, 3, 4, 5, 6];
  const values: Record<number, number[]> = {
    6: [...kv, ...kv, 4, 5, 6, 7],
  };
  for (const scene of scenes) {
    await page.goto(`/#/wiki/${scene.page}`);
    const f = page.getByTestId(`scene-inference-mechanism-${scene.kind}`);
    await f.scrollIntoViewIfNeeded();
    await expect(f).toHaveAttribute("data-ready", "true");
    await seek(f, 1);
    await expect(f.locator(".wiki-inference-label.value:visible")).toHaveText(
      values[scene.kind]!.map(String),
    );
  }
});
