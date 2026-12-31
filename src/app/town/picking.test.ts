import { Raycaster, Vector3 } from "three";
import { describe, expect, it, vi } from "vitest";
import { chapterAt } from "../../content/town/course";
import { NPC_ANCHORS, toNpcVisualAnchor } from "../../content/town/npcAnchors";
import { land, waterLine } from "../../sim/town/park";
import { COURTYARD_GATES, GUILD_PAVILIONS } from "../../sim/town/pavilions";
import { SIGNPOSTS } from "../../sim/town/signposts";
import { MOORED_TOUR_BOATS, STORYBOOK_LANDMARKS } from "../../sim/town/storybookWorld";
import { WAYPOINTS } from "../../sim/town/waypoints";
import {
  cos,
  height,
  makeWorld,
  meadowHeight,
  type Point,
  parkLandings,
  pickFloor,
  point,
  projected,
  sin,
  UNIT,
} from "../../sim/town/world";
import type { palette } from "../../viz2d/town/atlas";
import { Camera } from "../../viz2d/town/camera";
import { uniforms } from "../../viz2d/town/lighting";
import { npcFeetProjected } from "../../viz2d/town/npcStations";
import { guidePoint, inspect, instrument } from "../../viz2d/town/probe";
import { Kit } from "../../viz2d/town/scene";
import type { TownStage } from "../../viz2d/town/stage";
import { buildCourtyardGate3D, mountVillageProps } from "../../viz2d/town/villageProps";
import { installTownPicking, pickTownAt } from "./picking";
import { Tour } from "./tour";

const anchors = NPC_ANCHORS.map((npc) => toNpcVisualAnchor(npc));
const pick = (p: Point) => pickTownAt(p, anchors).hit;

