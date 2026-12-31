import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  actCenterpieceChapter,
  actDurationSec,
  acts,
  chapterStep,
  chapters,
  contrast,
  trialsAt,
} from "../src/content/town/course";
import { lessonNames, lessons } from "../src/content/town/lessons";
import { stationForChapter, stationForGameAlias } from "../src/content/town/npcCatalog";
import { shotSeconds } from "../src/sim/town/demonstration";
import { enclaveForAct } from "../src/sim/town/enclaves";
import { actOf } from "../src/sim/town/equipment";
import { SIGNPOSTS } from "../src/sim/town/signposts";
import { cos, height, parkLandings, point, projected, sin } from "../src/sim/town/world";
import { Camera } from "../src/viz2d/town/camera";
import { experts, instrument, mills } from "../src/viz2d/town/probe";

test.use({
  viewport: { width: 1440, height: 900 },
  reducedMotion: "reduce",
  channel: "chromium",
  launchOptions: { args: ["--enable-gpu", "--enable-unsafe-swiftshader"] },
});

const errors = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const log: string[] = [];
  errors.set(page, log);
  page.on("pageerror", (e) => log.push(e.message));
  page.on("console", (m) => {
    if (
      /THREE.WebGLProgram: Shader Error|WebGL: INVALID_|encountered two children with the same key|cannot update a component while rendering/i.test(
        m.text(),
      )
    )
      log.push(m.text());
  });
});
test.afterEach(({ page }) => {
  expect(errors.get(page)).toEqual([]);
});

const world = ".town-world canvas";
const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const slider = (page: Page, name = "动画播放进度") => page.getByRole("slider", { name, exact: true });
const status = (page: Page) => page.locator(".town-time");
const expectIdleSleep = (page: Page) => expect(status(page)).toHaveAttribute("data-hz", "0.0");

function enclaveCameraTarget(rect: { width: number; height: number }, act: number, bottomInset = 0) {
  const enclave = enclaveForAct(act as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8);
  const [x0, z0, x1, z1] = enclave.plazaBounds;
  const cam = new Camera();
  cam.resize(rect.width, rect.height);
  cam.frameEnclave({
    center: enclave.cameraFocusPoint,
    spanX: x1 - x0,
    spanZ: z1 - z0,
    bounds: enclave.plazaBounds,
    elevation: enclave.elevation,
  });
  if (bottomInset > 0) cam.setSafeInsets({ bottom: bottomInset });
  return cam.target;
}

async function open(page: Page, query = "", l3 = false) {
  if (l3) await page.addInitScript(() => sessionStorage.setItem("infra-lab-gpu-tier", "L3"));
  await page.goto(`/#/journey${query}`);
  await expect(page.locator(world)).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId("pixel-journey-host")).toHaveAttribute("data-ready", "true");
  if (l3) await expect(page.locator(world)).toHaveAttribute("data-backend", "canvas2d");
}

async function setRange(input: Locator, v: number) {
  await input.evaluate((el, n) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(el, String(n));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, v);
}

async function drag(page: Page, r: number, name = "动画播放进度") {
  const bar = slider(page, name),
    b = (await bar.boundingBox())!;
  const y = b.y + b.height / 2;
  await page.mouse.move(b.x + b.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * r, y, { steps: 6 });
  const held = await bar.inputValue();
  await page.waitForTimeout(140);
  expect(await bar.inputValue()).toBe(held);
  await page.mouse.up();
  return Number(held);
}

async function visibility(page: Page) {
  await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>(".town-world canvas")!;
    const gl = c.getContext("webgl2")!;
    const viewport = gl.viewport.bind(gl),
      scissor = gl.scissor.bind(gl);
    const data = { canvas: c, gl, rectangles: [] as string[], crops: [] as string[], allocations: 0 };
    const create = gl.createFramebuffer.bind(gl);
    gl.createFramebuffer = () => {
      data.allocations++;
      return create();
    };
    Object.assign(window, { townLenses: data });
    gl.viewport = (...rect) => {
      data.rectangles.push(rect.join(","));
      viewport(...rect);
    };
    gl.scissor = (...rect) => {
      data.crops.push(rect.join(","));
      scissor(...rect);
    };
  });
}

async function lenses(page: Page) {
  return page.evaluate(() => {
    const { gl, canvas, rectangles, crops, allocations } = (
      window as Window &
        typeof globalThis & {
          townLenses: {
            gl: WebGL2RenderingContext;
            canvas: HTMLCanvasElement;
            rectangles: string[];
            crops: string[];
            allocations: number;
          };
        }
    ).townLenses;
    return {
      same: canvas === document.querySelector(".town-world canvas") && gl === canvas.getContext("webgl2"),
      width: canvas.width,
      height: canvas.height,
      allocations,
      rectangles: [...new Set(rectangles)],
      crops: [...new Set(crops)],
    };
  });
}

async function filmFrame(page: Page) {
  return page.locator(".town-film canvas[data-ready]").evaluate(async (node: HTMLCanvasElement) => {
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    const sample = document.createElement("canvas");
    sample.width = 256;
    sample.height = 70;
    const c = sample.getContext("2d")!;
    c.drawImage(node, 0, 0, 256, 70);
    const px = c.getImageData(0, 0, 256, 70).data;
    let ink = 0,
      color = 0;
    for (let j = 3; j < px.length; j += 4) {
      if (px[j]! > 48) ink++;
      color = (Math.imul(31, color) + px[j]! + px[j - 1]! * 3 + px[j - 2]! * 5 + px[j - 3]! * 11) >>> 0;
    }
    return {
      ink,
      color,
      width: node.clientWidth,
      density: node.width / node.clientWidth,
      overflow: node.parentElement!.scrollWidth - node.parentElement!.clientWidth,
    };
  });
}

