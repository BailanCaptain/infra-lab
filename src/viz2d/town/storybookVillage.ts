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
import { ANGLER_ROD_GRIP, mountSeatedResidentsAndAnglers3D, mountShibaCompanion3D } from "./shibaRig";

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

interface LoftRingSample {
  readonly z: number;
  readonly y: number;
  readonly rx: number;
  readonly ry: number;
  readonly flattenBottom?: number;
}

function buildLoftedOrganicGeometry(
  name: string,
  tipFront: { readonly z: number; readonly y: number },
  rings: readonly LoftRingSample[],
  tipBack: { readonly z: number; readonly y: number },
  sides: number,
  modifyVertex?: (p: { x: number; y: number; z: number }, ringIdx: number, theta: number) => void,
): T.BufferGeometry {
  const ringCount = rings.length;
  const vertCount = 2 + ringCount * sides;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  positions[0] = 0;
  positions[1] = tipFront.y;
  positions[2] = tipFront.z;
  uvs[0] = 0.5;
  uvs[1] = 1;

  const backIdx = vertCount - 1;
  positions[backIdx * 3] = 0;
  positions[backIdx * 3 + 1] = tipBack.y;
  positions[backIdx * 3 + 2] = tipBack.z;
  uvs[backIdx * 2] = 0.5;
  uvs[backIdx * 2 + 1] = 0;

  const pt = { x: 0, y: 0, z: 0 };
  for (let r = 0; r < ringCount; r++) {
    const ring = rings[r]!;
    const vCoord = 1 - (r + 1) / (ringCount + 1);
    for (let s = 0; s < sides; s++) {
      const theta = (s / sides) * pi * 2;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      let dy = st * ring.ry;
      if (dy < 0 && ring.flattenBottom) dy *= 1 - ring.flattenBottom;
      pt.x = ct * ring.rx;
      pt.y = ring.y + dy;
      pt.z = ring.z;
      modifyVertex?.(pt, r, theta);
      const vi = 1 + r * sides + s;
      positions[vi * 3] = pt.x;
      positions[vi * 3 + 1] = pt.y;
      positions[vi * 3 + 2] = pt.z;
      uvs[vi * 2] = s / sides;
      uvs[vi * 2 + 1] = vCoord;
    }
  }

  const triCount = sides * 2 + (ringCount - 1) * sides * 2;
  const indices = new Uint16Array(triCount * 3);
  let ptr = 0;

  for (let s = 0; s < sides; s++) {
    const next = (s + 1) % sides;
    indices[ptr++] = 0;
    indices[ptr++] = 1 + s;
    indices[ptr++] = 1 + next;
  }
  for (let r = 0; r < ringCount - 1; r++) {
    const a0 = 1 + r * sides;
    const b0 = 1 + (r + 1) * sides;
    for (let s = 0; s < sides; s++) {
      const next = (s + 1) % sides;
      indices[ptr++] = a0 + s;
      indices[ptr++] = b0 + s;
      indices[ptr++] = a0 + next;
      indices[ptr++] = a0 + next;
      indices[ptr++] = b0 + s;
      indices[ptr++] = b0 + next;
    }
  }
  const lastBase = 1 + (ringCount - 1) * sides;
  for (let s = 0; s < sides; s++) {
    const next = (s + 1) % sides;
    indices[ptr++] = lastBase + s;
    indices[ptr++] = backIdx;
    indices[ptr++] = lastBase + next;
  }

  const geo = new T.BufferGeometry();
  geo.name = name;
  geo.setAttribute("position", new T.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new T.BufferAttribute(uvs, 2));
  geo.setIndex(new T.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  return geo;
}

function getKoiBodyGeo(kit: Kit): T.BufferGeometry {
  return kit.outcropPool("organic:koi-body", () =>
    buildLoftedOrganicGeometry(
      "organic:koi-body",
      { z: 0.205, y: -0.004 },
      [
        { z: 0.175, y: -0.002, rx: 0.032, ry: 0.026, flattenBottom: 0.15 },
        { z: 0.12, y: 0.004, rx: 0.056, ry: 0.042, flattenBottom: 0.18 },
        { z: 0.062, y: 0.008, rx: 0.064, ry: 0.048, flattenBottom: 0.2 },
        { z: 0.004, y: 0.006, rx: 0.055, ry: 0.044, flattenBottom: 0.18 },
        { z: -0.05, y: 0.003, rx: 0.042, ry: 0.037, flattenBottom: 0.12 },
        { z: -0.085, y: 0.001, rx: 0.032, ry: 0.03, flattenBottom: 0.1 },
      ],
      { z: -0.105, y: 0 },
      8,
      (pt, r, theta) => {
        // Integrated swept pectoral fin lobes at chest ring (eliminates 2 extra fin geometries & draws per zone)
        if ((r === 1 || r === 2) && Math.abs(Math.sin(theta)) < 0.45) {
          const side = Math.cos(theta) >= 0 ? 1 : -1;
          pt.x += side * (r === 2 ? 0.048 : 0.026);
          pt.y -= 0.012;
          pt.z -= r === 2 ? 0.024 : 0.008;
        }
      },
    ),
  );
}

function getKoiTailGeo(kit: Kit): T.BufferGeometry {
  return kit.outcropPool("organic:koi-tail", () =>
    buildLoftedOrganicGeometry(
      "organic:koi-tail",
      { z: 0.03, y: 0 },
      [
        { z: 0.005, y: 0.001, rx: 0.032, ry: 0.03 },
        { z: -0.045, y: 0, rx: 0.022, ry: 0.025 },
        { z: -0.095, y: 0.002, rx: 0.013, ry: 0.022 },
        { z: -0.145, y: 0.008, rx: 0.01, ry: 0.052 },
        { z: -0.195, y: 0.012, rx: 0.007, ry: 0.072 },
      ],
      { z: -0.185, y: 0.01 },
      8,
      (pt, r, theta) => {
        if (r >= 3) {
          const lobe = Math.abs(Math.sin(theta));
          pt.z -= lobe * (r === 4 ? 0.042 : 0.018);
        }
      },
    ),
  );
}

function getDuckBodyGeo(kit: Kit): T.BufferGeometry {
  return kit.outcropPool("organic:duck-body", () =>
    buildLoftedOrganicGeometry(
      "organic:duck-body",
      { z: 0.19, y: 0.062 },
      [
        { z: 0.15, y: 0.064, rx: 0.082, ry: 0.058, flattenBottom: 0.28 },
        { z: 0.075, y: 0.066, rx: 0.118, ry: 0.074, flattenBottom: 0.34 },
        { z: -0.015, y: 0.068, rx: 0.122, ry: 0.076, flattenBottom: 0.34 },
        { z: -0.105, y: 0.076, rx: 0.094, ry: 0.062, flattenBottom: 0.26 },
        { z: -0.175, y: 0.094, rx: 0.052, ry: 0.038, flattenBottom: 0.15 },
      ],
      { z: -0.235, y: 0.122 },
      8,
      (pt, r, theta) => {
        // Integrated folded flank wing ridge
        if ((r === 1 || r === 2 || r === 3) && Math.sin(theta) > -0.1 && Math.abs(Math.cos(theta)) > 0.7) {
          pt.x *= 1.08;
          pt.y += 0.008;
        }
      },
    ),
  );
}

/**
 * Sculpted fusiform Kohaku (red-white) & gold-calico koi submerged 20cm beneath `waterLine`
 * in `kit.solid` with C-infinity integrated tail phase (zero frequency-step snapping, 2 draws/zone).
 */
function buildFishSchools3D(kit: Kit, schools: readonly FishSchoolSpec[]): void {
  const koiSubmergeY = 0.2;
  const koiLenM = 0.44;
  const bodyGeo = getKoiBodyGeo(kit);
  const tailGeo = getKoiTailGeo(kit);

  for (const s of schools) {
    villageZone(kit, s.x, s.z, s.rx + 1.2, s.rz + 1.2, 0.5, () => {
      const initWy = waterLine(s.x, s.z);
      for (let i = 0; i < s.count; i++) {
        const kohaku = s.palette === "koi" ? i % 2 === 0 : i % 2 === 1;
        const bodyCol = kohaku ? 0xfff5e8 : 0xf4b63c;
        const spotCol = kohaku ? 0xe64a2e : 0xd84e2a;
        const finCol = kohaku ? 0xffefe0 : 0xf9cf70;
        const scale = 0.92 + (i % 3) * 0.11;
        const fish = kit.pivot(s.x, initWy - koiSubmergeY, s.z);

        kit.add(bodyGeo, "plain", bodyCol, 0, 0, 0.02, scale, scale, scale, 0, 0, 0, fish);
        kit.add(
          bodyGeo,
          "plain",
          spotCol,
          kohaku ? 0 : 0.006,
          0.022 * scale,
          0.03 * scale,
          scale * 0.56,
          scale * 0.48,
          scale * 0.58,
          0,
          0,
          0,
          fish,
        );

        const tailPivot = kit.pivot(0, 0, -0.065 * scale, fish);
        kit.add(
          tailGeo,
          "plain",
          kohaku ? spotCol : finCol,
          0,
          0,
          0,
          scale,
          scale,
          scale,
          0,
          0,
          0,
          tailPivot,
        );

        const offset = (i / Math.max(1, s.count)) * pi * 2;
        const radial = 0.65 + (i % 3) * 0.16;
        const cycleW = (2 * pi) / 5.6;
        const swimTime = (t: number) => {
          const c = t + i * 1.43 + s.phase;
          return t + 0.18 * Math.sin(c * cycleW);
        };
        kit.motion.push(({ state, reduced }) => {
          const effT = reduced ? 0 : swimTime(state.time);
          const a = effT * s.speed + s.phase + offset;
          const fx = s.x + Math.cos(a) * s.rx * radial;
          const fz = s.z + Math.sin(a) * s.rz * radial;
          const vx = -Math.sin(a) * s.rx;
          const vz = Math.cos(a) * s.rz;
          const wy = waterLine(fx, fz);
          const baseYaw = Math.atan2(vx, vz);
          fish.position.set(fx, wy - koiSubmergeY, fz);

          if (reduced) {
            fish.rotation.y = baseYaw;
            tailPivot.position.x = 0;
            tailPivot.rotation.y = 0;
            return;
          }
          const u = state.time + i * 1.43 + s.phase;
          const effort = 0.5 + 0.5 * Math.cos(u * cycleW);
          const ampFrac = 0.022 + 0.068 * effort * effort;
          const ph = 6.4 * u + (3.1 / cycleW) * Math.sin(u * cycleW) + i * 1.7;
          const headSway = Math.sin(ph) * ampFrac * 0.42;
          fish.rotation.y = baseYaw + headSway;
          tailPivot.position.x = Math.sin(ph - 1.25) * koiLenM * ampFrac * 0.36;
          tailPivot.rotation.y = Math.sin(ph - 1.25) * ampFrac * 2.35;
        });
      }
    });
  }
}

/**
 * Sculpted buoyant Mother Ducks + independently trailing Ducklings (`0.34s` & `0.66s`
 * path-history lag + periodic `1.4s` dabble/look-around pause, reusing `koi-body` ellipsoid for heads/bills).
 */
function buildWaterfowl3D(kit: Kit, flocks: readonly WaterfowlSpec[]): void {
  const duckBodyGeo = getDuckBodyGeo(kit);
  const ovalGeo = getKoiBodyGeo(kit);

  for (const f of flocks) {
    villageZone(kit, f.x, f.z, f.rx + 1.2, f.rz + 1.2, 0.8, () => {
      const initWy = waterLine(f.x, f.z);
      const groupCount = Math.max(1, f.count);
      for (let i = 0; i < groupCount; i++) {
        const duck = kit.pivot(f.x, initWy - 0.015, f.z);
        const mallard = i % 2 === 0;
        const plumage = mallard ? 0xf7f1e3 : 0xdcc7a8;
        const headCol = mallard ? 0x1f7358 : 0xf7f1e3;

        kit.add(duckBodyGeo, "plain", plumage, 0, 0, 0, 1, 1, 1, 0, 0, 0, duck);
        const neckHead = kit.pivot(0, 0.14, 0.125, duck);
        kit.add(ovalGeo, "plain", plumage, 0, 0.01, -0.01, 0.54, 1.15, 0.38, -1.2, 0, 0, neckHead);
        kit.add(ovalGeo, "plain", headCol, 0, 0.078, 0.01, 0.78, 1.32, 0.54, 0, 0, 0, neckHead);
        kit.add(ovalGeo, "plain", 0xf08c28, 0, 0.062, 0.088, 0.48, 0.36, 0.38, 0.08, 0, 0, neckHead);

        const chicks = [-1, 1].map(() => {
          const c = kit.pivot(f.x, initWy - 0.012, f.z);
          kit.add(duckBodyGeo, "plain", 0xf7cf46, 0, 0, 0, 0.52, 0.58, 0.48, 0, 0, 0, c);
          kit.add(ovalGeo, "plain", 0xffe26a, 0, 0.102, 0.055, 0.52, 0.88, 0.36, 0, 0, 0, c);
          kit.add(ovalGeo, "plain", 0xf08222, 0, 0.092, 0.1, 0.32, 0.24, 0.25, 0.08, 0, 0, c);
          return c;
        });

        const offset = (i / groupCount) * pi * 2;
        const radial = 0.56 + (i % 3) * 0.18;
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
          neckHead.rotation.y = !reduced && mom.paused ? Math.sin(t * 3.4 + i) * 0.34 : 0;
          neckHead.rotation.x = !reduced && mom.paused ? 0.16 * Math.max(0, Math.sin(t * 4.2)) : 0;

          const lags = [0.34, 0.66] as const;
          const sides = [-0.11, 0.11] as const;
          for (let ci = 0; ci < 2; ci++) {
            const cp = evalDuckPose(reduced ? -lags[ci]! : t - lags[ci]!, sides[ci]!);
            const cwy = waterLine(cp.x, cp.z);
            const cbob = reduced ? 0 : Math.sin(t * 3.6 + ci * 1.7 + i) * 0.01;
            chicks[ci]!.position.set(cp.x, cwy - 0.012 + cbob, cp.z);
            chicks[ci]!.rotation.y = cp.yaw;
          }
        });
      }
    });
  }
}

