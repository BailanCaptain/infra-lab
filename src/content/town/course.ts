import {
  align,
  fraction,
  type Study,
  type Sync,
  shotSeconds,
  type Trial,
  trials,
} from "../../sim/town/demonstration";
import type { ActId } from "../../sim/town/districts";
import course from "./courseData.json" with { type: "json" };

export const acts = course.acts;
export const chapters = acts.flatMap((a) => a.stops.map((stop) => ({ ...stop, act: a.act })));
export type Chapter = (typeof chapters)[number];
export type Act = (typeof acts)[number];
export type Step = Act["steps"][number];
export type Comparison = (typeof course.comparisons)[number];
export const comparisons = course.comparisons;
export const steps = acts.flatMap((a) => a.steps);
export const chapterAt = (n: number) => chapters[n - 1]!;
export const actAt = (n: number) => acts[n - 1]!;

/**
 * 1 Act = 1 Flagship Contraption Show: each Act anchors its single in-world
 * flagship animation on one centerpiece apparatus inside that Act's Enclave.
 */
export const ACT_CENTERPIECE_CHAPTERS: Readonly<Record<ActId, number>> = {
  1: 2,
  2: 5,
  3: 12,
  4: 13,
  5: 18,
  6: 28,
  7: 30,
  8: 37,
};

function clampActId(act: number): ActId {
  return Math.max(1, Math.min(8, Math.trunc(act))) as ActId;
}

export function actCenterpieceChapter(act: number): number {
  return ACT_CENTERPIECE_CHAPTERS[clampActId(act)];
}

export function actCinemaPhaseCount(act: number): number {
  return actAt(clampActId(act)).steps.length;
}

export function actDurationSec(act: number): number {
  return actCinemaPhaseCount(act) * shotSeconds;
}

export function actBeatSplit(act: number): readonly [number, number] {
  return actCinemaPhaseCount(act) === 4 ? [0.25, 0.75] : [1 / 3, 2 / 3];
}

export function actProgressAtTime(act: number, timeSec: number): number {
  const total = actDurationSec(act);
  return total > 0 ? fraction(timeSec / total) : 0;
}

export function actPhaseAt(
  act: number,
  u: number,
): { readonly phase: number; readonly localProgress: number; readonly beatIndex: 0 | 1 | 2 } {
  const count = actCinemaPhaseCount(act);
  const [b1, b2] = actBeatSplit(act);
  const clamped = fraction(u);
  const scaled = clamped * count;
  const phase = Math.min(count - 1, Math.max(0, Math.floor(scaled)));
  const localProgress = phase === count - 1 && clamped >= 1 ? 1 : fraction(scaled - phase);
  const beatIndex: 0 | 1 | 2 = clamped < b1 - 1e-6 ? 0 : clamped < b2 - 1e-6 ? 1 : 2;
  return { phase, localProgress, beatIndex };
}

export function actStepStartProgress(act: number, stepOneBased: number): number {
  const count = actCinemaPhaseCount(act);
  if (!Number.isFinite(stepOneBased) || stepOneBased < 1 || stepOneBased > count) return 0;
  return (Math.trunc(stepOneBased) - 1) / count;
}

export function flagshipStudyAt(act: number, timeSec: number): Study {
  const safeAct = clampActId(act);
  const u = actProgressAtTime(safeAct, timeSec);
  const { phase, localProgress } = actPhaseAt(safeAct, u);
  return {
    act: safeAct,
    chapter: actCenterpieceChapter(safeAct),
    phase,
    progress: localProgress,
  };
}

export function actPrimaryTrials(act: number): readonly Trial[] {
  const safeAct = clampActId(act);
  const seen = new Set<Trial>();
  for (let i = 0; i < actCinemaPhaseCount(safeAct); i++) {
    for (const t of trialsAt(safeAct, i)) seen.add(t);
  }
  return [...seen];
}
export function chapterStep(chapter: number) {
  const stop = chapterAt(chapter);
  return actAt(stop.act).steps.findIndex((step) => step.chapters.includes(chapter));
}
export const pageTrial: Comparison = {
  name: "按需分页",
  title: "空位足够，为什么请求还在等？",
  cases: ["连续预留 · 最大空段 5", "按需分页 · 跳接 7 块"],
  caption: "请求需要连续的 7 个逻辑块。物理地址可以分开，块表保持逻辑顺序。",
  subtitle:
    "旧分配器有 20 个槽，空段为 5、5、4。左右只展示前 16 个物理地址，末段未画进池中。按需分页消除了这次外部碎片，块尾仍可能有内部碎片。",
};
export const prefixTrial: Comparison = {
  name: "前缀共享",
  title: "第二条请求到达时，哪些块可以留下？",
  cases: ["重算前 256 词", "复用两块 · ref 1 → 2"],
  caption: "两个前缀块各自增加一次引用。不同后缀写入各自的新块。",
  subtitle:
    "两条请求具有相同的缓存身份、完整前缀和独立后缀。只在已计算的完整物理块上复用，两条请求都释放后才可回收。",
};
export function trialsAt(act: number, i: number): Trial[] {
  const base = trials[actAt(act).steps[i]!.comparison]!;
  if (act === 5 && i < 2) return [i === 0 ? "paging" : "prefix", base];
  return [base];
}
export function contrast(test: Trial) {
  if (test === "paging") return pageTrial;
  if (test === "prefix") return prefixTrial;
  return comparisons[trials.indexOf(test)]!;
}
export function atTime(time: number, length: number) {
  const current = Math.min(length - 1, Math.max(0, Math.floor(time / shotSeconds)));
  return { phase: current, progress: fraction(time / shotSeconds - current) };
}

// The chapter selection is sticky while replaying a step shared by several
// courtyards. Clock state is kept separately for a comparison or a short course.
export function mainStudy(chapter: number, time: number): Study {
  const act = chapterAt(chapter).act;
  const a = actAt(act);
  const { phase, progress } = atTime(time, a.steps.length);
  const sites = a.steps[phase]!.chapters;
  return { act, phase, progress, chapter: sites.includes(chapter) ? chapter : sites[0]! };
}
export interface ComparisonClock {
  test: Trial;
  sync: Sync;
  time: number;
  playing: boolean;
}
// A comparison may be opened from any chapter in that act. Point the
// lenses at the apparatus that runs this particular experiment.
const trialSites: Record<Trial, readonly [number, number]> = {
  lookup: [3, 3],
  heads: [7, 7],
  temperature: [11, 11],
  reuse: [14, 14],
  stream: [16, 16],
  long: [20, 20],
  buffer: [28, 28],
  reduce: [30, 30],
  partition: [31, 32],
  dispatch: [33, 34],
  pd: [35, 35],
  startup: [37, 37],
  paging: [18, 18],
  prefix: [21, 21],
};
export function compare(base: Study, clock: ComparisonClock): [Study, Study] {
  const [a, b] = align(clock.test, clock.sync, clock.time / shotSeconds);
  const scene = (branch: typeof a) => {
    const chapter = trialSites[clock.test][branch.side];
    return {
      ...base,
      chapter,
      act: chapterAt(chapter).act,
      phase: chapterStep(chapter),
      branch,
      progress: branch.fraction,
    };
  };
  return [scene(a), scene(b)];
}
