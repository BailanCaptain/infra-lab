// Metres in the same x,z frame as the original mill. Streams, path clearings,
// plant exclusion and the walking mask all read this sequential 8-Act Enclave plan.

import { type Bounds, footprint, seeded, storybookLandmarkFootprints } from "./fixtures";
import { besideStand, conduits, sceneryMarkers } from "./markers";
import { curb, onWharf } from "./wharf";

export type Pin = readonly [x: number, z: number];
type Knot = readonly [x: number, z: number, r: number];
export const inner = (x: number, z: number) => Math.abs(x) <= 24 && z >= -16 && z <= 20;
export const dryBank = 0.226;
export const levels = {
  source: 2.84,
  mirror: 2.35,
  bamboo: 1.85,
  eastMid: 0.75,
  bank: 0,
  forge: -1.36,
  delta: -1.85,
  bay: -2.52,
} as const;

function ease(x: number) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

export function ridge(x: number, z: number) {
  const grove = Math.max(0, Math.min(1, (-x - 1.8) / 3.35));
  return 1.413 * ease((-z - 2.46) / 3.04) * grove * Math.max(0, Math.min(1, (x + 14) / 3.2));
}

// Keep bight(x) === 0 across the entire inhabited [-46, +48] valley so all Enclave shelves & bridgeheads stay level.
function bight(x: number) {
  return (
    14.0 * ease((-x - 46) / 14) +
    16.0 * ease((x - 48) / 12) +
    5.4 * ease((x - 55) / 9) -
    5.2 * ease((-x - 56) / 11)
  );
}

const headwall = (x: number) => -39.05 + 0.78 * Math.sin(x * 0.39) + 0.53 * Math.cos(x * 0.76);

function highlands(x: number, z: number) {
  const north = headwall(x) - z;
  const flank = ease((Math.abs(x) - 48.8) / 3.1);
  const wall = -z - 12.5 - 3.2 * Math.cos(x * 0.35);
  return (
    2.76 * ease(north / 1.12) +
    1.98 * ease((north - 4.33 + Math.cos(x * 0.63)) / 1.22) +
    flank * 1.95 * ease(wall / 1.05)
  );
}

/**
 * Stepped flat-topped terraces descending strictly monotonically along the `3 · 2 · 3` S-Ribbon:
 * Top (1:+2.84 -> 2:+2.35 -> 3:+1.85) -> Middle (4:+0.75 -> 5:0.00) -> Bottom (6:-1.36 -> 7:-1.85 -> 8:-2.52).
 */
export function terrace(x: number, z: number) {
  // Right Bank (x >= 26.4): Act 4 (+0.75m flat for z in [-13.5, +6.5]), stepping down toward south harbor
  const eastWeight = ease((x - 24.2) / 2.2);
  const eastLevel = levels.eastMid + (levels.bay - levels.eastMid) * ease((z - 6.5) / 8.0);
  const midValley = eastWeight * eastLevel;

  // Bottom 3-Act Horizontal Row (z >= 22.6): Act 6 (-1.36m, x <= -20.2) -> Act 7 (-1.85m, x in [-18.5, 18.2]) -> Act 8 (-2.52m, x >= 20.8)
  const southBlend = ease((z + bight(x) - 20.2) / 2.4);
  const south67 = levels.forge + (levels.delta - levels.forge) * ease((x + 20.2) / 1.7);
  const southLevel = south67 + (levels.bay - south67) * ease((x - 18.2) / 2.6);
  const floor = midValley + (southLevel - midValley) * southBlend + ridge(x, z);

  // Top 3-Act Horizontal Row (z <= -19.2): Act 1 (+2.84m, x <= -18.5) -> Act 2 (+2.35m, x in [-15.5, 13.2]) -> Act 3 (+1.85m, x >= 15.8)
  const northBlend = ease((-z - 16.4) / 2.8);
  const north12 = levels.source + (levels.mirror - levels.source) * ease((x + 18.5) / 3.0);
  const northLevel = north12 + (levels.bamboo - north12) * ease((x - 13.2) / 2.6);

  return floor + (northLevel - floor) * northBlend + highlands(x, z);
}

export function waterLine(x: number, z: number) {
  const y = terrace(x, z);
  const lip = x > 11 && x < 22 && z >= 20 ? -0.368 * (1 - ease((z - 20) / 5)) : 0;
  return y + lip;
}

export const shore = (x: number) =>
  32.45 -
  bight(x) +
  0.55 * Math.sin(x * 0.31) +
  0.75 * Math.sin(x * 0.16 + 0.6) +
  4.35 * Math.exp(-((x + 1.5) ** 2) / 85) +
  3.2 * Math.exp(-((x - 29.0) ** 2) / 24) +
  3.4 * Math.exp(-((x - 36.0) ** 2) / 18) +
  3.2 * Math.exp(-((x + 26) ** 2) / 48);

const gorges: readonly (readonly Knot[])[] = [
  // Unbridged headrace feeding the central tarn at z = -16.
  [
    [15.06, -19.37, 0.71],
    [15.21, -18.27, 1.28],
    [15.15, -16, 1.35],
  ],
];

