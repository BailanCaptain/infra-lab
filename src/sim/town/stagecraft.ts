import { posts } from "./community";
import {
  addresses,
  arrivals,
  blockAt,
  fraction,
  pageRefsFromPool,
  poolState,
  type Study,
} from "./demonstration";
import { attendants, plots } from "./park";
import { cos, east, lotus, meadowHeight, type Point, point, pool, sin, sockets, south, wheel } from "./world";

export const STAGE_TEXELS_PER_METRE = 38;
export const MAX_VISIBLE_BADGES = 3;

export type BeatKind = "conflict" | "trigger" | "resolve";
export type StageTone = "neutral" | "danger" | "action" | "success" | "kv" | "token" | "weight";
export type ArtisanPose = "idle" | "alarm" | "action" | "celebrate";
export type ArtisanId =
  | "lockkeeper"
  | "researcher"
  | "patcher"
  | "operator"
  | "scholar_notes"
  | "scheduler"
  | "carver"
  | "optician"
  | "sampler"
  | "timekeeper"
  | "forgesmith"
  | "ferryman"
  | "harbormaster"
  | "watchkeeper";

export interface StageCoord {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export type StageAnchor =
  | { readonly kind: "court"; readonly chapter: number; readonly offsetY?: number }
  | { readonly kind: "artisan"; readonly role: ArtisanId; readonly offsetY?: number }
  | { readonly kind: "actor"; readonly actorId: string; readonly offsetY?: number }
  | { readonly kind: "world"; readonly x: number; readonly y: number; readonly z: number };

export interface DramaticBeat {
  readonly kind: BeatKind;
  readonly range: readonly [start: number, end: number];
  readonly chip: string;
  readonly story: string;
  readonly kpi: {
    readonly label: string;
    readonly value: string;
    readonly tone: StageTone;
  };
  readonly cameraTargets: readonly StageAnchor[];
  readonly hitStopAt?: number;
}

export interface WorldBadgeSpec {
  readonly id: string;
  readonly anchor: StageAnchor;
  readonly text: string;
  readonly tone: StageTone;
  readonly visibleRange: readonly [start: number, end: number];
  readonly priority?: number;
}

export interface ArtisanCue {
  readonly role: ArtisanId;
  readonly pose: ArtisanPose;
  readonly range: readonly [start: number, end: number];
  readonly bubbleText?: string;
}

export type StageArchetypeSpec =
  | {
      readonly kind: "paged-allocation";
      readonly contiguousRuns: readonly [number, number, number];
      readonly requestBlocks: number;
      readonly physicalTargets: readonly number[];
    }
  | {
      readonly kind: "prefix-sharing";
      readonly sharedBlocks: readonly [number, number];
      readonly suffixBlocks: readonly [number, number];
      readonly prefixLabel: string;
      readonly suffixLabels: readonly [string, string];
    }
  | {
      readonly kind: "continuous-batch";
      readonly exitingId: string;
      readonly enteringId: string;
      readonly steadyId: string;
      readonly freedBlock: number;
    }
  | {
      readonly kind: "chunked-prefill";
      readonly longTokens: number;
      readonly chunkSize: number;
      readonly baselineItlMs: number;
      readonly spikeItlMs: number;
    }
  | {
      readonly kind: "token-forge";
      readonly chapter: number;
      readonly rawText: string;
      readonly pieces: readonly { readonly text: string; readonly id: number }[];
    }
  | {
      readonly kind: "generic-court";
      readonly primaryChapter: number;
      readonly tokens?: readonly string[];
    };

export interface StepStageScript {
  readonly act: number;
  readonly phase: number;
  readonly durationSec: number;
  readonly spotlight: {
    readonly chapters: readonly number[];
    readonly radiusMetres: number;
  };
  readonly beats: readonly [DramaticBeat, DramaticBeat, DramaticBeat];
  readonly badges: readonly WorldBadgeSpec[];
  readonly artisans: readonly ArtisanCue[];
  readonly archetype: StageArchetypeSpec;
}

export interface VesselSegmentState {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly scale: number;
  readonly coupled: boolean;
  readonly stalled: boolean;
  readonly tone: "kv" | "token" | "weight" | "danger";
}

export interface PlaqueActorState {
  readonly id: string;
  readonly text: string;
  readonly tag?: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scale: number;
  readonly tone: StageTone;
}

export interface LanternActorState {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly weight: number;
  readonly tone: "token" | "weight" | "danger";
}

export interface SharedCrystalState {
  readonly blockId: number;
  readonly socketIndex: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly refCount: number;
  readonly dualRingGlow: number;
  readonly leadProgress: number;
  readonly leadOrigin: StageCoord;
}

export interface ArtisanActorState {
  readonly role: ArtisanId;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly pose: ArtisanPose;
  readonly bobY: number;
  readonly leanAngle: number;
  readonly armLift: number;
  readonly bubbleText?: string;
  readonly bubbleTone: StageTone;
}

export interface StageParticleState {
  readonly id: string;
  readonly kind: "spark" | "steam" | "ripple" | "leadPulse";
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scale: number;
  readonly alpha: number;
  readonly tint: number;
}

export interface EvaluatedBadge {
  readonly id: string;
  readonly text: string;
  readonly tone: StageTone;
  readonly world: StageCoord;
  readonly projected: Point;
}

export interface CameraFramingState {
  readonly center: Point;
  readonly bounds: {
    readonly minX: number;
    readonly minY: number;
    readonly maxX: number;
    readonly maxY: number;
  };
  readonly zoomBoost: number;
  readonly shake: { readonly dx: number; readonly dy: number };
}

export interface SpotlightState {
  readonly centers: readonly { readonly x: number; readonly z: number }[];
  readonly radiusMetres: number;
  readonly dimStrength: number;
}

export interface StageFrameState {
  readonly act: number;
  readonly phase: number;
  readonly progress: number;
  readonly effectiveProgress: number;
  readonly baselineLocked: boolean;
  readonly beatIndex: 0 | 1 | 2;
  readonly beat: DramaticBeat;
  readonly beatProgress: number;
  readonly hitStop: number;
  readonly vessels: readonly VesselSegmentState[];
  readonly plaques: readonly PlaqueActorState[];
  readonly lanterns: readonly LanternActorState[];
  readonly sharedCrystals: readonly SharedCrystalState[];
  readonly artisans: readonly ArtisanActorState[];
  readonly particles: readonly StageParticleState[];
  readonly badges: readonly EvaluatedBadge[];
  readonly framing: CameraFramingState;
  readonly spotlight: SpotlightState;
}

const LOCK_LANES = [-18.59, -17.01] as const;
const LOCK_INLET_Z = -4.98;
const LOCK_OUTLET_Z = -0.68;
const LOOM_ORIGIN: StageCoord = { x: 6.58, y: 1.018, z: 4.99 };
const SLUICE_CENTER: StageCoord = { x: 16.86, y: 1.32, z: 12.54 };
const SCHEDULER_CREST: StageCoord = { x: 16.86, y: 2.02, z: 12.5 };

const WEST_COURT_CENTERS: Record<number, StageCoord> = {
  17: { x: -17.93, y: 0.16, z: -2.74 },
  18: { x: pool.x, y: -0.42, z: pool.z },
  19: LOOM_ORIGIN,
  20: { x: wheel.x, y: wheel.y, z: wheel.z },
  21: { x: lotus.x, y: 0.67, z: lotus.z },
  22: SLUICE_CENTER,
};

export const snapStageTexel = (value: number) =>
  Math.round(value * STAGE_TEXELS_PER_METRE) / STAGE_TEXELS_PER_METRE;

export const seg = (p: number, a: number, b: number) =>
  b <= a ? (p >= a ? 1 : 0) : fraction((p - a) / (b - a));

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function easeOutCubic(t: number) {
  const u = fraction(t);
  return 1 - (1 - u) ** 3;
}

export function easeInOutCubic(t: number) {
  const u = fraction(t);
  return u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2;
}

export function easeOutBack(t: number) {
  const u = fraction(t);
  const c1 = 1.42;
  return 1 + (c1 + 1) * (u - 1) ** 3 + c1 * (u - 1) ** 2;
}

export function projectStageCoord(c: StageCoord): Point {
  return point(c.x, c.z * sin - c.y * cos);
}

export function courtStageCoord(chapter: number): StageCoord {
  const west = WEST_COURT_CENTERS[chapter];
  if (west) return west;
  const plot = plots.find((item) => item.n === chapter);
  if (plot) return { x: plot.x, y: plot.y + 0.85, z: plot.z };
  return WEST_COURT_CENTERS[18]!;
}

export function artisanStageCoord(role: ArtisanId): StageCoord {
  if (role === "scheduler") return SCHEDULER_CREST;
  const resident = posts.find((p) => p.role === role);
  if (resident) {
    const x = east(resident.home);
    const z = south(resident.home);
    return { x, y: meadowHeight(x, z), z };
  }
  const attendant = attendants.find(([, r]) => r === role);
  if (attendant) {
    const [, , , x, z] = attendant;
    return { x, y: meadowHeight(x, z), z };
  }
  return { x: 4.9, y: meadowHeight(4.9, -0.81), z: -0.81 };
}

function socketByPhysicalId(blockId: number) {
  const idx = (blockAt as readonly number[]).indexOf(blockId);
  const safeIdx = idx >= 0 ? idx : blockId % sockets.length;
  return { socketIndex: safeIdx, socket: sockets[safeIdx]! };
}

function emitSparksAndSteam(
  out: StageParticleState[],
  prefix: string,
  origin: StageCoord,
  impactProgress: number,
) {
  if (impactProgress <= 0 || impactProgress >= 1) return;
  const fade = 1 - impactProgress;
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2 + 0.28;
    const radius = 0.18 + 0.78 * easeOutCubic(impactProgress);
    out.push({
      id: `${prefix}-spark-${i}`,
      kind: "spark",
      x: snapStageTexel(origin.x + Math.cos(angle) * radius),
      y: snapStageTexel(origin.y + 0.18 + Math.sin(impactProgress * Math.PI) * 0.38),
      z: snapStageTexel(origin.z + Math.sin(angle) * radius * 0.72),
      scale: 1.35 + 0.75 * fade,
      alpha: Math.min(1, fade * 1.45),
      tint: i % 2 === 0 ? 0xff4514 : 0xffd43b,
    });
  }
  for (let i = 0; i < 5; i++) {
    const puff = fraction(impactProgress * 1.28 - i * 0.14);
    if (puff <= 0 || puff >= 1) continue;
    out.push({
      id: `${prefix}-steam-${i}`,
      kind: "steam",
      x: snapStageTexel(origin.x + (i - 2) * 0.19),
      y: snapStageTexel(origin.y + 0.24 + puff * 0.92),
      z: snapStageTexel(origin.z - 0.07 * (i % 3)),
      scale: 1.08 + puff * 1.15,
      alpha: (1 - puff * 0.82) * 0.92,
      tint: 0xffffff,
    });
  }
}

