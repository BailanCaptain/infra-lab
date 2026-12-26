import { describe, expect, it } from "vitest";
import { defaults } from "../../../sim/town/samples";
import {
  act5WestBankScripts,
  allStageScripts,
  evaluateStage,
  MAX_VISIBLE_BADGES,
  resolveLessonStageScript,
  resolveStageScript,
} from "./index";

describe("town stageScripts content registry", () => {
  it("provides full 3-beat dramatic scripts for all 4 steps of Act 5 West Bank (#17~#22)", () => {
    expect(act5WestBankScripts).toHaveLength(4);
    for (const [phase, script] of act5WestBankScripts.entries()) {
      expect(script.act).toBe(5);
      expect(script.phase).toBe(phase);
      expect(script.beats.map((b) => b.kind)).toEqual(["conflict", "trigger", "resolve"]);
      expect(script.beats[0].range[0]).toBe(0);
      expect(script.beats[2].range[1]).toBe(1);
    }
  });

  it("covers all 31 steps across 8 acts and 4 lessons with <= 3 simultaneous badges", () => {
    const scripts = allStageScripts();
    expect(scripts).toHaveLength(31);

    for (const script of scripts) {
      for (let i = 0; i <= 10; i++) {
        const frame = evaluateStage(
          {
            act: script.act,
            phase: script.phase,
            progress: i / 10,
            chapter: script.spotlight.chapters[0] ?? 1,
          },
          script,
        );
        expect(frame.badges.length).toBeLessThanOrEqual(MAX_VISIBLE_BADGES);
      }
    }

    const act1 = resolveStageScript(1, 0);
    const act1Frame = evaluateStage({ act: 1, phase: 0, progress: 0.75, chapter: 2 }, act1);
    expect(act1Frame.plaques.map((p) => p.text)).toEqual(["「我」", "「喜欢」", "「猫」"]);

    const lessonScript = resolveLessonStageScript("request", defaults, 1);
    expect(lessonScript.beats).toHaveLength(3);
  });
});
