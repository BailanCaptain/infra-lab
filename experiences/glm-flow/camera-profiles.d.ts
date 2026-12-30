import type { Vector3 } from "three";

export interface CameraBounds3D {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly z0: number;
  readonly z1: number;
}

export const NATIVE_CAMERA_FOV: number;
export const QWEN_DEFAULT_DIR: Vector3;
export const GLM_WHOLE_DIR: Vector3;
export const GLM_LAYER_DIR: Vector3;
export const GLM_SUBVIEW_IN_DIR: Vector3;
export const GLM_SUBVIEW_OUT_DIR: Vector3;

export function disciplineGlmPoseDir(rawDir: readonly [number, number, number] | Vector3): Vector3;

export function solvePerspectiveSafeFit(opts: {
  camera: { fov?: number; aspect?: number };
  box: CameraBounds3D | null | undefined;
  dir: Vector3;
  uCenter?: number;
  vCenter?: number;
  uHalf?: number;
  vHalf?: number;
  minDistance?: number;
}): { position: Vector3; target: Vector3; distance: number };

export function syncPerspectiveClipPlanes(
  camera: { position: Vector3; near: number; far: number; updateProjectionMatrix(): void } | null,
  target: Vector3,
  sceneBounds: CameraBounds3D | null | undefined,
): void;

export function resolveTelephotoMinDistance(
  sceneBounds?: CameraBounds3D | null,
  fallbackMin?: number,
): number;

export function syncOrbitDistanceLimits(
  controls: { minDistance: number; maxDistance: number } | null,
  fitDistance: number,
  sceneBounds?: CameraBounds3D | null,
): void;
