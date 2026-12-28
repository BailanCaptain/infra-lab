import { posts } from "./community";
import type { ActId } from "./districts";
import { type Bounds, creekStones, fixtures, groveTrees, ledges, shelves } from "./fixtures";
import { attendants, bank, inner, land, plots, ridges, trees, waterLine } from "./park";
import type { WaypointId } from "./waypoints";
import {
  cos,
  crossings,
  deck,
  east,
  grove,
  headwater,
  meadowHeight,
  railings,
  rimStones,
  sin,
  south,
  treads,
  wet,
} from "./world";

export type StorybookBuildingKind =
  | "sawmill_cabin"
  | "observatory_dome"
  | "cafe_cottage"
  | "foundry_smithy"
  | "island_pavilion"
  | "harbor_boathouse";

export type StorybookWonderKind =
  | "alpine_pine"
  | "bamboo_lantern"
  | "carpenter_bench"
  | "astrolabe_fountain"
  | "tea_book_cart"
  | "smithy_anvil"
  | "flower_pergola"
  | "harbor_telescope";

export type StorybookLandmarkKind = StorybookBuildingKind | StorybookWonderKind;

export interface StorybookLandmark {
  id: string;
  act: ActId;
  kind: StorybookLandmarkKind;
  x: number;
  z: number;
  scale: number;
  footprintW: number;
  footprintD: number;
  projectedH: number;
  hasChimneySmoke?: boolean;
  hasWarmWindow?: boolean;
}

export interface ButterflyAnchor {
  id: string;
  act: ActId;
  x: number;
  z: number;
  radius: number;
  color: number;
  speed: number;
  phase: number;
}

export interface VegetableGardenPatch {
  id: string;
  act: ActId;
  x: number;
  z: number;
  w: number;
  d: number;
  yaw: number;
  hasFarmer: boolean;
}

export interface AnglerSpot {
  id: string;
  act: ActId;
  bankX: number;
  bankZ: number;
  waterX: number;
  waterZ: number;
}

export type SeatFacing = "south" | "east" | "west";
export type SeatActivity = "tea" | "read" | "angler";
export type SeatFurnitureKind =
  | "cafe_deck_chair"
  | "patio_bench"
  | "timber_bench"
  | "pergola_bench"
  | "pier_stool";

export interface SeatAnchor {
  readonly id: string;
  readonly act: ActId;
  readonly kind: SeatFurnitureKind;
  readonly activity: SeatActivity;
  readonly facing: SeatFacing;
  readonly hipX: number;
  readonly hipY: number;
  readonly hipZ: number;
  readonly footY: number;
  readonly kneeForwardM: number;
  readonly yaw: number;
  readonly backrestZ?: number;
  /** True when viz2d should render a 3D timber reading bench beneath hipX/hipY/hipZ; false when 3D chair/stool already exists. */
  readonly needsBenchMesh: boolean;
  /** Linked VALLEY_ANGLER_SPOTS id for the 6 pier fishing stools. */
  readonly anglerSpotId?: string;
}

export interface FishSchool {
  id: string;
  act: ActId;
  x: number;
  z: number;
  rx: number;
  rz: number;
  count: number;
  palette: "koi" | "trout";
  speed: number;
  phase: number;
}

export interface WaterfowlFlock {
  id: string;
  act: ActId;
  x: number;
  z: number;
  rx: number;
  rz: number;
  count: number;
  speed: number;
  phase: number;
}

export interface MooredTourBoat {
  id: string;
  pierId: WaypointId;
  act: ActId;
  x: number;
  z: number;
  yaw: number;
  canopyColor: number;
  spriteOrientation: "horizontal" | "diagonal";
  flipX?: boolean;
}

// True human-scale HD-2D 3D architecture footprints (hero ~1.42m tall; cabins ~4.6-4.8m x 3.2-3.4m).
const DEFAULT_METRICS: Record<
  StorybookLandmarkKind,
  { scale: number; w: number; d: number; h: number; smoke?: boolean; window?: boolean }
> = {
  sawmill_cabin: { scale: 1.0, w: 4.8, d: 3.4, h: 3.9, smoke: true, window: true },
  observatory_dome: { scale: 1.0, w: 2.6, d: 2.2, h: 3.2 },
  cafe_cottage: { scale: 1.0, w: 4.8, d: 3.4, h: 3.9, smoke: true, window: true },
  foundry_smithy: { scale: 1.0, w: 4.6, d: 3.2, h: 3.8, smoke: true, window: true },
  island_pavilion: { scale: 1.0, w: 3.6, d: 2.9, h: 3.4, window: true },
  harbor_boathouse: { scale: 1.0, w: 4.6, d: 3.2, h: 3.8, window: true },
  alpine_pine: { scale: 1.0, w: 2.2, d: 1.8, h: 2.8 },
  bamboo_lantern: { scale: 1.0, w: 2.2, d: 1.8, h: 2.7, window: true },
  carpenter_bench: { scale: 1.0, w: 2.2, d: 1.8, h: 1.8 },
  astrolabe_fountain: { scale: 1.0, w: 2.2, d: 1.8, h: 2.2, window: true },
  tea_book_cart: { scale: 1.0, w: 2.0, d: 1.6, h: 1.9 },
  smithy_anvil: { scale: 1.0, w: 2.2, d: 1.8, h: 1.8, window: true },
  flower_pergola: { scale: 1.0, w: 2.2, d: 1.8, h: 2.3 },
  harbor_telescope: { scale: 1.0, w: 2.0, d: 1.8, h: 2.3 },
};

