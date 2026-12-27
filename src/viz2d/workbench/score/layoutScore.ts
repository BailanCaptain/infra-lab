import type { InstanceId, LaneKey, PoolRole, RequestId } from "../../../sim/pareto/a3/workbenchContracts";
import type {
  ScoreFocusedOutputEventV25,
  ScoreFocusedRequestPathV25,
  ScoreLayoutSpecV25,
  ScoreRowKindV25,
  ScoreSnapshotV25,
  ScoreTimelineSegmentKindV25,
  TimeRange,
} from "../../../sim/pareto/a3/workbenchV25Contracts";
import { computeSubPixelZoomRange } from "../../../sim/pareto/a3/workbenchV25Selectors";

/* ==========================================================================
   V25 Stage 02 Single-Source Score Layout Geometry (§1.2, §2.1–§2.2)
   Pure CSS-px geometry math: zero React / DOM dependencies.
   Shared identically by React anchors, Canvas 2D renderer, and SVG overlay.
   ========================================================================== */

export interface CssRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ScoreTimeScaleV25 {
  readonly startMs: number;
  readonly endMs: number;
  readonly spanMs: number;
  readonly timeStartX: number;
  readonly timeWidth: number;
  readonly msPerPx: number;
  readonly pxPerMs: number;
  xAt(tMs: number): number;
  tAt(xPx: number): number;
}

export interface ScoreTimeTickV25 {
  readonly timeMs: number;
  readonly x: number;
  readonly label: string;
  readonly isMajor: boolean;
}

export interface ScoreAnchorSubRectsV25 {
  readonly outer: CssRect;
  readonly codeBox: CssRect;
  readonly hwBox: CssRect;
  readonly seqBox: CssRect;
  readonly stateBox: CssRect;
  readonly kvTextBox: CssRect;
  readonly slotBarRect: CssRect;
  readonly kvBarRect: CssRect;
  readonly ownershipUnderlineRect: CssRect;
  readonly showExactKvFraction: boolean;
}

export interface ScoreLayoutSegmentV25 {
  readonly eventId: string;
  readonly rowId: string;
  readonly kind: ScoreTimelineSegmentKindV25;
  readonly startMs: number;
  readonly endMs: number;
  readonly reqId: RequestId | null;
  readonly reqIds: readonly RequestId[];
  readonly lane: LaneKey | null;
  readonly stepIndex: number | null;
  readonly label: string | null;
  /** Exact floating-point horizontal coordinates in CSS px (never artificially widened). */
  readonly x0: number;
  readonly x1: number;
  readonly widthPx: number;
  readonly y0: number;
  readonly y1: number;
  readonly centerY: number;
  readonly isSubPixel: boolean;
  readonly diamondCenter: { readonly x: number; readonly y: number } | null;
  /** Hitbox (24×24 CSS px for sub-pixel diamonds; >= 8px tall band for normal bars). */
  readonly hitRect: CssRect;
  readonly zoomRangeMs: TimeRange | null;
}

export interface ScoreLayoutRowV25 {
  readonly rowId: string;
  readonly kind: ScoreRowKindV25;
  readonly label: string;
  readonly instanceId: InstanceId | null;
  readonly pool: PoolRole | null;
  readonly isCompressedSummary?: boolean;
  /** Absolute viewport Y coordinates (0..height). */
  readonly viewportY0: number;
  readonly viewportY1: number;
  /** Content-relative Y coordinates (0..contentHeight). */
  readonly y0: number;
  readonly y1: number;
  readonly height: number;
  readonly centerY: number;
  /** Timeline ink vertical band inside the row (obeys §2.2 guaranteed empty bands). */
  readonly inkY0: number;
  readonly inkY1: number;
  readonly inkCenterY: number;
  readonly anchorRect: CssRect;
  readonly trackRect: CssRect;
  readonly anchorSubRects: ScoreAnchorSubRectsV25 | null;
  readonly segments: readonly ScoreLayoutSegmentV25[];
}

export interface ScoreLayoutTransitionV25 {
  readonly eventId: string;
  readonly kind: "handoff-read" | "handoff-payload" | "handoff-ack" | "route";
  readonly fromRowId: string;
  readonly toRowId: string;
  readonly x0: number;
  readonly x1: number;
  readonly fromY: number;
  readonly toY: number;
}

export interface ScoreRulerOutputTickV25 {
  readonly eventId: string;
  readonly timeMs: number;
  readonly x: number;
  readonly ordinal: number;
  readonly intervalIndex: number | null;
  readonly itlMs: number | null;
}

export interface ScoreRulerItlGapV25 {
  readonly intervalIndex: number;
  readonly reqId: RequestId;
  readonly startMs: number;
  readonly endMs: number;
  readonly itlMs: number;
  readonly x0: number;
  readonly x1: number;
  readonly hitRect: CssRect;
}

export interface ScoreRulerPhaseBarV25 {
  readonly eventId: string;
  readonly phase: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly x0: number;
  readonly x1: number;
  readonly rect: CssRect;
}

