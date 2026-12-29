import { expect, it } from "vitest";
import { capacityLedger } from "../../../sim/modelspec/workbenchCapacity";
import { leaderPath, projectToOverlay } from "./leaderLayout";
import { ridgeLabels } from "./ridgeLabels";
import { HBM_RULER_HEIGHT, placeRulerLabels, rulerSegments } from "./rulerGeometry";

it("matches the canvas CSS rect independent of DPR and scrolling", () => {
  const rect = { left: 327.25, top: -11, width: 1031, height: 436 };
  const root = { left: 10.25, top: -44 };
  const end = projectToOverlay({ x: 0.5, y: -0.25 }, rect, root);
  expect(end).toEqual({ x: 1090.25, y: 305.5 });
  expect(leaderPath({ x: 300, y: 360 }, end, 310)).toMatch(/H1090\.25$/);
  expect(projectToOverlay({ x: -1, y: 1 }, rect, root)).toEqual({ x: 317, y: 33 });
});
it("keeps 16px track and exact cumulative endpoints including the narrow runtime", () => {
  const c = capacityLedger({
    weight: 47.54,
    runtime: 1.6,
    kv: 8.46,
    hbm: 64,
    budget: 57.6,
    minimumKv: 2,
    requiredBlocks: 2,
    availableBlocks: 8,
    bytesPerBlock: 1,
  });
  const { segments } = rulerSegments(c, 999);
  expect(HBM_RULER_HEIGHT).toBe(16);
  expect(segments[1]!.right - segments[1]!.left).toBeCloseTo((999 * 1.6) / 64);
  expect(segments[2]!.right).toBeCloseTo(999 * 0.9);
  expect(segments[3]!.right).toBe(999);
});
it.each([120, 320, 830])("packs adjacent thin labels on non-intersecting rails at width %i", (width) => {
  const labels = placeRulerLabels(
    [1, 2, 3, 4, 5].map((n) => ({ center: width - n * 4, span: 4, width: 98, key: String(n) })),
    width,
  );
  for (const a of labels) {
    expect(a.row).toBeGreaterThanOrEqual(0);
    expect(a.x).toBeGreaterThanOrEqual(a.width / 2);
    expect(a.x + a.width / 2).toBeLessThanOrEqual(width);
    for (const b of labels.filter((b) => b.key !== a.key && a.row === b.row)) {
      expect(Math.abs(b.x - a.x)).toBeGreaterThanOrEqual((a.width + b.width) / 2 + 8);
    }
  }
});

it("ridgeLabels does not mutate caller obstacles across repeated frames", () => {
  const obstacles = [{ left: 90, right: 150, top: 80, bottom: 100 }];
  const snapshot = obstacles.map((o) => ({ ...o }));
  const items = [
    { card: 0, x: 100, y: 120, width: 40, height: 14, priority: 1 },
    { card: 1, x: 145, y: 120, width: 40, height: 14, priority: 0 },
  ];
  const bounds = { left: 0, right: 300, top: 0, bottom: 200 };
  const first = ridgeLabels(items, obstacles, bounds, false);
  const second = ridgeLabels(items, obstacles, bounds, false);
  expect(obstacles).toEqual(snapshot);
  expect(second).toEqual(first);
  expect(first.size).toBe(2);
});

it("ridgeLabels keeps all 8 monotone card labels when off-center spread or top card grazes host header", () => {
  const bounds = { left: 0, right: 340, top: 205, bottom: 390 };
  const obstacles = [{ left: 80, right: 260, top: 185, bottom: 205 }];
  const items = Array.from({ length: 8 }, (_, card) => ({
    card,
    x: 155 + card * 22,
    y: 266 - card * 6.75,
    width: card === 2 ? 44 : 18,
    height: 16,
    priority: card === 2 ? 2 : 0,
  }));
  const placed = ridgeLabels(items, obstacles, bounds, false);
  expect(placed.size).toBe(8);
  const ys = Array.from({ length: 8 }, (_, c) => placed.get(c)!.y);
  expect(ys).toEqual([...ys].sort((a, b) => b - a));
  for (const item of items) {
    const pt = placed.get(item.card)!;
    expect(pt.x - item.width / 2).toBeGreaterThanOrEqual(bounds.left);
    expect(pt.x + item.width / 2).toBeLessThanOrEqual(bounds.right);
    expect(pt.y - item.height).toBeGreaterThanOrEqual(bounds.top);
  }
});
