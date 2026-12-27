import { expect, type Page, test } from "@playwright/test";

async function openArticle(page: Page, id: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/#/wiki/${id}`);
  await expect(page.locator(".wiki-body")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

test("Block Table 正式页和旧版书签都直达同一篇正文", async ({ page }) => {
  await openArticle(page, "block-table", 1440);
  const summary = page.getByText("块表的每一行都记着一条请求按顺序使用的缓存块号。", { exact: false });
  await expect(summary.first()).toBeVisible();
  await page.goto("/#/wiki/block-table?edition=specimen");
  await page.reload();
  await expect(summary.first()).toBeVisible();
  await expect(page.getByTestId("wiki-originals-drawer")).toHaveCount(0);
  await expect(page.getByTestId("wiki-edition-bar")).toHaveCount(0);
});

test("桌面紧凑宽点击角标能看到长段落下方的行内批注", async ({ page }) => {
  await openArticle(page, "prefill", 1280);
  const ref = page.locator(".wiki-sidenote-ref").first();
  await ref.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await ref.click();
  const slug = await ref.getAttribute("data-sidenote-id");
  const note = page.locator(`.wiki-sidenote[data-sidenote-id="${slug}"]`);
  await expect(note).toBeInViewport({ ratio: 1 });
  await note.locator(".wiki-sidenote-num").click();
  await expect(ref).toHaveClass(/is-anchor-target/);
});

test("宽屏批注中的公式只出现一次，定位正文后角标高亮", async ({ page }) => {
  await openArticle(page, "gqa", 1440);
  const first = page.locator(".wiki-margin-note-item").first();
  await expect(first).toBeVisible();
  if (!(await first.locator(".wiki-margin-note-detail").isVisible())) {
    await first.locator(".wiki-margin-note-head").click();
  }
  const detail = await first.locator(".wiki-margin-note-detail").innerText();
  expect(detail).toContain("W_K, W_V");
  expect(detail).not.toContain("WK");
  await first.locator(".wiki-margin-note-jump").click();
  await expect(page.locator(".wiki-sidenote-ref").first()).toHaveClass(/is-anchor-target/);
});

test("桌面紧凑宽打开块表全图时左右完整，仍能缩放和退出", async ({ page }) => {
  await openArticle(page, "block-table", 1280);
  await page.locator('[data-testid^="diagram-zoom-"]').first().click();
  const canvas = page.locator(".wiki-diagram-lightbox-canvas svg");
  await expect(canvas).toBeVisible();
  const stage = await page.locator(".wiki-diagram-lightbox-stage").boundingBox();
  const box = await canvas.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(stage!.x - 1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(stage!.x + stage!.width + 1);
  await page.getByRole("button", { name: "放大", exact: true }).click();
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBeGreaterThan(box!.width);
  await page.keyboard.press("Escape");
  await expect(canvas).toHaveCount(0);
});

test("请求 E 进入显存池后才显示它的查表结果", async ({ page }) => {
  await openArticle(page, "paged-attention", 1280);
  const pool = page.getByTestId("paged-micro-pool");
  const result = pool.locator(".pmp-lookup-result");
  await expect(result).toContainText("2 号物理块第 1 格");
  await pool.getByRole("tab", { name: /A、C 退场/ }).click();
  await expect(result).toBeHidden({ timeout: 3000 });
  await expect(pool.getByRole("button", { pressed: true })).toHaveCount(0);
  await pool.getByRole("button", { name: "第 1 词" }).click();
  await expect(pool.getByRole("tab", { name: /接纳/ })).toHaveAttribute("aria-selected", "true");
  await expect(result).toContainText("0 号物理块第 1 格");
  await pool.getByRole("tab", { name: /F 共用/ }).click();
  await pool.getByRole("button", { name: "第 5 词" }).click();
  await expect(result).toContainText("2 号物理块第 1 格");
});

test("展开自由实验可独立调参、复制模拟命令和复位", async ({ page }) => {
  await openArticle(page, "paged-attention", 1440);
  const pool = page.getByTestId("paged-micro-pool");
  const lab = pool.getByTestId("lab-specimen-root");
  await expect(lab).toHaveCount(0);
  await pool.getByText("自由实验", { exact: false }).first().click();
  const blocks = lab.locator(".ls-metric-val").first();
  await expect(blocks).toHaveText("356 块");
  await lab.getByRole("button", { name: "关闭共享" }).click();
  await expect(blocks).toHaveText("480 块");
  await lab.getByRole("button", { name: "64", exact: true }).click();
  await lab.getByRole("spinbutton", { name: /并发请求数/ }).press("ArrowRight");
  await expect(blocks).toHaveText("957 块");
  await lab.getByRole("button", { name: "共享开启" }).click();
  const prefix = lab.getByRole("spinbutton", { name: /公共系统前缀/ });
  await prefix.press("ArrowLeft");
  await expect(blocks).toHaveText("733 块");
  await lab.getByRole("spinbutton", { name: /每条序列长度/ }).press("Home");
  await expect(prefix).toHaveAttribute("aria-valuenow", "256");
  // 256 identical prompt tokens, 64 per block. Recompute the final block for each request.
  await expect(blocks).toHaveText("36 块");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          document.body.dataset.copied = text;
        },
      },
    });
  });
  await lab.getByTestId("lab-specimen-copy-cli").click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-copied",
    /simulated:.*\n.*--block-size 64 --max-num-seqs 33 .*--enable-prefix-caching/,
  );
  await lab.getByTestId("lab-specimen-reset").click();
  await expect(blocks).toHaveText("356 块");
  await expect(pool.locator(".pmp-lookup-result")).toContainText("2 号物理块第 1 格");
});
