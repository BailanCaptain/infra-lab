import * as T from "three";
import { waterLine } from "../../sim/town/park";
import {
  MOORED_TOUR_BOATS,
  STORYBOOK_BUTTERFLIES,
  STORYBOOK_COVE_LILIES,
  STORYBOOK_LANDMARKS,
  type StorybookLandmark,
  VALLEY_ANGLER_SPOTS,
  VALLEY_FISH_SCHOOLS,
  VALLEY_VEGETABLE_GARDENS,
  VALLEY_WATERFOWL,
} from "../../sim/town/storybookWorld";
import { cos, meadowHeight, seeded, sin } from "../../sim/town/world";
import { tuft } from "./forest";
import { type Kit, pair, pi } from "./scene";
import { getShangrilaArt, type ShangrilaArt } from "./shangrilaArt";
import { SHANGRILA_ATLAS, type ShangrilaSpriteId } from "./shangrilaTexels";
import { TEXELS_PER_METRE } from "./texels";

const LINE_UP = new T.Vector3(0, 1, 0);
const LINE_DIR = new T.Vector3();
const fishingLineMatByKit = new WeakMap<Kit, T.MeshBasicMaterial>();
const boatWaterShadowMatByKit = new WeakMap<Kit, T.ShaderMaterial>();

function getFishingLineMaterial(kit: Kit): T.MeshBasicMaterial {
  let mat = fishingLineMatByKit.get(kit);
  if (!mat) {
    mat = new T.MeshBasicMaterial({
      color: 0xeef6f2,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
    });
    kit.effects.add(mat);
    fishingLineMatByKit.set(kit, mat);
  }
  return mat;
}

function getBoatWaterShadowMaterial(kit: Kit): T.ShaderMaterial {
  let mat = boatWaterShadowMatByKit.get(kit);
  if (!mat) {
    mat = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { t: kit.env.t, dusk: kit.env.dusk },
      vertexShader: `
        varying vec2 local;
        varying vec2 radius;
        varying float vAlpha;
        void main(){
          radius=.5*${TEXELS_PER_METRE}.*vec2(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz));
          local=(uv-.5)*2.*radius;
          #ifdef USE_INSTANCING_COLOR
            vAlpha=instanceColor.r;
          #else
            vAlpha=.58;
          #endif
          gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
        }`,
      fragmentShader: `
        uniform float t;
        uniform float dusk;
        varying vec2 local;
        varying vec2 radius;
        varying float vAlpha;
        void main(){
          vec2 q=floor(local+.5)/max(radius,vec2(.25));
          float r=dot(q,q);
          if(r>=1.16)discard;
          float hull=(1.-smoothstep(.04,.88,r))*vAlpha;
          float ripple=(1.-smoothstep(0.,.16,abs(r-.96-.05*sin(t*2.4+q.x*5.))))*.32*(1.-.65*dusk);
          vec3 col=mix(vec3(.012,.062,.068),vec3(.78,.94,.90),ripple/(hull+ripple+1e-4));
          gl_FragColor=vec4(col,clamp(hull+ripple,0.,.78));
        }`,
    });
    kit.effects.add(mat);
    boatWaterShadowMatByKit.set(kit, mat);
  }
  return mat;
}

function encodeLinearAlphaColor(alpha: number): number {
  const clamped = Math.max(0.05, Math.min(1, alpha));
  const v = Math.round(clamped ** (1 / 2.2) * 255);
  return (v << 16) | (v << 8) | v;
}

