import type * as T from "three";
import type { Study } from "../../../sim/town/demonstration";
import {
  type CameraFramingState,
  evaluateStage,
  type StageFrameState,
  type StageTone,
  type StepStageScript,
} from "../../../sim/town/stagecraft";
import { incline, UNIT } from "../../../sim/town/world";
import { clamp, type View, zooms } from "../camera";
import type { Frame } from "../canvas2d";
import type { Crystal } from "../crystal";
import { type Kit, pair, pi } from "../scene";
import { TEXELS_PER_METRE } from "../texels";

export type StageScriptResolver = (study: Study) => StepStageScript | undefined;

const HIDDEN_Y = -24;
const TINY = 0.0001;
const MAX_VESSEL_SLOTS = 8;
const MAX_PLAQUE_SLOTS = 6;
const MAX_LANTERN_SLOTS = 6;
const MAX_SHARED_SLOTS = 8;
const MAX_ARTISAN_SLOTS = 6;
const MAX_SPARK_SLOTS = 22;
const MAX_STEAM_SLOTS = 14;
const MAX_RIPPLE_SLOTS = 12;
const MAX_PARTICLE_SLOTS = MAX_SPARK_SLOTS + MAX_STEAM_SLOTS + MAX_RIPPLE_SLOTS;

const OAK = 0x83502e;
const DARK_IRON = 0x262b34;
const HONEY = 0xffdda1;
const BRASS = 0xd39849;
const TONE_HEX: Record<StageTone, number> = {
  neutral: 0x848c96,
  danger: 0xe04f26,
  action: 0xc07a10,
  success: 0x0b877d,
  kv: 0x3658d8,
  token: 0x0b877d,
  weight: 0xc07a10,
};

function hidePivot(node: T.Object3D) {
  node.position.set(0, HIDDEN_Y, 0);
  node.scale.setScalar(TINY);
}

/**
 * Compute optimal orthographic camera target (x, y, z) for a StageFrameState beat,
 * leaving 18% breathing room inside the safe viewport and clamping zoom to crisp pixel bounds.
 */
export function frameCameraForStage(
  framing: CameraFramingState,
  viewport: Pick<View, "w" | "h">,
): { x: number; y: number; z: number } {
  const w = Math.max(1, viewport.w);
  const h = Math.max(1, viewport.h);
  const stops = zooms(w, h);
  const spanX = Math.max(6.4 * UNIT, (framing.bounds.maxX - framing.bounds.minX) * 1.36);
  const spanY = Math.max(4.4 * UNIT, (framing.bounds.maxY - framing.bounds.minY) * 1.42);
  const fitZ = Math.min(w / spanX, h / spanY) * framing.zoomBoost;
  const z = clamp(fitZ, stops.stroll * 0.92, stops.focus * 1.38);
  return {
    x: framing.center.x + framing.shake.dx / z,
    y: framing.center.y + framing.shake.dy / z,
    z,
  };
}

export interface StageActorRig {
  readonly latest: () => StageFrameState | undefined;
}

/**
 * Pre-allocates zero-GC instanced pixel stage actors inside `Kit` and drives them
 * deterministically from the single town `Study` clock.
 */
