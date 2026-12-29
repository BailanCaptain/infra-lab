import { describe, expect, it } from "vitest";
import { defaults } from "../../../sim/town/samples";
import { actBeatSplit, actCinemaPhaseCount, actPhaseAt, actStepStartProgress } from "../course";
import { lessonNames } from "../lessons";
import {
  ACT_FLAGSHIPS,
  allStageScripts,
  evaluateStage,
  MAX_VISIBLE_BADGES,
  resolveLessonStageScript,
  resolveStageScript,
} from "./index";

describe("1 Act = 1 Flagship Animation stageScripts registry", () => {
  it("provides exactly 8 zero-cut 3-beat Flagship Act shows with constant camera anchors and <= 3 badges", () => {
    const scripts = allStageScripts();
    expect(scripts).toHaveLength(8);
    expect(Object.keys(ACT_FLAGSHIPS)).toHaveLength(8);

    for (const script of scripts) {
      expect(script.beats.map((b) => b.kind)).toEqual(["conflict", "trigger", "resolve"]);
      const [b1, b2] = actBeatSplit(script.act);
      expect(script.beats[0].range).toEqual([0, b1]);
      expect(script.beats[1].range).toEqual([b1, b2]);
      expect(script.beats[2].range).toEqual([b2, 1]);

      // Every 01..0k film step button lands cleanly on the exact same beat in both 2D & 3D
      const stepCount = actCinemaPhaseCount(script.act);
      for (let stepOneBased = 1; stepOneBased <= stepCount; stepOneBased++) {
        const u = actStepStartProgress(script.act, stepOneBased);
        const { beatIndex } = actPhaseAt(script.act, u);
        const frame = evaluateStage(
          { act: script.act, phase: 0, progress: u, chapter: script.spotlight.chapters[0] ?? 1 },
          script,
        );
        expect(frame.beatIndex).toBe(beatIndex);
      }

      // Zero mid-animation camera cuts: all 3 beats must frame the exact same centerpiece anchor
      expect(script.beats[1].cameraTargets).toEqual(script.beats[0].cameraTargets);
      expect(script.beats[2].cameraTargets).toEqual(script.beats[0].cameraTargets);
      expect(script.beats[1].hitStopAt).toBeUndefined();

      // Verify any sub-phase resolves to the same consolidated Act flagship script
      expect(resolveStageScript(script.act, 2)).toBe(script);

      const primaryChapter = script.spotlight.chapters[0] ?? 1;
      const centers: string[] = [];
      for (let i = 0; i <= 20; i++) {
        const frame = evaluateStage(
          {
            act: script.act,
            phase: 0,
            progress: i / 20,
            chapter: primaryChapter,
          },
          script,
        );
        expect(frame.badges.length).toBeLessThanOrEqual(MAX_VISIBLE_BADGES);
        centers.push(`${frame.framing.center.x.toFixed(3)},${frame.framing.center.y.toFixed(3)}`);
      }
      // Stationary framing center from 0% to 100%
      expect(new Set(centers).size).toBe(1);
    }
  });

  it("evaluates Act 1 movable-type token-forge, Act 5 crystal paging skiffs, and all 4 topical lessons", () => {
    const act1 = resolveStageScript(1);
    const act1Frame = evaluateStage({ act: 1, phase: 0, progress: 0.75, chapter: 2 }, act1);
    expect(act1Frame.plaques.map((p) => p.text)).toEqual(["「我」", "「喜欢」", "「猫」"]);

    const act5 = resolveStageScript(5);
    const act5Stall = evaluateStage({ act: 5, phase: 0, progress: 0.2, chapter: 18 }, act5);
    const act5Paged = evaluateStage(
      { act: 5, phase: 3, progress: 0.4, chapter: 18, actProgress: 0.85 } as Parameters<
        typeof evaluateStage
      >[0],
      act5,
    );
    expect(act5Stall.vessels[0]?.coupled).toBe(true);
    expect(act5Paged.vessels[0]?.coupled).toBe(false);
    // 2 canonical shared prefix blocks (P#1, P#4 with refCount=2) + 7 landed arrivals (refCount=1) = 9
    expect(act5Paged.sharedCrystals).toHaveLength(9);
    expect(
      act5Paged.sharedCrystals
        .filter((c) => c.refCount === 2)
        .map((c) => c.blockId)
        .sort((a, b) => a - b),
    ).toEqual([1, 4]);

    // Branch trial resolution matches prefix-sharing and chunked-prefill stage archetypes
    expect(resolveStageScript(5, 1, "prefix").archetype.kind).toBe("prefix-sharing");
    expect(resolveStageScript(5, 3, "long").archetype.kind).toBe("chunked-prefill");

    for (const key of lessonNames) {
      const lessonScript = resolveLessonStageScript(key, defaults, 1);
      expect(lessonScript.beats).toHaveLength(3);
      const frame = evaluateStage(
        { act: lessonScript.act, phase: 1, progress: 0.5, chapter: 15 },
        lessonScript,
      );
      expect(frame.badges.length).toBeLessThanOrEqual(MAX_VISIBLE_BADGES);
    }
  });
});
