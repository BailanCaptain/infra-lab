import * as T from "three";
import { reservoir } from "../../sim/town/equipment";
import { pipeLevels, rack } from "./mechanisms";
import { attachment, hangers, hoist, type Part } from "./relief";
import { type Kit, pair, pi } from "./scene";
import { type Craft, workshops } from "./texels";
import { vessels } from "./voyage";

const CEDAR = 0xe8b579;
const HONEY = 0xffdca0;
const OAK = 0x865432;
const DARK_OAK = 0x5c3922;
const BRASS = 0xcf9447;
const GOLD = 0xf4c974;
const COPPER = 0xd98752;
const PATINA = 0x3b766e;
const SLATE = 0x5d6e73;
const STONE = 0xd9d2be;
const HARBOR = 0x9aa9aa;
const PARCHMENT = 0xf9f0d8;
const JADE = 0x45e8ce;
const CYAN = 0x62e6f2;
const AMBER = 0xffbd59;
const CORAL = 0xef5a35;

const CRAFT_3D_SET = new Set<Craft>([
  "archive_board",
  "wiki_lectern",
  "param_valve",
  "typeBlocks",
  "prism",
  "mirror",
  "splitter",
  "pipes",
  "thermostat",
  "bells",
  "press",
  "cooler",
  "bucket",
  "gauge",
  "lighthouse",
  "outage",
  "crossing",
  "raft",
  "canoe",
]);

export function is3dCraft(name: Craft): boolean {
  return CRAFT_3D_SET.has(name);
}

interface CraftGeos {
  prismGeo: T.CylinderGeometry;
  prismCoreGeo: T.CylinderGeometry;
  mirrorRimGeo: T.TorusGeometry;
  wheelRimGeo: T.TorusGeometry;
  bellBodyGeo: T.CylinderGeometry;
  bellLipGeo: T.CylinderGeometry;
  bucketBodyGeo: T.CylinderGeometry;
  towerShaftGeo: T.CylinderGeometry;
  towerRoofGeo: T.ConeGeometry;
}

const craftGeosByKit = new WeakMap<Kit, CraftGeos>();

function getCraftGeos(k: Kit): CraftGeos {
  let geos = craftGeosByKit.get(k);
  if (!geos) {
    geos = {
      prismGeo: new T.CylinderGeometry(0.42, 0.46, 0.98, 3),
      prismCoreGeo: new T.CylinderGeometry(0.25, 0.28, 0.84, 3),
      mirrorRimGeo: new T.TorusGeometry(0.56, 0.058, 8, 28),
      wheelRimGeo: new T.TorusGeometry(0.28, 0.042, 8, 20),
      bellBodyGeo: new T.CylinderGeometry(0.11, 0.24, 0.36, 12),
      bellLipGeo: new T.CylinderGeometry(0.24, 0.27, 0.07, 12),
      bucketBodyGeo: new T.CylinderGeometry(0.28, 0.22, 0.44, 10),
      towerShaftGeo: new T.CylinderGeometry(0.32, 0.47, 1.48, 8),
      towerRoofGeo: new T.ConeGeometry(0.36, 0.38, 8),
    };
    const owned = geos;
    k.onDispose(() => {
      for (const geo of Object.values(owned)) geo.dispose();
    });
    craftGeosByKit.set(k, geos);
  }
  return geos;
}

function makeRoot(k: Kit, x: number, y: number, z: number, scale: number, parent?: T.Object3D) {
  const root = k.pivot(x, y, z, parent);
  root.scale.setScalar(scale);
  return root;
}

function withLocal(
  k: Kit,
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  rz: number,
  parent: T.Object3D | undefined,
  build: (localParent: T.Object3D | undefined) => void,
) {
  if (parent) {
    const child = k.pivot(x, y, z, parent);
    child.rotation.set(rx, ry, rz, "YXZ");
    build(child);
  } else {
    k.withFrame(x, y, z, rx, ry, rz, () => build(undefined));
  }
}

// 1. Archive notice board / lectern: 3D twin-post gabled shingle signboard with hanging parchment
function buildArchiveBoard(k: Kit, root: T.Object3D | undefined) {
  const cz = -0.2;
  // Twin cedar uprights + crossbars
  for (const s of pair) {
    k.box("wetWood", OAK, s * 0.34, 0.56, cz - s * 0.08, 0.11, 1.12, 0.11, 0, 0, 0, root);
    k.box("brass", BRASS, s * 0.34, 0.16, cz - s * 0.08, 0.14, 0.08, 0.14, 0, 0, 0, root);
    k.box("brass", GOLD, s * 0.34, 1.06, cz - s * 0.08, 0.14, 0.06, 0.14, 0, 0, 0, root);
  }
  withLocal(k, 0, 0.66, cz, 0, 0.22, 0, root, (board) => {
    // Dark oak backer frame + crisp parchment notice sheet + carved ink diagram lines
    k.box("trim", DARK_OAK, 0, 0, -0.02, 0.86, 0.64, 0.09, 0, 0, 0, board);
    k.box("cedar", CEDAR, 0, 0, 0.012, 0.78, 0.56, 0.05, 0, 0, 0, board);
    k.box("plain", PARCHMENT, 0, 0.01, 0.042, 0.68, 0.46, 0.024, 0, 0, 0, board);
    for (let row = 0; row < 4; row++) {
      k.box(
        "slate",
        row === 0 ? OAK : SLATE,
        row === 0 ? -0.05 : 0,
        0.14 - row * 0.095,
        0.058,
        row === 0 ? 0.42 : 0.52 - (row % 2) * 0.09,
        row === 0 ? 0.034 : 0.02,
        0.012,
        0,
        0,
        0,
        board,
      );
    }
    for (const sx of pair) {
      for (const sy of pair) {
        k.cyl("brass", GOLD, sx * 0.35, sy * 0.24, 0.048, 0.045, 0.024, 0.045, pi / 2, 0, 0, board);
      }
    }
    // Pitched cedar shingle gable roof casting real directional shadow over the board
    for (const side of pair) {
      k.box(
        "wetWood",
        side > 0 ? 0x9b5a34 : 0x7e4627,
        0,
        0.47,
        side * 0.15,
        1.04,
        0.075,
        0.38,
        side * 0.42,
        0,
        0,
        board,
      );
    }
    k.box("brass", BRASS, 0, 0.555, 0, 1.06, 0.065, 0.09, 0, 0, 0, board);
    k.orb(k.glow, AMBER, 0, 0.37, 0.15, 0.09, 0.09, 0.09, 0, 0, 0, board);
  });
}

