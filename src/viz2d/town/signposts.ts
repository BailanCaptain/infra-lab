import * as T from "three";
import { SIGNPOSTS, type SignpostNode } from "../../sim/town/signposts";
import { cos, east, height, type Point, point, sin, south, UNIT } from "../../sim/town/world";
import type { View } from "./camera";
import type { Kit } from "./scene";

const tilt = cos / sin;
const SIGNPOST_TOP_PROJ_M = 1.75;

export function signpostTopProjected(post: SignpostNode): Point {
  const groundY = height(post.x, post.z);
  return point(post.x, post.z * sin - groundY * cos - SIGNPOST_TOP_PROJ_M);
}

export function signpostScreenAnchor(
  post: SignpostNode,
  view: View,
): { x: number; y: number; visible: boolean } {
  const p = signpostTopProjected(post);
  const x = (p.x - view.x) * view.z;
  const y = (p.y - view.y) * view.z;
  const pad = 24;
  const visible = x >= -pad && x <= view.w + pad && y >= -pad && y <= view.h + pad;
  return { x, y, visible };
}

/**
 * Hit-tests whether a camera-projected world cursor point hovers a crossroads wooden signpost.
 * Contoured T-profile: narrow post stem (+/-0.24m below 0.78m) and full arrow board (+/-0.72m above 0.78m).
 */
export function pickSignpostAt(projectedCursor: Point): SignpostNode | null {
  const cx = east(projectedCursor);
  const cy = south(projectedCursor);
  for (const post of SIGNPOSTS) {
    const baseY = height(post.x, post.z);
    const footProjY = post.z * sin - baseY * cos;
    const topProjY = footProjY - SIGNPOST_TOP_PROJ_M;
    if (cy < topProjY - 0.12 || cy > footProjY + 0.12) continue;
    const rise = footProjY - cy;
    const halfW = rise >= 0.74 ? 0.72 : 0.24;
    if (Math.abs(cx - post.x) <= halfW) {
      return post;
    }
  }
  return null;
}

/**
 * Canvas2D (L3 overhead map) renderer for the 12 physical wooden crossroads signposts.
 */
export function drawSignposts2D(
  g: CanvasRenderingContext2D,
  night: boolean,
  activeSignpostId: string | null,
): void {
  for (const post of SIGNPOSTS) {
    const row = post.z - height(post.x, post.z) * tilt;
    const highlighted = post.id === activeSignpostId;

    // Mossy stone plinth
    g.fillStyle = night ? "#4a525d" : "#9aa09a";
    g.fillRect(post.x - 0.22, row - 0.14, 0.44, 0.28);

    // Timber upright & directional wooden blades
    g.fillStyle = highlighted ? "#e04f26" : night ? "#8a623e" : "#b9824c";
    g.fillRect(post.x - 0.07, row - 0.58, 0.14, 0.52);

    post.arms.forEach((arm, idx) => {
      const dx = Math.cos(arm.angleRad) * 0.34;
      const dz = Math.sin(arm.angleRad) * 0.2 * sin;
      const yOff = row - 0.5 + idx * 0.11;
      g.strokeStyle = highlighted ? "#ffd485" : night ? "#a6794e" : "#d49c60";
      g.lineWidth = 0.09;
      g.beginPath();
      g.moveTo(post.x, yOff);
      g.lineTo(post.x + dx, yOff + dz);
      g.stroke();
    });

    // Warm hanging trail lantern dot
    g.fillStyle = night ? "#ffd884" : "#f3c368";
    g.beginPath();
    g.arc(post.x + 0.16, row - 0.36, 0.065, 0, Math.PI * 2);
    g.fill();
  }
}

/**
 * Instanced 3D pixel-style wooden crossroads signposts (stone base + cedar post +
 * angled directional wooden arms + warm brass trail lantern) for Three.js Kit.
 */
export function buildSignpostMeshes(kit: Kit): void {
  for (const post of SIGNPOSTS) {
    const y = height(post.x, post.z);
    // Stone base plinth
    kit.box("stone", 0xcfcac0, post.x, y + 0.055, post.z, 0.42, 0.11, 0.42);
    // Main cedar upright post
    kit.box("cedar", 0xb8804a, post.x, y + 0.72, post.z, 0.13, 1.26, 0.13);
    // Directional wooden blades stacked near top of post
    post.arms.forEach((arm, idx) => {
      const bladeY = y + 1.22 - idx * 0.14;
      const yaw = -arm.angleRad;
      const cx = post.x + Math.cos(arm.angleRad) * 0.21;
      const cz = post.z + Math.sin(arm.angleRad) * 0.21;
      kit.box("cedar", 0xd59f64, cx, bladeY, cz, 0.44, 0.1, 0.045, 0, yaw, 0);
    });
    // Small iron bracket & warm hanging trail lantern (matches wayfinding-pavilion-v2 master)
    kit.box("harborSlate", 0x454c56, post.x + 0.14, y + 0.86, post.z, 0.2, 0.035, 0.035);
    kit.orb(kit.glow, 0xffd27d, post.x + 0.21, y + 0.77, post.z, 0.085, 0.11, 0.085);
    const lantern = new T.PointLight(0xffb454, 0.55, 3.2);
    lantern.position.set(post.x + 0.21, y + 0.78, post.z);
    kit.lamps.push(lantern);
  }
}

export function signpostDistanceScreenPx(post: SignpostNode, view: View): number {
  return view.z * UNIT * 0.5 + (post.act ? 0 : 0);
}
