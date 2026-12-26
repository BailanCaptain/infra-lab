import { describe, expect, it } from "vitest";
import { mainSite } from "../../content/town/catalogue";
import { acts } from "../../content/town/course";
import { shotSeconds } from "../../sim/town/demonstration";
import { duration, isPlaying, Tour } from "./tour";

describe("原版动画的单一播放时钟", () => {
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

  it("连播模式贯通八幕 31 步世界内三幕戏剧，跨幕保留剩余时间，放完停在末帧", () => {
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

  it("单幕、推演、对照、专题、钉住、详解与街机星级各自保留停点", () => {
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

    tour.recordArcadeVictory(2, 3);
    expect(tour.get().completed).toContain(2);
    expect(tour.get().gameStars[2]).toBe(3);
    tour.recordArcadeVictory(2, 1);
    expect(tour.get().gameStars[2]).toBe(3);
  });
});
