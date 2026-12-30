import * as THREE from "three";

function viewAxes(direction) {
  const back = direction.clone().normalize();
  const right = new THREE.Vector3(back.z, 0, -back.x).normalize();
  if (right.lengthSq() < 0.5) right.set(1, 0, 0);
  return { back, right, up: back.clone().cross(right) };
}

// The package detail deliberately crops the PCB. Keep every callout target
// and every data transfer endpoint on screen even in the overhead view.
export function detailDistance(points, direction, target, width, height, hud, fov) {
  const { back, right, up } = viewAxes(direction);
  const focal = Math.max(1, height) / (2 * Math.tan(THREE.MathUtils.degToRad(fov / 2)));
  const halfWidth = Math.max(1, width * 0.43);
  const top = Math.max(1, height * 0.42 - Math.min(hud, height * 0.3));
  const bottom = Math.max(1, height * 0.4);
  let distance = 0;
  const offset = new THREE.Vector3();
  for (const point of points) {
    offset.fromArray(point).sub(target);
    const x = offset.dot(right),
      y = offset.dot(up);
    const slope = Math.max(Math.abs(x) / halfWidth, Math.abs(y) / (y > 0 ? top : bottom));
    distance = Math.max(distance, offset.dot(back) + focal * slope);
  }
  return distance;
}

/**
 * Fit the visible GLB subassembly and the active deployment layer in the same frustum.
 * At distance d, an object at depth z is allowed (d-z)*slope pixels in world units.
 * Four extrema therefore give an exact fit for the oriented bounds without amplifying
 * the size of a tall column at the far corner of the board.
 */
export function boardPose(board, entries, layer, width, height, direction, fov, options = {}) {
  const { back, right, up } = viewAxes(direction);
  const basis = new THREE.Matrix4().makeBasis(right, up, back).transpose();
  const focal = Math.max(1, height) / (2 * Math.tan(THREE.MathUtils.degToRad(fov / 2)));
  const side = options.side ?? Math.min(width * 0.09, width >= 640 ? 68 : 26);
  const sx = (width / 2 - side) / focal;
  const margin = Math.min(14, height * 0.065);
  const lower = (height / 2 - (options.bottom ?? margin)) / focal;
  const upper = (height / 2 - (options.top ?? margin)) / focal;
  if (!(sx > 0 && lower > 0 && upper > 0)) return null;
  const local = new THREE.Matrix4(),
    box = new THREE.Box3();
  let x1 = -Infinity,
    x2 = -Infinity,
    y1 = -Infinity,
    y2 = -Infinity;
  let zMin = Infinity,
    zMax = -Infinity;
  const pins = [];
  const corner = new THREE.Vector3();
  const include = (mesh) => {
    if (!mesh.isMesh || !mesh.geometry) return;
    const bounds = mesh.isInstancedMesh ? mesh : mesh.geometry;
    if (!bounds.boundingBox) bounds.computeBoundingBox();
    local.multiplyMatrices(basis, mesh.matrixWorld);
    // The nearest corner and the widest point can be metres apart on a
    // long cabinet row. Keep the depth of each actual corner for the fit.
    if (options.fitCorners) {
      const { min, max } = bounds.boundingBox;
      for (let i = 0; i < 8; i++) {
        const { x, y, z } = corner
          .set(i & 1 ? min.x : max.x, i & 2 ? min.y : max.y, i & 4 ? min.z : max.z)
          .applyMatrix4(local);
        x1 = Math.max(x1, -x + z * sx);
        x2 = Math.max(x2, x + z * sx);
        y1 = Math.max(y1, -y + z * lower);
        y2 = Math.max(y2, y + z * upper);
        zMin = Math.min(zMin, z);
        zMax = Math.max(zMax, z);
      }
      return;
    }
    box.copy(bounds.boundingBox).applyMatrix4(local);
    const { min, max } = box;
    x1 = Math.max(x1, -min.x + max.z * sx);
    x2 = Math.max(x2, max.x + max.z * sx);
    y1 = Math.max(y1, -min.y + max.z * lower);
    y2 = Math.max(y2, max.y + max.z * upper);
    zMin = Math.min(zMin, min.z);
    zMax = Math.max(zMax, max.z);
  };
  const measure = () => {
    board.updateWorldMatrix(true, true);
    board.traverseVisible(include);
  };
  // Reserve the entire range so moving the slider never moves the camera.
  if (options.sample) options.sample(measure);
  else measure();
  for (const item of entries) {
    if (item.colGroup.visible) {
      item.colGroup.updateWorldMatrix(true, true);
      item.colGroup.traverseVisible(include);
    }
    if (item.active) {
      const pin = item.colGroup.position.clone();
      pin.y += layer === "memory" ? item.capTopY : 0.02;
      pins.push(pin.applyMatrix4(basis));
    }
  }
  if (!Number.isFinite(zMax)) return null;
  // Pin text has a fixed screen height, independent of the perspective scale.
  const defaultPinPx = layer === "communication" ? 66 : layer === "memory" ? 36 : 51;
  const pinReserve = options.reservePinPx ?? defaultPinPx;
  const top = (options.top ?? 0) + pinReserve;
  const pinSlope = Math.max(height * 0.1, height / 2 - top) / focal;
  let depth = Math.max((x1 + x2) / (2 * sx), (y1 + y2) / (lower + upper));
  for (const pin of pins) depth = Math.max(depth, (y1 + pin.y + pinSlope * pin.z) / (lower + pinSlope));
  const x = (x2 - x1) / 2;
  let y = (y2 - y1 + depth * (lower - upper)) / 2;
  for (const pin of pins) y = Math.max(y, pin.y - (depth - pin.z) * pinSlope);
  const offset = right.multiplyScalar(x).addScaledVector(up, y);
  return {
    target: offset.clone().addScaledVector(back, (zMin + zMax) / 2),
    pos: offset.addScaledVector(back, depth),
  };
}
