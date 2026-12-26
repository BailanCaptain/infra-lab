import { describe, expect, it, vi } from "vitest";
import { advance, community, isPatrolWarm, preparePatrol, warmPatrolIdle } from "./community";
import { actOf } from "./equipment";
import {
  ACT_CHAPTER_RANGES,
  actForChapter,
  completeChapter,
  INITIAL_PROGRESSION,
  isActUnlocked,
  isChapterCompleted,
  isChapterUnlocked,
  sanitizeProgression,
  setFreeRoam,
  TOTAL_CHAPTERS,
  unlockedActFor,
  unlockUpToChapter,
} from "./progression";
import { makeWorld } from "./world";

describe("方案 A 顺序解锁与老手自由探索状态机 (progression)", () => {
  it("8 幕章节范围完整覆盖 #01..#40 且与 actOf(1..40) 严格一致", () => {
    expect(TOTAL_CHAPTERS).toBe(40);
    expect(ACT_CHAPTER_RANGES).toHaveLength(8);
    let expected = 1;
    for (let i = 0; i < ACT_CHAPTER_RANGES.length; i++) {
      const [start, end] = ACT_CHAPTER_RANGES[i]!;
      expect(start).toBe(expected);
      for (let ch = start; ch <= end; ch++) {
        expect(actForChapter(ch)).toBe(i + 1);
        expect(actForChapter(ch)).toBe(actOf(ch));
      }
      expected = end + 1;
    }
    expect(expected).toBe(TOTAL_CHAPTERS + 1);
  });

  it("初始状态仅解锁 #01 与第 1 幕，禁止跳章点亮，按序点亮逐章推进至 #40", () => {
    let p = INITIAL_PROGRESSION;
    expect(p).toEqual({ unlockedChapter: 1, completedChapters: [], freeRoam: false });
    expect(unlockedActFor(p)).toBe(1);
    expect(isChapterUnlocked(p, 1)).toBe(true);
    expect(isChapterUnlocked(p, 2)).toBe(false);
    expect(isActUnlocked(p, 1)).toBe(true);
    expect(isActUnlocked(p, 2)).toBe(false);

    // Locked future chapter cannot be completed while freeRoam is false
    const blocked = completeChapter(p, 2);
    expect(blocked.newlyUnlockedChapter).toBeNull();
    expect(blocked.state).toBe(p);

    // Completing chapters 1..4 unlocks #5 and transitions unlockedActFor from Act 1 -> Act 2
    for (let ch = 1; ch <= 4; ch++) {
      const res = completeChapter(p, ch);
      expect(res.newlyUnlockedChapter).toBe(ch + 1);
      p = res.state;
      expect(isChapterCompleted(p, ch)).toBe(true);
    }
    expect(p.unlockedChapter).toBe(5);
    expect(unlockedActFor(p)).toBe(2);
    expect(isActUnlocked(p, 2)).toBe(true);
    expect(isActUnlocked(p, 3)).toBe(false);

    // Re-completing an already completed chapter is idempotent
    const repeat = completeChapter(p, 1);
    expect(repeat.newlyUnlockedChapter).toBeNull();
    expect(repeat.state).toBe(p);

    // Complete all remaining chapters up to #40 (no #41 overflow)
    for (let ch = 5; ch <= TOTAL_CHAPTERS; ch++) {
      const res = completeChapter(p, ch);
      expect(res.newlyUnlockedChapter).toBe(ch < TOTAL_CHAPTERS ? ch + 1 : null);
      p = res.state;
    }
    expect(p.unlockedChapter).toBe(40);
    expect(p.completedChapters).toHaveLength(40);
    expect(unlockedActFor(p)).toBe(8);
  });

  it("老手自由探索开关一键解锁全 8 幕与全部 40 章，并支持跳章完成记录", () => {
    const free = setFreeRoam(INITIAL_PROGRESSION, true);
    expect(unlockedActFor(free)).toBe(8);
    expect(isActUnlocked(free, 8)).toBe(true);
    expect(isChapterUnlocked(free, 40)).toBe(true);

    const jumped = completeChapter(free, 18);
    expect(jumped.newlyUnlockedChapter).toBeNull();
    expect(isChapterCompleted(jumped.state, 18)).toBe(true);
    expect(jumped.state.unlockedChapter).toBe(1);

    const deep = unlockUpToChapter(INITIAL_PROGRESSION, 20);
    expect(deep.unlockedChapter).toBe(20);
    expect(unlockedActFor(deep)).toBe(5);

    expect(
      sanitizeProgression({ unlockedChapter: 99, completedChapters: [0, 3, 3, 18, 99], freeRoam: true }),
    ).toEqual({
      unlockedChapter: 40,
      completedChapters: [3, 18],
      freeRoam: true,
    });
    expect(sanitizeProgression(null)).toEqual(INITIAL_PROGRESSION);
  });

  it("首屏空闲帧异步预热巡逻回路：advance() 预热前绝不阻塞同步建图，warmPatrolIdle 支持卸载取消", () => {
    vi.useFakeTimers();
    try {
      const freshWorld = makeWorld();
      const state = community();
      expect(isPatrolWarm(freshWorld)).toBe(false);

      // Stepping before warmup must NOT synchronously compute patrol circuits
      advance(freshWorld, state, 0.1, 0, 0);
      expect(isPatrolWarm(freshWorld)).toBe(false);

      // Cancelling before timer fires prevents work on unmounted worlds
      const cancel = warmPatrolIdle(freshWorld);
      cancel();
      vi.advanceTimersByTime(300);
      expect(isPatrolWarm(freshWorld)).toBe(false);

      // Scheduling warmup without cancelling builds patrol in idle timer
      warmPatrolIdle(freshWorld);
      vi.advanceTimersByTime(200);
      expect(isPatrolWarm(freshWorld)).toBe(true);
      expect(preparePatrol(freshWorld).length).toBeGreaterThan(20);
    } finally {
      vi.useRealTimers();
    }
  });
});
