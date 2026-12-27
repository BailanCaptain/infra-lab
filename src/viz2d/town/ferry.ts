import * as T from "three";
import { inner, land, waterLine } from "../../sim/town/park";
import {
  type FerryTravelPlan,
  resolveFerryTravel,
  sampleFerrySpline,
  WAYPOINTS,
  type WaypointId,
  type WaypointNode,
} from "../../sim/town/waypoints";
import {
  brookLevel,
  brookLip,
  cos,
  eastBrook,
  headwater,
  lowerLevel,
  lowerLip,
  type Point,
  point,
  projected,
  sin,
  upperLevel,
  upperLip,
} from "../../sim/town/world";
import type { Kit } from "./scene";

function fallSurfaceY(
  course: typeof headwater,
  x: number,
  z: number,
  lipBase: number,
  level: number,
  base: number,
): number | null {
  const line = course.section(z);
  const u = Math.max(0, Math.min(1, 0.5 + (x - line.x) / (2 * (line.r + 0.019))));
  const lip =
    lipBase + 0.049 * Math.sin(u * 12.3) + 0.036 * Math.sin(u * 27.3 + 0.6) + 0.021 * Math.cos(u * 38);
  if (z <= lip) return level;
  if (z >= lip + 0.228) return null;
  // Invert monotonic z(f) = lip + 0.228*f + 0.032*sin(pi*f) matching water.ts exactly
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 12; i++) {
    const mid = 0.5 * (lo + hi);
    const zm = lip + 0.228 * mid + 0.032 * Math.sin(Math.PI * mid);
    if (zm < z) lo = mid;
    else hi = mid;
  }
  const f = 0.5 * (lo + hi);
  return Math.max(base, level - (level - base + 0.065) * f ** 1.63);
}

/**
 * Exact water surface height matching water.ts stepped inner falls and continuous outer waterways.
 */
export function ferryWaterHeight(x: number, z: number): number {
  if (!inner(x, z)) return waterLine(x, z);
  if (headwater.contains(x, z, 0.8)) {
    const upper = fallSurfaceY(headwater, x, z, upperLip, upperLevel, lowerLevel);
    if (upper !== null) return upper;
    const lower = fallSurfaceY(headwater, x, z, lowerLip, lowerLevel, 0);
    if (lower !== null) return lower;
    return 0;
  }
  if (eastBrook.contains(x, z, 0.8)) {
    return fallSurfaceY(eastBrook, x, z, brookLip, 0, brookLevel) ?? brookLevel;
  }
  if (x >= 1.69 && x <= 6.94 && z >= -0.55 && z <= 4.09) return -0.19;
  return 0;
}

export interface FerryRidePose {
  mode: "boat" | "bell";
  from: WaypointNode | null;
  to: WaypointNode;
  progress: number;
  x: number;
  z: number;
  yaw: number;
  cameraTarget: Point;
  irisAlpha: number;
}

interface WakeRipple {
  x: number;
  z: number;
  age: number;
}

const MAX_RIPPLES = 18;

/**
 * Deterministic zero-GC controller for Layer 3 riverboat ferry glides
 * and cross-watershed forest bell-pavilion relays.
 */
export class FerryRideController {
  private plan: FerryTravelPlan | null = null;
  private elapsed = 0;
  private rippleTimer = 0;
  private ripples: WakeRipple[] = Array.from({ length: MAX_RIPPLES }, () => ({ x: 0, z: 0, age: 99 }));
  private rippleCursor = 0;
  private onArriveCallback: ((destination: WaypointNode) => void) | null = null;

  get active(): boolean {
    return this.plan !== null;
  }

  start(
    fromId: WaypointId | null,
    toId: WaypointId,
    options?: { reducedMotion?: boolean; onArrive?: (destination: WaypointNode) => void },
  ): FerryRidePose | null {
    const plan = resolveFerryTravel(fromId, toId);
    if (options?.reducedMotion) {
      options.onArrive?.(plan.to);
      return null;
    }
    this.plan = plan;
    this.elapsed = 0;
    this.rippleTimer = 0;
    for (const r of this.ripples) r.age = 99;
    this.onArriveCallback = options?.onArrive ?? null;
    return this.pose();
  }

  skip(): WaypointNode | null {
    if (!this.plan) return null;
    const dest = this.plan.to;
    const cb = this.onArriveCallback;
    this.plan = null;
    this.onArriveCallback = null;
    cb?.(dest);
    return dest;
  }

  /** Abort an active ride silently without triggering arrival teleport callback. */
  cancel(): void {
    this.plan = null;
    this.onArriveCallback = null;
    this.elapsed = 0;
    this.rippleTimer = 0;
    for (const r of this.ripples) r.age = 99;
  }

