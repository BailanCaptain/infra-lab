import type { RequestMetrics } from "@/sim/pareto/a3/workbenchRequestMetrics";

export const TRACK_HEIGHT = 16;
export function ganttGeometry(tracks: readonly Pick<RequestMetrics, "e2e">[], width: number) {
  const max = Math.max(1, ...tracks.map((t) => t.e2e));
  const magnitude = 10 ** Math.floor(Math.log10(max / 8));
  const step = [1, 2, 2.5, 5, 10].map((m) => magnitude * m).find((v) => max / v <= 10) ?? magnitude * 10;
  const count = Math.ceil(max / step);
  const domain = step * count;
  const x = (ms: number) => (width * ms) / domain;
  return {
    domain,
    x,
    ticks: Array.from({ length: count + 1 }, (_, i) => i * step),
    span: (start: number, end: number) => ({ x: x(start), width: x(end - start) }),
  };
}

/** Pack leaders in measured CSS pixels. Label placement never changes a time interval. */
export function placeLeaders(items: readonly { anchor: number; width: number }[], width: number, gap = 9) {
  // Form contiguous clusters and place each cluster around its mean anchor.
  // This keeps leader endpoints in the same order as the underlying segments.
  const placed: { anchor: number; row: number; left: number; width: number; cx: number }[] = [];
  let start = 0,
    row = 0;
  while (start < items.length) {
    let end = start,
      total = 0;
    while (end < items.length) {
      const length = total + (end === start ? 0 : gap) + Math.min(width, items[end]!.width);
      if (length > width) break;
      total = length;
      end++;
    }
    let previous = -gap;
    for (let i = start; i < end; i++) {
      const { anchor, width: w } = items[i]!,
        size = Math.min(w, width);
      let target = anchor - size / 2;
      let block = size;
      for (let j = i + 1; j < end; j++) {
        const next = items[j]!;
        if (next.anchor - next.width / 2 > target + block + gap) break;
        block += gap + next.width;
        target = Math.min(target, (anchor + next.anchor - block) / 2);
      }
      const left = Math.max(previous + gap, Math.min(target, width - total));
      placed.push({ anchor, row, left, width: size, cx: left + size / 2 });
      previous = left + size;
      total -= size + gap;
    }
    start = end;
    row++;
  }
  return placed;
}