interface ArchetypeOutput {
  vessels: VesselSegmentState[];
  plaques: PlaqueActorState[];
  lanterns: LanternActorState[];
  sharedCrystals: SharedCrystalState[];
  particles: StageParticleState[];
  actorCoords: Map<string, StageCoord>;
  collisionImpact: number;
}

function evalPagedAllocation(
  spec: Extract<StageArchetypeSpec, { kind: "paged-allocation" }>,
  p: number,
  b1End: number,
  b2End: number,
  study: Study,
): ArchetypeOutput {
  const vessels: VesselSegmentState[] = [];
  const plaques: PlaqueActorState[] = [];
  const sharedCrystals: SharedCrystalState[] = [];
  const particles: StageParticleState[] = [];
  const actorCoords = new Map<string, StageCoord>();
  const count = spec.requestBlocks;
  const cells = poolState(study);
  const emittedBlocks = new Set<number>();
  // Float squarely in the open upper-center pool water (z ≈ 0.74..1.24),
  // >1.25 m south of the north stone coping wall (z = -0.54) so nothing ever clips!
  const pitch = 0.56;
  const railZ = pool.z - 0.68;
  const try1X = pool.x - 0.34;
  const try2X = pool.x + 0.42;

  let baseX = try1X;
  let lungeZ = 0;
  let shakeX = 0;
  let impact1 = 0;
  let impact2 = 0;

  if (p < b1End) {
    const u = seg(p, 0, b1End);
    if (u < 0.14) {
      baseX = lerp(pool.x - 1.45, try1X, easeOutCubic(seg(u, 0, 0.14)));
    } else if (u < 0.52) {
      const hit = seg(u, 0.14, 0.28);
      const rebound = seg(u, 0.28, 0.52);
      lungeZ = hit < 1 ? hit * 0.48 : (1 - easeOutBack(rebound)) * 0.48;
      impact1 = rebound > 0 ? rebound * 0.92 : hit > 0.65 ? 0.18 : 0;
      shakeX =
        rebound > 0
          ? Math.sin(rebound * Math.PI * 6) * (1 - rebound) * 0.26
          : hit > 0.7
            ? Math.sin(hit * Math.PI * 8) * 0.12
            : 0;
    } else if (u < 0.64) {
      baseX = lerp(try1X, try2X, easeInOutCubic(seg(u, 0.52, 0.64)));
    } else {
      baseX = try2X;
      const hit = seg(u, 0.64, 0.76);
      const rebound = seg(u, 0.76, 1);
      lungeZ = hit < 1 ? hit * 0.52 : (1 - easeOutBack(rebound)) * 0.52;
      impact2 = rebound > 0 ? rebound * 0.94 : hit > 0.65 ? 0.22 : 0;
      shakeX =
        rebound > 0
          ? Math.sin(rebound * Math.PI * 7) * (1 - rebound) * 0.28
          : hit > 0.7
            ? Math.sin(hit * Math.PI * 8) * 0.14
            : 0;
    }
  } else {
    baseX = try2X;
  }

  emitSparksAndSteam(particles, "p0-hit1a", { x: try1X - 0.52, y: 0.06, z: railZ + 0.42 }, impact1);
  emitSparksAndSteam(particles, "p0-hit1b", { x: try1X + 0.88, y: 0.06, z: railZ + 0.42 }, impact1);
  emitSparksAndSteam(particles, "p0-hit2a", { x: try2X - 0.45, y: 0.06, z: railZ + 0.46 }, impact2);
  emitSparksAndSteam(particles, "p0-hit2b", { x: try2X + 1.35, y: 0.06, z: railZ + 0.46 }, impact2);

  const coupled = p < b1End + 0.04;
  const unlatchT = seg(p, b1End, b2End);
  const settledT = seg(p, b2End, 1);
  const startY = pool.level + 0.17;
  const settledBoatY = pool.level + 0.03;

  // Derive shared prefix seals (ref = 2 on canonical P#4 / P#1) directly from demonstration.ts
  // so 3D stage actors, crystal halos, and probe readouts share one ground truth.
  for (const [idx, blockId] of ([addresses[0], addresses[1]] as const).entries()) {
    const liveRefs = pageRefsFromPool(study, blockId, cells);
    if (liveRefs >= 2) {
      const { socketIndex, socket } = socketByPhysicalId(blockId);
      emittedBlocks.add(blockId);
      const glowT =
        p >= b2End
          ? easeOutCubic(Math.min(1, settledT * 2.2))
          : easeOutCubic(seg(study.progress, 0.5, 0.78));
      sharedCrystals.push({
        blockId,
        socketIndex,
        x: socket.x,
        y: socket.y,
        z: socket.z,
        refCount: liveRefs,
        dualRingGlow: Math.max(0.05, glowT),
        leadProgress: (0.35 + settledT * 0.65 + idx * 0.17) % 1,
        leadOrigin: LOOM_ORIGIN,
      });
    }
  }

  for (let i = 0; i < count; i++) {
    const targetBlock = spec.physicalTargets[i] ?? arrivals[i] ?? i;
    const { socketIndex, socket } = socketByPhysicalId(targetBlock);
    const startX = baseX + (i - (count - 1) / 2) * pitch + shakeX;
    const startZ = railZ + lungeZ;
    const delay = i * 0.068;
    const flight = easeInOutCubic(seg(unlatchT, delay, Math.min(1, delay + 0.55)));
    const arcLift = Math.sin(flight * Math.PI) * 0.76;
    const x = lerp(startX, socket.x, flight);
    const z = lerp(startZ, socket.z, flight);
    const y = lerp(startY, settledBoatY, flight) + arcLift;
    const stalled = p < b1End && (impact1 > 0 || impact2 > 0 || i >= 4);

    vessels.push({
      id: `raft-C-${i}`,
      label: `C${i}`,
      x,
      y,
      z,
      yaw: flight > 0 && flight < 1 ? (1 - flight) * 0.34 * (i % 2 ? 1 : -1) : 0,
      scale: lerp(1.24, 0.94, flight),
      coupled,
      stalled,
      tone: stalled ? "danger" : "kv",
    });

    if (flight >= 0.82) {
      const liveRefs = pageRefsFromPool(study, targetBlock, cells);
      if (liveRefs > 0 && !emittedBlocks.has(targetBlock)) {
        emittedBlocks.add(targetBlock);
        const ripple = p < b2End ? seg(flight, 0.82, 1) : (settledT * 1.4 + i * 0.17) % 1;
        if (ripple > 0 && ripple < 1) {
          particles.push({
            id: `p0-ripple-${i}`,
            kind: "ripple",
            x: snapStageTexel(socket.x),
            y: snapStageTexel(pool.level + 0.03),
            z: snapStageTexel(socket.z),
            scale: 0.68 + ripple * 0.88,
            alpha: (1 - ripple * 0.75) * 0.92,
            tint: 0x0b877d,
          });
        }
        const leadProgress = p >= b2End ? (0.35 + settledT * 0.65 + i * 0.11) % 1 : flight;
        sharedCrystals.push({
          blockId: targetBlock,
          socketIndex,
          x: socket.x,
          y: socket.y,
          z: socket.z,
          refCount: liveRefs,
          dualRingGlow: liveRefs >= 2 ? easeOutCubic(Math.min(1, settledT * 2.2)) : 0,
          leadProgress,
          leadOrigin: LOOM_ORIGIN,
        });
        particles.push({
          id: `p0-lead-${i}`,
          kind: "leadPulse",
          x: snapStageTexel(lerp(LOOM_ORIGIN.x, socket.x, leadProgress)),
          y: snapStageTexel(
            lerp(LOOM_ORIGIN.y, socket.y + 0.34, leadProgress) + Math.sin(leadProgress * Math.PI) * 0.42,
          ),
          z: snapStageTexel(lerp(LOOM_ORIGIN.z, socket.z, leadProgress)),
          scale: 0.75,
          alpha: 0.95,
          tint: 0x3658d8,
        });
      }
    }
  }

  const midSeg = vessels[Math.floor(count / 2)]!;
  const raftHead: StageCoord = { x: midSeg.x, y: midSeg.y + 0.56, z: midSeg.z };
  actorCoords.set("raft-C", raftHead);
  actorCoords.set("pool-gap", { x: pool.x - 1.15, y: 0.48, z: railZ - 0.35 });

  plaques.push({
    id: "plaque-req-c",
    text: coupled ? "请求 C · 连体 7 格" : "C₀~C₆ · 散装 7 页",
    tag: coupled ? "5<7 卡死" : "块表跳接",
    x: midSeg.x,
    y: midSeg.y + 0.48,
    z: midSeg.z,
    scale: 1.16,
    tone: coupled ? "danger" : "kv",
  });

  return {
    vessels,
    plaques,
    lanterns: [],
    sharedCrystals,
    particles,
    actorCoords,
    collisionImpact: Math.max(impact1, impact2),
  };
}

