import { describe, expect, it } from "vitest";
import { preparePatrol } from "./community";
import { districtAt } from "./districts";
import { storybookLandmarkFootprints } from "./fixtures";
import { route } from "./navigation";
import { ARCADE_SLUICES, GUILD_PAVILIONS } from "./pavilions";
import { SIGNPOSTS } from "./signposts";
import {
  auditEnvelopeClearance,
  auditStorybookSightlines,
  STORYBOOK_BUTTERFLIES,
  STORYBOOK_COVE_LILIES,
  STORYBOOK_LANDMARKS,
} from "./storybookWorld";
import { WAYPOINTS } from "./waypoints";
import { makeWorld, parkLandings, point, spawn, TILE, walkable } from "./world";

const sharedWorld = makeWorld();

describe("真 3D HD-2D 八幕建筑群与全包络几何净空硬门禁 (storybookWorld)", () => {
  it("精简优选 24~28 处开阔草坪地标，覆盖全部 8 大幕与全部 14 种建筑/奇观且无 #17 夹缝穿模屋", () => {
    expect(STORYBOOK_LANDMARKS.length).toBeGreaterThanOrEqual(24);
    expect(STORYBOOK_LANDMARKS.length).toBeLessThanOrEqual(28);
    expect(STORYBOOK_LANDMARKS.some((l) => l.id === "sb-a5-cafe-west")).toBe(false);

    const acts = new Set(STORYBOOK_LANDMARKS.map((l) => l.act));
    expect([...acts].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

    const kinds = new Set(STORYBOOK_LANDMARKS.map((l) => l.kind));
    expect(kinds.size).toBe(14);

    for (const lm of STORYBOOK_LANDMARKS) {
      expect(districtAt(lm.x, lm.z), lm.id).toBe(lm.act);
    }
  });

  it("全包络 9 点+边线硬门禁：水岸>=1.15m、山石净距、坡度<=0.38m、楼梯/桥/露台/院落>=0.95m、0 视线遮挡", () => {
    for (const lm of STORYBOOK_LANDMARKS) {
      const res = auditEnvelopeClearance({
        id: lm.id,
        x: lm.x,
        z: lm.z,
        w: lm.footprintW,
        d: lm.footprintD,
        projectedH: lm.projectedH,
      });
      expect(res.violations, `${lm.id} (${lm.x}, ${lm.z})`).toEqual([]);
      expect(res.slope, `${lm.id} slope`).toBeLessThanOrEqual(0.38);
    }
    expect(auditStorybookSightlines()).toEqual({
      npcOcclusions: 0,
      plotOcclusions: 0,
      wetOrBridgeViolations: 0,
    });
  });

  it("全园 60 处建筑/藏书亭/街机台/路牌/渡口两两互不重叠，且不阻断巡逻环与全部 40 院寻路", () => {
    const all = [
      ...STORYBOOK_LANDMARKS.map((l) => ({ id: l.id, x: l.x, z: l.z, w: l.footprintW, d: l.footprintD })),
      ...GUILD_PAVILIONS.map((p) => ({ id: p.id, x: p.x, z: p.z, w: p.width, d: p.depth })),
      ...ARCADE_SLUICES.map((s) => ({ id: s.id, x: s.x, z: s.z, w: 1.6, d: 1.0 })),
      ...SIGNPOSTS.map((s) => ({ id: s.id, x: s.x, z: s.z, w: 0.6, d: 0.6 })),
      ...WAYPOINTS.map((w) => ({ id: w.id, x: w.x, z: w.z, w: 1.0, d: 1.0 })),
    ];
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i]!;
        const b = all[j]!;
        const dx = Math.max(0, a.x - a.w / 2 - (b.x + b.w / 2), b.x - b.w / 2 - (a.x + a.w / 2));
        const dz = Math.max(0, a.z - a.d / 2 - (b.z + b.d / 2), b.z - b.d / 2 - (a.z + a.d / 2));
        expect(Math.hypot(dx, dz), `${a.id} vs ${b.id}`).toBeGreaterThanOrEqual(0.5);
      }
    }

    // Prevent roof merging between large buildings (>= 4m wide) and front-back occlusion behind Guild Pavilions.
    const largeBuildings = STORYBOOK_LANDMARKS.filter((l) => l.footprintW >= 4.0);
    for (let i = 0; i < largeBuildings.length; i++) {
      for (let j = i + 1; j < largeBuildings.length; j++) {
        const a = largeBuildings[i]!;
        const b = largeBuildings[j]!;
        expect(Math.hypot(a.x - b.x, a.z - b.z), `${a.id} vs ${b.id} roof spacing`).toBeGreaterThanOrEqual(
          9.0,
        );
      }
    }
    for (const lm of STORYBOOK_LANDMARKS) {
      for (const pav of GUILD_PAVILIONS) {
        const behindPavilion = Math.abs(lm.x - pav.x) < 3.0 && pav.z - lm.z > 0 && pav.z - lm.z < 5.0;
        expect(behindPavilion, `${lm.id} occluded behind ${pav.id}`).toBe(false);
      }
    }

    expect(preparePatrol(sharedWorld).length).toBeGreaterThan(20);
    for (let ch = 1; ch <= 40; ch++) {
      expect(route(sharedWorld, spawn, parkLandings[ch]!).length, `route to #${ch}`).toBeGreaterThan(0);
    }
  });

  it("全部地标均接入实体物理碰撞，且保留炊烟、彩蝶与睡莲生态锚点", () => {
    expect(storybookLandmarkFootprints).toHaveLength(STORYBOOK_LANDMARKS.length);
    for (const lm of STORYBOOK_LANDMARKS) {
      const center = point(lm.x, lm.z);
      expect(
        walkable(sharedWorld, Math.floor(center.x / TILE), Math.floor(center.y / TILE)),
        `${lm.id} solid barrier`,
      ).toBe(false);
    }
    expect(STORYBOOK_LANDMARKS.filter((l) => l.hasChimneySmoke).length).toBeGreaterThanOrEqual(4);
    expect(STORYBOOK_BUTTERFLIES.length).toBeGreaterThanOrEqual(8);
    expect(STORYBOOK_COVE_LILIES.length).toBeGreaterThanOrEqual(6);
  });
});
