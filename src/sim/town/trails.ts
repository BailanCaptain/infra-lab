import type { Bounds } from "./fixtures";
import { footbridge } from "./world";
// Centreline endpoints and inset from the shader's full trail width, in metres.
// Count the transition at its midpoint for the plan survey and the overhead map.
export const sandRadius = (0.423 + 1.448) / 2;
export const trails = [
  [3.82, -2.53, 9.28, -12.73, 0.18],
  [4.38, 6, 4.803, 13, 0.24],
  [-3.68, -1.6, -3.68, 4.71, 0.31],
  [-3.66, -0.629, 0.49, -1.65, 0.42],
  [-4.01, 3.41, -0.98, 3.44, 0.48],
  [-1.88, 6.37, 4.56, 7.67, 0.49],
  [4.46, 7.63, 7.68, 7.43, 0.49],
  [7.68, 7.43, 9.29, 6.46, 0.57],
  [9.29, 6.46, 9.31, 4.47, 0.59],
  [9.31, 4.47, 8.88, 4.21, 0.59],
  [11.97, footbridge.z, 9.625, -3.97, 0.214],
  [9.61, -3.91, 5.21, -4.75, 0.583],
  [-14.34, 3.43, -4.1, 3.43, 0.445],
  [-25.2, 8.18, -14.33, 8.18, 0.3155],
  [-14.3, -5.37, -14.33, 9.63, 0.38],
  [11.96, footbridge.z, 19.81, 5.15, 0.29],
  [19.81, 5.15, 20.28, 15.88, 0.29],
  [4.56, 10.27, 13.77, 13.15, 0.28],
  [13.77, 13.15, 13.93, 15.88, 0.236],
  // Footpaths continue through the older fitted banks to the four adjoining terraces.
  [-14.44, -5.37, -14.46, -15, 0.3155],
  [-16.7, -18.1, -14.46, -15, 0.3155],
  [-14.46, -15, -14.63, -20.67, 0.3155],
  [5.21, -4.75, 6.46, -5.08, 0.3155],
  [6.46, -5.08, 6.83, -11.9, 0.3155],
  [6.83, -11.9, 5.81, -17.3, 0.3155],
  [19.64, 5.31, 23.71, 5.975, 0.3155],
  [23.71, 5.975, 27.3, 5.7, 0.3155],
  [5.05, 12.12, 5.12, 18.66, 0.3155],
  [5.12, 18.66, 4.71, 22.18, 0.3155],
] as const;

// Raised lawn at board level. Beds replace the planking, including
// beneath the two benches. Only the exposed turf counts in surveys.
export const beds: readonly Bounds[] = [
  [0.16, -2.4, 3.03, -1.352],
  [5.67, -2.4, 8.34, -1.352],
  [7.874, -1.352, 8.34, 1.14],
  [0.16, -0.704, 1.73, 0.39],
  [0.16, 2.74, 1.72, 4.22],
  [0.16, 4.22, 3.36, 5.92],
  [5.73, 5.64, 8.34, 5.92],
  [-8.99, 4.25, -6.26, 4.95],
  [-8.99, 4.95, -8.13, 6.52],
  [-8.99, 6.52, -5.12, 9.13],
  [-4.83, 8.12, -2.08, 9.13],
  [-3.07, 4.25, -2.08, 4.73],
  [-2.834, 4.73, -2.08, 5.215],
  [-2.48, 5.215, -2.08, 5.714],
];

const runs = trails.map(([x, z, u, v, inset]) => {
  const dx = u - x,
    dz = v - z;
  return { x, z, dx, dz, len2: dx * dx + dz * dz, r: sandRadius - inset };
});
// Signed offset from the transition midpoint, before the shader scatters
// the sand. A small positive allowance keeps the tall leaves on the verge.
export function onTrail(a: number, b: number, padding = 0) {
  for (const run of runs) {
    const { x, z, dx, dz, len2, r } = run;
    const t = Math.min(1, Math.max(0, ((a - x) * dx + (b - z) * dz) / len2));
    if ((a - x - dx * t) ** 2 + (b - z - dz * t) ** 2 <= (r + padding) ** 2) return true;
  }
  return false;
}
