// Metres, in the same order as the seeded geometry in terrain and forest.
// Share footprints with the route grid; changing the camera must not move barriers.
export const creekStones = [
  [-18.99, 3.03, 1.22, 0.82, 0.62],
  [-19.58, 3.39, 0.79, 0.65, 0.47],
  [-18.42, 3.13, 0.68, 0.53, 0.42],
  [-18.83, 4.68, 0.64, 0.48, 0.36],
  [-18.45, 9.46, 0.59, 0.72, 0.41],
  [-18.14, 10.09, 0.87, 0.91, 0.58],
  [-18.94, 10.63, 1.18, 1.04, 0.75],
  [-17.63, 11.36, 0.9, 0.78, 0.54],
  [-21.49, 6.49, 0.86, 0.51, 0.44],
  [-20.97, 8.6, 0.63, 0.72, 0.31],
  [-15.77, 5.03, 0.77, 0.54, 0.35],
  [-16.49, 9.49, 0.76, 0.73, 0.45],
  [-20.14, -5.05, 0.86, 0.73, 0.45],
  [-19.96, -4.5, 0.51, 0.55, 0.37],
  [-19.82, -1.17, 0.81, 0.72, 0.54],
  [-20.65, -0.98, 1.05, 0.83, 0.6],
  [-16.39, -6.36, 0.86, 0.73, 0.45],
  [13.57, 9.07, 1.31, 0.86, 0.61],
  [14.45, 9.42, 0.97, 0.67, 0.4],
  [12.31, 11.57, 0.86, 0.63, 0.46],
  [13.85, 12.22, 0.78, 0.77, 0.59],
  [14.25, 12.85, 0.58, 0.91, 0.41],
  [19.63, 14.62, 0.84, 0.76, 0.46],
  [21.74, 11.69, 1.17, 0.71, 0.54],
  [21.92, 12.41, 0.82, 0.63, 0.48],
] as const;
export const shelves = [
  [-8.06, -1, 1.28, 1.09, 1.82],
  [-7.19, 1, 1.61, 1.26, 1.92],
  [-6.51, -1, 1.42, 1.52, 1.79],
  [-5.88, 1, 1.39, 1.33, 1.81],
  [-5.31, -1, 1.47, 1.36, 1.59],
  [-4.88, 1, 1.76, 1.48, 1.72],
  [-4.18, -1, 1.47, 1.38, 1.21],
  [-3.89, 1, 1.29, 1.12, 1.18],
  [-3.12, -1, 1.54, 1.32, 1.024],
  [-3.08, 1, 1.03, 1.28, 0.981],
  [-2.34, -1, 1.01, 1.22, 0.754],
] as const;
export const ledges = [
  [-4.535, -2.287, 0.523, 0.741, 0.545, -0.51],
  [-12.257, -2.226, 2.59, 1.63, 1.311, 0.1],
  [-11.427, -1.195, 1.76, 1.343, 0.93, 0.08],
  [-10.124, -0.783, 1.07, 1.25, 0.597, 0.06],
  [-11.91, -0.189, 1.662, 1.076, 0.661, 0.065],
  [-7.37, -1.547, 0.719, 0.692, 0.498, 0.089],
  [-8.035, -1.425, 0.509, 0.362, 0.385, 0.059],
  [-10.35, -3.71, 2.66, 1.74, 1.53, 0.13],
  [-8.96, -3.65, 1.56, 1.28, 1.395, 0.12],
  [-9.88, -2.77, 1.75, 1.58, 1.28, 0.113],
  [-8.41, -2.75, 1.28, 1.64, 0.96, 0.182],
  [-7.94, -1.98, 1.26, 0.984, 0.697, 0.119],
  [-9.52, -1.831, 1.13, 1.124, 0.585, 0.14],
  [-3.58, -4.08, 1.63, 1.36, 1.314, 0.17],
  [-2.91, -3.81, 1.13, 1.16, 1.07, 0.14],
  [-2.44, -3.42, 0.97, 0.938, 0.775, 0.16],
  [-1.614, -3.01, 0.874, 0.813, 0.556, 0.118],
  [-7.57, -6.52, 0.769, 0.632, 1.533, 0.925],
  // Steep mid-waterfall drop stones (z in [-5.2..-3.2], waterLine drop > 0.28m) removed so water cascades cleanly.
  [-6.6, -2.02, 0.595, 0.933, 0.713, -0.04],
  [10.01, 4.391, 0.507, 0.646, 0.138, -0.74],
  [11.331, 4.364, 0.582, 0.577, 0.177, -0.723],
  [10.78, 4.348, 0.237, 0.271, 0.064, -0.61],
  [10.018, 5.28, 0.47, 0.71, -0.212, -0.823],
] as const;
export const groveTrees = [
  [-21.77, -4.98, 3.85],
  [-22.96, -0.18, 3.34],
  // Leave the two west channels visible beyond the tips of both crowns.
  [-22.98, 4.8, 3.01],
  [-23.2, 12.5, 3.2],
  [-11.78, 10.87, 3.024],
  [-10.22, 12.01, 3.56],
  [-12.11, 14.28, 4.47],
  [-7.69, 13.72, 3.36],
  [-3.11, 14.36, 4.1],
  [1.39, 12.72, 3.67],
  [0.26, 15.85, 4.62],
  [7.53, 15.89, 4.38],
  [9.71, 16.44, 3.36],
  [14.82, -4.3, 3.65],
  [18.72, -3.67, 4.11],
  [16.52, -0.4, 3.42],
  [21.64, 2.76, 4.61],
  [12.9, 6.84, 3.28],
  [16.35, 7.69, 3.2],
  [21.21, 9.38, 3.25],
] as const;

