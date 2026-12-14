import { expect, type Page, test } from "@playwright/test";
import { assertNoHorizontalOverflow, attachErrorCollector } from "./helpers/e2e-assertions";

const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const ds = "/#/tools?view=model&id=deepseek-v4-1-flash&layer=14";

async function inspectLabels(page: Page) {
  await expect
    .poll(() =>
      page.locator(".mx-3d").evaluate((el) => {
        const root = el.getBoundingClientRect();
        const boxes = [...el.querySelectorAll(".mx-reset,.mx-caption")].map((b) => ({
          name: b.getAttribute("aria-label") ?? b.textContent,
          box: b.getBoundingClientRect(),
          inner: [...b.children].map((c) => c.getBoundingClientRect()),
        }));
        if (!boxes.length) return ["loading"];
        const issues: string[] = [];
        for (const [i, { name, box: b, inner }] of boxes.entries()) {
          if (
            [b, ...inner].some(
              (a) =>
                a.left < root.left - 1 ||
                a.right > root.right + 1 ||
                a.top < root.top - 1 ||
                a.bottom > root.bottom + 1,
            )
          )
            issues.push(String(name));
          for (const { name: other, box: a } of boxes.slice(0, i)) {
            if (
              Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
            )
              issues.push(name + " / " + other);
          }
        }
        return issues;
      }),
    )
    .toEqual([]);
}

test("四路残差穿过同一层图，重排和切视图保留选中算子", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(ds);
  await button(page, "二维架构").click();
  const map = page.locator(".mx-map");
  await expect(map).toHaveAttribute("data-stacked", "false");
  const residual = map.getByRole("button", { name: "mHC 残差混合" });
  await residual.click();
  await expect(page.locator(".mx-detail")).toContainText("T × 4 × 5120");
  await expect(page.locator(".mx-count")).toContainText("81,920 个元素");
  await page.getByLabel("演算 token 数").fill("9");
  await expect(page.locator(".mx-count")).toContainText("184,320 个元素");
  await page.mouse.move(4, 4);
  await expect(map.locator('.mx-join[data-state="input"]')).toHaveCount(2);
  await expect(map.locator('.mx-join[data-state="output"]')).toHaveCount(2);
  await page.setViewportSize({ width: 359, height: 844 });
  await expect(map).toHaveAttribute("data-stacked", "true");
  await expect(residual).toHaveAttribute("aria-pressed", "true");
  await assertNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 1280, height: 768 });
  await button(page, "单层结构").click();
  await expect(page.locator(".mx-caption[aria-pressed=true]")).toHaveAttribute("aria-label", "mHC 残差混合");
  await expect(page.locator(".mx-count")).toContainText("184,320 个元素");
  await inspectLabels(page);
  await button(page, "计算演示").click();
  await expect(page.locator(".mx-active-op")).toContainText("mHC 残差混合");
  await button(page, "下一步").click();
  await expect(page.locator(".mx-count")).toContainText("46,080 个元素");
  await button(page, "下一层").click();
  await expect(page.getByLabel("计算步骤")).toHaveValue("0");
  await expect(page.getByLabel("层号")).toHaveValue("15");
  expect(errors).toEqual([]);
});

test("三维标注在窄屏、旋转和复位后仍与层、算子一一对应", async ({ page }) => {
  test.setTimeout(95000);
  await page.setViewportSize({ width: 359, height: 844 });
  const errors = attachErrorCollector(page);
  await page.goto(ds);
  const canvas = page.locator(".mx-3d canvas");
  const rotate = async () => {
    await page.locator(".mx-caption").first().waitFor();
    await canvas.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.45);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.72, box.y + box.height * 0.66, { steps: 7 });
    await page.mouse.up();
    await inspectLabels(page);
    await button(page, "复位模型视角").click();
    await inspectLabels(page);
  };
  await rotate();
  await button(page, "计算演示").click();
  await rotate();
  await expect(page.locator('.mx-caption[data-key="op"]')).toHaveCount(17);
  for (const width of [320, 428, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: width >= 1024 ? 768 : 856 });
    await expect(page.locator(".mx-caption").first()).toBeVisible();
    await inspectLabels(page);
    await assertNoHorizontalOverflow(page);
  }
  expect(errors).toEqual([]);
});

