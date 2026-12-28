import { describe, expect, it } from "vitest";
import { districtAt } from "./districts";
import { clearSegment } from "./navigation";
import {
  attendants,
  bank,
  inner,
  nearBridge,
  nearPlot,
  onWater,
  pathDistance,
  pavingDistance,
  plots,
} from "./park";
import {
  COURTYARD_APRONS,
  COURTYARD_GATES,
  courtyardWallFootprints,
  GUILD_PAVILIONS,
  nearestPavilion,
  pavilionById,
  pavilionForAct,
  pavilionForChapter,
  RESOLVED_COURTYARD_WALLS,
  VILLAGE_CORRIDORS,
  VILLAGE_FENCE_RUNS,
} from "./pavilions";
import { SIGNPOSTS } from "./signposts";
import { auditEnvelopeClearance } from "./storybookWorld";
import { WAYPOINTS } from "./waypoints";
import { crossings, makeWorld, point, TILE, walkable, wet } from "./world";

describe("八幕行会藏书亭与村落聚落空间规划 (pavilions)", () => {
  const world = makeWorld();

  it("8 座行会藏书亭与八幕严格一一对应，且全部通过全包络净空硬门禁", () => {
    expect(GUILD_PAVILIONS).toHaveLength(8);
    const acts = GUILD_PAVILIONS.map((p) => p.act);
    expect(acts).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    // All 8 Acts have unique bespoke bookhouse architectures
    expect(new Set(GUILD_PAVILIONS.map((p) => p.architectureKind)).size).toBe(8);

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

      // Approach landing tile must be directly walkable and NEVER on the north/back occlusion side of its bookhouse (P1-10)
      const gx = Math.floor(p.landing.x / TILE);
      const gy = Math.floor(p.landing.y / TILE);
      expect(walkable(world, gx, gy), `${p.id} landing walkable`).toBe(true);
      const isSouthFront = p.landingZ >= p.z + p.depth * 0.5 + 0.25;
      const isSideClear = Math.abs(p.landingX - p.x) >= p.width * 0.5 + 0.2 && p.landingZ >= p.z;
      expect(
        isSouthFront || isSideClear,
        `${p.id} landing (${p.landingX},${p.landingZ}) strictly south/side of bookhouse (${p.x},${p.z})`,
      ).toBe(true);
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

  it("八幕连续合围院墙折线 (55~75段)、青石板院路、迎宾院门 (8~10座) 与 30 座院落前坪配置完整", () => {
    expect(VILLAGE_CORRIDORS.length).toBeGreaterThanOrEqual(16);
    expect(new Set(VILLAGE_CORRIDORS.map((c) => c.act)).size).toBe(8);
    expect(VILLAGE_FENCE_RUNS.length).toBeGreaterThanOrEqual(55);
    expect(VILLAGE_FENCE_RUNS.length).toBeLessThanOrEqual(75);
    expect(new Set(VILLAGE_FENCE_RUNS.map((f) => f.act)).size).toBe(8);
    expect(new Set(VILLAGE_FENCE_RUNS.map((f) => f.theme)).size).toBe(8);
    for (const run of VILLAGE_FENCE_RUNS) {
      expect(Math.hypot(run.to[0] - run.from[0], run.to[1] - run.from[1])).toBeGreaterThanOrEqual(2.0);
      for (let i = 0; i <= 10; i++) {
        const t = i / 10;
        const fx = run.from[0] + (run.to[0] - run.from[0]) * t;
        const fz = run.from[1] + (run.to[1] - run.from[1]) * t;
        expect(wet(fx, fz), `${run.id} sample ${i} dry`).toBe(false);
        expect(nearPlot(fx, fz, 0.85), `${run.id} sample ${i} clear of plots`).toBe(false);
      }
    }

    expect(COURTYARD_GATES.length).toBeGreaterThanOrEqual(8);
    expect(COURTYARD_GATES.length).toBeLessThanOrEqual(10);
    expect(new Set(COURTYARD_GATES.map((g) => g.act)).size).toBe(8);
    for (const gate of COURTYARD_GATES) {
      expect(gate.yaw, `${gate.id} frontal yaw=0`).toBe(0);
      expect(gate.label.length, `${gate.id} label`).toBeGreaterThan(2);
      expect(gate.span).toBeGreaterThanOrEqual(2.8);
      expect(gate.span).toBeLessThanOrEqual(3.2);
      expect(pathDistance(gate.x, gate.z), `${gate.id} on main road`).toBeLessThan(0.65);
      const px = gate.span * 0.44;
      const pts = [
        [gate.x, gate.z],
        [gate.x + px, gate.z],
        [gate.x - px, gate.z],
      ] as const;
      for (const [gx, gz] of pts) {
        expect(wet(gx, gz), `${gate.id} dry`).toBe(false);
        for (const wp of WAYPOINTS) {
          expect(Math.hypot(gx - wp.x, gz - wp.z), `${gate.id} clear of ${wp.id}`).toBeGreaterThanOrEqual(
            3.2,
          );
          expect(
            Math.hypot(gx - wp.mooringX, gz - wp.mooringZ),
            `${gate.id} clear of ${wp.id} mooring`,
          ).toBeGreaterThanOrEqual(3.2);
        }
        for (const pav of GUILD_PAVILIONS) {
          expect(Math.hypot(gx - pav.x, gz - pav.z), `${gate.id} clear of ${pav.id}`).toBeGreaterThanOrEqual(
            3.4,
          );
          expect(
            Math.hypot(gx - pav.landingX, gz - pav.landingZ),
            `${gate.id} clear of ${pav.id} landing`,
          ).toBeGreaterThanOrEqual(3.4);
        }
        for (const pl of plots) {
          expect(Math.hypot(gx - pl.x, gz - pl.z), `${gate.id} clear of plot#${pl.n}`).toBeGreaterThanOrEqual(
            2.5,
          );
        }
      }
      // Every signpost must stay >= 2.4m clear of every courtyard archway gate center
      for (const sp of SIGNPOSTS) {
        expect(
          Math.hypot(sp.x - gate.x, sp.z - gate.z),
          `${sp.id} clear of ${gate.id}`,
        ).toBeGreaterThanOrEqual(2.4);
      }
      // Archway gate center doorway must stay 100% frontally passable N-S (P1-02)
      const gc = point(gate.x, gate.z);
      expect(
        walkable(world, Math.floor(gc.x / TILE), Math.floor(gc.y / TILE)),
        `${gate.id} doorway open`,
      ).toBe(true);
      expect(
        clearSegment(world, point(gate.x, gate.z - 0.9), point(gate.x, gate.z + 0.9)),
        `${gate.id} frontal N-S clearSegment open`,
      ).toBe(true);
      // Both left & right masonry gate piers (all 16 piers across 8 gates) must be solid barriers (P2-28)
      for (const side of [-1, 1] as const) {
        const pier = point(gate.x + gate.span * 0.44 * side, gate.z);
        expect(
          walkable(world, Math.floor(pier.x / TILE), Math.floor(pier.y / TILE)),
          `${gate.id} pier(${side}) solid`,
        ).toBe(false);
      }
      // Archway gate pillars/lintel must never sit inside the 53-deg foreground sightline of any of the 17 bridgeheads
      for (const br of crossings) {
        const heads = br.across
          ? ([
              [br.x - br.span / 2 - 0.6, br.z],
              [br.x + br.span / 2 + 0.6, br.z],
            ] as const)
          : ([
              [br.x, br.z - br.span / 2 - 0.6],
              [br.x, br.z + br.span / 2 + 0.6],
            ] as const);
        for (const [hx, hz] of heads) {
          const blocksHead = gate.z > hz - 0.2 && gate.z < hz + 4.5 && Math.abs(gate.x - hx) < 2.2;
          expect(blocksHead, `${gate.id} clear of bridgehead (${hx.toFixed(1)},${hz.toFixed(1)})`).toBe(
            false,
          );
        }
      }
    }

    // Single-source RESOLVED_COURTYARD_WALLS: every surviving segment >= 0.75m & 100% impassable along its normal (P1-01/P1-02)
    expect(RESOLVED_COURTYARD_WALLS.segments.length).toBeGreaterThan(40);
    expect(RESOLVED_COURTYARD_WALLS.corners.length).toBeGreaterThanOrEqual(12);
    for (const seg of RESOLVED_COURTYARD_WALLS.segments) {
      expect(seg.length, `${seg.id} min length`).toBeGreaterThanOrEqual(0.75);
      const nx = -seg.uz;
      const nz = seg.ux;
      // Normal crossing across midpoint (±0.72m) must ALWAYS be blocked!
      expect(
        clearSegment(
          world,
          point(seg.midX - nx * 0.72, seg.midZ - nz * 0.72),
          point(seg.midX + nx * 0.72, seg.midZ + nz * 0.72),
        ),
        `${seg.id} (${seg.midX},${seg.midZ}) impassable normal crossing`,
      ).toBe(false);
    }
    // Every resolved L-corner must sit at an actual intersection of surviving ew + ns segments
    for (const c of RESOLVED_COURTYARD_WALLS.corners) {
      const touchesEw = RESOLVED_COURTYARD_WALLS.segments.some(
        (s) =>
          s.act === c.act &&
          s.orientation === "ew" &&
          (Math.hypot(s.x0 - c.x, s.z0 - c.z) < 0.48 || Math.hypot(s.x1 - c.x, s.z1 - c.z) < 0.48),
      );
      const touchesNs = RESOLVED_COURTYARD_WALLS.segments.some(
        (s) =>
          s.act === c.act &&
          s.orientation === "ns" &&
          (Math.hypot(s.x0 - c.x, s.z0 - c.z) < 0.48 || Math.hypot(s.x1 - c.x, s.z1 - c.z) < 0.48),
      );
      expect(touchesEw && touchesNs, `${c.id} (${c.x},${c.z}) joins surviving ew+ns segments`).toBe(true);
    }

    // Courtyard perimeter walls are solid physical barriers (non-walkable)
    expect(courtyardWallFootprints.length).toBeGreaterThan(40);
    for (const [l, t, r, b] of courtyardWallFootprints) {
      const mc = point((l + r) * 0.5, (t + b) * 0.5);
      expect(walkable(world, Math.floor(mc.x / TILE), Math.floor(mc.y / TILE)), `wall barrier solid`).toBe(
        false,
      );
    }

    // Native terrain pavingDistance covers all outer dry workshops and outer Guild Pavilion plazas
    for (const pl of plots) {
      if (onWater(pl.n) || inner(pl.x, pl.z)) continue;
      expect(pavingDistance(pl.x, pl.z), `plot #${pl.n} bluestone pad`).toBeLessThan(0);
    }
    for (const pav of GUILD_PAVILIONS) {
      if (inner(pav.x, pav.z)) continue;
      expect(pavingDistance(pav.x, pav.z), `${pav.id} bluestone plaza`).toBeLessThan(0);
    }

    expect(COURTYARD_APRONS.length).toBe(30);
    expect(VILLAGE_CORRIDORS.filter((c) => c.act === 5).length).toBeGreaterThanOrEqual(3);
    expect(VILLAGE_FENCE_RUNS.filter((f) => f.act === 5).length).toBeGreaterThanOrEqual(4);
  });
});
