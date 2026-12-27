import * as T from "three";
import { describe, expect, it } from "vitest";
import { community } from "../../sim/town/community";
import { MOORED_TOUR_BOATS, STORYBOOK_LANDMARKS } from "../../sim/town/storybookWorld";
import { WAYPOINTS } from "../../sim/town/waypoints";
import { point } from "../../sim/town/world";
import type { palette } from "./atlas";
import { Camera } from "./camera";
import { uniforms } from "./lighting";
import { Kit } from "./scene";
import { mountStorybookVillage } from "./storybookVillage";

describe("HD-2D 纯 3D 像素建筑群与鲜活生态奇观渲染器 (storybookVillage)", () => {
  it("无 shangrilaImage 时安全回退无头 3D 占位并完整挂载全八幕地标与生态计数", () => {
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
    expect(rig.smokeChimneys).toBeGreaterThanOrEqual(3);
    expect(rig.butterflies).toBeGreaterThanOrEqual(8);
    expect(rig.fishSchools).toBeGreaterThanOrEqual(14);
    expect(rig.waterfowl).toBeGreaterThanOrEqual(6);
    expect(rig.vegetableGardens).toBeGreaterThanOrEqual(5);
    expect(rig.anglers).toBeGreaterThanOrEqual(6);
    expect(rig.mooredBoats).toBe(9);
    expect(kit.lamps.length).toBeGreaterThanOrEqual(18);
    kit.dispose();
  });

  it("传入 shangrilaImage 时全量挂载三维浮雕生态、动态钓线、发船隐藏泊船且 kit.dispose 零几何泄漏", () => {
    const fakeArt = {
      get: () => null,
      dispose: () => {},
    } as unknown as ReturnType<typeof palette>;
    const mockShangrila = { width: 16, height: 16 } as unknown as HTMLCanvasElement;
    const kit = new Kit(fakeArt, uniforms());
    const rig = mountStorybookVillage(kit, { shangrilaImage: mockShangrila });

    expect(rig.landmarkCount).toBe(STORYBOOK_LANDMARKS.length);
    expect(kit.textures).toHaveLength(1);
    expect(kit.cutPaper.size).toBe(1);
    expect(kit.lamps.length).toBeGreaterThanOrEqual(18);

    kit.finish();

    const shangrilaGeos = new Set<T.BufferGeometry>();
    for (const scene of [kit.solid, kit.air]) {
      for (const child of scene.children) {
        if (child instanceof T.InstancedMesh && child.geometry.name.startsWith("shangrila:")) {
          shangrilaGeos.add(child.geometry);
        }
      }
    }
    // Cottages, wonders, crops, farmers, anglers, bobbers, ducks, koi, butterflies, smoke, boats
    expect(shangrilaGeos.size).toBeGreaterThan(100);

    const disposed = new Set<T.BufferGeometry>();
    for (const geo of shangrilaGeos) {
      geo.addEventListener("dispose", () => disposed.add(geo));
    }

    const camera = new Camera();
    camera.resize(2560, 1440);
    camera.select("overview");
    camera.finish();
    const state = community();
    state.time = 1.25;

    // Daytime, nighttime, reduced motion, and active ferry departure hiding moored boat
    const boatW5 = MOORED_TOUR_BOATS.find((b) => b.pierId === "W5")!;
    const pierW5 = WAYPOINTS.find((w) => w.id === "W5")!;
    const pierW1 = WAYPOINTS.find((w) => w.id === "W1")!;

    kit.update({
      state,
      view: camera.view,
      night: false,
      lightweight: false,
      focus: false,
      reduced: false,
      hovered: null,
    });
    kit.update({
      state,
      view: camera.view,
      night: true,
      lightweight: false,
      focus: false,
      reduced: true,
      hovered: null,
    });
    kit.update({
      state,
      view: camera.view,
      night: false,
      lightweight: false,
      focus: false,
      reduced: false,
      hovered: null,
      ferryRide: {
        mode: "boat",
        from: pierW5,
        to: pierW1,
        progress: 0.05,
        x: boatW5.x,
        z: boatW5.z,
        yaw: boatW5.yaw,
        cameraTarget: point(boatW5.x, boatW5.z),
        irisAlpha: 0,
      },
    });

    // Confirm BOTH departure (W5) and destination (W1) moored boats AND their water shadows hide on frame 1
    const mat4 = new T.Matrix4();
    const scaleVec = new T.Vector3();
    let hiddenBoatCount = 0;
    let visibleBoatCount = 0;
    for (const child of kit.solid.children) {
      if (
        child instanceof T.InstancedMesh &&
        child.geometry.name.startsWith("shangrila:tour_boat_") &&
        child.count === 1
      ) {
        child.getMatrixAt(0, mat4);
        scaleVec.setFromMatrixScale(mat4);
        if (scaleVec.x < 0.01) hiddenBoatCount++;
        else visibleBoatCount++;
      }
    }
    expect(hiddenBoatCount).toBeGreaterThanOrEqual(2);
    expect(visibleBoatCount).toBe(MOORED_TOUR_BOATS.length - hiddenBoatCount);

    let hiddenBoatWaterShadows = 0;
    for (const child of kit.air.children) {
      if (
        child instanceof T.InstancedMesh &&
        child.geometry === kit.plane &&
        child.count === MOORED_TOUR_BOATS.length
      ) {
        for (let i = 0; i < child.count; i++) {
          child.getMatrixAt(i, mat4);
          scaleVec.setFromMatrixScale(mat4);
          if (scaleVec.x < 0.01) hiddenBoatWaterShadows++;
        }
      }
    }
    expect(hiddenBoatWaterShadows).toBe(hiddenBoatCount);

    // Zero paver_cobble_strip flat ground decals left in storybookVillage
    for (const geo of shangrilaGeos) {
      expect(geo.name.startsWith("shangrila:paver_cobble_strip")).toBe(false);
    }

    kit.dispose();
    expect(disposed.size).toBe(shangrilaGeos.size);
  });
});