function evalPrefixSharing(
  spec: Extract<StageArchetypeSpec, { kind: "prefix-sharing" }>,
  p: number,
  b1End: number,
  b2End: number,
  study: Study,
): ArchetypeOutput {
  const vessels: VesselSegmentState[] = [];
  const plaques: PlaqueActorState[] = [];
  const sharedCrystals: SharedCrystalState[] = [];
  const particles: StageParticleState[] = [];
  const actorCoords = new Map<string, StageCoord>();
  const cells = poolState(study);

  const u1 = seg(p, 0, b1End);
  const u2 = seg(p, b1End, b2End);
  const u3 = seg(p, b2End, 1);

  const boatAZ = lerp(lotus.z + 1.1, lotus.z + 3.4, easeOutCubic(fraction(p * 1.4)));
  const boatBZ =
    p < b1End
      ? lerp(lotus.z - 2.4, lotus.z - 0.65, easeOutCubic(u1))
      : p < b2End
        ? lerp(lotus.z - 0.65, lotus.z + 0.35, easeInOutCubic(u2))
        : lerp(lotus.z + 0.35, lotus.z + 3.1, easeOutCubic(u3));

  vessels.push(
    {
      id: "prefix-boat-A",
      label: "A",
      x: lotus.x - 0.85,
      y: 0.08,
      z: boatAZ,
      yaw: 0,
      scale: 0.95,
      coupled: false,
      stalled: false,
      tone: "token",
    },
    {
      id: "prefix-boat-B",
      label: "B",
      x: lotus.x + 0.85,
      y: 0.08,
      z: boatBZ,
      yaw: 0,
      scale: 0.95,
      coupled: false,
      stalled: p < b1End && u1 > 0.55,
      tone: p < b1End && u1 > 0.55 ? "danger" : "kv",
    },
  );

  actorCoords.set("boat-B", { x: lotus.x + 0.85, y: 0.45, z: boatBZ });
  actorCoords.set("lotus-seal", { x: lotus.x, y: 0.95, z: lotus.z });

  if (p < b1End && u1 > 0.45) {
    emitSparksAndSteam(
      particles,
      "p1-recompute",
      { x: lotus.x + 0.85, y: 0.25, z: boatBZ },
      seg(u1, 0.45, 1),
    );
  }

  const stampGlow = easeOutCubic(u2);
  if (u2 > 0.05 && u2 < 0.85) {
    const r = seg(u2, 0.05, 0.85);
    particles.push({
      id: "p1-seal-ripple",
      kind: "ripple",
      x: snapStageTexel(lotus.x),
      y: snapStageTexel(0.36),
      z: snapStageTexel(lotus.z),
      scale: 0.6 + r * 1.45,
      alpha: (1 - r) * 0.92,
      tint: 0xffb42e,
    });
  }

  const sharedGlow = easeOutCubic(seg(study.progress, 0.5, 0.78));
  let prefixRef = 1;
  for (const [idx, blockId] of spec.sharedBlocks.entries()) {
    const { socketIndex, socket } = socketByPhysicalId(blockId);
    const liveRefs = pageRefsFromPool(study, blockId, cells);
    if (liveRefs > prefixRef) prefixRef = liveRefs;
    sharedCrystals.push({
      blockId,
      socketIndex,
      x: socket.x,
      y: socket.y,
      z: socket.z,
      refCount: liveRefs,
      dualRingGlow: liveRefs >= 2 ? Math.max(0.05, sharedGlow) : 0,
      leadProgress: (p * 1.6 + idx * 0.25) % 1,
      leadOrigin: LOOM_ORIGIN,
    });
  }
  const refCount = prefixRef;
  if (study.progress >= 0.69) {
    const suffixBlock = spec.suffixBlocks[1] ?? addresses[3];
    const { socketIndex, socket } = socketByPhysicalId(suffixBlock);
    const suffixRefs = pageRefsFromPool(study, suffixBlock, cells);
    if (suffixRefs > 0) {
      sharedCrystals.push({
        blockId: suffixBlock,
        socketIndex,
        x: socket.x,
        y: socket.y,
        z: socket.z,
        refCount: suffixRefs,
        dualRingGlow: 0,
        leadProgress: u3,
        leadOrigin: LOOM_ORIGIN,
      });
    }
  }

  plaques.push(
    {
      id: "plaque-prefix",
      text: spec.prefixLabel,
      tag: refCount === 2 ? "ref=2 共享" : "ref=1",
      x: lotus.x,
      y: 1.05,
      z: lotus.z,
      scale: 1,
      tone: refCount === 2 ? "success" : "weight",
    },
    {
      id: "plaque-suffix-b",
      text: spec.suffixLabels[1],
      tag: p >= b2End ? "仅算后缀" : "待算",
      x: lotus.x + 0.85,
      y: 0.44,
      z: boatBZ,
      scale: 0.92,
      tone: p >= b2End ? "token" : "neutral",
    },
  );

  return {
    vessels,
    plaques,
    lanterns: [],
    sharedCrystals,
    particles,
    actorCoords,
    collisionImpact: p < b1End && u1 > 0.55 ? 0.35 : 0,
  };
}

