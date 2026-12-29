import type { ActId } from "./districts";

export const TOTAL_CHAPTERS = 40;

export const ACT_CHAPTER_RANGES: readonly (readonly [start: number, end: number])[] = [
  [1, 4],
  [5, 10],
  [11, 12],
  [13, 16],
  [17, 22],
  [23, 29],
  [30, 35],
  [36, 40],
];

export interface ProgressionState {
  unlockedChapter: number;
  completedChapters: readonly number[];
  freeRoam: boolean;
}

export const INITIAL_PROGRESSION: ProgressionState = {
  unlockedChapter: 1,
  completedChapters: [],
  freeRoam: false,
};

function clampChapter(ch: number): number {
  if (!Number.isFinite(ch)) return 1;
  return Math.max(1, Math.min(TOTAL_CHAPTERS, Math.trunc(ch)));
}

export function actForChapter(ch: number): ActId {
  const n = clampChapter(ch);
  for (let i = 0; i < ACT_CHAPTER_RANGES.length; i++) {
    const [start, end] = ACT_CHAPTER_RANGES[i]!;
    if (n >= start && n <= end) return (i + 1) as ActId;
  }
  return 8;
}

export function unlockedActFor(p: ProgressionState): ActId {
  return p.freeRoam ? 8 : actForChapter(p.unlockedChapter);
}

export function isChapterUnlocked(p: ProgressionState, ch: number): boolean {
  if (!Number.isInteger(ch) || ch < 1 || ch > TOTAL_CHAPTERS) return false;
  return p.freeRoam || ch <= p.unlockedChapter;
}

export function isChapterCompleted(p: ProgressionState, ch: number): boolean {
  return p.completedChapters.includes(ch);
}

export function isActUnlocked(p: ProgressionState, act: ActId | number): boolean {
  if (!Number.isInteger(act) || act < 1 || act > 8) return false;
  return p.freeRoam || act <= unlockedActFor(p);
}

export function completeChapter(
  p: ProgressionState,
  ch: number,
  options?: { readonly allowUnlockedAct?: boolean },
): { state: ProgressionState; newlyUnlockedChapter: number | null } {
  if (!Number.isInteger(ch) || ch < 1 || ch > TOTAL_CHAPTERS) {
    return { state: p, newlyUnlockedChapter: null };
  }
  const allowedInAct = Boolean(options?.allowUnlockedAct && isActUnlocked(p, actForChapter(ch)));
  if (!p.freeRoam && ch > p.unlockedChapter && !allowedInAct) {
    return { state: p, newlyUnlockedChapter: null };
  }
  const alreadyCompleted = p.completedChapters.includes(ch);
  const completedChapters = alreadyCompleted
    ? p.completedChapters
    : [...p.completedChapters, ch].sort((a, b) => a - b);

  let unlockedChapter = p.unlockedChapter;
  let newlyUnlockedChapter: number | null = null;
  if (ch === p.unlockedChapter && ch < TOTAL_CHAPTERS) {
    let next = ch + 1;
    while (next < TOTAL_CHAPTERS && completedChapters.includes(next)) {
      next += 1;
    }
    unlockedChapter = next;
    newlyUnlockedChapter = next;
  }

  if (alreadyCompleted && newlyUnlockedChapter === null) {
    return { state: p, newlyUnlockedChapter: null };
  }
  return {
    state: {
      unlockedChapter,
      completedChapters,
      freeRoam: p.freeRoam,
    },
    newlyUnlockedChapter,
  };
}

export function setFreeRoam(p: ProgressionState, freeRoam: boolean): ProgressionState {
  if (p.freeRoam === freeRoam) return p;
  return { ...p, freeRoam };
}

export function unlockUpToChapter(p: ProgressionState, ch: number): ProgressionState {
  const target = clampChapter(ch);
  if (target <= p.unlockedChapter) return p;
  return { ...p, unlockedChapter: target };
}

export function sanitizeProgression(raw: unknown): ProgressionState {
  if (!raw || typeof raw !== "object") return INITIAL_PROGRESSION;
  const obj = raw as Record<string, unknown>;
  const unlockedChapter = typeof obj.unlockedChapter === "number" ? clampChapter(obj.unlockedChapter) : 1;
  const completedSet = new Set<number>();
  if (Array.isArray(obj.completedChapters)) {
    for (const item of obj.completedChapters) {
      if (typeof item === "number" && Number.isInteger(item) && item >= 1 && item <= TOTAL_CHAPTERS) {
        completedSet.add(item);
      }
    }
  }
  const completedChapters = [...completedSet].sort((a, b) => a - b);
  const freeRoam = obj.freeRoam === true;
  return { unlockedChapter, completedChapters, freeRoam };
}
