import type {
  Axis,
  Evidence,
  LoadPoint,
  Side,
  Slo,
  SweepPointSummary,
  SweepSeriesIdentity,
  Tier,
} from "../../../sim/pareto/a3/workbenchV25Contracts";

/* ==========================================================================
   Stage 03 Performance 2×2 Shared-Axis Plot Math & Geometry (§5.3)
   Pure TypeScript: zero React / DOM / Canvas / Zustand dependencies.
   ========================================================================== */

export type SweepPanelKey = "outputTokPerSec" | "goodputReqPerSec" | "ttftP95Sec" | "tpotP95Ms";

export interface SweepPanelDescriptor {
  readonly key: SweepPanelKey;
  readonly title: string;
  readonly unit: string;
  readonly sloField: "ttftMs" | "tpotMs" | null;
  readonly higherIsBetter: boolean;
}

export const SWEEP_PANELS_V25: readonly SweepPanelDescriptor[] = Object.freeze([
  {
    key: "outputTokPerSec",
    title: "Output tok/s",
    unit: "tok/s",
    sloField: null,
    higherIsBetter: true,
  },
  {
    key: "goodputReqPerSec",
    title: "Goodput req/s",
    unit: "req/s",
    sloField: null,
    higherIsBetter: true,
  },
  {
    key: "ttftP95Sec",
    title: "TTFT P95 (s)",
    unit: "s",
    sloField: "ttftMs",
    higherIsBetter: false,
  },
  {
    key: "tpotP95Ms",
    title: "TPOT P95 (ms)",
    unit: "ms",
    sloField: "tpotMs",
    higherIsBetter: false,
  },
]);

export interface PerfStageGeometry {
  readonly width: number;
  readonly contentHeight: number;
  readonly marginX: number;
  readonly headlineHeight: number;
  readonly mainHeight: number;
  readonly evidenceHeight: number;
  readonly colGap: number;
  readonly rowGap: number;
  readonly cardWidth: number;
  readonly cardHeight: number;
  readonly plotPadding: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  };
  readonly plotWidth: number;
  readonly plotHeight: number;
  readonly table: {
    readonly totalWidth: number;
    readonly nameWidth: number;
    readonly unitWidth: number;
    readonly nWidth: number;
    readonly statColWidth: number;
    readonly metaBarHeight: number;
    readonly headerHeight: number;
    readonly rowHeight: number;
  };
}

/** Exact §5.3 1280×652 reference geometry. */
export const PERF_STAGE_1280_GEOMETRY: PerfStageGeometry = Object.freeze({
  width: 1280,
  contentHeight: 652,
  marginX: 24,
  headlineHeight: 72,
  mainHeight: 464,
  evidenceHeight: 116,
  colGap: 24,
  rowGap: 16,
  cardWidth: 604,
  cardHeight: 224,
  plotPadding: Object.freeze({ left: 64, right: 20, top: 32, bottom: 32 }),
  plotWidth: 520,
  plotHeight: 160,
  table: Object.freeze({
    totalWidth: 1232,
    nameWidth: 216,
    unitWidth: 64,
    nWidth: 72,
    statColWidth: 110,
    metaBarHeight: 108,
    headerHeight: 36,
    rowHeight: 40,
  }),
});

