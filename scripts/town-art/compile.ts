/// <reference lib="dom" />
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import {
  companions,
  foliage,
  ground,
  type Master,
  type Rect,
  surfaces,
  tech,
  walkCycles,
  workshops,
} from "../../src/viz2d/town/texels";

// The measured frames, pivots and palm positions belong to these exact masters.
const masterHashes: Record<string, string> = {
  "artisans-acts": "5736a12909c816598405b995ffe457067874a81826dc9d22c93598ad60ee3b43",
  "companions-stage1": "3713658912000d67cab2e132e530e8e3197cdaa17ea9bdb2a85a8251146cfb01",
  companions: "4fc471a95899fd9669b88ee614b8ae765dd51ad883c2fb12dabb62fd4d120a5d",
  "contraptions-east-south": "c578e9e6667088809e0307c1e69dcffcbf6b680ead8742d289f6d2b2bf90263f",
  "contraptions-north": "2c293aa2786bb67ee0c615227dec78281fbcd1dc17cbb81e94989d8384ef9432",
  foliage: "5e660e5a58a66577a69563417eb49cdd924f990d49d6dc20b3ea4dba2cb3e72b",
  ground: "871c7cf9b9e66388d716e513dc2e75e59fbccea4312953782ea9cec5dc5b8d2c",
  "materials-tech": "1bc5608ecff8b4355c6705074697578b6ad5a3ceb7894bee9180bc34d9a81d01",
  surfaces: "26d1a2b08ba7a26ba43a72c668ce04a7ade42623df42c1b4fab44afbfa5583d9",
  walkers: "ffb03c4daf598dec3d4d9c599c3cca442f29558de9a55238c34e02d5029b605e",
};
function jpeg(name: string) {
  const bytes = readFileSync(`scripts/town-art/${name}.jpg`);
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== masterHashes[name]) throw Error(`Unexpected master ${name}.jpg (SHA-256 ${digest})`);
  return `data:image/jpeg;base64,${bytes.toString("base64")}`;
}