test("同一播放位置驱动输入、执行和写出，回退时撤销后续结果", async ({ page }) => {
  test.setTimeout(100000);
  const errors = attachErrorCollector(page);
  page.on("console", (msg) => {
    if (
      msg.type() === "warning" &&
      /GL_INVALID|buffer is not big enough|THREE.WebGLRenderer:.*error/i.test(msg.text())
    )
      errors.push(msg.text());
  });
  await page.goto("/#/tools?view=model");
  await button(page, "计算演示").click();
  const time = page.getByLabel("计算步骤");
  const played = page.locator(".mx-play");
  const active = page.locator('.mx-caption[data-state="selected"]');
  await expect(active).toHaveAttribute("aria-label", "Embedding");
  const jump = async (n: number) =>
    time.evaluate((el: HTMLInputElement, value) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(el, String(value));
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, n);
  await jump(5.49);
  await expect(played).toHaveAttribute("data-phase", "read");
  await expect(active).toHaveAttribute("aria-label", "GDN 递推");
  await expect(page.locator('.mx-wire.route[data-state="in"]')).toHaveCount(2);
  await expect(page.locator('.mx-caption[data-state="input"]')).toHaveCount(2);
  await time.press("ArrowRight");
  await expect(played).toHaveAttribute("data-phase", "process");
  await jump(5.8);
  await expect(played).toHaveAttribute("data-phase", "write");
  await expect(played).not.toContainText("已写出");
  await jump(5.96);
  await expect(played).toContainText("已写出");
  await jump(12.23);
  await expect(page.locator('.mx-wire.route[data-state="in"]')).toHaveCount(3);
  await page.locator(".mx-sources").getByRole("button", { name: "Top 10 路由" }).click();
  await expect(time).toHaveValue("9");
  await time.press("End");
  await expect(played).toContainText("本层完成");
  await expect(page.locator('.mx-wire.route[data-state="next"]')).toHaveCount(0);
  await page.getByLabel("播放速度").selectOption("2");
  await button(page, "重播").click();
  await expect.poll(async () => Number(await time.inputValue())).toBeLessThan(2);
  await button(page, "暂停").click();
  await time.press("Home");
  await expect(page.locator('.mx-caption[data-state="done"]')).toHaveCount(0);
  await expect(active).toHaveAttribute("aria-label", "Embedding");
  expect(errors).toEqual([]);
});

test("无 WebGL 时仍能定位层、查看算子并切到同一张二维图", async ({ page }) => {
  await page.addInitScript(() => {
    const proto = HTMLCanvasElement.prototype;
    proto.getContext = new Proxy(proto.getContext, {
      apply(target, owner, args) {
        if (String(args[0]).includes("webgl")) return null;
        return Reflect.apply(target, owner, args);
      },
    });
  });
  await page.goto("/#/tools?view=model&id=qwen3-8b");
  const flat = page.locator(".mx-flat");
  await flat.getByRole("button", { name: "L3", exact: true }).click();
  await button(page, "单层结构").click();
  await flat.getByRole("button", { name: "Key · Value" }).click();
  await expect(page.locator(".mx-detail")).toContainText("2 × T × 8 × 128");
  await button(page, "二维架构").click();
  await expect(page.locator(".mx-op[aria-pressed=true]")).toHaveAttribute("aria-label", "Key · Value");
  await expect(page.getByLabel("层号")).toHaveValue("3");
});

test("从混合层的真实子图进入同一算子，再定位专家所在的昇腾卡", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools?view=model");
  const banks = page.locator('.mx-caption[data-key="bank"] b');
  await expect(banks).toHaveText(["QKV", "门控", "卷积", "递推", "输出"]);
  await button(page, "展开 Q · K · V").click();
  await expect(page.locator(".mx-segments")).toContainText("V8192");
  await button(page, "整个模型").click();
  await button(page, "跳转到 GQA 层 L3").click();
  await expect(page.getByLabel("层号")).toHaveValue("3");
  await expect(banks).toHaveText(["Q", "K/V", "缓存", "聚合", "门控", "输出"]);
  await button(page, "展开 KV Cache").click();
  const selected = page.locator(".mx-caption[aria-pressed=true]");
  await expect(selected).toHaveAttribute("aria-label", "KV Cache");
  await expect(selected).toHaveAttribute("data-ordinal", "05");
  await button(page, "二维架构").click();
  await expect(page.locator(".mx-op[aria-pressed=true]")).toHaveAttribute("data-ordinal", "05");
  await button(page, "计算演示").click();
  await expect(page.locator(".mx-play")).toHaveAttribute("data-step", "4");
  await expect(page.locator(".mx-active-op")).toContainText("KV Cache");
  await button(page, "整个模型").click();
  await page.getByLabel("专家编号").fill("211");
  const owner = page.locator('.mx-caption[data-key="owner"]');
  await expect(owner).toContainText("E211");
  await expect(owner).toContainText("Rank 3");
  await expect(page.locator(".mx-matrix-weights")).toContainText("Gate / Up");
  await button(page, "定位到硬件").click();
  await expect(page.locator(".st-ranks")).toContainText(/R3.*卡 1.*Die 1/);
  expect(errors).toEqual([]);
});

test("进度条快速跳转时当前算子和标签同帧进入视口", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1280, height: 690 });
  await page.goto(ds);
  await button(page, "计算演示").click();
  await page.locator(".mx-caption[data-state=selected]").waitFor();
  const audit = await page.locator(".mx-play").evaluate(async (bar) => {
    const field = document.querySelector<HTMLElement>(".mx-field")!;
    const slider = bar.querySelector<HTMLInputElement>(".mx-timeline input")!;
    const records: number[] = [];
    const clipped: number[] = [];
    const observer = new MutationObserver(() => {
      const selected = field.querySelector<HTMLElement>(".mx-caption[data-state=selected]")!;
      const step = Number(bar.dataset.step);
      records.push(step);
      const label = selected.getBoundingClientRect();
      const frame = field.getBoundingClientRect();
      if (
        Number(selected.dataset.id) !== step ||
        label.top < frame.top - 1 ||
        label.bottom > frame.bottom + 1
      )
        clipped.push(step);
    });
    observer.observe(bar, { attributeFilter: ["data-step"] });
    for (const pos of [10.25, 16.5, 11.9, 0.3]) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(slider, String(pos));
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
    }
    observer.disconnect();
    return { records, clipped };
  });
  expect(audit.records).toEqual([10, 16, 11, 0]);
  expect(audit.clipped).toEqual([]);
  expect(errors).toEqual([]);
});