function evalContinuousBatch(
  spec: Extract<StageArchetypeSpec, { kind: "continuous-batch" }>,
  p: number,
  b1End: number,
  b2End: number,
): ArchetypeOutput {
  const vessels: VesselSegmentState[] = [];
  const plaques: PlaqueActorState[] = [];
  const lanterns: LanternActorState[] = [];
  const sharedCrystals: SharedCrystalState[] = [];
  const particles: StageParticleState[] = [];
  const actorCoords = new Map<string, StageCoord>();

  const u1 = seg(p, 0, b1End);
  const u2 = seg(p, b1End, b2End);
  const u3 = seg(p, b2End, 1);

  const westLane = LOCK_LANES[0];
  const eastLane = LOCK_LANES[1];
  const bZ =
    p < b1End
      ? lerp(-1.55, LOCK_OUTLET_Z - 0.12, easeOutCubic(u1))
      : lerp(LOCK_OUTLET_Z - 0.12, 0.95, easeOutCubic(u2));
  const dZ =
    p < b1End
      ? lerp(-6.1, LOCK_INLET_Z - 0.48, easeOutCubic(u1))
      : p < b2End
        ? lerp(LOCK_INLET_Z - 0.48, -2.85, easeInOutCubic(u2))
        : lerp(-2.85, -1.55, easeOutCubic(u3));
  const cZ = lerp(-3.65, -1.25, p);

  const bPresent = p < b2End + 0.15;
  if (bPresent) {
    vessels.push({
      id: "lock-boat-B",
      label: spec.exitingId,
      x: westLane,
      y: 0.08,
      z: bZ,
      yaw: 0,
      scale: 0.92,
      coupled: false,
      stalled: p < b1End && u1 > 0.5,
      tone: p < b1End ? "danger" : "token",
    });
  }
  vessels.push(
    {
      id: "lock-boat-D",
      label: spec.enteringId,
      x: westLane,
      y: 0.08,
      z: dZ,
      yaw: 0,
      scale: 0.96,
      coupled: false,
      stalled: p < b1End && u1 > 0.45,
      tone: p < b1End ? "danger" : "kv",
    },
    {
      id: "lock-boat-C",
      label: spec.steadyId,
      x: eastLane,
      y: 0.08,
      z: cZ,
      yaw: 0,
      scale: 0.94,
      coupled: false,
      stalled: false,
      tone: "token",
    },
  );

  actorCoords.set("boat-B", { x: westLane, y: 0.46, z: bZ });
  actorCoords.set("boat-D", { x: westLane, y: 0.46, z: dZ });
  actorCoords.set("boat-C", { x: eastLane, y: 0.46, z: cZ });

  if (p < b1End && u1 > 0.5) {
    emitSparksAndSteam(particles, "p2-wait-d", { x: westLane, y: 0.24, z: dZ }, seg(u1, 0.5, 1));
  }

  if (bPresent) {
    plaques.push({
      id: "plaque-eos-b",
      text: "B · 「。」结束",
      tag: p < b1End ? "占坑干等" : "归还 P#10",
      x: westLane,
      y: 0.45,
      z: bZ,
      scale: 0.9,
      tone: p < b1End ? "danger" : "success",
    });
  }

  lanterns.push({
    id: "lantern-c-y1",
    label: "y₁",
    x: eastLane,
    y: 0.28,
    z: cZ + 0.58 + p * 0.65,
    weight: 1,
    tone: "token",
  });
  if (p >= b1End) {
    lanterns.push({
      id: "lantern-c-y2",
      label: "y₂",
      x: eastLane,
      y: 0.28,
      z: cZ + 0.35 + u3 * 0.55,
      weight: 1,
      tone: "token",
    });
  }

  const { socketIndex, socket } = socketByPhysicalId(spec.freedBlock);
  sharedCrystals.push({
    blockId: spec.freedBlock,
    socketIndex,
    x: socket.x,
    y: socket.y,
    z: socket.z,
    refCount: p >= b1End && p < b1End + 0.16 ? 0 : 1,
    dualRingGlow: 0,
    leadProgress: u2,
    leadOrigin: { x: westLane, y: 0.35, z: dZ },
  });

  return {
    vessels,
    plaques,
    lanterns,
    sharedCrystals,
    particles,
    actorCoords,
    collisionImpact: p < b1End && u1 > 0.55 ? 0.4 : 0,
  };
}

