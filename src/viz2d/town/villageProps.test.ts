import { describe, expect, it } from "vitest";
import { GUILD_PAVILIONS } from "../../sim/town/pavilions";
import { WAYPOINTS } from "../../sim/town/waypoints";
import { point, UNIT } from "../../sim/town/world";
import type { palette } from "./atlas";
import { uniforms } from "./lighting";
import { Kit } from "./scene";
import {
  mountVillageProps,
  pavilionProjectedCenter,
  pavilionScreenAnchor,
  pickFerryPierAt,
  pickGuildPavilionAt,
} from "./villageProps";

describe("纯 3D HD-2D 聚落基础设施与行会藏书亭渲染器 (villageProps)", () => {
  it("8 座行会藏书亭与 9 座渡口屏幕投影拾取精确命中", () => {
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
    expect(UNIT).toBe(50);
  });

  it("可在无 DOM/WebGL 上下文中以纯 3D HD-2D 构件安全挂载全部 8 亭、渡口、路牌与聚落围栏", () => {
    const fakeArt = {
      get: () => null,
      dispose: () => {},
    } as unknown as ReturnType<typeof palette>;
    const kit = new Kit(fakeArt, uniforms());
    const handle = mountVillageProps(kit, { includeSettlement: true });
    expect(handle.pavilions).toHaveLength(8);
    expect(handle.pierCount).toBe(9);
    expect(handle.signpostCount).toBeGreaterThanOrEqual(12);
    // Zero 2D flat building/prop texture sheets mounted into the 3D WebGL scene
    expect(kit.textures).toHaveLength(0);
    expect(kit.cutPaper.size).toBe(0);
    expect(kit.lamps.length).toBeGreaterThanOrEqual(24);
    kit.dispose();
  });
});