// Local machine basins & sheltered side mooring coves for Acts 1..8.
const races: readonly (readonly Knot[])[] = [
  // Act 2 (#5 Mirror Pool & #9 Cascade spillway receiver + #10 MoE Splitter moat)
  [
    [1.5, -35.8, 1.35],
    [-1.0, -33.8, 1.35],
    [-1.0, -29.6, 1.75],
    [-1.0, -27.8, 2.35],
  ],
  [
    [-1.0, -27.8, 1.45],
    [3.4, -27.8, 1.72],
  ],
  // Sheltered tour-boat side mooring coves (2.4m clear of main ferry fairways)
  [
    [-42.8, -29.2, 1.85],
    [-45.4, -29.2, 1.85],
  ],
  [
    [38.6, -17.6, 1.85],
    [41.4, -17.6, 1.85],
  ],
  [
    [38.6, -8.4, 1.85],
    [41.4, -8.4, 1.85],
  ],
  // Act 4 (#13 Prefill/Decode Start Lock dedicated canal reach on Right-Mid Bank)
  [
    [38.6, -6.6, 1.45],
    [34.2, -6.6, 1.65],
    [34.2, -3.4, 1.65],
    [38.6, -3.4, 1.45],
  ],
  // Act 7 (#30 AllReduce 4-Wheel Ring & #35 Cross-Creek PD Ferry canal in South-Center Delta)
  [
    [15.2, 23.8, 1.55],
    [8.6, 24.2, 2.35],
    [8.6, 29.8, 2.45],
    [8.6, 35.0, 1.85],
  ],
  // Act 8 (#38 Restart Spillway & #39 SLO Buoys tidal collection basin in SE Harbor)
  [
    [26.4, 31.2, 1.22],
    [29.6, 31.2, 1.26],
    [32.6, 31.2, 1.24],
  ],
];

export const waterways: readonly (readonly Knot[])[] = [
  ...gorges,
  ...races,
  // 1. West River (W1 -> W5 canal junction -> W6 -> South Bay W7)
  [
    [-45.5, -50.0, 1.55],
    [-42.8, -34.6, 1.82],
    [-42.8, -22.0, 1.82],
    [-42.8, -14.0, 1.82],
    [-38.4, -4.0, 1.82],
    [-38.4, 1.55, 1.85],
    [-38.4, 15.0, 1.82],
    [-38.4, 30.8, 1.82],
    [-37.0, 35.0, 2.1],
  ],
  // West-to-Central Canal Link (connects x=-38.4 river at z=1.55 into sacred inner West Bank canal)
  [
    [-38.4, 1.55, 1.75],
    [-29.5, 1.55, 1.78],
    [-24.0, 1.55, 1.15],
  ],
  // North Lock Feeder into inner lockStream (-19.66, -16), south of Act 1->2 trail
  [
    [-19.8, -19.2, 1.05],
    [-19.66, -16.0, 1.12],
  ],
  // 2. Central Headwater Gorge between Act 1 & Act 2 feeding sacred Act 5 dual waterfall (-8.961, -16)
  [
    [-12.0, -52.0, 1.35],
    [-11.0, -34.6, 1.48],
    [-11.0, -25.6, 1.48],
    [-10.2, -20.0, 1.38],
    [-8.961, -16.0, 1.279],
  ],
  // NE Tarn Feeder Gorge between Act 2 & Act 3 feeding inner tarn (15.15, -16)
  [
    [18.8, -34.6, 1.45],
    [18.8, -24.5, 1.45],
    [15.21, -18.27, 1.28],
    [15.15, -16.0, 1.35],
  ],
  // Central South Outlets from inner lotusStream (-20.38, 20) & eastBrook (19.2, 20) into South Bay
  [
    [-20.379, 20.0, 1.48],
    [-15.8, 24.5, 1.68],
    [-15.8, 29.0, 1.72],
    [-14.5, 35.8, 2.3],
  ],
  [
    [19.199, 20.0, 1.252],
    [15.2, 23.8, 1.48],
    [15.2, 29.5, 1.55],
    [15.2, 35.5, 1.9],
  ],
  // 3. North-to-East River (North Rim W2 -> Act 3 W3 -> Act 4 W4 -> Act 8 Harbor Mouth W8b)
  [
    [1.5, -35.8, 2.15],
    [11.6, -35.8, 2.15],
    [25.0, -35.6, 2.25],
    [36.2, -35.0, 2.45],
    [38.6, -32.2, 2.35],
    [38.6, -18.0, 1.95],
    [38.6, -6.0, 1.85],
    [38.6, 6.0, 1.85],
    [38.6, 16.0, 1.88],
    [43.6, 26.8, 1.92],
    [44.0, 34.8, 2.15],
  ],
];

