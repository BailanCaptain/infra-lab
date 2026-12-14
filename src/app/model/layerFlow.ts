import type { LayerGraph } from "../../sim/modelspec/graph";

export type Position = readonly [x: number, z: number];
export interface LayerTrace {
  from: number;
  to: number;
  points: Position[];
  distance: number;
}

export const WRITE_PHASE_START = 0.8;

function normalizeFraction(fraction: number) {
  return Math.min(1, Math.max(0, Math.round(fraction * 1e9) / 1e9));
}

export function isWriteFraction(time: number | undefined): boolean {
  return time !== undefined && normalizeFraction(time) >= WRITE_PHASE_START;
}

/**
 * Shared 3D wire dependency state (Frozen §3.1):
 * - Incoming to active op: "in"
 * - Outgoing from active op when static OR write phase (>= 0.8): "out"
 * - Earlier completed edges during Walkthrough: "done"
 * - Future unexecuted edges: "next"
 */
export function wireEdgeState(
  from: number,
  to: number,
  active: number,
  time: number | undefined,
): "in" | "out" | "done" | "next" {
  const writing = isWriteFraction(time);
  return to === active
    ? "in"
    : from === active && (time === undefined || writing)
      ? "out"
      : time !== undefined && to < active
        ? "done"
        : "next";
}

function distance(a: Position, b: Position) {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/** The same polyline supplies the visible path, packet position and both endpoints. */
export function tracePosition(trace: LayerTrace, fraction: number): Position {
  const { points } = trace;
  if (fraction <= 0) return points[0]!;
  if (fraction >= 1) return points[points.length - 1]!;
  let ahead = trace.distance * fraction;
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1]!,
      end = points[i]!;
    const length = distance(start, end);
    if (length > ahead)
      return [
        start[0] + ((end[0] - start[0]) * ahead) / length,
        start[1] + ((end[1] - start[1]) * ahead) / length,
      ];
    ahead -= length;
  }
  return points[points.length - 1]!;
}

/** The left bank processes attention downwards. The feed-forward
 * branch returns upwards on the right, so the residual crosses once.
 * All connections use the intervening space. Names stay outside it. */
export function layerFlow(graph: LayerGraph) {
  const { ops } = graph;
  const rawSplit = ops.findIndex((op) => op.id.endsWith(".post_attention_layernorm"));
  const split = rawSplit > 0 ? rawSplit : Math.ceil(ops.length / 2);
  const count = Math.max(split, ops.length - split);
  const width = 2.55;
  const half = Math.max(1, count - 1) * 1.18;
  const centers = ops.map((_, i): Position => {
    const first = i < split;
    const denom = first ? Math.max(1, split - 1) : Math.max(1, ops.length - split - 1);
    const t = first ? i / denom : (ops.length - i - 1) / denom;
    return [first ? -3.7 : 3.7, half * (2 * t - 1)];
  });
  const index = new Map(ops.map((op, i) => [op.id, i]));
  const edges = ops.flatMap((op, to) => op.inputs.map((id) => ({ from: index.get(id)!, to })));
  const lanes = new Map<number, typeof edges>();
  // Only disjoint bypasses can share a vertical corridor. Nested paths
  // put the long-distance residual outside the short local connection.
  const bypass = edges
    .filter(({ from, to }) => to - from > 1 && centers[from]![0] === centers[to]![0])
    .sort((a, b) => a.to - a.from - (b.to - b.from));
  for (const edge of bypass) {
    let key = 1;
    while (lanes.get(key)?.some((e) => e.from <= edge.to && edge.from <= e.to)) key++;
    if (!lanes.has(key)) lanes.set(key, []);
    lanes.get(key)!.push(edge);
  }
  // Horizontal connections that meet a glyph need distinct ports, including
  // the two paths out of the attention residual. Order by the other end.
  const ports = centers.map(([x], i) =>
    edges
      .filter((e) => {
        if (e.from !== i && e.to !== i) return false;
        return e.to - e.from > 1 || centers[e.from === i ? e.to : e.from]![0] !== x;
      })
      .sort((a, b) => {
        const other = (e: typeof a) => (e.from === i ? e.to : e.from);
        return centers[other(a)]![1] - centers[other(b)]![1] || other(a) - other(b);
      }),
  );
  function port(i: number, edge: (typeof edges)[number]) {
    const connected = ports[i]!;
    const idx = connected.indexOf(edge);
    return centers[i]![1] + (idx < 0 ? 0 : (idx - (connected.length - 1) / 2) * 0.42);
  }
  const traces = edges.map((edge) => {
    const { from, to } = edge;
    const [x, z] = centers[from]!;
    const [u, v] = centers[to]!;
    const start = port(from, edge),
      end = port(to, edge);
    const points: Position[] = [centers[from]!];
    if (z !== start) points.push([x, start]);
    if (x !== u) {
      if (z !== v) points.push([0, start], [0, end]);
      else if (start !== end) points.push([0.18, start], [0.18, end]);
    } else if (to - from > 1) {
      const lane = [...lanes].find(([, list]) => list.includes(edge))![0];
      const mid = Math.sign(x) * (2.28 - 0.36 * lane);
      points.push([mid, start], [mid, end]);
    }
    if (v !== end) points.push([u, end]);
    points.push(centers[to]!);
    return {
      from,
      to,
      points,
      distance: points.reduce((n, p, i) => n + (i ? distance(points[i - 1]!, p) : 0), 0),
    };
  });
  return { split, half, width, centers, traces };
}

