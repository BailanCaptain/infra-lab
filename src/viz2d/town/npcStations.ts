import * as T from "three";
import {
  createShibaClock,
  evaluateShibaCompanion,
  type ShibaCompanionFrame,
} from "../../sim/town/shibaCompanion";
import { cos, east, height, incline, type Point, point, sin, south, UNIT, wet } from "../../sim/town/world";
import { spriteShader } from "./atlas";
import type { View } from "./camera";
import { lambertLamps, lampUniforms, lanternGrid } from "./lanterns";
import {
  buildNpcPaperdollPixels,
  evaluateNpcStripFrame,
  type NpcHandPropId,
  type NpcHeadgearId,
  type NpcIdleRecipeId,
  type NpcStripFrame,
  packPaperdollAtlas,
} from "./npcPaperdoll";
import { createContactOvalMaterial } from "./people";
import { bubbleSpace } from "./poses";
import { attachment } from "./relief";
import type { Kit } from "./scene";
import {
  CHAR_TEXELS_PER_METRE,
  companions,
  type Emote,
  type Rect,
  TEXELS_PER_METRE,
  workshops,
} from "./texels";

export const SHIBA_STATION_ID = "npc-a5-shiba";

export type CompanionNpcSprite =
  | "lockkeeper"
  | "operator"
  | "researcher"
  | "patcher"
  | "scholar_notes"
  | "gramophone"
  | "cat"
  | "down_idle"
  | "side_idle"
  | "back_idle"
  | "scholar_down_idle"
  | "scholar_side_idle"
  | "scholar_up_idle";

export type WorkshopNpcSprite =
  | "carver"
  | "optician"
  | "sampler"
  | "timekeeper"
  | "forgesmith"
  | "ferryman"
  | "harbormaster"
  | "watchkeeper";

export type NpcSpriteId = CompanionNpcSprite | WorkshopNpcSprite;
export type CompanionEmoteId = Emote;
export type WorkshopEmoteId = "probe" | "scale" | "game" | "ferry" | "alert" | "book";
export type NpcEmoteId = CompanionEmoteId | WorkshopEmoteId;
export type NpcReactionMode = "idle" | "nearby" | "active" | "celebrate" | "alarm";

export interface NpcVisualAnchor {
  readonly stationId: string;
  readonly act: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  readonly chapter: number;
  readonly x: number;
  readonly z: number;
  readonly y?: number;
  readonly sprite: NpcSpriteId;
  readonly emote: NpcEmoteId;
  readonly mirror?: boolean;
  /** Optional deterministic paperdoll outfit palette index (0..7); auto-diversified per Act when omitted. */
  readonly variant?: number;
  readonly variantId?: number;
  readonly headgear?: NpcHeadgearId;
  readonly handProp?: NpcHandPropId;
  readonly idleRecipe?: NpcIdleRecipeId;
  readonly emoteAtRest?: boolean;
  /** Set true when the character body is already mounted by legacy people.ts/crafts.ts. */
  readonly existingBody?: boolean;
}

export interface NpcOutfitPalette {
  readonly id: string;
  readonly tunicHex: number;
  readonly accentHex: number;
  readonly mix: number;
  readonly skinShift: readonly [number, number, number];
}

/**
 * 8 curated Octopath-II / Pixel-Valley natural artisan dye palettes (warm non-black >= 24/255 floor).
 */
export const NPC_OUTFIT_PALETTES: readonly NpcOutfitPalette[] = [
  { id: "master-original", tunicHex: 0xffffff, accentHex: 0xffffff, mix: 0, skinShift: [1, 1, 1] },
  { id: "sage-herb", tunicHex: 0x4f7d5c, accentHex: 0xc89b54, mix: 0.72, skinShift: [1.02, 0.99, 0.96] },
  { id: "royal-cobalt", tunicHex: 0x3b5f8f, accentHex: 0xd6a85a, mix: 0.74, skinShift: [0.99, 0.98, 0.97] },
  {
    id: "terracotta-clay",
    tunicHex: 0xa8533b,
    accentHex: 0x526b5c,
    mix: 0.72,
    skinShift: [1.03, 0.99, 0.94],
  },
  { id: "ochre-amber", tunicHex: 0xb88435, accentHex: 0x425b78, mix: 0.7, skinShift: [1.01, 1, 0.97] },
  { id: "dusk-plum", tunicHex: 0x6e4b73, accentHex: 0xc99c62, mix: 0.72, skinShift: [1, 0.98, 0.98] },
  { id: "linen-cream", tunicHex: 0xb9ab8e, accentHex: 0x8f4b3c, mix: 0.66, skinShift: [0.98, 0.96, 0.93] },
  { id: "pine-teal", tunicHex: 0x366e6d, accentHex: 0xc47a45, mix: 0.74, skinShift: [1.02, 1, 0.96] },
] as const;

