import type { ActId } from "./districts";
import { type Bounds, footprint } from "./fixtures";
import { route } from "./navigation";
import { type WaypointId, waypointById } from "./waypoints";
import { destinations, east, type Point, parkLandings, point, south, UNIT, type World } from "./world";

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
 * 12 physical wooden signposts placed along the verge of major crossroads & valley gates.
 * Post footprints sit slightly off the footpath centerline while standPoints sit squarely on walkable trail tiles.
 */
export const SIGNPOSTS: readonly SignpostNode[] = [
  post("S1", 5, 2.0, -4.0, 2.1, -3.1, [
    arm("SW", 5, waypointById("W5").landing, { waypointId: "W5" }),
    arm("W", 5, parkLandings[17]!, { chapter: 17 }),
    arm("E", 5, parkLandings[18]!, { chapter: 18 }),
  ]),
  post("S2", 5, -14.0, -6.0, -14.0, -4.75, [
    arm("N", 1, waypointById("W1").landing, { waypointId: "W1" }),
    arm("S", 5, parkLandings[17]!, { chapter: 17 }),
    arm("SW", 5, parkLandings[21]!, { chapter: 21 }),
  ]),
  post("S3", 5, 5.2, -7.8, 6.45, -7.8, [
    arm("N", 2, waypointById("W2").landing, { waypointId: "W2" }),
    arm("NE", 3, parkLandings[11]!, { chapter: 11 }),
    arm("SW", 5, parkLandings[18]!, { chapter: 18 }),
  ]),
  post("S4", 5, 19.5, 4.5, 19.5, 5.75, [
    arm("E", 6, parkLandings[28]!, { chapter: 28 }),
    arm("SE", 7, parkLandings[31]!, { chapter: 31 }),
    arm("W", 5, parkLandings[18]!, { chapter: 18 }),
  ]),
  post("S5", 5, 4.5, 18.5, 4.5, 19.75, [
    arm("S", 8, waypointById("W8").landing, { waypointId: "W8" }),
    arm("N", 5, parkLandings[19]!, { chapter: 19 }),
    arm("NE", 5, parkLandings[22]!, { chapter: 22 }),
  ]),
  post("S6", 1, -24.0, -17.0, -23.9, -18.3, [
    arm("NW", 1, parkLandings[2]!, { chapter: 2 }),
    arm("SW", 4, waypointById("W4").landing, { waypointId: "W4" }),
    arm("SE", 5, parkLandings[17]!, { chapter: 17 }),
  ]),
  post("S7", 2, -12.5, -22.5, -11.6, -22.5, [
    arm("N", 2, parkLandings[5]!, { chapter: 5 }),
    arm("E", 3, parkLandings[11]!, { chapter: 11 }),
    arm("W", 1, parkLandings[3]!, { chapter: 3 }),
  ]),
  post("S8", 6, 23.5, -12.0, 24.75, -12.0, [
    arm("NW", 3, parkLandings[12]!, { chapter: 12 }),
    arm("SE", 6, parkLandings[24]!, { chapter: 24 }),
    arm("E", 6, waypointById("W6").landing, { waypointId: "W6" }),
  ]),
  post("S9", 7, 27.0, 6.0, 27.1, 7.3, [
    arm("N", 6, parkLandings[28]!, { chapter: 28 }),
    arm("E", 7, parkLandings[30]!, { chapter: 30 }),
    arm("SE", 7, waypointById("W7").landing, { waypointId: "W7" }),
  ]),
  post("S10", 7, 31.0, 19.0, 31.0, 20.25, [
    arm("N", 7, parkLandings[33]!, { chapter: 33 }),
    arm("E", 7, parkLandings[35]!, { chapter: 35 }),
    arm("SW", 8, parkLandings[40]!, { chapter: 40 }),
  ]),
  post("S11", 8, -0.5, 25.0, -0.5, 25.9, [
    arm("W", 8, waypointById("W8").landing, { waypointId: "W8" }),
    arm("N", 5, destinations.cafe),
    arm("E", 8, parkLandings[40]!, { chapter: 40 }),
  ]),
  post("S12", 5, 13.0, 1.5, 13.0, 2.75, [
    arm("W", 5, parkLandings[18]!, { chapter: 18 }),
    arm("SE", 5, parkLandings[22]!, { chapter: 22 }),
    arm("E", 6, parkLandings[27]!, { chapter: 27 }),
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

/**
 * Computes exact walkable path distance in metres using precomputed landmark fields
 * in navigation.ts (~0.10 ms), falling back to straight-line * 1.18 when no World is mounted.
 * Pass `maxUnlockedAct` to measure act-gated progression detours without crossing locked regions.
 */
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
