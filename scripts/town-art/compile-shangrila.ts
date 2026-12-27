/// <reference lib="dom" />
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { chromium } from "@playwright/test";

const OUTPUT_WEBP = "src/content/town/shangrila.webp";
const OUTPUT_TEXELS = "src/viz2d/town/shangrilaTexels.ts";
const MAX_ATLAS_W = 2048;
const MAX_ATLAS_H = 2048;
const PAD = 2;

type MasterKey = "life" | "arch" | "cottages" | "walls" | "wallsNs";

interface SpriteSpec {
  id: string;
  sheet: MasterKey;
  col: number;
  row: number;
  subCol?: 0 | 1;
  subRow?: 0 | 1;
  targetW?: number;
  targetH?: number;
  maxDim?: number;
  lightEdge?: boolean;
  softEdge?: boolean;
  thinFeature?: boolean;
}

const SHEET_GRID: Record<MasterKey, { file: string; cols: number; rows: number }> = {
  life: { file: "scripts/town-art/shangrila-life.jpg", cols: 4, rows: 3 },
  arch: { file: "scripts/town-art/shangrila-arch.jpg", cols: 4, rows: 3 },
  cottages: { file: "scripts/town-art/shangrila-cottages.jpg", cols: 4, rows: 2 },
  walls: { file: "scripts/town-art/shangrila-walls.jpg", cols: 4, rows: 2 },
  wallsNs: { file: "scripts/town-art/shangrila-walls-ns.jpg", cols: 4, rows: 2 },
};