// 2. #02 Tokenizer carved movable-type woodblocks on the 3 splayed brass plates
function buildTypeBlocks(k: Kit, root: T.Object3D | undefined) {
  const blocks: readonly [col: number, row: number, angle: number, tint: number, pip: number][] = [
    [19, 8, -0.29, HONEY, JADE],
    [56, 33, 0, CEDAR, AMBER],
    [91, 0, 0.29, 0xf2c588, CYAN],
  ];
  for (const [col, row, angle, tint, pip] of blocks) {
    const foot = attachment("typeBlocks", col, row, 1);
    withLocal(k, foot.x, 0.02, foot.z - 0.18, 0, angle, 0, root, (blk) => {
      k.box("trim", OAK, 0, 0.06, 0, 0.41, 0.12, 0.39, 0, 0, 0, blk);
      k.box("cedar", tint, 0, 0.26, 0, 0.37, 0.31, 0.35, 0, 0, 0, blk);
      // Carved relief glyph strokes on top face + front face + brass clamp cleats
      k.box("wetWood", DARK_OAK, 0, 0.425, -0.05, 0.24, 0.032, 0.045, 0, 0, 0, blk);
      k.box("wetWood", DARK_OAK, 0, 0.425, 0.03, 0.048, 0.032, 0.22, 0, 0, 0, blk);
      k.box("wetWood", DARK_OAK, 0, 0.425, 0.08, 0.2, 0.032, 0.04, 0, 0, 0, blk);
      k.box("wetWood", DARK_OAK, 0, 0.27, 0.18, 0.22, 0.042, 0.024, 0, 0, 0, blk);
      k.box("wetWood", DARK_OAK, 0, 0.19, 0.18, 0.16, 0.042, 0.024, 0, 0, 0, blk);
      for (const s of pair) {
        k.box("brass", BRASS, s * 0.19, 0.13, 0, 0.038, 0.075, 0.38, 0, 0, 0, blk);
      }
      k.box(k.glow, pip, 0.11, 0.422, 0.11, 0.055, 0.028, 0.055, 0, 0, 0, blk);
    });
  }
}

// 3. #03 Embedding triangular glass-crystal prism on brass tripod pedestal
function buildPrism(k: Kit, root: T.Object3D | undefined, geos: CraftGeos) {
  const cz = -0.58;
  // Brass tripod legs rooted onto the 3 authored pads
  for (const [col, row] of [
    [26, 17],
    [68, 0],
    [101, 17],
  ] as const) {
    const foot = attachment("prism", col, row, 1);
    k.rod("brass", BRASS, foot.x, 0.02, foot.z, 0, 0.24, cz, 0.068, root);
  }
  k.cyl("brassPlate", BRASS, 0, 0.24, cz, 0.82, 0.11, 0.82, 0, pi / 6, 0, root);
  k.cyl("brass", GOLD, 0, 0.31, cz, 0.72, 0.05, 0.72, 0, pi / 6, 0, root);
  // Triangular crystal shell + luminous inner spectral core
  k.add(geos.prismCoreGeo, k.glow, 0x8ef7ff, 0, 0.81, cz, 1, 1, 1, 0, pi / 6, 0, root);
  k.add(geos.prismGeo, k.glass, 0xcdfeff, 0, 0.83, cz, 1, 1, 1, 0, pi / 6, 0, root);
  for (let i = 0; i < 3; i++) {
    const a = pi / 6 + (i * 2 * pi) / 3;
    k.rod(
      "brass",
      GOLD,
      Math.sin(a) * 0.44,
      0.34,
      cz + Math.cos(a) * 0.44,
      Math.sin(a) * 0.4,
      1.32,
      cz + Math.cos(a) * 0.4,
      0.036,
      root,
    );
  }
  k.cyl("brass", GOLD, 0, 1.33, cz, 0.74, 0.06, 0.74, 0, pi / 6, 0, root);
  k.orb(k.glow, 0xfff5c0, 0, 1.44, cz, 0.16, 0.16, 0.16, 0, 0, 0, root);
}