describe("漫游点击按可见物体分流", () => {
  it("用场景实际网格校验八座书屋的立面、屋顶与屋后空地", () => {
    const kit = new Kit(
      { get: () => null, dispose: vi.fn() } as unknown as ReturnType<typeof palette>,
      uniforms(),
    );
    mountVillageProps(kit, { includeSettlement: false, signposts: [], waypoints: [] });
    for (const gate of COURTYARD_GATES) buildCourtyardGate3D(kit, gate);
    kit.finish();
    const dir = new Vector3(0, -sin, -cos);
    try {
      for (const { id, x, z } of GUILD_PAVILIONS) {
        const foot = (z + 0.12) * sin - meadowHeight(x, z) * cos;
        for (const rise of [-0.48, 1.6, id === "G8" ? 5.4 : id === "G4" ? 2.42 : 3.34]) {
          const y = foot - rise;
          const ray = new Raycaster(new Vector3(x, 10, (y + 10 * cos) / sin), dir);
          const surface = ray.intersectObjects(kit.solid.children).length > 0;
          expect(surface, id).toBe(rise <= 1.6);
          expect(pick(point(x, y)), id).toEqual(surface ? { kind: "pavilion", id } : null);
        }
        // G8's old sprite extended onto the rightmost tile of the gate roof.
        if (id === "G8") {
          const y = foot - 4.6;
          const ray = new Raycaster(new Vector3(x, 10, (y + 10 * cos) / sin), dir);
          expect(ray.intersectObjects(kit.solid.children).length).toBeGreaterThan(0);
          expect(pick(point(x, y))).toEqual({ kind: "building", chapter: 38 });
          expect(pick(point(x + 0.2, y))).toBeNull();
        }
      }
    } finally {
      kit.dispose();
    }
  });

  it("普通建筑和工位展示所属机制，书车进入藏书亭，树木和 L3 未绘制的景物不拦路", () => {
    for (const lm of STORYBOOK_LANDMARKS) {
      const p = point(lm.x, lm.z * sin - meadowHeight(lm.x, lm.z) * cos - 0.55);
      const hit = pick(p);
      if (lm.kind === "alpine_pine") expect(hit, lm.id).toBeNull();
      else if (lm.kind === "tea_book_cart")
        expect(hit, lm.id).toEqual({ kind: "pavilion", id: `G${lm.act}` });
      else {
        expect(hit?.kind, lm.id).toBe("building");
        if (hit?.kind === "building") expect(chapterAt(hit.chapter).act, lm.id).toBe(lm.act);
      }
      expect(pickTownAt(p, anchors, undefined, true).hit, lm.id).toBeNull();
    }
    const house = STORYBOOK_LANDMARKS.find((lm) => lm.kind === "harbor_boathouse")!;
    expect(pick(projected(point(house.x, house.z)))).toEqual({ kind: "building", chapter: 35 });
  });

  it("门廊顶梁打开本幕手账，穿过门洞不触发卡片", () => {
    for (const { id, act, x, z } of COURTYARD_GATES) {
      const foot = z * sin - meadowHeight(x, z) * cos;
      const gate = pick(point(x, foot - 2.7 * cos));
      expect(gate?.kind, id).toBe("building");
      if (gate?.kind === "building") expect(chapterAt(gate.chapter).act, id).toBe(act);
      if (act === 1) expect(gate).toEqual({ kind: "building", chapter: 4 });
      expect(pick(point(x, foot)), id).toBeNull();
    }
  });
  it("全部工位与引线端点悬停、点击命中同一探针，人物本体不被背后的工位抢走", () => {
    for (let n = 1; n <= 40; n++) {
      for (const p of [instrument(n), guidePoint(n)]) {
        const hover = inspect(p, 0, undefined, undefined, true);
        expect(hover?.chapter, `#${n}`).toBe(n);
        expect(pick(p), `#${n}`).toEqual({ kind: "device", probe: hover });
      }
    }
    for (const anchor of anchors) {
      const p = npcFeetProjected(anchor);
      p.y -= UNIT * 0.36;
      expect(pick(p), anchor.stationId).toEqual({ kind: "npc", id: anchor.stationId });
    }
  });

  it("引线端点只补足装置外沿的小范围，保留其外侧地面寻路", () => {
    const p = guidePoint(1);
    const inside = { ...p, y: p.y - 0.14 * UNIT };
    const outside = { ...p, y: p.y - 0.16 * UNIT };
    const hover = inspect(inside, 0, undefined, undefined, true);
    expect(hover).toEqual({ chapter: 1, kind: "court", index: 0, position: instrument(1) });
    expect(pick(inside)).toEqual({ kind: "device", probe: hover });
    expect(inspect(outside, 0, undefined, undefined, true)).toBeNull();
    expect(pick(outside)).toBeNull();
  });

  it("岔路木牌、渡口、各泊船独立，渡口和岸之间不构成整块热区", () => {
    SIGNPOSTS.forEach(({ id, x, z }, i) => {
      const p = point(x + (i % 2 ? -0.4 : 0.4), z * sin - height(x, z) * cos - 1.02);
      expect(pick(p), id).toEqual({ kind: "signpost", id });
    });
    for (const wp of WAYPOINTS) {
      const p = point(wp.x, wp.z * sin - (land(wp.x, wp.z) + 0.45) * cos);
      expect(pick(p), wp.id).toEqual({ kind: "pier", id: wp.id });
    }
    for (const { x, z, pierId } of MOORED_TOUR_BOATS) {
      expect(pick(point(x, z * sin - (waterLine(x, z) + 0.85) * cos)), pierId).toEqual({
        kind: "pier",
        id: pierId,
      });
    }
    expect(pick(projected(parkLandings[33]!))).toBeNull();
    expect(pick(projected(point(-39.2, -22)))).toBeNull();
  });

  it("平移和侧栏安全区改变后，草地关闭卡片且只向真实地面发起一次寻路，卸载后解绑", () => {
    const host = Object.assign(new EventTarget(), {
      dataset: { tier: "L1" },
      focus: vi.fn(),
      style: { cursor: "pointer" },
    }) as unknown as HTMLElement;
    const ctl = new AbortController();
    const cam = new Camera();
    const p = projected(parkLandings[33]!);
    cam.resize(1440, 850);
    cam.select("stroll", p);
    cam.setSafeInsets({ right: 464 });
    cam.finish();
    cam.pan(-63, 47);
    const event = (target = p, type = "pointerdown") =>
      Object.assign(new Event(type, { cancelable: true }), {
        button: 0,
        offsetX: (target.x - cam.view.x) * cam.view.z,
        offsetY: (target.y - cam.view.y) * cam.view.z,
      });
    const walkTo = vi.fn(),
      onClear = vi.fn();
    const world = makeWorld();
    const stage = {
      signal: ctl.signal,
      world,
      getView: () => cam.view,
      getShibaPose: () => undefined,
      restore: vi.fn(),
      walkTo,
    } as unknown as TownStage;
    const tour = new Tour();
    tour.panel("contents");
    vi.stubGlobal("window", new EventTarget());
    try {
      installTownPicking(host, stage, tour, anchors, { disabled: () => false, onClear });
      host.dispatchEvent(event());
      expect(tour.get().panel).toBeNull();
      expect(onClear).toHaveBeenCalledOnce();
      expect(walkTo).toHaveBeenCalledWith(pickFloor(world, p));
      // A delayed probe callback cannot reopen the card after crossing to grass.
      const probe = { kind: "court" as const, chapter: 33, index: 0, position: instrument(33) };
      host.dispatchEvent(event(probe.position, "pointermove"));
      tour.probe(probe, false);
      expect(tour.get().hover?.chapter).toBe(33);
      host.dispatchEvent(event(p, "pointermove"));
      tour.probe(probe, false);
      expect(host.style.cursor).toBe("");
      expect(tour.get().hover).toBeNull();
      ctl.abort();
      host.dispatchEvent(event());
      expect(walkTo).toHaveBeenCalledOnce();
      expect(tour.allowProbeHover).toBeUndefined();
    } finally {
      ctl.abort();
      tour.dispose();
      vi.unstubAllGlobals();
    }
  });
});
