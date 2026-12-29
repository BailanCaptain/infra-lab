import type { SweepPointSummary } from "@/sim/pareto/a3/workbenchV25Contracts";

export type ParetoThroughputUnit = "chip" | "die" | "cluster";

export type ParetoSloTransition =
  | "entered-feasible"
  | "exited-feasible"
  | "both-feasible"
  | "both-infeasible"
  | "no-gate";

export type ParetoVectorVerdict =
  | "dominates"
  | "regresses"
  | "interactivity-gain"
  | "throughput-gain"
  | "neutral";

export interface ParetoHardwareScale {
  readonly chips: number;
  readonly dies: number;
}

export interface ParetoRawPointInput {
  readonly side: "A" | "B";
  readonly slotValue: number;
  readonly slotLabel: string;
  readonly summary: Pick<
    SweepPointSummary,
    "outputTokPerSec" | "tpotP95Ms" | "ttftP95Ms" | "goodputReqPerSec"
  >;
  readonly hardware: ParetoHardwareScale;
  readonly selected?: boolean | undefined;
  /** Optional explicit bootability gate (`canBoot === false` marks point infeasible). */
  readonly canBoot?: boolean | undefined;
  /** Optional explicit multi-metric SLO gate (`sloMet === false` marks point infeasible). */
  readonly sloMet?: boolean | undefined;
}

export interface ParetoDataPoint {
  readonly id: string;
  readonly side: "A" | "B";
  readonly slotValue: number;
  readonly slotLabel: string;
  readonly tpotP95Ms: number;
  readonly ttftP95Ms: number | null;
  readonly goodputReqPerSec: number | null;
  /** X = 1000 / TPOT_P95 (tok/s/user). Higher is faster interactivity. */
  readonly interactivityTokPerSecUser: number;
  readonly clusterOutputTokPerSec: number;
  /** Y = throughput scaled by active unit (tok/s/Chip | tok/s/Die | tok/s/Cluster). */
  readonly throughput: number;
  readonly unit: ParetoThroughputUnit;
  readonly feasible: boolean;
  readonly onSideFrontier: boolean;
  readonly onCombinedFrontier: boolean;
  readonly selected: boolean;
}

export interface ParetoAbDisplacement {
  readonly from: ParetoDataPoint;
  readonly to: ParetoDataPoint;
  readonly deltaInteractivity: number;
  readonly deltaInteractivityPct: number | null;
  readonly deltaThroughput: number;
  readonly deltaThroughputPct: number | null;
  readonly deltaTpotMs: number;
  readonly sloTransition: ParetoSloTransition;
  readonly verdict: ParetoVectorVerdict;
  readonly verdictLabel: string;
  readonly sloLabel: string;
}

export interface ParetoUnitSpec {
  readonly unit: ParetoThroughputUnit;
  readonly shortLabel: string;
  readonly axisLabel: string;
  readonly badgeSuffix: string;
}

export const PARETO_UNIT_SPECS: Readonly<Record<ParetoThroughputUnit, ParetoUnitSpec>> = Object.freeze({
  chip: Object.freeze({
    unit: "chip",
    shortLabel: "tok/s/Chip",
    axisLabel: "单物理芯片吞吐 (tok/s/Chip)",
    badgeSuffix: "tok/s/Chip",
  }),
  die: Object.freeze({
    unit: "die",
    shortLabel: "tok/s/Die",
    axisLabel: "单逻辑 Die 吞吐 (tok/s/Die)",
    badgeSuffix: "tok/s/Die",
  }),
  cluster: Object.freeze({
    unit: "cluster",
    shortLabel: "tok/s/Cluster",
    axisLabel: "整集群吞吐 (tok/s/Cluster)",
    badgeSuffix: "tok/s/Cluster",
  }),
});

export const PARETO_UNIT_ORDER: readonly ParetoThroughputUnit[] = Object.freeze(["chip", "die", "cluster"]);

/** Convert TPOT P95 (ms/tok) to interactivity (tok/s/user) = 1000 / TPOT_P95. */
export function interactivityFromTpotMs(tpotMs: number | null | undefined): number | null {
  if (typeof tpotMs !== "number" || !Number.isFinite(tpotMs) || tpotMs <= 0) return null;
  return 1000 / tpotMs;
}

