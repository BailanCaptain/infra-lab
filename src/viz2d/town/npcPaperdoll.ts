import * as T from "three";
import { pixelFilter } from "./atlas";
import { CHAR_TEXELS_PER_METRE, type Rect } from "./texels";

export type NpcHeadgearId = "none" | "straw_hat" | "goggles" | "scarf" | "apron";
export type NpcHandPropId = "none" | "teacup" | "ledger" | "calipers" | "scroll" | "wrench" | "lantern";
export type NpcIdleRecipeId = "tea" | "read" | "inspect" | "forge" | "watch";
export type NpcStripFrame = 0 | 1 | 2 | 3;

export interface PaperdollDyeSpec {
  readonly tunicHex: number;
  readonly accentHex: number;
  readonly mix: number;
  readonly skinShift: readonly [number, number, number];
}

export interface PaperdollBuildInput {
  readonly source: HTMLImageElement | HTMLCanvasElement;
  readonly rect: Rect;
  readonly mirror: boolean;
  readonly dye: PaperdollDyeSpec;
  readonly headgear: NpcHeadgearId;
  readonly handProp: NpcHandPropId;
  readonly recipe: NpcIdleRecipeId;
}

export interface PaperdollPixelsResult {
  readonly pixels: Uint8Array;
  readonly stripW: number;
  readonly cellW: number;
  readonly cellH: number;
  readonly widthMetres: number;
  readonly heightMetres: number;
}

export interface PaperdollStripResult {
  readonly texture: T.DataTexture;
  readonly cellW: number;
  readonly cellH: number;
  readonly widthMetres: number;
  readonly heightMetres: number;
}

const PAD_X = 6;
const PAD_TOP = 7;
const INK: readonly [number, number, number] = [36, 26, 24];

type PixelStamp = {
  readonly rows: readonly string[];
  readonly palette: Readonly<Record<string, readonly [number, number, number]>>;
};

const HEADGEAR_STAMPS: Readonly<Record<Exclude<NpcHeadgearId, "none">, PixelStamp>> = {
  straw_hat: {
    rows: [
      "......OOOOOOOOOO......",
      ".....OHHHHHHHHHHO.....",
      "....OHHHSSSSSSHHHO....",
      "....OHHSSSSSSSSSHO....",
      "....ORRRRRRRRRRRRO....",
      ".OOOHHHHHHHHHHHHHHOOO.",
      "OHHHHHSSSSSSSSSSHHHHHO",
      "OOOOOOOOOOOOOOOOOOOOOO",
    ],
    palette: { O: INK, H: [238, 202, 122], S: [212, 166, 86], R: [186, 74, 54] },
  },
  goggles: {
    rows: [".OOOO..OOOO.", "OBCCBOOBCCBO", "OBCWBOOBCWBO", ".OOOOSSOOOO."],
    palette: { O: INK, B: [214, 162, 76], C: [94, 224, 232], W: [246, 252, 252], S: [118, 76, 48] },
  },
  scarf: {
    rows: [".OOOOOOOOOO.", "ORRRRRRRRRRO", ".OORRRRRROO.", "....ORROOO..", ".....ORRRRO.", "......OOOO.."],
    palette: { O: INK, R: [188, 76, 58] },
  },
  apron: {
    rows: [
      ".OO......OO.",
      ".OOOOOOOOOO.",
      ".OAAAAAAAHO.",
      ".OAAAAAAAHO.",
      ".OAAOOOOAHO.",
      ".OAAPPPPAHO.",
      ".OAAAAAAAHO.",
      ".OOOOOOOOOO.",
    ],
    palette: { O: INK, A: [218, 196, 158], H: [186, 162, 124], P: [160, 134, 98] },
  },
};