// Continuous `3 · 2 · 3` S-Ribbon trail network: Act 1 -> 2 -> 3 -> 4 -> 5 -> 6 -> 7 -> 8.
const mainPaths: readonly (readonly Pin[])[] = [
  // Top Row: Act 1 (-33, -26) -> Bridge B1 (-11, -25.6) -> Act 2 (-1, -26) -> Bridge B2 (18.8, -24.5) -> Act 3 (29, -24.5)
  [
    [-46.2, -25.6],
    [-39.2, -25.6],
    [-36.8, -24.0],
    [-33.0, -23.5],
    [-29.2, -24.0],
    [-21.0, -25.6],
    [-11.0, -25.6],
    [-5.2, -25.4],
    [-0.9, -24.3],
    [3.3, -24.7],
    [6.4, -23.8],
    [9.1, -27.9],
    [14.5, -24.5],
    [24.2, -24.5],
    [26.8, -22.2],
    [29.1, -22.2],
    [31.4, -22.2],
    [35.2, -24.5],
    [41.8, -24.5],
  ],
  [
    [-33.0, -23.5],
    [-31.0, -29.2],
  ],
  [
    [-29.8, -24.0],
    [-29.8, -21.6],
    [-29.8, -16.8],
  ],
  [
    [-5.2, -25.4],
    [-5.2, -17.6],
    [-14.54, -18.0],
    [-14.46, -15.0],
    [-14.44, -5.5],
  ],
  [
    [-5.2, -17.6],
    [3.2, -17.6],
    [6.83, -11.9],
    [6.46, -5.08],
  ],
  [
    [-5.2, -25.4],
    [-4.1, -30.5],
  ],
  [
    [29.1, -22.2],
    [29.1, -27.2],
  ],
  // Middle Vertical Descent: Act 3 (29.1, -22.2) -> Gate A3 -> Act 4 Right Bank (28.5, -5.0) -> Gate A4 -> Act 5 East Gateway
  [
    [29.1, -22.2],
    [29.1, -15.0],
    [28.6, -9.1],
    [31.6, -5.0],
    [28.0, -4.4],
    [28.0, -0.2],
    [28.0, 5.6],
    [23.71, 5.975],
    [19.64, 5.31],
  ],
  [
    [28.6, -9.1],
    [35.4, -11.8],
    [41.8, -11.8],
    [41.8, -0.8],
    [35.4, -0.8],
    [31.6, 0.6],
    [28.0, 3.2],
  ],
  [
    [28.0, 5.6],
    [35.4, 5.6],
    [41.8, 5.6],
    [41.8, -0.8],
  ],
  // Act 5 West Exit (-14.5, 6.7 -> -14.2, 8.18) -> Bridge B5 (-18.45, 8.18) -> Gate A6 (-32.56, 21.2) -> Act 6 SW Copper Foundry
  [
    [-14.5, 6.7],
    [-14.2, 8.18],
    [-23.2, 8.18],
    [-32.56, 8.18],
    [-32.56, 18.5],
    [-32.56, 26.6],
  ],
  [
    [-34.6, 26.6],
    [-32.56, 26.6],
    [-30.3, 26.6],
    [-25.9, 26.3],
    [-21.6, 26.6],
    [-19.0, 26.8],
  ],
  [
    [-34.6, 26.6],
    [-41.8, 26.6],
  ],
  [
    [-32.5, 26.6],
    [-32.5, 30.8],
    [-35.8, 30.8],
  ],
  [
    [-23.7, 26.6],
    [-23.7, 29.9],
  ],
  // Bottom Row: Act 6 -> Bridge B6 (-15.8, 26.8) -> Act 7 South-Center Delta -> Bridge (8.6, 27.0) -> Bridge B7 (15.2, 26.8) -> Act 8
  [
    [-19.0, 26.8],
    [-13.0, 26.8],
    [-12.8, 27.6],
    [-8.0, 27.6],
    [-5.7, 26.7],
    [-1.4, 27.0],
    [2.0, 27.0],
    [4.1, 27.0],
    [12.2, 27.0],
    [18.4, 26.8],
    [21.4, 26.8],
    [23.0, 26.8],
    [25.1, 26.8],
    [27.9, 26.8],
    [29.7, 26.7],
    [31.1, 26.8],
    [32.5, 26.7],
    [39.5, 26.6],
    [47.3, 26.6],
  ],
  [
    [1.6, 22.9],
    [4.1, 22.9],
    [4.1, 24.3],
    [4.1, 27.0],
    [4.1, 29.7],
    [2.0, 31.2],
    [-1.4, 31.2],
    [-1.4, 27.0],
  ],
  [
    [39.5, 26.6],
    [39.5, 30.7],
    [35.3, 30.7],
  ],
  [
    [5.05, 12.12],
    [5.22, 18.66],
    [5.22, 21.0],
    [1.6, 21.0],
    [1.6, 22.9],
  ],
];

const walks: readonly (readonly Pin[])[] = [
  [
    [-39.2, -25.6],
    [-40.2, -22.0],
  ],
  [
    [9.1, -27.9],
    [8.8, -32.2],
    [11.6, -33.0],
  ],
  [
    [35.2, -24.5],
    [35.2, -20.8],
  ],
  [
    [35.4, -0.8],
    [35.4, 2.4],
  ],
  [
    [-1.4, 31.2],
    [-1.8, 31.8],
  ],
  [
    [23.0, 26.8],
    [23.0, 32.5],
  ],
  [
    [35.3, 30.7],
    [35.86, 35.5],
  ],
  [
    [27.5, 20.8],
    [27.5, 26.8],
  ],
];

export const roads = [...mainPaths, ...walks];

