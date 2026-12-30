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
  it("彻底摒弃 2D 贴图切片：无 shangrilaImage 时 100% 纯 3D 挂载全八幕建筑与鲜活生态", () => {
    const fakeArt = {
      get: () => null,
      dispose: () => {},
    } as unknown as ReturnType<typeof palette>;
    const kit = new Kit(fakeArt, uniforms());
    const rig = mountStorybookVillage(kit);

    expect(rig.pure3D).toBe(true);
    expect(rig.landmarkCount).toBe(STORYBOOK_LANDMARKS.length);
    expect(rig.landmarkCount).toBeGreaterThanOrEqual(16);
    expect(kit.textures).toHaveLength(0);
    expect(kit.cutPaper.size).toBe(0);
    expect(kit.shadowTop).toBeGreaterThan(4.2);
    expect(rig.smokeChimneys).toBeGreaterThanOrEqual(3);
    expect(rig.butterflies).toBeGreaterThanOrEqual(8);
    expect(rig.fishSchools).toBeGreaterThanOrEqual(8);
    expect(rig.waterfowl).toBeGreaterThanOrEqual(6);
    expect(rig.vegetableGardens).toBeGreaterThanOrEqual(5);
    expect(rig.anglers).toBeGreaterThanOrEqual(6);
    expect(rig.mooredBoats).toBe(MOORED_TOUR_BOATS.length);
    expect(rig.mooredBoats).toBeGreaterThanOrEqual(8);
    expect(kit.lamps.length).toBeGreaterThanOrEqual(16);
    kit.dispose();
  });

  it("保持零 cutPaper/零白边椭圆水贴纸，且生态动画、发船避让与 dispose 正常", () => {
    const fakeArt = {
      get: () => null,
      dispose: () => {},
    } as unknown as ReturnType<typeof palette>;
    let readyCalled = false;
    const kit = new Kit(fakeArt, uniforms());
    const rig = mountStorybookVillage(kit, {
      onAtlasReady: () => {
        readyCalled = true;
      },
    });

    expect(readyCalled).toBe(true);
    expect(rig.pure3D).toBe(true);
    expect(kit.textures.filter((t) => !(t instanceof T.DataTexture))).toHaveLength(0);
    expect(kit.cutPaper.size).toBe(0);

    kit.finish();

    for (const scene of [kit.solid, kit.air]) {
      for (const child of scene.children) {
        if (child instanceof T.InstancedMesh) {
          expect(child.geometry.name.startsWith("shangrila:")).toBe(false);
        }
      }
    }
    const airPlanes = kit.air.children.filter(
      (c) => c instanceof T.InstancedMesh && c.geometry === kit.plane,
    );
    expect(airPlanes).toHaveLength(0);

    // Zero plastic smooth spheres (kit.ball) on untextured plain/turf/bark materials (crops, faces, flowers)
    const plainMat = kit.material("plain");
    const turfMat = kit.material("turf");
    const barkMat = kit.material("bark");
    const loftedChecked = new Set<string>();
    for (const child of kit.solid.children) {
      if (child instanceof T.InstancedMesh && child.geometry === kit.ball) {
        expect(child.material !== plainMat && child.material !== turfMat && child.material !== barkMat).toBe(
          true,
        );
      }
      if (
        child instanceof T.InstancedMesh &&
        ["organic:koi-body", "organic:koi-tail", "organic:duck-body", "organic:leaf-blade"].includes(
          child.geometry.name,
        ) &&
        !loftedChecked.has(child.geometry.name)
      ) {
        loftedChecked.add(child.geometry.name);
        const pos = child.geometry.getAttribute("position");
        const idx = child.geometry.getIndex()!;
        let vol6 = 0;
        for (let t = 0; t < idx.count; t += 3) {
          const ia = idx.getX(t);
          const ib = idx.getX(t + 1);
          const ic = idx.getX(t + 2);
          const ax = pos.getX(ia),
            ay = pos.getY(ia),
            az = pos.getZ(ia);
          const bx = pos.getX(ib),
            by = pos.getY(ib),
            bz = pos.getZ(ib);
          const cx = pos.getX(ic),
            cy = pos.getY(ic),
            cz = pos.getZ(ic);
          vol6 += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
        }
        expect(vol6, `${child.geometry.name} outward front-face winding`).toBeGreaterThan(0);
      }
    }
    expect(loftedChecked.size).toBe(4);

    const camera = new Camera();
    camera.resize(2560, 1440);
    camera.select("overview");
    camera.finish();
    const state = community();
    state.time = 1.25;

    const depBoat = MOORED_TOUR_BOATS[0]!;
    const dstBoat = MOORED_TOUR_BOATS.find((b) => b.pierId !== depBoat.pierId) ?? MOORED_TOUR_BOATS[1]!;
    const depPier = WAYPOINTS.find((w) => w.id === depBoat.pierId) ?? WAYPOINTS[0]!;
    const dstPier = WAYPOINTS.find((w) => w.id === dstBoat.pierId) ?? WAYPOINTS[1]!;

    kit.update({
      state,
      view: camera.view,
      night: false,
      lightweight: false,
      focus: false,
      reduced: false,
      hovered: null,
    });
    expect(rig.boatPivots.every((p) => Math.abs(p.scale.x - 1) < 1e-4)).toBe(true);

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
        from: depPier,
        to: dstPier,
        progress: 0.05,
        x: depBoat.x,
        z: depBoat.z,
        yaw: depBoat.yaw,
        cameraTarget: point(depBoat.x, depBoat.z),
        irisAlpha: 0,
      },
    });

    const hiddenBoats = rig.boatPivots.filter((p) => p.scale.x < 0.01).length;
    const visibleBoats = rig.boatPivots.filter((p) => p.scale.x > 0.5).length;
    expect(hiddenBoats).toBeGreaterThanOrEqual(2);
    expect(visibleBoats).toBe(MOORED_TOUR_BOATS.length - hiddenBoats);

    const geometries = new Set<T.BufferGeometry>();
    for (const scene of [kit.solid, kit.air]) {
      for (const child of scene.children) {
        if (child instanceof T.InstancedMesh) geometries.add(child.geometry);
      }
    }
    expect(geometries.size).toBeGreaterThan(0);
    const disposed = new Set<T.BufferGeometry>();
    for (const geo of geometries) {
      geo.addEventListener("dispose", () => disposed.add(geo));
    }

    kit.dispose();
    expect(disposed.size).toBe(geometries.size);
  });
});