export interface ScoreRulerGeometryV25 {
  readonly rect: CssRect;
  readonly barY0: number;
  readonly barY1: number;
  readonly baselineY: number;
  readonly phaseBars: readonly ScoreRulerPhaseBarV25[];
  readonly ttftBracket: {
    readonly x0: number;
    readonly x1: number;
    readonly final: boolean;
    readonly ms: number;
  } | null;
  readonly e2elBracket: {
    readonly x0: number;
    readonly x1: number;
    readonly final: boolean;
    readonly ms: number;
  } | null;
  readonly outputTicks: readonly ScoreRulerOutputTickV25[];
  readonly itlGaps: readonly ScoreRulerItlGapV25[];
  readonly isolatedBaseline: {
    readonly sentX: number;
    readonly firstTokenX: number | null;
    readonly endX: number;
    readonly ttftMs: number | null;
    readonly e2elMs: number | null;
  } | null;
}

export interface ScoreEmptyBandMaskV25 {
  readonly scope: "full-width" | "time-only";
  readonly viewportY0: number;
  readonly viewportY1: number;
  readonly y0: number;
  readonly y1: number;
  readonly x0: number;
  readonly x1: number;
}

export interface ScoreLayoutGeometryV25 {
  readonly spec: ScoreLayoutSpecV25;
  readonly width: number;
  readonly contentHeight: number;
  readonly contentOriginY: number;
  readonly headlineRect: CssRect;
  readonly timeAxisRect: CssRect;
  readonly timeScale: ScoreTimeScaleV25;
  readonly ticks: readonly ScoreTimeTickV25[];
  readonly clockMs: number;
  readonly playheadX: number;
  readonly playheadVisible: boolean;
  readonly rows: readonly ScoreLayoutRowV25[];
  readonly rowById: ReadonlyMap<string, ScoreLayoutRowV25>;
  readonly transitions: readonly ScoreLayoutTransitionV25[];
  readonly ruler: ScoreRulerGeometryV25;
  readonly layerLensRect: CssRect | null;
  readonly emptyBands: readonly ScoreEmptyBandMaskV25[];
}

export interface LayoutScoreOptionsV25 {
  readonly mode?: "fleet" | "follow" | "isolatedCompare";
  readonly showLayerLens?: boolean;
}

const SUB_PIXEL_WIDTH_THRESHOLD_PX = 1.5;
const SUB_PIXEL_HITBOX_SIZE_PX = 24;
const MIN_TICK_LABEL_GAP_PX = 68;

function buildTimeScale(rangeMs: TimeRange, timeStartX: number, timeWidth: number): ScoreTimeScaleV25 {
  const startMs = rangeMs[0];
  const endMs = Math.max(startMs + 1e-6, rangeMs[1]);
  const spanMs = endMs - startMs;
  const safeWidth = Math.max(1, timeWidth);
  const pxPerMs = safeWidth / spanMs;
  const msPerPx = spanMs / safeWidth;
  return Object.freeze({
    startMs,
    endMs,
    spanMs,
    timeStartX,
    timeWidth: safeWidth,
    msPerPx,
    pxPerMs,
    xAt: (tMs: number) => timeStartX + (tMs - startMs) * pxPerMs,
    tAt: (xPx: number) => startMs + (xPx - timeStartX) * msPerPx,
  });
}

function chooseNiceStepMs(spanMs: number, maxTicks: number): number {
  const raw = spanMs / Math.max(2, maxTicks);
  const exp = Math.floor(Math.log10(Math.max(1e-9, raw)));
  const pow10 = 10 ** exp;
  const norm = raw / pow10;
  if (norm <= 1) return pow10;
  if (norm <= 2) return 2 * pow10;
  if (norm <= 5) return 5 * pow10;
  return 10 * pow10;
}

function formatTickLabel(ms: number, stepMs: number): string {
  if (stepMs >= 1000) return `${(ms / 1000).toFixed(stepMs % 1000 === 0 ? 0 : 1)} s`;
  if (stepMs >= 10) return `${Math.round(ms)} ms`;
  if (stepMs >= 1) return `${ms.toFixed(1)} ms`;
  if (stepMs >= 0.01) return `${ms.toFixed(2)} ms`;
  return `${(ms * 1000).toFixed(0)} µs`;
}

function buildTimeTicks(scale: ScoreTimeScaleV25): readonly ScoreTimeTickV25[] {
  const maxTicks = Math.max(2, Math.floor(scale.timeWidth / MIN_TICK_LABEL_GAP_PX));
  const stepMs = chooseNiceStepMs(scale.spanMs, maxTicks);
  const firstTick = Math.ceil(scale.startMs / stepMs) * stepMs;
  const ticks: ScoreTimeTickV25[] = [];
  let lastX = Number.NEGATIVE_INFINITY;

  for (let t = firstTick; t <= scale.endMs + stepMs * 1e-6; t += stepMs) {
    const clampedT = Math.abs(t) < 1e-9 ? 0 : t;
    const x = scale.xAt(clampedT);
    if (x < scale.timeStartX - 0.5 || x > scale.timeStartX + scale.timeWidth + 0.5) continue;
    if (x - lastX < MIN_TICK_LABEL_GAP_PX - 8) continue;
    ticks.push(
      Object.freeze({
        timeMs: clampedT,
        x,
        label: formatTickLabel(clampedT, stepMs),
        isMajor: true,
      }),
    );
    lastX = x;
  }
  return Object.freeze(ticks);
}

