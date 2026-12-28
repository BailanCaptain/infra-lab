import * as T from "three";
import { districtAt } from "../../sim/town/districts";
import { waterLine } from "../../sim/town/park";
import {
  MOORED_TOUR_BOATS,
  STORYBOOK_BUTTERFLIES,
  STORYBOOK_COVE_LILIES,
  STORYBOOK_LANDMARKS,
  type StorybookLandmark,
  VALLEY_ANGLER_SPOTS,
  VALLEY_FISH_SCHOOLS,
  VALLEY_SEAT_ANCHORS,
  VALLEY_VEGETABLE_GARDENS,
  VALLEY_WATERFOWL,
} from "../../sim/town/storybookWorld";
import { cos, meadowHeight, seeded, sin } from "../../sim/town/world";
import { type Kit, pair, pi } from "./scene";
import { mountSeatedResidentsAndAnglers3D, mountShibaCompanion3D } from "./shibaRig";

function villageZone(
  kit: Kit,
  x: number,
  z: number,
  padX: number,
  padZ: number,
  topH: number,
  build: () => void,
) {
  const act = districtAt(x, z);
  const y = meadowHeight(x, z);
  const line = z * sin - y * cos;
  kit.region(
    `village-${act}`,
    [x - padX, line - padZ * sin - topH * cos - 1.5, x + padX, line + padZ * sin + 2.0],
    build,
  );
}

const LINE_UP = new T.Vector3(0, 1, 0);
const LINE_DIR = new T.Vector3();
const fishingLineMatByKit = new WeakMap<Kit, T.MeshBasicMaterial>();

// Palette constants tuned for 38 texels/m normal-mapped HD-2D materials (Porcelain & Basalt safe)
const CREAM_PLASTER = 0xf4e8d1;
const WARM_STONE = 0xd6cdb8;
const DARK_SLATE = 0x5c646d;
const TIMBER_DARK = 0x694126;
const TIMBER_MID = 0x8f5934;
const CEDAR_HONEY = 0xdca466;
const CEDAR_LIGHT = 0xefc288;
const ROOF_TERRACOTTA = 0xb55d3b;
const ROOF_SHINGLE = 0x7c4b2d;
const ROOF_PATINA = 0x4b8076;
const ROOF_HARBOR = 0x567186;
const BRASS_WARM = 0xd69c4c;
const GOLD_BRIGHT = 0xf4ca74;
const WINDOW_GLOW = 0xffe196;
const EMBER_GLOW = 0xff7828;