export function stageAt(position: number, count: number) {
  const index = Math.min(count - 1, Math.floor(Math.max(0, position)));
  const fraction = normalizeFraction(position - index);
  const phase: "read" | "process" | "write" = fraction < 0.5 ? "read" : fraction < 0.8 ? "process" : "write";
  return { index, fraction, phase, ended: position >= count };
}

/** Normalized motion at the same playhead as the phase label. A packet
 * lands at .45 and stays put until calculation starts at .50. */
export function motionAt(fraction: number) {
  const smooth = (start: number, end: number) => {
    const t = Math.max(0, Math.min(1, (fraction - start) / (end - start)));
    return t * t * (3 - 2 * t);
  };
  return { read: smooth(0.05, 0.45), process: smooth(0.5, 0.8), write: smooth(0.8, 0.96) };
}

export type Point2D = readonly [x: number, y: number];

export interface SampledPath2D {
  readonly d: string;
  readonly samples: Point2D[];
  readonly cumLengths: number[];
  readonly totalLength: number;
}

/**
 * Shared rounded polyline + cumulative arc-length sampler (V2 §7.7):
 * SVG wire paths, direction chevrons, and moving 3D packets evaluate the exact same geometry.
 */
export function sampleRoundedPolyline(
  rawPoints: readonly Point2D[],
  radius = 8,
  cornerSteps = 8,
): SampledPath2D {
  const dedup: Point2D[] = [];
  for (const pt of rawPoints) {
    const prev = dedup.at(-1);
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.25) dedup.push(pt);
  }
  const clean: Point2D[] = [];
  for (const pt of dedup) {
    while (clean.length >= 2) {
      const a = clean.at(-2)!,
        b = clean.at(-1)!;
      const dx1 = b[0] - a[0],
        dy1 = b[1] - a[1];
      const dx2 = pt[0] - b[0],
        dy2 = pt[1] - b[1];
      const cross = Math.abs(dx1 * dy2 - dy1 * dx2);
      const dot = dx1 * dx2 + dy1 * dy2;
      if (cross <= 0.05 * (Math.hypot(dx1, dy1) + Math.hypot(dx2, dy2)) && dot >= 0) clean.pop();
      else break;
    }
    clean.push(pt);
  }
  if (clean.length < 2) {
    const first = clean[0] ?? rawPoints[0];
    return {
      d: first ? `M${first[0]},${first[1]}` : "",
      samples: first ? [first] : [],
      cumLengths: [0],
      totalLength: 0,
    };
  }

  const start = clean[0]!;
  let d = `M${start[0].toFixed(2)},${start[1].toFixed(2)}`;
  const samples: Point2D[] = [start];

  for (let i = 1; i < clean.length - 1; i++) {
    const a = clean[i - 1]!,
      b = clean[i]!,
      c = clean[i + 1]!;
    const before = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const after = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const rc = Math.min(radius, before * 0.48, after * 0.48);
    if (rc < 0.5) {
      d += ` L${b[0].toFixed(2)},${b[1].toFixed(2)}`;
      samples.push(b);
      continue;
    }
    const p0x = b[0] + ((a[0] - b[0]) * rc) / before;
    const p0y = b[1] + ((a[1] - b[1]) * rc) / before;
    const p1x = b[0] + ((c[0] - b[0]) * rc) / after;
    const p1y = b[1] + ((c[1] - b[1]) * rc) / after;
    d += ` L${p0x.toFixed(2)},${p0y.toFixed(2)} Q${b[0].toFixed(2)},${b[1].toFixed(2)} ${p1x.toFixed(2)},${p1y.toFixed(2)}`;
    const steps = Math.max(2, cornerSteps);
    for (let k = 0; k <= steps; k++) {
      const t = k / steps,
        u = 1 - t;
      samples.push([
        u * u * p0x + 2 * u * t * b[0] + t * t * p1x,
        u * u * p0y + 2 * u * t * b[1] + t * t * p1y,
      ]);
    }
  }
  const end = clean.at(-1)!;
  d += ` L${end[0].toFixed(2)},${end[1].toFixed(2)}`;
  samples.push(end);

  const cumLengths = [0];
  let totalLength = 0;
  for (let i = 1; i < samples.length; i++) {
    totalLength += Math.hypot(samples[i]![0] - samples[i - 1]![0], samples[i]![1] - samples[i - 1]![1]);
    cumLengths.push(totalLength);
  }
  return { d, samples, cumLengths, totalLength };
}

