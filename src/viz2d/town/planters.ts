import type { Bounds } from "../../sim/town/fixtures";
import { beds } from "../../sim/town/trails";
import { TEXELS_PER_METRE } from "./texels";

// Rip the boards at the seams. A notch can leave up to four usable strips.
function cutBoard(section: Bounds, [w, n, e, s]: Bounds): Bounds[] {
  const [a, b, c, d] = section;
  if (a >= e || b >= s || c <= w || d <= n) return [section];
  const pieces: Bounds[] = [];
  if (a < w) pieces.push([a, b, w, d]);
  if (c > e) pieces.push([e, b, c, d]);
  if (b < n) pieces.push([Math.max(w, a), b, Math.min(e, c), n]);
  if (d > s) pieces.push([Math.max(w, a), s, Math.min(e, c), d]);
  return pieces;
}

function clearOf(rect: Bounds, occupied: readonly Bounds[]) {
  let pieces = [rect];
  for (const other of occupied) pieces = pieces.flatMap((piece) => cutBoard(piece, other));
  return pieces;
}

// Cut a dark one-texel joint and a two-texel cedar surround OUTSIDE the
// planted area, flush with the original walking surface. Adjacent beds
// share a continuous perimeter, including their inside corners.
function enlarge(cells: number) {
  const r = cells / TEXELS_PER_METRE;
  return beds.map(([a, b, c, d]): Bounds => [a - r, b - r, c + r, d + r]);
}

function band(outer: Bounds[], inner: readonly Bounds[]) {
  return outer.flatMap((rect, i) => clearOf(rect, [...inner, ...outer.slice(0, i)]));
}
const inner = enlarge(1);
const outer = enlarge(3);
export const joints = band(inner, beds);
export const edging = band(outer, inner);
export const deckBoards = (plank: Bounds) => clearOf(plank, outer);
