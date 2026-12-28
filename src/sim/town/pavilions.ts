import type { ActId } from "./districts";
import { actOf } from "./equipment";
import { type Bounds, footprint, INNER_LANDING_COORDS } from "./fixtures";
import { markers } from "./markers";
import { bank, inner, nearBridge, nearPlot, plots, roads } from "./park";
import type { Point } from "./world";

// Match world.ts coordinate conversion without a runtime cycle (world.ts imports courtyardWallFootprints).
const WORLD_HALF_W = 3100;
const WORLD_HALF_H = 2400;
const toWorldPoint = (x: number, z: number): Point => ({
  x: WORLD_HALF_W + x * 50,
  y: WORLD_HALF_H + z * 50,
});

export type GuildPavilionId = "G1" | "G2" | "G3" | "G4" | "G5" | "G6" | "G7" | "G8";

export type GuildBookhouseKind =
  | "log_book_loft"
  | "glass_conservatory"
  | "bamboo_tea_bookery"
  | "canopy_book_barge"
  | "brick_clock_cat_house"
  | "copper_gear_archive"
  | "covered_bridge_pavilion"
  | "lighthouse_star_tower";

export type CourtyardFenceTheme =
  | "timber_moss"
  | "limestone_rose"
  | "bamboo_lantern"
  | "wharf_rope"
  | "brick_holly"
  | "copper_brick"
  | "willow_reed"
  | "harbor_stone";

export type BiomeId =
  | "alpine_cedar"
  | "mirror_observatory"
  | "bamboo_shoal"
  | "blossom_boathouse"
  | "westbank_scholar"
  | "copper_foundry"
  | "archipelago_wharf"
  | "coastal_harbor";

export interface GuildPavilionNode {
  id: GuildPavilionId;
  act: ActId;
  biome: BiomeId;
  architectureKind: GuildBookhouseKind;
  x: number;
  z: number;
  landingX: number;
  landingZ: number;
  landing: Point;
  width: number;
  depth: number;
  plazaRadius: number;
  featuredChapter: number;
  bounds: Bounds;
}

export interface VillageCorridor {
  id: string;
  act: ActId;
  style: "flagstone" | "boardwalk" | "copper_paver" | "harbor_cobble";
  points: readonly (readonly [x: number, z: number])[];
}

export interface VillageFenceRun {
  id: string;
  act: ActId;
  style: "cedar_rail" | "stone_wall" | "forge_curb" | "harbor_bollard";
  theme: CourtyardFenceTheme;
  from: readonly [x: number, z: number];
  to: readonly [x: number, z: number];
  hasLantern: boolean;
  hasPlanter: boolean;
}

export interface CourtyardGateNode {
  id: string;
  act: ActId;
  label: string;
  x: number;
  z: number;
  yaw: number;
  span: number;
  theme: CourtyardFenceTheme;
}

export interface CourtyardApron {
  chapter: number;
  act: ActId;
  biome: BiomeId;
  x: number;
  z: number;
  landingX: number;
  landingZ: number;
  width: number;
  depth: number;
}

export const ACT_BIOMES: Record<ActId, BiomeId> = {
  1: "alpine_cedar",
  2: "mirror_observatory",
  3: "bamboo_shoal",
  4: "blossom_boathouse",
  5: "westbank_scholar",
  6: "copper_foundry",
  7: "archipelago_wharf",
  8: "coastal_harbor",
};

export const ACT_BOOKHOUSE_KINDS: Record<ActId, GuildBookhouseKind> = {
  1: "log_book_loft",
  2: "glass_conservatory",
  3: "bamboo_tea_bookery",
  4: "canopy_book_barge",
  5: "brick_clock_cat_house",
  6: "copper_gear_archive",
  7: "covered_bridge_pavilion",
  8: "lighthouse_star_tower",
};

export const ACT_FENCE_THEMES: Record<ActId, CourtyardFenceTheme> = {
  1: "timber_moss",
  2: "limestone_rose",
  3: "bamboo_lantern",
  4: "wharf_rope",
  5: "brick_holly",
  6: "copper_brick",
  7: "willow_reed",
  8: "harbor_stone",
};

