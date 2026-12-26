import { posts } from "../../sim/town/community";
import type { Walker } from "../../sim/town/navigation";
import {
  cos,
  deckTop,
  east,
  height,
  type Point,
  point,
  sin,
  south,
  supportHeight,
  UNIT,
} from "../../sim/town/world";
import {
  CHAR_TEXELS_PER_METRE,
  companions,
  type Emote,
  type Pose,
  TEXELS_PER_METRE,
  walkCycles,
} from "./texels";

const frames = companions.frames;
export type Role = (typeof posts)[number]["role"];
export const stations = {
  operator: { zone: 20, icon: "bolt" },
  researcher: { zone: 18, icon: "bulb" },
  lockkeeper: { zone: 17, icon: "gear" },
  patcher: { zone: 19, icon: "gear" },
  scholar_notes: { zone: 21, icon: "bulb" },
  gramophone: { zone: "cafe", icon: "music" },
  scheduler: { zone: 22, icon: "gear" },
} as const;
export type Station = keyof typeof stations;
export const objects = {
  gramophone: { x: -6.57, y: 1.205, z: 5.74 },
  cat: { x: -5.18, y: deckTop, z: 5.73 },
  scheduler: { x: 16.86, y: 2.02, z: 12.5 },
} as const;
export function stationAt(role: Station | "cat") {
  if (role in objects) return objects[role as keyof typeof objects];
  const { home } = posts.find((p) => p.role === role)!;
  const x = east(home),
    z = south(home);
  return { x, y: height(x, z), z };
}
// A status bubble belongs to the space above a bench, never to a
// passing walker. Compare projected boxes in metres, independently
// of camera zoom and device pixel ratio, before applying the bounce.
export function bubbleSpace(walkers: readonly Point[], x: number, tip: number, w: number, h: number) {
  let gap = 0.185;
  for (let i = 0; i < 2; i++) {
    const p = walkers[i];
    if (!p) continue;
    const u = east(p);
    const horizontal = Math.abs(u - x) - w * 0.605 - 0.348;
    if (horizontal >= gap) continue;
    const z = south(p),
      feet = z * sin - supportHeight(u, z) * cos;
    const head = feet - (i === 0 ? frames.down_idle.height + 0.238 : frames.scholar_down_idle.height + 0.044);
    gap = Math.min(gap, Math.max(horizontal, tip - feet - h * 1.21, head - tip));
  }
  const t = Math.max(0, gap / 0.185);
  return t * t * (3 - 2 * t);
}