function buildAnchorSubRects(
  anchorX: number,
  rowY0: number,
  anchorWidth: number,
  rowHeight: number,
): ScoreAnchorSubRectsV25 {
  const extra = Math.max(0, anchorWidth - 288);
  const extraHw = Math.floor(extra * 0.45);

  const textRelY = rowHeight >= 96 ? 24 : rowHeight <= 64 ? 16 : Math.round((rowHeight - 24) / 2);
  const barRelY = textRelY + 18;

  const codeW = 44;
  const hwX = 48;
  const hwW = 80 + extraHw;
  const seqX = hwX + hwW + 4;
  const seqW = 56;
  const stateX = seqX + seqW + 4;
  const stateW = 48;
  const kvTextX = stateX + stateW + 4;
  const kvTextW = Math.max(44, anchorWidth - kvTextX);
  const kvBarX = stateX;
  const kvBarW = Math.max(96, anchorWidth - kvBarX);

  return Object.freeze({
    outer: Object.freeze({ x: anchorX, y: rowY0, width: anchorWidth, height: rowHeight }),
    codeBox: Object.freeze({ x: anchorX, y: rowY0 + textRelY, width: codeW, height: 16 }),
    hwBox: Object.freeze({ x: anchorX + hwX, y: rowY0 + textRelY, width: hwW, height: 16 }),
    seqBox: Object.freeze({ x: anchorX + seqX, y: rowY0 + textRelY, width: seqW, height: 16 }),
    stateBox: Object.freeze({ x: anchorX + stateX, y: rowY0 + textRelY, width: stateW, height: 16 }),
    kvTextBox: Object.freeze({ x: anchorX + kvTextX, y: rowY0 + textRelY, width: kvTextW, height: 16 }),
    slotBarRect: Object.freeze({ x: anchorX + seqX, y: rowY0 + barRelY, width: seqW, height: 4 }),
    kvBarRect: Object.freeze({ x: anchorX + kvBarX, y: rowY0 + barRelY, width: kvBarW, height: 4 }),
    ownershipUnderlineRect: Object.freeze({
      x: anchorX + hwX,
      y: rowY0 + barRelY,
      width: hwW,
      height: 2,
    }),
    showExactKvFraction: kvTextW >= 62,
  });
}

function computeRowInkBand(
  kind: ScoreRowKindV25,
  rowY0: number,
  height: number,
): {
  readonly inkY0: number;
  readonly inkY1: number;
} {
  if (kind === "prefillInstance" || kind === "decodeInstance" || kind === "mixedInstance") {
    // §2.2 guaranteed empty band masks for 48 / 64 / 96 machine rows
    if (height === 48) return { inkY0: rowY0 + 16, inkY1: rowY0 + 32 };
    if (height === 64) return { inkY0: rowY0 + 16, inkY1: rowY0 + 32 };
    if (height >= 96) return { inkY0: rowY0 + 32, inkY1: rowY0 + 64 };
    const bandH = Math.min(24, Math.max(14, Math.round(height * 0.35)));
    const top = rowY0 + Math.round((height - bandH) / 2);
    return { inkY0: top, inkY1: top + bandH };
  }
  if (kind === "handoff") {
    // §2.2: 2 full empty bands in handoff row (top 16px, bottom 16px at 48px)
    const bandH = Math.min(20, Math.max(12, height - 32));
    const top = rowY0 + Math.round((height - bandH) / 2);
    return { inkY0: top, inkY1: top + bandH };
  }
  const pad = Math.max(4, Math.round((height - 16) / 2));
  return { inkY0: rowY0 + pad, inkY1: rowY0 + height - pad };
}

