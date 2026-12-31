import { describe, expect, it, vi } from "vitest";
import { mainSite } from "../../content/town/catalogue";
import {
  ACT_CENTERPIECE_CHAPTERS,
  actCenterpieceChapter,
  actDurationSec,
  acts,
  chapterStep,
} from "../../content/town/course";
import { stationForChapter } from "../../content/town/npcCatalog";
import { shotSeconds } from "../../sim/town/demonstration";
import type { ActId } from "../../sim/town/districts";
import { INITIAL_PROGRESSION, unlockedActFor } from "../../sim/town/progression";
import type { TownStage } from "../../viz2d/town/stage";
import { progressKey, remember, restore } from "./progress";
import { duration, hasFilm, isPlaying, Tour } from "./tour";

function attachStageSpy(tour: Tour) {
  const select = vi.fn();
  const frameEnclave = vi.fn();
  const invalidate = vi.fn();
  const pause = vi.fn();
  const setProgression = vi.fn();
  const bookmark = vi.fn(() => vi.fn());
  tour.stage = {
    select,
    frameEnclave,
    invalidate,
    pause,
    setProgression,
    bookmark,
  } as unknown as TownStage;
  return { select, frameEnclave, invalidate, pause, setProgression };
}

describe("一幕一主动画单一连续时钟、零切镜推演与像素 RPG 互动状态机", () => {
  it("逐幕交谈即点亮 40 章，同幕倒序拜访、合站、重访都不会卡住下一站与渡口", () => {
    const tour = new Tour();
    const { setProgression } = attachStageSpy(tour);
    const unlocked = vi.fn();
    tour.onChapterUnlocked = unlocked;
    tour.openNpc(stationForChapter(5).id);
    expect(tour.activeNpcId()).toBeNull();
    for (const act of acts) {
      expect(unlockedActFor(tour.get().progression)).toBe(act.act);
      for (const stop of [...act.stops].reverse()) {
        const npc = stationForChapter(stop.num);
        tour.openNpc(npc.id, stop.num);
        expect(tour.get().chapter).toBe(stop.num);
        expect(tour.get().progression.completedChapters).toEqual(
          expect.arrayContaining([...npc.spineChapters]),
        );
        tour.escape();
        tour.openNpc(npc.id);
        tour.closeNpc();
      }
      const next = Math.min(act.act + 1, 8);
      expect(setProgression).toHaveBeenLastCalledWith(next, false);
    }
    expect(unlocked).toHaveBeenCalledTimes(40);
    expect(tour.get().progression.completedChapters).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
  });

  it.each([
    [2, 1],
    [4, 1],
    [18, 5],
  ] as const)("铭牌和设备手账均拦截未解锁的 #%i，并提示所属第 %i 幕", (chapter, act) => {
    const tour = new Tour();
    const { select } = attachStageSpy(tour);
    const locked = vi.fn();
    tour.onLockedBoundary = locked;
    const probe = mainSite(chapter).probe;
    tour.probe(probe, false);
    expect(tour.get().hover).toBe(probe);
    expect(locked).not.toHaveBeenCalled();
    tour.probe(null, false);
    tour.probe(probe, true);
    expect(locked).toHaveBeenCalledExactlyOnceWith(act);
    tour.showBuilding(chapter);
    expect(locked).toHaveBeenCalledTimes(2);
    expect(locked).toHaveBeenLastCalledWith(act);
    expect(tour.get()).toMatchObject({ panel: null, pin: null, progression: INITIAL_PROGRESSION });
    expect(select).not.toHaveBeenCalled();

    tour.setFreeRoam(true);
    tour.showBuilding(chapter);
    expect(tour.get().pin).toBe(probe);
    tour.close();
    tour.probe(probe, true);
    expect(tour.get().pin).toBe(probe);
    tour.setFreeRoam(false);
    expect(tour.get()).toMatchObject({ panel: null, pin: null });
    expect(locked).toHaveBeenCalledTimes(2);
  });

  it("解锁后铭牌、设备和临时深链均可查看手账，不额外推进主线", () => {
    const tour = new Tour();
    tour.markChapterCompleted(1);
    const probe = mainSite(2).probe;
    tour.showBuilding(2);
    expect(tour.get().pin).toBe(probe);
    tour.close();
    tour.probe(probe, true);
    expect(tour.get()).toMatchObject({ panel: "probe", pin: probe });
    tour.unlockForDeepLink(18);
    tour.probe(mainSite(18).probe, true);
    expect(tour.get().pin?.chapter).toBe(18);
    tour.exitDeepLinkScope();
    expect(tour.get()).toMatchObject({
      panel: null,
      pin: null,
      progression: { unlockedChapter: 2, completedChapters: [1], freeRoam: false },
    });
  });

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

    tour.markChapterCompleted(3);
    expect(tour.get().progression.unlockedChapter).toBe(1);
    expect(onUnlock).not.toHaveBeenCalled();

    // Inspecting/pinning or locating without playback must NOT auto-complete #01
    tour.fly(mainSite(1));
    tour.probe(mainSite(1).probe, true);
    tour.visit(1, false);
    expect(tour.get().progression.completedChapters).toEqual([]);
    expect(tour.get().progression.unlockedChapter).toBe(1);
    expect(onUnlock).not.toHaveBeenCalled();

    // Starting playback on an unlocked chapter (#01) via toggle() completes #01 and unlocks #02
    tour.toggle();
    expect(tour.get().progression.unlockedChapter).toBe(2);
    expect(tour.get().progression.completedChapters).toEqual([1]);
    expect(onUnlock).toHaveBeenCalledWith(1, 2);

    // P1-2 regression: playAct on a locked centerpiece chapter + repeated toggle() must NOT cheese earlier chapters
    const act1Cheese = new Tour();
    act1Cheese.playAct(1, { play: true });
    expect(act1Cheese.get().progression.completedChapters).toEqual([]);
    expect(act1Cheese.get().progression.unlockedChapter).toBe(1);

    const act6Tour = new Tour({
      ...tour.get(),
      progression: {
        unlockedChapter: 23,
        completedChapters: Array.from({ length: 22 }, (_, i) => i + 1),
        freeRoam: false,
      },
    });
    act6Tour.playAct(6, { play: true });
    for (let i = 0; i < 6; i++) {
      act6Tour.toggle();
      act6Tour.toggle();
    }
    expect(act6Tour.get().progression.unlockedChapter).toBe(23);
    expect(act6Tour.get().progression.completedChapters).toHaveLength(22);

    tour.markChapterCompleted(1);
    expect(onUnlock).toHaveBeenCalledTimes(1);

    tour.toggleFreeRoam();
    expect(tour.get().progression.freeRoam).toBe(true);
    tour.toggleFreeRoam();
    expect(tour.get().progression.freeRoam).toBe(false);
    expect(tour.get().progression.unlockedChapter).toBe(2);

    tour.unlockForDeepLink(18);
    expect(tour.get().progression.freeRoam).toBe(true);
    expect(tour.get().progression.unlockedChapter).toBe(18);

    tour.playAct(5);
    tour.resetProgression();
    expect(tour.get().chapter).toBe(1);
    expect(tour.get().mode).toBe("walk");
    expect(tour.get().main).toEqual({ time: 0, playing: false });
    expect(tour.get().panel).toBeNull();
    expect(tour.get().pin).toBeNull();
    expect(tour.get().activeNpcId).toBeNull();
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

  it.each([true, false])("主动播放与显式 3D 预览全幕只取景一次，拖动不切镜 (film=%s)", (film) => {
    const tour = new Tour();
    const { select, frameEnclave } = attachStageSpy(tour);
    const play = (act: number) =>
      film ? tour.playFlagship(act) : tour.playAct(act, { play: true, film: false });
    tour.onFilm = vi.fn();

    // Sequential mode blocks locked Acts (Act 3) and fires onLockedBoundary
    const onLocked = vi.fn();
    tour.onLockedBoundary = onLocked;
    play(3);
    expect(onLocked).toHaveBeenCalledWith(3);
    expect(tour.get().mode).toBe("walk");
    expect(frameEnclave).not.toHaveBeenCalled();

    // Free-roam allows traversing all 8 Acts, framing each Enclave plaza once with 4-edge bounds
    tour.setFreeRoam(true);
    for (const a of acts) {
      const actId = a.act as ActId;
      select.mockClear();
      frameEnclave.mockClear();
      play(actId);
      // Initial entry frames the Act's full Enclave plaza ONCE (with 4-edge plazaBounds)
      expect(frameEnclave).toHaveBeenCalledTimes(1);
      expect(frameEnclave.mock.calls[0]?.[0]?.bounds).toHaveLength(4);
      expect(select).not.toHaveBeenCalled();
      expect(hasFilm(tour.get())).toBe(film);
      expect(tour.get().main).toEqual({ time: 0, playing: true });

      frameEnclave.mockClear();
      const total = actDurationSec(actId);
      let prevU = -1;
      for (let t = 0; t < total; t += 0.25) {
        tour.advance(0.25);
        const study = tour.read()[0]!;
        expect(study.act).toBe(actId);
        expect(study.chapter).toBe(ACT_CENTERPIECE_CHAPTERS[actId]);
        expect(study.actProgress).toBeGreaterThanOrEqual(prevU);
        prevU = study.actProgress ?? 0;
      }
      expect(prevU).toBe(1);
      // Scrubbing & seeking inside the Act MUST NOT trigger any camera cut!
      tour.seek(total * 0.5);
      tour.seek(total * 0.15);
      expect(frameEnclave).not.toHaveBeenCalled();
      expect(select).not.toHaveBeenCalled();

      // [2D 原理画卷] toggle switches hasFilm cleanly without camera cuts
      tour.toggleFilm();
      expect(hasFilm(tour.get())).toBe(!film);
      tour.toggleFilm();
      expect(hasFilm(tour.get())).toBe(film);
      expect(tour.get().main).toEqual({ time: total * 0.15, playing: false });
      expect(frameEnclave).not.toHaveBeenCalled();
      expect(select).not.toHaveBeenCalled();
    }
  });

  it("章节播放保留所选章与对应步骤，主装置从零开始，连播继承画卷选择", () => {
    const tour = new Tour();
    tour.playFlagship(1);
    expect(tour.get().progression).toEqual(INITIAL_PROGRESSION);
    tour.setFreeRoam(true);
    tour.playChapterFilm(22);
    expect(tour.get()).toMatchObject({
      chapter: 22,
      film: true,
      main: { time: chapterStep(22) * shotSeconds, playing: true },
    });
    tour.playChapterFilm(actCenterpieceChapter(5));
    expect(tour.get().main).toEqual({ time: 0, playing: true });
    tour.start(true);
    tour.advance(actDurationSec(5));
    expect(tour.get()).toMatchObject({ chapter: actCenterpieceChapter(6), film: true });
    tour.toggleFilm();
    tour.advance(actDurationSec(6));
    expect(tour.get()).toMatchObject({ chapter: actCenterpieceChapter(7), film: false });
  });

  it("画卷等到首帧再计时，关闭、失败或超时都解除等待", () => {
    const tour = new Tour();
    attachStageSpy(tour);
    tour.playFlagship(1);
    expect(tour.advance(1)).toBe(true);
    expect(tour.read()[0]?.actProgress).toBe(0);
    tour.setFilmLoading(false);
    tour.advance(1);
    expect(tour.get().main.time).toBe(1);
    tour.setFilmLoading(true);
    tour.toggleFilm();
    tour.advance(1);
    expect(tour.get().main.time).toBe(2);
    tour.toggleFilm();
    tour.advance(1);
    expect(tour.get().main.time).toBe(2);
    const now = vi.spyOn(performance, "now").mockReturnValue(performance.now() + 15000);
    try {
      tour.advance(1);
      expect(tour.get().main.time).toBe(3);
    } finally {
      now.mockRestore();
    }
  });

  it("画卷就绪后不必等待后台 3D 脚本", () => {
    const tour = new Tour();
    attachStageSpy(tour);
    tour.playFlagship(1);
    expect(tour.resolveStageScript(tour.read()[0]!)).toBeUndefined();
    tour.setFilmLoading(false);
    tour.advance(0.25);
    expect(tour.get().main.time).toBe(0.25);
  });

  it("暂停回拨与切换画卷直接重绘，只有 3D 提交才能更新投影和锚点", () => {
    const tour = new Tour();
    const film = vi.fn();
    const place = vi.fn();
    tour.onFilm = film;
    tour.attach(place);
    tour.playFlagship(1);
    expect(tour.filmActive()).toBe(true);
    tour.toggle();
    expect(film).toHaveBeenLastCalledWith(tour.read()[0]);
    tour.seek(shotSeconds);
    expect(film).toHaveBeenLastCalledWith(tour.read()[0]);
    expect(place).not.toHaveBeenCalled();
    film.mockClear();
    tour.project({ x: 0, y: 0, z: 1, w: 800, h: 600 }, 0, tour.read()[0]);
    expect(place).toHaveBeenCalledOnce();
    expect(film).not.toHaveBeenCalled();
    tour.setFilm(false);
    tour.presentFilm();
    expect(film).not.toHaveBeenCalled();
    tour.toggleFilm();
    expect(film).toHaveBeenCalledExactlyOnceWith(tour.read()[0]);
    tour.compare("long");
    expect(tour.filmActive()).toBe(false);
    expect(film).toHaveBeenLastCalledWith(expect.objectContaining({ branch: expect.anything() }));
    tour.compare();
    tour.openLesson("hardware");
    film.mockClear();
    tour.setInputs({ ...tour.get().inputs });
    expect(film).toHaveBeenCalledExactlyOnceWith(tour.read()[0]);
  });

  it("连播模式在循序主线下遇到未解锁幕自动驻留提示，自由探索下贯通八幕仅移镜 8 次", () => {
    const seqTour = new Tour();
    const onLocked = vi.fn();
    seqTour.onLockedBoundary = onLocked;
    attachStageSpy(seqTour);
    seqTour.start(true);
    expect(seqTour.filmActive()).toBe(true);
    seqTour.setFilmLoading(false);
    seqTour.advance(actDurationSec(1) + 0.1);
    expect(onLocked).toHaveBeenCalledWith(2);
    expect(seqTour.get().chapter).toBe(actCenterpieceChapter(1));
    expect(isPlaying(seqTour.get())).toBe(false);

    const tour = new Tour();
    const { select, frameEnclave } = attachStageSpy(tour);
    tour.setFreeRoam(true);
    tour.start(true);
    tour.setFilmLoading(false);
    expect(frameEnclave).toHaveBeenCalledTimes(1);
    expect(select).not.toHaveBeenCalled();

    const shownActs: number[] = [];
    let elapsed = 0;
    while (elapsed < 165 && isPlaying(tour.get())) {
      const { act, chapter } = tour.read()[0]!;
      expect(chapter).toBe(actCenterpieceChapter(act));
      if (act !== shownActs.at(-1)) shownActs.push(act);
      tour.advance(0.087);
      elapsed += 0.087;
    }
    expect(shownActs).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    // 1 initial camera framing for Act 1 + 7 cross-Act transitions = 8 total enclave framings across 161.2s!
    expect(frameEnclave).toHaveBeenCalledTimes(8);
    expect(select).not.toHaveBeenCalled();
    expect(elapsed).toBeGreaterThanOrEqual(31 * shotSeconds);
    expect(elapsed).toBeLessThan(31 * shotSeconds + 0.087);
    expect(tour.get().seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(tour.get().main).toEqual({ time: actDurationSec(8), playing: false });
    expect(tour.advance(0.05)).toBe(false);
  });

  it("像素 RPG 匠人互动全程零切镜、零侧栏弹开，悟透后自动点亮对应章节", () => {
    const tour = new Tour();
    const { select } = attachStageSpy(tour);

    tour.openNpc("npc-a1-courier");
    expect(tour.get().activeNpcId).toBe("npc-a1-courier");
    expect(tour.get().mode).toBe("walk");
    expect(tour.get().panel).toBeNull();
    expect(hasFilm(tour.get())).toBe(false);
    expect(select).not.toHaveBeenCalled();

    expect(tour.npcReaction("npc-a1-courier")).toBe("celebrate");
    expect(tour.get().progression.completedChapters).toEqual([1]);
    expect(tour.get().progression.unlockedChapter).toBe(2);
    expect(select).not.toHaveBeenCalled();

    // Escape closes RPG card in place without touching camera
    tour.escape();
    expect(tour.get().activeNpcId).toBeNull();
    expect(tour.activeNpcId()).toBeNull();
    expect(select).not.toHaveBeenCalled();

    // Multi-chapter NPC preserves requested chapter & drives live 3D npcReaction states
    const act2MultiNpc = stationForChapter(5);
    expect(act2MultiNpc.spineChapters.length).toBeGreaterThan(1);
    tour.unlockForDeepLink(6);
    tour.openNpc(act2MultiNpc.id, 5);
    expect(tour.get().chapter).toBe(5);
    expect(tour.activeNpcId()).toBe(act2MultiNpc.id);
    expect(tour.get().progression.completedChapters).toEqual([1, 5, 6]);
    expect(tour.npcReaction(act2MultiNpc.id)).toBe("celebrate");
    tour.closeNpc();
  });

  it("TownGuide.activePropPatch 在 RPG 交互后输出带幕号的世界道具补丁并在关闭后清空 (P2-7)", () => {
    const tour = new Tour();
    tour.setFreeRoam(true);
    attachStageSpy(tour);

    expect(tour.activePropPatch()).toBeUndefined();

    tour.openNpc("npc-a5-operator");
    expect(tour.activePropPatch()).toEqual({ act: 5, valveIndex: 2 });

    tour.openNpc("npc-a5-patcher");
    expect(tour.activePropPatch()).toMatchObject({ act: 5, crystalsLit: [4, 1, 3] });

    const completed = tour.get().progression;
    tour.openNpc("npc-a5-shiba");
    expect(tour.activePropPatch()).toEqual({ act: 5, purrHearts: 1 });
    expect(tour.get().progression).toBe(completed);
    tour.closeNpc();
    expect(tour.activePropPatch()).toBeUndefined();
  });

  it("compare() 遵守循序幕解锁边界且 Act 5 Step 2 前缀对照直指 #21 莲池舞台", () => {
    const seqTour = new Tour();
    const onLocked = vi.fn();
    seqTour.onLockedBoundary = onLocked;
    attachStageSpy(seqTour);
    seqTour.compare(undefined, 19);
    expect(onLocked).toHaveBeenCalledWith(5);
    expect(seqTour.get().trial).toBeNull();

    const freeTour = new Tour();
    const { select } = attachStageSpy(freeTour);
    freeTour.setFreeRoam(true);
    freeTour.visitStep(5, 1, false);
    select.mockClear();
    freeTour.compare();
    expect(freeTour.get().trial?.test).toBe("prefix");
    expect(select).toHaveBeenCalledWith("focus", expect.any(Object));
  });

  it("专题模式清除继承的 film=true，Escape 不卡死，且深链解锁不污染存档中的循序模式", () => {
    const store = new Map<string, string>();
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      },
    });
    try {
      const tour = new Tour();
      const disposeRemember = remember(tour);
      tour.unlockForDeepLink(18);
      expect(tour.get().progression.freeRoam).toBe(true);
      // Saved localStorage keeps the user's original freeRoam=false sequential progression
      // AND clamps saved resume chapter to unlocked acts so reload never spawns behind locked barriers
      tour.playAct(5, { play: true, film: true });
      const saved = JSON.parse(store.get(progressKey) ?? "{}");
      expect(saved.progression?.freeRoam).toBe(false);
      expect(saved.chapter).toBe(1);

      // P3-4: restore() safely guards primitive/array JSON and clamps out-of-range locked chapters
      store.set(progressKey, JSON.stringify("corrupted"));
      expect(restore().chapter).toBe(1);
      store.set(
        progressKey,
        JSON.stringify({
          chapter: 37,
          main: 4.5,
          progression: { unlockedChapter: 2, completedChapters: [1], freeRoam: false },
        }),
      );
      const clampedRestored = restore();
      expect(clampedRestored.chapter).toBe(2);
      expect(clampedRestored.main.time).toBe(0);

      // P1-3: roam compare() accepts nearbyChapter override instead of using stale s.chapter
      const roamCompare = new Tour();
      roamCompare.setFreeRoam(true);
      roamCompare.compare(undefined, 20);
      expect(roamCompare.get().trial?.origin.act).toBe(5);
      expect(roamCompare.get().trial?.test).toBe("long");
      roamCompare.compare();

      // Navigating from ?film=1 into lesson mode clears film=false so Escape cleanly exits lesson
      tour.openLesson("network");
      expect(tour.get().film).toBe(false);
      tour.close(); // closes experiment drawer
      tour.escape(); // must resume main mode instead of getting trapped on film
      expect(tour.get().mode).toBe("main");

      // Completing a legitimately unlocked chapter (#01) during deep-link session preserves it on exitDeepLinkScope
      tour.markChapterCompleted(1);
      tour.exitDeepLinkScope();
      expect(tour.get().persistedProgression).toBeNull();
      expect(tour.get().progression.freeRoam).toBe(false);
      expect(tour.get().progression.unlockedChapter).toBe(2);
      expect(tour.get().progression.completedChapters).toEqual([1]);

      // Closing freeRoam while viewing a locked Act 5 trial / main / NPC / pin sanitizes all locked views cleanly
      const lockTour = new Tour();
      const { select: lockSelect } = attachStageSpy(lockTour);
      lockTour.setFreeRoam(true);
      lockTour.playAct(5, { play: true, film: true });
      lockTour.compare();
      expect(lockTour.get().trial?.origin.act).toBe(5);
      lockSelect.mockClear();
      lockTour.setFreeRoam(false);
      expect(lockTour.get().trial).toBeNull();
      expect(lockTour.get().mode).toBe("walk");
      expect(lockTour.get().film).toBe(false);
      expect(lockTour.get().chapter).toBe(1);
      expect(lockSelect).toHaveBeenCalledWith("stroll");

      lockTour.setFreeRoam(true);
      lockTour.openNpc("npc-a5-patcher");
      expect(lockTour.get().activeNpcId).toBe("npc-a5-patcher");
      lockTour.setFreeRoam(false);
      expect(lockTour.get().activeNpcId).toBeNull();
      expect(lockTour.get().chapter).toBe(1);
      disposeRemember();
    } finally {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: prevStorage,
      });
    }
  });

  it("单幕、对照、专题、钉住与详解各自保留停点", () => {
    const tour = new Tour();
    tour.setFreeRoam(true);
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
    expect(hasFilm(tour.get())).toBe(true);
    tour.toggle();
    finish();
    tour.resume();
    expect(tour.get().main.time).toBe(end);
  });

  it("跨未就绪画卷分块切幕会刷新首帧等待期限，且 3D 脚本未决超过期限不会永久卡死时间轴", () => {
    let now = 1000;
    const spy = vi.spyOn(performance, "now").mockImplementation(() => now);
    try {
      const tour = new Tour();
      tour.setFreeRoam(true);
      tour.playFlagship(1);
      tour.setFilmLoading(true);
      now = 10900;
      expect(tour.advance(0.1)).toBe(true);
      expect(tour.get().main.time).toBe(0);

      // Switching to Act 6 while Act 6 chunk is also loading re-arms a fresh 10s deadline.
      tour.playFlagship(6);
      tour.setFilmLoading(true);
      now = 11050;
      expect(tour.advance(0.1)).toBe(true);
      expect(tour.get().main.time).toBe(0);

      now = 21100;
      expect(tour.advance(0.25)).toBe(true);
      expect(tour.get().main.time).toBeCloseTo(0.25, 5);
    } finally {
      spy.mockRestore();
    }
  });
});