// 4. #05 Attention concave parabolic brass astrolabe mirror
function buildMirror(k: Kit, root: T.Object3D | undefined, geos: CraftGeos) {
  const cz = -0.62;
  const fL = attachment("mirror", 9, 28, 1);
  const fR = attachment("mirror", 88, 0, 1);
  for (const f of [fL, fR]) {
    k.box("trim", OAK, f.x, 0.08, f.z - 0.05, 0.19, 0.16, 0.24, 0, 0, 0, root);
    k.rod("brass", BRASS, f.x, 0.15, f.z - 0.05, f.x * 0.85, 0.94, cz, 0.075, root);
    k.cyl("brass", GOLD, f.x * 0.85, 0.94, cz, 0.16, 0.12, 0.16, 0, 0, pi / 2, root);
  }
  withLocal(k, 0, 0.96, cz, -0.18, 0, 0, root, (dish) => {
    k.add(geos.mirrorRimGeo, "brass", GOLD, 0, 0, 0, 1, 1, 1, 0, 0, 0, dish);
    k.cyl("slate", 0x3b4d54, 0, 0, -0.055, 1.08, 0.08, 1.08, pi / 2, 0, 0, dish);
    k.cyl("sluice", 0x9cf0f4, 0, 0, 0.005, 1.02, 0.05, 1.02, pi / 2, 0, 0, dish);
    k.cyl(k.glass, 0xe8ffff, 0, 0, 0.032, 0.94, 0.025, 0.94, pi / 2, 0, 0, dish);
    k.orb(k.glow, 0xfff5c4, 0, 0, 0.06, 0.18, 0.18, 0.08, 0, 0, 0, dish);
  });
}

// 5. #10 MoE octagonal 8-channel wooden water-distribution splitter plate
function buildSplitter(k: Kit, root: T.Object3D | undefined) {
  const cz = -0.89;
  k.cyl("trim", OAK, 0, 0.09, cz, 1.94, 0.16, 1.94, 0, pi / 8, 0, root);
  k.cyl("cedar", CEDAR, 0, 0.18, cz, 1.82, 0.06, 1.82, 0, pi / 8, 0, root);
  k.cyl("sluice", 0x62d2cb, 0, 0.215, cz, 1.62, 0.03, 1.62, 0, pi / 8, 0, root);
  for (let i = 0; i < 8; i++) {
    const a = (i * pi) / 4;
    withLocal(k, 0, 0.25, cz, 0, a, 0, root, (arm) => {
      k.box("trim", OAK, 0, 0, 0.56, 0.13, 0.12, 0.72, 0, 0, 0, arm);
      k.box("brass", BRASS, 0, 0.065, 0.56, 0.075, 0.035, 0.68, 0, 0, 0, arm);
    });
  }
  k.cyl("brass", BRASS, 0, 0.34, cz, 0.56, 0.24, 0.56, 0, 0, 0, root);
  k.cyl("brassPlate", GOLD, 0, 0.48, cz, 0.46, 0.07, 0.46, 0, 0, 0, root);
  k.orb(k.glow, JADE, 0, 0.56, cz, 0.22, 0.16, 0.22, 0, 0, 0, root);
}

// 6. #11 Sampling water-organ: 3D timber/brass rack + 5 live k.motion-animated glass fluid pipes
function buildPipes(k: Kit, staticRoot: T.Object3D | undefined, animRoot: T.Object3D) {
  const fL = attachment("pipes", 6, 42, 1);
  const fR = attachment("pipes", 112, 0, 1);
  const mL = attachment("pipes", 29, 143, 1);
  const mR = attachment("pipes", 29 + 18.65 * (rack.channels - 1), 143 - 7.46 * (rack.channels - 1), 1);
  const topY = Math.max(mL.y, mR.y) + 0.04;

  // Timber & brass side stiles rooted directly onto headwaters.ts's two authored plinths
  for (const f of [fL, fR]) {
    k.box("wetWood", OAK, f.x + 0.06, topY * 0.5, f.z - 0.1, 0.15, topY, 0.17, 0, 0, 0, staticRoot);
    k.box("brass", GOLD, f.x + 0.06, topY + 0.03, f.z - 0.1, 0.19, 0.07, 0.21, 0, 0, 0, staticRoot);
  }
  // Angled top & bottom horizontal oak/brass crossbars spanning between the stiles
  const dx = fR.x - fL.x;
  const dz = fR.z - fL.z;
  const span = Math.hypot(dx, dz) + 0.12;
  const yaw = Math.atan2(-dz, dx);
  const mx = (fL.x + fR.x) * 0.5 + 0.06;
  const mz = (fL.z + fR.z) * 0.5 - 0.1;
  for (const h of [0.18, topY - 0.12]) {
    k.box("trim", CEDAR, mx, h, mz, span, 0.12, 0.18, 0, yaw, 0, staticRoot);
    k.box("brass", BRASS, mx, h + 0.065, mz, span, 0.035, 0.2, 0, yaw, 0, staticRoot);
  }

  // 5 translucent glass sight-tubes aligned 1:1 with headwaters.ts's brass intake mouths
  const columns: { fill: T.Bone; meniscus: T.Bone; baseY: number; maxH: number }[] = [];
  for (let i = 0; i < rack.channels; i++) {
    const mouth = attachment("pipes", 29 + 18.65 * i, 143 - 7.46 * i, 1);
    const px = mouth.x;
    const pz = mouth.z;
    const baseY = 0.24;
    const maxH = Math.max(0.85, mouth.y - baseY - 0.08);
    k.cyl("brass", BRASS, px, baseY, pz, 0.22, 0.1, 0.22, 0, 0, 0, staticRoot);
    k.cyl("brass", GOLD, px, baseY + maxH + 0.05, pz, 0.22, 0.08, 0.22, 0, 0, 0, staticRoot);
    k.cyl(k.glass, 0xd8ffff, px, baseY + maxH * 0.5, pz, 0.18, maxH, 0.18, 0, 0, 0, staticRoot);
    for (let tick = 1; tick <= 3; tick++) {
      k.add(
        k.ring,
        "brass",
        BRASS,
        px,
        baseY + (maxH * tick) / 4,
        pz,
        0.21,
        0.21,
        0.45,
        pi / 2,
        0,
        0,
        staticRoot,
      );
    }
    const fill = k.pivot(px, baseY + 0.02, pz, animRoot);
    k.cyl("sluice", i === 0 ? JADE : CYAN, 0, 0.5, 0, 0.135, 1, 0.135, 0, 0, 0, fill);
    const meniscus = k.pivot(px, baseY + 0.04, pz, animRoot);
    k.cyl(k.glow, 0xc4fff8, 0, 0, 0, 0.145, 0.045, 0.145, 0, 0, 0, meniscus);
    columns.push({ fill, meniscus, baseY: baseY + 0.02, maxH: maxH - 0.04 });
  }
  k.motion.push(({ study }) => {
    const lvls = pipeLevels(study);
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i]!;
      const h = Math.max(0.06, col.maxH * (lvls[i] ?? 0.2));
      col.fill.scale.set(1, h, 1);
      col.meniscus.position.y = col.baseY + h;
    }
  });
}

