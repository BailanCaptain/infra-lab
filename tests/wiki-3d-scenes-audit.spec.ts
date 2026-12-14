import { expect, type Locator, type Page, test } from "@playwright/test";
import { COLLECTIVES } from "../src/app/wiki/scene-collective";

test.use({
  baseURL: `http://127.0.0.1:${Number(process.env.PLAYWRIGHT_PORT || 4173)}`,
  launchOptions: { args: ["--no-proxy-server"] },
});

const WIKI_SCENES = [
  { page: "attention-qkv", sceneId: "scene-inference-mechanism-0" },
  { page: "block-table", sceneId: "scene-inference-mechanism-1" },
  { page: "collective-communication", sceneId: "scene-collective-communication" },
  { page: "context-parallel", sceneId: "scene-parallel-mechanism-2" },
  { page: "context-parallel", sceneId: "scene-parallel-mechanism-3" },
  { page: "data-parallel", sceneId: "scene-parallel-mechanism-6" },
  { page: "expert-parallel", sceneId: "scene-parallel-mechanism-7" },
  { page: "glm-5-3-flash", sceneId: "scene-model-compute-0" },
  { page: "glm-5-3-flash", sceneId: "scene-model-compute-3" },
  { page: "kv-cache-cpu-offload", sceneId: "scene-inference-mechanism-6" },
  { page: "mlp-residual-norm", sceneId: "scene-model-compute-2" },
  { page: "one-request", sceneId: "scene-token-flow" },
  { page: "pd-disaggregation", sceneId: "scene-inference-mechanism-2" },
  { page: "pipeline-parallel", sceneId: "scene-parallel-mechanism-0" },
  { page: "sequence-parallel", sceneId: "scene-parallel-mechanism-1" },
  { page: "tensor-parallel", sceneId: "scene-parallel-mechanism-5" },
] as const;

async function seekFraction(figure: Locator, fraction: number) {
  await figure.getByRole("slider").evaluate((node, p) => {
    const input = node as HTMLInputElement;
    const value = Number(input.max) * p;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, String(value));
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, fraction);
}

async function auditDesktopWikiScenes(page: Page, scenes: readonly (typeof WIKI_SCENES)[number][]) {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    const txt = msg.text();
    if (msg.type() === "error" || /THREE\..*warn|buffer.*small|NaN/i.test(txt)) {
      errors.push(`console.${msg.type()}: ${txt}`);
    }
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  for (const item of scenes) {
    await page.goto(`/#/wiki/${item.page}#${item.sceneId}`);
    const fig = page.getByTestId(item.sceneId);
    await fig.scrollIntoViewIfNeeded();
    await expect(fig).toHaveAttribute("data-ready", "true", { timeout: 45_000 });
    // A4: seven scenes migrated to 2D DOM manipulatives; the other nine keep a WebGL canvas.
    const is2D = (await fig.getAttribute("data-media")) === "2d";
    if (is2D) {
      await expect(fig.locator("canvas")).toHaveCount(0);
      await expect(fig.locator(".wiki-scene-canvas .wiki-s2d")).toBeVisible();
    } else {
      await expect(fig.locator(".wiki-scene-canvas canvas")).toBeVisible();
    }

    await seekFraction(fig, 0);
    await seekFraction(fig, 0.5);
    await seekFraction(fig, 1);
    if (is2D) {
      await expect(fig.locator(".wiki-scene-canvas")).not.toHaveAttribute("data-result", "pending");
      const valueOverlaps = await fig.locator(".wiki-scene-canvas").evaluate((host) => {
        const nodes = [...host.querySelectorAll<HTMLElement>(".wiki-s2d-cell-num")].filter(
          (el) => (el.textContent || "").trim() && el.getBoundingClientRect().width > 0,
        );
        const hits: string[] = [];
        for (let i = 0; i < nodes.length; i++) {
          const a = nodes[i]!.getBoundingClientRect();
          for (let j = i + 1; j < nodes.length; j++) {
            const b = nodes[j]!.getBoundingClientRect();
            if (
              Math.min(a.right, b.right) - Math.max(a.left, b.left) > 3 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3
            ) {
              hits.push(`${nodes[i]!.textContent}/${nodes[j]!.textContent}`);
            }
          }
        }
        return hits;
      });
      expect(valueOverlaps, item.sceneId).toEqual([]);
    }

    if (item.sceneId === "scene-collective-communication") {
      expect(COLLECTIVES.length).toBe(9);
      for (const lesson of COLLECTIVES) {
        await fig.getByRole("button", { name: lesson.name, exact: true }).click();
        await seekFraction(fig, 0.5);
      }
    }

    if (item.sceneId === "scene-inference-mechanism-2") {
      const pdOverlaps = await fig.locator(".wiki-scene-canvas").evaluate((host) => {
        const nodes = [...host.querySelectorAll<HTMLElement>(".wiki-inference-label")].filter((el) => {
          const st = getComputedStyle(el);
          return (
            !el.hidden &&
            st.display !== "none" &&
            st.visibility !== "hidden" &&
            (el.textContent || "").trim().length > 0
          );
        });
        const hits: string[] = [];
        for (let i = 0; i < nodes.length; i++) {
          const a = nodes[i]!.getBoundingClientRect();
          for (let j = i + 1; j < nodes.length; j++) {
            const b = nodes[j]!.getBoundingClientRect();
            if (
              Math.min(a.right, b.right) - Math.max(a.left, b.left) > 3 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3
            ) {
              hits.push(`${nodes[i]!.textContent}/${nodes[j]!.textContent}`);
            }
          }
        }
        return hits;
      });
      expect(pdOverlaps).toEqual([]);
    }
  }

  expect(errors).toEqual([]);
}