// All 34 outer courtyard plots (#1..#16, #23..#40) clustered inside their sequential single-glance `3 · 2 · 3` Act Enclaves.
export const points = [
  // Act 1 · 北林字坊 (-33.0, -26.0)
  [1, -36.8, -26.2],
  [2, -33.0, -26.8],
  [3, -29.2, -26.2],
  [4, -33.0, -21.6],
  // Act 2 · 镜台观星 (-1.0, -26.0)
  [5, -1.0, -27.8],
  [6, -5.2, -27.6],
  [7, -5.2, -23.4],
  [8, 3.2, -22.6],
  [9, -1.0, -30.6],
  [10, 3.2, -27.8],
  // Act 3 · 翠竹水琴 (+29.0, -24.5)
  [11, 26.8, -24.4],
  [12, 31.4, -24.4],
  // Act 4 · 上埠双钟 (+28.5, -5.0)
  [13, 34.2, -5.0],
  [14, 28.0, -6.6],
  [15, 28.0, -2.4],
  [16, 31.6, -1.6],
  // Act 6 · 铜坊锻台 (-26.0, +25.5)
  [23, -34.6, 28.8],
  [24, -30.4, 28.8],
  [25, -34.6, 24.4],
  [26, -21.6, 24.4],
  [27, -26.4, 28.5],
  [28, -30.3, 24.4],
  [29, -21.6, 28.8],
  // Act 7 · 环洲摆渡 (+4.5, +27.0)
  [30, 8.6, 24.2],
  [31, -1.4, 24.8],
  [32, 2.0, 24.8],
  [33, -1.4, 29.4],
  [34, 2.0, 29.4],
  [35, 8.6, 29.8],
  // Act 8 · 南湾灯塔 (+29.5, +27.0)
  [36, 21.4, 24.6],
  [37, 25.0, 24.2],
  [38, 27.8, 29.4],
  [39, 31.0, 29.4],
  [40, 35.2, 28.8],
] as const;

export type Annex = (typeof points)[number][0];

export const attendants = [
  [2, "carver", "book", -34.1, -23.8],
  [5, "optician", "probe", 1.0, -25.2],
  [11, "sampler", "scale", 27.9, -20.2],
  [15, "timekeeper", "game", 30.4, -4.0],
  [28, "forgesmith", "probe", -31.8, 26.6],
  [35, "ferryman", "ferry", 4.4, 28.4],
  [37, "harbormaster", "scale", 22.4, 27.9],
  [40, "watchkeeper", "alert", 34.0, 32.5],
] as const;

// Four breakwater lighthouses tightly grouped on Act 8's eastern harbor spur beside #40.
export const lookout: readonly [x: number, z: number, rise: number, size: number][] = [
  [32.55, 28.85, 0.18, 1.067],
  [34.2, 28.35, 0.42, 1.137],
  [36.05, 29.12, 0.064, 0.972],
  [37.85, 28.52, 0.541, 1.222],
];

export const onWater = (n: number) => n === 5 || n === 13 || n === 30 || n === 35;

const walkIns: Partial<Record<Annex, Pin>> = {
  4: [-29.9, -21.5],
  5: [-0.9, -24.3],
  9: [-4.1, -30.5],
  10: [3.3, -24.7],
  13: [31.5, -4.9],
  // Distinct walkable Act 6 landings across the z=26.3..27.0 foundry lane (no colliding cells)
  23: [-34.3, 27.0],
  24: [-30.0, 26.9],
  25: [-34.7, 26.3],
  26: [-21.7, 26.3],
  27: [-26.4, 26.8],
  28: [-30.4, 26.3],
  29: [-21.3, 26.9],
  30: [4.1, 24.3],
  35: [4.1, 29.7],
  37: [25.1, 26.8],
  38: [27.9, 26.8],
  39: [31.1, 26.8],
  40: [35.3, 30.7],
};

export const plots = points.map(([n, x, z]) => ({
  n,
  x,
  z,
  y: terrace(x, z),
  landing: walkIns[n] ?? ([x, z + 2.21] as Pin),
  width: n === 40 ? 7.12 : n === 28 || n === 37 ? 3.51 : n === 1 || n === 4 ? 3.17 : 3.06,
  depth: n === 40 ? 1.87 : n === 37 ? 3.08 : n === 23 ? 2.05 : 2.46,
}));

export const plotAt = (chapter: number) => plots.find((p) => p.n === chapter);
export type Plot = (typeof plots)[number];

type Crossing = "stone" | "cedar" | "truss" | "quay" | "rope";
const pass = (x: number, z: number, span: number, style: Crossing) => ({
  x,
  z,
  span,
  style,
  across: style !== "stone",
  width: style !== "stone" ? 1.654 : 2.12,
  base: (inner(x, z) ? 0 : terrace(x, z)) + 0.24,
  rise: style !== "stone" ? 0.37 : 0.48,
});

