import * as T from "three";
import { land, nearBridge, nearPlot, pathDistance, waterLine } from "../../sim/town/park";
import {
  ARCADE_SLUICES,
  type ArcadeSluiceNode,
  GUILD_PAVILIONS,
  type GuildPavilionNode,
  VILLAGE_FENCE_RUNS,
} from "../../sim/town/pavilions";
import { SIGNPOSTS, type SignpostNode } from "../../sim/town/signposts";
import { onTrail } from "../../sim/town/trails";
import { WAYPOINTS, type WaypointNode } from "../../sim/town/waypoints";
import {
  cos,
  deck,
  east,
  height,
  meadowHeight,
  type Point,
  point,
  seeded,
  sin,
  south,
} from "../../sim/town/world";
import type { View } from "./camera";
import { type Kit, pair } from "./scene";
import { lantern } from "./terrain";

export interface MountVillagePropsOptions {
  atlasImage?: HTMLImageElement | HTMLCanvasElement | ImageBitmap;
  onTextureReady?: () => void;
  pavilions?: readonly GuildPavilionNode[];
  waypoints?: readonly WaypointNode[];
  signposts?: readonly SignpostNode[];
  arcadeSluices?: readonly ArcadeSluiceNode[];
  includeSettlement?: boolean;
}

const BOOK_SPINE_COLORS = [
  0xd46245, 0x4f9a98, 0xe8b552, 0x5c729c, 0xc77d58, 0x6ea162, 0xe8dec2, 0x9b5a68,
] as const;

export function buildVillageSettlement(kit: Kit): void {
  const rnd = seeded(4819);

  for (const run of VILLAGE_FENCE_RUNS) {
    const [x0, z0] = run.from;
    const [x1, z1] = run.to;
    const len = Math.hypot(x1 - x0, z1 - z0);
    const yaw = Math.atan2(x1 - x0, z1 - z0);
    const mx = (x0 + x1) * 0.5;
    const mz = (z0 + z1) * 0.5;
    const my = meadowHeight(mx, mz);

    // Skip any fence/curb run that intrudes onto a dirt road, trail, bridge or plot
    // (eliminates blocking stone blocks like vf-act2-mirror-wall beside G2).
    let blocksPath = false;
    for (const s of [0, 0.25, 0.5, 0.75, 1]) {
      const px = x0 + (x1 - x0) * s;
      const pz = z0 + (z1 - z0) * s;
      if (
        pathDistance(px, pz) < 1.35 ||
        onTrail(px, pz, 0.85) ||
        nearPlot(px, pz, 0.55) ||
        nearBridge(px, pz, 0.85)
      ) {
        blocksPath = true;
        break;
      }
    }
    if (blocksPath) continue;

    // Replace stiff boxy grey stone cubes with charming low countryside cedar split-rail
    // garden borders and colorful wildflower/fern planters.
    const posts = Math.max(2, Math.round(len / 1.15) + 1);
    for (let i = 0; i < posts; i++) {
      const t = i / (posts - 1);
      const px = x0 + (x1 - x0) * t;
      const pz = z0 + (z1 - z0) * t;
      const py = meadowHeight(px, pz);
      kit.box("trim", 0xc8a378, px, py + 0.32, pz, 0.11, 0.66, 0.11, 0, yaw);
      kit.box("brass", 0x9c7246, px, py + 0.66, pz, 0.13, 0.05, 0.13, 0, yaw);
      if (i < posts - 1) {
        const fx = px + ((x1 - x0) / (posts - 1)) * 0.5;
        const fz = pz + ((z1 - z0) / (posts - 1)) * 0.5;
        const fy = meadowHeight(fx, fz);
        kit.add(
          kit.plane,
          rnd() < 0.62 ? "flower" : "fern",
          0xfff9e2,
          fx,
          fy + 0.14,
          fz,
          0.42,
          0.29,
          1,
          -0.84,
          (rnd() - 0.5) * 0.5,
        );
      }
    }
    for (const h of [0.26, 0.5]) {
      kit.box("cedar", 0xe8cca3, mx, my + h, mz, 0.075, 0.07, len, 0, yaw);
    }
  }
}