function landmark(
  id: string,
  act: ActId,
  kind: StorybookLandmarkKind,
  x: number,
  z: number,
  sizeOverride?: { w?: number; d?: number; h?: number; scale?: number },
): StorybookLandmark {
  const m = DEFAULT_METRICS[kind];
  const scale = sizeOverride?.scale ?? m.scale;
  return {
    id,
    act,
    kind,
    x,
    z,
    scale,
    footprintW: sizeOverride?.w ?? m.w,
    footprintD: sizeOverride?.d ?? m.d,
    projectedH: sizeOverride?.h ?? m.h,
    ...(m.smoke ? { hasChimneySmoke: true } : {}),
    ...(m.window ? { hasWarmWindow: true } : {}),
  };
}

/**
 * Curated 22 deduplicated open-meadow HD-2D 3D buildings & wonders across all 8 Acts (all 14 kinds).
 * Zero same-kind clutter within any single Act; preserves South Bay islands & all 9 pier zones 100%.
 */
export const STORYBOOK_LANDMARKS: readonly StorybookLandmark[] = [
  // Act 1 · 北林字坊 (2 — open #01 vista; bench >= 4.5m from #01 landing)
  landmark("sb-a1-pine", 1, "alpine_pine", -24.6, -31.2, { w: 1.8, d: 1.6 }),
  landmark("sb-a1-bench", 1, "carpenter_bench", -24.6, -27.2, { w: 2.0, d: 1.6 }),

  // Act 2 · 镜台观星 (3 — >= 4.8m clear of G2 (9.1,-29.7) with zero 53-deg occlusion)
  landmark("sb-a2-dome", 2, "observatory_dome", 9.1, -24.1, { w: 2.3, d: 1.9 }),
  landmark("sb-a2-fountain", 2, "astrolabe_fountain", 12.5, -24.1, { w: 1.8, d: 1.5 }),
  landmark("sb-a2-pine", 2, "alpine_pine", -6.6, -31.2, { w: 1.8, d: 1.6 }),

  // Act 3 · 翠竹水琴 (2 — compact bamboo terrace flanking G3)
  landmark("sb-a3-bamboo-1", 3, "bamboo_lantern", 24.4, -29.2, { w: 2.0, d: 1.6 }),
  landmark("sb-a3-pergola", 3, "flower_pergola", 33.0, -29.2, { w: 2.0, d: 1.6 }),

  // Act 4 · 上埠双钟 (4 — sunny east-bank sawmill & riverside wonders)
  landmark("sb-a4-cabin-1", 4, "sawmill_cabin", 45.4, -2.6, { w: 4.6, d: 3.2, h: 3.8 }),
  landmark("sb-a4-bench", 4, "carpenter_bench", 46.2, -11.6, { w: 2.0, d: 1.6 }),
  landmark("sb-a4-pine", 4, "alpine_pine", 45.2, 1.6, { w: 1.8, d: 1.6 }),
  landmark("sb-a4-pergola", 4, "flower_pergola", 45.2, 5.2, { w: 2.0, d: 1.6 }),

  // Act 5 · 西岸晶格六院 (4 — sacred central basin untouched)
  landmark("sb-a5-cafe-south", 5, "cafe_cottage", 9.5, 13.5, { w: 4.6, d: 3.2, h: 3.8 }),
  landmark("sb-a5-fountain", 5, "astrolabe_fountain", 1.0, -10.5),
  landmark("sb-a5-cart", 5, "tea_book_cart", 0.5, -15.0),
  landmark("sb-a5-pergola", 5, "flower_pergola", 15.0, 6.0, { w: 2.4, d: 2.0 }),

  // Act 6 · 铜坊锻台 (2 — southwest copper headland smithy + anvil)
  landmark("sb-a6-smithy", 6, "foundry_smithy", -44.8, 25.0, { w: 4.6, d: 3.2, h: 3.8 }),
  landmark("sb-a6-anvil-1", 6, "smithy_anvil", -44.6, 28.6, { w: 2.0, d: 1.6 }),

  // Act 7 · 环洲摆渡 (3 — south-center delta island pavilion, boathouse & tea cart)
  landmark("sb-a7-pav-1", 7, "island_pavilion", -5.8, 29.8, { w: 3.2, d: 2.6 }),
  landmark("sb-a7-boathouse", 7, "harbor_boathouse", -9.7, 24.8, { w: 3.6, d: 2.5, h: 3.8 }),
  landmark("sb-a7-cart", 7, "tea_book_cart", -10.2, 29.6),

  // Act 8 · 南湾灯塔 (2 — southeast harbor telescope & headland pine)
  landmark("sb-a8-scope", 8, "harbor_telescope", 36.6, 24.8, { w: 1.8, d: 1.6 }),
  landmark("sb-a8-pine", 8, "alpine_pine", 34.2, 24.2, { w: 1.6, d: 1.4 }),
];

