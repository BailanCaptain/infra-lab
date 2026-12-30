// Unified Silicon Monograph ultra-telephoto camera profiles & closed-form perspective fit solver
// shared across native `/#/model` 3D stages (`glm-flow` & `qwen-flow`).
import * as THREE from 'three';

/**
 * Telephoto 8° vertical FOV eliminates >90% of wide-angle trapezoid/keystone splay (<2.5% depth
 * magnification spread) while preserving `PerspectiveCamera` compatibility with `flow-look.js`
 * (`ppu` & frustum culling) and smooth logarithmic zoom transitions in `play.js`.
 */
export const NATIVE_CAMERA_FOV = 8;

export const QWEN_DEFAULT_DIR = new THREE.Vector3(0.19, 0.14, 1).normalize();
export const GLM_WHOLE_DIR = new THREE.Vector3(0.17, 0.13, 1).normalize();
export const GLM_LAYER_DIR = new THREE.Vector3(0.2, 0.15, 1).normalize();
export const GLM_SUBVIEW_IN_DIR = new THREE.Vector3(0.22, 0.17, 1).normalize();
export const GLM_SUBVIEW_OUT_DIR = new THREE.Vector3(0.2, 0.15, 1).normalize();

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const _n = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();

/**
 * Gently disciplines GLM segment playback `dir` vectors into the Monograph low-tilt envelope
 * (combined frontal deviation `<= 17.8° < 18°`) while preserving exact left/right sign
 * (so `#dotcard` side clearance stays intact) and relative over-the-shoulder slab visibility.
 */
export function disciplineGlmPoseDir(rawDir) {
  const rx = Array.isArray(rawDir) ? rawDir[0] : rawDir.x;
  const ry = Array.isArray(rawDir) ? rawDir[1] : rawDir.y;
  const rz = Math.max(0.25, Array.isArray(rawDir) ? rawDir[2] : rawDir.z);
  let nx = THREE.MathUtils.clamp((rx / rz) * 0.68, -0.24, 0.24);
  let ny = THREE.MathUtils.clamp((ry / rz) * 0.62, 0.11, 0.31);
  const maxTan = Math.tan(THREE.MathUtils.degToRad(17.8));
  const h = Math.hypot(nx, ny);
  if (h > maxTan) {
    const scale = maxTan / h;
    nx *= scale;
    ny *= scale;
  }
  return new THREE.Vector3(nx, ny, 1).normalize();
}

/**
 * Closed-form off-axis perspective safe-rectangle solver (O(8), zero iterations).
 * Solves exact minimum camera distance `d` and `(R, U)` target offset so box center `c` projects
 * to `(uCenter, vCenter)` in NDC `[-1, 1]^2` while all 8 corners of `box` lie strictly inside
 * `[uCenter - uHalf, uCenter + uHalf] x [vCenter - vHalf, vCenter + vHalf]`.
 */
export function solvePerspectiveSafeFit({
  camera,
  box,
  dir,
  uCenter = 0,
  vCenter = 0,
  uHalf = 0.88,
  vHalf = 0.88,
  minDistance = 16,
}) {
  const safeBox =
    box && [box.x0, box.x1, box.y0, box.y1, box.z0, box.z1].every(Number.isFinite)
      ? box
      : { x0: -1, x1: 1, y0: -1, y1: 1, z0: -1, z1: 1 };
  const cx = (safeBox.x0 + safeBox.x1) * 0.5;
  const cy = (safeBox.y0 + safeBox.y1) * 0.5;
  const cz = (safeBox.z0 + safeBox.z1) * 0.5;

  _n.copy(dir).normalize();
  if (Math.abs(_n.dot(WORLD_UP)) > 0.999) {
    _r.set(1, 0, 0);
  } else {
    _r.crossVectors(WORLD_UP, _n).normalize();
  }
  _u.crossVectors(_n, _r).normalize();

  const tanY = Math.max(1e-4, Math.tan(THREE.MathUtils.degToRad((camera.fov || NATIVE_CAMERA_FOV) * 0.5)));
  const tanX = Math.max(1e-4, tanY * (camera.aspect || 1));
  const uh = Math.max(0.05, uHalf);
  const vh = Math.max(0.05, vHalf);

  let d = Math.max(4, minDistance);
  for (const x of [safeBox.x0, safeBox.x1]) {
    const px = x - cx;
    for (const y of [safeBox.y0, safeBox.y1]) {
      const py = y - cy;
      for (const z of [safeBox.z0, safeBox.z1]) {
        const pz = z - cz;
        const xi = px * _r.x + py * _r.y + pz * _r.z;
        const yi = px * _u.x + py * _u.y + pz * _u.z;
        const zi = px * _n.x + py * _n.y + pz * _n.z;

        d = Math.max(
          d,
          zi + minDistance,
          xi / (uh * tanX) + (1 + uCenter / uh) * zi,
          -xi / (uh * tanX) + (1 - uCenter / uh) * zi,
          yi / (vh * tanY) + (1 + vCenter / vh) * zi,
          -yi / (vh * tanY) + (1 - vCenter / vh) * zi,
        );
      }
    }
  }

  const dx = uCenter * d * tanX;
  const dy = vCenter * d * tanY;
  const target = new THREE.Vector3(
    cx - dx * _r.x - dy * _u.x,
    cy - dx * _r.y - dy * _u.y,
    cz - dx * _r.z - dy * _u.z,
  );
  const position = target.clone().addScaledVector(_n, d);
  return { position, target, distance: d };
}