function getFishingLineMaterial(kit: Kit): T.MeshBasicMaterial {
  let mat = fishingLineMatByKit.get(kit);
  if (!mat) {
    mat = new T.MeshBasicMaterial({
      color: 0xeef6f2,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    kit.effects.add(mat);
    fishingLineMatByKit.set(kit, mat);
  }
  return mat;
}

function sampleMinMaxGround(x: number, z: number, hw: number, hd: number): { min: number; max: number } {
  const samples = [
    meadowHeight(x, z),
    meadowHeight(x - hw, z - hd),
    meadowHeight(x + hw, z - hd),
    meadowHeight(x - hw, z + hd),
    meadowHeight(x + hw, z + hd),
  ];
  return { min: Math.min(...samples), max: Math.max(...samples) };
}

function addPointLamp(
  kit: Kit,
  color: number,
  x: number,
  y: number,
  z: number,
  distance: number,
  decay: number,
): void {
  const light = new T.PointLight(color, 0, distance, decay);
  light.position.set(x, y, z);
  kit.lamps.push(light);
}

/**
 * Stepped stone masonry foundation deeply skirted into any valley slope (zero floating corners).
 */
function buildStoneFoundation(kit: Kit, x: number, y: number, z: number, w: number, d: number): number {
  const { min } = sampleMinMaxGround(x, z, w * 0.48, d * 0.48);
  const topY = y + 0.16;
  const bottomY = Math.min(y - 0.36, min - 0.22);
  const h = topY - bottomY;
  kit.box("harborSlate", 0x9b9586, x, bottomY + h * 0.5, z, w + 0.16, h, d + 0.16);
  kit.box("flagstone", WARM_STONE, x, topY + 0.04, z, w + 0.24, 0.09, d + 0.24);
  return topY + 0.085;
}

/**
 * Layered pitched 3D gable roof with projecting eaves, fascia rafters, and ridge beam.
 */
function buildGableRoof(
  kit: Kit,
  eaveY: number,
  width: number,
  depth: number,
  rise: number,
  roofKind: "copperTile" | "wetWood" | "harborSlate" | "cedar",
  roofTint: number,
  trimTint = TIMBER_DARK,
): void {
  const halfSpan = depth * 0.5 + 0.26;
  const slopeLen = Math.hypot(halfSpan, rise);
  const pitch = Math.atan2(rise, halfSpan);
  const spanW = width + 0.44;
  for (const side of pair) {
    kit.box(
      roofKind,
      side > 0 ? roofTint : roofTint - 0x0d0a08,
      0,
      eaveY + rise * 0.5,
      side * halfSpan * 0.5,
      spanW,
      0.11,
      slopeLen,
      side * pitch,
    );
    // Projecting eave purlin & gable bargeboards
    kit.box("trim", trimTint, 0, eaveY - 0.02, side * (halfSpan - 0.04), spanW + 0.04, 0.08, 0.09);
  }
  // Gable triangular fill blocks + carved ridge beam
  const tiers = 4;
  for (let t = 0; t < tiers; t++) {
    const frac = (t + 0.5) / tiers;
    const ty = eaveY + frac * rise * 0.92;
    const td = Math.max(0.18, depth * (1 - frac));
    kit.box("stone", CREAM_PLASTER, 0, ty, 0, width - 0.06, (rise / tiers) * 0.98, td);
    for (const sx of pair) {
      kit.box("trim", trimTint, sx * (width * 0.5 - 0.02), ty, 0, 0.09, (rise / tiers) * 1.02, td + 0.06);
    }
  }
  kit.box("brass", BRASS_WARM, 0, eaveY + rise + 0.05, 0, spanW + 0.08, 0.1, 0.14);
}

function buildMullionedWindow(
  kit: Kit,
  lx: number,
  ly: number,
  lz: number,
  w: number,
  h: number,
  faceZ = true,
  withFlowerBox = false,
): void {
  const rotY = faceZ ? 0 : pi * 0.5;
  kit.withFrame(lx, ly, lz, 0, rotY, 0, () => {
    kit.box("trim", TIMBER_DARK, 0, 0, 0, w + 0.1, h + 0.1, 0.08);
    kit.box(kit.glow, WINDOW_GLOW, 0, 0, 0.015, w - 0.04, h - 0.04, 0.065);
    kit.box("trim", TIMBER_DARK, 0, 0, 0.048, 0.036, h, 0.03);
    kit.box("trim", TIMBER_DARK, 0, 0.02, 0.048, w, 0.034, 0.03);
    kit.box("cedar", CEDAR_HONEY, 0, -h * 0.5 - 0.04, 0.06, w + 0.18, 0.055, 0.14);
    if (withFlowerBox) {
      kit.box("wetWood", TIMBER_MID, 0, -h * 0.5 - 0.1, 0.1, w + 0.08, 0.11, 0.16);
      for (const fx of [-w * 0.28, 0, w * 0.28]) {
        kit.box("turf", 0x6ea857, fx, -h * 0.5 - 0.02, 0.11, 0.15, 0.09, 0.12);
        const petalCol = fx === 0 ? 0xff859b : 0xffd166;
        kit.box("plain", petalCol, fx, -h * 0.5 + 0.045, 0.12, 0.085, 0.045, 0.045, 0.2, 0.35);
        kit.box("plain", petalCol, fx, -h * 0.5 + 0.045, 0.12, 0.045, 0.045, 0.085, 0.2, 0.35);
      }
    }
  });
}

function buildStoneChimney(kit: Kit, lx: number, topH: number, lz: number, stoneTint = 0x8f887a): void {
  kit.box("harborSlate", stoneTint, lx, topH * 0.5, lz, 0.52, topH, 0.52);
  kit.box("flagstone", WARM_STONE, lx, topH + 0.04, lz, 0.64, 0.09, 0.64);
  kit.box("slate", 0x2f3136, lx, topH + 0.11, lz, 0.34, 0.08, 0.34);
}

function buildCafeCottage3D(kit: Kit, lm: StorybookLandmark): readonly [number, number, number] {
  const y = meadowHeight(lm.x, lm.z);
  const w = Math.max(3.1, lm.footprintW * 0.86);
  const d = Math.max(2.3, lm.footprintD * 0.82);
  const floorY = buildStoneFoundation(kit, lm.x, y, lm.z, w, d);
  const wallH = 1.68;
  const rise = 1.08;
  const cx = 1.02;
  const cz = -0.36;
  const chH = wallH + rise + 0.44;
  kit.shadowTop = Math.max(kit.shadowTop, floorY + wallH + rise + 0.8);

  kit.withFrame(lm.x, floorY, lm.z, 0, 0, 0, () => {
    // Half-timbered cream plaster body + dark oak corner & waist beams
    kit.box("stone", CREAM_PLASTER, 0, wallH * 0.5, 0, w, wallH, d);
    for (const sx of pair) {
      for (const sz of pair) {
        kit.box(
          "wetWood",
          TIMBER_DARK,
          sx * (w * 0.5 - 0.04),
          wallH * 0.5,
          sz * (d * 0.5 - 0.04),
          0.13,
          wallH + 0.04,
          0.13,
        );
      }
      kit.box("wetWood", TIMBER_DARK, sx * (w * 0.5 - 0.02), wallH * 0.52, 0, 0.07, 0.09, d + 0.02);
    }
    kit.box("wetWood", TIMBER_DARK, 0, wallH * 0.52, d * 0.5 - 0.02, w + 0.02, 0.09, 0.07);

    // Arched oak front door, stone threshold step, porch awning & warm brass inn lantern
    kit.box("wetWood", TIMBER_MID, -0.18, 0.58, d * 0.5 + 0.02, 0.62, 1.16, 0.08);
    kit.box("trim", TIMBER_DARK, -0.18, 1.18, d * 0.5 + 0.03, 0.72, 0.09, 0.11);
    kit.cyl("brass", GOLD_BRIGHT, 0.04, 0.56, d * 0.5 + 0.07, 0.05, 0.04, 0.05, pi * 0.5);
    kit.box("cedar", ROOF_TERRACOTTA, -0.18, 1.34, d * 0.5 + 0.28, 1.18, 0.07, 0.52, 0.28);
    kit.box("flagstone", WARM_STONE, -0.18, -0.02, d * 0.5 + 0.26, 0.96, 0.12, 0.42);

    buildMullionedWindow(kit, 0.84, 0.88, d * 0.5 + 0.01, 0.68, 0.62, true, true);
    buildMullionedWindow(kit, -1.04, 0.88, d * 0.5 + 0.01, 0.54, 0.56, true, true);
    buildMullionedWindow(kit, w * 0.5 + 0.01, 0.88, 0.12, 0.64, 0.56, false, false);

    buildGableRoof(kit, wallH, w, d, rise, "copperTile", ROOF_TERRACOTTA);
    buildStoneChimney(kit, cx, chH, cz);
    kit.orb(kit.glow, WINDOW_GLOW, 0.32, 1.16, d * 0.5 + 0.22, 0.13, 0.15, 0.13);
  });
  addPointLamp(kit, 0xffcf77, lm.x, floorY + 1.25, lm.z + d * 0.5 + 0.35, 5.0, 1.35);
  return [lm.x + cx, floorY + chH + 0.16, lm.z + cz] as const;
}

function buildSawmillCabin3D(kit: Kit, lm: StorybookLandmark): readonly [number, number, number] {
  const y = meadowHeight(lm.x, lm.z);
  const w = Math.max(3.0, lm.footprintW * 0.84);
  const d = Math.max(2.2, lm.footprintD * 0.8);
  const floorY = buildStoneFoundation(kit, lm.x, y, lm.z, w, d);
  const wallH = 1.62;
  const rise = 1.14;
  const cx = 0.92;
  const cz = -0.34;
  const chH = wallH + rise + 0.42;
  kit.shadowTop = Math.max(kit.shadowTop, floorY + wallH + rise + 0.8);

  kit.withFrame(lm.x, floorY, lm.z, 0, 0, 0, () => {
    // Stacked interlocking alpine cedar log walls with protruding notched log ends
    const courses = 6;
    const logH = wallH / courses;
    for (let c = 0; c < courses; c++) {
      const cy = (c + 0.5) * logH;
      const tint = c % 2 === 0 ? CEDAR_HONEY : 0xc68b52;
      kit.box("cedar", tint, 0, cy, 0, w, logH * 0.94, d);
      for (const sx of pair) {
        for (const sz of pair) {
          kit.cyl(
            "wetWood",
            TIMBER_MID,
            sx * (w * 0.5 + 0.08),
            cy,
            sz * (d * 0.5 - 0.12),
            logH * 0.86,
            0.22,
            logH * 0.86,
            0,
            0,
            pi * 0.5,
          );
        }
      }
    }
    kit.box("wetWood", TIMBER_DARK, -0.35, 0.56, d * 0.5 + 0.02, 0.58, 1.12, 0.08);
    buildMullionedWindow(kit, 0.68, 0.86, d * 0.5 + 0.01, 0.66, 0.56, true, false);
    buildMullionedWindow(kit, -w * 0.5 - 0.01, 0.86, 0, 0.58, 0.52, false, false);

    // Stacked seasoned firewood logs beside the east cabin wall
    for (let r = 0; r < 2; r++) {
      for (let k = 0; k < 3 - r; k++) {
        kit.cyl(
          "bark",
          0x9c724c,
          w * 0.5 + 0.24,
          0.11 + r * 0.18,
          -0.32 + (k + r * 0.5) * 0.22,
          0.17,
          0.62,
          0.17,
          0,
          0,
          pi * 0.5,
        );
      }
    }

    buildGableRoof(kit, wallH, w, d, rise, "wetWood", ROOF_SHINGLE);
    buildStoneChimney(kit, cx, chH, cz, 0x7e796f);
    kit.orb(kit.glow, WINDOW_GLOW, 0.06, 1.18, d * 0.5 + 0.18, 0.12, 0.14, 0.12);
  });
  addPointLamp(kit, 0xffcf77, lm.x, floorY + 1.22, lm.z + d * 0.5 + 0.34, 4.8, 1.35);
  return [lm.x + cx, floorY + chH + 0.16, lm.z + cz] as const;
}

function buildFoundrySmithy3D(kit: Kit, lm: StorybookLandmark): readonly [number, number, number] {
  const y = meadowHeight(lm.x, lm.z);
  const w = Math.max(3.0, lm.footprintW * 0.84);
  const d = Math.max(2.2, lm.footprintD * 0.8);
  const floorY = buildStoneFoundation(kit, lm.x, y, lm.z, w, d);
  const wallH = 1.66;
  const rise = 1.04;
  const cx = 1.06;
  const cz = -0.35;
  const chH = wallH + rise + 0.52;
  kit.shadowTop = Math.max(kit.shadowTop, floorY + wallH + rise + 0.9);

  kit.withFrame(lm.x, floorY, lm.z, 0, 0, 0, () => {
    // Dark harbor-slate & copper-brick workshop masonry + glowing forge hearth alcove
    kit.box("harborSlate", DARK_SLATE, 0, wallH * 0.5, 0, w, wallH, d);
    kit.box("copperTile", 0xb8663d, 0, 0.42, 0, w + 0.04, 0.84, d + 0.04);
    for (const sx of pair) {
      kit.box(
        "brass",
        BRASS_WARM,
        sx * (w * 0.5 - 0.05),
        wallH * 0.5,
        d * 0.5 - 0.05,
        0.14,
        wallH + 0.04,
        0.14,
      );
    }
    // Open forge hearth arch on front facade with glowing coals
    kit.box("slate", 0x262930, -0.32, 0.56, d * 0.5 + 0.02, 0.92, 1.12, 0.1);
    kit.box(kit.glow, EMBER_GLOW, -0.32, 0.28, d * 0.5 + 0.05, 0.64, 0.32, 0.08);
    kit.box("brassPlate", BRASS_WARM, -0.32, 1.14, d * 0.5 + 0.08, 1.06, 0.12, 0.18);
    buildMullionedWindow(kit, 0.82, 0.92, d * 0.5 + 0.02, 0.62, 0.54, true, false);

    buildGableRoof(kit, wallH, w, d, rise, "copperTile", ROOF_PATINA, 0x3b484d);
    buildStoneChimney(kit, cx, chH, cz, 0x5c534e);
    // Twin brass steam vent pipes
    kit.cyl("brass", BRASS_WARM, -0.88, wallH + 0.65, -0.32, 0.16, 0.86, 0.16);
  });
  addPointLamp(kit, 0xff8a3d, lm.x - 0.2, floorY + 1.1, lm.z + d * 0.5 + 0.38, 4.8, 1.35);
  return [lm.x + cx, floorY + chH + 0.16, lm.z + cz] as const;
}

function buildHarborBoathouse3D(kit: Kit, lm: StorybookLandmark): null {
  const y = meadowHeight(lm.x, lm.z);
  const w = Math.max(3.1, lm.footprintW * 0.85);
  const d = Math.max(2.25, lm.footprintD * 0.8);
  const floorY = buildStoneFoundation(kit, lm.x, y, lm.z, w, d);
  const wallH = 1.66;
  const rise = 1.06;
  kit.shadowTop = Math.max(kit.shadowTop, floorY + wallH + rise + 0.7);

  kit.withFrame(lm.x, floorY, lm.z, 0, 0, 0, () => {
    kit.box("harborSlate", 0x738fa3, 0, wallH * 0.5, 0, w, wallH, d);
    for (const sx of pair) {
      for (const sz of pair) {
        kit.box(
          "stone",
          CREAM_PLASTER,
          sx * (w * 0.5 - 0.04),
          wallH * 0.5,
          sz * (d * 0.5 - 0.04),
          0.13,
          wallH + 0.03,
          0.13,
        );
      }
    }
    // Twin timber boat-slip doors + nautical life-ring & brass harbor lantern
    for (const sx of [-0.34, 0.34]) {
      kit.box("cedar", CEDAR_HONEY, sx - 0.22, 0.62, d * 0.5 + 0.03, 0.62, 1.24, 0.08);
    }
    kit.add(kit.ring, "plain", 0xe25638, -0.22, 1.44, d * 0.5 + 0.09, 0.44, 0.44, 0.9);
    buildMullionedWindow(kit, 0.96, 0.9, d * 0.5 + 0.02, 0.56, 0.54, true, false);
    buildGableRoof(kit, wallH, w, d, rise, "harborSlate", ROOF_HARBOR, TIMBER_DARK);
    kit.orb(kit.glow, WINDOW_GLOW, 0.48, 1.22, d * 0.5 + 0.18, 0.13, 0.15, 0.13);
  });
  addPointLamp(kit, 0xffcf77, lm.x, floorY + 1.24, lm.z + d * 0.5 + 0.36, 4.6, 1.35);
  return null;
}

function buildIslandPavilion3D(kit: Kit, lm: StorybookLandmark): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  const floorY = buildStoneFoundation(kit, x, y, z, 2.86, 2.46);
  kit.shadowTop = Math.max(kit.shadowTop, floorY + 3.6);

  kit.withFrame(x, floorY, z, 0, 0, 0, () => {
    // Hexagonal column colonnade + low balustrade benches + double-tier cedar hip roof
    const colR = 1.12;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * pi * 2 + pi / 6;
      const cx = Math.cos(a) * colR;
      const cz = Math.sin(a) * colR * 0.86;
      kit.cyl("wetWood", TIMBER_MID, cx, 0.86, cz, 0.15, 1.72, 0.15);
      kit.box("brass", BRASS_WARM, cx, 0.06, cz, 0.22, 0.12, 0.22);
    }
    kit.cyl("cedar", CEDAR_HONEY, 0, 1.84, 0, 2.96, 0.16, 2.58);
    kit.cyl("cedar", 0xc88d4e, 0, 2.06, 0, 2.42, 0.28, 2.1);
    kit.cyl("cedar", CEDAR_LIGHT, 0, 2.34, 0, 1.66, 0.28, 1.44);
    kit.cyl("brass", GOLD_BRIGHT, 0, 2.62, 0, 0.22, 0.34, 0.22);
    kit.orb(kit.glow, WINDOW_GLOW, 0, 1.46, 0.18, 0.18, 0.22, 0.18);
  });
  addPointLamp(kit, 0xffcf77, x, floorY + 1.42, z + 0.35, 4.6, 1.35);
}