export function scaleThroughputByUnit(
  clusterTokPerSec: number,
  unit: ParetoThroughputUnit,
  hardware: ParetoHardwareScale,
): number {
  if (!Number.isFinite(clusterTokPerSec) || clusterTokPerSec < 0) return 0;
  if (unit === "cluster") return clusterTokPerSec;
  if (unit === "chip") return clusterTokPerSec / Math.max(1, hardware.chips);
  return clusterTokPerSec / Math.max(1, hardware.dies);
}

/**
 * Compute exact discrete upper-right Pareto frontier indices over feasible points.
 * A point p is strictly dominated iff another feasible point q satisfies:
 *   q.x >= p.x && q.y >= p.y && (q.x > p.x || q.y > p.y)
 * Returned indices are sorted by ascending X (monotonically non-increasing Y).
 */
export function computeDiscreteParetoIndices(
  points: readonly { readonly x: number; readonly y: number; readonly feasible: boolean }[],
): number[] {
  const feasibleIndices: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    if (p.feasible && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      feasibleIndices.push(i);
    }
  }
  if (feasibleIndices.length === 0) return [];
  // Sort by X descending, then Y descending so the first seen at any X has highest Y.
  feasibleIndices.sort((ia, ib) => {
    const a = points[ia]!;
    const b = points[ib]!;
    return b.x - a.x || b.y - a.y || ia - ib;
  });
  const frontier: number[] = [];
  let maxY = -Infinity;
  let lastAcceptedX = Infinity;
  const eps = 1e-9;
  for (const idx of feasibleIndices) {
    const p = points[idx]!;
    if (p.y > maxY + eps) {
      frontier.push(idx);
      maxY = p.y;
      lastAcceptedX = p.x;
    } else if (Math.abs(p.y - maxY) <= eps && Math.abs(p.x - lastAcceptedX) <= eps) {
      // Exact coordinate tie is nondominated by its peer and must remain on the frontier.
      frontier.push(idx);
    }
  }
  // Return ordered left-to-right (ascending X, descending Y) for clean polyline rendering.
  frontier.sort((ia, ib) => points[ia]!.x - points[ib]!.x || points[ib]!.y - points[ia]!.y || ia - ib);
  return frontier;
}

export function classifyAbDisplacement(
  from: ParetoDataPoint,
  to: ParetoDataPoint,
  sloTpotMs: number | null,
): ParetoAbDisplacement {
  const deltaInteractivity = to.interactivityTokPerSecUser - from.interactivityTokPerSecUser;
  const deltaInteractivityPct =
    from.interactivityTokPerSecUser > 0 ? (deltaInteractivity / from.interactivityTokPerSecUser) * 100 : null;
  const deltaThroughput = to.throughput - from.throughput;
  const deltaThroughputPct = from.throughput > 0 ? (deltaThroughput / from.throughput) * 100 : null;
  const deltaTpotMs = to.tpotP95Ms - from.tpotP95Ms;

  let sloTransition: ParetoSloTransition;
  let sloLabel: string;
  if (sloTpotMs == null || !Number.isFinite(sloTpotMs)) {
    sloTransition = "no-gate";
    sloLabel = "未设 TPOT 门槛";
  } else if (sloTpotMs <= 0) {
    sloTransition = "both-infeasible";
    sloLabel = "TPOT SLO ≤ 0 ms（不可达）";
  } else if (!from.feasible && to.feasible) {
    sloTransition = "entered-feasible";
    sloLabel = "跨入 SLO 达标区";
  } else if (from.feasible && !to.feasible) {
    sloTransition = "exited-feasible";
    sloLabel = "跌出 SLO 达标区";
  } else if (from.feasible && to.feasible) {
    sloTransition = "both-feasible";
    sloLabel = "双方案均满足 SLO";
  } else {
    sloTransition = "both-infeasible";
    sloLabel = "双方案均超出 SLO";
  }

  // Use strict mathematical dominance so tiny regressions (especially across an SLO gate) never claim dominance.
  const strictEps = 1e-9;
  const xUp = deltaInteractivity > strictEps;
  const xDown = deltaInteractivity < -strictEps;
  const yUp = deltaThroughput > strictEps;
  const yDown = deltaThroughput < -strictEps;

  let verdict: ParetoVectorVerdict;
  let verdictLabel: string;
  if ((xUp && !yDown) || (yUp && !xDown)) {
    verdict = "dominates";
    verdictLabel =
      xUp && yUp ? "帕累托占优（双指标提升）" : xUp ? "交互提速且吞吐不降" : "吞吐提升且交互不降";
  } else if ((xDown && !yUp) || (yDown && !xUp)) {
    verdict = "regresses";
    verdictLabel = xDown && yDown ? "双指标同步退化" : xDown ? "交互变慢且吞吐未增" : "吞吐下滑且交互未增";
  } else if (xUp && yDown) {
    verdict = "interactivity-gain";
    verdictLabel = "以吞吐换取交互速度";
  } else if (yUp && xDown) {
    verdict = "throughput-gain";
    verdictLabel = "以交互速度换取吞吐";
  } else {
    verdict = "neutral";
    verdictLabel = "性能基本持平";
  }

  return Object.freeze({
    from,
    to,
    deltaInteractivity,
    deltaInteractivityPct,
    deltaThroughput,
    deltaThroughputPct,
    deltaTpotMs,
    sloTransition,
    verdict,
    verdictLabel,
    sloLabel,
  });
}

