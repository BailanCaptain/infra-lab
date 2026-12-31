import * as T from "three";

/** Maps packed instance IDs back to the district. A culled span has no slot. */
export type InstanceRange = {
  zone: number | string | undefined;
  first: number;
  count: number;
  /** For a compacted pool, sourceIndices[instanceId - first] is the original rig slot. */
  sourceIndices?: Uint32Array;
};
type ScreenBounds = (box: T.Box3, cutout?: T.Matrix4) => readonly [number, number, number, number];

function addCoalescedRange(attr: T.InstancedBufferAttribute, start: number, count: number) {
  const ranges = attr.updateRanges;
  if (ranges.length > 0) {
    const last = ranges[ranges.length - 1]!;
    // Merge overlapping or tightly adjacent spans (gap <= 64 floats = 4 matrices)
    if (start <= last.start + last.count + 64) {
      const end = Math.max(last.start + last.count, start + count);
      last.start = Math.min(last.start, start);
      last.count = end - last.start;
      return;
    }
  }
  attr.addUpdateRange(start, count);
}

// Source batches stay in their districts, where we can cull their shadow
// footprints and skip off-screen joints. Only these packed buffers are on
// the scene graph. Never reorder transparent materials; opaque and alphaTest
// depth-writing cutouts share a draw when geometry, material, depth shader,
// shadow flags, renderOrder, and buffer usage match.
export function sharedDraw(parts: T.InstancedMesh[], screenBounds?: ScreenBounds) {
  const first = parts[0]!;
  const isDynamic = first.instanceMatrix.usage === T.DynamicDrawUsage;
  const capacity = parts.reduce((sum, p) => sum + p.count, 0);
  const mesh = new T.InstancedMesh(first.geometry, first.material, capacity);
  mesh.castShadow = first.castShadow;
  mesh.receiveShadow = first.receiveShadow;
  mesh.renderOrder = first.renderOrder;
  if (first.customDepthMaterial) mesh.customDepthMaterial = first.customDepthMaterial;
  mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false;
  // Visibility is evaluated per district, including parts that cast shadows
  // into the view. A single sphere computed on the first frame would go stale.
  mesh.frustumCulled = false;
  const usage = isDynamic ? T.DynamicDrawUsage : T.StaticDrawUsage;
  const matrices = mesh.instanceMatrix.setUsage(usage);
  const colors = new T.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  mesh.instanceColor = colors.setUsage(T.StaticDrawUsage);
  const ranges: InstanceRange[] = parts.map(({ userData, count }) => ({
    zone: userData.zone,
    first: -1,
    count,
  }));
  mesh.userData.ranges = ranges;
  if (screenBounds) return { mesh, update: packCasters(mesh, parts, ranges, screenBounds) };
  if (isDynamic) {
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      if (!part.userData.instanceVisible) continue;
      ranges[i]!.sourceIndices = new Uint32Array(part.count);
      ranges[i]!.count = 0;
      if (parts.length === 1) mesh.userData.zone = part.userData.zone;
      // No pose has been evaluated yet. Do not expose the unused pool to picking.
      mesh.visible = false;
      mesh.count = 0;
    }
  }
  let initialized = false;

  function update() {
    let count = 0;
    let colorDirty = false;
    let matrixDirty = false;
    let poolDirty = false;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      const span = ranges[i]!;
      if (!part.visible) {
        span.first = -1;
        if (span.sourceIndices) span.count = 0;
        continue;
      }
      // An unchanged visible range keeps its colors and static transforms
      // even while articulated rigs in another range are moving.
      const shifted = span.first !== count;
      const partDirty = isDynamic && part.userData.dirty !== false;
      if (span.sourceIndices) {
        // Keep sources stable for the joints. Only live slots enter the packed
        // buffer, in the same order for color, shadow and raycasting.
        const visible: Uint8Array = part.userData.instanceVisible;
        const previous = span.count;
        const src = part.instanceMatrix.array;
        const rgb = part.instanceColor!.array;
        const lo = part.userData.dirtyLo ?? 0;
        const hi = part.userData.dirtyHi ?? part.count - 1;
        span.count = 0;
        for (let j = 0; j < part.count; j++) {
          if (!visible[j]) continue;
          const local = span.count++;
          const dst = count + local;
          // A newly exposed tail may have been overwritten by the next district.
          const moved = shifted || local >= previous || span.sourceIndices[local] !== j;
          if (moved) {
            span.sourceIndices[local] = j;
            for (let k = 0; k < 3; k++) colors.array[dst * 3 + k] = rgb[j * 3 + k]!;
            if (initialized) addCoalescedRange(colors, dst * 3, 3);
            colorDirty = true;
          }
          if (moved || (partDirty && j >= lo && j <= hi)) {
            for (let k = 0; k < 16; k++) matrices.array[dst * 16 + k] = src[j * 16 + k]!;
            if (initialized) addCoalescedRange(matrices, dst * 16, 16);
            matrixDirty = true;
            poolDirty = true;
          }
        }
        span.first = span.count ? count : -1;
        count += span.count;
        part.userData.dirty = false;
        continue;
      }
      if (shifted) {
        span.first = count;
        colors.array.set(part.instanceColor!.array, count * 3);
        colorDirty = true;
        if (initialized) addCoalescedRange(colors, count * 3, part.count * 3);
      }
      if (shifted) {
        matrices.array.set(part.instanceMatrix.array, count * 16);
        matrixDirty = true;
        if (initialized) addCoalescedRange(matrices, count * 16, part.count * 16);
        part.userData.dirty = false;
      } else if (partDirty) {
        const lo = typeof part.userData.dirtyLo === "number" ? part.userData.dirtyLo : 0;
        const hi = typeof part.userData.dirtyHi === "number" ? part.userData.dirtyHi : part.count - 1;
        if (hi >= lo) {
          const src = part.instanceMatrix.array;
          const startF = lo * 16;
          const lenF = (hi - lo + 1) * 16;
          matrices.array.set(src.subarray(startF, startF + lenF), (count + lo) * 16);
          matrixDirty = true;
          if (initialized) addCoalescedRange(matrices, (count + lo) * 16, lenF);
        }
        part.userData.dirty = false;
      }
      count += part.count;
    }
    mesh.visible = count > 0;
    mesh.count = count;
    // InstancedMesh.raycast tests its cached sphere even with frustumCulled
    // disabled. A reactivated actor can lie outside the original sphere.
    if (poolDirty && mesh.boundingSphere) mesh.computeBoundingSphere();
    if (!initialized) {
      if (colorDirty) {
        colors.clearUpdateRanges();
        colors.needsUpdate = true;
      }
      if (matrixDirty) {
        matrices.clearUpdateRanges();
        matrices.needsUpdate = true;
      }
    } else {
      if (colorDirty) colors.needsUpdate = true;
      if (matrixDirty) matrices.needsUpdate = true;
    }
    if (count > 0) initialized = true;
  }
  return { mesh, update };
}