  tick(dt: number): FerryRidePose | null {
    if (!this.plan) return null;
    this.elapsed += Math.max(0, dt);
    for (const r of this.ripples) {
      if (r.age < 10) r.age += dt;
    }

    if (this.elapsed >= this.plan.durationSec) {
      const dest = this.plan.to;
      const cb = this.onArriveCallback;
      this.plan = null;
      this.onArriveCallback = null;
      cb?.(dest);
      return null;
    }

    const current = this.pose();
    if (current && current.mode === "boat") {
      this.rippleTimer += dt;
      if (this.rippleTimer >= 0.11) {
        this.rippleTimer = 0;
        const slot = this.ripples[this.rippleCursor]!;
        slot.x = current.x;
        slot.z = current.z;
        slot.age = 0;
        this.rippleCursor = (this.rippleCursor + 1) % MAX_RIPPLES;
      }
    }
    return current;
  }

  pose(): FerryRidePose | null {
    const plan = this.plan;
    if (!plan) return null;
    const progress = Math.max(0, Math.min(1, this.elapsed / Math.max(0.01, plan.durationSec)));
    if (plan.mode === "boat") {
      const sample = sampleFerrySpline(plan.knots, progress);
      const surfaceY = ferryWaterHeight(sample.x, sample.z) + 0.04;
      return {
        mode: "boat",
        from: plan.from,
        to: plan.to,
        progress,
        x: sample.x,
        z: sample.z,
        yaw: sample.yaw,
        cameraTarget: point(sample.x, sample.z * sin - surfaceY * cos),
        irisAlpha: 0,
      };
    }
    const mid = progress < 0.5 ? progress * 2 : (1 - progress) * 2;
    const targetNode = progress < 0.5 && plan.from ? plan.from : plan.to;
    return {
      mode: "bell",
      from: plan.from,
      to: plan.to,
      progress,
      x: targetNode.x,
      z: targetNode.z,
      yaw: 0,
      cameraTarget: projected(targetNode.landing),
      irisAlpha: Math.min(1, mid * 1.15),
    };
  }

  get activeRipples(): readonly WakeRipple[] {
    return this.ripples;
  }
}

const tilt = cos / sin;

/**
 * Canvas2D (L3 fallback & cartographic preview) renderer for the 9 bell-pavilion piers,
 * wake ripples, and active pixel wooden ferry dinghy.
 */
