import type { RequestId } from "../../../sim/pareto/a3/workbenchContracts";
import type { ScoreSnapshotV25 } from "../../../sim/pareto/a3/workbenchV25Contracts";
import type { ScoreLayoutGeometryV25, ScoreLayoutSegmentV25 } from "./layoutScore";

/* ==========================================================================
   V25 Stage 02 Pure Canvas 2D Score Painter (§1.2, §2.2, DESIGN.md)
   Zero React / DOM framework dependencies. Operates strictly in CSS px
   with DPR scaling applied by the caller or via `dpr` option.
   ========================================================================== */

export type ScoreThemeModeV25 = "porcelain" | "basalt";

export interface ScoreCanvasPaletteV25 {
  readonly canvas: string;
  readonly trackHairline: string;
  readonly ink: string;
  readonly inkMuted: string;
  readonly token: string;
  readonly weight: string;
  /** Opaque contrast-verified (>=3.2:1) non-focused compute bar fill (ZERO double-alpha, P1-13). */
  readonly weightDim: string;
  /** Crisp border accent for non-focused compute bars. */
  readonly weightDimStroke: string;
  readonly kv: string;
  readonly kvSoft: string;
  readonly comm: string;
  readonly control: string;
  readonly danger: string;
  readonly accent: string;
}

export const SCORE_PALETTES_V25: Readonly<Record<ScoreThemeModeV25, ScoreCanvasPaletteV25>> = Object.freeze({
  porcelain: Object.freeze({
    canvas: "#f7f6f2",
    trackHairline: "#e2e0da",
    ink: "#111315",
    inkMuted: "#4e555e",
    token: "#0b877d",
    weight: "#c07a10",
    weightDim: "#a6772a",
    weightDimStroke: "#8a5c14",
    kv: "#3658d8",
    kvSoft: "rgba(54, 88, 216, 0.16)",
    comm: "#8f3ab8",
    control: "#4e555e",
    danger: "#c92a2a",
    accent: "#e04f26",
  }),
  basalt: Object.freeze({
    canvas: "#0f1117",
    trackHairline: "#272e3b",
    ink: "#e6e8ec",
    inkMuted: "#939ba8",
    token: "#38d6c4",
    weight: "#f0b24a",
    weightDim: "#9a722e",
    weightDimStroke: "#bd8d3b",
    kv: "#7293ff",
    kvSoft: "rgba(114, 147, 255, 0.22)",
    comm: "#cc7aff",
    control: "#939ba8",
    danger: "#ff5c5c",
    accent: "#ff6842",
  }),
});