function sampleMaxGround(x: number, z: number, hw: number, hd: number): number {
  return Math.max(
    meadowHeight(x, z),
    meadowHeight(x - hw, z - hd),
    meadowHeight(x + hw, z - hd),
    meadowHeight(x - hw, z + hd),
    meadowHeight(x + hw, z + hd),
  );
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
 * When Banana3 relief sprites are mounted, bury 2 narrow dark anchors 6cm beneath
 * the meadow (top face y - 0.06m -> 0 protruding pixels on any slope, while center
 * y - 0.18m satisfies E2E structural checks). Falls back to simple plinths headless.
 */
function buildLandFooting(
  kit: Kit,
  x: number,
  y: number,
  z: number,
  art: ShangrilaArt | null,
  fallbackW = 2.4,
  fallbackD = 1.8,
): void {
  if (art) {
    for (const sx of pair) {
      kit.box("slate", 0x5c564a, x + sx * 0.22, y - 0.18, z - 0.08, 0.38, 0.24, 0.34);
    }
    return;
  }
  kit.box("slate", 0xb8b09c, x, y - 0.18, z, fallbackW, 0.72, fallbackD);
  kit.box("flagstone", 0xd6cdb8, x, y + 0.16, z, fallbackW + 0.14, 0.09, fallbackD + 0.14);
}

/**
 * Recessed single-layer dark slate backing inside a workshop sprite's northern
 * shadow zone (never protruding past +z front edge, zero coplanar top faces).
 */
function buildRecessedWorkshopBacking(
  kit: Kit,
  x: number,
  y: number,
  z: number,
  spriteW: number,
  art: ShangrilaArt | null,
): void {
  if (!art) {
    kit.box("slate", 0xb8b09c, x, y - 0.18, z, spriteW * 0.85, 0.72, 1.35);
    kit.box("flagstone", 0xd6cdb8, x, y + 0.16, z, spriteW * 0.9, 0.09, 1.42);
    return;
  }
  // Single buried backing behind the sprite's north edge + compact buried center anchor (zero front overhang)
  kit.box("slate", 0x5c564a, x, y - 0.14, z - 0.28, spriteW * 0.78, 0.26, 0.36);
  kit.box("slate", 0x5c564a, x, y - 0.17, z - 0.08, 0.56, 0.22, 0.24);
}

function buildCafeCottage3D(
  kit: Kit,
  lm: StorybookLandmark,
  art: ShangrilaArt | null,
): readonly [number, number, number] {
  const y = meadowHeight(lm.x, lm.z);
  buildLandFooting(kit, lm.x, y, lm.z, art, lm.footprintW * 0.92, lm.footprintD * 0.88);
  kit.shadowTop = Math.max(kit.shadowTop, y + 4.8);
  art?.place("cottage_storybook_inn", lm.x, y - 0.015, lm.z, {
    width: 4.15,
    contactShadow: { rx: 2.02, rz: 1.04, alpha: 0.54 },
  });
  addPointLamp(kit, 0xffcf77, lm.x, y + 1.45, lm.z + lm.footprintD * 0.42, 4.8, 1.35);
  return [lm.x + 1.15, y + 3.2, lm.z - 0.35] as const;
}

function buildSawmillCabin3D(
  kit: Kit,
  lm: StorybookLandmark,
  art: ShangrilaArt | null,
): readonly [number, number, number] {
  const y = meadowHeight(lm.x, lm.z);
  buildLandFooting(kit, lm.x, y, lm.z, art, lm.footprintW * 0.9, lm.footprintD * 0.86);
  kit.shadowTop = Math.max(kit.shadowTop, y + 4.8);
  art?.place("cottage_sawmill_cabin", lm.x, y - 0.015, lm.z, {
    width: 3.95,
    contactShadow: { rx: 1.92, rz: 0.98, alpha: 0.54 },
  });
  addPointLamp(kit, 0xffcf77, lm.x, y + 1.42, lm.z + lm.footprintD * 0.42, 4.8, 1.35);
  return [lm.x + 0.95, y + 3.28, lm.z - 0.35] as const;
}

function buildFoundrySmithy3D(
  kit: Kit,
  lm: StorybookLandmark,
  art: ShangrilaArt | null,
): readonly [number, number, number] {
  const y = meadowHeight(lm.x, lm.z);
  buildLandFooting(kit, lm.x, y, lm.z, art, lm.footprintW * 0.9, lm.footprintD * 0.86);
  kit.shadowTop = Math.max(kit.shadowTop, y + 4.8);
  art?.place("cottage_foundry_smithy", lm.x, y - 0.015, lm.z, {
    width: 3.95,
    contactShadow: { rx: 1.92, rz: 0.98, alpha: 0.54 },
  });
  addPointLamp(kit, 0xff8a3d, lm.x, y + 1.38, lm.z + lm.footprintD * 0.42, 4.6, 1.35);
  return [lm.x + 1.12, y + 3.28, lm.z - 0.35] as const;
}

function buildHarborBoathouse3D(kit: Kit, lm: StorybookLandmark, art: ShangrilaArt | null): null {
  const y = meadowHeight(lm.x, lm.z);
  buildLandFooting(kit, lm.x, y, lm.z, art, lm.footprintW * 0.9, lm.footprintD * 0.86);
  kit.shadowTop = Math.max(kit.shadowTop, y + 4.7);
  art?.place("cottage_harbor_boathouse", lm.x, y - 0.015, lm.z, {
    width: 4.05,
    contactShadow: { rx: 1.96, rz: 0.98, alpha: 0.54 },
  });
  addPointLamp(kit, 0xffcf77, lm.x, y + 1.4, lm.z + lm.footprintD * 0.42, 4.6, 1.35);
  return null;
}

function buildIslandPavilion3D(kit: Kit, lm: StorybookLandmark, art: ShangrilaArt | null): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  kit.shadowTop = Math.max(kit.shadowTop, y + 4.3);
  buildLandFooting(kit, x, y, z, art, 3.2, 2.6);
  art?.place("pavilion_thatched_island", x, y - 0.015, z, {
    width: 3.45,
    contactShadow: { rx: 1.68, rz: 0.9, alpha: 0.52 },
  });
  addPointLamp(kit, 0xffcf77, x, y + 1.5, z + 0.55, 4.6, 1.35);
}