/** Compute responsive Stage 03 geometry; exact 1280 numbers match §5.3 verbatim, larger screens expand plot area. */
export function computePerfStageGeometry(width = 1280, contentHeight = 652): PerfStageGeometry {
  const safeW = Math.max(768, Number.isFinite(width) ? Math.round(width) : 1280);
  const safeH = Math.max(520, Number.isFinite(contentHeight) ? Math.round(contentHeight) : 652);
  if (safeW === 1280 && safeH === 652) return PERF_STAGE_1280_GEOMETRY;

  const marginX = safeW >= 2560 ? 64 : safeW >= 1920 ? 48 : safeW >= 1680 ? 40 : safeW >= 1440 ? 32 : 24;
  const colGap = 24;
  const rowGap = 16;
  const headlineHeight = 72;
  const evidenceHeight = 116;
  const mainHeight = Math.max(320, safeH - headlineHeight - evidenceHeight);

  const innerW = safeW - marginX * 2;
  const cardWidth = Math.floor((innerW - colGap) / 2);
  const cardHeight = Math.floor((mainHeight - rowGap) / 2);
  const plotPadding = { left: 64, right: 20, top: 32, bottom: 32 } as const;
  const plotWidth = Math.max(180, cardWidth - plotPadding.left - plotPadding.right);
  const plotHeight = Math.max(96, cardHeight - plotPadding.top - plotPadding.bottom);

  const nameWidth = 216;
  const unitWidth = 64;
  const nWidth = 72;
  const statColWidth = Math.max(88, Math.floor((innerW - nameWidth - unitWidth - nWidth) / 8));
  const metaBarHeight = Math.max(72, mainHeight - 36 - 40 * 8);

  return {
    width: safeW,
    contentHeight: safeH,
    marginX,
    headlineHeight,
    mainHeight,
    evidenceHeight,
    colGap,
    rowGap,
    cardWidth,
    cardHeight,
    plotPadding,
    plotWidth,
    plotHeight,
    table: {
      totalWidth: innerW,
      nameWidth,
      unitWidth,
      nWidth,
      statColWidth,
      metaBarHeight,
      headerHeight: 36,
      rowHeight: 40,
    },
  };
}

export interface SweepCurvePoint {
  readonly point: LoadPoint;
  readonly summary: SweepPointSummary;
  readonly xValue: number;
  readonly xLabel: string;
  readonly previewProgress?: { readonly completed: number; readonly total: number } | null;
}

export interface PlotDataNode {
  readonly pointId: string;
  readonly side: Side;
  readonly xValue: number;
  readonly yValue: number;
  readonly xPx: number;
  readonly yPx: number;
  readonly tier: Tier;
  readonly evidenceKind: Evidence["kind"];
  readonly provenanceKey: string;
  readonly previewLabel: string | null;
}

export interface PolylineSegment {
  readonly side: Side;
  readonly provenanceKey: string;
  readonly tier: Tier;
  readonly evidenceKind: Evidence["kind"];
  readonly isPreview: boolean;
  readonly previewLabel: string | null;
  readonly nodes: readonly PlotDataNode[];
  /** Straight SVG polyline path (`M x y L x y ...`), strictly unsmoothed (§5.3). */
  readonly pathD: string;
}

export interface SharedXTick {
  readonly value: number;
  readonly label: string;
  readonly xPx: number;
  readonly showLabel: boolean;
}

export interface YAxisScale {
  readonly min: number;
  readonly max: number;
  readonly ticks: readonly { readonly value: number; readonly yPx: number; readonly label: string }[];
  readonly sloLineYPx: number | null;
  readonly sloThresholdValue: number | null;
}

export interface GoodputFeatureAnnotation {
  readonly kind: "inflection" | "divergence";
  readonly side: Side | "AB";
  readonly pointId: string;
  readonly xValue: number;
  readonly label: string;
  readonly detail: string;
}

/** Extract numeric axis coordinate from a LoadPoint's Axis. */
export function axisNumericValue(axis: Axis): number {
  switch (axis.kind) {
    case "closed":
      return axis.concurrency;
    case "open":
      return axis.rate;
    case "trace":
      return 1;
    case "isolatedSingleReq":
      return 1;
  }
}

export function formatAxisTickLabel(axisKind: Axis["kind"], value: number): string {
  if (axisKind === "closed") return `C=${value}`;
  if (axisKind === "open") return `${value} req/s`;
  return String(value);
}

export type { SweepSeriesIdentity };

