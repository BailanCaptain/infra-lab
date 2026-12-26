import { inflateSync } from "node:zlib";
import { expect, type Page } from "@playwright/test";

export interface WhitespaceMeasurement {
  readonly width: number;
  readonly height: number;
  readonly siteNavReserved: number;
  readonly totalGridCells: number;
  readonly cleanCells: number;
  readonly viewportRatio: number;
  readonly workAreaRatio: number;
  readonly stageBodyCells: number;
  readonly stageBodyCleanCells: number;
  readonly stageBodyRatio: number;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decode an 8-bit RGB or RGBA non-interlaced PNG buffer (as produced by Chromium `page.screenshot()`).
 */
export function decodePngRgb(png: Buffer): {
  readonly width: number;
  readonly height: number;
  readonly bpp: number;
  readonly pixels: Uint8Array;
} {
  if (png.length < 33 || png.readUInt32BE(0) !== 0x89504e47) {
    throw new Error("Invalid PNG header");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];

  while (offset + 8 <= png.length) {
    const len = png.readUInt32BE(offset);
    const type = png.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (type === "IHDR") {
      width = png.readUInt32BE(dataStart);
      height = png.readUInt32BE(dataStart + 4);
      bitDepth = png[dataStart + 8]!;
      colorType = png[dataStart + 9]!;
    } else if (type === "IDAT") {
      idatChunks.push(png.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth}, colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idatChunks));
  const pixels = new Uint8Array(height * stride);

  let src = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[src++]!;
    const rowOff = y * stride;
    const prevOff = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const byte = raw[src++]!;
      const a = x >= bpp ? pixels[rowOff + x - bpp]! : 0;
      const b = y > 0 ? pixels[prevOff + x]! : 0;
      const c = x >= bpp && y > 0 ? pixels[prevOff + x - bpp]! : 0;
      let val = byte;
      if (filter === 1) val = (byte + a) & 0xff;
      else if (filter === 2) val = (byte + b) & 0xff;
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (byte + paethPredictor(a, b, c)) & 0xff;
      pixels[rowOff + x] = val;
    }
  }

  return { width, height, bpp, pixels };
}

function countCleanCellsInBand(
  pixels: Uint8Array,
  width: number,
  bpp: number,
  bgR: number,
  bgG: number,
  bgB: number,
  yStart: number,
  yEnd: number,
): { readonly totalCells: number; readonly cleanCells: number } {
  const stride = width * bpp;
  const cols = Math.floor(width / 16);
  const rows = Math.floor(Math.max(0, yEnd - yStart) / 16);
  let cleanCells = 0;

  for (let r = 0; r < rows; r++) {
    const y0 = yStart + r * 16;
    for (let c = 0; c < cols; c++) {
      const x0 = c * 16;
      let matching = 0;
      for (let dy = 0; dy < 16; dy++) {
        const rowBase = (y0 + dy) * stride;
        for (let dx = 0; dx < 16; dx++) {
          const p = rowBase + (x0 + dx) * bpp;
          if (
            Math.abs(pixels[p]! - bgR) <= 4 &&
            Math.abs(pixels[p + 1]! - bgG) <= 4 &&
            Math.abs(pixels[p + 2]! - bgB) <= 4
          ) {
            matching++;
          }
        }
      }
      if (matching >= 244) cleanCells++;
    }
  }
  return { totalCells: rows * cols, cleanCells };
}

/**
 * §2.2 exact 16×16 CSS px grid clean canvas whitespace measurement from a real browser screenshot.
 * A 16×16 cell is clean iff >= 244 / 256 pixels match canvas RGB within ±4 per channel.
 * Returns:
 * - `viewportRatio`: clean cells in `[siteNavReserved, height)` / full viewport area
 * - `workAreaRatio`: clean cells in `[siteNavReserved, height)` / work area `[siteNavReserved, height)`
 * - `stageBodyRatio`: clean cells strictly inside `[siteNavReserved + 48, height - 48)` (excluding both 48px bars)
 */
