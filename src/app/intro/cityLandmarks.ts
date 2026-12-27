import * as THREE from "three";

export interface RawLandmark {
  readonly id: string;
  readonly position: readonly number[];
  readonly size: readonly number[];
}

export interface LandmarkProjection {
  id: string;
  x: number;
  y: number;
  visible: boolean;
  stageWidth?: number | undefined;
  stageHeight?: number | undefined;
}

export interface LandmarkVolume {
  readonly id: string;
  readonly center: THREE.Vector3;
  readonly roofAnchor: THREE.Vector3;
  readonly box: THREE.Box3;
  readonly height: number;
}

export interface CameraGoal {
  readonly position: THREE.Vector3;
  readonly target: THREE.Vector3;
}

/**
 * Convert Blender Z-up landmark specs in city.json into glTF/Three.js Y-up world space:
 * (bx, by, bz) -> (bx, bz, -by), size (sx, sy, sz) -> (width=sx, height=sz, depth=sy).
 */
export function buildLandmarkVolumes(raw: readonly RawLandmark[]): LandmarkVolume[] {
  return raw.map((item) => {
    const [bx = 0, by = 0, bz = 0] = item.position;
    const [sx = 4, sy = 4, sz = 10] = item.size;
    const tx = bx;
    const tyBase = bz;
    const tz = -by;
    const halfX = sx * 0.5 + 0.65;
    const halfZ = sy * 0.5 + 0.65;
    const box = new THREE.Box3(
      new THREE.Vector3(tx - halfX, tyBase, tz - halfZ),
      new THREE.Vector3(tx + halfX, tyBase + sz + 0.9, tz + halfZ),
    );
    return {
      id: item.id,
      center: new THREE.Vector3(tx, tyBase + sz * 0.55, tz),
      roofAnchor: new THREE.Vector3(tx, tyBase + sz + 0.95, tz),
      box,
      height: sz,
    };
  });
}

const _pickHit = new THREE.Vector3();

/** Pure mathematical ray-AABB pick against the 6 landmark towers (0 extra meshes / draw calls). */
export function pickLandmark(ray: THREE.Ray, landmarks: readonly LandmarkVolume[]): LandmarkVolume | null {
  let closest: LandmarkVolume | null = null;
  let closestDistSq = Number.POSITIVE_INFINITY;
  for (const lm of landmarks) {
    if (ray.intersectBox(lm.box, _pickHit)) {
      const dSq = ray.origin.distanceToSquared(_pickHit);
      if (dSq < closestDistSq) {
        closestDistSq = dSq;
        closest = lm;
      }
    }
  }
  return closest;
}

/**
 * Restrained museum-grade focal pose: gently turns target toward the selected tower
 * while keeping the surrounding architectural skyline harmoniously framed.
 */
export function computeLandmarkCameraPose(
  landmark: LandmarkVolume,
  homeTarget: THREE.Vector3,
  homePosition: THREE.Vector3,
  minPolarAngle: number,
  maxPolarAngle: number,
): CameraGoal {
  const target = homeTarget.clone().lerp(landmark.center, 0.56);
  const homeOffset = homePosition.clone().sub(homeTarget);
  const homeSpherical = new THREE.Spherical().setFromVector3(homeOffset);

  const dx = landmark.center.x - homeTarget.x;
  const azNudge = THREE.MathUtils.clamp(-dx * 0.0085, -0.22, 0.22);
  const nextRadius = Math.max(22, homeSpherical.radius * 0.84);
  const nextPhi = THREE.MathUtils.clamp(homeSpherical.phi - 0.04, minPolarAngle + 0.02, maxPolarAngle - 0.02);
  const nextTheta = homeSpherical.theta + azNudge;

  const offset = new THREE.Vector3().setFromSpherical(new THREE.Spherical(nextRadius, nextPhi, nextTheta));
  return {
    target,
    position: target.clone().add(offset),
  };
}

const _projected = new THREE.Vector3();

/** Project a landmark roof crown into host container pixel coordinates. */
export function projectLandmarkAnchor(
  landmark: LandmarkVolume,
  camera: THREE.Camera,
  width: number,
  height: number,
): LandmarkProjection {
  _projected.copy(landmark.roofAnchor).project(camera);
  const x = (_projected.x * 0.5 + 0.5) * width;
  const y = (0.5 - _projected.y * 0.5) * height;
  const visible =
    _projected.z >= -1 && _projected.z <= 1 && x >= -24 && x <= width + 24 && y >= -24 && y <= height + 24;
  return {
    id: landmark.id,
    x: Math.round(x * 2) / 2,
    y: Math.round(y * 2) / 2,
    visible,
    stageWidth: width,
    stageHeight: height,
  };
}

/**
 * Analytical critically damped spring step (zeta = 1.0, zero overshoot, unconditionally stable).
 * Returns true when converged within epsilon and snapped cleanly to the exact goal.
 */
export function stepCriticallyDampedVec3(
  current: THREE.Vector3,
  velocity: THREE.Vector3,
  goal: THREE.Vector3,
  dt: number,
  omega = 9.2,
): boolean {
  const dx = current.x - goal.x;
  const dy = current.y - goal.y;
  const dz = current.z - goal.z;
  const exp = Math.exp(-omega * dt);

  const tx = velocity.x + omega * dx;
  const ty = velocity.y + omega * dy;
  const tz = velocity.z + omega * dz;

  current.set(goal.x + (dx + tx * dt) * exp, goal.y + (dy + ty * dt) * exp, goal.z + (dz + tz * dt) * exp);
  velocity.set(
    (velocity.x - omega * tx * dt) * exp,
    (velocity.y - omega * ty * dt) * exp,
    (velocity.z - omega * tz * dt) * exp,
  );

  const distSq = current.distanceToSquared(goal);
  const velSq = velocity.lengthSq();
  if (distSq < 1e-3 && velSq < 2e-3) {
    current.copy(goal);
    velocity.set(0, 0, 0);
    return true;
  }
  return false;
}

let _colorProbeCtx: CanvasRenderingContext2D | null | undefined;

/**
 * Convert any CSS Color 4 string (including oklch(...) / color-mix(...)) into a Three.js Color.
 * Falls back to `fallbackHex` if the value is empty or unsupported.
 */
export function parseCssColorToThree(raw: string, fallbackHex: string): THREE.Color {
  const value = raw.trim();
  if (!value) return new THREE.Color(fallbackHex);
  if (value.startsWith("#") || value.startsWith("rgb") || value.startsWith("hsl")) {
    try {
      return new THREE.Color(value);
    } catch {
      return new THREE.Color(fallbackHex);
    }
  }
  if (typeof document !== "undefined") {
    if (_colorProbeCtx === undefined) {
      const probe = document.createElement("canvas");
      probe.width = 1;
      probe.height = 1;
      _colorProbeCtx = probe.getContext("2d", { willReadFrequently: true });
    }
    if (_colorProbeCtx) {
      _colorProbeCtx.clearRect(0, 0, 1, 1);
      _colorProbeCtx.fillStyle = fallbackHex;
      _colorProbeCtx.fillRect(0, 0, 1, 1);
      _colorProbeCtx.fillStyle = value;
      _colorProbeCtx.fillRect(0, 0, 1, 1);
      const data = _colorProbeCtx.getImageData(0, 0, 1, 1).data;
      return new THREE.Color().setRGB(
        (data[0] ?? 0) / 255,
        (data[1] ?? 0) / 255,
        (data[2] ?? 0) / 255,
        THREE.SRGBColorSpace,
      );
    }
  }
  return new THREE.Color(fallbackHex);
}