/**
 * Normalize a LoadPoint's workload cohort key so varying X-axis parameters (`c=...`, `r=...`)
 * NEVER fragment a contiguous sweep series (§5.3, P1-02).
 *
 * - Prefers an explicit `cohortKey` if provided by the sweep engine.
 * - Strips `:c=<n>`, `:r=<n>`, `closed:c=<n>`, `open:r=<n>` axis suffixes from readable keys.
 * - For legacy opaque per-point `wl:<hex>` hashes (which previously hashed `axisKey`), derives a
 *   stable cohort key from `experimentId` + `n` so same-experiment full/preview cohorts connect
 *   while differing sample counts (`n`) or tiers still break cleanly.
 */
export function normalizeSeriesCohortKey(point: LoadPoint): string {
  if (typeof point.cohortKey === "string" && point.cohortKey.length > 0) {
    return point.cohortKey;
  }
  const raw = point.workloadKey ?? "";
  if (/^wl:[0-9a-f]{8,}$/i.test(raw)) {
    return `wl-cohort:${point.experimentId}:n=${point.n ?? "null"}`;
  }
  const stripped = raw
    .replace(/(?:^|[:|])(?:closed|open):(?:c|r|rate|concurrency)=[^:|]+/gi, "")
    .replace(/(?:^|[:|])(?:c|r|rate|concurrency)=[^:|]+/gi, "")
    .replace(/^[:|]+|[:|]+$/g, "");
  return stripped.length > 0 ? stripped : raw;
}

/** Resolve the invariant series identity used to connect adjacent same-provenance sweep points. */
export function resolveSweepSeriesIdentity(point: LoadPoint): SweepSeriesIdentity {
  const conditional = point.evidence.kind === "sim" ? Boolean(point.evidence.conditional) : false;
  const clockRevision = point.evidence.kind === "sim" ? point.evidence.clockRev : "";
  const burstiness = point.axis.kind === "open" ? point.axis.burstiness : undefined;
  const clientCap = point.axis.kind === "open" ? point.axis.clientCap : null;
  return {
    side: point.side,
    configKey: point.configKey,
    cohortKey: normalizeSeriesCohortKey(point),
    axisKind: point.axis.kind,
    evidenceKind: point.evidence.kind,
    conditional,
    tier: point.tier,
    windowKey: "full",
    clockRevision,
    sloKey: "default",
    ...(burstiness !== undefined ? { burstiness } : {}),
    clientCap,
  };
}

/** Strict series provenance key: connects adjacent valid points with identical series identity (§5.3). */
export function pointProvenanceKey(point: LoadPoint): string {
  if (typeof point.seriesKey === "string" && point.seriesKey.length > 0) {
    return `${point.seriesKey}|${point.tier}|${point.evidence.kind}`;
  }
  const id = resolveSweepSeriesIdentity(point);
  return [
    id.side,
    id.evidenceKind,
    id.conditional ? "cond" : "std",
    id.clockRevision,
    id.tier,
    id.axisKind,
    id.configKey,
    id.cohortKey,
    id.burstiness === undefined ? "" : `b=${id.burstiness}`,
    id.clientCap === null || id.clientCap === undefined ? "" : `cap=${id.clientCap}`,
  ].join("|");
}

/**
 * Extract plotted Y value for a panel.
 * Strictly refuses to plot physics estimates as sim P95/P99 or Goodput (§4.1 & §5.3).
 */