/**
 * 8 sunny pastoral vegetable garden patches (1 visible right beside each Act 1..8 Enclave)
 * passing full-envelope clearance, pathDistance > 1.8m, >= 2.2m from all tree trunks, >= 1.25m incl. farmer from all fence runs.
 */
export const VALLEY_VEGETABLE_GARDENS: readonly VegetableGardenPatch[] = [
  { id: "vg-a1", act: 1, x: -35.4, z: -31.8, w: 2.8, d: 2.0, yaw: 0, hasFarmer: true },
  { id: "vg-a2", act: 2, x: -1.0, z: -20.2, w: 2.6, d: 1.8, yaw: 0, hasFarmer: true },
  { id: "vg-a3", act: 3, x: 23.8, z: -20.4, w: 2.6, d: 1.8, yaw: 0, hasFarmer: true },
  { id: "vg-a4", act: 4, x: 32.9, z: -13.6, w: 2.8, d: 2.0, yaw: 0, hasFarmer: true },
  { id: "vg-a5", act: 5, x: 0.7, z: 9.0, w: 2.8, d: 2.0, yaw: 0, hasFarmer: true },
  { id: "vg-a6", act: 6, x: -26.4, z: 31.8, w: 2.8, d: 2.0, yaw: 0, hasFarmer: true },
  { id: "vg-a7", act: 7, x: 1.0, z: 33.8, w: 2.8, d: 2.0, yaw: 0, hasFarmer: true },
  { id: "vg-a8", act: 8, x: 31.2, z: 21.1, w: 2.8, d: 2.0, yaw: 0, hasFarmer: true },
];

/**
 * 6 serene creekside, lakeside & harbor angler spots within |dx| <= 10.5m of their Act Enclave centers:
 * dry shore seat >= 0.55m inland, horizontal rod extension |waterX - bankX| >= 1.45m over bridge-free open water (>= 2.2m from all crossings).
 */
export const VALLEY_ANGLER_SPOTS: readonly AnglerSpot[] = [
  { id: "ang-a1", act: 1, bankX: -40.2, bankZ: -21.2, waterX: -42.8, waterZ: -21.2 },
  { id: "ang-a2", act: 2, bankX: -8.8, bankZ: -29.2, waterX: -11.0, waterZ: -29.2 },
  { id: "ang-a3", act: 3, bankX: 35.8, bankZ: -17.6, waterX: 38.5, waterZ: -17.6 },
  { id: "ang-a4", act: 4, bankX: 35.8, bankZ: -9.4, waterX: 38.2, waterZ: -8.6 },
  { id: "ang-a5", act: 5, bankX: 8.0, bankZ: 7.5, waterX: 10.2, waterZ: 8.7 },
  { id: "ang-a6", act: 6, bankX: -35.8, bankZ: 22.2, waterX: -38.4, waterZ: 22.2 },
];

function makeAnglerSeatAnchor(spot: AnglerSpot): SeatAnchor {
  const by = meadowHeight(spot.bankX, spot.bankZ);
  const wy = waterLine(spot.waterX, spot.waterZ);
  const pierDeckY = Math.max(by + 0.06, wy + 0.26);
  const yaw = Math.atan2(spot.waterX - spot.bankX, spot.waterZ - spot.bankZ);
  return {
    id: `seat-${spot.id}`,
    act: spot.act,
    kind: "pier_stool",
    activity: "angler",
    facing: spot.waterX >= spot.bankX ? "east" : "west",
    hipX: spot.bankX + 0.2 * Math.sin(yaw),
    hipY: pierDeckY + 0.28,
    hipZ: spot.bankZ + 0.2 * Math.cos(yaw),
    footY: pierDeckY,
    kneeForwardM: 0.18,
    yaw,
    needsBenchMesh: false,
    anglerSpotId: spot.id,
  };
}

/**
 * 10 Exact 3D Seat Anchors (`4` Cozy South-Facing Seated Tea/Reading Spots + `6` Waterside Pier Fishing Stools)
 * derived directly from real 3D furniture surfaces (`|hipY - seatTopY| < 1e-5m`, L-bent knee projection `+0.18m`).
 */
