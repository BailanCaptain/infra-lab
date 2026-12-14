import * as THREE from "three";

/**
 * Fit the visible GLB subassembly and the active deployment layer in the same frustum.
 * At distance d, an object at depth z is allowed (d-z)*slope pixels in world units.
 * Four extrema therefore give an exact fit for the oriented bounds without amplifying
 * the size of a tall column at the far corner of the board.
 */
export function boardPose(board, entries, layer, width, height, direction, fov) {
  const back = direction.clone().normalize();
  const right = new THREE.Vector3(back.z, 0, -back.x).normalize();
  if (right.lengthSq() < 0.5) right.set(1, 0, 0);
  const up = back.clone().cross(right);
  const basis = new THREE.Matrix4().makeBasis(right, up, back).transpose();
  const focal = Math.max(1, height) / (2 * Math.tan(THREE.MathUtils.degToRad(fov / 2)));
  const side = Math.min(width * .09, width >= 640 ? 68 : 26);
  const sx = (width / 2 - side) / focal;
  const sy = (height / 2 - Math.min(14, height * .065)) / focal;
  if (!(sx > 0 && sy > 0)) return null;
  const local = new THREE.Matrix4(), box = new THREE.Box3();
  let x1 = -Infinity, x2 = -Infinity, y1 = -Infinity, y2 = -Infinity;
  let zMin = Infinity, zMax = -Infinity;
  const pins = [];
  const include = (mesh) => {
    if (!mesh.isMesh || !mesh.geometry) return;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    local.multiplyMatrices(basis, mesh.matrixWorld);
    box.copy(mesh.geometry.boundingBox).applyMatrix4(local);
    const {min, max} = box;
    x1 = Math.max(x1, -min.x + max.z * sx);
    x2 = Math.max(x2,  max.x + max.z * sx);
    y1 = Math.max(y1, -min.y + max.z * sy);
    y2 = Math.max(y2,  max.y + max.z * sy);
    zMin = Math.min(zMin, min.z);
    zMax = Math.max(zMax, max.z);
  };
  board.updateWorldMatrix(true, true);
  board.traverseVisible(include);
  for (const item of entries) {
    if (item.colGroup.visible) {
      item.colGroup.updateWorldMatrix(true, true);
      item.colGroup.traverseVisible(include);
    }
    if (item.active) {
      const pin = item.colGroup.position.clone();
      pin.y += layer === "memory" ? item.capTopY : .02;
      pins.push(pin.applyMatrix4(basis));
    }
  }
  if (!Number.isFinite(zMax)) return null;
  // Pin text has a fixed screen height, independent of the perspective scale.
  const top = layer === "communication" ? 66 : layer === "memory" ? 36 : 51;
  const pinSlope = Math.max(height * .1, height / 2 - top) / focal;
  let depth = Math.max((x1 + x2) / (2 * sx), (y1 + y2) / (2 * sy));
  for (const pin of pins) depth = Math.max(depth, (y1 + pin.y + pinSlope * pin.z) / (sy + pinSlope));
  const x = (x2 - x1) / 2;
  let y = (y2 - y1) / 2;
  for (const pin of pins) y = Math.max(y, pin.y - (depth - pin.z) * pinSlope);
  const offset = right.multiplyScalar(x).addScaledVector(up, y);
  return {
    target: offset.clone().addScaledVector(back, (zMin + zMax) / 2),
    pos: offset.addScaledVector(back, depth),
  };
}