function buildObservatoryDome3D(kit: Kit, lm: StorybookLandmark): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  const floorY = buildStoneFoundation(kit, x, y, z, 2.4, 2.4);
  kit.shadowTop = Math.max(kit.shadowTop, floorY + 3.5);

  kit.withFrame(x, floorY, z, 0, 0, 0, () => {
    kit.cyl("stone", CREAM_PLASTER, 0, 0.68, 0, 2.16, 1.36, 2.16);
    kit.cyl("brassPlate", BRASS_WARM, 0, 1.4, 0, 2.3, 0.12, 2.3);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * pi * 2;
      kit.box("flagstone", WARM_STONE, Math.cos(a) * 1.07, 0.68, Math.sin(a) * 1.07, 0.16, 1.34, 0.16, 0, -a);
    }
    kit.orb("copperTile", ROOF_PATINA, 0, 1.44, 0, 2.08, 1.76, 2.08);
    kit.add(kit.ring, "brass", GOLD_BRIGHT, 0, 1.62, 0, 2.18, 2.18, 0.32, 0.38, 0.4);
    // Brass celestial refractor protruding through the dome shutter
    kit.rod("brass", GOLD_BRIGHT, 0, 1.85, 0.15, 0.56, 2.48, 0.88, 0.2);
    kit.orb(kit.glow, 0x8ef7f0, 0.58, 2.5, 0.9, 0.16, 0.16, 0.16);
  });
  addPointLamp(kit, 0x7ee8e8, x, floorY + 1.5, z + 0.35, 3.8, 1.4);
}

function buildFlowerPergola3D(kit: Kit, lm: StorybookLandmark, clump: T.BufferGeometry): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  const floorY = buildStoneFoundation(kit, x, y, z, 2.48, 1.48);
  kit.shadowTop = Math.max(kit.shadowTop, floorY + 2.65);

  kit.withFrame(x, floorY, z, 0, 0, 0, () => {
    for (const sx of pair) {
      for (const sz of pair) {
        kit.box("wetWood", TIMBER_MID, sx * 1.04, 0.94, sz * 0.56, 0.12, 1.88, 0.12);
      }
      kit.box("cedar", CEDAR_HONEY, sx * 1.04, 1.9, 0, 0.11, 0.11, 1.46);
    }
    for (let r = -3; r <= 3; r++) {
      kit.box("cedar", CEDAR_LIGHT, r * 0.36, 1.99, 0, 0.08, 0.08, 1.56);
    }
    // Lush 3D wisteria/blossom canopy & cozy reading bench beneath
    for (let i = -2; i <= 2; i++) {
      kit.add(
        clump,
        "lime",
        0x86ad62,
        i * 0.46,
        2.12,
        (i % 2) * 0.18 - 0.09,
        0.88,
        0.54,
        0.88,
        -0.52,
        i * 0.7,
      );
      kit.add(
        clump,
        "cherry",
        0xf8d2e2,
        i * 0.42,
        1.94,
        0.32 * (i % 2 ? 1 : -1),
        0.68,
        0.48,
        0.68,
        -0.45,
        i * 1.1,
      );
    }
    kit.box("cedar", CEDAR_HONEY, 0, 0.34, -0.16, 1.38, 0.07, 0.42);
    for (const sx of [-0.52, 0.52]) {
      kit.box("wetWood", TIMBER_DARK, sx, 0.17, -0.16, 0.1, 0.34, 0.36);
    }
  });
}

function buildTeaBookCart3D(kit: Kit, lm: StorybookLandmark): void {
  const { x, z } = lm;
  const { max } = sampleMinMaxGround(x, z, 0.85, 0.55);
  const floorY = buildStoneFoundation(kit, x, max, z, 1.82, 1.18);
  kit.shadowTop = Math.max(kit.shadowTop, floorY + 2.1);

  kit.withFrame(x, floorY, z, 0, 0, 0, () => {
    // Spoked brass-rimmed wooden cart wheels + cedar counter + striped pitched awning
    for (const sz of pair) {
      kit.add(kit.ring, "wetWood", TIMBER_DARK, -0.22, 0.32, sz * 0.48, 0.62, 0.62, 0.85);
      kit.cyl("brass", BRASS_WARM, -0.22, 0.32, sz * 0.48, 0.14, 0.08, 0.14, pi * 0.5);
      kit.box("wetWood", TIMBER_DARK, 0.56, 0.22, sz * 0.38, 0.09, 0.44, 0.09);
    }
    kit.box("cedar", CEDAR_HONEY, 0, 0.58, 0, 1.48, 0.42, 0.86);
    kit.box("cedar", CEDAR_LIGHT, 0, 0.81, 0, 1.58, 0.06, 0.96);
    for (const sx of [-0.66, 0.66]) {
      for (const sz of [-0.38, 0.38]) {
        kit.box("trim", TIMBER_MID, sx, 1.24, sz, 0.065, 0.84, 0.065);
      }
    }
    for (let s = -2; s <= 2; s++) {
      const col = s % 2 === 0 ? ROOF_TERRACOTTA : CREAM_PLASTER;
      kit.box("plain", col, s * 0.32, 1.72, 0, 0.33, 0.07, 1.08, 0.12);
    }
    // Stacked 3D book volumes & porcelain tea kettle on counter
    const bookColors = [0x3658d8, 0xc07a10, 0x0b877d, 0xb84a39];
    bookColors.forEach((col, i) => {
      kit.box("plain", col, -0.38 + i * 0.13, 0.93, -0.08, 0.1, 0.2, 0.26);
    });
    kit.cyl("stone", 0xfaf6ee, 0.38, 0.92, 0.08, 0.22, 0.18, 0.22);
    kit.orb("brass", GOLD_BRIGHT, 0.38, 1.03, 0.08, 0.08, 0.06, 0.08);
  });
}

function buildCarpenterBench3D(kit: Kit, lm: StorybookLandmark): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  const floorY = buildStoneFoundation(kit, x, y, z, 2.24, 1.28);

  kit.withFrame(x, floorY, z, 0, 0, 0, () => {
    kit.box("cedar", CEDAR_LIGHT, -0.18, 0.72, 0, 1.62, 0.11, 0.76);
    for (const sx of [-0.78, 0.42]) {
      for (const sz of [-0.28, 0.28]) {
        kit.box("wetWood", TIMBER_DARK, sx, 0.36, sz, 0.11, 0.72, 0.11);
      }
    }
    // Front joiner's wood vise, brass hand plane & stacked planed cedar planks
    kit.box("wetWood", TIMBER_MID, -0.56, 0.68, 0.44, 0.34, 0.14, 0.09);
    kit.cyl("brass", GOLD_BRIGHT, -0.56, 0.68, 0.52, 0.05, 0.14, 0.05, pi * 0.5);
    kit.box("brass", BRASS_WARM, 0.08, 0.81, 0.06, 0.26, 0.08, 0.11, 0, 0.25);
    for (let p = 0; p < 3; p++) {
      kit.box(
        "cedar",
        p % 2 ? CEDAR_HONEY : CEDAR_LIGHT,
        0.78,
        0.1 + p * 0.08,
        -0.05,
        0.44,
        0.07,
        0.96,
        0,
        0.08,
      );
    }
  });
}

