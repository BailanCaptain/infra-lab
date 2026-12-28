/** Throughput and Goodput have separate scales. All three panels use the
 * same ordered load slots, including pending worker replies. */
export function chartScale(values: readonly (number | null)[], height: number, steps = 4) {
  const high = Math.max(0, ...values.filter((v): v is number => v !== null && Number.isFinite(v)));
  const raw = (high || 1) / steps;
  const base = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((v) => v * base >= raw) ?? 10) * base;
  const max = step * steps;
  return {
    max,
    ticks: Array.from({ length: steps + 1 }, (_, i) => i * step),
    y: (v: number) => height * (1 - v / max),
  };
}
export type SlotAxisScale = "linear" | "log2";

export function chartSlots(count: number, width: number): number[];
export function chartSlots(values: readonly number[], width: number): number[];
export function chartSlots(countOrValues: number | readonly number[], width: number): number[] {
  if (typeof countOrValues === "number") {
    return Array.from({ length: countOrValues }, (_, i) =>
      countOrValues === 1 ? width / 2 : (width * i) / (countOrValues - 1),
    );
  }
  return chartValueSlots(countOrValues, width).xs;
}

/**
 * Place numeric sweep load points proportionally along the X axis.
 * Uses a log2 axis when all values are positive and span >= 8x (e.g.
 * concurrency 1..64 or QPS 0.5..16) so every 2x load doubling occupies equal
 * horizontal distance without cramping low-load points or distorting knee slopes;
 * uses linear proportional spacing otherwise.
 */
export function chartValueSlots(
  values: readonly number[],
  width: number,
): { readonly xs: number[]; readonly scale: SlotAxisScale } {
  const n = values.length;
  if (n === 0) return { xs: [], scale: "linear" };
  if (n === 1) return { xs: [width / 2], scale: "linear" };
  if (!values.every((v) => Number.isFinite(v))) {
    return {
      xs: Array.from({ length: n }, (_, i) => (width * i) / (n - 1)),
      scale: "linear",
    };
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max <= min) {
    return {
      xs: Array.from({ length: n }, (_, i) => (width * i) / (n - 1)),
      scale: "linear",
    };
  }
  const useLog2 = min > 0 && max / min >= 8;
  const mapped = useLog2 ? values.map((v) => Math.log2(v)) : values;
  const lo = Math.min(...mapped);
  const hi = Math.max(...mapped);
  const span = hi - lo || 1;
  return {
    xs: mapped.map((v) => (width * (v - lo)) / span),
    scale: useLog2 ? "log2" : "linear",
  };
}

/** Partition [minX, maxX] into non-overlapping Voronoi hit regions for centered buttons. */
export function slotHitRegions(
  xs: readonly number[],
  minX: number,
  maxX: number,
): { readonly center: number; readonly width: number }[] {
  const n = xs.length;
  if (n === 0) return [];
  const lo = Math.min(minX, maxX);
  const hi = Math.max(minX, maxX);
  if (n === 1) {
    return [{ center: (lo + hi) / 2, width: Math.max(0, hi - lo) }];
  }
  const order = xs.map((x, idx) => ({ x, idx })).sort((a, b) => a.x - b.x || a.idx - b.idx);
  const out = new Array<{ readonly center: number; readonly width: number }>(n);
  for (let k = 0; k < n; k++) {
    const cur = order[k]!;
    const left = k === 0 ? lo : Math.max(lo, Math.min(hi, (order[k - 1]!.x + cur.x) / 2));
    const right = k === n - 1 ? hi : Math.max(left, Math.min(hi, (cur.x + order[k + 1]!.x) / 2));
    out[cur.idx] = {
      center: (left + right) / 2,
      width: Math.max(0, right - left),
    };
  }
  return out;
}
export function metricPath(
  xs: readonly number[],
  values: readonly (number | null)[],
  y: (v: number) => number,
) {
  let result = "",
    move = true;
  values.forEach((value, i) => {
    if (value === null || !Number.isFinite(value)) {
      move = true;
      return;
    }
    result += `${(move ? "M" : "L") + xs[i]} ${y(value)}`;
    move = false;
  });
  return result;
}

interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
type Point = Pick<LabelBox, "x" | "y">;

