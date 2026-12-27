import { actOf } from "./equipment";
import type { WaypointId } from "./waypoints";
import { bridges, crossings, east, type Point, parkLandings, point, south } from "./world";

export type ActId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface HeroTelemetry {
  x: number;
  z: number;
  worldPoint: Point;
  face: "left" | "right" | "up" | "down";
  walking: boolean;
  act: ActId;
  nearPierId: WaypointId | null;
  nearSignpostId: string | null;
}

export type WaypointTargetKind = "court" | "pier" | "guild" | "point";

export interface WaypointTarget {
  kind: WaypointTargetKind;
  id: string;
  act: ActId;
  chapter?: number;
  label?: string;
  point: Point;
}

export interface DistrictBannerSignal {
  act: ActId;
  previousAct: ActId | null;
  firstVisit: boolean;
  timestamp: number;
}

export const ACT_IDS: readonly ActId[] = [1, 2, 3, 4, 5, 6, 7, 8];

// Valley gateway passages connecting the inner West Bank basin (Act 5) to outer terraces.
const GATEWAYS: readonly [x: number, z: number][] = [
  [-14.54, -16.0],
  [6.68, -16.0],
  [21.6, 5.91],
  [5.22, 20.0],
];

/**
 * Pure spatial classification of any (x, z) metre coordinate into Acts 1..8.
 * Boundaries follow the actual river gorges, ridges, inner-to-outer passages,
 * and coastal bridges in park.ts so all 40 courtyards match actOf(1..40).
 */
export function districtAt(x: number, z: number): ActId {
  // Act 5: Central inner valley basin (#17-#22, Stone Arch Bridge & Cat Cafe)
  if (x >= -22.5 && x <= 22.5 && z >= -16.5 && z <= 20.5) {
    return 5;
  }

  // Act 8: South Tidal Bay, Harbor Quays & Four Breakwater Lighthouses (#36-#40)
  // Separated from Act 4 at rope bridge (-20.02, 27.51) and from Act 7 at quay pass (31.47, 26.09).
  if ((z > 20.5 && x >= -20.02 && x <= 31.47) || (z > 28.5 && x > -24 && x <= 36.5)) {
    return 8;
  }

  // North Highlands & Upper Terraces (Acts 1, 2, 3)
  // North Creek valley divides Act 1 (west bank x < -25.2 north of z=-26, sloping SE past W1/gate-a1) from Act 2.
  if (z < -16.5) {
    const northCreekBorderX = z < -26.0 ? -25.2 : -21.8;
    if (x < northCreekBorderX) return 1;
    if (x <= 11.2) return 2;
    // Act 3 (#11-#12) sits on the NE bamboo shoal above z=-18.5 / west of x=25.5;
    // east of x=25.5 below z=-19.5 belongs to Act 6 (#25 at 40.55, -17.03).
    if (x < 25.5 || z < -19.5) return 3;
  }

  // Act 4: West Gorge Rafts & Twin Bells (#13-#16)
  if (x < -22.5) {
    return z < -19.0 ? 1 : 4;
  }

  // East Slope & Delta (Acts 6 & 7)
  if (z < 0.5) {
    return 6;
  }
  return 7;
}

export function districtAtPoint(p: Point): ActId {
  return districtAt(east(p), south(p));
}

export function distanceToDistrictThreshold(x: number, z: number): number {
  let nearest = Infinity;
  for (const b of crossings) {
    // Inner central bridges inside Act 5 do not cross district borders.
    if (bridges.includes(b as (typeof bridges)[number])) continue;
    const d = Math.hypot(x - b.x, z - b.z);
    if (d < nearest) nearest = d;
  }
  for (const [gx, gz] of GATEWAYS) {
    const d = Math.hypot(x - gx, z - gz);
    if (d < nearest) nearest = d;
  }
  return nearest;
}

export const BRIDGE_HYSTERESIS_M = 1.8;
export const DISTRICT_DWELL_SEC = 0.35;
export const DISTRICT_PAIR_COOLDOWN_SEC = 25;

/**
 * Hysteresis-protected RPG district tracker for Layer 5 entry banners.
 * Prevents bridge-oscillation flicker via a +-1.8m bridge threshold buffer,
 * 0.35s dwell confirmation, and a 25s pair-oscillation cooldown.
 */
export class DistrictTracker {
  private current: ActId;
  private visited = new Set<ActId>();
  private candidate: ActId | null = null;
  private candidateDwell = 0;
  private pairCooldowns = new Map<string, number>();

  constructor(initialAct: ActId = 5, preVisited: readonly number[] = []) {
    this.current = initialAct;
    for (const id of preVisited) {
      if (id >= 1 && id <= 8) this.visited.add(id as ActId);
    }
    this.visited.add(initialAct);
  }

  get act(): ActId {
    return this.current;
  }

  get discoveredActs(): ActId[] {
    return [...this.visited].sort((a, b) => a - b);
  }

  private pairKey(a: ActId, b: ActId): string {
    return a < b ? `${a}-${b}` : `${b}-${a}`;
  }

  teleport(x: number, z: number, nowSec: number, suppressed = false): DistrictBannerSignal | null {
    const next = districtAt(x, z);
    const prev = this.current;
    this.current = next;
    this.candidate = null;
    this.candidateDwell = 0;
    const firstVisit = !this.visited.has(next);
    this.visited.add(next);
    if (suppressed) return null;
    if (prev !== next) {
      this.pairCooldowns.set(this.pairKey(prev, next), nowSec);
    }
    return { act: next, previousAct: prev === next ? null : prev, firstVisit, timestamp: nowSec };
  }

  update(
    x: number,
    z: number,
    dt: number,
    nowSec: number,
    options?: { suppressed?: boolean },
  ): DistrictBannerSignal | null {
    const raw = districtAt(x, z);
    if (raw === this.current) {
      this.candidate = null;
      this.candidateDwell = 0;
      return null;
    }

    // Hold previous district while standing inside the +-1.8m bridge/gateway buffer.
    if (distanceToDistrictThreshold(x, z) < BRIDGE_HYSTERESIS_M) {
      return null;
    }

    if (this.candidate !== raw) {
      this.candidate = raw;
      this.candidateDwell = Math.max(0, dt);
    } else {
      this.candidateDwell += Math.max(0, dt);
    }

    if (this.candidateDwell < DISTRICT_DWELL_SEC) {
      return null;
    }

    const prev = this.current;
    this.current = raw;
    this.candidate = null;
    this.candidateDwell = 0;
    const firstVisit = !this.visited.has(raw);
    this.visited.add(raw);

    if (options?.suppressed) return null;

    const key = this.pairKey(prev, raw);
    const lastCross = this.pairCooldowns.get(key);
    this.pairCooldowns.set(key, nowSec);
    if (!firstVisit && lastCross !== undefined && nowSec - lastCross < DISTRICT_PAIR_COOLDOWN_SEC) {
      return null;
    }

    return { act: raw, previousAct: prev, firstVisit, timestamp: nowSec };
  }
}

export function defaultChapterLanding(chapter: number): Point {
  const act = actOf(chapter);
  return parkLandings[chapter] ?? point(0, act === 5 ? 0 : -10);
}