export function emoteAt(hit: Point, walkers?: readonly Point[]) {
  for (const role of [...(Object.keys(stations) as Station[]), "cat"] as const) {
    const { x, y, z } = stationAt(role);
    const station = role === "cat" ? "gramophone" : role;
    const feet = point(x, z * sin - y * cos);
    const body = role === "scheduler" ? { width: 0.81, height: 0 } : frames[role];
    const rise = (feet.y - hit.y) / UNIT;
    const icon = frames[stations[station].icon];
    const top = role === "cat" ? body.height : body.height + 0.16 + icon.height * 1.15;
    if (
      walkers &&
      rise > body.height &&
      bubbleSpace(walkers, x, z * sin - y * cos - body.height - 0.075, icon.width, icon.height) < 0.1
    )
      continue;
    if (
      Math.abs(hit.x - feet.x) / UNIT <= Math.max(0.295, body.width / 2) &&
      rise >= (role === "scheduler" ? -1.4 : -0.01) &&
      rise <= top
    )
      return station;
  }
  return null;
}
export function emoteState(nearby: number, hovered: boolean, focus: boolean) {
  if (hovered || nearby <= 1.65) return "active";
  return focus ? "focus" : "idle";
}
// Heel to toe in the two contact cels spans 30 (28) character texels.
// One step takes two phases. The path integrator reports actual distance,
// so a wall, a slower patrol or a change in display rate cannot drive it.
export function beatDistance(role: keyof typeof walkCycles) {
  return ((role === "maker" ? 15 : 14) * UNIT) / CHAR_TEXELS_PER_METRE;
}
// In profile the toe stays visible through take-off. The front and rear
// cels hide the old foot half a beat earlier as the other knee swings past.
// Advance the centre of pressure only at a footfall or a change of facing.
export const plantBeats = 1.5;
export const bootOffset = 8 / CHAR_TEXELS_PER_METRE;
export type FootPlant = { x: number; z: number; dx: number; dz: number; weight: number; landed: boolean };
export function footPlant(role: keyof typeof walkCycles) {
  const beat = beatDistance(role);
  let step = -1,
    lastStride = -1,
    face: Walker["face"] | undefined;
  let previousX = 0,
    previousY = 0,
    needsHeading = true;
  const anchor: FootPlant = { x: 0, z: 0, dx: 0, dz: 0, weight: 0, landed: false };
  return (p: Walker) => {
    const phase = p.stride / beat,
      n = Math.floor(phase / 2);
    const dx = p.x - previousX,
      dy = p.y - previousY,
      dist = Math.hypot(dx, dy);
    previousX = p.x;
    previousY = p.y;
    anchor.landed = p.walking && (n !== step || p.stride < lastStride);
    if (!p.walking) {
      step = -1;
      needsHeading = true;
      anchor.weight = 0;
      return anchor;
    }
    const side = p.face === "left" || p.face === "right";
    const t = phase - n * 2;
    const delta = (side ? 1 : plantBeats * 0.5) - t;
    const moving = dist > 0.001 && dist <= 0.25 * UNIT;
    if (anchor.landed || face !== p.face || dist > 0.25 * UNIT || (needsHeading && moving)) {
      needsHeading = !moving;
      anchor.dx = moving ? dx / dist : p.face === "left" ? -1 : p.face === "right" ? 1 : 0;
      anchor.dz = moving ? dy / dist : p.face === "up" ? -1 : p.face === "down" ? 1 : 0;
      anchor.x = east(p) + (anchor.dx * delta * beat) / UNIT + (side ? 0 : (n % 2 ? 1 : -1) * bootOffset);
      anchor.z = south(p) + (anchor.dz * delta * beat) / UNIT;
      step = n;
      face = p.face;
    }
    // The footprint is revealed only while the sole is bearing weight.
    anchor.weight = side ? 1 : Math.min(1, Math.max(0, (plantBeats - t) * 5));
    lastStride = p.stride;
    return anchor;
  };
}
export function gait(role: Role, p: Walker): { id: Pose; mirror: boolean; lift: number } {
  if (role !== "maker" && role !== "scholar") return { id: role, mirror: false, lift: 0 };
  const dir = p.face === "left" || p.face === "right" ? "side" : p.face;
  const beat = beatDistance(role);
  const tick = p.walking ? p.stride / beat : 0;
  const key = Math.round(tick + 1e-9);
  const phase = p.walking ? 1 + (key % 4) : 0;
  const id = walkCycles[role][dir][phase]!;
  // The passing cel contains the extra rows above the planted foot.
  return { id, mirror: p.face === "left", lift: frames[id].rise / CHAR_TEXELS_PER_METRE };
}

// Horizontal runs of a one-texel ring. Share the same footprint with L3.
export const cursorPixels: { x: number; z: number; width: number }[] = [];
for (let z = -6; z <= 6; z++) {
  let start = -6;
  for (let x = -6; x <= 7; x++) {
    const d = x * x + z * z;
    if (d <= 41 && d >= 27) continue;
    if (x > start)
      cursorPixels.push({
        x: ((start + x - 1) * 0.5) / TEXELS_PER_METRE,
        z: z / TEXELS_PER_METRE,
        width: (x - start) / TEXELS_PER_METRE,
      });
    start = x + 1;
  }
}
export function iconSize(id: Emote, mode: ReturnType<typeof emoteState>) {
  return frames[id].height * (mode === "active" ? 1.09 : mode === "focus" ? 1 : 0.88);
}