export function measurePng16x16Whitespace(
  png: Buffer,
  theme: "porcelain" | "basalt",
  siteNavReserved: number,
): WhitespaceMeasurement {
  const { width, height, bpp, pixels } = decodePngRgb(png);
  const [bgR, bgG, bgB] = theme === "basalt" ? [15, 17, 23] : [247, 246, 242];

  const startY = Math.min(height, Math.max(0, Math.round(siteNavReserved)));
  const work = countCleanCellsInBand(pixels, width, bpp, bgR, bgG, bgB, startY, height);

  const stageY0 = Math.min(height, startY + 48);
  const stageY1 = Math.max(stageY0, height - 48);
  const stage = countCleanCellsInBand(pixels, width, bpp, bgR, bgG, bgB, stageY0, stageY1);

  const cleanArea = work.cleanCells * 256;
  const viewportArea = width * height;
  const workArea = width * Math.max(1, height - startY);
  const stageArea = width * Math.max(1, stageY1 - stageY0);

  return {
    width,
    height,
    siteNavReserved: startY,
    totalGridCells: work.totalCells,
    cleanCells: work.cleanCells,
    viewportRatio: viewportArea > 0 ? cleanArea / viewportArea : 0,
    workAreaRatio: workArea > 0 ? cleanArea / workArea : 0,
    stageBodyCells: stage.totalCells,
    stageBodyCleanCells: stage.cleanCells,
    stageBodyRatio: stageArea > 0 ? (stage.cleanCells * 256) / stageArea : 0,
  };
}

function relativeLuminance(r8: number, g8: number, b8: number): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r8) + 0.7152 * toLinear(g8) + 0.0722 * toLinear(b8);
}

export function wcagContrastRatio(
  rgb1: readonly [number, number, number],
  rgb2: readonly [number, number, number],
): number {
  const l1 = relativeLuminance(rgb1[0], rgb1[1], rgb1[2]);
  const l2 = relativeLuminance(rgb2[0], rgb2[1], rgb2[2]);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Sample warm amber compute-bar pixels inside a screenshot sub-rectangle and return their
 * WCAG contrast ratio against the theme canvas background (used to enforce >= 3.0:1 on Basalt).
 */
export function measureWarmComputeBarContrast(
  png: Buffer,
  theme: "porcelain" | "basalt",
  rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): { readonly matchingPixels: number; readonly medianContrast: number; readonly p90Contrast: number } {
  const { width, height, bpp, pixels } = decodePngRgb(png);
  const bgRgb: readonly [number, number, number] = theme === "basalt" ? [15, 17, 23] : [247, 246, 242];
  const stride = width * bpp;

  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(width, Math.ceil(rect.x + rect.width));
  const y1 = Math.min(height, Math.ceil(rect.y + rect.height));

  const ratios: number[] = [];
  for (let y = y0; y < y1; y++) {
    const rowBase = y * stride;
    for (let x = x0; x < x1; x++) {
      const p = rowBase + x * bpp;
      const r = pixels[p]!;
      const g = pixels[p + 1]!;
      const b = pixels[p + 2]!;
      // Identify warm amber compute pixels (red > green > blue and clearly distinct from canvas bg)
      if (r > b + 35 && g > b + 15 && r >= 80 && r < 235) {
        ratios.push(wcagContrastRatio([r, g, b], bgRgb));
      }
    }
  }
  ratios.sort((a, b) => a - b);
  if (ratios.length === 0) {
    return { matchingPixels: 0, medianContrast: 0, p90Contrast: 0 };
  }
  const mid = ratios[Math.floor(ratios.length * 0.5)]!;
  const p90 = ratios[Math.min(ratios.length - 1, Math.floor(ratios.length * 0.9))]!;
  return { matchingPixels: ratios.length, medianContrast: mid, p90Contrast: p90 };
}

export async function setThemeMode(page: Page, theme: "porcelain" | "basalt"): Promise<void> {
  await page.evaluate((next) => {
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("infra-lab-theme", next);
    } catch {
      // ignore storage restriction
    }
    window.dispatchEvent(new CustomEvent("infer-theme-change", { detail: { theme: next } }));
  }, theme);
  await page.waitForTimeout(120);
}