function buildSmithyAnvil3D(kit: Kit, lm: StorybookLandmark): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  const floorY = buildStoneFoundation(kit, x, y, z, 2.32, 1.34);

  kit.withFrame(x, floorY, z, 0, 0, 0, () => {
    // Heavy oak stump + dark forged-iron horn anvil + glowing hot billet
    kit.cyl("bark", 0x745036, -0.36, 0.24, 0.06, 0.56, 0.48, 0.56);
    kit.box("harborSlate", 0x343a42, -0.36, 0.54, 0.06, 0.44, 0.12, 0.28);
    kit.box("harborSlate", 0x454d57, -0.36, 0.68, 0.06, 0.62, 0.16, 0.24);
    kit.cyl("harborSlate", 0x454d57, -0.78, 0.69, 0.06, 0.08, 0.32, 0.16, 0, 0, pi * 0.5);
    kit.box(kit.glow, EMBER_GLOW, -0.28, 0.78, 0.06, 0.24, 0.05, 0.1, 0, 0.18);

    // Stone forge brazier + oak quench barrel
    kit.box("harborSlate", DARK_SLATE, 0.52, 0.36, -0.14, 0.74, 0.72, 0.68);
    kit.box(kit.glow, EMBER_GLOW, 0.52, 0.74, -0.14, 0.52, 0.08, 0.46);
    kit.cyl("wetWood", TIMBER_MID, 0.54, 0.28, 0.42, 0.46, 0.56, 0.46);
    kit.cyl("sluice", 0x4bc4b8, 0.54, 0.55, 0.42, 0.38, 0.04, 0.38);
  });
  addPointLamp(kit, 0xff7d34, x + 0.35, floorY + 0.92, z + 0.15, 4.2, 1.38);
}

function buildHarborTelescope3D(kit: Kit, lm: StorybookLandmark): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  const floorY = buildStoneFoundation(kit, x, y, z, 1.88, 1.88);
  kit.shadowTop = Math.max(kit.shadowTop, floorY + 2.3);

  kit.withFrame(x, floorY, z, 0, 0, 0, () => {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * pi * 2 + 0.35;
      kit.rod("wetWood", TIMBER_DARK, Math.cos(a) * 0.52, 0.02, Math.sin(a) * 0.52, 0, 1.12, 0, 0.075);
    }
    kit.cyl("brass", BRASS_WARM, 0, 1.16, 0, 0.22, 0.14, 0.22);
    kit.rod("brass", GOLD_BRIGHT, -0.34, 1.06, -0.22, 0.52, 1.54, 0.46, 0.19);
    kit.orb(kit.glass, 0xbef8ff, 0.54, 1.55, 0.48, 0.2, 0.2, 0.2);
    // Harbor brass lantern post alongside tripod
    kit.cyl("wetWood", TIMBER_MID, -0.56, 0.56, 0.34, 0.09, 1.12, 0.09);
    kit.orb(kit.glow, WINDOW_GLOW, -0.56, 1.18, 0.34, 0.16, 0.18, 0.16);
  });
  addPointLamp(kit, 0xffcf77, x - 0.5, floorY + 1.18, z + 0.34, 3.8, 1.35);
}

function buildAlpinePine3D(kit: Kit, lm: StorybookLandmark, clump: T.BufferGeometry): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  const h = 4.2 * Math.max(0.88, Math.min(1.15, lm.scale));
  kit.shadowTop = Math.max(kit.shadowTop, y + h + 0.4);

  kit.cyl("bark", 0x9b7a5a, x, y + h * 0.32, z, 0.42, h * 0.7, 0.42);
  for (let r = 0; r < 4; r++) {
    const a = (r * pi) / 2 + 0.4;
    kit.rod("bark", 0x846548, x, y + 0.34, z, x + Math.cos(a) * 0.46, y - 0.12, z + Math.sin(a) * 0.46, 0.18);
  }
  const tiers = [
    { yFrac: 0.38, ringR: 0.92, count: 6, size: 1.52, col: 0x8ea668 },
    { yFrac: 0.58, ringR: 0.68, count: 5, size: 1.32, col: 0xa2b978 },
    { yFrac: 0.76, ringR: 0.42, count: 4, size: 1.08, col: 0xb6cc88 },
    { yFrac: 0.94, ringR: 0.08, count: 2, size: 0.84, col: 0xc8dc98 },
  ] as const;
  for (let ti = 0; ti < tiers.length; ti++) {
    const tier = tiers[ti]!;
    for (let j = 0; j < tier.count; j++) {
      const ang = (j / tier.count) * pi * 2 + ti * 0.65;
      kit.add(
        clump,
        "oak",
        tier.col,
        x + Math.cos(ang) * tier.ringR,
        y + h * tier.yFrac,
        z + Math.sin(ang) * tier.ringR,
        tier.size,
        tier.size * 0.86,
        tier.size,
        -0.54,
        ang,
        0,
      );
    }
  }
}

function buildBambooLantern3D(kit: Kit, lm: StorybookLandmark, clump: T.BufferGeometry): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  const rand = seeded(Math.round((x + 80) * 19 + (z + 80) * 31));
  kit.shadowTop = Math.max(kit.shadowTop, y + 3.8);

  for (let i = 0; i < 7; i++) {
    const ang = (i / 7) * pi * 1.45 - pi * 0.72 - pi * 0.5;
    const rad = 0.62 + (i % 3) * 0.22;
    const bx = x + Math.cos(ang) * rad;
    const bz = z + Math.sin(ang) * rad - 0.18;
    const bh = 2.55 + rand() * 1.15;
    const by = meadowHeight(bx, bz);
    kit.cyl("cedar", i % 2 === 0 ? 0x6f9656 : 0x5c8046, bx, by + bh * 0.5, bz, 0.11, bh, 0.11);
    for (let n = 1; n <= 3; n++) {
      kit.cyl("cedar", 0x98b574, bx, by + bh * (n * 0.24), bz, 0.14, 0.04, 0.14);
    }
    kit.add(clump, "lime", 0x7ea15d, bx, by + bh - 0.08, bz, 0.92, 0.68, 0.92, -0.58, ang);
  }
  // True 3D carved bluestone toro garden lantern
  kit.cyl("slate", 0xb8b09c, x, y - 0.06, z + 0.14, 0.72, 0.44, 0.72);
  kit.cyl("slate", 0xc8c0ac, x, y + 0.52, z + 0.14, 0.28, 0.82, 0.28);
  kit.box("flagstone", 0xd8d0bc, x, y + 0.98, z + 0.14, 0.62, 0.14, 0.62);
  kit.box(kit.glow, 0xffd782, x, y + 1.24, z + 0.14, 0.36, 0.36, 0.36);
  for (const sx of pair) {
    for (const sz of pair) {
      kit.box("slate", 0x9a9382, x + sx * 0.2, y + 1.24, z + 0.14 + sz * 0.2, 0.08, 0.4, 0.08);
    }
  }
  kit.box("slate", 0xb6ae9a, x, y + 1.5, z + 0.14, 0.84, 0.16, 0.84);
  kit.box("flagstone", 0xc9c1ad, x, y + 1.65, z + 0.14, 0.26, 0.16, 0.26);
  addPointLamp(kit, 0xffcf77, x, y + 1.32, z + 0.14, 4.8, 1.35);
}

function buildAstrolabeFountain3D(kit: Kit, lm: StorybookLandmark): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  kit.shadowTop = Math.max(kit.shadowTop, y + 2.8);

  kit.cyl("slate", 0xb8b09c, x, y - 0.05, z, 2.55, 0.72, 2.55);
  kit.cyl("flagstone", 0xd9d1bd, x, y + 0.32, z, 2.66, 0.1, 2.66);
  kit.cyl("sluice", 0x58c9be, x, y + 0.38, z, 2.18, 0.08, 2.18);
  kit.add(kit.ring, "flagstone", 0xe0d8c4, x, y + 0.42, z, 2.38, 2.38, 0.24, pi * 0.5);
  kit.cyl("slate", 0xc6beaa, x, y + 0.76, z, 0.62, 0.88, 0.62);
  kit.box(kit.glass, 0x8ef7ec, x, y + 1.56, z, 0.38, 0.52, 0.38, 0, pi * 0.25, 0);
  kit.box(kit.glow, 0x7ef5ea, x, y + 1.56, z, 0.22, 0.36, 0.22, 0, pi * 0.25, 0);

  villageZone(kit, x, z, 2.2, 2.2, 2.8, () => {
    const outerRing = kit.pivot(x, y + 1.56, z);
    const innerRing = kit.pivot(x, y + 1.56, z);
    kit.add(kit.ring, "brass", 0xebc068, 0, 0, 0, 1.18, 1.18, 0.18, 0.36, 0, 0, outerRing);
    kit.add(kit.ring, "brassPlate", 0xffe094, 0, 0, 0, 0.82, 0.82, 0.14, 1.1, 0, 0, innerRing);
    kit.motion.push(({ state }) => {
      outerRing.rotation.y = state.time * 0.48;
      innerRing.rotation.y = -state.time * 0.72;
      innerRing.rotation.x = Math.sin(state.time * 0.6) * 0.25;
    });
  });
  addPointLamp(kit, 0x82f4e8, x, y + 1.65, z, 5.2, 1.32);
}

