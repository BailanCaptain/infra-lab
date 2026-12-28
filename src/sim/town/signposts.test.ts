import { describe, expect, it } from "vitest";
import { clearSegment, route } from "./navigation";
import { nearestSignpost, SIGNPOSTS, signpostById, walkDistanceMetres } from "./signposts";
import { auditEnvelopeClearance } from "./storybookWorld";
import { snapToWalkable } from "./waypoints";
import { east, makeWorld, parkLandings, point, south, spawn, TILE, walkable, wet } from "./world";

const sharedWorld = makeWorld();

describe("signposts (12 座岔路口实体像素木路牌与精确步距测算)", () => {
  it("keeps all 12 signpost stone plinths strictly on dry ground clear of wet() water and canal rims", () => {
    for (const post of SIGNPOSTS) {
      expect(wet(post.x, post.z), `${post.id} center dry`).toBe(false);
      // Sample full 0.78m radius halo around plinth so 53-deg orthographic projection never overlaps water.
      for (let k = 0; k < 16; k++) {
        const angle = (k * Math.PI) / 8;
        const sx = post.x + Math.cos(angle) * 0.78;
        const sz = post.z + Math.sin(angle) * 0.78;
        expect(wet(sx, sz), `${post.id} halo dir ${k} (${sx.toFixed(2)}, ${sz.toFixed(2)}) dry`).toBe(false);
      }
      const env = auditEnvelopeClearance({
        id: post.id,
        x: post.x,
        z: post.z,
        w: 0.6,
        d: 0.6,
        projectedH: 1.4,
      });
      expect(env.violations, `${post.id} full-envelope`).toEqual([]);
    }
  });

  it("places all 12 signposts beside walkable trail tiles with reachable directional targets", () => {
    expect(SIGNPOSTS).toHaveLength(12);
    // Regression check for P2-23: S1 arrow to W5 points SW (not N)
    const s1 = signpostById("S1")!;
    expect(s1.arms.find((a) => a.targetWaypointId === "W5")?.dir).toBe("SW");
    // Regression check for Shard-B P2-5: S11 #30 points NE while #37 points E (no duplicate compass dirs)
    const s11 = signpostById("S11")!;
    expect(s11.arms.find((a) => a.targetChapter === 30)?.dir).toBe("NE");

    for (const post of SIGNPOSTS) {
      expect(signpostById(post.id)).toBe(post);
      expect(post.arms.length).toBeGreaterThanOrEqual(2);
      expect(new Set(post.arms.map((a) => a.dir)).size, `${post.id} unique arm compass dirs`).toBe(
        post.arms.length,
      );
      // Signpost physical pole center must be a solid barrier in world.ts while standPoint stays clear.
      const pole = point(post.x, post.z);
      expect(
        walkable(sharedWorld, Math.floor(pole.x / TILE), Math.floor(pole.y / TILE)),
        `${post.id} solid pole barrier`,
      ).toBe(false);
      // Direct standPoint (without snapping) must pass boot-radius clearSegment and be reachable from spawn & #01
      expect(
        walkable(sharedWorld, Math.floor(post.standPoint.x / TILE), Math.floor(post.standPoint.y / TILE)),
        `${post.id} raw standPoint walkable`,
      ).toBe(true);
      expect(
        clearSegment(sharedWorld, post.standPoint, post.standPoint, post.act),
        `${post.id} raw standPoint clearSegment (P2-23)`,
      ).toBe(true);
      expect(
        route(sharedWorld, spawn, post.standPoint).length,
        `spawn -> ${post.id} standPoint`,
      ).toBeGreaterThan(0);
      expect(
        route(sharedWorld, parkLandings[1]!, post.standPoint).length,
        `#01 -> ${post.id} standPoint`,
      ).toBeGreaterThan(0);

      const stand = snapToWalkable(sharedWorld, post.standPoint);
      const sx = Math.floor(stand.x / TILE);
      const sy = Math.floor(stand.y / TILE);
      expect(walkable(sharedWorld, sx, sy), `${post.id} standPoint walkable`).toBe(true);
      expect(
        Math.hypot(east(stand) - east(post.standPoint), south(stand) - south(post.standPoint)),
        `${post.id} standPoint alignment`,
      ).toBeLessThan(0.75);

      // Post pole itself is offset from the walker stand point so it does not block the center of the road.
      expect(Math.hypot(post.x - east(stand), post.z - south(stand))).toBeGreaterThan(0.28);

      for (const arm of post.arms) {
        const dest = snapToWalkable(sharedWorld, arm.targetPoint);
        const leg = route(sharedWorld, stand, dest);
        expect(leg.length, `${post.id} -> ${arm.dir} (${arm.targetAct})`).toBeGreaterThan(0);
        const metres = walkDistanceMetres(sharedWorld, stand, dest);
        expect(metres).toBeGreaterThan(0);
      }
    }
  });

  it("computes realistic walking path distances >= Euclidean distance", () => {
    const target = parkLandings[28]!;
    const distWithWorld = walkDistanceMetres(sharedWorld, spawn, target);
    const distFallback = walkDistanceMetres(null, spawn, target);
    const direct = Math.hypot(east(target) - east(spawn), south(target) - south(spawn));
    expect(distWithWorld).toBeGreaterThanOrEqual(Math.floor(direct));
    expect(distFallback).toBeGreaterThanOrEqual(Math.floor(direct));

    // P2-29: act-gated distance detours around locked Act 7 on #22 -> #23
    const freeDist = walkDistanceMetres(sharedWorld, parkLandings[22]!, parkLandings[23]!);
    const gatedDist = walkDistanceMetres(sharedWorld, parkLandings[22]!, parkLandings[23]!, 6);
    expect(gatedDist).toBeGreaterThan(freeDist);
  });

  it("triggers proximity detection within 3.2m of a crossroads signpost", () => {
    const s1 = SIGNPOSTS[0]!;
    const hit = nearestSignpost(s1.x + 0.1, s1.z + 0.2);
    expect(hit?.id).toBe("S1");
    expect(nearestSignpost(-48, 35)).toBeNull();
  });
});
