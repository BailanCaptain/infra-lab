export type LabelRect = { x: number; y: number; width: number; height: number };

export function placeSceneLabel(wanted: LabelRect, occupied: LabelRect[], bounds: LabelRect): LabelRect {
  const gap = 6;
  const clamp = (x: number, y: number): LabelRect => ({
    ...wanted,
    x:
      bounds.width >= wanted.width
        ? Math.max(bounds.x, Math.min(x, bounds.x + bounds.width - wanted.width))
        : bounds.x + (bounds.width - wanted.width) / 2,
    y:
      bounds.height >= wanted.height
        ? Math.max(bounds.y, Math.min(y, bounds.y + bounds.height - wanted.height))
        : bounds.y + (bounds.height - wanted.height) / 2,
  });
  const clear = (a: LabelRect) =>
    occupied.every(
      (b) =>
        a.x + a.width + gap <= b.x ||
        a.x >= b.x + b.width + gap ||
        a.y + a.height + gap <= b.y ||
        a.y >= b.y + b.height + gap,
    );
  const origin = clamp(wanted.x, wanted.y);
  if (clear(origin)) return origin;
  const candidates: LabelRect[] = [];
  for (const r of occupied) {
    const left = r.x - wanted.width - gap,
      right = r.x + r.width + gap;
    const top = r.y - wanted.height - gap,
      bottom = r.y + r.height + gap;
    candidates.push(
      clamp(left, origin.y),
      clamp(right, origin.y),
      clamp(origin.x, top),
      clamp(origin.x, bottom),
    );
    for (const x of [left, right]) for (const y of [top, bottom]) candidates.push(clamp(x, y));
  }
  const distance = (r: LabelRect) => (r.x - origin.x) ** 2 + (r.y - origin.y) ** 2;
  candidates.sort((a, b) => distance(a) - distance(b));
  const nearest = candidates.find(clear);
  if (nearest) return nearest;
  // A narrow or nearly frontal view may need a free slot farther from the projected anchor.
  for (let radius = 12; radius < Math.max(bounds.width, bounds.height); radius += 12) {
    for (const [dx, dy] of [
      [0, -1],
      [0, 1],
      [-1, 0],
      [1, 0],
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      const candidate = clamp(origin.x + dx! * radius, origin.y + dy! * radius);
      if (clear(candidate)) return candidate;
    }
  }
  if (occupied.length > 0) {
    const lowest = Math.max(...occupied.map((r) => r.y + r.height));
    const highest = Math.min(...occupied.map((r) => r.y));
    const below = clamp(origin.x, lowest + gap);
    if (clear(below)) return below;
    const above = clamp(origin.x, highest - wanted.height - gap);
    if (clear(above)) return above;
  }
  return origin;
}
