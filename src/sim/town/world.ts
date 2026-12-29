import { enclaveForChapter } from "./enclaves";
import {
  type Bounds,
  creekStones,
  fixtures,
  footprint,
  INNER_LANDING_COORDS,
  ledges,
  pavilionFootprints,
  rockBounds,
  seeded,
  shelves,
  signpostFootprints,
  storybookLandmarkFootprints,
} from "./fixtures";
import { surveyGrove } from "./grove";
import { markers } from "./markers";
import { bank, inner, land, obstructions, passage, passes, plots, ridge, ridges, trees } from "./park";
import { courtyardWallFootprints } from "./pavilions";
import { onWharf, plankRise } from "./wharf";
// Simulation uses 50 units per metre. Horizontal coordinates x,y map to Three x,z.
export const UNIT = 50,
  TILE = 10,
  COLS = 620,
  ROWS = 480,
  WORLD_W = COLS * TILE,
  WORLD_H = ROWS * TILE;
export type Point = { x: number; y: number };
export const incline = (53 * Math.PI) / 180,
  sin = Math.sin(incline),
  cos = Math.cos(incline);
export const point = (x: number, z: number) => ({ x: WORLD_W / 2 + x * UNIT, y: WORLD_H / 2 + z * UNIT });
export const east = (p: Point) => (p.x - WORLD_W / 2) / UNIT;
export const south = (p: Point) => (p.y - WORLD_H / 2) / UNIT;
export const center = point(0, 0),
  spawn = point(-33.0, -23.5);
export const viewpoints = {
  17: point(-17.5, -2.22),
  18: point(4.37, 1.3),
  19: point(6.94, 1.46),
  21: point(-18.05, 5.33),
  22: point(16.82, 9.73),
  20: point(-5.02, -2.04),
  bridge: point(-3.65, 1.14),
  cafe: point(-5.6, 5.34),
};
export type Court = 17 | 18 | 19 | 20 | 21 | 22;
// All 6 Act 5 chapter landings derived from INNER_LANDING_COORDS (shared with pavilions.ts).
export const landings: Record<Court, Point> = {
  17: point(...INNER_LANDING_COORDS[17]),
  18: point(...INNER_LANDING_COORDS[18]),
  19: point(...INNER_LANDING_COORDS[19]),
  20: point(...INNER_LANDING_COORDS[20]),
  21: point(...INNER_LANDING_COORDS[21]),
  22: point(...INNER_LANDING_COORDS[22]),
};
export const parkLandings: Record<number, Point> = {
  ...landings,
  ...Object.fromEntries(plots.map((p) => [p.n, point(...p.landing)])),
};
/** Single-glance Enclave plaza focus targets (1..40), used for calm zero-cut flagship framing. */
export const enclaveViews: Record<number, Point> = Object.fromEntries(
  Array.from({ length: 40 }, (_, i) => [i + 1, enclaveForChapter(i + 1).cameraFocusPoint]),
);
/** Exact per-chapter physical instrument camera targets (used for split comparisons & focused inspection). */
export const instrumentViews: Record<number, Point> = {
  ...Object.fromEntries(plots.map((p) => [p.n, point(p.x, p.z * sin - (p.y + 1) * cos)])),
  ...viewpoints,
};
/**
 * Default chapter focus targets: preserves Act 5 per-instrument viewpoints (#17..#22) so
 * probes, wiki links, and split comparisons project inside the viewport while outer enclaves
 * keep their curated Enclave focus points.
 */
export const parkViews: Record<number, Point> = {
  ...enclaveViews,
  ...viewpoints,
};
export const destinations = { ...parkLandings, bridge: point(-3.7, 1.1), cafe: point(-4.5, 6.5) };
export const sideSockets = [0.405, 1.23].map((z) => ({ x: 7.27, z, scale: 0.74 }));
export const pool = { x: 4.38, z: 1.415, step: 0.87, level: -0.19, depth: 0.65, side: 0.43 };
export const wheel = { x: -5.56, z: -2.115, r: 1.025, y: 0.69, width: 0.484, angle: 0.413, rate: 1.15 };

