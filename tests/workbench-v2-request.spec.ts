import { expect, type Page, test } from "@playwright/test";
import { assertNoHorizontalOverflow, attachErrorCollector } from "./helpers/e2e-assertions";
import { setThemeMode } from "./helpers/v25-visual-metrics";

test.use({ viewport: { width: 1672, height: 941 } });
async function counters(page: Page) {
  return page.getByTestId("wb2-runtime").evaluate((el) => ({
    t: el.dataset.clock,
    run: el.dataset.run,
    url: location.href,
    buckets: el.querySelector<HTMLElement>(".wb2-conserved")!.dataset.buckets,
    reservations: Array.from(el.querySelectorAll<HTMLElement>(".wb2-seats"), (s) => [
      s.dataset.owners,
      Array.from(s.children, (i) => i.getAttribute("data-state")),
    ]),
    kv: el.querySelector(".wb2-die-section b")?.textContent,
  }));
}

async function verifyChart(page: Page) {
  const plot = page.getByTestId("wb3-gantt");
  await expect(plot.locator("[data-track=reference]")).toBeVisible({ timeout: 30000 });
  const data = await plot.evaluate((el) => {
    const read = (n: Element, key: string) => Number(n.getAttribute(`data-${key}`));
    const width = (s: string) =>
      Array.from(el.querySelectorAll<SVGRectElement>(s)).reduce(
        (sum, v) => sum + v.getBoundingClientRect().width,
        0,
      );
    const ttft = read(el, "ttft"),
      end = read(el, "e2e"),
      n = read(el, "output"),
      tpot = read(el, "tpot");
    const ref = read(el.querySelector("[data-track=reference]")!, "e2e");
    const stages = Array.from(el.querySelectorAll("[data-segment]"));
    const braces = Array.from(el.querySelectorAll("[data-brace]"), (b) => [read(b, "start"), read(b, "end")]);
    return {
      ref,
      ttft,
      end,
      n,
      tpot,
      braces,
      domain: read(el, "domain"),
      axis: read(el, "width"),
      parts: stages.reduce((a, s) => a + read(s, "ms"), 0),
      before: stages
        .filter((s) => s.getAttribute("data-segment") !== "stream")
        .reduce((a, s) => a + read(s, "ms"), 0),
      height: el.querySelector("rect.wb3-time")!.getBoundingClientRect().height,
      ratio: width("[data-track=reference] rect") / width("[data-track=active] rect"),
      narrow: stages.map((s) => [s.querySelector("rect")!.getBoundingClientRect().width, read(s, "ms")]),
      first: (el.querySelector('[data-testid="wb3-first"]') as SVGPathElement).getBBox().x,
    };
  });
  expect(data.ratio).toBeCloseTo(data.ref / data.end, 5);
  expect(data.ref).toBeLessThan(data.end);
  expect(data.parts).toBeCloseTo(data.end, 7);
  expect(data.before).toBeCloseTo(data.ttft, 7);
  expect(data.ttft + (data.n - 1) * data.tpot).toBeCloseTo(data.end, 7);
  expect(data.height).toBe(16);
  const pivot = (data.axis * data.ttft) / data.domain,
    last = (data.axis * data.end) / data.domain;
  expect(data.braces).toHaveLength(3);
  expect(data.first).toBeCloseTo(pivot, 3);
  for (const [i, ref] of [
    [0, [0, pivot]],
    [1, [pivot, last]],
    [2, [0, last]],
  ] as const) {
    expect(data.braces[i]![0]).toBeCloseTo(ref[0], 6);
    expect(data.braces[i]![1]).toBeCloseTo(ref[1], 6);
  }
  for (const [px, duration] of data.narrow) expect(px).toBeCloseTo((data.axis * duration!) / data.domain, 3);
  for (const metric of ["TTFT", "TPOT"]) {
    const dot = await page.getByTestId(`wb3-dot-${metric}`).evaluate((el) => {
      const track = el.parentElement!,
        r = track.getBoundingClientRect(),
        b = el.getBoundingClientRect();
      const n = Number(track.dataset.value),
        lo = Math.min(n, Number(track.dataset.p50)),
        hi = Math.max(n, Number(track.dataset.p99));
      return {
        error: Math.abs(b.x + b.width / 2 - r.x - r.width * (hi === lo ? 0.5 : (n - lo) / (hi - lo))),
        n,
      };
    });
    expect(dot.error).toBeLessThan(1);
    expect(dot.n).toBeCloseTo(metric === "TTFT" ? data.ttft : data.tpot, 6);
  }
  console.log("Gantt", JSON.stringify(data));
}