export interface FishSchoolSpec {
  id: string;
  x: number;
  z: number;
  rx: number;
  rz: number;
  count: number;
  palette: "koi" | "trout";
  speed: number;
  phase: number;
}

export interface WaterfowlSpec {
  id: string;
  x: number;
  z: number;
  rx: number;
  rz: number;
  count: number;
  speed: number;
  phase: number;
}

export interface VegetableGardenSpec {
  id: string;
  x: number;
  z: number;
  w: number;
  d: number;
  yaw: number;
  hasFarmer: boolean;
}

export interface AnglerSpotSpec {
  id: string;
  bankX: number;
  bankZ: number;
  waterX: number;
  waterZ: number;
}

export interface MooredTourBoatSpec {
  id: string;
  pierId: string;
  x: number;
  z: number;
  yaw: number;
  canopyColor: number;
  spriteOrientation: "horizontal" | "diagonal";
  flipX?: boolean;
}

/**
 * Articulated 3D 3-segment Kohaku (red-white) & gold-calico koi submerged 22cm beneath
 * `waterLine` in `kit.solid` with 4% calm / 10% dart traveling S-wave (< 12%) + effortless glide pauses.
 */
function buildFishSchools3D(kit: Kit, schools: readonly FishSchoolSpec[]): void {
  const koiSubmergeY = 0.22;
  const koiLenM = 0.46;
  for (const s of schools) {
    villageZone(kit, s.x, s.z, s.rx + 1.2, s.rz + 1.2, 0.5, () => {
      const initWy = waterLine(s.x, s.z);
      for (let i = 0; i < s.count; i++) {
        const kohaku = s.palette === "koi" ? i % 2 === 0 : i % 2 === 1;
        const bodyCol = kohaku ? 0xfff5e8 : 0xf4b63c;
        const spotCol = kohaku ? 0xe5462c : 0xd84b2a;
        const fish = kit.pivot(s.x, initWy - koiSubmergeY, s.z);
        // 1. Steady head & pectoral fins (+z forward)
        kit.box("plain", bodyCol, 0, 0, 0.1, 0.118, 0.084, 0.14, 0, 0, 0, fish);
        kit.box("plain", spotCol, 0, 0.042, 0.1, 0.092, 0.024, 0.09, 0, 0, 0, fish);
        for (const sx of pair) {
          kit.box("plain", bodyCol, sx * 0.084, -0.01, 0.08, 0.08, 0.02, 0.07, 0, -sx * 0.38, 0, fish);
        }
        // 2. Mid-body waist segment (~28% amplitude)
        const waistPivot = kit.pivot(0, 0, 0.02, fish);
        kit.box("plain", bodyCol, 0, 0, -0.055, 0.106, 0.08, 0.125, 0, 0, 0, waistPivot);
        if (!kohaku) {
          kit.box("plain", 0x2c2f38, 0.022, 0.041, -0.05, 0.052, 0.022, 0.07, 0, 0, 0, waistPivot);
        }
        // 3. Caudal peduncle + fin segment (traveling wave lag, <= 10% lateral amplitude)
        const tailPivot = kit.pivot(0, 0, -0.11, waistPivot);
        kit.box("plain", spotCol, 0, 0, -0.06, 0.078, 0.068, 0.12, 0, 0, 0, tailPivot);
        kit.box("plain", bodyCol, 0, 0.008, -0.15, 0.034, 0.095, 0.095, 0.2, 0, 0, tailPivot);

        const offset = (i / Math.max(1, s.count)) * pi * 2;
        const radial = 0.65 + (i % 3) * 0.16;
        const swimTime = (t: number) => {
          // 5.6s swim/dart/glide cycle: smooth C1 pace modulation (brief dart -> calm cruise -> coasting glide)
          const c = t + i * 1.43 + s.phase;
          return t + 0.18 * Math.sin((c * 2 * pi) / 5.6);
        };
        kit.motion.push(({ state, reduced }) => {
          const effT = reduced ? 0 : swimTime(state.time);
          const a = effT * s.speed + s.phase + offset;
          const fx = s.x + Math.cos(a) * s.rx * radial;
          const fz = s.z + Math.sin(a) * s.rz * radial;
          const vx = -Math.sin(a) * s.rx;
          const vz = Math.cos(a) * s.rz;
          const wy = waterLine(fx, fz);
          fish.position.set(fx, wy - koiSubmergeY, fz);
          fish.rotation.y = Math.atan2(vx, vz);

          if (reduced) {
            waistPivot.position.x = 0;
            waistPivot.rotation.y = 0;
            tailPivot.position.x = 0;
            tailPivot.rotation.y = 0;
            return;
          }
          const cyc = (state.time + i * 1.43 + s.phase) % 5.6;
          // 0..1.1s dart (10% body bend), 1.1..4.1s calm cruise (4% bend), 4.1..5.6s coasting glide (1.5% bend)
          const ampFrac = cyc < 1.1 ? 0.1 : cyc < 4.1 ? 0.042 : 0.015;
          const freq = cyc < 1.1 ? 10.5 : cyc < 4.1 ? 6.2 : 3.2;
          const maxLat = koiLenM * ampFrac;
          const ph = state.time * freq + i * 1.7 + s.phase;
          waistPivot.position.x = Math.sin(ph - 0.65) * maxLat * 0.28;
          waistPivot.rotation.y = Math.sin(ph - 0.65) * ampFrac * 1.35;
          tailPivot.position.x = Math.sin(ph - 1.45) * maxLat * 0.62;
          tailPivot.rotation.y = Math.sin(ph - 1.45) * ampFrac * 2.15;
        });
      }
    });
  }
}

/**
 * True-3D pixel-sculpted Mother Ducks + independently trailing Ducklings (`0.28s` & `0.56s`
 * path-history lag + periodic `1.4s` dabble/look-around pause so chicks catch up naturally!).
 */
function buildWaterfowl3D(kit: Kit, flocks: readonly WaterfowlSpec[]): void {
  for (const f of flocks) {
    villageZone(kit, f.x, f.z, f.rx + 1.2, f.rz + 1.2, 0.8, () => {
      const initWy = waterLine(f.x, f.z);
      const groupCount = Math.max(1, f.count);
      for (let i = 0; i < groupCount; i++) {
        const duck = kit.pivot(f.x, initWy - 0.015, f.z);
        const mallard = i % 2 === 0;
        const plumage = mallard ? 0xf7f1e3 : 0xd8c3a5;
        const headCol = mallard ? 0x1e6f56 : 0xf7f1e3;
        kit.box("plain", plumage, 0, 0.055, -0.02, 0.23, 0.14, 0.36, 0, 0, 0, duck);
        for (const sx of pair) {
          kit.box(
            "plain",
            mallard ? 0xd9cfc0 : 0xb89c78,
            sx * 0.118,
            0.072,
            -0.03,
            0.035,
            0.095,
            0.24,
            0,
            0,
            0,
            duck,
          );
        }
        kit.box("plain", plumage, 0, 0.11, -0.21, 0.13, 0.08, 0.09, -0.35, 0, 0, duck);
        const neckHead = kit.pivot(0, 0.15, 0.13, duck);
        kit.box("plain", plumage, 0, 0, 0, 0.11, 0.12, 0.11, 0, 0, 0, neckHead);
        kit.box("plain", headCol, 0, 0.08, 0.02, 0.135, 0.125, 0.145, 0, 0, 0, neckHead);
        kit.box("plain", 0xf08c28, 0, 0.06, 0.12, 0.085, 0.042, 0.09, 0, 0, 0, neckHead);

        // Unwelded world-space duckling pivots trailing along Mother Duck's delayed trajectory
        const chicks = [-1, 1].map(() => {
          const c = kit.pivot(f.x, initWy - 0.015, f.z);
          kit.box("plain", 0xf7cf46, 0, 0.035, 0, 0.115, 0.085, 0.155, 0, 0, 0, c);
          kit.box("plain", 0xffe066, 0, 0.098, 0.055, 0.088, 0.082, 0.088, 0, 0, 0, c);
          kit.box("plain", 0xf08222, 0, 0.088, 0.11, 0.052, 0.028, 0.052, 0, 0, 0, c);
          return c;
        });

        const offset = (i / groupCount) * pi * 2;
        const radial = 0.56 + (i % 3) * 0.18;
        // Smooth monotonic path clock with 1.4s pause-and-dabble plateau every 7.2s
        const duckPathAngle = (rawT: number) => {
          const u = Math.max(0, rawT + i * 2.15 + f.phase);
          const period = 7.2;
          const moveDur = 5.8;
          const whole = Math.floor(u / period);
          const rem = u - whole * period;
          const local =
            rem < moveDur ? rem - (moveDur / (2 * pi)) * Math.sin((rem / moveDur) * 2 * pi) * 0.16 : moveDur;
          return (whole * moveDur + local) * f.speed + f.phase + offset;
        };
        const evalDuckPose = (rawT: number, lateralOff = 0) => {
          const a = duckPathAngle(rawT);
          const px = f.x + Math.cos(a) * f.rx * radial;
          const pz = f.z + Math.sin(a) * f.rz * radial;
          const tx = -Math.sin(a) * f.rx;
          const tz = Math.cos(a) * f.rz;
          const tLen = Math.max(1e-4, Math.hypot(tx, tz));
          const nx = -tz / tLen;
          const nz = tx / tLen;
          return {
            x: px + nx * lateralOff,
            z: pz + nz * lateralOff,
            yaw: Math.atan2(tx, tz),
            paused: Math.max(0, rawT + i * 2.15 + f.phase) % 7.2 >= 5.8,
          };
        };

        kit.motion.push(({ state, reduced }) => {
          const t = reduced ? 0 : state.time;
          const mom = evalDuckPose(t, 0);
          const wy = waterLine(mom.x, mom.z);
          const bob = reduced ? 0 : Math.sin(t * 2.7 + i * 1.9 + f.phase) * 0.012;
          duck.position.set(mom.x, wy - 0.015 + bob, mom.z);
          duck.rotation.y = mom.yaw;
          // Mother duck gently looks left/right or dabbles during pause window
          neckHead.rotation.y = !reduced && mom.paused ? Math.sin(t * 3.4 + i) * 0.34 : 0;
          neckHead.rotation.x = !reduced && mom.paused ? 0.16 * Math.max(0, Math.sin(t * 4.2)) : 0;

          const lags = [0.34, 0.66] as const;
          const sides = [-0.11, 0.11] as const;
          for (let ci = 0; ci < 2; ci++) {
            const cp = evalDuckPose(reduced ? -lags[ci]! : t - lags[ci]!, sides[ci]!);
            const cwy = waterLine(cp.x, cp.z);
            const cbob = reduced ? 0 : Math.sin(t * 3.6 + ci * 1.7 + i) * 0.01;
            chicks[ci]!.position.set(cp.x, cwy - 0.015 + cbob, cp.z);
            chicks[ci]!.rotation.y = cp.yaw;
          }
        });
      }
    });
  }
}