export const VALLEY_SEAT_ANCHORS: readonly SeatAnchor[] = [
  // ① Act 5 Orange Cat Cafe deck chair (terraces.ts:261 west chair `(-6.39 - 0.819, 7.53)`, deck `0.42`, h `0.404` + plank `0.043` = `0.867`)
  {
    id: "seat-a5-cafe-tea",
    act: 5,
    kind: "cafe_deck_chair",
    activity: "tea",
    facing: "south",
    hipX: -7.209,
    hipY: 0.867,
    hipZ: 7.53,
    footY: 0.42,
    kneeForwardM: 0.18,
    yaw: 0,
    backrestZ: 7.53 - 0.519 * 0.46,
    needsBenchMesh: false,
  },
  // ② Act 5 `sb-a5-cafe-south` sunny east-front patio reading bench (`(12.2, 13.8)`, seat height `0.38m` above meadow)
  {
    id: "seat-a5-patio-read",
    act: 5,
    kind: "patio_bench",
    activity: "read",
    facing: "south",
    hipX: 12.2,
    hipY: meadowHeight(12.2, 13.8) + 0.38,
    hipZ: 13.8,
    footY: meadowHeight(12.2, 13.8),
    kneeForwardM: 0.18,
    yaw: 0,
    backrestZ: 13.8 - 0.21,
    needsBenchMesh: true,
  },
  // ③ Act 1 north meadow timber reading bench beside `G1` scroll table (`(-27.8, -30.2)`, seat height `0.38m` above meadow)
  {
    id: "seat-a1-bench-read",
    act: 1,
    kind: "timber_bench",
    activity: "read",
    facing: "south",
    hipX: -27.8,
    hipY: meadowHeight(-27.8, -30.2) + 0.38,
    hipZ: -30.2,
    footY: meadowHeight(-27.8, -30.2),
    kneeForwardM: 0.18,
    yaw: 0,
    backrestZ: -30.2 - 0.21,
    needsBenchMesh: true,
  },
  // ④ Act 3 sunny courtyard timber tea bench in front of `sb-a3-pergola` (`(33.25, -27.0)`, unobstructed 53-deg sightline, `+0.38m` seat rise)
  {
    id: "seat-a3-pergola-tea",
    act: 3,
    kind: "timber_bench",
    activity: "tea",
    facing: "south",
    hipX: 33.25,
    hipY: meadowHeight(33.25, -27.0) + 0.38,
    hipZ: -27.0,
    footY: meadowHeight(33.25, -27.0),
    kneeForwardM: 0.18,
    yaw: 0,
    backrestZ: -27.0 - 0.21,
    needsBenchMesh: true,
  },
  // ⑤..⑩ 6 Waterside Pier Fishing Stools (`hipY = pierDeckY + 0.28`, local z `+0.20` toward water)
  ...VALLEY_ANGLER_SPOTS.map(makeAnglerSeatAnchor),
];

/**
 * 16 swimming koi & creek-trout fish schools (2 per Act Enclave) strictly within open sunlit wet() water reaches
 * >= 2.2m clear of all bridge decks (bank <= -0.36, >= 0.48m from rocks, 0 bridgeFootprint overlap).
 */
export const VALLEY_FISH_SCHOOLS: readonly FishSchool[] = [
  {
    id: "fish-a1-1",
    act: 1,
    x: -42.4,
    z: -29.3,
    rx: 0.65,
    rz: 0.55,
    count: 5,
    palette: "koi",
    speed: 0.52,
    phase: 0.2,
  },
  {
    id: "fish-a1-2",
    act: 1,
    x: -42.4,
    z: -21.4,
    rx: 0.65,
    rz: 0.55,
    count: 5,
    palette: "trout",
    speed: 0.48,
    phase: 1.4,
  },
  {
    id: "fish-a2-1",
    act: 2,
    x: -0.8,
    z: -26.8,
    rx: 0.65,
    rz: 0.55,
    count: 6,
    palette: "koi",
    speed: 0.44,
    phase: 2.1,
  },
  {
    id: "fish-a2-2",
    act: 2,
    x: -10.8,
    z: -29.3,
    rx: 0.55,
    rz: 0.48,
    count: 5,
    palette: "trout",
    speed: 0.52,
    phase: 0.8,
  },
  {
    id: "fish-a3-1",
    act: 3,
    x: 38.4,
    z: -20.8,
    rx: 0.65,
    rz: 0.55,
    count: 5,
    palette: "koi",
    speed: 0.46,
    phase: 3.2,
  },
  {
    id: "fish-a3-2",
    act: 3,
    x: 37.6,
    z: -29.5,
    rx: 0.65,
    rz: 0.55,
    count: 5,
    palette: "trout",
    speed: 0.56,
    phase: 4.1,
  },
  {
    id: "fish-a4-1",
    act: 4,
    x: 34.1,
    z: -5.2,
    rx: 0.62,
    rz: 0.52,
    count: 6,
    palette: "koi",
    speed: 0.48,
    phase: 1.7,
  },
  {
    id: "fish-a4-2",
    act: 4,
    x: 38.3,
    z: -4.5,
    rx: 0.65,
    rz: 0.55,
    count: 5,
    palette: "trout",
    speed: 0.54,
    phase: 5.0,
  },
  {
    id: "fish-a5-1",
    act: 5,
    x: -8.0,
    z: 1.4,
    rx: 0.95,
    rz: 0.65,
    count: 6,
    palette: "koi",
    speed: 0.48,
    phase: 0.5,
  },
  {
    id: "fish-a5-2",
    act: 5,
    x: 1.2,
    z: 1.7,
    rx: 0.6,
    rz: 0.48,
    count: 6,
    palette: "koi",
    speed: 0.44,
    phase: 2.6,
  },
  {
    id: "fish-a6-1",
    act: 6,
    x: -16.3,
    z: 31.4,
    rx: 0.65,
    rz: 0.55,
    count: 5,
    palette: "koi",
    speed: 0.52,
    phase: 1.1,
  },
  {
    id: "fish-a6-2",
    act: 6,
    x: -17.4,
    z: 23.2,
    rx: 0.55,
    rz: 0.48,
    count: 5,
    palette: "trout",
    speed: 0.5,
    phase: 3.7,
  },
  {
    id: "fish-a7-1",
    act: 7,
    x: 8.7,
    z: 23.3,
    rx: 0.65,
    rz: 0.55,
    count: 6,
    palette: "koi",
    speed: 0.47,
    phase: 2.9,
  },
  {
    id: "fish-a7-2",
    act: 7,
    x: 7.7,
    z: 31.6,
    rx: 0.65,
    rz: 0.55,
    count: 5,
    palette: "trout",
    speed: 0.51,
    phase: 0.6,
  },
  {
    id: "fish-a8-1",
    act: 8,
    x: 29.7,
    z: 31.0,
    rx: 0.62,
    rz: 0.52,
    count: 6,
    palette: "koi",
    speed: 0.45,
    phase: 4.5,
  },
  {
    id: "fish-a8-2",
    act: 8,
    x: 23.5,
    z: 34.5,
    rx: 0.75,
    rz: 0.6,
    count: 6,
    palette: "koi",
    speed: 0.44,
    phase: 0.9,
  },
];

