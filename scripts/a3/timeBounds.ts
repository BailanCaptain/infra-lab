/** Wall time with prefill (including mixed steps), decode-only wall time,
 * and the number of steps. A calibration multiplies the first two terms
 * separately and adds one nonnegative cost per step. */
export type Vector = readonly [number, number, number];
export type Constraint = {
  load: string;
  metric: "ttftMs" | "tpotMs" | "outputTps";
  basis: Vector;
  observedMs: number;
};
export type Family = "global" | "phases" | "sharedGap" | "phasesGap";
const p: Vector = [1, 0, 0],
  d: Vector = [0, 1, 0],
  gap: Vector = [0, 0, 1],
  both: Vector = [1, 1, 0];
const corners: Record<Family, Vector[]> = {
  global: [both],
  phases: [p, d],
  sharedGap: [both, gap],
  phasesGap: [p, d, gap],
};
export const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const times = (v: Vector, k: number): Vector => [v[0] * k, v[1] * k, v[2] * k];
const mix = (a: Vector, b: Vector, t: number): Vector => [
  a[0] + t * (b[0] - a[0]),
  a[1] + t * (b[1] - a[1]),
  a[2] + t * (b[2] - a[2]),
];

// A percentile is only linear in the scale factors if its bracketing
// requests stay in that position. Require component-wise dominance at
// those indices. Reject crossings instead of freezing the initial sort.
export function statisticBasis(rows: Vector[], q: number | "mean"): Vector {
  if (!rows.length) throw Error("缺少请求");
  if (q === "mean") {
    const sum = rows.reduce<Vector>((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], [0, 0, 0]);
    return times(sum, 1 / rows.length);
  }
  if (!(q >= 0 && q <= 1)) throw Error("分位数越界");
  const sorted = [...rows].sort((a, b) => dot(a, [1, 1, 1]) - dot(b, [1, 1, 1]));
  const at = (rows.length - 1) * q;
  const lo = Math.floor(at),
    hi = Math.ceil(at);
  for (const k of new Set([lo, hi])) {
    const b = sorted[k]!;
    for (const [i, r] of sorted.entries())
      if (r.some((x, j) => (i < k ? x > b[j]! + 1e-7 : x + 1e-7 < b[j]!)))
        throw Error("分位请求次序随倍率变化，无法使用线性约束");
  }
  return mix(sorted[lo]!, sorted[hi]!, at - lo);
}

// Clip a segment or triangle (with all subsequent vertices in order).
function clip(vertices: Vector[], normal: Vector) {
  const out: Vector[] = [];
  for (const [i, a] of vertices.entries()) {
    const u = dot(a, normal);
    if (u >= 0) out.push(a);
    if (vertices.length <= 2 && i === vertices.length - 1) break;
    const b = vertices[(i + 1) % vertices.length]!,
      v = dot(b, normal);
    if ((u < 0 && v > 0) || (u > 0 && v < 0)) out.push(mix(a, b, u / (u - v)));
  }
  return out;
}

export function residual(c: Constraint, scale: Vector) {
  const ratio = dot(c.basis, scale) / c.observedMs;
  return 100 * ((c.metric === "outputTps" ? 1 / ratio : ratio) - 1);
}

/** A candidate direction v can be rescaled to satisfy every observation iff
 * max_i(low_i / dot(i,v)) <= min_j(high_j / dot(j,v)). Cross-multiplying
 * gives only linear half planes, so clipping the nonnegative simplex is
 * sufficient. The throughput constraint is reciprocal in elapsed time. */
export function compatibleScale(rows: Constraint[], family: Family, errorPercent: number): Vector | null {
  if (!rows.length || !Number.isFinite(errorPercent) || errorPercent < 0) throw Error("无效误差条件");
  const e = errorPercent / 100;
  const data = rows.map(({ basis, observedMs, metric }) => {
    if (
      !(Number.isFinite(observedMs) && observedMs > 0) ||
      basis.some((x) => x < 0 || !Number.isFinite(x)) ||
      dot(basis, both) <= 0
    )
      throw Error("时钟约束必须有限、非负且有效");
    const inverse = metric === "outputTps";
    return {
      a: times(basis, 1 / observedMs),
      lo: inverse ? 1 / (1 + e) : Math.max(0, 1 - e),
      hi: inverse ? (e >= 1 ? Infinity : 1 / (1 - e)) : 1 + e,
    };
  });
  let poly = corners[family];
  for (const l of data) {
    if (!l.lo) continue;
    for (const h of data) {
      if (!Number.isFinite(h.hi) || h === l) continue;
      poly = clip(poly, [
        h.hi * l.a[0] - l.lo * h.a[0],
        h.hi * l.a[1] - l.lo * h.a[1],
        h.hi * l.a[2] - l.lo * h.a[2],
      ]);
      if (!poly.length) return null;
    }
  }
  const v = statisticBasis(poly, "mean");
  let low = 0,
    high = Infinity;
  for (const { a, lo, hi } of data) {
    const t = dot(a, v);
    if (lo > 0 && t <= 0) return null;
    if (t > 0) {
      low = Math.max(low, lo / t);
      high = Math.min(high, hi / t);
    }
  }
  if (low > high + 1e-9 * Math.max(1, high)) return null;
  const scale = times(v, Number.isFinite(high) ? (low + high) / 2 : low);
  if (rows.some((c) => Math.abs(residual(c, scale)) > errorPercent + 1e-6)) return null;
  return scale;
}

export function bestSharedClock(rows: Constraint[], family: Family) {
  let low = 0,
    high = 1;
  while (!compatibleScale(rows, family, high)) {
    if (high >= 1e5) throw Error("无法找到满足时间约束的非负倍率");
    high *= 2;
  }
  for (let i = 0; i < 28; i++) {
    const mid = (low + high) / 2;
    if (compatibleScale(rows, family, mid)) high = mid;
    else low = mid;
  }
  const scale = compatibleScale(rows, family, high)!;
  const worst = Math.max(...rows.map((c) => Math.abs(residual(c, scale))));
  return {
    worst,
    scale,
    meets3: compatibleScale(rows, family, 3) !== null,
    binding: rows
      .filter((c) => Math.abs(residual(c, scale)) >= worst - 1e-4)
      .map((c) => c.load + "/" + c.metric),
  };
}