// 7. #12 Temperature sampler: 3D bronze thermometer column + spoked brass handwheel
function buildThermostat(k: Kit, staticRoot: T.Object3D | undefined, animRoot: T.Object3D, geos: CraftGeos) {
  const cz = -0.22;
  k.cyl("brass", BRASS, 0, 0.08, cz, 0.56, 0.16, 0.56, 0, 0, 0, staticRoot);
  k.cyl("trim", OAK, 0, 0.68, cz - 0.05, 0.26, 1.12, 0.12, 0, 0, 0, staticRoot);
  for (const s of pair) {
    k.box("brass", BRASS, s * 0.13, 0.68, cz - 0.02, 0.055, 1.18, 0.11, 0, 0, 0, staticRoot);
  }
  k.box("brass", GOLD, 0, 1.28, cz - 0.02, 0.34, 0.08, 0.16, 0, 0, 0, staticRoot);
  // Glass thermometer tube + glowing coral mercury bulb & rising level
  k.orb(k.glow, CORAL, 0, 0.24, cz + 0.05, 0.18, 0.18, 0.18, 0, 0, 0, staticRoot);
  k.cyl(k.glass, 0xe8ffff, 0, 0.72, cz + 0.05, 0.11, 0.96, 0.11, 0, 0, 0, staticRoot);
  const mercury = k.pivot(0, 0.24, cz + 0.05, animRoot);
  k.cyl(k.glow, CORAL, 0, 0.5, 0, 0.068, 1, 0.068, 0, 0, 0, mercury);
  for (let i = 0; i < 6; i++) {
    k.box("brass", GOLD, 0.1, 0.34 + i * 0.15, cz + 0.04, 0.07, 0.022, 0.03, 0, 0, 0, staticRoot);
  }
  // Spoked brass temperature adjustment handwheel on front hub
  const wheel = k.pivot(0, 0.62, cz + 0.22, animRoot);
  k.add(geos.wheelRimGeo, "brass", GOLD, 0, 0, 0, 1, 1, 1, 0, 0, 0, wheel);
  for (let i = 0; i < 4; i++) {
    k.box("brass", BRASS, 0, 0, 0, 0.54, 0.038, 0.038, 0, 0, (i * pi) / 4, wheel);
  }
  k.cyl("brass", OAK, 0, 0, -0.08, 0.11, 0.18, 0.11, pi / 2, 0, 0, wheel);
  k.motion.push(({ state }) => {
    const level = 0.42 + 0.34 * (0.5 + 0.5 * Math.sin(state.time * 1.4));
    mercury.scale.set(1, level, 1);
    wheel.rotation.z = Math.sin(state.time * 1.4) * 0.9;
  });
}

// 8. #15 TTFT/ITL chimes: 3D twin-bay belfry frame + 2 independent 3D swinging bronze bells
function buildBells(k: Kit, root: T.Object3D | undefined, mode: string, geos: CraftGeos) {
  const p1 = attachment("bells", hangers.firstBell[0], hangers.firstBell[1], 1);
  const p2 = attachment("bells", hangers.secondBell[0], hangers.secondBell[1], 1);
  if (mode === "firstBell" || mode === "secondBell") {
    const p = mode === "firstBell" ? p1 : p2;
    withLocal(k, p.x, p.y, p.z, 0, 0, 0, root, (bell) => {
      k.cyl("brass", GOLD, 0, -0.04, 0, 0.09, 0.1, 0.09, 0, 0, 0, bell);
      k.add(
        geos.bellBodyGeo,
        "brass",
        mode === "firstBell" ? GOLD : BRASS,
        0,
        -0.25,
        0,
        1,
        1,
        1,
        0,
        0,
        0,
        bell,
      );
      k.add(geos.bellLipGeo, "brassPlate", GOLD, 0, -0.45, 0, 1, 1, 1, 0, 0, 0, bell);
      k.orb("brass", OAK, 0, -0.49, 0, 0.11, 0.11, 0.11, 0, 0, 0, bell);
    });
    return;
  }
  // Belfry oak & brass frame spanning both hanger pins
  const mx = (p1.x + p2.x) * 0.5;
  const mz = (p1.z + p2.z) * 0.5;
  const topY = Math.max(p1.y, p2.y) + 0.16;
  const dx = p2.x - p1.x;
  const dz = p2.z - p1.z;
  const span = Math.hypot(dx, dz) + 0.58;
  const yaw = Math.atan2(-dz, dx);
  const endL = { x: mx - Math.cos(yaw) * (span * 0.48), z: mz + Math.sin(yaw) * (span * 0.48) };
  const endR = { x: mx + Math.cos(yaw) * (span * 0.48), z: mz - Math.sin(yaw) * (span * 0.48) };
  for (const e of [endL, endR, { x: mx, z: mz }]) {
    k.box("wetWood", OAK, e.x, topY * 0.5, e.z, 0.14, topY, 0.16, 0, yaw, 0, root);
    k.box("brass", BRASS, e.x, 0.08, e.z, 0.2, 0.12, 0.22, 0, yaw, 0, root);
  }
  k.box("trim", CEDAR, mx, topY, mz, span + 0.18, 0.16, 0.28, 0, yaw, 0, root);
  k.box("brass", GOLD, mx, topY + 0.1, mz, span + 0.22, 0.06, 0.32, 0, yaw, 0, root);
}