// A channel cross-section is sampled by terrain, water, pathfinding and the L3 map.
// Interpolate in metres along z so that channel edges match even at tight bends.
type Section = readonly [z: number, centre: number, halfWidth: number];
function course(knots: readonly Section[]) {
  const north = Math.max(-16, knots[0]![0]),
    south = Math.min(20, knots.at(-1)![0]);
  function section(z: number) {
    let i = 1;
    while (i < knots.length - 1 && z > knots[i]![0]) i++;
    const a = knots[i - 1]!,
      b = knots[i]!,
      p = knots[i - 2] ?? a,
      q = knots[i + 1] ?? b;
    const dz = b[0] - a[0],
      t = Math.min(1, Math.max(0, (z - a[0]) / dz));
    const sample = (k: 1 | 2) =>
      a[k] +
      (b[k] - a[k]) * t * t * (3 - 2 * t) +
      t * (1 - t) * dz * (((1 - t) * (b[k] - p[k])) / (b[0] - p[0]) - (t * (q[k] - a[k])) / (q[0] - a[0]));
    const x = sample(1),
      r = sample(2);
    return { x, r, left: x - r, right: x + r };
  }
  function contains(x: number, z: number, margin = 0) {
    if (z < north - margin || z > south + margin) return false;
    const line = section(z);
    return Math.abs(x - line.x) < line.r + margin;
  }
  return { north, south, section, contains };
}
export const headwater = course([
  [-24, -7.5, 1.3],
  [-18, -8.2, 1.52],
  [-15, -9.1, 1.16],
  [-10, -7.21, 0.99],
  [-8.15, -8.36, 1.05],
  [-7.04, -8.17, 1.1],
  [-5.95, -7.32, 1.19],
  [-4.96, -6.64, 1.0],
  [-4.11, -6.48, 1.18],
  [-3.2, -5.845, 1.068],
  [-2.4, -5.613, 1.036],
  [-1.54, -5.61, 1.03],
  [0.52, -5.61, 1.03],
]);
export const lockStream = course([
  [-24, -17, 1.19],
  [-16, -19.66, 1.12],
  [-11, -17.9, 1.27],
  [-8.31, -18.2, 1.16],
  [-5.74, -17.8, 1.73],
  [-4.11, -17.8, 1.74],
  [-0.94, -17.8, 1.74],
  [0.52, -17.68, 1.95],
]);
export const lotus = { x: -18.23, z: 6.99 };
export const lotusStream = course([
  [2.59, -18.77, 2.41],
  [3.64, -18.95, 2.23],
  [4.89, -18.51, 2.46],
  [6.5, -18.2, 3.28],
  [7.73, -18.37, 3.26],
  [9.04, -18.63, 2.59],
  [10.87, -18.32, 2.42],
  [12.8, -17.86, 2.31],
  [15, -18.51, 1.79],
  [18, -20.87, 1.28],
  [24, -18.32, 1.34],
]);
// The two raised, tapered spits make two separate inlets and outlets.
export const islands = [
  course([
    [2.59, -18.68, 1.44],
    [3.51, -18.96, 1.23],
    [4.36, -18.83, 0.85],
    [5.1, -18.47, 0],
  ]),
  course([
    [9.12, -18.51, 0],
    [10.45, -18.6, 1.13],
    [12.63, -17.72, 1.28],
    [14.64, -18.39, 0.19],
    [14.9, -18.55, 0],
  ]),
];
// The northern bowl is fed by the ledge below the sampling walk. The
// shallower crescent south of the tables is the old river oxbow.
export const tarn = course([
  [-16, 15.15, 1.35],
  [-15.06, 14.84, 1.82],
  [-14.04, 14.54, 3.27],
  [-12.89, 15.36, 4.84],
  [-11.56, 16.16, 5.15],
  [-10.12, 16.65, 4.29],
  [-9.36, 17.61, 3.8],
  [-7.76, 17.12, 3.62],
  [-6.48, 16.21, 3.08],
  [-5.79, 15.69, 1.85],
  [-5.43, 15.64, 0],
]);
export const oxbow = course([
  [11.78, -7.76, 0],
  [12.17, -7.61, 1.65],
  [12.97, -6.83, 2.76],
  [13.67, -5.2, 3.36],
  [14.51, -3.05, 3.18],
  [15.96, -2.48, 2.98],
  [16.93, -2.7, 2.68],
  [17.89, -3.61, 1.76],
  [18.66, -4.17, 0],
]);
// Space the rocks by arc length, including the ends of the two pools.
// Even the partly submerged stones have the same footprint in the walker.
function lakeshores() {
  const rnd = seeded(9451),
    stones = [];
  for (const pool of [tarn, oxbow]) {
    const high = pool === tarn;
    for (const side of [-1, 1]) {
      for (let z = pool.north; z < pool.south; ) {
        const edge = (b: number) => pool.section(b).x + side * pool.section(b).r;
        const x = edge(z);
        const slope = (edge(z + 0.04) - edge(z - 0.04)) / 0.08;
        const cluster = Math.sin(x * 1.56 + z * 0.67) + Math.cos(z * 2.18 + side);
        const crag = high && (z < -14 || cluster > 1.08);
        const w = crag ? 0.86 + rnd() * 1.08 : 0.31 + rnd() * 0.47;
        if (cluster > -0.4 || crag || rnd() < 0.22) {
          const h = crag ? 0.65 + rnd() * (z < -14 ? 1.18 : 0.46) : 0.147 + rnd() * 0.268;
          stones.push({
            x: x + side * (rnd() - 0.51) * w * 0.49,
            z,
            w,
            h,
            d: w * (0.7 + rnd() * 0.26),
            high,
          });
        }
        z += (w * (0.52 + rnd() * 0.49)) / Math.hypot(1, slope);
      }
    }
  }
  return stones;
}
export const rimStones = lakeshores();
export const eastBrook = course([
  [-0.5, 8.265, 0.262],
  [-0.311, 8.985, 0.71],
  [-0.032, 9.414, 0.858],
  [0.63, 9.773, 0.785],
  [1.55, 9.982, 0.717],
  [2.91, 9.871, 0.695],
  [4.31, 10.583, 0.786],
  // Swing the S bend out around the loom's landing. Both the bank and
  // the carried lights follow these sections, including below the sill.
  [5.1, 11.117, 0.83],
  [6.18, 11.27, 0.791],
  [6.92, 10.883, 0.786],
  [7.48, 10.056, 0.778],
  [8.18, 9.245, 0.92],
  [8.65, 9.388, 1.28],
  [9.33, 10.56, 2.42],
  [10.38, 14.26, 3.61],
  [11.53, 16.82, 2.48],
  [12.48, 16.86, 2.42],
  [14.35, 16.86, 2.38],
  [16.34, 17.3, 1.83],
  [19.6, 19.24, 1.27],
  [24, 17.12, 1.38],
]);
export type Stream = typeof eastBrook;
export const upperLip = -4.96,
  lowerLip = -3.2,
  brookLip = 4.43;
