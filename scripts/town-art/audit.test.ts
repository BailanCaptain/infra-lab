/// <reference lib="dom" />
import { existsSync, readFileSync } from "node:fs";
import { type Browser, chromium } from "@playwright/test";
import { expect, it } from "vitest";
import { COLS, index, ROWS, TILE } from "../../src/sim/town/world";
import {
  companions,
  foliage,
  ground,
  heelRows,
  surfaces,
  tech,
  walkCycles,
  workshops,
} from "../../src/viz2d/town/texels";
import { coverage, survey } from "./audit";

const garden = coverage();

function slidingNaturalMinimum(natural: Uint8Array, width: number, height: number) {
  const integral = new Uint32Array((COLS + 1) * (ROWS + 1));
  const sum = (x: number, y: number) => integral[(COLS + 1) * y + x]!;
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++)
      integral[(y + 1) * (COLS + 1) + x + 1] =
        sum(x + 1, y) + sum(x, y + 1) - sum(x, y) + Number(natural[index(x, y)]! >= (TILE * TILE) / 2);
  let minimum = 1;
  let windows = 0;
  for (let y = 0; y <= ROWS - height; y++)
    for (let x = 0; x <= COLS - width; x++) {
      const share =
        (sum(x + width, y + height) - sum(x, y + height) - sum(x + width, y) + sum(x, y)) / (width * height);
      if (share < minimum) minimum = share;
      windows++;
    }
  return { windows, minimum };
}

it.each([
  [158, 107],
  [250, 169],
  [610, 414],
])("中景与鸟瞰 %i×%i 格滑窗绿植活水 >= 48%", (w, h) => {
  const a = survey(garden, w, h);
  expect(a.windows).toBe((COLS - w + 1) * (ROWS - h + 1));
  expect(a.minimum).toBeGreaterThanOrEqual(0.48);
});
// Commit 8bbbff3 added enclosed Shangri-La courtyard flagstones (Act 1 & Act 6) while keeping
// full-park natural coverage at ~82% and all neighborhood/pan/overview windows >= 48%.
it.each([
  [83, 54, 0.34],
  [83, 56, 0.35],
  [83, 62, 0.35],
  [129, 83, 0.43],
  [129, 87, 0.44],
])("驻足与漫游院落内景 %i×%i 格滑窗保持庭院绿植下限 (>= %f)", (w, h, floor) => {
  const a = slidingNaturalMinimum(garden.natural, w, h);
  expect(a.windows).toBe((COLS - w + 1) * (ROWS - h + 1));
  expect(a.minimum).toBeGreaterThanOrEqual(floor);
});
it("全园自然绿植活水肌底 >= 80%", () => {
  const total = survey(garden, COLS, ROWS);
  expect(total.minimum).toBeGreaterThanOrEqual(0.8);
});
it("拒绝大块铺装及活水不足", () => {
  const m = structuredClone(garden);
  m.natural.fill(0, 0, COLS * 110);
  expect(() => survey(m, 158, 107)).toThrow(/绿植活水/);
  for (const step of [1, COLS]) {
    const map = structuredClone(garden);
    for (let i = 0; i < 6; i++) map.paving[i * step] = TILE * TILE;
    expect(() => survey(map, 158, 107)).toThrow(/硬石/);
  }
});
it("六张无损运行时图集总量为 80–950 KB", () => {
  let size = 0;
  for (const name of ["foliage", "surfaces", "companions", "ground", "tech", "workshops"]) {
    const image = readFileSync(`src/content/town/${name}.webp`);
    expect(image.includes("VP8L")).toBe(true);
    size += image.length;
  }
  expect(size).toBeGreaterThanOrEqual(80_000);
  expect(size).toBeLessThanOrEqual(950_000);
});

async function launchDecoderBrowser(): Promise<Browser | null> {
  const bundled = chromium.executablePath();
  if (bundled && existsSync(bundled)) {
    try {
      return await chromium.launch();
    } catch {
      // Fall back to system Chrome if the bundled Playwright binary cannot start.
    }
  }
  try {
    return await chromium.launch({ channel: "chrome" });
  } catch {
    return null;
  }
}

