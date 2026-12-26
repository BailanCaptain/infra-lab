import { describe, expect, it } from "vitest";
import { STORYBOOK_LANDMARKS } from "../../sim/town/storybookWorld";
import type { palette } from "./atlas";
import { uniforms } from "./lighting";
import { Kit } from "./scene";
import { mountStorybookVillage } from "./storybookVillage";

describe("HD-2D 纯 3D 像素建筑群与鲜活生态奇观渲染器 (storybookVillage)", () => {
  it("3D 大世界 100% 废除 2D 扁平建筑贴片并完整挂载全八幕 3D 建筑、炊烟与蝴蝶", () => {
    const fakeArt = {
      get: () => null,
      dispose: () => {},
    } as unknown as ReturnType<typeof palette>;
    const kit = new Kit(fakeArt, uniforms());
    const rig = mountStorybookVillage(kit);

    expect(rig.pure3D).toBe(true);
    expect(rig.landmarkCount).toBe(STORYBOOK_LANDMARKS.length);
    expect(rig.landmarkCount).toBeGreaterThanOrEqual(20);
    // Zero 2D flat building/prop texture sheets mounted into the 3D WebGL scene
    expect(kit.textures).toHaveLength(0);
    expect(kit.cutPaper.size).toBe(0);
    // Full human-scale cottages/pines extend the shadow frustum above 4m
    expect(kit.shadowTop).toBeGreaterThan(4.2);
    expect(rig.smokeChimneys).toBeGreaterThanOrEqual(4);
    expect(rig.butterflies).toBeGreaterThanOrEqual(8);
    expect(kit.lamps.length).toBeGreaterThanOrEqual(10);
    kit.dispose();
  });
});
