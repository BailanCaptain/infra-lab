import { center, type Point, sin, UNIT, WORLD_H, WORLD_W } from "../../sim/town/world";

export const MAX_VIEW_METRES = 128;
export const distances = ["overview", "neighborhood", "stroll", "focus"] as const;
export type Distance = (typeof distances)[number];
export type SafeInsets = { left?: number; right?: number; bottom?: number };
type NormalizedInsets = { left: number; right: number; bottom: number };

export function zooms(w: number, h: number) {
  const safeW = Math.max(1, w);
  const safeH = Math.max(1, h);
  const width = Math.min(safeW, 2.6 * safeH);
  const overview = Math.max(width / (MAX_VIEW_METRES * UNIT), safeH / (WORLD_H * sin));
  return {
    overview,
    neighborhood: Math.max(overview, width / (35.5 * UNIT)),
    stroll: Math.max(overview, width / (24.2 * UNIT)),
    focus: Math.max(overview, width / (16.65 * UNIT)),
  };
}
export type View = { x: number; y: number; w: number; h: number; z: number };
export function clamp(x: number, min: number, max: number) {
  return Math.max(min, Math.min(max, x));
}
function axis(value: number, half: number, extent: number) {
  return half * 2 >= extent ? extent / 2 : clamp(value, half, extent - half);
}
function nearestMode(z: number, stops: ReturnType<typeof zooms>): Distance {
  const lz = Math.log(Math.max(1e-6, z));
  return distances.reduce((a, b) =>
    Math.abs(lz - Math.log(Math.max(1e-6, stops[a]))) < Math.abs(lz - Math.log(Math.max(1e-6, stops[b])))
      ? a
      : b,
  );
}

export class Camera {
  mode: Distance = "stroll";
  x = center.x;
  y = center.y;
  z = 1;
  target = { x: center.x, y: center.y, z: 1 };
  w = 0;
  h = 0;
  private following = false;
  private insets: NormalizedInsets = { left: 0, right: 0, bottom: 0 };
  anchor: { world: Point; pixel: Point } | null = null;

  private insetOffset(z: number, insets: NormalizedInsets = this.insets): Point {
    if (!insets.left && !insets.right && !insets.bottom) return { x: 0, y: 0 };
    if (this.w <= 0 || this.h <= 0 || z <= 0) return { x: 0, y: 0 };
    const stops = zooms(this.w, this.h);
    // Automatically attenuate safe-inset framing offset as the camera pulls out to full-park overview
    // so the 8-Act panorama stays symmetrically centered without fighting world edge clamps.
    const lo = stops.overview * 1.05;
    const hi = Math.max(lo + 1e-4, stops.neighborhood);
    const t = clamp((z - lo) / (hi - lo), 0, 1);
    const weight = t * t * (3 - 2 * t);
    const maxX = this.w * 0.38;
    const maxY = this.h * 0.38;
    const ox = clamp((insets.right - insets.left) * 0.5, -maxX, maxX) * weight;
    const oy = clamp(insets.bottom * 0.5, 0, maxY) * weight;
    return { x: ox / z, y: oy / z };
  }

  /** Logical world point currently framed at the unobstructed visual center of the viewport. */
  logicalTarget(): Point {
    const off = this.insetOffset(this.target.z);
    return { x: this.target.x - off.x, y: this.target.y - off.y };
  }

  /**
   * Update floating UI safe insets (in CSS pixels) without resizing the WebGL canvas.
   * Smoothly re-centers the current logical target inside the unobstructed area.
   */
  setSafeInsets(next: SafeInsets): boolean {
    const normalized: NormalizedInsets = {
      left: Math.max(0, Number.isFinite(next.left) ? (next.left ?? 0) : 0),
      right: Math.max(0, Number.isFinite(next.right) ? (next.right ?? 0) : 0),
      bottom: Math.max(0, Number.isFinite(next.bottom) ? (next.bottom ?? 0) : 0),
    };
    if (
      Math.abs(normalized.left - this.insets.left) < 0.5 &&
      Math.abs(normalized.right - this.insets.right) < 0.5 &&
      Math.abs(normalized.bottom - this.insets.bottom) < 0.5
    ) {
      return false;
    }
    const prevOff = this.insetOffset(this.target.z, this.insets);
    const nextOff = this.insetOffset(this.target.z, normalized);
    this.insets = normalized;
    this.anchor = null;
    this.target = {
      x: this.target.x - prevOff.x + nextOff.x,
      y: this.target.y - prevOff.y + nextOff.y,
      z: this.target.z,
    };
    this.bound(this.target);
    return true;
  }

