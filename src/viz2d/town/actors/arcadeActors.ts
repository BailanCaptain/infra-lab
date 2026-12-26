import type * as T from "three";
import type { ArcadeState } from "../../../sim/town/arcade";
import { land, lookout, plotAt } from "../../../sim/town/park";
import { lotus } from "../../../sim/town/world";
import { arcadeEntityWorldPos, arcadeSlotWorldPos } from "../arcadeStage";
import { type Crystal, crystalMaker } from "../crystal";
import { type Kit, pair, pi } from "../scene";

const HIDDEN_Y = -26;
const TINY = 0.0001;

const OAK = 0x83502e;
const HONEY = 0xffdda1;
const CEDAR = 0xedb471;
const BRASS = 0xd39849;
const IRON = 0x3b424c;
const JADE = 0x26e6c8;
const GOLD = 0xffc845;
const DANGER = 0xff5436;
const KV_BLUE = 0x58b8ff;
const PLUM = 0xc87eff;
const FOAM = 0xd8fffb;

interface BurstParticle {
  pivot: T.Object3D;
  goldMesh: T.Object3D;
  chipMesh: T.Object3D;
  cyanMesh: T.Object3D;
  redMesh: T.Object3D;
  bornAt: number;
  ttl: number;
  ox: number;
  oy: number;
  oz: number;
  vx: number;
  vy: number;
  vz: number;
  tone: "gold" | "chip" | "cyan" | "red";
}

export interface ArcadeActorRig {
  update: (state: ArcadeState | null, timeSec?: number) => void;
  latest: () => ArcadeState | null;
}

function hide(node: T.Object3D) {
  node.position.set(0, HIDDEN_Y, 0);
  node.scale.setScalar(TINY);
}

function buildFrameBox(k: Kit, parent: T.Object3D, color: number, w: number, d: number, thickness = 0.048) {
  for (const s of pair) {
    k.box(k.glow, color, s * (w * 0.5), 0, 0, thickness, thickness, d + thickness, 0, 0, 0, parent);
    k.box(k.glow, color, 0, 0, s * (d * 0.5), w - thickness, thickness, thickness, 0, 0, 0, parent);
  }
}