export function pointAtArcLength(
  sampled: SampledPath2D,
  fraction: number,
): { x: number; y: number; dx: number; dy: number } {
  const { samples, cumLengths, totalLength } = sampled;
  if (samples.length === 0) return { x: 0, y: 0, dx: 1, dy: 0 };
  if (samples.length === 1 || totalLength <= 1e-4) {
    return { x: samples[0]![0], y: samples[0]![1], dx: 1, dy: 0 };
  }
  const target = Math.max(0, Math.min(1, fraction)) * totalLength;
  for (let i = 1; i < samples.length; i++) {
    const segEnd = cumLengths[i]!;
    if (segEnd >= target || i === samples.length - 1) {
      const segStart = cumLengths[i - 1]!;
      const span = Math.max(1e-5, segEnd - segStart);
      const t = Math.max(0, Math.min(1, (target - segStart) / span));
      const p0 = samples[i - 1]!,
        p1 = samples[i]!;
      const vx = p1[0] - p0[0],
        vy = p1[1] - p0[1];
      const len = Math.hypot(vx, vy) || 1;
      return { x: p0[0] + vx * t, y: p0[1] + vy * t, dx: vx / len, dy: vy / len };
    }
  }
  const last = samples.at(-1)!,
    prev = samples.at(-2)!;
  const len = Math.hypot(last[0] - prev[0], last[1] - prev[1]) || 1;
  return {
    x: last[0],
    y: last[1],
    dx: (last[0] - prev[0]) / len,
    dy: (last[1] - prev[1]) / len,
  };
}

function cross2D(o: Point2D, a: Point2D, b: Point2D): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

/** Monotone-chain CCW 2D convex hull of projected 3D tensor corners (V2.1 [P2-03]). */
export function convexHull2D(points: readonly Point2D[]): Point2D[] {
  if (points.length <= 2) return [...points];
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const lower: Point2D[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross2D(lower.at(-2)!, lower.at(-1)!, p) <= 1e-6) lower.pop();
    lower.push(p);
  }
  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!;
    while (upper.length >= 2 && cross2D(upper.at(-2)!, upper.at(-1)!, p) <= 1e-6) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

export function pointInConvexHull(pt: Point2D, hull: readonly Point2D[]): boolean {
  if (hull.length < 3) return false;
  for (let i = 0; i < hull.length; i++) {
    if (cross2D(hull[i]!, hull[(i + 1) % hull.length]!, pt) < -1e-4) return false;
  }
  return true;
}