function buildGuildPavilion3D(kit: Kit, pav: GuildPavilionNode): void {
  const { x, z } = pav;
  const y = meadowHeight(x, z);
  const W = 3.6;
  const D = 2.9;
  const plinthTop = y + 0.3;
  const eaveY = plinthTop + 2.67;
  const roofPeakY = eaveY + 1.14;
  kit.shadowTop = Math.max(kit.shadowTop, roofPeakY + 0.45);

  // Sunken dressed slate foundation (-0.55m skirt so corners never float)
  kit.box("slate", 0xc9c2b0, x, y - 0.125, z, W, 0.85, D);
  kit.box("flagstone", 0xe2dac5, x, plinthTop - 0.04, z, W + 0.12, 0.09, D + 0.12);
  // Front entry step slab
  kit.box("slate", 0xd6cebc, x, y + 0.06, z + D * 0.5 + 0.24, 1.56, 0.28, 0.48);
  // Warm honey cedar interior deck
  kit.box("cedar", 0xf2d9b8, x, plinthTop + 0.03, z, W - 0.28, 0.08, D - 0.28);

  // 4 sturdy timber corner columns + diagonal knee braces + eaves fascia
  const postX = W * 0.5 - 0.22;
  const postZ = D * 0.5 - 0.22;
  for (const sx of pair) {
    for (const sz of pair) {
      const px = x + sx * postX;
      const pz = z + sz * postZ;
      kit.box("slate", 0xa8a190, px, plinthTop + 0.1, pz, 0.3, 0.2, 0.3);
      kit.box("trim", 0x744d31, px, plinthTop + 1.38, pz, 0.22, 2.7, 0.22);
      kit.box("brass", 0xc49552, px, eaveY - 0.06, pz, 0.25, 0.07, 0.25);
      // Knee braces inward along X and Z
      kit.rod("trim", 0x825838, px, eaveY - 0.56, pz, px - sx * 0.44, eaveY - 0.08, pz, 0.09);
      kit.rod("trim", 0x825838, px, eaveY - 0.56, pz, px, eaveY - 0.08, pz - sz * 0.42, 0.09);
    }
  }
  // Timber eaves tie-beams
  for (const sz of pair) kit.box("trim", 0x6e482d, x, eaveY, z + sz * postZ, W - 0.2, 0.18, 0.18);
  for (const sx of pair) kit.box("trim", 0x6e482d, x + sx * postX, eaveY, z, 0.18, 0.18, D - 0.2);

  // Low timber balustrade on sides and back
  for (const sx of pair) {
    kit.box("cedar", 0xe5c59b, x + sx * postX, plinthTop + 0.62, z, 0.1, 0.08, D - 0.6);
    kit.box("cedar", 0xcfa97d, x + sx * postX, plinthTop + 0.34, z, 0.07, 0.48, D - 0.68);
  }
  kit.box("cedar", 0xc79e72, x, plinthTop + 0.68, z - postZ, W - 0.52, 1.24, 0.14);

  // Interior tall 3D cedar bookshelf packed with colorful 3D book spines
  const shelfZ = z - postZ + 0.28;
  kit.box("trim", 0x6a442a, x, plinthTop + 1.02, shelfZ, 2.72, 1.92, 0.34);
  for (let row = 0; row < 3; row++) {
    const sy = plinthTop + 0.42 + row * 0.52;
    kit.box("cedar", 0xe8c9a0, x, sy - 0.16, shelfZ + 0.04, 2.54, 0.06, 0.32);
    for (let b = 0; b < 11; b++) {
      const bx = x - 1.1 + b * 0.22;
      const bh = 0.24 + ((b * 7 + row * 3) % 4) * 0.032;
      const col = BOOK_SPINE_COLORS[(b + row * 5 + pav.act) % BOOK_SPINE_COLORS.length]!;
      kit.box("cedar", col, bx, sy + bh * 0.5 - 0.12, shelfZ + 0.1, 0.14, bh, 0.22);
    }
  }

  // Front reading desk with luminous open 3D parchment scroll, warm brass desk lamp & guild wheel
  const deskZ = z + postZ - 0.42;
  kit.box("trim", 0x7c5334, x, plinthTop + 0.44, deskZ, 1.94, 0.84, 0.54);
  kit.box("cedar", 0xf2d9b4, x, plinthTop + 0.88, deskZ, 2.06, 0.09, 0.62);
  // Luminous open parchment scroll with cedar scroll rollers (clearly readable from 53 deg!)
  kit.box(kit.glow, 0xfff2d2, x - 0.36, plinthTop + 0.96, deskZ + 0.04, 0.66, 0.05, 0.36);
  for (const s of pair) {
    kit.cyl(
      "trim",
      0x8b5e39,
      x - 0.36 + s * 0.35,
      plinthTop + 0.97,
      deskZ + 0.04,
      0.07,
      0.4,
      0.07,
      Math.PI * 0.5,
    );
  }
  // Warm miniature brass scholar's desk lamp on counter right + 3D brass guild wheel crest
  kit.cyl("brass", 0xc89544, x + 0.58, plinthTop + 0.99, deskZ - 0.04, 0.18, 0.12, 0.18);
  kit.cyl("brass", 0x9c7036, x + 0.58, plinthTop + 1.14, deskZ - 0.04, 0.06, 0.22, 0.06);
  kit.orb(kit.glow, 0xffdf86, x + 0.58, plinthTop + 1.28, deskZ - 0.04, 0.24, 0.2, 0.24);
  kit.cyl("brass", 0xdfa94e, x + 0.58, plinthTop + 1.38, deskZ - 0.04, 0.26, 0.06, 0.26);
  const deskLamp = new T.PointLight(0xffcf77, 0, 4.2, 1.35);
  deskLamp.position.set(x + 0.58, plinthTop + 1.34, deskZ);
  kit.lamps.push(deskLamp);
  kit.add(kit.ring, "brass", 0xe3b15c, x + 0.2, plinthTop + 1.16, deskZ - 0.08, 0.32, 0.32, 0.14);

  // 5-tier stepped 3D storybook cerulean-slate hip roof with cohesive muted walnut-cedar hip ridges
  // & eaves trim + antique gold brass finial (tighter +0.20m front overhang for 53 deg view)
  const roofW = W + 0.8;
  const roofD = D + 0.62;
  const roofZ = z - 0.11;
  kit.box("cedar", 0xd6b88e, x, eaveY + 0.04, roofZ, roofW + 0.08, 0.12, roofD + 0.08);
  const tiers = 5;
  const slateShades = [0x9ec4e0, 0xaccfe8, 0xb8d8ef, 0xc4e1f5, 0xd0e9fa] as const;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const tw = roofW * (1 - t * 0.72);
    const td = roofD * (1 - t * 0.72);
    const ty = eaveY + 0.14 + i * 0.21;
    kit.box("harborSlate", slateShades[i]!, x, ty, roofZ, tw, 0.22, td);
  }
  for (const sx of pair) {
    for (const sz of pair) {
      kit.rod(
        "trim",
        0xb39472,
        x + sx * (roofW * 0.48),
        eaveY + 0.14,
        roofZ + sz * (roofD * 0.48),
        x + sx * 0.58,
        roofPeakY - 0.03,
        roofZ,
        0.13,
      );
    }
  }
  kit.box("trim", 0xb89976, x, roofPeakY - 0.02, roofZ, 1.42, 0.14, 0.28);
  kit.cyl("brass", 0xe8be62, x, roofPeakY + 0.16, roofZ, 0.13, 0.24, 0.13);
  kit.orb("brass", 0xf4cf78, x, roofPeakY + 0.32, roofZ, 0.24, 0.24, 0.24);

  // Flanking real 3D brass lanterns & 3D flower planters
  for (const sx of pair) {
    lantern(kit, x + sx * (W * 0.5 + 0.26), y, z + D * 0.5 - 0.12);
    for (let f = 0; f < 2; f++) {
      const fx = x + sx * (W * 0.5 + 0.28);
      const fz = z - 0.35 + f * 0.65;
      kit.add(
        kit.plane,
        f === 0 ? "flower" : "fern",
        0xfff8de,
        fx,
        meadowHeight(fx, fz) + 0.13,
        fz,
        0.44,
        0.31,
        1,
        -0.84,
        sx * 0.26,
      );
    }
  }
}