test("右侧详情上下游跳转与计算演示播放头、三维选中态同帧锁步", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(ds);
  await button(page, "计算演示").click();
  const slider = page.getByLabel("计算步骤");
  await slider.evaluate((el: HTMLInputElement, val) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(el, String(val));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, 7.88);

  const detail = page.locator(".mx-detail");
  await expect(page.locator(".mx-play")).toHaveAttribute("data-step", "7");
  await detail.getByRole("button", { name: "跳转到下游算子 CSA2 · 写入 注意力", exact: true }).click();
  await expect(detail.locator("h2")).toContainText("CSA2 · 写入 注意力");
  await expect(page.locator(".mx-play")).toHaveAttribute("data-step", "8");
  await expect(page.locator(".mx-timeline")).toContainText("09 / 17");
  await expect(slider).toHaveValue("8");
  await expect(page.locator('.mx-3d .mx-caption[data-state="selected"]')).toHaveAttribute("data-id", "8");

  await detail.getByRole("button", { name: "跳转到上游算子 稀疏索引", exact: true }).click();
  await expect(detail.locator("h2")).toContainText("稀疏索引");
  await expect(page.locator(".mx-play")).toHaveAttribute("data-step", "7");
  await expect(page.locator(".mx-timeline")).toContainText("08 / 17");
  await expect(slider).toHaveValue("7");
  await expect(page.locator('.mx-3d .mx-caption[data-state="selected"]')).toHaveAttribute("data-id", "7");

  // Mid-playback jump: start playing, then click downstream chip and verify same-frame pause + lockstep ([P1-01])
  await page.locator(".mx-timeline .mx-toggle").click();
  await expect(page.locator(".mx-timeline .mx-toggle")).toContainText("暂停");
  await detail.getByRole("button", { name: "跳转到下游算子 CSA2 · 写入 注意力", exact: true }).click();
  await expect(page.locator(".mx-timeline .mx-toggle")).toContainText("播放");
  const sameFrameSync = await page.evaluate(() => ({
    playStep: document.querySelector<HTMLElement>(".mx-play")?.dataset.step,
    selectedCaptionId: document.querySelector<HTMLElement>('.mx-3d .mx-caption[data-state="selected"]')
      ?.dataset.id,
    sliderVal: document.querySelector<HTMLInputElement>(".mx-timeline input[type='range']")?.value,
  }));
  expect(sameFrameSync).toEqual({ playStep: "8", selectedCaptionId: "8", sliderVal: "8" });
  expect(errors).toEqual([]);
});