/**
 * Tightens `camera.near` / `camera.far` dynamically around the live scene envelope at telephoto
 * distances (`d ~ 300..90,000`) so the 3D scene is never clipped by a fixed `far` plane and never
 * suffers depth-buffer z-fighting across stacked slabs (`far / near` typically `< 30`).
 */
export function syncPerspectiveClipPlanes(camera, target, sceneBounds) {
  if (!camera || !sceneBounds) return;
  if (
    !Number.isFinite(sceneBounds.x0) ||
    !Number.isFinite(sceneBounds.x1) ||
    !Number.isFinite(sceneBounds.y0) ||
    !Number.isFinite(sceneBounds.y1) ||
    !Number.isFinite(sceneBounds.z0) ||
    !Number.isFinite(sceneBounds.z1)
  ) {
    return;
  }
  _n.subVectors(camera.position, target);
  const distToTarget = _n.length();
  if (distToTarget <= 1e-4) return;
  _n.divideScalar(distToTarget);

  let minDepth = Infinity;
  let maxDepth = -Infinity;
  for (const x of [sceneBounds.x0, sceneBounds.x1]) {
    const dx = camera.position.x - x;
    for (const y of [sceneBounds.y0, sceneBounds.y1]) {
      const dy = camera.position.y - y;
      for (const z of [sceneBounds.z0, sceneBounds.z1]) {
        const dz = camera.position.z - z;
        const depth = dx * _n.x + dy * _n.y + dz * _n.z;
        if (depth < minDepth) minDepth = depth;
        if (depth > maxDepth) maxDepth = depth;
      }
    }
  }

  const positiveDepthBound = minDepth > 0.05 ? minDepth * 0.45 : 0.08;
  const safeNear = Math.max(0.08, Math.min(distToTarget * 0.14, positiveDepthBound));
  const safeFar = Math.max(safeNear + 240, maxDepth * 1.55 + 240, distToTarget * 2.25);

  const nearClipRisk = minDepth > 0.08 && camera.near > minDepth * 0.85;
  const farClipRisk = camera.far < maxDepth * 1.08;
  const nearDrift = Math.abs(safeNear - camera.near) / Math.max(0.5, camera.near) > 0.12;
  const farDrift = Math.abs(safeFar - camera.far) / Math.max(1, camera.far) > 0.12;

  if (nearClipRisk || farClipRisk || nearDrift || farDrift) {
    camera.near = safeNear;
    camera.far = safeFar;
    camera.updateProjectionMatrix();
  }
}

/**
 * Computes the safe telephoto minimum camera distance floor from the 3D slab depth envelope
 * (`sceneBounds`) so panning onto any slab and zooming to `controls.minDistance` keeps
 * `camera.position` outside every matrix `Box3`.
 */
export function resolveTelephotoMinDistance(sceneBounds = null, fallbackMin = 96) {
  const zSpan =
    sceneBounds &&
    Number.isFinite(sceneBounds.z0) &&
    Number.isFinite(sceneBounds.z1)
      ? Math.abs(sceneBounds.z1 - sceneBounds.z0)
      : 0;
  return Math.max(fallbackMin, zSpan * 1.45 + 36);
}

/**
 * Ensures `OrbitControls` distance limits never clamp telephoto camera distances (`FOV = 8°`)
 * during preset fits, smooth camera animations, or user wheel zoom, while keeping `minDistance`
 * outside the 3D matrix slab depth envelope and `maxDistance` strictly finite.
 */
export function syncOrbitDistanceLimits(controls, fitDistance, sceneBounds = null) {
  if (!controls || !Number.isFinite(fitDistance) || fitDistance <= 0) return;
  const slabFloor = resolveTelephotoMinDistance(sceneBounds, 96);
  const depthFloor = Math.max(slabFloor, Math.min(fitDistance * 0.28, 360));
  controls.minDistance = Math.min(depthFloor, Math.max(64, fitDistance * 0.9));
  const prevMax = Number.isFinite(controls.maxDistance) ? controls.maxDistance : 0;
  controls.maxDistance = Math.max(prevMax, fitDistance * 4.2, 18000);
}
