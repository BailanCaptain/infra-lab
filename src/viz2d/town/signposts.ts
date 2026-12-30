import { SIGNPOSTS, type SignpostNode } from "../../sim/town/signposts";
import { cos, east, height, type Point, point, sin, south, UNIT } from "../../sim/town/world";
import type { View } from "./camera";

const tilt = cos / sin;
/** Physical 53-deg projected top of the brass finial cap in `buildWoodSignpost3D` (~1.394m). */
export const SIGNPOST_TOP_PROJ_M = 1.4;

export function signpostTopProjected(post: SignpostNode): Point {
  const groundY = height(post.x, post.z);
  return point(post.x, post.z * sin - groundY * cos - SIGNPOST_TOP_PROJ_M);
}

export function signpostScreenAnchor(
  post: SignpostNode,
  view: View,
): { x: number; y: number; footY: number; visible: boolean } {
  const groundY = height(post.x, post.z);
  const footProj = point(post.x, post.z * sin - groundY * cos);
  const topProj = point(post.x, south(footProj) * 1 - SIGNPOST_TOP_PROJ_M);
  const x = (topProj.x - view.x) * view.z;
  const y = (topProj.y - view.y) * view.z;
  const footY = (footProj.y - view.y) * view.z;
  const pad = 42;
  const visible = x >= -pad && x <= view.w + pad && footY >= -pad && y <= view.h + pad;
  return { x, y, footY, visible };
}

/**
 * Hit-tests whether a camera-projected world cursor point hovers a crossroads wooden signpost.
 * Matches `buildWoodSignpost3D` (alternating `dirA` upper/lower cedar arrow blades, hanging trail
 * lantern, and narrow lower upright stem so adjacent trail clicks pass through cleanly).
 */
export function pickSignpostAt(projectedCursor: Point): SignpostNode | null {
  const cx = east(projectedCursor);
  const cy = south(projectedCursor);
  for (let idx = 0; idx < SIGNPOSTS.length; idx++) {
    const post = SIGNPOSTS[idx]!;
    const baseY = height(post.x, post.z);
    const footProjY = post.z * sin - baseY * cos;
    const rise = footProjY - cy;
    if (rise < -0.1 || rise > SIGNPOST_TOP_PROJ_M + 0.08) continue;
    const dirA = idx % 2 === 0 ? 1 : -1;
    const orientedDx = (cx - post.x) * dirA;

    // Central timber upright & brass cap
    if (Math.abs(cx - post.x) <= 0.24) return post;
    // Upper directional blade (`x + dirA * 0.4`, width `0.92`, projected rise ~0.91..1.16m)
    if (rise >= 0.86 && rise <= 1.24 && orientedDx >= -0.14 && orientedDx <= 0.92) return post;
    // Lower directional blade (`x - dirA * 0.36`, width `0.84`, projected rise ~0.70..0.94m)
    if (rise >= 0.64 && rise <= 0.98 && orientedDx >= -0.84 && orientedDx <= 0.14) return post;
    // Hanging brass trail lantern (`x + dirA * 0.36`, projected rise ~0.40..0.72m)
    if (rise >= 0.38 && rise <= 0.74 && orientedDx >= 0.16 && orientedDx <= 0.5) return post;
  }
  return null;
}

/**
 * Canvas2D (L3 overhead map) renderer for the 12 physical wooden crossroads signposts,
 * scaled to match the 3D WebGL projected silhouette (`SIGNPOST_TOP_PROJ_M / sin = 1.75` row units).
 */
export function drawSignposts2D(
  g: CanvasRenderingContext2D,
  night: boolean,
  activeSignpostId: string | null,
): void {
  const stemRows = SIGNPOST_TOP_PROJ_M / sin;
  for (let idx = 0; idx < SIGNPOSTS.length; idx++) {
    const post = SIGNPOSTS[idx]!;
    const row = post.z - height(post.x, post.z) * tilt;
    const highlighted = post.id === activeSignpostId;
    const dirA = idx % 2 === 0 ? 1 : -1;

    // Mossy stone plinth
    g.fillStyle = night ? "#4a525d" : "#9aa09a";
    g.fillRect(post.x - 0.22, row - 0.12, 0.44, 0.24);

    // Timber upright & brass cap
    g.fillStyle = highlighted ? "#e04f26" : night ? "#8a623e" : "#764f33";
    g.fillRect(post.x - 0.08, row - stemRows, 0.16, stemRows);
    g.fillStyle = highlighted ? "#ffe094" : "#dba858";
    g.fillRect(post.x - 0.11, row - stemRows - 0.08, 0.22, 0.09);

    // Upper & lower directional cedar blades matching 3D geometry
    g.fillStyle = highlighted ? "#ffd485" : night ? "#b88a58" : "#eccd9f";
    g.fillRect(dirA > 0 ? post.x - 0.06 : post.x - 0.86, row - 1.38, 0.92, 0.18);
    g.fillStyle = highlighted ? "#f6c46e" : night ? "#a3784a" : "#dfb985";
    g.fillRect(dirA > 0 ? post.x - 0.78 : post.x - 0.06, row - 1.08, 0.84, 0.17);

    // Warm hanging trail lantern dot
    g.fillStyle = night ? "#ffd884" : "#f3c368";
    g.beginPath();
    g.arc(post.x + dirA * 0.36, row - 0.68, 0.085, 0, Math.PI * 2);
    g.fill();
  }
}

export function signpostDistanceScreenPx(post: SignpostNode, view: View): number {
  return view.z * UNIT * 0.5 + (post.act ? 0 : 0);
}