/**
 * 8 mother-and-duckling families (1 per Act Enclave) paddling visibly right beside each Enclave's bridge or creek cove.
 */
export const VALLEY_WATERFOWL: readonly WaterfowlFlock[] = [
  { id: "duck-a1", act: 1, x: -42.8, z: -28.2, rx: 0.62, rz: 0.48, count: 3, speed: 0.26, phase: 0.4 },
  { id: "duck-a2", act: 2, x: -0.8, z: -29.6, rx: 0.65, rz: 0.5, count: 3, speed: 0.24, phase: 1.9 },
  { id: "duck-a3", act: 3, x: 38.4, z: -19.2, rx: 0.68, rz: 0.52, count: 3, speed: 0.26, phase: 3.1 },
  { id: "duck-a4", act: 4, x: 38.4, z: 1.0, rx: 0.68, rz: 0.52, count: 4, speed: 0.22, phase: 4.6 },
  { id: "duck-a5", act: 5, x: -4.8, z: 1.5, rx: 0.72, rz: 0.52, count: 3, speed: 0.25, phase: 2.3 },
  { id: "duck-a6", act: 6, x: -15.8, z: 28.8, rx: 0.65, rz: 0.5, count: 3, speed: 0.27, phase: 0.9 },
  { id: "duck-a7", act: 7, x: 8.6, z: 29.0, rx: 0.72, rz: 0.55, count: 4, speed: 0.23, phase: 5.2 },
  { id: "duck-a8", act: 8, x: 27.6, z: 31.2, rx: 0.62, rz: 0.48, count: 3, speed: 0.24, phase: 1.5 },
];

/**
 * 9 warm-lantern wooden canopy tour boats moored in sheltered deep-water coves cleanly outside every pier
 * (AABB gap >= 0.45m against all 9 piers, >= 1.8m clear of all non-incident ferry splines).
 */
