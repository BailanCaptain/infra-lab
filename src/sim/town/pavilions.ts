import type { ActId } from "./districts";
import { actOf } from "./equipment";
import { type Bounds, footprint } from "./fixtures";
import { plots } from "./park";
import { type Point, point } from "./world";

export type GuildPavilionId = "G1" | "G2" | "G3" | "G4" | "G5" | "G6" | "G7" | "G8";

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

export interface ArcadeSluiceNode {
  id: string;
  levelId: 1 | 2 | 3 | 4 | 5;
  act: ActId;
  chapter: number;
  x: number;
  z: number;
  landing: Point;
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
  from: readonly [x: number, z: number];
  to: readonly [x: number, z: number];
  hasLantern: boolean;
  hasPlanter: boolean;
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
    x,
    z,
    landingX,
    landingZ,
    landing: point(landingX, landingZ),
    width,
    depth,
    plazaRadius: 2.35,
    featuredChapter,
    bounds: footprint(x, z, width, depth),
  };
}

/**
 * 8 District Guild Pavilions replacing the 160+ scattered lawn lecterns and valves.
 * Each sits on a flat, collision-free open meadow passing full-envelope clearance checks.
 */
export const GUILD_PAVILIONS: readonly GuildPavilionNode[] = [
  makePavilion("G1", 1, -37.0, -23.5, -37.0, -21.2, 2),
  makePavilion("G2", 2, -18.0, -28.5, -18.0, -26.3, 5, 3.2, 2.6),
  makePavilion("G3", 3, 15.0, -34.5, 15.0, -32.1, 11),
  makePavilion("G4", 4, -28.0, -15.0, -28.0, -12.6, 15),
  makePavilion("G5", 5, 4.5, 10.0, 4.5, 7.6, 18),
  makePavilion("G6", 6, 45.5, -15.0, 45.5, -12.6, 28),
  makePavilion("G7", 7, 45.0, 17.0, 45.0, 14.9, 35),
  makePavilion("G8", 8, 6.5, 32.0, 6.5, 29.9, 37),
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

function makeArcadeSluice(
  id: string,
  levelId: 1 | 2 | 3 | 4 | 5,
  act: ActId,
  chapter: number,
  x: number,
  z: number,
  lx: number,
  lz: number,
): ArcadeSluiceNode {
  return {
    id,
    levelId,
    act,
    chapter,
    x,
    z,
    landing: point(lx, lz),
    bounds: footprint(x, z, 1.38, 0.92),
  };
}

/**
 * 5 diegetic arcade sluice lever consoles anchored beside the 5 real-time challenge stages.
 */
export const ARCADE_SLUICES: readonly ArcadeSluiceNode[] = [
  makeArcadeSluice("AS1", 2, 5, 20, 4.0, -5.0, 4.0, -3.55),
  makeArcadeSluice("AS2", 1, 5, 18, 13.0, -3.0, 13.0, -3.95),
  makeArcadeSluice("AS3", 3, 5, 21, 0.0, 9.5, -1.2, 9.5),
  makeArcadeSluice("AS4", 4, 7, 35, 28.0, 16.5, 28.0, 17.9),
  makeArcadeSluice("AS5", 5, 8, 38, 3.0, 31.0, 3.0, 29.6),
];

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
  // Outer 7 Biome Village Corridors
  {
    id: "vc-act1-cedar-walk",
    act: 1,
    style: "boardwalk",
    points: [
      [-39.8, -28.0],
      [-35.8, -28.5],
      [-33.8, -26.8],
      [-29.8, -26.8],
    ],
  },
  {
    id: "vc-act2-observatory-axis",
    act: 2,
    style: "flagstone",
    points: [
      [-14.2, -30.8],
      [-14.1, -27.4],
      [-11.7, -23.5],
      [-2.8, -22.6],
    ],
  },
  {
    id: "vc-act3-bamboo-terrace",
    act: 3,
    style: "flagstone",
    points: [
      [15.8, -22.0],
      [19.2, -21.2],
      [23.1, -21.3],
    ],
  },
  {
    id: "vc-act4-boathouse-boardwalk",
    act: 4,
    style: "boardwalk",
    points: [
      [-34.8, -14.8],
      [-35.2, -9.8],
      [-32.2, -3.2],
      [-32.4, 4.6],
    ],
  },
  {
    id: "vc-act6-foundry-street",
    act: 6,
    style: "copper_paver",
    points: [
      [26.6, -12.6],
      [31.2, -11.4],
      [39.8, -13.8],
      [43.8, -14.3],
    ],
  },
  {
    id: "vc-act7-strait-boardwalk",
    act: 7,
    style: "boardwalk",
    points: [
      [25.4, 5.8],
      [30.9, 5.8],
      [32.9, 11.6],
      [33.1, 17.6],
    ],
  },
  {
    id: "vc-act8-harbor-promenade",
    act: 8,
    style: "harbor_cobble",
    points: [
      [-12.3, 28.4],
      [-3.7, 29.4],
      [1.1, 30.1],
      [11.8, 29.6],
      [23.5, 30.4],
    ],
  },
];