// 9. #28 Cube matrix forge press: 3D twin-column frame + live stamping brass/copper ram
function buildPress(k: Kit, root: T.Object3D | undefined, mode: string) {
  if (mode === "timber" || mode === "rod") return;
  const cz = -0.66;
  if (mode === "ram") {
    k.cyl("brassPlate", GOLD, 0, 1.38, cz, 0.18, 0.62, 0.18, 0, 0, 0, root);
    k.box("copperTile", COPPER, 0, 0.99, cz, 0.72, 0.22, 0.62, 0, 0, 0, root);
    k.box("brass", BRASS, 0, 0.86, cz, 0.66, 0.06, 0.56, 0, 0, 0, root);
    k.box(k.glow, AMBER, 0, 0.825, cz, 0.54, 0.03, 0.44, 0, 0, 0, root);
    return;
  }
  // Heavy slate anvil pedestal + twin oak/bronze columns + overhead crown beam & flywheel
  k.box("slate", SLATE, 0, 0.24, cz, 1.08, 0.48, 0.88, 0, 0, 0, root);
  k.box("brassPlate", BRASS, 0, 0.51, cz, 0.92, 0.08, 0.74, 0, 0, 0, root);
  for (const s of pair) {
    k.box("wetWood", OAK, s * 0.56, 0.92, cz, 0.18, 1.84, 0.24, 0, 0, 0, root);
    k.box("brass", BRASS, s * 0.56, 0.28, cz, 0.22, 0.16, 0.28, 0, 0, 0, root);
    k.box("brass", GOLD, s * 0.56, 1.72, cz, 0.22, 0.12, 0.28, 0, 0, 0, root);
  }
  k.box("trim", DARK_OAK, 0, 1.82, cz, 1.38, 0.24, 0.34, 0, 0, 0, root);
  k.cyl("brass", BRASS, 0, 1.98, cz, 0.42, 0.18, 0.42, 0, 0, 0, root);
  k.cyl("brass", GOLD, 0.7, 1.62, cz, 0.46, 0.1, 0.46, 0, 0, pi / 2, root);
}

// 10. #29 Vector cooling trough: 3D diagonal finned copper radiator + glowing cyan coolant bath
function buildCooler(k: Kit, root: T.Object3D | undefined) {
  withLocal(k, -0.04, 0.02, -0.56, 0, 0.494, 0, root, (unit) => {
    k.box("slate", SLATE, 0, 0.14, 0, 1.82, 0.28, 0.58, 0, 0, 0, unit);
    k.box("sluice", CYAN, 0, 0.29, 0, 1.66, 0.05, 0.44, 0, 0, 0, unit);
    for (const s of pair) {
      k.box("copperTile", COPPER, s * 0.86, 0.42, 0, 0.18, 0.56, 0.54, 0, 0, 0, unit);
      k.cyl("brass", GOLD, s * 0.86, 0.72, 0, 0.18, 0.08, 0.18, 0, 0, 0, unit);
    }
    for (let i = 0; i < 11; i++) {
      const fx = -0.68 + i * 0.136;
      k.box("copperTile", i % 2 ? COPPER : 0xe7a26c, fx, 0.47, 0, 0.048, 0.42, 0.48, 0, 0, 0, unit);
    }
    k.rod("brass", BRASS, -0.86, 0.62, 0, 0.86, 0.62, 0, 0.075, unit);
  });
}

// 11. #27 HBM hoist bucket: 3D iron-hooped cedar stave bucket + brass bail + pulley sheave
function buildBucket(k: Kit, root: T.Object3D | undefined, geos: CraftGeos) {
  const tipX = hoist.tip.x / hoist.scale;
  const tipY = hoist.tip.y / hoist.scale;
  const tipZ = hoist.tip.z / hoist.scale;
  const cz = tipZ;
  k.add(geos.bucketBodyGeo, "wetWood", OAK, 0, 0.26, cz, 1, 1, 1, 0, 0, 0, root);
  for (const h of [0.14, 0.36]) {
    k.cyl("brass", BRASS, 0, h, cz, 0.56, 0.045, 0.56, 0, 0, 0, root);
  }
  k.cyl("sluice", JADE, 0, 0.46, cz, 0.48, 0.04, 0.48, 0, 0, 0, root);
  k.orb(k.glow, CYAN, 0, 0.49, cz, 0.2, 0.07, 0.2, 0, 0, 0, root);
  // Arched brass bail handle & twin vertical lift ropes up to hoist.tip
  for (const s of pair) {
    k.rod("brass", GOLD, s * 0.26, 0.46, cz, s * 0.06, 0.78, cz, 0.032, root);
    k.cyl(
      "trim",
      DARK_OAK,
      tipX + s * 0.055,
      (0.8 + tipY) * 0.5,
      cz,
      0.025,
      Math.max(0.1, tipY - 0.78),
      0.025,
      0,
      0,
      0,
      root,
    );
  }
  k.cyl("brass", GOLD, tipX, 0.82, cz, 0.22, 0.1, 0.22, pi / 2, 0, 0, root);
}