export async function assertV25ShellInvariants(page: Page, label: string): Promise<void> {
  const audit = await page.evaluate(() => {
    const shell = document.querySelector<HTMLElement>('[data-workbench="v25"].wb25-shell');
    if (!shell) return { missingShell: true };

    const bar = shell.querySelector<HTMLElement>('[data-testid="wb25-workbench-bar"]');
    const barRect = bar?.getBoundingClientRect();

    // Check overflow on root shell
    const overflowX = Math.max(0, shell.scrollWidth - shell.clientWidth);
    const overflowY = Math.max(0, shell.scrollHeight - shell.clientHeight);
    const docOverflowX = Math.max(
      0,
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );

    // Count <12px visible text elements inside shell (DOM + SVG screen-scaled text!)
    const sub12: string[] = [];
    const walker = document.createTreeWalker(shell, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode() as Element | null;
    while (node) {
      if (node.childNodes.length > 0) {
        let hasDirectText = false;
        for (const ch of node.childNodes) {
          if (ch.nodeType === Node.TEXT_NODE && (ch.textContent ?? "").trim().length > 0) {
            hasDirectText = true;
            break;
          }
        }
        if (hasDirectText) {
          const rect = node.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            const fs = Number.parseFloat(getComputedStyle(node).fontSize || "12");
            let effectiveFs = fs;
            if (node instanceof SVGTextContentElement && typeof node.getScreenCTM === "function") {
              const ctm = node.getScreenCTM();
              if (ctm) {
                const scaleX = Math.hypot(ctm.a, ctm.b);
                const scaleY = Math.hypot(ctm.c, ctm.d);
                const minScale = Math.min(scaleX, scaleY);
                if (Number.isFinite(minScale) && minScale > 0) {
                  effectiveFs = fs * minScale;
                }
              }
            }
            if (Number.isFinite(effectiveFs) && effectiveFs < 11.9) {
              sub12.push(
                `${node.tagName}:${effectiveFs.toFixed(2)}:${(node.textContent ?? "").trim().slice(0, 20)}`,
              );
            }
          }
        }
      }
      node = walker.nextNode() as Element | null;
    }

    const webglCanvases = Array.from(shell.querySelectorAll("canvas")).filter((c) => {
      try {
        return Boolean(c.getContext("webgl2") || c.getContext("webgl"));
      } catch {
        return false;
      }
    }).length;

    const livePlayers = shell.querySelectorAll('[data-testid="wb25-live-player"]').length;
    const playheads = shell.querySelectorAll('[data-testid="v25-playhead"]').length;
    const legacyWalls = shell.querySelectorAll(
      '[data-testid="wb-paged-kv-canvas"], [data-testid="wb-rank-memory-8x8"], [data-testid="wb-silicon-anatomy-zone"]',
    ).length;

    const header = document.querySelector<HTMLElement>(".reader-header.is-optical");
    const siteNavRaw = header ? Math.round(header.getBoundingClientRect().height) : 44;

    return {
      missingShell: false,
      barHeight: barRect ? Math.round(barRect.height) : 0,
      overflowX,
      overflowY,
      docOverflowX,
      sub12,
      webglCanvases,
      deploymentCanvas: shell.querySelector('[data-testid="wb2-canvas"]') !== null,
      livePlayers,
      playheads,
      legacyWalls,
      siteNavReserved: Math.max(52, siteNavRaw),
    };
  });

  expect(audit.missingShell, `${label}: shell exists`).toBe(false);
  expect(audit.barHeight, `${label}: WorkbenchBar is single-row 48px`).toBeLessThanOrEqual(49);
  expect(audit.overflowX, `${label}: zero horizontal shell overflow`).toBeLessThanOrEqual(1);
  expect(audit.overflowY, `${label}: zero vertical shell overflow`).toBeLessThanOrEqual(1);
  expect(audit.docOverflowX, `${label}: zero document horizontal overflow`).toBeLessThanOrEqual(1);
  expect(audit.sub12, `${label}: zero <12px visible text (including SVG CTM scale)`).toEqual([]);
  expect(audit.webglCanvases, `${label}: one WebGL context only on physical deployment`).toBe(
    audit.deploymentCanvas ? 1 : 0,
  );
  expect(audit.livePlayers, `${label}: <= 1 player`).toBeLessThanOrEqual(1);
  expect(audit.playheads, `${label}: <= 1 playhead`).toBeLessThanOrEqual(1);
  expect(audit.legacyWalls, `${label}: zero legacy block walls / 8x8 walls / 6-card grids`).toBe(0);
}