test("正式入口只加载 6 张核心 VP8L（零旧精灵与退役预加载），保留昼夜切换与空闲休眠", async ({ page }) => {
  const files = new Set<string>();
  page.on("request", (r) => files.add(new URL(r.url()).pathname));
  await open(page);
  await expect(page.locator(world)).toHaveCount(1);
  await expect(page.getByTestId("town-minimap")).toBeVisible();
  await expect(page.locator(".town-lens button")).toHaveCount(5);
  await expect(page.locator(".town-world")).toHaveAccessibleName(/WASD/);
  await expect(page.locator(".town")).toHaveAttribute("data-theme", "porcelain");
  const resources = [...files];
  expect(
    resources.some((url) =>
      /pixel-journey|workshop-(sprites|lessons)|technician\.png|\/(under-)?(porcelain|basalt)\.webp|storybook-(buildings|wonders)-v3\.webp|wayfinding-pavilion-v2\.webp/.test(
        url,
      ),
    ),
  ).toBe(false);
  for (const stem of ["companions", "foliage", "surfaces", "ground", "tech", "workshops"]) {
    expect(
      resources.some((url) => url.includes(`/${stem}`) && url.endsWith(".webp")),
      stem,
    ).toBe(true);
  }
  await expect(page.locator(".town-theme-pill")).toHaveCount(0);
  await expect(page.locator(".town-time-atlas")).toHaveCount(0);
  await page.getByTestId("theme-toggle").click();
  await expect(page.locator(".town")).toHaveAttribute("data-theme", "basalt");
  await page.getByTestId("theme-toggle").click();
  await expect(page.locator(".town")).toHaveAttribute("data-theme", "porcelain");
  await expect(page.locator(".town-time output")).toHaveCount(0);
  await expect(page.getByTestId("waypoint-indicator")).toHaveCount(0);
  await expect(page.locator(".town-signpost-bubble")).toHaveCount(0);
  await expect(page.locator(".town-start .town-guide-insight")).toBeVisible();
  const truncated = await page.locator(".town-start").evaluate((nav) => {
    const badge = nav.querySelector<HTMLElement>(".town-guide-badge")!;
    const insight = nav.querySelector<HTMLElement>(".town-guide-insight")!;
    return {
      badgeClipped: badge.scrollWidth > badge.clientWidth + 1,
      insightClipped: insight.scrollWidth > insight.clientWidth + 1,
      insightEllipsis: getComputedStyle(insight).textOverflow === "ellipsis",
    };
  });
  expect(truncated).toEqual({ badgeClipped: false, insightClipped: false, insightEllipsis: false });
  await expectIdleSleep(page);
});

test("首屏图集加载失败可以原址重试，不挂半成品画布", async ({ page }) => {
  let aborted = false;
  await page.route("**/*companions*.webp*", async (r) => {
    if (r.request().resourceType() !== "image") return r.continue();
    aborted = true;
    await r.abort("failed");
  });
  await page.goto("/#/journey?chapter=5");
  await expect(page.getByRole("alert").filter({ hasText: "画面未能载入" })).toBeVisible();
  expect(aborted).toBe(true);
  await expect(page.locator(world)).toHaveCount(0);
  await page.unroute("**/*companions*.webp*");
  await button(page, "重试").click();
  await expect(page.getByTestId("stage-transport-bar")).toBeVisible({ timeout: 30000 });
  await page.getByTestId("toggle-2d-film-btn").click();
  await expect(page.getByTestId("workshop-theater")).toBeVisible({ timeout: 30000 });
  await expect(page.locator(".town-film h2")).toHaveText(acts[1]!.steps[0]!.title);
  await expect(page.locator(world)).toHaveCount(1);
});

test("40 章顺读导览映射 8 幕主动画 + 32 站原地像素 RPG 互动，且 8 幕连续时间轴完整覆盖 31 步画卷", async ({
  page,
}) => {
  test.setTimeout(120000);
  await open(page, "?free=1", true);
  let count = 0;
  let centerpieceStops = 0;
  let npcStops = 0;
  for (const act of acts) {
    const centerpiece = actCenterpieceChapter(act.act);
    for (const stop of act.stops) {
      await button(page, "导览").click();
      await expect(page.locator(".town-act").first()).toBeVisible();
      const visit = page.locator(`[data-stop="${stop.num}"]`);
      if (!(await visit.count())) {
        await page
          .locator(".town-act")
          .nth(act.act - 1)
          .click();
      }
      await visit.click();
      if (stop.num === centerpiece) {
        await expect(page.getByTestId("stage-transport-bar")).toBeVisible();
        await expect(page.getByLabel("选择动画幕")).toHaveValue(String(act.act));
        expect(Number(await slider(page).inputValue())).toBeCloseTo(0, 3);
        await button(page, "收起动画").click();
        centerpieceStops++;
      } else {
        const npcHud = page.getByTestId("rpg-dialogue-hud");
        await expect(npcHud).toBeVisible();
        await expect(npcHud).toHaveAttribute("data-station", stationForChapter(stop.num).id);
        await button(page, "结束交谈").click();
        await expect(npcHud).toHaveCount(0);
        npcStops++;
      }
    }
    await open(page, `?act=${act.act}&film=1`, true);
    for (const [i, step] of act.steps.entries()) {
      await setRange(slider(page), (i + 0.35) * shotSeconds);
      await expect(page.locator(".town-film h2")).toHaveText(step.title);
      await expect(page.locator('.town-shots button[aria-current="step"]')).toHaveText(
        String(i + 1).padStart(2, "0"),
      );
      count++;
    }
    await button(page, "收起动画").click();
  }
  expect(centerpieceStops).toBe(8);
  expect(npcStops).toBe(32);
  expect(count).toBe(31);
  expect(chapters.length).toBe(40);
});

test("L3 实机工坊装置随单幕连续推演运动，原位回拨像素完全复原", async ({ page }) => {
  let currentAct = 0;
  const sample = async (chapter: number, u: number, ram = false) => {
    const act = actOf(chapter);
    await setRange(slider(page), u * actDurationSec(act));
    const rect = (await page.locator(world).boundingBox())!;
    const barHeight = (await page.getByTestId("stage-transport-bar").boundingBox())?.height ?? 0;
    const camTarget = enclaveCameraTarget(rect, act, barHeight);
    const target = instrument(chapter);
    return page.locator(world).evaluate(
      async (node: HTMLCanvasElement, { n, ram, target, camTarget, cssW }) => {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        const dpr = node.width / cssW;
        const zoom = camTarget.z * dpr;
        const scale = zoom * 50;
        const safeCx = node.width / 2 + (target.x - camTarget.x) * zoom;
        const safeCy = node.height / 2 + (target.y - camTarget.y) * zoom;
        const x = n === 15 ? -0.85 : n === 28 ? (ram ? -0.8 : 0.85) : 0;
        const crop = document.createElement("canvas");
        crop.width = Math.round(1.4 * scale);
        crop.height = Math.round(1.5 * scale);
        const ctx = crop.getContext("2d", { willReadFrequently: true })!;
        ctx.drawImage(node, -Math.floor(safeCx + (x - 0.7) * scale), -Math.floor(safeCy - 0.85 * scale));
        return crop.toDataURL();
      },
      { n: chapter, ram, target, camTarget, cssW: rect.width },
    );
  };
  for (const [n, progress] of [
    [2, 0.24],
    [3, 0.29],
    [5, 0.58],
    [6, 0.128],
    [11, 0.88],
    [12, 0.44],
    [15, 0.055],
    [27, 0.3],
    [28, 1 / 3],
    [30, 0.35],
    [35, 0.49],
  ] as const) {
    const act = actOf(n);
    if (act !== currentAct) {
      await open(page, `?act=${act}`, true);
      await expectIdleSleep(page);
      currentAct = act;
    }
    const before = await sample(n, 0);
    expect(await sample(n, progress), String(n)).not.toBe(before);
    if (n === 28) {
      expect(await sample(n, 0.43)).toBe(before);
      const raised = await sample(n, 0, true);
      expect(await sample(n, progress, true)).not.toBe(raised);
      expect(await sample(n, 0.43, true)).toBe(raised);
    }
    expect(await sample(n, 0), String(n)).toBe(before);
  }
});