// 12. #37 Dry-dock HBM sight-glass gauge: 3D brass-framed glass column + live utilization fluid
function buildGauge(k: Kit, staticRoot: T.Object3D | undefined, animRoot: T.Object3D) {
  const cz = -0.34;
  k.cyl("harborSlate", HARBOR, 0, 0.12, cz, 0.62, 0.24, 0.62, 0, pi / 8, 0, staticRoot);
  k.cyl("brassPlate", BRASS, 0, 0.26, cz, 0.54, 0.07, 0.54, 0, pi / 8, 0, staticRoot);
  const baseY = 0.3;
  const colH = 1.46;
  k.cyl(k.glass, 0xd8ffff, 0, baseY + colH * 0.5, cz, 0.32, colH, 0.32, 0, 0, 0, staticRoot);
  for (let i = 0; i < 4; i++) {
    const a = (i * pi) / 2 + pi / 4;
    k.cyl(
      "brass",
      BRASS,
      Math.cos(a) * 0.19,
      baseY + colH * 0.5,
      cz + Math.sin(a) * 0.19,
      0.038,
      colH + 0.04,
      0.038,
      0,
      0,
      0,
      staticRoot,
    );
  }
  for (let t = 1; t <= 7; t++) {
    k.add(
      k.ring,
      "brass",
      t === 6 ? GOLD : BRASS,
      0,
      baseY + (colH * t) / 8,
      cz,
      0.36,
      0.36,
      0.45,
      pi / 2,
      0,
      0,
      staticRoot,
    );
  }
  k.cyl("brass", GOLD, 0, baseY + colH + 0.06, cz, 0.4, 0.12, 0.4, 0, 0, 0, staticRoot);
  k.orb("brass", BRASS, 0, baseY + colH + 0.16, cz, 0.22, 0.2, 0.22, 0, 0, 0, staticRoot);

  const fluid = k.pivot(0, baseY + 0.02, cz, animRoot);
  k.cyl("sluice", CYAN, 0, 0.5, 0, 0.24, 1, 0.24, 0, 0, 0, fluid);
  const crest = k.pivot(0, baseY + 0.04, cz, animRoot);
  k.cyl(k.glow, 0xc8fff9, 0, 0, 0, 0.25, 0.045, 0.25, 0, 0, 0, crest);
  k.motion.push(({ study }) => {
    const { utilization } = reservoir(study?.act === 8 ? study : undefined);
    const h = Math.max(0.08, (colH - 0.06) * Math.min(1, Math.max(0.05, utilization)));
    fluid.scale.set(1, h, 1);
    crest.position.y = baseY + 0.02 + h;
  });
}