/**
 * Low village fences, dry-stone garden walls, flower planters, and warm evening lanterns.
 */
export const VILLAGE_FENCE_RUNS: readonly VillageFenceRun[] = [
  {
    id: "vf-act5-guild-west",
    act: 5,
    style: "stone_wall",
    from: [7.1, 7.9],
    to: [7.1, 9.4],
    hasLantern: false,
    hasPlanter: true,
  },
  {
    id: "vf-act5-guild-north",
    act: 5,
    style: "cedar_rail",
    from: [4.8, 7.5],
    to: [7.0, 7.5],
    hasLantern: false,
    hasPlanter: true,
  },
  {
    id: "vf-act5-lock-garden",
    act: 5,
    style: "cedar_rail",
    from: [-13.4, -4.1],
    to: [-11.6, -4.1],
    hasLantern: true,
    hasPlanter: true,
  },
  {
    id: "vf-act5-loom-hedge",
    act: 5,
    style: "stone_wall",
    from: [9.8, 6.2],
    to: [11.6, 7.6],
    hasLantern: true,
    hasPlanter: true,
  },
  {
    id: "vf-act5-sluice-rail",
    act: 5,
    style: "cedar_rail",
    from: [11.6, 11.2],
    to: [13.5, 11.2],
    hasLantern: true,
    hasPlanter: false,
  },
  {
    id: "vf-act1-mill-rail",
    act: 1,
    style: "cedar_rail",
    from: [-36.4, -26.2],
    to: [-33.6, -26.2],
    hasLantern: true,
    hasPlanter: true,
  },
  {
    id: "vf-act2-mirror-wall",
    act: 2,
    style: "stone_wall",
    from: [-15.7, -29.4],
    to: [-12.7, -29.4],
    hasLantern: true,
    hasPlanter: true,
  },
  {
    id: "vf-act3-organ-rail",
    act: 3,
    style: "cedar_rail",
    from: [10.6, -23.8],
    to: [13.4, -23.8],
    hasLantern: true,
    hasPlanter: true,
  },
  {
    id: "vf-act4-bell-rail",
    act: 4,
    style: "cedar_rail",
    from: [-36.2, -16.6],
    to: [-33.4, -16.6],
    hasLantern: true,
    hasPlanter: true,
  },
  {
    id: "vf-act6-forge-curb",
    act: 6,
    style: "forge_curb",
    from: [42.3, -16.4],
    to: [45.3, -16.4],
    hasLantern: true,
    hasPlanter: false,
  },
  {
    id: "vf-act7-wharf-rail",
    act: 7,
    style: "harbor_bollard",
    from: [31.5, 12.8],
    to: [34.2, 12.8],
    hasLantern: true,
    hasPlanter: false,
  },
  {
    id: "vf-act8-quay-wall",
    act: 8,
    style: "harbor_bollard",
    from: [0.4, 27.9],
    to: [2.8, 27.9],
    hasLantern: true,
    hasPlanter: true,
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