type Layout = {
  width: number;
  height: number;
  frames: Record<
    string,
    { source: Rect; rect: Rect; wrap: boolean; master?: Master; anchor?: number; rise?: number }
  >;
};
const inputs: Record<string, Layout> = { surfaces, ground, foliage, companions, tech, workshops };
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  // tsx preserves the names of local functions in the serialized browser program.
  await page.addScriptTag({ content: "globalThis.__name = fn => fn" });
  const outputs = await page.evaluate(
    async ({ sheets, cycles }) => {
      function canvas(width: number, height: number) {
        const c = document.createElement("canvas");
        c.width = width;
        c.height = height;
        return c.getContext("2d", { willReadFrequently: true })!;
      }
      async function decode(url: string, width: number, height: number) {
        const image = new Image();
        image.src = url;
        await image.decode();
        if (image.width !== width || image.height !== height) throw Error(`Expected ${width}×${height}`);
        const g = canvas(width, height);
        g.drawImage(image, 0, 0);
        return g;
      }
      // A hard coverage decision at the JPEG matte's half-tone keeps even a
      // single painted pixel. Never mix its colour with transparent neighbours.
      function chroma(p: Uint8ClampedArray, i: number) {
        return Math.min(p[i]!, p[i + 2]!) - p[i + 1]!;
      }
      function fillPinholes({ data: p, width: w, height: h }: ImageData) {
        const step = 4 * w;
        const adjacent = (i: number) => [i - 4, i + 4, i - step, i + step];
        const matte = (i: number) => chroma(p, i) >= 145;
        // Only enclosed one- and two-pixel components qualify. Leave gaps
        // between branches and every component open to the exterior alone.
        for (let y = 1; y < h - 1; y++)
          for (let x = 1; x < w - 1; x++) {
            const i = 4 * (y * w + x);
            if (!matte(i)) continue;
            const holes = adjacent(i).filter(matte);
            if (holes.length > 1) continue;
            const j = holes[0];
            if (
              j !== undefined &&
              (x < 2 || y < 2 || x >= w - 2 || y >= h - 2 || adjacent(j).some((k) => k !== i && matte(k)))
            )
              continue;
            const neighbors = adjacent(i).filter((k) => !matte(k));
            for (let c = 0; c < 3; c++) {
              p[i + c] = neighbors.reduce((sum, k) => sum + p[k + c]!, 0) / neighbors.length;
              if (j !== undefined) p[j + c] = p[i + c]!;
            }
          }
      }
      function key(image: ImageData, id: string) {
        if (id === "cherry") fillPinholes(image);
        const p = image.data;
        const foliage = ["oak", "lime", "bush", "fern", "grass", "flower", "lily"].includes(id);
        const original = foliage ? p.slice() : null;
        for (let i = 0; i < p.length; i += 4) {
          const spill = chroma(p, i);
          if (spill >= 145) {
            p.fill(0, i, i + 4);
            continue;
          }
          // A neutral fringe still looks brown on a green blade. Undo the
          // matte against the leaf hue only along its outer JPEG transition.
          let target = 10;
          if (original && spill > -42 && p[i + 1]! < 174) {
            const x = (i / 4) % image.width;
            const step = 4 * image.width;
            if (
              x < 3 ||
              x >= image.width - 3 ||
              i < 3 * step ||
              i >= p.length - 3 * step ||
              [i - 12, i + 12, i - 3 * step, i + 3 * step].some((k) => chroma(original, k) >= 145)
            )
              target = -42;
          }
          if (spill <= target) continue;
          const matte = (spill - target) / (255 - target);
          p[i] = (p[i]! - 255 * matte) / (1 - matte);
          p[i + 1] = p[i + 1]! / (1 - matte);
          p[i + 2] = (p[i + 2]! - 255 * matte) / (1 - matte);
        }
        // The trunk wraps around a cylinder. Extend each irregular bark row
        // through its transparent margins before wrapping the two edges.
        if (id === "bark") {
          const pixels = new Uint32Array(p.buffer);
          for (let y = 0; y < image.height; y++) {
            const row = pixels.subarray(y * image.width, (y + 1) * image.width);
            const left = row.findIndex(Boolean),
              right = row.findLastIndex(Boolean);
            if (left < 0) throw Error("Empty bark row");
            row.fill(row[left]!, 0, left);
            row.fill(row[right]!, right + 1);
          }
        }
        return image;
      }
      // Box coverage and colour have different jobs. A texel votes only with
      // the area of opaque source paint it covers. A weighted median selects
      // a real stroke rather than blending two cel bands into a dirty third one.
      function sampleCel(raw: ImageData, w: number, h: number, anchor: number, rise: number) {
        const out = new ImageData(w, h),
          dst = new Uint32Array(out.data.buffer);
        const src = new Uint32Array(raw.data.buffer),
          scale = raw.height / (h - rise);
        const votes: { i: number; weight: number; luma: number }[] = [];
        // Extend only the supporting trouser leg during the high passing pose.
        // The registration of the eyes, hands and hem remains at source scale.
        const knee = Math.round((h - rise) * 0.846);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const l = anchor + (x - w / 2) * scale,
              r = l + scale;
            const t = (y - Math.max(0, Math.min(rise, y - knee))) * scale,
              b = t + scale;
            let area = 0;
            votes.length = 0;
            for (let v = Math.floor(t); v < Math.min(raw.height, b); v++)
              for (let u = Math.max(0, Math.floor(l)); u < Math.min(r, raw.width); u++) {
                const i = v * raw.width + u;
                if (!src[i]) continue;
                const weight = (Math.min(r, u + 1) - Math.max(l, u)) * (Math.min(b, v + 1) - Math.max(t, v));
                const luma = raw.data[i * 4]! + 2 * raw.data[i * 4 + 1]! + raw.data[i * 4 + 2]!;
                votes.push({ i, weight, luma });
                area += weight;
              }
            if (area < scale * scale * 0.46) continue;
            votes.sort((a, b) => a.luma - b.luma);
            let target = area * 0.5;
            for (const { i, weight } of votes) {
              target -= weight;
              if (target <= 0) {
                dst[y * w + x] = src[i]!;
                break;
              }
            }
          }
        return out;
      }
      const rgba = (rgb: number) => (0xff000000 | ((rgb & 255) << 16) | (rgb & 65280) | (rgb >>> 16)) >>> 0;
      // Closest berry ink to #3a1f2d within the shared 12-level spill limit.
      const ink = rgba(0x3a202c);
      const bright = rgba(0xffd2ad),
        shade = rgba(0xeca17f);
      const white = rgba(0xfffdf3),
        fold = rgba(0xd6d7df);
      // Measured strokes in the source crops. These smiles are only one
      // JPEG pixel wide, so a foreground median can erase them entirely.
      const smiles: Record<string, Rect> = {
        operator: [70, 97, 6, 4],
        researcher: [42, 75, 10, 2],
        scholar_notes: [50, 74, 11, 4],
        scholar_down_idle: [32, 56, 10, 2],
      };
      function retainSmile(raw: ImageData, tile: ImageData, anchor: number, rect: Rect) {
        const [left, top, width, height] = rect;
        const ratio = tile.height / raw.height;
        const pixels = new Uint32Array(tile.data.buffer);
        const line = new Map<number, { row: number; green: number }>();
        // Register the darkest point of each column, retaining the curvature
        // of the original line without spreading it into neighbouring skin.
        for (let x = left; x < left + width; x++) {
          const col = Math.floor((x + 0.5 - anchor) * ratio + tile.width / 2);
          for (let y = top; y < top + height; y++) {
            const green = raw.data[4 * (y * raw.width + x) + 1]!;
            if (green < (line.get(col)?.green ?? 150)) line.set(col, { row: Math.round(y * ratio), green });
          }
        }
        for (const [col, { row }] of line) {
          for (let y = Math.round(top * ratio); y <= Math.round((top + height - 1) * ratio); y++)
            pixels[y * tile.width + col] = y === row ? rgba(0x995345) : bright;
        }
      }
      function finishCel(tile: ImageData, id: string, walker: boolean) {
        const { width: w, height: h, data } = tile;
        const p = new Uint32Array(data.buffer);
        const front = id.includes("down"),
          profile = id.includes("side");
        const face =
          front ||
          profile ||
          [
            "carver",
            "sampler",
            "optician",
            "timekeeper",
            "ferryman",
            "forgesmith",
            "harbormaster",
            "watchkeeper",
            "operator",
            "researcher",
            "patcher",
            "lockkeeper",
            "scholar_notes",
          ].includes(id);
        const coat = front && !id.startsWith("scholar");
        const offsets = [-1, 1, -w, w, 1 - w, 1 + w, -1 - w, -1 + w];
        for (let i = 0; i < p.length; i++) {
          if (!p[i]) continue;
          const x = i % w,
            y = Math.floor(i / w);
          const r = data[4 * i]!,
            g = data[4 * i + 1]!,
            b = data[4 * i + 2]!;
          const skinZone = walker
            ? y > h * 0.16 && y < h * 0.78
            : id === "operator"
              ? (y >= 20 && y < 35 && x > 17 && x < 37) || (y >= 40 && y < 58 && x < 20)
              : id === "patcher"
                ? x >= 19 && x < 46 && y > 15 && y < 37
                : id === "lockkeeper"
                  ? y >= 17 && y < 37 && x > 27
                  : y >= 13 && y < h * 0.38;
          const skin =
            face && skinZone && r >= 204 && g >= 135 && r - g > 23 && r - b > 38 && g >= b + 4 && g - b < 65;
          const shirt =
            (id === "researcher" || coat || (profile && id.startsWith("side"))) &&
            y > h * 0.415 &&
            y < h * 0.79;
          if (skin) p[i] = g >= 182 ? bright : shade;
          else if (shirt && Math.min(r, g, b) > 155 && Math.max(r, g, b) - Math.min(r, g, b) < 43)
            p[i] = r + 2 * g + b > 885 ? white : fold;
          else if (walker && r < 83 && g < 49 && b < 63) p[i] = ink;
        }
        // Remove only tiny foreign islands surrounded by the same swatch.
        // Edge strokes, the mouth, lashes, fasteners and speculars are protected.
        const src = p.slice();
        for (let i = w; i < src.length - w; i++) {
          if (!src[i] || !(i % w) || !((i + 1) % w)) continue;
          const ring = offsets.map((d) => src[i + d]!);
          for (const fill of [bright, shade, white, fold]) {
            if (fill === src[i]) continue;
            if (
              ring.filter((v) => v === fill).length >= 7 &&
              !(walker && Math.floor(i / w) < h * 0.41 && data[i * 4]! < 185)
            ) {
              p[i] = fill;
              break;
            }
          }
        }
      }

      // The two side contacts in row two paint the same near sleeve. Trace
      // that sleeve from col 4 (half-open runs relative to its 58-wide crop)
      // and reflect just the cloth and hand at the shoulder. The original
      // forward hand remains behind the chest. Col 5 supplies the exposed
      // shirt and blue strap. Neither the head nor the stride is reflected.
      function reverseSleeve(contact: ImageData, passing: ImageData) {
        const { width: w } = contact,
          centre = w / 2,
          shift = centre - 29;
        const p = new Uint32Array(contact.data.buffer);
        const sleeve = p.slice();
        const torso = new Uint32Array(passing.data.buffer);
        const runs = [
          [20, 26],
          [19, 27],
          [18, 28],
          [18, 29],
          [18, 30],
          [17, 30],
          [17, 31],
          [17, 32],
          [18, 32],
          [19, 33],
          [20, 35],
          [21, 36],
          [21, 37],
          [22, 40],
          [23, 43],
          [24, 44],
          [25, 48],
          [25, 50],
          [26, 51],
          [27, 52],
          [28, 52],
          [29, 52],
          [31, 52],
          [35, 51],
          [40, 50],
          [43, 49],
          [44, 48],
        ] as const;
        for (const [j, [from, to]] of runs.entries()) {
          const y = j + 45,
            start = w * y + shift;
          for (let x = Math.max(23, from - 3); x <= 40; x++) {
            const v = torso[y * passing.width + x - 2]!;
            if (v && y < 70) p[start + x] = v;
          }
          for (let x = 41; x < to; x++) {
            const i = start + x,
              v = sleeve[i]!;
            if (!v) continue;
            p[i] =
              v === bright
                ? shade
                : rgba(
                    (Math.round((v & 255) * 0.78) << 16) |
                      (Math.round(((v >>> 8) & 255) * 0.79) << 8) |
                      Math.round(((v >>> 16) & 255) * 0.79),
                  );
          }
          for (let x = from; x < to; x++) {
            const v = sleeve[start + x]!;
            if (!v) continue;
            const dest = start + 47 - x;
            p[dest] = x === from && j > 6 ? ink : v;
          }
        }
        // Keep the toes facing forwards, but exchange the light and dark
        // trouser folds so it is now the leading leg that passes in front.
        for (let y = 78; y < contact.height; y++) {
          const row = y * w;
          const leg = (side: number) => {
            const indices: number[] = [];
            for (let x = side * centre; x < (side + 1) * centre; x++) {
              const v = p[row + x]!;
              if (v && v !== ink && ((v >>> 16) & 255) > (v & 255)) indices.push(row + x);
            }
            return indices;
          };
          const left = leg(0),
            right = leg(1);
          for (const [a, b] of [
            [left, right],
            [right, left],
          ] as const)
            if (b.length)
              for (const [i, x] of a.entries())
                p[x] = sleeve[b[Math.floor(((i + 0.5) * b.length) / a.length)]!]!;
        }
      }
      // The far highlights are already in the JPEG, but a single glint on
      // the iris falls below one destination texel. Register it on the mapped
      // pupils only (the researcher is looking down with closed eyelids).
      const glints: Record<string, readonly [number, number][]> = {
        down_idle: [
          [18, 29],
          [32, 29],
        ],
        side_idle: [[37, 28]],
        scholar_down_idle: [
          [16, 26],
          [28, 26],
        ],
        scholar_side_idle: [[31, 24]],
        operator: [[22, 24]],
        lockkeeper: [
          [32, 23],
          [41, 23],
        ],
        patcher: [
          [24, 24],
          [33, 24],
        ],
        scholar_notes: [
          [20, 24],
          [30, 24],
        ],
      };
      function catchlight(tile: ImageData, id: string) {
        const p = new Uint32Array(tile.data.buffer);
        for (const [x, y] of glints[id] ?? []) {
          const i = y * tile.width + x;
          if (!p[i] || (p[i]! & 255) > 161) throw Error(`Missing pupil at ${id} (${x}, ${y})`);
          p[i] = 0xffffffff;
        }
      }

      function outline(tile: ImageData) {
        const p = new Uint32Array(tile.data.buffer),
          w = tile.width;
        for (let i = 0; i < p.length; i++) {
          if (!p[i]) continue;
          if (i % w && (i + 1) % w && p[i - 1] && p[i + 1] && p[i - w] && p[i + w]) continue;
          p[i] = ink;
        }
      }
      // A contact is heel and toe on the same plank. Source antialiasing
      // costs the forward heel its bottom row on three of the four cels.
      // Register that boot at its cuff, without stretching its outline.
      function groundBoot(tile: ImageData, flat: boolean) {
        const { width: w, height: h } = tile;
        const p = new Uint32Array(tile.data.buffer);
        const sole = p.subarray((h - 1) * w);
        if (flat) {
          // Remove a stray downward tick under the flat supporting sole.
          const above = p.subarray((h - 2) * w, (h - 1) * w);
          for (let x = 1; x < w - 1; x++) if (above[x] && above[x - 1] && above[x + 1]) sole[x] = above[x]!;
        } else if (!sole.subarray(w / 2).some(Boolean)) {
          for (let y = h - 1; y > h - 17; y--) p.copyWithin(y * w + w / 2, (y - 1) * w + w / 2, y * w);
        }
      }
      function registerHeads(cels: Map<string, ImageData>, row: readonly string[], cut: number) {
        const base = cels.get(row[0]!)!;
        const ref = new Uint32Array(base.data.buffer);
        for (const id of row.slice(1)) {
          const tile = cels.get(id)!;
          const p = new Uint32Array(tile.data.buffer);
          const delta = (tile.width - base.width) / 2;
          for (let y = 0; y < cut; y++)
            for (let x = 0; x < tile.width; x++) {
              const u = x - delta;
              p[y * tile.width + x] = u < 0 || u >= base.width ? 0 : ref[y * base.width + u]!;
            }
        }
      }
      function wrapEdges({ data: p, width: w, height: h }: ImageData) {
        for (const [length, rows, dx, dy] of [
          [w, h, 1, w],
          [h, w, w, 1],
        ] as const) {
          const band = Math.max(2, Math.round(length / 32));
          for (let row = 0; row < rows; row++) {
            for (let k = 0; k < band; k++) {
              const t = 0.25 + 0.25 * Math.cos((Math.PI * k) / band);
              for (let c = 0; c < 4; c++) {
                const a = 4 * (row * dy + k * dx) + c,
                  b = 4 * (row * dy + (length - 1 - k) * dx) + c;
                const change = (p[b]! - p[a]!) * t;
                p[a] = p[a]! + change;
                p[b] = p[b]! - change;
              }
            }
          }
        }
      }
      // Both material masters have a four-pixel period on both axes. The
      // central 2×2 samples stay inside one stroke, away from JPEG ringing.
      function material({ data, width, height }: ImageData) {
        const image = new ImageData(width / 4, height / 4);
        for (let y = 0; y < image.height; y++)
          for (let x = 0; x < image.width; x++) {
            const a = 4 * ((4 * y + 1) * width + 4 * x + 1);
            const b = a + width * 4;
            const i = 4 * (y * image.width + x);
            for (let c = 0; c < 3; c++)
              image.data[i + c] = (data[a + c]! + data[a + 4 + c]! + data[b + c]! + data[b + 4 + c]!) / 4;
            image.data[i + 3] = 255;
          }
        return image;
      }
      const linear = Array.from({ length: 256 }, (_, i) =>
        i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4,
      );
      // Quantize in OKLab. Each occupied bin gets its mean sRGB colour, so
      // saturated details survive and each material has its own bounded gamut.
      function quantize(p: Uint8ClampedArray, keyed: boolean, steps: number, chromaSteps: number) {
        const bins = new Map<number, number[]>(),
          ids = new Int32Array(p.length / 4);
        for (let i = 0; i < p.length; i += 4) {
          if (!p[i + 3]) continue;
          const r = linear[p[i]!]!,
            g = linear[p[i + 1]!]!,
            b = linear[p[i + 2]!]!;
          const l = Math.cbrt(0.41222147 * r + 0.53633254 * g + 0.05144599 * b);
          const m = Math.cbrt(0.2119035 * r + 0.68069955 * g + 0.10739696 * b);
          const s = Math.cbrt(0.08830246 * r + 0.28171884 * g + 0.6299787 * b);
          const L = Math.round((0.21045426 * l + 0.7936178 * m - 0.00407205 * s) * steps);
          const A = Math.round((1.9779985 * l - 2.4285922 * m + 0.4505937 * s) * chromaSteps);
          const B = Math.round((0.02590404 * l + 0.78277177 * m - 0.80867577 * s) * chromaSteps);
          const id = (L * 128 + A) * 128 + B;
          const bin = bins.get(id) ?? [0, 0, 0, 0];
          for (let c = 0; c < 3; c++) bin[c] = bin[c]! + p[i + c]!;
          bin[3] = bin[3]! + 1;
          bins.set(id, bin);
          ids[i / 4] = id;
        }
        if (!bins.size) throw Error("Empty sprite after keying");
        for (let i = 0; i < p.length; i += 4) {
          if (!p[i + 3]) continue;
          const bin = bins.get(ids[i / 4]!)!;
          for (let c = 0; c < 3; c++) p[i + c] = bin[c]! / bin[3]!;
          if (keyed) p[i + 1] = Math.max(p[i + 1]!, Math.min(p[i]!, p[i + 2]!) - 8);
        }
      }
      // Reject a stale rectangle even when the displaced detail is a detached
      // wisp of steam, a tuft of grass or one of the three individual petals.
      function verifyCrops(
        src: CanvasRenderingContext2D,
        frames: Record<string, { source: Rect }>,
        partial = false,
      ) {
        const { width, height } = src.canvas;
        const p = src.getImageData(0, 0, width, height).data;
        const used = new Uint8Array(width * height);
        for (const [
          id,
          {
            source: [x, y, w, h],
          },
        ] of Object.entries(frames)) {
          let l = width,
            r = 0,
            t = height,
            b = 0;
          for (let j = y; j < y + h; j++)
            for (let i = x; i < x + w; i++) {
              const k = j * width + i;
              if (used[k]) throw Error(`Overlapping crop: ${id}`);
              used[k] = 1;
              if (chroma(p, k * 4) >= 145) continue;
              l = Math.min(l, i);
              r = Math.max(r, i);
              t = Math.min(t, j);
              b = Math.max(b, j);
            }
          // Only a subset of each character master ships. Check the full
          // perimeter so no connected stroke can fall outside its frame.
          if (x < 0 || y < 0 || x + w > width || y + h > height) throw Error(`Crop outside master: ${id}`);
          if (partial)
            for (let j = y - 1; j <= y + h; j++)
              for (let i = x - 1; i <= x + w; i++) {
                if (i < 0 || i >= width || j < 0 || j >= height) continue;
                if (j >= y && j < y + h && i >= x && i < x + w) continue;
                if (chroma(p, 4 * (j * width + i)) < 145) throw Error(`Clipped crop: ${id}`);
              }
          if (l !== x || t !== y || r !== x + w - 1 || b !== y + h - 1)
            throw Error(`Loose crop: ${id} [${l}, ${t}, ${r - l + 1}, ${b - t + 1}]`);
        }
        if (partial) return;
        for (let i = 0; i < used.length; i++)
          if (!used[i] && chroma(p, i * 4) < 145)
            throw Error(`Unclaimed pixel at ${i % width},${Math.floor(i / width)}`);
      }
      const results = [];
      for (const { name, layout, url, masters } of sheets) {
        const src = url ? await decode(url, 1024, 1024) : null;
        const keyed = !src || name === "foliage";
        const sources = new Map<Master, CanvasRenderingContext2D>();
        for (const [master, uri] of masters) sources.set(master, await decode(uri, 1024, 1024));
        const entries = Object.entries(layout.frames);
        if (!src) {
          for (const [master, ctx] of sources) {
            const frames = Object.fromEntries(entries.filter(([, v]) => v.master === master));
            verifyCrops(ctx, frames, master === "companions" || master === "companions-stage1");
          }
        } else if (keyed) verifyCrops(src, layout.frames);
        const out = canvas(layout.width, layout.height);
        const cels = new Map<string, ImageData>();
        for (const [id, { source, rect, master, anchor, rise }] of entries) {
          const raw = (master ? sources.get(master)! : src!).getImageData(...source);
          if (!master) {
            cels.set(id, keyed ? key(raw, id) : material(raw));
            continue;
          }
          const tile = sampleCel(key(raw, id), rect[2], rect[3], anchor!, rise!);
          if (name === "workshops") {
            quantize(tile.data, true, 34, 24);
            if (master === "artisans-acts") {
              finishCel(tile, id, false);
              outline(tile);
            }
            cels.set(id, tile);
            continue;
          }
          quantize(tile.data, true, 42, 32);
          finishCel(tile, id, master === "walkers");
          const smile = smiles[id];
          if (smile) retainSmile(raw, tile, anchor!, smile);
          cels.set(id, tile);
        }
        if (name === "companions") {
          reverseSleeve(cels.get("sideB")!, cels.get("sidePassB")!);
          // Both back rows repeat the trailing sole in their contact cels.
          // Reflect only trousers and boots, below the bag and coat hem.
          for (const [id, start] of [
            ["up_R", 78],
            ["scholar_upB", 75],
          ] as const) {
            const rear = cels.get(id)!;
            const boots = new Uint32Array(rear.data.buffer);
            for (let y = start; y < rear.height; y++)
              boots.subarray(y * rear.width, (y + 1) * rear.width).reverse();
          }
          for (const [id, tile] of cels) catchlight(tile, id);
          for (const [role, directions] of Object.entries(cycles)) {
            for (const [dir, row] of Object.entries(directions)) {
              const end = role === "maker" ? (dir === "down" ? 44 : dir === "side" ? 42 : 39) : 38;
              registerHeads(cels, row, end);
              for (const [n, id] of row.entries()) {
                if (dir !== "up" || n % 2 === 0) groundBoot(cels.get(id)!, dir === "down" || n % 2 === 0);
              }
            }
          }
          for (const tile of cels.values()) outline(tile);
        }
        for (const [id, { rect, wrap }] of entries) {
          const [x, y, w, h] = rect;
          const tile = cels.get(id)!;
          if (tile.width !== w || tile.height !== h) throw Error(`Wrong texel grid: ${id}`);
          if (wrap) wrapEdges(tile);
          if (!keyed) quantize(tile.data, false, 52, 48);
          const guard = new ImageData(w + 2, h + 2);
          const data = new Uint32Array(guard.data.buffer),
            pixels = new Uint32Array(tile.data.buffer);
          for (let j = -1; j <= h; j++)
            for (let i = -1; i <= w; i++) {
              const u = wrap ? (i + w) % w : Math.max(0, Math.min(i, w - 1));
              const v = wrap ? (j + h) % h : Math.max(0, Math.min(j, h - 1));
              data[(j + 1) * (w + 2) + i + 1] = pixels[v * w + u]!;
            }
          out.putImageData(guard, x - 1, y - 1);
        }
        if (name === "foliage") {
          const sheet = out.getImageData(0, 0, layout.width, layout.height);
          quantize(sheet.data, true, 24, 16);
          out.putImageData(sheet, 0, 0);
        }
        // Chromium encodes WebP at quality 1 as VP8L. Verify the codec and
        // every decoded channel before allowing any of the atlas writes.
        const webp = out.canvas.toDataURL("image/webp", 1);
        const check = await decode(webp, layout.width, layout.height);
        const original = out.getImageData(0, 0, layout.width, layout.height).data;
        const p = check.getImageData(0, 0, layout.width, layout.height).data;
        let spill = 0;
        for (let i = 0; i < p.length; i++) {
          if (p[i] !== original[i]) throw Error(`${name}: lossless round-trip failed at byte ${i}`);
          if (keyed && i % 4 === 0 && p[i + 3]! > 12 && Math.min(p[i]!, p[i + 2]!) - p[i + 1]! > 12) spill++;
        }
        results.push({ name, bytes: webp.split(",")[1]!, spill });
      }
      return results;
    },
    {
      cycles: walkCycles,
      sheets: Object.entries(inputs).map(([name, layout]) => ({
        name,
        layout,
        url:
          name === "companions" || name === "workshops"
            ? null
            : jpeg(name === "tech" ? "materials-tech" : name),
        masters: [
          ...new Set(Object.values(layout.frames).flatMap((frame) => (frame.master ? [frame.master] : []))),
        ].map((master) => [master, jpeg(master)] as const),
      })),
    },
  );
  const images = outputs.map(({ name, bytes }) => ({ name, buf: Buffer.from(bytes, "base64") }));
  const bytes = images.reduce((s, { buf }) => s + buf.length, 0);
  const spill = outputs.reduce((s, item) => s + item.spill, 0);
  console.log(
    "WebP bytes",
    images.map(({ buf }) => buf.length),
    "sum",
    bytes,
    "chroma spill",
    spill,
  );
  // Extended WebP can carry a VP8X header and an ICC profile before VP8L.
  if (images.some(({ buf }) => !buf.includes("VP8L")) || spill || bytes > 950_000 || bytes < 80_000)
    throw Error("Material audit failed");
  for (const { name, buf } of images) writeFileSync(`src/content/town/${name}.webp`, buf);
} finally {
  await browser.close();
}