export function extractPanelValue(
  summary: SweepPointSummary,
  panel: SweepPanelKey,
  evidence: Evidence,
): number | null {
  if (evidence.kind === "blocked" || evidence.kind === "unsupported") return null;
  if (evidence.kind === "physics") {
    // Never borrow sim percentiles or Goodput for physics estimates
    return null;
  }
  switch (panel) {
    case "outputTokPerSec":
      return summary.outputTokPerSec !== null && Number.isFinite(summary.outputTokPerSec)
        ? summary.outputTokPerSec
        : null;
    case "goodputReqPerSec":
      return summary.goodputReqPerSec !== null && Number.isFinite(summary.goodputReqPerSec)
        ? summary.goodputReqPerSec
        : null;
    case "ttftP95Sec":
      return summary.ttftP95Ms !== null && Number.isFinite(summary.ttftP95Ms)
        ? summary.ttftP95Ms / 1000
        : null;
    case "tpotP95Ms":
      return summary.tpotP95Ms !== null && Number.isFinite(summary.tpotP95Ms) ? summary.tpotP95Ms : null;
  }
}

export function extractSloThresholdForPanel(slo: Slo | null, panel: SweepPanelKey): number | null {
  if (!slo) return null;
  if (panel === "ttftP95Sec" && slo.ttftMs !== null && Number.isFinite(slo.ttftMs)) {
    return slo.ttftMs / 1000;
  }
  if (panel === "tpotP95Ms" && slo.tpotMs !== null && Number.isFinite(slo.tpotMs)) {
    return slo.tpotMs;
  }
  return null;
}

/** Linear real-value X coordinate mapper. */
export function mapXToPx(xValue: number, xMin: number, xMax: number, plotWidth: number): number {
  if (!(xMax > xMin)) return plotWidth / 2;
  return ((xValue - xMin) / (xMax - xMin)) * plotWidth;
}

export function mapYToPx(yValue: number, yMin: number, yMax: number, plotHeight: number): number {
  if (!(yMax > yMin)) return plotHeight / 2;
  return plotHeight - ((yValue - yMin) / (yMax - yMin)) * plotHeight;
}

/**
 * Compute shared real-value X ticks across all 4 plots, hiding minor tick labels
 * whenever adjacent label boxes would be closer than `minGapPx` (default 8 px, §5.3),
 * while keeping every plotted data point intact.
 */
export function computeSharedXTicks(
  xValues: readonly number[],
  plotWidth: number,
  axisKind: Axis["kind"] = "closed",
  minGapPx = 8,
): readonly SharedXTick[] {
  const unique = [...new Set(xValues.filter((v) => Number.isFinite(v)))].sort((a, b) => a - b);
  if (unique.length === 0) return [];
  const xMin = unique[0]!;
  const xMax = unique[unique.length - 1]!;

  // Estimate label width conservatively at 12px mono (~7.4px/char + 4px pad)
  const estimateWidth = (label: string) => label.length * 7.5 + 4;

  const raw = unique.map((value) => {
    const label = axisKind === "closed" ? String(value) : `${value}`;
    const xPx = mapXToPx(value, xMin, xMax, plotWidth);
    return { value, label, xPx, halfW: estimateWidth(label) / 2 };
  });

  const shown = new Array<boolean>(raw.length).fill(false);
  shown[0] = true;
  shown[raw.length - 1] = true;

  let lastRight = raw[0]!.xPx + raw[0]!.halfW;
  const endLeft = raw[raw.length - 1]!.xPx - raw[raw.length - 1]!.halfW;

  for (let i = 1; i < raw.length - 1; i++) {
    const cur = raw[i]!;
    const curLeft = cur.xPx - cur.halfW;
    const curRight = cur.xPx + cur.halfW;
    if (curLeft - lastRight >= minGapPx && endLeft - curRight >= minGapPx) {
      shown[i] = true;
      lastRight = curRight;
    }
  }

  return raw.map((item, i) => ({
    value: item.value,
    label: item.label,
    xPx: item.xPx,
    showLabel: shown[i]!,
  }));
}

function niceCeiling(rawMax: number): number {
  if (!(rawMax > 0) || !Number.isFinite(rawMax)) return 1;
  const exp = Math.floor(Math.log10(rawMax));
  const base = 10 ** exp;
  const frac = rawMax / base;
  const step =
    frac <= 1
      ? 1
      : frac <= 1.5
        ? 1.5
        : frac <= 2
          ? 2
          : frac <= 2.5
            ? 2.5
            : frac <= 3
              ? 3
              : frac <= 5
                ? 5
                : frac <= 7.5
                  ? 7.5
                  : 10;
  return step * base;
}

