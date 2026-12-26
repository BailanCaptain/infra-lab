import type { ActId } from "./districts";
import { at, COLS, east, type Point, point, ROWS, south, TILE, type World, walkable } from "./world";

export type WaypointId = "W1" | "W2" | "W3" | "W4" | "W5" | "W6" | "W7" | "W8" | "W8b";

export interface WaypointNode {
  id: WaypointId;
  act: ActId;
  x: number;
  z: number;
  landing: Point;
  mooringX: number;
  mooringZ: number;
  mooring: Point;
  branch: "west" | "central" | "east" | "bay";
  nearChapter: number;
}

export interface FerryRoute {
  id: string;
  from: WaypointId;
  to: WaypointId;
  knots: readonly (readonly [x: number, z: number])[];
  durationSec: number;
}

export type FerryTravelPlan =
  | {
      mode: "boat";
      from: WaypointNode;
      to: WaypointNode;
      knots: readonly (readonly [x: number, z: number])[];
      durationSec: number;
    }
  | {
      mode: "bell";
      from: WaypointNode | null;
      to: WaypointNode;
      durationSec: number;
    };

function makeNode(
  id: WaypointId,
  act: ActId,
  x: number,
  z: number,
  mooringX: number,
  mooringZ: number,
  branch: WaypointNode["branch"],
  nearChapter: number,
): WaypointNode {
  return {
    id,
    act,
    x,
    z,
    landing: point(x, z),
    mooringX,
    mooringZ,
    mooring: point(mooringX, mooringZ),
    branch,
    nearChapter,
  };
}

/**
 * 8 primary district ferry/bell piers + 1 lighthouse spur quay (W8b),
 * aligned directly with walkable trail nodes in park.ts and wharves in wharf.ts.
 */
export const WAYPOINTS: readonly WaypointNode[] = [
  makeNode("W1", 1, -25.2, -24.0, -24.0, -26.2, "west", 3),
  makeNode("W2", 2, -3.85, -22.1, -8.2, -20.7, "central", 8),
  makeNode("W3", 3, 13.25, -23.25, 13.0, -27.5, "east", 11),
  makeNode("W4", 4, -32.1, -3.01, -36.0, 1.55, "west", 15),
  makeNode("W5", 5, -10.5, 3.2, -10.5, 1.55, "central", 18),
  makeNode("W6", 6, 31.0, -8.25, 36.1, -6.3, "east", 28),
  makeNode("W7", 7, 33.1, 18.9, 35.0, 22.54, "east", 35),
  makeNode("W8", 8, -4.4, 31.2, -7.03, 33.36, "bay", 37),
  makeNode("W8b", 8, 24.66, 34.8, 27.12, 36.69, "bay", 40),
];

const WAYPOINT_BY_ID = new Map<WaypointId, WaypointNode>(WAYPOINTS.map((w) => [w.id, w]));

export function waypointById(id: WaypointId): WaypointNode {
  return WAYPOINT_BY_ID.get(id)!;
}

export function primaryWaypointForAct(act: ActId): WaypointNode {
  return WAYPOINTS.find((w) => w.act === act)!;
}