function buildWoodSignpost3D(kit: Kit, x: number, y: number, z: number, idx: number): void {
  kit.shadowTop = Math.max(kit.shadowTop, y + 2.6);
  // Dressed stone footing collar sunk into meadow
  kit.cyl("slate", 0xc8c1ae, x, y - 0.08, z, 0.44, 0.36, 0.44);
  // Sturdy chamfered timber post + brass cap
  kit.box("trim", 0x764f33, x, y + 1.12, z, 0.19, 2.28, 0.19);
  kit.box("brass", 0xd6a455, x, y + 2.28, z, 0.23, 0.08, 0.23);

  // Two staggered directional arrow boards
  const dirA = idx % 2 === 0 ? 1 : -1;
  const dirB = -dirA;
  const boards = [
    { h: 1.88, dir: dirA, len: 1.02, col: 0xeed4ae },
    { h: 1.46, dir: dirB, len: 0.94, col: 0xe3c295 },
  ] as const;
  for (const b of boards) {
    const bx = x + b.dir * (b.len * 0.42);
    kit.box("cedar", b.col, bx, y + b.h, z + 0.02, b.len, 0.24, 0.08);
    // Pointed wooden arrow tip
    kit.box(
      "trim",
      0x8d5f3c,
      bx + b.dir * (b.len * 0.52),
      y + b.h,
      z + 0.02,
      0.16,
      0.16,
      0.09,
      0,
      0,
      Math.PI / 4,
    );
    kit.cyl("brass", 0xb88948, x + b.dir * 0.08, y + b.h, z + 0.06, 0.04, 0.03, 0.04, Math.PI / 2);
  }

  // Hanging brass bracket & warm trail lantern
  const lx = x + dirA * 0.42;
  kit.box("brass", 0x6b4b31, x + dirA * 0.22, y + 1.16, z, 0.44, 0.06, 0.06);
  kit.cyl("brass", 0x5c3c27, lx, y + 1.04, z, 0.04, 0.22, 0.04);
  kit.cyl(kit.glow, 0xffdf89, lx, y + 0.86, z, 0.17, 0.22, 0.17);
  kit.cyl("brass", 0x775134, lx, y + 0.99, z, 0.24, 0.05, 0.24);
  kit.cyl("brass", 0x624029, lx, y + 0.74, z, 0.22, 0.05, 0.22);
  const light = new T.PointLight(0xffcf77, 0, 3.2, 1.35);
  light.position.set(lx, y + 0.88, z);
  kit.lamps.push(light);
}

