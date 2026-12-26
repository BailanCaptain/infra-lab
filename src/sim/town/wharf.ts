import type { Bounds } from "./fixtures";

// The harbour and lighthouse use the same tide datum. These rectangles
// describe boards, not additional dry ground under the pier.
export const quays: readonly Bounds[] = [
  [-5.31, 30.12, -3.49, 34.29],
  [-8.73, 34.29, -3.49, 35.99],
  [23.73, 33.71, 25.59, 38.31],
];
export const dinghies = [
  { x: -7.03, z: 33.36, yaw: 0.119, scale: 1 },
  { x: 27.12, z: 36.69, yaw: 0.826, scale: 0.89 },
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
  [-5.24, 30.21, -5.24, 34.36, 3, true],
  [-3.56, 30.21, -3.56, 35.92, 4, true],
  [-8.66, 34.36, -5.24, 34.36, 2, false],
  [-8.66, 34.36, -8.66, 35.92, 1, true],
  [-8.66, 35.92, -3.56, 35.92, 3, true],
  [23.8, 33.78, 23.8, 38.24, 3, true],
  [25.52, 33.78, 25.52, 38.24, 3, false],
  [23.8, 38.24, 25.52, 38.24, 1, true],
] as const;
export const curb: Bounds[] = runners.map(([a, b, c, d]) => [a - 0.137, b - 0.137, c + 0.137, d + 0.137]);
