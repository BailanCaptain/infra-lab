import * as T from "three";

/** Maps packed instance IDs back to the district. A culled span has no slot. */
export type InstanceRange = { zone: number | string | undefined; first: number; count: number };

// Source batches stay in their districts, where we can cull their shadow
// footprints and skip off-screen joints. Only these packed buffers are on
// the scene graph. Never reorder transparent or alpha-cutout materials.
export function sharedDraw(parts: T.InstancedMesh[]) {
  const first = parts[0]!;
  const capacity = parts.reduce((sum, p) => sum + p.count, 0);
  const mesh = new T.InstancedMesh(first.geometry, first.material, capacity);
  mesh.castShadow = first.castShadow;
  mesh.receiveShadow = first.receiveShadow;
  mesh.renderOrder = first.renderOrder;
  mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false;
  // Visibility is evaluated per district, including parts that cast shadows
  // into the view. A single sphere computed on the first frame would go stale.
  mesh.frustumCulled = false;
  const matrices = mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  const colors = new T.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  mesh.instanceColor = colors.setUsage(T.DynamicDrawUsage);
  const ranges: InstanceRange[] = parts.map(({ userData, count }) => ({
    zone: userData.zone,
    first: -1,
    count,
  }));
  mesh.userData.ranges = ranges;

  function update() {
    let count = 0,
      recolor = false,
      moved = false;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      const span = ranges[i]!;
      if (!part.visible) {
        span.first = -1;
        continue;
      }
      // An unchanged visible range keeps its colors and static transforms
      // even while the water wheels in the neighbouring range are turning.
      const shifted = span.first !== count;
      if (shifted) {
        span.first = count;
        colors.array.set(part.instanceColor!.array, count * 3);
        recolor = true;
      }
      if (shifted || part.instanceMatrix.usage === T.DynamicDrawUsage) {
        matrices.array.set(part.instanceMatrix.array, count * 16);
        moved = true;
      }
      count += part.count;
    }
    mesh.visible = count > 0;
    mesh.count = count;
    if (recolor) colors.needsUpdate = true;
    if (moved) matrices.needsUpdate = true;
  }
  return { mesh, update };
}
