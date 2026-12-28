import { cos, east, height, type Point, point, sin, south, UNIT } from "../../sim/town/world";
import type { View } from "./camera";

// Radar covers 44m x 33m around the player (~3.8 px/m on a 168x126 canvas).
export const RADAR_SPAN_X_M = 44;
export const RADAR_SPAN_Z_M = 33;

function projectedYToGroundZ(x: number, targetProjZ: number): number {
  const f = (z: number) => z * sin - height(x, z) * cos - targetProjZ;
  const zMin = -48;
  const zMax = 48;
  const steps = 48;
  const dz = (zMax - zMin) / steps;
  const approxZ = targetProjZ / sin;
  let bestLo = zMin;
  let bestHi = zMax;
  let bestDist = Infinity;
  let prevZ = zMin;
  let prevF = f(prevZ);
  for (let i = 1; i <= steps; i++) {
    const curZ = zMin + i * dz;
    const curF = f(curZ);
    if ((prevF <= 0 && curF >= 0) || (prevF >= 0 && curF <= 0)) {
      const midDist = Math.abs(0.5 * (prevZ + curZ) - approxZ);
      if (midDist < bestDist) {
        bestDist = midDist;
        bestLo = prevZ;
        bestHi = curZ;
      }
    }
    prevZ = curZ;
    prevF = curF;
  }
  if (!Number.isFinite(bestDist)) {
    return Math.max(zMin, Math.min(zMax, approxZ));
  }
  let lo = bestLo;
  let hi = bestHi;
  let fLo = f(lo);
  for (let i = 0; i < 20; i++) {
    const mid = 0.5 * (lo + hi);
    const fMid = f(mid);
    if (Math.abs(fMid) < 1e-5) return mid;
    if ((fLo <= 0 && fMid <= 0) || (fLo >= 0 && fMid >= 0)) {
      lo = mid;
      fLo = fMid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

/**
 * Invert the 53° orthographic screen-plane camera `View` (`projZ = z * sin - height(x, z) * cos`)
 * back into true ground-plane metres `(centerX, centerZ, spanXMetres, spanZMetres)` for top-down radar drawing.
 */
export function resolveMinimapViewportGroundBox(view: View): {
  centerX: number;
  centerZ: number;
  spanXMetres: number;
  spanZMetres: number;
} {
  const safeZ = Math.max(1e-6, view.z);
  const centerX = east({ x: view.x + view.w / (2 * safeZ), y: view.y });
  const projTop = south({ x: view.x, y: view.y });
  const projBot = south({ x: view.x, y: view.y + view.h / safeZ });
  const zTop = projectedYToGroundZ(centerX, projTop);
  const zBot = projectedYToGroundZ(centerX, projBot);
  return {
    centerX,
    centerZ: 0.5 * (zTop + zBot),
    spanXMetres: view.w / (safeZ * UNIT),
    spanZMetres: Math.max(0.5, zBot - zTop),
  };
}

export function radarPixelToWorld(
  px: number,
  py: number,
  width: number,
  height: number,
  heroX: number,
  heroZ: number,
): Point {
  const normX = px / Math.max(1, width) - 0.5;
  const normZ = py / Math.max(1, height) - 0.5;
  return point(heroX + normX * RADAR_SPAN_X_M, heroZ + normZ * RADAR_SPAN_Z_M);
}
