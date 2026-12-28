// Pure geometry for the South Harbor main T-wharf (W8) and lighthouse jetty (W8b) in Act 8 (SE Bay).

import type { Bounds } from "./fixtures";

export const quays: readonly Bounds[] = [
  [22.09, 30.82, 23.91, 34.99],
  [18.67, 34.99, 23.91, 36.69],
  [34.93, 33.41, 36.79, 38.01],
];

export const dinghies = [
  { x: 20.37, z: 34.06, yaw: 0.119, scale: 1 },
  { x: 38.32, z: 36.39, yaw: 0.826, scale: 0.89 },
] as const;

export const plankRise = 0.032;

export function onWharf(x: number, z: number, margin = 0) {
  return (
    z >= 30 - margin &&
    quays.some(([a, b, c, d]) => x >= a - margin && x <= c + margin && z >= b - margin && z <= d + margin)
  );
}

// Outside rails, including the low timber lip at the boarding position.
export const runners = [
  [22.16, 30.91, 22.16, 35.06, 3, true],
  [23.84, 30.91, 23.84, 36.62, 4, true],
  [18.74, 35.06, 22.16, 35.06, 2, false],
  [18.74, 35.06, 18.74, 36.62, 1, true],
  [18.74, 36.62, 23.84, 36.62, 3, true],
  [35.0, 33.48, 35.0, 37.94, 3, true],
  [36.72, 33.48, 36.72, 37.94, 3, false],
  [35.0, 37.94, 36.72, 37.94, 1, true],
] as const;

export const curb: Bounds[] = runners.map(([a, b, c, d]) => [a - 0.137, b - 0.137, c + 0.137, d + 0.137]);