/** Compute WCAG 2.1 contrast ratio between two `#rrggbb` colors. */
export function computeHexContrastRatio(hexA: string, hexB: string): number {
  const lum = (hex: string): number => {
    const clean = hex.replace(/^#/, "");
    const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
    const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
    const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
    const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const l1 = lum(hexA);
  const l2 = lum(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

export interface PaintScoreCanvasOptionsV25 {
  readonly theme: ScoreThemeModeV25;
  readonly dpr?: number;
  readonly pinnedReqId?: RequestId | null;
  readonly hoveredEventId?: string | null;
  readonly reducedMotion?: boolean;
}

function alignHairline(coord: number): number {
  return Math.round(coord) + 0.5;
}

function segmentMatchesFocus(seg: ScoreLayoutSegmentV25, pinnedReqId: RequestId | null): boolean {
  if (pinnedReqId === null) return true;
  if (seg.reqId === pinnedReqId) return true;
  return seg.reqIds.includes(pinnedReqId);
}

function drawDiagonalKvHatch(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  strokeColor: string,
  fillColor: string,
): void {
  if (w <= 0 || h <= 0) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.clip();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 1;
  const step = 6;
  ctx.beginPath();
  for (let offset = -h; offset < w + h; offset += step) {
    ctx.moveTo(x + offset, y + h);
    ctx.lineTo(x + offset + h, y);
  }
  ctx.stroke();
  ctx.restore();
}

function addDiamondSubpath(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number): void {
  ctx.moveTo(cx, cy - radius);
  ctx.lineTo(cx + radius, cy);
  ctx.lineTo(cx, cy + radius);
  ctx.lineTo(cx - radius, cy);
  ctx.closePath();
}

interface RectEntry {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface LineEntry {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

interface DiamondEntry {
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
}

function flushFilledRects(
  ctx: CanvasRenderingContext2D,
  rects: readonly RectEntry[],
  fillStyle: string,
  alpha = 1,
): void {
  if (rects.length === 0) return;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = fillStyle;
  ctx.beginPath();
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]!;
    ctx.rect(r.x, r.y, r.w, r.h);
  }
  ctx.fill();
}

function flushStrokedRects(
  ctx: CanvasRenderingContext2D,
  rects: readonly RectEntry[],
  strokeStyle: string,
  lineWidth: number,
  alpha = 1,
): void {
  if (rects.length === 0) return;
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]!;
    ctx.rect(r.x, r.y, r.w, r.h);
  }
  ctx.stroke();
}

function flushStrokedLines(
  ctx: CanvasRenderingContext2D,
  lines: readonly LineEntry[],
  strokeStyle: string,
  lineWidth: number,
  alpha: number,
  dash?: readonly number[],
): void {
  if (lines.length === 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  if (dash) ctx.setLineDash([...dash]);
  ctx.beginPath();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    ctx.moveTo(l.x0, l.y0);
    ctx.lineTo(l.x1, l.y1);
  }
  ctx.stroke();
  ctx.restore();
}

function flushDiamonds(
  ctx: CanvasRenderingContext2D,
  diamonds: readonly DiamondEntry[],
  strokeColor: string,
  fillColor: string,
  lineWidth: number,
  alpha: number,
): void {
  if (diamonds.length === 0) return;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = fillColor;
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  for (let i = 0; i < diamonds.length; i++) {
    const d = diamonds[i]!;
    addDiamondSubpath(ctx, d.cx, d.cy, d.radius);
  }
  ctx.fill();
  ctx.stroke();
}

/**
 * Paint Stage 02 dense timeline tracks into a Canvas 2D context (§1.2 & §2.2).
 *
 * Guarantees:
 * - Uniform canvas backdrop (`Porcelain #f7f6f2` / `Basalt #0f1117`) so §2.2 16×16 empty bands remain 100% clean.
 * - Never draws gridlines, guides, or labels across protected §2.2 empty bands.
 * - Strictly draws active purple (`comm`) motion ONLY when `payloadStart <= clockMs < payloadEnd`.
 * - Preserves exact floating-point endpoints for sub-pixel events (`< 1.5px`) and overlays crisp hollow diamonds.
 * - Batches uniform paths by style/kind per row while preserving exact vector diagonal KV hatch.
 */
export function paintScoreCanvas(
  ctx: CanvasRenderingContext2D,
  layout: ScoreLayoutGeometryV25,
  snapshot: ScoreSnapshotV25,
  options: PaintScoreCanvasOptionsV25,
): void {
  const palette = SCORE_PALETTES_V25[options.theme];
  const dpr = options.dpr ?? 1;
  const pinnedReqId = options.pinnedReqId ?? snapshot.focusedRequestPath?.reqId ?? null;
  const hoveredEventId = options.hoveredEventId ?? null;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // 1. Uniform clean canvas backdrop
  ctx.fillStyle = palette.canvas;
  ctx.fillRect(0, 0, layout.width, layout.contentHeight);

  const trackX0 = layout.timeScale.timeStartX;
  const trackX1 = trackX0 + layout.timeScale.timeWidth;

  // 2. Subtle horizontal baseline hairlines inside each row's ink band ONLY (batched into 1 stroke)
  ctx.strokeStyle = palette.trackHairline;
  ctx.lineWidth = 1;
  ctx.beginPath();
  let hasHairlines = false;
  for (const row of layout.rows) {
    if (row.kind === "requestRuler") continue;
    const baseY = alignHairline(row.inkCenterY);
    ctx.moveTo(trackX0, baseY);
    ctx.lineTo(trackX1, baseY);
    hasHairlines = true;
  }
  if (hasHairlines) ctx.stroke();

  // 3. Draw dense timeline segments per row clipped strictly to [trackX0, trackX1] × [row.y0, row.y1]
  for (const row of layout.rows) {
    if (row.kind === "requestRuler" || row.segments.length === 0) continue;

    ctx.save();
    ctx.beginPath();
    ctx.rect(trackX0, row.y0, layout.timeScale.timeWidth, row.height);
    ctx.clip();

    const barY = row.inkY0 + 1;
    const barH = Math.max(4, row.inkY1 - row.inkY0 - 2);
    const holdY = row.inkY0 + 3;
    const holdH = Math.max(4, row.inkY1 - row.inkY0 - 6);
    const waitY = alignHairline(row.inkCenterY);

    // Style-grouped draw batches within this row
    const kvHoldFocused: RectEntry[] = [];
    const kvHoldDim: RectEntry[] = [];
    const waitLinesFocused: LineEntry[] = [];
    const waitLinesDim: LineEntry[] = [];

    const computeDimFills: RectEntry[] = [];
    const computeDimStrokes: RectEntry[] = [];
    const computeFocusedFills: RectEntry[] = [];
    const computeFocusedPinStrokes: RectEntry[] = [];
    const computeMixedFocused: RectEntry[] = [];
    const computeMixedDim: RectEntry[] = [];
    const computeHoverStrokes: RectEntry[] = [];
    const computeDiamondsFocused: DiamondEntry[] = [];
    const computeDiamondsDim: DiamondEntry[] = [];

    const transferLiveFills: RectEntry[] = [];
    const transferHistFocusedFills: RectEntry[] = [];
    const transferHistDimFills: RectEntry[] = [];
    const transferFutureDiamondsFocused: DiamondEntry[] = [];
    const transferFutureDiamondsDim: DiamondEntry[] = [];
    const transferLiveDiamonds: DiamondEntry[] = [];
    const transferHistDiamondsFocused: DiamondEntry[] = [];
    const transferHistDiamondsDim: DiamondEntry[] = [];

    const controlDiamondsFocused: DiamondEntry[] = [];
    const controlDiamondsDim: DiamondEntry[] = [];

    const outputTicksFocused: LineEntry[] = [];
    const outputTicksDim: LineEntry[] = [];

    for (const seg of row.segments) {
      if (seg.x1 < trackX0 - 12 || seg.x0 > trackX1 + 12) continue;

      const isFocused = segmentMatchesFocus(seg, pinnedReqId);
      const isHovered = hoveredEventId !== null && seg.eventId === hoveredEventId;
      const isFullAlpha = pinnedReqId === null || isFocused;

      if (seg.kind === "compute-prefill" || seg.kind === "compute-decode" || seg.kind === "compute-mixed") {
        const w = Math.max(1, seg.widthPx);
        if (seg.isSubPixel && seg.diamondCenter) {
          const target = isFocused ? computeDiamondsFocused : computeDiamondsDim;
          target.push({ cx: seg.diamondCenter.x, cy: seg.diamondCenter.y, radius: 4.5 });
        } else {
          if (isFocused) {
            computeFocusedFills.push({ x: seg.x0, y: barY, w, h: barH });
            if (pinnedReqId !== null && w >= 2) {
              computeFocusedPinStrokes.push({
                x: seg.x0 + 0.75,
                y: barY + 0.75,
                w: Math.max(0, w - 1.5),
                h: Math.max(0, barH - 1.5),
              });
            }
          } else {
            computeDimFills.push({ x: seg.x0, y: barY, w, h: barH });
            if (w >= 2) {
              computeDimStrokes.push({
                x: seg.x0 + 0.5,
                y: barY + 0.5,
                w: Math.max(0, w - 1),
                h: Math.max(0, barH - 1),
              });
            }
          }
          if (seg.kind === "compute-mixed" && seg.widthPx >= 4) {
            (isFocused ? computeMixedFocused : computeMixedDim).push({
              x: seg.x0,
              y: barY + barH - 2,
              w: seg.widthPx,
              h: 2,
            });
          }
          if (isHovered) {
            computeHoverStrokes.push({ x: seg.x0, y: barY, w, h: barH });
          }
        }
      } else if (seg.kind === "kv-hold") {
        (isFocused ? kvHoldFocused : kvHoldDim).push({
          x: seg.x0,
          y: holdY,
          w: Math.max(1, seg.widthPx),
          h: holdH,
        });
      } else if (seg.kind === "wait") {
        (isFullAlpha ? waitLinesFocused : waitLinesDim).push({
          x0: Math.max(trackX0, seg.x0),
          y0: waitY,
          x1: Math.min(trackX1, seg.x1),
          y1: waitY,
        });
      } else if (seg.kind === "transfer-payload") {
        const isLiveNow = seg.startMs <= snapshot.clockMs && snapshot.clockMs < seg.endMs;
        const isHistorical = seg.endMs <= snapshot.clockMs;
        if (!isLiveNow && !isHistorical) {
          if (seg.diamondCenter) {
            (isFullAlpha ? transferFutureDiamondsFocused : transferFutureDiamondsDim).push({
              cx: seg.diamondCenter.x,
              cy: seg.diamondCenter.y,
              radius: 4.5,
            });
          }
          continue;
        }
        if (seg.isSubPixel && seg.diamondCenter) {
          if (seg.widthPx > 0) {
            const targetFill = isLiveNow
              ? transferLiveFills
              : isFullAlpha
                ? transferHistFocusedFills
                : transferHistDimFills;
            targetFill.push({ x: seg.x0, y: barY, w: seg.widthPx, h: barH });
          }
          if (isLiveNow) {
            transferLiveDiamonds.push({ cx: seg.diamondCenter.x, cy: seg.diamondCenter.y, radius: 5.5 });
          } else {
            (isFullAlpha ? transferHistDiamondsFocused : transferHistDiamondsDim).push({
              cx: seg.diamondCenter.x,
              cy: seg.diamondCenter.y,
              radius: 4.5,
            });
          }
        } else {
          const targetFill = isLiveNow
            ? transferLiveFills
            : isFullAlpha
              ? transferHistFocusedFills
              : transferHistDimFills;
          targetFill.push({ x: seg.x0, y: barY, w: seg.widthPx, h: barH });
        }
      } else if (seg.kind === "control-event") {
        if (seg.diamondCenter && seg.startMs <= snapshot.clockMs + 1e-6) {
          (isFullAlpha ? controlDiamondsFocused : controlDiamondsDim).push({
            cx: seg.diamondCenter.x,
            cy: seg.diamondCenter.y,
            radius: 3.5,
          });
        }
      } else if (seg.kind === "output-token") {
        if (seg.startMs <= snapshot.clockMs) {
          const tx = alignHairline(seg.x0);
          (isFocused ? outputTicksFocused : outputTicksDim).push({
            x0: tx,
            y0: row.inkY0 + 1,
            x1: tx,
            y1: row.inkY1 - 1,
          });
        }
      }
    }

    // Flush Layer 1: KV hold bands (exact vector diagonal hatch) & wait dashed lines
    if (kvHoldDim.length > 0) {
      ctx.globalAlpha = 0.72;
      for (let i = 0; i < kvHoldDim.length; i++) {
        const r = kvHoldDim[i]!;
        drawDiagonalKvHatch(ctx, r.x, r.y, r.w, r.h, palette.kv, palette.kvSoft);
      }
    }
    if (kvHoldFocused.length > 0) {
      ctx.globalAlpha = 1;
      for (let i = 0; i < kvHoldFocused.length; i++) {
        const r = kvHoldFocused[i]!;
        drawDiagonalKvHatch(ctx, r.x, r.y, r.w, r.h, palette.kv, palette.kvSoft);
      }
    }
    flushStrokedLines(ctx, waitLinesDim, palette.control, 1.5, 0.65 * 0.78, [4, 3]);
    flushStrokedLines(ctx, waitLinesFocused, palette.control, 1.5, 0.78, [4, 3]);

    // Flush Layer 2: Compute bars (non-focused first, focused on top) & transfer payloads
    flushFilledRects(ctx, computeDimFills, palette.weightDim, 1);
    flushStrokedRects(ctx, computeDimStrokes, palette.weightDimStroke, 1, 1);
    flushFilledRects(ctx, computeMixedDim, palette.ink, 0.4);

    flushFilledRects(ctx, computeFocusedFills, palette.weight, 1);
    flushStrokedRects(ctx, computeFocusedPinStrokes, palette.ink, 1.5, 1);
    flushFilledRects(ctx, computeMixedFocused, palette.ink, 0.6);

    flushFilledRects(ctx, transferHistDimFills, palette.comm, 0.65 * 0.65);
    flushFilledRects(ctx, transferHistFocusedFills, palette.comm, 0.65);
    flushFilledRects(ctx, transferLiveFills, palette.comm, 1);

    // Flush Layer 3: Output token ticks, sub-pixel diamonds & hovered outlines
    flushStrokedLines(ctx, outputTicksDim, palette.token, 1, 0.35);
    flushStrokedLines(ctx, outputTicksFocused, palette.token, 1.5, 0.95);

    flushDiamonds(ctx, computeDiamondsDim, palette.weightDimStroke, palette.canvas, 1.5, 1);
    flushDiamonds(ctx, computeDiamondsFocused, palette.weight, palette.canvas, 1.5, 1);
    flushDiamonds(ctx, transferFutureDiamondsDim, palette.control, palette.canvas, 1.5, 0.65 * 0.55);
    flushDiamonds(ctx, transferFutureDiamondsFocused, palette.control, palette.canvas, 1.5, 0.55);
    flushDiamonds(ctx, transferHistDiamondsDim, palette.comm, palette.canvas, 1.75, 0.65 * 0.65);
    flushDiamonds(ctx, transferHistDiamondsFocused, palette.comm, palette.canvas, 1.75, 0.65);
    flushDiamonds(ctx, transferLiveDiamonds, palette.comm, palette.comm, 1.75, 1);
    flushDiamonds(ctx, controlDiamondsDim, palette.control, palette.canvas, 1.25, 0.65 * 0.85);
    flushDiamonds(ctx, controlDiamondsFocused, palette.control, palette.canvas, 1.25, 0.85);

    flushStrokedRects(ctx, computeHoverStrokes, palette.ink, 1.5, 1);

    ctx.restore();
  }

  ctx.restore();
}