function buildRulerGeometry(
  rulerRect: CssRect,
  scale: ScoreTimeScaleV25,
  clockMs: number,
  focusedPath: ScoreFocusedRequestPathV25 | null,
  isolatedPath: ScoreFocusedRequestPathV25 | null,
): ScoreRulerGeometryV25 {
  const hasIso = Boolean(isolatedPath && isolatedPath.e2elMsSoFar !== null);
  const barH = Math.min(10, Math.max(8, Math.round(rulerRect.height * 0.16)));
  // Vertical budget: TTFT label above bar, E2EL bracket + label below bar, optional isolated baseline under E2EL
  const barY0 =
    hasIso && rulerRect.height >= 74
      ? rulerRect.y + 20
      : rulerRect.y + Math.max(18, Math.round((rulerRect.height - barH) / 2) - 2);
  const barY1 = barY0 + barH;
  const baselineY = Math.min(
    rulerRect.y + rulerRect.height - 6,
    barY1 + (hasIso && rulerRect.height >= 74 ? 26 : 16),
  );

  if (!focusedPath) {
    return Object.freeze({
      rect: rulerRect,
      barY0,
      barY1,
      baselineY,
      phaseBars: Object.freeze([]),
      ttftBracket: null,
      e2elBracket: null,
      outputTicks: Object.freeze([]),
      itlGaps: Object.freeze([]),
      isolatedBaseline: null,
    });
  }

  const t0 = scale.startMs;
  const t1 = scale.endMs;
  const minX = rulerRect.x;
  const maxX = rulerRect.x + rulerRect.width;
  const clampX = (x: number) => Math.max(minX, Math.min(maxX, x));

  // Strict interval intersection: NEVER draw before sentMs or outside [t0, t1], preserve exact float width (P1-07)
  const completedBound = focusedPath.completedMs ?? Number.POSITIVE_INFINITY;
  const phaseBars: ScoreRulerPhaseBarV25[] = [];
  if (clockMs > focusedPath.sentMs) {
    for (const seg of focusedPath.phaseSegments) {
      if (seg.phase === "unarrived") continue;
      const leftMs = Math.max(seg.startMs, focusedPath.sentMs, t0);
      const rightMs = Math.min(seg.endMs, clockMs, completedBound, t1);
      if (!(rightMs > leftMs)) continue;
      const x0 = scale.xAt(leftMs);
      const x1 = scale.xAt(rightMs);
      phaseBars.push(
        Object.freeze({
          eventId: seg.eventId,
          phase: seg.phase,
          startMs: leftMs,
          endMs: rightMs,
          x0,
          x1,
          rect: Object.freeze({
            x: x0,
            y: barY0,
            width: Math.max(0, x1 - x0),
            height: barH,
          }),
        }),
      );
    }
  }

  const ttftEndMs = focusedPath.ttftMsSoFar !== null ? focusedPath.sentMs + focusedPath.ttftMsSoFar : null;
  const ttftLeftMs = ttftEndMs !== null ? Math.max(focusedPath.sentMs, t0) : 0;
  const ttftRightMs = ttftEndMs !== null ? Math.min(ttftEndMs, clockMs, t1) : 0;
  const ttftBracket =
    focusedPath.ttftMsSoFar !== null &&
    focusedPath.ttftMsSoFar > 0 &&
    clockMs > focusedPath.sentMs &&
    ttftRightMs > ttftLeftMs
      ? Object.freeze({
          x0: clampX(scale.xAt(ttftLeftMs)),
          x1: clampX(scale.xAt(ttftRightMs)),
          final: focusedPath.ttftFinal,
          ms: focusedPath.ttftMsSoFar,
        })
      : null;

  const e2elEndMs = focusedPath.e2elMsSoFar !== null ? focusedPath.sentMs + focusedPath.e2elMsSoFar : null;
  const e2elLeftMs = e2elEndMs !== null ? Math.max(focusedPath.sentMs, t0) : 0;
  const e2elRightMs = e2elEndMs !== null ? Math.min(e2elEndMs, clockMs, completedBound, t1) : 0;
  const e2elBracket =
    focusedPath.e2elMsSoFar !== null &&
    focusedPath.e2elMsSoFar > 0 &&
    clockMs > focusedPath.sentMs &&
    e2elRightMs > e2elLeftMs
      ? Object.freeze({
          x0: clampX(scale.xAt(e2elLeftMs)),
          x1: clampX(scale.xAt(e2elRightMs)),
          final: focusedPath.e2elFinal,
          ms: focusedPath.e2elMsSoFar,
        })
      : null;

  // Clip output ticks strictly to visible [t0, t1] window (zero -2,782,511 px overflow, P1-07)
  const outputTicks: ScoreRulerOutputTickV25[] = [];
  for (let idx = 0; idx < focusedPath.outputEvents.length; idx++) {
    const ev: ScoreFocusedOutputEventV25 = focusedPath.outputEvents[idx]!;
    if (ev.timeMs < t0 || ev.timeMs > t1 || ev.timeMs > clockMs) continue;
    outputTicks.push(
      Object.freeze({
        eventId: ev.eventId,
        timeMs: ev.timeMs,
        x: scale.xAt(ev.timeMs),
        ordinal: idx + 1,
        intervalIndex: ev.intervalIndex,
        itlMs: ev.itlMs,
      }),
    );
  }

  // Clip ITL gaps & hitboxes strictly to visible [t0, t1] window (P1-07)
  const itlGaps: ScoreRulerItlGapV25[] = [];
  for (let i = 1; i < focusedPath.outputEvents.length; i++) {
    const prev = focusedPath.outputEvents[i - 1]!;
    const curr = focusedPath.outputEvents[i]!;
    if (curr.timeMs > clockMs) continue;
    const leftMs = Math.max(prev.timeMs, t0);
    const rightMs = Math.min(curr.timeMs, t1);
    if (!(rightMs > leftMs)) continue;
    const x0 = scale.xAt(leftMs);
    const x1 = scale.xAt(rightMs);
    const rawW = Math.max(0, x1 - x0);
    const hitW = Math.min(rulerRect.width, Math.max(8, rawW));
    const cx = (x0 + x1) / 2;
    const hitX = Math.max(minX, Math.min(maxX - hitW, hitW > rawW ? cx - hitW / 2 : x0));
    itlGaps.push(
      Object.freeze({
        intervalIndex: i - 1,
        reqId: focusedPath.reqId,
        startMs: prev.timeMs,
        endMs: curr.timeMs,
        itlMs: curr.timeMs - prev.timeMs,
        x0,
        x1,
        hitRect: Object.freeze({
          x: hitX,
          y: barY0 - 6,
          width: hitW,
          height: barH + 12,
        }),
      }),
    );
  }

  // Isolated baseline aligned to focusedPath.sentMs at IDENTICAL ms/px (§1.3: never stretched!)
  let isolatedBaseline: ScoreRulerGeometryV25["isolatedBaseline"] = null;
  if (isolatedPath && isolatedPath.e2elMsSoFar !== null) {
    const isoTtft = isolatedPath.ttftMsSoFar;
    const isoE2el = isolatedPath.e2elMsSoFar;
    const isoStartMs = focusedPath.sentMs;
    const isoEndMs = focusedPath.sentMs + isoE2el;
    if (isoEndMs >= t0 && isoStartMs <= t1) {
      const visStartMs = Math.max(isoStartMs, t0);
      const visEndMs = Math.min(isoEndMs, t1);
      const isoFirstMs = isoTtft !== null ? focusedPath.sentMs + isoTtft : null;
      isolatedBaseline = Object.freeze({
        sentX: clampX(scale.xAt(visStartMs)),
        firstTokenX:
          isoFirstMs !== null && isoFirstMs >= t0 && isoFirstMs <= t1 ? clampX(scale.xAt(isoFirstMs)) : null,
        endX: clampX(scale.xAt(visEndMs)),
        ttftMs: isoTtft,
        e2elMs: isoE2el,
      });
    }
  }

  return Object.freeze({
    rect: rulerRect,
    barY0,
    barY1,
    baselineY,
    phaseBars: Object.freeze(phaseBars),
    ttftBracket,
    e2elBracket,
    outputTicks: Object.freeze(outputTicks),
    itlGaps: Object.freeze(itlGaps),
    isolatedBaseline,
  });
}