function formatYTick(val: number, unit: string, minDecimals = 0): string {
  if (val === 0) return "0";
  const baseDecimals =
    unit === "req/s"
      ? val < 1
        ? 2
        : 1
      : unit === "s"
        ? val < 10
          ? 1
          : 0
        : val >= 100
          ? 0
          : val >= 10
            ? 1
            : 2;
  const decimals = Math.min(6, Math.max(baseDecimals, minDecimals));
  return decimals === 0 ? Math.round(val).toString() : val.toFixed(decimals);
}

export function computeYAxisScale(
  values: readonly number[],
  sloThresholdValue: number | null,
  plotHeight: number,
  unit: string,
  tickCount = 4,
): YAxisScale {
  const finite = values.filter((v) => Number.isFinite(v) && v >= 0);
  let maxVal = finite.reduce((mx, v) => Math.max(mx, v), 0);
  if (sloThresholdValue !== null && Number.isFinite(sloThresholdValue) && sloThresholdValue > maxVal) {
    maxVal = sloThresholdValue;
  }
  const yMax = niceCeiling(maxVal > 0 ? maxVal * 1.1 : 1);
  const step = tickCount > 0 ? yMax / tickCount : yMax;
  const minDecimals = step > 0 && step < 1 ? Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)) : 0;
  const ticks: { value: number; yPx: number; label: string }[] = [];
  for (let i = 0; i <= tickCount; i++) {
    const value = (yMax * i) / tickCount;
    ticks.push({
      value,
      yPx: mapYToPx(value, 0, yMax, plotHeight),
      label: formatYTick(value, unit, minDecimals),
    });
  }
  const sloLineYPx =
    sloThresholdValue !== null && Number.isFinite(sloThresholdValue)
      ? mapYToPx(sloThresholdValue, 0, yMax, plotHeight)
      : null;

  return {
    min: 0,
    max: yMax,
    ticks,
    sloLineYPx,
    sloThresholdValue,
  };
}

/**
 * Build strictly unsmoothed polyline segments for one side and one panel (§5.3).
 * Breaks whenever:
 * - an axis slot in `allAxisSlots` is missing/null between two computed points, OR
 * - provenance (`evidence.kind | tier | configKey | workloadKey`) changes.
 */