export const MOORED_TOUR_BOATS: readonly MooredTourBoat[] = [
  {
    id: "boat-W1",
    pierId: "W1",
    act: 1,
    x: -45.0,
    z: -29.2,
    yaw: 0.0,
    canopyColor: 0xc84b38,
    spriteOrientation: "horizontal",
    flipX: true,
  },
  {
    id: "boat-W2",
    pierId: "W2",
    act: 2,
    x: 4.0,
    z: -35.8,
    yaw: 0.0,
    canopyColor: 0x2e7d8b,
    spriteOrientation: "horizontal",
  },
  {
    id: "boat-W3",
    pierId: "W3",
    act: 3,
    x: 41.0,
    z: -17.6,
    yaw: 0.0,
    canopyColor: 0x3b8c5e,
    spriteOrientation: "diagonal",
    flipX: true,
  },
  {
    id: "boat-W4",
    pierId: "W4",
    act: 4,
    x: 41.0,
    z: -8.4,
    yaw: 0.0,
    canopyColor: 0xc84b38,
    spriteOrientation: "horizontal",
  },
  {
    id: "boat-W5",
    pierId: "W5",
    act: 5,
    x: -7.2,
    z: 1.5,
    yaw: 0.0,
    canopyColor: 0xc84b38,
    spriteOrientation: "horizontal",
  },
  {
    id: "boat-W6",
    pierId: "W6",
    act: 6,
    x: -41.8,
    z: 34.4,
    yaw: 0.0,
    canopyColor: 0xb56b2e,
    spriteOrientation: "diagonal",
    flipX: true,
  },
  {
    id: "boat-W7",
    pierId: "W7",
    act: 7,
    x: -7.8,
    z: 36.4,
    yaw: 0.0,
    canopyColor: 0x2e7d8b,
    spriteOrientation: "horizontal",
  },
  {
    id: "boat-W8",
    pierId: "W8",
    act: 8,
    x: 17.2,
    z: 39.6,
    yaw: 0.0,
    canopyColor: 0xc84b38,
    spriteOrientation: "horizontal",
    flipX: true,
  },
  {
    id: "boat-W8b",
    pierId: "W8b",
    act: 8,
    x: 41.6,
    z: 39.6,
    yaw: 2.36,
    canopyColor: 0x3b6e9c,
    spriteOrientation: "horizontal",
  },
];

export const STORYBOOK_BUTTERFLIES: readonly ButterflyAnchor[] = [
  { id: "bf-1", act: 1, x: -34.8, z: -31.2, radius: 1.4, color: 0xffe478, speed: 1.15, phase: 0.2 },
  { id: "bf-2", act: 1, x: -31.6, z: -24.8, radius: 1.3, color: 0xffb8d0, speed: 1.24, phase: 1.8 },
  { id: "bf-3", act: 2, x: -1.0, z: -19.9, radius: 1.3, color: 0x8ef2ff, speed: 1.18, phase: 2.3 },
  { id: "bf-4", act: 2, x: 1.8, z: -25.2, radius: 1.3, color: 0xffe478, speed: 1.28, phase: 0.7 },
  { id: "bf-5", act: 3, x: 23.8, z: -20.1, radius: 1.3, color: 0xffb8d0, speed: 1.26, phase: 3.8 },
  { id: "bf-6", act: 3, x: 29.2, z: -23.2, radius: 1.4, color: 0x8ef2ff, speed: 1.14, phase: 1.2 },
  { id: "bf-7", act: 4, x: 32.6, z: -12.8, radius: 1.4, color: 0xffb8d0, speed: 1.18, phase: 1.1 },
  { id: "bf-8", act: 4, x: 29.4, z: -4.2, radius: 1.3, color: 0xffe478, speed: 1.22, phase: 4.1 },
  { id: "bf-9", act: 5, x: -6.2, z: 5.8, radius: 1.4, color: 0xffe478, speed: 1.15, phase: 0.4 },
  { id: "bf-10", act: 5, x: -1.4, z: 6.8, radius: 1.2, color: 0xffb8d0, speed: 1.32, phase: 1.7 },
  { id: "bf-11", act: 5, x: 7.4, z: -2.4, radius: 1.5, color: 0x8ef2ff, speed: 1.08, phase: 3.1 },
  { id: "bf-12", act: 5, x: -9.2, z: 16.6, radius: 1.3, color: 0xffc694, speed: 1.3, phase: 5.2 },
  { id: "bf-13", act: 6, x: -26.4, z: 31.4, radius: 1.4, color: 0xffe478, speed: 1.2, phase: 0.9 },
  { id: "bf-14", act: 6, x: -28.4, z: 26.2, radius: 1.3, color: 0xffc694, speed: 1.26, phase: 2.7 },
  { id: "bf-15", act: 6, x: -23.2, z: 26.2, radius: 1.2, color: 0x8ef2ff, speed: 1.16, phase: 4.4 },
  { id: "bf-16", act: 7, x: 1.0, z: 33.4, radius: 1.4, color: 0xffe478, speed: 1.22, phase: 1.5 },
  { id: "bf-17", act: 7, x: 0.4, z: 27.0, radius: 1.3, color: 0x8ef2ff, speed: 1.18, phase: 4.0 },
  { id: "bf-18", act: 7, x: 4.8, z: 26.8, radius: 1.2, color: 0xffb8d0, speed: 1.3, phase: 2.9 },
  { id: "bf-19", act: 8, x: 31.2, z: 21.4, radius: 1.3, color: 0xffe478, speed: 1.24, phase: 0.6 },
  { id: "bf-20", act: 8, x: 26.8, z: 26.8, radius: 1.4, color: 0x8ef2ff, speed: 1.16, phase: 3.5 },
];

export const STORYBOOK_COVE_LILIES: readonly (readonly [x: number, z: number, size: number])[] = [
  [-11.2, 1.42, 0.56],
  [-8.6, 1.88, 0.48],
  [-1.6, 1.32, 0.52],
  [9.8, 3.35, 0.54],
  [10.8, 6.2, 0.58],
  [15.4, 15.2, 0.62],
  [-17.2, 9.8, 0.55],
  [-19.8, 8.9, 0.49],
];