/**
 * Raised 3D cedar-plank vegetable garden beds with furrowed dark soil ridges, 3D cabbages,
 * golden pumpkins, leafy carrots, tall 3D sunflowers, and hooped wooden rainwater barrel.
 */
function buildVegetableGarden3D(
  kit: Kit,
  g: VegetableGardenSpec,
  index: number,
  clump: T.BufferGeometry,
): void {
  const baseY = meadowHeight(g.x, g.z);
  kit.withFrame(g.x, baseY, g.z, 0, g.yaw, 0, () => {
    // Low rustic cedar paddock rail cleanly behind the north crop beds (>= 0.066m thickness for crisp 2+ texels @ 38/m & 53 deg)
    const railZ = -1.26;
    for (let p = -2; p <= 2; p++) {
      kit.box("trim", 0x7d5536, p * 0.58, 0.21, railZ, 0.085, 0.44, 0.085);
    }
    kit.box("cedar", 0xc89a68, 0, 0.17, railZ, 2.44, 0.072, 0.066);
    kit.box("cedar", 0xd6a976, 0, 0.34, railZ, 2.44, 0.072, 0.066);

    const bedCoords: readonly [number, number, "cabbage" | "carrot" | "sunflower" | "pumpkin"][] = [
      [-0.88, -0.5, "cabbage"],
      [-0.88, 0.58, "carrot"],
      [0.88, -0.5, "sunflower"],
      [0.88, 0.58, index % 2 === 0 ? "pumpkin" : "cabbage"],
    ];

    for (const [lx, lz, crop] of bedCoords) {
      kit.withFrame(lx, 0, lz, 0, 0, 0, () => {
        // Raised cedar timber frame + furrowed rich soil mounds
        kit.box("wetWood", TIMBER_MID, 0, 0.075, 0, 1.32, 0.16, 0.84);
        kit.box("bark", 0x4f3825, 0, 0.145, 0, 1.2, 0.07, 0.72);
        for (const rz of [-0.2, 0.2]) {
          kit.box("bark", 0x5d422c, 0, 0.18, rz, 1.12, 0.055, 0.22);
        }

        if (crop === "cabbage") {
          for (const cx of [-0.36, 0, 0.36]) {
            for (const cz of [-0.19, 0.19]) {
              // Layered crinkled leaf rosette + 4 splayed outer pixel leaf plates (zero smooth plastic spheres)
              for (let li = 0; li < 4; li++) {
                const la = (li * pi) / 2 + (cx + cz) * 0.8;
                kit.box(
                  "turf",
                  0x4d8d40,
                  cx + Math.cos(la) * 0.085,
                  0.225,
                  cz + Math.sin(la) * 0.085,
                  0.14,
                  0.04,
                  0.11,
                  0.38,
                  -la,
                );
              }
              kit.add(clump, "lime", 0x76b858, cx, 0.255, cz, 0.26, 0.15, 0.26, -0.46, cx * 2.1 + cz);
              kit.box("plain", 0xb4e48a, cx, 0.275, cz, 0.12, 0.095, 0.12, 0.14, 0.65, 0.1);
            }
          }
        } else if (crop === "pumpkin") {
          for (const [cx, cz, sc] of [
            [-0.34, -0.16, 1],
            [0.06, 0.18, 1.12],
            [0.38, -0.14, 0.92],
          ] as const) {
            // 3 crossed/rotated ribbed pixel box segments (0°, 60°, 120°) forming a 6-ribbed golden pumpkin
            for (let ri = 0; ri < 3; ri++) {
              const ribCol = ri % 2 === 0 ? 0xea8626 : 0xd8721b;
              kit.box(
                "plain",
                ribCol,
                cx,
                0.275,
                cz,
                0.29 * sc,
                0.21 * sc,
                0.165 * sc,
                0,
                (ri * pi) / 3 + cx * 0.4,
              );
            }
            kit.box("cedar", 0x5c7d38, cx + 0.015, 0.4, cz, 0.048, 0.085, 0.048, 0.18, 0, -0.22);
            kit.add(clump, "lime", 0x719e51, cx - 0.13, 0.23, cz, 0.32, 0.18, 0.32, -0.4, cx);
          }
        } else if (crop === "carrot") {
          for (const cx of [-0.42, -0.14, 0.14, 0.42]) {
            for (const cz of [-0.19, 0.19]) {
              kit.box("plain", 0xf07826, cx, 0.205, cz, 0.082, 0.08, 0.082, 0, 0.4);
              kit.add(clump, "lime", 0x7cb356, cx, 0.31, cz, 0.24, 0.26, 0.24, -0.55, cx * 2);
            }
          }
        } else {
          for (const cx of [-0.36, 0, 0.36]) {
            const h = cx === 0 ? 0.88 : 0.78;
            kit.cyl("cedar", 0x59883d, cx, 0.18 + h * 0.5, -0.04, 0.055, h, 0.055);
            for (const side of pair) {
              kit.box(
                "turf",
                0x679e47,
                cx + side * 0.09,
                0.46,
                -0.02,
                0.15,
                0.032,
                0.09,
                0.2,
                0,
                side * 0.35,
              );
            }
            kit.withFrame(cx, 0.18 + h, 0.015, -0.34, 0, 0, () => {
              for (let piIdx = 0; piIdx < 8; piIdx++) {
                const ang = (piIdx / 8) * pi * 2;
                kit.box(
                  "plain",
                  piIdx % 2 === 0 ? 0xffcf3b : 0xf2b324,
                  Math.cos(ang) * 0.105,
                  Math.sin(ang) * 0.105,
                  0,
                  0.068,
                  0.11,
                  0.026,
                  0,
                  0,
                  ang - pi * 0.5,
                );
              }
              kit.cyl("bark", 0x462b18, 0, 0, 0.018, 0.145, 0.044, 0.145, pi * 0.5);
            });
          }
        }
      });
    }

    // Hooped wooden rainwater barrel, brass watering can & leaning garden hoe
    kit.cyl("wetWood", TIMBER_MID, 1.72, 0.28, -0.25, 0.48, 0.56, 0.48);
    kit.cyl("brass", BRASS_WARM, 1.72, 0.42, -0.25, 0.5, 0.04, 0.5);
    kit.cyl("sluice", 0x4bc4b8, 1.72, 0.55, -0.25, 0.4, 0.03, 0.4);
    if (g.hasFarmer) {
      kit.cyl("brassPlate", GOLD_BRIGHT, 1.68, 0.14, 0.28, 0.24, 0.26, 0.24);
      kit.rod("brass", GOLD_BRIGHT, 1.68, 0.16, 0.34, 1.68, 0.32, 0.54, 0.066);
      kit.rod("cedar", CEDAR_HONEY, 1.92, 0.02, -0.05, 1.76, 0.94, -0.22, 0.066);
    }
  });
}

/**
 * 3D cantilevered waterside timber pier + 3D seated straw-hat villager angler + bamboo rod +
 * taut continuous 3D fishing line + bobbing 3D red/white float.
 */