// 13 outer bridges (+ 4 inner bridges = 17 crossings) spanning flat-shelf stream channels.
export const passes = [
  pass(-42.8, -25.6, 5.2, "cedar"),
  pass(-11.0, -25.6, 5.2, "cedar"),
  pass(18.8, -24.5, 5.2, "cedar"),
  pass(38.6, -24.5, 5.2, "rope"),
  pass(38.6, -11.8, 5.2, "cedar"),
  pass(38.6, -0.8, 5.2, "truss"),
  pass(38.6, 5.6, 5.2, "truss"),
  pass(-18.45, 8.18, 7.3, "cedar"),
  pass(8.6, 27.0, 5.8, "cedar"),
  pass(-38.4, 26.6, 5.2, "truss"),
  pass(-15.8, 26.8, 5.0, "quay"),
  pass(15.2, 26.8, 5.0, "truss"),
  pass(43.6, 26.6, 6.2, "quay"),
];

function ribbons(lines: readonly (readonly Knot[])[], margin = 4.25, cap = 6) {
  type Span = { x: number; z: number; r: number; dx: number; dz: number; dr: number; len: number };
  const bins = new Map<number, Span[]>();
  for (const line of lines)
    for (let i = 1; i < line.length; i++) {
      const [x, z, r] = line[i - 1]!,
        [b, d, s] = line[i]!;
      const range = Math.max(r, s) + margin;
      const span = { x, z, r, dx: b - x, dz: d - z, dr: s - r, len: (b - x) ** 2 + (d - z) ** 2 };
      for (
        let u = Math.floor((Math.min(x, b) - range) / 4);
        u <= Math.floor((Math.max(x, b) + range) / 4);
        u++
      )
        for (
          let v = Math.floor((Math.min(z, d) - range) / 4);
          v <= Math.floor((Math.max(z, d) + range) / 4);
          v++
        ) {
          const key = u + v * 128;
          const list = bins.get(key);
          if (list) list.push(span);
          else bins.set(key, [span]);
        }
    }
  return (x: number, z: number, tangent?: { x: number; z: number }) => {
    const nearby = bins.get(Math.floor(x / 4) + 128 * Math.floor(z / 4));
    let best = cap;
    if (nearby)
      for (const s of nearby) {
        const u = x - s.x,
          v = z - s.z;
        const t = Math.max(0, Math.min(1, (u * s.dx + v * s.dz) / s.len));
        const d = Math.sqrt((u - s.dx * t) ** 2 + (v - s.dz * t) ** 2) - s.r - s.dr * t;
        if (d >= best) continue;
        best = d;
        if (tangent) {
          const length = Math.sqrt(s.len);
          tangent.x = s.dx / length;
          tangent.z = s.dz / length;
        }
      }
    return best;
  };
}

const river = ribbons(waterways);
export const conduitDistance = ribbons(
  conduits.map((run) => run.map(([x, z]) => [x, z, 0.126])),
  0.55,
);

export function seaDistance(x: number, z: number) {
  const raw = z - shore(x);
  const slope =
    Math.abs(raw) < 16 ? (shore(x + 0.5) - shore(x - 0.5)) * (1 - ease((Math.abs(raw) - 9) / 7)) : 0;
  return raw / Math.sqrt(1 + slope * slope);
}

export function beachEdge(x: number, z: number, sea = seaDistance(x, z)) {
  if (sea < -5) return 3;
  const shelter =
    Math.sin(0.412 * x + 0.57 * z) +
    0.53 * Math.cos(0.78 * x - 0.37 * z) +
    0.41 * Math.sin(1.17 * x + 0.82 * z);
  const width = 1.45 + 0.85 * shelter;
  const harbour = 1 - ease((Math.abs(x - 1) - 38) / 6);
  const tidePool = ease((z - 34) / 2.2);
  return -sea - Math.max(0.05, width) * (1 - 0.91 * harbour * (1 - tidePool));
}

export function streamDirection(x: number, z: number, out: { x: number; z: number }) {
  out.x = -0.12;
  out.z = -0.42;
  const bankD = river(x, z, out);
  const sea = ease((z - shore(x) + 1) / 4);
  const outgoing = bankD > 0.92 ? 0 : 1 - sea;
  out.x = out.x * outgoing - 0.16 * sea;
  out.z = out.z * outgoing - 0.48 * sea;
  return out;
}

export const pathRadius = 0.55;
const trail = (lines: readonly (readonly Pin[])[]) =>
  ribbons(lines.map((line) => line.map(([x, z]) => [x, z, 0.62])));
const mainRoute = trail(mainPaths);
const inspection = trail(walks);
export const pathDistance = trail(roads);

export const isFoundry = (x: number, z: number) => x < -15.8 && z > 20.8;

export function sandEdge(x: number, z: number) {
  const quay = ease((z - 22) / 4) * (1 - ease((Math.abs(x - 29) - 12) / 7));
  const taper = isFoundry(x, z) ? 0.044 : 0.091 * quay + 0.039 * ease((z - 29) / 3) * quay;
  return pathDistance(x, z) + 0.62 - pathRadius + taper;
}

