import type { Marker } from "../../sim/town/markers";
import { pathDistance } from "../../sim/town/park";
import { meadowHeight, seeded, sin } from "../../sim/town/world";
import type { Place } from "./crafts";
import type { Kit } from "./scene";
import { outcrop } from "./terrain";
import { CHAR_TEXELS_PER_METRE } from "./texels";

// The near sill sits in front of the centre of the base. In the archive
// drawing the two feet are 51 pixels apart and 24 pixels different in depth.
export const sill = 0.068;
export const toe = (kind: Marker["kind"]) =>
  (kind === "wiki_lectern" ? 8 : kind === "param_valve" ? 10 : 12) / (CHAR_TEXELS_PER_METRE * sin);
export const postOffset = 25.5 / CHAR_TEXELS_PER_METRE;
export function turnsLeft({ kind, landing, x, z }: Marker) {
  if (kind !== "wiki_lectern") return false;
  if (Math.abs(landing[0] - x) > 0.2) return landing[0] < x;
  return pathDistance(x - 0.47, z) < pathDistance(x + 0.47, z);
}
export function stands(k: Kit, place: Place, sites: readonly Marker[]) {
  const garden = seeded(2821);
  const slabs = [
    k.outcropPool("flat:0", () => outcrop(851, true)),
    k.outcropPool("flat:1", () => outcrop(853, true)),
  ];
  for (const site of sites) {
    const { index, kind, x, z, width, depth } = site;
    if (kind === "wiki_lectern" || kind === "param_valve") continue;
    const y = meadowHeight(x, z);
    const slab = slabs[index % slabs.length]!;
    const near = toe(kind);
    for (const side of [-1, 1]) {
      const a = x + side * postOffset,
        b = z - side * near;
      k.add(slab, "harborSlate", 0xc9c4ad, a, y - 0.19, b, 0.337, 0.249, 0.231);
      k.box("trim", 0xe2a86a, a, y + 0.049, b, 0.218, 0.034, 0.197);
    }
    place(kind, x, y + sill, z + near, 1, undefined, "default");
    const side = garden() > 0.5 ? 1 : -1;
    if (garden() < 0.82) {
      const u = x + side * width * (0.443 + garden() * 0.173);
      const v = z - depth * 0.5;
      const size = 0.311 + garden() * 0.21;
      k.add(
        k.plane,
        garden() < 0.266 ? "flower" : "fern",
        0xf7f6c8,
        u,
        meadowHeight(u, v) + size * 0.213,
        v,
        size,
        size * 0.68,
        1,
        -0.857,
        side * 0.316,
      );
    }
  }
}