export type Bounds = readonly [west: number, north: number, east: number, south: number];
export function footprint(x: number, z: number, w: number, d: number): Bounds {
  return [x - w / 2, z - d / 2, x + w / 2, z + d / 2];
}

// Board edges and timber/stone bases, before clearance for the walker's body.
export const fixtures: Bounds[] = [
  // Two benches, inspection covers and the patch loom at #18.
  footprint(1.91, -1.994, 1.68, 0.478),
  footprint(6.72, -1.994, 1.68, 0.478),
  [5.3, 4.12, 7.4, 5.57],
  [7.59, 5.02, 8.2, 5.41],
  // Console, lock keeper's handwheel and downstream gates.
  footprint(-3.38, -2.144, 0.748, 0.559),
  [-16.36, -5.34, -15.97, -0.26],
  [-16.12, -3.46, -15.15, -2.32],
  [14.42, 11.34, 19.26, 13.58],
  footprint(19.67, 12.5, 0.35, 0.34),
  // Blossom terrace tables, chairs, sleeping cat and both lamp stands.
  footprint(-6.98, 5.57, 1.928, 0.95),
  footprint(-5.18, 5.73, 0.86, 0.39),
  footprint(-6.39, 7.53, 2.13, 0.766),
  footprint(-3.59, 7.53, 2.32, 0.95),
  footprint(-2.33, 4.58, 0.452, 0.439),
  footprint(-8.18, 8.42, 0.452, 0.439),
  // Waterside observer and tree trunks by pedestrian paths.
  [-14.75, 7.24, -14.29, 7.6],
  footprint(-15.58, 8.97, 0.29, 0.29),
  [-12.35, 5.25, -9.6, 9.8],
  [-0.46, -4.3, 0.6, -3.34],
  footprint(11.931, -4.922, 0.96, 1.14),
  // Act 1 study scroll table on #01 north bluestone forecourt.
  footprint(-36.8, -29.4, 1.5, 0.9),
];

// Collision footprints for the 8 Guild Pavilions (G1..G8), aligned 1:1 with pavilions.ts.
export const pavilionFootprints: readonly Bounds[] = [
  footprint(-31.0, -31.2, 2.4, 1.8), // G1
  footprint(9.1, -29.7, 1.6, 1.4), // G2
  footprint(29.1, -29.2, 2.4, 1.8), // G3
  footprint(28.6, -11.0, 2.4, 1.8), // G4
  footprint(4.5, 10.0, 1.5, 1.4), // G5
  footprint(-25.9, 24.4, 1.8, 0.75), // G6
  footprint(-5.6, 24.8, 2.0, 1.5), // G7
  footprint(29.6, 24.6, 1.4, 1.1), // G8
];

// Physical wall/plinth collision footprints for all 22 deduplicated open-meadow 3D HD-2D buildings & wonders
// (aligned 1:1 with STORYBOOK_LANDMARKS in storybookWorld.ts), plus 8 raised vegetable garden plots.
export const storybookLandmarkFootprints: readonly Bounds[] = [
  // Act 1 (2)
  footprint(-24.6, -31.2, 1.0, 0.9),
  footprint(-24.6, -27.2, 1.4, 1.1),
  // Act 2 (3)
  footprint(9.1, -24.1, 1.1, 0.9),
  footprint(12.5, -24.1, 1.0, 0.9),
  footprint(-6.6, -31.2, 1.1, 1.0),
  // Act 3 (2)
  footprint(24.4, -29.2, 1.4, 1.2),
  footprint(33.0, -29.2, 1.8, 1.4),
  // Act 4 (4)
  footprint(45.4, -2.6, 4.4, 3.0),
  footprint(46.2, -11.6, 1.8, 1.4),
  footprint(45.2, 1.6, 1.2, 1.0),
  footprint(45.2, 5.2, 1.6, 1.2),
  // Act 5 (4)
  footprint(9.5, 13.5, 1.3, 0.4),
  footprint(1.0, -10.5, 1.8, 1.4),
  footprint(0.5, -15.0, 1.6, 1.2),
  footprint(15.0, 6.0, 2.0, 1.6),
  // Act 6 (2)
  footprint(-44.8, 25.0, 1.8, 1.4),
  footprint(-44.6, 28.6, 0.9, 0.7),
  // Act 7 (3)
  footprint(-5.8, 29.8, 0.4, 0.35),
  footprint(-9.7, 24.8, 3.4, 2.3),
  footprint(-10.2, 29.6, 1.6, 1.2),
  // Act 8 (2)
  footprint(36.6, 24.8, 0.35, 0.35),
  footprint(34.2, 24.2, 1.0, 0.9),
  // 8 Sunny Raised Vegetable Gardens (1 beside each Act Enclave, |dx| <= 10.5m)
  footprint(-35.4, -31.8, 2.6, 1.8), // vg-a1
  footprint(-1.0, -20.2, 2.4, 1.6), // vg-a2
  footprint(23.8, -20.4, 2.4, 1.6), // vg-a3
  footprint(32.9, -13.6, 2.6, 1.8), // vg-a4
  footprint(0.7, 9.0, 2.6, 1.8), // vg-a5
  footprint(-26.4, 31.8, 2.6, 1.8), // vg-a6
  footprint(1.0, 33.8, 2.6, 1.8), // vg-a7
  footprint(31.2, 21.1, 2.6, 1.8), // vg-a8
];