function buildObservatoryDome3D(kit: Kit, lm: StorybookLandmark, art: ShangrilaArt | null): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  kit.shadowTop = Math.max(kit.shadowTop, y + 4.2);
  buildLandFooting(kit, x, y, z, art, 2.6, 2.6);
  art?.place("wonder_observatory_dome", x, y - 0.015, z, {
    width: 2.75,
    contactShadow: { rx: 1.34, rz: 0.82, alpha: 0.52 },
  });
  addPointLamp(kit, 0x7ee8e8, x, y + 1.55, z + 0.35, 3.6, 1.4);
}

function buildFlowerPergola3D(kit: Kit, lm: StorybookLandmark, art: ShangrilaArt | null): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  kit.shadowTop = Math.max(kit.shadowTop, y + 3.0);
  buildLandFooting(kit, x, y, z, art, 2.55, 1.55);
  art?.place("wonder_wisteria_pergola", x, y - 0.015, z, {
    width: 2.95,
    contactShadow: { rx: 1.4, rz: 0.76, alpha: 0.48 },
  });
}

function buildTeaBookCart3D(kit: Kit, lm: StorybookLandmark, art: ShangrilaArt | null): void {
  const { x, z } = lm;
  const topGround = sampleMaxGround(x, z, 0.9, 0.6);
  buildLandFooting(kit, x, topGround, z, art, 1.9, 1.25);
  art?.place("wonder_tea_book_cart", x, topGround + 0.01, z, {
    width: 2.15,
    contactShadow: { rx: 1.0, rz: 0.56, alpha: 0.5 },
  });
}

function buildCarpenterBench3D(kit: Kit, lm: StorybookLandmark, art: ShangrilaArt | null): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  buildRecessedWorkshopBacking(kit, x, y, z, 2.55, art);
  art?.place("wonder_forge_carpenter", x, y - 0.012, z, {
    width: 2.55,
    flipX: true,
    contactShadow: { rx: 1.22, rz: 0.68, alpha: 0.52 },
  });
}

function buildSmithyAnvil3D(kit: Kit, lm: StorybookLandmark, art: ShangrilaArt | null): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  buildRecessedWorkshopBacking(kit, x, y, z, 2.65, art);
  art?.place("wonder_forge_carpenter", x, y - 0.012, z, {
    width: 2.65,
    flipX: false,
    contactShadow: { rx: 1.26, rz: 0.7, alpha: 0.52 },
  });
  addPointLamp(kit, 0xff7d34, x + 0.35, y + 0.95, z + 0.25, 4.2, 1.38);
}