test("窄屏移动端底部播放坞不遮挡当前算子，且顶层数据包胶囊清晰可辨", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.addInitScript(() => {
    const w = window as unknown as { __touchPtrIds?: number[]; __recordTouchPtrs?: boolean };
    w.__touchPtrIds = [];
    w.__recordTouchPtrs = false;
    window.addEventListener(
      "pointerdown",
      (ev) => {
        if (w.__recordTouchPtrs) w.__touchPtrIds!.push(ev.pointerId);
      },
      true,
    );
  });
  await page.setViewportSize({ width: 359, height: 844 });
  await page.goto(ds);
  await button(page, "计算演示").click();
  await page.locator('.mx-3d .mx-caption[data-state="selected"]').waitFor();

  const layerOrderOk = await page.locator("svg.mx-wires").evaluate((svgEl) => {
    const children = [...svgEl.children].map((c) => c.getAttribute("class"));
    return children.indexOf("mx-packets") > children.indexOf("mx-wire-paths");
  });
  expect(layerOrderOk).toBe(true);

  const slider = page.getByLabel("计算步骤");
  const seekTo = async (pos: number) => {
    await slider.evaluate((el: HTMLInputElement, val) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(el, String(val));
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, pos);
  };

  for (const pos of [7.25, 7.88, 8.25, 10.5, 16.25]) {
    await seekTo(pos);
    const expectedStep = Math.floor(pos);
    const selected = page.locator('.mx-3d .mx-caption[data-state="selected"]');
    await expect(selected).toHaveAttribute("data-id", String(expectedStep));

    const clearance = await page.evaluate(() => {
      const sel = document.querySelector<HTMLElement>('.mx-3d .mx-caption[data-state="selected"]')!;
      const dock = document.querySelector<HTMLElement>(".mx-walk .mx-play")!;
      const main = document.querySelector<HTMLElement>("main.mc.st");
      const sr = sel.getBoundingClientRect();
      const dr = dock.getBoundingClientRect();
      const topLimit = main ? main.getBoundingClientRect().top : 0;
      return { srTop: sr.top, srBottom: sr.bottom, dockTop: dr.top, topLimit };
    });
    expect(clearance.srTop).toBeGreaterThanOrEqual(clearance.topLimit);
    expect(clearance.srBottom).toBeLessThanOrEqual(clearance.dockTop - 4);

    if (pos === 7.25 || pos === 7.88) {
      const packets = await page.locator("svg.mx-wires g.mx-packets .mx-packet").evaluateAll((els) =>
        els
          .filter((g) => g.getAttribute("display") !== "none")
          .map((g) => {
            const pill = g.querySelector(".mx-packet-pill")!;
            const box = g.getBoundingClientRect();
            return {
              pillH: Number(pill.getAttribute("height") || 0),
              shortAxis: Math.min(box.width, box.height),
            };
          }),
      );
      expect(packets.length).toBeGreaterThan(0);
      for (const pkt of packets) {
        expect(pkt.pillH).toBeGreaterThanOrEqual(5.5);
        expect(pkt.shortAxis).toBeGreaterThanOrEqual(5);
      }
      // At step 08 (.88), immediate downstream receiver 09 must also sit completely above sticky dock
      if (pos === 7.88) {
        const rec09 = await page.evaluate(() => {
          const c9 = document.querySelector<HTMLElement>('.mx-3d .mx-caption[data-id="8"]')!;
          const dock = document.querySelector<HTMLElement>(".mx-walk .mx-play")!;
          return dock.getBoundingClientRect().top - c9.getBoundingClientRect().bottom;
        });
        expect(rec09).toBeGreaterThanOrEqual(4);
      }
    }
    if (pos === 16.25) {
      // [P3-B] Done captions with " ✓" tick must never clip off the left/right edges of .mx-3d
      const leftMarginOk = await page.evaluate(() => {
        const hostRect = document.querySelector<HTMLElement>(".mx-3d")!.getBoundingClientRect();
        return [...document.querySelectorAll<HTMLElement>('.mx-3d .mx-caption[data-state="done"]')].every(
          (el) => {
            const r = el.getBoundingClientRect();
            return r.left >= hostRect.left + 2 && r.right <= hostRect.right - 2;
          },
        );
      });
      expect(leftMarginOk).toBe(true);
    }
  }

  // [P2-B], [P1-B], [P2-A], [P3-A] Continuous resize sweep: 1280 -> 840 (+WikiPanel open/close) -> 428 -> 320
  await page.setViewportSize({ width: 1280, height: 768 });
  await seekTo(7.88);
  const desktop1280ReceiverOk = await page.evaluate(() => {
    const field = document.querySelector<HTMLElement>(".mx-field")!;
    const c8 = document.querySelector<HTMLElement>('.mx-3d .mx-caption[data-id="7"]')!;
    const c9 = document.querySelector<HTMLElement>('.mx-3d .mx-caption[data-id="8"]')!;
    const fr = field.getBoundingClientRect();
    return c8.getBoundingClientRect().top >= fr.top && c9.getBoundingClientRect().bottom <= fr.bottom + 1;
  });
  expect(desktop1280ReceiverOk).toBe(true);

  await page.setViewportSize({ width: 840, height: 768 });
  await page
    .getByRole("button", { name: /源码与问答/ })
    .first()
    .click();

  // [P2-E] Full 7-viewport × 7-scenario live split matrix (761..1440px: expand, shrink, extremeExpand, extremeShrink, multiPointerNoise + Escape mid-drag, pointerCancel, keyboardBidirectional)
  const resizeHandle = page.getByRole("separator", { name: "调整问答与正文宽度" });
  const settleFrames = () =>
    page.evaluate(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
  const readWikiSplitMetrics = () =>
    page.evaluate(() => {
      const shell = document.querySelector<HTMLElement>(".knowledge-reader")!;
      const panelEl = document.querySelector<HTMLElement>(".wiki-panel")!;
      const mc = document.querySelector<HTMLElement>("main.mc.st")!.getBoundingClientRect();
      const panel = panelEl.getBoundingClientRect();
      const dock = document.querySelector<HTMLElement>(".mx-walk .mx-play")!.getBoundingClientRect();
      const c8 = document
        .querySelector<HTMLElement>('.mx-3d .mx-caption[data-id="7"]')!
        .getBoundingClientRect();
      const c9 = document
        .querySelector<HTMLElement>('.mx-3d .mx-caption[data-id="8"]')!
        .getBoundingClientRect();
      return {
        workbenchWidth: Number(mc.width.toFixed(1)),
        wikiPanelWidth: Number(panel.width.toFixed(1)),
        overlapPx: Number(Math.max(0, mc.right - panel.left).toFixed(2)),
        seamDeltaPx: Number(Math.abs(mc.right - panel.left).toFixed(2)),
        active08Unobstructed: c8.right <= panel.left + 1 && c8.bottom <= dock.top + 1,
        receiver09Unobstructed: c9.right <= panel.left + 1 && c9.bottom <= dock.top + 1,
        dockUnobstructed: dock.right <= panel.left + 1,
        panelInlineWidth: panelEl.style.width,
        dragVar: shell.style.getPropertyValue("--st-wiki-panel-drag-w"),
      };
    });
  const expectSplitInvariants = (m: Awaited<ReturnType<typeof readWikiSplitMetrics>>, minPanelW: number) => {
    expect(m.seamDeltaPx).toBeLessThanOrEqual(1);
    expect(m.overlapPx).toBeLessThanOrEqual(1);
    expect(m.workbenchWidth).toBeGreaterThanOrEqual(372);
    expect(m.wikiPanelWidth).toBeGreaterThanOrEqual(minPanelW - 1);
    expect(m.active08Unobstructed).toBe(true);
    expect(m.receiver09Unobstructed).toBe(true);
    expect(m.dockUnobstructed).toBe(true);
  };
  const dragPanelTo = async (targetPanelW: number) => {
    const curW = await page.locator(".wiki-panel").evaluate((el) => el.getBoundingClientRect().width);
    const box = (await resizeHandle.boundingBox())!;
    const sx = box.x + box.width * 0.5;
    const sy = box.y + box.height * 0.5;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx - (targetPanelW - curW), sy, { steps: 4 });
    await settleFrames();
    const held = await readWikiSplitMetrics();
    await page.mouse.up();
    await settleFrames();
    const up = await readWikiSplitMetrics();
    return { held, up };
  };
  const touchCdp = await page.context().newCDPSession(page);

  for (const vpW of [761, 840, 960, 1179, 1180, 1280, 1440]) {
    const minPanelW = vpW <= 1179 ? 320 : 340;
    const maxPanelW = vpW <= 1179 ? Math.min(640, vpW - 372) : Math.min(640, Math.max(340, vpW - 784));
    await page.setViewportSize({ width: vpW, height: 768 });
    await resizeHandle.dblclick();
    await seekTo(7.88);
    await settleFrames();

    const initial = await readWikiSplitMetrics();
    expectSplitInvariants(initial, minPanelW);

    // 1 & 2. Normal expand (leftward) and normal shrink (rightward)
    if (initial.wikiPanelWidth >= maxPanelW - 8) {
      const shrinkTarget = Math.max(minPanelW, Math.round(initial.wikiPanelWidth) - 32);
      const shrink = await dragPanelTo(shrinkTarget);
      expectSplitInvariants(shrink.held, minPanelW);
      expectSplitInvariants(shrink.up, minPanelW);
      expect(Math.abs(shrink.held.wikiPanelWidth - shrink.up.wikiPanelWidth)).toBeLessThanOrEqual(1);
      expect(Math.abs(shrink.up.wikiPanelWidth - shrinkTarget)).toBeLessThanOrEqual(2);

      const expandTarget = Math.min(maxPanelW, Math.round(shrink.up.wikiPanelWidth) + 24);
      const expand = await dragPanelTo(expandTarget);
      expectSplitInvariants(expand.held, minPanelW);
      expectSplitInvariants(expand.up, minPanelW);
      expect(Math.abs(expand.held.wikiPanelWidth - expand.up.wikiPanelWidth)).toBeLessThanOrEqual(1);
    } else {
      const expandTarget = Math.min(maxPanelW, vpW === 840 ? 384 : Math.round(initial.wikiPanelWidth) + 31);
      const expand = await dragPanelTo(expandTarget);
      expectSplitInvariants(expand.held, minPanelW);
      expectSplitInvariants(expand.up, minPanelW);
      expect(Math.abs(expand.held.wikiPanelWidth - expand.up.wikiPanelWidth)).toBeLessThanOrEqual(1);
      expect(Math.abs(expand.up.wikiPanelWidth - expandTarget)).toBeLessThanOrEqual(2);

      const shrinkTarget = Math.max(minPanelW, Math.round(expand.up.wikiPanelWidth) - 24);
      const shrink = await dragPanelTo(shrinkTarget);
      expectSplitInvariants(shrink.held, minPanelW);
      expectSplitInvariants(shrink.up, minPanelW);
      expect(Math.abs(shrink.held.wikiPanelWidth - shrink.up.wikiPanelWidth)).toBeLessThanOrEqual(1);
    }

    // 3. Extreme expand far left past maxPanelW
    const exExpand = await dragPanelTo(maxPanelW + 320);
    expectSplitInvariants(exExpand.held, minPanelW);
    expectSplitInvariants(exExpand.up, minPanelW);
    expect(Math.abs(exExpand.held.wikiPanelWidth - maxPanelW)).toBeLessThanOrEqual(1);
    expect(Math.abs(exExpand.held.wikiPanelWidth - exExpand.up.wikiPanelWidth)).toBeLessThanOrEqual(1);

    // 4. Extreme shrink far right (+260px past minPanelW): 0px jump between held and mouseup
    const exShrink = await dragPanelTo(minPanelW - 260);
    expectSplitInvariants(exShrink.held, minPanelW);
    expectSplitInvariants(exShrink.up, minPanelW);
    expect(Math.abs(exShrink.held.wikiPanelWidth - minPanelW)).toBeLessThanOrEqual(1);
    expect(Math.abs(exShrink.held.wikiPanelWidth - exShrink.up.wikiPanelWidth)).toBeLessThanOrEqual(1);

    // 5. Bidirectional keyboard: ArrowLeft from minPanelW (+16px), then repeated ArrowRight clamps strictly at minPanelW
    await resizeHandle.focus();
    await page.keyboard.press("ArrowLeft");
    await settleFrames();
    const afterKeyLeft = await readWikiSplitMetrics();
    expectSplitInvariants(afterKeyLeft, minPanelW);
    expect(Math.abs(afterKeyLeft.wikiPanelWidth - Math.min(maxPanelW, minPanelW + 16))).toBeLessThanOrEqual(
      1,
    );
    for (let k = 0; k < 3; k++) {
      await page.keyboard.press("ArrowRight");
    }
    await settleFrames();
    const afterKeyMin = await readWikiSplitMetrics();
    expectSplitInvariants(afterKeyMin, minPanelW);
    expect(Math.abs(afterKeyMin.wikiPanelWidth - minPanelW)).toBeLessThanOrEqual(1);

    // 6. Multi-pointer noise (pointerId=99) + Escape mid-drag while primary pointer remains held (+32px from minPanelW)
    const escTarget = Math.min(maxPanelW, minPanelW + 32);
    const eBox = (await resizeHandle.boundingBox())!;
    const esx = eBox.x + eBox.width * 0.5;
    const esy = eBox.y + eBox.height * 0.5;
    await page.mouse.move(esx, esy);
    await page.mouse.down();
    await page.mouse.move(esx - (escTarget - minPanelW), esy, { steps: 4 });
    await settleFrames();
    await page.evaluate(() => {
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 99 }));
      window.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 99 }));
    });
    await settleFrames();
    const afterForeignPointer = await readWikiSplitMetrics();
    expectSplitInvariants(afterForeignPointer, minPanelW);
    expect(Math.abs(afterForeignPointer.wikiPanelWidth - escTarget)).toBeLessThanOrEqual(2);

    await page.keyboard.press("Escape");
    await settleFrames();
    const escapeHeld = await readWikiSplitMetrics();
    expectSplitInvariants(escapeHeld, minPanelW);

    await page.mouse.up();
    await settleFrames();
    const escapeAfterUp = await readWikiSplitMetrics();
    expectSplitInvariants(escapeAfterUp, minPanelW);
    expect(Math.abs(escapeHeld.wikiPanelWidth - escapeAfterUp.wikiPanelWidth)).toBeLessThanOrEqual(1);

    // 7. Active pointercancel on real held pointer cleanly restores lockstep without stale drag variable
    const pcBox = (await resizeHandle.boundingBox())!;
    const pcsx = pcBox.x + pcBox.width * 0.5;
    const pcsy = pcBox.y + pcBox.height * 0.5;
    await page.evaluate(() => {
      const h = document.querySelector<HTMLElement>(".wiki-panel .reader-resize-handle")!;
      h.addEventListener(
        "pointerdown",
        (ev) => {
          (window as unknown as { __lastResizePtrId?: number }).__lastResizePtrId = ev.pointerId;
        },
        { once: true, capture: true },
      );
    });
    await page.mouse.move(pcsx, pcsy);
    await page.mouse.down();
    await page.mouse.move(pcsx + 18, pcsy, { steps: 3 });
    await settleFrames();
    const duringCancelDrag = await readWikiSplitMetrics();
    expectSplitInvariants(duringCancelDrag, minPanelW);
    await page.evaluate(() => {
      const h = document.querySelector<HTMLElement>(".wiki-panel .reader-resize-handle")!;
      const pid = (window as unknown as { __lastResizePtrId?: number }).__lastResizePtrId ?? 1;
      h.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: pid }));
    });
    await settleFrames();
    const afterPointerCancel = await readWikiSplitMetrics();
    expectSplitInvariants(afterPointerCancel, minPanelW);
    expect(Math.abs(duringCancelDrag.wikiPanelWidth - afterPointerCancel.wikiPanelWidth)).toBeLessThanOrEqual(
      1,
    );
    await page.mouse.up();
    await settleFrames();

    // 8. Real Chromium CDP Input.dispatchTouchEvent 2-finger same-handle ownership (2nd-finger lift, 2nd-finger cancel, continued 1st-finger drag, & clean post-drag state)
    await dragPanelTo(minPanelW - 160);
    await touchCdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });

    // Pass A: Finger 1 drags +32px & holds -> Finger 2 presses same shifted handle & lifts -> Finger 1 continues to +48px & lifts
    const tBox1 = (await resizeHandle.boundingBox())!;
    const f1StartX = Math.round(tBox1.x + tBox1.width * 0.5);
    const f1Y = Math.round(tBox1.y + Math.min(180, tBox1.height * 0.35));
    const tp = (x: number, y: number, id: number) => ({ x, y, id, radiusX: 2, radiusY: 2, force: 1 });
    await touchCdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [tp(f1StartX, f1Y, 1)],
    });
    await touchCdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [tp(f1StartX - 32, f1Y, 1)],
    });
    await settleFrames();
    const f1Held32 = await readWikiSplitMetrics();
    expectSplitInvariants(f1Held32, minPanelW);
    expect(Math.abs(f1Held32.wikiPanelWidth - (minPanelW + 32))).toBeLessThanOrEqual(2);
    expect(f1Held32.panelInlineWidth).not.toBe("");
    expect(f1Held32.dragVar).toBe(f1Held32.panelInlineWidth);

    const tBox2 = (await resizeHandle.boundingBox())!;
    const f2X = Math.round(tBox2.x + tBox2.width * 0.5);
    const f2Y = f1Y + 36;
    const f2HitsAssistantHandle = await page.evaluate(
      ([x, y]) =>
        Boolean(document.elementFromPoint(x!, y!)?.closest(".wiki-panel .reader-resize-handle.is-assistant")),
      [f2X, f2Y],
    );
    expect(f2HitsAssistantHandle).toBe(true);

    await touchCdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [tp(f2X, f2Y, 2)],
    });
    await settleFrames();
    const bothFingersHeld = await readWikiSplitMetrics();
    expectSplitInvariants(bothFingersHeld, minPanelW);
    expect(bothFingersHeld.dragVar).toBe(bothFingersHeld.panelInlineWidth);

    await touchCdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [tp(f2X, f2Y, 2)],
    });
    await settleFrames();
    const afterF2Lift = await readWikiSplitMetrics();
    expectSplitInvariants(afterF2Lift, minPanelW);
    expect(Math.abs(afterF2Lift.wikiPanelWidth - (minPanelW + 32))).toBeLessThanOrEqual(2);
    expect(afterF2Lift.panelInlineWidth).not.toBe("");
    expect(afterF2Lift.dragVar).toBe(afterF2Lift.panelInlineWidth);

    await touchCdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [tp(f1StartX - 48, f1Y, 1)],
    });
    await settleFrames();
    const f1Continued48 = await readWikiSplitMetrics();
    expectSplitInvariants(f1Continued48, minPanelW);
    expect(Math.abs(f1Continued48.wikiPanelWidth - (minPanelW + 48))).toBeLessThanOrEqual(2);
    expect(f1Continued48.dragVar).toBe(f1Continued48.panelInlineWidth);

    await touchCdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [tp(f1StartX - 48, f1Y, 1)],
    });
    await settleFrames();
    const afterF1Lift = await readWikiSplitMetrics();
    expectSplitInvariants(afterF1Lift, minPanelW);
    expect(Math.abs(afterF1Lift.wikiPanelWidth - f1Continued48.wikiPanelWidth)).toBeLessThanOrEqual(1);
    expect(afterF1Lift.panelInlineWidth).toBe("");
    expect(afterF1Lift.dragVar).toBe("");

    // Pass B: Finger 1 drags +28px -> Finger 2 presses same handle & cancels -> Finger 1 continues to +42px -> system touchCancel -> fresh normal drag
    await touchCdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await dragPanelTo(minPanelW - 160);
    await touchCdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    const cBox1 = (await resizeHandle.boundingBox())!;
    const c1StartX = Math.round(cBox1.x + cBox1.width * 0.5);
    await page.evaluate(() => {
      const w = window as unknown as { __touchPtrIds?: number[]; __recordTouchPtrs?: boolean };
      w.__touchPtrIds = [];
      w.__recordTouchPtrs = true;
    });
    await touchCdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [tp(c1StartX, f1Y, 1)],
    });
    await touchCdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [tp(c1StartX - 28, f1Y, 1)],
    });
    await settleFrames();
    const cBox2 = (await resizeHandle.boundingBox())!;
    const c2X = Math.round(cBox2.x + cBox2.width * 0.5);
    await touchCdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [tp(c2X, f1Y + 36, 2)],
    });
    await settleFrames();
    const capturedIds = await page.evaluate(() => {
      const w = window as unknown as { __touchPtrIds?: number[]; __recordTouchPtrs?: boolean };
      w.__recordTouchPtrs = false;
      const h = document.querySelector<HTMLElement>(".wiki-panel .reader-resize-handle.is-assistant")!;
      const ids = [...(w.__touchPtrIds ?? [])];
      if (ids.length >= 2) {
        h.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: ids[1] }));
      }
      return ids;
    });
    expect(capturedIds.length).toBeGreaterThanOrEqual(2);
    expect(capturedIds[1]).not.toBe(capturedIds[0]);
    await settleFrames();
    const afterF2Cancel = await readWikiSplitMetrics();
    expectSplitInvariants(afterF2Cancel, minPanelW);
    expect(afterF2Cancel.panelInlineWidth).not.toBe("");
    expect(afterF2Cancel.dragVar).toBe(afterF2Cancel.panelInlineWidth);

    await touchCdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [tp(c1StartX - 42, f1Y, 1)],
    });
    await settleFrames();
    const afterF2CancelMove = await readWikiSplitMetrics();
    expectSplitInvariants(afterF2CancelMove, minPanelW);
    expect(Math.abs(afterF2CancelMove.wikiPanelWidth - (minPanelW + 42))).toBeLessThanOrEqual(2);

    await touchCdp.send("Input.dispatchTouchEvent", {
      type: "touchCancel",
      touchPoints: [],
    });
    await settleFrames();
    const afterSystemTouchCancel = await readWikiSplitMetrics();
    expectSplitInvariants(afterSystemTouchCancel, minPanelW);
    expect(afterSystemTouchCancel.panelInlineWidth).toBe("");
    expect(afterSystemTouchCancel.dragVar).toBe("");

    await touchCdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    const freshAfterTouch = await dragPanelTo(minPanelW + 24);
    expectSplitInvariants(freshAfterTouch.held, minPanelW);
    expectSplitInvariants(freshAfterTouch.up, minPanelW);
    expect(Math.abs(freshAfterTouch.up.wikiPanelWidth - (minPanelW + 24))).toBeLessThanOrEqual(2);
    expect(
      Math.abs(freshAfterTouch.held.wikiPanelWidth - freshAfterTouch.up.wikiPanelWidth),
    ).toBeLessThanOrEqual(1);
    expect(freshAfterTouch.up.panelInlineWidth).toBe("");
    expect(freshAfterTouch.up.dragVar).toBe("");
  }
  await touchCdp.detach();
  await resizeHandle.dblclick();

  await page
    .getByRole("button", { name: /关闭|收起/ })
    .first()
    .click();

  await page.setViewportSize({ width: 428, height: 856 });
  await seekTo(7.88);
  const png428 = (await page.screenshot()).toString("base64");
  const topPrismsPresent = await page.evaluate(async (b64) => {
    const host = document.querySelector<HTMLElement>(".mx-3d")!.getBoundingClientRect();
    const svgRect = document.querySelector<SVGSVGElement>(".mx-3d svg.mx-wires")!.getBoundingClientRect();
    const w01 = document.querySelector<SVGPathElement>('.mx-wire.route[data-from="0"][data-to="1"]')!;
    const w1617 = document.querySelector<SVGPathElement>('.mx-wire.route[data-from="15"][data-to="16"]')!;
    const leftX = svgRect.left + w01.getPointAtLength(0).x;
    const rightX = svgRect.left + w1617.getPointAtLength(w1617.getTotalLength()).x;
    const y01 = (() => {
      const r = document
        .querySelector<HTMLElement>('.mx-3d .mx-caption[data-id="0"]')!
        .getBoundingClientRect();
      return (r.top + r.bottom) * 0.5;
    })();
    const y02 = (() => {
      const r = document
        .querySelector<HTMLElement>('.mx-3d .mx-caption[data-id="1"]')!
        .getBoundingClientRect();
      return (r.top + r.bottom) * 0.5;
    })();
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const dpr = img.width / window.innerWidth;
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const cx = c.getContext("2d")!;
    cx.drawImage(img, 0, 0);
    const bg = cx.getImageData(Math.round(10 * dpr), Math.round((host.top + 8) * dpr), 1, 1).data;
    const hasPrismPixels = (x: number, y: number) => {
      let maxDiff = 0;
      for (let dy = -6; dy <= 6; dy += 2) {
        for (let dx = -15; dx <= 15; dx += 3) {
          if (Math.abs(dx) <= 2) continue;
          const d = cx.getImageData(Math.round((x + dx) * dpr), Math.round((y + dy) * dpr), 1, 1).data;
          const diff = Math.abs(d[0]! - bg[0]!) + Math.abs(d[1]! - bg[1]!) + Math.abs(d[2]! - bg[2]!);
          if (diff > maxDiff) maxDiff = diff;
        }
      }
      return maxDiff > 40;
    };
    return {
      op01: hasPrismPixels(leftX, y01),
      op02: hasPrismPixels(leftX, y02),
      op17: hasPrismPixels(rightX, y01),
    };
  }, png428);
  expect(topPrismsPresent).toEqual({ op01: true, op02: true, op17: true });

  await page.setViewportSize({ width: 320, height: 856 });
  await seekTo(7.88);
  const chip320Ok = await page
    .locator(".mx-play .mx-consumer-chip")
    .first()
    .evaluate((el) => ({
      clipped: el.scrollWidth > el.clientWidth + 1,
      rightInViewport: el.getBoundingClientRect().right <= window.innerWidth - 2,
    }));
  expect(chip320Ok).toEqual({ clipped: false, rightInViewport: true });
  expect(errors).toEqual([]);
});

