import { expect, type Page, test } from "@playwright/test";
import {
  type BufferAttribute,
  HalfFloatType,
  type InstancedMesh,
  type Mesh,
  type Object3D,
  type OrthographicCamera,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from "three";
import { actAt } from "../src/content/town/course";
import { NPC_STATIONS } from "../src/content/town/npcCatalog";
import { clearSegment, slide } from "../src/sim/town/navigation";
import { plots } from "../src/sim/town/park";
import { GUILD_PAVILIONS } from "../src/sim/town/pavilions";
import { STORYBOOK_LANDMARKS, VALLEY_SEAT_ANCHORS } from "../src/sim/town/storybookWorld";
import {
  center,
  cos,
  crossings,
  destinations,
  east,
  makeWorld,
  meadowHeight,
  parkViews,
  point,
  sin,
  south,
  supportHeight,
  UNIT,
  viewpoints,
} from "../src/sim/town/world";
import { aaTexel, leafSampling } from "../src/viz2d/town/atlas";
import { Camera, DEFAULT_STROLL_METRES, type View } from "../src/viz2d/town/camera";
import type { Frame } from "../src/viz2d/town/canvas2d";
import { steadyPCF } from "../src/viz2d/town/lighting";
import { beatDistance, bootOffset, plantBeats, stationAt } from "../src/viz2d/town/poses";
import { attachment, hammer, hangers, ramStroke } from "../src/viz2d/town/relief";
import type { Kit } from "../src/viz2d/town/scene";
import type { InstanceRange } from "../src/viz2d/town/sharedDraw";
import { companions, TEXELS_PER_METRE } from "../src/viz2d/town/texels";

test.skip(
  process.env.PLAYWRIGHT_PREVIEW === "1",
  "深度及帧缓冲探针使用开发服务器的源模块，正式路由由 pixel-journey 覆盖",
);
test.use({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  channel: "chromium",
  launchOptions: { args: ["--enable-gpu", "--enable-unsafe-swiftshader"] },
});
const town = "/#/dev/water-town";
const glCanvas = '.town canvas[data-backend="webgl2"]';
const cpuCanvas = '.town canvas[data-backend="canvas2d"]';
// Three logs shader failures to the console even when the other passes
// successfully draw a non-blank frame.
const shaderErrors = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => {
  const errors: string[] = [];
  shaderErrors.set(page, errors);
  page.on("console", (message) => {
    if (
      /THREE\.WebGLProgram: Shader Error|VALIDATE_STATUS false|WebGL: INVALID_|shader is not compiled/i.test(
        message.text(),
      )
    )
      errors.push(message.text());
  });
});
test.afterEach(({ page }) => {
  expect(shaderErrors.get(page)).toEqual([]);
});
declare global {
  interface Window {
    townProbe: { kit: Kit; frame: Frame };
    readDepth: (view: View & { focus: boolean }, night: boolean) => [Uint32Array, Uint32Array];
    townDepth: {
      three: typeof import("three");
      kit: Kit;
      frame: Frame;
      renderer: WebGLRenderer;
      cam: OrthographicCamera;
      background: WebGLRenderTarget;
      draw: (frame: Frame) => void;
      scanning?: boolean;
    };
    townSlots: () => number;
    townPending: () => { frames: number; timers: number; observers: number; signals: number };
    townGL: WebGL2RenderingContext;
    townLoss: WEBGL_lose_context;
    townSamples: { mean: number; variance: number }[];
    townFbos: number;
    townReleased: { programs: number; geometries: number; textures: number };
    inlineWaves?: boolean;
    compareWaves: (view: View, night: boolean, t: number) => number;
    townStage: {
      setCrystalActive: (i: number, on: boolean) => void;
      select: (mode: "overview" | "stroll" | "focus", focus?: { x: number; y: number }) => void;
    };
  }
}
async function tier(page: Page, value: "L0" | "L1" | "L2" | "L3") {
  if (value === "L3") {
    await page.addInitScript(() => sessionStorage.setItem("infra-lab-gpu-tier", "L3"));
    return;
  }
  // An old L2 storage entry is now re-probed on hardware. Select the
  // capability explicitly when exercising a particular rendering profile.
  await page.route("**/gpuFuse.ts*", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: `${await res.text()}\nprobeGpuTier=()=>"${value}";\n` });
  });
}
test("AA-Texel 放大与连续变焦时，只有接缝所在的一个物理像素混色", async ({ page }) => {
  const rows = await page.evaluate(
    ({ filter, density }) => {
      const canvas = document.createElement("canvas");
      canvas.width = 32;
      canvas.height = 2;
      const gl = canvas.getContext("webgl2", { antialias: false })!;
      const program = gl.createProgram()!;
      function attach(type: number, src: string) {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, `#version 300 es\nprecision highp float;\n${src}`);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader)!);
        gl.attachShader(program, shader);
      }
      attach(
        gl.VERTEX_SHADER,
        `void main(){
      gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
    }`,
      );
      // Put the edge exactly through pixel 16's centre. A half-texel error
      // moves it by several pixels as the projected size changes.
      attach(
        gl.FRAGMENT_SHADER,
        `#define texture2D texture
      ${filter}
      uniform sampler2D testMap;
      uniform float scale;
      out vec4 color;
      void main(){color=tileAt(testMap,vec2(1.+(gl_FragCoord.x-16.5)/scale,.5));}`,
      );
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program)!);
      gl.useProgram(program);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        2,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]),
      );
      return [50, 31.6, 28.4, 25.8, 21.2, 16.65].map((metres) => {
        gl.uniform1f(gl.getUniformLocation(program, "scale"), 2560 / metres / density);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const pixels = new Uint8Array(5 * 4);
        gl.readPixels(14, 0, 5, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return [...pixels.filter((_, i) => i % 4 === 0)];
      });
    },
    { filter: aaTexel, density: TEXELS_PER_METRE },
  );
  for (const [a, b, edge, c, d] of rows) {
    expect([a, b, c, d]).toEqual([0, 0, 255, 255]);
    expect(Math.abs(edge! - 127.5)).toBeLessThan(1);
  }
});
// Observe the actual DEV module, without shipping test hooks or replacing the pool.
async function monitor(page: Page) {
  await page.route("**/canvasSlotPool.ts*", async (route) => {
    const res = await route.fetch();
    await route.fulfill({
      response: res,
      body: `${await res.text()}\nwindow.townSlots=()=>activeSlots.size;\n`,
    });
  });
  await page.addInitScript(() => {
    const fromTown = () => {
      const stack = new Error().stack;
      return Boolean(stack?.includes("/town/") && !stack.includes("/@vite/client"));
    };
    const raf = new Set<number>(),
      timers = new Set<number>(),
      signals = new Set<AbortSignal>();
    const w: Window = window;
    const request = w.requestAnimationFrame.bind(w),
      cancel = w.cancelAnimationFrame.bind(w);
    const defer = w.setTimeout.bind(w),
      clear = w.clearTimeout.bind(w),
      repeat = w.setInterval.bind(w),
      stop = w.clearInterval.bind(w);
    w.requestAnimationFrame = (f) => {
      if (!fromTown()) return request(f);
      const id = request((t) => {
        raf.delete(id);
        f(t);
      });
      raf.add(id);
      return id;
    };
    w.cancelAnimationFrame = (id) => {
      raf.delete(id);
      cancel(id);
    };
    w.setTimeout = (fn, ms, ...args) => {
      if (!fromTown() || typeof fn !== "function") return defer(fn, ms, ...args);
      const id = defer(() => {
        timers.delete(id);
        fn(...args);
      }, ms);
      timers.add(id);
      return id;
    };
    w.clearTimeout = (id) => {
      if (id !== undefined) timers.delete(id);
      clear(id);
    };
    w.setInterval = (fn, ms, ...args) => {
      const id = repeat(fn, ms, ...args);
      if (fromTown()) timers.add(id);
      return id;
    };
    w.clearInterval = (id) => {
      if (id !== undefined) timers.delete(id);
      stop(id);
    };
    const active = new Set<ResizeObserver>();
    window.ResizeObserver = class extends ResizeObserver {
      override observe(element: Element, options?: ResizeObserverOptions) {
        if (element.matches(".town-world")) active.add(this);
        super.observe(element, options);
      }
      override disconnect() {
        active.delete(this);
        super.disconnect();
      }
    };
    const native = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, options) {
      if (typeof options === "object" && options?.signal && fromTown()) {
        const signal = options.signal;
        if (!signals.has(signal)) {
          signals.add(signal);
          native.call(signal, "abort", () => signals.delete(signal), { once: true });
        }
      }
      native.call(this, type, listener, options);
    };
    window.townPending = () => ({
      frames: raf.size,
      timers: timers.size,
      observers: active.size,
      signals: signals.size,
    });
  });
}
async function pending(page: Page) {
  return page.evaluate(() => {
    const { frames, timers } = window.townPending();
    return frames + timers;
  });
}
async function hidden(page: Page, value: boolean) {
  return page.evaluate((v) => {
    Object.defineProperty(document, "hidden", { configurable: true, value: v });
    document.dispatchEvent(new Event("visibilitychange"));
    return window.townPending();
  }, value);
}

// The CI browser has SwiftShader. Select only the capability tier for the two high-DPI
// cases. The real recommendedDpr, fuse, renderer, render targets and compositor still run.
for (const [level, dpr] of [
  ["L0", 2],
  ["L1", 1.5],
] as const) {
  test(`${level} 按物理像素合成，镜头按 CSS 像素定宽`, async ({ page }) => {
    await tier(page, level);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(town);
    const canvas = page.locator(glCanvas);
    await expect(canvas).toHaveAttribute("width", String(1440 * dpr), { timeout: 30_000 });
    await expect(canvas).toHaveAttribute("height", String(856 * dpr));
    await expect(page.locator(".town-world")).toHaveAttribute("data-tier", level);
    expect(await canvas.boundingBox()).toEqual({ x: 0, y: 44, width: 1440, height: 856 });
    await page.keyboard.press("1");
    await page.keyboard.press("3");
    await page.keyboard.press("2");
    await expect(canvas).toHaveAttribute("width", String(1440 * dpr));
    await expect(canvas).toHaveAttribute("height", String(856 * dpr));
  });
}

