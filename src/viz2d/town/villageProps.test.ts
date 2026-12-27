import { describe, expect, it } from "vitest";
import { waterLine } from "../../sim/town/park";
import { COURTYARD_GATES, GUILD_PAVILIONS } from "../../sim/town/pavilions";
import { SIGNPOSTS } from "../../sim/town/signposts";
import { MOORED_TOUR_BOATS } from "../../sim/town/storybookWorld";
import { WAYPOINTS } from "../../sim/town/waypoints";
import { cos, east, height, meadowHeight, point, sin, south, UNIT } from "../../sim/town/world";
import type { palette } from "./atlas";
import { uniforms } from "./lighting";
import { Kit } from "./scene";
import { getShangrilaArt } from "./shangrilaArt";
import { buildShangrilaReliefGeometry, SHANGRILA_RELIEF_KIND } from "./shangrilaRelief";
import { SHANGRILA_ATLAS, type ShangrilaSpriteId } from "./shangrilaTexels";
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

    // S1 signpost contoured T-profile: upper arrow board hits S1, lower transparent flank misses
    const s1 = SIGNPOSTS[0]!;
    const s1FootY = s1.z * sin - height(s1.x, s1.z) * cos;
    expect(pickSignpostAt(point(east(point(s1.x, s1.z)) + 0.45, s1FootY - 1.5))?.id).toBe(s1.id);
    expect(pickSignpostAt(point(east(point(s1.x, s1.z)) + 0.52, s1FootY - 0.35))).toBeNull();

    // Clicking any of the 9 moored canopy wooden tour boats resolves its matching ferry pier
    expect(MOORED_TOUR_BOATS).toHaveLength(9);
    for (const boat of MOORED_TOUR_BOATS) {
      const wy = waterLine(boat.x, boat.z);
      const hit = pickFerryPierAt(point(boat.x, boat.z * sin - (wy + 0.85) * cos));
      expect(hit?.id, boat.id).toBe(boat.pierId);
    }
    expect(UNIT).toBe(50);
  });

  it("可在无 DOM/WebGL 上下文中以纯 3D HD-2D 构件安全挂载 8 书屋、9 渡口、路牌、9 院门与 8 幕院墙", () => {
    const fakeArt = {
      get: () => null,
      dispose: () => {},
    } as unknown as ReturnType<typeof palette>;
    const kit = new Kit(fakeArt, uniforms());
    const handle = mountVillageProps(kit, { includeSettlement: true });
    expect(handle.pavilions).toHaveLength(8);
    expect(handle.pierCount).toBe(9);
    expect(handle.signpostCount).toBeGreaterThanOrEqual(12);
    expect(handle.gateCount).toBe(COURTYARD_GATES.length);
    // Zero 2D flat building/prop texture sheets mounted into the 3D WebGL scene
    expect(kit.textures).toHaveLength(0);
    expect(kit.cutPaper.size).toBe(0);
    expect(kit.lamps.length).toBeGreaterThanOrEqual(24);
    kit.dispose();
  });

  it("传入 shangrilaImage 时通过共享 ShangrilaArt 单纹理单 lit 材质挂载 8 书屋、花篱与路牌", () => {
    const fakeArt = {
      get: () => null,
      dispose: () => {},
    } as unknown as ReturnType<typeof palette>;
    const mockShangrila = { width: 16, height: 16 } as unknown as HTMLCanvasElement;
    const kit = new Kit(fakeArt, uniforms());

    const artA = getShangrilaArt(kit, mockShangrila);
    const artB = getShangrilaArt(kit, mockShangrila);
    expect(artA).toBe(artB);

    const handle = mountVillageProps(kit, {
      includeSettlement: true,
      shangrilaImage: mockShangrila,
    });
    expect(handle.pavilions).toHaveLength(8);
    expect(handle.pierCount).toBe(9);
    expect(handle.signpostCount).toBeGreaterThanOrEqual(12);
    expect(handle.gateCount).toBe(COURTYARD_GATES.length);
    expect(kit.textures).toHaveLength(1);
    expect(kit.cutPaper.size).toBe(1);
    expect(kit.lamps.length).toBeGreaterThanOrEqual(24);

    // Animated card supports dynamic frame + flipX UV updates + waterContact
    const anim = artA.card("butterfly_gold_open", 0, 1, 0, { width: 0.6, pass: "effect" });
    const uvAttr = anim.meshGeometry.getAttribute("uv");
    const uBefore = uvAttr.getX(0);
    anim.setFrame("butterfly_gold_fold", true);
    expect(uvAttr.getX(0)).not.toBe(uBefore);

    // Water contact shadow mounts cleanly for boats & waterfowl
    artA.card("tour_boat_horizontal", 2, 0, 2, {
      width: 2.8,
      waterContact: { rx: 1.4, rz: 0.58, alpha: 0.56 },
    });

    kit.dispose();
  });

  it("全部 54 个 Banana3 精灵三维深度浮雕网格在 53° 正交投影下零变形且 Y>=0", () => {
    const ids = Object.keys(SHANGRILA_ATLAS.frames) as ShangrilaSpriteId[];
    expect(ids).toHaveLength(54);

    for (const id of ids) {
      const { aspect } = SHANGRILA_ATLAS.frames[id];
      const projW = 2.4;
      const projH = projW / aspect;
      const built = buildShangrilaReliefGeometry(id, projW, projH, false);
      const pos = built.geometry.getAttribute("position");
      const norm = built.geometry.getAttribute("normal");
      expect(pos.count).toBe((built.nx + 1) * (built.ny + 1));
      expect(norm.count).toBe(pos.count);

      if (SHANGRILA_RELIEF_KIND[id] === "ground_flat") {
        for (let i = 0; i < pos.count; i++) {
          expect(pos.getY(i)).toBeCloseTo(0.014, 5);
          expect(norm.getY(i)).toBeCloseTo(1, 4);
        }
      } else {
        const stride = built.nx + 1;
        for (let j = 0; j <= built.ny; j++) {
          const expectedS = (j / built.ny) * projH;
          for (let i = 0; i <= built.nx; i++) {
            const idx = j * stride + i;
            const y = pos.getY(idx);
            const z = pos.getZ(idx);
            expect(y).toBeGreaterThanOrEqual(-1e-6);
            expect(y * cos - z * sin).toBeCloseTo(expectedS, 4);
          }
        }
      }
      built.geometry.dispose();
    }
  });
});
