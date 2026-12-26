import * as T from "three";
import { describe, expect, it } from "vitest";
import { community } from "../../sim/town/community";
import type { palette } from "./atlas";
import { is3dCraft, placeCraft3D } from "./crafts3d";
import { uniforms } from "./lighting";
import { Kit } from "./scene";
import type { Craft } from "./texels";

const NON_CHARACTER_CRAFTS: readonly Craft[] = [
  "archive_board",
  "wiki_lectern",
  "param_valve",
  "typeBlocks",
  "prism",
  "mirror",
  "splitter",
  "pipes",
  "thermostat",
  "bells",
  "press",
  "cooler",
  "bucket",
  "gauge",
  "lighthouse",
  "outage",
  "crossing",
  "raft",
  "canoe",
];

const CHARACTER_CRAFTS: readonly Craft[] = [
  "carver",
  "optician",
  "sampler",
  "timekeeper",
  "forgesmith",
  "ferryman",
  "harbormaster",
  "watchkeeper",
  "probe",
  "scale",
  "game",
  "ferry",
  "alert",
  "book",
];

describe("外围七幕全部静态机关/灯塔/告示牌/渡船纯 3D Kit 构件 (crafts3d)", () => {
  it("准确区分全部 19 类纯 3D 非人物机关与 14 类 2D 工匠/图标精灵", () => {
    for (const c of NON_CHARACTER_CRAFTS) {
      expect(is3dCraft(c), `${c} should be 3D`).toBe(true);
    }
    for (const c of CHARACTER_CRAFTS) {
      expect(is3dCraft(c), `${c} should remain 2D sprite`).toBe(false);
    }
  });

  it("全部 19 类机关均以纯 3D 几何挂载进 Kit（0 张 2D 纸片贴图），且动态部件与 motion 正常运转", () => {
    const fakeArt = {
      get: () => new T.MeshLambertMaterial(),
      dispose: () => {},
    } as unknown as ReturnType<typeof palette>;
    const kit = new Kit(fakeArt, uniforms());

    for (const [i, name] of NON_CHARACTER_CRAFTS.entries()) {
      expect(placeCraft3D(kit, name, i * 2, 0, 0, 1)).toBe(true);
    }
    // Verify moving sub-parts (bells & press) attach cleanly to parent bones
    const bellPivot = kit.pivot(0, 1, 0);
    expect(placeCraft3D(kit, "bells", 0, 0, 0, 1, bellPivot, "firstBell")).toBe(true);
    expect(placeCraft3D(kit, "bells", 0, 0, 0, 1, bellPivot, "secondBell")).toBe(true);
    const ramPivot = kit.pivot(0, 1, 0);
    expect(placeCraft3D(kit, "press", 0, 0, 0, 1, ramPivot, "ram")).toBe(true);
    expect(placeCraft3D(kit, "press", 0, 0, 0, 1, undefined, "timber")).toBe(true);
    expect(placeCraft3D(kit, "press", 0, 0, 0, 1, undefined, "rod")).toBe(true);

    // Zero 2D paper textures or cutPaper materials added
    expect(kit.textures).toHaveLength(0);
    expect(kit.cutPaper.size).toBe(0);
    // Live dynamic motion hooks registered (pipes, thermostat, gauge, lighthouse core, outage smoke)
    expect(kit.motion.length).toBeGreaterThanOrEqual(5);

    const frame = {
      state: community(),
      view: { x: 0, y: 0, w: 1280, h: 720, z: 1 },
      night: false,
      lightweight: false,
      focus: false,
      hovered: null,
      reduced: false,
    };
    for (const step of kit.motion) {
      expect(() => step(frame)).not.toThrow();
    }
    kit.dispose();
  });

  it("#40 正常灯塔具备金琥珀暖光灯室 (>=0.72)，故障灯塔熄灭且 3D 浓烟自塔冠上方袅袅向东北升起", () => {
    const fakeArt = {
      get: () => new T.MeshLambertMaterial(),
      dispose: () => {},
    } as unknown as ReturnType<typeof palette>;

    const litKit = new Kit(fakeArt, uniforms());
    const litParent = litKit.pivot(0, 0, 0);
    expect(placeCraft3D(litKit, "lighthouse", 0, 0, 0, 1, litParent)).toBe(true);
    const beaconMats = [...litKit.effects].filter(
      (m): m is T.MeshBasicMaterial => m instanceof T.MeshBasicMaterial && m.color.getHex() === 0xffd878,
    );
    expect(beaconMats.length).toBeGreaterThanOrEqual(1);
    expect(beaconMats[0]!.opacity).toBeGreaterThanOrEqual(0.72);
    litKit.dispose();

    const outKit = new Kit(fakeArt, uniforms());
    const outParent = outKit.pivot(0, 0, 0);
    expect(placeCraft3D(outKit, "outage", 0, 0, 0, 1.222, outParent)).toBe(true);
    // Outage tower has no golden beacon glow material and animates 6 top-crown smoke puffs
    const outBeacon = [...outKit.effects].filter(
      (m): m is T.MeshBasicMaterial => m instanceof T.MeshBasicMaterial && m.color.getHex() === 0xffd878,
    );
    expect(outBeacon).toHaveLength(0);
    expect(outKit.motion).toHaveLength(7);
    const state = community();
    state.time = 1.2;
    const frame = {
      state,
      view: { x: 0, y: 0, w: 1280, h: 720, z: 1 },
      night: false,
      lightweight: false,
      focus: false,
      hovered: null,
      reduced: false,
    };
    for (const step of outKit.motion) step(frame);
    const towerRoot = outParent.children[0]!;
    expect(towerRoot.children).toHaveLength(7);
    for (const puff of towerRoot.children) {
      // Every smoke puff stays strictly above the lantern room (> 2.45m local) and drifts NE (+x, -z)
      expect(puff.position.y).toBeGreaterThan(2.45);
      expect(puff.position.x).toBeGreaterThan(0);
      expect(puff.position.z).toBeLessThan(-0.35);
    }
    outKit.dispose();
  });
});