export function drawFerryPiers2D(
  g: CanvasRenderingContext2D,
  night: boolean,
  timeSec: number,
  nearPierId: WaypointId | null,
  ride: FerryRidePose | null,
  ripples?: readonly WakeRipple[],
): void {
  for (const wp of WAYPOINTS) {
    const py = wp.z - land(wp.x, wp.z) * tilt;
    const active = wp.id === nearPierId;
    // Cedar bell-post plinth & brass wind-bell beacon.
    g.fillStyle = night ? "#6d4e33" : "#b8844f";
    g.fillRect(wp.x - 0.36, py - 0.22, 0.72, 0.44);
    g.fillStyle = active ? "#e04f26" : "#f0c362";
    g.beginPath();
    g.arc(wp.x, py - 0.48, active ? 0.2 : 0.14, 0, Math.PI * 2);
    g.fill();

    // Moored pixel wooden skiff gently bobbing on the water surface unless currently sailing from here.
    if (ride?.mode === "boat" && ride.from?.id === wp.id) continue;
    const bob = Math.sin(timeSec * 2.1 + wp.act) * 0.04;
    const wy = wp.mooringZ - waterLine(wp.mooringX, wp.mooringZ) * tilt + bob;
    g.save();
    g.translate(wp.mooringX, wy);
    g.fillStyle = night ? "#5c3f28" : "#8d5b34";
    g.beginPath();
    g.ellipse(0, 0, 0.62, 0.27, 0.12, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#5ad4c6";
    g.beginPath();
    g.arc(0.38, -0.06, 0.08, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  if (ripples) {
    for (const r of ripples) {
      if (r.age >= 1.2) continue;
      const alpha = Math.max(0, 1 - r.age / 1.2) * 0.55;
      const wy = r.z - waterLine(r.x, r.z) * tilt;
      g.strokeStyle = `rgba(142, 240, 224, ${alpha.toFixed(3)})`;
      g.lineWidth = 0.06;
      g.beginPath();
      g.ellipse(r.x, wy, 0.22 + r.age * 0.55, 0.11 + r.age * 0.26, 0, 0, Math.PI * 2);
      g.stroke();
    }
  }

  if (ride?.mode === "boat") {
    const surfaceY = ferryWaterHeight(ride.x, ride.z) + 0.04;
    const wy = ride.z - surfaceY * tilt;
    const oarSweep = Math.sin(timeSec * 5.6) * 0.45;
    g.save();
    g.translate(ride.x, wy);
    g.rotate(ride.yaw);

    // Animated twin cedar oars extending port & starboard
    g.strokeStyle = "#d99f5e";
    g.lineWidth = 0.075;
    for (const side of [-1, 1]) {
      g.beginPath();
      g.moveTo(0.1, side * 0.42);
      g.lineTo(0.1 - Math.sin(oarSweep) * 0.56, side * (0.42 + Math.cos(oarSweep) * 0.62));
      g.stroke();
    }

    // Outer seasoned cedar hull (~2.06m x 0.96m) with tapered curved prow & stern
    g.fillStyle = "#7c4b25";
    g.beginPath();
    g.moveTo(1.05, 0);
    g.quadraticCurveTo(0.66, -0.49, -0.58, -0.47);
    g.quadraticCurveTo(-1.01, -0.34, -1.03, 0);
    g.quadraticCurveTo(-1.01, 0.34, -0.58, 0.47);
    g.quadraticCurveTo(0.66, 0.49, 1.05, 0);
    g.closePath();
    g.fill();

    // Honey-cedar inner deck & twin cabin thwart benches
    g.fillStyle = "#d8a164";
    g.beginPath();
    g.ellipse(-0.02, 0, 0.78, 0.37, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#ebc08a";
    g.fillRect(-0.56, -0.34, 0.2, 0.68);
    g.fillRect(0.38, -0.32, 0.18, 0.64);

    // Protagonist center deck marker & glowing cyan-gold bow lantern
    g.fillStyle = "#e04f26";
    g.beginPath();
    g.arc(-0.04, -0.04, 0.18, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#f2c66d";
    g.beginPath();
    g.arc(0.88, 0, 0.12, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#88fff0";
    g.beginPath();
    g.arc(0.88, 0, 0.08, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
}

export const FERRY_SKIFF_LENGTH_M = 2.08;
export const FERRY_SKIFF_BEAM_M = 0.96;

/**
 * Builds the ~2.08m x 0.96m honey-cedar scenic riverboat skiff (curved upswept prow & stern,
 * side gunwales, cabin thwart benches, animated twin rowing oars, and cyan-gold bow lantern)
 * on Three.js Kit so the standing protagonist rides stably on the center deck.
 */
export function mountFerrySkiff(kit: Kit): T.Bone {
  const skiff = kit.pivot(0, -24, 0);

  // Lower bilge chine & broad flat honey-cedar standing deck
  kit.box("cedar", 0x8b552b, -0.02, 0.03, 0, 1.54, 0.08, 0.84, 0, 0, 0, skiff);
  kit.box("cedar", 0xdba468, -0.02, 0.075, 0, 1.38, 0.055, 0.78, 0, 0, 0, skiff);

  // Upswept curved prow (+x forward) & brass stemhead cap
  kit.box("cedar", 0xc98f54, 0.74, 0.105, 0, 0.34, 0.09, 0.62, 0, 0, 0.19, skiff);
  kit.box("cedar", 0xdba468, 0.95, 0.175, 0, 0.26, 0.085, 0.36, 0, 0, 0.34, skiff);
  kit.box("brassPlate", 0xf0c46c, 1.06, 0.245, 0, 0.09, 0.11, 0.16, 0, 0, 0.38, skiff);

  // Upswept curved stern (-x aft)
  kit.box("cedar", 0xc98f54, -0.76, 0.105, 0, 0.32, 0.09, 0.66, 0, 0, -0.17, skiff);
  kit.box("cedar", 0xb87e45, -0.96, 0.17, 0, 0.22, 0.095, 0.44, 0, 0, -0.31, skiff);

  // Port & starboard raised gunwale bulwarks + dark walnut cap rails (beam = 0.96m)
  for (const side of [-1, 1]) {
    kit.box("cedar", 0xa86d3a, -0.02, 0.145, side * 0.435, 1.42, 0.13, 0.085, 0, 0, 0, skiff);
    kit.box("cedar", 0x6e4120, -0.02, 0.215, side * 0.445, 1.44, 0.04, 0.095, 0, 0, 0, skiff);
    // Tapered bow & stern quarter rails
    kit.box("cedar", 0x9b6232, 0.78, 0.18, side * 0.27, 0.36, 0.1, 0.075, 0, -side * 0.46, 0.2, skiff);
    kit.box("cedar", 0x9b6232, -0.79, 0.175, side * 0.29, 0.34, 0.1, 0.075, 0, side * 0.42, -0.18, skiff);
  }

  // Forward & aft cabin thwart seat planks (leaving center [-0.34..+0.32] open for hero boots)
  kit.box("cedar", 0xe6b880, -0.47, 0.135, 0, 0.24, 0.055, 0.78, 0, 0, 0, skiff);
  kit.box("cedar", 0xe6b880, 0.43, 0.135, 0, 0.22, 0.055, 0.76, 0, 0, 0, skiff);

  // Bow gooseneck iron bracket & glowing cyan-gold navigation lantern
  kit.box("harborSlate", 0x464e59, 0.88, 0.31, 0, 0.055, 0.24, 0.055, 0, 0, -0.22, skiff);
  kit.box("harborSlate", 0x464e59, 0.95, 0.41, 0, 0.16, 0.045, 0.045, 0, 0, 0, skiff);
  kit.cyl("brassPlate", 0xf2c66d, 1.0, 0.37, 0, 0.15, 0.04, 0.15, 0, 0, 0, skiff);
  kit.orb(kit.glow, 0x84fff0, 1.0, 0.31, 0, 0.15, 0.17, 0.15, 0, 0, 0, skiff);
  kit.orb(kit.glow, 0xffe29a, 1.0, 0.31, 0, 0.09, 0.1, 0.09, 0, 0, 0, skiff);

  // Articulated twin wooden oars on brass rowlocks
  const portOar = kit.pivot(0.1, 0.23, -0.46, skiff);
  const starboardOar = kit.pivot(0.1, 0.23, 0.46, skiff);
  for (const [side, pivot] of [
    [-1, portOar],
    [1, starboardOar],
  ] as const) {
    kit.cyl("brassPlate", 0xe8be68, 0.1, 0.24, side * 0.45, 0.07, 0.06, 0.07, 0, 0, 0, skiff);
    kit.box("cedar", 0xd89f62, 0, -0.05, side * 0.34, 0.055, 0.055, 0.78, side * 0.24, 0, 0, pivot);
    kit.box("cedar", 0xc48648, 0, -0.14, side * 0.72, 0.14, 0.032, 0.32, side * 0.24, 0, 0, pivot);
  }

  // Soft emerald water-wake rings trailing aft
  kit.add(kit.ring, kit.glow, 0x72ffee, -0.35, 0.018, 0, 1.95, 1.05, 0.6, Math.PI / 2, 0, 0, skiff);
  kit.add(kit.ring, kit.glow, 0x56e6d4, -1.18, 0.012, 0, 1.25, 0.72, 0.5, Math.PI / 2, 0, 0, skiff);

  kit.motion.push((frame) => {
    const ride = (frame as typeof frame & { ferryRide?: FerryRidePose | null }).ferryRide;
    if (!ride || ride.mode !== "boat") {
      skiff.position.set(0, -24, 0);
      skiff.scale.setScalar(0.0001);
      return;
    }
    const wy = ferryWaterHeight(ride.x, ride.z) + 0.035;
    const t = frame.state.time;
    const bob = 0.016 * Math.sin(t * 4.2);
    const pitch = 0.022 * Math.cos(t * 3.6);
    skiff.position.set(ride.x, wy + bob, ride.z);
    skiff.rotation.set(0, -ride.yaw, pitch);
    skiff.scale.setScalar(1);

    const sweep = Math.sin(t * 5.8) * 0.46;
    const dip = Math.cos(t * 5.8) * 0.18;
    portOar.rotation.set(-dip, sweep, 0);
    starboardOar.rotation.set(dip, -sweep, 0);
  });

  return skiff;
}

/**
 * Instanced 3D bell-pavilion pier posts & warm mooring lanterns on Three.js Kit,
 * ready for single-call registration during stage integration.
 */
export function buildFerryPierMeshes(kit: Kit): void {
  for (const wp of WAYPOINTS) {
    // Skip harbour quays W8/W8b where timber piers already exist in wharf.ts; add bell post beside landing.
    const y = land(wp.x, wp.z);
    const postX = wp.x + 0.55;
    const postZ = wp.z - 0.35;
    kit.box("stone", 0xd8d3c8, postX, y + 0.06, postZ, 0.46, 0.12, 0.46);
    kit.box("cedar", 0xb8844f, postX, y + 0.78, postZ, 0.13, 1.36, 0.13);
    kit.box("cedar", 0xb8844f, postX + 0.18, y + 1.38, postZ, 0.44, 0.09, 0.11);
    kit.cyl("brassPlate", 0xf2c66d, postX + 0.32, y + 1.19, postZ, 0.18, 0.2, 0.18);
    kit.orb(kit.glow, 0xffd78a, postX + 0.32, y + 1.07, postZ, 0.08, 0.08, 0.08);
    const lamp = new T.PointLight(0xffb85c, 0.85, 4.2);
    lamp.position.set(postX + 0.32, y + 1.15, postZ);
    kit.lamps.push(lamp);
  }
}
