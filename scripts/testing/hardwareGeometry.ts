import { Box3, type Matrix4, Vector3 } from "three";

// Count disconnected pieces of the compressed mesh itself. Nominal counts in
// glTF extras cannot prove how many ports or trays the user actually sees.
export function islands(positions: Float32Array, indices: Uint32Array, transform: Matrix4) {
  const points = new Map<string, number>();
  const parent: number[] = [];
  const ids: number[] = [];
  const root = (v: number): number => {
    while (parent[v] !== v) {
      parent[v] = parent[parent[v]];
      v = parent[v];
    }
    return v;
  };
  for (let i = 0; i < positions.length; i += 3) {
    const key = positions.subarray(i, i + 3).join();
    if (!points.has(key)) {
      points.set(key, parent.length);
      parent.push(parent.length);
    }
    ids.push(points.get(key)!);
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = root(ids[indices[i]]);
    parent[root(ids[indices[i + 1]])] = a;
    parent[root(ids[indices[i + 2]])] = a;
  }
  const bounds = new Map<number, Box3>();
  const point = new Vector3();
  for (const [i, v] of ids.entries()) {
    const r = root(v);
    if (!bounds.has(r)) bounds.set(r, new Box3());
    bounds.get(r)!.expandByPoint(point.fromArray(positions, i * 3).applyMatrix4(transform));
  }
  return [...bounds.values()].map((box) => ({
    box,
    center: box.getCenter(new Vector3()),
    size: box.getSize(new Vector3()),
  }));
}
