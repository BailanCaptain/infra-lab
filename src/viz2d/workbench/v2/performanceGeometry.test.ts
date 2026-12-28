import { expect, it } from "vitest";
import {
  annotationBands,
  chartScale,
  chartSlots,
  chartValueSlots,
  metricPath,
  placeAnnotations,
  slotHitRegions,
} from "./performanceGeometry";

it("uses independent axes with coincident zeros and independent SLO headroom", () => {
  const a = chartScale([386.4, 410], 160),
    b = chartScale([2.64, 2.1], 160);
  expect(a.y(0)).toBe(b.y(0));
  expect(a.max).toBeGreaterThanOrEqual(410);
  expect(b.max).toBeLessThan(4);
  expect(b.y(2.64)).toBeLessThan(a.y(2.64));
  expect(chartScale([25, 30, 50], 80).y(50)).toBeGreaterThanOrEqual(0);
  expect(chartScale([null, 0], 100).y(0)).toBe(100);
});
it("preserves aligned x slots and breaks lines when results are unavailable", () => {
  const xs = chartSlots(4, 300);
  expect(xs).toEqual([0, 100, 200, 300]);
  expect(metricPath(xs, [0, 1, null, 3], (v) => 10 - v)).toBe("M0 10L100 9M300 7");
  expect(chartSlots(1, 300)).toEqual([150]);
});

it("keeps callouts clear of coincident points, ticks and each other even at either end", () => {
  const xs = chartSlots(8, 460);
  const curves = [26, 27, 43, 45].map((y) => xs.map((x) => ({ x, y })));
  const labels = curves.map((row, i) => ({ width: 96, y: row[0]!.y, left: i < 2 }));
  for (const at of [xs[0]!, xs[3]!, xs[7]!]) {
    const boxes = placeAnnotations({ width: 460, height: 92 }, at, labels, 17, curves);
    expect(boxes).toHaveLength(4);
    for (const [i, b] of boxes!.entries()) {
      expect(b.x).toBeGreaterThan(0);
      expect(b.x + b.width).toBeLessThan(460);
      for (const p of curves.flat())
        expect(p.x < b.x || p.x > b.x + b.width || p.y < b.y || p.y > b.y + b.height).toBe(true);
      for (const c of boxes!.slice(i + 1))
        expect(
          Math.max(b.x - c.x - c.width, c.x - b.x - b.width, b.y - c.y - c.height, c.y - b.y - b.height),
        ).toBeGreaterThan(0);
    }
  }
  expect(placeAnnotations({ width: 80, height: 40 }, 40, labels, 17, curves)).toBeNull();
});
it("splits dense labels above and below the plot without crossing the axes", () => {
  const labels = [18, 33, 32, 40].map((y, i) => ({ width: 100, y, left: i < 2 }));
  for (const x of [12, 180, 424]) {
    const b = annotationBands(440, 88, x, labels, 17);
    expect(b).toHaveLength(4);
    expect(b.map((box) => box.y)).toEqual([-4, 74, -4, 74]);
    for (const box of b) expect(box.x >= 0 && box.x + box.width <= 440).toBe(true);
    expect(b[2]!.x - b[0]!.x).toBeGreaterThan(100);
  }
});

it("places non-uniform concurrency/QPS grids proportionally on a log2 scale with non-overlapping Voronoi hit targets", () => {
  const closed = chartValueSlots([1, 4, 8, 16, 24, 32, 64], 360);
  expect(closed.scale).toBe("log2");
  expect(closed.xs[0]).toBeCloseTo(0, 6);
  expect(closed.xs[1]).toBeCloseTo(120, 6); // 1 -> 4 = 2 doublings
  expect(closed.xs[2]).toBeCloseTo(180, 6); // 4 -> 8 = 1 doubling
  expect(closed.xs[3]).toBeCloseTo(240, 6); // 8 -> 16 = 1 doubling
  expect(closed.xs[4]).toBeGreaterThan(240); // 24 strictly between 16 and 32
  expect(closed.xs[4]).toBeLessThan(300);
  expect(closed.xs[5]).toBeCloseTo(300, 6); // 16 -> 32 = 1 doubling
  expect(closed.xs[6]).toBeCloseTo(360, 6); // 32 -> 64 = 1 doubling
  // Equal-index distortion is eliminated: 16->24->32 sums to 1 doubling, not 2 equal intervals
  expect(closed.xs[5]! - closed.xs[3]!).toBeCloseTo(closed.xs[6]! - closed.xs[5]!, 6);

  const open = chartValueSlots([0.5, 1, 2, 4, 8, 12, 16], 360);
  expect(open.scale).toBe("log2");
  expect(open.xs[1]! - open.xs[0]!).toBeCloseTo(72, 6);
  expect(open.xs[2]! - open.xs[1]!).toBeCloseTo(72, 6);

  const linear = chartValueSlots([10, 20, 30, 40], 300);
  expect(linear.scale).toBe("linear");
  expect(linear.xs).toEqual([0, 100, 200, 300]);

  // Voronoi hit regions partition [0, 392] with zero overlap and zero gap
  const shifted = closed.xs.map((x) => x + 16);
  const hits = slotHitRegions(shifted, 0, 392);
  expect(hits).toHaveLength(shifted.length);
  let cursor = 0;
  for (let i = 0; i < hits.length; i++) {
    const left = hits[i]!.center - hits[i]!.width / 2;
    const right = hits[i]!.center + hits[i]!.width / 2;
    expect(left).toBeCloseTo(cursor, 6);
    expect(shifted[i]!).toBeGreaterThanOrEqual(left);
    expect(shifted[i]!).toBeLessThanOrEqual(right);
    cursor = right;
  }
  expect(cursor).toBeCloseTo(392, 6);

  // Non-monotonic xs & ultra-narrow ranges never overlap or exceed bounds
  const nonMono = slotHitRegions([0, 120, 80], 0, 120);
  expect(nonMono[0]!.center - nonMono[0]!.width / 2).toBeCloseTo(0, 6);
  expect(nonMono[2]!.center - nonMono[2]!.width / 2).toBeCloseTo(40, 6);
  expect(nonMono[2]!.center + nonMono[2]!.width / 2).toBeCloseTo(100, 6);
  expect(nonMono[1]!.center - nonMono[1]!.width / 2).toBeCloseTo(100, 6);
  expect(nonMono[1]!.center + nonMono[1]!.width / 2).toBeCloseTo(120, 6);

  const narrow = slotHitRegions([0, 0.5, 1, 1.5, 2], 0, 2);
  let narrowCursor = 0;
  for (const r of narrow) {
    expect(r.center - r.width / 2).toBeCloseTo(narrowCursor, 6);
    narrowCursor = r.center + r.width / 2;
  }
  expect(narrowCursor).toBeCloseTo(2, 6);
});