// Pixel-density strictly aligned to docs/DESIGN.md engine tiers:
// - 38 texels/m (1.0x ground): walls, pillars, waterfall rocks, hedges, cobbles
// - 57 texels/m (1.5x hero structures): bookhouses, cottages, wonders, gates, boats, crop beds, signpost, table
// - 76 texels/m (2.0x companions.webp): farmer, angler, ducks, koi, butterflies, bobber
const SPRITE_SPECS: readonly SpriteSpec[] = [
  // shangrila-life.jpg (4x3 = 12)
  { id: "crop_bed_cabbage_pumpkin", sheet: "life", col: 0, row: 0, targetW: 78 },
  { id: "crop_bed_carrots", sheet: "life", col: 1, row: 0, targetW: 78 },
  { id: "crop_bed_sunflowers", sheet: "life", col: 2, row: 0, targetW: 78 },
  { id: "farmer_watering", sheet: "life", col: 3, row: 0, targetH: 100 },
  { id: "cozy_duck_pair", sheet: "life", col: 0, row: 1, targetW: 60 },
  { id: "koi_red_white", sheet: "life", col: 1, row: 1, targetW: 48 },
  { id: "koi_gold_calico", sheet: "life", col: 2, row: 1, targetW: 48 },
  { id: "angler_seated", sheet: "life", col: 3, row: 1, targetH: 88 },
  { id: "tour_boat_horizontal", sheet: "life", col: 0, row: 2, targetW: 164 },
  { id: "tour_boat_diagonal", sheet: "life", col: 1, row: 2, targetW: 148 },
  { id: "barrel_scroll_rack", sheet: "life", col: 2, row: 2, targetW: 66 },
  { id: "flowering_hedge_strip", sheet: "life", col: 3, row: 2, targetW: 56 },

  // shangrila-arch.jpg (4x3, with (0,2) split 2x2 = 15)
  { id: "bookhouse_act1_log_loft", sheet: "arch", col: 0, row: 0, targetW: 220 },
  { id: "bookhouse_act2_glass_dome", sheet: "arch", col: 1, row: 0, targetW: 214 },
  { id: "bookhouse_act3_bamboo_tea", sheet: "arch", col: 2, row: 0, targetW: 230 },
  { id: "bookhouse_act4_book_barge", sheet: "arch", col: 3, row: 0, targetW: 248, thinFeature: true },
  { id: "bookhouse_act5_brick_clock", sheet: "arch", col: 0, row: 1, targetW: 226 },
  { id: "bookhouse_act6_copper_gear", sheet: "arch", col: 1, row: 1, targetW: 226 },
  { id: "bookhouse_act7_covered_bridge", sheet: "arch", col: 2, row: 1, targetW: 242 },
  { id: "bookhouse_act8_lighthouse", sheet: "arch", col: 3, row: 1, targetH: 266 },
  { id: "butterfly_gold_open", sheet: "arch", col: 0, row: 2, subCol: 0, subRow: 0, targetW: 32 },
  { id: "butterfly_gold_fold", sheet: "arch", col: 0, row: 2, subCol: 1, subRow: 0, targetW: 28 },
  { id: "butterfly_blue", sheet: "arch", col: 0, row: 2, subCol: 0, subRow: 1, targetW: 32 },
  { id: "butterfly_coral", sheet: "arch", col: 0, row: 2, subCol: 1, subRow: 1, targetW: 32 },
  { id: "wonder_wisteria_pergola", sheet: "arch", col: 1, row: 2, targetW: 168 },
  { id: "wonder_tea_book_cart", sheet: "arch", col: 2, row: 2, targetW: 122 },
  { id: "cottage_storybook_inn", sheet: "arch", col: 3, row: 2, targetW: 236 },

  // shangrila-cottages.jpg (4x2, with (3,1) split 2x2 = 11)
  { id: "cottage_sawmill_cabin", sheet: "cottages", col: 0, row: 0, targetW: 226 },
  { id: "cottage_foundry_smithy", sheet: "cottages", col: 1, row: 0, targetW: 226 },
  { id: "cottage_harbor_boathouse", sheet: "cottages", col: 2, row: 0, targetW: 230 },
  { id: "pavilion_thatched_island", sheet: "cottages", col: 3, row: 0, targetW: 196 },
  { id: "wonder_observatory_dome", sheet: "cottages", col: 0, row: 1, targetW: 156 },
  { id: "wonder_forge_carpenter", sheet: "cottages", col: 1, row: 1, targetW: 148 },
  { id: "wonder_harbor_telescope", sheet: "cottages", col: 2, row: 1, targetW: 134 },
  {
    id: "smoke_puff_large",
    sheet: "cottages",
    col: 3,
    row: 1,
    subCol: 0,
    subRow: 0,
    targetW: 36,
    lightEdge: true,
    softEdge: true,
  },
  {
    id: "smoke_puff_small",
    sheet: "cottages",
    col: 3,
    row: 1,
    subCol: 1,
    subRow: 0,
    targetW: 30,
    lightEdge: true,
    softEdge: true,
  },
  {
    id: "fishing_bobber",
    sheet: "cottages",
    col: 3,
    row: 1,
    subCol: 0,
    subRow: 1,
    targetW: 24,
    lightEdge: true,
  },
  { id: "wood_signpost_lantern", sheet: "cottages", col: 3, row: 1, subCol: 1, subRow: 1, targetH: 100 },

  // shangrila-walls.jpg (4x2 = 8)
  { id: "gate_red_brick_arch", sheet: "walls", col: 0, row: 0, targetW: 190 },
  { id: "gate_timber_stone_arch", sheet: "walls", col: 1, row: 0, targetW: 190 },
  { id: "wall_mossy_stone_ew", sheet: "walls", col: 2, row: 0, targetW: 76 },
  { id: "wall_red_brick_ew", sheet: "walls", col: 3, row: 0, targetW: 76 },
  { id: "wall_limestone_rose_ew", sheet: "walls", col: 0, row: 1, targetW: 76 },
  { id: "wall_stone_pillar", sheet: "walls", col: 1, row: 1, targetH: 48 },
  { id: "paver_cobble_strip", sheet: "walls", col: 2, row: 1, targetW: 52, softEdge: true },
  { id: "waterfall_rock_ledge", sheet: "walls", col: 3, row: 1, targetW: 64 },

  // shangrila-walls-ns.jpg (4x2 = 8)
  { id: "wall_mossy_stone_ns", sheet: "wallsNs", col: 0, row: 0, targetH: 72 },
  { id: "wall_red_brick_ns", sheet: "wallsNs", col: 1, row: 0, targetH: 72 },
  { id: "wall_limestone_rose_ns", sheet: "wallsNs", col: 2, row: 0, targetH: 72 },
  { id: "wall_corner_stone_nw", sheet: "wallsNs", col: 3, row: 0, maxDim: 78 },
  { id: "wall_corner_stone_sw", sheet: "wallsNs", col: 0, row: 1, maxDim: 78 },
  { id: "wall_corner_brick_nw", sheet: "wallsNs", col: 1, row: 1, maxDim: 78 },
  { id: "wall_corner_brick_sw", sheet: "wallsNs", col: 2, row: 1, maxDim: 78 },
  { id: "study_scroll_table", sheet: "wallsNs", col: 3, row: 1, targetW: 92 },
];

function dataUrl(path: string): string {
  return `data:image/jpeg;base64,${readFileSync(path).toString("base64")}`;
}

const masterUrls: Record<MasterKey, string> = {
  life: dataUrl(SHEET_GRID.life.file),
  arch: dataUrl(SHEET_GRID.arch.file),
  cottages: dataUrl(SHEET_GRID.cottages.file),
  walls: dataUrl(SHEET_GRID.walls.file),
  wallsNs: dataUrl(SHEET_GRID.wallsNs.file),
};