test("保留全站导航、搜索和双向主题，舞台恰好铺满顶栏以下空间", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(town);
  await expect(page.locator(".town-world canvas")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "全站导航" })).toBeVisible();
  // Exercise the lazy search and theme at the entry size before queuing
  // three native framebuffer resizes on the software renderer.
  await page.keyboard.press("Control+k");
  await expect(page.getByTestId("wiki-quick-search-input")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("wiki-quick-search-dialog")).toBeHidden();
  await page.getByTestId("theme-toggle").click();
  await expect(page.getByRole("button", { name: "切换晴昼" })).toBeVisible();
  await page.getByRole("button", { name: "切换晴昼" }).click();
  await expect(page.getByTestId("theme-toggle")).toHaveAttribute("aria-pressed", "false");
  for (const [width, height] of [
    [1440, 900],
    [1920, 1080],
    [2560, 1440],
  ] as const) {
    await page.setViewportSize({ width, height });
    // The responsive reader header interpolates between heights. Sample both
    // boxes in one layout pass, then check their final edges to the CSS pixel.
    await expect(async () => {
      const [header, bounds] = await page.evaluate(() =>
        [".reader-header", ".town"].map((selector) => {
          const { x, y, width, height } = document.querySelector(selector)!.getBoundingClientRect();
          return { x, y, width, height };
        }),
      );
      expect(header!.height).toBeGreaterThan(0);
      expect(bounds).toEqual({ x: 0, y: header!.height, width, height: height - header!.height });
    }).toPass({ timeout: 15000 });
  }
  await page.goto("/#/dev/wiki-specimen");
  await expect(page.locator(".town")).toHaveCount(0);
  await expect(page.locator(".reader-header")).toHaveCount(0);
});

test("实际绘制像素在上下文恢复后重现，二次丢失切到独立 L3", async ({ page }) => {
  await tier(page, "L2");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.townSamples = [];
    window.townFbos = 0;
    const proto = WebGL2RenderingContext.prototype,
      draw = proto.drawElements,
      create = proto.createFramebuffer;
    proto.createFramebuffer = function () {
      if ((this.canvas as HTMLCanvasElement).dataset.backend === "webgl2") window.townFbos++;
      return create.call(this);
    };
    // Read the real default framebuffer inside its draw task, before the compositor discards it.
    proto.drawElements = function (...args) {
      draw.apply(this, args);
      if (
        (this.canvas as HTMLCanvasElement).dataset.backend !== "webgl2" ||
        this.getParameter(this.DRAW_FRAMEBUFFER_BINDING)
      )
        return;
      const rgba = new Uint8Array(320 * 192 * 4);
      this.readPixels(
        (this.drawingBufferWidth - 320) >> 1,
        (this.drawingBufferHeight - 192) >> 1,
        320,
        192,
        this.RGBA,
        this.UNSIGNED_BYTE,
        rgba,
      );
      let sum = 0,
        square = 0;
      for (let i = 0; i < rgba.length; i += 4) {
        const lum = (rgba[i]! + 2 * rgba[i + 1]! + rgba[i + 2]!) / 4;
        sum += lum;
        square += lum * lum;
      }
      const mean = sum / (320 * 192);
      window.townSamples.push({ mean, variance: square / (320 * 192) - mean * mean });
    };
  });
  await page.goto(town);
  await page.waitForFunction(() => window.townSamples.length > 0);
  const before = await page.evaluate(() => {
    const gl = document.querySelector<HTMLCanvasElement>(".town canvas")!.getContext("webgl2")!;
    window.townGL = gl;
    window.townLoss = gl.getExtension("WEBGL_lose_context")!;
    const first = window.townSamples.at(-1)!;
    window.townSamples.length = 0;
    window.townLoss.loseContext();
    return first;
  });
  expect(before.mean).toBeGreaterThan(55);
  await expect(page.locator(cpuCanvas)).toBeVisible();
  await page.evaluate(() => window.townLoss.restoreContext());
  await expect(page.locator(glCanvas)).toBeVisible();
  await page.waitForFunction(() => window.townSamples.length > 0);
  const restored = await page.evaluate(() => window.townSamples.at(-1)!);
  expect(restored.mean).toBeGreaterThan(55);
  expect(restored.variance).toBeGreaterThan(250);
  expect(Math.abs(restored.mean - before.mean)).toBeLessThan(2);
  const allocated = await page.evaluate(() => window.townFbos);
  expect(allocated).toBeGreaterThanOrEqual(2);
  await page.mouse.move(680, 460);
  for (const dy of [-180, -120, -120, 320, 300, 110, -300]) {
    const count = await page.evaluate(() => window.townSamples.length);
    await page.mouse.wheel(0, dy);
    await page.waitForFunction((n) => window.townSamples.length > n, count);
  }
  expect(await page.evaluate(() => window.townFbos)).toBe(allocated);
  await page.evaluate(() => window.townGL.getExtension("WEBGL_lose_context")!.loseContext());
  await expect(page.locator(cpuCanvas)).toBeVisible();
  await expect(page.locator(".town-world")).toHaveAttribute("data-tier", "L3");
});

test("无输入 8 秒内停绘，同格移动保持休眠，隐藏和暂停同步停帧", async ({ page }) => {
  await monitor(page);
  await tier(page, "L2");
  await page.goto(town);
  await expect(page.locator(glCanvas)).toBeVisible();
  await page.mouse.move(501, 601);
  await expect.poll(() => pending(page)).toBe(1);
  await expect.poll(() => pending(page), { timeout: 8800, intervals: [200, 500] }).toBe(0);
  await expect(page.locator(".town-time output")).toHaveText("0.0 Hz");
  await page.mouse.move(502, 602);
  expect(await pending(page)).toBe(0);
  await page.mouse.move(548, 609);
  expect(await pending(page)).toBe(1);
  expect(await hidden(page, true)).toMatchObject({ frames: 0, timers: 0 });
  expect(await hidden(page, false)).toMatchObject({ frames: 1, timers: 0 });
  await page.keyboard.press("p");
  expect(await pending(page)).toBe(0);
  await expect(page.locator(".town-time output")).toHaveText("0.0 Hz");
});

test("跟随镜头停稳后，静止指针下的格子同步更新，微移仍保持休眠", async ({ page }) => {
  await monitor(page);
  await tier(page, "L3");
  await page.goto(town);
  await expect(page.locator(cpuCanvas)).toBeVisible();
  await page.keyboard.press("3");
  await page.mouse.move(720, 473);
  await expect.poll(() => pending(page)).toBe(1);
  await expect.poll(() => pending(page), { timeout: 8800, intervals: [200, 500] }).toBe(0);
  await page.mouse.move(721, 474);
  expect(await pending(page)).toBe(0);
  await page.mouse.move(760, 473);
  expect(await pending(page)).toBe(1);
});

test("L3 真画布可点击跨桥，减少动态效果时一次换镜即休眠", async ({ page }) => {
  await monitor(page);
  await tier(page, "L3");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`${town}?chapter=20`);
  await expect(page.locator(cpuCanvas)).toHaveAttribute("width", "1440");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Digit2");
  await expect.poll(() => pending(page)).toBe(0);
  const scaleRatio = 24.2 / DEFAULT_STROLL_METRES;
  const centerPx = { x: 720, y: 428 };
  const toPx = {
    x: Math.round(centerPx.x + (608 - centerPx.x) * scaleRatio),
    y: Math.round(centerPx.y + (585 - centerPx.y) * scaleRatio),
  };
  const deckBox = {
    x: Math.round(centerPx.x + (608 - centerPx.x) * scaleRatio) - 6,
    y: Math.round(centerPx.y + (545 - centerPx.y) * scaleRatio) - 6,
  };
  // Capture a high-detail 28x28 static landmark patch over the Act 5 crystal pool (east of hero, clear of walkers)
  const refOrigin = { x: 960, y: 500 };
  const expectedShiftX = centerPx.x - toPx.x;
  const expectedShiftY = centerPx.y - toPx.y;
  const sample = (refPatch?: readonly number[]) =>
    page.locator(cpuCanvas).evaluate(
      (node: HTMLCanvasElement, { center, to, deckPos, refPos, expShift, prevPatch }) => {
        const ctx = node.getContext("2d")!;
        const { data } = ctx.getImageData(0, 0, node.width, node.height);
        let sum = 0;
        for (let i = 0; i < data.length; i += 64) sum += data[i]! + data[i + 1]! + data[i + 2]!;
        // The overhead locator has a deep blue rim and a gold inner outline.
        function player(x: number, y: number) {
          const crop = ctx.getImageData(x - 28, y - 28, 56, 56).data;
          let blue = 0,
            gold = 0;
          for (let i = 0; i < crop.length; i += 4) {
            if (crop[i] === 54 && crop[i + 1] === 97 && crop[i + 2] === 144) blue++;
            if (crop[i] === 255 && crop[i + 1] === 222 && crop[i + 2] === 136) gold++;
          }
          return blue > 75 && gold > 150;
        }
        const patchSize = 28;
        const curRef = prevPatch
          ? []
          : Array.from(ctx.getImageData(refPos.x, refPos.y, patchSize, patchSize).data);
        let bestDx = 0;
        let bestDy = 0;
        let bestMae = Infinity;
        let unmovedMae = 0;
        if (prevPatch) {
          const stride = node.width * 4;
          const evalAt = (dx: number, dy: number) => {
            const ox = refPos.x + dx;
            const oy = refPos.y + dy;
            let diff = 0;
            for (let py = 0; py < patchSize; py += 2) {
              const rowBase = (oy + py) * stride + ox * 4;
              const refBase = py * patchSize * 4;
              for (let px = 0; px < patchSize; px += 2) {
                const a = rowBase + px * 4;
                const b = refBase + px * 4;
                diff +=
                  Math.abs(data[a]! - prevPatch[b]!) +
                  Math.abs(data[a + 1]! - prevPatch[b + 1]!) +
                  Math.abs(data[a + 2]! - prevPatch[b + 2]!);
              }
            }
            return diff / (14 * 14 * 3);
          };
          unmovedMae = evalAt(0, 0);
          for (let dy = expShift.y - 12; dy <= expShift.y + 12; dy++) {
            for (let dx = expShift.x - 12; dx <= expShift.x + 12; dx++) {
              const mae = evalAt(dx, dy);
              if (mae < bestMae) {
                bestMae = mae;
                bestDx = dx;
                bestDy = dy;
              }
            }
          }
        }
        const deck = ctx.getImageData(deckPos.x, deckPos.y, 12, 12).data;
        let luminous = 0;
        for (let i = 0; i < deck.length; i += 4)
          if (deck[i + 1]! > 209 && (deck[i + 2]! > 218 || deck[i]! > 236)) luminous++;
        return {
          mean: sum / ((data.length / 64) * 3),
          atCenter: player(center.x, center.y),
          atClick: player(to.x, to.y),
          refPatch: curRef,
          unmovedMae,
          bestDx,
          bestDy,
          bestMae,
          luminous,
        };
      },
      {
        center: centerPx,
        to: toPx,
        deckPos: deckBox,
        refPos: refOrigin,
        expShift: { x: expectedShiftX, y: expectedShiftY },
        prevPatch: refPatch ?? null,
      },
    );
  const before = await sample();
  expect(before.mean).toBeGreaterThan(60);
  expect(before.atCenter).toBe(true);
  expect(before.atClick).toBe(false);
  expect(before.luminous).toBe(0);
  await page.locator(cpuCanvas).click({ position: toPx });
  await expect.poll(() => pending(page)).toBeGreaterThan(0);
  await expect.poll(() => pending(page), { timeout: 15000 }).toBe(0);
  const settled = await sample(before.refPatch);
  expect(settled.unmovedMae).toBeGreaterThan(12);
  expect(settled.bestMae).toBeLessThan(6);
  expect(Math.abs(settled.bestDx - expectedShiftX)).toBeLessThanOrEqual(10);
  expect(Math.abs(settled.bestDy - expectedShiftY)).toBeLessThanOrEqual(10);
  expect(settled.atCenter).toBe(true);
  expect(settled.atClick).toBe(false);
  // Sample in the input task itself. Reduced motion would retire a spurious
  // wake-up on the next frame, before a separate Playwright poll could see it.
  const afterClick = await page.locator(cpuCanvas).evaluate((canvas, to) => {
    const box = canvas.getBoundingClientRect();
    canvas.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        pointerType: "mouse",
        clientX: box.left + to.x + 0.1,
        clientY: box.top + to.y + 0.1,
      }),
    );
    return window.townPending();
  }, toPx);
  expect(afterClick).toMatchObject({ frames: 0, timers: 0 });
  await page.keyboard.press("1");
  await expect(page.getByRole("button", { name: /1.*鸟瞰/ })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => pending(page), { timeout: 600, intervals: [25] }).toBe(0);
  await page.locator(".town-time button").last().click();
  await expect.poll(async () => (await sample()).mean).toBeLessThan(before.mean * 0.8);
  expect((await sample()).mean).toBeGreaterThan(10);
  await expect.poll(() => pending(page)).toBe(0);
});