const DECK_BOXES: readonly Bounds[] = [
  [0, -2.53, 8.55, 6.07],
  [-9.2, 4.08, -1.88, 9.38],
  [-4.18, -2.65, -1.47, -1.04],
  [-16.1, -4.22, -13.88, -0.82],
];

const INNER_COURTS = [
  { n: 17, x: -17.8, z: -2.8, w: 4.0, d: 5.0 },
  { n: 18, x: 4.38, z: 1.42, w: 5.2, d: 4.8 },
  { n: 19, x: 6.58, z: 4.99, w: 2.2, d: 2.0 },
  { n: 20, x: -5.56, z: -2.12, w: 2.6, d: 2.4 },
  { n: 21, x: -18.23, z: 6.99, w: 3.0, d: 3.0 },
  { n: 22, x: 16.86, z: 12.4, w: 5.2, d: 2.8 },
] as const;

const ALL_ROCKS = [
  ...creekStones.map(([x, z, w, d], i) => ({ x, z, r: 0.5 * Math.hypot(w, d), id: `creek${i}` })),
  ...ledges.map(([x, z, w, d], i) => ({ x, z, r: 0.5 * Math.hypot(w, d), id: `ledge${i}` })),
  ...shelves.map(([z, side, w, d], i) => {
    const s = headwater.section(z);
    return { x: s.x + side * (s.r + w * 0.357), z, r: 0.5 * Math.hypot(w, d), id: `shelf${i}` };
  }),
  ...ridges.map(({ x, z, w, d }, i) => ({ x, z, r: 0.5 * Math.hypot(w, d), id: `ridge${i}` })),
  ...rimStones.map(({ x, z, w, d }, i) => ({ x, z, r: 0.5 * Math.hypot(w, d), id: `rim${i}` })),
];

const ALL_TRUNKS = [
  ...grove.trunks.map(({ x, z }) => ({ x, z, r: 0.42 })),
  ...groveTrees.map(([x, z]) => ({ x, z, r: 0.45 })),
  ...trees.map(({ x, z }) => ({ x, z, r: 0.42 })),
];

const ALL_NPCS = [
  ...posts.map((p) => ({ x: east(p.home), z: south(p.home), name: p.role })),
  ...attendants.map(([ch, role, , x, z]) => ({ x, z, name: `${role}#${ch}` })),
];

const ALL_COURTS = [
  ...plots.map((p) => ({ x: p.x, z: p.z, w: p.width, d: p.depth, n: p.n })),
  ...INNER_COURTS,
];

function boxGap(a: Bounds, b: Bounds): number {
  const dx = Math.max(0, a[0] - b[2], b[0] - a[2]);
  const dz = Math.max(0, a[1] - b[3], b[1] - a[3]);
  return Math.hypot(dx, dz);
}

function surfaceY(x: number, z: number): number {
  return inner(x, z) ? meadowHeight(x, z) : land(x, z);
}

export interface EnvelopeAuditTarget {
  id: string;
  x: number;
  z: number;
  w: number;
  d: number;
  projectedH: number;
  isPier?: boolean;
}

export interface EnvelopeAuditResult {
  id: string;
  violations: string[];
  slope: number;
  npcOccluded: boolean;
  plotOccluded: boolean;
}

/**
 * Full-rectangle 5x5 grid (corners, edges, midpoints & center) + margin clearance gate
 * checking water/bank >= 1.15m, all 3D rock/cliff radii + 0.55m, slope <= 0.38m,
 * stairs/bridges/railings/decks/plots >= 0.95m (piers >= 1.8m from bridges/stairs),
 * tree trunks, and 53-deg NPC/courtyard sightlines.
 */