export const upperLevel = 1.42,
  lowerLevel = 0.716,
  brookLevel = -0.368;
export function brookHeight(z: number) {
  const t = Math.min(1, Math.max(0, (z - brookLip) / 0.22));
  return brookLevel * t * t;
}
export const meadowBase = 0.226;
export function meadowHeight(x: number, z: number) {
  const shoulder = Math.max(0, 1 - ((x - 9.4) / 4.4) ** 2 - ((z + 4.32) / 3.4) ** 2);
  if (!inner(x, z)) return land(x, z) + (onWharf(x, z) ? plankRise : 0);
  return meadowBase + 0.42 * shoulder ** 2 + ridge(x, z);
}
// Low lanterns sit just off the walking line, where the paths enter the woods.
export const trailLamps = [
  [7.85, -6.35],
  [9.31, -2.064],
] as const;
export const sockets = Array.from({ length: 16 }, (_, i) => ({
  x: pool.x + ((i % 4) - 1.5) * pool.step,
  z: pool.z + (Math.floor(i / 4) - 1.5) * pool.step,
  y: pool.level - 0.1 - pool.side / 2,
  gold: [1, 3, 4, 6, 8, 11, 13, 15].includes(i),
}));
const crossing = 2.26;
export const footbridge = {
  x: eastBrook.section(crossing).x,
  z: crossing,
  span: 3.18,
  width: 1.654,
  base: 0.353,
  rise: 0.399,
  across: true,
};
export const bridges = [
  { x: -3.68, z: 1.56, span: 4.35, width: 2.12, base: 0.25, rise: 0.67, across: false },
  footbridge,
  { x: -14.35, z: 1.56, span: 4.35, width: 2.12, base: 0.25, rise: 0.45, across: false },
  { x: eastBrook.section(15.84).x, z: 15.84, span: 5.6, width: 1.654, base: 0.25, rise: 0.39, across: true },
];
export type Bridge = (typeof bridges)[number] & { style?: (typeof passes)[number]["style"] };
export const crossings: Bridge[] = [...bridges, ...passes];
export function bridgeHeight(b: Bridge, d: number) {
  const t = Math.min(1, Math.abs(d) / (b.span / 2));
  return b.base + b.rise * (1 - t * t);
}
// A bridge is built from tilted, flat slabs. Project the half-thickness
// along the vertical at the foot point, including the short stone risers.
export const bridgeSlabs = (b: Bridge) => (b.across ? 21 : 17);
export const hasRiser = (b: Bridge, i: number) => !b.across && (i < 4 || i >= bridgeSlabs(b) - 4);
export function bridgeSurface(b: Bridge, d: number) {
  const count = bridgeSlabs(b),
    step = b.span / count;
  const i = Math.max(0, Math.min(count - 1, Math.floor((d + b.span / 2) / step)));
  const m = (i + 0.5) * step - b.span / 2;
  const slope = (-8 * b.rise * m) / b.span ** 2;
  const top = Math.hypot(1, slope);
  const offset = hasRiser(b, i) ? 0.0375 * top - 0.026 : (b.across ? 0.073 : 0.076) * (top - 1);
  return bridgeHeight(b, m) + slope * (d - m) + offset;
}
export const index = (x: number, y: number) => x + y * COLS;
export const at = (x: number, y: number) => ({ x: (x + 0.5) * TILE, y: (y + 0.5) * TILE });
export type World = { blocked: Uint8Array; bridge: Uint8Array; water: Uint8Array };
export const bodyMargin = 0.34;
// The sweep in navigation reserves this much of each free tile. The rest
// belongs to the footprint expansion so even fractional positions are safe.
export const sweepRadius = 0.08 * UNIT;
const inset = (TILE / 2 - sweepRadius) / UNIT;
export function bridgeLane(b: Bridge) {
  return b.across ? 0.42 : 0.48;
}
function onSpan(b: Bridge, x: number, z: number) {
  return Math.abs(b.across ? x - b.x : z - b.z) <= b.span / 2 + 1e-9;
}
const lateral = (b: Bridge, x: number, z: number) => Math.abs(b.across ? z - b.z : x - b.x);
export function bridgeAt(x: number, z: number) {
  return crossings.findIndex((b) => onSpan(b, x, z) && lateral(b, x, z) <= bridgeLane(b) + 1e-9);
}
// The centre of a walker is restricted to bridgeLane. An outstretched
// boot, its shadow and the paving survey see the whole physical deck.
export function bridgeBeneath(x: number, z: number) {
  return crossings.find((b) => onSpan(b, x, z) && lateral(b, x, z) <= b.width / 2);
}
export function bridgeFootprint(x: number, z: number) {
  return !!bridgeBeneath(x, z);
}
// [x,z,end,alongZ]. Glass, both rails, and their feet share this centreline.
export const railings = [
  [0.08, -2.47, 3.06, false],
  [5.68, -2.47, 8.47, false],
  [0.08, 6.01, 3.06, false],
  [5.68, 6.01, 8.47, false],
  [0.07, -0.68, 0.424, true],
  [0.07, 2.72, 6.01, true],
  [8.47, -2.47, footbridge.z - footbridge.width * 0.5 - 0.112, true],
  // One cap retains the bridge lamp. The gap leads down to the return
  // path around the patch loom. The south glass stays continuous.
  [8.47, footbridge.z + footbridge.width * 0.5 + 0.112, footbridge.z + footbridge.width * 0.5 + 0.112, true],
  [8.47, 5.02, 6.01, true],
  // Leave a full return path between the west post and the bridge approach.
  [-9.12, 4.14, -6.26, false],
  [-2.75, 4.14, -1.95, false],
  [-9.12, 9.29, -1.95, false],
  [-9.12, 4.14, 9.29, true],
  [-1.95, 4.14, 5.77, true],
  [-1.95, 7.32, 9.29, true],
] as const;
export function deck(x: number, z: number) {
  if (
    x >= 0 &&
    x < 8.55 &&
    z > -2.53 &&
    z < 6.07 &&
    !(x > 1.87 && x < 6.9 && z > -0.54 && z < 4.08) &&
    !(x < 2.2 && z > 0.52 && z < 2.59)
  )
    return 1;
  if (x > -9.2 && x < -1.88 && z > 4.08 && z < 9.38) return 2;
  if (x > -4.18 && x < -1.47 && z > -2.65 && z < -1.04) return 3;
  if (x > -16.1 && x < -13.88 && z > -4.22 && z < -0.82) return 4;
  return 0;
}
export function wet(x: number, z: number) {
  if (!inner(x, z)) return bank(x, z) < 0;
  return (
    (x < 2.3 && z > 0.52 && z < 2.59) ||
    headwater.contains(x, z) ||
    tarn.contains(x, z) ||
    oxbow.contains(x, z) ||
    lockStream.contains(x, z) ||
    (lotusStream.contains(x, z) && !islands.some((s) => s.contains(x, z))) ||
    (x > 1.87 && x < 6.9 && z > -0.54 && z < 4.08) ||
    eastBrook.contains(x, z)
  );
}
// Shared by the board meshes and the orthographic floor picker. A ramp
// through the stair centres cuts through the front of each wooden tread.
export const deckTop = 0.38 + 0.105 / 2;
// Short cedar thresholds bridge the actual gaps between the meadow, the
// deck lips and the arches. These are also the boards built by terraces().
function stairs(x: number, z: number, dx: number, dz: number, span: number, base = meadowBase, count = 2) {
  const run = Math.hypot(dx, dz) / count;
  const thickness = 0.108;
  return Array.from({ length: count }, (_, i) => ({
    x: x + (dx * (i + 0.5)) / count,
    z: z + (dz * (i + 0.5)) / count,
    width: dx ? run - 0.001 : span,
    depth: dz ? run - 0.001 : span,
    y: deckTop - ((deckTop - base) * (i + 1)) / (count + 1) - thickness / 2,
    thickness,
  }));
}
export const treads = [
  ...stairs(-14.4, -0.82, 0, 0.205, 1.04, 0.266, 1),
  ...stairs(-14.75, -4.22, 0, -0.44, 1.31),
  ...stairs(-3.58, -1.04, 0, 0.425, 1.18, 0.266),
  ...stairs(-1.47, -1.822, 0.48, 0, 1.483),
  ...stairs(0, -1.58, -0.48, 0, 1.57),
  ...stairs(8.55, 4.138, 0.407, 0, 1.602),
  ...stairs(4.38, -2.53, 0, -0.48, 2.47),
  ...stairs(-4.505, 4.08, 0, -0.345, 3.27, 0.266),
  ...stairs(-1.88, 6.545, 0.48, 0, 1.348),
  ...Array.from({ length: 3 }, (_, i) => ({
    x: 4.38,
    z: 6.16 + i * 0.245,
    y: 0.368 - i * 0.055,
    width: 2.47,
    thickness: 0.101,
    depth: 0.24,
  })),
];
export function treadAt(x: number, z: number) {
  for (const t of treads)
    if (Math.abs(x - t.x) <= t.width / 2 + 0.0005 && Math.abs(z - t.z) <= t.depth / 2 + 0.0025) return t;
  return undefined;
}
export function height(x: number, z: number) {
  const b = bridgeBeneath(x, z);
  if (b) return bridgeSurface(b, b.across ? x - b.x : z - b.z);
  if (deck(x, z)) return deckTop;
  const tread = treadAt(x, z);
  return tread ? tread.y + tread.thickness / 2 : meadowHeight(x, z);
}
// Support on the actual plank/slab under the two boots. Never sample a
// railing, an adjacent bank or the far side of a drop as a floor.
export function supportHeight(x: number, z: number, halfWidth = 0.12) {
  const b = bridgeBeneath(x, z);
  let y = height(x, z);
  if (b) {
    const along = b.across ? x - b.x : z - b.z;
    const reach = b.across ? halfWidth : 0.06;
    const uphill = Math.sign(along) * Math.max(0, Math.abs(along) - reach);
    y = Math.max(y, bridgeSurface(b, uphill), deck(x, z) ? deckTop : b.base);
  } else if (!inner(x, z)) {
    // Walkable hilly approaches follow the same surface as the meadow mesh.
    y = Math.max(y, land(x - halfWidth, z), land(x + halfWidth, z), land(x, z - 0.06), land(x, z + 0.06));
  } else if (!deck(x, z)) {
    for (const t of treads)
      if (Math.abs(x - t.x) <= t.width / 2 + halfWidth && Math.abs(z - t.z) <= t.depth / 2 + 0.06)
        y = Math.max(y, t.y + t.thickness / 2);
    if (
      y > meadowBase &&
      (deck(x - halfWidth, z) || deck(x + halfWidth, z) || deck(x, z - 0.06) || deck(x, z + 0.06))
    )
      y = Math.max(y, deckTop);
  }
  return y + 0.0015;
}
export function projected(p: Point) {
  return point(east(p), south(p) * sin - height(east(p), south(p)) * cos);
}
export function walkable(w: World, x: number, y: number) {
  return x >= 0 && x < COLS && y >= 0 && y < ROWS && !w.blocked[index(x, y)];
}
// Expand obstructions once, never during A*. Axial keep-outs run past the
// abutments on dry land too. Entering an arch requires clearing its end posts.
function railBand(b: Bridge, x: number, z: number) {
  const along = Math.abs(b.across ? x - b.x : z - b.z);
  const cross = lateral(b, x, z);
  const end = b.across && x < b.x ? 0.36 : 0.4;
  if (along > b.span / 2 + end + inset || cross > (b.across ? 1.28 : 1.5) + inset) return false;
  // The lamp and the cap on each pier project slightly inside the rail.
  const half = Math.min(
    bridgeLane(b),
    b.across ? b.width / 2 - 0.06 - 0.145 - bodyMargin : b.width / 2 - 0.07 - 0.162 - bodyMargin,
  );
  return cross > half - inset + 1e-9;
}
export const grove = surveyGrove({
  headwater,
  pools: [tarn, oxbow],
  lockStream,
  lotusStream,
  eastBrook,
  footbridge,
  treads,
  wet,
  deck,
  bridgeFootprint,
});
function barriers(): Bounds[] {
  const bounds: Bounds[] = [
    ...fixtures,
    ...pavilionFootprints,
    ...storybookLandmarkFootprints,
    ...courtyardWallFootprints,
    ...signpostFootprints,
    ...grove.bounds,
    // Only the 2 visible archive boards carry physical collision; 170 archived lawn lecterns/valves are hidden in 3D.
    ...markers.filter((m) => m.kind === "archive_board").map((m) => m.bounds),
    ...obstructions,
    ...ridges.map(({ x, z, w, d }) => footprint(x, z, w * 1.17, d * 1.17)),
    ...rimStones.map(({ x, z, w, d }) => footprint(x, z, w * 1.17, d * 1.17)),
    ...trees.map(({ x, z }) => footprint(x, z, 0.94, 0.94)),
    ...sideSockets.map(({ x, z, scale }) => footprint(x, z, scale * 0.704, scale * 0.704)),
    ...trailLamps.map(([x, z]) => footprint(x, z, 0.29, 0.29)),
    ...railings.map(
      ([x, z, end, side]): Bounds => [
        x - 0.088,
        z - 0.088,
        (side ? x : end) + 0.088,
        (side ? end : z) + 0.088,
      ],
    ),
    // West bank and pool coping, the wheel channel and the mill rock shelves.
    [-24, 0.314, 2.016, 2.796],
    [1.724, -0.676, 7.046, 4.226],
    [-6.826, -3.2, -4.394, 0.46],
    [-13.4, -10, -4.45, -0.08],
    [-13.4, -10, -1.02, -3.29],
    ...[-1, 1].map((s) => footprint(4.38 + s * 1.235, 6.42, 0.045, 0.73)),
  ];
  let i = 0;
  for (const [x, z, w, d] of creekStones) bounds.push(rockBounds(i++, x, z, w, d));
  for (const [z, side, w, d] of shelves) {
    const stream = headwater.section(z);
    bounds.push(rockBounds(i++, stream.x + side * (stream.r + w * 0.357), z, w, d));
  }
  for (const [x, z, w, d, h] of ledges) {
    if (h > meadowBase) bounds.push(rockBounds(i, x, z, w, d));
    i++;
  }
  // Follow the sharp bends with overlapping sections. A purely horizontal
  // offset from a bank is too small where the stream runs nearly east-west.
  for (const stream of [headwater, eastBrook, lotusStream, lockStream, tarn, oxbow]) {
    const rim = stream === eastBrook ? 0.12 : 0;
    for (let z = stream.north; z < stream.south; z += 0.1) {
      const end = Math.min(z + 0.1, stream.south),
        a = stream.section(z),
        b = stream.section(end);
      // The brook springs from underneath the east boards. The deck,
      // not the invisible head of the stream, determines the walkable edge.
      const west = Math.min(a.left, b.left) - rim;
      bounds.push([
        stream === eastBrook && z < 1 ? Math.max(8.55, west) : west,
        z - rim,
        Math.max(a.right, b.right) + rim,
        end + rim,
      ]);
    }
  }
  return bounds;
}
export function makeWorld(): World {
  const w = {
    blocked: new Uint8Array(COLS * ROWS),
    bridge: new Uint8Array(COLS * ROWS),
    water: new Uint8Array(COLS * ROWS),
  };
  const margin = bodyMargin + inset;
  for (const [l, t, r, d] of barriers()) {
    const i = Math.max(0, Math.ceil(((l - margin) * UNIT + WORLD_W / 2) / TILE - 0.5 - 1e-9)),
      j = Math.min(COLS - 1, Math.floor(((r + margin) * UNIT + WORLD_W / 2) / TILE - 0.5 + 1e-9));
    const north = Math.max(0, Math.ceil(((t - margin) * UNIT + WORLD_H / 2) / TILE - 0.5 - 1e-9)),
      south = Math.min(ROWS - 1, Math.floor(((d + margin) * UNIT + WORLD_H / 2) / TILE - 0.5 + 1e-9));
    for (let y = north; y <= south; y++) if (i <= j) w.blocked.fill(1, index(i, y), index(j, y) + 1);
  }
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      const p = at(x, y),
        a = east(p),
        b = south(p),
        i = index(x, y);
      const wharf = onWharf(a, b);
      const water = !wharf && wet(a, b),
        span = bridgeAt(a, b);
      const outer = inner(a, b)
        ? !passage(a, b) && (a < -16.12 || a > 21.6 || b < -5.95 || b > 16.55 || (b > 10.8 && a < 2))
        : !wharf && (a < -49 || a > 49 || b < -37.2 || b > 39 || bank(a, b) < 0.43);
      const wall = crossings.some((bridge) => railBand(bridge, a, b));
      w.water[i] = +water;
      w.blocked[i] = +(wall || (span < 0 && (outer || !!w.blocked[i] || water)));
      if (!w.blocked[i]) w.bridge[i] = span + 1;
    }
  // Reject isolated slivers between boulders and fences. Neither hover nor
  // navigation should suggest a landing that cannot be reached from spawn.
  const start = index(Math.floor(spawn.x / TILE), Math.floor(spawn.y / TILE));
  if (w.blocked[start]) throw Error("Obstructed spawn");
  const queue = new Int32Array(COLS * ROWS);
  queue[0] = start;
  w.blocked[start] = 2;
  const edges = [-1, 1, -COLS, COLS];
  for (let i = 0, n = 1; i < n; i++) {
    for (const step of edges) {
      const next = queue[i]! + step;
      if (w.blocked[next] === 0) {
        w.blocked[next] = 2;
        queue[n++] = next;
      }
    }
  }
  for (let i = 0; i < w.blocked.length; i++) {
    w.blocked[i] = +(w.blocked[i] !== 2);
    if (w.blocked[i]) w.bridge[i] = 0;
  }
  return w;
}
export function pickFloor(w: World, p: Point) {
  const x = east(p),
    line = south(p);
  let z = line / sin;
  // Flat decks converge in one projection. On a steep terrace a fixed-point
  // iteration can oscillate between the two banks. Bracket the visible
  // crossing of the camera ray instead, down to a fraction of a millimetre.
  let near = z - 4,
    far = z + 4;
  for (let i = 0; i < 18; i++) {
    const next = (line + height(x, z) * cos) / sin;
    if (Math.abs(next - z) < 1e-6) break;
    if (next < z) far = z;
    else near = z;
    z = i < 2 && next > near && next < far ? next : (near + far) / 2;
  }
  const target = point(x, z),
    cx = Math.floor(target.x / TILE),
    cy = Math.floor(target.y / TILE);
  for (let r = 0; r < 3; r++)
    for (let a = -r; a <= r; a++)
      for (let b = -r; b <= r; b++) if (walkable(w, cx + a, cy + b)) return at(cx + a, cy + b);
  return target;
}
export { seeded };