test("320px 窄屏二维架构完整保留工程数量且滚到底部末节点无裁切", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 320, height: 856 });
  await page.goto("/#/tools?view=model&layer=1");
  await button(page, "二维架构").click();
  const sharedOp = page.locator('.mx-op[aria-label*="共享专家"]');
  await sharedOp.waitFor();
  await assertNoHorizontalOverflow(page);

  await expect(sharedOp).toContainText("×");
  await expect(sharedOp).toContainText("1");
  const notTruncated = await sharedOp.locator(".mx-op-name").evaluate((el) => ({
    text: el.textContent ?? "",
    clipped: el.scrollWidth > el.clientWidth + 1,
  }));
  expect(notTruncated.text).not.toContain("…");
  expect(notTruncated.clipped).toBe(false);

  const lastOpVisible = await page.evaluate(() => {
    const scroller =
      document.querySelector<HTMLElement>("main.mc.st") ?? (document.scrollingElement as HTMLElement);
    const lastNode = document.querySelector<HTMLElement>('.mx-op[data-ordinal="14"]')!;
    lastNode.scrollIntoView({ block: "center", behavior: "instant" });
    const nr = lastNode.getBoundingClientRect();
    const sr =
      scroller === document.scrollingElement
        ? { top: 0, bottom: window.innerHeight }
        : scroller.getBoundingClientRect();
    return {
      label: lastNode.getAttribute("aria-label"),
      inView: nr.top >= sr.top && nr.bottom <= sr.bottom && nr.height >= 40,
    };
  });
  expect(lastOpVisible.label).toBe("层输出");
  expect(lastOpVisible.inView).toBe(true);
  expect(errors).toEqual([]);
});