it("解码后所有平铺边与包裹边逐通道相等，精灵无品红或空帧", async (ctx) => {
  const browser = await launchDecoderBrowser();
  if (!browser) {
    ctx.skip();
    return;
  }
  try {
    const page = await browser.newPage();
    for (const [name, layout] of Object.entries({ surfaces, ground, foliage, companions, tech, workshops })) {
      const url = `data:image/webp;base64,${readFileSync(`src/content/town/${name}.webp`, "base64")}`;
      const result = await page.evaluate(
        async ({ url, layout, keyed, cycles, heels }) => {
          const image = new Image();
          image.src = url;
          await image.decode();
          const canvas = document.createElement("canvas");
          canvas.width = image.width;
          canvas.height = image.height;
          const g = canvas.getContext("2d", { willReadFrequently: true })!;
          g.drawImage(image, 0, 0);
          const p = g.getImageData(0, 0, image.width, image.height).data;
          const pixels = new Uint32Array(p.buffer);
          let spill = 0,
            seams = 0;
          if (keyed)
            for (let i = 0; i < p.length; i += 4) {
              if (p[i + 3]! > 12 && Math.min(p[i]!, p[i + 2]!) - p[i + 1]! > 12) spill++;
            }
          for (const [id, part] of Object.entries(layout.frames)) {
            const [x, y, w, h] = part.rect;
            const tile = g.getImageData(x, y, w, h).data;
            if (!tile.some((v, i) => i % 4 === 3 && v === 255)) throw Error(`Empty frame ${id}`);
            if (!part.wrap) continue;
            for (let i = 0; i < h; i++) {
              const a = (y + i) * image.width + x,
                b = a + w - 1;
              if (pixels[a] !== pixels[b] || pixels[a - 1] !== pixels[b] || pixels[b + 1] !== pixels[a])
                seams++;
            }
            for (let i = -1; i <= w; i++) {
              const a = y * image.width + x + i,
                b = a + (h - 1) * image.width;
              if (
                pixels[a] !== pixels[b] ||
                pixels[a - image.width] !== pixels[b] ||
                pixels[b + image.width] !== pixels[a]
              )
                seams++;
            }
          }
          if ("scholar_sideA" in layout.frames) {
            const c = layout.frames;
            for (let i = 3; i < p.length; i += 4)
              if (p[i] !== 0 && p[i] !== 255) throw Error("Translucent sprite edge");
            const at = (f: typeof c.down_idle, dx: number, y: number) => {
              const [u, v, w] = f.rect,
                x = dx + w / 2;
              if (x < 0 || x >= w) return 0;
              return pixels[(v + y) * image.width + u + x]!;
            };
            // At portrait scale a one-source-pixel smile can disappear into the
            // cheek swatch. Check the decoded stroke, including its raised corner.
            for (const [id, x, top, length] of [
              ["researcher", 17, 31, 5],
              ["operator", 22, 31, 3],
              ["scholar_notes", 21, 32, 5],
              ["scholar_down_idle", 20, 34, 7],
            ] as const) {
              const [u, v] = c[id].rect;
              const rows = new Set<number>();
              for (let j = x; j < x + length; j++) {
                const stroke = [top, top + 1].filter((y) => {
                  const i = ((v + y) * image.width + u + j) * 4;
                  return p[i + 3] === 255 && p[i]! > p[i + 1]! && p[i + 1]! < 145;
                });
                if (stroke.length !== 1) throw Error(`${id} broken smile at column ${j}`);
                rows.add(stroke[0]!);
              }
              if (rows.size !== 2) throw Error(`${id} lost mouth corner`);
            }
            for (const role of ["maker", "scholar"] as const) {
              const maker = role === "maker";
              for (const dir of ["down", "side", "up"] as const) {
                const ids = cycles[role][dir];
                const idle = c[ids[0]];
                const head = maker ? 38 : 36;
                const poses = new Set<string>();
                for (const [n, id] of ids.entries()) {
                  const frame = c[id],
                    h = frame.rect[3],
                    w = frame.rect[2];
                  let glints = 0;
                  const legs: number[] = [];
                  for (let y = 0; y < h; y++)
                    for (let dx = -34; dx < 34; dx++) {
                      const color = at(frame, dx, y);
                      if (y < head && color !== at(idle, dx, y))
                        throw Error(`${id} head shift at ${[dx, y]}`);
                      if (y < head && color === 0xffffffff) glints++;
                      if (y >= h - 15) legs.push(color);
                      if (dir === "down") {
                        // Both cheeks below the eyes, clear of the smile.
                        if (
                          Math.abs(dx) <= 7 &&
                          y >= (maker ? 35 : 31) &&
                          y <= (maker ? 37 : 33) &&
                          color !== 0xffadd2ff
                        )
                          throw Error(`${id} spot on cheek at ${[dx, y]}`);
                        if (
                          maker &&
                          Math.abs(dx) <= 2 &&
                          y >= 53 &&
                          y < 65 &&
                          color !== 0xfff3fdff &&
                          color !== 0xffdfd7d6
                        )
                          throw Error(`${id} dirty shirt at ${[dx, y]}`);
                      }
                    }
                  if (glints < (dir === "down" ? 2 : dir === "side" ? 1 : 0))
                    throw Error(`${id} missing catchlight`);
                  if (!legs.slice(-68).some(Boolean)) throw Error(`${id} floating sole`);
                  if (n !== 0) {
                    poses.add(legs.join());
                    const front = n < 3 ? -1 : 1;
                    // Check the actual decoded sole that touches the ground,
                    // not just distinct source rectangles or frame names.
                    const bearing = (dx: number, row = 0) =>
                      [-1, 0].some((i) => at(frame, dx + i, h - 1 - row));
                    if (dir === "side") {
                      const half = maker ? 15 : 14;
                      if (n % 2 ? !(bearing(-half) && bearing(half)) : !bearing(0))
                        throw Error(`${id} stride does not reach its contact point`);
                    } else {
                      const row = heels[id] ?? 0;
                      if (!bearing(front * 8, row) || (row > 0 && bearing(front * 8, row - 1)))
                        throw Error(`${id} wrong supporting foot`);
                      if (!row && bearing(-front * 8)) throw Error(`${id} opposite boot did not lift`);
                    }
                  }
                  if (n === 1 && dir === "side") {
                    const contact = c[ids[3]];
                    let changed = 0;
                    for (let y = head + 10; y < head + 29; y++)
                      for (let dx = -w / 2; dx < w / 2; dx++)
                        if (Boolean(at(frame, dx, y)) !== Boolean(at(contact, dx, y))) changed++;
                    if (changed < 35) throw Error(`${id} no counter-swing`);
                  }
                }
                if (poses.size !== 4) throw Error(`${role} ${dir} repeated leg pose`);
              }
            }
          }
          return { size: [image.width, image.height], seams, spill };
        },
        {
          url,
          layout,
          cycles: walkCycles,
          heels: heelRows,
          keyed: name === "foliage" || name === "companions" || name === "workshops",
        },
      );
      expect(result, name).toEqual({ size: [layout.width, layout.height], seams: 0, spill: 0 });
    }
  } finally {
    await browser.close();
  }
});