function buildFerryPier3D(kit: Kit, wp: WaypointNode, idx: number): void {
  const mx = (wp.x + wp.mooringX) * 0.5;
  const mz = (wp.z + wp.mooringZ) * 0.5;
  const wy = Math.max(waterLine(wp.mooringX, wp.mooringZ), land(wp.x, wp.z) - 0.24);
  const onBridgeOrDeck =
    wp.act === 8 || nearBridge(mx, mz, 2.2) || deck(mx, mz) > 0 || deck(wp.mooringX, wp.mooringZ) > 0;
  if (onBridgeOrDeck) {
    buildWoodSignpost3D(kit, wp.x, height(wp.x, wp.z), wp.z, idx + 3);
    return;
  }

  const deckY = wy + 0.38;
  const W = 2.85;
  const D = 1.65;
  kit.shadowTop = Math.max(kit.shadowTop, deckY + 2.4);

  // 6 sunk wetWood pilings reaching deep into riverbed
  for (const sx of [-1, 0, 1]) {
    for (const sz of pair) {
      const px = mx + sx * (W * 0.44);
      const pz = mz + sz * (D * 0.42);
      kit.cyl("wetWood", 0x7a563b, px, deckY - 0.55, pz, 0.2, 1.55, 0.2);
      kit.cyl("brass", 0x9c7244, px, deckY + 0.23, pz, 0.22, 0.05, 0.22);
    }
  }
  // Sub-deck stringers + 9 individual cedar deck planks with brass nail heads
  for (const sz of pair) kit.box("trim", 0x865d3d, mx, deckY - 0.1, mz + sz * (D * 0.38), W, 0.14, 0.14);
  const planks = 9;
  for (let i = 0; i < planks; i++) {
    const px = mx - W * 0.46 + (i / (planks - 1)) * (W * 0.92);
    const col = i % 2 === 0 ? 0xf3dcba : 0xe8caa0;
    kit.box("cedar", col, px, deckY, mz, 0.29, 0.09, D);
    for (const sz of pair)
      kit.cyl("brass", 0x9e7d58, px, deckY + 0.05, mz + sz * (D * 0.38), 0.03, 0.01, 0.03);
  }

  // Timber bell gantry + gleaming bright gold 3D brass ship's bell on left corner
  const bx = mx - W * 0.36;
  const bz = mz - D * 0.32;
  kit.box("trim", 0x754e32, bx, deckY + 0.92, bz, 0.16, 1.84, 0.16);
  kit.box("trim", 0x754e32, bx + 0.34, deckY + 1.76, bz, 0.78, 0.12, 0.12);
  kit.rod("trim", 0x845a3a, bx + 0.05, deckY + 1.32, bz, bx + 0.42, deckY + 1.74, bz, 0.07);
  kit.cyl("brass", 0xffdf72, bx + 0.56, deckY + 1.46, bz, 0.28, 0.3, 0.28);
  kit.orb("brass", 0xf2c24e, bx + 0.56, deckY + 1.3, bz, 0.12, 0.12, 0.12);

  // Coiled mooring rope + real 3D pier lantern on right corner
  kit.add(
    kit.ring,
    "cedar",
    0xd8b888,
    mx + W * 0.22,
    deckY + 0.09,
    mz + D * 0.26,
    0.32,
    0.32,
    0.1,
    Math.PI / 2,
  );
  lantern(kit, mx + W * 0.38, deckY + 0.04, mz - D * 0.3);

  // Sample all 4 sides around the jetty and moor the 3D cedar rowboat ONLY on an open
  // deep-water side (depth > 0.18m along the full hull), preventing boats buried in grass.
  const candidates = [
    { x: mx, z: mz + D * 0.5 + 0.62, alongX: true },
    { x: mx, z: mz - D * 0.5 - 0.62, alongX: true },
    { x: mx + W * 0.5 + 0.62, z: mz, alongX: false },
    { x: mx - W * 0.5 - 0.62, z: mz, alongX: false },
  ] as const;
  let bestBoat: (typeof candidates)[number] | null = null;
  let bestDepth = 0.18;
  for (const c of candidates) {
    let minD = Infinity;
    for (const off of [-0.72, 0, 0.72]) {
      const sx = c.x + (c.alongX ? off : 0);
      const sz = c.z + (c.alongX ? 0 : off);
      minD = Math.min(minD, waterLine(sx, sz) - land(sx, sz));
    }
    if (minD > bestDepth) {
      bestDepth = minD;
      bestBoat = c;
    }
  }
  if (bestBoat) {
    const boatY = waterLine(bestBoat.x, bestBoat.z) + 0.04;
    const yaw = bestBoat.alongX ? 0 : Math.PI * 0.5;
    kit.box("cedar", 0xc89564, bestBoat.x, boatY, bestBoat.z, 1.72, 0.24, 0.66, 0, yaw);
    kit.box("cedar", 0xebd0a6, bestBoat.x, boatY + 0.09, bestBoat.z, 1.48, 0.08, 0.48, 0, yaw);
    for (const s of pair) {
      const ex = bestBoat.x + (bestBoat.alongX ? s * 0.92 : 0);
      const ez = bestBoat.z + (bestBoat.alongX ? 0 : s * 0.92);
      kit.box("wetWood", 0x9c6e46, ex, boatY + 0.06, ez, 0.34, 0.26, 0.42, 0, yaw + s * 0.36);
    }
    kit.box("trim", 0xc49566, bestBoat.x, boatY + 0.16, bestBoat.z, 0.22, 0.06, 0.58, 0, yaw);
  }
}