export function hashNpcStationSeed(stationId: string): number {
  let h = 2166136261;
  for (let i = 0; i < stationId.length; i++) {
    h ^= stationId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

export interface ResolvedNpcAppearance {
  readonly variantIndex: number;
  readonly palette: NpcOutfitPalette;
  readonly mirror: boolean;
  readonly phaseSeed: number;
  readonly breathSeed: number;
  readonly blinkSeed: number;
  readonly recipeSeed: number;
  readonly headgear: NpcHeadgearId;
  readonly handProp: NpcHandPropId;
  readonly idleRecipe: NpcIdleRecipeId;
}

const DEFAULT_HEADGEAR_CYCLE: readonly NpcHeadgearId[] = ["none", "straw_hat", "goggles", "scarf", "apron"];
const DEFAULT_PROP_CYCLE: readonly NpcHandPropId[] = [
  "ledger",
  "calipers",
  "teacup",
  "scroll",
  "wrench",
  "lantern",
];

function resolveDefaultAccessories(
  anchor: NpcVisualAnchor,
  seed: number,
  actIdx: number,
): { headgear: NpcHeadgearId; handProp: NpcHandPropId; idleRecipe: NpcIdleRecipeId } {
  const headgear: NpcHeadgearId =
    anchor.headgear ??
    (anchor.sprite === "ferryman"
      ? "straw_hat"
      : anchor.sprite === "optician"
        ? "goggles"
        : anchor.sprite === "carver" || anchor.sprite === "forgesmith"
          ? "apron"
          : anchor.sprite === "sampler"
            ? "scarf"
            : DEFAULT_HEADGEAR_CYCLE[(Math.floor(seed * 41) + actIdx) % DEFAULT_HEADGEAR_CYCLE.length]!);

  const handProp: NpcHandPropId =
    anchor.handProp ??
    (anchor.sprite === "sampler"
      ? "teacup"
      : anchor.sprite === "watchkeeper"
        ? "lantern"
        : anchor.sprite === "optician"
          ? "calipers"
          : anchor.sprite === "forgesmith" || anchor.sprite === "patcher"
            ? "wrench"
            : anchor.sprite === "scholar_down_idle" || anchor.sprite === "scholar_notes"
              ? "scroll"
              : DEFAULT_PROP_CYCLE[(Math.floor(seed * 53) + actIdx) % DEFAULT_PROP_CYCLE.length]!);

  const idleRecipe: NpcIdleRecipeId =
    anchor.idleRecipe ??
    (handProp === "teacup"
      ? "tea"
      : handProp === "ledger" || handProp === "scroll"
        ? "read"
        : handProp === "wrench"
          ? "forge"
          : handProp === "lantern"
            ? "watch"
            : "inspect");

  return { headgear, handProp, idleRecipe };
}

/**
 * Guarantees distinct artisan attire, headgear, and handheld tools across every Enclave
 * with pure `hash(stationId)` phase seeds (decoupled from catalog array index!).
 */
export function resolveNpcAppearances(anchors: readonly NpcVisualAnchor[]): ResolvedNpcAppearance[] {
  const actUsedVariants = new Map<number, Set<number>>();
  const actSpriteCount = new Map<string, number>();
  const globalSpriteCount = new Map<string, number>();
  const actOrderCount = new Map<number, number>();
  const paletteCount = NPC_OUTFIT_PALETTES.length;

  return anchors.map((anchor) => {
    let actSet = actUsedVariants.get(anchor.act);
    if (!actSet) {
      actSet = new Set<number>();
      actUsedVariants.set(anchor.act, actSet);
    }
    const actIdx = actOrderCount.get(anchor.act) ?? 0;
    actOrderCount.set(anchor.act, actIdx + 1);

    const actSpriteKey = `${anchor.act}:${anchor.sprite}`;
    const sameActSeen = actSpriteCount.get(actSpriteKey) ?? 0;
    actSpriteCount.set(actSpriteKey, sameActSeen + 1);

    const globalSeen = globalSpriteCount.get(anchor.sprite) ?? 0;
    globalSpriteCount.set(anchor.sprite, globalSeen + 1);

    const seed = hashNpcStationSeed(anchor.stationId);
    const blinkSeed = hashNpcStationSeed(`${anchor.stationId}:blink`);
    const recipeSeed = hashNpcStationSeed(`${anchor.stationId}:recipe`);
    const explicit = anchor.variant ?? anchor.variantId;
    let chosen: number;
    if (explicit !== undefined) {
      chosen = ((Math.trunc(explicit) % paletteCount) + paletteCount) % paletteCount;
      if (sameActSeen > 0 && actSet.has(chosen)) {
        for (let step = 1; step < paletteCount; step++) {
          const cand = (chosen + step) % paletteCount;
          if (!actSet.has(cand)) {
            chosen = cand;
            break;
          }
        }
      }
    } else if (globalSeen === 0 && !actSet.has(0)) {
      chosen = 0;
    } else {
      const start = 1 + ((Math.floor(seed * 97) + globalSeen * 3 + anchor.act) % (paletteCount - 1));
      chosen = start;
      for (let step = 0; step < paletteCount; step++) {
        const cand = step === paletteCount - 1 ? 0 : 1 + ((start - 1 + step) % (paletteCount - 1));
        if (!actSet.has(cand)) {
          chosen = cand;
          break;
        }
      }
    }
    actSet.add(chosen);

    const mirror = anchor.mirror !== undefined ? anchor.mirror : sameActSeen % 2 === 1;
    const { headgear, handProp, idleRecipe } = resolveDefaultAccessories(anchor, seed, actIdx);
    return {
      variantIndex: chosen,
      palette: NPC_OUTFIT_PALETTES[chosen]!,
      mirror,
      phaseSeed: seed * 17.31,
      breathSeed: seed,
      blinkSeed,
      recipeSeed,
      headgear,
      handProp,
      idleRecipe,
    };
  });
}

export interface SpriteSheetMetrics {
  readonly sheet: "companions" | "workshops";
  readonly width: number;
  readonly height: number;
  readonly rect: Rect;
}

const WORKSHOP_SPRITES = new Set<string>([
  "carver",
  "optician",
  "sampler",
  "timekeeper",
  "forgesmith",
  "ferryman",
  "harbormaster",
  "watchkeeper",
]);

const WORKSHOP_EMOTES = new Set<string>(["probe", "scale", "game", "ferry", "alert", "book"]);

export function isWorkshopNpcSprite(id: NpcSpriteId): id is WorkshopNpcSprite {
  return WORKSHOP_SPRITES.has(id);
}

export function isWorkshopNpcEmote(id: NpcEmoteId): id is WorkshopEmoteId {
  return WORKSHOP_EMOTES.has(id);
}

export function npcSpriteMetrics(id: NpcSpriteId): SpriteSheetMetrics {
  if (isWorkshopNpcSprite(id)) {
    const f = workshops.frames[id];
    return { sheet: "workshops", width: f.width, height: f.height, rect: f.rect };
  }
  const f = companions.frames[id];
  return { sheet: "companions", width: f.width, height: f.height, rect: f.rect };
}

export function npcEmoteMetrics(id: NpcEmoteId): SpriteSheetMetrics {
  if (isWorkshopNpcEmote(id)) {
    const f = workshops.frames[id];
    return { sheet: "workshops", width: f.width, height: f.height, rect: f.rect };
  }
  const f = companions.frames[id];
  return { sheet: "companions", width: f.width, height: f.height, rect: f.rect };
}

export function resolveLiveAnchorCoord(
  anchor: NpcVisualAnchor,
  shiba?: ShibaCompanionFrame | null,
): { x: number; z: number; y: number } {
  if (anchor.stationId === SHIBA_STATION_ID && shiba) {
    return { x: shiba.x, z: shiba.z, y: shiba.y };
  }
  const dry = sanitizeNpcDryCoord(anchor.x, anchor.z);
  return { x: dry.x, z: dry.z, y: anchor.y ?? height(dry.x, dry.z) };
}

export function npcGroundY(anchor: NpcVisualAnchor, shiba?: ShibaCompanionFrame | null): number {
  return resolveLiveAnchorCoord(anchor, shiba).y;
}

function isNpcWetOrPool(x: number, z: number): boolean {
  return wet(x, z) || (x > 1.65 && x < 7.15 && z > -0.75 && z < 4.35);
}

function sanitizeNpcDryCoord(x: number, z: number): { x: number; z: number } {
  if (!isNpcWetOrPool(x, z)) return { x, z };
  for (let r = 0.3; r <= 2.4; r += 0.3) {
    for (let i = 0; i < 16; i++) {
      // Prefer south/east boardwalk directions first
      const ang = Math.PI * 0.5 + (i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 8);
      const nx = Number((x + Math.cos(ang) * r).toFixed(3));
      const nz = Number((z + Math.sin(ang) * r).toFixed(3));
      if (!isNpcWetOrPool(nx, nz)) return { x: nx, z: nz };
    }
  }
  return { x, z };
}

export function npcFeetProjected(anchor: NpcVisualAnchor, shiba?: ShibaCompanionFrame | null): Point {
  const pos = resolveLiveAnchorCoord(anchor, shiba);
  return point(pos.x, pos.z * sin - pos.y * cos);
}

export function npcHeadProjected(anchor: NpcVisualAnchor, shiba?: ShibaCompanionFrame | null): Point {
  const pos = resolveLiveAnchorCoord(anchor, shiba);
  const body = npcSpriteMetrics(anchor.sprite);
  const emote = npcEmoteMetrics(anchor.emote);
  const bodyH = anchor.stationId === SHIBA_STATION_ID ? 0.52 : body.height;
  const totalRise = bodyH + 0.14 + emote.height * 1.12;
  return point(pos.x, pos.z * sin - pos.y * cos - totalRise);
}

export function npcScreenAnchor(
  anchor: NpcVisualAnchor,
  view: View,
  shiba?: ShibaCompanionFrame | null,
): { x: number; y: number; feetY: number; visible: boolean } {
  const head = npcHeadProjected(anchor, shiba);
  const feet = npcFeetProjected(anchor, shiba);
  const x = (head.x - view.x) * view.z;
  const y = (head.y - view.y) * view.z;
  const feetY = (feet.y - view.y) * view.z;
  const visible = x >= -64 && x <= view.w + 64 && feetY >= -32 && y <= view.h + 64;
  return { x, y, feetY, visible };
}

export interface NpcMotionInput {
  readonly idSeed: number;
  readonly distMetres: number;
  readonly hovered: boolean;
  readonly active: boolean;
  readonly reaction?: NpcReactionMode;
  readonly time: number;
  readonly since?: number;
  readonly reducedMotion?: boolean;
  readonly suppressed?: boolean;
  readonly emoteAtRest?: boolean;
}

export interface NpcMotionSample {
  readonly breathTexels: number;
  readonly idleStepTexels: number;
  readonly idleLeanRad: number;
  readonly hopMetres: number;
  readonly bubbleScale: number;
  readonly bubbleBobMetres: number;
  readonly bubbleOpacity: number;
}

/**
 * Pure 76-texel/m deterministic NPC breathing & relaxed living-idle evaluator:
 * - Calm 3.4s period 1px upper-body breathing (staggered per station, feet planted at y=0).
 * - 6.8s relaxed idle recipe (2.4s quiet -> 1.2s subtle artisan micro-lean/perk -> 3.2s quiet).
 * - Strictly independent of `night`/`dusk` to guarantee 0.0px Porcelain/Basalt depth-buffer lock.
 */
export function evaluateNpcMotion(input: NpcMotionInput): NpcMotionSample {
  const reduced = Boolean(input.reducedMotion);
  const breathTexels =
    reduced || input.time <= 0
      ? 0
      : Math.round(0.5 + 0.5 * Math.sin((input.time * 2 * Math.PI) / 3.4 + input.idSeed * 2.39996));
  const cyclePos = reduced || input.time <= 0 ? 0 : (input.time + input.idSeed * 1.93) % 6.8;
  const inGesture = !reduced && input.time > 0 && cyclePos >= 2.4 && cyclePos < 3.6;
  const gestureWave = inGesture ? Math.sin(((cyclePos - 2.4) / 1.2) * Math.PI) : 0;
  const idleStepTexels = inGesture && gestureWave > 0.58 ? 1 : 0;
  // Pixel-purity rule: strictly zero Z-axis continuous rotation (`idleLeanRad === 0`).
  const idleLeanRad = 0;

  const elapsed = Math.max(0, input.time - (input.since ?? 0));
  const excited = input.reaction === "celebrate" || input.reaction === "alarm";
  const hopTexels =
    !reduced && excited && elapsed < 0.72
      ? Math.round(Math.max(0, Math.sin((elapsed / 0.72) * Math.PI * 2)) * 3)
      : 0;
  const hopMetres = hopTexels / CHAR_TEXELS_PER_METRE;

  if (input.suppressed) {
    return {
      breathTexels,
      idleStepTexels,
      idleLeanRad,
      hopMetres,
      bubbleScale: 0,
      bubbleBobMetres: 0,
      bubbleOpacity: 0,
    };
  }

  const near = input.distMetres <= 2.8;
  const showAtRest = input.emoteAtRest ?? true;
  if (!showAtRest && !near && !input.hovered && !input.active && !excited) {
    return {
      breathTexels,
      idleStepTexels,
      idleLeanRad,
      hopMetres,
      bubbleScale: 0,
      bubbleBobMetres: 0,
      bubbleOpacity: 0,
    };
  }

  const pop =
    !reduced && (input.hovered || input.active || excited) && elapsed < 0.28
      ? Math.sin((elapsed / 0.28) * Math.PI) * 0.14
      : 0;
  const baseScale = input.active || excited ? 1.18 : input.hovered ? 1.14 : near ? 1.06 : 0.9;
  const bob = reduced ? 0 : 0.018 * Math.sin(input.time * 2.15 + input.idSeed * 0.91);
  const opacity = input.hovered || input.active || near || excited ? 1 : 0.88;

  return {
    breathTexels,
    idleStepTexels,
    idleLeanRad,
    hopMetres,
    bubbleScale: baseScale + pop + gestureWave * 0.035,
    bubbleBobMetres: bob + pop * 0.22 + (idleStepTexels * 0.5) / CHAR_TEXELS_PER_METRE,
    bubbleOpacity: opacity,
  };
}

export function nearestNpcStation(
  heroX: number,
  heroZ: number,
  anchors: readonly NpcVisualAnchor[],
  maxRadiusMetres = 2.8,
  shiba?: ShibaCompanionFrame | null,
): NpcVisualAnchor | null {
  let best: NpcVisualAnchor | null = null;
  let bestDist = maxRadiusMetres;
  for (const anchor of anchors) {
    const pos = resolveLiveAnchorCoord(anchor, shiba);
    const d = Math.hypot(heroX - pos.x, heroZ - pos.z);
    if (d <= bestDist) {
      bestDist = d;
      best = anchor;
    }
  }
  return best;
}

export function pickNpcStationAt(
  hit: Point,
  anchors: readonly NpcVisualAnchor[],
  walkers?: readonly Point[],
  shiba?: ShibaCompanionFrame | null,
): NpcVisualAnchor | null {
  let picked: NpcVisualAnchor | null = null;
  let pickedDepth = -Infinity;
  for (const anchor of anchors) {
    const pos = resolveLiveAnchorCoord(anchor, shiba);
    const feet = point(pos.x, pos.z * sin - pos.y * cos);
    const body = npcSpriteMetrics(anchor.sprite);
    const emote = npcEmoteMetrics(anchor.emote);
    const bodyH = anchor.stationId === SHIBA_STATION_ID ? 0.52 : body.height;
    const bodyW = anchor.stationId === SHIBA_STATION_ID ? 0.61 : body.width;
    const dxM = Math.abs(hit.x - feet.x) / UNIT;
    const riseM = (feet.y - hit.y) / UNIT;
    const halfW = Math.max(0.32, bodyW * 0.54);
    const topM = bodyH + 0.16 + emote.height * 1.18;
    if (dxM > halfW || riseM < -0.04 || riseM > topM) continue;
    if (
      walkers &&
      riseM > bodyH &&
      bubbleSpace(walkers, pos.x, south(feet) - bodyH - 0.075, emote.width, emote.height) < 0.1
    ) {
      continue;
    }
    if (feet.y >= pickedDepth) {
      pickedDepth = feet.y;
      picked = anchor;
    }
  }
  return picked;
}

const npcSteadyPCF = `#include <shadowmap_pars_fragment>
#if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_BASIC) && !defined(getShadow)
float npcTownShadow(sampler2D depths, vec2 size, float intensity, float bias, float radius, vec4 coord){
 vec3 p=coord.xyz/coord.w;
 if(any(lessThan(p,vec3(0.))) || any(greaterThan(p,vec3(1.))))return 1.;
 float light=0.;
 for(int i=0;i<5;i++){
  float angle=float(i)*2.39996323;
  vec2 offset=sqrt((float(i)+.5)/5.)*vec2(cos(angle),sin(angle));
  vec2 xy=p.xy*size-.5+radius*offset;
  ivec2 lo=ivec2(floor(xy));
  vec2 uv=fract(xy);
  vec4 z=vec4(texelFetch(depths,lo,0).r,texelFetchOffset(depths,lo,0,ivec2(1,0)).r,
              texelFetchOffset(depths,lo,0,ivec2(0,1)).r,texelFetchOffset(depths,lo,0,ivec2(1,1)).r);
  vec4 lit=clamp((z-(p.z+bias))*77800.+.5,0.,1.);
  light+=mix(mix(lit.x,lit.y,uv.x),mix(lit.z,lit.w,uv.x),uv.y);
 }
 return mix(1.,light*.2,intensity);
}
#define getShadow npcTownShadow
#endif
`;

function createInstancedPaperdollGeometry(): T.BufferGeometry {
  const g = new T.PlaneGeometry(1, 1, 4, 6).translate(0, 0.5, 0);
  g.name = "npc:paperdoll-instanced";
  const pos = g.getAttribute("position");
  const normal = g.getAttribute("normal");
  const vec = new T.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const bx = pos.getX(i);
    const by = pos.getY(i);
    const zDepth = 0.042 * (1 - 4 * bx * bx) * Math.sin(Math.min(1, Math.max(0, by)) * Math.PI);
    pos.setZ(i, zDepth);
    vec.set(1.15 * bx, 0.63 * (by - 0.43), 1).normalize();
    normal.setXYZ(i, vec.x, vec.y, vec.z);
  }
  pos.needsUpdate = normal.needsUpdate = true;
  return g;
}

function makeInstancedPaperdollMaterials(
  k: Kit,
  atlasTex: T.DataTexture,
  lampTexUniform: { value: T.DataTexture },
): {
  bodyMat: T.MeshLambertMaterial;
  depthMat: T.MeshDepthMaterial;
} {
  const bodyMat = new T.MeshLambertMaterial({
    map: atlasTex,
    side: T.DoubleSide,
    depthWrite: true,
    depthTest: true,
    alphaTest: 0.46,
  });
  bodyMat.customProgramCacheKey = () => "npc-hd2d-paperdoll-instanced-v1";
  bodyMat.onBeforeCompile = (s) => {
    s.uniforms.dusk = k.env.dusk;
    s.uniforms.townGrid = k.env.townGrid;
    s.uniforms.townOrigin = k.env.townOrigin;
    s.uniforms.townLamps = lampTexUniform;
    s.uniforms.lampTime = k.env.t;
    s.uniforms.lampNight = k.env.dusk;

    s.vertexShader =
      "attribute vec4 aAtlasRect;\nattribute float aFrameIndex;\nvarying vec2 vNpcLocalUv;\nvarying vec2 vNpcAtlasUv;\nvarying vec3 lampPoint;\nuniform vec4 townGrid,townOrigin;\n" +
      s.vertexShader
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
           vNpcLocalUv=uv;
           vNpcAtlasUv=aAtlasRect.xy+vec2((uv.x+aFrameIndex)*aAtlasRect.z,uv.y*aAtlasRect.w);`,
        )
        .replace(
          "#include <normal_vertex>",
          `#include <normal_vertex>
           vNormal=normalize(mix(vec3(0.,0.,1.),vNormal,.36));`,
        )
        .replace(
          "#include <shadowmap_vertex>",
          `#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
             vec3 npcSunNormal=inverseTransformDirection(transformedNormal,viewMatrix);
             if ((directionalShadowMatrix[0]*vec4(npcSunNormal,0.)).z>0.) npcSunNormal=-npcSunNormal;
             transformedNormal=mat3(viewMatrix)*npcSunNormal;
           #endif
           #include <shadowmap_vertex>`,
        )
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
           #ifdef USE_INSTANCING
             vec3 npcWorldPos=(modelMatrix*instanceMatrix*vec4(transformed,1.)).xyz;
           #else
             vec3 npcWorldPos=(modelMatrix*vec4(transformed,1.)).xyz;
           #endif
           lampPoint=npcWorldPos;
           if(townOrigin.z>0.){
             vec2 npcProj=(mat3(viewMatrix)*npcWorldPos).xy*townGrid.xy+townGrid.zw;
             gl_Position.xy=(round(npcProj*256.)/256.+townOrigin.xy)*townOrigin.zw;
           }`,
        );

    const mapped = spriteShader(s.fragmentShader).replace(
      "diffuseColor*=cutout(spriteAt(map,vMapUv));",
      "diffuseColor*=cutout(spriteAt(map,vNpcAtlasUv));",
    );

    s.fragmentShader =
      `uniform float dusk;\nvarying vec2 vNpcLocalUv;\nvarying vec2 vNpcAtlasUv;\n${lampUniforms}\n` +
      mapped
        .replace("#include <shadowmap_pars_fragment>", npcSteadyPCF)
        .replace("#include <lights_fragment_begin>", lambertLamps)
        .replace(
          "#include <opaque_fragment>",
          `
          float footAO=mix(.66,1.,smoothstep(0.,.20,vNpcLocalUv.y));
          float sunRim=smoothstep(.45,.96,vNpcLocalUv.y)*(1.-smoothstep(.06,.88,vNpcLocalUv.x))*(1.-dusk*.80);
          vec3 skyBounce=diffuseColor.rgb*mix(vec3(.22,.19,.16),vec3(.16,.20,.28),dusk);
          outgoingLight=(outgoingLight*.96+skyBounce)*footAO+diffuseColor.rgb*vec3(.38,.25,.12)*sunRim;
          outgoingLight/=1.+.50*max(vec3(0.),outgoingLight-.86);
          float catchSpec=min(diffuseColor.r,min(diffuseColor.g,diffuseColor.b));
          outgoingLight+=vec3(.52*smoothstep(.94,.999,catchSpec));
          outgoingLight=max(outgoingLight,mix(vec3(.020,.017,.018),vec3(.015,.018,.026),dusk));
          #include <opaque_fragment>
          gl_FragColor.a=1.;`,
        );
  };

  const depthMat = new T.MeshDepthMaterial({
    depthPacking: T.RGBADepthPacking,
    side: T.DoubleSide,
    map: atlasTex,
    alphaTest: 0.46,
  });
  depthMat.customProgramCacheKey = () => "npc-paperdoll-instanced-depth-v1";
  depthMat.onBeforeCompile = (s) => {
    s.vertexShader =
      "attribute vec4 aAtlasRect;\nattribute float aFrameIndex;\nvarying vec2 vNpcAtlasUv;\n" +
      s.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
         vNpcAtlasUv=aAtlasRect.xy+vec2((uv.x+aFrameIndex)*aAtlasRect.z,uv.y*aAtlasRect.w);`,
      );
    s.fragmentShader =
      "varying vec2 vNpcAtlasUv;\n" +
      spriteShader(s.fragmentShader).replace(
        "diffuseColor*=cutout(spriteAt(map,vMapUv));",
        "diffuseColor.a*=spriteAt(map,vNpcAtlasUv).a;",
      );
  };

  return { bodyMat, depthMat };
}