test("一键播放本幕画卷，支持仅看 3D、播放暂停、拖动回拨、选幕连播与直链定位", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  await open(page);
  const filmScripts = () =>
    requests.filter((url) => /\/(?:sky-cinema|cinema)(?:-[\w.-]+)?\.(?:[jt]s)$/.test(new URL(url).pathname));
  expect(filmScripts()).toEqual([]);

  const play = page.getByTestId("play-nearby-film-btn");
  await play.focus();
  await expect.poll(() => filmScripts().some((url) => url.includes("sky-cinema"))).toBe(true);
  await play.click();
  await expect(page.getByTestId("workshop-theater")).toBeVisible();
  await expect(page.getByTestId("stage-transport-bar")).toHaveCount(0);
  const screen = page.locator(".town-film canvas[data-ready]");
  await expect(screen).toBeVisible();
  await expect.poll(async () => Number(await slider(page).inputValue())).toBeGreaterThan(0);
  await expect(page.locator(".town-lens")).toBeHidden();

  // Drag pauses while held and resumes on release
  const dragged = await drag(page, 0.22);
  await expect.poll(async () => Number(await slider(page).inputValue())).toBeGreaterThan(dragged);

  // Pause & verify exact pixel determinism on seek/rewind + night re-render
  await page.keyboard.press("p");
  await expectIdleSleep(page);
  await setRange(slider(page), 1.04);
  const first = await filmFrame(page);
  expect(first.ink).toBeGreaterThan(1200);
  expect(first.density).toBeGreaterThanOrEqual(1.49);
  expect(first.overflow).toBe(0);
  await page.getByTestId("collapse-2d-film-btn").click();
  await expect(page.getByTestId("stage-transport-bar")).toBeVisible();
  await expect(page.getByTestId("stage-beat-callout")).toBeVisible();
  await expect(slider(page)).toHaveValue("1.04");
  await page.getByTestId("toggle-2d-film-btn").click();
  await expect(screen).toBeVisible();
  await expect(page.getByTestId("stage-beat-callout")).toHaveCount(0);
  await expect(slider(page)).toHaveValue("1.04");
  expect(await filmFrame(page)).toEqual(first);
  await setRange(slider(page), 3.6);
  expect((await filmFrame(page)).color).not.toBe(first.color);
  await setRange(slider(page), 1.04);
  expect(await filmFrame(page)).toEqual(first);

  await page.getByTestId("theme-toggle").click();
  await expect.poll(async () => (await filmFrame(page)).color).not.toBe(first.color);
  await page.getByTestId("theme-toggle").click();

  // Select act (locked before Free-Roam unlock), continuous playlist across act boundary, reset from start, collapse back to 3D
  const actSelect = page.getByRole("combobox", { name: "选择动画幕" });
  const playlist = page.getByRole("checkbox", { name: "连播" });
  await expect(actSelect.locator('option[value="3"]')).toBeDisabled();
  await page.getByTestId("hud-free-roam-toggle").click();
  await expect(actSelect.locator('option[value="3"]')).toBeEnabled();
  await actSelect.selectOption("3");
  await expect(actSelect).toHaveValue("3");
  if (!(await playlist.isChecked())) await playlist.check();
  await setRange(slider(page), 15.47);
  await page.keyboard.press("p");
  await expect(actSelect).toHaveValue("4");
  await expect(page.locator(".town-film h2")).toHaveText(acts[3]!.steps[0]!.title);
  await playlist.uncheck();
  await page.keyboard.press("p");
  await button(page, /从头/).click();
  await expect(actSelect).toHaveValue("1");
  await page.getByTestId("collapse-2d-film-btn").click();
  await expect(screen).toHaveCount(0);
  await expect(page.getByTestId("stage-transport-bar")).toBeVisible();
  await button(page, "收起动画").click();
  await expect(page.getByTestId("stage-transport-bar")).toHaveCount(0);

  // Direct URL deep links for act/step reuse & explicit chapter with film=1
  for (const step of [2, 3]) {
    await open(page, `?act=3&step=${step}&film=1`);
    await expect(page.locator(".town-film h2")).toHaveText(acts[2]!.steps[step - 1]!.title);
  }
  await open(page, "?act=5&chapter=22&film=1");
  await expect(page.locator(".town-film h2")).toHaveText(acts[4]!.steps[2]!.title);
  await open(page, "?act=6&step=99");
  await expect(slider(page)).toHaveValue("0");
});