test("L3 三维坐标俯视图昼夜往返像素不变", async ({ page }) => {
  await tier(page, "L3");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(town);
  const canvas = page.locator(cpuCanvas);
  await expect(canvas).toBeVisible();
  await expect(page.locator(".town-time output")).toHaveText("0.0 Hz");
  const toggle = page.locator(".town-time button").last();
  // Locator screenshots include the HUD above the canvas. Compare the same
  // pointer position, otherwise the theme button's hover state changes pixels.
  const capture = async () => {
    await page.mouse.move(4, 4);
    return canvas.screenshot({ animations: "disabled" });
  };
  await page.evaluate(() => document.fonts.ready);
  const initial = await capture();
  await toggle.click();
  expect((await capture()).equals(initial)).toBe(false);
  await toggle.click();
  expect((await capture()).equals(initial)).toBe(true);
});

test("20 次真实路由卸载释放上下文、监听、帧、计时器、观察器和槽位", async ({ page }) => {
  test.setTimeout(270000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await monitor(page);
  await tier(page, "L2");
  await page.goto(town);
  for (let i = 0; i < 20; i++) {
    if (i)
      await page.evaluate(() => {
        location.hash = "/dev/water-town";
      });
    await expect(page.locator(glCanvas)).toBeVisible();
    const counts = await page.evaluate(() => {
      window.townGL = document.querySelector<HTMLCanvasElement>(".town canvas")!.getContext("webgl2")!;
      return { slots: window.townSlots(), ...window.townPending() };
    });
    expect(counts).toMatchObject({ slots: 1, observers: 1, signals: 2 });
    await page.evaluate(() => {
      location.hash = "/dev/town-unmounted";
    });
    await expect(page.locator(".town")).toHaveCount(0);
    expect(
      await page.evaluate(() => ({
        slots: window.townSlots(),
        lost: window.townGL.isContextLost(),
        canvases: document.querySelectorAll("canvas").length,
        ...window.townPending(),
      })),
    ).toEqual({ slots: 0, lost: true, canvases: 0, frames: 0, timers: 0, signals: 0, observers: 0 });
  }
  expect(errors).toEqual([]);
});

async function openDepthProbe(page: Page) {
  await tier(page, "L2");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/town/webgl.ts*", async (route) => {
    const res = await route.fetch();
    const draw = "renderer.render(scene, cam);";
    const body = (await res.text()).replace(
      draw,
      draw +
        `
      if(window.townDepth?.scanning) return;
      window.townDepth={three:T,renderer,background,cam,frame,kit,draw:f=>panel(f,0,f.view.w,0,f.view.h)};`,
    );
    await route.fulfill({ response: res, body });
  });
  await page.goto(town);
  await page.waitForFunction(() => !!window.townDepth);
}
test("真实 GPU 上六档 PCF 的 65,536 个相位与直接读取 20 个角点逐位相等", async ({ page }) => {
  await openDepthProbe(page);
  const rows = await page.evaluate((source) => {
    const { three: T, renderer, cam } = window.townDepth;
    const gl = renderer.getContext();
    const kernel = source.slice(source.indexOf("float shadowTap"), source.indexOf("#define getShadow"));
    // Force the very same five taps through the original 20-fetch fallback.
    const direct = kernel
      .slice(kernel.indexOf("float townShadow"))
      .replace("townShadow", "directShadow")
      .replace("if(radius<=1.48)", "if(false)");
    if (!direct.includes("if(false)")) throw Error("PCF reference path was not selected");
    const data = Float32Array.from(
      { length: 2048 ** 2 },
      (_, i) => 0.5 + (((i * 139) % 317) - 158) / 2 ** 24,
    );
    const depths = new T.DataTexture(data, 2048, 2048, T.RedFormat, T.FloatType);
    depths.needsUpdate = true;
    const rt = new T.WebGLRenderTarget(256, 256, { depthBuffer: false });
    const scene = new T.Scene();
    const geometry = new T.PlaneGeometry(2, 2);
    const radius = { value: 0 };
    const material = new T.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: { raw: { value: depths }, r: radius },
      vertexShader: "void main(){gl_Position=vec4(position.xy,0.,1.);}",
      fragmentShader: `${kernel}
       ${direct}
       uniform highp sampler2D raw;
       uniform float r;
       void main(){
         vec4 coord=vec4((vec2(1024.5)+floor(gl_FragCoord.xy)/256.)/2048.,.5,1.);
         float ref=directShadow(raw,vec2(2048.),.93,0.,r,coord);
         float opt=townShadow(raw,vec2(2048.),.93,0.,r,coord);
         // Compare before quantization. Green also proves the probe rendered a non-flat field.
         gl_FragColor=vec4(float(floatBitsToUint(ref)!=floatBitsToUint(opt)),ref,opt,1.);
       }`,
    });
    const quad = new T.Mesh(geometry, material);
    quad.frustumCulled = false;
    scene.add(quad);
    const previous = renderer.getRenderTarget();
    const pixels = new Uint8Array(256 * 256 * 4);
    try {
      renderer.setRenderTarget(rt);
      return [0.65, 0.72, 0.914, 1.276, 1.48, 2.058].map((r) => {
        radius.value = r;
        renderer.render(scene, cam);
        gl.readPixels(0, 0, 256, 256, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let mismatches = 0;
        let varied = false;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] || pixels[i + 3] !== 255) mismatches++;
          if (pixels[i + 1] !== pixels[1]) varied = true;
        }
        return { r, mismatches, varied, error: gl.getError() };
      });
    } finally {
      renderer.setRenderTarget(previous);
      material.dispose();
      geometry.dispose();
      rt.dispose();
      depths.dispose();
    }
  }, steadyPCF);
  for (const row of rows) expect(row).toMatchObject({ mismatches: 0, varied: true, error: 0 });
});