export function auditEnvelopeClearance(target: EnvelopeAuditTarget): EnvelopeAuditResult {
  const violations: string[] = [];
  const hw = target.w / 2;
  const hd = target.d / 2;
  const rect: Bounds = [target.x - hw, target.z - hd, target.x + hw, target.z + hd];
  const halfSpan = 0.5 * Math.max(target.w, target.d);
  const margin = 0.75;

  // (a) Water & bank clearance over [x +- (W/2 + 0.75m), z +- (D/2 + 0.75m)]
  if (!target.isPier) {
    let waterHit = false;
    let bankHit = false;
    for (let ix = -2; ix <= 2; ix++) {
      for (let iz = -2; iz <= 2; iz++) {
        const px = target.x + (ix / 2) * (hw + margin);
        const pz = target.z + (iz / 2) * (hd + margin);
        if (wet(px, pz)) waterHit = true;
        if (!inner(px, pz) && bank(px, pz) < 1.15) bankHit = true;
      }
    }
    if (waterHit) violations.push("wet");
    if (bankHit) violations.push("bank<1.15");
  }

  // (b) All 3D rocks/cliffs + foundation slope <= 0.38m
  for (const rk of ALL_ROCKS) {
    const dist = Math.hypot(target.x - rk.x, target.z - rk.z);
    if (dist < rk.r + halfSpan + 0.55) {
      violations.push(`rock:${rk.id}`);
      break;
    }
  }
  const ys = [
    surfaceY(target.x - hw, target.z - hd),
    surfaceY(target.x + hw, target.z - hd),
    surfaceY(target.x - hw, target.z + hd),
    surfaceY(target.x + hw, target.z + hd),
    surfaceY(target.x, target.z),
  ];
  const slope = Number((Math.max(...ys) - Math.min(...ys)).toFixed(3));
  if (slope > 0.38) violations.push(`slope:${slope}`);

  // (c) Stairs, bridges, railings, decks, plots & fixtures
  const minClear = target.isPier ? 1.8 : 0.95;
  for (const t of treads) {
    if (
      boxGap(rect, [t.x - t.width / 2, t.z - t.depth / 2, t.x + t.width / 2, t.z + t.depth / 2]) < minClear
    ) {
      violations.push("tread");
      break;
    }
  }
  for (const b of crossings) {
    const bw = b.across ? b.span : b.width;
    const bd = b.across ? b.width : b.span;
    if (boxGap(rect, [b.x - bw / 2, b.z - bd / 2, b.x + bw / 2, b.z + bd / 2]) < minClear) {
      violations.push("bridge");
      break;
    }
  }

  let npcOccluded = false;
  let plotOccluded = false;
  if (!target.isPier) {
    for (const [rx, rz, end, alongZ] of railings) {
      if (boxGap(rect, [rx - 0.1, rz - 0.1, (alongZ ? rx : end) + 0.1, (alongZ ? end : rz) + 0.1]) < 0.95) {
        violations.push("railing");
        break;
      }
    }
    for (const db of DECK_BOXES) {
      if (boxGap(rect, db) < 0.95) {
        violations.push("deck");
        break;
      }
    }
    if (deck(target.x, target.z) > 0) violations.push("onDeck");
    for (const c of ALL_COURTS) {
      if (boxGap(rect, [c.x - c.w / 2, c.z - c.d / 2, c.x + c.w / 2, c.z + c.d / 2]) < 0.95) {
        violations.push(`plot#${c.n}`);
        break;
      }
    }
    for (const fb of fixtures) {
      if (boxGap(rect, fb) < 0.75) {
        violations.push("fixture");
        break;
      }
    }
    for (const tr of ALL_TRUNKS) {
      if (boxGap(rect, [tr.x - tr.r, tr.z - tr.r, tr.x + tr.r, tr.z + tr.r]) < 0.15) {
        violations.push("trunk");
        break;
      }
    }

    // (d) 53-deg orthographic NPC & plot sightline cone
    if (target.projectedH > 0) {
      const by = surfaceY(target.x, target.z);
      const bFootY = target.z * sin - by * cos;
      const bTopY = bFootY - target.projectedH;
      for (const npc of ALL_NPCS) {
        if (target.z > npc.z - 0.1 && Math.abs(target.x - npc.x) < hw + 0.52) {
          const nFootY = npc.z * sin - surfaceY(npc.x, npc.z) * cos;
          if (bTopY < nFootY + 0.1 && bFootY > nFootY - 1.5) {
            npcOccluded = true;
            violations.push(`npc:${npc.name}`);
            break;
          }
        }
      }
      for (const c of ALL_COURTS) {
        if (target.z > c.z - 0.1 && Math.abs(target.x - c.x) < c.w / 2 + hw + 0.15) {
          const cFootY = c.z * sin - surfaceY(c.x, c.z) * cos;
          if (bTopY < cFootY + 0.1 && bFootY > cFootY - 1.95) {
            plotOccluded = true;
            violations.push(`plotSight#${c.n}`);
            break;
          }
        }
      }
    }
  }

  return { id: target.id, violations, slope, npcOccluded, plotOccluded };
}

export function auditStorybookSightlines(): {
  npcOcclusions: number;
  plotOcclusions: number;
  wetOrBridgeViolations: number;
} {
  let npcOcclusions = 0;
  let plotOcclusions = 0;
  let wetOrBridgeViolations = 0;

  for (const lm of STORYBOOK_LANDMARKS) {
    const res = auditEnvelopeClearance({
      id: lm.id,
      x: lm.x,
      z: lm.z,
      w: lm.footprintW,
      d: lm.footprintD,
      projectedH: lm.projectedH,
    });
    if (res.npcOccluded) npcOcclusions++;
    if (res.plotOccluded) plotOcclusions++;
    const nonSight = res.violations.filter((v) => !v.startsWith("npc:") && !v.startsWith("plotSight#"));
    if (nonSight.length > 0) wetOrBridgeViolations++;
  }

  return { npcOcclusions, plotOcclusions, wetOrBridgeViolations };
}
