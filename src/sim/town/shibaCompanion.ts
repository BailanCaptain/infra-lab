import { supportHeight } from "./world";

/**
 * Sunny Act 5 West-Bank greeting & patrol anchor for Xiao Chai (`小柴 · 溪谷巡桥犬`):
 * - Walkable (`clearSegment === true`), dry (`!wet`), `>= 2.43m` from all 37 `NPC_STATIONS` & 7 `posts`,
 *   `>= 1.16m` from all 17 bridges, 3D buildings, plots, walls, and vegetable gardens.
 * - Act 5 Enclave center is `[1.0, 2.5]` -> `offsetFromEnclave: { dx: -6.9, dz: 0.9 }`,
 *   `SHIBA_STAND_COORD (-6.75, 3.4)` -> `standOffset: { dx: -7.75, dz: 0.9 }`.
 */
export const SHIBA_GREET_COORD = { x: -5.9, z: 3.4 } as const;
export const SHIBA_STAND_COORD = { x: -6.75, z: 3.4 } as const;

export const SHIBA_PATROL_WAYPOINTS: readonly (readonly [x: number, z: number])[] = [
  [-5.9, 3.4],
  [-7.7, 3.4],
  [-5.6, 3.4],
  [-5.6, 3.6],
  [-5.6, 3.4],
];

export const SHIBA_HEIGHT_M = 0.47;
export const SHIBA_STRIDE_METRES = 0.56;
export const SHIBA_HERO_GREET_RADIUS_M = 2.8;

/** Relaxed Cayden §2/§3 life cycle: `trot 2.6s -> sniff 1.5s -> sit/wag curled tail 2.8s` (`6.9s` period). */
export const SHIBA_CYCLE_RECIPE = {
  trotSec: 2.6,
  sniffSec: 1.5,
  sitWagSec: 2.8,
} as const;

const SHIBA_CYCLE_TOTAL_SEC =
  SHIBA_CYCLE_RECIPE.trotSec + SHIBA_CYCLE_RECIPE.sniffSec + SHIBA_CYCLE_RECIPE.sitWagSec;
/** Exact 3 full 4-beat strides (`3 * 0.56m = 1.68m`) per trot window so stance lands cleanly at `gaitPhase === 0`. */
const SHIBA_TROT_BOUT_METRES = 3 * SHIBA_STRIDE_METRES;

export type ShibaLegId = "RH" | "RF" | "LH" | "LF";
export type ShibaFacing = "left" | "right" | "down";
export type ShibaBehaviorState = "trot" | "sniff" | "sit_wag" | "greet";

/** Lateral-sequence 4-beat quadruped walk (`右后 -> 右前 -> 左后 -> 左前`: `0 -> 0.25 -> 0.50 -> 0.75`). */
export const SHIBA_GAIT_PHASE_OFFSETS: Readonly<Record<ShibaLegId, number>> = {
  RH: 0,
  RF: 0.25,
  LH: 0.5,
  LF: 0.75,
};

const SHIBA_BEAT_ORDER: readonly ShibaLegId[] = ["RH", "RF", "LH", "LF"];

export interface ShibaCompanionFrame {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly facing: ShibaFacing;
  readonly behavior: ShibaBehaviorState;
  readonly heroNear: boolean;
  /** Cumulative ground arc-length travelled (`0` delta while sniffing, sitting, or greeting -> `0` foot skating). */
  readonly cumulativeDistanceM: number;
  /** Distance-locked 4-beat cycle phase in `[0, 1)`. */
  readonly gaitPhase: number;
  readonly gaitFrame: 0 | 1 | 2 | 3;
  readonly legPhases: Readonly<Record<ShibaLegId, number>>;
  readonly leadBeatLeg: ShibaLegId;
  /** Curled-tail wag phase in `[0, 1)` (lively wag when `heroNear` or `sit_wag`). */
  readonly tailWagPhase: number;
  /** Integer pixel head-tilt curiosity step (`-1 | 0 | 1`, zero continuous subpixel rotation). */
  readonly headTiltStep: -1 | 0 | 1;
  /** Integer `+1px` nose-down step during `sniff`. */
  readonly sniffStep: 0 | 1;
  /** Integer `+1px` chest breath step (`3.4s` staggered period). */
  readonly breathStep: 0 | 1;
  /** Staggered `4.3s` period, `0.13s` closed eye-blink. */
  readonly blinkClosed: boolean;
}

interface LoopSegment {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly len: number;
  readonly startS: number;
}