function buildArcadeKiosk3D(kit: Kit, sluice: ArcadeSluiceNode): void {
  const { x, z } = sluice;
  const y = meadowHeight(x, z);
  const W = 1.56;
  const D = 1.18;
  kit.shadowTop = Math.max(kit.shadowTop, y + 2.85);

  // Sunken stone base pad (-0.45m)
  kit.box("slate", 0xcbc4b2, x, y - 0.12, z, W + 0.24, 0.68, D + 0.22);
  const baseY = y + 0.22;

  // Walnut & cedar arcade cabinet body with brass corner rivets
  kit.box("trim", 0x6f482c, x, baseY + 0.72, z - 0.06, W - 0.16, 1.44, D - 0.28);
  kit.box("cedar", 0xe6c394, x, baseY + 0.34, z + 0.14, W - 0.28, 0.62, 0.56);
  // Slanted arcade control desk + brass joystick & 3 bright chunky red/yellow/cyan buttons
  kit.box("trim", 0x885c3a, x, baseY + 0.74, z + 0.38, W - 0.16, 0.14, 0.48, 0.22);
  kit.cyl("brass", 0x523926, x - 0.36, baseY + 0.9, z + 0.42, 0.06, 0.18, 0.06);
  kit.orb("brass", 0xf2563c, x - 0.36, baseY + 1.02, z + 0.42, 0.17, 0.17, 0.17);
  for (const [dx, col] of [
    [0.02, 0xf25842],
    [0.24, 0xffd648],
    [0.46, 0x4ae8dc],
  ] as const) {
    kit.cyl(kit.glow, col, x + dx, baseY + 0.86, z + 0.44, 0.15, 0.09, 0.15);
  }

  // Recessed glowing turquoise pixel CRT screen inside bright brass bezel
  kit.box("brass", 0xcfa052, x, baseY + 1.28, z + 0.24, 1.12, 0.76, 0.12);
  kit.box(kit.glow, 0x8afcf0, x, baseY + 1.28, z + 0.31, 0.94, 0.58, 0.05);
  kit.box(kit.glass, 0xd8fff9, x, baseY + 1.28, z + 0.34, 0.96, 0.6, 0.04);

  // Two front canopy posts + overhanging pitched terracotta shingle roof
  for (const sx of pair) {
    kit.box("trim", 0x734b2e, x + sx * (W * 0.44), baseY + 1.12, z + 0.42, 0.13, 2.2, 0.13);
    kit.box("trim", 0x734b2e, x + sx * (W * 0.44), baseY + 1.12, z - 0.4, 0.13, 2.2, 0.13);
  }
  const eaveY = baseY + 2.16;
  for (let i = 0; i < 4; i++) {
    const t = i / 3;
    const tw = W + 0.68 - t * 0.52;
    const td = D + 0.68 - t * 0.52;
    kit.box("copperTile", i % 2 === 0 ? 0xe0744d : 0xc85c38, x, eaveY + i * 0.15, z + 0.02, tw, 0.16, td);
  }
  kit.box("brass", 0xe6b95c, x, eaveY + 0.56, z + 0.02, 0.68, 0.09, 0.14);
  // Gleaming 3D golden pixel star/gamepad marquee crest on front roof eaves
  const crestZ = z + D * 0.5 + 0.34;
  kit.box("brass", 0xe2b14e, x, eaveY + 0.18, crestZ, 0.72, 0.34, 0.1);
  kit.box(kit.glow, 0xffe478, x, eaveY + 0.18, crestZ + 0.06, 0.24, 0.24, 0.06, 0, 0, Math.PI / 4);
  kit.orb(kit.glow, 0xffef9e, x - 0.22, eaveY + 0.18, crestZ + 0.06, 0.11, 0.11, 0.08);
  kit.orb(kit.glow, 0x7ef7ec, x + 0.22, eaveY + 0.18, crestZ + 0.06, 0.11, 0.11, 0.08);

  // Subtle cyan screen light + warm canopy light at night
  const screenLight = new T.PointLight(0x7ef3e6, 0, 3.6, 1.4);
  screenLight.position.set(x, baseY + 1.28, z + 0.52);
  kit.lamps.push(screenLight);
}