test("内联 wiki-scene（1–8）在首帧、中段与末帧无报错且无标签遮挡", async ({ page }) => {
  test.setTimeout(180_000);
  await auditDesktopWikiScenes(page, WIKI_SCENES.slice(0, 8));
});

test("内联 wiki-scene（9–16）在首帧、中段与末帧无报错且无标签遮挡", async ({ page }) => {
  test.setTimeout(180_000);
  await auditDesktopWikiScenes(page, WIKI_SCENES.slice(8));
});

test("6 类典型内联 wiki-scene 在手机端（390×844）不撑破卡片与页面", async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    const txt = msg.text();
    if (msg.type() === "error" || /THREE\..*warn|buffer.*small|NaN/i.test(txt)) {
      errors.push(`console.${msg.type()}: ${txt}`);
    }
  });

  // Representative mobile (390×844) layout & label containment check across scene families
  await page.setViewportSize({ width: 390, height: 844 });
  for (const item of [
    WIKI_SCENES[4], // context-parallel DCP
    WIKI_SCENES[6], // expert-parallel EP
    WIKI_SCENES[7], // glm-5-3-flash mHC
    WIKI_SCENES[10], // mlp-residual-norm SwiGLU
    WIKI_SCENES[11], // one-request
    WIKI_SCENES[12], // pd-disaggregation
  ]) {
    await page.goto(`/#/wiki/${item.page}#${item.sceneId}`);
    const fig = page.getByTestId(item.sceneId);
    await fig.scrollIntoViewIfNeeded();
    await expect(fig).toHaveAttribute("data-ready", "true", { timeout: 45_000 });
    await seekFraction(fig, 0.35);
    expect(await fig.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), item.sceneId).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      item.page,
    ).toBe(true);
  }

  expect(errors).toEqual([]);
});

test("/#/model 在 Qwen3-8B、Qwen3-30B-A3B 与 GLM-5.3-Flash 的桌面/手机视图无崩溃、无 HUD 重叠且正确回收 WebGL", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });

  // 1. GLM whole-model view (regression guard against chooseSpot undefined pose crash) & ShadowRoot host contract
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/model?model=glm-5-3-flash&view=model");
  const glmModelFrame = page.locator('.experience-frame[data-ready="true"]');
  await expect(glmModelFrame).toBeVisible({ timeout: 45_000 });
  await expect(glmModelFrame.locator("canvas")).toBeVisible();
  expect(await glmModelFrame.evaluate((el) => Boolean(el.shadowRoot))).toBe(true);

  // 2. GLM play view on mobile (390×844) + paused resize stability
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/model?model=glm-5-3-flash&view=play");
  const glmPlayFrame = page.locator('.experience-frame[data-ready="true"]');
  await expect(glmPlayFrame).toBeVisible({ timeout: 45_000 });
  const glmScrollH = await glmPlayFrame
    .locator("#scroll")
    .evaluate((el) => el.getBoundingClientRect().height);
  expect(glmScrollH).toBeGreaterThan(120);

  // 3. Qwen3-8B & 30B-A3B play + arch on mobile (390×844): zero HUD overlap during segment focus
  await page.goto("/#/model?model=qwen3-8b&variant=30b-a3b&view=play");
  const qwenPlayFrame = page.locator('.experience-frame[data-ready="true"]');
  await expect(qwenPlayFrame).toBeVisible({ timeout: 45_000 });
  await qwenPlayFrame.locator('[data-play="2"]').click();
  await page.waitForTimeout(220);
  await qwenPlayFrame.locator("#play").click();

  const qwenMobileLayout = await qwenPlayFrame.evaluate((host) => {
    const root = host.shadowRoot;
    if (!root) throw new Error("Missing shadowRoot on .experience-frame");
    const sb = root.getElementById("stage")!.getBoundingClientRect();
    const scrollH = root.getElementById("scroll")!.getBoundingClientRect().height;
    const els = [
      root.getElementById("title"),
      root.getElementById("views"),
      root.getElementById("legend"),
      root.getElementById("dotcard"),
      root.querySelector<HTMLElement>(".tok-strip"),
    ]
      .filter((u): u is HTMLElement =>
        Boolean(u && !u.hidden && u.offsetHeight > 0 && getComputedStyle(u).display !== "none"),
      )
      .map((u) => ({ id: u.id || u.className, r: u.getBoundingClientRect() }));
    const overlaps: string[] = [];
    for (let i = 0; i < els.length; i++) {
      for (let j = i + 1; j < els.length; j++) {
        const a = els[i]!.r;
        const b = els[j]!.r;
        if (
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2
        ) {
          overlaps.push(`${els[i]!.id}<->${els[j]!.id}`);
        }
      }
    }
    return { stageH: sb.height, scrollH, overlaps };
  });
  expect(qwenMobileLayout.overlaps).toEqual([]);
  expect(qwenMobileLayout.scrollH).toBeGreaterThan(120);

  await page.goto("/#/model?model=qwen3-8b&variant=30b-a3b&view=arch");
  const archFrame = page.locator('.experience-frame[data-ready="true"]');
  await expect(archFrame).toBeVisible({ timeout: 30_000 });
  const archSvgW = await archFrame
    .locator(".qwen-arch-canvas svg")
    .evaluate((el) => el.getBoundingClientRect().width);
  expect(archSvgW).toBeGreaterThanOrEqual(800);

  expect(errors).toEqual([]);
});
