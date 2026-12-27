// Metres in the same x,z frame as the original mill. Streams, path clearings,
// plant exclusion and the walking mask all read this plan.

import { type Bounds, footprint, seeded } from "./fixtures";
import { besideStand, conduits, sceneryMarkers } from "./markers";
import { curb, onWharf } from "./wharf";

export type Pin = readonly [x: number, z: number];
type Knot = readonly [x: number, z: number, r: number];
export const inner = (x: number, z: number) => Math.abs(x) <= 24 && z >= -16 && z <= 20;
export const dryBank = 0.226;
export const levels = { source: 2.84, bank: 0, forge: -1.36, bay: -2.52 } as const;
function ease(x: number) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}
export function ridge(x: number, z: number) {
  const grove = Math.max(0, Math.min(1, (-x - 1.8) / 3.35));
  return 1.413 * ease((-z - 2.46) / 3.04) * grove * Math.max(0, Math.min(1, (x + 14) / 3.2));
}
// The two seaward faces are deliberately different. A long, low spit
// shelters the lock on the west. The foundry side ends in a rocky sound.
function bight(x: number) {
  return (
    20.8 * ease((-x - 31) / 18) +
    22.1 * ease((x - 45) / 11) +
    5.8 * ease((x - 52) / 9) -
    6.7 * ease((-x - 54) / 11)
  );
}
const headwall = (x: number) => -39.05 + 0.78 * Math.sin(x * 0.39) + 0.53 * Math.cos(x * 0.76);
// Keep vertical rock strata and the crest of each cascade on the same
// contour as the ground. No cliffs cross a footpath or a wharf.
function highlands(x: number, z: number) {
  const north = headwall(x) - z;
  const flank = ease((Math.abs(x) - 46.7) / 3.3);
  const wall = -z - 10.35 - 3.63 * Math.cos(x * 0.37) - 0.67 * Math.cos(x * 1.37);
  return (
    2.76 * ease(north / 1.12) +
    1.98 * ease((north - 4.33 + Math.cos(x * 0.63)) / 1.22) +
    flank * (2.04 * ease(wall / 0.98) + (x < 0 ? 1.78 : 0) * ease((wall - 5) / 0.97))
  );
}
export function terrace(x: number, z: number) {
  // A level quay under the weight crates, then a descent to the rolling
  // mill. South of the upper road the drop ends before the overhead rail.
  const bench = ease((-z - 8.9) / 3.42) * (1 - ease((-z - 16) / 3));
  const east = (ease((x - 24) / 2.75) * (1 - bench) + ease((x - 28.18) / 1.34) * bench) * levels.forge;
  const floor = east + (levels.bay - east) * ease((z + bight(x) - 20) / 5.5);
  const start = floor + ridge(x, z);
  // Both abutments of the lock approach must be level, even where
  // the streams descend a terrace. The steeper part lies upstream.
  const ledge = 1 - ease((Math.abs(x + 20) - 3.1) / 2.5);
  const gate = -z - 16 - 2.69 * ease((x - 26) / 9);
  const ravine = 1 - ease((Math.abs(x - 15.15) - 2.27) / 4.04);
  const cataract = ease((Math.abs(x) - 37.5) / 7);
  const t = ease(
    (gate - 3.12 * ledge - 2.18 * ravine - 2.26 * cataract) /
      (6 - 3.12 * ledge - 4.99 * ravine - 4.42 * cataract),
  );
  // Both ends of the gorge bridge sit on the same shelf. The drop into
  // the millrace starts downstream of the southern rail, not under a shoe.
  const apron = ease((-z - 18.74) / 3.24) * (1 - ease((Math.abs(x - 34) - 4.3) / 3.25));
  return start + (levels.source - start) * (t + (1 - t) * apron) + highlands(x, z);
}
export function waterLine(x: number, z: number) {
  const y = terrace(x, z);
  // The existing eastern channel has a low sill before the three sluices.
  const lip = x > 11 && x < 22 && z >= 20 ? -0.368 * (1 - ease((z - 20) / 5)) : 0;
  return y + lip;
}
export const shore = (x: number) =>
  31.75 -
  bight(x) +
  0.95 * Math.sin(x * 0.324) +
  1.35 * Math.sin(x * 0.161 + 0.6) +
  4.93 * Math.exp(-((x - 6.15) ** 2) / 10.84) +
  4.13 * Math.exp(-((x - 12.9) ** 2) / 7.83) +
  3.41 * Math.exp(-((x - 24) ** 2) / 34) +
  3.12 * Math.exp(-((x + 27) ** 2) / 42);