const LOOP_SEGMENTS: readonly LoopSegment[] = (() => {
  const segs: LoopSegment[] = [];
  let acc = 0;
  for (let i = 0; i < SHIBA_PATROL_WAYPOINTS.length; i++) {
    const [ax, az] = SHIBA_PATROL_WAYPOINTS[i]!;
    const [bx, bz] = SHIBA_PATROL_WAYPOINTS[(i + 1) % SHIBA_PATROL_WAYPOINTS.length]!;
    const len = Math.hypot(bx - ax, bz - az);
    segs.push({ ax, az, bx, bz, len, startS: acc });
    acc += len;
  }
  return segs;
})();

export const SHIBA_LOOP_PERIMETER_M = LOOP_SEGMENTS.reduce((sum, s) => sum + s.len, 0);

function wrap01(v: number): number {
  const m = v % 1;
  return m < 0 ? m + 1 : m;
}

function samplePatrolLoop(distanceM: number): { x: number; z: number; facing: ShibaFacing } {
  const s = ((distanceM % SHIBA_LOOP_PERIMETER_M) + SHIBA_LOOP_PERIMETER_M) % SHIBA_LOOP_PERIMETER_M;
  for (let i = 0; i < LOOP_SEGMENTS.length; i++) {
    const seg = LOOP_SEGMENTS[i]!;
    if (s <= seg.startS + seg.len || i === LOOP_SEGMENTS.length - 1) {
      const u = seg.len > 1e-9 ? Math.min(1, Math.max(0, (s - seg.startS) / seg.len)) : 0;
      const x = seg.ax + (seg.bx - seg.ax) * u;
      const z = seg.az + (seg.bz - seg.az) * u;
      const dx = seg.bx - seg.ax;
      const dz = seg.bz - seg.az;
      const facing: ShibaFacing = Math.abs(dx) >= Math.abs(dz) ? (dx < 0 ? "left" : "right") : "down";
      return { x, z, facing };
    }
  }
  return { x: SHIBA_GREET_COORD.x, z: SHIBA_GREET_COORD.z, facing: "left" };
}

export interface ShibaClockCache {
  t: number;
  heroX: number | undefined;
  heroZ: number | undefined;
  virtualT: number;
  frame: ShibaCompanionFrame;
}

export interface ShibaClockHandle {
  cache: ShibaClockCache | null;
}

/** Creates an isolated per-stage clock handle (dual-viewport C comparison & remount safe). */
export function createShibaClock(): ShibaClockHandle {
  return { cache: null };
}

const defaultClock: ShibaClockHandle = createShibaClock();

export function resetShibaCompanionClock(clock: ShibaClockHandle = defaultClock): void {
  clock.cache = null;
}

function evalPatrolClock(virtualT: number): {
  behavior: "trot" | "sniff" | "sit_wag";
  localT: number;
  cumulativeDistanceM: number;
  sampled: { x: number; z: number; facing: ShibaFacing };
} {
  const cycleIdx = Math.floor(virtualT / SHIBA_CYCLE_TOTAL_SEC);
  const localT = virtualT - cycleIdx * SHIBA_CYCLE_TOTAL_SEC;
  let behavior: "trot" | "sniff" | "sit_wag";
  let boutFraction = 1;
  if (localT < SHIBA_CYCLE_RECIPE.trotSec) {
    behavior = "trot";
    const u = localT / SHIBA_CYCLE_RECIPE.trotSec;
    boutFraction = u * u * (3 - 2 * u);
  } else if (localT < SHIBA_CYCLE_RECIPE.trotSec + SHIBA_CYCLE_RECIPE.sniffSec) {
    behavior = "sniff";
  } else {
    behavior = "sit_wag";
  }
  const cumulativeDistanceM = (cycleIdx + boutFraction) * SHIBA_TROT_BOUT_METRES;
  return {
    behavior,
    localT,
    cumulativeDistanceM,
    sampled: samplePatrolLoop(cumulativeDistanceM),
  };
}

/**
 * Pure deterministic 4-beat Shiba Inu simulation (`ZERO` `night`/`dusk` dependency -> `0.0px` day/night depth lock).
 * Pauses patrol arc-length smoothly in-place while hero is within `2.8m` and resumes without position jumps on exit.
 * Pass an explicit `clock` handle per stage so dual-viewport comparisons and remounts never share mutable state.
 */
