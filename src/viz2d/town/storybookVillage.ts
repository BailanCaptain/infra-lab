import * as T from "three";
import { waterLine } from "../../sim/town/park";
import {
  STORYBOOK_BUTTERFLIES,
  STORYBOOK_COVE_LILIES,
  STORYBOOK_LANDMARKS,
  type StorybookLandmark,
} from "../../sim/town/storybookWorld";
import { meadowHeight, seeded } from "../../sim/town/world";
import { tuft } from "./forest";
import { type Kit, pair, pi } from "./scene";
import { lantern } from "./terrain";

const VILLAGE_MATERIALS = new WeakMap<
  Kit,
  {
    windowMat: T.MeshBasicMaterial;
    smokeMat: T.MeshBasicMaterial;
    butterflyMat: T.MeshBasicMaterial;
  }
>();

function getVillageMaterials(kit: Kit) {
  const cached = VILLAGE_MATERIALS.get(kit);
  if (cached) return cached;
  const windowMat = new T.MeshBasicMaterial({ color: 0xffffff });
  windowMat.customProgramCacheKey = () => "hd2d-cottage-window";
  windowMat.onBeforeCompile = (s) => {
    s.uniforms.dusk = kit.env.dusk;
    s.uniforms.t = kit.env.t;
    s.fragmentShader = `uniform float dusk,t;\n${s.fragmentShader.replace(
      "#include <opaque_fragment>",
      `
      float flicker=.94+.06*sin(t*3.1+gl_FragCoord.x*.05);
      // Warm cozy golden-hour glowing cottage windows (~0.62 by sunset, 1.0+ at Basalt night).
      vec3 dayPane=diffuseColor.rgb*vec3(.78,.64,.38)*flicker;
      vec3 nightPane=diffuseColor.rgb*vec3(1.22,.94,.50)*flicker;
      outgoingLight=mix(dayPane,nightPane,smoothstep(.05,.85,dusk));
      #include <opaque_fragment>`,
    )}`;
  };
  kit.effects.add(windowMat);

  const smokeMat = new T.MeshBasicMaterial({
    color: 0xfff4e2,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  kit.effects.add(smokeMat);

  const butterflyMat = new T.MeshBasicMaterial({
    side: T.DoubleSide,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  kit.effects.add(butterflyMat);

  const entry = { windowMat, smokeMat, butterflyMat };
  VILLAGE_MATERIALS.set(kit, entry);
  return entry;
}

interface CottageShellOptions {
  x: number;
  y: number;
  z: number;
  w: number;
  d: number;
  wallKind: "cedar" | "slate";
  wallColor: number;
  roofKind: "copperTile" | "harborSlate";
  roofColorA: number;
  roofColorB: number;
  shutterColor: number;
  doorWidth?: number;
  chimneySide?: -1 | 1;
  hasDormer?: boolean;
  windowMat: T.Material;
  flowerBoxes?: boolean;
}

/**
 * Full human-scale 3D HD-2D cottage shell:
 * - Sunken -0.60m dressed slate foundation (never floats on sloped hills)
 * - Recessed 2.05m tall timber door (clearly taller than the ~1.42m hero!)
 * - Stepped overhanging 3D pitched shingle roof (+0.42m eaves casting real PCF shadows)
 * - Shuttered recessed multi-pane windows with 3D flower boxes & night candlelight
 */
function buildCottageShell3D(kit: Kit, opts: CottageShellOptions): readonly [number, number, number] | null {
  const { x, y, z, w, d, windowMat } = opts;
  const plinthTop = y + 0.34;
  const wallH = 2.72;
  const eaveY = plinthTop + wallH;
  const roofRise = 1.2;
  const ridgeY = eaveY + roofRise;
  kit.shadowTop = Math.max(kit.shadowTop, ridgeY + 0.95);

  // Sunken dressed stone plinth (-0.60m skirt) + stone doorstep slab
  kit.box("slate", 0xb8b09c, x, y - 0.13, z, w, 0.94, d);
  kit.box("flagstone", 0xd6cdb8, x, plinthTop - 0.04, z, w + 0.14, 0.1, d + 0.14);
  kit.box("slate", 0xc8bfa9, x, y + 0.1, z + d * 0.5 + 0.28, 1.54, 0.36, 0.52);

  // Main timber-framed wall core + corner posts & horizontal timber rails
  const bodyW = w - 0.18;
  const bodyD = d - 0.18;
  kit.box(opts.wallKind, opts.wallColor, x, plinthTop + wallH * 0.5, z, bodyW, wallH, bodyD);
  for (const sx of pair) {
    for (const sz of pair) {
      kit.box(
        "trim",
        0x644027,
        x + sx * (bodyW * 0.5 - 0.04),
        plinthTop + wallH * 0.5,
        z + sz * (bodyD * 0.5 - 0.04),
        0.22,
        wallH + 0.06,
        0.22,
      );
    }
  }
  for (const h of [0.1, wallH - 0.08]) {
    for (const sz of pair) {
      kit.box("trim", 0x6c462b, x, plinthTop + h, z + sz * (bodyD * 0.5 + 0.02), bodyW + 0.1, 0.14, 0.12);
    }
  }

  // Recessed true human-scale wooden front door (2.15m tall x 1.14m wide > 1.42m hero)
  const doorW = opts.doorWidth ?? 1.14;
  const doorH = 2.15;
  const frontZ = z + bodyD * 0.5;
  kit.box("trim", 0x7a5032, x, plinthTop + doorH * 0.5, frontZ + 0.04, doorW + 0.24, doorH + 0.12, 0.1);
  kit.box("cedar", 0xc8905a, x, plinthTop + doorH * 0.5, frontZ + 0.09, doorW, doorH, 0.08);
  kit.box("trim", 0x845836, x, plinthTop + doorH * 0.5, frontZ + 0.14, doorW * 0.92, 0.1, 0.04);
  kit.orb("brass", 0xffe072, x + doorW * 0.34, plinthTop + 1.02, frontZ + 0.17, 0.13, 0.13, 0.13);

  // Two shuttered front multi-pane windows: glowing amber glass sits PROUD of frame backing
  // (frontZ + 0.12) with crisp thin cross mullions at frontZ + 0.155 so warm candlelight always shines!
  const winOffset = w * 0.32;
  const winY = plinthTop + 1.16;
  for (const sx of pair) {
    const wx = x + sx * winOffset;
    kit.box("cedar", 0xdfb98b, wx, winY, frontZ + 0.04, 0.98, 0.94, 0.1);
    kit.box(windowMat, 0xffda8a, wx, winY, frontZ + 0.12, 0.78, 0.74, 0.05);
    // Crisp thin cross mullions in front of glowing glass
    kit.box("trim", 0x6f482b, wx, winY, frontZ + 0.155, 0.8, 0.06, 0.03);
    kit.box("trim", 0x6f482b, wx, winY, frontZ + 0.155, 0.06, 0.76, 0.03);
    // Outer painted wooden shutters
    for (const side of pair) {
      kit.box("cedar", opts.shutterColor, wx + side * 0.58, winY, frontZ + 0.08, 0.22, 0.88, 0.08);
    }
    // Sill & 3D window flower box with colorful 3D blossoms + lush ferns
    kit.box("cedar", 0x9c6d44, wx, winY - 0.5, frontZ + 0.18, 1.0, 0.22, 0.26);
    if (opts.flowerBoxes !== false) {
      const blooms = [0xff92a8, 0xffe16e, 0xc7a8ff] as const;
      for (let bi = 0; bi < 3; bi++) {
        const fx = -0.26 + bi * 0.26;
        kit.add(
          kit.plane,
          bi === 1 ? "flower" : "fern",
          0xfff8e2,
          wx + fx,
          winY - 0.3,
          frontZ + 0.24,
          0.34,
          0.25,
          1,
          -0.78,
          fx * 0.8,
        );
        kit.orb("cedar", blooms[bi]!, wx + fx, winY - 0.32, frontZ + 0.26, 0.14, 0.12, 0.14);
      }
    }
  }
  const winLight = new T.PointLight(0xffc970, 0, 6.2, 1.32);
  winLight.position.set(x, winY + 0.2, frontZ + 0.9);
  kit.lamps.push(winLight);

  // Stepped triangular gable end walls + clean staggered overlapping 3D shingle roof
  // Use uniform cedar shingle grain (tinted terracotta or blue-slate) to avoid chaotic
  // random brick-seam L-blocks on the lower slope, with crisp horizontal course steps!
  const sideOverhang = 0.36;
  const backSpan = d * 0.5 + 0.36;
  const frontSpan = d * 0.5 + 0.18;
  const roofW = w + sideOverhang * 2;
  const roofMat = opts.roofKind === "harborSlate" ? "harborSlate" : "cedar";
  const courses = 7;
  for (let i = 0; i < courses; i++) {
    const t = (i + 0.5) / courses;
    const tTop = Math.min(1, (i + 1.18) / courses);
    const gD = Math.min(bodyD * (1 - tTop * 0.92), 2 * Math.max(0.08, (frontSpan - 0.18) * (1 - tTop)));
    const gy = eaveY + t * roofRise;
    if (gD > 0.1) {
      kit.box("cedar", 0xf2dfc0, x, gy, z, bodyW - 0.16, roofRise / courses + 0.03, gD);
    }

    const tint = i % 2 === 0 ? opts.roofColorA : opts.roofColorB;
    const frontTilt = Math.atan2(roofRise, frontSpan);
    const frontSlabD = (Math.hypot(frontSpan, roofRise) / courses) * 1.14;
    kit.box(roofMat, tint, x, gy, z + frontSpan * (1 - t), roofW, 0.13, frontSlabD, frontTilt);

    const backTilt = Math.atan2(roofRise, backSpan);
    const backSlabD = (Math.hypot(backSpan, roofRise) / courses) * 1.14;
    kit.box(roofMat, tint, x, gy, z - backSpan * (1 - t), roofW, 0.13, backSlabD, -backTilt);
  }
  // Crisp warm cedar eaves fascia & gable bargeboards framing both roof slopes cleanly
  kit.box("trim", 0x764c2e, x, eaveY - 0.04, z + frontSpan - 0.04, roofW + 0.06, 0.12, 0.12);
  kit.box("trim", 0x764c2e, x, eaveY - 0.04, z - backSpan + 0.04, roofW + 0.06, 0.12, 0.12);
  // Ridge cap beam + subtle brass ridge trim
  kit.box("trim", 0x6c4428, x, ridgeY + 0.05, z, roofW + 0.12, 0.2, 0.26);
  kit.box("brass", 0xd6a558, x, ridgeY + 0.16, z, roofW * 0.96, 0.06, 0.14);

  // Optional true 3D mini pitched dormer window on front roof slope (for attic cottages)
  if (opts.hasDormer) {
    const dmY = eaveY + roofRise * 0.44;
    const dmZ = z + frontSpan * 0.56;
    kit.box("cedar", 0xfff2d9, x, dmY + 0.12, dmZ - 0.18, 1.06, 0.78, 0.72);
    kit.box("cedar", 0xe8c79b, x, dmY + 0.12, dmZ + 0.18, 0.78, 0.62, 0.08);
    kit.box(windowMat, 0xffda8a, x, dmY + 0.12, dmZ + 0.23, 0.58, 0.44, 0.05);
    kit.box("trim", 0x6f482b, x, dmY + 0.12, dmZ + 0.26, 0.6, 0.05, 0.03);
    kit.box("trim", 0x6f482b, x, dmY + 0.12, dmZ + 0.26, 0.05, 0.46, 0.03);
    kit.box("cedar", 0x9c6d44, x, dmY - 0.2, dmZ + 0.24, 0.86, 0.09, 0.14);
    // Mini overhanging dormer pitched roof (2 angled halves + tiny ridge beam)
    for (const sx of pair) {
      kit.box(
        roofMat,
        opts.roofColorA,
        x + sx * 0.34,
        dmY + 0.64,
        dmZ - 0.06,
        0.72,
        0.1,
        0.98,
        0,
        0,
        -sx * 0.48,
      );
    }
    kit.box("trim", 0x6f482b, x, dmY + 0.82, dmZ - 0.06, 0.16, 0.12, 1.04);
  }

  if (!opts.chimneySide) return null;
  const cx = x + opts.chimneySide * (w * 0.34);
  const cz = z - d * 0.22;
  const chTopY = ridgeY + 0.62;
  kit.box("slate", 0xa9a18e, cx, eaveY + roofRise * 0.72, cz, 0.68, 1.95, 0.68);
  kit.box("flagstone", 0xd0c7b2, cx, chTopY, cz, 0.84, 0.16, 0.84);
  kit.box("trim", 0x2c221b, cx, chTopY + 0.08, cz, 0.48, 0.06, 0.48);
  return [cx, chTopY + 0.18, cz] as const;
}

function buildCafeCottage3D(
  kit: Kit,
  lm: StorybookLandmark,
  windowMat: T.Material,
): readonly [number, number, number] | null {
  const y = meadowHeight(lm.x, lm.z);
  const w = lm.footprintW;
  const d = lm.footprintD;
  const chimney = buildCottageShell3D(kit, {
    x: lm.x,
    y,
    z: lm.z,
    w,
    d,
    wallKind: "cedar",
    wallColor: 0xfff3dc,
    roofKind: "copperTile",
    roofColorA: 0xdf724a,
    roofColorB: 0xc85d38,
    shutterColor: 0x82a474,
    chimneySide: 1,
    hasDormer: true,
    windowMat,
  });

  // 8 alternating coral-terracotta & cream angled 3D awning boards at plinthTop + 2.22
  // (just above the 2.15m door lintel, 0.50m clear below the roof eave so zero roof intersection!)
  const frontZ = lm.z + (d - 0.18) * 0.5;
  const awningY = y + 0.34 + 2.22;
  const slats = 8;
  const totalSpan = w - 0.34;
  const slatW = totalSpan / slats;
  for (let i = 0; i < slats; i++) {
    const sx = lm.x - totalSpan * 0.5 + (i + 0.5) * slatW;
    const isRed = i % 2 === 0;
    kit.box(
      isRed ? "copperTile" : "cedar",
      isRed ? 0xe86a3a : 0xfff4df,
      sx,
      awningY,
      frontZ + 0.26,
      slatW - 0.015,
      0.08,
      0.52,
      0.34,
    );
    // Crisp scalloped front valance edge
    kit.box(
      isRed ? "copperTile" : "cedar",
      isRed ? 0xd45a2c : 0xf8e9cc,
      sx,
      awningY - 0.13,
      frontZ + 0.5,
      slatW - 0.015,
      0.14,
      0.06,
    );
  }
  // Brass diagonal awning support brackets + porch lantern
  for (const side of pair) {
    const bx = lm.x + side * (totalSpan * 0.45);
    kit.rod("brass", 0x9c7042, bx, awningY - 0.42, frontZ + 0.02, bx, awningY - 0.08, frontZ + 0.44, 0.055);
  }
  lantern(kit, lm.x - w * 0.5 - 0.28, y, frontZ + 0.2, true);
  return chimney;
}

function buildSawmillCabin3D(
  kit: Kit,
  lm: StorybookLandmark,
  windowMat: T.Material,
): readonly [number, number, number] | null {
  const y = meadowHeight(lm.x, lm.z);
  const w = lm.footprintW;
  const d = lm.footprintD;
  const chimney = buildCottageShell3D(kit, {
    x: lm.x,
    y,
    z: lm.z,
    w,
    d,
    wallKind: "cedar",
    wallColor: 0xedd2ab,
    roofKind: "copperTile",
    roofColorA: 0xc26e48,
    roofColorB: 0xa85936,
    shutterColor: 0x7e583a,
    chimneySide: -1,
    windowMat,
  });

  // Protruding notched log-cabin corner ends along both gable walls
  for (const sx of pair) {
    for (const sz of pair) {
      for (let row = 0; row < 5; row++) {
        kit.cyl(
          "bark",
          row % 2 === 0 ? 0xc8a47c : 0xb38d65,
          lm.x + sx * (w * 0.5 + 0.06),
          y + 0.58 + row * 0.38,
          lm.z + sz * (d * 0.5 - 0.24),
          0.24,
          0.42,
          0.24,
          0,
          0,
          pi * 0.5,
        );
      }
    }
  }
  // Stacked timber log pile beside east wall
  const logX = lm.x + w * 0.5 + 0.48;
  for (let i = 0; i < 3; i++) {
    kit.cyl("bark", 0xba926a, logX, y + 0.16, lm.z - 0.55 + i * 0.34, 0.28, 1.45, 0.28, pi * 0.5);
  }
  for (let i = 0; i < 2; i++) {
    kit.cyl("bark", 0xcfa980, logX, y + 0.4, lm.z - 0.38 + i * 0.34, 0.28, 1.45, 0.28, pi * 0.5);
  }
  return chimney;
}

function buildFoundrySmithy3D(
  kit: Kit,
  lm: StorybookLandmark,
  windowMat: T.Material,
): readonly [number, number, number] | null {
  const y = meadowHeight(lm.x, lm.z);
  const w = lm.footprintW;
  const d = lm.footprintD;
  const chimney = buildCottageShell3D(kit, {
    x: lm.x,
    y,
    z: lm.z,
    w,
    d,
    wallKind: "slate",
    wallColor: 0xebe2cf,
    roofKind: "copperTile",
    roofColorA: 0xd45a3e,
    roofColorB: 0xb8462d,
    shutterColor: 0x745036,
    chimneySide: 1,
    hasDormer: true,
    windowMat,
    flowerBoxes: false,
  });

  // Hanging brass forge signboard + warm glowing smithy brazier by door
  const frontZ = lm.z + d * 0.5;
  kit.box("brass", 0x704e32, lm.x + 1.15, y + 2.15, frontZ + 0.34, 0.08, 0.08, 0.62);
  kit.box("brassPlate", 0xe2ad57, lm.x + 1.15, y + 1.88, frontZ + 0.48, 0.62, 0.42, 0.07);
  // Outdoor stone hearth brazier with glowing orange embers
  const bx = lm.x - w * 0.34;
  const bz = frontZ + 0.58;
  kit.cyl("slate", 0x999180, bx, y + 0.26, bz, 0.72, 0.52, 0.72);
  kit.orb(kit.glow, 0xff7b36, bx, y + 0.56, bz, 0.48, 0.24, 0.48);
  const emberLight = new T.PointLight(0xff7d38, 0, 5.4, 1.35);
  emberLight.position.set(bx, y + 0.85, bz);
  kit.lamps.push(emberLight);
  return chimney;
}

function buildHarborBoathouse3D(
  kit: Kit,
  lm: StorybookLandmark,
  windowMat: T.Material,
): readonly [number, number, number] | null {
  const y = meadowHeight(lm.x, lm.z);
  const w = lm.footprintW;
  const d = lm.footprintD;
  const chimney = buildCottageShell3D(kit, {
    x: lm.x,
    y,
    z: lm.z,
    w,
    d,
    wallKind: "cedar",
    wallColor: 0xc8aa88,
    roofKind: "harborSlate",
    roofColorA: 0x627790,
    roofColorB: 0x4f6278,
    shutterColor: 0x49657c,
    doorWidth: 1.56,
    windowMat,
    flowerBoxes: false,
  });

  // Brass maritime porthole + hanging life-ring + pier lantern
  const frontZ = lm.z + (d - 0.18) * 0.5;
  kit.add(kit.ring, "brass", 0xd8a855, lm.x, y + 3.42, frontZ + 0.05, 0.42, 0.42, 0.14);
  kit.cyl(windowMat, 0xffe4a8, lm.x, y + 3.42, frontZ + 0.03, 0.34, 0.08, 0.34, pi * 0.5);
  kit.add(kit.ring, "copperTile", 0xd96144, lm.x - w * 0.34, y + 1.25, frontZ + 0.12, 0.44, 0.44, 0.16);
  lantern(kit, lm.x + w * 0.5 + 0.24, y, frontZ + 0.18);
  return chimney;
}

function buildObservatoryDome3D(kit: Kit, lm: StorybookLandmark): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  const radius = 1.95;
  const plinthTop = y + 0.42;
  const eaveY = plinthTop + 2.25;
  kit.shadowTop = Math.max(kit.shadowTop, eaveY + 2.2);

  // Sunken octagonal slate terrace (-0.60m skirt)
  kit.cyl("slate", 0xbab29e, x, y - 0.1, z, radius * 2.18, 1.02, radius * 2.18);
  kit.cyl("flagstone", 0xdad2be, x, plinthTop - 0.04, z, radius * 2.04, 0.1, radius * 2.04);

  // 6 fluted timber-and-brass columns around perimeter
  for (let i = 0; i < 6; i++) {
    const ang = (i * pi) / 3 + pi / 6;
    const cx = x + Math.cos(ang) * (radius - 0.24);
    const cz = z + Math.sin(ang) * (radius - 0.24);
    kit.cyl("slate", 0xa69f8d, cx, plinthTop + 0.12, cz, 0.34, 0.24, 0.34);
    kit.cyl("cedar", 0xe9cfab, cx, plinthTop + 1.16, cz, 0.22, 2.1, 0.22);
    kit.cyl("brass", 0xdfb15a, cx, eaveY - 0.06, cz, 0.32, 0.12, 0.32);
  }
  // Circular entablature ring + ribbed golden brass observatory dome
  kit.cyl("brass", 0xc89544, x, eaveY + 0.08, z, radius * 2.1, 0.22, radius * 2.1);
  kit.orb("brass", 0xdeb058, x, eaveY + 0.22, z, radius * 1.92, 2.25, radius * 1.92);
  kit.orb("brassPlate", 0xf2cb75, x, eaveY + 0.42, z, radius * 1.68, 2.05, radius * 1.68);
  // Top astronomical spire finial
  kit.cyl("brass", 0xf4cf7c, x, eaveY + 1.55, z, 0.12, 0.72, 0.12);
  kit.add(kit.ring, "brass", 0xffe096, x, eaveY + 1.82, z, 0.48, 0.48, 0.14);

  // Central crystal astrolabe pedestal inside pavilion
  kit.cyl("slate", 0xa8a190, x, plinthTop + 0.45, z, 0.78, 0.9, 0.78);
  kit.orb(kit.glow, 0x7ef3e6, x, plinthTop + 1.24, z, 0.42, 0.56, 0.42);
  const ringBone = kit.pivot(x, plinthTop + 1.24, z);
  kit.add(kit.ring, "brass", 0xf4cf78, 0, 0, 0, 0.92, 0.92, 0.16, 0.42, 0, 0, ringBone);
  kit.motion.push(({ state }) => {
    ringBone.rotation.y = state.time * 0.55;
    ringBone.rotation.z = Math.sin(state.time * 0.7) * 0.25;
  });
  const crystalLight = new T.PointLight(0x88f5eb, 0, 6.2, 1.3);
  crystalLight.position.set(x, plinthTop + 1.45, z);
  kit.lamps.push(crystalLight);
}

function buildIslandPavilion3D(kit: Kit, lm: StorybookLandmark): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  const W = 3.8;
  const D = 3.4;
  const deckY = y + 0.42;
  const eaveY = deckY + 2.15;
  kit.shadowTop = Math.max(kit.shadowTop, eaveY + 1.55);

  // Sunken pilings + raised warm cedar waterfront deck
  for (const sx of pair) {
    for (const sz of pair) {
      kit.cyl("wetWood", 0x765338, x + sx * (W * 0.44), y - 0.1, z + sz * (D * 0.44), 0.24, 1.04, 0.24);
    }
  }
  kit.box("trim", 0x7e5738, x, deckY - 0.08, z, W, 0.16, D);
  kit.box("cedar", 0xeed4ae, x, deckY + 0.02, z, W - 0.12, 0.09, D - 0.12);
  kit.box("cedar", 0xe3c396, x, y + 0.2, z + D * 0.5 + 0.22, 1.48, 0.24, 0.44);

  // 4 sturdy corner posts, knee braces, perimeter railings & built-in wooden bench
  const pxOff = W * 0.5 - 0.24;
  const pzOff = D * 0.5 - 0.24;
  for (const sx of pair) {
    for (const sz of pair) {
      const px = x + sx * pxOff;
      const pz = z + sz * pzOff;
      kit.box("trim", 0x724b2f, px, deckY + 1.08, pz, 0.22, 2.16, 0.22);
      kit.rod("trim", 0x825737, px, eaveY - 0.52, pz, px - sx * 0.44, eaveY - 0.06, pz, 0.08);
      kit.rod("trim", 0x825737, px, eaveY - 0.52, pz, px, eaveY - 0.06, pz - sz * 0.42, 0.08);
    }
    kit.box("cedar", 0xe4c295, x + sx * pxOff, deckY + 0.64, z, 0.1, 0.09, D - 0.62);
    kit.box("cedar", 0xd4ae7e, x + sx * pxOff, deckY + 0.34, z, 0.07, 0.46, D - 0.7);
  }
  // Built-in wooden bench along back rail
  kit.box("cedar", 0xebc99c, x, deckY + 0.46, z - pzOff + 0.28, W - 0.9, 0.1, 0.46);
  kit.box("trim", 0x744c30, x, deckY + 0.76, z - pzOff + 0.08, W - 0.85, 0.42, 0.09);

  // 5-tier overhanging golden thatched hip roof (+0.45m eaves!)
  const roofW = W + 0.92;
  const roofD = D + 0.92;
  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    const tw = roofW * (1 - t * 0.72);
    const td = roofD * (1 - t * 0.72);
    kit.box("cedar", i % 2 === 0 ? 0xdcb46c : 0xc69d54, x, eaveY + 0.12 + i * 0.24, z, tw, 0.26, td);
  }
  kit.box("trim", 0x865d38, x, eaveY + 1.32, z, 1.32, 0.16, 0.24);
  lantern(kit, x + W * 0.5 + 0.24, y, z + D * 0.5 - 0.1);
}

function buildAlpinePine3D(kit: Kit, lm: StorybookLandmark, clump: T.BufferGeometry): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  const h = 4.2 * Math.max(0.88, Math.min(1.15, lm.scale));
  kit.shadowTop = Math.max(kit.shadowTop, y + h + 0.4);

  // Tapered 3D bark trunk + root flare
  kit.cyl("bark", 0x9b7a5a, x, y + h * 0.32, z, 0.42, h * 0.7, 0.42);
  for (let r = 0; r < 4; r++) {
    const a = (r * pi) / 2 + 0.4;
    kit.rod("bark", 0x846548, x, y + 0.34, z, x + Math.cos(a) * 0.46, y - 0.12, z + Math.sin(a) * 0.46, 0.18);
  }

  // 4 tiered conical layers of deep alpine pine 3D curved foliage tufts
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

  // 7 segmented 3D bamboo stalks behind and flanking the stone lantern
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

  // Carved 3D dressed slate Toro garden lantern with glowing amber firebox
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
  kit.orb("slate", 0xc9c1ad, x, y + 1.68, z + 0.14, 0.28, 0.24, 0.28);
  const glowLight = new T.PointLight(0xffcf77, 0, 4.8, 1.35);
  glowLight.position.set(x, y + 1.32, z + 0.14);
  kit.lamps.push(glowLight);
}

function buildCarpenterBench3D(kit: Kit, lm: StorybookLandmark): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  // Heavy braced timber workbench + fresh planks + stacked bark logs
  for (const sx of pair) {
    for (const sz of pair) {
      kit.box("trim", 0x6f492d, x + sx * 0.92, y + 0.38, z + sz * 0.38, 0.14, 0.86, 0.14);
    }
  }
  kit.box("cedar", 0xe8c89c, x, y + 0.84, z, 2.18, 0.14, 0.96);
  kit.box("cedar", 0xf4dec0, x - 0.18, y + 0.96, z - 0.08, 1.62, 0.08, 0.32, 0, 0.08);
  kit.box("brass", 0x9c7246, x + 0.86, y + 0.72, z + 0.52, 0.28, 0.12, 0.14);
  // Stacked logs beside bench
  for (let i = 0; i < 3; i++) {
    kit.cyl("bark", 0xbc946c, x - 0.5 + i * 0.32, y + 0.16, z - 0.82, 0.26, 1.35, 0.26, 0, 0, pi * 0.5);
  }
  kit.cyl("bark", 0xcfa980, x - 0.34, y + 0.38, z - 0.82, 0.26, 1.35, 0.26, 0, 0, pi * 0.5);
}

function buildAstrolabeFountain3D(kit: Kit, lm: StorybookLandmark): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  kit.shadowTop = Math.max(kit.shadowTop, y + 2.8);

  // Sunken circular dressed stone fountain basin + shimmering turquoise water pool
  kit.cyl("slate", 0xb8b09c, x, y - 0.05, z, 2.55, 0.72, 2.55);
  kit.cyl("flagstone", 0xd9d1bd, x, y + 0.32, z, 2.66, 0.1, 2.66);
  kit.cyl("sluice", 0x58c9be, x, y + 0.38, z, 2.18, 0.08, 2.18);
  kit.add(kit.ring, "flagstone", 0xe0d8c4, x, y + 0.42, z, 2.38, 2.38, 0.24, pi * 0.5);
  // Central stone column + glowing crystal core
  kit.cyl("slate", 0xc6beaa, x, y + 0.76, z, 0.62, 0.88, 0.62);
  kit.orb(kit.glow, 0x7ef5ea, x, y + 1.56, z, 0.36, 0.52, 0.36);

  // Two nested rotating 3D golden brass astrolabe rings
  const outerRing = kit.pivot(x, y + 1.56, z);
  const innerRing = kit.pivot(x, y + 1.56, z);
  kit.add(kit.ring, "brass", 0xebc068, 0, 0, 0, 1.18, 1.18, 0.18, 0.36, 0, 0, outerRing);
  kit.add(kit.ring, "brassPlate", 0xffe094, 0, 0, 0, 0.82, 0.82, 0.14, 1.1, 0, 0, innerRing);
  kit.motion.push(({ state }) => {
    outerRing.rotation.y = state.time * 0.48;
    innerRing.rotation.y = -state.time * 0.72;
    innerRing.rotation.x = Math.sin(state.time * 0.6) * 0.25;
  });

  const fLight = new T.PointLight(0x82f4e8, 0, 5.2, 1.32);
  fLight.position.set(x, y + 1.65, z);
  kit.lamps.push(fLight);
}

function buildTeaBookCart3D(kit: Kit, lm: StorybookLandmark): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  // Wooden hand-cart frame + 2 spoked wheels + counter with 3D books & porcelain teapot
  kit.box("trim", 0x734b2e, x, y + 0.62, z, 1.56, 0.56, 0.96);
  kit.box("cedar", 0xf0d6b0, x, y + 0.94, z, 1.66, 0.09, 1.04);
  for (const sx of pair) {
    kit.add(kit.ring, "trim", 0x623f26, x + sx * 0.56, y + 0.34, z + 0.52, 0.62, 0.62, 0.16);
    kit.cyl("brass", 0xc8954c, x + sx * 0.56, y + 0.34, z + 0.52, 0.12, 0.14, 0.12, pi * 0.5);
    kit.box("trim", 0x6f482c, x + sx * 0.72, y + 1.48, z - 0.42, 0.09, 1.18, 0.09);
    kit.box("trim", 0x6f482c, x + sx * 0.72, y + 1.48, z + 0.42, 0.09, 1.18, 0.09);
  }
  // Tiny 3D books & ceramic teapot on counter
  for (const [dx, col] of [
    [-0.48, 0xc8583e],
    [-0.28, 0x4b8f8c],
    [-0.1, 0xe4b24e],
  ] as const) {
    kit.box("cedar", col, x + dx, y + 1.06, z - 0.1, 0.14, 0.18, 0.24);
  }
  kit.orb("slate", 0xf7efe0, x + 0.34, y + 1.08, z + 0.05, 0.24, 0.2, 0.24);
  kit.cyl("brass", 0xdeb15e, x + 0.58, y + 1.04, z + 0.1, 0.11, 0.1, 0.11);

  // 6-slat terracotta/cream striped 3D canopy awning
  for (let i = 0; i < 6; i++) {
    const sx = x - 0.78 + (i + 0.5) * 0.312;
    const isRed = i % 2 === 0;
    kit.box(
      isRed ? "copperTile" : "cedar",
      isRed ? 0xd9613f : 0xfff0d4,
      sx,
      y + 2.08,
      z,
      0.3,
      0.08,
      1.28,
      0.16,
    );
  }
}

function buildSmithyAnvil3D(kit: Kit, lm: StorybookLandmark): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  // Sunken stone hearth pad
  kit.box("slate", 0xb2aa96, x, y - 0.04, z, 2.35, 0.42, 1.65);
  const topY = y + 0.18;
  // Oak chopping stump + sculpted dark iron/brass anvil on left
  kit.cyl("bark", 0x8f6b4a, x - 0.52, topY + 0.32, z, 0.62, 0.64, 0.62);
  kit.box("harborSlate", 0x48505c, x - 0.52, topY + 0.72, z, 0.54, 0.18, 0.32);
  kit.box("harborSlate", 0x5c6674, x - 0.52, topY + 0.9, z, 0.88, 0.22, 0.36);
  // Glowing red-orange coal forge hearth & iron-banded chest on right
  kit.box("slate", 0x928a7a, x + 0.56, topY + 0.3, z - 0.18, 0.86, 0.6, 0.76);
  kit.orb(kit.glow, 0xff7530, x + 0.56, topY + 0.62, z - 0.18, 0.56, 0.24, 0.48);
  kit.box("trim", 0x734a2d, x + 0.54, topY + 0.26, z + 0.48, 0.78, 0.48, 0.48);
  kit.box("brass", 0xd8a64f, x + 0.54, topY + 0.36, z + 0.73, 0.14, 0.16, 0.06);
  const forgeLight = new T.PointLight(0xff7d34, 0, 4.6, 1.38);
  forgeLight.position.set(x + 0.56, topY + 0.92, z - 0.18);
  kit.lamps.push(forgeLight);
}

function buildFlowerPergola3D(kit: Kit, lm: StorybookLandmark): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  const W = 2.65;
  const D = 1.65;
  kit.shadowTop = Math.max(kit.shadowTop, y + 2.9);

  // 4 rustic bark posts + overhead lattice crossbeams
  for (const sx of pair) {
    for (const sz of pair) {
      kit.cyl("bark", 0x9b7654, x + sx * (W * 0.46), y + 1.08, z + sz * (D * 0.44), 0.18, 2.32, 0.18);
    }
    kit.box("trim", 0x7a5234, x + sx * (W * 0.46), y + 2.22, z, 0.16, 0.14, D + 0.38);
  }
  for (let i = 0; i < 6; i++) {
    const bx = x - W * 0.52 + (i / 5) * (W * 1.04);
    kit.box("cedar", 0xdab688, bx, y + 2.34, z, 0.12, 0.12, D + 0.42);
  }
  // Stepped 16-bit pixel vine leaf clusters ("forestMoss" / "turf" voxel blocks — ZERO smooth spheres!)
  // arranged organically over the cedar trellis while leaving warm sunlit lattice gaps.
  const vineCols = [0x88b464, 0x9ec874, 0x749e54, 0xb0d682] as const;
  const vineClusters: readonly (readonly [dx: number, dz: number, w: number, h: number, d: number])[] = [
    [-1.12, -0.34, 0.56, 0.22, 0.52],
    [-0.98, 0.28, 0.48, 0.18, 0.44],
    [-0.56, -0.18, 0.62, 0.24, 0.54],
    [-0.24, 0.36, 0.46, 0.18, 0.42],
    [0.14, -0.32, 0.58, 0.24, 0.5],
    [0.48, 0.22, 0.54, 0.2, 0.48],
    [0.92, -0.24, 0.6, 0.24, 0.52],
    [1.14, 0.3, 0.48, 0.18, 0.44],
  ];
  for (let i = 0; i < vineClusters.length; i++) {
    const [dx, dz, cw, ch, cd] = vineClusters[i]!;
    const mat = i % 2 === 0 ? "forestMoss" : "turf";
    kit.box(mat, vineCols[i % 4]!, x + dx, y + 2.46, z + dz, cw, ch, cd);
    // Stepped upper pixel voxel cap for crisp 16-bit silhouette
    kit.box(
      mat,
      vineCols[(i + 1) % 4]!,
      x + dx + (i % 2 ? 0.06 : -0.06),
      y + 2.58,
      z + dz - 0.04,
      cw * 0.64,
      ch * 0.72,
      cd * 0.64,
    );
    if (i % 2 === 0) {
      kit.add(
        kit.plane,
        "fern",
        0xdcf0aa,
        x + dx,
        y + 2.52,
        z + dz + 0.2,
        0.48,
        0.34,
        1,
        -0.78,
        ((i % 3) - 1) * 0.2,
      );
    }
  }
  // Tapered 3-tier stepped 16-bit pixel wisteria tassels (0.35m..0.78m long, ZERO smooth spheres!)
  // hanging from front (+z) and side (±x) beams: deep violet root -> lavender mid -> pale blossom tip.
  const tassels: readonly (readonly [bx: number, bz: number, len: number, pink: boolean])[] = [
    [-1.18, D * 0.52, 0.68, false],
    [-0.86, D * 0.56, 0.44, true],
    [-0.52, D * 0.52, 0.76, false],
    [-0.18, D * 0.55, 0.52, false],
    [0.16, D * 0.52, 0.72, true],
    [0.52, D * 0.56, 0.42, false],
    [0.86, D * 0.52, 0.74, false],
    [1.18, D * 0.55, 0.48, true],
    // Side beam tassels for full 3D depth
    [-W * 0.48, 0.14, 0.58, false],
    [-W * 0.48, -0.36, 0.42, true],
    [W * 0.48, 0.18, 0.62, false],
    [W * 0.48, -0.34, 0.4, false],
  ];
  for (let i = 0; i < tassels.length; i++) {
    const [bx, bz, len, pink] = tassels[i]!;
    const h1 = len * 0.38;
    const h2 = len * 0.34;
    const h3 = len * 0.28;
    const topY = y + 2.34;
    const c1 = pink ? 0xdf82a4 : 0x8c63d2;
    const c2 = pink ? 0xf6b4cc : 0xb797f0;
    const c3 = pink ? 0xffedf4 : 0xeadcff;
    // Root tier (0.20m square pixel cluster)
    kit.box("plain", c1, x + bx, topY - h1 * 0.5, z + bz, 0.2, h1, 0.2);
    // Mid tier (0.14m stepped pixel cluster)
    kit.box("plain", c2, x + bx + (i % 2 ? 0.02 : -0.02), topY - h1 - h2 * 0.5, z + bz, 0.14, h2, 0.14);
    // Tip tier (0.09m delicate blossom tip)
    kit.box("plain", c3, x + bx, topY - h1 - h2 - h3 * 0.5, z + bz, 0.09, h3, 0.09);
  }
  // Cozy cedar garden bench underneath
  kit.box("cedar", 0xe8c79b, x, y + 0.48, z, 1.72, 0.1, 0.52);
  kit.box("trim", 0x764f32, x, y + 0.82, z - 0.22, 1.7, 0.44, 0.08);
  for (const sx of pair) kit.box("trim", 0x6d472c, x + sx * 0.72, y + 0.24, z, 0.12, 0.48, 0.46);
}

function buildHarborTelescope3D(kit: Kit, lm: StorybookLandmark): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  kit.shadowTop = Math.max(kit.shadowTop, y + 2.4);

  // Sunken stone footing + elevated octagonal cedar lookout platform
  kit.cyl("slate", 0xb8b09c, x, y - 0.08, z, 2.35, 0.74, 2.35);
  kit.cyl("cedar", 0xe8ca9f, x, y + 0.34, z, 2.15, 0.14, 2.15);
  // 3-legged wooden tripod + gleaming brass astronomical telescope pointing south over the bay
  const hubY = y + 1.48;
  for (let i = 0; i < 3; i++) {
    const ang = (i * pi * 2) / 3 + 0.3;
    kit.rod("trim", 0x734b2e, x, hubY, z, x + Math.cos(ang) * 0.62, y + 0.38, z + Math.sin(ang) * 0.62, 0.09);
  }
  kit.orb("brass", 0xcfa04e, x, hubY + 0.06, z, 0.24, 0.24, 0.24);
  kit.cyl("brass", 0xeec268, x, hubY + 0.26, z + 0.22, 0.22, 1.38, 0.22, pi * 0.42);
  kit.cyl("brassPlate", 0xffe094, x, hubY + 0.42, z + 0.84, 0.28, 0.26, 0.28, pi * 0.42);
  lantern(kit, x - 0.78, y + 0.38, z - 0.42);
}

export interface MountStorybookVillageOptions {
  onAtlasReady?: () => void;
}

export function mountStorybookVillage(kit: Kit, options: MountStorybookVillageOptions = {}) {
  const { windowMat, smokeMat, butterflyMat } = getVillageMaterials(kit);
  const clump = tuft();

  let smokeChimneys = 0;
  for (const lm of STORYBOOK_LANDMARKS) {
    let chimneyTop: readonly [number, number, number] | null = null;
    switch (lm.kind) {
      case "cafe_cottage":
        chimneyTop = buildCafeCottage3D(kit, lm, windowMat);
        break;
      case "sawmill_cabin":
        chimneyTop = buildSawmillCabin3D(kit, lm, windowMat);
        break;
      case "foundry_smithy":
        chimneyTop = buildFoundrySmithy3D(kit, lm, windowMat);
        break;
      case "harbor_boathouse":
        chimneyTop = buildHarborBoathouse3D(kit, lm, windowMat);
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
        buildFlowerPergola3D(kit, lm);
        break;
      case "harbor_telescope":
        buildHarborTelescope3D(kit, lm);
        break;
    }

    if (chimneyTop) {
      smokeChimneys++;
      const [cx, cy, cz] = chimneyTop;
      const seedOff = (((lm.x * 13.7 + lm.z * 7.3) % 1) + 1) % 1;
      for (let p = 0; p < 3; p++) {
        const bone = kit.pivot(cx, cy, cz);
        kit.add(kit.ball, smokeMat, 0xfff5e4, 0, 0, 0, 0.34, 0.28, 0.34, 0, 0, 0, bone);
        kit.motion.push(({ state }) => {
          const ph = (state.time * 0.22 + seedOff + p / 3) % 1;
          bone.position.set(
            cx + ph * 0.65 + Math.sin(state.time * 1.4 + p * 2.1) * 0.14,
            cy + ph * 1.85,
            cz - ph * 0.28,
          );
          const sc = 0.45 + ph * 1.15;
          const fade = Math.sin(ph * pi);
          bone.scale.set(sc * fade, sc * 0.85 * fade, sc * fade);
        });
      }
    }
  }

  // Fluttering daytime meadow butterflies (2D tiny sprite wings — resting at dusk)
  for (const bf of STORYBOOK_BUTTERFLIES) {
    const baseY = meadowHeight(bf.x, bf.z);
    const body = kit.pivot(bf.x, baseY + 0.72, bf.z);
    const wingL = kit.pivot(-0.04, 0, 0, body);
    const wingR = kit.pivot(0.04, 0, 0, body);
    kit.add(kit.plane, butterflyMat, bf.color, -0.055, 0, 0, 0.11, 0.085, 1, -pi * 0.46, 0, 0, wingL);
    kit.add(kit.plane, butterflyMat, bf.color, 0.055, 0, 0, 0.11, 0.085, 1, -pi * 0.46, 0, 0, wingR);
    kit.motion.push(({ state, night }) => {
      if (night) {
        body.scale.setScalar(0.001);
        return;
      }
      body.scale.setScalar(1);
      const a = state.time * bf.speed + bf.phase;
      const bx = bf.x + Math.cos(a) * bf.radius;
      const bz = bf.z + Math.sin(a * 1.35) * (bf.radius * 0.72);
      const by = meadowHeight(bx, bz) + 0.78 + Math.sin(a * 3.2) * 0.18;
      body.position.set(bx, by, bz);
      body.rotation.y = Math.atan2(-Math.sin(a) * bf.radius, Math.cos(a * 1.35) * bf.radius * 0.72 * 1.35);
      const flap = Math.sin(state.time * 16.5 + bf.phase * 4) * 0.85;
      wingL.rotation.z = flap;
      wingR.rotation.z = -flap;
    });
  }

  // Extra cove floating water lilies
  for (let i = 0; i < STORYBOOK_COVE_LILIES.length; i++) {
    const [lx, lz, sz] = STORYBOOK_COVE_LILIES[i]!;
    const wy = waterLine(lx, lz);
    kit.add(kit.plane, "lily", 0xffffff, lx, wy + 0.036, lz, sz, sz * 0.94, 1, -pi * 0.475, 0.4 + i * 0.85);
  }

  options.onAtlasReady?.();
  return {
    landmarkCount: STORYBOOK_LANDMARKS.length,
    smokeChimneys,
    butterflies: STORYBOOK_BUTTERFLIES.length,
    lilies: STORYBOOK_COVE_LILIES.length,
    pure3D: true,
  };
}
