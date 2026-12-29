import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { attachErrorCollector } from "./helpers/e2e-assertions";

const coldLinks: ReadonlyArray<readonly [string, string, ...(string | RegExp)[]]> = [
  ["wb.recipe=s1", "wb2-deployment", "70,000", "部署受阻"],
  ["wb.recipe=s2", "wb2-runtime", "ITL 2.439 s", "8192/8192"],
  ["wb.recipe=s3", "wb2-runtime", "#17 在 P01 等 D01 空出序列槽", "槽 4/4"],
  ["wb.recipe=s4", "wb2-runtime", "首个分歧 #05 @ 68ms", "D 选路 D02→D04"],
  ["wb.recipe=s5", "wb25-perf-stage", "−38.4%", "0.521 → 0.321"],
  ["stage=deploy", "wb2-deployment", /5\s*台\s*40\s*卡\s*\/\s*80\s*Die/, "EP32"],
  ["stage=live", "wb2-runtime", "单机混部执行引擎", "Node 0", "全程 · 72 请求"],
  ["stage=live&wb.surface=v25", "wb2-runtime", "A01", "批预算 8192/8192"],
  ["stage=compare", "wb5-analysis", "调参 A/B 对比"],
  ["stage=perf", "wb25-perf-stage", "并发 24", "Output tok/s"],
];

for (const [link, id, ...facts] of coldLinks) {
  test(`冷启动 · ${link}`, async ({ page }) => {
    const errors = attachErrorCollector(page);
    await page.goto(`/#/tools?${link}`);
    const stage = page.getByTestId(id);
    await expect(stage).toBeVisible({ timeout: 45000 });
    for (const fact of facts) await expect(stage).toContainText(fact, { timeout: 45000 });
    if (link === "wb.recipe=s1") await expect(page.getByTestId("wb25-tab-live")).toBeDisabled();
    expect(errors).toEqual([]);
  });
}

async function live(page: Page) {
  await page.getByTestId("wb25-tab-live").click();
  await expect(page.getByTestId("wb2-plot-throughput")).toHaveAttribute("data-ready", "7", {
    timeout: 50000,
  });
}