function evalChunkedPrefill(
  spec: Extract<StageArchetypeSpec, { kind: "chunked-prefill" }>,
  p: number,
  b1End: number,
  b2End: number,
): ArchetypeOutput {
  const vessels: VesselSegmentState[] = [];
  const plaques: PlaqueActorState[] = [];
  const lanterns: LanternActorState[] = [];
  const particles: StageParticleState[] = [];
  const actorCoords = new Map<string, StageCoord>();

  const u1 = seg(p, 0, b1End);
  const u2 = seg(p, b1End, b2End);
  const u3 = seg(p, b2End, 1);

  const coupled = p < b1End + 0.03;
  const jamShake = p < b1End && u1 > 0.25 ? Math.sin(u1 * Math.PI * 12) * 0.16 : 0;

  for (let i = 0; i < 4; i++) {
    const sliceOffset = coupled ? i * 0.68 : i * 0.96 + u2 * 0.55 + u3 * 0.95;
    const x = wheel.x - 1.85 + sliceOffset * 0.64 + jamShake;
    const z = wheel.z - 1.05 + sliceOffset * 0.28;
    vessels.push({
      id: `barge-L-${i}`,
      label: coupled ? "8K" : `${spec.chunkSize}t`,
      x,
      y: 0.32,
      z,
      yaw: wheel.angle,
      scale: coupled ? 1.48 : 0.96,
      coupled,
      stalled: p < b1End && u1 > 0.24,
      tone: p < b1End ? "danger" : "weight",
    });
  }

  const skiffStalled = p < b1End && u1 > 0.24;
  const skiffX = wheel.x + 0.58 + (skiffStalled ? 0 : (u2 + u3) * 0.62);
  const skiffZ = wheel.z + 0.92;
  vessels.push({
    id: "skiff-C",
    label: "C",
    x: skiffX,
    y: 0.2,
    z: skiffZ,
    yaw: 0,
    scale: 1.04,
    coupled: false,
    stalled: skiffStalled,
    tone: skiffStalled ? "danger" : "token",
  });

  const wheelIntake: StageCoord = { x: wheel.x - 0.35, y: wheel.y + 0.08, z: wheel.z - 0.12 };
  actorCoords.set("barge-L", { x: vessels[1]!.x, y: 0.82, z: vessels[1]!.z });
  actorCoords.set("skiff-C", { x: skiffX, y: 0.62, z: skiffZ });
  actorCoords.set("comb-meter", { x: -5.657, y: 0.82, z: -0.119 });

  if (skiffStalled) {
    const jamImpact = seg(u1, 0.24, 1);
    emitSparksAndSteam(particles, "p3-jam-a", wheelIntake, jamImpact);
    emitSparksAndSteam(
      particles,
      "p3-jam-b",
      { x: wheel.x + 0.22, y: wheel.y - 0.05, z: wheel.z + 0.24 },
      jamImpact,
    );
  }

  plaques.push({
    id: "plaque-chunk-l",
    text: coupled ? `L · ${spec.longTokens}词巨筏` : `切片 · ${spec.chunkSize}词/步`,
    tag: skiffStalled ? `ITL ${spec.spikeItlMs}ms!` : `ITL ${spec.baselineItlMs}ms`,
    x: vessels[0]!.x,
    y: 0.82,
    z: vessels[0]!.z,
    scale: 1.18,
    tone: skiffStalled ? "danger" : "weight",
  });

  const lanternCount = skiffStalled ? 1 : p < b2End ? 2 : 3;
  for (let i = 0; i < lanternCount; i++) {
    lanterns.push({
      id: `lantern-itl-${i}`,
      label: `词${i + 1}`,
      x: skiffX + i * 0.48,
      y: 0.32,
      z: skiffZ + 0.38,
      weight: 1.15,
      tone: skiffStalled ? "danger" : "token",
    });
  }

  return {
    vessels,
    plaques,
    lanterns,
    sharedCrystals: [],
    particles,
    actorCoords,
    collisionImpact: skiffStalled ? 0.65 : 0,
  };
}