const gorges: readonly (readonly Knot[])[] = [
  // The unbridged headrace cascades out of a cleft below the sampling
  // walk. Its terminal section matches the lake mesh at z = -16.
  [
    [15.06, -19.37, 0.71],
    [15.21, -18.27, 1.28],
    [15.15, -16, 1.35],
  ],
  [
    [-45, -42.7, 1.74],
    [-53.72, -35.65, 2.43],
    [-56.11, -31.18, 4.82],
    [-54.06, -25.49, 2.6],
    [-54.37, -20.08, 2.26],
    [-56.4, -14.7, 2.78],
    [-55.57, -7.3, 4.33],
    [-52.91, -2.66, 2.33],
    [-47.52, 2.31, 1.56],
    [-46.11, 7.1, 2.27],
    [-49.74, 14.7, 4.45],
  ],
  [
    [-1, -42, 1.1],
    [-8.2, -41.06, 1.83],
    [-15.23, -42.11, 2.09],
    [-20.9, -38.27, 2.92],
    [-26.73, -39.7, 1.65],
    [-33.86, -43, 2.41],
    [-45, -42.7, 1.74],
  ],
  [
    [23.7, -48, 2.32],
    [26.81, -37.15, 2.02],
    [32.87, -32.1, 5.49],
    [39.02, -31.58, 2.29],
    [43.82, -33.05, 2.62],
    [51.24, -29.87, 2.07],
    [55.64, -25.56, 3.66],
    [55.24, -19.46, 1.87],
    [53.49, -15.45, 1.65],
    [54.61, -9.66, 3.8],
    [52.47, -3.41, 2.13],
    [56.19, 3.6, 5.13],
    [54.86, 12.7, 3.7],
  ],
  [
    [32.82, -31.41, 1.51],
    [28.35, -26.8, 1.35],
  ],
  [
    [-45.94, -21.41, 1.04],
    [-45.89, -10.87, 1.12],
    [-48.91, -2.11, 1.23],
    [-50.11, -0.91, 1.76],
  ],
];
// Side races end under the sill of their machine. Leave the approach on
// the opposite bank dry, including the clearance around valves and desks.
const races: readonly (readonly Knot[])[] = [
  [
    [-36.93, -34.08, 1.03],
    [-37.63, -32.03, 1.29],
    [-39.2, -31.18, 1.22],
    [-40.93, -30.44, 1.15],
  ],
  [
    [-37.98, -32.11, 0.81],
    [-35.26, -31.43, 0.83],
  ],
  [
    [-30.2, -32.38, 0.86],
    [-29.58, -30.17, 1.12],
    [-29.86, -28.96, 1.19],
  ],
  [
    [-8.43, -32.21, 1.38],
    [-11.23, -32.86, 1.2],
    [-14.2, -32.84, 1.43],
  ],
  [
    [-7.25, -25.72, 0.83],
    [-5.55, -24.68, 0.59],
    [-2.82, -24.69, 1.25],
  ],
  [
    [0.16, -34.18, 0.809],
    [0.881, -33.39, 0.867],
    [1.961, -33.071, 1.084],
    [2.95, -32.932, 0.879],
    [4.157, -33.325, 1.075],
    [5.77, -34.1, 1.06],
  ],
  [
    [8.06, -33.34, 1.17],
    [5.77, -34.1, 1.06],
    [2.85, -33.47, 1.238],
    [2.87, -34.53, 1.34],
    [2.81, -36.1, 1.057],
    [1.33, -37.38, 0.89],
    [0.82, -39.78, 0.968],
  ],
  [
    [10.25, -29.15, 0.865],
    [9.11, -27.396, 0.728],
    [7.61, -26.489, 0.816],
    [6.37, -26.04, 1.617],
  ],
  [
    [15.96, -27.7, 0.93],
    [15.93, -26.46, 1.1],
    [15.44, -24.66, 1.19],
  ],
  [
    [23.58, -26.5, 1.15],
    [23.62, -24.16, 1.19],
  ],
  [
    [-33.22, -8.32, 0.838],
    [-31.62, -8.42, 1.262],
    [-30.51, -9.36, 1.181],
    [-30.16, -10.57, 0.781],
  ],
  [
    [-40.83, 2.98, 1.1],
    [-38.72, 4.12, 1.43],
    [-36.66, 4.74, 1.75],
    [-35.16, 4.8, 1.12],
  ],
  [
    [36.39, -18.36, 1.13],
    [38.83, -17.49, 1.14],
    [40.37, -17.53, 1.31],
  ],
  [
    [36.1, -3.71, 1.06],
    [38.41, -3.56, 0.69],
    [40.61, -3.31, 1.21],
  ],
  [
    [38.3, 7.26, 1.2],
    [36.87, 9.1, 1.49],
    [36.42, 11.55, 0.83],
    [36.38, 13.38, 0.87],
    [37.54, 16.08, 1.64],
  ],
  [
    [-14.08, 24.09, 0.81],
    [-12.49, 26.14, 1.19],
  ],
  [
    [2.822, 26.91, 0.846],
    [3.273, 27.542, 0.92],
    [4.57, 27.527, 0.842],
    [4.7, 26.94, 1.08],
    [5.87, 25.36, 0.79],
    [7.01, 23.91, 1.24],
    [10.34, 23.45, 0.82],
    [12.73, 22.77, 1.2],
    [18.67, 22.68, 0.92],
  ],
  // A small tidal basin collects the completed runs from the SLO floats.
  // Its outlet bends east, leaving the inspection path on the west bank.
  [
    [11.72, 28.53, 1.19],
    [11.81, 29.82, 1.516],
    [12.97, 31.14, 1.368],
    [14.28, 31.3, 0.79],
    [15.79, 30.92, 1.03],
  ],
  [
    [21.71, 27.91, 0.87],
    [23.05, 27.31, 0.827],
    [24.72, 28.17, 0.79],
    [26.86, 27.73, 0.941],
  ],
];
export const waterways: readonly (readonly Knot[])[] = [
  ...gorges,
  ...races,
  // The two main spring branches enter the lock and the mill respectively.
  [
    [-48, -52, 1.42],
    [-43, -38, 1.49],
    [-38, -35.4, 1.15],
    [-35, -33.5, 1.16],
    [-29, -32.45, 1.16],
    [-26, -29.8, 1.2],
    [-24, -26.2, 1.3],
    [-19.67, -22.8, 1.24],
    [-19.66, -16, 1.12],
  ],
  [
    [-39.8, -36.5, 1.22],
    [-46.3, -27, 1.38],
    [-46, -21.3, 1.12],
    [-41, -16.2, 1.12],
    [-39.7, -14.7, 1.31],
    [-39.7, -8.4, 1.66],
    [-39.11, -2.35, 1.4],
    [-36, 1.55, 1.19],
    [-24, 1.55, 1.034],
  ],
  [
    [-39.18, -2, 1.21],
    [-41.4, 3.45, 1.17],
    [-38.2, 11.9, 1.34],
    [-39.45, 18.15, 1.27],
    [-36, 22.6, 1.43],
    [-30.7, 27.72, 1.52],
    [-27, 36.5, 1.86],
  ],
  [
    [-1, -52, 1.32],
    [1, -40, 1.16],
    [-4.1, -35.85, 1.14],
    [-8, -30.6, 2.7],
    [-8.67, -24.1, 1.12],
    [-8.2, -20.7, 1.21],
    [-8.961, -16, 1.279],
  ],
  [
    [11.3, -52, 1.16],
    [7.08, -36.21, 1.06],
    [8.92, -30.63, 1.72],
    [15.7, -27.51, 1.46],
    [23.7, -26.62, 1.31],
    [29.3, -26.8, 1.38],
    [35.87, -21.61, 1.21],
    [36.5, -17.72, 1.28],
    [35.85, -11.6, 1.13],
    [36.1, -6.3, 1.13],
    [37.45, -1, 1.32],
    [38.4, 6, 3.53],
    [38, 11.92, 1.42],
    [37.3, 17.35, 3.42],
    [35, 22.54, 1.46],
    [31.52, 25.64, 1.35],
    [29.2, 33.42, 1.57],
  ],
  [
    [-20.379, 20, 1.247],
    [-19.4, 24.1, 1.3],
    [-20.3, 29.05, 1.31],
    [-17.5, 33, 2],
  ],
  [
    [19.199, 20, 1.252],
    [18.13, 23.42, 1.29],
    [17, 25.55, 1.24],
    [17, 29.01, 1.28],
    [16.43, 33.55, 2.31],
  ],
];
const mainPaths: readonly (readonly Pin[])[] = [
  [
    [-43.3, -34],
    [-42.7, -28.5],
    [-36, -27.55],
    [-32, -26.17],
    [-28.7, -26.58],
    [-25.2, -24],
    [-22.4, -18.1],
    [-16.7, -18.1],
    [-14.46, -15],
    [-14.44, -5.5],
  ],
  [
    [-32, -26.17],
    [-32, -35.72],
    [-25, -35.6],
    [-21, -31.42],
    [-18, -29.1],
    [-14.1, -29.65],
    [-11.6, -29],
    [-11.73, -22.1],
    [-4.1, -22.1],
    [0.32, -21.81],
    [6.95, -22.54],
    [15.7, -21.39],
    [23.68, -20.44],
    [25.07, -14.2],
    [24, -11.65],
  ],
  [
    [-22.4, -18.1],
    [-25.6, -14.6],
    [-30.24, -15.74],
    [-35.35, -14.7],
    [-36.63, -9.64],
    [-36, -5.7],
    [-32.74, -5.79],
    [-32.1, -1.76],
    [-32.1, 4.42],
    [-29, 7.16],
    [-28.15, 11.65],
    [-31.26, 18.65],
    [-26, 22.75],
    [-23.73, 27.51],
    [-16.51, 27.51],
    [-14, 29.2],
    [-10.12, 28.59],
    [-7.17, 27.36],
    [-6.8, 30],
    [-0.4, 30.22],
    [4.1, 29.06],
    [8.49, 29.3],
    [8.42, 26.8],
    [13, 25.49],
    [14, 27.18],
    [20.26, 27.18],
    [21.31, 24.69],
    [25.3, 24.86],
    [26.83, 21.28],
    [31.9, 20.2],
    [33, 17.62],
  ],
  [
    [-41.74, -14.6],
    [-36.5, -14.6],
  ],
  [
    [-14.46, -15],
    [-14.63, -20.67],
    [-16.88, -23.53],
    [-17.33, -29.12],
  ],
  [
    [6.46, -5.08],
    [6.83, -11.9],
    [5.81, -17.3],
    [6.95, -22.54],
  ],
  [
    [-4.1, -22.1],
    [-4.8, -29.2],
    [-0.41, -30.4],
    [3.83, -30.81],
    [5.4, -29],
  ],
  [
    [14.26, -22.48],
    [13.38, -26.3],
    [13.38, -31.9],
    [20.9, -33.1],
    [28.28, -31],
  ],
  [
    [19.64, 5.31],
    [23.71, 5.975],
    [27.3, 5.7],
    [31.77, 6.61],
    [30.9, 8.3],
    [32.88, 11.69],
    [33, 17.62],
  ],
  [
    [27.3, 5.7],
    [26.17, 1.18],
    [27.64, -4.5],
    [25.78, -7.41],
    [24, -11.65],
    [27.32, -11.1],
    [31.89, -10.23],
    [32.79, -7.56],
    [33.3, -5.92],
    [34.27, -1.05],
    [32.1, -0.16],
    [31.77, 1],
  ],
  [
    [31.89, -10.23],
    [33.19, -9],
    [39.6, -9],
    [40.57, -7.22],
    [44.55, -6.95],
    [45.92, -1.57],
    [43.96, 1.21],
    [42.98, 5.92],
    [44.03, 8.46],
    [41.31, 11.69],
    [32.88, 11.69],
  ],
  [
    [39.6, -9],
    [39.08, -14.59],
    [42.33, -14.33],
    [45.52, -13.7],
    [44.55, -6.95],
  ],
  [
    [41.31, 11.69],
    [42.47, 15.53],
    [45.55, 15.96],
    [42.6, 20.81],
    [37.46, 23.63],
    [36.96, 26.82],
    [26.98, 26.82],
    [26.8, 30],
    [21.91, 30.87],
  ],
  [
    [5.05, 12.12],
    [5.12, 18.66],
    [4.71, 22.18],
    [1, 25.7],
    [-0.4, 30.22],
  ],
  [
    [-25.2, -24.0],
    [-26.4, -22.19],
    [-28.6, -22.19],
  ],
];
// The gorge walk reaches the source above the foundry. The inspection
// path splits at the southern landing and follows the two tidal headlands.
const walks: readonly (readonly Pin[])[] = [
  [
    [22.66, -20.79],
    [26.78, -22.29],
    [30.64, -23],
    [37.42, -23],
    [39.34, -24.86],
    [42.4, -25.81],
    [45.33, -25.11],
    [47.72, -22.48],
  ],
  [
    [42.6, 20.81],
    [46.94, 21.04],
    [49, 21],
    [55.87, 21],
    [57.51, 20.06],
    [57.53, 17.52],
    [56.55, 14.39],
    [57.64, 11.45],
    [57.86, 8.38],
  ],
  [
    [55.87, 21],
    [55.52, 23.44],
    [56.28, 25.52],
    [55.04, 28.11],
  ],
  [
    [36.96, 26.82],
    [39.6, 27.65],
    [43.11, 26.05],
    [45.56, 26.65],
    [44.08, 30.35],
  ],
  [
    [-21.86, 27.45],
    [-24.63, 27.54],
    [-26.4, 29.95],
    [-26.75, 32.24],
  ],
  [
    [5.23, 29.88],
    [5.92, 31.68],
    [6.61, 32.95],
    [6.5, 34.51],
  ],
  [
    [6.61, 32.95],
    [9.3, 32.55],
    [10.54, 33.24],
  ],
];
export const roads = [...mainPaths, ...walks];

