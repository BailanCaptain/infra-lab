import { center, cos, height, type Point, sin, UNIT, WORLD_H, WORLD_W } from "../../sim/town/world";

export const MAX_VIEW_METRES = 128;
export const DEFAULT_NEIGHBORHOOD_METRES = 38.5;
export const DEFAULT_STROLL_METRES = 29.2;
export const DEFAULT_FOCUS_METRES = 16.65;
export const ENCLAVE_STAY_RADIUS_METRES = 2.5;
const DEFAULT_ENCLAVE_SPAN_X_METRES = 13.6;
const DEFAULT_ENCLAVE_SPAN_Z_METRES = 9.6;
// Full 8-Act `plazaBounds` envelope in metres (`enclaves.ts`: [-38.8..+39.1, -32.8..+31.4]) + 0.6m margin.
const OVERVIEW_ENV_WEST_M = -39.4;
const OVERVIEW_ENV_EAST_M = 39.7;
const OVERVIEW_ENV_NORTH_PROJ_M = -32.8 * sin - 3.6 * cos;
const OVERVIEW_ENV_SOUTH_PROJ_M = 31.4 * sin + 2.8 * cos;
export const distances = ["overview", "neighborhood", "stroll", "focus"] as const;
export type Distance = (typeof distances)[number];
export type SafeInsets = {
  left?: number;
  right?: number;
  bottom?: number;
  /** Height used to fit the plaza. Placement always uses the actual bottom inset. */
  fitBottom?: number;
};
export type EnclaveFrameTarget =
  | Point
  | {
      readonly center: Point;
      readonly subject?: Point;
      readonly spanX?: number;
      readonly spanZ?: number;
      readonly bounds?: readonly [x0: number, z0: number, x1: number, z1: number];
      readonly elevation?: number;
    };
type NormalizedInsets = Required<SafeInsets>;

