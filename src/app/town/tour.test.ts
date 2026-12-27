import { describe, expect, it, vi } from "vitest";
import { mainSite } from "../../content/town/catalogue";
import { acts } from "../../content/town/course";
import { shotSeconds } from "../../sim/town/demonstration";
import { INITIAL_PROGRESSION } from "../../sim/town/progression";
import { progressKey, restore } from "./progress";
import { duration, isPlaying, Tour } from "./tour";

describe("原版动画的单一播放时钟与方案 A 循序进度", () => {
  it("新访客默认出生在 #01，循序点亮章节并支持老手自由探索开关", () => {
    const tour = new Tour();
    expect(tour.get().chapter).toBe(1);
    expect(tour.get().progression).toEqual({
      unlockedChapter: 1,
      completedChapters: [],
      freeRoam: false,
    });

    const onUnlock = vi.fn();
    tour.onChapterUnlocked = onUnlock;

    // Cannot skip ahead before unlocking #01
    tour.markChapterCompleted(3);
    expect(tour.get().progression.unlockedChapter).toBe(1);
    expect(onUnlock).not.toHaveBeenCalled();

    // Inspecting/pinning a journal card (fly/probe) or locating without playback (visit(1, false))
    // must NOT auto-complete #01 (P1-11)
    tour.fly(mainSite(1));
    tour.probe(mainSite(1).probe, true);
    tour.visit(1, false);
    expect(tour.get().progression.completedChapters).toEqual([]);
    expect(tour.get().progression.unlockedChapter).toBe(1);
    expect(onUnlock).not.toHaveBeenCalled();

    // Starting playback via toggle() completes #01 and unlocks #02
    tour.toggle();
    expect(tour.get().progression.unlockedChapter).toBe(2);
    expect(tour.get().progression.completedChapters).toEqual([1]);
    expect(onUnlock).toHaveBeenCalledWith(1, 2);

    // Repeating #01 is idempotent and does not re-fire toast
    tour.markChapterCompleted(1);
    expect(onUnlock).toHaveBeenCalledTimes(1);

    // Toggle Free-Roam on & off preserves earned progress
    tour.toggleFreeRoam();
    expect(tour.get().progression.freeRoam).toBe(true);
    tour.toggleFreeRoam();
    expect(tour.get().progression.freeRoam).toBe(false);
    expect(tour.get().progression.unlockedChapter).toBe(2);

    // Deep link unlocks freeRoam without losing completedChapters
    tour.unlockForDeepLink(18);
    expect(tour.get().progression.freeRoam).toBe(true);
    expect(tour.get().progression.unlockedChapter).toBe(18);

    // resetProgression cleanly returns to #01 Headwaters in sequential mode
    tour.visit(18, true);
    tour.resetProgression();
    expect(tour.get().chapter).toBe(1);
    expect(tour.get().mode).toBe("walk");
    expect(tour.get().main).toEqual({ time: 0, playing: false });
    expect(tour.get().panel).toBeNull();
    expect(tour.get().pin).toBeNull();
    expect(tour.get().progression).toEqual(INITIAL_PROGRESSION);
  });

  it("存档键升至 v2，彻底隔离旧 v1 #18 默认档并保留旧访幕统计", () => {
    expect(progressKey).toBe("infra-lab:water-town:v2");
    const store = new Map<string, string>([
      ["infra-lab:water-town:v1", JSON.stringify({ chapter: 18, seen: [5], main: 6 })],
      ["infra-lab:visited-acts:v5", JSON.stringify([2, 8])],
    ]);
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      },
    });
    try {
      const restored = restore();
      expect(restored.chapter).toBe(1);
      expect(restored.progression).toEqual(INITIAL_PROGRESSION);
      expect(restored.seen).toEqual([2, 8]);
    } finally {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: prevStorage,
      });
    }
  });

  it("逐步直达 31 个镜头，按幕首步骤选院，无效步回到本幕开头", () => {
    const tour = new Tour();
    for (const a of acts) {
      for (const [phase, step] of a.steps.entries()) {
        tour.visitStep(a.act, phase);
        expect(tour.read()[0]).toMatchObject({ act: a.act, phase, chapter: step.chapters[0], progress: 0 });
        expect(isPlaying(tour.get())).toBe(false);
      }
      for (const phase of [-1, 1.5, Number.NaN, a.steps.length]) {
        tour.visitStep(a.act, phase);
        expect(tour.get().chapter).toBe(a.steps[0]!.chapters[0]);
        expect(tour.get().main.time).toBe(0);
      }
    }
  });

  it("连播模式贯通八幕 31 步推演，跨幕保留剩余时间，放完停在末帧", () => {
    const tour = new Tour();
    tour.start(true);
    const shown: string[] = [];
    let elapsed = 0;
    while (elapsed < 165 && isPlaying(tour.get())) {
      const { act, phase } = tour.read()[0]!;
      const key = `${act}.${phase}`;
      if (key !== shown.at(-1)) shown.push(key);
      tour.advance(0.087);
      elapsed += 0.087;
    }
    expect(shown).toEqual(acts.flatMap((a) => a.steps.map((_, i) => `${a.act}.${i}`)));
    expect(elapsed).toBeGreaterThanOrEqual(31 * shotSeconds);
    expect(elapsed).toBeLessThan(31 * shotSeconds + 0.087);
    expect(tour.get().seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(tour.get().main).toEqual({ time: 4 * shotSeconds, playing: false });
    expect(tour.advance(0.05)).toBe(false);
  });

  it("单幕、推演、对照、专题、钉住与详解各自保留停点", () => {
    const tour = new Tour();
    tour.playAct(3);
    const end = duration(tour.get());
    const finish = () => {
      tour.advance(duration(tour.get()));
      expect(isPlaying(tour.get())).toBe(false);
      expect(tour.get().chapter).toBe(12);
      expect(tour.get().main.time).toBe(end);
    };
    finish();
    tour.toggle();
    finish();
    tour.compare();
    tour.advance(shotSeconds);
    expect(tour.get().trial?.time).toBe(shotSeconds);
    tour.escape();
    expect(tour.get().main.time).toBe(end);
    tour.toggle();
    tour.panel("details");
    expect(tour.advance(1)).toBe(false);
    expect(tour.get().main.time).toBe(0);
    tour.close();
    tour.probe(mainSite(11).probe, true);
    finish();
    expect(tour.get().pin?.chapter).toBe(11);
    tour.close();
    tour.openLesson("hardware");
    tour.toggle();
    finish();
    tour.resume();
    expect(tour.get().main.time).toBe(end);
  });
});
