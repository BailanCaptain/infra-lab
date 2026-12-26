import type { DieCapacity } from "../../../sim/modelspec/workbenchCapacity";

export const HBM_RULER_HEIGHT = 16;
export function rulerSegments(c: DieCapacity, width: number) {
  const domain = Math.max(c.demand, c.hbm);
  const x = (bytes: number) => (width * bytes) / domain;
  const end = c.weight + c.runtime;
  const segments = [
    { kind: "weight", start: 0, end: c.weight },
    { kind: "runtime", start: c.weight, end },
    { kind: "kv", start: end, end: end + c.kv },
    { kind: "reserve", start: Math.min(c.hbm, Math.max(c.budget, end)), end: c.hbm },
  ] as const;
  return {
    domain,
    x,
    segments: segments.map((s) => ({
      kind: s.kind,
      bytes: s.end - s.start,
      left: x(s.start),
      right: x(s.end),
    })),
  };
}

export interface LabelAnchor {
  key: string;
  center: number;
  span: number;
  width: number;
}
/** Keep physical segment widths invariant. Pack text around fixed anchors on separate rails. */
export function placeRulerLabels(labels: readonly LabelAnchor[], width: number, gap = 8, leading = 0) {
  const edges: number[] = [leading];
  return [...labels]
    .sort((a, b) => a.center - b.center)
    .map((item) => {
      const size = Math.min(width, item.width);
      if (item.span >= size + gap) return { ...item, x: item.center, row: -1 };
      const ideal = Math.min(width - size, Math.max(0, item.center - size / 2));
      let row = 0;
      while ((edges[row] ?? 0) + size > width) row++;
      const left = Math.max(ideal, edges[row] ?? 0);
      edges[row] = left + size + gap;
      return { ...item, x: left + size / 2, row };
    });
}