export function mountVillageProps(kit: Kit, options: MountVillagePropsOptions = {}) {
  const pavilions = options.pavilions ?? GUILD_PAVILIONS;
  for (const pav of pavilions) {
    buildGuildPavilion3D(kit, pav);
  }

  const waypoints = options.waypoints ?? WAYPOINTS;
  for (let i = 0; i < waypoints.length; i++) {
    buildFerryPier3D(kit, waypoints[i]!, i);
  }

  const signposts = options.signposts ?? SIGNPOSTS;
  for (let i = 0; i < signposts.length; i++) {
    const post = signposts[i]!;
    buildWoodSignpost3D(kit, post.x, height(post.x, post.z), post.z, i);
  }

  const sluices = options.arcadeSluices ?? ARCADE_SLUICES;
  for (const sluice of sluices) {
    buildArcadeKiosk3D(kit, sluice);
  }

  if (options.includeSettlement !== false) {
    buildVillageSettlement(kit);
  }

  // Pure 3D HD-2D architecture — zero 2D flat sprite cards mounted in WebGL.
  void options.atlasImage;
  options.onTextureReady?.();

  return {
    pavilions,
    sluices,
    pavilionCount: pavilions.length,
    pierCount: waypoints.length,
    signpostCount: signposts.length,
    arcadeCount: sluices.length,
  };
}