/** Cyrus-Beck segment clipping against a CCW convex hull; returns [tEnter, tExit] in [0, 1]. */
export function clipSegmentConvexHull(
  a: Point2D,
  b: Point2D,
  hull: readonly Point2D[],
): readonly [number, number] | null {
  if (hull.length < 3) return null;
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  let t0 = 0,
    t1 = 1;
  for (let i = 0; i < hull.length; i++) {
    const v0 = hull[i]!,
      v1 = hull[(i + 1) % hull.length]!;
    const ex = v1[0] - v0[0],
      ey = v1[1] - v0[1];
    const q = ex * (a[1] - v0[1]) - ey * (a[0] - v0[0]);
    const p = -(ex * dy - ey * dx);
    if (Math.abs(p) < 1e-7) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  return [t0, t1];
}

/** Closest boundary point and outside Euclidean distance from `pt` to a CCW 2D convex hull ([P2-C]). */
export function closestPointOnConvexHull(
  pt: Point2D,
  hull: readonly Point2D[],
): { point: Point2D; distance: number; inside: boolean } {
  if (hull.length === 0) return { point: pt, distance: Number.POSITIVE_INFINITY, inside: false };
  if (hull.length === 1) {
    return { point: hull[0]!, distance: Math.hypot(pt[0] - hull[0]![0], pt[1] - hull[0]![1]), inside: false };
  }
  const inside = pointInConvexHull(pt, hull);
  let bestPt: Point2D = hull[0]!;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!;
    const b = hull[(i + 1) % hull.length]!;
    const abx = b[0] - a[0],
      aby = b[1] - a[1];
    const lenSq = abx * abx + aby * aby;
    const t =
      lenSq > 1e-9 ? Math.max(0, Math.min(1, ((pt[0] - a[0]) * abx + (pt[1] - a[1]) * aby) / lenSq)) : 0;
    const qx = a[0] + abx * t,
      qy = a[1] + aby * t;
    const dSq = (pt[0] - qx) * (pt[0] - qx) + (pt[1] - qy) * (pt[1] - qy);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestPt = [qx, qy];
    }
  }
  return { point: bestPt, distance: inside ? 0 : Math.sqrt(bestDistSq), inside };
}

export function minDistanceToSubHulls(
  pt: Point2D,
  subHulls: readonly (readonly Point2D[])[],
): { distance: number; insideAny: boolean } {
  let minD = Number.POSITIVE_INFINITY;
  let insideAny = false;
  for (const h of subHulls) {
    if (h.length < 3) continue;
    const res = closestPointOnConvexHull(pt, h);
    if (res.inside) insideAny = true;
    if (res.distance < minD) minD = res.distance;
  }
  return { distance: minD, insideAny };
}

function earliestHullEntry(
  outsidePt: Point2D,
  insideAim: Point2D,
  subHulls: readonly (readonly Point2D[])[],
  clearPx: number,
): Point2D | null {
  const segLen = Math.hypot(insideAim[0] - outsidePt[0], insideAim[1] - outsidePt[1]);
  if (segLen < 1e-4) return null;
  let bestTEnter = Number.POSITIVE_INFINITY;
  for (const h of subHulls) {
    if (h.length < 3) continue;
    if (pointInConvexHull(outsidePt, h)) continue;
    const hit = clipSegmentConvexHull(outsidePt, insideAim, h);
    if (hit && hit[0] < bestTEnter) bestTEnter = hit[0];
  }
  if (!Number.isFinite(bestTEnter)) return null;
  const t = Math.max(0, bestTEnter - clearPx / segLen);
  const candidate: Point2D = [
    outsidePt[0] + (insideAim[0] - outsidePt[0]) * t,
    outsidePt[1] + (insideAim[1] - outsidePt[1]) * t,
  ];
  if (subHulls.some((h) => h.length >= 3 && pointInConvexHull(candidate, h))) return null;
  return candidate;
}

function candidateSlitOffsets(
  refPt: Point2D,
  nx: number,
  ny: number,
  subHulls: readonly (readonly Point2D[])[],
): number[] {
  const refProj = refPt[0] * nx + refPt[1] * ny;
  const offsets: number[] = [];
  for (const h of subHulls) {
    if (h.length < 3) continue;
    let lo = Number.POSITIVE_INFINITY,
      hi = Number.NEGATIVE_INFINITY;
    for (const p of h) {
      const pr = p[0] * nx + p[1] * ny - refProj;
      if (pr < lo) lo = pr;
      if (pr > hi) hi = pr;
    }
    const inset = Math.min(1.6, (hi - lo) * 0.35);
    if (hi - lo > 0.4) {
      offsets.push(lo + inset, hi - inset, (lo + hi) * 0.5);
    }
  }
  return offsets.sort((a, b) => Math.abs(a) - Math.abs(b));
}