function evalTokenForge(
  spec: Extract<StageArchetypeSpec, { kind: "token-forge" }>,
  p: number,
  b1End: number,
): ArchetypeOutput {
  const c = courtStageCoord(spec.chapter);
  const plaques: PlaqueActorState[] = [];
  const lanterns: LanternActorState[] = [];
  const actorCoords = new Map<string, StageCoord>();

  if (p < b1End) {
    const pos: StageCoord = { x: c.x - 0.85 + p * 0.6, y: c.y + 0.48, z: c.z + 0.62 };
    actorCoords.set("forge-raw", pos);
    plaques.push({
      id: "plaque-raw",
      text: `「${spec.rawText}」`,
      tag: "整句待切分",
      x: pos.x,
      y: pos.y,
      z: pos.z,
      scale: 1.36,
      tone: "action",
    });
  } else {
    const splitT = easeOutCubic(seg(p, b1End, 1));
    spec.pieces.forEach((piece, i) => {
      const spread = (i - (spec.pieces.length - 1) / 2) * (0.64 + 0.42 * splitT);
      const x = c.x + spread;
      const y = c.y + 0.48;
      const z = c.z + 0.62;
      plaques.push({
        id: `plaque-piece-${i}`,
        text: `「${piece.text}」`,
        tag: `#${piece.id}`,
        x,
        y,
        z,
        scale: 1.22,
        tone: "token",
      });
      lanterns.push({
        id: `lantern-piece-${i}`,
        label: piece.text,
        x,
        y: y - 0.22,
        z: z + 0.34,
        weight: 1.15,
        tone: "token",
      });
    });
    actorCoords.set("forge-raw", { x: c.x, y: c.y + 0.62, z: c.z + 0.62 });
  }

  return {
    vessels: [],
    plaques,
    lanterns,
    sharedCrystals: [],
    particles: [],
    actorCoords,
    collisionImpact: 0,
  };
}