// Single source of truth for Act 5 inner landings shared by world.ts and pavilions.ts without circular imports.
export const INNER_LANDING_COORDS = {
  17: [-1.9, -1.5],
  18: [3.5, -1.3],
  19: [4.9, 5.3],
  20: [-2.1, -1.7],
  21: [-1.3, 6.5],
  22: [12.9, 13.5],
} as const;

// Single source of truth for the 12 physical wooden crossroads signpost positions & collision bounds.
export const SIGNPOST_POSITIONS = {
  S1: [2.0, -4.0],
  S2: [-23.5, -24.1],
  S3: [6.4, -22.5],
  S4: [27.6, -21.6],
  S5: [30.4, 2.6],
  S6: [19.5, 4.5],
  S7: [5.2, -7.8],
  S8: [-26.5, 6.9],
  S9: [-30.8, 31.8],
  S10: [4.5, 18.5],
  S11: [-8.3, 28.5],
  S12: [19.5, 28.1],
} as const;

export const signpostFootprints: readonly Bounds[] = Object.values(SIGNPOST_POSITIONS).map(([x, z]) =>
  footprint(x, z, 0.34, 0.34),
);

export function seeded(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// Shared fault rings. Collision uses the projection of the rotated facets
// that are actually rendered, including their overhang, at both abutments.
export function rockRings(seed: number, flat = false, cobble = false) {
  const rnd = seeded(seed);
  const n = 6 + (seed % 3),
    phase = 0.19 + rnd() * 0.44;
  const profile = Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * (i + 0.21 * (rnd() - 0.5))) / n + phase;
    const edge = (flat ? 0.475 : 0.51) + rnd() * (flat ? 0.052 : 0.101);
    const fold = (q: number) => Math.sign(q) * Math.abs(q) ** (flat ? 0.58 : cobble ? 0.94 : 0.655);
    return { x: fold(Math.cos(a)) * edge, z: fold(Math.sin(a)) * edge, cut: rnd(), lean: rnd() - 0.5 };
  });
  function ring(y: number, scale: number, lean: number) {
    return profile.map((p) => {
      const depth = (flat ? 0.006 : 0.087) * p.lean;
      return [p.x * scale + p.lean * lean, y + depth, p.z * scale + (p.cut - 0.5) * lean] as const;
    });
  }
  return flat
    ? [ring(0, 1, 0), ring(0.78, 0.99, 0), ring(1, 0.894, 0.037)]
    : cobble
      ? [ring(0, 0.82, 0.04), ring(0.51, 1, 0.04), ring(0.82, 0.84, 0.04), ring(0.953, 0.53, 0.037)]
      : [ring(0, 1.032, 0.118), ring(0.47, 1, 0.124), ring(0.88, 0.963, 0.083), ring(0.981, 0.837, 0.059)];
}
const forms = Array.from({ length: 8 }, (_, j) => rockRings(71 + j).flat());
const random = seeded(425);
export const rockAngles = Array.from(
  { length: creekStones.length + shelves.length + ledges.length },
  () => (random() - 0.5) * 0.69,
);
export function rockBounds(i: number, x: number, z: number, width: number, depth: number): Bounds {
  const a = rockAngles[i]!,
    c = Math.cos(a),
    s = Math.sin(a);
  let l = x,
    r = x,
    n = z,
    b = z;
  for (const [u, , v] of forms[i % forms.length]!) {
    const xx = x + u * width * c + v * depth * s;
    const zz = z + v * depth * c - u * width * s;
    l = Math.min(l, xx);
    r = Math.max(r, xx);
    n = Math.min(n, zz);
    b = Math.max(b, zz);
  }
  return [l, n, r, b];
}