// Forward scenic riverboat spline segments strictly along wet() river channels & coastal bay.
const BASE_FERRY_SEGMENTS: readonly {
  from: WaypointId;
  to: WaypointId;
  knots: readonly (readonly [number, number])[];
  durationSec: number;
}[] = [
  {
    from: "W1",
    to: "W4",
    knots: [
      [-24.0, -26.2],
      [-26.0, -29.8],
      [-29.5, -32.45],
      [-35.0, -33.5],
      [-39.8, -36.2],
      [-46.1, -26.8],
      [-45.8, -21.3],
      [-41.0, -16.2],
      [-39.7, -11.5],
      [-39.2, -3.0],
      [-36.0, 1.55],
    ],
    durationSec: 4.3,
  },
  {
    from: "W1",
    to: "W5",
    knots: [
      [-24.0, -26.2],
      [-26.0, -29.8],
      [-29.5, -32.45],
      [-35.0, -33.5],
      [-39.8, -36.2],
      [-46.1, -26.8],
      [-45.8, -21.3],
      [-41.0, -16.2],
      [-39.7, -11.5],
      [-39.2, -3.0],
      [-36.0, 1.55],
      [-28.0, 1.55],
      [-20.5, 1.58],
      [-14.35, 1.58],
      [-10.5, 1.55],
    ],
    durationSec: 4.4,
  },
  {
    from: "W4",
    to: "W5",
    knots: [
      [-36.0, 1.55],
      [-30.0, 1.55],
      [-24.0, 1.55],
      [-17.5, 1.58],
      [-14.35, 1.58],
      [-10.5, 1.55],
    ],
    durationSec: 3.7,
  },
  {
    from: "W2",
    to: "W5",
    knots: [
      [-8.2, -20.7],
      [-8.8, -17.0],
      [-8.8, -14.2],
      [-7.5, -10.0],
      [-8.34, -8.1],
      [-7.2, -5.8],
      [-6.24, -3.4],
      [-6.24, -1.2],
      [-5.95, 1.42],
      [-8.0, 1.55],
      [-10.5, 1.55],
    ],
    durationSec: 3.9,
  },
  {
    from: "W5",
    to: "W8",
    knots: [
      [-10.5, 1.55],
      [-15.5, 1.55],
      [-20.2, 2.1],
      [-20.5, 4.2],
      [-20.6, 7.5],
      [-20.2, 11.2],
      [-19.6, 15.0],
      [-20.3, 20.5],
      [-19.6, 25.5],
      [-19.8, 30.0],
      [-16.5, 33.5],
      [-7.03, 33.36],
    ],
    durationSec: 4.4,
  },
  {
    from: "W3",
    to: "W6",
    knots: [
      [13.0, -27.5],
      [16.5, -27.2],
      [23.7, -26.6],
      [29.3, -26.8],
      [35.7, -21.6],
      [36.4, -17.5],
      [35.9, -11.6],
      [36.1, -6.3],
    ],
    durationSec: 4.1,
  },
  {
    from: "W6",
    to: "W7",
    knots: [
      [36.1, -6.3],
      [37.6, 0.5],
      [38.4, 6.5],
      [37.3, 17.35],
      [35.0, 22.54],
    ],
    durationSec: 3.9,
  },
  {
    from: "W7",
    to: "W8b",
    knots: [
      [35.0, 22.54],
      [31.5, 26.2],
      [29.4, 33.2],
      [27.12, 36.69],
    ],
    durationSec: 3.6,
  },
  {
    from: "W8",
    to: "W8b",
    knots: [
      [-7.03, 33.36],
      [-2.0, 38.5],
      [6.0, 41.2],
      [15.5, 38.8],
      [22.5, 37.2],
      [27.12, 36.69],
    ],
    durationSec: 4.1,
  },
];

export const FERRY_ROUTES: readonly FerryRoute[] = BASE_FERRY_SEGMENTS.flatMap((seg) => [
  {
    id: `${seg.from}->${seg.to}`,
    from: seg.from,
    to: seg.to,
    knots: seg.knots,
    durationSec: seg.durationSec,
  },
  {
    id: `${seg.to}->${seg.from}`,
    from: seg.to,
    to: seg.from,
    knots: [...seg.knots].reverse(),
    durationSec: seg.durationSec,
  },
]);

export function connectedFerryRoutes(fromId: WaypointId): FerryRoute[] {
  return FERRY_ROUTES.filter((r) => r.from === fromId);
}