export function steppingStones() {
  const r = seeded(782);
  const stones: { x: number; z: number; w: number; d: number; angle: number; tint: number }[] = [];
  function path(x: number, z: number, count: number, dx: number, dz: number) {
    for (let i = 0; i < count; i++)
      for (let j = -1; j <= 1; j++) {
        const a = x + dx * i + j * dz * 1.09 + (r() - 0.5) * 0.136 + 0.169 * Math.sin(0.51 * i),
          b = z + dz * i - j * dx * 1.09 + (r() - 0.5) * 0.135 + 0.067 * Math.sin(j * 4.1 + i * 1.57);
        const onInnerBridge = bridges.some((br) => onSpan(br, a, b) && lateral(br, a, b) <= br.width / 2);
        if (wet(a, b) || deck(a, b) || onInnerBridge) continue;
        const w = 0.337 + r() * 0.161,
          d = 0.266 + r() * 0.119,
          angle = r() * 0.44 - 0.22 - (z < 0 ? 0.265 : 0);
        if (bridgeFootprint(a, b)) continue;
        stones.push({
          x: a,
          z: b,
          w,
          d,
          angle,
          tint: (i + j + 1) % 3,
        });
      }
  }
  path(3.96, -2.83, 25, 0.22, -0.407);
  path(4.44, 6.73, 14, 0.027, 0.44);
  path(-3.64, 3.86, 2, 0, 0.412);
  path(11.962, footbridge.z, 16, -0.149, -0.397);
  path(-3.63, -0.81, 1, 0, 0.38);
  path(-4.95, 3.43, 20, -0.49, 0.002);
  path(-14.38, 3.87, 12, 0.014, 0.477);
  path(12.34, 2.58, 16, 0.466, 0.15);
  path(19.81, 5.24, 21, 0.026, 0.48);
  path(5.02, 10.31, 19, 0.471, 0.15);
  path(13.79, 13.36, 6, 0.016, 0.445);
  path(-14.33, -0.91, 10, 0.04, -0.47);
  return stones;
}