test("冷启动等画卷首帧，收起不受迟到的分块影响，切幕载入失败可重试", async ({ page }) => {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chunk = /\/sky-cinema[^/]*\.[jt]s(?:\?.*)?$/;
  await page.route(
    chunk,
    async (route) => {
      await hold;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await open(page, "?act=1&film=1&play=1", true);
    await expect(page.locator(".town-projector [role=status]")).toBeVisible();
    await page.waitForTimeout(250);
    await expect(slider(page)).toHaveValue("0");
    await page.getByTestId("collapse-2d-film-btn").click();
    await expect.poll(async () => Number(await slider(page).inputValue())).toBeGreaterThan(0);
  } finally {
    release();
  }
  await expect(page.getByTestId("stage-transport-bar")).toBeVisible();
  await page.getByTestId("toggle-2d-film-btn").click();
  const screen = page.locator(".town-film canvas[data-ready]");
  await expect(screen).toBeVisible();
  await page.route(chunk, (route) => route.abort(), { times: 1 });
  await page.getByRole("combobox", { name: "选择动画幕" }).selectOption("6");
  await expect(page.locator(".town-projector [role=alert]")).toBeVisible();
  await button(page, "重试").click();
  await expect(screen).toBeVisible();
  await expect(page.locator(".town-film h2")).toHaveText(acts[5]!.steps[0]!.title);
});

test("原画抽帧覆盖 31 步、16 段专题与 12 组对照图，专题调参实时重绘", async ({ page }) => {
  test.setTimeout(120000);
  await open(page, "?act=1&film=1", true);
  const pairs = new Set<number>();
  let main = 0,
    topics = 0;
  const check = async (i: number, title: string, mainTrack = false) => {
    await setRange(slider(page), shotSeconds * (i + 0.12));
    await expect(page.locator(".town-film h2")).toHaveText(title);
    const start = await filmFrame(page);
    expect(start.overflow, title).toBe(0);
    expect(start.ink, title).toBeGreaterThan(500);
    if (mainTrack) {
      await setRange(slider(page), shotSeconds * (i + 0.31));
      await filmFrame(page);
      await setRange(slider(page), shotSeconds * (i + 0.45));
      const cut = await filmFrame(page);
      await setRange(slider(page), shotSeconds * (i + 0.52));
      await filmFrame(page);
      await setRange(slider(page), shotSeconds * (i + 0.45));
      await expect.poll(async () => await filmFrame(page), { message: title }).toEqual(cut);
    }
    await setRange(slider(page), shotSeconds * (i + 0.81));
    expect((await filmFrame(page)).color, title).not.toBe(start.color);
  };
  for (const a of acts) {
    await open(page, `?act=${a.act}&film=1`, true);
    await expect(page.locator(".town-film h2")).toHaveText(a.steps[0]!.title);
    for (const [i, step] of a.steps.entries()) {
      await check(i, step.title, true);
      main++;
      if (pairs.has(step.comparison)) continue;
      pairs.add(step.comparison);
      await page.keyboard.press("c");
      await expect(page.getByTestId("stage-comparison")).toBeVisible();
      const choices = trialsAt(a.act, i);
      if (choices.length > 1) {
        await expect(page.getByTestId("duel-transport")).toBeVisible();
        await page.getByLabel("对照条件").selectOption(choices.at(-1)!);
      }
      await expect(page.locator(".town-film h2")).toHaveText(contrast(choices.at(-1)!).title);
      expect((await filmFrame(page)).ink).toBeGreaterThan(500);
      await page.keyboard.press("c");
    }
  }
  for (const key of lessonNames) {
    await open(page, `?lesson=${key}`, true);
    for (const [i, p] of lessons[key].phases.entries()) {
      await check(i, p.title);
      topics++;
    }
    await setRange(slider(page), shotSeconds * 1.62);
    const before = await filmFrame(page);
    await page.locator(".town-dock").getByRole("button", { name: lessons[key].preset.label }).click();
    expect((await filmFrame(page)).color, key).not.toBe(before.color);
  }
  expect([main, topics, pairs.size]).toEqual([31, 16, 12]);
});

test("2K 与奇数宽双视口复用同一 WebGL 上下文零重建 FBO，毫秒/词序对齐且保留下拉快捷键", async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 });
  await open(page, "?act=5&film=1");
  await visibility(page);
  await setRange(slider(page), 17.45);
  await page.keyboard.press("c");
  await expect(page.getByTestId("stage-comparison")).toBeVisible();
  await setRange(slider(page), shotSeconds * 0.51);

  const readDuel = async () => {
    const cards = await page.locator(".town-duel-card").allTextContents();
    expect(cards.length).toBe(2);
    return cards.map((t) => {
      const m = t.match(/([\d.]+)\s*ms\s*·\s*#(\d+)/)!;
      return [Number(m[1]), Number(m[2])] as const;
    });
  };
  const physical = await readDuel();
  expect(physical[0]![0]).toBe(physical[1]![0]);
  expect(physical[0]![1]).toBeGreaterThan(physical[1]![1]);

  await button(page, /词序 · Token Index/).click();
  await setRange(slider(page), (shotSeconds * 6) / 11);
  const tokens = await readDuel();
  expect(tokens[0]![1]).toBe(tokens[1]![1]);
  expect(tokens[1]![0] - tokens[0]![0]).toBeCloseTo(61, 0);

  const pair = await lenses(page);
  expect(pair.same).toBe(true);
  expect(pair.width).toBe(2560);
  for (const left of [0, 1280]) {
    expect(pair.rectangles).toContain([left, 0, 1280, pair.height].join(","));
    expect(pair.crops).toContain([left, 0, 1280, pair.height].join(","));
  }
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("stage-comparison")).toHaveCount(0);
  expect(Number(await slider(page).inputValue())).toBe(17.45);
  await expectIdleSleep(page);

  // Odd width dual viewport covers final column with zero FBO reallocations
  await page.setViewportSize({ width: 1537, height: 900 });
  await open(page, "?chapter=18");
  await page.keyboard.press("c");
  await expect(page.getByTestId("stage-comparison")).toBeVisible();
  await setRange(slider(page, "对照播放进度"), 0.8);
  await expectIdleSleep(page);
  await visibility(page);
  for (const time of [1, 2, 3, 1]) await setRange(slider(page, "对照播放进度"), time);
  const odd = await lenses(page);
  expect(odd.same).toBe(true);
  expect(odd.width).toBe(1537);
  expect(odd.crops).toContain([0, 0, 769, odd.height].join(","));
  expect(odd.crops).toContain([769, 0, 768, odd.height].join(","));
  expect(odd.allocations).toBe(0);

  // Select combobox preserves P / Esc / C shortcuts
  const menu = page.getByLabel("对照条件");
  await menu.focus();
  await menu.selectOption("long");
  await expect(menu).toBeFocused();
  await menu.press("p");
  await expectIdleSleep(page);
  await menu.press("c");
  await expect(page.getByTestId("stage-comparison")).toHaveCount(0);
});

test("四门专题实验课调参重算与压测专题联动，保留独立时钟与主线位置", async ({ page }) => {
  await open(page, "?chapter=28", true);
  await setRange(slider(page), 16.1);
  for (const name of lessonNames) {
    const enter = async () => {
      await button(page, "收起动画")
        .click()
        .catch(() => {});
      await button(page, "导览").click();
      await page.locator(`[data-lesson="${name}"]`).click();
      await expect(page.locator(".town-dock h2")).toHaveText(lessons[name].title);
    };
    await enter();
    const metric = page.locator(".town-dock-body > code").first();
    const before = await metric.textContent();
    const offset = 5.62 + lessonNames.indexOf(name);
    await setRange(slider(page), offset);
    const card = page.locator(".town-dock-body");
    const saved = await card.innerText();
    await card.getByRole("button", { name: lessons[name].preset.label }).click();
    await expect.poll(() => card.innerText()).not.toBe(saved);
    await expectIdleSleep(page);
    await button(page, "详解").click();
    await expect(page.locator(".town-dock")).toContainText(lessons[name].phases[1]!.practice);
    await page.keyboard.press("Escape");
    await button(page, "参数").click();
    await button(page, "复位").click();
    expect(await metric.textContent()).toBe(before);
    await button(page, "返回主线").first().click();
    expect(Number(await slider(page).inputValue())).toBe(16.1);
  }

  // Benchmark lesson interactive table & SLO throughput coupling
  await open(page, "?lesson=benchmark", true);
  const dock = page.getByRole("complementary", { name: "专题实验课" });
  await expect(dock).toContainText("达标吞吐 2 req/s");
  await expect(dock).toContainText("P50 440");
  await expect(dock).toContainText("P95 540");
  await expect(dock).toContainText("TPOT(C) 120 ms");
  await expect(dock.locator("tbody tr")).toHaveCount(6);
  await setRange(slider(page, "并发上限"), 1);
  await setRange(slider(page, "计划速率"), 6);
  await expect(dock.locator("tbody tr")).toHaveCount(12);
  await expect(dock).toContainText("峰值 1");
  await button(page, "闭环补发").click();
  await setRange(slider(page), shotSeconds * 5 + 0.1);
  await expect(dock).toContainText("达标吞吐 1.5 req/s");
  await setRange(slider(page, "输入长度"), 64);
  await expect(dock).toContainText("达标吞吐 0 req/s");
});