function evalGenericCourt(
  spec: Extract<StageArchetypeSpec, { kind: "generic-court" }>,
  p: number,
  b1End: number,
): ArchetypeOutput {
  const c = courtStageCoord(spec.primaryChapter);
  const lanterns: LanternActorState[] = [];
  const particles: StageParticleState[] = [];
  const actorCoords = new Map<string, StageCoord>();
  actorCoords.set("court-focus", c);

  if (p < b1End) {
    emitSparksAndSteam(particles, "generic-stall", c, seg(p, 0.1, b1End));
  } else {
    const labels = spec.tokens ?? ["Token"];
    labels.forEach((label, i) => {
      const t = (p + i * 0.28) % 1;
      lanterns.push({
        id: `generic-lantern-${i}`,
        label,
        x: c.x + (t - 0.5) * 1.4,
        y: c.y + 0.15,
        z: c.z + 0.35,
        weight: 1,
        tone: "token",
      });
    });
  }

  return {
    vessels: [],
    plaques: [],
    lanterns,
    sharedCrystals: [],
    particles,
    actorCoords,
    collisionImpact: p < b1End ? 0.25 : 0,
  };
}

export function resolveStageAnchor(
  anchor: StageAnchor,
  actorCoords?: ReadonlyMap<string, StageCoord>,
): StageCoord {
  switch (anchor.kind) {
    case "world":
      return { x: anchor.x, y: anchor.y, z: anchor.z };
    case "court": {
      const base = courtStageCoord(anchor.chapter);
      return { x: base.x, y: base.y + (anchor.offsetY ?? 0), z: base.z };
    }
    case "artisan": {
      const base = artisanStageCoord(anchor.role);
      return { x: base.x, y: base.y + (anchor.offsetY ?? 1.42), z: base.z };
    }
    case "actor": {
      const found = actorCoords?.get(anchor.actorId) ?? WEST_COURT_CENTERS[18]!;
      return { x: found.x, y: found.y + (anchor.offsetY ?? 0), z: found.z };
    }
  }
}

function toneForPose(pose: ArtisanPose): StageTone {
  switch (pose) {
    case "alarm":
      return "danger";
    case "action":
      return "action";
    case "celebrate":
      return "success";
    case "idle":
      return "neutral";
  }
}

export interface EvaluateStageOptions {
  readonly reducedMotion?: boolean;
}

