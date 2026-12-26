import { describe, expect, it } from "vitest";
import { districtAt } from "./districts";
import { attendants, bank, nearBridge, nearPlot } from "./park";
import {
  ARCADE_SLUICES,
  COURTYARD_APRONS,
  GUILD_PAVILIONS,
  nearestPavilion,
  pavilionById,
  pavilionForAct,
  pavilionForChapter,
  VILLAGE_CORRIDORS,
  VILLAGE_FENCE_RUNS,
} from "./pavilions";
import { SIGNPOSTS } from "./signposts";
import { auditEnvelopeClearance } from "./storybookWorld";
import { WAYPOINTS } from "./waypoints";
import { east, makeWorld, south, TILE, walkable, wet } from "./world";

describe("八幕行会藏书亭与村落聚落空间规划 (pavilions)", () => {
  const world = makeWorld();

  it("8 座行会藏书亭与八幕严格一一对应，且全部通过全包络净空硬门禁", () => {
    expect(GUILD_PAVILIONS).toHaveLength(8);
    const acts = GUILD_PAVILIONS.map((p) => p.act);
    expect(acts).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

    for (const p of GUILD_PAVILIONS) {
      expect(pavilionById(p.id)).toBe(p);
      expect(pavilionForAct(p.act)).toBe(p);
      expect(districtAt(p.x, p.z)).toBe(p.act);
      expect(wet(p.x, p.z)).toBe(false);
      expect(bank(p.x, p.z)).toBeGreaterThan(1.3);
      expect(nearPlot(p.x, p.z, 0.95)).toBe(false);
      expect(nearBridge(p.x, p.z, 0.95)).toBe(false);

      const env = auditEnvelopeClearance({
        id: p.id,
        x: p.x,
        z: p.z,
        w: p.width,
        d: p.depth,
        projectedH: 3.3,
      });
      expect(env.violations, `${p.id} full-envelope`).toEqual([]);
      expect(env.slope, `${p.id} slope`).toBeLessThanOrEqual(0.38);

      // Zero collision with waypoints, signposts, and attendants
      for (const wp of WAYPOINTS) {
        expect(Math.hypot(wp.x - p.x, wp.z - p.z)).toBeGreaterThan(1.5);
      }
      for (const sp of SIGNPOSTS) {
        expect(Math.hypot(sp.x - p.x, sp.z - p.z)).toBeGreaterThan(1.2);
      }
      for (const [, , , ax, az] of attendants) {
        expect(Math.hypot(ax - p.x, az - p.z)).toBeGreaterThan(1.2);
      }

      // Approach landing tile must be directly walkable
      const gx = Math.floor(p.landing.x / TILE);
      const gy = Math.floor(p.landing.y / TILE);
      expect(walkable(world, gx, gy), `${p.id} landing walkable`).toBe(true);
    }
  });

  it("40 章主院均可唯一定位到所属幕的行会藏书亭，近距探测精确命中", () => {
    for (let ch = 1; ch <= 40; ch++) {
      const pav = pavilionForChapter(ch);
      expect(pav.act).toBeGreaterThanOrEqual(1);
      expect(pav.act).toBeLessThanOrEqual(8);
    }
    const g5 = pavilionById("G5");
    expect(nearestPavilion(g5.x + 0.4, g5.z + 0.5, 2.8)?.id).toBe("G5");
    expect(nearestPavilion(0, -45, 2.5)).toBeNull();
  });

  it("5 座街机水闸操控台全部通过全包络净空硬门禁且落地可行走", () => {
    expect(ARCADE_SLUICES).toHaveLength(5);
    for (const s of ARCADE_SLUICES) {
      expect(wet(s.x, s.z), `${s.id} dry`).toBe(false);
      const env = auditEnvelopeClearance({
        id: s.id,
        x: s.x,
        z: s.z,
        w: 1.6,
        d: 1.0,
        projectedH: 1.8,
      });
      expect(env.violations, `${s.id} full-envelope`).toEqual([]);
      const lx = Math.floor(s.landing.x / TILE);
      const ly = Math.floor(s.landing.y / TILE);
      expect(walkable(world, lx, ly), `${s.id} landing walkable`).toBe(true);
      expect(Math.hypot(east(s.landing) - s.x, south(s.landing) - s.z)).toBeLessThan(3.0);
    }

    expect(VILLAGE_CORRIDORS.length).toBeGreaterThanOrEqual(10);
    expect(VILLAGE_FENCE_RUNS.length).toBeGreaterThanOrEqual(10);
    expect(COURTYARD_APRONS.length).toBe(30);
    // Act 5 West Bank vertical slice has rich village corridors and warm lantern fence runs
    expect(VILLAGE_CORRIDORS.filter((c) => c.act === 5).length).toBeGreaterThanOrEqual(3);
    expect(VILLAGE_FENCE_RUNS.filter((f) => f.act === 5).length).toBeGreaterThanOrEqual(4);
  });
});