  resize(w: number, h: number) {
    if (this.w === w && this.h === h) return;
    const prev = this.w ? zooms(this.w, this.h) : null;
    const prevOff = prev ? this.insetOffset(this.target.z) : { x: 0, y: 0 };
    const focus = { x: this.target.x - prevOff.x, y: this.target.y - prevOff.y };
    this.w = w;
    this.h = h;
    const next = zooms(w, h);
    const ratio = prev ? this.target.z / prev[this.mode] : 1;
    this.z = this.target.z = clamp(next[this.mode] * ratio, next.overview, next.focus * 1.35);
    const nextOff = this.insetOffset(this.target.z);
    if (prev) {
      this.x = this.target.x = focus.x + nextOff.x;
      this.y = this.target.y = focus.y + nextOff.y;
    }
    this.anchor = null;
    this.bound(this);
    this.bound(this.target);
  }
  private bound(p: Point & { z: number }) {
    const half = this.w / (2 * p.z);
    const sea = clamp((WORLD_W / 2 - half) * 0.55, 0, 12 * UNIT);
    p.x = axis(p.x, half, WORLD_W + sea);
    p.y = axis(p.y - ((1 - sin) * WORLD_H) / 2, this.h / 2 / p.z, WORLD_H * sin) + ((1 - sin) * WORLD_H) / 2;
  }
  get view(): View {
    return {
      x: this.x - this.w / 2 / this.z,
      y: this.y - this.h / 2 / this.z,
      w: this.w,
      h: this.h,
      z: this.z,
    };
  }
  project(p: Point): Point {
    return { x: this.x + (p.x - this.w / 2) / this.z, y: this.y + (p.y - this.h / 2) / this.z };
  }
  select(mode: Distance, point?: Point) {
    this.following = false;
    this.mode = mode;
    this.anchor = null;
    const z = zooms(this.w, this.h)[mode];
    const base =
      point ??
      (mode === "overview"
        ? center
        : (() => {
            const curOff = this.insetOffset(this.z);
            return { x: this.x - curOff.x, y: this.y - curOff.y };
          })());
    const off = this.insetOffset(z);
    this.target = {
      x: base.x + off.x,
      y: base.y + off.y,
      z,
    };
    this.bound(this.target);
  }
  aimTo(next: { x: number; y: number; z: number }) {
    this.following = false;
    this.anchor = null;
    const stops = zooms(this.w, this.h);
    const z = clamp(next.z, stops.overview, stops.focus * 1.38);
    const off = this.insetOffset(z);
    this.target = { x: next.x + off.x, y: next.y + off.y, z };
    this.bound(this.target);
    this.mode = nearestMode(z, stops);
  }
  wheel(pixel: Point, delta: number): void {
    this.following = false;
    if (this.mode === "overview" && delta >= 0) return;
    const stops = zooms(this.w, this.h);
    const z = clamp(this.target.z * Math.exp(-delta * 0.0017), stops.neighborhood, stops.focus * 1.35);
    const world = this.project(pixel);
    this.anchor = { world, pixel };
    this.target = { x: world.x - (pixel.x - this.w / 2) / z, y: world.y - (pixel.y - this.h / 2) / z, z };
    this.bound(this.target);
    this.mode = nearestMode(z, stops);
  }
  pan(dx: number, dy: number) {
    this.following = false;
    this.anchor = null;
    this.x -= dx / this.z;
    this.y -= dy / this.z;
    this.bound(this);
    this.target = { x: this.x, y: this.y, z: this.z };
  }
  follow(p: Point) {
    this.following = true;
    this.anchor = null;
    const off = this.insetOffset(this.target.z);
    const fx = p.x + off.x;
    const fy = p.y + off.y;
    const visW = Math.max(this.w * 0.3, this.w - this.insets.left - this.insets.right);
    const visH = Math.max(this.h * 0.3, this.h - this.insets.bottom);
    const sx = (visW / this.target.z) * 0.19,
      sy = (visH / this.target.z) * 0.21;
    this.target.x = clamp(this.target.x, fx - sx, fx + sx);
    this.target.y = clamp(this.target.y, fy - sy, fy + sy);
    this.bound(this.target);
  }
  finish() {
    this.x = this.target.x;
    this.y = this.target.y;
    this.z = this.target.z;
    this.anchor = null;
  }
  tick(dt: number) {
    const response = 1 - Math.exp(-dt * 11);
    const t = this.following ? 1 - Math.exp(-dt * 6.4) : response;
    this.z += (this.target.z - this.z) * response;
    if (this.anchor) {
      const { world, pixel } = this.anchor;
      this.x = world.x - (pixel.x - this.w / 2) / this.z;
      this.y = world.y - (pixel.y - this.h / 2) / this.z;
    } else {
      this.x += (this.target.x - this.x) * t;
      this.y += (this.target.y - this.y) * t;
    }
    this.bound(this);
    if (
      Math.abs(this.target.z - this.z) > 0.0001 ||
      Math.hypot(this.target.x - this.x, this.target.y - this.y) > 0.02
    )
      return true;
    this.finish();
    return false;
  }
}