function collectGuaranteedEmptyBands(
  spec: ScoreLayoutSpecV25,
  rows: readonly ScoreLayoutRowV25[],
  contentOriginY: number,
): readonly ScoreEmptyBandMaskV25[] {
  const masks: ScoreEmptyBandMaskV25[] = [];
  const w = spec.width;
  const tx = spec.timeStartX;

  const pushFull = (vy0: number, vy1: number) => {
    if (vy1 <= vy0) return;
    masks.push(
      Object.freeze({
        scope: "full-width",
        viewportY0: vy0,
        viewportY1: vy1,
        y0: vy0 - contentOriginY,
        y1: vy1 - contentOriginY,
        x0: 0,
        x1: w,
      }),
    );
  };

  const pushTimeOnly = (vy0: number, vy1: number) => {
    if (vy1 <= vy0) return;
    masks.push(
      Object.freeze({
        scope: "time-only",
        viewportY0: vy0,
        viewportY1: vy1,
        y0: vy0 - contentOriginY,
        y1: vy1 - contentOriginY,
        x0: tx,
        x1: w,
      }),
    );
  };

  for (const row of rows) {
    if (row.kind === "prefillInstance" || row.kind === "decodeInstance" || row.kind === "mixedInstance") {
      if (row.height === 48) {
        pushFull(row.viewportY0, row.viewportY0 + 16);
        pushTimeOnly(row.viewportY0 + 32, row.viewportY1);
      } else if (row.height === 64) {
        pushFull(row.viewportY0, row.viewportY0 + 16);
        pushTimeOnly(row.viewportY0 + 32, row.viewportY0 + 48);
        pushFull(row.viewportY0 + 48, row.viewportY1);
      } else if (row.height >= 96) {
        pushFull(row.viewportY0, row.viewportY0 + 16);
        pushTimeOnly(row.viewportY0 + 16, row.viewportY0 + 32);
        pushFull(row.viewportY0 + 64, row.viewportY1);
      }
    } else if (row.kind === "handoff" && row.height >= 48) {
      pushFull(row.viewportY0, row.viewportY0 + 16);
      pushFull(row.viewportY1 - 16, row.viewportY1);
    }
  }

  return Object.freeze(masks);
}

/**
 * Single geometric source of truth for Stage 02 Score (§1.2, §2.1–§2.2).
 *
 * Computes identical CSS-px coordinates for:
 * - Left hardware presence anchor column (`marginX .. marginX + anchorWidth`)
 * - Right shared time tracks (`timeStartX .. timeStartX + timeWidth`)
 * - Sub-pixel `< 1.5px` hollow diamond markers with `24×24px` transparent hitboxes
 * - Focus cross-row transitions, playhead line, RequestLifecycleRuler, and §2.2 empty bands
 */