export interface ParetoDataset {
  readonly unit: ParetoThroughputUnit;
  readonly unitSpec: ParetoUnitSpec;
  readonly sloTpotMs: number | null;
  readonly sloGateInteractivity: number | null;
  readonly points: readonly ParetoDataPoint[];
  readonly pointsA: readonly ParetoDataPoint[];
  readonly pointsB: readonly ParetoDataPoint[];
  readonly frontierA: readonly ParetoDataPoint[];
  readonly frontierB: readonly ParetoDataPoint[];
  readonly combinedFrontier: readonly ParetoDataPoint[];
  /** Recommended Pareto knee strictly within `canBoot && sloMet` feasible frontier points. */
  readonly kneePoint: ParetoDataPoint | null;
  readonly feasibleCountA: number;
  readonly feasibleCountB: number;
  readonly displacement: ParetoAbDisplacement | null;
}

/**
 * Select the knee point along a sorted feasible Pareto frontier (strictly `canBoot && sloMet`).
 * Maximizes the geometric balance of normalized interactivity and throughput on the frontier.
 */
export function selectParetoKneePoint(frontier: readonly ParetoDataPoint[]): ParetoDataPoint | null {
  const feasible = frontier.filter((p) => p.feasible);
  if (feasible.length === 0) return null;
  if (feasible.length === 1) return feasible[0]!;
  const maxX = Math.max(...feasible.map((p) => p.interactivityTokPerSecUser), 1e-9);
  const maxY = Math.max(...feasible.map((p) => p.throughput), 1e-9);
  let best = feasible[0]!;
  let bestScore = -1;
  for (const p of feasible) {
    const score = (p.interactivityTokPerSecUser / maxX) * (p.throughput / maxY);
    if (score > bestScore + 1e-9) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}

/**
 * Build a complete SLO-constrained discrete Pareto dataset across one or two variants (A & B).
 * X = 1000 / TPOT_P95 (tok/s/user), Y = scaled throughput (Chip | Die | Cluster).
 */
export function buildParetoDataset(params: {
  readonly inputs: readonly ParetoRawPointInput[];
  readonly unit: ParetoThroughputUnit;
  readonly sloTpotMs: number | null;
}): ParetoDataset {
  const { inputs, unit, sloTpotMs } = params;
  const zeroGateUnsatisfiable = sloTpotMs !== null && Number.isFinite(sloTpotMs) && sloTpotMs <= 0;
  const sloGateInteractivity = zeroGateUnsatisfiable ? null : interactivityFromTpotMs(sloTpotMs);

  const raw: {
    readonly input: ParetoRawPointInput;
    readonly interactivity: number;
    readonly throughput: number;
    readonly feasible: boolean;
  }[] = [];

  for (const input of inputs) {
    const x = interactivityFromTpotMs(input.summary.tpotP95Ms);
    const rawY = input.summary.outputTokPerSec;
    if (x === null || typeof rawY !== "number" || !Number.isFinite(rawY) || rawY < 0) continue;
    const y = scaleThroughputByUnit(rawY, unit, input.hardware);
    const bootAndSloAllowed = input.canBoot !== false && input.sloMet !== false;
    const feasible =
      !bootAndSloAllowed || zeroGateUnsatisfiable
        ? false
        : sloGateInteractivity === null
          ? true
          : x >= sloGateInteractivity - 1e-9;
    raw.push({ input, interactivity: x, throughput: y, feasible });
  }

  const combinedSet = new Set(
    computeDiscreteParetoIndices(
      raw.map((r) => ({ x: r.interactivity, y: r.throughput, feasible: r.feasible })),
    ),
  );
  const idxA = raw.map((r, i) => ({ r, i })).filter((e) => e.r.input.side === "A");
  const idxB = raw.map((r, i) => ({ r, i })).filter((e) => e.r.input.side === "B");

  const sideFrontierSet = new Set<number>();
  for (const group of [idxA, idxB]) {
    const localIndices = computeDiscreteParetoIndices(
      group.map((e) => ({ x: e.r.interactivity, y: e.r.throughput, feasible: e.r.feasible })),
    );
    for (const localIdx of localIndices) {
      sideFrontierSet.add(group[localIdx]!.i);
    }
  }

  const points: ParetoDataPoint[] = raw.map((r, i) =>
    Object.freeze({
      id: `${r.input.side}-${r.input.slotValue}`,
      side: r.input.side,
      slotValue: r.input.slotValue,
      slotLabel: r.input.slotLabel,
      tpotP95Ms: r.input.summary.tpotP95Ms!,
      ttftP95Ms: r.input.summary.ttftP95Ms,
      goodputReqPerSec: r.input.summary.goodputReqPerSec,
      interactivityTokPerSecUser: r.interactivity,
      clusterOutputTokPerSec: r.input.summary.outputTokPerSec!,
      throughput: r.throughput,
      unit,
      feasible: r.feasible,
      onSideFrontier: sideFrontierSet.has(i),
      onCombinedFrontier: combinedSet.has(i),
      selected: Boolean(r.input.selected),
    }),
  );

  const sortAscX = (list: ParetoDataPoint[]) =>
    list.sort(
      (a, b) => a.interactivityTokPerSecUser - b.interactivityTokPerSecUser || b.throughput - a.throughput,
    );

  const pointsA = points.filter((p) => p.side === "A");
  const pointsB = points.filter((p) => p.side === "B");
  const frontierA = sortAscX(pointsA.filter((p) => p.onSideFrontier));
  const frontierB = sortAscX(pointsB.filter((p) => p.onSideFrontier));
  const combinedFrontier = sortAscX(points.filter((p) => p.onCombinedFrontier));

  const selectedA = pointsA.find((p) => p.selected);
  const selectedB = pointsB.find((p) => p.selected);
  const displacement =
    selectedA && selectedB ? classifyAbDisplacement(selectedA, selectedB, sloTpotMs) : null;

  return Object.freeze({
    unit,
    unitSpec: PARETO_UNIT_SPECS[unit],
    sloTpotMs: zeroGateUnsatisfiable ? sloTpotMs : sloGateInteractivity === null ? null : sloTpotMs,
    sloGateInteractivity,
    points: Object.freeze(points),
    pointsA: Object.freeze(pointsA),
    pointsB: Object.freeze(pointsB),
    frontierA: Object.freeze(frontierA),
    frontierB: Object.freeze(frontierB),
    combinedFrontier: Object.freeze(combinedFrontier),
    kneePoint: selectParetoKneePoint(combinedFrontier),
    feasibleCountA: pointsA.filter((p) => p.feasible).length,
    feasibleCountB: pointsB.filter((p) => p.feasible).length,
    displacement,
  });
}

export interface ParetoTick {
  readonly value: number;
  readonly pos: number;
  readonly label: string;
}

export interface PositionedParetoPoint {
  readonly point: ParetoDataPoint;
  readonly x: number;
  readonly y: number;
}

export interface ParetoVectorGeometry {
  readonly displacement: ParetoAbDisplacement;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly lengthPx: number;
  readonly shaftPath: string;
  readonly headPath: string;
  readonly labelX: number;
  readonly labelY: number;
}

export interface ParetoSvgLayout {
  readonly width: number;
  readonly height: number;
  readonly plot: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly xDomain: readonly [number, number];
  readonly yDomain: readonly [number, number];
  readonly xTicks: readonly ParetoTick[];
  readonly yTicks: readonly ParetoTick[];
  readonly sloGateX: number | null;
  readonly infeasibleRect: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null;
  readonly points: readonly PositionedParetoPoint[];
  readonly frontierPathA: string;
  readonly frontierPathB: string;
  readonly combinedFrontierPath: string;
  readonly vector: ParetoVectorGeometry | null;
}

function niceStep(range: number, targetTicks: number): number {
  const raw = Math.max(1e-9, range) / Math.max(1, targetTicks);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 1.5, 2, 2.5, 4, 5, 8, 10].find((m) => m * pow >= raw) ?? 10) * pow;
  return step;
}