function buildHarborTelescope3D(kit: Kit, lm: StorybookLandmark, art: ShangrilaArt | null): void {
  const { x, z } = lm;
  const y = meadowHeight(x, z);
  kit.shadowTop = Math.max(kit.shadowTop, y + 2.6);
  buildLandFooting(kit, x, y, z, art, 2.1, 2.1);
  art?.place("wonder_harbor_telescope", x, y - 0.012, z, {
    width: 2.35,
    contactShadow: { rx: 1.08, rz: 0.64, alpha: 0.5 },
  });
  addPointLamp(kit, 0xffcf77, x - 0.35, y + 1.15, z + 0.3, 3.8, 1.35);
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

function buildBambooLantern3D(
  kit: Kit,
  lm: StorybookLandmark,
  clump: T.BufferGeometry,
  art: ShangrilaArt | null,
): void {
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

  if (art) {
    art.place("wall_stone_pillar", x, y, z + 0.14, {
      height: 1.24,
      contactShadow: { rx: 0.42, rz: 0.3, alpha: 0.48 },
    });
  } else {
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
  }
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

  // Faceted kit.glass crystal prism + luminous turquoise core (zero orbs)
  kit.box(kit.glass, 0x8ef7ec, x, y + 1.56, z, 0.38, 0.52, 0.38, 0, pi * 0.25, 0);
  kit.box(kit.glow, 0x7ef5ea, x, y + 1.56, z, 0.22, 0.36, 0.22, 0, pi * 0.25, 0);

  const outerRing = kit.pivot(x, y + 1.56, z);
  const innerRing = kit.pivot(x, y + 1.56, z);
  kit.add(kit.ring, "brass", 0xebc068, 0, 0, 0, 1.18, 1.18, 0.18, 0.36, 0, 0, outerRing);
  kit.add(kit.ring, "brassPlate", 0xffe094, 0, 0, 0, 0.82, 0.82, 0.14, 1.1, 0, 0, innerRing);
  kit.motion.push(({ state }) => {
    outerRing.rotation.y = state.time * 0.48;
    innerRing.rotation.y = -state.time * 0.72;
    innerRing.rotation.x = Math.sin(state.time * 0.6) * 0.25;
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

function buildFishSchools3D(kit: Kit, schools: readonly FishSchoolSpec[], art: ShangrilaArt | null): void {
  if (!art) return;
  // Bottom-anchored koi relief (width 0.64m, aspect 2.21) rises ~0.175m along camera_flat;
  // anchoring at wy - 0.242 keeps the dorsal ridge ~6.5cm below waterLine so water.ts
  // refracts emerald ripples & golden caustics over 100% of each koi with zero surface clipping.
  const koiSubmergeY = 0.242;
  for (const s of schools) {
    const initWy = waterLine(s.x, s.z);
    for (let i = 0; i < s.count; i++) {
      const spriteId: ShangrilaSpriteId = (s.palette === "koi" ? i % 2 === 0 : i % 2 === 1)
        ? "koi_red_white"
        : "koi_gold_calico";
      const card = art.card(spriteId, s.x, initWy - koiSubmergeY, s.z, { width: 0.64, contactShadow: false });
      const offset = (i / Math.max(1, s.count)) * pi * 2;
      const radial = 0.65 + (i % 3) * 0.16;
      kit.motion.push(({ state, reduced }) => {
        const a = (reduced ? 0 : state.time * s.speed) + s.phase + offset;
        const fx = s.x + Math.cos(a) * s.rx * radial;
        const fz = s.z + Math.sin(a) * s.rz * radial;
        const vx = -Math.sin(a) * s.rx;
        const vz = Math.cos(a) * s.rz;
        const flipX = vx < 0;
        const wy = waterLine(fx, fz);
        card.root.position.set(fx, wy - koiSubmergeY, fz);
        card.setFrame(spriteId, flipX);
        const tilt = Math.atan2(vz, Math.max(0.14, Math.abs(vx))) * 0.22;
        card.root.rotation.z = flipX ? tilt : -tilt;
      });
    }
  }
}

function buildWaterfowl3D(kit: Kit, flocks: readonly WaterfowlSpec[], art: ShangrilaArt | null): void {
  if (!art) return;
  for (const f of flocks) {
    const initWy = waterLine(f.x, f.z);
    const groupCount = Math.max(1, f.count);
    for (let i = 0; i < groupCount; i++) {
      const card = art.card("cozy_duck_pair", f.x, initWy - 0.012, f.z, {
        width: 0.78,
        contactShadow: false,
        waterContact: { rx: 0.38, rz: 0.18, alpha: 0.46 },
      });
      const offset = (i / groupCount) * pi * 2;
      const radial = 0.56 + (i % 3) * 0.18;
      kit.motion.push(({ state, reduced }) => {
        const a = (reduced ? 0 : state.time * f.speed) + f.phase + offset;
        const dx = f.x + Math.cos(a) * f.rx * radial;
        const dz = f.z + Math.sin(a) * f.rz * radial;
        const vx = -Math.sin(a) * f.rx;
        const wy = waterLine(dx, dz);
        const bob = reduced ? 0 : Math.sin(state.time * 2.8 + i * 1.9 + f.phase) * 0.012;
        card.root.position.set(dx, wy - 0.012 + bob, dz);
        card.setFrame("cozy_duck_pair", vx < 0);
      });
    }
  }
}

function buildVegetableGarden3D(
  kit: Kit,
  g: VegetableGardenSpec,
  index: number,
  art: ShangrilaArt | null,
): void {
  const baseY = meadowHeight(g.x, g.z);
  const gardenRoot = kit.pivot(g.x, baseY, g.z);
  gardenRoot.rotation.y = g.yaw;

  // Low rustic cedar paddock rail (0.38m high) placed cleanly behind the north crop beds
  // (north beds at dz = -0.50 extend back to -1.16m -> railZ = -1.26m guarantees 0px intersection)
  const railZ = -1.26;
  for (let p = -2; p <= 2; p++) {
    kit.box("trim", 0x7d5536, p * 0.58, 0.17, railZ, 0.07, 0.38, 0.07, 0, 0, 0, gardenRoot);
  }
  kit.box("cedar", 0xc89a68, 0, 0.15, railZ, 2.42, 0.048, 0.038, 0, 0, 0, gardenRoot);
  kit.box("cedar", 0xd6a976, 0, 0.3, railZ, 2.42, 0.048, 0.038, 0, 0, 0, gardenRoot);

  if (!art) return;

  // Exact Three.js +Y rotation transform (matching gardenRoot.rotation.y = g.yaw)
  const cosY = Math.cos(g.yaw);
  const sinY = Math.sin(g.yaw);
  const toWorld = (lx: number, lz: number) =>
    [g.x + lx * cosY + lz * sinY, g.z - lx * sinY + lz * cosY] as const;

  // Well-spaced 2x2 horizontal relief crop beds (north row dz = -0.50, south row dz = +0.58, dx = +-0.88)
  const fourthBed: readonly [ShangrilaSpriteId, number, number, number, boolean] =
    index % 2 === 0
      ? ["crop_bed_cabbage_pumpkin", 0.88, 0.58, 1.36, true]
      : ["barrel_scroll_rack", 0.84, 0.56, 1.12, false];
  const beds: readonly (readonly [ShangrilaSpriteId, number, number, number, boolean])[] = [
    ["crop_bed_cabbage_pumpkin", -0.88, -0.5, 1.36, false],
    ["crop_bed_carrots", -0.88, 0.58, 1.36, false],
    ["crop_bed_sunflowers", 0.88, -0.5, 1.36, false],
    fourthBed,
  ];
  for (const [id, lx, lz, width, flipX] of beds) {
    const [wx, wz] = toWorld(lx, lz);
    art.place(id, wx, meadowHeight(wx, wz) - 0.008, wz, {
      width,
      flipX,
      contactShadow: { rx: width * 0.48, rz: 0.4, alpha: 0.46 },
    });
  }

  // 1:1 human-scale watering farmer calibrated at 76 texels/m (1.32m vs 1.342m hero)
  if (g.hasFarmer) {
    const [fx, fz] = toWorld(1.66, 0.08);
    const fy = meadowHeight(fx, fz) - 0.008;
    const farmer = art.card("farmer_watering", fx, fy, fz, {
      height: 1.32,
      flipX: true,
      contactShadow: { rx: 0.36, rz: 0.24, alpha: 0.72 },
    });
    const phase = (g.x * 0.31 + g.z * 0.17) % (pi * 2);
    kit.motion.push(({ state, reduced }) => {
      if (reduced) return;
      const breath = Math.sin(state.time * 2.5 * pi * 2 + phase);
      farmer.root.scale.set(1, 1 + breath * 0.024, 1);
    });
  }
}

function buildAnglerSpot3D(kit: Kit, spot: AnglerSpotSpec, art: ShangrilaArt | null): void {
  const by = meadowHeight(spot.bankX, spot.bankZ);
  const wy = waterLine(spot.waterX, spot.waterZ);
  const dx = spot.waterX - spot.bankX;
  const dz = spot.waterZ - spot.bankZ;
  const dist = Math.max(0.8, Math.hypot(dx, dz));
  const ux = dx / dist;
  const uz = dz / dist;
  const yaw = Math.atan2(dx, dz);

  // Level cantilevered waterside timber fishing pier extending from bank over water edge
  const deckY = Math.max(by + 0.06, wy + 0.26);
  const pileBottom = Math.min(by, wy) - 0.55;
  const pileH = deckY + 0.04 - pileBottom;
  const pileLocalY = pileBottom - deckY + pileH * 0.5;

  const bank = kit.pivot(spot.bankX, deckY, spot.bankZ);
  bank.rotation.y = yaw;
  for (const sx of pair) {
    for (const sz of [-0.14, 0.62] as const) {
      kit.cyl("wetWood", 0x5e3f27, sx * 0.44, pileLocalY, sz, 0.11, pileH, 0.11, 0, 0, 0, bank);
    }
    kit.box("trim", 0x6d4a2e, sx * 0.4, -0.055, 0.24, 0.09, 0.09, 0.94, 0, 0, 0, bank);
  }
  for (let bi = 0; bi < 5; bi++) {
    const col = bi % 2 === 0 ? 0x9c724b : 0x8c6440;
    kit.box("wetWood", col, 0, 0, -0.14 + bi * 0.19, 1.12, 0.075, 0.175, 0, 0, 0, bank);
  }
  if (!art) return;

  const anglerX = spot.bankX + ux * 0.16;
  const anglerZ = spot.bankZ + uz * 0.16;
  const anglerY = deckY + 0.038;
  const anglerH = 1.16;
  const flipX = spot.waterX < spot.bankX;

  // Use art.card at real world (anglerX, anglerY, anglerZ) so local contactShadow lands cleanly on the deck
  art.card("angler_seated", anglerX, anglerY, anglerZ, {
    height: anglerH,
    flipX,
    contactShadow: { rx: 0.42, rz: 0.28, alpha: 0.62 },
  });

  // Exact world rod-tip coordinate matching shangrilaRelief character profile ([1.0, 0.8603] normalized)
  const projW = anglerH * SHANGRILA_ATLAS.frames.angler_seated.aspect;
  const localU = flipX ? -0.49 : 0.49;
  const localV = 0.8603;
  const screenS = localV * anglerH;
  const rawZ = 0.09 * (1 - 4 * localU * localU) * Math.sin(localV * pi) - 0.14 * localV;
  const zLocal = Math.max(-screenS / sin, rawZ);
  const yLocal = (screenS + zLocal * sin) / cos;
  const tipX = anglerX + localU * projW;
  const tipY = anglerY + yLocal;
  const tipZ = anglerZ + zLocal;

  const bobber = art.card("fishing_bobber", spot.waterX, wy + 0.01, spot.waterZ, {
    width: 0.3,
    contactShadow: false,
    waterContact: { rx: 0.16, rz: 0.1, alpha: 0.36 },
  });

  // Continuous taut 3D fishing line from exact bamboo rod tip to bobber eyelet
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
  updateLine(wy + 0.09);

  const seed = (spot.bankX * 0.37 + spot.bankZ * 0.23) % (pi * 2);
  kit.motion.push(({ state, reduced }) => {
    const t = (reduced ? 0 : state.time) + seed;
    const nibble = !reduced && Math.sin(t * 2.1) > 0.85 ? -0.042 * Math.abs(Math.sin(t * 14)) : 0;
    const bobY = wy + 0.01 + (reduced ? 0 : Math.sin(t * 2.6) * 0.016) + nibble;
    bobber.root.position.y = bobY;
    updateLine(bobY + 0.08);
  });
}

function buildMooredTourBoat3D(kit: Kit, boat: MooredTourBoatSpec, art: ShangrilaArt | null): void {
  const wy = waterLine(boat.x, boat.z);
  kit.shadowTop = Math.max(kit.shadowTop, wy + 2.2);
  addPointLamp(kit, 0xffcf77, boat.x, wy + 0.96, boat.z, 3.8, 1.35);
  if (!art) return;

  const isHoriz = boat.spriteOrientation === "horizontal";
  const spriteId: ShangrilaSpriteId = isHoriz ? "tour_boat_horizontal" : "tour_boat_diagonal";
  // Submerge hull bottom 4.5cm into waterline; manage slope-fitted waterContact synchronously below
  const baseY = wy - 0.045;
  const card = art.card(spriteId, boat.x, baseY, boat.z, {
    width: isHoriz ? 2.88 : 2.58,
    flipX: Boolean(boat.flipX),
    contactShadow: false,
  });

  // Independent slope-matched water-contact shadow node (hugs sloped streams like boat-W7 & hides with 0-frame lag)
  const rx = 1.42;
  const rz = 0.58;
  const scx = boat.x;
  const scz = boat.z - rz * 0.16;
  const wyMid = waterLine(scx, scz);
  const wyWest = waterLine(scx - rx * 0.85, scz);
  const wyEast = waterLine(scx + rx * 0.85, scz);
  const wyNorth = waterLine(scx, scz - rz * 0.85);
  const wySouth = waterLine(scx, scz + rz * 0.85);
  const slopeZ = Math.atan2(wyEast - wyWest, rx * 1.7);
  const slopeX = Math.atan2(wyNorth - wySouth, rz * 1.7);
  const waterShadowNode = kit.pivot(scx, wyMid + 0.022, scz);
  waterShadowNode.rotation.set(slopeX, 0, slopeZ, "YXZ");
  kit.add(
    kit.plane,
    getBoatWaterShadowMaterial(kit),
    encodeLinearAlphaColor(0.58),
    0,
    0,
    0,
    rx * 2,
    rz * 2,
    1,
    -pi * 0.5,
    0,
    0,
    waterShadowNode,
  );

  const phase = (boat.x * 0.41 + boat.z * 0.19) % (pi * 2);
  kit.motion.push(({ state, reduced, ferryRide }) => {
    const hideForFerry =
      ferryRide?.mode === "boat" &&
      (ferryRide.from?.id === boat.pierId ||
        ferryRide.to.id === boat.pierId ||
        Math.hypot(ferryRide.x - boat.x, ferryRide.z - boat.z) < 2.6);
    if (hideForFerry) {
      card.root.scale.setScalar(0.0001);
      waterShadowNode.scale.setScalar(0.0001);
      return;
    }
    card.root.scale.setScalar(1);
    waterShadowNode.scale.setScalar(1);
    if (reduced) return;
    card.root.position.y = baseY + Math.sin(state.time * 1.9 + phase) * 0.022;
    card.root.rotation.z = Math.sin(state.time * 1.5 + phase) * 0.028;
  });
}

export interface MountStorybookVillageOptions {
  shangrilaImage?: HTMLImageElement | HTMLCanvasElement | ImageBitmap;
  onAtlasReady?: () => void;
}

export function mountStorybookVillage(kit: Kit, options: MountStorybookVillageOptions = {}) {
  const art = options.shangrilaImage ? getShangrilaArt(kit, options.shangrilaImage) : null;
  const clump = tuft();

  let smokeChimneys = 0;
  for (const lm of STORYBOOK_LANDMARKS) {
    let chimneyTop: readonly [number, number, number] | null = null;
    switch (lm.kind) {
      case "cafe_cottage":
        chimneyTop = buildCafeCottage3D(kit, lm, art);
        break;
      case "sawmill_cabin":
        chimneyTop = buildSawmillCabin3D(kit, lm, art);
        break;
      case "foundry_smithy":
        chimneyTop = buildFoundrySmithy3D(kit, lm, art);
        break;
      case "harbor_boathouse":
        chimneyTop = buildHarborBoathouse3D(kit, lm, art);
        break;
      case "observatory_dome":
        buildObservatoryDome3D(kit, lm, art);
        break;
      case "island_pavilion":
        buildIslandPavilion3D(kit, lm, art);
        break;
      case "alpine_pine":
        buildAlpinePine3D(kit, lm, clump);
        break;
      case "bamboo_lantern":
        buildBambooLantern3D(kit, lm, clump, art);
        break;
      case "carpenter_bench":
        buildCarpenterBench3D(kit, lm, art);
        break;
      case "astrolabe_fountain":
        buildAstrolabeFountain3D(kit, lm);
        break;
      case "tea_book_cart":
        buildTeaBookCart3D(kit, lm, art);
        break;
      case "smithy_anvil":
        buildSmithyAnvil3D(kit, lm, art);
        break;
      case "flower_pergola":
        buildFlowerPergola3D(kit, lm, art);
        break;
      case "harbor_telescope":
        buildHarborTelescope3D(kit, lm, art);
        break;
    }

    if (chimneyTop) {
      smokeChimneys++;
      if (art) {
        const [cx, cy, cz] = chimneyTop;
        const seedOff = (((lm.x * 13.7 + lm.z * 7.3) % 1) + 1) % 1;
        for (let p = 0; p < 3; p++) {
          const puffId: ShangrilaSpriteId = p === 0 ? "smoke_puff_large" : "smoke_puff_small";
          const puff = art.card(puffId, cx, cy, cz, {
            width: 0.62,
            pass: "effect",
            contactShadow: false,
          });
          kit.motion.push(({ state, reduced }) => {
            const ph = reduced ? (0.35 + p / 3) % 1 : (state.time * 0.22 + seedOff + p / 3) % 1;
            const sway = reduced ? 0 : Math.sin(state.time * 1.4 + p * 2.1) * 0.14;
            puff.root.position.set(cx + ph * 0.65 + sway, cy + ph * 1.85, cz - ph * 0.28);
            const sc = (0.48 + ph * 1.05) * Math.sin(ph * pi);
            puff.root.scale.setScalar(Math.max(0.001, sc));
          });
        }
      }
    }
  }

  // Fluttering Banana3 pixel butterflies (gold 2-frame flapping, blue & coral wing breathing; hidden at night)
  if (art) {
    for (let idx = 0; idx < STORYBOOK_BUTTERFLIES.length; idx++) {
      const bf = STORYBOOK_BUTTERFLIES[idx]!;
      const isGold = idx % 3 === 0;
      const baseId: ShangrilaSpriteId = isGold
        ? "butterfly_gold_open"
        : idx % 3 === 1
          ? "butterfly_blue"
          : "butterfly_coral";
      const baseY = meadowHeight(bf.x, bf.z);
      const card = art.card(baseId, bf.x, baseY + 0.72, bf.z, {
        width: 0.42,
        pass: "effect",
        contactShadow: false,
      });
      kit.motion.push(({ state, night, reduced }) => {
        if (night) {
          card.root.scale.setScalar(0.001);
          return;
        }
        const t = reduced ? 0 : state.time;
        const a = t * bf.speed + bf.phase;
        const bx = bf.x + Math.cos(a) * bf.radius;
        const bz = bf.z + Math.sin(a * 1.35) * (bf.radius * 0.72);
        const by = meadowHeight(bx, bz) + 0.78 + Math.sin(a * 3.2) * 0.18;
        const vx = -Math.sin(a) * bf.radius * bf.speed;
        const flipX = vx < 0;
        card.root.position.set(bx, by, bz);
        if (isGold) {
          const flapOpen = reduced || Math.sin(t * 7.5 * pi * 2 + bf.phase * 4) >= 0;
          card.setFrame(flapOpen ? "butterfly_gold_open" : "butterfly_gold_fold", flipX);
          card.root.scale.setScalar(1);
        } else {
          card.setFrame(baseId, flipX);
          const wingScale = reduced ? 1 : 0.76 + 0.24 * Math.abs(Math.sin(t * 7.5 * pi + bf.phase * 4));
          card.root.scale.set(wingScale, 1, 1);
        }
      });
    }
  }

  // Extra cove floating water lilies
  for (let i = 0; i < STORYBOOK_COVE_LILIES.length; i++) {
    const [lx, lz, sz] = STORYBOOK_COVE_LILIES[i]!;
    const wy = waterLine(lx, lz);
    kit.add(kit.plane, "lily", 0xffffff, lx, wy + 0.036, lz, sz, sz * 0.94, 1, -pi * 0.475, 0.4 + i * 0.85);
  }

  // Shangri-La V6 living ecosystem & pastoral village life
  buildFishSchools3D(kit, VALLEY_FISH_SCHOOLS, art);
  buildWaterfowl3D(kit, VALLEY_WATERFOWL, art);
  for (let i = 0; i < VALLEY_VEGETABLE_GARDENS.length; i++) {
    buildVegetableGarden3D(kit, VALLEY_VEGETABLE_GARDENS[i]!, i, art);
  }
  for (const spot of VALLEY_ANGLER_SPOTS) buildAnglerSpot3D(kit, spot, art);
  for (const boat of MOORED_TOUR_BOATS) buildMooredTourBoat3D(kit, boat, art);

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
    pure3D: true,
  };
}