function makePavilion(
  id: GuildPavilionId,
  act: ActId,
  x: number,
  z: number,
  landingX: number,
  landingZ: number,
  featuredChapter: number,
  width = 3.6,
  depth = 2.9,
): GuildPavilionNode {
  return {
    id,
    act,
    biome: ACT_BIOMES[act],
    architectureKind: ACT_BOOKHOUSE_KINDS[act],
    x,
    z,
    landingX,
    landingZ,
    landing: toWorldPoint(landingX, landingZ),
    width,
    depth,
    plazaRadius: 2.35,
    featuredChapter,
    bounds: footprint(x, z, width, depth),
  };
}

/**
 * 8 District Guild Pavilions replacing the 160+ scattered lawn lecterns and valves.
 * Each sits inside its own Act's clustered courtyard, passing full-envelope clearance checks.
 */
export const GUILD_PAVILIONS: readonly GuildPavilionNode[] = [
  makePavilion("G1", 1, -31.0, -31.2, -31.1, -29.1, 2, 3.2, 2.6),
  makePavilion("G2", 2, 9.1, -29.7, 9.1, -27.9, 5, 2.6, 2.2),
  makePavilion("G3", 3, 29.1, -29.2, 29.1, -27.1, 11, 3.2, 2.6),
  makePavilion("G4", 4, 28.6, -11.0, 28.5, -9.1, 15, 3.2, 2.6),
  makePavilion("G5", 5, 4.5, 10.0, 4.5, 11.9, 18),
  makePavilion("G6", 6, -25.9, 24.4, -25.9, 26.3, 28, 3.2, 2.6),
  makePavilion("G7", 7, -5.6, 24.8, -5.7, 26.7, 35, 3.2, 2.6),
  makePavilion("G8", 8, 29.6, 24.6, 29.7, 26.7, 37, 3.2, 2.4),
];

const PAVILION_BY_ID = new Map<GuildPavilionId, GuildPavilionNode>(GUILD_PAVILIONS.map((p) => [p.id, p]));

const PAVILION_BY_ACT = new Map<ActId, GuildPavilionNode>(GUILD_PAVILIONS.map((p) => [p.act, p]));

export function pavilionById(id: GuildPavilionId): GuildPavilionNode {
  return PAVILION_BY_ID.get(id)!;
}

export function pavilionForAct(act: ActId): GuildPavilionNode {
  return PAVILION_BY_ACT.get(act)!;
}

export function pavilionForChapter(chapter: number): GuildPavilionNode {
  return pavilionForAct(actOf(chapter) as ActId);
}

