import { describe, expect, it } from "vitest";
import { land, waterLine } from "../../sim/town/park";
import { COURTYARD_GATES, GUILD_PAVILIONS } from "../../sim/town/pavilions";
import { SIGNPOSTS } from "../../sim/town/signposts";
import { MOORED_TOUR_BOATS } from "../../sim/town/storybookWorld";
import { WAYPOINTS } from "../../sim/town/waypoints";
import { cos, east, height, meadowHeight, point, sin, south, UNIT } from "../../sim/town/world";
import type { palette } from "./atlas";
import { uniforms } from "./lighting";
import { Kit } from "./scene";
import { pickSignpostAt } from "./signposts";
import {
  mountVillageProps,
  pavilionProjectedCenter,
  pavilionScreenAnchor,
  pickFerryPierAt,
  pickGuildPavilionAt,
} from "./villageProps";

describe("纯 3D HD-2D 聚落基础设施与行会藏书亭渲染器 (villageProps)", () => {
  it("8 座独立主题书屋、9 座渡口与 9 艘停泊木游船屏幕投影拾取精确命中", () => {
    const kinds = new Set(GUILD_PAVILIONS.map((p) => p.architectureKind));
    expect(kinds.size).toBe(8);

    for (const pav of GUILD_PAVILIONS) {
      const center = pavilionProjectedCenter(pav);
      const hit = pickGuildPavilionAt(center);
      expect(hit?.id).toBe(pav.id);

      const anchor = pavilionScreenAnchor(pav, {
        x: center.x - 200,
        y: center.y - 150,
        z: 1,
        w: 800,
        h: 600,
      });
      expect(anchor.visible).toBe(true);
      expect(Math.round(anchor.x)).toBe(200);
    }
    expect(pickGuildPavilionAt(point(0, -48))).toBeNull();
    expect(pickFerryPierAt(point(-999, -999))).toBeNull();
    expect(WAYPOINTS).toHaveLength(9);

    // G8 tall narrow lighthouse (4.65m tall, 2.22m wide): top cupola hits G8, empty flank misses
    const g8 = GUILD_PAVILIONS.find((p) => p.id === "G8")!;
    const g8FootY = (g8.z + 0.12) * sin - meadowHeight(g8.x, g8.z) * cos;
    expect(pickGuildPavilionAt(point(g8.x, g8FootY - 4.4))?.id).toBe("G8");
    expect(pickGuildPavilionAt(point(g8.x + 1.85, south(pavilionProjectedCenter(g8))))).toBeNull();

    // G1 pitched roof sky corner does not steal walk clicks
    const g1 = GUILD_PAVILIONS.find((p) => p.id === "G1")!;
    const g1FootY = (g1.z + 0.12) * sin - meadowHeight(g1.x, g1.z) * cos;
    expect(pickGuildPavilionAt(point(g1.x - 1.65, g1FootY - 3.65))).toBeNull();

    // S1 signpost asymmetric 3D T-profile: upper/lower directional arrow blades hit S1, sky above 1.4m cap & lower flank miss
    const s1 = SIGNPOSTS[0]!;
    const s1FootY = s1.z * sin - height(s1.x, s1.z) * cos;
    expect(pickSignpostAt(point(east(point(s1.x, s1.z)) + 0.45, s1FootY - 1.05))?.id).toBe(s1.id);
    expect(pickSignpostAt(point(east(point(s1.x, s1.z)) - 0.42, s1FootY - 0.82))?.id).toBe(s1.id);
    expect(pickSignpostAt(point(east(point(s1.x, s1.z)) + 0.45, s1FootY - 1.65))).toBeNull();
    expect(pickSignpostAt(point(east(point(s1.x, s1.z)) + 0.52, s1FootY - 0.35))).toBeNull();

    // Clicking any of the 9 moored canopy wooden tour boats resolves its matching ferry pier
    expect(MOORED_TOUR_BOATS).toHaveLength(9);
    for (const boat of MOORED_TOUR_BOATS) {
      const wy = waterLine(boat.x, boat.z);
      const hit = pickFerryPierAt(point(boat.x, boat.z * sin - (wy + 0.85) * cos));
      expect(hit?.id, boat.id).toBe(boat.pierId);
    }
    // P2-14: Wide piers (W7 6.4m span & W8) hit both the shore bell post and water mooring skiff
    for (const pierId of ["W7", "W8"] as const) {
      const wp = WAYPOINTS.find((w) => w.id === pierId)!;
      const shoreHit = pickFerryPierAt(point(wp.x, wp.z * sin - (land(wp.x, wp.z) + 0.45) * cos));
      const boatHit = pickFerryPierAt(
        point(wp.mooringX, wp.mooringZ * sin - (waterLine(wp.mooringX, wp.mooringZ) + 0.25) * cos),
      );
      expect(shoreHit?.id, `${pierId} shore bell`).toBe(pierId);
      expect(boatHit?.id, `${pierId} moored boat`).toBe(pierId);
    }

    // Wooden pier W1: clicking actual planks or bell post hits W1, while adjacent empty meadow grass misses
    const w1 = WAYPOINTS.find((w) => w.id === "W1")!;
    const w1MidX = (w1.x + w1.mooringX) * 0.5;
    const w1DeckY = Math.max(waterLine(w1.mooringX, w1.mooringZ), land(w1.x, w1.z) - 0.24) + 0.38;
    expect(pickFerryPierAt(point(w1MidX, w1.z * sin - w1DeckY * cos))?.id).toBe("W1");
    expect(pickFerryPierAt(point(-39.2, -22.0 * sin - land(-39.2, -22.0) * cos))).toBeNull();
    expect(pickFerryPierAt(point(-39.6, -20.3 * sin - land(-39.6, -20.3) * cos))).toBeNull();
    expect(UNIT).toBe(50);
  });

  it("可在无 DOM/WebGL 上下文中以纯 3D HD-2D 构件安全挂载 8 书屋、9 渡口、路牌、院门与 8 幕院墙", () => {
    const fakeArt = {
      get: () => null,
      dispose: () => {},
    } as unknown as ReturnType<typeof palette>;
    const kit = new Kit(fakeArt, uniforms());
    const handle = mountVillageProps(kit, { includeSettlement: true });
    expect(handle.pavilions).toHaveLength(8);
    expect(handle.pierCount).toBe(9);
    expect(handle.signpostCount).toBeGreaterThanOrEqual(8);
    expect(handle.gateCount).toBe(COURTYARD_GATES.length);
    // Zero 2D flat building/prop cutout texture sheets mounted into the 3D WebGL scene
    expect(kit.textures).toHaveLength(0);
    expect(kit.cutPaper.size).toBe(0);
    expect(kit.lamps.length).toBeGreaterThanOrEqual(24);
    kit.dispose();
  });

  it("坚持 100% 纯 3D Kit 几何渲染（cutPaper.size === 0，零 2D 贴图感）并触发 onTextureReady", () => {
    const fakeArt = {
      get: () => null,
      dispose: () => {},
    } as unknown as ReturnType<typeof palette>;
    const kit = new Kit(fakeArt, uniforms());

    let readyCalled = false;
    const handle = mountVillageProps(kit, {
      includeSettlement: true,
      onTextureReady: () => {
        readyCalled = true;
      },
    });
    expect(readyCalled).toBe(true);
    expect(handle.pavilions).toHaveLength(8);
    expect(handle.pierCount).toBe(9);
    expect(handle.signpostCount).toBeGreaterThanOrEqual(8);
    expect(handle.gateCount).toBe(COURTYARD_GATES.length);
    expect(kit.textures).toHaveLength(0);
    expect(kit.cutPaper.size).toBe(0);
    expect(kit.lamps.length).toBeGreaterThanOrEqual(24);
    expect(kit.shadowTop).toBeGreaterThanOrEqual(4.5);

    kit.dispose();
  });
});