function buildAnglerSpot3D(kit: Kit, spot: AnglerSpotSpec): void {
  const by = meadowHeight(spot.bankX, spot.bankZ);
  const wy = waterLine(spot.waterX, spot.waterZ);
  const dx = spot.waterX - spot.bankX;
  const dz = spot.waterZ - spot.bankZ;
  const yaw = Math.atan2(dx, dz);

  const deckY = Math.max(by + 0.06, wy + 0.26);
  const pileBottom = Math.min(by, wy) - 0.55;
  const pileH = deckY + 0.04 - pileBottom;
  const pileLocalY = pileBottom - deckY + pileH * 0.5;

  kit.withFrame(spot.bankX, deckY, spot.bankZ, 0, yaw, 0, () => {
    for (const sx of pair) {
      for (const sz of [-0.14, 0.62] as const) {
        kit.cyl("wetWood", 0x5e3f27, sx * 0.44, pileLocalY, sz, 0.11, pileH, 0.11);
      }
      kit.box("trim", 0x6d4a2e, sx * 0.4, -0.055, 0.24, 0.09, 0.09, 0.94);
    }
    for (let bi = 0; bi < 5; bi++) {
      const col = bi % 2 === 0 ? 0x9c724b : 0x8c6440;
      kit.box("wetWood", col, 0, 0, -0.14 + bi * 0.19, 1.12, 0.075, 0.175);
    }

    // Wooden angler stool (`seatTopY = deckY + 0.28m`) & wicker fish creel; angler body is mounted as a
    // 76 texels/m L-bent seated pixel sprite in `mountSeatedResidentsAndAnglers3D` (`hipY === deckY + 0.28m`)!
    kit.box("cedar", CEDAR_HONEY, 0, 0.16, 0.2, 0.34, 0.24, 0.28);
    kit.cyl("cedar", 0xc49254, -0.34, 0.15, 0.24, 0.22, 0.22, 0.22);
    // Crisp >= 0.056m tapered 3D bamboo fishing rod extending from seated pixel angler's grip toward rod tip
    kit.rod("cedar", 0xc9a356, 0.06, 0.44, 0.34, 0.12, 1.08, 1.18, 0.056);
  });

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const localTipX = 0.12;
  const localTipZ = 1.18;
  const tipX = spot.bankX + localTipX * cosY + localTipZ * sinY;
  const tipY = deckY + 1.08;
  const tipZ = spot.bankZ - localTipX * sinY + localTipZ * cosY;

  villageZone(kit, spot.waterX, spot.waterZ, 2.4, 2.4, 1.8, () => {
    const bobber = kit.pivot(spot.waterX, wy + 0.01, spot.waterZ);
    kit.cyl("plain", 0xffffff, 0, 0.015, 0, 0.095, 0.055, 0.095, 0, 0, 0, bobber);
    kit.cyl("plain", 0xef4b32, 0, 0.058, 0, 0.095, 0.048, 0.095, 0, 0, 0, bobber);
    kit.cyl("plain", 0xef4b32, 0, 0.105, 0, 0.024, 0.06, 0.024, 0, 0, 0, bobber);

    const lineMat = getFishingLineMaterial(kit);
    const lineBone = kit.pivot(tipX, tipY, tipZ);
    kit.add(kit.peg, lineMat, 0xeef6f2, 0, 0.5, 0, 0.016, 1, 0.016, 0, 0, 0, lineBone);
    const updateLine = (bobberTopY: number) => {
      LINE_DIR.set(spot.waterX - tipX, bobberTopY - tipY, spot.waterZ - tipZ);
      const len = Math.max(0.05, LINE_DIR.length());
      LINE_DIR.divideScalar(len);
      lineBone.quaternion.setFromUnitVectors(LINE_UP, LINE_DIR);
      lineBone.scale.set(1, len, 1);
    };
    updateLine(wy + 0.12);

    const seed = (spot.bankX * 0.37 + spot.bankZ * 0.23) % (pi * 2);
    kit.motion.push(({ state, reduced }) => {
      const t = (reduced ? 0 : state.time) + seed;
      const nibble = !reduced && Math.sin(t * 2.1) > 0.85 ? -0.042 * Math.abs(Math.sin(t * 14)) : 0;
      const bobY = wy + 0.01 + (reduced ? 0 : Math.sin(t * 2.6) * 0.016) + nibble;
      bobber.position.y = bobY;
      updateLine(bobY + 0.11);
    });
  });
}

/**
 * True-3D volumetric HD-2D wooden canopy tour boat moored directly in `DepthTexture` water
 * (casts real 2048² shadows, zero 2D cutout, zero white oval water sticker).
 */
function buildMooredTourBoat3D(kit: Kit, boat: MooredTourBoatSpec): T.Bone {
  const wy = waterLine(boat.x, boat.z);
  kit.shadowTop = Math.max(kit.shadowTop, wy + 2.1);
  addPointLamp(kit, 0xffcf77, boat.x, wy + 0.98, boat.z, 3.8, 1.35);

  const baseY = wy - 0.015;
  let root!: T.Bone;
  villageZone(kit, boat.x, boat.z, 2.8, 2.4, 2.2, () => {
    root = kit.pivot(boat.x, baseY, boat.z);
    root.rotation.y = -boat.yaw;

    // Curved planked cedar hull (~2.48m x 1.02m), upswept prow/stern, gunwales & thwart benches
    kit.box("wetWood", TIMBER_DARK, 0, 0.035, 0, 1.78, 0.11, 0.92, 0, 0, 0, root);
    kit.box("cedar", CEDAR_HONEY, 0, 0.088, 0, 1.62, 0.055, 0.84, 0, 0, 0, root);
    for (const dir of pair) {
      kit.box("cedar", 0xc68a4f, dir * 0.92, 0.125, 0, 0.36, 0.1, 0.68, 0, 0, dir * 0.2, root);
      kit.box("cedar", CEDAR_HONEY, dir * 1.15, 0.2, 0, 0.26, 0.09, 0.38, 0, 0, dir * 0.34, root);
    }
    kit.box("brass", GOLD_BRIGHT, 1.27, 0.27, 0, 0.09, 0.11, 0.16, 0, 0, 0.36, root);
    for (const side of pair) {
      kit.box("wetWood", TIMBER_MID, 0, 0.17, side * 0.47, 1.72, 0.14, 0.085, 0, 0, 0, root);
      kit.box("trim", TIMBER_DARK, 0, 0.245, side * 0.48, 1.74, 0.04, 0.095, 0, 0, 0, root);
    }
    for (const bx of [-0.52, 0, 0.52]) {
      kit.box("cedar", CEDAR_LIGHT, bx, 0.155, 0, 0.22, 0.055, 0.84, 0, 0, 0, root);
    }

    // 4 slender timber canopy stanchions + pitched 5-stripe 3D fabric canopy awning + bow lantern
    for (const sx of [-0.62, 0.62]) {
      for (const sz of [-0.41, 0.41]) {
        kit.box("trim", TIMBER_DARK, sx, 0.66, sz, 0.065, 0.92, 0.065, 0, 0, 0, root);
      }
    }
    for (let s = -2; s <= 2; s++) {
      const stripeCol = s % 2 === 0 ? boat.canopyColor : CREAM_PLASTER;
      for (const side of pair) {
        kit.box("plain", stripeCol, s * 0.29, 1.18, side * 0.24, 0.295, 0.06, 0.54, side * 0.26, 0, 0, root);
      }
    }
    kit.box("cedar", CEDAR_HONEY, 0, 1.26, 0, 1.54, 0.065, 0.1, 0, 0, 0, root);
    kit.orb(kit.glow, WINDOW_GLOW, 0.92, 0.68, 0, 0.14, 0.16, 0.14, 0, 0, 0, root);
    kit.rod("trim", TIMBER_DARK, 0.72, 0.98, 0, 0.92, 0.78, 0, 0.04, root);

    const phase = (boat.x * 0.41 + boat.z * 0.19) % (pi * 2);
    kit.motion.push(({ state, reduced, ferryRide }) => {
      const hideForFerry =
        ferryRide?.mode === "boat" &&
        (ferryRide.from?.id === boat.pierId ||
          ferryRide.to.id === boat.pierId ||
          Math.hypot(ferryRide.x - boat.x, ferryRide.z - boat.z) < 2.6);
      if (hideForFerry) {
        root.position.set(boat.x, -24, boat.z);
        root.scale.setScalar(0.0001);
        return;
      }
      root.scale.setScalar(1);
      const bob = reduced ? 0 : Math.sin(state.time * 1.9 + phase) * 0.02;
      root.position.set(boat.x, baseY + bob, boat.z);
      root.rotation.set(0, -boat.yaw, reduced ? 0 : Math.sin(state.time * 1.5 + phase) * 0.024);
    });
  });
  return root;
}

export interface MountStorybookVillageOptions {
  shangrilaImage?: HTMLImageElement | HTMLCanvasElement | ImageBitmap;
  onAtlasReady?: () => void;
}