export const points = [
  [1, -40.02, -29.52],
  [2, -35.8, -30.71],
  [3, -29.84, -28.89],
  [4, -28.6, -24.4],
  [5, -8, -30.6],
  [6, -14.31, -32.82],
  [7, -14.07, -25.38],
  [8, -2.73, -24.67],
  [9, 2.82, -33.86],
  [10, 6.37, -26.04],
  [11, 15.8, -24.1],
  [12, 23.17, -23.38],
  [13, -39.7, -10.57],
  [14, -33.72, -8.32],
  [15, -29.34, -1.79],
  [16, -35.29, 4.8],
  [23, 26.51, -14.83],
  [24, 31.1, -13.52],
  [25, 40.55, -17.03],
  [26, 42.76, -10.71],
  [27, 28.41, -7.37],
  [28, 31.53, -3.54],
  [29, 40.82, -3.38],
  [30, 38.4, 6],
  [31, 31.06, 3.43],
  [32, 45.69, 3.91],
  [33, 29.61, 11.4],
  [34, 45.36, 12.61],
  [35, 37.3, 17.35],
  [36, -12.38, 26.47],
  [37, -3.69, 27.33],
  [38, 4.64, 26.74],
  [39, 11.78, 28.3],
  [40, 24.15, 28.05],
] as const;
export type Annex = (typeof points)[number][0];
export const attendants = [
  [2, "carver", "book", -33.76, -30.04],
  [5, "optician", "probe", -4.73, -29.61],
  [11, "sampler", "scale", 17.61, -23.46],
  [15, "timekeeper", "game", -27.45, -1.28],
  [28, "forgesmith", "probe", 33.6, -2.61],
  [35, "ferryman", "ferry", 33.09, 17.48],
  [37, "harbormaster", "scale", -1.48, 27.58],
  [40, "watchkeeper", "alert", 22.3, 29.63],
] as const;
// Position, rock height and optic scale are shared with the map and the
// probe. The lead light stands on the eastern spur above the other three.
export const lookout: readonly [x: number, z: number, rise: number, size: number][] = [
  [21.55, 28.04, 0.18, 1.067],
  [23.23, 27.39, 0.42, 1.137],
  [25.11, 28.52, 0.064, 0.972],
  [26.97, 27.69, 0.541, 1.222],
];
export const onWater = (n: number) => n === 5 || n === 13 || n === 30 || n === 35;
const walkIns: Partial<Record<Annex, Pin>> = {
  5: [-4, -28.4],
  9: [2.87, -30.92],
  13: [-36.45, -10.56],
  15: [-31.4, -2.63],
  16: [-32.7, 5.24],
  30: [33.72, 5.58],
  33: [32.7, 10.6],
  35: [33.1, 18.9],
  37: [-6.1, 28.55],
  39: [9, 28.9],
  40: [23.53, 30.55],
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
  base: terrace(x, z) + 0.24,
  rise: style !== "stone" ? 0.37 : 0.48,
});
export const passes = [
  pass(-32, -33, 4.9, "stone"),
  pass(-20, -18.1, 4.8, "rope"),
  pass(-8.56, -22.1, 4.41, "cedar"),
  pass(13.38, -28.55, 5.71, "stone"),
  pass(-39.7, -14.6, 4.82, "cedar"),
  pass(-32.1, 1.55, 4.44, "stone"),
  pass(35.87, -9, 4.6, "truss"),
  pass(38.04, 11.69, 5.72, "cedar"),
  pass(-20.02, 27.51, 4.72, "rope"),
  pass(17, 27.18, 4.84, "quay"),
  pass(31.47, 26.09, 5.27, "quay"),
  pass(33.96, -23, 6.83, "truss"),
  pass(51.94, 21, 6.87, "rope"),
];