test("九态往返 · 保留配置、请求、观察点、分歧帧与退化样本", async ({ page }) => {
  test.setTimeout(200000);
  const errors = attachErrorCollector(page);
  const id = (s: string) => page.getByTestId(`wb${s}`);
  const key = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/#/tools");
  await expect(id("2-ruler-decode")).toContainText("EP32");
  await id("2-model").click();
  await id("2-oom-example").click();
  await expect(id("2-repair")).toBeVisible();
  await expect(id("25-tab-live")).toBeDisabled();
  await key("教学模型").click();
  await key("GLM-5.2 · 3P+2D 双池").click();
  await expect(id("2-ruler-decode")).toContainText("EP32");
  await expect(id("2-repair")).toHaveCount(0);
  await live(page);
  const mode = page.getByLabel("运行架构");
  await expect(id("2-pd-flow")).toBeVisible();
  const budget = await page.getByLabel("批预算", { exact: true }).inputValue();
  const clock = () => id("2-runtime").getAttribute("data-clock");
  const original = await clock();
  await mode.selectOption("mixed");
  await expect(id("2-mixed-flow")).toBeVisible({ timeout: 45000 });
  await expect(id("2-conservation")).toContainText("Preempted");
  await page.getByLabel("追踪任意请求").selectOption("26");
  await expect(id("3-strip")).toContainText("#27");
  await page.keyboard.press("Escape");
  await expect(id("2-mixed-flow")).toBeVisible();
  await mode.selectOption("pd");
  await expect(id("2-pd-flow")).toBeVisible({ timeout: 45000 });
  await expect.poll(clock).toBe(original);
  await expect(page.getByLabel("批预算", { exact: true })).toHaveValue(budget);
  await page.getByLabel("追踪任意请求").selectOption("16");
  await expect(id("3-strip")).toContainText("#17");
  await key("退出单请求追踪").click();
  await expect(id("2-performance")).toBeVisible();
  await page.locator(".wb2-prefill header button").first().click();
  await expect(id("4-bands")).toBeVisible();
  const cost = await id("4-cost").textContent();
  await id("4-open-matrix").click();
  await expect(id("4-sum")).toHaveAttribute("data-sum", "32");
  await expect(id("4-cost")).toHaveText(cost!);
  await key("返回总览").click();
  await expect(id("2-pd-flow")).toBeVisible();
  expect(await clock()).toBe(original);
  await page.getByText("调参 A/B 对比").click();
  await key("4 台配比").click();
  await expect(id("5-throughput")).toHaveAttribute("data-ready", "7", { timeout: 55000 });
  await expect(id("5-analysis")).toContainText("固定总资源: 4 台 A3 (32 卡) · 短问答 C=32");
  await expect(id("5-topology-A").locator(".wb5-slots")).toHaveCount(1);
  await expect(id("5-topology-B").locator(".wb5-slots")).toHaveCount(2);
  await key("2.84s 算例").click();
  await expect(id("5-throughput")).toHaveAttribute("data-ready", "8", { timeout: 55000 });
  const qps = (await id("5-analysis").getAttribute("data-x"))!;
  expect(Number(qps).toFixed(3)).toBe("2.965");
  await expect(id("5-analysis")).toContainText("QPS=2.965");
  await id("5-ttft").locator('[data-point="2"]').click();
  await expect(id("5-analysis")).toHaveAttribute("data-x", "2");
  await id("5-ttft").locator(`[data-point="${qps}"]`).click();
  await expect(id("5-analysis")).toHaveAttribute("data-x", qps);
  await key("点击回放分歧帧").click();
  await key("收起 ↑").click();
  await key("查看退化 ↓").click();
  const chips = page.locator(".wb5-chips button");
  const keys = await chips.evaluateAll((els) => els.map((el) => el.getAttribute("data-key")));
  expect(keys).toHaveLength(19);
  for (const [i, req, d, diff] of [
    [0, 56, "D02", 6784.1],
    [1, 62, "D01", 5502.5],
    [2, 59, "D01", 6784.1],
  ] as const) {
    await chips.nth(i).click();
    await expect(id("5-trace")).toHaveAttribute("data-key", keys[i]!);
    await expect(id("3-gantt").locator("[data-track]")).toHaveCount(3, { timeout: 30000 });
    const row = page.locator("[data-trace-side=B]");
    await expect(row).toContainText(`#${req}`);
    await expect(row).toContainText(`${d} · 解码`);
    const slow = row.locator("[data-slow=true]");
    await expect(slow).toHaveAttribute("data-phase", "local-reserved");
    expect(Number(await slow.getAttribute("data-delta"))).toBeCloseTo(diff, 1);
    await expect(slow).toHaveCSS("background-image", /repeating-linear-gradient/);
    for (const side of ["A", "B"]) {
      const path = page.locator(`[data-trace-side=${side}]`);
      const sum = await path
        .locator("[data-duration]")
        .evaluateAll((els) => els.reduce((n, el) => n + Number(el.getAttribute("data-duration")), 0));
      expect(sum).toBeCloseTo(Number(await path.getAttribute("data-ttft")), 7);
    }
    if (i === 1) await page.keyboard.press("Escape");
    else await key("返回 A/B 对比").click();
    await expect(id("5-analysis")).toHaveAttribute("data-x", qps);
    await expect(page.getByLabel("候选 B")).toHaveValue("4,096 tok");
    await expect(id("5-divergence")).toHaveAttribute("data-clock", "2840");
    await expect(id("5-topology-B")).toHaveAttribute("data-clock", "2840");
    expect(await chips.evaluateAll((els) => els.map((el) => el.getAttribute("data-key")))).toEqual(keys);
  }
  await page.keyboard.press("Escape");
  await expect(id("2-performance")).toBeVisible();
  expect(await clock()).toBe(original);
  await expect(page.getByLabel("批预算", { exact: true })).toHaveValue(budget);
  expect(errors).toEqual([]);
});

test("键盘与减少动态效果 · 播放、双向步进与逐级 Escape", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/tools");
  const id = (s: string) => page.getByTestId(`wb${s}`);
  await id("2-model").click();
  await expect(id("2-import")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(id("2-import")).toHaveCount(0);
  await live(page);
  const runtime = id("2-runtime");
  const time = async () => Number(await runtime.getAttribute("data-clock"));
  const before = await time();
  await id("2-conservation").click();
  await page.keyboard.press("Space");
  await expect(runtime).toHaveAttribute("data-playing", "true");
  await expect.poll(time).toBeGreaterThan(before);
  const style = await page
    .locator(".wb2-progress i b")
    .first()
    .evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.transitionDuration, s.animationName];
    });
  expect(style).toEqual(["0s", "none"]);
  await page.keyboard.press("Space");
  await expect(runtime).toHaveAttribute("data-playing", "false");
  const t = await time();
  await page.keyboard.press("ArrowRight");
  await expect.poll(time).toBeGreaterThan(t);
  const at = await time();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(time).toBeLessThan(at);
  await page.keyboard.press("ArrowRight");
  await expect.poll(time).toBeCloseTo(at, 6);
  await page.getByLabel("追踪任意请求").selectOption("16");
  await id("2-load").click();
  await expect(page.locator(".wb2-load-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".wb2-load-dialog")).toHaveCount(0);
  await expect(id("3-strip")).toContainText("#17");
  await page.locator(".wb2-prefill header button").first().click();
  await id("4-open-matrix").click();
  await expect(id("4-lesson")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(id("4-lesson")).toHaveCount(0);
  await expect(id("4-bands")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(id("3-strip")).toContainText("#17");
  await page.keyboard.press("Escape");
  await expect(id("3-strip")).toHaveCount(0);
  await expect(id("2-performance")).toBeVisible();
  expect(await time()).toBeCloseTo(at, 6);
  expect(errors).toEqual([]);
});

test("生产抽检 · WebGL、Worker 回包与浏览器 USTAR 下载", async ({ page }) => {
  const errors = attachErrorCollector(page);
  const workers: string[] = [];
  page.on("worker", (worker) => workers.push(worker.url()));
  await page.goto("/#/tools");
  const canvas = page.getByTestId("wb2-canvas");
  await expect.poll(async () => Number(await canvas.getAttribute("data-triangles"))).toBeGreaterThan(0);
  const triangles = await canvas.getAttribute("data-triangles");
  await live(page);
  expect(workers.some((url) => url.includes("workbenchUnified"))).toBe(true);
  const output = page.locator('[data-series="outputTokPerSec"]').first();
  expect(Number(await output.getAttribute("data-value"))).toBeGreaterThan(0);
  await page.locator(".wb5-menu>button").click();
  const pending = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: /导出可执行部署包/ }).click();
  const download = await pending;
  const bytes = await readFile(await download.path());
  expect(download.suggestedFilename()).toMatch(/\.tar$/);
  expect(bytes.toString("ascii", 257, 262)).toBe("ustar");
  expect(bytes.includes("verification/expected-capacity.json")).toBe(true);
  console.log({ triangles, workers, bytes: bytes.length, errors });
  expect(errors).toEqual([]);
});