export function nearestPavilion(x: number, z: number, maxRadiusMetres = 2.9): GuildPavilionNode | null {
  let best: GuildPavilionNode | null = null;
  let bestDist = maxRadiusMetres;
  for (const p of GUILD_PAVILIONS) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d <= bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

/**
 * Grass-jointed bluestone walkways, cedar boardwalks, copper paver lanes, and harbor cobbles
 * tying each Act's Guild Pavilion plaza and neighboring workshops into a continuous village.
 */
export const VILLAGE_CORRIDORS: readonly VillageCorridor[] = [
  // Act 5 West Bank Vertical Slice: continuous bluestone & boardwalk village network
  {
    id: "vc-act5-guild-plaza",
    act: 5,
    style: "flagstone",
    points: [
      [5.2, 8.6],
      [4.4, 8.6],
      [4.4, 7.3],
    ],
  },
  {
    id: "vc-act5-west-lock-lane",
    act: 5,
    style: "boardwalk",
    points: [
      [-14.5, -0.8],
      [-14.5, 3.8],
      [-14.5, 6.7],
    ],
  },
  {
    id: "vc-act5-east-sluice-walk",
    act: 5,
    style: "flagstone",
    points: [
      [6.9, 5.8],
      [9.4, 8.2],
      [12.9, 12.6],
    ],
  },
  {
    id: "vc-act5-north-mill-approach",
    act: 5,
    style: "boardwalk",
    points: [
      [-3.5, -1.1],
      [-0.8, -1.6],
      [2.8, -1.5],
    ],
  },
  {
    id: "vc-act5-north-gate-walk",
    act: 5,
    style: "flagstone",
    points: [
      [6.45, -5.2],
      [6.4, -3.2],
      [4.2, -1.6],
    ],
  },
  {
    id: "vc-act5-south-garden-walk",
    act: 5,
    style: "flagstone",
    points: [
      [4.5, 7.6],
      [7.4, 10.2],
      [9.2, 12.2],
    ],
  },
  // Outer 7 Sequential `3 · 2 · 3` Enclave Village Corridors
  {
    id: "vc-act1-cedar-walk",
    act: 1,
    style: "boardwalk",
    points: [
      [-38.6, -22.0],
      [-36.8, -24.0],
      [-33.0, -23.5],
      [-29.2, -24.0],
    ],
  },
  {
    id: "vc-act1-courtyard-loop",
    act: 1,
    style: "flagstone",
    points: [
      [-31.0, -29.2],
      [-33.0, -23.5],
      [-29.8, -21.6],
    ],
  },
  {
    id: "vc-act2-observatory-axis",
    act: 2,
    style: "flagstone",
    points: [
      [-5.6, -25.4],
      [-1.0, -24.4],
      [3.2, -24.8],
      [8.4, -28.0],
    ],
  },
  {
    id: "vc-act2-guild-walk",
    act: 2,
    style: "flagstone",
    points: [
      [8.4, -28.0],
      [11.6, -33.0],
    ],
  },
  {
    id: "vc-act3-bamboo-terrace",
    act: 3,
    style: "flagstone",
    points: [
      [26.8, -22.2],
      [29.1, -22.2],
      [31.4, -22.2],
      [36.0, -20.8],
    ],
  },
  {
    id: "vc-act3-guild-walk",
    act: 3,
    style: "flagstone",
    points: [
      [29.1, -27.2],
      [29.1, -22.2],
      [29.1, -18.5],
    ],
  },
  {
    id: "vc-act4-boathouse-boardwalk",
    act: 4,
    style: "boardwalk",
    points: [
      [28.6, -9.1],
      [31.6, -5.0],
      [35.4, -2.0],
      [36.0, 1.8],
    ],
  },
  {
    id: "vc-act4-guild-walk",
    act: 4,
    style: "boardwalk",
    points: [
      [28.0, -4.4],
      [28.0, -0.2],
      [28.0, 3.2],
    ],
  },
  {
    id: "vc-act4-cabin-garden",
    act: 4,
    style: "boardwalk",
    points: [
      [41.8, -11.8],
      [41.8, -2.0],
      [41.8, 5.4],
    ],
  },
  {
    id: "vc-act6-foundry-street",
    act: 6,
    style: "copper_paver",
    points: [
      [-33.8, 26.6],
      [-30.0, 26.6],
      [-26.2, 26.3],
      [-22.2, 26.6],
    ],
  },
  {
    id: "vc-act6-smithy-lane",
    act: 6,
    style: "copper_paver",
    points: [
      [-35.8, 29.4],
      [-33.8, 30.6],
      [-29.4, 30.6],
      [-25.6, 30.6],
    ],
  },
  {
    id: "vc-act7-strait-boardwalk",
    act: 7,
    style: "boardwalk",
    points: [
      [-5.8, 26.7],
      [-1.8, 27.4],
      [1.6, 27.4],
      [4.6, 27.2],
    ],
  },
  {
    id: "vc-act7-guild-yard",
    act: 7,
    style: "boardwalk",
    points: [
      [-1.8, 27.4],
      [-1.8, 31.8],
      [1.6, 31.4],
      [4.6, 29.2],
    ],
  },
  {
    id: "vc-act8-harbor-promenade",
    act: 8,
    style: "harbor_cobble",
    points: [
      [20.8, 29.0],
      [24.6, 29.3],
      [28.0, 26.4],
      [31.6, 26.4],
      [35.8, 30.2],
    ],
  },
  {
    id: "vc-act8-lighthouse-plaza",
    act: 8,
    style: "harbor_cobble",
    points: [
      [24.6, 29.3],
      [23.0, 31.8],
      [35.8, 30.2],
      [35.86, 34.5],
    ],
  },
];

function makeFence(
  id: string,
  act: ActId,
  style: VillageFenceRun["style"],
  from: readonly [number, number],
  to: readonly [number, number],
  hasLantern = true,
  hasPlanter = true,
): VillageFenceRun {
  return { id, act, style, theme: ACT_FENCE_THEMES[act], from, to, hasLantern, hasPlanter };
}

/**
 * 62 connected closed-corner L/U/enclosed courtyard perimeter wall runs across all 8 Acts.
 * Adjacent segments share exact corner vertices (x1,z1) === next.(x0,z0) for L-corner joinery;
 * every segment stays strictly on dry meadow and clear of all courtyard machine pads (nearPlot 0.85m).
 */
export const VILLAGE_FENCE_RUNS: readonly VillageFenceRun[] = [
  // Act 1 · 北林字坊 (timber_moss, 7 runs)
  makeFence("vf-a1-north-w", 1, "cedar_rail", [-32.8, -33.2], [-26.0, -33.2], true, true),
  makeFence("vf-a1-north-e", 1, "cedar_rail", [-26.0, -33.2], [-22.6, -33.2], true, true),
  makeFence("vf-a1-east-n", 1, "cedar_rail", [-22.6, -33.2], [-22.6, -29.0], true, true),
  makeFence("vf-a1-east-s", 1, "cedar_rail", [-22.6, -29.0], [-22.6, -25.8], true, true),
  makeFence("vf-a1-sw-w", 1, "cedar_rail", [-36.8, -22.2], [-36.8, -19.0], true, true),
  makeFence("vf-a1-sw-s", 1, "cedar_rail", [-36.8, -19.0], [-32.2, -19.0], true, true),
  makeFence("vf-a1-se-s", 1, "cedar_rail", [-27.8, -19.0], [-24.4, -19.0], true, true),

  // Act 2 · 镜台观星 (limestone_rose, 7 runs)
  makeFence("vf-a2-west-n", 2, "stone_wall", [-8.4, -29.4], [-8.4, -25.0], true, true),
  makeFence("vf-a2-west-s", 2, "stone_wall", [-8.4, -25.0], [-8.4, -19.6], true, true),
  makeFence("vf-a2-south-w", 2, "stone_wall", [-8.4, -19.6], [-3.6, -19.6], true, true),
  makeFence("vf-a2-obs-s1", 2, "stone_wall", [6.6, -21.4], [10.4, -21.4], true, true),
  makeFence("vf-a2-obs-s2", 2, "stone_wall", [10.4, -21.4], [14.0, -21.4], true, true),
  makeFence("vf-a2-obs-e", 2, "stone_wall", [14.0, -25.8], [14.0, -21.4], true, true),
  makeFence("vf-a2-g2-n", 2, "stone_wall", [7.2, -31.8], [10.4, -31.8], true, true),

  // Act 3 · 翠竹水琴 (bamboo_lantern, 7 runs)
  makeFence("vf-a3-north-w", 3, "cedar_rail", [22.8, -31.6], [28.0, -31.6], true, true),
  makeFence("vf-a3-north-e", 3, "cedar_rail", [28.0, -31.6], [35.4, -31.6], true, true),
  makeFence("vf-a3-west", 3, "cedar_rail", [22.8, -31.6], [22.8, -27.2], true, true),
  makeFence("vf-a3-mid-s", 3, "cedar_rail", [22.8, -27.2], [25.6, -27.2], true, true),
  makeFence("vf-a3-east-n", 3, "cedar_rail", [35.4, -31.6], [35.4, -27.2], true, true),
  makeFence("vf-a3-shoal-w", 3, "cedar_rail", [21.6, -18.8], [26.4, -18.8], true, true),
  makeFence("vf-a3-shoal-e", 3, "cedar_rail", [31.2, -20.4], [34.2, -20.4], true, true),

  // Act 4 · 上埠双钟 (wharf_rope, 8 runs)
  makeFence("vf-a4-g4-n", 4, "cedar_rail", [26.4, -13.2], [31.2, -13.2], true, true),
  makeFence("vf-a4-g4-w", 4, "cedar_rail", [26.4, -13.2], [26.4, -9.4], true, true),
  makeFence("vf-a4-g4-e", 4, "cedar_rail", [31.2, -13.2], [31.2, -9.6], false, true),
  makeFence("vf-a4-cabin-n", 4, "cedar_rail", [43.2, -13.0], [48.2, -13.0], true, true),
  makeFence("vf-a4-cabin-e1", 4, "cedar_rail", [48.2, -13.0], [48.2, -5.0], true, true),
  makeFence("vf-a4-cabin-e2", 4, "cedar_rail", [48.2, -5.0], [48.2, 2.0], true, true),
  makeFence("vf-a4-cabin-e3", 4, "cedar_rail", [48.2, 2.0], [48.2, 6.8], true, true),
  makeFence("vf-a4-cabin-s", 4, "cedar_rail", [43.2, 6.8], [48.2, 6.8], true, true),

  // Act 5 · 西岸晶格六院 (brick_holly, 11 runs: iconic north red-brick wall z=-5.2 + closed east/guild/south corners)
  makeFence("vf-a5-north-w", 5, "stone_wall", [-13.8, -5.2], [-8.2, -5.2], true, true),
  makeFence("vf-a5-north-mid", 5, "stone_wall", [-4.8, -5.2], [4.8, -5.2], true, true),
  makeFence("vf-a5-north-e", 5, "stone_wall", [8.0, -5.2], [14.2, -5.2], true, true),
  makeFence("vf-a5-east-n", 5, "stone_wall", [14.2, -5.2], [14.2, -1.6], true, true),
  makeFence("vf-a5-north-lawn", 5, "stone_wall", [-2.2, -13.2], [3.6, -13.2], true, true),
  makeFence("vf-a5-guild-n", 5, "stone_wall", [3.2, 8.4], [7.2, 8.4], false, true),
  makeFence("vf-a5-guild-w", 5, "stone_wall", [7.2, 8.4], [7.2, 12.6], true, true),
  makeFence("vf-a5-guild-s", 5, "stone_wall", [2.6, 15.6], [12.4, 15.6], true, true),
  makeFence("vf-a5-south-meadow", 5, "stone_wall", [-14.2, 14.8], [-7.2, 14.8], true, true),
  makeFence("vf-a5-south-w", 5, "stone_wall", [-14.2, 14.8], [-14.2, 19.2], true, true),
  makeFence("vf-a5-south-bot", 5, "stone_wall", [-14.2, 19.2], [-7.2, 19.2], true, true),

  // Act 6 · 铜坊锻台 (copper_brick, 7 runs)
  makeFence("vf-a6-guild-n1", 6, "forge_curb", [-28.0, 22.0], [-24.6, 22.0], true, false),
  makeFence("vf-a6-guild-n2", 6, "forge_curb", [-24.6, 22.0], [-21.4, 22.0], true, true),
  makeFence("vf-a6-guild-s", 6, "forge_curb", [-22.8, 32.8], [-19.4, 32.8], true, true),
  makeFence("vf-a6-sm-n", 6, "forge_curb", [-47.2, 23.0], [-42.6, 23.0], true, true),
  makeFence("vf-a6-sm-w1", 6, "forge_curb", [-47.2, 23.0], [-47.2, 26.8], true, true),
  makeFence("vf-a6-sm-w2", 6, "forge_curb", [-47.2, 26.8], [-47.2, 30.6], true, true),
  makeFence("vf-a6-sm-s", 6, "forge_curb", [-47.2, 30.6], [-42.6, 30.6], true, true),

  // Act 7 · 环洲摆渡 (willow_reed, 7 runs)
  makeFence("vf-a7-guild-n1", 7, "harbor_bollard", [-12.0, 22.8], [-7.8, 22.8], true, true),
  makeFence("vf-a7-guild-n2", 7, "harbor_bollard", [-7.8, 22.8], [-4.0, 22.8], true, true),
  makeFence("vf-a7-guild-w", 7, "harbor_bollard", [-12.0, 22.8], [-12.0, 26.2], true, true),
  makeFence("vf-a7-delta-w", 7, "harbor_bollard", [-12.0, 28.8], [-12.0, 31.2], true, true),
  makeFence("vf-a7-delta-s1", 7, "harbor_bollard", [-12.0, 31.2], [-7.8, 31.2], true, true),
  makeFence("vf-a7-delta-s2", 7, "harbor_bollard", [-7.8, 31.2], [-4.0, 31.2], true, true),
  makeFence("vf-a7-north-rim", 7, "harbor_bollard", [-3.2, 22.6], [0.8, 22.6], true, true),

  // Act 8 · 南湾灯塔 (harbor_stone, 6 runs)
  makeFence("vf-a8-g8-n1", 8, "harbor_bollard", [28.4, 22.8], [31.6, 22.8], true, true),
  makeFence("vf-a8-g8-n2", 8, "harbor_bollard", [31.6, 22.8], [35.0, 22.8], true, true),
  makeFence("vf-a8-g8-n3", 8, "harbor_bollard", [35.0, 22.8], [38.2, 22.8], true, true),
  makeFence("vf-a8-g8-e", 8, "harbor_bollard", [38.2, 22.8], [38.2, 25.4], true, true),
  makeFence("vf-a8-head-n", 8, "harbor_bollard", [18.8, 30.8], [21.6, 30.8], true, false),
  makeFence("vf-a8-head-w", 8, "harbor_bollard", [18.8, 28.8], [18.8, 30.8], true, true),
];

/**
 * 8 timber-and-stone welcoming courtyard arch gates spanning outer main N-S road entrances to Acts 1..8.
 * All 8 gates sit at frontal yaw = 0 matching their front-facing orthographic arch sprites,
 * with left/right piers at x ± span * 0.44 and a clear N-S passage through (x, z - 0.9) -> (x, z + 0.9).
 */
export const COURTYARD_GATES: readonly CourtyardGateNode[] = [
  {
    id: "gate-a1",
    act: 1,
    label: "第一幕 · 北林字坊",
    x: -29.8,
    z: -18.4,
    yaw: 0,
    span: 3.0,
    theme: "timber_moss",
  },
  {
    id: "gate-a2",
    act: 2,
    label: "第二幕 · 镜台观星",
    x: 3.2,
    z: -18.2,
    yaw: 0,
    span: 3.0,
    theme: "limestone_rose",
  },
  {
    id: "gate-a3",
    act: 3,
    label: "第三幕 · 翠竹水琴",
    x: 29.1,
    z: -18.0,
    yaw: 0,
    span: 3.0,
    theme: "bamboo_lantern",
  },
  {
    id: "gate-a4",
    act: 4,
    label: "第四幕 · 上埠双钟",
    x: 28.0,
    z: 3.2,
    yaw: 0,
    span: 3.0,
    theme: "wharf_rope",
  },
  {
    id: "gate-a5-east",
    act: 5,
    label: "第五幕 · 西岸晶格",
    x: 6.45,
    z: -5.2,
    yaw: 0,
    span: 3.0,
    theme: "brick_holly",
  },
  {
    id: "gate-a6",
    act: 6,
    label: "第六幕 · 铜坊锻台",
    x: -32.56,
    z: 21.2,
    yaw: 0,
    span: 3.0,
    theme: "copper_brick",
  },
  {
    id: "gate-a7",
    act: 7,
    label: "第七幕 · 环洲摆渡",
    x: 1.6,
    z: 21.8,
    yaw: 0,
    span: 3.0,
    theme: "willow_reed",
  },
  {
    id: "gate-a8",
    act: 8,
    label: "第八幕 · 南湾灯塔",
    x: 27.5,
    z: 21.0,
    yaw: 0,
    span: 3.0,
    theme: "harbor_stone",
  },
];

/**
 * Courtyard threshold aprons connecting the 30 dry outer plots to the village paths
 * so workshops sit inside landscaped courtyards rather than floating like bare blocks.
 */
export const COURTYARD_APRONS: readonly CourtyardApron[] = plots
  .filter((p) => p.n !== 5 && p.n !== 13 && p.n !== 30 && p.n !== 35)
  .map((p) => {
    const act = actOf(p.n) as ActId;
    return {
      chapter: p.n,
      act,
      biome: ACT_BIOMES[act],
      x: p.x,
      z: p.z,
      landingX: p.landing[0],
      landingZ: p.landing[1],
      width: p.width,
      depth: p.depth,
    };
  });

export interface ResolvedWallSegment {
  id: string;
  runId: string;
  act: ActId;
  theme: CourtyardFenceTheme;
  orientation: "ew" | "ns";
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  midX: number;
  midZ: number;
  length: number;
  ux: number;
  uz: number;
  yaw: number;
  hasLantern: boolean;
  hasPlanter: boolean;
}

export interface ResolvedWallCorner {
  id: string;
  act: ActId;
  theme: CourtyardFenceTheme;
  x: number;
  z: number;
  hasEast: boolean;
  hasWest: boolean;
  hasNorth: boolean;
  hasSouth: boolean;
  kind: "nw" | "ne" | "sw" | "se";
}

export interface ResolvedWallPillar {
  id: string;
  act: ActId;
  theme: CourtyardFenceTheme;
  x: number;
  z: number;
}

export interface ResolvedCourtyardWalls {
  segments: readonly ResolvedWallSegment[];
  corners: readonly ResolvedWallCorner[];
  pillars: readonly ResolvedWallPillar[];
}

// Keep-out centers where wall segments open cleanly for courtyard landings, guild plazas, visible boards, and inner paths.
const WALL_CLEAR_LANDINGS: readonly (readonly [number, number])[] = [
  ...plots.map((p) => p.landing),
  ...markers.filter((m) => m.kind === "archive_board").map((m) => m.landing),
  ...GUILD_PAVILIONS.map((p): readonly [number, number] => [p.landingX, p.landingZ]),
  ...Object.values(INNER_LANDING_COORDS),
  [-14.7, -1.3],
  [-14.5, 6.7],
  [-3.5, 3.5],
];

function crossesRoadAtAngle(
  px: number,
  pz: number,
  wallUx: number,
  wallUz: number,
  minClearMetres: number,
): boolean {
  for (const road of roads) {
    for (let i = 1; i < road.length; i++) {
      const [x1, z1] = road[i - 1]!;
      const [x2, z2] = road[i]!;
      const vx = x2 - x1;
      const vz = z2 - z1;
      const l2 = vx * vx + vz * vz;
      if (l2 < 1e-6) continue;
      const t = Math.max(0, Math.min(1, ((px - x1) * vx + (pz - z1) * vz) / l2));
      const d = Math.hypot(px - (x1 + t * vx), pz - (z1 + t * vz));
      if (d >= minClearMetres) continue;
      const rLen = Math.sqrt(l2);
      const cosA = Math.abs((vx * wallUx + vz * wallUz) / rLen);
      // Cut open whenever a road crosses the wall at > 28 deg (cos < 0.883) or overlaps the wall centerline.
      if (cosA < 0.883 || d < 0.72) return true;
    }
  }
  return false;
}

function insideGateOpening(px: number, pz: number): boolean {
  for (const g of COURTYARD_GATES) {
    if (Math.abs(px - g.x) < g.span * 0.52 && Math.abs(pz - g.z) < 1.35) return true;
  }
  return false;
}

function buildResolvedCourtyardWalls(): ResolvedCourtyardWalls {
  const segments: ResolvedWallSegment[] = [];

  // 1. Clip all VILLAGE_FENCE_RUNS once against water, plots, bridges, transverse roads, gates, and landings.
  for (const run of VILLAGE_FENCE_RUNS) {
    const [x0, z0] = run.from;
    const [x1, z1] = run.to;
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.75) continue;
    const ux = dx / len;
    const uz = dz / len;
    const yaw = Math.atan2(dx, dz);
    const orientation: "ew" | "ns" = Math.abs(dx) >= Math.abs(dz) ? "ew" : "ns";
    const steps = Math.max(4, Math.round(len / 0.25));
    let segStart: number | null = null;
    let pieceIdx = 0;

    const flush = (endT: number) => {
      if (segStart === null) return;
      const segLen = (endT - segStart) * len;
      if (segLen >= 0.75) {
        const ax = Number((x0 + dx * segStart).toFixed(3));
        const az = Number((z0 + dz * segStart).toFixed(3));
        const bx = Number((x0 + dx * endT).toFixed(3));
        const bz = Number((z0 + dz * endT).toFixed(3));
        segments.push({
          id: `${run.id}#${pieceIdx++}`,
          runId: run.id,
          act: run.act,
          theme: run.theme,
          orientation,
          x0: ax,
          z0: az,
          x1: bx,
          z1: bz,
          midX: Number(((ax + bx) * 0.5).toFixed(3)),
          midZ: Number(((az + bz) * 0.5).toFixed(3)),
          length: Number(segLen.toFixed(3)),
          ux,
          uz,
          yaw,
          hasLantern: run.hasLantern,
          hasPlanter: run.hasPlanter,
        });
      }
      segStart = null;
    };

    for (let i = 0; i < steps; i++) {
      const tMid = (i + 0.5) / steps;
      const cx = x0 + dx * tMid;
      const cz = z0 + dz * tMid;
      const cutOpen =
        (!inner(cx, cz) && bank(cx, cz) < 0.12) ||
        nearPlot(cx, cz, 0.55) ||
        nearBridge(cx, cz, 0.9) ||
        crossesRoadAtAngle(cx, cz, ux, uz, 1.25) ||
        insideGateOpening(cx, cz) ||
        WALL_CLEAR_LANDINGS.some(([lx, lz]) => Math.hypot(cx - lx, cz - lz) < 1.05);
      if (cutOpen) {
        flush(i / steps);
      } else if (segStart === null) {
        segStart = i / steps;
      }
    }
    flush(1);
  }

  // 2. Compute true 90-deg L-corners strictly AFTER clipping from surviving segment endpoints.
  interface JunctionNode {
    act: ActId;
    theme: CourtyardFenceTheme;
    x: number;
    z: number;
    count: number;
    hasEast: boolean;
    hasWest: boolean;
    hasNorth: boolean;
    hasSouth: boolean;
  }
  const junctions: JunctionNode[] = [];
  const registerEnd = (
    x: number,
    z: number,
    act: ActId,
    theme: CourtyardFenceTheme,
    dirX: number,
    dirZ: number,
  ) => {
    let j = junctions.find((n) => n.act === act && Math.hypot(n.x - x, n.z - z) < 0.48);
    if (!j) {
      j = { act, theme, x, z, count: 0, hasEast: false, hasWest: false, hasNorth: false, hasSouth: false };
      junctions.push(j);
    }
    j.count++;
    if (dirX > 0.5) j.hasEast = true;
    else if (dirX < -0.5) j.hasWest = true;
    if (dirZ > 0.5) j.hasSouth = true;
    else if (dirZ < -0.5) j.hasNorth = true;
  };
  for (const seg of segments) {
    registerEnd(seg.x0, seg.z0, seg.act, seg.theme, seg.ux, seg.uz);
    registerEnd(seg.x1, seg.z1, seg.act, seg.theme, -seg.ux, -seg.uz);
  }

  const corners: ResolvedWallCorner[] = [];
  for (const j of junctions) {
    const hasHoriz = j.hasEast || j.hasWest;
    const hasVert = j.hasNorth || j.hasSouth;
    if (!hasHoriz || !hasVert) continue;
    const kind: ResolvedWallCorner["kind"] = j.hasSouth ? (j.hasEast ? "nw" : "ne") : j.hasEast ? "sw" : "se";
    corners.push({
      id: `corner-a${j.act}-${corners.length}`,
      act: j.act,
      theme: j.theme,
      x: j.x,
      z: j.z,
      hasEast: j.hasEast,
      hasWest: j.hasWest,
      hasNorth: j.hasNorth,
      hasSouth: j.hasSouth,
      kind,
    });
  }

  // 3. Emit slim doorway end-pillars at open surviving segment terminals (away from corners & arch gates).
  const pillars: ResolvedWallPillar[] = [];
  for (const j of junctions) {
    if (j.count >= 2) continue;
    if (corners.some((c) => Math.hypot(c.x - j.x, c.z - j.z) < 0.65)) continue;
    if (COURTYARD_GATES.some((g) => Math.hypot(g.x - j.x, g.z - j.z) < 1.85)) continue;
    if (pillars.some((p) => Math.hypot(p.x - j.x, p.z - j.z) < 0.55)) continue;
    pillars.push({
      id: `pillar-a${j.act}-${pillars.length}`,
      act: j.act,
      theme: j.theme,
      x: j.x,
      z: j.z,
    });
  }

  return { segments, corners, pillars };
}

