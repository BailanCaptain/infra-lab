import { describe, expect, it } from "vitest";
import { districtAt } from "./districts";
import { route } from "./navigation";
import { auditEnvelopeClearance } from "./storybookWorld";
import {
  connectedFerryRoutes,
  nearestWaypoint,
  primaryWaypointForAct,
  resolveFerryTravel,
  sampleFerrySpline,
  snapToWalkable,
  WAYPOINTS,
  waypointById,
} from "./waypoints";
import { east, makeWorld, south, spawn, TILE, walkable } from "./world";

const sharedWorld = makeWorld();

describe("waypoints (溪流渡口小船与森林钟亭驿站)", () => {
  it("covers all 8 Acts with walkable landings reachable from spawn", () => {
    expect(WAYPOINTS).toHaveLength(9);
    for (let act = 1; act <= 8; act++) {
      const primary = primaryWaypointForAct(act as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8);
      expect(primary.act).toBe(act);
    }

    for (const wp of WAYPOINTS) {
      expect(districtAt(wp.x, wp.z), `${wp.id} district`).toBe(wp.act);
      const snapped = snapToWalkable(sharedWorld, wp.landing);
      const cx = Math.floor(snapped.x / TILE);
      const cy = Math.floor(snapped.y / TILE);
      expect(walkable(sharedWorld, cx, cy), `${wp.id} walkable`).toBe(true);
      expect(Math.hypot(east(snapped) - wp.x, south(snapped) - wp.z), `${wp.id} snap offset`).toBeLessThan(
        0.9,
      );
      const path = route(sharedWorld, spawn, snapped);
      expect(path.length, `route spawn -> ${wp.id}`).toBeGreaterThan(0);

      // Piers deliberately front water, but must stay >= 1.8m clear of all bridges & stairs and on flat ground.
      const env = auditEnvelopeClearance({
        id: wp.id,
        x: wp.x,
        z: wp.z,
        w: 1.0,
        d: 1.0,
        projectedH: 0,
        isPier: true,
      });
      expect(env.violations, `${wp.id} pier clearance`).toEqual([]);
    }
  });

  it("resolves direct and 2-hop same-branch trips as scenic boat rides and cross-ridge trips as bell relays", () => {
    // Direct river ride: Central W5 -> South Bay W8
    const w5ToW8 = resolveFerryTravel("W5", "W8");
    expect(w5ToW8.mode).toBe("boat");
    if (w5ToW8.mode === "boat") {
      expect(w5ToW8.knots[0]).toEqual([-10.5, 1.55]);
      expect(w5ToW8.knots.at(-1)).toEqual([-7.03, 33.36]);
      expect(w5ToW8.durationSec).toBeGreaterThan(3.5);
    }

    // 2-hop river continuation along East Stream: W3 -> W6 -> W7
    const w3ToW7 = resolveFerryTravel("W3", "W7");
    expect(w3ToW7.mode).toBe("boat");
    if (w3ToW7.mode === "boat") {
      expect(w3ToW7.knots.length).toBeGreaterThanOrEqual(8);
    }

    // Cross-watershed jump: Northwoods W1 -> East Copper Foundry W6
    const w1ToW6 = resolveFerryTravel("W1", "W6");
    expect(w1ToW6.mode).toBe("bell");
    expect(w1ToW6.durationSec).toBeLessThan(0.6);

    expect(
      connectedFerryRoutes("W5")
        .map((r) => r.to)
        .sort(),
    ).toEqual(["W1", "W2", "W4", "W8"]);

    // Verify W5 -> W1 and W2 -> W5 never clip through #17 lock crossbeams or #20 waterwheel axle!
    for (const [a, b] of [
      ["W5", "W1"],
      ["W1", "W5"],
      ["W2", "W5"],
    ] as const) {
      const trip = resolveFerryTravel(a, b);
      expect(trip.mode).toBe("boat");
      if (trip.mode !== "boat") continue;
      for (let i = 0; i <= 80; i++) {
        const p = sampleFerrySpline(trip.knots, i / 80);
        const inLock17Beams = p.x > -19.8 && p.x < -13.8 && p.z > -5.2 && p.z < 0.45;
        const inWheel20Hub = p.x > -5.82 && p.x < -5.3 && p.z > -3.15 && p.z < -1.08;
        expect(inLock17Beams, `${a}->${b} step ${i} clear of #17 lock beams`).toBe(false);
        expect(inWheel20Hub, `${a}->${b} step ${i} clear of #20 wheel hub`).toBe(false);
      }
    }
  });

  it("samples smooth Catmull-Rom boat splines from departure to arrival mooring", () => {
    const plan = resolveFerryTravel("W6", "W7");
    expect(plan.mode).toBe("boat");
    if (plan.mode !== "boat") return;

    const start = sampleFerrySpline(plan.knots, 0);
    const mid = sampleFerrySpline(plan.knots, 0.5);
    const end = sampleFerrySpline(plan.knots, 1);

    expect(start.x).toBeCloseTo(waypointById("W6").mooringX, 2);
    expect(start.z).toBeCloseTo(waypointById("W6").mooringZ, 2);
    expect(end.x).toBeCloseTo(waypointById("W7").mooringX, 2);
    expect(end.z).toBeCloseTo(waypointById("W7").mooringZ, 2);
    expect(mid.speedFactor).toBeGreaterThan(start.speedFactor);
  });

  it("detects nearest waypoint within 2.45m interaction radius", () => {
    expect(nearestWaypoint(-10.4, 3.1)?.id).toBe("W5");
    expect(nearestWaypoint(0, -10)).toBeNull();
  });
});