// A visible source batch keeps its entire shadow footprint. Split only its
// color submission, preserving source order within both spans. No repacking
// or buffer upload takes place between Three's shadow and color passes.
function packCasters(
  mesh: T.InstancedMesh,
  parts: T.InstancedMesh[],
  ranges: InstanceRange[],
  screenBounds: ScreenBounds,
) {
  const matrices = mesh.instanceMatrix;
  const colors = mesh.instanceColor!;
  const slots = new Uint32Array(mesh.count);
  const shadowOnly = new Uint32Array(mesh.count);
  const matrix = new T.Matrix4();
  const box = new T.Box3();
  let base = 0;
  const batches = parts.map((part, i) => {
    // Raycasting is valid immediately after Kit.finish(), before a view is
    // selected. Seed the packed buffer with the uncropped source order.
    matrices.array.set(part.instanceMatrix.array, base * 16);
    colors.array.set(part.instanceColor!.array, base * 3);
    const bounds = Array.from({ length: part.count }, (_, j) => {
      slots[base + j] = base + j;
      part.getMatrixAt(j, matrix);
      box.copy(part.geometry.boundingBox!).applyMatrix4(matrix);
      return screenBounds(box, part.customDepthMaterial ? matrix : undefined);
    });
    const color = ranges[i]!;
    color.first = base;
    const batch = { part, base, bounds, color, shadow: { ...color } };
    base += part.count;
    return batch;
  });
  if (parts.length === 1) {
    const part = parts[0]!;
    mesh.userData.zone = part.userData.zone;
    mesh.frustumCulled = part.frustumCulled;
    mesh.boundingBox = part.boundingBox;
    mesh.boundingSphere = part.boundingSphere;
  }
  let colorVisibleCount = mesh.count;
  let shadowTotalCount = mesh.count;
  mesh.onBeforeRender = () => {
    mesh.count = colorVisibleCount;
  };
  mesh.onBeforeShadow = mesh.onAfterRender = () => {
    mesh.count = shadowTotalCount;
  };

  let initialized = false;
  let dirty = false;
  function append(part: T.InstancedMesh, base: number, index: number) {
    const slot = shadowTotalCount++;
    // A span can keep its length and offset while its members change.
    // Track source IDs per destination so only moved slots are uploaded.
    if (slots[slot] === base + index) return;
    slots[slot] = base + index;
    const src = part.instanceMatrix.array;
    const rgb = part.instanceColor!.array;
    for (let i = 0; i < 16; i++) matrices.array[slot * 16 + i] = src[index * 16 + i]!;
    for (let i = 0; i < 3; i++) colors.array[slot * 3 + i] = rgb[index * 3 + i]!;
    if (initialized) {
      addCoalescedRange(matrices, slot * 16, 16);
      addCoalescedRange(colors, slot * 3, 3);
    }
    dirty = true;
  }

  let lastLeft: number, lastTop: number, lastRight: number, lastBottom: number;
  return (left: number, top: number, right: number, bottom: number) => {
    // Static shadow coverage and screen projections depend only on the view.
    if (left === lastLeft && top === lastTop && right === lastRight && bottom === lastBottom) return;
    lastLeft = left;
    lastTop = top;
    lastRight = right;
    lastBottom = bottom;
    dirty = false;
    shadowTotalCount = 0;
    let n = 0;
    for (const { part, base, bounds, color, shadow } of batches) {
      shadow.count = 0;
      if (!part.visible) {
        color.first = -1;
        color.count = part.count;
        ranges[n++] = color;
        continue;
      }
      color.first = shadowTotalCount;
      for (let j = 0; j < part.count; j++) {
        const rect = bounds[j]!;
        if (right >= rect[0] && bottom >= rect[1] && left <= rect[2] && top <= rect[3]) {
          append(part, base, j);
        } else {
          shadowOnly[base + shadow.count++] = j;
        }
      }
      color.count = shadowTotalCount - color.first;
      if (color.count) ranges[n++] = color;
    }
    colorVisibleCount = shadowTotalCount;
    for (const { part, base, shadow } of batches) {
      if (!shadow.count) continue;
      shadow.first = shadowTotalCount;
      for (let j = 0; j < shadow.count; j++) append(part, base, shadowOnly[base + j]!);
      ranges[n++] = shadow;
    }
    ranges.length = n;
    mesh.count = shadowTotalCount;
    mesh.visible = shadowTotalCount > 0;
    if (mesh.visible && !mesh.boundingSphere) {
      // Three sorts same-material draws by this sphere's projected center.
      // Sphere.union is order-dependent: reproduce the original first visible
      // buffer's order so coplanar fragments keep the same depth tie-breaks.
      mesh.boundingSphere = new T.Sphere();
      const sphere = new T.Sphere();
      for (const part of parts) {
        if (!part.visible) continue;
        for (let i = 0; i < part.count; i++) {
          part.getMatrixAt(i, matrix);
          mesh.boundingSphere.union(sphere.copy(part.geometry.boundingSphere!).applyMatrix4(matrix));
        }
      }
    }
    if (dirty) {
      matrices.needsUpdate = true;
      colors.needsUpdate = true;
    }
    if (mesh.visible) initialized = true;
  };
}
