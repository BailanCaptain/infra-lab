import type { ActId } from "./districts";
import { type Bounds, footprint } from "./fixtures";
import { route } from "./navigation";
import { type WaypointId, waypointById } from "./waypoints";
import { east, type Point, parkLandings, point, south, UNIT, type World } from "./world";

export type CompassDir = "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW";

export interface SignpostArm {
  dir: CompassDir;
  angleRad: number;
  targetAct: ActId;
  targetChapter?: number;
  targetWaypointId?: WaypointId;
  targetPoint: Point;
}

export interface SignpostNode {
  id: string;
  act: ActId;
  x: number;
  z: number;
  standPoint: Point;
  bounds: Bounds;
  arms: readonly SignpostArm[];
}

const DIR_ANGLES: Record<CompassDir, number> = {
  E: 0,
  SE: Math.PI * 0.25,
  S: Math.PI * 0.5,
  SW: Math.PI * 0.75,
  W: Math.PI,
  NW: -Math.PI * 0.75,
  N: -Math.PI * 0.5,
  NE: -Math.PI * 0.25,
};

function arm(
  dir: CompassDir,
  targetAct: ActId,
  targetPoint: Point,
  extra?: { chapter?: number; waypointId?: WaypointId },
): SignpostArm {
  return {
    dir,
    angleRad: DIR_ANGLES[dir],
    targetAct,
    targetPoint,
    ...(extra?.chapter !== undefined ? { targetChapter: extra.chapter } : {}),
    ...(extra?.waypointId !== undefined ? { targetWaypointId: extra.waypointId } : {}),
  };
}

function post(
  id: string,
  act: ActId,
  x: number,
  z: number,
  standX: number,
  standZ: number,
  arms: readonly SignpostArm[],
): SignpostNode {
  return {
    id,
    act,
    x,
    z,
    standPoint: point(standX, standZ),
    bounds: footprint(x, z, 0.34, 0.34),
    arms,
  };
}

/**
 * 12 physical wooden signposts placed along the verge of sequential trailheads & enclave bridges.
 */
export const SIGNPOSTS: readonly SignpostNode[] = [
  post("S1", 5, 2.0, -4.0, 2.1, -3.1, [
    arm("SW", 5, waypointById("W5").landing, { waypointId: "W5" }),
    arm("W", 5, parkLandings[17]!, { chapter: 17 }),
    arm("E", 5, parkLandings[18]!, { chapter: 18 }),
  ]),
  post("S2", 1, -23.5, -24.1, -23.5, -25.5, [
    arm("W", 1, parkLandings[2]!, { chapter: 2 }),
    arm("SW", 1, waypointById("W1").landing, { waypointId: "W1" }),
    arm("E", 2, parkLandings[5]!, { chapter: 5 }),
  ]),
  post("S3", 2, 6.4, -22.5, 6.4, -23.8, [
    arm("W", 2, parkLandings[5]!, { chapter: 5 }),
    arm("NE", 2, waypointById("W2").landing, { waypointId: "W2" }),
    arm("E", 3, parkLandings[12]!, { chapter: 12 }),
  ]),
  post("S4", 3, 27.6, -21.6, 29.1, -21.6, [
    arm("N", 3, parkLandings[12]!, { chapter: 12 }),
    arm("E", 3, waypointById("W3").landing, { waypointId: "W3" }),
    arm("S", 4, parkLandings[13]!, { chapter: 13 }),
  ]),
  post("S5", 4, 30.4, 2.6, 29.8, 2.0, [
    arm("NE", 4, parkLandings[13]!, { chapter: 13 }),
    arm("E", 4, waypointById("W4").landing, { waypointId: "W4" }),
    arm("SW", 5, parkLandings[18]!, { chapter: 18 }),
  ]),
  post("S6", 5, 19.5, 4.5, 19.5, 5.75, [
    arm("NE", 4, parkLandings[15]!, { chapter: 15 }),
    arm("W", 5, parkLandings[18]!, { chapter: 18 }),
    arm("SW", 6, parkLandings[28]!, { chapter: 28 }),
  ]),
  post("S7", 5, 5.2, -7.8, 6.45, -7.8, [
    arm("N", 2, parkLandings[5]!, { chapter: 5 }),
    arm("SW", 5, parkLandings[18]!, { chapter: 18 }),
    arm("S", 7, parkLandings[30]!, { chapter: 30 }),
  ]),
  post("S8", 5, -26.5, 6.9, -26.5, 8.18, [
    arm("E", 5, parkLandings[18]!, { chapter: 18 }),
    arm("S", 6, parkLandings[28]!, { chapter: 28 }),
    arm("SE", 7, parkLandings[30]!, { chapter: 30 }),
  ]),
  post("S9", 6, -30.8, 31.8, -32.5, 30.7, [
    arm("N", 6, parkLandings[28]!, { chapter: 28 }),
    arm("W", 6, waypointById("W6").landing, { waypointId: "W6" }),
    arm("E", 7, parkLandings[30]!, { chapter: 30 }),
  ]),
  post("S10", 5, 4.5, 18.5, 4.5, 19.75, [
    arm("N", 5, parkLandings[19]!, { chapter: 19 }),
    arm("S", 7, parkLandings[30]!, { chapter: 30 }),
    arm("SE", 8, parkLandings[37]!, { chapter: 37 }),
  ]),
  post("S11", 7, -8.3, 28.5, -8.3, 27.5, [
    arm("E", 7, parkLandings[30]!, { chapter: 30 }),
    arm("SE", 7, waypointById("W7").landing, { waypointId: "W7" }),
    arm("E", 8, parkLandings[37]!, { chapter: 37 }),
  ]),
  post("S12", 8, 19.5, 28.1, 19.5, 26.9, [
    arm("E", 8, parkLandings[37]!, { chapter: 37 }),
    arm("SE", 8, waypointById("W8").landing, { waypointId: "W8" }),
    arm("W", 7, parkLandings[30]!, { chapter: 30 }),
  ]),
];

const SIGNPOST_BY_ID = new Map<string, SignpostNode>(SIGNPOSTS.map((s) => [s.id, s]));

export function signpostById(id: string): SignpostNode | undefined {
  return SIGNPOST_BY_ID.get(id);
}

export function nearestSignpost(x: number, z: number, maxRadiusMetres = 3.2): SignpostNode | null {
  let best: SignpostNode | null = null;
  let bestDist = maxRadiusMetres;
  for (const s of SIGNPOSTS) {
    const d = Math.hypot(x - s.x, z - s.z);
    if (d <= bestDist) {
      bestDist = d;
      best = s;
    }
  }
  return best;
}

export function crowDistanceMetres(a: Point, b: Point): number {
  return Math.hypot(east(b) - east(a), south(b) - south(a));
}

const routeScratch: Point[] = [];

export function walkDistanceMetres(
  world: World | null | undefined,
  from: Point,
  to: Point,
  maxUnlockedAct?: ActId,
): number {
  if (!world) {
    return Math.round(crowDistanceMetres(from, to) * 1.18);
  }
  const waypoints = route(world, from, to, routeScratch, maxUnlockedAct);
  if (!waypoints.length) {
    return Math.round(crowDistanceMetres(from, to) * 1.18);
  }
  let totalUnits = 0;
  let prev = from;
  for (const wp of waypoints) {
    totalUnits += Math.hypot(wp.x - prev.x, wp.y - prev.y);
    prev = wp;
  }
  return Math.max(1, Math.round(totalUnits / UNIT));
}
