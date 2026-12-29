import type { Point } from "./leaderLayout";

type Bounds = Pick<DOMRect, "left" | "right" | "top" | "bottom">;
export interface RidgeLabel extends Point {
  card: number;
  width: number;
  height: number;
  priority: number;
}

/** One monotone baseline per host. Never push a crowded label onto a different row.
 * Move the entire baseline down for mandatory labels, then cull the optional ones. */
export function ridgeLabels(
  items: RidgeLabel[],
  obstacles: readonly Bounds[],
  bounds: Bounds,
  single: boolean,
) {
  const placed = new Map<number, Point>();
  if (!items.length) return placed;
  const placedObstacles: Bounds[] = [...obstacles];
  const first = items[0]!,
    last = items[items.length - 1]!;
  const pitch = (last.x - first.x) / Math.max(1, last.card - first.card);
  const mid = (first.card + last.card) / 2;
  const fullPitch = Math.max(...items.map((i, k) => (i.width + (items[k - 1]?.width ?? 0)) / 2)) + 3;
  const available = (bounds.right - bounds.left - fullPitch) / Math.max(1, last.card - first.card);
  const spread = single ? 0 : Math.max(0, Math.min(available, fullPitch, pitch * 2.3) - pitch);
  const expanded = items.map((i) => ({ ...i, x: i.x + (i.card - mid) * spread }));
  let dx = 0;
  if (!single && expanded.length > 0) {
    const minLeft = Math.min(...expanded.map((i) => i.x - i.width / 2));
    const maxRight = Math.max(...expanded.map((i) => i.x + i.width / 2));
    if (maxRight - minLeft <= bounds.right - bounds.left) {
      if (maxRight > bounds.right) dx = bounds.right - maxRight;
      else if (minLeft < bounds.left) dx = bounds.left - minLeft;
    }
  }
  const ordered = expanded.map((i) => ({ ...i, x: i.x + dx })).sort((a, b) => b.priority - a.priority);
  const hits = (i: RidgeLabel, x: number, y: number) =>
    placedObstacles.some(
      (b) =>
        x + i.width / 2 + 2 > b.left &&
        x - i.width / 2 - 2 < b.right &&
        y + 2 > b.top &&
        y - i.height - 2 < b.bottom,
    );
  let dy = 0;
  for (const i of ordered) {
    if (i.y + dy - i.height < bounds.top) {
      dy = Math.max(dy, bounds.top + i.height - i.y);
    }
    for (const b of placedObstacles) {
      if (!i.priority && b.top > bounds.top + 4) continue;
      if (
        i.x + i.width / 2 + 2 > b.left &&
        i.x - i.width / 2 - 2 < b.right &&
        i.y + dy + 2 > b.top &&
        i.y + dy - i.height - 2 < b.bottom
      )
        dy = Math.max(dy, b.bottom + 3 + i.height - i.y);
    }
  }
  for (const i of ordered) {
    let x = i.x;
    const y = i.y + dy;
    if (i.priority) {
      // Hover and selection can be adjacent at the foreshortened end of an orbit.
      const dir = i.card < ordered[0]!.card ? -1 : 1;
      while (hits(i, x, y) && Math.abs(i.x - x) < bounds.right - bounds.left) x += dir * 2;
    } else if (
      hits(i, x, y) ||
      x - i.width / 2 < bounds.left ||
      x + i.width / 2 > bounds.right ||
      y - i.height < bounds.top
    )
      continue;
    placed.set(i.card, { x, y });
    placedObstacles.push({ left: x - i.width / 2, right: x + i.width / 2, top: y - i.height, bottom: y });
  }
  return placed;
}