function makeInstancedBubbleMaterial(map: T.Texture): T.MeshBasicMaterial {
  const mat = new T.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });
  mat.customProgramCacheKey = () => "npc-emote-bubble-instanced-v1";
  mat.onBeforeCompile = (s) => {
    s.vertexShader =
      "attribute vec4 aBubbleRect;\nattribute float aBubbleOpacity;\nvarying vec2 vBubbleUv;\nvarying float vBubbleAlpha;\n" +
      s.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
         vBubbleUv=aBubbleRect.xy+uv*aBubbleRect.zw;
         vBubbleAlpha=aBubbleOpacity;`,
      );
    s.fragmentShader =
      "varying vec2 vBubbleUv;\nvarying float vBubbleAlpha;\n" +
      spriteShader(s.fragmentShader).replace(
        "diffuseColor*=cutout(spriteAt(map,vMapUv));",
        "diffuseColor*=cutout(spriteAt(map,vBubbleUv));\ndiffuseColor.a*=vBubbleAlpha;",
      );
  };
  return mat;
}

export interface NpcStationsRuntimeHooks {
  readonly activeStationId?: () => string | null;
  readonly hoveredStationId?: () => string | null;
  readonly reactionFor?: (stationId: string) => NpcReactionMode | undefined;
}

const appearanceCache2D = new WeakMap<readonly NpcVisualAnchor[], ResolvedNpcAppearance[]>();

export function drawNpcStations2D(
  g: CanvasRenderingContext2D,
  sheets: {
    companions: HTMLImageElement | HTMLCanvasElement;
    workshops: HTMLImageElement | HTMLCanvasElement;
  },
  anchors: readonly NpcVisualAnchor[],
  opts: {
    hero: Point;
    walkers: readonly Point[];
    time: number;
    reduced?: boolean;
    suppressed?: boolean;
    hoveredStationId?: string | null;
    activeStationId?: string | null;
    shiba?: ShibaCompanionFrame | null;
  },
): void {
  const rise = cos / sin;
  let appearances = appearanceCache2D.get(anchors);
  if (!appearances) {
    appearances = resolveNpcAppearances(anchors);
    appearanceCache2D.set(anchors, appearances);
  }
  const hx = east(opts.hero);
  const hz = south(opts.hero);
  for (let idx = 0; idx < anchors.length; idx++) {
    const anchor = anchors[idx]!;
    const appearance = appearances[idx]!;
    const pos = resolveLiveAnchorCoord(anchor, opts.shiba);
    const footZ = pos.z - pos.y * rise;
    const body = npcSpriteMetrics(anchor.sprite);
    const emote = npcEmoteMetrics(anchor.emote);
    const bodyH = anchor.stationId === SHIBA_STATION_ID ? 0.52 : body.height;

    const sample = evaluateNpcMotion({
      idSeed: appearance.phaseSeed,
      distMetres: Math.hypot(hx - pos.x, hz - pos.z),
      hovered: opts.hoveredStationId === anchor.stationId,
      active: opts.activeStationId === anchor.stationId,
      time: opts.time,
      reducedMotion: Boolean(opts.reduced),
      suppressed: Boolean(opts.suppressed),
      ...(anchor.emoteAtRest !== undefined ? { emoteAtRest: anchor.emoteAtRest } : {}),
    });

    if (!anchor.existingBody) {
      const sheet = body.sheet === "workshops" ? sheets.workshops : sheets.companions;
      g.save();
      g.translate(pos.x, footZ);
      g.scale(appearance.mirror ? -1 : 1, 1 / sin);
      g.drawImage(sheet, ...body.rect, -body.width / 2, -body.height, body.width, body.height);
      g.restore();
    }

    if (sample.bubbleScale <= 0.01) continue;

    const bubbleFoot = pos.z - (bodyH + pos.y * cos + 0.08 + sample.bubbleBobMetres) / sin;
    const clear = bubbleSpace(opts.walkers, pos.x, bubbleFoot * sin, emote.width, emote.height);
    if (clear <= 0.05) continue;
    const sheet = emote.sheet === "workshops" ? sheets.workshops : sheets.companions;
    const s = sample.bubbleScale;
    g.save();
    g.globalAlpha = sample.bubbleOpacity * clear;
    g.translate(pos.x, bubbleFoot);
    g.scale(s, s / sin);
    g.drawImage(sheet, ...emote.rect, -emote.width / 2, -emote.height, emote.width, emote.height);
    g.restore();
  }
}

export interface DynamicNpcStationRig {
  setAnchors(next: readonly NpcVisualAnchor[]): void;
  dispose(): void;
}

function encodeReaction(r: NpcReactionMode | undefined): number {
  if (r === "celebrate") return 1;
  if (r === "alarm") return 2;
  if (r === "active") return 3;
  if (r === "nearby") return 4;
  return 0;
}

interface BubblePool {
  readonly mesh: T.InstancedMesh;
  readonly geo: T.BufferGeometry;
  readonly mat: T.MeshBasicMaterial;
  readonly rectAttr: T.InstancedBufferAttribute;
  readonly opacityAttr: T.InstancedBufferAttribute;
  readonly rectBuf: Float32Array;
  readonly opacityBuf: Float32Array;
  count: number;
}

function createBubblePool(map: T.Texture, capacity: number): BubblePool {
  const geo = new T.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const rectBuf = new Float32Array(capacity * 4);
  const opacityBuf = new Float32Array(capacity);
  const rectAttr = new T.InstancedBufferAttribute(rectBuf, 4);
  const opacityAttr = new T.InstancedBufferAttribute(opacityBuf, 1);
  rectAttr.setUsage(T.DynamicDrawUsage);
  opacityAttr.setUsage(T.DynamicDrawUsage);
  geo.setAttribute("aBubbleRect", rectAttr);
  geo.setAttribute("aBubbleOpacity", opacityAttr);
  const mat = makeInstancedBubbleMaterial(map);
  const mesh = new T.InstancedMesh(geo, mat, capacity);
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.count = 0;
  return { mesh, geo, mat, rectAttr, opacityAttr, rectBuf, opacityBuf, count: 0 };
}

/**
 * Dynamic Three.js Group-backed NPC station rig that supports both initial mount options
 * and post-mount `stage.setNpcAnchors(anchors)` updates with zero WebGL context rebuild.
 * Packs all paperdoll bodies into ONE shared DataTexture atlas + InstancedMesh, contact discs
 * into ONE static InstancedMesh, emote bubbles into <= 2 InstancedMeshes, and rings into ONE InstancedMesh.
 */
export function createDynamicNpcStationRig(
  k: Kit,
  sheets: { companions: HTMLImageElement; workshops: HTMLImageElement },
  hooks?: NpcStationsRuntimeHooks,
): DynamicNpcStationRig {
  const compTex = k.sheetTexture(sheets.companions, "companions");
  const workTex = k.sheetTexture(sheets.workshops, "workshops");
  const lampTexUniform = { value: k.getLampTextureOrFallback() };
  let lampsBaked: ReturnType<typeof lanternGrid> | null = null;
  const fallbackShibaClock = createShibaClock();

  // Soft pixel-snapped ground contact shadow disc (depthWrite: false in airGroup -> 0.0px FBO depth lock).
  const contactMat = createContactOvalMaterial(0.68);

  const solidGroup = new T.Group();
  const airGroup = new T.Group();
  k.solid.add(solidGroup);
  k.air.add(airGroup);

  type Entry = {
    anchor: NpcVisualAnchor;
    appearance: ResolvedNpcAppearance;
    baseY: number;
    bodyInfo: SpriteSheetMetrics;
    emoteInfo: SpriteSheetMetrics;
    emoteUv: readonly [number, number, number, number];
    bodySlot: number;
    stripWidthM: number;
    stripHeightM: number;
    lastFrame: number;
    lastHop: number;
    prevStateBits: number;
    since: number;
    wasNearHero: boolean;
    waveStartTime: number;
  };

  let entries: Entry[] = [];
  let stationLamps: T.PointLight[] = [];
  let bodyMesh: T.InstancedMesh | null = null;
  let bodyGeo: T.BufferGeometry | null = null;
  let bodyMat: T.MeshLambertMaterial | null = null;
  let depthMat: T.MeshDepthMaterial | null = null;
  let atlasTex: T.DataTexture | null = null;
  let frameAttr: T.InstancedBufferAttribute | null = null;
  let frameBuf: Float32Array | null = null;
  let contactMesh: T.InstancedMesh | null = null;
  let compPool: BubblePool | null = null;
  let workPool: BubblePool | null = null;
  let ringMesh: T.InstancedMesh | null = null;
  let ringMat: T.MeshBasicMaterial | null = null;
  let auraMesh: T.InstancedMesh | null = null;
  let auraMat: T.MeshBasicMaterial | null = null;

  const bodyQuat = new T.Quaternion().setFromEuler(new T.Euler(-incline, 0, 0));
  const ringQuat = new T.Quaternion().setFromEuler(new T.Euler(-Math.PI / 2, 0, 0));
  const scratchMat = new T.Matrix4();
  const scratchPos = new T.Vector3();
  const scratchScale = new T.Vector3();
  const scratchColor = new T.Color();
  const ringHexes: number[] = [];

  function removeStationLamps(): boolean {
    if (!stationLamps.length) return false;
    const owned = new Set(stationLamps);
    for (let i = k.lamps.length - 1; i >= 0; i--) {
      if (owned.has(k.lamps[i]!)) k.lamps.splice(i, 1);
    }
    stationLamps = [];
    return true;
  }

  function clearEntries() {
    solidGroup.clear();
    airGroup.clear();
    bodyMesh?.dispose();
    bodyGeo?.dispose();
    bodyMat?.dispose();
    depthMat?.dispose();
    atlasTex?.dispose();
    contactMesh?.dispose();
    if (compPool) {
      compPool.mesh.dispose();
      compPool.geo.dispose();
      compPool.mat.dispose();
    }
    if (workPool) {
      workPool.mesh.dispose();
      workPool.geo.dispose();
      workPool.mat.dispose();
    }
    ringMesh?.dispose();
    ringMat?.dispose();
    auraMesh?.dispose();
    auraMat?.dispose();
    bodyMesh = null;
    bodyGeo = null;
    bodyMat = null;
    depthMat = null;
    atlasTex = null;
    frameAttr = null;
    frameBuf = null;
    contactMesh = null;
    compPool = null;
    workPool = null;
    ringMesh = null;
    ringMat = null;
    auraMesh = null;
    auraMat = null;
    entries = [];
    if (removeStationLamps()) {
      k.refreshLanterns();
      lampsBaked?.rebuild(k.lamps);
    }
  }

  function setAnchors(next: readonly NpcVisualAnchor[]) {
    clearEntries();
    if (!next.length) return;
    const appearances = resolveNpcAppearances(next);
    const strips: ReturnType<typeof buildNpcPaperdollPixels>[] = [];
    let compCap = 0;
    let workCap = 0;

    entries = next.map((rawAnchor, idx) => {
      const appearance = appearances[idx]!;
      const dry = sanitizeNpcDryCoord(rawAnchor.x, rawAnchor.z);
      const anchor = dry.x === rawAnchor.x && dry.z === rawAnchor.z ? rawAnchor : { ...rawAnchor, ...dry };
      const baseY = npcGroundY(anchor);
      const bodyInfo = npcSpriteMetrics(anchor.sprite);
      const emoteInfo = npcEmoteMetrics(anchor.emote);
      const atlasW = emoteInfo.sheet === "workshops" ? workshops.width : companions.width;
      const atlasH = emoteInfo.sheet === "workshops" ? workshops.height : companions.height;
      const [rx, ry, rw, rh] = emoteInfo.rect;
      const emoteUv: readonly [number, number, number, number] = [
        rx / atlasW,
        1 - (ry + rh) / atlasH,
        rw / atlasW,
        rh / atlasH,
      ];
      if (emoteInfo.sheet === "workshops") workCap++;
      else compCap++;

      let bodySlot = -1;
      let stripWidthM = bodyInfo.width;
      let stripHeightM = bodyInfo.height;
      if (!anchor.existingBody) {
        const built = buildNpcPaperdollPixels({
          source: bodyInfo.sheet === "workshops" ? sheets.workshops : sheets.companions,
          rect: bodyInfo.rect,
          mirror: appearance.mirror,
          dye: appearance.palette,
          headgear: appearance.headgear,
          handProp: appearance.handProp,
          recipe: appearance.idleRecipe,
        });
        bodySlot = strips.length;
        strips.push(built);
        stripWidthM = built.widthMetres;
        stripHeightM = built.heightMetres;

        if (
          isWorkshopNpcSprite(anchor.sprite) &&
          (anchor.sprite === "watchkeeper" || anchor.sprite === "ferryman")
        ) {
          const high = anchor.sprite === "watchkeeper";
          const hand = attachment(
            anchor.sprite,
            workshops.frames[anchor.sprite].rect[2] / 2 + (high ? -25 : 18),
            high ? 42 : 16,
          );
          const lamp = new T.PointLight(high ? 0xffb659 : 0x47ecec, 0, 1.55, 1.33);
          lamp.position.set(
            anchor.x + hand.x * (appearance.mirror ? -1 : 1),
            baseY + hand.y + 0.195,
            anchor.z + hand.z + 0.105,
          );
          lamp.userData.carried = true;
          lamp.userData.stationOwned = true;
          k.lamps.push(lamp);
          stationLamps.push(lamp);
        }
      }

      return {
        anchor,
        appearance,
        baseY,
        bodyInfo,
        emoteInfo,
        emoteUv,
        bodySlot,
        stripWidthM,
        stripHeightM,
        lastFrame: -1,
        lastHop: 0,
        prevStateBits: -1,
        since: 0,
        wasNearHero: false,
        waveStartTime: -99,
      };
    });

    if (stationLamps.length > 0) {
      k.refreshLanterns();
      lampsBaked?.rebuild(k.lamps);
      // Station-owned carried lamp auras live inside airGroup so setAnchors([]) removes them cleanly.
      auraMat = new T.MeshBasicMaterial({
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
        opacity: 0,
      });
      auraMat.customProgramCacheKey = () => "cape-halo-v1";
      auraMat.onBeforeCompile = (s) => {
        s.vertexShader = `varying vec2 delta;\n${s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n delta=2.*position.xy;")}`;
        s.fragmentShader = `varying vec2 delta;\n${s.fragmentShader.replace(
          "#include <opaque_fragment>",
          `
    float d=dot(delta,delta);
    diffuseColor.a*=(.187*exp(-4.7*d)+.28*exp(-19.*d)+.94*exp(-88.*d))*(1.-smoothstep(.7,1.,d));
    #include <opaque_fragment>`,
        )}`;
      };
      auraMesh = new T.InstancedMesh(k.plane, auraMat, stationLamps.length);
      auraMesh.instanceMatrix.setUsage(T.StaticDrawUsage);
      auraMesh.frustumCulled = false;
      for (let li = 0; li < stationLamps.length; li++) {
        const lamp = stationLamps[li]!;
        scratchPos.set(lamp.position.x, lamp.position.y - 0.132, lamp.position.z + 0.169);
        scratchMat.compose(scratchPos, bodyQuat, scratchScale.set(1.352, 1.352, 1));
        auraMesh.setMatrixAt(li, scratchMat);
        auraMesh.setColorAt(li, scratchColor.copy(lamp.color));
      }
      auraMesh.instanceMatrix.needsUpdate = true;
      if (auraMesh.instanceColor) auraMesh.instanceColor.needsUpdate = true;
      auraMesh.visible = false;
      airGroup.add(auraMesh);
    }

    if (strips.length > 0) {
      const packed = packPaperdollAtlas(strips);
      atlasTex = packed.texture;
      bodyGeo = createInstancedPaperdollGeometry();
      const rectData = new Float32Array(strips.length * 4);
      for (let i = 0; i < strips.length; i++) {
        const r = packed.rects[i]!;
        rectData[i * 4] = r.u0;
        rectData[i * 4 + 1] = r.v0;
        rectData[i * 4 + 2] = r.cellU;
        rectData[i * 4 + 3] = r.cellV;
      }
      frameBuf = new Float32Array(strips.length);
      frameAttr = new T.InstancedBufferAttribute(frameBuf, 1);
      frameAttr.setUsage(T.DynamicDrawUsage);
      bodyGeo.setAttribute("aAtlasRect", new T.InstancedBufferAttribute(rectData, 4));
      bodyGeo.setAttribute("aFrameIndex", frameAttr);

      const mats = makeInstancedPaperdollMaterials(k, atlasTex, lampTexUniform);
      bodyMat = mats.bodyMat;
      depthMat = mats.depthMat;
      bodyMesh = new T.InstancedMesh(bodyGeo, bodyMat, strips.length);
      bodyMesh.customDepthMaterial = depthMat;
      bodyMesh.instanceMatrix.setUsage(T.StaticDrawUsage);
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      bodyMesh.frustumCulled = false;

      contactMesh = new T.InstancedMesh(k.plane, contactMat, strips.length);
      contactMesh.instanceMatrix.setUsage(T.StaticDrawUsage);
      contactMesh.frustumCulled = false;
      const contactScale = scratchScale.set(28 / TEXELS_PER_METRE, 13 / TEXELS_PER_METRE, 1);

      for (const e of entries) {
        if (e.bodySlot < 0) continue;
        scratchPos.set(e.anchor.x, e.baseY, e.anchor.z);
        scratchMat.compose(scratchPos, bodyQuat, scratchScale.set(e.stripWidthM, e.stripHeightM, 1));
        bodyMesh.setMatrixAt(e.bodySlot, scratchMat);
        scratchPos.set(e.anchor.x, e.baseY + 0.014, e.anchor.z);
        scratchMat.compose(
          scratchPos,
          ringQuat,
          contactScale.set(28 / TEXELS_PER_METRE, 13 / TEXELS_PER_METRE, 1),
        );
        contactMesh.setMatrixAt(e.bodySlot, scratchMat);
      }
      bodyMesh.instanceMatrix.needsUpdate = true;
      contactMesh.instanceMatrix.needsUpdate = true;
      solidGroup.add(bodyMesh);
      airGroup.add(contactMesh);
    }

    if (compCap > 0) {
      compPool = createBubblePool(compTex, compCap);
      airGroup.add(compPool.mesh);
    }
    if (workCap > 0) {
      workPool = createBubblePool(workTex, workCap);
      airGroup.add(workPool.mesh);
    }

    ringMat = new T.MeshBasicMaterial({
      color: 0xffcf6e,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      depthTest: true,
    });
    ringMesh = new T.InstancedMesh(k.ring, ringMat, next.length);
    const ringTint = new T.Color(0xffffff);
    for (let i = 0; i < next.length; i++) ringMesh.setColorAt(i, ringTint);
    if (ringMesh.instanceColor) ringMesh.instanceColor.needsUpdate = true;
    ringMesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    ringMesh.frustumCulled = false;
    ringMesh.visible = false;
    ringMesh.count = 0;
    airGroup.add(ringMesh);
  }

  k.motion.push((frame) => {
    const { state, view, study, reduced } = frame;
    const sharedLamps = k.getLampTexture();
    if (sharedLamps) {
      lampTexUniform.value = sharedLamps;
    } else if (!lampsBaked) {
      lampsBaked = lanternGrid(k.lamps);
      lampTexUniform.value = lampsBaked.map;
    } else {
      lampsBaked.update();
      lampTexUniform.value = lampsBaked.map;
    }
    if (!entries.length) return;
    if (auraMesh && auraMat) {
      auraMat.opacity = frame.night ? 0.679 : 0;
      auraMesh.visible = frame.night;
    }

    const time = frame.ambientTime ?? state.time;
    const hero = state.residents[0]!;
    const hx = east(hero);
    const hz = south(hero);
    const hoveredId = hooks?.hoveredStationId?.() ?? null;
    const activeId = hooks?.activeStationId?.() ?? null;
    const shibaPose = frame.shiba ?? evaluateShibaCompanion(reduced ? 0 : time, hx, hz, fallbackShibaClock);

    const padM = 2.4;
    const viewL = east(view) - padM;
    const viewT = south(view) - padM;
    const viewR = east(view) + view.w / (view.z * UNIT) + padM;
    const viewB = south(view) + view.h / (view.z * UNIT) + padM;

    if (compPool) compPool.count = 0;
    if (workPool) workPool.count = 0;
    let ringCount = 0;
    let ringOpacityMax = 0;
    ringHexes.length = 0;
    let frameMinDirty = Infinity;
    let frameMaxDirty = -1;
    let matMinDirty = Infinity;
    let matMaxDirty = -1;

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]!;
      const { anchor, appearance, baseY, bodyInfo, emoteInfo } = e;
      const isShiba = anchor.stationId === SHIBA_STATION_ID;
      const effX = isShiba ? shibaPose.x : anchor.x;
      const effZ = isShiba ? shibaPose.z : anchor.z;
      const effY = isShiba ? shibaPose.y : baseY;
      const effHeight = isShiba ? 0.52 : bodyInfo.height;

      const dist = Math.hypot(hx - effX, hz - effZ);
      const hovered = hoveredId === anchor.stationId;
      const active = activeId === anchor.stationId;
      const reaction = hooks?.reactionFor?.(anchor.stationId);
      const stateBits = (hovered ? 1 : 0) | (active ? 2 : 0) | (encodeReaction(reaction) << 2);
      if (stateBits !== e.prevStateBits) {
        e.since = e.prevStateBits >= 0 ? time : time - 1;
        e.prevStateBits = stateBits;
      }
      const nearWave = dist <= 3.2;
      if (nearWave && !e.wasNearHero && !active && !study && time - e.waveStartTime >= 9.0) {
        e.waveStartTime = time;
      }
      e.wasNearHero = nearWave;

      const sample = evaluateNpcMotion({
        idSeed: appearance.phaseSeed,
        distMetres: dist,
        hovered,
        active,
        ...(reaction !== undefined ? { reaction } : {}),
        time,
        since: e.since,
        reducedMotion: reduced,
        suppressed: Boolean(study),
        ...(anchor.emoteAtRest !== undefined ? { emoteAtRest: anchor.emoteAtRest } : {}),
      });

      if (e.bodySlot >= 0 && bodyMesh && frameBuf) {
        const stripFrame: NpcStripFrame = evaluateNpcStripFrame({
          breathSeed: appearance.breathSeed,
          blinkSeed: appearance.blinkSeed,
          recipeSeed: appearance.recipeSeed,
          recipe: appearance.idleRecipe,
          time,
          waveStartTime: e.waveStartTime,
          dialogOpen: active || Boolean(study),
          reduced,
        });
        if (stripFrame !== e.lastFrame) {
          e.lastFrame = stripFrame;
          frameBuf[e.bodySlot] = stripFrame;
          if (e.bodySlot < frameMinDirty) frameMinDirty = e.bodySlot;
          if (e.bodySlot > frameMaxDirty) frameMaxDirty = e.bodySlot;
        }
        if (Math.abs(sample.hopMetres - e.lastHop) > 1e-5) {
          e.lastHop = sample.hopMetres;
          scratchPos.set(anchor.x, baseY + sample.hopMetres, anchor.z);
          scratchMat.compose(scratchPos, bodyQuat, scratchScale.set(e.stripWidthM, e.stripHeightM, 1));
          bodyMesh.setMatrixAt(e.bodySlot, scratchMat);
          if (e.bodySlot < matMinDirty) matMinDirty = e.bodySlot;
          if (e.bodySlot > matMaxDirty) matMaxDirty = e.bodySlot;
        }
      }

      const showRing = !study && (active || reaction === "celebrate" || reaction === "alarm");
      if (showRing && ringMesh) {
        const elapsed = Math.max(0, time - e.since);
        let hex = 0xffcf6e;
        let op = 0.62;
        if (reaction === "celebrate") {
          const wave = reduced ? 1 : 1 + 0.18 * Math.sin(elapsed * 8.5);
          hex = 0x5ef2c2;
          op = 0.86;
          scratchPos.set(effX, effY + 0.04 + sample.hopMetres * 0.5, effZ);
          scratchScale.set(0.84 * wave, 0.84 * wave, 0.9);
        } else if (reaction === "alarm") {
          const jitter = reduced ? 0 : Math.sin(elapsed * 22) * 0.045 * Math.exp(-elapsed * 2.2);
          hex = 0xff7a52;
          op = 0.84;
          scratchPos.set(effX + jitter, effY + 0.036, effZ);
          scratchScale.set(0.78, 0.78, 0.9);
        } else {
          const pulse = reduced ? 1 : 1 + 0.05 * Math.sin(time * 3.4);
          scratchPos.set(effX, effY + 0.032, effZ);
          scratchScale.set(0.72 * pulse, 0.72 * pulse, 0.8);
        }
        scratchMat.compose(scratchPos, ringQuat, scratchScale);
        ringMesh.setMatrixAt(ringCount, scratchMat);
        ringHexes.push(hex);
        if (op > ringOpacityMax) ringOpacityMax = op;
        ringCount++;
      }

      if (sample.bubbleScale <= 0.01 || sample.bubbleOpacity <= 0.01) continue;
      const projY = effZ * sin - effY * cos;
      if (effX < viewL || effX > viewR || projY < viewT || projY > viewB) continue;

      const extraHop =
        anchor.existingBody && (reaction === "celebrate" || reaction === "alarm")
          ? sample.hopMetres * 1.45
          : 0;
      const lift = effHeight + 0.08 + sample.bubbleBobMetres + sample.hopMetres + extraHop;
      const clear = bubbleSpace(
        state.residents,
        effX,
        effZ * sin - (effY + lift) * cos,
        emoteInfo.width,
        emoteInfo.height,
      );
      if (clear <= 0.02) continue;
      const reactionBoost =
        anchor.existingBody && reaction === "celebrate"
          ? 1.18
          : anchor.existingBody && reaction === "alarm"
            ? 1.12
            : 1;
      const sc = sample.bubbleScale * reactionBoost * clear;
      const pool = emoteInfo.sheet === "workshops" ? workPool : compPool;
      if (!pool) continue;
      const slot = pool.count++;
      scratchPos.set(effX, effY + lift * cos, effZ - lift * sin);
      scratchMat.compose(
        scratchPos,
        bodyQuat,
        scratchScale.set(emoteInfo.width * sc, emoteInfo.height * sc, 1),
      );
      pool.mesh.setMatrixAt(slot, scratchMat);
      const u = e.emoteUv;
      pool.rectBuf[slot * 4] = u[0];
      pool.rectBuf[slot * 4 + 1] = u[1];
      pool.rectBuf[slot * 4 + 2] = u[2];
      pool.rectBuf[slot * 4 + 3] = u[3];
      pool.opacityBuf[slot] = sample.bubbleOpacity * clear;
    }

    if (frameAttr && frameMaxDirty >= frameMinDirty) {
      frameAttr.clearUpdateRanges();
      frameAttr.addUpdateRange(frameMinDirty, frameMaxDirty - frameMinDirty + 1);
      frameAttr.needsUpdate = true;
    }
    if (bodyMesh && matMaxDirty >= matMinDirty) {
      bodyMesh.instanceMatrix.clearUpdateRanges();
      bodyMesh.instanceMatrix.addUpdateRange(matMinDirty * 16, (matMaxDirty - matMinDirty + 1) * 16);
      bodyMesh.instanceMatrix.needsUpdate = true;
    }

    for (const pool of [compPool, workPool]) {
      if (!pool) continue;
      pool.mesh.count = pool.count;
      pool.mesh.visible = pool.count > 0;
      if (pool.count > 0) {
        pool.mesh.instanceMatrix.clearUpdateRanges();
        pool.mesh.instanceMatrix.addUpdateRange(0, pool.count * 16);
        pool.mesh.instanceMatrix.needsUpdate = true;
        pool.rectAttr.clearUpdateRanges();
        pool.rectAttr.addUpdateRange(0, pool.count * 4);
        pool.rectAttr.needsUpdate = true;
        pool.opacityAttr.clearUpdateRanges();
        pool.opacityAttr.addUpdateRange(0, pool.count);
        pool.opacityAttr.needsUpdate = true;
      }
    }

    if (ringMesh && ringMat) {
      ringMesh.count = ringCount;
      ringMesh.visible = ringCount > 0;
      if (ringCount > 0) {
        const firstHex = ringHexes[0]!;
        let uniform = true;
        for (let r = 1; r < ringCount; r++) {
          if (ringHexes[r] !== firstHex) {
            uniform = false;
            break;
          }
        }
        ringMat.opacity = ringOpacityMax;
        if (uniform) {
          ringMat.color.setHex(firstHex);
          if (ringMesh.instanceColor) {
            scratchColor.setHex(0xffffff);
            for (let r = 0; r < ringCount; r++) ringMesh.setColorAt(r, scratchColor);
            ringMesh.instanceColor.clearUpdateRanges();
            ringMesh.instanceColor.addUpdateRange(0, ringCount * 3);
            ringMesh.instanceColor.needsUpdate = true;
          }
        } else {
          ringMat.color.setHex(0xffffff);
          for (let r = 0; r < ringCount; r++) {
            ringMesh.setColorAt(r, scratchColor.setHex(ringHexes[r]!));
          }
          ringMesh.instanceColor!.clearUpdateRanges();
          ringMesh.instanceColor!.addUpdateRange(0, ringCount * 3);
          ringMesh.instanceColor!.needsUpdate = true;
        }
        ringMesh.instanceMatrix.clearUpdateRanges();
        ringMesh.instanceMatrix.addUpdateRange(0, ringCount * 16);
        ringMesh.instanceMatrix.needsUpdate = true;
      }
    }
  });

  return {
    setAnchors,
    dispose() {
      clearEntries();
      contactMat.dispose();
      lampsBaked?.map.dispose();
      lampsBaked = null;
    },
  };
}
