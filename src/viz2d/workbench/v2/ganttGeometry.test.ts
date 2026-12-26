import { expect, it } from "vitest";
import { ganttGeometry, placeLeaders, TRACK_HEIGHT } from "./ganttGeometry";

it("同轴等速、真实窄段、端点相接", () => {
  const g = ganttGeometry([{ e2e: 2500 }, { e2e: 9422 }], 960);
  expect(g.domain).toBe(10000);
  expect(g.x(2500) / g.x(9422)).toBeCloseTo(2500 / 9422, 10);
  expect(g.span(0, 2).width).toBeLessThan(1);
  expect(g.span(6145.4, 9422).width + g.x(6145.4)).toBeCloseTo(g.x(9422), 8);
  expect(TRACK_HEIGHT).toBe(16);
});
it("超长扩轴、拥挤外引线不越界或重叠", () => {
  const g = ganttGeometry([{ e2e: 73000 }], 700);
  expect(g.domain).toBeGreaterThanOrEqual(73000);
  const labels = placeLeaders(
    [0, 1, 2, 160, 300, 320].map((anchor) => ({ anchor, width: 93 })),
    320,
  );
  for (const l of labels) {
    expect(l.left).toBeGreaterThanOrEqual(0);
    expect(l.left + l.width).toBeLessThanOrEqual(320);
    for (const prev of labels.slice(0, labels.indexOf(l)))
      if (prev.row === l.row) expect(prev.left + prev.width).toBeLessThan(l.left);
  }
});