type PavingBox = { x: number; z: number; hx: number; hz: number; r: number };
function roundedBoxSdf(dx: number, dz: number, hx: number, hz: number, r: number): number {
  const qx = Math.abs(dx) - (hx - r);
  const qz = Math.abs(dz) - (hz - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r;
}

// Compact bluestone/copper pads under outer Guild Bookhouses & dry Storybook architecture
// (snug footprints keep meadow grass between clustered enclave workshops >= 48% green+water!).
const outerGuildPlazas: readonly PavingBox[] = [
  { x: -31.0, z: -31.2, hx: 1.55, hz: 1.28, r: 0.24 }, // G1
  { x: 9.1, z: -29.7, hx: 1.28, hz: 1.08, r: 0.22 }, // G2
  { x: 29.1, z: -29.2, hx: 1.55, hz: 1.28, r: 0.24 }, // G3
  { x: 28.6, z: -11.0, hx: 1.55, hz: 1.28, r: 0.24 }, // G4
  { x: -25.9, z: 24.4, hx: 1.55, hz: 1.28, r: 0.24 }, // G6
  { x: -5.6, z: 24.8, hx: 1.55, hz: 1.28, r: 0.24 }, // G7
  { x: 29.6, z: 24.6, hx: 1.55, hz: 1.22, r: 0.24 }, // G8
];

const outerLandmarkPads: readonly PavingBox[] = [
  { x: -24.6, z: -27.2, hx: 1.08, hz: 0.88, r: 0.2 }, // sb-a1-bench
  { x: -36.8, z: -29.4, hx: 0.82, hz: 0.62, r: 0.16 }, // Act 1 study scroll table
  { x: 9.1, z: -24.1, hx: 1.08, hz: 0.92, r: 0.2 }, // sb-a2-dome
  { x: 12.5, z: -24.1, hx: 0.92, hz: 0.82, r: 0.18 }, // sb-a2-fountain
  { x: 33.0, z: -29.2, hx: 1.08, hz: 0.88, r: 0.2 }, // sb-a3-pergola
  { x: 45.4, z: -2.6, hx: 2.25, hz: 1.58, r: 0.26 }, // sb-a4-cabin-1
  { x: 46.2, z: -11.6, hx: 1.08, hz: 0.88, r: 0.2 }, // sb-a4-bench
  { x: 45.2, z: 5.2, hx: 1.08, hz: 0.88, r: 0.2 }, // sb-a4-pergola
  { x: -44.8, z: 25.0, hx: 2.22, hz: 1.58, r: 0.26 }, // sb-a6-smithy
  { x: -44.6, z: 28.6, hx: 1.08, hz: 0.88, r: 0.2 }, // sb-a6-anvil-1
  { x: -5.8, z: 29.8, hx: 1.65, hz: 1.35, r: 0.24 }, // sb-a7-pav-1
  { x: -9.7, z: 24.8, hx: 1.78, hz: 1.28, r: 0.24 }, // sb-a7-boathouse
  { x: -10.2, z: 29.6, hx: 1.02, hz: 0.84, r: 0.18 }, // sb-a7-cart
  { x: 36.6, z: 24.8, hx: 0.98, hz: 0.84, r: 0.18 }, // sb-a8-scope
];

const pavingBoxes: readonly PavingBox[] = [
  ...plots
    .filter((p) => !onWater(p.n) && !inner(p.x, p.z))
    .map((p) => ({
      x: p.x,
      z: p.z,
      hx: p.width * 0.5 + 0.08,
      hz: p.depth * 0.5 + 0.08,
      r: 0.18,
    })),
  ...outerGuildPlazas,
  ...outerLandmarkPads,
];

const pavingBoxBins = new Map<number, PavingBox[]>();
for (const box of pavingBoxes) {
  const rx = box.hx + 1.2;
  const rz = box.hz + 1.2;
  for (let u = Math.floor((box.x - rx) / 4); u <= Math.floor((box.x + rx) / 4); u++) {
    for (let v = Math.floor((box.z - rz) / 4); v <= Math.floor((box.z + rz) / 4); v++) {
      const key = u + v * 128;
      const list = pavingBoxBins.get(key);
      if (list) list.push(box);
      else pavingBoxBins.set(key, [box]);
    }
  }
}

const courtyardWalks = ribbons(
  plots
    .filter((p) => !onWater(p.n) && !inner(p.x, p.z))
    .map((p): readonly Knot[] => [
      [p.x, p.z, 0.26],
      [p.landing[0], p.landing[1], 0.26],
    ]),
  1.8,
  6,
);

export function pavingDistance(x: number, z: number) {
  let d = courtyardWalks(x, z);
  const nearBoxes = pavingBoxBins.get(Math.floor(x / 4) + 128 * Math.floor(z / 4));
  if (nearBoxes) {
    for (const box of nearBoxes) {
      const bd = roundedBoxSdf(x - box.x, z - box.z, box.hx, box.hz, box.r);
      if (bd < d) d = bd;
    }
  }
  return d;
}

export function bank(x: number, z: number) {
  const d = river(x, z);
  const edge = ease(Math.max(Math.abs(x) - 24, -16 - z, z - 20) / 1.35);
  const curl =
    0.086 * Math.sin(0.87 * x + 0.96 * z) +
    0.071 * Math.cos(2.21 * x - 1.88 * z) +
    0.044 * Math.sin(5.03 * z + 3.87 * x);
  return Math.min(shore(x) - z, d + curl * edge);
}

export function land(x: number, z: number) {
  const y = terrace(x, z);
  return y + dryBank;
}

export const podium = (p: Plot) => p.y + dryBank;

const layBys = [
  ["timber", -38.2, -31.2],
  ["bench", -16.8, -23.8],
  ["lamp", -20.8, -24.2],
  ["lamp", 14.5, -23.2],
  ["bench", 42.4, -22.8],
  ["lamp", 26.2, -5.0],
  ["copper", -36.2, 23.6],
  ["lamp", -20.0, 29.2],
  ["lamp", -31.8, 12.0],
  ["lamp", -3.6, 23.4],
  ["bench", 12.2, 29.6],
  ["lamp", 18.8, 25.2],
  ["desk", 20.2, 30.2],
  ["lamp", 41.4, 25.4],
] as const;

export const stops = layBys.map(([type, x, z]) => ({
  type,
  x,
  z,
  width: type === "lamp" ? 0.39 : 1.58,
  depth: type === "lamp" ? 0.39 : 0.691,
}));

export function atStop(x: number, z: number, r: number) {
  return stops.some((s) => Math.abs(s.x - x) < r + s.width * 0.5 && Math.abs(s.z - z) < r + s.depth * 0.5);
}

const ferryPlot = plotAt(35)!;

export const obstructions: Bounds[] = [
  ...curb,
  ...stops.map(({ x, z, width, depth }) => footprint(x, z, width, depth)),
  ...[-1, 1].map((side) => footprint(ferryPlot.x + 2.799 * side, ferryPlot.z + 0.07, 0.879, 2.414)),
  ...[-1, 1].map((side) => footprint(ferryPlot.x + 3.497 * side, ferryPlot.z + 0.046, 0.539, 0.839)),
  footprint(ferryPlot.x + 2.802, ferryPlot.z + 1.759, 0.879, 1.135),
  ...plots.filter((p) => !onWater(p.n)).map((p) => footprint(p.x, p.z, p.width, p.depth)),
  ...attendants.map(([, , , x, z]) => footprint(x, z, 0.77, 0.49)),
  ...lookout.map(([x, z]) => footprint(x, z, 1.69, 1.52)),
];

export function passage(x: number, z: number) {
  return (
    (z < -5 && (Math.abs(x + 14.54) < 1.09 || Math.abs(x - 6.68) < 1.16)) ||
    (x < -14 && Math.abs(z - 8.18) < 1.15) ||
    (x > 20 && Math.abs(z - 5.91) < 1.05) ||
    (z > 15 && Math.abs(x - 5.22) < 1.18)
  );
}

export function nearBridge(x: number, z: number, margin = 0) {
  return passes.some(
    (b) =>
      Math.abs(x - b.x) < (b.across ? b.span : b.width) / 2 + margin &&
      Math.abs(z - b.z) < (b.across ? b.width : b.span) / 2 + margin,
  );
}

export function nearPlot(x: number, z: number, margin = 0) {
  return (
    (Math.abs(x - (ferryPlot.x + 2.802)) < 0.44 + margin &&
      Math.abs(z - (ferryPlot.z + 1.759)) < 0.57 + margin) ||
    plots.some(
      (p) =>
        (Math.abs(x - p.x) < (p.n === 35 ? 3.37 : p.n === 30 ? 3 : p.n === 5 ? 2.21 : p.width / 2) + margin &&
          Math.abs(z - p.z) < (p.n === 30 ? 3 : p.n === 5 || p.n === 13 ? 2.28 : p.depth / 2) + margin) ||
        Math.hypot(x - p.landing[0], z - p.landing[1]) < margin + 0.4,
    ) ||
    attendants.some(([, , , a, b]) => Math.hypot(x - a, z - b) < margin + 0.38)
  );
}

// 10 seated character hip coordinates (`VALLEY_SEAT_ANCHORS` in storybookWorld.ts) kept 100% clear of 53-deg south tree crowns.
export const seatedClearSpots: readonly (readonly [x: number, z: number])[] = [
  [-7.209, 7.53],
  [12.2, 13.8],
  [-27.8, -30.2],
  [33.25, -27.0],
  [-40.4, -30.4],
  [-9.0, -29.2],
  [36.0, -17.6],
  [35.99, -9.34],
  [8.18, 7.6],
  [-36.0, 22.2],
];

export function woods() {
  const rnd = seeded(2943);
  const clearing = seeded(675);
  const trees: { x: number; z: number; h: number; type: number; sapling?: boolean }[] = [];
  for (let z = -53; z < 36; z += 2.25)
    for (let x = -74; x < 74; x += 2.61) {
      const a = x + rnd() * 1.8,
        b = z + rnd() * 1.65,
        h = 2.93 + 2.01 * rnd(),
        type = rnd(),
        selection = clearing();
      if (
        inner(a, b) ||
        (a > 6 && a < 22 && b > 30) ||
        bank(a, b) < 0.55 ||
        nearBridge(a, b, 2.55) ||
        mainRoute(a, b) < 1.55 ||
        pavingDistance(a, b) < 1.45 ||
        nearPlot(a, b, 2.15) ||
        nearPlot(a, b - h * 0.67, 1.65) ||
        atStop(a, b, 1.1) ||
        besideStand(a, b, 0.74) ||
        storybookLandmarkFootprints.some(
          ([l, t, r, d]) => a > l - 1.65 && a < r + 1.65 && b > t - 1.65 && b < d + 1.65,
        ) ||
        sceneryMarkers.some(({ landing: [lx, lz] }) => Math.abs(lx - a) < 1 && Math.abs(lz - b) < 1)
      )
        continue;
      if (
        attendants.some(
          ([, , , ax, az]) => Math.abs(a - ax) < h * 0.699 + 0.55 && b > az - 0.52 && b < az + h * 1.65,
        ) ||
        seatedClearSpots.some(
          ([sx, sz]) => Math.abs(a - sx) < h * 0.699 + 0.55 && b > sz - 0.52 && b < sz + h * 1.65,
        )
      )
        continue;
      if (Math.abs(a) < 49 && b > -38 && type < 0.39) continue;
      const stand = Math.sin(a * 0.49 + 0.34 * b) + Math.cos(b * 0.68 - 0.24 * a);
      const edge = bank(a, b);
      const inland = Math.abs(a) < 49 && b > -38;
      const keep = (inland ? 0.68 : 0.61) + stand * 0.29 - (edge < 1.61 ? 0.25 : 0);
      if (selection > keep || Math.abs(terrace(a, b + 0.6) - terrace(a, b - 0.6)) > 0.85) continue;
      trees.push({ x: a, z: b, h: h * (0.875 + 0.089 * stand), type });
    }
  return trees.filter((t) => inspection(t.x, t.z) > 0.65);
}
export const trees = woods();

function skyline() {
  const scenery: typeof trees = [];
  const margin = seeded(8265);
  for (const dir of [-1, 1])
    for (let b = -53; b < 35; b += 2.472)
      for (let a = 75; a < 101; a += 2.98) {
        const x = (a + margin() * 1.92) * dir,
          z = b + margin() * 1.517;
        if (bank(x, z) < 0.815) continue;
        scenery.push({ x, z, h: 3.313 + margin() * 1.286, type: margin() });
      }
  return scenery;
}
export const backdrop = skyline();

function shelves() {
  const rnd = seeded(518);
  const sites: { x: number; z: number; w: number; d: number; h: number }[] = [];
  function add(x: number, z: number, size: number) {
    const w = (0.69 + 0.71 * rnd()) * size,
      d = (0.57 + 0.59 * rnd()) * size;
    const r = Math.max(w, d) * 0.56;
    const h = 0.35 + 0.687 * size * rnd();
    if (
      inner(x, z) ||
      nearBridge(x, z, w * 0.65 + 0.75) ||
      nearPlot(x, z, w * 0.65 + 0.65) ||
      pathDistance(x, z) < w * 0.56 + 0.55 ||
      pavingDistance(x, z) < r + 0.95 ||
      atStop(x, z, r + 0.65) ||
      bank(x, z) < 0.15 ||
      besideStand(x, z, r + 0.32) ||
      seatedClearSpots.some(([sx, sz]) => Math.abs(x - sx) < r + 1.35 && Math.abs(z - sz) < r + 1.45) ||
      storybookLandmarkFootprints.some(
        ([l, t, rt, d]) => x > l - r - 0.85 && x < rt + r + 0.85 && z > t - r - 0.85 && z < d + r + 0.85,
      ) ||
      sceneryMarkers.some(({ landing: [a, b] }) => Math.abs(x - a) < r + 0.82 && Math.abs(z - b) < r + 0.82)
    )
      return;
    if (trees.some((t) => Math.abs(t.x - x) < w * 0.59 && Math.abs(t.z - z) < d * 0.59)) return;
    sites.push({ x, z, w, d, h });
  }
  for (let x = -49; x < 50; x += 0.66 + rnd() * 0.51) {
    add(x, -18.73 + 0.47 * Math.cos(x * 0.351) + rnd() * 0.851, 1.38);
    add(x, 22.1 + 0.65 * Math.sin(x * 0.464) + rnd() * 0.8, 1.22);
    if (Math.sin(0.42 * x + 0.8) < 0.11) add(x, shore(x) - 0.55, 0.75);
  }
  for (let z = -15.56; z < 19; z += 0.744) add(24.94 + 1.1 * rnd(), z, 1.25);
  for (let x = -74; x < 74; x += 0.68 + rnd() * 1.13) {
    add(x, headwall(x) + rnd() * 0.81, 1.48 + rnd() * 1.47);
  }
  for (const channel of gorges) {
    for (let j = 1; j < channel.length; j++) {
      const [x, z, r] = channel[j - 1]!,
        [u, v, s] = channel[j]!;
      const len = Math.hypot(x - u, z - v);
      for (const side of [-1, 1])
        for (let t = 0; t < 1; t += (0.7 + rnd() * 1.33) / len) {
          const d = ((r + (s - r) * t + 0.55 + rnd() * 0.71) * side) / len;
          add(x + (u - x) * t + d * (v - z), z + (v - z) * t - d * (u - x), 0.79 + rnd() * 1.35);
        }
    }
  }
  return sites;
}
export const ridges = shelves().filter(({ x, z, w, d }) => !onWharf(x, z, 0.56 * Math.max(w, d) + 0.35));