function insetPixels(value = 0) {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function zooms(w: number, h: number) {
  const safeW = Math.max(1, w);
  const safeH = Math.max(1, h);
  const width = Math.min(safeW, 2.6 * safeH);
  const overview = Math.max(width / (MAX_VIEW_METRES * UNIT), safeH / (WORLD_H * sin));
  return {
    overview,
    neighborhood: Math.max(overview, width / (DEFAULT_NEIGHBORHOOD_METRES * UNIT)),
    stroll: Math.max(overview, width / (DEFAULT_STROLL_METRES * UNIT)),
    focus: Math.max(overview, width / (DEFAULT_FOCUS_METRES * UNIT)),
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
  private insets: NormalizedInsets = { left: 0, right: 0, bottom: 0, fitBottom: 0 };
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
    let oy = clamp(insets.bottom * 0.5, 0, maxY) * weight;
    if (this.activeEnclave && insets.bottom > insets.fitBottom) {
      // The plaza can be asymmetric. Keep its actual centerpiece subject inside the
      // exposed strip above the film even in short windows or near southern cliffs.
      const exposed = Math.max(0, this.h - insets.bottom);
      const subjectY = this.h / 2 + this.activeEnclave.subjectOffsetY * z - oy;
      const minY = Math.min(exposed * 0.5, Math.max(24, exposed * 0.2));
      const maxYExposed = Math.max(minY, exposed - Math.min(exposed * 0.5, Math.max(20, exposed * 0.22)));
      oy += subjectY - clamp(subjectY, minY, maxYExposed);
    }
    return { x: ox / z, y: oy / z };
  }

  // Preserve active Enclave framing metadata so setSafeInsets() can recompute fit zoom cleanly.
  private activeEnclave: {
    targetInput: EnclaveFrameTarget;
    preferredMode: Exclude<Distance, "overview">;
    stayRadiusMetres: number;
    subjectOffsetY: number;
    aimBase: Point;
  } | null = null;
  getActiveEnclave() {
    return this.activeEnclave ? { ...this.activeEnclave } : null;
  }
  private logicalTargetInternal(): Point {
    const off = this.insetOffset(this.target.z);
    return { x: this.target.x - off.x, y: this.target.y - off.y };
  }
  /** Logical world point currently framed at the unobstructed visual center of the viewport. */
  logicalTarget(): Point {
    return this.logicalTargetInternal();
  }

  /**
   * Update floating UI safe insets (in CSS pixels) without resizing the WebGL canvas.
   * Placement-only changes preserve the current zoom, including a nearby view kept in place.
   */
  setSafeInsets(next: SafeInsets): boolean {
    const normalized: NormalizedInsets = {
      left: insetPixels(next.left),
      right: insetPixels(next.right),
      bottom: insetPixels(next.bottom),
      fitBottom: insetPixels(next.fitBottom ?? next.bottom),
    };
    const refit =
      Math.abs(normalized.left - this.insets.left) >= 0.5 ||
      Math.abs(normalized.right - this.insets.right) >= 0.5 ||
      Math.abs(normalized.fitBottom - this.insets.fitBottom) >= 0.5;
    if (!refit && Math.abs(normalized.bottom - this.insets.bottom) < 0.5) return false;
    const prevOff = this.insetOffset(this.target.z, this.insets);
    this.insets = normalized;
    this.anchor = null;
    if (this.activeEnclave && refit) {
      const { targetInput, preferredMode, stayRadiusMetres } = this.activeEnclave;
      this.frameEnclave(targetInput, preferredMode, stayRadiusMetres, true);
      return true;
    }
    const nextOff = this.insetOffset(this.target.z, normalized);
    if (this.activeEnclave) {
      this.target = {
        x: this.activeEnclave.aimBase.x + nextOff.x,
        y: this.activeEnclave.aimBase.y + nextOff.y,
        z: this.target.z,
      };
    } else {
      this.target = {
        x: this.target.x - prevOff.x + nextOff.x,
        y: this.target.y - prevOff.y + nextOff.y,
        z: this.target.z,
      };
    }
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
    if (this.activeEnclave) {
      const { targetInput, preferredMode, stayRadiusMetres } = this.activeEnclave;
      this.anchor = null;
      this.frameEnclave(targetInput, preferredMode, stayRadiusMetres, true);
      this.finish();
      return;
    }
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
  private bound(p: Point & { z: number }, blendEnvelope = true) {
    const half = this.w / (2 * p.z);
    const halfH = this.h / (2 * p.z);
    const sea = clamp((WORLD_W / 2 - half) * 0.55, 0, 12 * UNIT);
    p.x = axis(p.x, half, WORLD_W + sea);
    p.y = axis(p.y - ((1 - sin) * WORLD_H) / 2, halfH, WORLD_H * sin) + ((1 - sin) * WORLD_H) / 2;

    // Smoothly contain the full 8-Act envelope [-38.8..+39.1, -32.8..+31.4] as zoom approaches overview
    // so off-center wheel zoom-out (e.g. from Act 8 at 1024x768) never clips Act 1 on the opposite flank.
    // Note: idempotent clamping — when `blendEnvelope === false` we only hard-clamp to world bounds so
    // tick() converges strictly to `target` without re-applying the partial smoothstep blend forever (P1-1).
    if (blendEnvelope && this.w > 0 && this.h > 0 && p.z > 0) {
      const stops = zooms(this.w, this.h);
      if (p.z <= stops.overview * 1.24) {
        const u = 1 - clamp((p.z - stops.overview * 1.02) / (stops.overview * 0.22), 0, 1);
        const weight = u * u * (3 - 2 * u);
        const envLeft = WORLD_W / 2 + OVERVIEW_ENV_WEST_M * UNIT;
        const envRight = WORLD_W / 2 + OVERVIEW_ENV_EAST_M * UNIT;
        const minCenterX = envRight - half;
        const maxCenterX = envLeft + half;
        const containedX =
          minCenterX <= maxCenterX ? clamp(p.x, minCenterX, maxCenterX) : (envLeft + envRight) * 0.5;
        p.x += (containedX - p.x) * weight;

        const envTop = WORLD_H / 2 + OVERVIEW_ENV_NORTH_PROJ_M * UNIT;
        const envBot = WORLD_H / 2 + OVERVIEW_ENV_SOUTH_PROJ_M * UNIT;
        const minCenterY = envBot - halfH;
        const maxCenterY = envTop + halfH;
        const containedY =
          minCenterY <= maxCenterY ? clamp(p.y, minCenterY, maxCenterY) : (envTop + envBot) * 0.5;
        p.y += (containedY - p.y) * weight;
      }
    }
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
    this.activeEnclave = null;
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
  /**
   * Calm Zero-Cut Enclave Framing:
   * Supports both symmetric `{ center, spanX, spanZ }` and exact asymmetric 4-edge
   * `bounds: [x0, z0, x1, z1]` (with safe-inset compensation and automatic zoom-out
   * beyond `stroll` to fit the plaza; a taller film may overlap peripheral scenery).
   */
  frameEnclave(
    targetInput: EnclaveFrameTarget,
    preferredMode: Exclude<Distance, "overview"> = "stroll",
    stayRadiusMetres = ENCLAVE_STAY_RADIUS_METRES,
    forceRecompute = false,
  ): boolean {
    const target: Point = "center" in targetInput ? targetInput.center : targetInput;
    const subject: Point = ("center" in targetInput && targetInput.subject) || target;
    if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) return false;
    this.following = false;
    this.anchor = null;
    const current = this.logicalTarget();
    const preservedBase = this.activeEnclave?.aimBase ?? current;
    this.activeEnclave = {
      targetInput,
      preferredMode,
      stayRadiusMetres,
      subjectOffsetY: subject.y - preservedBase.y,
      aimBase: preservedBase,
    };

    const rawBounds = "center" in targetInput ? targetInput.bounds : undefined;
    let boxLeft: number;
    let boxRight: number;
    let boxTop: number;
    let boxBottom: number;

    if (rawBounds) {
      const [x0, z0, x1, z1] = rawBounds;
      const elev =
        ("center" in targetInput ? targetInput.elevation : undefined) ??
        height(0.5 * (x0 + x1), 0.5 * (z0 + z1));
      boxLeft = WORLD_W / 2 + (x0 - 0.5) * UNIT;
      boxRight = WORLD_W / 2 + (x1 + 0.5) * UNIT;
      boxTop = WORLD_H / 2 + (z0 * sin - (elev + 1.75) * cos) * UNIT;
      boxBottom = WORLD_H / 2 + (z1 * sin - (elev - 0.35) * cos) * UNIT;
    } else {
      const spanX =
        "center" in targetInput && targetInput.spanX !== undefined
          ? targetInput.spanX
          : DEFAULT_ENCLAVE_SPAN_X_METRES;
      const spanZ =
        "center" in targetInput && targetInput.spanZ !== undefined
          ? targetInput.spanZ
          : DEFAULT_ENCLAVE_SPAN_Z_METRES;
      const halfW = Math.max(3.0, spanX * 0.5) * UNIT;
      const halfH = Math.max(2.2, spanZ * 0.5 * sin) * UNIT;
      boxLeft = target.x - halfW;
      boxRight = target.x + halfW;
      boxTop = target.y - halfH;
      boxBottom = target.y + halfH;
    }

    if (this.w > 0 && this.h > 0) {
      const stops = zooms(this.w, this.h);
      const visW = Math.max(this.w * 0.35, this.w - this.insets.left - this.insets.right);
      const visH = Math.max(this.h * 0.35, this.h - this.insets.fitBottom);

      if (!forceRecompute && this.mode !== "overview") {
        const aimRef = rawBounds ? { x: 0.5 * (boxLeft + boxRight), y: 0.5 * (boxTop + boxBottom) } : target;
        const distMetres = Math.hypot(current.x - aimRef.x, current.y - aimRef.y) / UNIT;
        const viewLeft = this.target.x - this.w / (2 * this.target.z);
        // Check the same compact viewport used for zoom, undoing film placement.
        const fitOff = this.insetOffset(this.target.z, { ...this.insets, bottom: this.insets.fitBottom });
        const viewTop = current.y + fitOff.y - this.h / (2 * this.target.z);
        const safeLeft = viewLeft + this.insets.left / this.target.z;
        const safeRight = viewLeft + (this.w - this.insets.right) / this.target.z;
        const safeTop = viewTop;
        const safeBottom = viewTop + (this.h - this.insets.fitBottom) / this.target.z;
        const subjectY = this.h / 2 + (subject.y - this.target.y) * this.target.z;
        const tol = 0.25 * UNIT;
        const fitsSafeViewport =
          boxLeft >= safeLeft - tol &&
          boxRight <= safeRight + tol &&
          boxTop >= safeTop - tol &&
          boxBottom <= safeBottom + tol &&
          (this.insets.bottom <= this.insets.fitBottom ||
            (subjectY >= 16 && subjectY < this.h - this.insets.bottom));
        const zoomValid = this.target.z >= stops.neighborhood * 0.78 && this.target.z <= stops.stroll * 1.08;
        const maxStay = rawBounds ? Math.max(stayRadiusMetres, 4.2) : stayRadiusMetres;
        if (distMetres <= maxStay && zoomValid && fitsSafeViewport) {
          return false;
        }
      }

      const boxW = Math.max(1, boxRight - boxLeft);
      const boxH = Math.max(1, boxBottom - boxTop);
      const maxFitZ = Math.min(visW / boxW, visH / boxH);
      const desiredZ = stops[preferredMode];
      const fitZ = clamp(Math.min(desiredZ, maxFitZ), stops.overview * 1.08, desiredZ);
      const aimBase = rawBounds ? { x: 0.5 * (boxLeft + boxRight), y: 0.5 * (boxTop + boxBottom) } : target;
      this.activeEnclave.aimBase = aimBase;
      this.activeEnclave.subjectOffsetY = subject.y - aimBase.y;
      const off = this.insetOffset(fitZ);
      this.target = { x: aimBase.x + off.x, y: aimBase.y + off.y, z: fitZ };
      this.bound(this.target);
      const resolvedMode = nearestMode(fitZ, stops);
      this.mode = resolvedMode === "overview" ? "neighborhood" : resolvedMode;
      return true;
    }

    this.select(preferredMode, target);
    return true;
  }
  aimTo(
    next: { x: number; y: number; z: number },
    activeEnclave: {
      targetInput: EnclaveFrameTarget;
      preferredMode: Exclude<Distance, "overview">;
      stayRadiusMetres: number;
    } | null = null,
  ) {
    this.following = false;
    if (activeEnclave) {
      const input = activeEnclave.targetInput;
      const centerPt = "center" in input ? input.center : input;
      const subject = ("center" in input && input.subject) || centerPt;
      this.activeEnclave = {
        ...activeEnclave,
        aimBase: { x: next.x, y: next.y },
        subjectOffsetY: subject.y - next.y,
      };
    } else {
      this.activeEnclave = null;
    }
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
    this.activeEnclave = null;
    const stops = zooms(this.w, this.h);
    if (this.mode === "overview" && delta >= 0 && this.target.z <= stops.overview * 1.001) return;
    const z = clamp(this.target.z * Math.exp(-delta * 0.0017), stops.overview, stops.focus * 1.35);
    const world = this.project(pixel);
    const rawX = world.x - (pixel.x - this.w / 2) / z;
    const rawY = world.y - (pixel.y - this.h / 2) / z;
    this.target = { x: rawX, y: rawY, z };
    this.bound(this.target);
    // When world or overview envelope clamping shifts target off the cursor ray beyond sub-pixel
    // tolerance, release ray-anchor immediately so tick() converges strictly to target (P1-1).
    const clampedByEnvelope = Math.hypot(this.target.x - rawX, this.target.y - rawY) > 0.005;
    this.anchor = clampedByEnvelope ? null : { world, pixel };
    this.mode = z <= stops.overview * 1.06 ? "overview" : nearestMode(z, stops);
  }
  pan(dx: number, dy: number) {
    this.following = false;
    this.activeEnclave = null;
    this.anchor = null;
    this.x -= dx / this.z;
    this.y -= dy / this.z;
    this.bound(this);
    this.target = { x: this.x, y: this.y, z: this.z };
  }
  follow(p: Point) {
    this.following = true;
    this.activeEnclave = null;
    this.anchor = null;
    const off = this.insetOffset(this.target.z);
    this.target.x = p.x + off.x;
    this.target.y = p.y + off.y;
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
    const t = this.following ? 1 - Math.exp(-dt * 8.5) : response;
    this.z += (this.target.z - this.z) * response;
    if (this.anchor && Math.abs(this.target.z - this.z) <= 0.0001) {
      this.z = this.target.z;
      this.anchor = null;
    }
    if (this.anchor) {
      const { world, pixel } = this.anchor;
      this.x = world.x - (pixel.x - this.w / 2) / this.z;
      this.y = world.y - (pixel.y - this.h / 2) / this.z;
    } else {
      this.x += (this.target.x - this.x) * t;
      this.y += (this.target.y - this.y) * t;
    }
    this.bound(this, false);
    if (
      Math.abs(this.target.z - this.z) > 0.0001 ||
      Math.hypot(this.target.x - this.x, this.target.y - this.y) > 0.02
    )
      return true;
    this.finish();
    return false;
  }
}