export function buildPolylineSegments(
  points: readonly SweepCurvePoint[],
  side: Side,
  panel: SweepPanelKey,
  xDomain: readonly [number, number],
  yDomain: readonly [number, number],
  plotWidth: number,
  plotHeight: number,
  allAxisSlots?: readonly number[],
): readonly PolylineSegment[] {
  const sortedPoints = [...points].sort((a, b) => a.xValue - b.xValue);
  const byX = new Map<number, SweepCurvePoint>();
  for (const pt of sortedPoints) {
    byX.set(pt.xValue, pt);
  }

  const orderedSlots =
    allAxisSlots && allAxisSlots.length > 0
      ? [...new Set(allAxisSlots)].sort((a, b) => a - b)
      : sortedPoints.map((p) => p.xValue);

  const segments: PolylineSegment[] = [];
  let currentNodes: PlotDataNode[] = [];
  let currentProv: string | null = null;
  let currentTier: Tier = "full";
  let currentEvidenceKind: Evidence["kind"] = "sim";
  let currentPreviewLabel: string | null = null;

  const flush = () => {
    if (currentNodes.length === 0 || currentProv === null) return;
    const pathD = currentNodes
      .map((node, idx) => `${idx === 0 ? "M" : "L"}${node.xPx.toFixed(2)},${node.yPx.toFixed(2)}`)
      .join(" ");
    segments.push({
      side,
      provenanceKey: currentProv,
      tier: currentTier,
      evidenceKind: currentEvidenceKind,
      isPreview: currentTier === "preview",
      previewLabel: currentPreviewLabel,
      nodes: currentNodes,
      pathD,
    });
    currentNodes = [];
    currentProv = null;
    currentPreviewLabel = null;
  };

  for (const xSlot of orderedSlots) {
    const pt = byX.get(xSlot);
    if (!pt) {
      // Unknown / uncomputed load slot -> MUST break line (§5.3)
      flush();
      continue;
    }
    const yVal = extractPanelValue(pt.summary, panel, pt.point.evidence);
    if (yVal === null) {
      flush();
      continue;
    }
    const prov = pointProvenanceKey(pt.point);
    const previewLabel =
      pt.point.tier === "preview"
        ? pt.previewProgress
          ? `预览 ${pt.previewProgress.completed}/${pt.previewProgress.total}`
          : pt.point.n !== null
            ? `预览 ${pt.point.n}`
            : "预览"
        : null;

    if (currentProv !== null && currentProv !== prov) {
      flush();
    }
    currentProv = prov;
    currentTier = pt.point.tier;
    currentEvidenceKind = pt.point.evidence.kind;
    currentPreviewLabel = previewLabel;
    currentNodes.push({
      pointId: pt.point.id,
      side,
      xValue: pt.xValue,
      yValue: yVal,
      xPx: mapXToPx(pt.xValue, xDomain[0], xDomain[1], plotWidth),
      yPx: mapYToPx(yVal, yDomain[0], yDomain[1], plotHeight),
      tier: pt.point.tier,
      evidenceKind: pt.point.evidence.kind,
      provenanceKey: prov,
      previewLabel,
    });
  }
  flush();

  return segments;
}

/**
 * Detect confirmed Goodput inflection points & A/B throughput-vs-goodput divergence (§5.3 Rule 1).
 *
 * Inflection definition:
 * - First interior point `p[k]` in a contiguous same-provenance segment where
 *   `goodput[k] - goodput[k - 1] > 0` AND `goodput[k + 1] - goodput[k] <= 0`.
 * - Plateaus automatically select the left endpoint; never crosses a gap or provenance boundary.
 *
 * Divergence definition:
 * - Matched x-value where one side gains Output tok/s while losing Goodput req/s
 *   (e.g. S5 C=24: `吞吐与达标反向`, never mislabeled as max capacity point).
 */