test("零 Resize 悬浮胡桃木羊皮手账：100ms 悬停铜章浮签、Shift 依据、单击钉住零 canvas 尺寸变化与解除", async ({
  page,
}) => {
  await open(page, "?chapter=18");
  // Close stage bar so SafeInsets return to {0,0,0} with Act 5 Enclave centered
  await button(page, "收起动画").click();
  await expect(page.getByTestId("stage-transport-bar")).toHaveCount(0);
  await expectIdleSleep(page);
  const beforeSize = await page.locator(world).evaluate((c: HTMLCanvasElement) => ({
    w: c.width,
    h: c.height,
  }));
  const rect = (await page.locator(world).boundingBox())!;
  const camTarget = enclaveCameraTarget(rect, 5, 0);
  const crystal = instrument(18);
  const tip = page.getByTestId("probe");
  const x = rect.x + rect.width * 0.5 + (crystal.x - camTarget.x) * camTarget.z;
  const y = rect.y + rect.height * 0.5 + (crystal.y - camTarget.y) * camTarget.z;

  // Measure real 100ms hover dwell before showing the walnut-brass plaque
  await page.evaluate(() => {
    const host = document.querySelector(".town-world")!;
    host.addEventListener(
      "pointermove",
      () => {
        host.setAttribute("data-enter", String(performance.now()));
      },
      { once: true },
    );
    const observer = new MutationObserver(() => {
      if (!document.querySelector('[data-testid="probe"]')) return;
      host.setAttribute("data-delay", String(performance.now() - Number(host.getAttribute("data-enter"))));
      observer.disconnect();
    });
    observer.observe(document.querySelector(".town-viewport")!, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-testid"],
    });
  });

  await page.mouse.move(x, y);
  await expect(tip).toContainText(/沉降晶格|晶格池/);
  const delay = Number(await page.locator(".town-world").getAttribute("data-delay"));
  expect(delay).toBeGreaterThanOrEqual(95);
  expect(delay).toBeLessThan(600);

  // Hold Shift to inspect compact formula & source evidence inline
  await page.keyboard.down("Shift");
  await expect(tip.locator(".town-evidence")).toBeVisible();
  await expect(tip.locator(".town-evidence")).toContainText("block_pool.py");
  await expect(tip.locator(".town-evidence")).toContainText("ref_cnt");
  await page.keyboard.up("Shift");

  // Click to pin floating Walnut-Parchment Journal card with ZERO WebGL canvas resize
  await page.mouse.click(x, y);
  const journal = page.getByRole("complementary", { name: "溪谷工坊手账" });
  await expect(journal).toBeVisible();
  await expect(journal.locator("[data-node=paged-attention]")).toBeVisible();
  await expect(journal.locator(".town-analogy-card")).toContainText("眼前溪谷机关");
  await expect(journal.locator(".town-analogy-card")).toContainText("大模型推理机制");
  await expect(journal.locator(".town-probe-meter")).toContainText("实时探针读数");
  await expect(journal.getByRole("button", { name: /原地看动画/ })).toBeVisible();
  await expect(journal.getByRole("button", { name: /本院街机挑战/ })).toHaveCount(0);
  await expect(journal.getByRole("link", { name: /完整词条/ })).toHaveAttribute(
    "href",
    "#/wiki/paged-attention",
  );
  // Hover tooltip hides cleanly once journal card is pinned
  await expect(tip).toHaveCount(0);

  const afterSize = await page.locator(world).evaluate((c: HTMLCanvasElement) => ({
    w: c.width,
    h: c.height,
  }));
  expect(afterSize).toEqual(beforeSize);

  // Hovering away keeps pinned journal open; Escape dismisses
  await page.mouse.move(rect.x + 24, rect.y + 120);
  await expect(journal).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(journal).toHaveCount(0);
});

for (const l3 of [false, true]) {
  test(`${l3 ? "L3 俯视图" : "三维 WebGL2"}精确探查六专家出口与双铜轮读数`, async ({ page }) => {
    await open(page, "?act=2", l3);
    if (!l3) await expect(page.locator(world)).toHaveAttribute("data-backend", "webgl2");
    const hoverTargets = async (chapter: number, sites: typeof experts, labels: string[]) => {
      const act = actOf(chapter);
      await setRange(slider(page), (chapterStep(chapter) + (chapter === 10 ? 0.7 : 0.58)) * shotSeconds);
      await expectIdleSleep(page);
      const rect = (await page.locator(world).boundingBox())!;
      const barHeight = (await page.getByTestId("stage-transport-bar").boundingBox())?.height ?? 0;
      const bottomInset = barHeight > 0 ? Math.max(84, Math.round(barHeight + 28)) : 0;
      const camTarget = enclaveCameraTarget(rect, act, bottomInset);
      for (const [index, q] of sites.entries()) {
        await page.mouse.move(
          rect.x + rect.width * 0.5 + (q.x - camTarget.x) * camTarget.z,
          rect.y + rect.height * 0.5 + (q.y - camTarget.y) * camTarget.z,
        );
        const card = page.getByTestId("probe");
        await expect(card).toContainText(labels[index]!);
        if (chapter === 10) {
          await expect(card).toContainText(index === 1 ? "0.61" : index === 4 ? "0.39" : "未入选");
        }
      }
    };
    await hoverTargets(10, experts, ["专家 E1", "专家 E2", "专家 E3", "专家 E4", "专家 E5", "专家 E6"]);
    await open(page, "?act=6", l3);
    await hoverTargets(25, mills, ["100 GFLOP · 完成", "400 GFLOP · 等计算"]);
  });
}