for (const mixed of [false, true])
  test(`${mixed ? "2B" : "2A"} → 3 · 原帧追踪、空载重跑、首词与逐词延迟口径`, async ({ page }) => {
    test.setTimeout(110000);
    const errors = attachErrorCollector(page);
    await page.goto("/#/tools");
    if (mixed) await page.getByTestId("wb2-mixed").click();
    await page.getByTestId("wb25-tab-live").click();
    await expect(page.getByTestId("wb2-plot-throughput")).toHaveAttribute("data-ready", "7", {
      timeout: 45000,
    });
    const runtime = page.getByTestId("wb2-runtime");
    const label = page.locator(".wb2-plot-note").first();
    expect(await label.evaluate((el) => getComputedStyle(el).paintOrder)).toMatch(/^stroke/);
    expect(await label.evaluate((el) => getComputedStyle(el).strokeWidth)).toBe("3.5px");
    for (const theme of ["porcelain", "basalt"] as const) {
      await setThemeMode(page, theme);
      await page.mouse.move(2, 2);
      await page.screenshot({
        path: `test-results/batch3-final/${mixed ? "2B" : "2A"}-${theme}.png`,
      });
    }
    const before = await counters(page);
    await page.getByTestId("wb2-requests").getByRole("button").first().click();
    await expect(page.getByTestId("wb3-strip")).toBeVisible();
    expect(await counters(page)).toEqual(before);
    await page.getByRole("button", { name: "退出单请求追踪" }).click();
    await page.getByLabel("追踪任意请求").selectOption(mixed ? "26" : "16");
    await expect(page.getByTestId("wb3-strip")).toContainText(mixed ? "#27" : "#17");
    await verifyChart(page);
    expect(await counters(page)).toEqual(before);
    if (!mixed) {
      await expect(page.locator(".wb2-prefill[data-focus=true]")).toHaveCount(1);
      await expect(page.locator(".wb2-decode[data-focus=true]")).toHaveCount(1);
      await expect(page.locator(".wb2-bridge[data-focus=true]")).toHaveCount(1);
      await expect(page.locator(".wb3-wire")).toHaveCount(4);
    }
    for (const theme of ["porcelain", "basalt"] as const) {
      await setThemeMode(page, theme);
      await expect(runtime).toHaveAttribute("data-night", String(theme === "basalt"));
      await page.mouse.move(2, 2);
      await assertNoHorizontalOverflow(page);
      await page.screenshot({
        path: `test-results/batch3-final/${mixed ? "3-mixed" : "3"}-${theme}.png`,
      });
    }
    expect(await counters(page)).toEqual(before);
    if (mixed) {
      const peak = page.getByTestId("wb3-peak");
      await expect(peak).toHaveAttribute("data-mixed", "true");
      const step = await peak.getAttribute("data-step");
      await page.getByRole("button", { name: /定位最大 ITL 终点/ }).click();
      await expect(page.locator(".wb2-engine>header")).toContainText(`Step #${step}`);
      await expect(page.locator(".wb2-stretch")).toContainText("混批");
      expect((await counters(page)).t).not.toBe(before.t);
      console.log("混部毛刺", await peak.innerText(), (await counters(page)).t);
      await page.getByLabel("追踪任意请求").selectOption("58");
      await expect(page.getByTestId("wb2-preemption")).toContainText("#59");
    } else {
      // #08 shares D02 with two other active edges. Only its own one may be highlighted.
      await page.getByLabel("追踪任意请求").selectOption("7");
      await expect(page.locator(".wb2-bridge[data-focus=true]")).toContainText("P01 → D02");
      await expect(page.locator(".wb3-wire")).toHaveCount(4);
      expect(await counters(page)).toEqual(before);
      await page.locator(".wb3-reason button").click();
      await expect(page.getByRole("dialog")).toContainText("当前基线");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("wb3-strip")).toBeVisible();
    }
    await page.getByRole("button", { name: "退出单请求追踪" }).click();
    await expect(page.getByTestId("wb2-performance")).toBeVisible();
    const play = page.getByTestId("wb2-play");
    await play.click();
    const begin = Number(await runtime.getAttribute("data-clock"));
    expect(
      await page
        .locator(".wb2-progress i b")
        .first()
        .evaluate((el) => getComputedStyle(el).transitionDuration),
    ).toContain("0.135s");
    await expect
      .poll(async () => Number(await runtime.getAttribute("data-clock")))
      .toBeGreaterThan(begin + 180);
    await play.click();
    await expect(runtime).toHaveAttribute("data-playing", "false");
    expect(errors).toEqual([]);
  });