export function layoutScore(
  spec: ScoreLayoutSpecV25,
  snapshot: ScoreSnapshotV25,
  options: LayoutScoreOptionsV25 = {},
): ScoreLayoutGeometryV25 {
  const mode = options.mode ?? "fleet";
  const showLayerLens = options.showLayerLens ?? snapshot.layerLensTarget !== null;
  const contentOriginY = spec.bands.headline.y0;
  const contentHeight = spec.contentBandsTotalHeight;
  const timeScale = buildTimeScale(snapshot.viewRangeMs, spec.timeStartX, spec.timeWidth);
  const ticks = buildTimeTicks(timeScale);

  const headlineRect: CssRect = Object.freeze({
    x: spec.marginX,
    y: spec.bands.headline.y0 - contentOriginY,
    width: Math.max(0, spec.width - spec.marginX * 2),
    height: spec.bands.headline.height,
  });

  const timeAxisRect: CssRect = Object.freeze({
    x: spec.timeStartX,
    y: spec.bands.timeAxis.y0 - contentOriginY,
    width: spec.timeWidth,
    height: spec.bands.timeAxis.height,
  });

  const rawNonRulerRows = snapshot.rows.filter((r) => r.kind !== "requestRuler");
  const rawMachineRows = rawNonRulerRows.filter(
    (r) => r.kind === "prefillInstance" || r.kind === "decodeInstance" || r.kind === "mixedInstance",
  );

  // Compute machine row height: preserve tier height in fleet; stretch up to <=80px in 1 Req follow mode (§1.3)
  let effectiveMachineHeight = spec.machineRowHeight;
  if (
    (mode === "follow" || mode === "isolatedCompare") &&
    rawMachineRows.length > 0 &&
    rawMachineRows.length <= 3
  ) {
    effectiveMachineHeight = Math.min(80, Math.max(spec.machineRowHeight, 64));
  }

  const fixedNonMachineH =
    spec.headlineHeight +
    spec.timeAxisHeight +
    (rawNonRulerRows.some((r) => r.kind === "ingressQueue") ? spec.ingressQueueHeight : 0) +
    (rawNonRulerRows.some((r) => r.kind === "handoff") ? spec.handoffHeight : 0) +
    (rawNonRulerRows.some((r) => r.kind === "outputStream") ? spec.outputStreamHeight : 0);

  const baseRulerH = Math.max(56, spec.requestRulerHeight);
  const rawSpareHeight =
    contentHeight - fixedNonMachineH - rawMachineRows.length * effectiveMachineHeight - baseRulerH;

  // §1.3 & P1-09: When LayerLens is active and spareHeight < 128px (e.g. 4P4D at 1280x800 / 1440x900),
  // automatically compress non-focused same-pool instance rows into compact pool summary rows so
  // RequestLifecycleRuler NEVER overflows past bottomBar.y0!
  const lensTargetInstId = snapshot.layerLensTarget?.lane.instanceId ?? null;
  let nonRulerRows = rawNonRulerRows;
  const compressedSummaryHeight = 28;

  if (showLayerLens && rawSpareHeight < 128 && rawMachineRows.length > 2) {
    const keepRow = (r: (typeof rawNonRulerRows)[number]) =>
      r.isFocusedRow || (lensTargetInstId !== null && r.instanceId === lensTargetInstId);

    const compressPool = (kind: "prefillInstance" | "decodeInstance" | "mixedInstance") => {
      const poolRows = rawNonRulerRows.filter((r) => r.kind === kind);
      if (poolRows.length <= 1) return poolRows;
      const kept = poolRows.filter(keepRow);
      const hidden = poolRows.filter((r) => !keepRow(r));
      // Keep at least one focused/lens row if any; if all are unfocused, keep the first one
      if (kept.length === 0 && hidden.length > 1) {
        kept.push(hidden.shift()!);
      }
      if (hidden.length <= 1) return poolRows;
      const poolLabel = kind === "prefillInstance" ? "P 池" : kind === "decodeInstance" ? "D 池" : "混部池";
      const summaryRow: (typeof rawNonRulerRows)[number] = Object.freeze({
        rowId: `pool-summary:${kind}`,
        kind,
        label: `${poolLabel}其余 ${hidden.length} 实例`,
        instanceId: null,
        pool: hidden[0]?.pool ?? null,
        hardwareAddressLabel: hidden.map((h) => h.label).join("·"),
        state: null,
        stateLabel: null,
        usedSeqs: hidden.reduce((s, h) => s + (h.usedSeqs ?? 0), 0),
        maxSeqs: hidden.reduce((s, h) => s + (h.maxSeqs ?? 0), 0),
        heldSeqs: null,
        usedStateSlots: null,
        totalStateSlots: null,
        kv: null,
        isFocusedRow: false,
        isCompressedSummary: true,
        segments: Object.freeze([]),
      });
      return [...kept, summaryRow];
    };

    const nextRows: (typeof rawNonRulerRows)[number][] = [];
    let pushedPrefill = false;
    let pushedDecode = false;
    let pushedMixed = false;
    for (const r of rawNonRulerRows) {
      if (r.kind === "prefillInstance") {
        if (!pushedPrefill) {
          nextRows.push(...compressPool("prefillInstance"));
          pushedPrefill = true;
        }
      } else if (r.kind === "decodeInstance") {
        if (!pushedDecode) {
          nextRows.push(...compressPool("decodeInstance"));
          pushedDecode = true;
        }
      } else if (r.kind === "mixedInstance") {
        if (!pushedMixed) {
          nextRows.push(...compressPool("mixedInstance"));
          pushedMixed = true;
        }
      } else {
        nextRows.push(r);
      }
    }
    nonRulerRows = nextRows;
  }

  const machineRows = nonRulerRows.filter(
    (r) => r.kind === "prefillInstance" || r.kind === "decodeInstance" || r.kind === "mixedInstance",
  );
  const fullMachineCount = machineRows.filter((r) => !r.isCompressedSummary).length;
  const summaryMachineCount = machineRows.length - fullMachineCount;

  // Compute remaining vertical space after optional pool compression, guaranteeing strict closure inside contentHeight
  let machinesTotalH =
    fullMachineCount * effectiveMachineHeight + summaryMachineCount * compressedSummaryHeight;

  if (showLayerLens) {
    const minLensAndRuler = 128 + 56;
    const maxMachinesAllowed = Math.max(0, contentHeight - fixedNonMachineH - minLensAndRuler);
    if (machinesTotalH > maxMachinesAllowed && fullMachineCount > 0) {
      effectiveMachineHeight = Math.max(
        28,
        Math.floor((maxMachinesAllowed - summaryMachineCount * compressedSummaryHeight) / fullMachineCount),
      );
      machinesTotalH =
        fullMachineCount * effectiveMachineHeight + summaryMachineCount * compressedSummaryHeight;
    }
  }

  const spareHeight = Math.max(0, contentHeight - fixedNonMachineH - machinesTotalH - baseRulerH);

  let layerLensHeight = 0;
  let actualRulerHeight = baseRulerH;
  if (showLayerLens) {
    const availForLensAndRuler = Math.max(0, contentHeight - fixedNonMachineH - machinesTotalH);
    const minRuler = Math.min(56, availForLensAndRuler);
    const maxLens = Math.max(0, availForLensAndRuler - minRuler);
    const targetLens = Math.max(128, Math.min(240, spareHeight > 128 ? spareHeight : 168));
    layerLensHeight = Math.min(maxLens, targetLens);
    actualRulerHeight = Math.max(minRuler, availForLensAndRuler - layerLensHeight);
  } else {
    // Surplus vertical space goes to ruler (for 4P4D at 1280x800, spareHeight === 0 -> exact 60px ruler!)
    actualRulerHeight = baseRulerH + spareHeight;
  }

  let cursorY = spec.bands.timeAxis.y1 - contentOriginY;
  const layoutRows: ScoreLayoutRowV25[] = [];
  const rowById = new Map<string, ScoreLayoutRowV25>();

  for (const row of nonRulerRows) {
    let rowH: number;
    switch (row.kind) {
      case "ingressQueue":
        rowH = spec.ingressQueueHeight;
        break;
      case "handoff":
        rowH = spec.handoffHeight;
        break;
      case "outputStream":
        rowH = spec.outputStreamHeight;
        break;
      default:
        rowH = row.isCompressedSummary ? compressedSummaryHeight : effectiveMachineHeight;
        break;
    }

    const y0 = cursorY;
    const y1 = y0 + rowH;
    const viewportY0 = contentOriginY + y0;
    const viewportY1 = contentOriginY + y1;
    const centerY = y0 + rowH / 2;
    const { inkY0, inkY1 } = computeRowInkBand(row.kind, y0, rowH);
    const inkCenterY = (inkY0 + inkY1) / 2;

    const anchorRect: CssRect = Object.freeze({
      x: spec.marginX,
      y: y0,
      width: spec.anchorWidth,
      height: rowH,
    });
    const trackRect: CssRect = Object.freeze({
      x: spec.timeStartX,
      y: y0,
      width: spec.timeWidth,
      height: rowH,
    });

    const isMachine =
      !row.isCompressedSummary &&
      (row.kind === "prefillInstance" || row.kind === "decodeInstance" || row.kind === "mixedInstance");
    const anchorSubRects = isMachine ? buildAnchorSubRects(spec.marginX, y0, spec.anchorWidth, rowH) : null;

    const segs: ScoreLayoutSegmentV25[] = row.segments.map((seg) => {
      const rawX0 = timeScale.xAt(seg.startMs);
      const rawX1 = timeScale.xAt(seg.endMs);
      const widthPx = Math.max(0, rawX1 - rawX0);
      const isSubPixel = seg.isSubPixelPoint || widthPx < SUB_PIXEL_WIDTH_THRESHOLD_PX;
      const cx = (rawX0 + rawX1) / 2;
      const diamondCenter = isSubPixel ? Object.freeze({ x: cx, y: inkCenterY }) : null;
      const hitRect: CssRect = isSubPixel
        ? Object.freeze({
            x: cx - SUB_PIXEL_HITBOX_SIZE_PX / 2,
            y: inkCenterY - SUB_PIXEL_HITBOX_SIZE_PX / 2,
            width: SUB_PIXEL_HITBOX_SIZE_PX,
            height: SUB_PIXEL_HITBOX_SIZE_PX,
          })
        : Object.freeze({
            x: rawX0,
            y: Math.min(inkY0, inkCenterY - 6),
            width: widthPx,
            height: Math.max(12, inkY1 - inkY0),
          });
      const zoomRangeMs = isSubPixel
        ? computeSubPixelZoomRange(seg.startMs, seg.endMs, snapshot.viewRangeMs)
        : null;

      return Object.freeze({
        eventId: seg.eventId,
        rowId: row.rowId,
        kind: seg.kind,
        startMs: seg.startMs,
        endMs: seg.endMs,
        reqId: seg.reqId,
        reqIds: seg.reqIds,
        lane: seg.lane,
        stepIndex: seg.stepIndex,
        label: seg.label,
        x0: rawX0,
        x1: rawX1,
        widthPx,
        y0: inkY0,
        y1: inkY1,
        centerY: inkCenterY,
        isSubPixel,
        diamondCenter,
        hitRect,
        zoomRangeMs,
      });
    });

    const layoutRow: ScoreLayoutRowV25 = Object.freeze({
      rowId: row.rowId,
      kind: row.kind,
      label: row.label,
      instanceId: row.instanceId,
      pool: row.pool,
      ...(row.isCompressedSummary ? { isCompressedSummary: true } : {}),
      viewportY0,
      viewportY1,
      y0,
      y1,
      height: rowH,
      centerY,
      inkY0,
      inkY1,
      inkCenterY,
      anchorRect,
      trackRect,
      anchorSubRects,
      segments: Object.freeze(segs),
    });
    layoutRows.push(layoutRow);
    rowById.set(row.rowId, layoutRow);
    cursorY = y1;
  }

  let layerLensRect: CssRect | null = null;
  if (showLayerLens && layerLensHeight > 0) {
    layerLensRect = Object.freeze({
      x: spec.marginX,
      y: cursorY,
      width: Math.max(0, spec.width - spec.marginX * 2),
      height: layerLensHeight,
    });
    cursorY += layerLensHeight;
  }

  const rulerY0 = cursorY;
  const rulerRect: CssRect = Object.freeze({
    x: spec.timeStartX,
    y: rulerY0,
    width: spec.timeWidth,
    height: actualRulerHeight,
  });

  // Include requestRuler in rows list so total rows close cleanly to bottomBar.y0
  const rulerRowSnapshot = snapshot.rows.find((r) => r.kind === "requestRuler");
  const rulerRow: ScoreLayoutRowV25 = Object.freeze({
    rowId: rulerRowSnapshot?.rowId ?? "row:ruler",
    kind: "requestRuler",
    label: rulerRowSnapshot?.label ?? "请求耗时尺",
    instanceId: null,
    pool: null,
    viewportY0: contentOriginY + rulerY0,
    viewportY1: contentOriginY + rulerY0 + actualRulerHeight,
    y0: rulerY0,
    y1: rulerY0 + actualRulerHeight,
    height: actualRulerHeight,
    centerY: rulerY0 + actualRulerHeight / 2,
    inkY0: rulerY0 + Math.round(actualRulerHeight * 0.35),
    inkY1: rulerY0 + Math.round(actualRulerHeight * 0.65),
    inkCenterY: rulerY0 + actualRulerHeight / 2,
    anchorRect: Object.freeze({
      x: spec.marginX,
      y: rulerY0,
      width: spec.anchorWidth,
      height: actualRulerHeight,
    }),
    trackRect: rulerRect,
    anchorSubRects: null,
    segments: Object.freeze([]),
  });
  layoutRows.push(rulerRow);
  rowById.set(rulerRow.rowId, rulerRow);

  // Cross-row transitions for focused request ONLY (§1.2)
  const transitions: ScoreLayoutTransitionV25[] = [];
  if (snapshot.focusedRequestPath) {
    for (const tr of snapshot.focusedRequestPath.crossRowTransitions) {
      const fromRow = rowById.get(tr.fromRowId);
      const toRow = rowById.get(tr.toRowId);
      if (!fromRow || !toRow) continue;
      transitions.push(
        Object.freeze({
          eventId: tr.eventId,
          kind: tr.kind,
          fromRowId: tr.fromRowId,
          toRowId: tr.toRowId,
          x0: timeScale.xAt(tr.startMs),
          x1: timeScale.xAt(tr.endMs),
          fromY: fromRow.inkCenterY,
          toY: toRow.inkCenterY,
        }),
      );
    }
  }

  const ruler = buildRulerGeometry(
    rulerRect,
    timeScale,
    snapshot.clockMs,
    snapshot.focusedRequestPath,
    snapshot.isolatedBaselinePath,
  );

  const playheadX = timeScale.xAt(snapshot.clockMs);
  const playheadVisible =
    playheadX >= spec.timeStartX - 1 && playheadX <= spec.timeStartX + spec.timeWidth + 1;

  const emptyBands = collectGuaranteedEmptyBands(spec, layoutRows, contentOriginY);

  return Object.freeze({
    spec,
    width: spec.width,
    contentHeight,
    contentOriginY,
    headlineRect,
    timeAxisRect,
    timeScale,
    ticks,
    clockMs: snapshot.clockMs,
    playheadX,
    playheadVisible,
    rows: Object.freeze(layoutRows),
    rowById,
    transitions: Object.freeze(transitions),
    ruler,
    layerLensRect,
    emptyBands,
  });
}
