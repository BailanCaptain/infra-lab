import { describe, expect, it } from "vitest";
import { community } from "../../../sim/town/community";
import { arrivals } from "../../../sim/town/demonstration";
import type { StepStageScript } from "../../../sim/town/stagecraft";
import { zooms } from "../camera";
import { crystalMaker } from "../crystal";
import { uniforms } from "../lighting";
import { Kit } from "../scene";
import { frameCameraForStage, mountStageActors } from "./stageActors";

const testScript: StepStageScript = {
  act: 5,
  phase: 0,
  durationSec: 7.2,
  spotlight: { chapters: [18, 19], radiusMetres: 6.4 },
  beats: [
    {
      kind: "conflict",
      range: [0, 0.35],
      chip: "连续撞墙",
      story: "长筏撞墙卡死",
      kpi: { label: "连续分配", value: "5 < 7", tone: "danger" },
      cameraTargets: [{ kind: "court", chapter: 18 }],
    },
    {
      kind: "trigger",
      range: [0.35, 0.68],
      chip: "拆块分页",
      story: "拆成单格页舟",
      kpi: { label: "分页", value: "7 页", tone: "action" },
      cameraTargets: [
        { kind: "court", chapter: 18 },
        { kind: "court", chapter: 19 },
      ],
      hitStopAt: 0.35,
    },
    {
      kind: "resolve",
      range: [0.68, 1],
      chip: "散装满载",
      story: "零散空槽全利用",
      kpi: { label: "浪费", value: "0", tone: "success" },
      cameraTargets: [{ kind: "court", chapter: 18 }],
    },
  ],
  badges: [],
  artisans: [{ role: "researcher", pose: "alarm", range: [0, 0.35], bubbleText: "! 卡死" }],
  archetype: {
    kind: "paged-allocation",
    contiguousRuns: [5, 5, 4],
    requestBlocks: 7,
    physicalTargets: arrivals,
  },
};

function stubPalette() {
  return {
    get: () => undefined,
    dispose: () => undefined,
  } as unknown as ConstructorParameters<typeof Kit>[0];
}

describe("stageActors Three.js Kit rig & camera framing (viz2d layer)", () => {
  it("clamps frameCameraForStage within crisp pixel zoom bounds and applies shake", () => {
    const view = { w: 1280, h: 720 };
    const stops = zooms(view.w, view.h);
    const target = frameCameraForStage(
      {
        center: { x: 1600, y: 1200 },
        bounds: { minX: 1500, minY: 1120, maxX: 1700, maxY: 1280 },
        zoomBoost: 1.08,
        shake: { dx: 2, dy: -1 },
      },
      view,
    );
    expect(target.z).toBeGreaterThanOrEqual(stops.stroll * 0.92);
    expect(target.z).toBeLessThanOrEqual(stops.focus * 1.38);
    expect(target.x).not.toBe(1600);
  });

  it("updates pooled Three.js actors during study playback and hides them cleanly on roam", () => {
    const kit = new Kit(stubPalette(), uniforms());
    const crystal = crystalMaker(kit);
    const rig = mountStageActors(kit, crystal, (study) => (study.act === 5 ? testScript : undefined));
    const state = community();
    const baseView = { x: 0, y: 0, w: 1280, h: 720, z: 1.5 };

    expect(rig.latest()).toBeUndefined();
    for (const fn of kit.motion) {
      fn({
        state,
        view: baseView,
        night: false,
        lightweight: false,
        focus: true,
        hovered: null,
        reduced: false,
        study: { act: 5, chapter: 18, phase: 3, progress: 0.78 },
      });
    }
    expect(rig.latest()?.beatIndex).toBe(2);
    // 2 canonical shared prefix blocks (P#1, P#4 with ref=2) + 7 landed arrivals (ref=1) = 9
    expect(rig.latest()?.sharedCrystals).toHaveLength(9);
    expect(
      rig
        .latest()
        ?.sharedCrystals.filter((c) => c.refCount === 2)
        .map((c) => c.blockId)
        .sort((a, b) => a - b),
    ).toEqual([1, 4]);

    // Returning to roam hides all pooled actors and clears latest frame
    for (const fn of kit.motion) {
      fn({
        state,
        view: baseView,
        night: false,
        lightweight: false,
        focus: false,
        hovered: null,
        reduced: false,
      });
    }
    expect(rig.latest()).toBeUndefined();
  });
});
