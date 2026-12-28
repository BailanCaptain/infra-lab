import { intervalTrace } from "./chain";
import { mixedIntervals, shortIntervals } from "./examples";
import type { LessonTrace } from "./samples";

// Independent of the render clock. Re-evaluating a frame after seeking must
// reconstruct the same addresses, gate positions and experiment readouts.
export const shotSeconds = 5.2;
// The pond is wired in spatial order. Physical block IDs are non-contiguous.
export const blockAt = [0, 10, 2, 13, 7, 15, 6, 4, 8, 9, 1, 11, 12, 3, 14, 5] as const;
export const addresses = [4, 1, 3, 5] as const;
export const fragments = [0, 1, 2, 8, 9, 15] as const;
export const arrivals = [3, 5, 7, 10, 12, 13, 14] as const;
export const trials = [
  "lookup",
  "heads",
  "temperature",
  "reuse",
  "stream",
  "long",
  "buffer",
  "reduce",
  "partition",
  "dispatch",
  "pd",
  "startup",
  "paging",
  "prefix",
] as const;
export type Trial = (typeof trials)[number];
export type Sync = "ms" | "token";
export interface Branch {
  test: Trial;
  side: 0 | 1;
  ms: number;
  token: number;
  fraction: number;
}
export interface Study {
  act: number;
  chapter: number;
  phase: number;
  progress: number;
  branch?: Branch;
  lesson?: LessonTrace;
}
export const fraction = (t: number) => Math.min(1, Math.max(0, t));

function clock(intervals: readonly number[]) {
  let sum = 0;
  return intervals.map((value) => {
    sum += value;
    return sum;
  });
}
const step = (n: number, ms: number) => Array<number>(n).fill(ms);
// Teaching event durations. Sampled ITLs stay in ms, other traces use one
// illustrative ms per unit of work. Never interpret these as device timings.
const schedules: Record<Trial, readonly [number[], number[]]> = {
  lookup: [[3], [1]],
  heads: [[8], [2]],
  temperature: [[1], [1]],
  reuse: [
    [4, 5, 6, 7],
    [4, 1, 1, 1],
  ],
  stream: [
    [1, 1, 1, 1],
    [1, 2, 0, 1],
  ],
  long: [shortIntervals, mixedIntervals],
  buffer: [
    [6, 6, 6],
    [6, 3, 3],
  ],
  reduce: [
    [1, 1],
    [1, 0],
  ],
  partition: [
    [1, 1, 1, 1],
    [2, 2, 2, 2],
  ],
  dispatch: [
    [1, 1],
    [1, 2],
  ],
  pd: [
    [2, 5, 1, 1],
    [2, 1, 1, 1],
  ],
  startup: [
    [1, 1, 1, 1],
    [1, 1, 1, 1],
  ],
  paging: [step(7, 2), step(7, 1)],
  prefix: [
    [2, 2, 1],
    [1, 1, 1],
  ],
};
const timelines = new Map(trials.map((test) => [test, schedules[test].map(clock)]));
export function align(test: Trial, sync: Sync, progress: number): [Branch, Branch] {
  const [a, b] = timelines.get(test)! as [number[], number[]];
  const duration = Math.max(a.at(-1)!, b.at(-1)!);
  const read = (events: number[], side: 0 | 1): Branch => {
    const p = fraction(progress);
    const index = p * events.length;
    const i = Math.min(events.length - 1, Math.floor(index));
    const from = events[i - 1] ?? 0;
    const ms = sync === "ms" ? p * duration : from + (events[i]! - from) * (index - i);
    let token = 0;
    if (sync === "token") token = Math.floor(index + 1e-9);
    else while (token < events.length && ms + 1e-9 >= events[token]!) token++;
    // The token cursor chooses the event. Interpolate the apparatus on
    // that event's *physical* clock even when its duration is irregular.
    return { test, side, ms, token, fraction: fraction(ms / events.at(-1)!) };
  };
  return [read(a, 0), read(b, 1)];
}

const beat3SharedPool = [1, 2, 3, 4, 5, 7, 8, 9, 10, 12, 13, 14, 15] as const;

export function referenceCount(s: Study) {
  if (s.branch?.test === "prefix") return s.branch.side === 0 ? 1 : s.progress >= 0.5 ? 2 : 1;
  if (s.act === 5 && s.phase >= 3 && !s.branch) return 2;
  return s.progress >= 0.5 ? 2 : 1;
}
export function pageRefsFromPool(s: Study | undefined, id: number, pool: Uint8Array) {
  if (!s || s.act !== 5) return 1;
  if (!pool[id]) return 0;
  if (id === 1 || id === 4) {
    if (s.phase === 1 || s.branch?.test === "prefix") return referenceCount(s);
    if (s.phase >= 3 && !s.branch) return 2;
  }
  return 1;
}
export function pageRefs(s: Study | undefined, id: number) {
  if (!s || s.act !== 5) return 1;
  return pageRefsFromPool(s, id, poolState(s));
}
// One iteration boundary releases B. D enters on the next admission
// check, after the block and token budgets have both been re-evaluated.
export const turnover = { exit: 0.37, admit: 0.61 };
export function turnoverAt(p: number) {
  return p < turnover.exit ? "B" : p < turnover.admit ? "free" : "D";
}
export function fillPoolState(s: Study, cells: Uint8Array): Uint8Array {
  cells.fill(0);
  const p = s.progress;
  if (s.branch?.test === "paging") {
    for (const id of fragments) cells[id] = 1;
    const count = s.branch.side * s.branch.token;
    for (let i = 0; i < count; i++) cells[arrivals[i]!] = 1;
    return cells;
  }
  if (s.branch?.test === "prefix") {
    cells[0] = cells[4] = cells[1] = cells[3] = 1;
    if (p >= 0.5 && referenceCount(s) === 1) cells[6] = cells[7] = 1;
    if (p >= 0.69) cells[addresses[3]] = 1;
    return cells;
  }
  switch (s.phase) {
    case 0: {
      for (const id of fragments) cells[id] = 1;
      const count = Math.min(arrivals.length, Math.floor(p * 8));
      for (let i = 0; i < count; i++) cells[arrivals[i]!] = 1;
      break;
    }
    case 1:
      cells[0] = cells[4] = cells[1] = cells[3] = 1;
      if (p >= 0.5 && referenceCount(s) === 1) cells[6] = cells[7] = 1;
      if (p >= 0.69) cells[addresses[3]] = 1;
      break;
    case 2:
      cells[2] = cells[4] = cells[7] = 1;
      if (turnoverAt(p) !== "free") cells[10] = 1;
      if (p > 0.66) cells[13] = 1;
      break;
    default:
      if (!s.branch && !s.lesson) {
        for (const id of beat3SharedPool) cells[id] = 1;
      } else {
        cells.fill(1, 0, Math.min(16, 2 + 2 * Math.floor(p * 8)));
      }
  }
  return cells;
}
export function poolState(s: Study) {
  return fillPoolState(s, new Uint8Array(16));
}

export function mechanismTime(s: Study) {
  const p = s.progress;
  if (s.act === 5) {
    // The pair meets the stamp once at p=.5. One cycle lasts four seconds.
    if (s.phase === 1) return 4 * (p + 0.31);
    if (s.phase === 3) {
      const { index, within } = intervalTrace(s);
      return (index + within) * 0.48;
    }
  }
  return (s.phase + p) * shotSeconds;
}