// 13. #40 Coastal lighthouses (lit & outage): 3D tapered 8-sided stone tower + gallery + lantern + 3D smoke
function buildLighthouse(
  k: Kit,
  staticRoot: T.Object3D | undefined,
  animRoot: T.Object3D,
  outage: boolean,
  scale: number,
  geos: CraftGeos,
) {
  const [, , w, h] = workshops.frames.lighthouse.rect;
  const lensLocal = attachment("lighthouse", w / 2, h * 0.69, 1);
  const cz = -0.441 / scale;
  const galleryY = Math.max(1.38, lensLocal.y - 0.34);
  const lanternH = 0.56;
  const lanternY = galleryY + 0.35;
  const roofY = lanternY + lanternH * 0.5 + 0.19;

  // Tapered octagonal masonry shaft + stone banding + arched oak coastal door
  k.add(
    geos.towerShaftGeo,
    "stone",
    outage ? 0x9e9b90 : STONE,
    0,
    galleryY * 0.5,
    cz,
    1,
    galleryY / 1.48,
    1,
    0,
    pi / 8,
    0,
    staticRoot,
  );
  for (const bandY of [0.12, galleryY * 0.42, galleryY * 0.78]) {
    const r = 0.94 - (bandY / galleryY) * 0.28;
    k.cyl("harborSlate", outage ? 0x566066 : HARBOR, 0, bandY, cz, r, 0.11, r, 0, pi / 8, 0, staticRoot);
  }
  k.box("wetWood", DARK_OAK, 0, 0.26, cz + 0.43, 0.24, 0.46, 0.09, 0, 0, 0, staticRoot);
  k.box("harborSlate", SLATE, 0, 0.5, cz + 0.42, 0.32, 0.07, 0.12, 0, 0, 0, staticRoot);

  // Cantilevered watch gallery deck + 8 timber/brass balusters + top rail
  k.cyl("harborSlate", outage ? 0x454f54 : SLATE, 0, galleryY, cz, 0.96, 0.1, 0.96, 0, pi / 8, 0, staticRoot);
  k.add(
    k.ring,
    "brass",
    outage ? SLATE : BRASS,
    0,
    galleryY + 0.23,
    cz,
    0.96,
    0.96,
    0.5,
    pi / 2,
    0,
    0,
    staticRoot,
  );
  for (let i = 0; i < 8; i++) {
    const a = (i * pi) / 4;
    k.box(
      "trim",
      outage ? DARK_OAK : OAK,
      Math.cos(a) * 0.43,
      galleryY + 0.13,
      cz + Math.sin(a) * 0.43,
      0.044,
      0.21,
      0.044,
      0,
      0,
      0,
      staticRoot,
    );
  }

  // Tall unobstructed octagonal lantern room framed by 6 sleek brass mullions
  for (let i = 0; i < 6; i++) {
    const a = (i * pi) / 3;
    k.box(
      "brass",
      outage ? 0x2d343a : BRASS,
      Math.cos(a) * 0.292,
      lanternY,
      cz + Math.sin(a) * 0.292,
      0.026,
      lanternH + 0.02,
      0.026,
      0,
      0,
      0,
      staticRoot,
    );
  }
  if (!outage) {
    // Warm golden-amber beacon glazing & rotating Fresnel core (>= 0.72 brightness even at sunset)
    const lanternGlowMat = new T.MeshBasicMaterial({
      color: 0xffd878,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: T.DoubleSide,
    });
    k.effects.add(lanternGlowMat);
    k.cyl(lanternGlowMat, 0xffd878, 0, lanternY, cz, 0.56, lanternH, 0.56, 0, 0, 0, staticRoot);
    const core = k.pivot(0, lanternY, cz, animRoot);
    k.orb(k.glow, 0xfff2ba, 0, 0, 0, 0.42, 0.44, 0.42, 0, 0, 0, core);
    k.cyl(k.glow, 0xffd878, 0, 0, 0, 0.48, 0.34, 0.48, 0, 0, 0, core);
    k.box("brass", GOLD, 0, 0, 0, 0.5, 0.055, 0.055, 0, 0, 0, core);
    k.motion.push(({ state }) => {
      core.rotation.y = state.time * 1.8;
    });
  } else {
    // Completely extinguished dark scorched lantern room
    k.cyl("slate", 0x1b2026, 0, lanternY, cz, 0.46, lanternH - 0.06, 0.46, 0, 0, 0, staticRoot);
    k.cyl(k.glass, 0x262e35, 0, lanternY, cz, 0.56, lanternH, 0.56, 0, 0, 0, staticRoot);
    // True 3D billowing outage smoke plumes rising directly from the dark lantern/roof crown toward NE
    const smokeDarkMat = new T.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
    });
    const smokeLightMat = new T.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    });
    k.effects.add(smokeDarkMat);
    k.effects.add(smokeLightMat);
    const smokeBaseY = lanternY + 0.14;
    const puffCount = 7;
    for (let i = 0; i < puffCount; i++) {
      const puff = k.pivot(0, smokeBaseY, cz, animRoot);
      const isDark = i % 2 === 0;
      const mat = isDark ? smokeDarkMat : smokeLightMat;
      const tint = isDark ? 0x4b535e : 0x7b8592;
      k.box(mat, tint, 0, 0, 0, 0.36, 0.28, 0.36, 0, 0.35 * i, 0, puff);
      k.box(smokeLightMat, 0x9aa4b0, 0.14, 0.12, -0.06, 0.24, 0.2, 0.24, 0, 0.22 * i, 0, puff);
      k.box(mat, 0x5c6570, -0.11, 0.08, 0.08, 0.2, 0.18, 0.2, 0, -0.25 * i, 0, puff);
      k.motion.push(({ state, study, reduced }) => {
        const phase = study?.act === 8 ? 2 * study.progress : state.time * 0.34;
        const u = reduced ? (i + 0.3) / puffCount : (phase + i / puffCount) % 1;
        const sway = Math.sin(u * 5.2 + i * 1.4) * 0.08;
        puff.position.set(
          0.16 + u * (1.15 + 0.42 * u) + sway,
          smokeBaseY + u * 1.55,
          cz - u * 0.56 - sway * 0.4,
        );
        const env = Math.sin(pi * Math.min(1, 0.16 + u * 0.84));
        puff.scale.setScalar(Math.max(0.0001, env * (0.82 + 1.12 * u)));
      });
    }
  }
  k.cyl(
    "brass",
    outage ? 0x3a434a : BRASS,
    0,
    lanternY + lanternH * 0.5 + 0.02,
    cz,
    0.66,
    0.055,
    0.66,
    0,
    pi / 8,
    0,
    staticRoot,
  );
  k.add(
    geos.towerRoofGeo,
    "copperTile",
    outage ? 0x313e3e : PATINA,
    0,
    roofY,
    cz,
    1,
    1,
    1,
    0,
    pi / 8,
    0,
    staticRoot,
  );
  k.cyl("brass", outage ? 0x3e474d : GOLD, 0, roofY + 0.22, cz, 0.055, 0.2, 0.055, 0, 0, 0, staticRoot);
  k.orb("brass", outage ? 0x3e474d : GOLD, 0, roofY + 0.32, cz, 0.1, 0.1, 0.1, 0, 0, 0, staticRoot);
}

// 14. 3D vessels: PD freight ferry (`crossing`), prefill raft (`raft`), decode/stream canoe (`canoe`)
function buildCrossing(k: Kit, root: T.Object3D | undefined, scale: number) {
  const cz = vessels.ferry.keel[2] / scale;
  withLocal(k, 0, 0.02, cz, 0, vessels.ferry.keel[3], 0, root, (hull) => {
    k.box("wetWood", OAK, 0, 0.08, 0, 1.72, 0.16, 0.72, 0, 0, 0, hull);
    k.box("cedar", CEDAR, 0, 0.16, 0, 1.56, 0.06, 0.62, 0, 0, 0, hull);
    for (const s of pair) {
      k.box("trim", DARK_OAK, 0, 0.22, s * 0.34, 1.58, 0.12, 0.075, 0, 0, 0, hull);
      k.box("cedar", HONEY, s * 0.88, 0.19, 0, 0.26, 0.12, 0.44, 0, 0, s * 0.28, hull);
      k.cyl("brass", GOLD, s * 0.72, 0.28, 0.28, 0.07, 0.09, 0.07, 0, 0, 0, hull);
    }
    // Jade & amber KV transfer cargo crates glowing aboard the ferry deck
    k.box("brass", BRASS, -0.28, 0.24, 0, 0.44, 0.08, 0.42, 0, 0, 0, hull);
    k.box(k.glow, JADE, -0.28, 0.39, 0, 0.34, 0.24, 0.34, 0, 0, 0, hull);
    k.box("brass", BRASS, 0.28, 0.24, 0, 0.44, 0.08, 0.42, 0, 0, 0, hull);
    k.box(k.glow, AMBER, 0.28, 0.39, 0, 0.34, 0.24, 0.34, 0, 0, 0, hull);
  });
}