export function mountArcadeActors(
  k: Kit,
  existingCrystal?: Crystal,
  readArcade?: () => ArcadeState | null,
): ArcadeActorRig {
  const crystal = existingCrystal ?? crystalMaker(k);
  let liveState: ArcadeState | null = null;
  let lastLevelId = 0;
  let lastStampSaved = 0;
  let lotusWaveAt = -10;
  const prevChunks = new Map<number, number>();
  const slashUntil = new Map<number, number>();
  const prevSlotOwner = new Array<number | null>(18).fill(null);
  const slotRippleAt = new Array<number>(18).fill(-10);

  // 0. Pre-allocated 36-slot 3D pixel particle burst pool (woodchips, gold sparks, water splashes, short-circuit arcs)
  let particleCursor = 0;
  const particles: BurstParticle[] = Array.from({ length: 36 }, () => {
    const pivot = k.pivot(0, HIDDEN_Y, 0);
    const goldMesh = k.pivot(0, 0, 0, pivot);
    const chipMesh = k.pivot(0, 0, 0, pivot);
    const cyanMesh = k.pivot(0, 0, 0, pivot);
    const redMesh = k.pivot(0, 0, 0, pivot);
    k.box(k.glow, GOLD, 0, 0, 0, 0.11, 0.11, 0.11, 0, 0, 0, goldMesh);
    k.box("cedar", HONEY, 0, 0, 0, 0.13, 0.06, 0.09, 0.3, 0.4, 0.2, chipMesh);
    k.box(k.glow, FOAM, 0, 0, 0, 0.1, 0.1, 0.1, 0, 0, 0, cyanMesh);
    k.box(k.glow, DANGER, 0, 0, 0, 0.11, 0.11, 0.11, 0, 0, 0, redMesh);
    return {
      pivot,
      goldMesh,
      chipMesh,
      cyanMesh,
      redMesh,
      bornAt: -10,
      ttl: 0.45,
      ox: 0,
      oy: HIDDEN_Y,
      oz: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      tone: "gold",
    };
  });

  function spawnBurst(
    x: number,
    y: number,
    z: number,
    now: number,
    count: number,
    tones: readonly BurstParticle["tone"][],
    spread = 1.6,
    upward = 2.4,
  ) {
    for (let i = 0; i < count; i++) {
      const p = particles[particleCursor % particles.length]!;
      particleCursor += 1;
      const angle = (i / count) * pi * 2 + (particleCursor % 5) * 0.23;
      const speed = spread * (0.55 + ((i * 7) % 5) * 0.14);
      p.bornAt = now;
      p.ttl = 0.42 + (i % 3) * 0.1;
      p.ox = x;
      p.oy = y;
      p.oz = z;
      p.vx = Math.cos(angle) * speed;
      p.vy = upward * (0.7 + (i % 4) * 0.15);
      p.vz = Math.sin(angle) * speed;
      p.tone = tones[i % tones.length]!;
    }
  }

  // 1. G1 Multi-Segment Giant Log Rafts (up to 3 concurrent 4K/6K/8K timber barges, 5 segments each)
  const giantRafts = Array.from({ length: 3 }, () => {
    const root = k.pivot(0, HIDDEN_Y, 0);
    const dangerFrame = k.pivot(0, 0.08, 0, root);
    buildFrameBox(k, dangerFrame, DANGER, 1.08, 2.35, 0.055);
    const slashArc = k.pivot(0, 0.48, 0.35, root);
    k.box(k.glow, GOLD, 0, 0, 0, 1.38, 0.09, 0.24, 0, 0, -0.18, slashArc);
    k.add(k.ring, k.glow, GOLD, 0, 0.06, 0, 1.25, 1.25, 0.7, pi / 2, 0, 0, slashArc);

    const segments = Array.from({ length: 5 }, (_, segIdx) => {
      // Segment 0 is the front/south head; segments 1..4 trail behind along -z
      const seg = k.pivot(0, 0, 0.76 - segIdx * 0.42, root);
      for (let log = -2; log <= 2; log++) {
        k.box("wetWood", log % 2 ? CEDAR : OAK, log * 0.16, 0.05, 0, 0.145, 0.12, 0.39, 0, 0, 0, seg);
      }
      k.box("plain", IRON, 0, 0.12, 0, 0.88, 0.04, 0.07, 0, 0, 0, seg);
      for (const side of pair) {
        k.cyl("brass", BRASS, side * 0.4, 0.16, 0, 0.065, 0.08, 0.065, 0, 0, 0, seg);
      }
      const crate = crystal(0, 0.27, 0, segIdx % 2 === 0 ? "amber" : "coral", 0.28, seg);
      crate.scale.y = 0.24;
      return seg;
    });
    return { root, dangerFrame, slashArc, segments };
  });

  // 2. Nimble Fleet Pool (G1 cyan decode skiffs, G2 paged barges, G3 prefix twin boats, G4 P/D speedboats)
  const fleet = Array.from({ length: 6 }, () => {
    const root = k.pivot(0, HIDDEN_Y, 0);
    // Sleek 1.08m boat hull aligned along +Z (rotated by +pi/2 when sailing East in G2/G4)
    k.box("cedar", HONEY, 0, 0.06, 0, 0.62, 0.13, 1.04, 0, 0, 0, root);
    for (const side of pair) {
      k.box("wetWood", OAK, side * 0.3, 0.14, 0, 0.07, 0.12, 0.92, 0, 0, 0, root);
    }
    // Prow cyan lantern & stern foam wake
    k.orb(k.glow, JADE, 0, 0.24, 0.44, 0.14, 0.14, 0.14, 0, 0, 0, root);
    const wake = k.pivot(0, 0.02, -0.56, root);
    k.box(k.glow, FOAM, 0, 0, 0, 0.46, 0.03, 0.32, 0, 0, 0, wake);

    // 3-color dynamic 3D Patience Halo Rings (Jade -> Gold -> Red Danger)
    const haloGreen = k.pivot(0, 0.05, 0, root);
    const haloGold = k.pivot(0, 0.05, 0, root);
    const haloRed = k.pivot(0, 0.05, 0, root);
    k.add(k.ring, k.glow, JADE, 0, 0, 0, 1.26, 1.26, 0.7, pi / 2, 0, 0, haloGreen);
    k.add(k.ring, k.glow, GOLD, 0, 0, 0, 1.26, 1.26, 0.7, pi / 2, 0, 0, haloGold);
    k.add(k.ring, k.glow, DANGER, 0, 0, 0, 1.32, 1.32, 0.85, pi / 2, 0, 0, haloRed);

    // Up to 4 unallocated/payload KV crystals on deck
    const cargos = Array.from({ length: 4 }, (_, cIdx) => {
      const slot = k.pivot((cIdx % 2 === 0 ? -1 : 1) * 0.14, 0.24, cIdx < 2 ? 0.14 : -0.18, root);
      crystal(0, 0, 0, cIdx % 2 === 0 ? "blue" : "jade", 0.21, slot);
      return slot;
    });

    // G3 Prefix Caching ref=2 concentric double gold rings above hull
    const sharedRings = k.pivot(0, 0.46, 0, root);
    k.add(k.ring, k.glow, GOLD, 0, 0, 0, 0.92, 0.92, 0.7, pi / 2, 0, 0, sharedRings);
    k.add(k.ring, k.glow, JADE, 0, 0.07, 0, 0.62, 0.62, 0.7, pi / 2, 0, 0, sharedRings);

    return { root, wake, haloGreen, haloGold, haloRed, cargos, sharedRings };
  });

  // 3. G2 #18 Crystal Pool 16+2 Slot Target Frames, Fragment Locks, Seated Crystals & Splash Ripples
  const poolSlots = Array.from({ length: 18 }, (_, idx) => {
    const root = k.pivot(0, HIDDEN_Y, 0);
    const freeFrame = k.pivot(0, 0.05, 0, root);
    buildFrameBox(k, freeFrame, idx >= 16 ? GOLD : JADE, 0.68, 0.68, 0.048);

    const fragLock = k.pivot(0, 0.08, 0, root);
    k.box("brass", DANGER, 0, 0.06, 0, 0.64, 0.055, 0.09, 0, pi / 4, 0, fragLock);
    k.box("brass", DANGER, 0, 0.06, 0, 0.64, 0.055, 0.09, 0, -pi / 4, 0, fragLock);
    crystal(0, -0.04, 0, "amber", 0.34, fragLock);

    const seated = k.pivot(0, 0.02, 0, root);
    crystal(0, 0, 0, idx >= 16 ? "gold" : "blue", idx >= 16 ? 0.33 : 0.41, seated);

    const ripple = k.pivot(0, 0.08, 0, root);
    k.add(k.ring, k.glow, JADE, 0, 0, 0, 0.85, 0.85, 0.7, pi / 2, 0, 0, ripple);
    return { root, freeFrame, fragLock, seated, ripple };
  });

  // 4. G3 Central #21 Lotus Altar Resonance Wave & G4 #35 East Bank Dual Dock Beacons
  const lotusWave = k.pivot(0, HIDDEN_Y, 0);
  k.add(k.ring, k.glow, GOLD, 0, 0, 0, 1.85, 1.85, 0.85, pi / 2, 0, 0, lotusWave);
  k.add(k.ring, k.glow, JADE, 0, 0.08, 0, 1.35, 1.35, 0.85, pi / 2, 0, 0, lotusWave);

  const ferryPlot = plotAt(35)!;
  const dockBeacons = [0, 1].map((dIdx) => {
    const root = k.pivot(0, HIDDEN_Y, 0);
    const freeRing = k.pivot(0, 0, 0, root);
    const busyRing = k.pivot(0, 0, 0, root);
    k.add(k.ring, k.glow, JADE, 0, 0, 0, 1.25, 1.25, 0.8, pi / 2, 0, 0, freeRing);
    k.add(k.ring, k.glow, dIdx === 0 ? GOLD : KV_BLUE, 0, 0, 0, 1.15, 1.15, 0.8, pi / 2, 0, 0, busyRing);
    return { root, freeRing, busyRing };
  });

  // 5. G5 South Cape 4-Lighthouse Short-Circuit Sparks & Golden Reboot Searchlights
  const beaconActors = [0, 1, 2, 3].map(() => {
    const root = k.pivot(0, HIDDEN_Y, 0);
    const faultRing = k.pivot(0, 0.16, 0, root);
    k.add(k.ring, k.glow, DANGER, 0, 0, 0, 1.75, 1.75, 0.9, pi / 2, 0, 0, faultRing);
    const watchdogRing = k.pivot(0, 0.16, 0, root);
    k.add(k.ring, k.glow, PLUM, 0, 0, 0, 1.45, 1.45, 0.75, pi / 2, 0, 0, watchdogRing);
    const sparks = Array.from({ length: 4 }, (_, sIdx) => {
      const sp = k.pivot(0, 0.85 + sIdx * 0.28, 0, root);
      k.box(k.glow, sIdx % 2 ? GOLD : DANGER, 0.35, 0, 0, 0.28, 0.06, 0.06, 0, 0, 0.4, sp);
      return sp;
    });
    const goldenBeam = k.pivot(0, 2.15, 0, root);
    k.box(k.glow, GOLD, 0, 0, -2.1, 0.34, 0.24, 4.2, 0.06, 0, 0, goldenBeam);
    k.orb(k.glow, HONEY, 0, 0, 0, 0.46, 0.46, 0.46, 0, 0, 0, goldenBeam);
    return { root, faultRing, watchdogRing, sparks, goldenBeam };
  });

  function resetAll() {
    for (const r of giantRafts) hide(r.root);
    for (const v of fleet) hide(v.root);
    for (const sl of poolSlots) hide(sl.root);
    hide(lotusWave);
    for (const d of dockBeacons) hide(d.root);
    for (const b of beaconActors) hide(b.root);
    for (const p of particles) hide(p.pivot);
  }

  function applyFrame(s: ArcadeState | null, now: number) {
    if (!s || s.phase === "ready") {
      resetAll();
      prevChunks.clear();
      slashUntil.clear();
      return;
    }
    if (s.levelId !== lastLevelId) {
      lastLevelId = s.levelId;
      prevChunks.clear();
      slashUntil.clear();
      lastStampSaved = 0;
      lotusWaveAt = -10;
      prevSlotOwner.fill(null);
      slotRippleAt.fill(-10);
    }

    // 1. Update G1 Giant Multi-Segment Log Rafts
    let raftCursor = 0;
    for (const e of s.entities) {
      if (e.done || e.kind !== "prefill-raft" || raftCursor >= giantRafts.length) continue;
      const actor = giantRafts[raftCursor++]!;
      const { pos } = arcadeEntityWorldPos(s.levelId, e);
      const prev = prevChunks.get(e.id);
      if (prev !== undefined && e.chunksLeft < prev) {
        slashUntil.set(e.id, now + 0.28);
        spawnBurst(pos.x, pos.y + 0.35, pos.z + 0.25, now, 10, ["gold", "chip"]);
      }
      prevChunks.set(e.id, e.chunksLeft);

      actor.root.position.set(pos.x, pos.y + 0.015 * Math.sin(now * 3.5 + e.id), pos.z);
      actor.root.rotation.set(0, 0, 0.02 * Math.sin(now * 2.8 + e.id));
      actor.root.scale.setScalar(1);

      const pulse = 0.88 + 0.16 * Math.sin(now * 9);
      actor.dangerFrame.scale.set(pulse, 1, Math.max(0.28, e.chunksLeft / 5));

      const slashEnd = slashUntil.get(e.id) ?? -1;
      if (now < slashEnd) {
        const u = 1 - (slashEnd - now) / 0.28;
        actor.slashArc.position.set(0, 0.65 - u * 0.45, 0.35);
        actor.slashArc.scale.setScalar(1.15 - u * 0.35);
      } else {
        actor.slashArc.scale.setScalar(TINY);
      }

      for (const [segIdx, seg] of actor.segments.entries()) {
        seg.scale.setScalar(segIdx < e.chunksLeft ? 1 : TINY);
      }
    }
    for (let i = raftCursor; i < giantRafts.length; i++) hide(giantRafts[i]!.root);

    // 2. Update Nimble Fleet (G1 decode skiffs, G2 paged barges, G3 prefix twin boats, G4 P/D speedboats)
    let vesselCursor = 0;
    for (const e of s.entities) {
      if (e.done || e.kind === "prefill-raft" || e.kind === "beacon-rank" || vesselCursor >= fleet.length)
        continue;
      const v = fleet[vesselCursor++]!;
      const { pos } = arcadeEntityWorldPos(s.levelId, e);
      const eastbound = s.levelId === 2 || s.levelId === 4;
      v.root.position.set(pos.x, pos.y + 0.016 * Math.sin(now * 4.4 + e.id), pos.z);
      v.root.rotation.set(0, eastbound ? pi / 2 : 0, 0.025 * Math.sin(now * 3.6 + e.id));
      v.root.scale.setScalar(1);

      v.wake.scale.setScalar(e.blocked ? TINY : 0.75 + 0.25 * Math.sin(now * 10 + e.id));

      const low = e.patience < 0.33 || e.blocked;
      const mid = !low && e.patience < 0.62;
      const haloPulse = low ? 0.92 + 0.2 * Math.sin(now * 12) : 1;
      v.haloGreen.scale.setScalar(!low && !mid ? 1 : TINY);
      v.haloGold.scale.setScalar(mid ? 1 : TINY);
      v.haloRed.scale.setScalar(low ? haloPulse : TINY);

      const cargoCount =
        s.levelId === 2
          ? e.chunksLeft
          : s.levelId === 3
            ? 2
            : s.levelId === 4
              ? Math.min(4, e.chunksTotal)
              : 1;
      for (const [cIdx, cNode] of v.cargos.entries()) {
        cNode.scale.setScalar(cIdx < cargoCount ? 1 : TINY);
      }
      v.sharedRings.scale.setScalar(s.levelId === 3 && e.stamped ? 0.95 + 0.12 * Math.sin(now * 6) : TINY);
      v.sharedRings.rotation.y = now * 1.8;
    }
    for (let i = vesselCursor; i < fleet.length; i++) hide(fleet[i]!.root);

    // 3. Update G2 #18 Crystal Pool 16+2 Slots
    if (s.levelId === 2) {
      const recommended = s.slots.find((sl) => sl.enabled && sl.occupiedBy === null)?.index ?? -1;
      for (const sl of s.slots) {
        const actor = poolSlots[sl.index]!;
        if (!sl.enabled) {
          hide(actor.root);
          prevSlotOwner[sl.index] = sl.occupiedBy;
          continue;
        }
        const { pos } = arcadeSlotWorldPos(sl.index);
        actor.root.position.set(pos.x, pos.y, pos.z);
        actor.root.scale.setScalar(1);

        const wasFree = prevSlotOwner[sl.index] === null;
        const nowPlayerOwned = sl.occupiedBy !== null && sl.occupiedBy > 0;
        if (wasFree && nowPlayerOwned) {
          slotRippleAt[sl.index] = now;
          spawnBurst(pos.x, pos.y + 0.18, pos.z, now, 7, ["cyan", "gold"], 1.1, 1.8);
        }
        prevSlotOwner[sl.index] = sl.occupiedBy;

        const free = sl.occupiedBy === null;
        const freeScale =
          sl.index === recommended
            ? 1.04 + 0.12 * Math.sin(now * 8)
            : 0.88 + 0.05 * Math.sin(now * 3 + sl.index);
        actor.freeFrame.scale.setScalar(free ? freeScale : TINY);
        actor.fragLock.scale.setScalar(sl.fragment ? 1 : TINY);
        actor.seated.scale.setScalar(nowPlayerOwned ? 1 : TINY);

        const ripAge = now - slotRippleAt[sl.index]!;
        if (ripAge >= 0 && ripAge < 0.5) {
          const u = ripAge / 0.5;
          actor.ripple.scale.setScalar(0.5 + u * 1.15);
        } else {
          actor.ripple.scale.setScalar(TINY);
        }
      }
    } else {
      for (const sl of poolSlots) hide(sl.root);
    }

    // 4. Update G3 Lotus Altar Resonance Wave & G4 Dual Dock Beacons
    if (s.levelId === 3) {
      if (s.savedTokens > lastStampSaved) {
        lastStampSaved = s.savedTokens;
        lotusWaveAt = now;
        spawnBurst(lotus.x, 0.55, lotus.z, now, 10, ["gold", "cyan"], 1.8, 2.1);
      }
      const waveAge = now - lotusWaveAt;
      if (waveAge >= 0 && waveAge < 0.65) {
        lotusWave.position.set(lotus.x, 0.42, lotus.z);
        lotusWave.scale.setScalar(0.75 + (waveAge / 0.65) * 1.65);
      } else {
        hide(lotusWave);
      }
    } else {
      hide(lotusWave);
    }

    if (s.levelId === 4) {
      for (const [dIdx, dock] of s.docks.entries()) {
        const actor = dockBeacons[dIdx]!;
        if (!dock.open) {
          hide(actor.root);
          continue;
        }
        const dz = dIdx === 1 ? ferryPlot.z + 1.72 : ferryPlot.z + 0.05;
        actor.root.position.set(ferryPlot.x + 2.8, ferryPlot.y + 0.3, dz);
        actor.root.scale.setScalar(1);
        const busy = dock.busySec > 0.1;
        actor.freeRing.scale.setScalar(!busy ? 0.95 + 0.1 * Math.sin(now * 6) : TINY);
        actor.busyRing.scale.setScalar(busy ? 1 : TINY);
        actor.busyRing.rotation.z = now * 3.2;
      }
    } else {
      for (const d of dockBeacons) hide(d.root);
    }

    // 5. Update G5 South Cape 4-Lighthouse Short-Circuit Sparks & Golden Reboot Beams
    if (s.levelId === 5) {
      for (let rank = 0; rank < 4; rank++) {
        const actor = beaconActors[rank]!;
        const [lx, lz, rise] = lookout[rank]!;
        const towerEntity = s.entities.find((e) => e.lane === rank);
        actor.root.position.set(lx, land(lx, lz) + rise + 0.22, lz + 0.44);
        actor.root.scale.setScalar(1);

        const won = s.phase === "victory" || s.rebootProgress >= 1;
        const isFirst = towerEntity?.isFirstFault ?? rank === 3;
        actor.faultRing.scale.setScalar(
          !won && isFirst ? (s.lockedRank === rank ? 1.15 : 0.85 + 0.15 * Math.sin(now * 10)) : TINY,
        );
        actor.watchdogRing.scale.setScalar(!won && !isFirst ? 0.88 + 0.08 * Math.sin(now * 4 + rank) : TINY);

        for (const [spIdx, sp] of actor.sparks.entries()) {
          if (!won && isFirst) {
            const flicker = Math.sin(now * 22 + spIdx * 2.1) > -0.15;
            sp.rotation.y = now * 6.5 + spIdx * (pi / 2);
            sp.scale.setScalar(flicker ? 0.9 + 0.35 * Math.sin(now * 15 + spIdx) : TINY);
          } else {
            sp.scale.setScalar(TINY);
          }
        }

        if (won) {
          actor.goldenBeam.scale.setScalar(1);
          actor.goldenBeam.rotation.y = 0.36 * (1.5 - rank) + 0.52 * Math.sin(now * 2.2 + rank);
        } else {
          actor.goldenBeam.scale.setScalar(TINY);
        }
      }
    } else {
      for (const b of beaconActors) hide(b.root);
    }

    // 6. Step 3D Burst Particles (gravity + fade scale)
    for (const p of particles) {
      const age = now - p.bornAt;
      if (age < 0 || age >= p.ttl) {
        hide(p.pivot);
        continue;
      }
      const u = age / p.ttl;
      p.pivot.position.set(p.ox + p.vx * age, p.oy + p.vy * age - 4.9 * age * age, p.oz + p.vz * age);
      p.pivot.rotation.set(age * 5, age * 4, age * 3);
      p.pivot.scale.setScalar(Math.max(TINY, 1 - u * 0.85));
      p.goldMesh.scale.setScalar(p.tone === "gold" ? 1 : TINY);
      p.chipMesh.scale.setScalar(p.tone === "chip" ? 1 : TINY);
      p.cyanMesh.scale.setScalar(p.tone === "cyan" ? 1 : TINY);
      p.redMesh.scale.setScalar(p.tone === "red" ? 1 : TINY);
    }
  }

  k.motion.push(({ state }) => {
    const target = readArcade ? readArcade() : liveState;
    applyFrame(target, state.time);
  });

  return {
    update(nextState, timeSec) {
      liveState = nextState;
      if (timeSec !== undefined) applyFrame(nextState, timeSec);
    },
    latest: () => (readArcade ? readArcade() : liveState),
  };
}