export function pavilionProjectedCenter(pav: GuildPavilionNode): Point {
  const y = meadowHeight(pav.x, pav.z);
  return point(pav.x, pav.z * sin - (y + 1.85) * cos);
}

export function pavilionScreenAnchor(
  pav: GuildPavilionNode,
  view: View,
): { x: number; y: number; visible: boolean } {
  const p = pavilionProjectedCenter(pav);
  const x = (p.x - view.x) * view.z;
  const y = (p.y - view.y) * view.z;
  const pad = 48;
  const visible = x >= -pad && x <= view.w + pad && y >= -pad && y <= view.h + pad;
  return { x, y, visible };
}

export function pickGuildPavilionAt(
  projectedCursor: Point,
  pavilions: readonly GuildPavilionNode[] = GUILD_PAVILIONS,
): GuildPavilionNode | null {
  const cx = east(projectedCursor);
  const cy = south(projectedCursor);
  const halfW = 2.15;
  const halfH = 1.95;

  for (const pav of pavilions) {
    const center = pavilionProjectedCenter(pav);
    if (Math.abs(cx - east(center)) <= halfW && Math.abs(cy - south(center)) <= halfH) {
      return pav;
    }
  }
  return null;
}

export function pickArcadeSluiceAt(
  projectedCursor: Point,
  sluices: readonly ArcadeSluiceNode[] = ARCADE_SLUICES,
): ArcadeSluiceNode | null {
  const cx = east(projectedCursor);
  const cy = south(projectedCursor);
  const halfW = 1.25;
  const halfH = 1.45;

  for (const s of sluices) {
    const y = meadowHeight(s.x, s.z);
    const midY = s.z * sin - (y + 1.35) * cos;
    if (Math.abs(cx - s.x) <= halfW && Math.abs(cy - midY) <= halfH) {
      return s;
    }
  }
  return null;
}

export function pickFerryPierAt(
  projectedCursor: Point,
  waypoints: readonly WaypointNode[] = WAYPOINTS,
): WaypointNode | null {
  const cx = east(projectedCursor);
  const cy = south(projectedCursor);
  const halfW = 1.75;
  const halfH = 1.35;

  for (const wp of waypoints) {
    const wy = Math.max(waterLine(wp.mooringX, wp.mooringZ), land(wp.x, wp.z) - 0.24);
    const mx = (wp.x + wp.mooringX) * 0.5;
    const mz = (wp.z + wp.mooringZ) * 0.5;
    const midY = mz * sin - (wy + 0.85) * cos;
    if (Math.abs(cx - mx) <= halfW && Math.abs(cy - midY) <= halfH) {
      return wp;
    }
  }
  return null;
}

const tilt = cos / sin;

/**
 * L3 Canvas2D fallback renderer for non-WebGL browsers.
 */
export function drawVillageProps2D(
  g: CanvasRenderingContext2D,
  _atlas: CanvasImageSource | null | undefined,
  activePavilionId?: string | null,
): void {
  for (const pav of GUILD_PAVILIONS) {
    const y = meadowHeight(pav.x, pav.z);
    const footRow = pav.z - y * tilt;
    g.fillStyle = pav.id === activePavilionId ? "#e04f2644" : "#dfd4b888";
    g.beginPath();
    g.ellipse(pav.x, footRow + 0.1, 1.8, 1.0, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#5c7088";
    g.fillRect(pav.x - 1.5, footRow - 2.3, 3.0, 1.2);
    g.fillStyle = "#8a613c";
    g.fillRect(pav.x - 1.35, footRow - 1.1, 2.7, 1.1);
  }
  for (const s of ARCADE_SLUICES) {
    const footRow = s.z - meadowHeight(s.x, s.z) * tilt;
    g.fillStyle = "#c25937";
    g.fillRect(s.x - 0.75, footRow - 1.7, 1.5, 0.5);
    g.fillStyle = "#6f482c";
    g.fillRect(s.x - 0.65, footRow - 1.2, 1.3, 1.2);
  }
}
