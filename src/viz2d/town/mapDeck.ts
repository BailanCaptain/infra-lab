import { beds } from "../../sim/town/trails";
import {
  bridgeSlabs,
  bridgeSurface,
  crossings,
  deckTop,
  east,
  railings,
  sin,
  south,
  treads,
  UNIT,
} from "../../sim/town/world";
import type { View } from "./camera";
import { cell, type Joinery, rise } from "./mapJoinery";
import { edging, joints } from "./planters";
import { objects } from "./poses";

const level = deckTop * rise;
const boards = [
  [-16.1, -4.22, 2.22, 3.4],
  [-9.2, 4.08, 7.32, 5.3],
  [-4.18, -2.65, 2.71, 1.61],
  [0, -2.53, 8.55, 3.05],
  [0, 2.59, 8.55, 3.48],
  [6.9, 0.52, 1.65, 2.07],
] as const;
const sides = [-1, 1] as const;

export function mapDeck(g: CanvasRenderingContext2D, j: Joinery, patterns: CanvasPattern[]) {
  const { rock, wood, face, plate, poly, boss, beam, foot } = j;
  const slab = patterns[1]!;
  function floor(view: View) {
    for (const [x, z, w, h] of boards) plate(x + w / 2, z + h / 2 - level, w, h, wood, 0.151);
    for (const [x, z, r, b] of beds) face((x + r) / 2, (z + b) / 2 - level, r - x, b - z, patterns[0]!);
    for (const strips of [joints, edging])
      for (const [x, z, r, b] of strips)
        face((x + r) / 2, (z + b) / 2 - level, r - x, b - z, strips === joints ? "#603e25" : "#bb8753");
    for (const t of treads)
      plate(t.x, t.z - (t.y + t.thickness / 2) * rise, t.width, t.depth, wood, t.thickness * rise);
    // The raised coping and the water behind it keep their distinct depths.
    plate(4.385, 1.77 - level, 5.03, 4.62, rock, 0.138);
    face(4.38, 1.566, 4.76, 4.33, patterns[3]!);
    face(4.38, 1.566, 4.76, 4.33, "#187589a3");
    face(4.38, -0.489, 4.76, 0.214, "#15495169");
    face(4.38, 3.686, 4.76, cell, "#c4fff091");
    const x0 = east(view),
      x1 = x0 + view.w / (view.z * UNIT);
    const z0 = south(view) / sin,
      z1 = z0 + view.h / (view.z * UNIT * sin);
    for (const b of crossings) {
      const r = 0.5 * b.span + 1;
      const row = b.z - b.base * rise;
      if (b.x < x0 - r || b.x > x1 + r || row < z0 - r || row > z1 + r) continue;
      const quay = b.style === "quay",
        rope = b.style === "rope",
        truss = b.style === "truss";
      const stone = !b.across || quay;
      const finish = quay ? rock : stone ? slab : wood;
      const accent = truss ? "#ce6e41" : quay ? j.brass : rope ? "#775231" : stone ? slab : "#e3b375";
      const n = bridgeSlabs(b),
        h = b.span / n;
      const edge = (along: number, across: number): [number, number] => [
        b.x + (b.across ? along : across),
        b.z + (b.across ? across : along) - rise * bridgeSurface(b, along),
      ];
      const side = b.width / 2;
      face(b.x + 0.14, row + 0.23, b.across ? b.span : b.width, b.across ? b.width : b.span, "#1a353953");
      for (let i = 0; i < n; i++) {
        const a = i * h - b.span / 2,
          c = a + h;
        const p = edge(a, -side),
          q = edge(a, side),
          u = edge(c, -side),
          v = edge(c, side);
        if (b.across) {
          const lip = 0.158 * rise;
          poly([q, v, [v[0], v[1] + lip], [q[0], q[1] + lip]], quay ? "#676657" : "#75412d");
        }
        poly([p, q, v, u], finish);
        beam(...p, ...q, cell, stone ? "#fff3bc4f" : "#8447298b");
      }
      // Both rails must follow the same arch as the actor. Draw them after
      // all the slabs so the next board cannot cut into the back of a post.
      for (const sign of sides) {
        const rim = sign * (side - 0.07);
        const height = (!b.across ? 0.215 : truss ? 0.54 : 0.51) * rise;
        for (let i = 0; i < n; i++) {
          const a = i * h - b.span / 2;
          const x = edge(a, rim),
            y = edge(a + h, rim);
          beam(
            ...x,
            ...y,
            stone ? 0.189 : rope ? 0.078 : 0.118,
            stone ? "#686857" : truss ? "#873824" : "#795331",
          );
          if (!rope) beam(x[0], x[1] - height, y[0], y[1] - height, stone ? 0.144 : 0.084, accent);
          if (i !== 0 && i !== n - 1 && (!b.across || i % 5 !== 0)) continue;
          const [u, z] = edge(a + 0.5 * h, rim);
          const top = z - 0.592 * rise;
          if ((truss || rope) && i !== 0) {
            const [left, bottom] = edge(a - 4.5 * h, rim);
            const centre = 0.5 * (u + left),
              mid = (z + bottom) / 2;
            if (truss) {
              beam(left, bottom - 0.156 * rise, centre, mid - height, 0.068, j.brass);
              beam(centre, mid - height, u, z - 0.156 * rise, 0.068, j.brass);
              boss(centre, mid - height, 0.069);
            } else {
              beam(left, bottom - height, centre, mid - height + 0.116, 0.052, accent);
              beam(centre, mid - height + 0.116, u, z - height, 0.052, accent);
            }
          }
          const post = b.across ? 0.148 : 0.273;
          face(u, (z + top) / 2, post, z - top, stone ? "#71705e" : "#714733");
          plate(u, top, post + 0.042, post + 0.026, quay || rope || truss ? j.brass : finish, 0.061);
        }
      }
    }
  }
  function rail(x: number, z: number, end: number, side: boolean) {
    const u = side ? x : end,
      v = side ? end : z;
    const low = z - level,
      high = low - 0.412;
    if (!side) {
      face((x + u) / 2, (low + high) / 2, u - x, low - high, "#80c9d558");
      face((x + u) / 2, high + 0.077, u - x, cell, "#ffe8b796");
    }
    beam(x, low, u, v - level, 0.092, "#705037");
    const sections = Math.max(1, Math.ceil((side ? end - z : end - x) / 1.49));
    for (let i = 0; i <= sections; i++) {
      const a = x + ((u - x) * i) / sections,
        b = low + ((v - z) * i) / sections;
      face(a, b - 0.191, 0.105, 0.489, "#724c30");
      face(a - 0.023, b - 0.191, 0.041, 0.461, "#bc8959");
      boss(a, b - 0.423, 0.069);
    }
    beam(x, high, u, v - level - 0.412, 0.075, "#805131");
    beam(x, high - 0.019, u, v - level - 0.431, 0.045, "#e8b779");
  }
  // A rail must cover boots on the far side but never paint over a
  // walker standing on the near path. Repaint only the foreground spans.
  function rails(front?: number) {
    for (const [x, z, end, side] of railings)
      if (front === undefined || (!side && z > front && z - front < 0.91)) rail(x, z, end, side);
  }
  function table(x: number, z: number, w: number, d: number, y: number, chair = false) {
    const top = z - y * rise,
      base = z - level;
    face(x + 0.124, base + 0.066, w, d, "#3a241d40");
    for (const s of sides)
      face(x + s * (w / 2 - 0.064), 0.5 * (top + base) + d * 0.37, 0.078, base - top, "#674630");
    plate(x, top, w, d);
    if (chair) plate(x, top - d * 0.44 - 0.09, w, 0.109, wood, 0.164);
  }
  function seats() {
    for (const x of [1.91, 6.72]) table(x, -1.994, 1.68, 0.478, 0.883, true);
    for (const [x, z, w, d, angle] of [
      [-6.98, 5.57, 1.928, 0.95, -0.23],
      [-6.39, 7.53, 1.08, 0.766, 0.14],
      [-3.59, 7.53, 1.155, 0.95, -0.49],
    ] as const) {
      const top = z - objects.gramophone.y * rise;
      table(x, z, w, d, objects.gramophone.y);
      if (z > 7) for (const s of sides) table(x + s * (w * 0.5 + 0.302), z, 0.49, 0.522, 0.844, true);
      // Folded technical pages and the ceramic cup on each desk.
      g.save();
      g.translate(x - (z > 7 ? 0.158 : 0.574), top + (z > 7 ? 0 : 0.125));
      g.rotate(angle);
      plate(0, 0, 0.438, 0.286, "#fff1c9", 0.026);
      for (const s of sides)
        for (let i = 0; i < 3; i++) face(s * 0.104, (i - 1) * 0.064, 0.136 - i * 0.017, 0.018, "#a59476");
      g.restore();
      const cup = x + (z > 7 ? 0.302 : -0.274),
        row = top + (z > 7 ? 0.12 : -0.24);
      foot(cup, row, 0.119, 0.115, "#fff0bf");
      foot(cup, row - 0.075, 0.092, 0.094, "#fffae4");
      foot(cup, row - 0.083, 0.053, 0.046, "#67402c");
    }
  }
  return { floor, seats, rails };
}