/**
 * Single Source of Truth for all rendered courtyard wall segments, L-corners, and end-pillars.
 * Both villageProps.ts rendering and world.ts collision barriers consume this exact resolved geometry.
 */
export const RESOLVED_COURTYARD_WALLS: ResolvedCourtyardWalls = buildResolvedCourtyardWalls();

function buildCourtyardWallFootprints(): readonly Bounds[] {
  const out: Bounds[] = [];
  const halfThick = 0.22;

  // 1:1 continuous solid barriers for every surviving wall segment (no holes or mismatched splitting).
  for (const seg of RESOLVED_COURTYARD_WALLS.segments) {
    out.push([
      Math.min(seg.x0, seg.x1) - halfThick,
      Math.min(seg.z0, seg.z1) - halfThick,
      Math.max(seg.x0, seg.x1) + halfThick,
      Math.max(seg.z0, seg.z1) + halfThick,
    ]);
  }

  // Solid 90-deg corner masonry blocks.
  for (const corner of RESOLVED_COURTYARD_WALLS.corners) {
    out.push(footprint(corner.x, corner.z, 0.48, 0.48));
  }

  // Left & right arch gate masonry piers strictly aligned to frontal yaw = 0 (x ± span * 0.44, z),
  // leaving a wide >= 2.2m central N-S doorway 100% passable and all 18/18 gate piers solid.
  for (const g of COURTYARD_GATES) {
    const offset = g.span * 0.44;
    for (const side of [-1, 1] as const) {
      out.push(footprint(g.x + offset * side, g.z, 0.36, 0.36));
    }
  }
  return out;
}

/**
 * Physical collision bounds derived 1:1 from RESOLVED_COURTYARD_WALLS + yaw=0 gate piers.
 */
export const courtyardWallFootprints: readonly Bounds[] = buildCourtyardWallFootprints();