// Clip the leader to the horizontal extent of another callout.
function crosses(box: LabelBox, at: number, y: number, target: LabelBox) {
  const tip = target.x < at ? target.x + target.width : target.x;
  const a = Math.max(Math.min(at, tip), box.x),
    b = Math.min(Math.max(at, tip), box.x + box.width);
  if (a >= b) return false;
  const line = (x: number) => y + ((target.y + target.height / 2 - y) * (x - at)) / (tip - at);
  return Math.min(line(a), line(b)) <= box.y + box.height && Math.max(line(a), line(b)) >= box.y;
}

// Place the two series on alternate sides of the cursor. The leader can move
// further out at either end of the sweep, but never through another label.
export function placeAnnotations(
  bounds: { width: number; height: number },
  at: number,
  labels: { width: number; y: number; left: boolean }[],
  height: number,
  curves: Point[][],
) {
  const placed: LabelBox[] = [];
  const points = curves.flat();
  const ordered = labels.map((label, i) => ({ ...label, i })).sort((a, b) => a.y - b.y);
  for (const label of ordered) {
    const { width } = label;
    let best: LabelBox | undefined,
      cost = Infinity;
    for (const left of [label.left, !label.left]) {
      const start = left ? at - width - 11 : at + 11;
      for (let x = start; x >= 2 && x + width <= bounds.width - 2; x += left ? -12 : 12) {
        const horizontal = Math.abs(x - start) * 0.55 + (left === label.left ? 0 : 21);
        if (horizontal >= cost) break;
        for (let y = -4; y + height <= bounds.height + 3; y += 2) {
          const cy = y + height / 2;
          let score = Math.abs(cy - label.y) + horizontal;
          if (placed.some((b, i) => b.x < at === left && ordered[i]!.y < label.y && cy < b.y + b.height / 2))
            score += 60;
          if (
            score >= cost ||
            placed.some(
              (b) =>
                x < b.x + b.width + 5 &&
                x + width + 5 > b.x &&
                y < b.y + b.height + 2 &&
                y + height + 2 > b.y,
            )
          )
            continue;
          if (points.some((p) => p.x > x - 7 && p.x < x + width + 7 && p.y > y - 6 && p.y < y + height + 6))
            continue;
          const box = { x, y, width, height };
          if (placed.some((b, i) => crosses(b, at, label.y, box) || crosses(box, at, ordered[i]!.y, b)))
            continue;
          for (const curve of curves) {
            for (let j = 1; j < curve.length; j++) {
              const a = curve[j - 1]!,
                b = curve[j]!;
              if (a.x >= x + width || b.x <= x || b.x === a.x) continue;
              const along = (u: number) => a.y + ((b.y - a.y) * (u - a.x)) / (b.x - a.x);
              const y1 = along(Math.max(a.x, x)),
                y2 = along(Math.min(b.x, x + width));
              if (Math.min(y1, y2) < y + height && Math.max(y1, y2) > y) score += 26;
            }
          }
          if (score < cost) {
            cost = score;
            best = box;
          }
        }
      }
    }
    // If the data completely fills a small plot use the legend rail instead.
    if (!best) return null;
    placed.push(best);
  }
  return labels.map((_, i) => placed[ordered.findIndex((l) => l.i === i)]!);
}

/** Dense plots keep a pair of callouts above and below the data, ordered by
 * screen y. Clamp the pair together when the cursor is at an end stop. */
export function annotationBands(
  width: number,
  height: number,
  at: number,
  labels: { width: number; y: number; left: boolean }[],
  line: number,
) {
  const sorted = labels.map((l, i) => ({ ...l, i })).sort((a, b) => a.y - b.y);
  const half = Math.ceil(sorted.length / 2);
  const boxes: LabelBox[] = [];
  for (const [j, row] of [sorted.slice(0, half), sorted.slice(half)].entries()) {
    row.sort((a, b) => Number(b.left) - Number(a.left));
    const gap = 18;
    const size = row.reduce((v, r) => v + r.width + gap, -gap);
    let x = Math.max(1, Math.min(at - size / 2, width - size - 1));
    for (const r of row) {
      boxes[r.i] = { x, y: j === 0 ? -4 : height - line + 3, width: r.width, height: line };
      x += r.width + gap;
    }
  }
  return boxes;
}