const HAND_PROP_STAMPS: Readonly<Record<Exclude<NpcHandPropId, "none">, PixelStamp>> = {
  teacup: {
    rows: ["...S..S..", "..S..S...", ".OOOOOOO.", ".OWTTTWO.", "OOWWWWWOO", "O.OWWWO.O", "..OOOOO.."],
    palette: { O: INK, S: [246, 242, 232], W: [246, 240, 226], T: [98, 182, 124] },
  },
  ledger: {
    rows: [".OOOOOOOO.", "OBBBBBPGWO", "OBBBBBBWWO", "OBBGGGBWWO", "OBBBBBBWWO", "OBBBBBBWWO", ".OOOOOOOO."],
    palette: { O: INK, B: [122, 74, 48], P: [194, 72, 54], G: [228, 184, 94], W: [244, 236, 214] },
  },
  calipers: {
    rows: ["...OOOO...", "..OBGGGO..", "..OOOOOO..", ".OBBOOBBO.", ".OBO..OBO.", "OBO....OBO", "OO......OO"],
    palette: { O: INK, B: [198, 146, 68], G: [244, 208, 118] },
  },
  scroll: {
    rows: ["..OOOOOO..", ".OGWWWWGO.", ".OWWRRWWO.", ".OWWRRWWO.", ".OGWWWWGO.", "..OOOOOO.."],
    palette: { O: INK, G: [216, 168, 86], W: [246, 236, 210], R: [198, 68, 52] },
  },
  wrench: {
    rows: [".OOO..OOO.", "OMMOOOOOMO", ".OOMMMMOO.", "...OMMO...", "...OMMO...", "...OMMO...", "...OOOO..."],
    palette: { O: INK, M: [164, 178, 190] },
  },
  lantern: {
    rows: ["...OOOO...", "..O....O..", ".OOOOOOOO.", ".OBYYYYBO.", ".OBYWWYBO.", ".OBYYYYBO.", ".OOOOOOOO."],
    palette: { O: INK, B: [188, 136, 64], Y: [252, 198, 88], W: [255, 246, 204] },
  },
};

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function hexToRgb(hex: number): readonly [number, number, number] {
  return [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
}

function liftNonBlack(r: number, g: number, b: number): readonly [number, number, number] {
  const m = Math.max(r, g, b);
  if (m >= 26) return [r, g, b];
  const d = 26 - m;
  return [clampByte(r + d + 2), clampByte(g + d), clampByte(b + d + 1)];
}

function isPeachSkinPixel(r: number, g: number, b: number): boolean {
  return r >= 148 && g >= 102 && b >= 68 && r > g + 16 && g > b + 8 && b / Math.max(1, r) > 0.36;
}

function dyePixelDiscrete(
  r: number,
  g: number,
  b: number,
  targetRgb: readonly [number, number, number],
  mix: number,
): readonly [number, number, number] {
  const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  // Quantize shading into 4 crisp 16-bit cel steps so dyed fabric never looks airbrushed
  const qLuma = Math.max(0.16, Math.round(luma * 5) / 5);
  const tLuma = Math.max(0.22, (0.299 * targetRgb[0] + 0.587 * targetRgb[1] + 0.114 * targetRgb[2]) / 255);
  const gain = qLuma / tLuma;
  const hi = Math.max(0, (qLuma - tLuma * 1.05) * 95);
  const dr = clampByte(targetRgb[0] * gain + hi);
  const dg = clampByte(targetRgb[1] * gain + hi);
  const db = clampByte(targetRgb[2] * gain + hi);
  return liftNonBlack(
    clampByte(r * (1 - mix) + dr * mix),
    clampByte(g * (1 - mix) + dg * mix),
    clampByte(b * (1 - mix) + db * mix),
  );
}

function stampOverlay(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  ox: number,
  oy: number,
  stamp: PixelStamp,
  flipX = false,
): void {
  for (let sy = 0; sy < stamp.rows.length; sy++) {
    const row = stamp.rows[sy]!;
    const py = oy + sy;
    if (py < 0 || py >= h) continue;
    for (let sx = 0; sx < row.length; sx++) {
      const ch = row[flipX ? row.length - 1 - sx : sx]!;
      if (ch === ".") continue;
      const col = stamp.palette[ch];
      if (!col) continue;
      const px = ox + sx;
      if (px < 0 || px >= w) continue;
      const idx = (py * w + px) * 4;
      buf[idx] = col[0];
      buf[idx + 1] = col[1];
      buf[idx + 2] = col[2];
      buf[idx + 3] = 255;
    }
  }
}

const WAVE_HAND_STAMP: PixelStamp = {
  rows: [".OOO.", "OSSS0", "OSSSO", "OSSSO", ".OOO."],
  palette: { O: INK, "0": INK, S: [238, 190, 154] },
};

interface SheetPixelCache {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

const sourceSheetCache = new WeakMap<HTMLImageElement | HTMLCanvasElement, SheetPixelCache>();

function getSheetPixels(source: HTMLImageElement | HTMLCanvasElement): SheetPixelCache | null {
  const cached = sourceSheetCache.get(source);
  if (cached) return cached;
  const sw = source.width;
  const sh = source.height;
  if (!(sw > 0 && sh > 0) || typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;
  canvas.width = 0;
  canvas.height = 0;
  const entry: SheetPixelCache = { data, width: sw, height: sh };
  sourceSheetCache.set(source, entry);
  return entry;
}

function extractSourcePixels(
  source: HTMLImageElement | HTMLCanvasElement,
  rect: Rect,
): Uint8ClampedArray | null {
  const sheet = getSheetPixels(source);
  if (!sheet) return null;
  const [rx, ry, rw, rh] = rect;
  const out = new Uint8ClampedArray(rw * rh * 4);
  const srcStride = sheet.width * 4;
  const dstStride = rw * 4;
  for (let y = 0; y < rh; y++) {
    const sy = ry + y;
    if (sy < 0 || sy >= sheet.height) continue;
    const srcOff = sy * srcStride + rx * 4;
    out.set(sheet.data.subarray(srcOff, srcOff + dstStride), y * dstStride);
  }
  return out;
}

export function buildNpcPaperdollPixels(input: PaperdollBuildInput): PaperdollPixelsResult {
  const [, , rw, rh] = input.rect;
  const cellW = rw + PAD_X * 2;
  const cellH = rh + PAD_TOP;
  const stripW = cellW * 4;
  const widthMetres = cellW / CHAR_TEXELS_PER_METRE;
  const heightMetres = cellH / CHAR_TEXELS_PER_METRE;

  const raw = extractSourcePixels(input.source, input.rect);
  if (!raw) {
    return { pixels: new Uint8Array(stripW * cellH * 4), stripW, cellW, cellH, widthMetres, heightMetres };
  }

  const base = new Uint8ClampedArray(cellW * cellH * 4);
  const tunicRgb = hexToRgb(input.dye.tunicHex);
  const accentRgb = hexToRgb(input.dye.accentHex);
  const [skR, skG, skB] = input.dye.skinShift;

  let topOpaqueY = cellH - 1;
  let faceSumX = 0;
  let faceCount = 0;
  let faceMaxY = Math.round(PAD_TOP + rh * 0.34);
  const skinMask = new Uint8Array(cellW * cellH);

  // Pass 1: copy mirrored cel into padded cell, lift dead blacks >= 26/255, and dye discrete garment zones
  for (let sy = 0; sy < rh; sy++) {
    const dy = PAD_TOP + sy;
    const vFromBottom = (rh - 1 - sy) / Math.max(1, rh - 1);
    for (let sx = 0; sx < rw; sx++) {
      const srcX = input.mirror ? rw - 1 - sx : sx;
      const si = (sy * rw + srcX) * 4;
      const a = raw[si + 3]!;
      if (a < 116) continue;
      const dx = PAD_X + sx;
      if (dy < topOpaqueY) topOpaqueY = dy;

      let r = raw[si]!;
      let g = raw[si + 1]!;
      let b = raw[si + 2]!;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const skin = isPeachSkinPixel(r, g, b);
      const di = dy * cellW + dx;

      if (skin) {
        skinMask[di] = 1;
        r = clampByte(r * skR);
        g = clampByte(g * skG);
        b = clampByte(b * skB);
        if (vFromBottom >= 0.56 && vFromBottom <= 0.86) {
          faceSumX += dx;
          faceCount++;
          if (dy > faceMaxY) faceMaxY = dy;
        }
      } else if (input.dye.mix > 0.001 && maxC > 62 && minC < 226) {
        // Discrete pixel-cluster garment vs headgear dye (covers long coats/aprons down to 9% above boot soles)
        if (vFromBottom >= 0.09 && vFromBottom <= 0.59) {
          [r, g, b] = dyePixelDiscrete(r, g, b, tunicRgb, input.dye.mix);
        } else if (vFromBottom >= 0.78) {
          [r, g, b] = dyePixelDiscrete(r, g, b, accentRgb, input.dye.mix * 0.88);
        }
      }
      [r, g, b] = liftNonBlack(r, g, b);
      const outIdx = di * 4;
      base[outIdx] = r;
      base[outIdx + 1] = g;
      base[outIdx + 2] = b;
      base[outIdx + 3] = 255;
    }
  }

  const centerX = faceCount > 4 ? Math.round(faceSumX / faceCount) : Math.round(cellW * 0.5);
  const waistY = cellH - Math.max(10, Math.round(rh * 0.34));

  // Locate dark eye pixels inside face band (surrounded horizontally or vertically by peach skin)
  const eyeIndices: number[] = [];
  const eyeTop = Math.max(PAD_TOP + 3, topOpaqueY + Math.round(rh * 0.12));
  const eyeBot = Math.min(cellH - 12, topOpaqueY + Math.round(rh * 0.38));
  for (let y = eyeTop; y <= eyeBot; y++) {
    for (let x = Math.max(2, centerX - 12); x <= Math.min(cellW - 3, centerX + 12); x++) {
      const idx = y * cellW + x;
      const p = idx * 4;
      if (base[p + 3]! < 200 || skinMask[idx]) continue;
      const maxC = Math.max(base[p]!, base[p + 1]!, base[p + 2]!);
      const minC = Math.min(base[p]!, base[p + 1]!, base[p + 2]!);
      const isDarkPupil = maxC < 88;
      const isEyeCatchlight = minC > 220;
      if (!isDarkPupil && !isEyeCatchlight) continue;
      const nearSkin =
        skinMask[idx - 1] ||
        skinMask[idx + 1] ||
        skinMask[idx + cellW] ||
        skinMask[idx - cellW] ||
        skinMask[idx + cellW * 2];
      if (nearSkin) eyeIndices.push(idx);
    }
  }

  // Stamp silhouette-breaking headgear / apron layer
  if (input.headgear !== "none") {
    const hs = HEADGEAR_STAMPS[input.headgear];
    const sw = hs.rows[0]!.length;
    const hx = Math.round(centerX - sw * 0.5);
    const hy =
      input.headgear === "straw_hat"
        ? Math.max(0, topOpaqueY - 2)
        : input.headgear === "goggles"
          ? Math.max(1, topOpaqueY + 4)
          : input.headgear === "scarf"
            ? Math.min(waistY - 6, faceMaxY + 1)
            : Math.max(faceMaxY + 2, waistY - 6);
    stampOverlay(base, cellW, cellH, hx, hy, hs, input.mirror);
  }

  // Determine outer grip anchor for ~10px handheld prop
  const propSide = input.mirror ? -1 : 1;
  const propStamp = input.handProp !== "none" ? HAND_PROP_STAMPS[input.handProp] : null;
  const pw = propStamp ? propStamp.rows[0]!.length : WAVE_HAND_STAMP.rows[0]!.length;
  const gripX = Math.max(
    0,
    Math.min(cellW - pw, Math.round(centerX + propSide * Math.max(6, rw * 0.24) - pw * 0.5)),
  );
  const gripY = Math.max(PAD_TOP + 6, waistY - 9);

  // Build 4-cel strip: f0=rest, f1=legs-frozen +1px upper breath, f2=closed-eye blink, f3=recipe/wave lift
  const frames: Uint8ClampedArray[] = [0, 1, 2, 3].map(() => new Uint8ClampedArray(cellW * cellH * 4));
  frames[0]!.set(base);
  frames[2]!.set(base);

  // Close eyelids cleanly on f2
  for (const idx of eyeIndices) {
    const p = idx * 4;
    const isLowerLash = skinMask[idx + cellW] === 1;
    frames[2]![p] = isLowerLash ? 78 : 226;
    frames[2]![p + 1] = isLowerLash ? 52 : 178;
    frames[2]![p + 2] = isLowerLash ? 44 : 146;
    frames[2]![p + 3] = 255;
  }

  // f1 & f3: copy legs (y >= waistY) verbatim (0px leg movement!), shift upper body (y < waistY) up by -1 row (+1px)
  for (const fi of [1, 3] as const) {
    const dst = frames[fi]!;
    for (let y = waistY; y < cellH; y++) {
      const start = y * cellW * 4;
      dst.set(base.subarray(start, start + cellW * 4), start);
    }
    for (let y = 1; y <= waistY; y++) {
      const srcStart = y * cellW * 4;
      const dstStart = (y - 1) * cellW * 4;
      for (let i = 0; i < cellW * 4; i += 4) {
        if (base[srcStart + i + 3]! > 0) {
          dst[dstStart + i] = base[srcStart + i]!;
          dst[dstStart + i + 1] = base[srcStart + i + 1]!;
          dst[dstStart + i + 2] = base[srcStart + i + 2]!;
          dst[dstStart + i + 3] = 255;
        }
      }
    }
  }

  if (propStamp) {
    stampOverlay(frames[0]!, cellW, cellH, gripX, gripY, propStamp, input.mirror);
    stampOverlay(frames[1]!, cellW, cellH, gripX, gripY - 1, propStamp, input.mirror);
    stampOverlay(frames[2]!, cellW, cellH, gripX, gripY, propStamp, input.mirror);
    const liftRows = input.recipe === "tea" ? 4 : 3;
    stampOverlay(frames[3]!, cellW, cellH, gripX, Math.max(1, gripY - liftRows), propStamp, input.mirror);
  } else {
    stampOverlay(frames[3]!, cellW, cellH, gripX, Math.max(2, eyeTop), WAVE_HAND_STAMP, input.mirror);
  }

  // Pack 4 cells bottom-up into [stripW, cellH] RGBA DataTexture (flipY = false)
  const out = new Uint8Array(stripW * cellH * 4);
  for (let f = 0; f < 4; f++) {
    const cell = frames[f]!;
    for (let yTop = 0; yTop < cellH; yTop++) {
      const outRow = cellH - 1 - yTop;
      const srcOff = yTop * cellW * 4;
      const dstOff = (outRow * stripW + f * cellW) * 4;
      out.set(cell.subarray(srcOff, srcOff + cellW * 4), dstOff);
    }
  }

  return { pixels: out, stripW, cellW, cellH, widthMetres, heightMetres };
}

export function buildNpcPaperdollStrip(input: PaperdollBuildInput): PaperdollStripResult {
  const built = buildNpcPaperdollPixels(input);
  const texture = new T.DataTexture(built.pixels, built.stripW, built.cellH, T.RGBAFormat);
  texture.colorSpace = T.SRGBColorSpace;
  pixelFilter(texture);
  return {
    texture,
    cellW: built.cellW,
    cellH: built.cellH,
    widthMetres: built.widthMetres,
    heightMetres: built.heightMetres,
  };
}

export interface PackedStripRect {
  /** Normalized atlas UV rect: [u0, v0, cellU, cellV] where frame f occupies u0 + f * cellU. */
  readonly u0: number;
  readonly v0: number;
  readonly cellU: number;
  readonly cellV: number;
}

export interface PackedPaperdollAtlas {
  readonly texture: T.DataTexture;
  readonly width: number;
  readonly height: number;
  readonly rects: readonly PackedStripRect[];
}

/**
 * Shelf-packs multiple 4-frame bottom-up RGBA paperdoll strips into ONE shared DataTexture
 * with a 1px transparent gutter between strips so instanced shaders never bleed neighbors.
 */
export function packPaperdollAtlas(
  strips: readonly {
    readonly pixels: Uint8Array;
    readonly stripW: number;
    readonly cellW: number;
    readonly cellH: number;
  }[],
  maxWidth = 1024,
): PackedPaperdollAtlas {
  if (!strips.length) {
    const tex = new T.DataTexture(new Uint8Array(4), 1, 1, T.RGBAFormat);
    tex.colorSpace = T.SRGBColorSpace;
    pixelFilter(tex);
    return { texture: tex, width: 1, height: 1, rects: [] };
  }
  const placements: { ox: number; oy: number }[] = [];
  let cursorX = 1;
  let cursorY = 1;
  let rowH = 0;
  let atlasW = 2;

  for (const s of strips) {
    if (cursorX > 1 && cursorX + s.stripW + 1 > maxWidth) {
      cursorX = 1;
      cursorY += rowH + 1;
      rowH = 0;
    }
    placements.push({ ox: cursorX, oy: cursorY });
    cursorX += s.stripW + 1;
    if (cursorX > atlasW) atlasW = cursorX;
    if (s.cellH > rowH) rowH = s.cellH;
  }
  const atlasH = Math.max(2, cursorY + rowH + 1);
  const data = new Uint8Array(atlasW * atlasH * 4);
  const rects: PackedStripRect[] = [];

  for (let i = 0; i < strips.length; i++) {
    const s = strips[i]!;
    const { ox, oy } = placements[i]!;
    const rowBytes = s.stripW * 4;
    for (let y = 0; y < s.cellH; y++) {
      const srcOff = y * rowBytes;
      const dstOff = ((oy + y) * atlasW + ox) * 4;
      data.set(s.pixels.subarray(srcOff, srcOff + rowBytes), dstOff);
    }
    rects.push({
      u0: ox / atlasW,
      v0: oy / atlasH,
      cellU: s.cellW / atlasW,
      cellV: s.cellH / atlasH,
    });
  }

  const texture = new T.DataTexture(data, atlasW, atlasH, T.RGBAFormat);
  texture.colorSpace = T.SRGBColorSpace;
  pixelFilter(texture);
  return { texture, width: atlasW, height: atlasH, rects };
}

export function evaluateNpcStripFrame(input: {
  readonly breathSeed: number;
  readonly blinkSeed: number;
  readonly recipeSeed: number;
  readonly recipe: NpcIdleRecipeId;
  readonly time: number;
  readonly waveStartTime: number;
  readonly dialogOpen: boolean;
  readonly reduced: boolean;
}): NpcStripFrame {
  if (input.reduced || input.time <= 0) return 0;

  // Staggered 4.3s / 0.13s eye-blink (~8 frames @ 60Hz, decoupled from breath seed)
  const blinkPhase = (input.time + input.blinkSeed * 4.3) % 4.3;
  if (blinkPhase < 0.13) return 2;

  if (!input.dialogOpen) {
    // One-shot proximity friendly double-wave: 0.5s wave -> 0.3s lowered-hand rest -> 0.5s wave
    const wt = input.waveStartTime >= 0 ? input.time - input.waveStartTime : -1;
    if (wt >= 0 && wt < 1.3) {
      if (wt < 0.5 || wt >= 0.8) return 3;
    } else {
      // Relaxed Action Recipes (mostly calm, ~15-18% active gesture window)
      const period = input.recipe === "read" ? 6.4 : 6.8;
      const rp = (input.time + input.recipeSeed * period) % period;
      const activeStart = input.recipe === "read" ? 2.6 : 2.4;
      const activeEnd = input.recipe === "read" ? 3.5 : 3.6;
      if (rp >= activeStart && rp < activeEnd) return 3;
    }
  }

  // Calm 3.4s legs-frozen +1px upper-body breath
  const breath = Math.round(
    0.5 + 0.5 * Math.sin((input.time * 2 * Math.PI) / 3.4 + input.breathSeed * 6.28318),
  );
  return breath > 0 ? 1 : 0;
}
