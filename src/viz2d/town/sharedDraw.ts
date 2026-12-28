import * as T from "three";

/** Maps packed instance IDs back to the district. A culled span has no slot. */
export type InstanceRange = { zone: number | string | undefined; first: number; count: number };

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
export function sharedDraw(parts: T.InstancedMesh[]) {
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
  let initialized = false;

  function update() {
    let count = 0;
    let colorDirty = false;
    let matrixDirty = false;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      const span = ranges[i]!;
      if (!part.visible) {
        span.first = -1;
        continue;
      }
      // An unchanged visible range keeps its colors and static transforms
      // even while articulated rigs in another range are moving.
      const shifted = span.first !== count;
      if (shifted) {
        span.first = count;
        colors.array.set(part.instanceColor!.array, count * 3);
        colorDirty = true;
        if (initialized) addCoalescedRange(colors, count * 3, part.count * 3);
      }
      const partDirty = isDynamic && part.userData.dirty !== false;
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