// Short indexed segments avoid evaluating every hairpin for every grid
// point. Signed distance is negative in the water (or within the path).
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
// Shore-normal distances on both sides of the inlet keep the foam, lower
// beach, walk mask and high tide line registered on the same small island.
export const skerries: readonly Knot[] = [
  [57.66, 8.78, 2.06],
  [56.55, 12.41, 3.41],
  [57.86, 15.26, 2.68],
  [57.61, 17.52, 1.97],
  [56.7, 21.97, 3.68],
  [55.89, 25.43, 3.17],
  [54.13, 28.07, 2.18],
];
const island = ribbons([skerries], 11.25, 12);
export function seaDistance(x: number, z: number) {
  // A metre along z is much shorter than a metre across the beach at a
  // steep headland. Use the local shore normal in the surf zone.
  const raw = z - shore(x);
  const slope =
    Math.abs(raw) < 16 ? (shore(x + 0.5) - shore(x - 0.5)) * (1 - ease((Math.abs(raw) - 9) / 7)) : 0;
  const offshore = raw / Math.sqrt(1 + slope * slope);
  if (x < 40 || z < -5 || offshore < -4.25) return offshore;
  const shoal = island(x, z);
  return offshore - Math.max(0, offshore - shoal) * (1 - ease((shoal - 9) / 2.25));
}
// Wide golden flats alternate with short shingle edges where the rock
// meets the tide. The audit and the terrain shader share this waterline.
export function beachEdge(x: number, z: number, sea = seaDistance(x, z)) {
  if (sea < -5) return 3;
  const shelter =
    Math.sin(0.412 * x + 0.57 * z) +
    0.53 * Math.cos(0.78 * x - 0.37 * z) +
    0.41 * Math.sin(1.17 * x + 0.82 * z);
  const width = (x > 51 && z > 4 ? 1.22 : 1.51) + 0.91 * shelter;
  const harbour = 1 - ease((Math.abs(x - 5) - 12) / 6);
  const tidePool = ease((z - 34) / 2.2);
  return -sea - Math.max(0.05, width) * (1 - 0.91 * harbour * (1 - tidePool));
}