/**
 * Trims a projected wire polyline against per-sub-prism 2D projected hulls ([P2-C]),
 * resolving inter-prism slits so every receiver endpoint lands 0–1px from an actual rendered sub-prism.
 */
export function trimPolylineToSubHulls(
  pts: readonly Point2D[],
  srcSubHulls: readonly (readonly Point2D[])[],
  dstSubHulls: readonly (readonly Point2D[])[],
  srcClearPx = 0.5,
  dstClearPx = 0.45,
): Point2D[] {
  if (pts.length < 2) return [...pts];
  const validSrc = srcSubHulls.filter((h) => h.length >= 3);
  const validDst = dstSubHulls.filter((h) => h.length >= 3);
  if (!validSrc.length && !validDst.length) return [...pts];

  // Fast exact path for 2-point straight adjacent connections (preserves 100% straight ray, nudging laterally out of inter-prism slits)
  if (pts.length === 2) {
    const p0 = pts[0]!,
      p1 = pts[1]!;
    const vx = p1[0] - p0[0],
      vy = p1[1] - p0[1];
    const len = Math.hypot(vx, vy) || 1;
    const ux = vx / len,
      uy = vy / len;
    const nx = -uy,
      ny = ux;

    const tryLine = (offset: number): { s: Point2D; e: Point2D; bothHit: boolean } | null => {
      const q0: Point2D = [p0[0] + nx * offset, p0[1] + ny * offset];
      const q1: Point2D = [p1[0] + nx * offset, p1[1] + ny * offset];
      const ext0: Point2D = [q0[0] - ux * 64, q0[1] - uy * 64];
      const ext1: Point2D = [q1[0] + ux * 64, q1[1] + uy * 64];
      const e = validDst.length ? earliestHullEntry(ext0, ext1, validDst, dstClearPx) : q1;
      if (!e) return null;
      const s = validSrc.length ? earliestHullEntry(ext1, ext0, validSrc, srcClearPx) : q0;
      return {
        s: s ?? q0,
        e,
        bothHit: Boolean(s && e),
      };
    };

    const direct = tryLine(0);
    if (direct?.bothHit) {
      if ((direct.e[0] - direct.s[0]) * ux + (direct.e[1] - direct.s[1]) * uy > 0.4) {
        return [direct.s, direct.e];
      }
    }
    const offsets = [
      0,
      ...candidateSlitOffsets(p1, nx, ny, validDst),
      ...candidateSlitOffsets(p0, nx, ny, validSrc),
    ];
    let bestDstOnly: { s: Point2D; e: Point2D } | null = direct ? { s: direct.s, e: direct.e } : null;
    for (const off of offsets) {
      const hit = tryLine(off);
      if (!hit) continue;
      if ((hit.e[0] - hit.s[0]) * ux + (hit.e[1] - hit.s[1]) * uy <= 0.4) continue;
      if (hit.bothHit) return [hit.s, hit.e];
      if (!bestDstOnly) bestDstOnly = { s: hit.s, e: hit.e };
    }
    if (bestDstOnly) return [bestDstOnly.s, bestDstOnly.e];
  }

  const work = pts.map((p): Point2D => [p[0], p[1]]);
  const combinedSrc = validSrc.length <= 1 ? (validSrc[0] ?? []) : convexHull2D(validSrc.flat());
  const combinedDst = validDst.length <= 1 ? (validDst[0] ?? []) : convexHull2D(validDst.flat());

  // 1. Source departure trim against individual src sub-prisms
  let exitIdx = -1,
    exitPt: Point2D | null = null;
  if (validSrc.length) {
    for (let i = 0; i < work.length - 1; i++) {
      const a = work[i]!,
        b = work[i + 1]!;
      if (pointInConvexHull(a, combinedSrc) && !pointInConvexHull(b, combinedSrc)) {
        const directExit = earliestHullEntry(b, a, validSrc, srcClearPx);
        if (directExit) {
          exitPt = directExit;
          exitIdx = i;
        } else {
          const hit = clipSegmentConvexHull(a, b, combinedSrc);
          if (hit) {
            const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            const t = Math.min(1, hit[1] + srcClearPx / segLen);
            exitPt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
            exitIdx = i;
          }
        }
        break;
      }
    }
  }

  // 2. Destination arrival trim against individual dst sub-prisms (nudging approach lane if aiming into an inter-prism slit)
  let enterIdx = -1,
    enterPt: Point2D | null = null;
  if (validDst.length) {
    for (let j = work.length - 1; j > 0; j--) {
      const a = work[j - 1]!,
        b = work[j]!;
      if (pointInConvexHull(b, combinedDst) && !pointInConvexHull(a, combinedDst)) {
        const directEnter = earliestHullEntry(a, b, validDst, dstClearPx);
        if (directEnter) {
          enterPt = directEnter;
          enterIdx = j;
        } else {
          const vx = b[0] - a[0],
            vy = b[1] - a[1];
          const len = Math.hypot(vx, vy) || 1;
          const nx = -vy / len,
            ny = vx / len;
          for (const off of candidateSlitOffsets(b, nx, ny, validDst)) {
            if (Math.abs(off) > 28) continue;
            const na: Point2D = [a[0] + nx * off, a[1] + ny * off];
            const nb: Point2D = [b[0] + nx * off, b[1] + ny * off];
            const nudged = earliestHullEntry(na, nb, validDst, dstClearPx);
            if (nudged) {
              work[j - 1] = na;
              work[j] = nb;
              enterPt = nudged;
              enterIdx = j;
              break;
            }
          }
          if (!enterPt) {
            const cHit = clipSegmentConvexHull(b, a, combinedDst);
            const frontPt: Point2D = cHit
              ? [b[0] + (a[0] - b[0]) * cHit[1], b[1] + (a[1] - b[1]) * cHit[1]]
              : b;
            let nearestQ: Point2D = frontPt;
            let nearestD = Number.POSITIVE_INFINITY;
            for (const h of validDst) {
              const cp = closestPointOnConvexHull(frontPt, h);
              if (cp.distance < nearestD) {
                nearestD = cp.distance;
                nearestQ = cp.point;
              }
            }
            const ux = -vx / len,
              uy = -vy / len;
            enterPt = [nearestQ[0] + ux * dstClearPx, nearestQ[1] + uy * dstClearPx];
            enterIdx = j;
          }
        }
        break;
      }
    }
  }

  let out: Point2D[];
  if (exitPt && enterPt && enterIdx > exitIdx) {
    out = [exitPt, ...work.slice(exitIdx + 1, enterIdx), enterPt];
  } else if (exitPt && enterPt && enterIdx === exitIdx) {
    out = [exitPt, enterPt];
  } else if (exitPt) {
    out = [exitPt, ...work.slice(exitIdx + 1)];
  } else if (enterPt) {
    out = [...work.slice(0, enterIdx), enterPt];
  } else {
    out = [...work];
  }

  if (out.length === 2) {
    const p0 = work[0]!,
      p1 = work.at(-1)!;
    const vx = p1[0] - p0[0],
      vy = p1[1] - p0[1];
    if ((out[1]![0] - out[0]![0]) * vx + (out[1]![1] - out[0]![1]) * vy <= 0) {
      const mx = (out[0]![0] + out[1]![0]) * 0.5,
        my = (out[0]![1] + out[1]![1]) * 0.5;
      const d = Math.hypot(vx, vy) || 1;
      return [
        [mx - (vx / d) * 0.4, my - (vy / d) * 0.4],
        [mx + (vx / d) * 0.4, my + (vy / d) * 0.4],
      ];
    }
  }
  return out;
}

/**
 * Single-hull convenience wrapper around `trimPolylineToSubHulls`.
 */
export function trimPolylineToSilhouettes(
  pts: readonly Point2D[],
  srcHull: readonly Point2D[],
  dstHull: readonly Point2D[],
  srcClearPx = 0.5,
  dstClearPx = 0.45,
): Point2D[] {
  return trimPolylineToSubHulls(
    pts,
    srcHull.length ? [srcHull] : [],
    dstHull.length ? [dstHull] : [],
    srcClearPx,
    dstClearPx,
  );
}