export function mountStorybookVillage(kit: Kit, options: MountStorybookVillageOptions = {}) {
  const clump = kit.tuft;

  let smokeChimneys = 0;
  for (const lm of STORYBOOK_LANDMARKS) {
    let chimneyTop: readonly [number, number, number] | null = null;
    switch (lm.kind) {
      case "cafe_cottage":
        chimneyTop = buildCafeCottage3D(kit, lm);
        break;
      case "sawmill_cabin":
        chimneyTop = buildSawmillCabin3D(kit, lm);
        break;
      case "foundry_smithy":
        chimneyTop = buildFoundrySmithy3D(kit, lm);
        break;
      case "harbor_boathouse":
        chimneyTop = buildHarborBoathouse3D(kit, lm);
        break;
      case "observatory_dome":
        buildObservatoryDome3D(kit, lm);
        break;
      case "island_pavilion":
        buildIslandPavilion3D(kit, lm);
        break;
      case "alpine_pine":
        buildAlpinePine3D(kit, lm, clump);
        break;
      case "bamboo_lantern":
        buildBambooLantern3D(kit, lm, clump);
        break;
      case "carpenter_bench":
        buildCarpenterBench3D(kit, lm);
        break;
      case "astrolabe_fountain":
        buildAstrolabeFountain3D(kit, lm);
        break;
      case "tea_book_cart":
        buildTeaBookCart3D(kit, lm);
        break;
      case "smithy_anvil":
        buildSmithyAnvil3D(kit, lm);
        break;
      case "flower_pergola":
        buildFlowerPergola3D(kit, lm, clump);
        break;
      case "harbor_telescope":
        buildHarborTelescope3D(kit, lm);
        break;
    }

    if (chimneyTop) {
      smokeChimneys++;
      const [cx, cy, cz] = chimneyTop;
      const seedOff = (((lm.x * 13.7 + lm.z * 7.3) % 1) + 1) % 1;
      villageZone(kit, cx, cz, 2.0, 2.0, cy - meadowHeight(cx, cz) + 2.4, () => {
        for (let p = 0; p < 3; p++) {
          const puff = kit.pivot(cx, cy, cz);
          kit.box("plain", 0xfaf6ee, 0, 0, 0, 0.24, 0.2, 0.24, 0, 0.24, 0, puff);
          kit.box("plain", 0xf0ebe1, 0.08, 0.05, 0.04, 0.17, 0.15, 0.17, 0, -0.32, 0, puff);
          kit.motion.push(({ state, reduced }) => {
            const ph = reduced ? (0.35 + p / 3) % 1 : (state.time * 0.22 + seedOff + p / 3) % 1;
            const sway = reduced ? 0 : Math.sin(state.time * 1.4 + p * 2.1) * 0.14;
            puff.position.set(cx + ph * 0.65 + sway, cy + ph * 1.75, cz - ph * 0.28);
            const sc = (0.46 + ph * 0.96) * Math.sin(ph * pi);
            puff.scale.setScalar(Math.max(0.001, sc));
          });
        }
      });
    }
  }

  // Twin-wing hinged 3D swallowtail pixel butterflies with dark wing-rim trim & eyespot pips
  const wingPalettes: readonly [number, number, number][] = [
    [0xffcf48, 0xf08c24, 0xfff7d6],
    [0x4ec4ff, 0x2a66e6, 0xcff4ff],
    [0xff7e6b, 0xffc478, 0xfff3d1],
  ];
  for (let idx = 0; idx < STORYBOOK_BUTTERFLIES.length; idx++) {
    const bf = STORYBOOK_BUTTERFLIES[idx]!;
    const [foreCol, hindCol, spotCol] = wingPalettes[idx % 3]!;
    const baseY = meadowHeight(bf.x, bf.z);
    villageZone(kit, bf.x, bf.z, bf.radius + 1.2, bf.radius + 1.2, 1.8, () => {
      const flyer = kit.pivot(bf.x, baseY + 0.78, bf.z);
      kit.box("plain", 0x2e2420, 0, 0, 0, 0.036, 0.036, 0.145, 0, 0, 0, flyer);
      for (const side of pair) {
        kit.box(
          "plain",
          0x2e2420,
          side * 0.018,
          0.02,
          0.085,
          0.018,
          0.018,
          0.055,
          -0.35,
          side * 0.35,
          0,
          flyer,
        );
      }
      const leftWing = kit.pivot(-0.016, 0.006, 0, flyer);
      const rightWing = kit.pivot(0.016, 0.006, 0, flyer);
      for (const [side, wing] of [
        [-1, leftWing],
        [1, rightWing],
      ] as const) {
        // Warm umber (>= 24/255) wing-rim border + luminous inner fore/hind wing + eyespot pip + swallowtail spur
        kit.box(
          "plain",
          0x2c221f,
          side * 0.082,
          -0.002,
          0.034,
          0.156,
          0.014,
          0.122,
          0,
          -side * 0.22,
          0,
          wing,
        );
        kit.box("plain", foreCol, side * 0.074, 0.003, 0.034, 0.132, 0.014, 0.098, 0, -side * 0.22, 0, wing);
        kit.box("plain", spotCol, side * 0.104, 0.009, 0.048, 0.034, 0.013, 0.032, 0, -side * 0.22, 0, wing);
        kit.box("plain", 0x2c221f, side * 0.06, -0.002, -0.048, 0.112, 0.014, 0.094, 0, side * 0.18, 0, wing);
        kit.box("plain", hindCol, side * 0.054, 0.003, -0.046, 0.092, 0.014, 0.074, 0, side * 0.18, 0, wing);
        kit.box("plain", 0x2c221f, side * 0.068, 0, -0.102, 0.03, 0.013, 0.048, 0, side * 0.14, 0, wing);
      }

      kit.motion.push(({ state, reduced }) => {
        flyer.scale.setScalar(1);
        const t = reduced ? 0 : state.time;
        const a = t * bf.speed + bf.phase;
        const bx = bf.x + Math.cos(a) * bf.radius;
        const bz = bf.z + Math.sin(a * 1.35) * (bf.radius * 0.72);
        const by = meadowHeight(bx, bz) + 0.78 + Math.sin(a * 3.2) * 0.18;
        const vx = -Math.sin(a) * bf.radius * bf.speed;
        const vz = Math.cos(a * 1.35) * 1.35 * (bf.radius * 0.72) * bf.speed;
        flyer.position.set(bx, by, bz);
        flyer.rotation.y = Math.atan2(vx, vz);
        // 3 crisp wing beats (0.75s) -> effortless thermal glide with wings open (1.35s)
        const bfCycle = (t + bf.phase * 0.7) % 2.1;
        const flap = reduced
          ? 0.24
          : bfCycle < 0.75
            ? Math.sin((bfCycle / 0.75) * 6 * pi) * 0.86
            : 0.22 + Math.sin(((bfCycle - 0.75) / 1.35) * pi) * 0.08;
        leftWing.rotation.z = -flap;
        rightWing.rotation.z = flap;
      });
    });
  }

  // Flush 3D-layered cove floating lotus pads + 6-petal 3D sculpted lotus blossoms (zero plastic balls)
  for (let i = 0; i < STORYBOOK_COVE_LILIES.length; i++) {
    const [lx, lz, sz] = STORYBOOK_COVE_LILIES[i]!;
    const wy = waterLine(lx, lz);
    const padR = Math.max(0.24, sz * 0.44);
    const padYaw = 0.4 + i * 0.85;
    kit.cyl("turf", 0x4b8d50, lx, wy + 0.01, lz, padR * 2, 0.022, padR * 1.84, 0, padYaw, 0);
    kit.box("turf", 0x3a703e, lx, wy + 0.014, lz, padR * 1.4, 0.018, 0.032, 0, padYaw, 0);
    if (i % 2 === 0) {
      const bx = lx + 0.04;
      const bz = lz - 0.02;
      for (let p = 0; p < 6; p++) {
        const ang = (p / 6) * pi * 2 + i * 0.5;
        const pCol = p % 2 === 0 ? 0xffc2d6 : 0xfff0f5;
        kit.box(
          "plain",
          pCol,
          bx + Math.cos(ang) * 0.052,
          wy + 0.044,
          bz + Math.sin(ang) * 0.052,
          0.052,
          0.044,
          0.084,
          0.48,
          -ang,
          0,
        );
      }
      kit.box("plain", 0xffd75e, bx, wy + 0.054, bz, 0.052, 0.038, 0.052, 0, 0.4, 0);
      kit.box(kit.glow, 0xffe98e, bx, wy + 0.072, bz, 0.032, 0.026, 0.032);
    }
  }

  buildFishSchools3D(kit, VALLEY_FISH_SCHOOLS);
  buildWaterfowl3D(kit, VALLEY_WATERFOWL);
  for (let i = 0; i < VALLEY_VEGETABLE_GARDENS.length; i++) {
    buildVegetableGarden3D(kit, VALLEY_VEGETABLE_GARDENS[i]!, i, clump);
  }
  for (const spot of VALLEY_ANGLER_SPOTS) buildAnglerSpot3D(kit, spot);
  mountSeatedResidentsAndAnglers3D(kit, VALLEY_SEAT_ANCHORS);
  mountShibaCompanion3D(kit);
  const boatPivots = MOORED_TOUR_BOATS.map((boat) => buildMooredTourBoat3D(kit, boat));

  options.onAtlasReady?.();
  return {
    landmarkCount: STORYBOOK_LANDMARKS.length,
    smokeChimneys,
    butterflies: STORYBOOK_BUTTERFLIES.length,
    lilies: STORYBOOK_COVE_LILIES.length,
    fishSchools: VALLEY_FISH_SCHOOLS.length,
    waterfowl: VALLEY_WATERFOWL.length,
    vegetableGardens: VALLEY_VEGETABLE_GARDENS.length,
    anglers: VALLEY_ANGLER_SPOTS.length,
    mooredBoats: MOORED_TOUR_BOATS.length,
    boatPivots,
    pure3D: true,
  };
}