// Same centreline projection as the walking shore. A positive tangent
// always points downstream. The ocean field no longer clamps to the mill.
export function streamDirection(x: number, z: number, out: { x: number; z: number }) {
  out.x = -0.12;
  out.z = -0.42;
  const bank = river(x, z, out);
  const sea = ease((z - shore(x) + 1) / 4);
  const outgoing = bank > 0.92 ? 0 : 1 - sea;
  out.x = out.x * outgoing - 0.16 * sea;
  out.z = out.z * outgoing - 0.48 * sea;
  return out;
}
// Keep leaves outside the full shoulder. The sand strip occupies the
// centre of the trail, with a short verge of grass between it and trees.
export const pathRadius = 0.55;
const trail = (lines: readonly (readonly Pin[])[]) =>
  ribbons(lines.map((line) => line.map(([x, z]) => [x, z, 0.62])));
const mainRoute = trail(mainPaths);
const inspection = trail(walks);
export const pathDistance = trail(roads);
export function sandEdge(x: number, z: number) {
  // A grass shoulder grows back between the quay flags and the path.
  // The narrowest strand still has 0.84 m of sand plus the grass verge.
  const quay = ease((z - 22) / 4) * (1 - ease((Math.abs(x) - 7) / 7));
  const taper = isFoundry(x, z) ? 0.044 : 0.091 * quay + 0.039 * ease((z - 29) / 3) * quay;
  return pathDistance(x, z) + 0.62 - pathRadius + taper;
}
// Short lengths of paving tie equipment to its work area. They use the
// height field of the walk itself, so there are no extra steps at the edges.
const tramway = ribbons([
  [
    [26.1, -14.3, 0.91],
    [28.66, -13.78, 0.31],
    [31.05, -13.6, 1.18],
  ],
  [
    [40.68, -16.98, 1.18],
    [41.86, -14.24, 0.22],
    [42.78, -10.87, 0.84],
  ],
  [
    [28.32, -7.26, 1.52],
    [29.12, -5.85, 0.55],
    [31.66, -3.56, 1.71],
    [33.53, -2.67, 0.64],
  ],
  [
    [39.33, -3.33, 0.73],
    [40.81, -3.27, 1.66],
    [42.59, -2.48, 0.92],
  ],
]);
const causeway = ribbons([
  [
    [-32.65, -9.49, 0.62],
    [-33.36, -8.48, 1.76],
    [-34.28, -7.93, 1.25],
  ],
  [
    [-30.5, -0.76, 0.81],
    [-29.49, -1.72, 1.76],
    [-27.1, -1.27, 0.76],
  ],
  [
    [33.12, 17.5, 0.46],
    [34.32, 17.54, 1.46],
  ],
  [
    [40.12, 19.2, 0.87],
    [40.38, 16.88, 1.29],
    [41.35, 16.83, 0.58],
  ],
  [
    [-12.46, 26.4, 1.68],
    [-10.08, 26.94, 0.72],
    [-8.44, 26.39, 0.64],
  ],
  [
    [-6.56, 27.01, 0.49],
    [-3.69, 27.61, 1.68],
    [-4.38, 29.62, 0.48],
  ],
  [
    [4.03, 26.98, 1.5],
    [6.07, 27.22, 0.61],
  ],
  [
    [10.48, 28.1, 1.14],
    [11.71, 28.29, 1.71],
    [13.99, 28.55, 0.53],
  ],
  [
    [20.47, 28.68, 0.91],
    [23.31, 28.33, 1.66],
    [26.95, 28.26, 1.51],
    [28.2, 27.42, 0.62],
  ],
  [
    [24.92, 28.11, 0.97],
    [24.86, 33.81, 0.61],
  ],
]);
type PavingBox = { x: number; z: number; hx: number; hz: number; r: number };
function roundedBoxSdf(dx: number, dz: number, hx: number, hz: number, r: number): number {
  const qx = Math.abs(dx) - (hx - r);
  const qz = Math.abs(dz) - (hz - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r;
}

// Seamless terrain-shader bluestone pads for all outer dry workshops & outer Guild Bookhouse plazas.
const outerGuildPlazas: readonly PavingBox[] = [
  { x: -35.2, z: -22.75, hx: 2.15, hz: 2.05, r: 0.36 }, // G1
  { x: 1.5, z: -27.4, hx: 1.9, hz: 1.85, r: 0.34 }, // G2
  { x: 19.0, z: -31.95, hx: 2.15, hz: 2.05, r: 0.36 }, // G3
  { x: -25.0, z: -3.85, hx: 2.15, hz: 2.05, r: 0.36 }, // G4
  { x: 45.5, z: -14.35, hx: 2.2, hz: 2.05, r: 0.36 }, // G6
  { x: 45.0, z: 16.3, hx: 2.2, hz: 2.05, r: 0.36 }, // G7
  { x: 6.5, z: 31.3, hx: 2.2, hz: 2.05, r: 0.36 }, // G8
];

// Seamless rounded bluestone/copper pads under & in front of outer dry STORYBOOK_LANDMARKS architecture.
const outerLandmarkPads: readonly PavingBox[] = [
  { x: -39.0, z: -22.8, hx: 1.38, hz: 1.18, r: 0.24 }, // sb-a1-bench
  { x: -39.8, z: -25.5, hx: 1.18, hz: 0.88, r: 0.22 }, // Act 1 study_scroll_table forecourt
  { x: -1.6, z: -29.0, hx: 1.48, hz: 1.28, r: 0.28 }, // sb-a2-dome
  { x: 1.5, z: -23.1, hx: 1.22, hz: 1.08, r: 0.26 }, // sb-a2-fountain
  { x: 22.6, z: -32.6, hx: 1.42, hz: 1.22, r: 0.26 }, // sb-a3-pergola
  { x: -25.5, z: 15.85, hx: 2.58, hz: 2.02, r: 0.34 }, // sb-a4-cabin-1
  { x: -25.0, z: -9.5, hx: 1.38, hz: 1.18, r: 0.24 }, // sb-a4-bench
  { x: -30.5, z: 7.5, hx: 1.42, hz: 1.22, r: 0.26 }, // sb-a4-pergola
  { x: 46.0, z: -4.15, hx: 2.55, hz: 1.98, r: 0.34 }, // sb-a6-smithy
  { x: 46.8, z: -7.6, hx: 1.38, hz: 1.18, r: 0.24 }, // sb-a6-anvil-1
  { x: 46.0, z: 8.8, hx: 2.08, hz: 1.82, r: 0.32 }, // sb-a7-pav-1
  { x: 42.5, z: 28.85, hx: 2.55, hz: 1.98, r: 0.34 }, // sb-a7-boathouse
  { x: 30.5, z: 16.0, hx: 1.32, hz: 1.12, r: 0.24 }, // sb-a7-cart
  { x: -8.0, z: 26.5, hx: 1.32, hz: 1.18, r: 0.24 }, // sb-a8-scope
];

const pavingBoxes: readonly PavingBox[] = [
  ...plots
    .filter((p) => !onWater(p.n) && !inner(p.x, p.z))
    .map((p) => ({
      x: p.x,
      z: p.z,
      hx: p.width * 0.5 + 0.42,
      hz: p.depth * 0.5 + 0.42,
      r: 0.28,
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

// Seamless courtyard bluestone walkways tying each Act's gate -> bookhouse -> workshops -> landing.
const courtyardWalks = ribbons(
  [
    // Welcome tongues from every outer dry workshop to its landing
    ...plots
      .filter((p) => !onWater(p.n) && !inner(p.x, p.z))
      .map((p): readonly Knot[] => [
        [p.x, p.z, 0.58],
        [p.landing[0], p.landing[1], 0.58],
      ]),
    // Act 1 Northwoods courtyard flagstones (gate -> #04 -> G1 -> #01/#02/#03)
    [
      [-39.9, -27.3, 0.56],
      [-35.8, -28.0, 0.56],
      [-32.0, -26.4, 0.56],
      [-29.8, -26.7, 0.56],
    ],
    [
      [-39.8, -25.5, 0.56],
      [-40.0, -27.3, 0.56],
    ],
    [
      [-35.2, -21.3, 0.56],
      [-35.8, -26.6, 0.54],
    ],
    [
      [-25.2, -24.0, 0.54],
      [-26.4, -22.2, 0.54],
      [-28.6, -22.2, 0.56],
    ],
    // Act 2 Mirror Observatory courtyard flagstones
    [
      [-15.2, -21.4, 0.54],
      [-14.1, -25.0, 0.54],
      [-11.7, -23.5, 0.54],
      [-2.8, -22.6, 0.54],
    ],
    [
      [1.5, -25.8, 0.56],
      [1.5, -22.2, 0.54],
    ],
    // Act 3 Bamboo Shoal courtyard flagstones
    [
      [15.8, -22.0, 0.56],
      [19.2, -21.2, 0.56],
      [23.1, -21.3, 0.56],
    ],
    [
      [19.0, -30.2, 0.56],
      [19.0, -32.6, 0.56],
      [22.8, -32.8, 0.54],
    ],
    // Act 4 West Gorge boardwalk/flagstone links
    [
      [-25.0, -2.2, 0.56],
      [-29.0, -1.8, 0.56],
      [-32.1, -1.8, 0.54],
    ],
    // Act 6 East Copper Foundry lanes
    [
      [26.6, -12.6, 0.56],
      [31.2, -11.4, 0.56],
      [39.8, -13.8, 0.56],
      [45.5, -12.6, 0.56],
    ],
    // Act 7 Delta courtyard flagstones
    [
      [25.4, 5.8, 0.54],
      [30.9, 5.8, 0.54],
      [32.9, 11.6, 0.54],
      [33.1, 17.6, 0.54],
    ],
    [
      [45.0, 14.9, 0.56],
      [45.4, 12.6, 0.54],
    ],
    // Act 8 South Bay harbor promenade & G8 lighthouse plaza
    [
      [1.85, 29.64, 0.58],
      [4.2, 29.8, 0.58],
      [6.5, 29.9, 0.58],
    ],
  ],
  2.4,
  6,
);

export function pavingDistance(x: number, z: number) {
  let d = isFoundry(x, z) ? tramway(x, z) : causeway(x, z);
  const walkD = courtyardWalks(x, z);
  if (walkD < d) d = walkD;
  const nearBoxes = pavingBoxBins.get(Math.floor(x / 4) + 128 * Math.floor(z / 4));
  if (nearBoxes) {
    for (const box of nearBoxes) {
      const bd = roundedBoxSdf(x - box.x, z - box.z, box.hx, box.hz, box.r);
      if (bd < d) d = bd;
    }
  }
  return d;
}
export const isFoundry = (x: number, z: number) => x > 22 && z < -0.8 && z > -20;
export function bank(x: number, z: number) {
  const d = river(x, z);
  // Fix the entrances at the old canal seam, let the free banks meander.
  const edge = ease(Math.max(Math.abs(x) - 24, -16 - z, z - 20) / 1.35);
  const curl =
    0.086 * Math.sin(0.87 * x + 0.96 * z) +
    0.071 * Math.cos(2.21 * x - 1.88 * z) +
    0.044 * Math.sin(5.03 * z + 3.87 * x);
  const mainland = Math.min(shore(x) - z, d + curl * edge);
  return x > 51 && z > 4 ? Math.max(mainland, -island(x, z)) : mainland;
}
export function land(x: number, z: number) {
  const y = terrace(x, z);
  return y + dryBank;
}
export const podium = (p: Plot) => p.y + dryBank;
// Timber and copper stores sit beside their workshops. Rest stops and
// low lamps occupy the same footprints for collision, survey and both maps.
const layBys = [
  ["timber", -37.85, -26.35],
  ["bench", -17.76, -30.8],
  ["lamp", -0.6, -26],
  ["lamp", 9.8, -24.35],
  ["lamp", -29.3, -5.82],
  ["bench", -32.4, 6.95],
  ["desk", -27.6, 26.15],
  ["copper", 46.25, -8.15],
  ["lamp", 29.36, -5.5],
  ["lamp", 33.1, -11.13],
  ["lamp", 39.19, -25.75],
  ["lamp", 43.1, 12.2],
  ["lamp", 27.45, 10.58],
  ["bench", 42.05, 16.93],
  ["lamp", 56.25, 10.45],
  ["lamp", 56.9, 23.76],
  ["lamp", -9.65, 27.4],
  ["lamp", -1.3, 28.95],
  ["lamp", 4.35, 30.04],
  ["desk", 5.05, 33.63],
  ["lamp", 39.38, 28.51],
  ["lamp", 20.3, 31],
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
export const obstructions: Bounds[] = [
  ...curb,
  ...stops.map(({ x, z, width, depth }) => footprint(x, z, width, depth)),
  ...[-1, 1].map((side) => footprint(37.3 + 2.799 * side, 17.42, 0.879, 2.414)),
  ...[-1, 1].map((side) => footprint(37.3 + 3.497 * side, 17.396, 0.539, 0.839)),
  footprint(40.102, 19.109, 0.879, 1.135),
  ...plots.filter((p) => !onWater(p.n)).map((p) => footprint(p.x, p.z, p.width, p.depth)),
  ...attendants.map(([, , , x, z]) => footprint(x, z, 0.77, 0.49)),
  ...lookout.map(([x, z]) => footprint(x, z, 1.69, 1.52)),
];
export function passage(x: number, z: number) {
  return (
    (z < -5 && (Math.abs(x + 14.54) < 1.09 || Math.abs(x - 6.68) < 1.16)) ||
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
    (Math.abs(x - 40.1) < 0.44 + margin && Math.abs(z - 19.11) < 0.57 + margin) ||
    plots.some(
      (p) =>
        (Math.abs(x - p.x) < (p.n === 35 ? 3.37 : p.n === 30 ? 3 : p.n === 5 ? 2.21 : p.width / 2) + margin &&
          Math.abs(z - p.z) < (p.n === 30 ? 3 : p.n === 5 || p.n === 13 ? 2.28 : p.depth / 2) + margin) ||
        Math.hypot(x - p.landing[0], z - p.landing[1]) < margin + 0.4,
    ) ||
    attendants.some(([, , , a, b]) => Math.hypot(x - a, z - b) < margin + 0.38)
  );
}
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
        (a > 51 && b > 4) ||
        (a > 2 && a < 15 && b > 31) ||
        bank(a, b) < 0.49 ||
        nearBridge(a, b, 2.44) ||
        mainRoute(a, b) < 1.39 ||
        nearPlot(a, b, 2.09) ||
        nearPlot(a, b - h * 0.67, 1.65) ||
        besideStand(a, b, 0.74) ||
        sceneryMarkers.some(({ landing: [x, z] }) => Math.abs(x - a) < 1 && Math.abs(z - b) < 1)
      )
        continue;
      if (
        attendants.some(
          ([, , , x, z]) => Math.abs(a - x) < h * 0.699 + 0.55 && b > z - 0.52 && b < z + h * 1.65,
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
  // The large crowns leave the inspection lanes clear. These smaller
  // shore trees fit the gaps behind the instruments and between landings.
  // Keep them in the same inventory as the forest for collision and L3.
  for (const [x, z, h, type] of [
    [-0.12, -36.25, 2.2, 0.92],
    [-22.84, -35.36, 2.43, 0.53],
    [-8.41, -34.46, 1.99, 0.58],
    [-39.35, -33.96, 2.78, 0.79],
    [-3.38, -33.44, 2.61, 0.98],
    [5.53, -32.04, 2.03, 0.05],
    [16.16, -29.79, 2.55, 0.72],
    [26.36, -28.55, 2.63, 0.51],
    [10.45, -27.53, 1.94, 0.15],
    [-43.85, -26.77, 2.36, 0.99],
    [19.62, -24.96, 2.4, 0.19],
    [-18.2, -24.01, 2.36, 0.13],
    [11.28, -23.38, 2.22, 0.22],
    [-41.1, -22.3, 1.9, 0.96],
    [38.1, -19.35, 2.21, 0.28],
    [-44.34, -15.26, 2.49, 0.85],
    [-42.74, -10.9, 1.96, 0.63],
    [-41.44, -4.81, 2.04, 0.32],
    [-38.36, 2.13, 1.85, 0.58],
    [-28.44, 3.39, 2.71, 0.9],
    [-37.01, 10.03, 2.11, 0.88],
    [-17.44, 24.32, 2.3, 0.71],
    [12.09, 24.48, 2.66, 0.31],
    [37.57, -13.53, 1.5, 0.68],
    [29.65, -9.27, 1.44, 0.52],
    [37.73, -6.38, 2.11, 0.03],
    [35.05, -4.42, 1.51, 0.39],
    [29.56, -0.07, 1.55, 0.68],
    [26.22, 7.05, 1.84, 0.29],
    [37.62, 22.35, 1.97, 0.37],
    [27.71, 31.56, 1.77, 0.43],
  ] as const)
    trees.push({ x, z, h, type, sapling: true });
  return trees.filter((t) => inspection(t.x, t.z) > 0.53);
}
export const trees = woods();

// Use the supplied crowns to continue the forest beyond the walking
// limits. Separate seeds preserve every tree along the navigable edge.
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

// Outcrops follow the fall lines on the three scarps. Avoid all the pier
// landings and keep the same conservative footprint for the walking mask.
function shelves() {
  const rnd = seeded(518);
  const sites: { x: number; z: number; w: number; d: number; h: number }[] = [];
  function add(x: number, z: number, size: number) {
    const w = (0.69 + 0.71 * rnd()) * size,
      d = (0.57 + 0.59 * rnd()) * size;
    // Consume a constant number of samples per candidate. Moving a marker
    // must not move all the boulders further down the valley.
    const r = Math.max(w, d) * 0.56;
    const h = 0.35 + 0.687 * size * rnd();
    if (
      inner(x, z) ||
      nearBridge(x, z, w * 0.65 + 0.49) ||
      nearPlot(x, z, w * 0.65 + 0.47) ||
      pathDistance(x, z) < w * 0.56 + 0.31 ||
      bank(x, z) < -0.19 ||
      besideStand(x, z, r + 0.32) ||
      sceneryMarkers.some(({ landing: [a, b] }) => Math.abs(x - a) < r + 0.82 && Math.abs(z - b) < r + 0.82)
    )
      return;
    if (trees.some((t) => Math.abs(t.x - x) < w * 0.59 && Math.abs(t.z - z) < d * 0.59)) return;
    sites.push({ x, z, w, d, h });
  }
  for (let x = -49; x < 50; x += 0.66 + rnd() * 0.51) {
    add(x, -18.73 + 0.47 * Math.cos(x * 0.351) + rnd() * 0.851, 1.48);
    add(x + 0.7, -19.9 + 0.47 * Math.cos(x * 0.351) + rnd() * 0.638, 1.35);
    add(x, 22.55 + 0.77 * Math.sin(x * 0.464) + rnd() * 0.917, 1.27);
    if (Math.sin(0.42 * x + 0.8) < 0.11) add(x, shore(x) - 0.07, 0.799);
  }
  for (let z = -15.56; z < 19; z += 0.744) add(24.94 + 1.26 * rnd(), z, 1.3);
  for (let x = -74; x < 74; x += 0.68 + rnd() * 1.13) {
    add(x, headwall(x) + rnd() * 0.81, 1.48 + rnd() * 1.47);
    if (Math.abs(x) < 33) continue;
    const cap = shore(x);
    if (Math.sin(x * 0.64 - 1.4) > -0.32) {
      add(x, cap - 0.95, 1.22 + rnd() * 1.12);
      add(x - 0.42, cap + 0.06, 0.63 + rnd() * 0.77);
    }
  }
  for (const channel of gorges) {
    for (let j = 1; j < channel.length; j++) {
      const [x, z, r] = channel[j - 1]!,
        [u, v, s] = channel[j]!;
      const len = Math.hypot(x - u, z - v);
      for (const side of [-1, 1])
        for (let t = 0; t < 1; t += (0.7 + rnd() * 1.33) / len) {
          const d = ((r + (s - r) * t + 0.22 + rnd() * 0.71) * side) / len;
          add(x + (u - x) * t + d * (v - z), z + (v - z) * t - d * (u - x), 0.79 + rnd() * 1.55);
        }
    }
  }
  // Windward teeth shelter two open sand spits on the leeward side.
  for (const [x, z, s] of [
    [4.06, 36.18, 1.08],
    [4.96, 37.02, 1.47],
    [6.85, 38.1, 0.84],
    [9.46, 35.24, 0.84],
    [10.02, 34.85, 1.05],
    [14.53, 34.12, 1.15],
    [54.54, 10.21, 1.21],
    [53.86, 11.33, 0.72],
    [53.42, 12.68, 0.83],
    [56.19, 16.88, 1.13],
    [55.93, 17.84, 0.82],
    [55.23, 19.23, 0.67],
    [59.67, 19.61, 0.73],
    [59.81, 21.55, 1.03],
    [59.9, 22.66, 0.81],
    [53.24, 24.03, 0.86],
    [52.29, 27.12, 1.29],
    [52.31, 28.54, 1.12],
  ] as const)
    add(x, z, s);
  return sites;
}
export const ridges = shelves().filter(({ x, z, w, d }) => !onWharf(x, z, 0.56 * Math.max(w, d) + 0.16));