function buildPolarSculptGeometry(
  name: string,
  rings: number,
  sectors: number,
  evalPoint: (u: number, theta: number, out: { x: number; y: number; z: number }) => void,
): T.BufferGeometry {
  const vertCount = 1 + rings * sectors + 1;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const pt = { x: 0, y: 0, z: 0 };

  evalPoint(0, 0, pt);
  positions[0] = pt.x;
  positions[1] = pt.y;
  positions[2] = pt.z;
  uvs[0] = 0.5;
  uvs[1] = 0.5;

  for (let r = 1; r <= rings; r++) {
    const u = r / rings;
    for (let s = 0; s < sectors; s++) {
      const theta = (s / sectors) * pi * 2;
      evalPoint(u, theta, pt);
      const vi = 1 + (r - 1) * sectors + s;
      positions[vi * 3] = pt.x;
      positions[vi * 3 + 1] = pt.y;
      positions[vi * 3 + 2] = pt.z;
      uvs[vi * 2] = 0.5 + pt.x * 0.85;
      uvs[vi * 2 + 1] = 0.5 + pt.z * 0.85;
    }
  }

  const botIdx = vertCount - 1;
  evalPoint(1, 0, pt);
  positions[botIdx * 3] = 0;
  positions[botIdx * 3 + 1] = Math.min(0, pt.y);
  positions[botIdx * 3 + 2] = 0;
  uvs[botIdx * 2] = 0.5;
  uvs[botIdx * 2 + 1] = 0.5;

  const triCount = sectors + (rings - 1) * sectors * 2 + sectors;
  const indices = new Uint16Array(triCount * 3);
  let ptr = 0;

  for (let s = 0; s < sectors; s++) {
    const next = (s + 1) % sectors;
    indices[ptr++] = 0;
    indices[ptr++] = 1 + next;
    indices[ptr++] = 1 + s;
  }
  for (let r = 0; r < rings - 1; r++) {
    const a0 = 1 + r * sectors;
    const b0 = 1 + (r + 1) * sectors;
    for (let s = 0; s < sectors; s++) {
      const next = (s + 1) % sectors;
      indices[ptr++] = a0 + s;
      indices[ptr++] = b0 + next;
      indices[ptr++] = b0 + s;
      indices[ptr++] = a0 + s;
      indices[ptr++] = a0 + next;
      indices[ptr++] = b0 + next;
    }
  }
  const outerBase = 1 + (rings - 1) * sectors;
  for (let s = 0; s < sectors; s++) {
    const next = (s + 1) % sectors;
    indices[ptr++] = outerBase + s;
    indices[ptr++] = outerBase + next;
    indices[ptr++] = botIdx;
  }

  const geo = new T.BufferGeometry();
  geo.name = name;
  geo.setAttribute("position", new T.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new T.BufferAttribute(uvs, 2));
  geo.setIndex(new T.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  return geo;
}

function getGardenPillowGeo(kit: Kit): T.BufferGeometry {
  return kit.outcropPool("organic:garden-pillow", () =>
    buildPolarSculptGeometry("organic:garden-pillow", 4, 16, (u, theta, out) => {
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      const superR = (Math.abs(ct) ** 2.6 + Math.abs(st) ** 2.6) ** (-1 / 2.6);
      const rad = Math.sin(u * pi * 0.5) * superR;
      out.x = ct * rad * 0.54;
      out.z = st * rad * 0.36;
      const dome = Math.cos(u * pi * 0.5) ** 0.72;
      const furrow = 1 + 0.14 * Math.cos(out.z * 17) * (1 - u * 0.65);
      out.y = Math.max(0, dome * 0.088 * furrow);
    }),
  );
}

function getCabbageRosetteGeo(kit: Kit): T.BufferGeometry {
  return kit.outcropPool("organic:cabbage-rosette", () =>
    buildPolarSculptGeometry("organic:cabbage-rosette", 3, 14, (u, theta, out) => {
      const lobe = 1 + 0.22 * Math.cos(theta * 7);
      const r = u * 0.158 * lobe;
      out.x = Math.cos(theta) * r;
      out.z = Math.sin(theta) * r;
      out.y = u < 0.25 ? 0.018 : 0.016 + Math.sin(u * pi * 0.82) * 0.058 * lobe;
    }),
  );
}

function getCabbageHeartGeo(kit: Kit): T.BufferGeometry {
  return kit.outcropPool("organic:cabbage-heart", () =>
    buildPolarSculptGeometry("organic:cabbage-heart", 4, 10, (u, theta, out) => {
      const fold = 1 + 0.08 * Math.cos(theta * 5 + u * 2.2);
      const lat = u * pi * 0.92;
      const r = Math.sin(lat) * 0.078 * fold;
      out.x = Math.cos(theta) * r;
      out.z = Math.sin(theta) * r;
      out.y = (Math.cos(lat) * 0.5 + 0.5) * 0.098;
    }),
  );
}

function getPumpkinGourdGeo(kit: Kit): T.BufferGeometry {
  return kit.outcropPool("organic:pumpkin-gourd", () =>
    buildPolarSculptGeometry("organic:pumpkin-gourd", 5, 14, (u, theta, out) => {
      const rib = 1 + 0.135 * Math.cos(theta * 9);
      const lat = u * pi * 0.94;
      const r = Math.sin(lat) * 0.142 * rib;
      const crownIndent = u < 0.22 ? (0.22 - u) * 0.14 : 0;
      out.x = Math.cos(theta) * r;
      out.z = Math.sin(theta) * r;
      out.y = Math.max(0, (Math.cos(lat) * 0.5 + 0.48) * 0.195 - crownIndent);
    }),
  );
}

function getCarrotCrownGeo(kit: Kit): T.BufferGeometry {
  return kit.outcropPool("organic:carrot-crown", () =>
    buildPolarSculptGeometry("organic:carrot-crown", 3, 8, (u, theta, out) => {
      const lat = u * pi * 0.85;
      const r = Math.sin(lat) * 0.048;
      out.x = Math.cos(theta) * r;
      out.z = Math.sin(theta) * r;
      out.y = Math.max(0, Math.cos(lat) * 0.056 + 0.032);
    }),
  );
}

function getSunflowerCorollaGeo(kit: Kit): T.BufferGeometry {
  return kit.outcropPool("organic:sunflower-corolla", () =>
    buildPolarSculptGeometry("organic:sunflower-corolla", 3, 14, (u, theta, out) => {
      const petal = 1 + 0.26 * Math.max(-0.45, Math.cos(theta * 14));
      const r = u * 0.148 * (u < 0.35 ? 1 : petal);
      out.x = Math.cos(theta) * r;
      out.y = -Math.sin(theta) * r;
      out.z = (1 - u * u) * 0.022;
    }),
  );
}

function getLeafBladeGeo(kit: Kit): T.BufferGeometry {
  return kit.outcropPool("organic:leaf-blade", () =>
    buildLoftedOrganicGeometry(
      "organic:leaf-blade",
      { z: 0.155, y: -0.014 },
      [
        { z: 0.115, y: 0.006, rx: 0.034, ry: 0.008 },
        { z: 0.065, y: 0.016, rx: 0.048, ry: 0.009 },
        { z: 0.022, y: 0.01, rx: 0.028, ry: 0.007 },
      ],
      { z: 0, y: 0 },
      6,
    ),
  );
}

/**
 * Cohesive sun-warmed pastoral kitchen garden strictly within `(g.w = 2.8m, g.d = 2.0m)`:
 * mossy river-flagstone center path, low split-cedar & cobble border, sculpted sienna-loam pillows,
 * cupped botanical cabbage rosettes, fluted harvest pumpkins, tapered carrots, curved sunflowers,
 * and a tucked rainwater barrel & watering can clear of neighboring pavilion roofs.
 */
function buildVegetableGarden3D(
  kit: Kit,
  g: VegetableGardenSpec,
  index: number,
  clump: T.BufferGeometry,
): void {
  const baseY = meadowHeight(g.x, g.z);
  const pillowGeo = getGardenPillowGeo(kit);
  const rosetteGeo = getCabbageRosetteGeo(kit);
  const heartGeo = getCabbageHeartGeo(kit);
  const pumpkinGeo = getPumpkinGourdGeo(kit);
  const carrotGeo = getCarrotCrownGeo(kit);
  const corollaGeo = getSunflowerCorollaGeo(kit);
  const leafGeo = getLeafBladeGeo(kit);

  kit.withFrame(g.x, baseY, g.z, 0, g.yaw, 0, () => {
    // 1. Grounded warm earth apron & irregular mossy flagstone footpath (all strictly within 2.8m x 2.0m)
    kit.box("warmSandTrail", 0xc4a47c, -0.08, 0.016, 0.02, 2.48, 0.034, 1.72);
    for (const [sx, sz, sw, sd, syaw] of [
      [-0.08, -0.58, 0.34, 0.26, 0.12],
      [-0.05, -0.2, 0.38, 0.28, -0.16],
      [-0.1, 0.2, 0.35, 0.27, 0.18],
      [-0.06, 0.58, 0.36, 0.25, -0.1],
      [1.06, 0.04, 0.34, 0.32, 0.22],
    ] as const) {
      kit.cyl("flagstone", 0xdad0bc, sx, 0.03, sz, sw, 0.038, sd, 0, syaw, 0);
    }

    // 2. Low split-cedar & river-stone garden border + back rustic trellis rail at z = -0.88m
    const railZ = -0.88;
    for (const px of [-1.18, -0.58, 0.02, 0.62, 1.18] as const) {
      kit.cyl("trim", 0x7d5536, px, 0.19, railZ, 0.078, 0.38, 0.078);
    }
    kit.box("cedar", 0xc89a68, 0, 0.15, railZ, 2.38, 0.064, 0.064);
    kit.box("cedar", 0xd9ad7a, 0, 0.29, railZ, 2.38, 0.064, 0.064);
    kit.add(clump, "lime", 0x6ca84f, -0.58, 0.24, railZ + 0.04, 0.3, 0.24, 0.22, -0.35, 0.4);
    kit.add(clump, "lime", 0x74b255, 0.62, 0.22, railZ + 0.04, 0.28, 0.22, 0.2, -0.35, -0.5);

    // Warm honey-cedar & river-cobble low curb stones framing the planting beds (never dark boxes)
    for (const [bx, bz, bw, bd, byaw] of [
      [-0.72, 0.87, 1.08, 0.08, 0.02],
      [0.52, 0.87, 0.98, 0.08, -0.02],
      [-1.3, 0.02, 0.08, 1.56, 0],
    ] as const) {
      kit.box("cedar", 0xc49360, bx, 0.052, bz, bw, 0.078, bd, 0, byaw, 0);
    }
    for (const [cx, cz] of [
      [-1.28, -0.78],
      [-1.28, 0.84],
      [-0.18, 0.85],
      [1.04, 0.84],
    ] as const) {
      kit.cyl("stone", WARM_STONE, cx, 0.055, cz, 0.15, 0.09, 0.13, 0, cx + cz, 0);
    }

    // 3. Four sculpted sienna-loam soil pillows (`warmSandTrail` warm terracotta-earth, zero black bark)
    const beds: readonly [number, number, number, "cabbage" | "carrot" | "sunflower" | "pumpkin"][] = [
      [-0.72, -0.42, 0.03, "cabbage"],
      [-0.72, 0.44, -0.03, "carrot"],
      [0.52, -0.42, -0.02, "sunflower"],
      [0.52, 0.44, 0.04, index % 2 === 0 ? "pumpkin" : "cabbage"],
    ];

    for (const [lx, lz, lyaw, crop] of beds) {
      kit.withFrame(lx, 0.024, lz, 0, lyaw, 0, () => {
        kit.add(pillowGeo, "warmSandTrail", 0x9b734e, 0, 0, 0, 1, 1, 1);

        if (crop === "cabbage") {
          for (const [cx, cz, sc, rot] of [
            [-0.31, -0.14, 1.04, 0.2],
            [0.02, -0.17, 0.96, 1.15],
            [0.32, -0.11, 1.02, 2.3],
            [-0.17, 0.15, 1.06, 0.85],
            [0.18, 0.16, 0.98, 1.9],
          ] as const) {
            kit.add(rosetteGeo, "plain", 0x4c9042, cx, 0.072, cz, sc, sc, sc, 0, rot, 0);
            kit.add(
              rosetteGeo,
              "plain",
              0x6db357,
              cx,
              0.088,
              cz,
              sc * 0.76,
              sc * 0.92,
              sc * 0.76,
              0,
              rot + 0.48,
              0,
            );
            kit.add(heartGeo, "plain", 0xc4ec98, cx, 0.094, cz, sc, sc, sc, 0.06, rot * 0.7, 0);
          }
        } else if (crop === "pumpkin") {
          for (const [cx, cz, sc, col, tiltZ] of [
            [-0.27, -0.11, 1.02, 0xee8a28, 0.1],
            [0.07, 0.13, 1.14, 0xe37a1e, -0.08],
            [0.33, -0.1, 0.88, 0xf39b36, 0.12],
          ] as const) {
            kit.add(pumpkinGeo, "plain", col, cx, 0.072, cz, sc, sc, sc, 0.05, cx * 3.1, tiltZ);
            kit.rod(
              "cedar",
              0x5e813a,
              cx,
              0.072 + 0.175 * sc,
              cz,
              cx + 0.028,
              0.072 + 0.24 * sc,
              cz - 0.018,
              0.036,
            );
            for (const va of [-0.7, 0.5, 1.8] as const) {
              kit.add(
                leafGeo,
                "plain",
                0x649f46,
                cx + Math.cos(va) * 0.11 * sc,
                0.085,
                cz + Math.sin(va) * 0.11 * sc,
                0.95,
                1,
                0.95,
                -0.18,
                va,
                0,
              );
            }
          }
          kit.add(clump, "lime", 0x73aa52, -0.06, 0.11, -0.14, 0.28, 0.16, 0.28, -0.45, 0.6);
        } else if (crop === "carrot") {
          for (const [cx, cz, sc, yawOff] of [
            [-0.36, -0.13, 1.0, 0.1],
            [-0.12, -0.16, 0.94, 1.2],
            [0.13, -0.12, 1.05, 2.1],
            [0.36, -0.15, 0.96, 0.7],
            [-0.25, 0.14, 1.04, 1.7],
            [0.02, 0.16, 0.98, 2.8],
            [0.27, 0.13, 1.02, 0.4],
          ] as const) {
            kit.add(carrotGeo, "plain", 0xf27e28, cx, 0.068, cz, sc, sc, sc, 0, yawOff, 0);
            kit.add(
              kit.tuft,
              "plain",
              0x6bae4a,
              cx,
              0.105,
              cz,
              0.18 * sc,
              0.22 * sc,
              0.18 * sc,
              0,
              yawOff,
              0,
            );
            kit.add(
              clump,
              "lime",
              0x82bd5c,
              cx,
              0.18,
              cz,
              0.19 * sc,
              0.18 * sc,
              0.19 * sc,
              -0.5,
              yawOff + 0.8,
            );
          }
        } else {
          for (const [cx, cz, h, leanX, yawFace] of [
            [-0.32, -0.08, 0.72, -0.03, 0.16],
            [-0.08, 0.05, 0.84, 0.02, -0.08],
            [0.15, -0.1, 0.78, 0.03, 0.12],
            [0.35, 0.04, 0.68, -0.02, -0.15],
          ] as const) {
            const midX = cx + leanX * 0.6;
            const topX = cx + leanX;
            const topY = 0.08 + h;
            const topZ = cz + 0.035;
            kit.rod("cedar", 0x588a3c, cx, 0.075, cz, midX, 0.075 + h * 0.52, cz + 0.014, 0.044);
            kit.rod("cedar", 0x689e47, midX, 0.075 + h * 0.5, cz + 0.014, topX, topY, topZ, 0.038);
            for (const side of pair) {
              kit.add(
                leafGeo,
                "plain",
                0x67a147,
                midX,
                0.08 + h * (side > 0 ? 0.48 : 0.36),
                cz + 0.02,
                1.05,
                1,
                1.05,
                -0.25,
                side * 1.25 + yawFace,
                0,
              );
            }
            kit.withFrame(topX, topY, topZ + 0.015, -0.36, yawFace, 0, () => {
              kit.add(corollaGeo, "plain", 0xffcf38, 0, 0, 0, 1, 1, 1);
              kit.add(corollaGeo, "plain", 0xf4b522, 0, 0, -0.004, 0.88, 0.88, 1, 0, 0, pi / 14);
              kit.add(heartGeo, "bark", 0x5a3820, 0, 0, 0.008, 0.82, 0.42, 0.82, pi * 0.5, 0, 0);
            });
          }
        }
      });
    }

    // 4. Tucked rainwater barrel & watering can strictly inside x <= 1.33m (zero roof collision)
    kit.cyl("wetWood", TIMBER_MID, 1.14, 0.24, -0.54, 0.36, 0.46, 0.36);
    kit.cyl("brass", BRASS_WARM, 1.14, 0.35, -0.54, 0.38, 0.034, 0.38);
    kit.cyl("sluice", 0x4bc4b8, 1.14, 0.46, -0.54, 0.3, 0.024, 0.3);
    if (g.hasFarmer) {
      kit.cyl("brassPlate", GOLD_BRIGHT, 1.13, 0.13, 0.48, 0.2, 0.22, 0.2);
      kit.rod("brass", GOLD_BRIGHT, 1.13, 0.15, 0.53, 1.13, 0.28, 0.69, 0.052);
      kit.cyl("cedar", CEDAR_HONEY, 1.14, 0.1, 0.08, 0.28, 0.16, 0.24);
      kit.add(pumpkinGeo, "plain", 0xef8b28, 1.14, 0.16, 0.08, 0.56, 0.56, 0.56);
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
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);

  const deckY = Math.max(by + 0.06, wy + 0.26);
  const pileBottom = Math.min(by, wy) - 0.55;
  const pileH = deckY + 0.04 - pileBottom;
  const pileLocalY = pileBottom - deckY + pileH * 0.5;
  // Place wicker fish creel on the north/rear corner of the pier so it never occludes seated shins
  const creelLocalX = sinY >= 0 ? 0.36 : -0.36;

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

    // Wooden angler stool (`seatTopY = deckY + 0.28m`) & north-side wicker fish creel
    kit.box("cedar", CEDAR_HONEY, 0, 0.16, 0.2, 0.34, 0.24, 0.28);
    kit.cyl("cedar", 0xc49254, creelLocalX, 0.15, -0.04, 0.22, 0.22, 0.22);
  });

  // Compute exact world-space rod grip directly from the seated angler's 53-deg camera-basis hand socket
  const hipX = spot.bankX + 0.2 * sinY;
  const hipY = deckY + 0.28;
  const hipZ = spot.bankZ + 0.2 * cosY;
  const facingSign = spot.waterX >= spot.bankX ? 1 : -1;
  const rodDepth = ANGLER_ROD_GRIP.depthBiasM + 0.012;
  const handX = hipX + facingSign * ANGLER_ROD_GRIP.forwardDxM;
  const handY = hipY + ANGLER_ROD_GRIP.riseDyM * cos + rodDepth * sin;
  const handZ = hipZ - ANGLER_ROD_GRIP.riseDyM * sin + rodDepth * cos;

  const tipX = spot.bankX + 1.22 * sinY;
  const tipY = deckY + 1.06;
  const tipZ = spot.bankZ + 1.22 * cosY;
  const rvx = tipX - handX;
  const rvy = tipY - handY;
  const rvz = tipZ - handZ;
  const rLen = Math.max(0.1, Math.hypot(rvx, rvy, rvz));
  const buttBack = 0.095 / rLen;
  const buttX = handX - rvx * buttBack;
  const buttY = handY - rvy * buttBack;
  const buttZ = handZ - rvz * buttBack;
  kit.rod("cedar", 0xc9a356, buttX, buttY, buttZ, tipX, tipY, tipZ, 0.056);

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