test("真实 GPU 上 leafAt 的 1、2、4 次采样与原始四角插值逐位相等，边界外保持透明", async ({ page }) => {
  await openDepthProbe(page);
  const result = await page.evaluate((source) => {
    const { three: T, renderer, cam } = window.townDepth;
    const gl = renderer.getContext();
    // Non-square palette and logical grid. Give even fully transparent texels distinct RGB.
    const data = Uint8Array.from({ length: 37 * 29 * 4 }, (_, i) => {
      const x = Math.floor(i / 4) % 37;
      const y = Math.floor(i / (4 * 37));
      if (i % 4 === 3 && (x === 0 || x === 36 || y === 0 || y === 28)) return 0;
      return (i * 103 + x * y * 19) % 256;
    });
    const sheet = new T.DataTexture(data, 37, 29);
    sheet.needsUpdate = true;
    const rt = new T.WebGLRenderTarget(256, 256, { depthBuffer: false });
    const scene = new T.Scene();
    const geometry = new T.PlaneGeometry(2, 2);
    const material = new T.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: { raw: { value: sheet } },
      vertexShader: `varying vec2 leafGrid;
        void main(){leafGrid=vec2(26.,20.);gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader: `${source}
        uniform highp sampler2D raw;
        // Frozen four-fetch reference, independent of the production fast paths.
        vec4 directLeaf(sampler2D sheet,vec2 uv){
          vec2 p=uv*leafGrid-.5;
          vec2 w=edgeWeight(p);
          ivec2 size=textureSize(sheet,0);
          vec2 scale=vec2(size)/leafGrid;
          ivec2 lo=clamp(ivec2((floor(p)+.5)*scale),ivec2(0),size-1);
          ivec2 hi=clamp(ivec2((floor(p)+1.5)*scale),ivec2(0),size-1);
          return mix(mix(texelFetch(sheet,lo,0),texelFetch(sheet,ivec2(hi.x,lo.y),0),w.x),
                     mix(texelFetch(sheet,ivec2(lo.x,hi.y),0),texelFetch(sheet,hi,0),w.x),w.y);
        }
        int phase(float w){return w==0.?0:(w==1.?2:1);}
        void main(){
          // A 32px margin crosses every border. Subpixel offsets probe near-endpoint weights too.
          vec2 uv=(gl_FragCoord.xy-32.+vec2(1.,-1.)/4096.)/192.;
          vec4 ref=directLeaf(raw,uv),opt=leafAt(raw,uv);
          bool mismatch=any(notEqual(floatBitsToUint(ref),floatBitsToUint(opt)));
          vec2 w=edgeWeight(uv*leafGrid-.5);
          bool outside=any(notEqual(uv,clamp(uv,0.,1.)));
          int code=phase(w.x)+3*phase(w.y)+(outside?9:0);
          gl_FragColor=vec4(float(mismatch),float(code)/255.,opt.a,1.);
        }`,
    });
    const quad = new T.Mesh(geometry, material);
    quad.frustumCulled = false;
    scene.add(quad);
    const previous = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(rt);
      renderer.render(scene, cam);
      const pixels = new Uint8Array(256 * 256 * 4);
      gl.readPixels(0, 0, 256, 256, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      const inside = new Set<number>();
      const outside = new Set<number>();
      let mismatches = 0;
      let leaks = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] || pixels[i + 3] !== 255) mismatches++;
        const code = pixels[i + 1]!;
        const alpha = pixels[i + 2]!;
        if (code >= 9) {
          outside.add(code);
          if (alpha !== 0) leaks++;
        } else if (alpha > 0 && alpha < 255) inside.add(code);
      }
      return { mismatches, leaks, inside: inside.size, outside: outside.size, error: gl.getError() };
    } finally {
      renderer.setRenderTarget(previous);
      material.dispose();
      geometry.dispose();
      rt.dispose();
      sheet.dispose();
    }
  }, aaTexel + leafSampling);
  // 3 × 3 combinations of exact zero, interior and exact one, on both sides of the card.
  expect(result).toEqual({ mismatches: 0, leaks: 0, inside: 9, outside: 9, error: 0 });
});

test("静态投影只在窗口变化时重绘，风动叠加后的整张深度图与全量绘制逐位相同", async ({ page }) => {
  await openDepthProbe(page);
  const result = await page.evaluate(() => {
    const probe = window.townDepth;
    const { three: T, renderer, cam, kit, frame } = probe;
    probe.scanning = true;
    const sun = kit.solid.children.find(
      (o): o is import("three").DirectionalLight => o instanceof T.DirectionalLight,
    )!;
    const { x: w, y: h } = sun.shadow.mapSize;
    const rt = new T.WebGLRenderTarget(w, h, { depthBuffer: false });
    const quad = new T.PlaneGeometry(2, 2);
    const material = new T.ShaderMaterial({
      uniforms: { depthMap: { value: sun.shadow.map!.depthTexture } },
      vertexShader: "void main(){gl_Position=vec4(position.xy,0.,1.);}",
      fragmentShader: `uniform highp sampler2D depthMap;
        void main(){
          uint d=floatBitsToUint(texelFetch(depthMap,ivec2(gl_FragCoord.xy),0).r);
          gl_FragColor=vec4(uvec4(d,d>>8u,d>>16u,d>>24u)&uvec4(255u))/255.;
        }`,
    });
    const scene = new T.Scene();
    const mesh = new T.Mesh(quad, material);
    mesh.frustumCulled = false;
    scene.add(mesh);
    let statics = 0,
      dynamics = 0;
    for (const obj of kit.solid.children) {
      if (!(obj instanceof T.Mesh) || !obj.castShadow) continue;
      const before = obj.onBeforeShadow;
      obj.onBeforeShadow = function (...args) {
        if (kit.staticCasters.has(obj)) statics++;
        else dynamics++;
        before.apply(this, args);
      };
    }
    function sample(ambientTime: number, pan: number, reference = false) {
      statics = dynamics = 0;
      // One manual Three shadow update bypasses both the cache and blit.
      renderer.shadowMap.autoUpdate = !reference;
      renderer.shadowMap.needsUpdate = reference;
      probe.draw({ ...frame, ambientTime, view: { ...frame.view, x: frame.view.x + pan } });
      const data = new Uint8Array(w * h * 4);
      renderer.setRenderTarget(rt);
      renderer.render(scene, cam);
      renderer.readRenderTargetPixels(rt, 0, 0, w, h, data);
      renderer.setRenderTarget(null);
      return { statics, dynamics, depth: new Uint32Array(data.buffer) };
    }
    try {
      const first = sample(1, 100);
      const hit = sample(3, 100);
      const full = sample(3, 100, true);
      let changed = 0,
        mismatches = 0;
      for (let i = 0; i < w * h; i++) {
        if (first.depth[i] !== hit.depth[i]) changed++;
        if (full.depth[i] !== hit.depth[i]) mismatches++;
      }
      return {
        miss: first.statics,
        hit: hit.statics,
        full: full.statics,
        dynamic: hit.dynamics,
        changed,
        mismatches,
        error: renderer.getContext().getError(),
      };
    } finally {
      renderer.shadowMap.autoUpdate = true;
      rt.dispose();
      material.dispose();
      quad.dispose();
    }
  });
  expect(result.miss).toBeGreaterThan(0);
  expect(result.full).toBe(result.miss);
  expect(result.hit).toBe(0);
  expect(result.dynamic).toBeGreaterThan(0);
  expect(result.changed).toBeGreaterThan(0);
  expect(result.mismatches).toBe(0);
  expect(result.error).toBe(0);
});

async function inspectArt(page: Page, chapter: 15 | 28) {
  await openDepthProbe(page);
  const plot = plots.find((p) => p.n === chapter)!;
  const bellPivots = (["firstBell", "secondBell"] as const).map((name) => {
    const [col, row] = hangers[name];
    const p = attachment("bells", col, row);
    return { x: plot.x - 0.506 + p.x, z: plot.z + 0.624 + p.z };
  });
  return page.evaluate(
    ({ focus, unit, chapter, pressAnchor, bellPivots }) => {
      const probe = window.townDepth;
      const { kit, frame, renderer } = probe;
      const bells = chapter === 15;
      const legacyCutouts = (bells ? ["bells", "firstBell", "secondBell"] : ["press", "ram"]).filter((name) =>
        kit.solid.children.some((o) => "geometry" in o && (o as InstancedMesh).geometry.name === name),
      );
      type ZoneRecord = {
        rig: Object3D;
        batches: { mesh: InstancedMesh; changes: { index: number; piece: { parent?: Object3D } }[] }[];
      };
      const zones = (kit as unknown as { zones: Map<number | string, ZoneRecord> }).zones;
      const zone = zones.get(chapter)!;
      const staticBatches = zone.batches.filter((b) => b.changes.length === 0);
      const staticMesh = staticBatches[0]!.mesh;
      const hasAncestor = (node: Object3D | undefined, target: Object3D) => {
        let cur = node;
        while (cur) {
          if (cur === target) return true;
          cur = cur.parent ?? undefined;
        }
        return false;
      };
      const findBone = (tx: number, tz: number) =>
        zone.rig.children.find(
          (b) =>
            b.children.length > 0 && Math.abs(b.position.x - tx) < 0.02 && Math.abs(b.position.z - tz) < 0.02,
        )!;
      const findPiece = (bone: Object3D) => {
        for (const batch of zone.batches) {
          const hit = batch.changes.find((c) => hasAncestor(c.piece.parent, bone));
          if (hit) return { mesh: batch.mesh, index: hit.index };
        }
        return null;
      };

      probe.scanning = true;
      renderer.shadowMap.autoUpdate = false;
      const { w: width, h: height } = frame.view,
        z = width / (16.65 * unit);
      frame.view = { w: width, h: height, z, x: focus.x - width / (2 * z), y: focus.y - height / (2 * z) };
      const targets = bells
        ? bellPivots.map((p) => {
            const bone = findBone(p.x, p.z);
            return { bone, piece: findPiece(bone) };
          })
        : (() => {
            const bone = findBone(pressAnchor.x, pressAnchor.z);
            return [{ bone, piece: findPiece(bone) }];
          })();
      const frames = (bells ? [0, 0.028, 0.213, 0] : [0, 1 / 3, 0.43, 0]).map((progress) => {
        probe.draw({
          ...frame,
          focus: true,
          study: { chapter, act: bells ? 4 : 6, phase: bells ? 2 : 3, progress },
        });
        const baseY = staticMesh.visible ? staticMesh.instanceMatrix.array[13]! : null;
        if (bells) {
          return [
            baseY,
            ...targets.map((t) => {
              if (!t.piece?.mesh.visible) return null;
              const arr = t.piece.mesh.instanceMatrix.array;
              const o = t.piece.index * 16;
              const sx = Math.hypot(arr[o]!, arr[o + 1]!, arr[o + 2]!);
              return sx > 0 ? arr[o + 1]! / sx : 0;
            }),
          ];
        }
        const ram = targets[0]!.piece;
        return [baseY, ram?.mesh.visible ? ram.mesh.instanceMatrix.array[ram.index * 16 + 13]! : null];
      });
      return {
        legacyCutouts,
        staticCount: staticBatches.length,
        boundPieces: targets.filter((t) => t.piece !== null).length,
        frames,
      };
    },
    {
      focus: parkViews[chapter]!,
      unit: UNIT,
      chapter,
      pressAnchor: { x: plot.x + hammer.x, z: plot.z + hammer.z },
      bellPivots,
    },
  );
}

test("锻台锤头下压到砧面，立柱不移位，回升与回拨后没有碎片", async ({ page }) => {
  const { legacyCutouts, staticCount, boundPieces, frames } = await inspectArt(page, 28);
  expect(legacyCutouts).toEqual([]);
  expect(staticCount).toBeGreaterThan(0);
  expect(boundPieces).toBe(1);
  expect(frames[0]![0]).not.toBeNull();
  expect(frames[1]![0]).toBe(frames[0]![0]);
  expect(frames[0]![1]! - frames[1]![1]!).toBeCloseTo(ramStroke(1), 3);
  expect(frames[2]).toEqual(frames[0]);
  expect(frames[3]).toEqual(frames[0]);
});

test("首响钟沿不留碎片，两个钟体各自响应推演，回拖后支架与双钟严丝合缝", async ({ page }) => {
  const { legacyCutouts, staticCount, boundPieces, frames } = await inspectArt(page, 15);
  expect(legacyCutouts).toEqual([]);
  expect(staticCount).toBeGreaterThan(0);
  expect(boundPieces).toBe(2);
  expect(frames[0]![0]).not.toBeNull();
  expect(frames[1]![0]).toBe(frames[0]![0]);
  expect(frames[0]!.slice(1)).toEqual([0, 0]);
  expect(frames[1]![1]).toBeLessThan(-0.08);
  expect(frames[1]![2]).toBe(0);
  expect(frames[2]![2]).toBeGreaterThan(0.08);
  expect(frames[3]).toEqual(frames[0]);
});
test("十七桥双侧及桥头实机深度无纵向切身，玻璃栏前后木梁只遮住后方的靴子", async ({ page }) => {
  await openDepthProbe(page);
  const world = makeWorld();
  const samples = [];
  // Move into both limits with the same collision solver used by the keys.
  for (const b of crossings) {
    for (const side of [-1, 1]) {
      const end = b.span / 2;
      for (const k of [-end - 0.19, -end + 0.07, -end + 0.55, 0, end - 0.55, end - 0.07, end + 0.19]) {
        const p = point(b.x + (b.across ? k : 0), b.z + (b.across ? 0 : k));
        expect(clearSegment(world, p, p)).toBe(true);
        slide(world, p, b.across ? 0 : side * UNIT, b.across ? side * UNIT : 0);
        expect(clearSegment(world, p, p)).toBe(true);
        const x = east(p),
          z = south(p);
        const sample = { p, z, ground: supportHeight(x, z), side, rail: 0, heel: 0 };
        samples.push(sample);
        // Check the outer boot while walking along each parapet too.
        // At mid-stance its centre is one heel offset outside the torso.
        if (!b.across && k === 0) samples.push({ ...sample, heel: side * bootOffset });
      }
    }
  }
  // In addition to the two legal limits, deliberately place a pair of
  // boots just behind the lower rail to catch any clip-space depth bias.
  // Use x=8.2 on the matching [5.68, 8.47] south rail for the open foreground
  // sample (x=2.7, z=6.51 now sits directly under Guild Pavilion G5's 3D roof).
  for (const [x, z, rail] of [
    [2.7, 5.51, 1.23],
    [2.7, 5.94, 0.503],
    [8.2, 6.51, 0],
  ] as const) {
    const p = point(x, z);
    expect(clearSegment(world, p, p)).toBe(rail !== 0.503);
    samples.push({ p, z, ground: supportHeight(x, z), side: 0, rail, heel: 0 });
  }
  const results = await page.evaluate(
    ({ samples, scale, origin, sin, cos, units, beat, plantBeats, halfFloat }) => {
      const probe = window.townDepth;
      const { renderer, background, cam, frame, kit } = probe;
      const w = 192,
        h = 256,
        baseline = 24;
      // Crop in world coordinates at the original 2560px focus pitch.
      // The opaque pass (including its actual vertex and fragment shaders)
      // runs unchanged. No screenshot thresholds or colour assumptions.
      probe.scanning = true;
      renderer.shadowMap.autoUpdate = false;
      background.setSize(w, h);
      const read = (card: InstancedMesh, reset: boolean) => {
        renderer.setRenderTarget(background);
        renderer.setClearColor(0, 0);
        renderer.clear(true, reset, false);
        renderer.render(card, cam);
        const pixels =
          background.texture.type === halfFloat ? new Uint16Array(w * h * 4) : new Uint8Array(w * h * 4);
        renderer.readRenderTargetPixels(background, 0, 0, w, h, pixels);
        return pixels;
      };
      return samples.map(({ p, z, ground, side, rail, heel }) => {
        const role = side ? "maker" : "scholar";
        const card = kit.solid.children.find(
          (m) => "geometry" in m && (m as InstancedMesh).geometry.name === role,
        ) as InstancedMesh;
        Object.assign(frame.state.residents[side ? 1 : 0]!, { x: 0, y: 0 });
        const actor = frame.state.residents[side ? 0 : 1]!;
        Object.assign(actor, p, {
          face: side && !heel ? (side < 0 ? "left" : "right") : "down",
          walking: false,
          stride: 0,
        });
        kit.update(frame);
        actor.walking = !!side;
        actor.stride = beat * (heel ? (side > 0 ? 2 : 0) + plantBeats / 2 : 2.1);
        frame.view = {
          w,
          h,
          z: scale / units,
          x: p.x - (w * 0.5 * units) / scale,
          y: origin + (z * sin - ground * cos - (h - baseline) / scale) * units,
        };
        probe.draw(frame);
        // Compare the alpha mask accepted by the scene's Z buffer with the
        // same card drawn against clear depth. Solid wood must win every tap.
        const visible = read(card, false),
          full = read(card, true);
        const lower = (rail - 0.0455 - ground) * cos - (6.01 + 0.0485 - z) * sin;
        const upper = (rail + 0.0455 - ground) * cos - (6.01 - 0.0485 - z) * sin;
        let area = 0,
          split = 0,
          behind = 0,
          leaked = 0;
        for (let i = 3; i < full.length; i += 4) {
          if (!full[i]) continue;
          area++;
          const rise = (Math.floor(i / 4 / w) + 0.5 - baseline) / scale;
          if (!rail && rise > 0.4 && !visible[i]) split++;
          if (rail && rise > lower + 0.01 && rise < upper - 0.01) {
            behind++;
            if (visible[i]) leaked++;
          }
        }
        if (heel) {
          const col = Math.floor(w / 2 + heel * scale);
          const contact = 4 * (baseline * w + col) + 3;
          if (!full[contact] || !visible[contact]) throw Error(`No support on parapet side at ${p.x}`);
        }
        return { area, split, behind, leaked };
      });
    },
    {
      samples,
      halfFloat: HalfFloatType,
      scale: 2560 / 16.65,
      origin: point(0, 0).y,
      sin,
      cos,
      units: UNIT,
      beat: beatDistance("maker"),
      plantBeats,
    },
  );
  for (const [i, r] of results.entries()) {
    const name = JSON.stringify(samples[i]);
    expect(r.area, name).toBeGreaterThan(9000);
    expect(r.split, name).toBe(0);
    if (samples[i]!.rail) expect(r.behind, name).toBeGreaterThan(120);
    expect(r.leaked, name).toBe(0);
  }
});

test("两人四向交替承重，直行和斜切到转身临界角时鞋底像素都留在同一块木板上", async ({ page }) => {
  await openDepthProbe(page);
  const x = -14.8,
    z = -1.86;
  const results = await page.evaluate(
    ({ target, feet, units, scale, beats, bootOffset, plantBeats, halfFloat }) => {
      const probe = window.townDepth;
      const { renderer, background, cam, frame, kit } = probe;
      probe.scanning = true;
      renderer.shadowMap.autoUpdate = false;
      // Hold the camera and a spot on a flat cedar deck still. Draw only
      // the real actor instance, excluding both contact shade and dust.
      const w = 128,
        h = 112,
        baseline = 40;
      background.setSize(w, h);
      frame.view = {
        w,
        h,
        z: scale / units,
        x: target.x - (w * 0.5 * units) / scale,
        y: feet - ((h - baseline) * units) / scale,
      };
      probe.draw(frame);
      const samples = [];
      const pixels =
        background.texture.type === halfFloat ? new Uint16Array(7 * 5 * 4) : new Uint8Array(7 * 5 * 4);
      for (const [index, role] of ["maker", "scholar"].entries()) {
        const card = kit.solid.children.find((m) => (m as InstancedMesh).geometry?.name === role)!;
        const actor = frame.state.residents[index]!;
        const beat = beats[index]!;
        for (const [face, dx, dz] of [
          ["left", -1, 0],
          ["right", 1, 0],
          ["down", 0, 1],
          ["up", 0, -1],
          ["right", 0.8, 0.6],
          ["left", -0.8, -0.6],
          ["down", -0.6, 0.8],
          ["up", 0.6, -0.8],
          // Just inside the 1.25 heading hysteresis on either axis.
          ["right", 0.64, -Math.sqrt(1 - 0.64 ** 2)],
          ["left", -0.64, Math.sqrt(1 - 0.64 ** 2)],
          ["up", -0.77, -Math.sqrt(1 - 0.77 ** 2)],
          ["down", 0.77, Math.sqrt(1 - 0.77 ** 2)],
        ] as const) {
          for (const step of [0, 1]) {
            const side = face === "left" || face === "right";
            const offset = side ? 0 : (step ? 1 : -1) * bootOffset * units;
            const duration = side ? 2 : plantBeats;
            const centre = duration / 2;
            const place = (phase: number) =>
              Object.assign(actor, {
                face,
                walking: phase >= 0,
                stride: (step * 2 + phase) * beat,
                x: target.x - offset + (phase - centre) * dx * beat,
                y: target.y + (phase - centre) * dz * beat,
              });
            place(-0.04);
            kit.update(frame);
            for (let j = 0; j < 12; j++) {
              place((duration * j) / 12);
              kit.update(frame);
              renderer.setRenderTarget(background);
              renderer.setClearColor(0, 0);
              renderer.clear();
              renderer.render(card, cam);
              renderer.readRenderTargetPixels(background, w / 2 - 3, baseline - 2, 7, 5, pixels);
              let low = 5;
              for (let i = 3; i < pixels.length; i += 4)
                if (pixels[i]) {
                  low = Math.floor(i / 28);
                  break;
                }
              // The plant is on the pixel boundary in the centre of the crop.
              // At least one immediately adjacent pixel must be the sole.
              const centred = [2, 3].some((u) => pixels[4 * (2 * 7 + u) + 3]);
              samples.push({ role, face, dx, dz, step, j, low, centred });
            }
          }
        }
      }
      return samples;
    },
    {
      target: point(x, z),
      feet: point(0, z * sin - supportHeight(x, z) * cos).y,
      beats: [beatDistance("maker"), beatDistance("scholar")],
      bootOffset,
      plantBeats,
      units: UNIT,
      halfFloat: HalfFloatType,
      scale: 2560 / 16.65,
    },
  );
  expect(results).toHaveLength(576);
  // Row 2 is the first projected pixel above the planted point.
  expect(results.filter(({ low, centred }) => low !== 2 || !centred)).toEqual([]);
});

test("六院定位命中对应章节，离屏分区冻结，两个行走角色只更新 UV", async ({ page }) => {
  await tier(page, "L2");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/town/stage.ts*", async (route) => {
    const res = await route.fetch();
    await route.fulfill({
      response: res,
      body:
        (await res.text()) +
        "\nconst mount=mountStage;mountStage=(...args)=>window.townStage=mount(...args);\n",
    });
  });
  await page.route("**/town/webgl.ts*", async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(
      "kit.update(frame);",
      "kit.update(frame); window.townProbe={kit,frame};",
    );
    await route.fulfill({ response: res, body });
  });
  await page.goto(town);
  await page.waitForFunction(() => !!window.townProbe && !!window.townStage);
  const checks = await page.evaluate(
    (beat) => {
      const { kit, frame } = window.townProbe;
      const cards = kit.solid.children.filter((m) => "isInstancedMesh" in m) as InstancedMesh[];
      return ["maker", "scholar"].map((role, i) => {
        const geometry = cards.find((m) => m.geometry.name === role)!.geometry;
        const positions = geometry.getAttribute("position").array;
        const original = positions.slice();
        const actor = frame.state.residents[i]!,
          before = { ...actor };
        const result = [];
        for (const face of ["up", "down", "left", "right"] as const) {
          const seen = new Set<string>();
          for (let n = -1; n < 4; n++) {
            Object.assign(actor, { face, walking: n >= 0, stride: (n + 0.12) * beat[i]! });
            kit.update(frame);
            if (!positions.every((v, j) => v === original[j])) throw Error("顶点发生形变");
            const uv = geometry.getAttribute("uv");
            if (uv.getX(0) > uv.getX(1) !== (face === "left")) throw Error("只允许向左时镜像");
            seen.add([uv.getX(0), uv.getY(0), uv.getX(1)].join());
          }
          result.push(seen.size);
        }
        Object.assign(actor, before);
        kit.update(frame);
        return result;
      });
    },
    [beatDistance("maker"), beatDistance("scholar")],
  );
  expect(checks).toEqual([
    [5, 5, 5, 5],
    [5, 5, 5, 5],
  ]);
  for (const { num } of actAt(5).stops) {
    const id = num as 17 | 18 | 19 | 20 | 21 | 22;
    await page.evaluate((target) => window.townStage.select("focus", target), viewpoints[id]!);
    await page.waitForFunction((target) => {
      const { view: v } = window.townProbe.frame;
      return Math.hypot(v.x + v.w / (2 * v.z) - target.x, v.y + v.h / (2 * v.z) - target.y) < 0.1;
    }, viewpoints[id]);
    const stats = await page.evaluate((id) => {
      const { kit, frame } = window.townProbe;
      // A GPU draw can now contain several courts. Count each draw once
      // and check that its active spans really partition the submitted instances.
      const districts = new Set<number | string>();
      let shared = 0;
      const visible = kit.solid.children.filter((o) => {
        if (!o.visible) return false;
        const ranges: InstanceRange[] | undefined = o.userData.ranges;
        if (!ranges) return o.userData.zone === id;
        let total = 0;
        let present = false;
        for (const { first, count, zone } of ranges) {
          if (first === -1) continue;
          if (first !== total || count <= 0) throw Error("实例范围重叠或有空洞");
          total += count;
          if (zone !== undefined) districts.add(zone);
          if (zone === id) present = true;
        }
        if (!total || total !== (o as InstancedMesh).count) throw Error("可见数与提交数不符");
        if (present) shared++;
        return present;
      }).length;
      const operator = kit.solid.children.find(
        (o) => "geometry" in o && (o as InstancedMesh).geometry.name === "operator",
      ) as InstancedMesh;
      const posAttr = operator.geometry.getAttribute("position") as BufferAttribute;
      const before = posAttr.version;
      const savedTime = frame.state.time;
      frame.state.time = savedTime + 0.25;
      kit.update(frame);
      const updates = posAttr.version - before;
      frame.state.time = savedTime;
      kit.update(frame);
      return {
        visible,
        shared,
        districts: [...districts],
        operatorVisible: operator.visible,
        updates,
      };
    }, id);
    expect(stats.visible).toBeGreaterThan(2);
    expect(stats.shared).toBeGreaterThan(0);
    if (id === 17 || id === 22) {
      expect(stats.districts).not.toContain(id === 17 ? 22 : 17);
    }
    if (id === 20 || id === 22) {
      expect(stats.operatorVisible).toBe(id === 20);
      expect(stats.updates).toBe(Number(id === 20));
    }
  }
  await page.evaluate((target) => window.townStage.select("focus", target), destinations.cafe);
  await page.waitForFunction(() =>
    window.townProbe.kit.solid.children.some((o) => o.visible && o.userData.zone === "cafe"),
  );
  const all = await page.evaluate(() => {
    const { solid, air } = window.townProbe.kit;
    return [...solid.children, ...air.children]
      .filter((o) => o.visible && "geometry" in o)
      .map((o) => (o as InstancedMesh).geometry.name);
  });
  expect(all).toEqual(expect.arrayContaining(["gramophone", "cat"]));
  expect(all).not.toContain("gramophone:music");
  expect(all).not.toContain("reader");
});
test.describe("原生 2560×1440 实机", () => {
  test.use({ viewport: { width: 2560, height: 1440 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
  test.beforeEach(async ({ page }) => {
    await tier(page, "L2");
    await page.route("**/town/stage.ts*", async (route) => {
      const res = await route.fetch();
      await route.fulfill({
        response: res,
        body:
          (await res.text()) +
          "\nconst mount=mountStage;mountStage=(...args)=>window.townStage=mount(...args);\n",
      });
    });
    await page.addInitScript(() => {
      window.townSamples = [];
      const proto = WebGL2RenderingContext.prototype,
        draw = proto.drawElements;
      proto.drawElements = function (...args) {
        draw.apply(this, args);
        if (
          (this.canvas as HTMLCanvasElement).dataset.backend !== "webgl2" ||
          this.getParameter(this.DRAW_FRAMEBUFFER_BINDING)
        )
          return;
        const w = this.drawingBufferWidth,
          h = this.drawingBufferHeight;
        function sample(gl: WebGL2RenderingContext, x: number, y: number, width: number, height: number) {
          const pixels = new Uint8Array(width * height * 4);
          gl.readPixels(x, h - y - height, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          let sum = 0,
            square = 0,
            detail = 0,
            prev = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            const l = pixels[i]! * 0.213 + pixels[i + 1]! * 0.715 + pixels[i + 2]! * 0.072;
            sum += l;
            square += l * l;
            if (i % (4 * width)) detail += Math.abs(l - prev);
            prev = l;
          }
          const n = width * height,
            mean = sum / n;
          return { mean, variance: square / n - mean * mean, detail: detail / n };
        }
        // North coping and bed outside the projected silhouette of cell (0,0).
        // At focus, 1 m = w/16.65 pixels. y points down in the canvas.
        const X = Math.round(w / 2 + ((3.075 - 4.37) * w) / 16.65);
        const Y = (p: number) => Math.round(h / 2 + ((p - 1.3) * w) / 16.65);
        const points = [
          sample(this, X - 14, Y(-0.376), 28, 13),
          sample(this, X - 63, Y(0.308), 18, 25),
          sample(this, 1883, 612, 29, 25),
        ];
        for (const x of [0, w - 165]) for (const y of [0, h - 165]) points.push(sample(this, x, y, 165, 165));
        window.townSamples.push(...points);
      };
    });
    await page.goto(town);
    await expect(page.locator(glCanvas)).toHaveAttribute("width", "2560");
    await page.waitForFunction(() => window.townSamples.length >= 7);
  });
  async function measure(page: Page) {
    await page.waitForFunction(() => window.townSamples.length >= 7);
    return page.evaluate(
      () => window.townSamples.slice(-7) as { mean: number; variance: number; detail: number }[],
    );
  }
  test("三个像素气泡在悬停时高亮，移开后还原", async ({ page }) => {
    const box = await page.locator(glCanvas).boundingBox();
    const scale = box!.width / (DEFAULT_STROLL_METRES * UNIT);
    for (const role of ["operator", "researcher", "cat"] as const) {
      const anchor = stationAt(role);
      const feet = point(anchor.x, anchor.z * sin - anchor.y * cos);
      const x = box!.x + box!.width / 2 + (feet.x - center.x) * scale;
      const head =
        box!.y + box!.height / 2 + (feet.y - center.y - companions.frames[role].height * UNIT) * scale;
      const clip = { x: Math.round(x - 38), y: Math.round(head - 76), width: 76, height: 74 };
      const capture = () => page.screenshot({ clip });
      const whitePixels = (png: Buffer) =>
        page.evaluate(
          async (url) => {
            const image = new Image();
            image.src = url;
            await image.decode();
            const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
            ctx.drawImage(image, 0, 0);
            const { data } = ctx.getImageData(0, 0, image.width, image.height);
            let count = 0;
            for (let i = 0; i < data.length; i += 4)
              if (Math.min(data[i]!, data[i + 1]!, data[i + 2]!) > 210) count++;
            return count;
          },
          `data:image/png;base64,${png.toString("base64")}`,
        );
      const move = async (x: number, y: number) => {
        await page.evaluate(() => {
          window.townSamples.length = 0;
        });
        await page.mouse.move(x, y);
        await measure(page);
      };
      const idle = await capture();
      const visible = await whitePixels(idle);
      await move(x, head + (role === "cat" ? 14 : 25));
      const active = await capture();
      expect(active.equals(idle)).toBe(false);
      expect(await whitePixels(active), role).toBeGreaterThan(Math.max(450, visible * 1.2));
      await move(1, 1);
      expect((await capture()).equals(idle)).toBe(true);
    }
  });
  test("熄灭边缘晶块降低独立池壁及河床取样亮度，复亮后恢复", async ({ page }) => {
    await page.locator(".town-time button").last().click();
    await page.waitForFunction(() => window.townSamples.length >= 14);
    await page.evaluate((target) => {
      window.townSamples.length = 0;
      window.townStage.select("focus", target);
    }, viewpoints[18]!);
    const on = await measure(page);
    const set = async (active: boolean) => {
      await page.evaluate((v) => {
        window.townSamples.length = 0;
        window.townStage.setCrystalActive(0, v);
      }, active);
      return measure(page);
    };
    const off = await set(false),
      relit = await set(true);
    console.log(
      "wall / riverbed / control",
      [on, off, relit].map((v) => v.slice(0, 3).map((p) => p.mean.toFixed(2))),
    );
    for (const i of [0, 1]) {
      expect(on[i]!.mean - off[i]!.mean).toBeGreaterThan(6);
      expect(relit[i]!.mean).toBeCloseTo(on[i]!.mean, 1);
    }
    expect(on[2]!.mean).toBeCloseTo(off[2]!.mean, 1);
  });
  test("三档实景四角有明度、空间方差和高频细节", async ({ page }) => {
    for (const key of ["1", "2", "3"]) {
      await page.evaluate(() => {
        window.townSamples.length = 0;
      });
      await page.keyboard.press(key);
      const corners = (await measure(page)).slice(3);
      console.log(
        "lens",
        key,
        corners.map((q) => [q.mean, q.variance, q.detail].map((n) => +n.toFixed(2))),
      );
      const minDetail = key === "3" ? 0.65 : 1.1;
      for (const p of corners) {
        expect(p.mean).toBeGreaterThan(18);
        expect(p.variance).toBeGreaterThan(65);
        expect(p.detail).toBeGreaterThan(minDetail);
      }
    }
  });
});

test("2K 驻足逐座核验 8 座行会亭与 22 座故事地标纯 3D 实景，无旧 2D 纸片锚点与退役图集请求", async ({
  page,
}) => {
  const retiredAssets: string[] = [];
  page.on("request", (req) => {
    if (/storybook-(buildings|wonders)-v3\.webp|wayfinding-pavilion-v2\.webp/i.test(req.url()))
      retiredAssets.push(req.url());
  });
  await openDepthProbe(page);
  const structures = [
    ...GUILD_PAVILIONS.map((p) => ({
      id: p.id,
      x: p.x,
      z: p.z,
      w: p.width,
      d: p.depth,
      p: point(p.x, p.z),
      ground: meadowHeight(p.x, p.z),
    })),
    ...STORYBOOK_LANDMARKS.map((l) => ({
      id: l.id,
      x: l.x,
      z: l.z,
      w: l.footprintW,
      d: l.footprintD,
      p: point(l.x, l.z),
      ground: meadowHeight(l.x, l.z),
    })),
  ];
  const report = await page.evaluate(
    ({ structures, scale, origin, sin, cos, units }) => {
      const probe = window.townDepth;
      const { renderer, background, frame, kit } = probe;
      const retiredCutouts = ["wiki_lectern", "param_valve", "archive_board"].filter((name) =>
        kit.solid.children.some((m) => "geometry" in m && (m as InstancedMesh).geometry.name === name),
      );
      const solidMeshes = kit.solid.children.filter((m) => "isInstancedMesh" in m) as InstancedMesh[];
      const w = 192,
        h = 192;
      probe.scanning = true;
      renderer.shadowMap.autoUpdate = false;
      background.setSize(w, h);
      const checked = structures.map((s) => {
        frame.view = {
          w,
          h,
          z: scale / units,
          x: s.p.x - (w * 0.5 * units) / scale,
          y: origin + (s.z * sin - s.ground * cos - (h * 0.55) / scale) * units,
        };
        probe.draw(frame);
        let instances = 0;
        const rx = s.w * 0.5 + 0.9;
        const rz = s.d * 0.5 + 0.9;
        for (const mesh of solidMeshes) {
          if (!mesh.visible) continue;
          const arr = mesh.instanceMatrix.array;
          for (let i = 0; i < mesh.count; i++) {
            const o = i * 16;
            const mx = arr[o + 12]!;
            const my = arr[o + 13]!;
            const mz = arr[o + 14]!;
            if (Math.abs(mx - s.x) <= rx && Math.abs(mz - s.z) <= rz && my > s.ground - 0.25) instances++;
          }
        }
        return { id: s.id, instances };
      });
      return { retiredCutouts, checked };
    },
    { structures, scale: 2560 / 16.65, origin: point(0, 0).y, sin, cos, units: UNIT },
  );
  expect(retiredAssets).toEqual([]);
  expect(report.retiredCutouts).toEqual([]);
  expect(report.checked).toHaveLength(structures.length);
  expect(report.checked.filter((r) => r.instances < 2)).toEqual([]);
});

test.describe("单源几何", () => {
  test.use({ viewport: { width: 2560, height: 1440 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
  test("2K 晶格池与港湾的 FP32 世界格和内联水波逐像素相同，卸载回收诊断与上下文", async ({ page }) => {
    await tier(page, "L0");
    await page.route("**/town/webgl.ts*", async (route) => {
      const res = await route.fetch();
      const draw = "renderer.render(water.scene, cam);";
      const body = (await res.text())
        .replace(
          "renderer.dispose();",
          `window.townReleased={programs:renderer.info.programs.length,...renderer.info.memory};
           renderer.dispose();`,
        )
        .replace(
          draw,
          `
        const cells=water.scene.children[0].material.uniforms.useGrid;
        if (window.inlineWaves) cells.value=false;
        ${draw}
        window.compareWaves=(view,night,t)=>{
          const gl=renderer.getContext();
          function read(inline){
            window.inlineWaves=inline;
            panel({...frame,view,night,ambientTime:t},0,view.w,0,view.h);
            if (cells.value===inline) throw Error("Expected both cached and inline water");
            const pixels=new Float32Array(view.w*view.h*4);
            renderer.setRenderTarget(main);
            gl.readPixels(0,0,view.w,view.h,gl.RGBA,gl.FLOAT,pixels);
            renderer.setRenderTarget(null);
            if(gl.getError()!==gl.NO_ERROR) throw Error("Cannot read HDR pixels");
            return new Uint32Array(pixels.buffer);
          }
          try {
            const cached=read(false), direct=read(true);
            let changed=0;
            for(let i=0;i<cached.length;i++) if(cached[i]!==direct[i]) changed++;
            return changed;
          } finally { delete window.inlineWaves; }
        };`,
        );
      await route.fulfill({ response: res, body });
    });
    await page.goto(`${town}?perf=1`);
    await page.waitForFunction(() => !!window.compareWaves);
    expect(await page.evaluate(() => "__TOWN_PERF__" in window)).toBe(true);
    const attrs = await page.evaluate(() => {
      const gl = document.querySelector<HTMLCanvasElement>(".town canvas")!.getContext("webgl2")!;
      window.townGL = gl;
      return gl.getContextAttributes();
    });
    expect(attrs).toMatchObject({ depth: false, stencil: false });
    for (const [chapter, mode, night, t] of [
      [18, "focus", false, 2.37],
      [40, "stroll", true, 3.125],
    ] as const) {
      const camera = new Camera();
      camera.resize(2560, 1384);
      camera.select(mode, parkViews[chapter]);
      camera.finish();
      expect(
        await page.evaluate(({ view, night, t }) => window.compareWaves(view, night, t), {
          view: camera.view,
          night,
          t,
        }),
      ).toBe(0);
    }
    await page.evaluate(() => {
      location.hash = "/dev/town-unmounted";
    });
    await expect(page.locator(".town")).toHaveCount(0);
    expect(await page.evaluate(() => window.townReleased)).toMatchObject({
      programs: 0,
      geometries: 0,
      textures: 0,
    });
    expect(await page.evaluate(() => window.townGL.isContextLost() && !("__TOWN_PERF__" in window))).toBe(
      true,
    );
  });
  test("2K 鸟瞰、漫游和八幕驻足在昼夜切换时逐像素深度相同", async ({ page }) => {
    await page.route("**/town/webgl.ts*", async (route) => {
      const res = await route.fetch();
      const hook = "renderer.setScissorTest(false);";
      // WebGL cannot read a depth attachment directly. Pack the unmodified
      // float bits into an RGBA8 target and compare both passes before grading.
      const pack = `
      uniform sampler2D depthMap;
      void main(){
        uint d = floatBitsToUint(texelFetch(depthMap, ivec2(gl_FragCoord.xy), 0).r);
        gl_FragColor = vec4(uvec4(d,d>>8u,d>>16u,d>>24u)&uvec4(255u)) / 255.;
      }`;
      const body = (await res.text()).replace(
        hook,
        hook +
          `
      window.readDepth=(view,night)=>{
        panel({...frame,view,night,focus:view.focus},0,view.w,0,view.h);
        const raw=target(false,false);
        raw.setSize(view.w,view.h);
        const shader=post(${JSON.stringify(pack)},background);
        function read(input){
          shader.uniforms.depthMap.value=input.depthTexture;
          pass(raw,shader);
          const data=new Uint8Array(view.w*view.h*4);
          renderer.readRenderTargetPixels(raw,0,0,view.w,view.h,data);
          renderer.setRenderTarget(null);
          return new Uint32Array(data.buffer);
        }
        const images=[read(background),read(main)];
        raw.dispose();
        shader.dispose();
        return images;
      };`,
      );
      await route.fulfill({ response: res, body });
    });
    await page.goto(town);
    await page.waitForFunction(() => Boolean(window.readDepth));
    const cameras = ["overview", "stroll", 3, 5, 11, 13, 18, 28, 30, 40] as const;
    for (const key of cameras) {
      const camera = new Camera();
      camera.resize(2560, 1384);
      if (typeof key === "number") camera.select("focus", parkViews[key]);
      else camera.select(key);
      camera.finish();
      const samples = await page.evaluate(
        (view) => {
          const day = window.readDepth(view, false);
          const night = window.readDepth(view, true);
          return day.map((pixels, k) => {
            let changed = 0,
              covered = 0;
            const values = new Float32Array(pixels.buffer);
            for (let i = 0; i < values.length; i++) {
              if (values[i]! > 0 && values[i]! < 1) covered++;
              if (pixels[i] !== night[k]![i]) changed++;
            }
            return { changed, covered };
          });
        },
        { ...camera.view, focus: camera.mode === "focus" },
      );
      for (const s of samples) {
        expect(s.covered, String(key)).toBeGreaterThan(1_000_000);
        expect(s.changed, String(key)).toBe(0);
      }
    }
  });
});

test("八幕全部 37 站像素匠人实机 WebGL2 昼夜着色明亮无死黑、无建筑器械穿模且零旧随从重复体", async ({
  page,
}) => {
  await page.route("**/town/webgl.ts*", async (route) => {
    const res = await route.fetch();
    const hook = "renderer.setScissorTest(false);";
    const body = (await res.text()).replace(
      hook,
      hook +
        `
      if (!window.townNpcAudit?.busy) {
        window.townNpcAudit = {
          renderer,
          background,
          cam,
          frame,
          kit,
          draw: (f) => panel(f, 0, f.view.w, 0, f.view.h),
        };
      }`,
    );
    await route.fulfill({ response: res, body });
  });

  await page.goto("/#/journey?free=1");
  await page.waitForFunction(() => {
    const audit = (window as unknown as { townNpcAudit?: { kit: Kit } }).townNpcAudit;
    if (!audit) return false;
    const bodyMesh = audit.kit.solid.children
      .filter((c) => c.type === "Group")
      .flatMap((g) => g.children)
      .find(
        (c) => "isInstancedMesh" in c && (c as InstancedMesh).geometry?.name === "npc:paperdoll-instanced",
      ) as InstancedMesh | undefined;
    return Boolean(bodyMesh && bodyMesh.count >= 30);
  });

  const expectedDynamicCount = NPC_STATIONS.filter((s) => !s.existingBody).length;
  const seatTargets = VALLEY_SEAT_ANCHORS.map((s) => ({
    label: `seat:${s.id}`,
    wx: s.hipX,
    wy: s.hipY,
    wz: s.hipZ,
  }));
  const report = await page.evaluate(
    ({ halfFloat, scale, origin, sin, cos, units, seats }) => {
      type NpcAuditWindow = Window & {
        townNpcAudit: {
          busy?: boolean;
          renderer: WebGLRenderer;
          background: WebGLRenderTarget;
          cam: OrthographicCamera;
          frame: Frame;
          kit: Kit & { cutPaper: Set<unknown> };
          draw: (f: Frame) => void;
        };
      };
      const probe = (window as unknown as NpcAuditWindow).townNpcAudit;
      const { renderer, background, cam, frame, kit } = probe;
      probe.busy = true;
      renderer.shadowMap.autoUpdate = true;

      // Park hero & patrol scholar away from all 8 Enclaves, and sample during active idle-recipe time (t=2.9s)
      Object.assign(frame.state.residents[0]!, { x: 800, y: 1120, walking: false, path: [] });
      Object.assign(frame.state.residents[1]!, { x: 820, y: 1120, walking: false, path: [] });
      frame.state.time = 2.9;
      const sampleFrame = { ...frame, ambientTime: 2.9, shiba: undefined, reduced: false, study: undefined };
      probe.draw(sampleFrame);

      const bodyMesh = kit.solid.children
        .filter((c) => c.type === "Group")
        .flatMap((g) => g.children)
        .find(
          (c) => "isInstancedMesh" in c && (c as InstancedMesh).geometry?.name === "npc:paperdoll-instanced",
        ) as InstancedMesh;
      const seatMesh =
        (kit.solid.children.find(
          (c): c is Mesh => "isMesh" in c && (c as Mesh).geometry?.name === "seats:merged_atlas",
        ) as Mesh | undefined) ?? null;
      const shibaMesh =
        kit.solid.children.find(
          (c): c is Mesh => "isMesh" in c && (c as Mesh).geometry?.name === "npc:shiba_xiao_chai",
        ) ?? null;

      const w = 160;
      const h = 224;
      renderer.setSize(w, h, false);
      background.setSize(w, h);
      const isHalf = background.texture.type === halfFloat;
      // IEEE 754 binary16 -> float32 -> sRGB 0..255
      const halfToSrgb255 = (bits: number) => {
        const e = (bits >> 10) & 0x1f;
        const m = bits & 0x3ff;
        const sign = bits & 0x8000 ? -1 : 1;
        let lin = 0;
        if (e === 0) lin = sign * 2 ** -14 * (m / 1024);
        else if (e < 31) lin = sign * 2 ** (e - 15) * (1 + m / 1024);
        if (lin <= 0) return 0;
        const srgb = lin <= 0.0031308 ? 12.92 * lin : 1.055 * lin ** (1 / 2.4) - 0.055;
        return Math.min(255, Math.max(0, Math.round(srgb * 255)));
      };

      const readMask = (mesh: Mesh, clearDepth: boolean) => {
        renderer.setRenderTarget(background);
        renderer.setClearColor(0, 0);
        renderer.clear(true, clearDepth, false);
        renderer.render(mesh, cam);
        const buf = isHalf ? new Uint16Array(w * h * 4) : new Uint8Array(w * h * 4);
        renderer.readRenderTargetPixels(background, 0, 0, w, h, buf);
        return buf;
      };

      const rotationViolations: string[] = [];
      const instArr = bodyMesh.instanceMatrix.array as Float32Array;
      const npcTargets: {
        label: string;
        mesh: Mesh;
        wx: number;
        wy: number;
        wz: number;
        baseline: number;
        minFullPx: number;
        minVisRatio: number;
        minPorcelainLuma: number;
        minBasaltLuma: number;
      }[] = [];
      for (let idx = 0; idx < bodyMesh.count; idx++) {
        const off = idx * 16;
        if (Math.abs(instArr[off + 1]!) > 1e-6 || Math.abs(instArr[off + 4]!) > 1e-6) {
          rotationViolations.push(`npc#${idx} m01=${instArr[off + 1]} m10=${instArr[off + 4]}`);
        }
        npcTargets.push({
          label: `npc#${idx}`,
          mesh: bodyMesh,
          wx: instArr[off + 12]!,
          wy: instArr[off + 13]!,
          wz: instArr[off + 14]!,
          baseline: 28,
          minFullPx: 3500,
          minVisRatio: 0.93,
          minPorcelainLuma: 48,
          minBasaltLuma: 30,
        });
      }

      const targets = [
        ...npcTargets,
        ...(seatMesh
          ? seats.map((s) => ({
              label: s.label,
              mesh: seatMesh,
              wx: s.wx,
              wy: s.wy,
              wz: s.wz,
              baseline: 88,
              minFullPx: 2600,
              minVisRatio: s.label === "seat:seat-a1-bench-read" ? 0.6 : 0.88,
              minPorcelainLuma: 46,
              minBasaltLuma: 28,
            }))
          : []),
        ...(shibaMesh
          ? [
              {
                label: "npc:shiba_xiao_chai",
                mesh: shibaMesh,
                wx: shibaMesh.position.x,
                wy: shibaMesh.position.y,
                wz: shibaMesh.position.z,
                baseline: 36,
                minFullPx: 900,
                minVisRatio: 0.55,
                minPorcelainLuma: 48,
                minBasaltLuma: 28,
              },
            ]
          : []),
      ];

      const failures: string[] = [];
      let dayNightAlphaDiff = 0;

      for (const target of targets) {
        const { mesh, label, baseline, wx, wy, wz } = target;
        const view: View = {
          w,
          h,
          z: scale / units,
          x: 3100 + wx * units - (w * 0.5 * units) / scale,
          y: origin + (wz * sin - wy * cos - (h - baseline) / scale) * units,
        };

        let dayAlpha: Uint8Array | null = null;
        for (const night of [false, true]) {
          probe.draw({ ...sampleFrame, view, night });
          if (Math.abs(mesh.rotation.z) > 1e-9) {
            rotationViolations.push(`${label} rotZ=${mesh.rotation.z}`);
          }
          const accepted = readMask(mesh, false);
          const unoccluded = readMask(mesh, true);
          const alphaMask = new Uint8Array(w * h);

          let fullPx = 0;
          let visPx = 0;
          let lumaSum = 0;
          let pitchBlackPx = 0;

          for (let i = 0; i < w * h; i++) {
            const aFull = unoccluded[i * 4 + 3]!;
            if (!aFull) continue;
            alphaMask[i] = 1;
            fullPx++;
            const aVis = accepted[i * 4 + 3]!;
            if (!aVis) continue;
            visPx++;
            const r = isHalf ? halfToSrgb255(accepted[i * 4]!) : accepted[i * 4]!;
            const g = isHalf ? halfToSrgb255(accepted[i * 4 + 1]!) : accepted[i * 4 + 1]!;
            const b = isHalf ? halfToSrgb255(accepted[i * 4 + 2]!) : accepted[i * 4 + 2]!;
            const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            lumaSum += luma;
            if (Math.max(r, g, b) < 16) pitchBlackPx++;
          }

          if (!dayAlpha) {
            dayAlpha = alphaMask;
          } else {
            for (let i = 0; i < w * h; i++) {
              if (dayAlpha[i] !== alphaMask[i]) dayNightAlphaDiff++;
            }
          }

          const visRatio = fullPx > 0 ? visPx / fullPx : 0;
          const meanLuma = visPx > 0 ? lumaSum / visPx : 0;
          const deadRatio = visPx > 0 ? pitchBlackPx / visPx : 1;
          const minMean = night ? target.minBasaltLuma : target.minPorcelainLuma;

          if (
            fullPx < target.minFullPx ||
            visRatio < target.minVisRatio ||
            meanLuma < minMean ||
            deadRatio > 0.01
          ) {
            failures.push(
              `${label}@(${wx.toFixed(2)},${wz.toFixed(2)}) ${night ? "basalt" : "porcelain"}: full=${fullPx} visRatio=${visRatio.toFixed(3)} meanLuma=${meanLuma.toFixed(1)} deadRatio=${deadRatio.toFixed(3)}`,
            );
          }
        }
      }

      return {
        cutPaperSize: kit.cutPaper.size,
        dynamicMeshCount: bodyMesh.count,
        seatMeshCount: seatMesh ? seats.length : 0,
        hasShiba: Boolean(shibaMesh),
        rotationViolations,
        dayNightAlphaDiff,
        failures,
      };
    },
    {
      halfFloat: HalfFloatType,
      scale: 2560 / 16.65,
      origin: point(0, 0).y,
      sin,
      cos,
      units: UNIT,
      seats: seatTargets,
    },
  );

  expect(report.cutPaperSize).toBe(0);
  expect(report.dynamicMeshCount).toBe(expectedDynamicCount);
  expect(report.seatMeshCount).toBe(10);
  expect(report.hasShiba).toBe(true);
  expect(report.rotationViolations).toEqual([]);
  expect(report.dayNightAlphaDiff).toBe(0);
  expect(report.failures).toEqual([]);
});
