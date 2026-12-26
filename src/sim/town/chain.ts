import type { Study } from "./demonstration";
import {
  attentionScores,
  attentionWeights,
  candidates,
  logits,
  mixedIntervals,
  shortIntervals,
  softmax,
} from "./examples";

export const tokens = ["我", "喜欢", "猫"];
export const ids = [1516, 9942, 4081];
export const embedding = [
  [0.6, -0.3, 0.8, 0.2, -0.5, 0.4],
  [0.9, 0.5, -0.2, 0.7, 0.3, -0.6],
  [-0.4, 0.8, 0.5, -0.3, 0.9, 0.2],
];
export const weights = [
  [0.5, -0.2, 0.7, 0.1],
  [-0.3, 0.8, 0.2, 0.6],
  [0.6, 0.1, -0.4, 0.5],
  [0.2, 0.7, 0.3, -0.3],
  [-0.5, 0.4, 0.8, 0.2],
  [0.4, -0.6, 0.2, 0.7],
];
export const output = embedding.map((row) =>
  weights[0]!.map((_, col) => row.reduce((sum, x, i) => sum + x * weights[i]![col]!, 0)),
);
export const maskedAttention = attentionScores.map((_, i) =>
  i === attentionScores.length - 1 ? attentionWeights : softmax(attentionScores.slice(0, i + 1)),
);
export function temperature(s: Study) {
  if (s.branch?.test === "temperature") return s.branch.side ? 1.3 : 0.2;
  if (s.phase !== 1) return 1;
  return 0.2 + 1.1 * s.progress;
}
export function percentages(s: Study) {
  const t = temperature(s);
  return t === 1 ? candidates.map((c) => c.probability) : softmax(logits, t);
}
export function intervalTrace(s: Study) {
  const intervals = s.branch?.side === 0 ? shortIntervals : mixedIntervals;
  const cursor = s.progress * intervals.reduce((a, b) => a + b, 0);
  let elapsed = 0,
    index = 0;
  while (index < intervals.length - 1 && cursor >= elapsed + intervals[index]! - 1e-8)
    elapsed += intervals[index++]!;
  return { intervals, index, cursor, elapsed, within: (cursor - elapsed) / intervals[index]! };
}
// Three equal tiles. Double buffering frees the next input stage after the
// previous DMA, not before the same tile's compute and write dependencies.
export function pipeline(overlap: boolean) {
  const lanes = [3, 2, 1],
    tiles = [0, 1, 2];
  return lanes.map((duration, lane) =>
    tiles.map((i) => {
      const start = i * (overlap ? 3 : 6) + lanes.slice(0, lane).reduce((a, b) => a + b, 0);
      return { start, end: start + duration };
    }),
  );
}
