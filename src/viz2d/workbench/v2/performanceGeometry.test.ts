import { expect, it } from "vitest";
import { annotationBands, chartScale, chartSlots, metricPath, placeAnnotations } from "./performanceGeometry";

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