test("Act 02 · percentile → paused request → originating compact and full report cells", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools?stage=live");
  const runtime = page.getByTestId("wb2-runtime");
  for (const table of [".wb2-metrics", ".wb5-table"]) {
    if (table === ".wb5-table") await page.getByText("展开完整压测表").click();
    const cell = page.locator(`${table} [data-metric="ITL"][data-stat="P95"] button`).first();
    await expect(cell).toBeVisible();
    const label = await cell.getAttribute("aria-label");
    const request = Number(label?.split("#")[1]);
    await cell.click();
    await expect(page.getByTestId("wb3-strip")).toContainText(`#${String(request).padStart(2, "0")}`);
    await expect(runtime).toHaveAttribute("data-playing", "false");
    const status = runtime.getByRole("status").filter({ hasText: "贡献请求" });
    await expect(status).toContainText("Step");
    const time = Number((await status.innerText()).match(/([\d.]+) ms/)?.[1]);
    expect(Number(await runtime.getAttribute("data-clock"))).toBeCloseTo(time, 3);
    await page.getByTestId("wb2-evidence-return").click();
    await expect(cell).toBeFocused();
  }
  expect(errors).toEqual([]);
});
test("Act 02 · recipe shortcuts, evidence strip, deep link restoration and reset", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools?stage=live");
  const picker = page.getByLabel("运行视图与实验配方");
  await picker.selectOption("s3");
  const timeline = page.getByTestId("wb2-timeline");
  await expect(timeline).toHaveAttribute("data-focus", "16");
  await expect(timeline).toHaveAttribute("data-clock", "13669");
  await picker.selectOption("s5");
  await page.getByTestId("wb25-perf-mode-report").click();
  const cell = page.getByTestId("wb25-ais-cell-ITL-P95");
  await cell.click();
  const params = new URLSearchParams(page.url().split("?")[1]);
  await expect(timeline).toHaveAttribute("data-focus", params.get("wb.req")!);
  await expect(timeline).toHaveAttribute("data-step", params.get("wb.step")!);
  await expect(timeline).toHaveAttribute("data-clock", params.get("wb.t")!);
  await page.getByText("返回 ITL P95", { exact: false }).click();
  await expect(cell).toHaveAttribute("data-reverse-hit", "true");
  await page.getByTestId("wb25-contributor-chip-0").click();
  await expect(timeline).toBeVisible();
  const time = await timeline.getAttribute("data-clock");
  await page.reload();
  await expect(timeline).toHaveAttribute("data-clock", time!);
  await page.goto("/#/tools?stage=live&wb.v=25&wb.req=9999&fromPage=gqa");
  await expect(page.getByRole("alert")).toContainText("INVALID_REQ_ID");
  await page.getByTestId("wb25-unrecoverable-reset").click();
  await expect(page.getByTestId("wb2-deployment")).toBeVisible();
  await expect(page).toHaveURL(/fromPage=gqa/);
  await expect(page).not.toHaveURL(/wb.req/);
  expect(errors).toEqual([]);
});

test("Act 02 · lost Goodput sample opens B and returns to the original A curve", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools?wb.recipe=s5");
  const workbench = page.getByTestId("tools-workbench");
  await page.getByLabel("运行方案").selectOption("A");
  await expect(workbench).toHaveAttribute("data-side", "A");
  const sample = page.getByTestId(/^wb25-migration-lost-\d+$/).first();
  await sample.click();
  await expect(page.getByTestId("wb2-timeline")).toBeVisible();
  await expect(workbench).toHaveAttribute("data-side", "B");
  await page.getByRole("button", { name: /返回 .*Avg/ }).click();
  await expect(page.getByTestId("wb25-perf-mode-curves")).toHaveAttribute("aria-pressed", "true");
  await expect(workbench).toHaveAttribute("data-side", "A");
  await expect(sample).toBeFocused();
  expect(errors).toEqual([]);
});