export function evaluateStage(
  study: Study,
  script: StepStageScript,
  options?: EvaluateStageOptions,
): StageFrameState {
  const reduced = options?.reducedMotion ?? false;
  const unifiedActProgress =
    !study.branch && !study.lesson
      ? (study as Study & { readonly actProgress?: number }).actProgress
      : undefined;
  const rawProgress = fraction(unifiedActProgress ?? study.progress);
  const b1 = script.beats[0];
  const b2 = script.beats[1];
  const b3 = script.beats[2];
  const b1End = b1.range[1];
  const b2End = b2.range[1];

  // In A/B comparison mode, side === 0 represents the naive baseline without the mechanism:
  // keep the actor physics inside Beat I (conflict/stall) so the user visually sees the contrast!
  const baselineLocked = study.branch !== undefined && study.branch.side === 0;
  const effectiveProgress = baselineLocked ? rawProgress * (b1End * 0.96) : rawProgress;

  const beatIndex: 0 | 1 | 2 = effectiveProgress < b1End ? 0 : effectiveProgress < b2End ? 1 : 2;
  const beat = script.beats[beatIndex];
  const beatProgress = seg(effectiveProgress, beat.range[0], beat.range[1]);

  let hitStop = 0;
  if (!reduced && !baselineLocked && b2.hitStopAt !== undefined) {
    const dist = Math.abs(effectiveProgress - b2.hitStopAt);
    if (dist < 0.035) hitStop = 1 - dist / 0.035;
  }

  let arch: ArchetypeOutput;
  switch (script.archetype.kind) {
    case "paged-allocation":
      arch = evalPagedAllocation(script.archetype, effectiveProgress, b1End, b2End, study);
      break;
    case "prefix-sharing":
      arch = evalPrefixSharing(script.archetype, effectiveProgress, b1End, b2End, study);
      break;
    case "continuous-batch":
      arch = evalContinuousBatch(script.archetype, effectiveProgress, b1End, b2End);
      break;
    case "chunked-prefill":
      arch = evalChunkedPrefill(script.archetype, effectiveProgress, b1End, b2End);
      break;
    case "token-forge":
      arch = evalTokenForge(script.archetype, effectiveProgress, b1End);
      break;
    case "generic-court":
      arch = evalGenericCourt(script.archetype, effectiveProgress, b1End);
      break;
  }

  const activeCues = new Map<ArtisanId, ArtisanCue>();
  for (const cue of script.artisans) {
    if (effectiveProgress >= cue.range[0] && effectiveProgress <= cue.range[1]) {
      activeCues.set(cue.role, cue);
    }
  }

  const artisans: ArtisanActorState[] = [];
  for (const [role, cue] of activeCues) {
    const home = artisanStageCoord(role);
    const localT = seg(effectiveProgress, cue.range[0], cue.range[1]);
    const wave = reduced ? 0 : Math.sin(localT * Math.PI * 4);
    const bobY =
      reduced || cue.pose === "idle"
        ? 0
        : cue.pose === "celebrate"
          ? Math.abs(Math.sin(localT * Math.PI * 3)) * 0.085
          : cue.pose === "alarm"
            ? Math.abs(wave) * 0.04
            : 0.025 * Math.sin(localT * Math.PI);
    const leanAngle =
      reduced || cue.pose === "idle"
        ? 0
        : cue.pose === "alarm"
          ? wave * 0.09
          : cue.pose === "action"
            ? Math.sin(localT * Math.PI) * 0.14
            : 0;
    const armLift = cue.pose === "action" ? Math.sin(localT * Math.PI) : cue.pose === "celebrate" ? 0.8 : 0.2;

    artisans.push({
      role,
      x: home.x,
      y: home.y,
      z: home.z,
      pose: cue.pose,
      bobY,
      leanAngle,
      armLift,
      ...(cue.bubbleText !== undefined ? { bubbleText: cue.bubbleText } : {}),
      bubbleTone: toneForPose(cue.pose),
    });
  }

  const badges: EvaluatedBadge[] = script.badges
    .filter((b) => effectiveProgress >= b.visibleRange[0] && effectiveProgress <= b.visibleRange[1])
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
    .slice(0, MAX_VISIBLE_BADGES)
    .map((b) => {
      const world = resolveStageAnchor(b.anchor, arch.actorCoords);
      return {
        id: b.id,
        text: b.text,
        tone: b.tone,
        world,
        projected: projectStageCoord(world),
      };
    });

  const targetPoints = (beat.cameraTargets.length ? beat.cameraTargets : b3.cameraTargets).map((t) =>
    projectStageCoord(resolveStageAnchor(t, arch.actorCoords)),
  );
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of targetPoints) {
    minX = Math.min(minX, pt.x);
    minY = Math.min(minY, pt.y);
    maxX = Math.max(maxX, pt.x);
    maxY = Math.max(maxY, pt.y);
  }
  if (!Number.isFinite(minX)) {
    const fallbackPt = projectStageCoord(courtStageCoord(study.chapter));
    minX = maxX = fallbackPt.x;
    minY = maxY = fallbackPt.y;
  }

  const shakeAmp = reduced ? 0 : arch.collisionImpact * 2.2;
  const shakePhase = effectiveProgress * Math.PI * 28;
  const zoomBoost = beatIndex === 1 ? 1.08 : beatIndex === 2 ? 0.98 : 1.02;

  const framing: CameraFramingState = {
    center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    bounds: { minX, minY, maxX, maxY },
    zoomBoost,
    shake: {
      dx: shakeAmp ? Math.sin(shakePhase) * shakeAmp : 0,
      dy: shakeAmp ? Math.cos(shakePhase * 0.85) * shakeAmp * 0.6 : 0,
    },
  };

  const spotlight: SpotlightState = {
    centers: script.spotlight.chapters.map((ch) => {
      const c = courtStageCoord(ch);
      return { x: c.x, z: c.z };
    }),
    radiusMetres: script.spotlight.radiusMetres,
    dimStrength: 0.22,
  };

  return {
    act: study.act,
    phase: study.phase,
    progress: rawProgress,
    effectiveProgress,
    baselineLocked,
    beatIndex,
    beat,
    beatProgress,
    hitStop,
    vessels: arch.vessels,
    plaques: arch.plaques,
    lanterns: arch.lanterns,
    sharedCrystals: arch.sharedCrystals,
    artisans,
    particles: arch.particles,
    badges,
    framing,
    spotlight,
  };
}