export function detectGoodputFeaturePoints(
  seriesA: readonly SweepCurvePoint[],
  seriesB: readonly SweepCurvePoint[],
  allAxisSlots?: readonly number[],
): readonly GoodputFeatureAnnotation[] {
  const annotations: GoodputFeatureAnnotation[] = [];

  const scanSide = (pts: readonly SweepCurvePoint[], side: Side) => {
    const sorted = [...pts].sort((a, b) => a.xValue - b.xValue);
    const byX = new Map<number, SweepCurvePoint>();
    for (const p of sorted) byX.set(p.xValue, p);

    const slots =
      allAxisSlots && allAxisSlots.length > 0
        ? [...new Set(allAxisSlots)].sort((a, b) => a - b)
        : sorted.map((p) => p.xValue);

    let run: { pt: SweepCurvePoint; goodput: number; prov: string }[] = [];

    const checkRun = () => {
      if (run.length >= 3) {
        for (let k = 1; k < run.length - 1; k++) {
          const prev = run[k - 1]!;
          const cur = run[k]!;
          const next = run[k + 1]!;
          if (cur.goodput - prev.goodput > 1e-12 && next.goodput - cur.goodput <= 1e-12) {
            annotations.push({
              kind: "inflection",
              side,
              pointId: cur.pt.point.id,
              xValue: cur.pt.xValue,
              label: `Goodput 拐点 (${cur.pt.xLabel})`,
              detail: `${side} 侧在 ${cur.pt.xLabel} 达到 Goodput 拐点 ${cur.goodput.toFixed(3)} req/s，后续档位不再上升`,
            });
            break; // First interior inflection point in this contiguous segment
          }
        }
      }
      run = [];
    };

    for (const x of slots) {
      const pt = byX.get(x);
      if (!pt) {
        checkRun();
        continue;
      }
      // Preview points and under-sampled closed-loop slots (N < C) MUST NOT emit confirmed capacity conclusions (P1-02)
      const isUnderSampled = pt.point.axis.kind === "closed" && pt.point.n !== null && pt.point.n < pt.xValue;
      if (pt.point.tier !== "full" || isUnderSampled) {
        checkRun();
        continue;
      }
      const gp = extractPanelValue(pt.summary, "goodputReqPerSec", pt.point.evidence);
      if (gp === null) {
        checkRun();
        continue;
      }
      const prov = pointProvenanceKey(pt.point);
      if (run.length > 0 && run[0]!.prov !== prov) {
        checkRun();
      }
      run.push({ pt, goodput: gp, prov });
    }
    checkRun();
  };

  scanSide(seriesA, "A");
  scanSide(seriesB, "B");

  // Detect A/B throughput-vs-goodput divergence at matched x-values (strictly full-tier, matched cohort, N >= C)
  const aByX = new Map<number, SweepCurvePoint>();
  for (const p of seriesA) aByX.set(p.xValue, p);

  for (const pB of seriesB) {
    const pA = aByX.get(pB.xValue);
    if (!pA) continue;
    if (pA.point.tier !== "full" || pB.point.tier !== "full") continue;
    if (pA.point.axis.kind !== pB.point.axis.kind) continue;
    if (
      pA.point.axis.kind === "closed" &&
      ((pA.point.n !== null && pA.point.n < pA.xValue) || (pB.point.n !== null && pB.point.n < pB.xValue))
    ) {
      continue;
    }
    const cohortA = normalizeSeriesCohortKey(pA.point);
    const cohortB = normalizeSeriesCohortKey(pB.point);
    if (cohortA !== cohortB) continue;
    if (pA.point.n !== null && pB.point.n !== null && pA.point.n !== pB.point.n) continue;

    const outA = extractPanelValue(pA.summary, "outputTokPerSec", pA.point.evidence);
    const outB = extractPanelValue(pB.summary, "outputTokPerSec", pB.point.evidence);
    const gpA = extractPanelValue(pA.summary, "goodputReqPerSec", pA.point.evidence);
    const gpB = extractPanelValue(pB.summary, "goodputReqPerSec", pB.point.evidence);
    if (outA === null || outB === null || gpA === null || gpB === null) continue;

    const outDelta = outB - outA;
    const gpDelta = gpB - gpA;
    if ((outDelta > 1e-9 && gpDelta < -1e-9) || (outDelta < -1e-9 && gpDelta > 1e-9)) {
      const outFmt =
        outA > 0
          ? `${outDelta >= 0 ? "+" : "−"}${Math.abs((outDelta / outA) * 100).toFixed(1)}%`
          : `${outDelta >= 0 ? "+" : "−"}${Math.abs(outDelta).toFixed(1)} tok/s`;
      const gpFmt =
        gpA > 0
          ? `${gpDelta >= 0 ? "+" : "−"}${Math.abs((gpDelta / gpA) * 100).toFixed(1)}%`
          : `${gpDelta >= 0 ? "+" : "−"}${Math.abs(gpDelta).toFixed(3)} req/s`;
      annotations.push({
        kind: "divergence",
        side: "AB",
        pointId: pB.point.id,
        xValue: pB.xValue,
        label: "吞吐与达标反向",
        detail: `${pB.xLabel}：输出吞吐 ${outFmt}，但 Goodput ${gpFmt}`,
      });
    }
  }

  return annotations;
}