export function evaluateShibaCompanion(
  timeSec: number,
  heroX?: number,
  heroZ?: number,
  clock: ShibaClockHandle = defaultClock,
): ShibaCompanionFrame {
  const t = Math.max(0, timeSec);
  const prev = clock.cache;
  if (prev && prev.t === t && prev.heroX === heroX && prev.heroZ === heroZ) {
    return prev.frame;
  }

  const blinkLocal = (t + 1.91) % 4.3;
  const blinkClosed = blinkLocal < 0.13;
  const breathStep: 0 | 1 = Math.sin(((t + 0.83) / 3.4) * Math.PI * 2) > 0.35 ? 1 : 0;

  const dt = prev ? t - prev.t : Number.NaN;
  const isContinuousStep = prev !== null && t > 0 && dt >= 0 && dt <= 0.25;

  // Check proximity against current patrol spot (when stepping continuously) or SHIBA_GREET_COORD (on cold jump).
  const refPos = isContinuousStep ? evalPatrolClock(prev.virtualT).sampled : SHIBA_GREET_COORD;
  const heroDist =
    heroX !== undefined && heroZ !== undefined
      ? Math.min(
          Math.hypot(heroX - refPos.x, heroZ - refPos.z),
          Math.hypot(heroX - SHIBA_GREET_COORD.x, heroZ - SHIBA_GREET_COORD.z),
        )
      : Infinity;
  const heroNear = heroDist < SHIBA_HERO_GREET_RADIUS_M;

  const virtualT = isContinuousStep ? prev.virtualT + (heroNear ? 0 : dt) : heroNear ? 0 : t;
  const { behavior: patrolBehavior, localT, cumulativeDistanceM, sampled } = evalPatrolClock(virtualT);

  let frame: ShibaCompanionFrame;
  if (heroNear) {
    const dx = (heroX ?? SHIBA_STAND_COORD.x) - sampled.x;
    const dz = (heroZ ?? SHIBA_STAND_COORD.z) - sampled.z;
    const facing: ShibaFacing =
      Math.abs(dx) > 0.32 && Math.abs(dx) >= dz * 0.65 ? (dx < 0 ? "left" : "right") : "down";
    const tiltWave = Math.sin(t * 2.1);
    const headTiltStep: -1 | 0 | 1 = tiltWave > 0.55 ? 1 : tiltWave < -0.55 ? -1 : 0;
    frame = {
      x: sampled.x,
      y: supportHeight(sampled.x, sampled.z),
      z: sampled.z,
      facing,
      behavior: "greet",
      heroNear: true,
      cumulativeDistanceM,
      gaitPhase: 0,
      gaitFrame: 0,
      legPhases: { RH: 0, RF: 0.75, LH: 0.5, LF: 0.25 },
      leadBeatLeg: "RH",
      tailWagPhase: wrap01(t * 3.2),
      headTiltStep,
      sniffStep: 0,
      breathStep,
      blinkClosed,
    };
  } else {
    const gaitPhase = patrolBehavior === "trot" ? wrap01(cumulativeDistanceM / SHIBA_STRIDE_METRES) : 0;
    const gaitFrame = (Math.floor(gaitPhase * 4) % 4) as 0 | 1 | 2 | 3;
    const legPhases: Record<ShibaLegId, number> = {
      RH: wrap01(gaitPhase - SHIBA_GAIT_PHASE_OFFSETS.RH),
      RF: wrap01(gaitPhase - SHIBA_GAIT_PHASE_OFFSETS.RF),
      LH: wrap01(gaitPhase - SHIBA_GAIT_PHASE_OFFSETS.LH),
      LF: wrap01(gaitPhase - SHIBA_GAIT_PHASE_OFFSETS.LF),
    };
    const sniffStep: 0 | 1 =
      patrolBehavior === "sniff" && Math.sin(((localT - SHIBA_CYCLE_RECIPE.trotSec) / 0.5) * Math.PI * 2) > 0
        ? 1
        : 0;
    const tailRate = patrolBehavior === "sit_wag" ? 2.4 : 1.15;

    frame = {
      x: sampled.x,
      y: supportHeight(sampled.x, sampled.z),
      z: sampled.z,
      facing: patrolBehavior === "sit_wag" ? "down" : sampled.facing,
      behavior: patrolBehavior,
      heroNear: false,
      cumulativeDistanceM,
      gaitPhase,
      gaitFrame,
      legPhases,
      leadBeatLeg: SHIBA_BEAT_ORDER[gaitFrame]!,
      tailWagPhase: wrap01(t * tailRate),
      headTiltStep: 0,
      sniffStep,
      breathStep: patrolBehavior === "trot" ? 0 : breathStep,
      blinkClosed,
    };
  }

  clock.cache = { t, heroX, heroZ, virtualT, frame };
  return frame;
}
