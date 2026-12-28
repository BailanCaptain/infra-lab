import { ENCLAVE_BRIDGES, enclaveForAct } from "./enclaves";
import { actOf } from "./equipment";
import type { WaypointId } from "./waypoints";
import { bridges, crossings, east, type Point, parkLandings, south } from "./world";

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
  nearNpcId?: string | null;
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

// Inter-Act bridge & valley threshold gateways derived from ENCLAVE_BRIDGES (B1..B7)
// plus all dry-land E-W and N-S cross-Act trail thresholds so district banners never flicker.
export const GATEWAYS: readonly [x: number, z: number][] = [
  ...ENCLAVE_BRIDGES.map((b): [number, number] => [b.x, b.z]),
  [-14.46, -16.0], // Act 2 <-> Act 5 West-North trail threshold
  [6.83, -16.0], // Act 2 <-> Act 5 East-North trail threshold
  [29.1, -15.5], // Act 3 -> Act 4 East-Upper to East-Mid trail threshold
  [22.5, 5.6], // Act 4 -> Act 5 East Brook valley threshold
  [5.22, 20.8], // Act 5 <-> Act 7 South-Center trail threshold
  [-32.56, 20.8], // Act 5 -> Act 6 SW Copper Foundry gate threshold
];

/**
 * Pure spatial classification of any (x, z) metre coordinate into Sequential Acts 1..8
 * following the locked `3 · 2 · 3` S-Ribbon, with east-west thresholds aligned 1:1 on B1/B2/B6/B7:
 * - Top Row (z < -16.0): 1 (x < -11.0 [B1]) -> 2 (-11.0 <= x < 18.8 [B2]) -> 3 (x >= 18.8, z < -15.5)
 * - Middle Row (z in [-16.0, 20.8]): 4 (Right Bank x > 22.5) -> 5 (Center-West Sacred Basin x <= 22.5)
 * - Bottom Row (z > 20.8): 6 (x < -15.8 [B6]) -> 7 (-15.8 <= x < 15.2 [B7]) -> 8 (x >= 15.2)
 */
export function districtAt(x: number, z: number): ActId {
  // 1. North Horizontal Row (3 Acts: 1 -[B1]-> 2 -[B2]-> 3)
  if (z < -15.5 && x >= 18.8) {
    return 3;
  }
  if (z < -16.0) {
    return x < -11.0 ? 1 : 2;
  }

  // 2. South Horizontal Row (3 Acts: 6 -[B6]-> 7 -[B7]-> 8)
  if (z > 20.8) {
    if (x < -15.8) return 6;
    if (x < 15.2) return 7;
    return 8;
  }

  // 3. Middle Vertical Descent (2 Acts: 4 Right Bank -> 5 Center-West Basin)
  if (x > 22.5) {
    return 4;
  }
  return 5;
}

export function districtAtPoint(p: Point): ActId {
  return districtAt(east(p), south(p));
}

export function distanceToDistrictThreshold(x: number, z: number): number {
  let nearest = Infinity;
  for (const b of crossings) {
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

  constructor(initialAct: ActId = 1, preVisited: readonly number[] = []) {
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
  const act = actOf(chapter) as ActId;
  return parkLandings[chapter] ?? enclaveForAct(act).arrivalLanding;
}