function buildRaft(k: Kit, root: T.Object3D | undefined, scale: number) {
  const cz = vessels.prefill.keel[2] / scale;
  withLocal(k, 0, 0.02, cz, 0, vessels.prefill.keel[3], 0, root, (hull) => {
    for (let i = -2; i <= 2; i++) {
      k.box("wetWood", i % 2 ? CEDAR : OAK, 0, 0.07, i * 0.16, 1.62, 0.12, 0.14, 0, 0, 0, hull);
    }
    for (const sx of pair) {
      k.box("trim", DARK_OAK, sx * 0.56, 0.15, 0, 0.12, 0.07, 0.78, 0, 0, 0, hull);
    }
    for (let c = 0; c < 4; c++) {
      const ux = (c - 1.5) * 0.34;
      k.box("brass", BRASS, ux, 0.2, 0, 0.28, 0.06, 0.32, 0, 0, 0, hull);
      k.box(k.glow, JADE, ux, 0.33, 0, 0.22, 0.22, 0.24, 0, 0, 0, hull);
    }
  });
}

function buildCanoe(k: Kit, root: T.Object3D | undefined, scale: number) {
  const cz = vessels.decode.keel[2] / scale;
  withLocal(k, 0, 0.02, cz, 0, vessels.decode.keel[3], 0, root, (hull) => {
    k.box("cedar", HONEY, 0, 0.07, 0, 1.02, 0.12, 0.42, 0, 0, 0, hull);
    for (const s of pair) {
      k.box("wetWood", OAK, 0, 0.14, s * 0.2, 0.94, 0.1, 0.055, 0, 0, 0, hull);
      k.box("cedar", CEDAR, s * 0.54, 0.15, 0, 0.22, 0.1, 0.26, 0, 0, s * 0.32, hull);
    }
    k.box("brass", BRASS, 0, 0.18, 0, 0.34, 0.05, 0.32, 0, 0, 0, hull);
    k.box(k.glow, AMBER, 0, 0.3, 0, 0.24, 0.2, 0.24, 0, 0, 0, hull);
  });
}

export function placeCraft3D(
  k: Kit,
  name: Craft,
  x: number,
  y: number,
  z: number,
  scale = 1,
  parent?: T.Object3D,
  mode: "default" | "icon" | "left" | Part = "default",
): boolean {
  if (!is3dCraft(name)) return false;
  if (name === "press" && (mode === "timber" || mode === "rod")) return true;
  const geos = getCraftGeos(k);
  const runStatic = (fn: (staticRoot: T.Object3D | undefined) => void) => {
    if (parent) {
      fn(makeRoot(k, x, y, z, scale, parent));
    } else {
      k.withFrame(x, y, z, 0, 0, 0, () => fn(undefined), scale);
    }
  };
  const runAnimated = (fn: (staticRoot: T.Object3D | undefined, animRoot: T.Object3D) => void) => {
    const animRoot = makeRoot(k, x, y, z, scale, parent);
    if (parent) {
      fn(animRoot, animRoot);
    } else {
      k.withFrame(x, y, z, 0, 0, 0, () => fn(undefined, animRoot), scale);
    }
  };
  switch (name) {
    case "archive_board":
    case "wiki_lectern":
    case "param_valve":
      runStatic((r) => buildArchiveBoard(k, r));
      return true;
    case "typeBlocks":
      runStatic((r) => buildTypeBlocks(k, r));
      return true;
    case "prism":
      runStatic((r) => buildPrism(k, r, geos));
      return true;
    case "mirror":
      runStatic((r) => buildMirror(k, r, geos));
      return true;
    case "splitter":
      runStatic((r) => buildSplitter(k, r));
      return true;
    case "pipes":
      runAnimated((sr, ar) => buildPipes(k, sr, ar));
      return true;
    case "thermostat":
      runAnimated((sr, ar) => buildThermostat(k, sr, ar, geos));
      return true;
    case "bells":
      runStatic((r) => buildBells(k, r, mode, geos));
      return true;
    case "press":
      runStatic((r) => buildPress(k, r, mode));
      return true;
    case "cooler":
      runStatic((r) => buildCooler(k, r));
      return true;
    case "bucket":
      runStatic((r) => buildBucket(k, r, geos));
      return true;
    case "gauge":
      runAnimated((sr, ar) => buildGauge(k, sr, ar));
      return true;
    case "lighthouse":
      runAnimated((sr, ar) => buildLighthouse(k, sr, ar, false, scale, geos));
      return true;
    case "outage":
      runAnimated((sr, ar) => buildLighthouse(k, sr, ar, true, scale, geos));
      return true;
    case "crossing":
      runStatic((r) => buildCrossing(k, r, scale));
      return true;
    case "raft":
      runStatic((r) => buildRaft(k, r, scale));
      return true;
    case "canoe":
      runStatic((r) => buildCanoe(k, r, scale));
      return true;
    default:
      return false;
  }
}