export function mountStageActors(
  k: Kit,
  crystal: Crystal,
  resolveScript: StageScriptResolver,
): StageActorRig {
  let currentFrame: StageFrameState | undefined;

  // 1. Heavy Honey-Wood Chained Raft & Page Boat Fleet (coupled iron-beam rafts -> unlatched page boats)
  const vessels = Array.from({ length: MAX_VESSEL_SLOTS }, (_, idx) => {
    const root = k.pivot(0, HIDDEN_Y, 0);
    // Thick multi-plank honey-cedar pontoon deck + dark-oak bow/stern & gunwales
    for (const plank of [-0.15, 0, 0.15]) {
      k.box(
        "cedar",
        plank === 0 ? HONEY : idx % 2 ? 0xf5c889 : 0xe8ae68,
        plank,
        0.078,
        0,
        0.145,
        0.155,
        0.58,
        0,
        0,
        0,
        root,
      );
    }
    for (const side of pair) {
      k.box("wetWood", OAK, side * 0.255, 0.15, 0, 0.068, 0.145, 0.54, 0, 0, 0, root);
      k.box("wetWood", OAK, 0, 0.135, side * 0.275, 0.52, 0.11, 0.065, 0, 0, 0, root);
      k.cyl("brass", HONEY, side * 0.21, 0.23, 0.21, 0.062, 0.052, 0.062, 0, 0, 0, root);
      k.cyl("brass", BRASS, side * 0.21, 0.23, -0.21, 0.062, 0.052, 0.062, 0, 0, 0, root);
    }
    // Bold forged-iron coupling crossbar + shackles connecting coupled raft pontoons
    const chain = k.pivot(0.28, 0.155, 0, root);
    k.box("slate", DARK_IRON, 0, 0, 0, 0.28, 0.076, 0.15, 0, 0, 0, chain);
    k.box("brass", BRASS, -0.09, 0.02, 0, 0.065, 0.096, 0.18, 0, 0, 0, chain);
    k.box("brass", BRASS, 0.09, 0.02, 0, 0.065, 0.096, 0.18, 0, 0, 0, chain);
    k.box(k.glow, 0xffb42e, 0, 0.048, 0, 0.14, 0.028, 0.09, 0, 0, 0, chain);

    // Compact crimson alarm beacon on colliding lead/tail pontoons (keeps iron coupling beams clear)
    const stallLamp = k.pivot(0, 0.5, -0.18, root);
    k.orb(k.glow, 0xff4518, 0, 0, 0, 0.13, 0.13, 0.13, 0, 0, 0, stallLamp);
    k.add(k.ring, k.glow, 0xff7a2e, 0, -0.02, 0, 0.28, 0.28, 0.75, pi / 2, 0, 0, stallLamp);

    // Brass cargo cradle + oversized glowing KV crystal block
    k.box("brass", BRASS, 0, 0.175, 0.02, 0.39, 0.048, 0.39, 0, 0, 0, root);
    const cargo = crystal(0, 0.36, 0.02, idx % 3 === 0 ? "gold" : "blue", 0.35, root);
    cargo.scale.y = 0.3;
    return { root, chain, stallLamp };
  });

  // 2. Enlarged Carved Wooden Semantic Token Plaques ("我" / "喜欢" / "猫" / "。" / "256词切片")
  const plaques = Array.from({ length: MAX_PLAQUE_SLOTS }, () => {
    const root = k.pivot(0, HIDDEN_Y, 0);
    k.cyl("wetWood", OAK, 0, -0.22, -0.04, 0.11, 0.34, 0.11, 0, 0, 0, root);
    const face = k.pivot(0, 0, 0, root);
    face.rotation.x = -incline;
    k.box("cedar", HONEY, 0, 0, 0, 0.92, 0.46, 0.095, 0, 0, 0, face);
    k.box("trim", OAK, 0, 0, -0.015, 1.0, 0.54, 0.08, 0, 0, 0, face);
    for (const sx of pair) {
      for (const sy of pair) {
        k.cyl("brass", BRASS, sx * 0.41, sy * 0.18, 0.056, 0.064, 0.032, 0.064, pi / 2, 0, 0, face);
      }
    }
    const strip = k.pivot(0, 0.18, 0.058, face);
    k.box(k.glow, TONE_HEX.token, 0, 0, 0, 0.76, 0.054, 0.026, 0, 0, 0, strip);
    return { root };
  });

  // 3. Glowing Token Water Lanterns
  const lanterns = Array.from({ length: MAX_LANTERN_SLOTS }, () => {
    const root = k.pivot(0, HIDDEN_Y, 0);
    k.cyl("wetWood", OAK, 0, 0.025, 0, 0.28, 0.044, 0.28, 0, 0, 0, root);
    k.orb(k.glow, 0x68ffed, 0, 0.14, 0, 0.17, 0.19, 0.17, 0, 0, 0, root);
    k.add(k.ring, k.glow, 0x68ffed, 0, 0.015, 0, 0.46, 0.46, 0.65, pi / 2, 0, 0, root);
    return { root };
  });

  // 4. Enlarged Shared KV Crystal Dual-Ring Seals (ref=1 single -> ref=2 majestic double gold resonance rings)
  const sharedSeals = Array.from({ length: MAX_SHARED_SLOTS }, () => {
    const root = k.pivot(0, HIDDEN_Y, 0);
    const innerRing = k.pivot(0, 0.36, 0, root);
    k.add(k.ring, "brass", HONEY, 0, 0, 0, 0.76, 0.76, 1.15, pi / 2, 0, 0, innerRing);
    const outerRing = k.pivot(0, 0.5, 0, root);
    k.add(k.ring, k.glow, 0xffd760, 0, 0, 0, 1.18, 1.18, 1.45, pi / 2, 0, 0, outerRing);
    for (let g = 0; g < 4; g++) {
      const ang = (g * pi) / 2;
      k.orb(
        k.glow,
        0xfff099,
        Math.cos(ang) * 0.53,
        0,
        Math.sin(ang) * 0.53,
        0.115,
        0.115,
        0.115,
        0,
        0,
        0,
        outerRing,
      );
    }
    const pulseBead = k.pivot(0, HIDDEN_Y, 0);
    k.orb(k.glow, 0x8ea9ff, 0, 0, 0, 0.15, 0.15, 0.15, 0, 0, 0, pulseBead);
    return { root, innerRing, outerRing, pulseBead };
  });

  // 5. Artisan Stage Action Beacons & Brass Wrench/Lever Indicators
  const artisanProps = Array.from({ length: MAX_ARTISAN_SLOTS }, () => {
    const root = k.pivot(0, HIDDEN_Y, 0);
    k.add(k.ring, k.glow, 0xffd770, 0, 0.03, 0, 0.74, 0.74, 0.9, pi / 2, 0, 0, root);
    const arm = k.pivot(0.26, 0.84, 0.14, root);
    k.box("brass", BRASS, 0, 0.18, 0, 0.058, 0.36, 0.058, 0, 0, 0, arm);
    k.orb(k.glow, 0xffcf62, 0, 0.38, 0, 0.11, 0.11, 0.11, 0, 0, 0, arm);
    return { root, arm };
  });

  // 6. High-Contrast 2K Pixel VFX Pool (sparks, billowing white steam clouds, emerald ripples)
  const texel = 1 / TEXELS_PER_METRE;
  const vfxPool = Array.from({ length: MAX_PARTICLE_SLOTS }, (_, i) => {
    const root = k.pivot(0, HIDDEN_Y, 0);
    if (i < MAX_SPARK_SLOTS) {
      // Crisp pixel spark: amber-orange outer flare + forward-offset white-gold hot core
      k.add(k.square, k.glow, 0xff6a1a, 0, 0, 0, texel * 2.2, texel * 2.2, texel * 2.2, 0, pi / 4, 0, root);
      k.add(k.square, k.glow, 0xfff49c, 0, 0.05, 0.05, texel * 1.5, texel * 1.5, texel * 1.5, 0, 0, 0, root);
    } else if (i < MAX_SPARK_SLOTS + MAX_STEAM_SLOTS) {
      // Billowing 3-lobe high-pressure white steam cloud
      k.orb("plain", 0xffffff, 0, 0, 0, 0.28, 0.24, 0.28, 0, 0, 0, root);
      k.orb(k.glow, 0xfff8ee, 0.09, 0.06, 0.04, 0.2, 0.18, 0.2, 0, 0, 0, root);
      k.orb("plain", 0xf2efe9, -0.09, 0.04, -0.03, 0.19, 0.17, 0.19, 0, 0, 0, root);
    } else {
      // Wide luminous concentric emerald water ripple rings
      k.add(k.ring, k.glow, 0x16ebd0, 0, 0, 0, 0.86, 0.86, 1.05, pi / 2, 0, 0, root);
      k.add(k.ring, k.glow, 0xb8fff4, 0, 0.01, 0, 0.52, 0.52, 0.8, pi / 2, 0, 0, root);
    }
    return { root };
  });

  k.motion.push((frame: Frame) => {
    const study = frame.arcadeState ? undefined : frame.study;
    const script = study ? resolveScript(study) : undefined;
    if (!study || !script) {
      if (currentFrame !== undefined) {
        currentFrame = undefined;
        for (const v of vessels) hidePivot(v.root);
        for (const p of plaques) hidePivot(p.root);
        for (const l of lanterns) hidePivot(l.root);
        for (const s of sharedSeals) {
          hidePivot(s.root);
          hidePivot(s.pulseBead);
        }
        for (const a of artisanProps) hidePivot(a.root);
        for (const fx of vfxPool) hidePivot(fx.root);
      }
      return;
    }

    const stage = evaluateStage(study, script, { reducedMotion: frame.reduced });
    currentFrame = stage;
    const t = frame.state.time;

    vessels.forEach((slot, i) => {
      const v = stage.vessels[i];
      if (!v) {
        hidePivot(slot.root);
        return;
      }
      const jolt = v.stalled && !frame.reduced ? 0.085 * Math.sin(t * 21 + i * 0.7) : 0;
      slot.root.position.set(v.x, v.y + 0.016 * Math.sin(t * 3.1 + i) + Math.abs(jolt) * 0.25, v.z);
      slot.root.rotation.set(jolt * 0.65, v.yaw, jolt);
      slot.root.scale.setScalar(v.scale);
      const nextCoupled = stage.vessels[i + 1]?.coupled;
      slot.chain.scale.setScalar(v.coupled && nextCoupled ? 1 : TINY);
      const isEndVessel = i === 0 || i === stage.vessels.length - 1;
      slot.stallLamp.scale.setScalar(v.stalled && isEndVessel ? 0.92 + 0.22 * Math.sin(t * 14) : TINY);
    });

    plaques.forEach((slot, i) => {
      const p = stage.plaques[i];
      if (!p) {
        hidePivot(slot.root);
        return;
      }
      slot.root.position.set(p.x, p.y + (frame.reduced ? 0 : 0.018 * Math.sin(t * 2.6 + i)), p.z);
      slot.root.scale.setScalar(p.scale);
    });

    lanterns.forEach((slot, i) => {
      const l = stage.lanterns[i];
      if (!l) {
        hidePivot(slot.root);
        return;
      }
      slot.root.position.set(l.x, l.y + 0.015 * Math.sin(t * 3.4 + i), l.z);
      slot.root.scale.setScalar(0.8 + 0.35 * l.weight);
    });

    sharedSeals.forEach((slot, i) => {
      const c = stage.sharedCrystals[i];
      if (!c || c.refCount <= 0) {
        hidePivot(slot.root);
        hidePivot(slot.pulseBead);
        return;
      }
      slot.root.position.set(c.x, c.y, c.z);
      slot.root.scale.setScalar(1);
      slot.innerRing.rotation.z = t * 0.9;
      slot.outerRing.scale.setScalar(c.dualRingGlow > 0.02 ? c.dualRingGlow : TINY);
      slot.outerRing.rotation.z = -t * 1.4;

      const u = c.leadProgress;
      slot.pulseBead.position.set(
        c.leadOrigin.x + (c.x - c.leadOrigin.x) * u,
        c.leadOrigin.y + (c.y + 0.28 - c.leadOrigin.y) * u + Math.sin(u * pi) * 0.38,
        c.leadOrigin.z + (c.z - c.leadOrigin.z) * u,
      );
      slot.pulseBead.scale.setScalar(u > 0.01 && u < 0.99 ? 1 : TINY);
    });

    artisanProps.forEach((slot, i) => {
      const a = stage.artisans[i];
      if (!a) {
        hidePivot(slot.root);
        return;
      }
      slot.root.position.set(a.x, a.y + a.bobY, a.z);
      slot.root.rotation.z = a.leanAngle;
      slot.root.scale.setScalar(1);
      slot.arm.rotation.z = -0.35 + a.armLift * 1.15;
    });

    let sparkIdx = 0;
    let steamIdx = MAX_SPARK_SLOTS;
    let rippleIdx = MAX_SPARK_SLOTS + MAX_STEAM_SLOTS;
    for (const fx of vfxPool) hidePivot(fx.root);
    for (const pt of stage.particles) {
      let slotIdx = -1;
      if ((pt.kind === "spark" || pt.kind === "leadPulse") && sparkIdx < MAX_SPARK_SLOTS) {
        slotIdx = sparkIdx++;
      } else if (pt.kind === "steam" && steamIdx < MAX_SPARK_SLOTS + MAX_STEAM_SLOTS) {
        slotIdx = steamIdx++;
      } else if (pt.kind === "ripple" && rippleIdx < MAX_PARTICLE_SLOTS) {
        slotIdx = rippleIdx++;
      }
      if (slotIdx < 0) continue;
      const slot = vfxPool[slotIdx]!;
      slot.root.position.set(pt.x, pt.y, pt.z);
      const clampedScale = slotIdx < MAX_SPARK_SLOTS ? Math.min(1.3, pt.scale) : pt.scale;
      slot.root.scale.setScalar(Math.max(TINY, clampedScale * pt.alpha));
    }
  });

  return {
    latest: () => currentFrame,
  };
}