function fmtAxisNum(v: number): string {
  if (Math.abs(v) >= 1000) return `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k`;
  if (Math.abs(v) >= 100 || Number.isInteger(v)) return String(Math.round(v));
  return Number(v.toFixed(1)).toString();
}

function polylinePath(coords: readonly { readonly x: number; readonly y: number }[]): string {
  if (coords.length === 0) return "";
  const deduped: { readonly x: number; readonly y: number }[] = [];
  for (const c of coords) {
    const prev = deduped[deduped.length - 1];
    if (prev && Math.abs(prev.x - c.x) < 0.05 && Math.abs(prev.y - c.y) < 0.05) continue;
    deduped.push(c);
  }
  return deduped.map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(" ");
}

/**
 * Pure SVG coordinate projection for the SLO-Constrained Discrete Pareto Frontier.
 * Reusable directly by live AnalysisCharts and P1-6 Monograph Vector Export.
 */
export function buildParetoSvgLayout(
  dataset: ParetoDataset,
  viewport: {
    readonly width: number;
    readonly height: number;
    readonly padding?:
      | {
          readonly top?: number | undefined;
          readonly right?: number | undefined;
          readonly bottom?: number | undefined;
          readonly left?: number | undefined;
        }
      | undefined;
  },
): ParetoSvgLayout {
  const width = Math.max(240, viewport.width);
  const height = Math.max(160, viewport.height);
  const padTop = viewport.padding?.top ?? 24;
  const padRight = viewport.padding?.right ?? 18;
  const padBottom = viewport.padding?.bottom ?? 38;
  const padLeft = viewport.padding?.left ?? 54;
  const plotW = Math.max(80, width - padLeft - padRight);
  const plotH = Math.max(60, height - padTop - padBottom);

  const xs = dataset.points.map((p) => p.interactivityTokPerSecUser);
  if (dataset.sloGateInteractivity !== null) xs.push(dataset.sloGateInteractivity);
  const ys = dataset.points.map((p) => p.throughput);

  const rawXMin = xs.length ? Math.min(...xs) : 5;
  const rawXMax = xs.length ? Math.max(...xs) : 50;
  const xSpan = Math.max(4, rawXMax - rawXMin);
  const xLo = Math.max(0, rawXMin - xSpan * 0.14);
  const xHi = rawXMax + xSpan * 0.14;
  const xStep = niceStep(xHi - xLo, Math.max(3, Math.min(6, Math.floor(plotW / 72))));
  const xMin = Math.floor(xLo / xStep) * xStep;
  const xMax = Math.max(xMin + xStep, Math.ceil(xHi / xStep) * xStep);

  const rawYMax = ys.length ? Math.max(...ys) : 100;
  const yStep = niceStep(Math.max(1, rawYMax * 1.12), Math.max(3, Math.min(5, Math.floor(plotH / 38))));
  const yMin = 0;
  const yMax = Math.max(yStep, Math.ceil((rawYMax * 1.12) / yStep) * yStep);

  const mapX = (v: number) => padLeft + ((v - xMin) / Math.max(1e-9, xMax - xMin)) * plotW;
  const mapY = (v: number) => padTop + plotH * (1 - (v - yMin) / Math.max(1e-9, yMax - yMin));

  const xTicks: ParetoTick[] = [];
  for (let v = xMin; v <= xMax + xStep * 0.001; v += xStep) {
    const pos = mapX(v);
    if (pos >= padLeft - 1 && pos <= padLeft + plotW + 1) {
      xTicks.push(Object.freeze({ value: Number(v.toFixed(6)), pos, label: fmtAxisNum(v) }));
    }
  }
  const yTicks: ParetoTick[] = [];
  for (let v = yMin; v <= yMax + yStep * 0.001; v += yStep) {
    const pos = mapY(v);
    if (pos >= padTop - 1 && pos <= padTop + plotH + 1) {
      yTicks.push(Object.freeze({ value: Number(v.toFixed(6)), pos, label: fmtAxisNum(v) }));
    }
  }

  const sloGateX =
    dataset.sloGateInteractivity !== null
      ? Math.max(padLeft, Math.min(padLeft + plotW, mapX(dataset.sloGateInteractivity)))
      : null;
  const infeasibleRect =
    sloGateX !== null && sloGateX > padLeft + 0.5
      ? Object.freeze({ x: padLeft, y: padTop, width: sloGateX - padLeft, height: plotH })
      : null;

  const positioned = dataset.points.map((point) =>
    Object.freeze({
      point,
      x: mapX(point.interactivityTokPerSecUser),
      y: mapY(point.throughput),
    }),
  );
  const byId = new Map(positioned.map((p) => [p.point.id, p]));

  const frontierCoords = (list: readonly ParetoDataPoint[]) =>
    list.map((p) => byId.get(p.id)!).filter(Boolean);

  let vector: ParetoVectorGeometry | null = null;
  if (dataset.displacement) {
    const aPos = byId.get(dataset.displacement.from.id);
    const bPos = byId.get(dataset.displacement.to.id);
    if (aPos && bPos) {
      const dx = bPos.x - aPos.x;
      const dy = bPos.y - aPos.y;
      const lengthPx = Math.hypot(dx, dy);
      const ux = lengthPx > 0.5 ? dx / lengthPx : 1;
      const uy = lengthPx > 0.5 ? dy / lengthPx : 0;
      const startTrim = Math.min(7, lengthPx * 0.25);
      const endTrim = Math.min(8, lengthPx * 0.3);
      const sx = aPos.x + ux * startTrim;
      const sy = aPos.y + uy * startTrim;
      const ex = bPos.x - ux * endTrim;
      const ey = bPos.y - uy * endTrim;
      const headLen = Math.min(9, Math.max(5.5, lengthPx * 0.35));
      const headHalfW = headLen * 0.48;
      const px = -uy;
      const py = ux;
      const bx = ex - ux * headLen;
      const by = ey - uy * headLen;
      const headPath =
        lengthPx >= 6
          ? `M${ex.toFixed(1)} ${ey.toFixed(1)} L${(bx + px * headHalfW).toFixed(1)} ${(by + py * headHalfW).toFixed(1)} L${(bx - px * headHalfW).toFixed(1)} ${(by - py * headHalfW).toFixed(1)} Z`
          : "";
      const shaftPath =
        lengthPx >= 4 ? `M${sx.toFixed(1)} ${sy.toFixed(1)} L${ex.toFixed(1)} ${ey.toFixed(1)}` : "";
      vector = Object.freeze({
        displacement: dataset.displacement,
        x1: aPos.x,
        y1: aPos.y,
        x2: bPos.x,
        y2: bPos.y,
        lengthPx,
        shaftPath,
        headPath,
        labelX: (aPos.x + bPos.x) / 2,
        labelY: Math.max(padTop + 14, Math.min(aPos.y, bPos.y) - 12),
      });
    }
  }

  return Object.freeze({
    width,
    height,
    plot: Object.freeze({ x: padLeft, y: padTop, width: plotW, height: plotH }),
    xDomain: Object.freeze([xMin, xMax] as const),
    yDomain: Object.freeze([yMin, yMax] as const),
    xTicks: Object.freeze(xTicks),
    yTicks: Object.freeze(yTicks),
    sloGateX,
    infeasibleRect,
    points: Object.freeze(positioned),
    frontierPathA: polylinePath(frontierCoords(dataset.frontierA)),
    frontierPathB: polylinePath(frontierCoords(dataset.frontierB)),
    combinedFrontierPath: polylinePath(frontierCoords(dataset.combinedFrontier)),
    vector,
  });
}