test("方案 A 循序主线与原地像素 RPG：出生 #01 源流、匠人互动点亮解锁、跨幕软拦截、M 3·2·3 全图与 ?game=1..4 直链", async ({
  page,
}) => {
  test.setTimeout(90000);
  const failedMapRequests: string[] = [];
  page.on("response", (res) => {
    if (res.url().includes("world-map-v2") && res.status() >= 400) {
      failedMapRequests.push(`${res.status()} ${res.url()}`);
    }
  });

  await open(page, "", true);

  // 1. Fresh visitor spawns at #01 Headwaters in sequential mode with zero game UI & zero floating waypoint pill
  await expect(page.getByTestId("town-minimap")).toContainText("01 北林字坊");
  await expect(page.getByTestId("waypoint-indicator")).toHaveCount(0);
  await expect(page.locator(".town-signpost-bubble")).toHaveCount(0);
  await expect(page.locator(".town-start .town-guide-badge")).toContainText("#01 源流递信台");
  const hudRoam = page.getByTestId("hud-free-roam-toggle");
  await expect(hudRoam).toHaveAttribute("aria-pressed", "false");
  await expect(hudRoam).toContainText("循序主线 (0/40)");
  const guideBtn = page.getByTestId("mainline-guide-btn");
  await expect(guideBtn).toContainText("开启本站 #01 源流递信台");
  await expect(page.getByRole("button", { name: /闯关|街机/ })).toHaveCount(0);
  await expect(page.locator(".town-arcade-cabinet")).toHaveCount(0);

  // 2. Activating mainline #01 opens in-place RpgDialogueHud (0 cuts); reading immediately lights #01 & unlocks #02
  await guideBtn.click();
  const rpgHud = page.getByTestId("rpg-dialogue-hud");
  await expect(rpgHud).toBeVisible();
  await expect(rpgHud).toHaveAttribute("data-station", "npc-a1-courier");
  await expect(rpgHud).toContainText("推理小知识点");
  await expect(rpgHud.locator("dt")).toHaveCount(2);
  await expect(rpgHud.locator("[data-testid^=rpg-option]")).toHaveCount(0);
  await expect(rpgHud.getByTestId("rpg-solved-badge")).toBeVisible();
  const unlockToast = page.getByTestId("chapter-unlock-toast");
  await expect(unlockToast).toBeVisible();
  await expect(unlockToast).toContainText("已点亮 #01 源流递信台");
  await expect(unlockToast).toContainText("下一站解锁：#02");
  await expect(hudRoam).toContainText("循序主线 (1/40)");
  await page.keyboard.press("ArrowRight");
  await expect(rpgHud.getByRole("link", { name: "模型计算演示" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(rpgHud).toHaveCount(0);
  await expect(guideBtn).toContainText(/前往下一站 #02|开启本站 #02/);

  // 3. Clicking a locked Act 2 chapter in Docks triggers soft boundary prompt with auto-guide CTA
  await button(page, "导览").click();
  await page.locator(".town-act").nth(1).click();
  const lockedStop = page.locator('[data-stop="5"]');
  await expect(lockedStop).toHaveAttribute("data-locked", "true");
  await lockedStop.click();
  const boundaryToast = page.getByTestId("locked-boundary-toast");
  await expect(boundaryToast).toBeVisible();
  await expect(boundaryToast).toContainText("前方为第 2 幕");
  await expect(page.getByTestId("locked-auto-guide")).toBeVisible();
  await page.keyboard.press("Escape");

  // 4. WorldMapModal loads bundled world-map-v2 image (naturalWidth > 0), shows 3·2·3 01->08 spine, toggles Free-Roam
  await page.locator(".town-lens button", { hasText: /地图/ }).click();
  const mapModal = page.getByTestId("world-map-modal");
  await expect(mapModal).toBeVisible();
  await expect(mapModal).not.toContainText("游乐场");
  await expect(mapModal).not.toContainText("/12★");
  await expect(mapModal.getByTestId("world-map-spine-ribbon")).toBeVisible();
  await expect(mapModal.locator(".town-worldmap-district-tag")).toHaveCount(8);
  expect(await mapModal.locator('.town-map-pin[data-kind="court"]').count()).toBeLessThan(12);
  const imgMeta = await mapModal
    .locator("img.town-worldmap-illust")
    .evaluate(async (img: HTMLImageElement) => {
      if (!img.complete) {
        await new Promise<void>((resolve) => {
          img.addEventListener("load", () => resolve(), { once: true });
          img.addEventListener("error", () => resolve(), { once: true });
        });
      }
      return { complete: img.complete, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight };
    });
  expect(failedMapRequests).toEqual([]);
  expect(imgMeta.complete).toBe(true);
  expect(imgMeta.naturalWidth).toBeGreaterThan(800);
  expect(imgMeta.naturalHeight).toBeGreaterThan(400);

  // Select locked Act 8 -> see cloud-lock note -> click Free-Roam unlock -> fast-travel freely
  await mapModal
    .locator("button", { hasText: /南湾灯塔|08/ })
    .first()
    .click();
  await expect(mapModal.getByTestId("world-map-locked-note")).toBeVisible();
  await mapModal.getByTestId("world-map-unlock-free-roam").click();
  await expect(mapModal.getByTestId("world-map-locked-note")).toHaveCount(0);
  await mapModal.getByTestId("world-map-fast-travel").click();
  await expect(mapModal).toHaveCount(0);
  await expect(hudRoam).toHaveAttribute("aria-pressed", "true");
  await expect(hudRoam).toContainText("自由探索");
  await expect(page.getByTestId("town-minimap")).toContainText("08 南湾灯塔");

  // 5. Legacy ?game=1..4 deep links map cleanly to resident NPC RPG stations (0 arcade files)
  for (const gameId of [1, 2, 3, 4] as const) {
    const expected = stationForGameAlias(gameId)!;
    await open(page, `?game=${gameId}`, true);
    await expect(page.getByTestId("rpg-dialogue-hud")).toHaveAttribute("data-station", expected.id);
  }

  // 6. Court #40 deep link enters Act 8 normally and opens formal wiki page inference-troubleshooting
  await open(page, "?node=inference-troubleshooting", true);
  const probeDock = page.locator(".town-dock");
  await expect(probeDock).toBeVisible();
  await expect(probeDock).toContainText("第 8 幕");
  await expect(probeDock).toContainText("#40");
  await probeDock.getByRole("link", { name: /完整词条/ }).click();
  await expect(page).toHaveURL(/#\/wiki\/inference-troubleshooting/);
  await expect(page.locator("main")).toContainText(/推理排障|最后正常点/);
});

test("从匠人跨亭搜索保留目标文章，压测站直接进入曲线子页", async ({ page }) => {
  await open(page, "?chapter=4", true);
  const card = page.getByTestId("rpg-dialogue-hud");
  await expect(card.getByRole("link", { name: "模型计算演示" })).toHaveAttribute(
    "href",
    /#\/model\?step=10&/,
  );
  await card.getByRole("button", { name: "藏书亭", exact: true }).click();
  const drawer = page.locator(".town-pavilion-drawer");
  await drawer.getByLabel("搜索藏书亭词条").fill("PagedAttention");
  await drawer
    .locator(".town-pavilion-item")
    .filter({ hasText: /PagedAttention/ })
    .first()
    .click();
  await expect(drawer.locator(".town-pavilion-detail")).toHaveAttribute("data-page", "paged-attention");
  await expect(drawer.getByRole("link", { name: "运行性能仿真" })).toHaveAttribute(
    "href",
    /fromPage=paged-attention&.*stage=live/,
  );

  await open(page, "?node=aisbench-and-evalscope", true);
  await page.getByRole("link", { name: "压测曲线仿真" }).click();
  await expect(page).toHaveURL(/fromPage=aisbench-and-evalscope&.*stage=perf/);
  await expect(page.getByTestId("wb2-runtime")).toHaveAttribute("data-panel", "perf");
  await expect(page.getByTestId("wb25-perf-mode-curves")).toHaveAttribute("aria-pressed", "true");
});

test("五层导航与 213 篇藏书亭：1 鸟瞰/滚轮直达全园鸟瞰不弹图、M 大地图快传、藏书亭与工作台深链往返", async ({
  page,
}) => {
  test.setTimeout(90000);
  await open(page, "?free=1");
  // 5-control .town-lens bar: 1 鸟瞰 -> 2 漫游 -> 3 驻足 -> 回到创客
  await page.locator(".town-lens button", { hasText: /鸟瞰/ }).click();
  await expect(page.locator(".town-lens button", { hasText: /鸟瞰/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.locator(".town-lens button", { hasText: /漫游/ }).click();
  await expect(page.locator(".town-lens button", { hasText: /漫游/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.locator(".town-lens button", { hasText: /驻足/ }).click();
  await expect(page.locator(".town-lens button", { hasText: /驻足/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Continuous wheel zoom-out across 25 steps smoothly reaches full-park 128m overview (01..08 badges + 01->08 ribbon, never hijacking WorldMapModal)
  const rect = (await page.locator(world).boundingBox())!;
  await page.mouse.move(rect.x + rect.width * 0.5, rect.y + rect.height * 0.5);
  for (let i = 0; i < 25; i++) await page.mouse.wheel(0, 180);
  await expect(page.getByTestId("world-map-modal")).toHaveCount(0);
  await expect(page.locator(".town-lens button", { hasText: /鸟瞰/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByTestId("overview-flow-ribbon")).toBeVisible();
  await expect(page.getByTestId("overview-district-badge-1")).toBeVisible();
  await expect(page.getByTestId("overview-district-badge-8")).toBeVisible();
  // Explicit 1 鸟瞰 button enters 128m full panorama with 8-Act overview plaques
  await page.locator(".town-lens button", { hasText: /鸟瞰/ }).click();
  await expect(page.locator(".town-lens button", { hasText: /鸟瞰/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // M opens hand-drawn WorldMapModal -> fast-travel to Act 8 South Bay Lighthouses
  await page.locator(".town-lens button", { hasText: /地图/ }).click();
  const mapModal = page.getByTestId("world-map-modal");
  await expect(mapModal).toBeVisible();
  await mapModal
    .locator("button", { hasText: /南湾灯塔|08/ })
    .first()
    .click();
  const tpBtn = mapModal.locator("button", { hasText: /驿站快传|快传|传送/ }).first();
  if (await tpBtn.isVisible().catch(() => false)) await tpBtn.click();
  await expect(mapModal).toHaveCount(0);
  await expect(page.getByTestId("town-minimap")).toContainText("08 南湾灯塔");

  // Open GuildPavilionDrawer (213 total articles), switch shelves & search parameter valve
  await button(page, "行会藏书亭").click();
  const drawer = page.locator(".town-pavilion-drawer");
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText("全园 213 篇");
  await drawer.getByLabel("搜索藏书亭词条").fill("首错");
  await expect(drawer.locator(".town-pavilion-item").first()).toBeVisible();
  await button(page, "关闭藏书亭").click();
  await expect(drawer).toHaveCount(0);

  // Full 213-entry Library index via 导览 -> 园区索引
  await button(page, "导览").click();
  await page.locator(".town-index-open").click();
  await expect(page.getByTestId("coverage")).toHaveText("213 / 213 篇");
  const items = page.locator(".town-results a");
  await expect(items).toHaveCount(213);
  for (const [kind, n] of Object.entries({
    court: 40,
    wiki_lectern: 117,
    param_valve: 54,
    archive_board: 2,
  })) {
    await expect(page.locator(`.town-results a[data-kind="${kind}"]`)).toHaveCount(n);
  }
  const query = page.getByLabel("搜索园区节点");
  await query.fill("mlapo");
  await expect(page.locator(".town-results a[data-kind=param_valve]").first()).toBeVisible();
  await query.press("Escape");
  await expect(items).toHaveCount(213);
  await query.fill("paged-attention");
  await query.press("Enter");
  await expect(page).toHaveURL(/#\/journey\?node=paged-attention$/);

  // Verify repo & raw citation links, Wiki round-trip, and /#/tools Workbench deep link
  const article = page.locator(".town-article");
  await expect(article).toHaveAttribute("data-node", "paged-attention");
  const code = article.locator(".town-citations a[data-source=repo]").first();
  await expect(code).toHaveAttribute(
    "href",
    /^https:\/\/github\.com\/vllm-project\/vllm\/blob\/[\da-f]+\/vllm\/v1\/core\/block_pool\.py#L\d+-L\d+$/,
  );
  const source = article.locator(".town-citations a[data-source=raw]").first();
  await expect(source).toHaveAttribute("href", /^\.\/wiki-raw\/sha256-\w+\.html\?lines=\d+-\d+#L\d+$/);
  const sourceURL = new URL((await source.getAttribute("href"))!, page.url());
  const verified = await page.request.get(sourceURL.href);
  expect(verified.ok()).toBe(true);
  expect(await verified.text()).toContain(`id="${sourceURL.hash.slice(1)}"`);

  await page
    .locator(".town-dock")
    .getByRole("link", { name: /完整词条/ })
    .click();
  await expect(page).toHaveURL(/#\/wiki\/paged-attention$/);
  await page.getByTestId("article-open-journey").click();
  await expect(page.locator(".town-article")).toHaveAttribute("data-node", "paged-attention");
  await page.locator(".town-transfer a").click();
  await expect(page).toHaveURL(/#\/tools\?.*fromPage=paged-attention&.*stage=live/);

  // Ctrl+K quick search jumps directly back into Journey
  await page.keyboard.press("Control+k");
  const quick = page.getByTestId("wiki-quick-search-input");
  await quick.fill("PagedAttention");
  await expect(page.locator("#wiki-quick-search-listbox [role=option]").first()).toContainText(
    /PagedAttention/i,
    { timeout: 25000 },
  );
  await quick.press("Shift+Enter");
  await expect(page).toHaveURL(/#\/journey\?node=paged-attention$/);
});

test("旧访幕持久化、localStorage 异常容错、L3 降级与右上播放键同步", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("infra-lab:visited-acts:v5", "[2,2,8,9,0,null]"));
  await open(page, "?chapter=18&free=1", true);
  await setRange(slider(page), 16.63);
  await button(page, "收起动画").click();
  await button(page, "导览").click();
  await expect(page.locator(".town-dock")).toContainText("已访 3 / 8 幕");
  await page.locator('[data-lesson="hardware"]').click();
  await setRange(slider(page, "存储精度"), 0);
  await setRange(slider(page), 7.654);

  await page.goto("/#/journey");
  await page.reload();
  await expect(page.getByTestId("pixel-journey-host")).toHaveAttribute("data-ready", "true");
  await button(page, "导览").click();
  await button(page, /继续第 18 章/).click();
  await expect(slider(page)).toHaveValue("16.63");
  await button(page, "收起动画").click();
  await button(page, "导览").click();
  await page.locator('[data-lesson="hardware"]').click();
  await expect(slider(page, "存储精度")).toHaveValue("0");
  await expect(slider(page)).toHaveValue("7.654");
  await expect(page.locator(".town-transfer a")).toHaveAttribute("href", /precision=w4a8/);

  // Top-right play button syncs with clock & P inside details dock resumes immediately
  await open(page, "?chapter=18", true);
  const control = page.locator('.town-time button[title*="暂停"]');
  await expect(control).toHaveAccessibleName("播放当前演示");
  await control.click();
  await expect(control).toHaveAccessibleName("暂停当前演示");
  await expect.poll(async () => Number(await slider(page).inputValue())).toBeGreaterThan(0);
  await control.click();
  const pausedAt = Number(await slider(page).inputValue());
  await button(page, "详解").click();
  await expect(page.getByRole("complementary", { name: "推演手账详解" })).toBeVisible();
  await page.keyboard.press("p");
  await expect(control).toHaveAccessibleName("暂停当前演示");
  await expect.poll(async () => Number(await slider(page).inputValue())).toBeGreaterThan(pausedAt);
});

test("存储不可用时仍可寻址，L3 Canvas2D 稳定降级", async ({ page }) => {
  await page.addInitScript(() => {
    const read = Storage.prototype.getItem,
      write = Storage.prototype.setItem;
    Storage.prototype.getItem = function (k) {
      if (/infra-lab:(water-town|visited-acts)/.test(k)) throw new DOMException("denied", "SecurityError");
      return read.call(this, k);
    };
    Storage.prototype.setItem = function (k, v) {
      if (/infra-lab:(water-town|visited-acts)/.test(k))
        throw new DOMException("quota", "QuotaExceededError");
      return write.call(this, k, v);
    };
  });
  await open(page, "?chapter=18", true);
  await expect(page.getByTestId("stage-transport-bar")).toBeVisible();
  await button(page, "收起动画").click();
  await page.keyboard.press("1");
  await page.keyboard.press("p");
  await expectIdleSleep(page);
  await expect(page.locator(world)).toHaveAttribute("data-backend", "canvas2d");
});

test("岔路木路牌悬停跨缝交互、远程点击驻留、空白点击收起与人物走动视角中心跟随", async ({ page }) => {
  await open(page, "?free=1");
  const canvas = page.locator(world);
  const box = (await canvas.boundingBox())!;

  // Compute S2's exact 3D upper directional cedar blade screen coordinate in the arrival stroll viewport
  const s2 = SIGNPOSTS[1]!;
  const cam = new Camera();
  cam.resize(box.width, box.height);
  cam.select("stroll", projected(parkLandings[1]!));
  cam.finish();
  const s2BladeProj = point(s2.x - 0.35, s2.z * sin - height(s2.x, s2.z) * cos - 1.02);
  const hitX = box.x + (s2BladeProj.x - cam.view.x) * cam.view.z;
  const hitY = box.y + (s2BladeProj.y - cam.view.y) * cam.view.z;

  await page.mouse.move(hitX, hitY);
  const bubble = page.getByTestId("signpost-bubble-S2");
  await expect(bubble).toBeVisible();

  // Moving pointer across the 10px gap onto the floating bubble keeps it open for arm clicks
  const bBox = (await bubble.boundingBox())!;
  await page.mouse.move(bBox.x + bBox.width * 0.5, bBox.y + bBox.height * 0.5, { steps: 4 });
  await expect(bubble).toBeVisible();

  // Clicking close button dismisses immediately without re-popping while pointer remains nearby
  await bubble.getByRole("button", { name: "收起木路牌" }).click();
  await expect(bubble).toHaveCount(0);

  // Pan S2 slightly toward center, open left `导览` dock, and verify clicking exposed S2 closes the dock cleanly
  await page.mouse.move(box.x + 800, box.y + 420);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(box.x + 540, box.y + 420, { steps: 6 });
  await page.mouse.up({ button: "right" });
  cam.pan(-260, 0);
  await button(page, "导览").click();
  await expect(page.locator(".town-dock")).toBeVisible();
  cam.setSafeInsets({ left: Math.round(Math.max(348, Math.min(408, 1440 * 0.26))) + 16 });
  cam.finish();
  const dockHitX = box.x + (s2BladeProj.x - cam.view.x) * cam.view.z;
  const dockHitY = box.y + (s2BladeProj.y - cam.view.y) * cam.view.z;
  await page.mouse.click(dockHitX, dockHitY);
  await expect(page.locator(".town-dock")).toHaveCount(0);
  await expect(bubble).toHaveAttribute("data-pinned", "true");
  await page.keyboard.press("Escape");
  await expect(bubble).toHaveCount(0);

  // Reset safe-inset view back to S2 for remote pin + tiny step + outside ground click
  cam.setSafeInsets({ left: 0 });
  cam.finish();
  const pannedHitX = box.x + (s2BladeProj.x - cam.view.x) * cam.view.z;
  const pannedHitY = box.y + (s2BladeProj.y - cam.view.y) * cam.view.z;
  await page.mouse.move(pannedHitX - 60, pannedHitY);
  await page.mouse.click(pannedHitX, pannedHitY);
  await expect(bubble).toHaveAttribute("data-pinned", "true");

  await page.keyboard.down("KeyD");
  await page.waitForTimeout(90);
  await page.keyboard.up("KeyD");
  await expect(bubble).toHaveAttribute("data-pinned", "true");

  await page.mouse.click(box.x + box.width * 0.42, box.y + box.height * 0.55);
  await expect(bubble).toHaveCount(0);

  // Pan manually, then walk with keyboard and verify camera tracks hero smoothly & sleeps at 0.0 Hz
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.5);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.5, { steps: 6 });
  await page.mouse.up({ button: "right" });
  await page.keyboard.down("KeyA");
  await page.waitForTimeout(420);
  await page.keyboard.up("KeyA");
  await expectIdleSleep(page);
});
