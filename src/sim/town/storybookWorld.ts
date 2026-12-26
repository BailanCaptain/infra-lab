import { posts } from "./community";
import type { ActId } from "./districts";
import { type Bounds, creekStones, fixtures, groveTrees, ledges, shelves } from "./fixtures";
import { attendants, bank, inner, land, plots, ridges, trees } from "./park";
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
 * Curated 25 open-meadow HD-2D 3D buildings & wonders across all 8 Acts (all 14 kinds).
 * Strictly verified via full-rectangle 9+edge clearance against water/banks, rocks/ledges/ridges,
 * terrain slope <= 0.38m, stairs/bridges/railings/decks/plots, tree trunks, and 53-deg sightlines.
 */
export const STORYBOOK_LANDMARKS: readonly StorybookLandmark[] = [
  // Act 1 · 北林活字源流坊 (2)
  landmark("sb-a1-pine", 1, "alpine_pine", -29.0, -24.5),
  landmark("sb-a1-bench", 1, "carpenter_bench", -40.5, -26.0),

  // Act 2 · 镜湖星盘分水岭 (3 — observatory dome laterally clear of G2 by 19.5m)
  landmark("sb-a2-dome", 2, "observatory_dome", 1.5, -28.0),
  landmark("sb-a2-fountain", 2, "astrolabe_fountain", 1.5, -22.0),
  landmark("sb-a2-pine", 2, "alpine_pine", -2.0, -29.0),

  // Act 3 · 浅滩词表水琴湾 (3)
  landmark("sb-a3-bamboo-1", 3, "bamboo_lantern", 20.5, -35.0),
  landmark("sb-a3-bamboo-2", 3, "bamboo_lantern", 23.5, -32.0),
  landmark("sb-a3-pergola", 3, "flower_pergola", 20.0, -31.5),

  // Act 4 · 上埠双钟流式渡 (4 — single spacious sawmill cabin + widely spaced airy wonders)
  landmark("sb-a4-cabin-1", 4, "sawmill_cabin", -27.0, 13.5, { w: 4.6, d: 3.2, h: 3.8 }),
  landmark("sb-a4-bench", 4, "carpenter_bench", -26.0, -7.0),
  landmark("sb-a4-pine", 4, "alpine_pine", -28.0, 6.0),
  landmark("sb-a4-pergola", 4, "flower_pergola", -34.5, -15.0),

  // Act 5 · 西岸晶格六院 (5 — wide flat meadows clear of all 4 inner passages & #17/#20 stairs)
  landmark("sb-a5-cafe-south", 5, "cafe_cottage", 9.5, 13.5, { w: 4.6, d: 3.2, h: 3.8 }),
  landmark("sb-a5-cafe-east", 5, "cafe_cottage", 19.5, 0.5, { w: 4.6, d: 3.2, h: 3.8 }),
  landmark("sb-a5-fountain", 5, "astrolabe_fountain", 1.0, -10.5),
  landmark("sb-a5-cart", 5, "tea_book_cart", 0.5, -15.0),
  landmark("sb-a5-pergola", 5, "flower_pergola", 15.0, 6.0, { w: 2.4, d: 2.0 }),

  // Act 6 · 东坡达芬奇铜坊 (3)
  landmark("sb-a6-smithy", 6, "foundry_smithy", 46.0, -4.5),
  landmark("sb-a6-anvil-1", 6, "smithy_anvil", 44.5, -7.5),
  landmark("sb-a6-anvil-2", 6, "smithy_anvil", 27.5, -2.0),

  // Act 7 · 环洲多卡摆渡埠 (3 — includes coastal headland boathouse overlooking South Bay)
  landmark("sb-a7-pav-1", 7, "island_pavilion", 46.0, 8.5),
  landmark("sb-a7-boathouse", 7, "harbor_boathouse", 42.5, 28.5),
  landmark("sb-a7-cart", 7, "tea_book_cart", 30.5, 16.0),

  // Act 8 · 南湾潮汐首错灯塔 (2)
  landmark("sb-a8-scope", 8, "harbor_telescope", -8.0, 26.5),
  landmark("sb-a8-pine", 8, "alpine_pine", 27.5, 21.0, { w: 2.0, d: 1.8 }),
];

export const STORYBOOK_BUTTERFLIES: readonly ButterflyAnchor[] = [
  { id: "bf-1", act: 5, x: -9.8, z: 3.4, radius: 1.4, color: 0xffe478, speed: 1.15, phase: 0.2 },
  { id: "bf-2", act: 5, x: -1.4, z: 6.8, radius: 1.2, color: 0xffb8d0, speed: 1.32, phase: 1.7 },
  { id: "bf-3", act: 5, x: 7.4, z: -2.4, radius: 1.5, color: 0x8ef2ff, speed: 1.08, phase: 3.1 },
  { id: "bf-4", act: 5, x: 11.4, z: 5.4, radius: 1.3, color: 0xffe478, speed: 1.24, phase: 4.5 },
  { id: "bf-5", act: 5, x: 2.2, z: 7.4, radius: 1.1, color: 0xffc694, speed: 1.4, phase: 5.2 },
  { id: "bf-6", act: 1, x: -34.2, z: -26.5, radius: 1.6, color: 0xffe478, speed: 1.1, phase: 0.9 },
  { id: "bf-7", act: 2, x: -2.2, z: -27.4, radius: 1.5, color: 0x8ef2ff, speed: 1.18, phase: 2.3 },
  { id: "bf-8", act: 3, x: 14.5, z: -20.8, radius: 1.3, color: 0xffb8d0, speed: 1.28, phase: 3.8 },
  { id: "bf-9", act: 4, x: -34.0, z: -12.2, radius: 1.5, color: 0xffb8d0, speed: 1.14, phase: 1.1 },
  { id: "bf-10", act: 7, x: 30.2, z: 8.6, radius: 1.4, color: 0x8ef2ff, speed: 1.22, phase: 4.0 },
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