const browser = await chromium.launch({ channel: "chromium" });
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: "globalThis.__name = fn => fn" });

  const compiled = await page.evaluate(
    async ({ urls, grids, specs, maxW, maxH, pad }) => {
      function makeCanvas(w: number, h: number) {
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        return c.getContext("2d", { willReadFrequently: true })!;
      }

      async function decodeImg(url: string) {
        const img = new Image();
        img.src = url;
        await img.decode();
        const g = makeCanvas(img.naturalWidth, img.naturalHeight);
        g.drawImage(img, 0, 0);
        return { g, w: img.naturalWidth, h: img.naturalHeight };
      }

      const decoded: Record<string, { g: CanvasRenderingContext2D; w: number; h: number }> = {};
      for (const [k, url] of Object.entries(urls)) {
        decoded[k] = await decodeImg(url);
      }

      const isOuterMagenta = (r: number, g: number, b: number) =>
        r > 175 && b > 165 && g < 115 && Math.min(r, b) - g > 75;
      // Strict balanced-RB magenta detector catches narrow 2px slits (e.g. pergola bench slats)
      // while 100% sparing pink roses (R >> B), coral butterflies (R >> B), and lavender wisteria (G > 110, B > R).
      const isInnerMagenta = (r: number, g: number, b: number) =>
        r > 135 && b > 125 && g < 105 && Math.min(r, b) - g > 56 && Math.abs(r - b) < 42;
      // Shadowed trapped magenta pockets (e.g. between lumber planks in wonder_forge_carpenter)
      const isShadowMagenta = (r: number, g: number, b: number) =>
        r > g + 45 && b > g + 35 && r > 115 && b > 85 && g < 80;
      const isHaloMagenta = (r: number, g: number, b: number) =>
        r > 135 && b > 125 && g < 130 && Math.min(r, b) - g > 56;

      // Find cleanest pure-magenta split line near `center` inside [lo, hi] so sub-grid sprites never clip.
      function findCleanSplit(
        img: ImageData,
        axis: "x" | "y",
        lo: number,
        hi: number,
        fallback: number,
      ): number {
        const { data, width, height } = img;
        let best = fallback;
        let bestNonMag = Infinity;
        for (let pos = lo; pos <= hi; pos++) {
          let nonMag = 0;
          if (axis === "x") {
            for (let y = 0; y < height; y++) {
              const i = (y * width + pos) * 4;
              if (!isOuterMagenta(data[i]!, data[i + 1]!, data[i + 2]!)) nonMag++;
            }
          } else {
            for (let x = 0; x < width; x++) {
              const i = (pos * width + x) * 4;
              if (!isOuterMagenta(data[i]!, data[i + 1]!, data[i + 2]!)) nonMag++;
            }
          }
          if (
            nonMag < bestNonMag ||
            (nonMag === bestNonMag && Math.abs(pos - fallback) < Math.abs(best - fallback))
          ) {
            bestNonMag = nonMag;
            best = pos;
          }
        }
        return best;
      }

      function keyAndDespill(img: ImageData, lightEdge: boolean, protectCoral: boolean) {
        const { data: d, width: w, height: h } = img;
        const n = w * h;
        const bg = new Uint8Array(n);
        const queue = new Int32Array(n);
        let qh = 0;
        let qt = 0;

        const enqueue = (idx: number) => {
          if (bg[idx]) return;
          bg[idx] = 1;
          queue[qt++] = idx;
        };

        // Pass 1: Border flood-fill using outer magenta rule
        for (let x = 0; x < w; x++) {
          for (const y of [0, h - 1]) {
            const idx = y * w + x;
            const i = idx * 4;
            if (isOuterMagenta(d[i]!, d[i + 1]!, d[i + 2]!)) enqueue(idx);
          }
        }
        for (let y = 0; y < h; y++) {
          for (const x of [0, w - 1]) {
            const idx = y * w + x;
            const i = idx * 4;
            if (isOuterMagenta(d[i]!, d[i + 1]!, d[i + 2]!)) enqueue(idx);
          }
        }

        const runBfs = () => {
          while (qh < qt) {
            const idx = queue[qh++]!;
            const x = idx % w;
            const y = (idx - x) / w;
            const neighbors = [
              x > 0 ? idx - 1 : -1,
              x + 1 < w ? idx + 1 : -1,
              y > 0 ? idx - w : -1,
              y + 1 < h ? idx + w : -1,
            ];
            for (const nb of neighbors) {
              if (nb < 0 || bg[nb]) continue;
              const ni = nb * 4;
              if (isOuterMagenta(d[ni]!, d[ni + 1]!, d[ni + 2]!)) enqueue(nb);
            }
          }
        };
        runBfs();

        // Pass 2: Enclosed pure-magenta cutout holes (boat stanchions, pergola rafters, railings, wheels, forge lumber)
        for (let idx = 0; idx < n; idx++) {
          if (bg[idx]) continue;
          const i = idx * 4;
          const r = d[i]!;
          const g = d[i + 1]!;
          const b = d[i + 2]!;
          if (isInnerMagenta(r, g, b) || (!protectCoral && isShadowMagenta(r, g, b))) {
            enqueue(idx);
            runBfs();
          }
        }

        // Pass 3: 1px JPEG halo erosion adjacent to background (only unmistakable bright magenta bleed)
        const haloKills: number[] = [];
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const idx = y * w + x;
            if (bg[idx]) continue;
            const touchesBg =
              (x > 0 && bg[idx - 1]) ||
              (x + 1 < w && bg[idx + 1]) ||
              (y > 0 && bg[idx - w]) ||
              (y + 1 < h && bg[idx + w]);
            if (!touchesBg) continue;
            const i = idx * 4;
            if (isHaloMagenta(d[i]!, d[i + 1]!, d[i + 2]!)) {
              haloKills.push(idx);
            }
          }
        }
        for (const idx of haloKills) bg[idx] = 1;

        // Speckle dust removal (1-2px magenta-tinted stray specks floating in empty space)
        const specks: number[] = [];
        for (let y = 1; y < h - 1; y++) {
          for (let x = 1; x < w - 1; x++) {
            const idx = y * w + x;
            if (bg[idx]) continue;
            let bgCount = 0;
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                if (bg[(y + dy) * w + (x + dx)]) bgCount++;
              }
            }
            const i = idx * 4;
            if (bgCount >= 7 && Math.min(d[i]!, d[i + 2]!) - d[i + 1]! > 18) specks.push(idx);
          }
        }
        for (const idx of specks) bg[idx] = 1;

        // Clear background pixels to transparent black
        for (let idx = 0; idx < n; idx++) {
          if (bg[idx]) {
            const i = idx * 4;
            d[i] = d[i + 1] = d[i + 2] = d[i + 3] = 0;
          }
        }

        // Pass 4: 2px edge distance map + color-aware despill (zero magenta fringe, protects pink flowers!)
        const dist = new Uint8Array(n);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const idx = y * w + x;
            if (bg[idx]) continue;
            let near = false;
            for (let dy = -1; dy <= 1 && !near; dy++) {
              const ny = y + dy;
              if (ny < 0 || ny >= h) continue;
              for (let dx = -1; dx <= 1; dx++) {
                const nx = x + dx;
                if (nx < 0 || nx >= w) continue;
                if (bg[ny * w + nx]) {
                  near = true;
                  break;
                }
              }
            }
            if (near) dist[idx] = 1;
          }
        }
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const idx = y * w + x;
            if (bg[idx] || dist[idx]) continue;
            let near1 = false;
            for (let dy = -1; dy <= 1 && !near1; dy++) {
              const ny = y + dy;
              if (ny < 0 || ny >= h) continue;
              for (let dx = -1; dx <= 1; dx++) {
                const nx = x + dx;
                if (nx < 0 || nx >= w) continue;
                if (dist[ny * w + nx] === 1) {
                  near1 = true;
                  break;
                }
              }
            }
            if (near1) dist[idx] = 2;
          }
        }

        const orig = new Uint8ClampedArray(d);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const idx = y * w + x;
            if (bg[idx]) continue;
            const i = idx * 4;
            const r = orig[i]!;
            const g = orig[i + 1]!;
            const b = orig[i + 2]!;
            const spill = Math.min(r, b) - g;
            // Detect JPEG 4:2:0 chroma bleed across thin wood slats/ropes sandwiched between transparent gaps
            // (pulls B up toward G on warm brown wood without touching pink flowers, coral butterfly, or wisteria).
            if (!lightEdge && !protectCoral && spill <= 10 && r < 215 && r > b && r - g > 35 && b >= g - 4) {
              let bgL = false;
              let bgR = false;
              for (let k = 1; k <= 6; k++) {
                if (x - k >= 0 && bg[y * w + (x - k)]) bgL = true;
                if (x + k < w && bg[y * w + (x + k)]) bgR = true;
              }
              if (bgL && bgR) {
                d[i] = Math.min(r, Math.round(g * 1.48));
                d[i + 1] = g;
                d[i + 2] = Math.min(b, Math.round(g * 0.65));
                continue;
              }
            }
            if (dist[idx] !== 1 && dist[idx] !== 2) continue;
            if (spill <= 10) continue;

            // Gather clean non-magenta interior neighbors in 5x5 window
            let sr = 0;
            let sg = 0;
            let sb = 0;
            let cnt = 0;
            for (let dy = -2; dy <= 2; dy++) {
              const ny = y + dy;
              if (ny < 0 || ny >= h) continue;
              for (let dx = -2; dx <= 2; dx++) {
                const nx = x + dx;
                if (nx < 0 || nx >= w) continue;
                const nIdx = ny * w + nx;
                if (bg[nIdx]) continue;
                const ni = nIdx * 4;
                const nr = orig[ni]!;
                const ng = orig[ni + 1]!;
                const nb = orig[ni + 2]!;
                if (Math.min(nr, nb) - ng <= 12) {
                  sr += nr;
                  sg += ng;
                  sb += nb;
                  cnt++;
                }
              }
            }

            if (cnt > 0) {
              const ar = sr / cnt;
              const ag = sg / cnt;
              const ab = sb / cnt;
              const blend = dist[idx] === 1 ? 0.85 : 0.62;
              if (lightEdge || ag >= 125) {
                d[i] = Math.round(r * (1 - blend) + ar * blend);
                d[i + 1] = Math.round(g * (1 - blend) + ag * blend);
                d[i + 2] = Math.round(b * (1 - blend) + ab * blend);
              } else {
                // Dark ink outline or thin rigging rope: clamp magenta spill completely to warm wood/walnut
                const tr = Math.min(ar, 88);
                const tg = Math.min(ag, 64);
                const tb = Math.min(ab, 46);
                let nr = Math.round(r * (1 - blend) + tr * blend);
                const ng = Math.round(g * (1 - blend) + tg * blend);
                let nb = Math.round(b * (1 - blend) + tb * blend);
                if (Math.min(nr, nb) - ng > 6) {
                  nb = Math.min(nb, ng + 4);
                  nr = Math.min(nr, Math.max(ng + 18, 86));
                }
                d[i] = nr;
                d[i + 1] = ng;
                d[i + 2] = nb;
              }
            } else {
              // Fallback: clamp magenta excess to deep walnut #3b2618 (or warm cream if lightEdge)
              if (lightEdge) {
                const neutral = Math.min(245, Math.max(g + 12, Math.round((r + g + b) / 3)));
                d[i] = neutral;
                d[i + 1] = Math.max(g, neutral - 4);
                d[i + 2] = Math.max(0, neutral - 12);
              } else {
                d[i] = 59;
                d[i + 1] = 38;
                d[i + 2] = 24;
              }
            }
          }
        }
      }

      interface CutSprite {
        id: string;
        canvas: HTMLCanvasElement;
        w: number;
        h: number;
        aspect: number;
      }

      const cutSprites: CutSprite[] = [];
      let anglerRodTipUv: [number, number] | null = null;
      for (const spec of specs) {
        const sheet = decoded[spec.sheet]!;
        const grid = grids[spec.sheet]!;
        const cellW = sheet.w / grid.cols;
        const cellH = sheet.h / grid.rows;
        let sx = Math.round(spec.col * cellW);
        let sy = Math.round(spec.row * cellH);
        let sw = Math.round((spec.col + 1) * cellW) - sx;
        let sh = Math.round((spec.row + 1) * cellH) - sy;

        // If 2x2 sub-grid, find clean pure-magenta split gutters inside the cell first
        if (spec.subCol !== undefined && spec.subRow !== undefined) {
          const cellData = sheet.g.getImageData(sx, sy, sw, sh);
          const midX = findCleanSplit(
            cellData,
            "x",
            Math.round(sw * 0.36),
            Math.round(sw * 0.64),
            Math.round(sw * 0.5),
          );
          const midY = findCleanSplit(
            cellData,
            "y",
            Math.round(sh * 0.36),
            Math.round(sh * 0.64),
            Math.round(sh * 0.5),
          );
          if (spec.subCol === 0) {
            sw = midX;
          } else {
            sx += midX;
            sw -= midX;
          }
          if (spec.subRow === 0) {
            sh = midY;
          } else {
            sy += midY;
            sh -= midY;
          }
        }

        const raw = makeCanvas(sw, sh);
        raw.drawImage(sheet.g.canvas, sx, sy, sw, sh, 0, 0, sw, sh);
        const img = raw.getImageData(0, 0, sw, sh);
        const protectPink =
          spec.id.startsWith("butterfly_") ||
          spec.id === "wall_limestone_rose_ew" ||
          spec.id === "wall_limestone_rose_ns" ||
          spec.id === "bookhouse_act2_glass_dome" ||
          spec.id === "flowering_hedge_strip" ||
          spec.id === "wonder_wisteria_pergola";
        keyAndDespill(img, Boolean(spec.lightEdge), protectPink);

        // Strip baked-in pale/dashed fishing line on angler_seated (3D renders a continuous dynamic line from rod tip)
        let rodTipUv: [number, number] | null = null;
        if (spec.id === "angler_seated") {
          const ad = img.data;
          // 1) Remove hanging line to the right of the bamboo rod tip (x > 268) and pale/despilled slack line under rod
          for (let y = 0; y < sh; y++) {
            for (let x = 195; x < sw; x++) {
              const i = (y * sw + x) * 4;
              if (ad[i + 3]! === 0) continue;
              const r = ad[i]!;
              const b = ad[i + 2]!;
              if (x > 268 || (y >= 68 && b > 92 && r - b < 36) || (y >= 115 && x >= 200)) {
                ad[i] = ad[i + 1] = ad[i + 2] = ad[i + 3] = 0;
              }
            }
          }
          // 2) Connected-component filter: remove tiny detached fishing-line specks (< 60 px) while preserving angler & basket
          const vis = new Uint8Array(sw * sh);
          const q = new Int32Array(sw * sh);
          for (let start = 0; start < sw * sh; start++) {
            if (vis[start] || ad[start * 4 + 3]! <= 20) continue;
            let qh = 0;
            let qt = 0;
            vis[start] = 1;
            q[qt++] = start;
            while (qh < qt) {
              const cur = q[qh++]!;
              const cx = cur % sw;
              const cy = (cur - cx) / sw;
              for (let dy = -1; dy <= 1; dy++) {
                const ny = cy + dy;
                if (ny < 0 || ny >= sh) continue;
                for (let dx = -1; dx <= 1; dx++) {
                  const nx = cx + dx;
                  if (nx < 0 || nx >= sw) continue;
                  const nIdx = ny * sw + nx;
                  if (!vis[nIdx] && ad[nIdx * 4 + 3]! > 20) {
                    vis[nIdx] = 1;
                    q[qt++] = nIdx;
                  }
                }
              }
            }
            if (qt < 60) {
              for (let k = 0; k < qt; k++) {
                const ci = q[k]! * 4;
                ad[ci] = ad[ci + 1] = ad[ci + 2] = ad[ci + 3] = 0;
              }
            }
          }
        }
        raw.putImageData(img, 0, 0);

        // Tight non-transparent bounding box
        let minX = sw;
        let minY = sh;
        let maxX = -1;
        let maxY = -1;
        for (let y = 0; y < sh; y++) {
          for (let x = 0; x < sw; x++) {
            if (img.data[(y * sw + x) * 4 + 3]! > 20) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        if (maxX < minX || maxY < minY) {
          throw new Error(`Sprite ${spec.id} is completely empty after keying!`);
        }
        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;

        if (spec.id === "angler_seated") {
          // Exact bamboo rod tip pixel (rightmost opaque point on the upper rod shaft)
          let tipX = minX;
          let tipY = maxY;
          for (let y = minY; y <= Math.min(maxY, minY + Math.round(bh * 0.45)); y++) {
            for (let x = minX; x <= maxX; x++) {
              if (img.data[(y * sw + x) * 4 + 3]! > 20 && x >= tipX) {
                tipX = x;
                tipY = y;
              }
            }
          }
          rodTipUv = [
            Number(((tipX - minX) / Math.max(1, bw - 1)).toFixed(4)),
            Number((1 - (tipY - minY) / Math.max(1, bh - 1)).toFixed(4)),
          ];
        }

        let outW = bw;
        let outH = bh;
        if (spec.targetH) {
          outH = spec.targetH;
          outW = Math.max(8, Math.round((bw * outH) / bh));
        } else if (spec.targetW) {
          outW = spec.targetW;
          outH = Math.max(8, Math.round((bh * outW) / bw));
        } else if (spec.maxDim) {
          const scale = spec.maxDim / Math.max(bw, bh);
          outW = Math.max(8, Math.round(bw * scale));
          outH = Math.max(8, Math.round(bh * scale));
        }

        // Two-stage crisp pixel-grid downsample (2x clean anti-aliased intermediate -> 1x crisp block snap)
        // preserves 16-bit pixel clarity while eliminating blurry semi-transparent sticker fringes.
        const midW = outW * 2;
        const midH = outH * 2;
        const mid = makeCanvas(midW, midH);
        mid.imageSmoothingEnabled = true;
        mid.imageSmoothingQuality = "high";
        mid.drawImage(raw.canvas, minX, minY, bw, bh, 0, 0, midW, midH);
        const mData = mid.getImageData(0, 0, midW, midH).data;

        const scaled = makeCanvas(outW, outH);
        const sImg = scaled.createImageData(outW, outH);
        const sd = sImg.data;
        const softEdge = Boolean(spec.softEdge);
        const thinFeature = Boolean(spec.thinFeature);

        for (let oy = 0; oy < outH; oy++) {
          for (let ox = 0; ox < outW; ox++) {
            let sumA = 0;
            let maxA = 0;
            let sumR = 0;
            let sumG = 0;
            let sumB = 0;
            let weight = 0;
            for (let dy = 0; dy < 2; dy++) {
              for (let dx = 0; dx < 2; dx++) {
                const mi = ((oy * 2 + dy) * midW + (ox * 2 + dx)) * 4;
                const ma = mData[mi + 3]!;
                sumA += ma;
                if (ma > maxA) maxA = ma;
                if (ma > 24) {
                  sumR += mData[mi]! * ma;
                  sumG += mData[mi + 1]! * ma;
                  sumB += mData[mi + 2]! * ma;
                  weight += ma;
                }
              }
            }
            const avgA = sumA * 0.25;
            const outIdx = (oy * outW + ox) * 4;
            const keep = softEdge ? avgA >= 24 : avgA >= 128 || (thinFeature && maxA >= 188 && avgA >= 54);
            if (!keep || weight <= 0) {
              sd[outIdx] = sd[outIdx + 1] = sd[outIdx + 2] = sd[outIdx + 3] = 0;
              continue;
            }
            let r = Math.round(sumR / weight);
            let g = Math.round(sumG / weight);
            let b = Math.round(sumB / weight);

            // Neutralize any tiny residual edge magenta tint after 2x resample
            if (avgA < 245 && Math.min(r, b) - g > 12) {
              if (spec.lightEdge) {
                const m = Math.max(g + 4, Math.round((r + g + b) / 3));
                r = m;
                g = m;
                b = Math.max(0, m - 6);
              } else {
                r = Math.min(r, g + 14);
                b = Math.min(b, g + 10);
              }
            }

            // Soften harsh pure-black comic outlines toward engine native warm walnut brown RGB(66, 43, 27)
            if (r < 42 && g < 34 && b < 30) {
              r = Math.round(r * 0.45 + 66 * 0.55);
              g = Math.round(g * 0.45 + 43 * 0.55);
              b = Math.round(b * 0.45 + 27 * 0.55);
            } else if (r < 58 && g < 48 && b < 44 && Math.max(r, g, b) - Math.min(r, g, b) < 12) {
              r = Math.round(r * 0.72 + 66 * 0.28);
              g = Math.round(g * 0.72 + 43 * 0.28);
              b = Math.round(b * 0.72 + 27 * 0.28);
            }

            sd[outIdx] = r;
            sd[outIdx + 1] = g;
            sd[outIdx + 2] = b;
            sd[outIdx + 3] = softEdge ? Math.min(255, Math.round(avgA)) : 255;
          }
        }
        // Final post-downsample stray-dot cleanup on angler_seated so zero detached pixels remain under the rod
        if (spec.id === "angler_seated") {
          const vis = new Uint8Array(outW * outH);
          const q = new Int32Array(outW * outH);
          for (let start = 0; start < outW * outH; start++) {
            if (vis[start] || sd[start * 4 + 3]! === 0) continue;
            let qh = 0;
            let qt = 0;
            vis[start] = 1;
            q[qt++] = start;
            while (qh < qt) {
              const cur = q[qh++]!;
              const cx = cur % outW;
              const cy = (cur - cx) / outW;
              for (let dy = -1; dy <= 1; dy++) {
                const ny = cy + dy;
                if (ny < 0 || ny >= outH) continue;
                for (let dx = -1; dx <= 1; dx++) {
                  const nx = cx + dx;
                  if (nx < 0 || nx >= outW) continue;
                  const nIdx = ny * outW + nx;
                  if (!vis[nIdx] && sd[nIdx * 4 + 3]! > 0) {
                    vis[nIdx] = 1;
                    q[qt++] = nIdx;
                  }
                }
              }
            }
            if (qt < 20) {
              for (let k = 0; k < qt; k++) {
                const ci = q[k]! * 4;
                sd[ci] = sd[ci + 1] = sd[ci + 2] = sd[ci + 3] = 0;
              }
            }
          }
        }
        scaled.putImageData(sImg, 0, 0);

        cutSprites.push({
          id: spec.id,
          canvas: scaled.canvas,
          w: outW,
          h: outH,
          aspect: Number((outW / outH).toFixed(4)),
        });
        if (rodTipUv) {
          anglerRodTipUv = rodTipUv;
        }
      }

      // Shelf-pack sorted by height descending (with `pad` px transparent border on all 4 sides)
      const sorted = [...cutSprites].sort((a, b) => b.h - a.h || b.w - a.w);
      const atlasW = maxW;
      let cursorX = pad;
      let cursorY = pad;
      let rowH = 0;
      const placements: Record<
        string,
        { rect: [number, number, number, number]; aspect: number; canvas: HTMLCanvasElement }
      > = {};

      for (const sp of sorted) {
        if (cursorX + sp.w + pad > atlasW) {
          cursorX = pad;
          cursorY += rowH + pad * 2;
          rowH = 0;
        }
        placements[sp.id] = {
          rect: [cursorX, cursorY, sp.w, sp.h],
          aspect: sp.aspect,
          canvas: sp.canvas,
        };
        cursorX += sp.w + pad * 2;
        if (sp.h > rowH) rowH = sp.h;
      }

      // Round height up to a neat multiple of 8
      const rawAtlasH = cursorY + rowH + pad;
      const atlasH = Math.ceil(rawAtlasH / 8) * 8;
      if (atlasH > maxH) {
        throw new Error(`Packed atlas height ${atlasH} exceeds limit ${maxH}`);
      }

      const atlas = makeCanvas(atlasW, atlasH);
      for (const sp of cutSprites) {
        const p = placements[sp.id]!;
        atlas.drawImage(p.canvas, p.rect[0], p.rect[1]);
      }

      // Audit residual strong magenta pixels across the packed atlas
      const finalImg = atlas.getImageData(0, 0, atlasW, atlasH);
      let magentaPixels = 0;
      for (let i = 0; i < finalImg.data.length; i += 4) {
        if (finalImg.data[i + 3]! > 24) {
          const r = finalImg.data[i]!;
          const g = finalImg.data[i + 1]!;
          const b = finalImg.data[i + 2]!;
          if (r > 180 && b > 170 && g < 100 && Math.min(r, b) - g > 90) magentaPixels++;
        }
      }

      // Encode high-quality WebP (quality 0.94 — sharp pixels with compact size; fallback lossless if tiny)
      const q94Url = atlas.canvas.toDataURL("image/webp", 0.94);
      const q94B64 = q94Url.split(",")[1]!;
      const losslessUrl = atlas.canvas.toDataURL("image/webp", 1);
      const losslessB64 = losslessUrl.split(",")[1]!;
      const useLossless = (losslessB64.length * 3) / 4 <= 820_000;
      const chosenUrl = useLossless ? losslessUrl : q94Url;
      const chosenB64 = useLossless ? losslessB64 : q94B64;

      const verify = await decodeImg(chosenUrl);
      if (verify.w !== atlasW || verify.h !== atlasH) {
        throw new Error(`WebP round-trip size mismatch: ${verify.w}x${verify.h}`);
      }

      const frames: Record<string, { rect: [number, number, number, number]; aspect: number }> = {};
      for (const spec of specs) {
        const p = placements[spec.id]!;
        frames[spec.id] = { rect: p.rect, aspect: p.aspect };
      }

      return {
        width: atlasW,
        height: atlasH,
        codec: useLossless ? "VP8L-lossless" : "VP8-q94",
        magentaPixels,
        anglerRodTipUv,
        base64: chosenB64,
        frames,
      };
    },
    {
      urls: masterUrls,
      grids: SHEET_GRID,
      specs: SPRITE_SPECS,
      maxW: MAX_ATLAS_W,
      maxH: MAX_ATLAS_H,
      pad: PAD,
    },
  );

  const buf = Buffer.from(compiled.base64, "base64");
  mkdirSync(dirname(OUTPUT_WEBP), { recursive: true });
  writeFileSync(OUTPUT_WEBP, buf);

  const ids = SPRITE_SPECS.map((s) => s.id);
  const frameLines = ids.map((id) => {
    const f = compiled.frames[id]!;
    return `    ${id}: { rect: [${f.rect.join(", ")}] as const, aspect: ${f.aspect} },`;
  });

  const tsContent = `// biome-ignore-all lint/suspicious/noApproximativeNumericConstant: auto-generated sprite aspect ratios
// Auto-generated by scripts/town-art/compile-shangrila.ts — do not edit by hand.

export type ShangrilaSpriteId =
${ids.map((id) => `  | "${id}"`).join("\n")};

export interface ShangrilaSpriteFrame {
  readonly rect: readonly [x: number, y: number, w: number, h: number];
  readonly aspect: number;
}

export const SHANGRILA_ATLAS: {
  readonly width: number;
  readonly height: number;
  readonly frames: Readonly<Record<ShangrilaSpriteId, ShangrilaSpriteFrame>>;
} = {
  width: ${compiled.width},
  height: ${compiled.height},
  frames: {
${frameLines.join("\n")}
  },
};
`;

  mkdirSync(dirname(OUTPUT_TEXELS), { recursive: true });
  writeFileSync(OUTPUT_TEXELS, tsContent, "utf8");

  console.log(
    `Compiled ${ids.length} Shangrila sprites -> ${OUTPUT_WEBP} (${compiled.width}x${compiled.height}, ${compiled.codec}, ${(buf.length / 1024).toFixed(1)} KB, residual magenta px: ${compiled.magentaPixels})`,
  );
  if (compiled.anglerRodTipUv) {
    console.log(
      `Angler rod tip UV (left->right u, bottom->top v): [${compiled.anglerRodTipUv[0]}, ${compiled.anglerRodTipUv[1]}]`,
    );
  }
  console.log(`Generated ${OUTPUT_TEXELS}`);
} finally {
  await browser.close();
}
