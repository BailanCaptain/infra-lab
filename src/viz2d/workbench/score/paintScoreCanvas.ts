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

function drawHollowDiamond(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  strokeColor: string,
  fillColor: string,
  lineWidth = 1.5,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, cy - radius);
  ctx.lineTo(cx + radius, cy);
  ctx.lineTo(cx, cy + radius);
  ctx.lineTo(cx - radius, cy);
  ctx.closePath();
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  ctx.restore();
}

/**
 * Paint Stage 02 dense timeline tracks into a Canvas 2D context (§1.2 & §2.2).
 *
 * Guarantees:
 * - Uniform canvas backdrop (`Porcelain #f7f6f2` / `Basalt #0f1117`) so §2.2 16×16 empty bands remain 100% clean.
 * - Never draws gridlines, guides, or labels across protected §2.2 empty bands.
 * - Strictly draws active purple (`comm`) motion ONLY when `payloadStart <= clockMs < payloadEnd`.
 * - Preserves exact floating-point endpoints for sub-pixel events (`< 1.5px`) and overlays crisp hollow diamonds.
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

  // 2. Subtle horizontal baseline hairlines inside each row's ink band ONLY (never crossing empty bands!)
  ctx.strokeStyle = palette.trackHairline;
  ctx.lineWidth = 1;
  for (const row of layout.rows) {
    if (row.kind === "requestRuler") continue;
    const baseY = alignHairline(row.inkCenterY);
    ctx.beginPath();
    ctx.moveTo(trackX0, baseY);
    ctx.lineTo(trackX1, baseY);
    ctx.stroke();
  }

  // 3. Draw dense timeline segments per row clipped strictly to [trackX0, trackX1] × [row.inkY0, row.inkY1]
  for (const row of layout.rows) {
    if (row.kind === "requestRuler" || row.segments.length === 0) continue;

    ctx.save();
    ctx.beginPath();
    ctx.rect(trackX0, row.y0, layout.timeScale.timeWidth, row.height);
    ctx.clip();

    for (const seg of row.segments) {
      if (seg.x1 < trackX0 - 12 || seg.x0 > trackX1 + 12) continue;

      const isFocused = segmentMatchesFocus(seg, pinnedReqId);
      const isHovered = hoveredEventId !== null && seg.eventId === hoveredEventId;
      // Single-layer dimming only; never multiply globalAlpha on top of low-alpha fills (P1-13)
      const alpha = pinnedReqId === null || isFocused ? 1 : 0.65;

      if (seg.kind === "compute-prefill" || seg.kind === "compute-decode" || seg.kind === "compute-mixed") {
        const barY = row.inkY0 + 1;
        const barH = Math.max(4, row.inkY1 - row.inkY0 - 2);
        const w = Math.max(1, seg.widthPx);
        if (seg.isSubPixel && seg.diamondCenter) {
          ctx.globalAlpha = 1;
          drawHollowDiamond(
            ctx,
            seg.diamondCenter.x,
            seg.diamondCenter.y,
            4.5,
            isFocused ? palette.weight : palette.weightDimStroke,
            palette.canvas,
          );
        } else {
          // Opaque verified contrast fill (>=3.2:1 for non-focused bars on Porcelain & Basalt)
          ctx.globalAlpha = 1;
          ctx.fillStyle = isFocused ? palette.weight : palette.weightDim;
          ctx.fillRect(seg.x0, barY, w, barH);
          if (!isFocused && w >= 2) {
            ctx.strokeStyle = palette.weightDimStroke;
            ctx.lineWidth = 1;
            ctx.strokeRect(seg.x0 + 0.5, barY + 0.5, Math.max(0, w - 1), Math.max(0, barH - 1));
          } else if (isFocused && pinnedReqId !== null && w >= 2) {
            // Crisp ink outline elevates focused path unambiguously over non-focused activity
            ctx.strokeStyle = palette.ink;
            ctx.lineWidth = 1.5;
            ctx.strokeRect(seg.x0 + 0.75, barY + 0.75, Math.max(0, w - 1.5), Math.max(0, barH - 1.5));
          }
          if (seg.kind === "compute-mixed" && seg.widthPx >= 4) {
            ctx.fillStyle = palette.ink;
            ctx.globalAlpha = isFocused ? 0.6 : 0.4;
            ctx.fillRect(seg.x0, barY + barH - 2, seg.widthPx, 2);
          }
          if (isHovered) {
            ctx.globalAlpha = 1;
            ctx.strokeStyle = palette.ink;
            ctx.lineWidth = 1.5;
            ctx.strokeRect(seg.x0, barY, w, barH);
          }
        }
      } else if (seg.kind === "kv-hold") {
        const holdY = row.inkY0 + 3;
        const holdH = Math.max(4, row.inkY1 - row.inkY0 - 6);
        ctx.globalAlpha = isFocused ? 1 : 0.72;
        drawDiagonalKvHatch(ctx, seg.x0, holdY, Math.max(1, seg.widthPx), holdH, palette.kv, palette.kvSoft);
      } else if (seg.kind === "wait") {
        ctx.save();
        ctx.globalAlpha = alpha * 0.78;
        ctx.strokeStyle = palette.control;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        const wy = alignHairline(row.inkCenterY);
        ctx.beginPath();
        ctx.moveTo(Math.max(trackX0, seg.x0), wy);
        ctx.lineTo(Math.min(trackX1, seg.x1), wy);
        ctx.stroke();
        ctx.restore();
      } else if (seg.kind === "transfer-payload") {
        // Strict §1.2 & §7.2 rule: active transfer highlight ONLY when payloadStart <= clockMs < payloadEnd;
        // historical completed payloads retain muted record; future unreached payloads stay unlit (0 purple pixels at 13669ms!).
        const isLiveNow = seg.startMs <= snapshot.clockMs && snapshot.clockMs < seg.endMs;
        const isHistorical = seg.endMs <= snapshot.clockMs;
        if (!isLiveNow && !isHistorical) {
          // Future transfer: only render neutral control diamond marker, ZERO purple pixels!
          if (seg.diamondCenter) {
            ctx.globalAlpha = alpha * 0.55;
            drawHollowDiamond(
              ctx,
              seg.diamondCenter.x,
              seg.diamondCenter.y,
              4.5,
              palette.control,
              palette.canvas,
            );
          }
          continue;
        }
        ctx.globalAlpha = isLiveNow ? 1 : alpha * 0.65;
        if (seg.isSubPixel && seg.diamondCenter) {
          // True sub-pixel float width preserved + hollow diamond locator
          if (seg.widthPx > 0) {
            ctx.fillStyle = palette.comm;
            ctx.fillRect(seg.x0, row.inkY0 + 1, seg.widthPx, Math.max(4, row.inkY1 - row.inkY0 - 2));
          }
          drawHollowDiamond(
            ctx,
            seg.diamondCenter.x,
            seg.diamondCenter.y,
            isLiveNow ? 5.5 : 4.5,
            palette.comm,
            isLiveNow ? palette.comm : palette.canvas,
            1.75,
          );
        } else {
          ctx.fillStyle = palette.comm;
          ctx.fillRect(seg.x0, row.inkY0 + 1, seg.widthPx, Math.max(4, row.inkY1 - row.inkY0 - 2));
        }
      } else if (seg.kind === "control-event") {
        // Grey hollow control node (READ / ACK)
        if (seg.diamondCenter && seg.startMs <= snapshot.clockMs + 1e-6) {
          ctx.globalAlpha = alpha * 0.85;
          drawHollowDiamond(
            ctx,
            seg.diamondCenter.x,
            seg.diamondCenter.y,
            3.5,
            palette.control,
            palette.canvas,
            1.25,
          );
        }
      } else if (seg.kind === "output-token") {
        // Teal vertical output tick (only up to clockMs so future outputs never leak!)
        if (seg.startMs <= snapshot.clockMs) {
          ctx.globalAlpha = isFocused ? 0.95 : 0.35;
          ctx.strokeStyle = palette.token;
          ctx.lineWidth = isFocused ? 1.5 : 1;
          const tx = alignHairline(seg.x0);
          ctx.beginPath();
          ctx.moveTo(tx, row.inkY0 + 1);
          ctx.lineTo(tx, row.inkY1 - 1);
          ctx.stroke();
        }
      }
    }

    ctx.restore();
  }

  ctx.restore();
}