export function resolveFerryTravel(fromId: WaypointId | null, toId: WaypointId): FerryTravelPlan {
  const to = waypointById(toId);
  if (!fromId || fromId === toId) {
    return { mode: "bell", from: fromId ? waypointById(fromId) : null, to, durationSec: 0.45 };
  }
  const direct = FERRY_ROUTES.find((r) => r.from === fromId && r.to === toId);
  if (direct) {
    return {
      mode: "boat",
      from: waypointById(fromId),
      to,
      knots: direct.knots,
      durationSec: direct.durationSec,
    };
  }
  // Check 2-hop river continuation along the same channel (e.g. W3 -> W6 -> W7).
  for (const leg1 of FERRY_ROUTES) {
    if (leg1.from !== fromId) continue;
    const leg2 = FERRY_ROUTES.find((r) => r.from === leg1.to && r.to === toId);
    if (leg2) {
      return {
        mode: "boat",
        from: waypointById(fromId),
        to,
        knots: [...leg1.knots, ...leg2.knots.slice(1)],
        durationSec: Math.min(4.5, Number(((leg1.durationSec + leg2.durationSec) * 0.62).toFixed(2))),
      };
    }
  }
  return { mode: "bell", from: waypointById(fromId), to, durationSec: 0.48 };
}

export function sampleFerrySpline(
  knots: readonly (readonly [number, number])[],
  progress: number,
): { x: number; z: number; yaw: number; speedFactor: number } {
  const clamped = Math.max(0, Math.min(1, progress));
  // Smooth ease-in-out cruise curve so boat gently casts off and docks.
  const eased = clamped * clamped * (3 - 2 * clamped);
  const speedFactor = 6 * clamped * (1 - clamped);
  const n = knots.length;
  if (n === 0) return { x: 0, z: 0, yaw: 0, speedFactor: 0 };
  if (n === 1) return { x: knots[0]![0], z: knots[0]![1], yaw: 0, speedFactor: 0 };

  const scaled = eased * (n - 1);
  const seg = Math.min(n - 2, Math.floor(scaled));
  const t = scaled - seg;
  const p0 = knots[Math.max(0, seg - 1)]!;
  const p1 = knots[seg]!;
  const p2 = knots[seg + 1]!;
  const p3 = knots[Math.min(n - 1, seg + 2)]!;

  const catmull = (k: 0 | 1, u: number) => {
    const u2 = u * u;
    const u3 = u2 * u;
    return (
      0.5 *
      (2 * p1[k] +
        (-p0[k] + p2[k]) * u +
        (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u2 +
        (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * u3)
    );
  };
  const catmullDeriv = (k: 0 | 1, u: number) => {
    const u2 = u * u;
    return (
      0.5 *
      (-p0[k] +
        p2[k] +
        2 * (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u +
        3 * (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * u2)
    );
  };

  const x = catmull(0, t);
  const z = catmull(1, t);
  const dx = catmullDeriv(0, t);
  const dz = catmullDeriv(1, t);
  const yaw = Math.atan2(dz, dx);
  return { x, z, yaw, speedFactor };
}

export function nearestWaypoint(x: number, z: number, maxRadiusMetres = 2.45): WaypointNode | null {
  let best: WaypointNode | null = null;
  let bestDist = maxRadiusMetres;
  for (const w of WAYPOINTS) {
    const d = Math.hypot(x - w.x, z - w.z);
    if (d <= bestDist) {
      bestDist = d;
      best = w;
    }
  }
  return best;
}

export function snapToWalkable(world: World, target: Point, maxRing = 18): Point {
  const cx = Math.floor(target.x / TILE);
  const cy = Math.floor(target.y / TILE);
  if (walkable(world, cx, cy)) return at(cx, cy);
  for (let r = 1; r <= maxRing; r++) {
    let best: Point | null = null;
    let bestDist = Infinity;
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS || !walkable(world, nx, ny)) continue;
        const candidate = at(nx, ny);
        const dist = Math.hypot(east(candidate) - east(target), south(candidate) - south(target));
        if (dist < bestDist) {
          bestDist = dist;
          best = candidate;
        }
      }
    }
    if (best) return best;
  }
  return target;
}
