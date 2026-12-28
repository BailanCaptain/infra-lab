import * as T from "three";
import { evaluateShibaCompanion } from "../../sim/town/shibaCompanion";
import { cos, east, height, incline, type Point, point, sin, south, UNIT, wet } from "../../sim/town/world";
import { pixelFilter, spriteShader } from "./atlas";
import type { View } from "./camera";
import { lambertLamps, lampUniforms, lanternGrid } from "./lanterns";
import {
  buildNpcPaperdollStrip,
  evaluateNpcStripFrame,
  type NpcHandPropId,
  type NpcHeadgearId,
  type NpcIdleRecipeId,
  type NpcStripFrame,
} from "./npcPaperdoll";
import { contacts } from "./people";
import { bubbleSpace } from "./poses";
import { attachment, companionDepth, surfaceHeight } from "./relief";
import type { Kit } from "./scene";
import {
  CHAR_TEXELS_PER_METRE,
  type Craft,
  companions,
  type Emote,
  type Pose,
  type Rect,
  TEXELS_PER_METRE,
  workshops,
} from "./texels";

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

export function npcGroundY(anchor: NpcVisualAnchor): number {
  const dry = sanitizeNpcDryCoord(anchor.x, anchor.z);
  return anchor.y ?? height(dry.x, dry.z);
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

export function npcFeetProjected(anchor: NpcVisualAnchor): Point {
  const dry = sanitizeNpcDryCoord(anchor.x, anchor.z);
  const y = anchor.y ?? height(dry.x, dry.z);
  return point(dry.x, dry.z * sin - y * cos);
}

export function npcHeadProjected(anchor: NpcVisualAnchor): Point {
  const dry = sanitizeNpcDryCoord(anchor.x, anchor.z);
  const y = anchor.y ?? height(dry.x, dry.z);
  const body = npcSpriteMetrics(anchor.sprite);
  const emote = npcEmoteMetrics(anchor.emote);
  const totalRise = body.height + 0.14 + emote.height * 1.12;
  return point(dry.x, dry.z * sin - y * cos - totalRise);
}

export function npcScreenAnchor(
  anchor: NpcVisualAnchor,
  view: View,
): { x: number; y: number; feetY: number; visible: boolean } {
  const head = npcHeadProjected(anchor);
  const feet = npcFeetProjected(anchor);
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
): NpcVisualAnchor | null {
  let best: NpcVisualAnchor | null = null;
  let bestDist = maxRadiusMetres;
  for (const anchor of anchors) {
    const d = Math.hypot(heroX - anchor.x, heroZ - anchor.z);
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
): NpcVisualAnchor | null {
  let picked: NpcVisualAnchor | null = null;
  let pickedDepth = -Infinity;
  for (const anchor of anchors) {
    const feet = npcFeetProjected(anchor);
    const body = npcSpriteMetrics(anchor.sprite);
    const emote = npcEmoteMetrics(anchor.emote);
    const dxM = Math.abs(hit.x - feet.x) / UNIT;
    const riseM = (feet.y - hit.y) / UNIT;
    const halfW = Math.max(0.32, body.width * 0.54);
    const topM = body.height + 0.16 + emote.height * 1.18;
    if (dxM > halfW || riseM < -0.04 || riseM > topM) continue;
    if (
      walkers &&
      riseM > body.height &&
      bubbleSpace(walkers, anchor.x, south(feet) - body.height - 0.075, emote.width, emote.height) < 0.1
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

function createEmoteQuad(
  rect: Rect,
  atlasW: number,
  atlasH: number,
  name: string,
  mirror = false,
): T.BufferGeometry {
  const g = new T.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  g.name = name;
  const uv = g.getAttribute("uv");
  const pos = g.getAttribute("position");
  const [x, y, w, h] = rect;
  for (let i = 0; i < uv.count; i++) {
    const a = 0.5 + pos.getX(i) * (mirror ? -1 : 1);
    uv.setXY(i, (x + a * w) / atlasW, 1 - (y + (1 - pos.getY(i)) * h) / atlasH);
  }
  uv.needsUpdate = true;
  return g;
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

function createPaperdollStripGeometry(
  sprite: NpcSpriteId,
  cellW: number,
  cellH: number,
  rw: number,
  rh: number,
  mirror: boolean,
): T.BufferGeometry {
  const g = new T.PlaneGeometry(1, 1, 14, 18).translate(0, 0.5, 0);
  g.name = `npc:${sprite}`;
  const pos = g.getAttribute("position");
  const normal = g.getAttribute("normal");
  const uv = g.getAttribute("uv");
  const localUv = new Float32Array(pos.count * 2);
  const vec = new T.Vector3();
  const workshop = isWorkshopNpcSprite(sprite);

  for (let i = 0; i < pos.count; i++) {
    const bx = pos.getX(i);
    const by = pos.getY(i);
    const px = (bx + 0.5) * cellW;
    const py = by * cellH;
    const origU = Math.max(0, Math.min(rw, px - 5));
    const origV = Math.max(0, Math.min(rh, py));
    let zDepth = 0;
    if (workshop) {
      const col = mirror ? rw - origU : origU;
      const rise = surfaceHeight(sprite as Craft, col, origV);
      zDepth = (rise - origV * cos) / (CHAR_TEXELS_PER_METRE * sin);
    } else {
      const normX = origU / Math.max(1, rw) - 0.5;
      const normY = origV / Math.max(1, rh);
      zDepth = companionDepth(sprite as Pose, mirror ? -normX : normX, normY);
    }
    pos.setZ(i, zDepth);
    vec.set(1.15 * bx, 0.63 * (by - 0.43), 1).normalize();
    normal.setXYZ(i, vec.x, vec.y, vec.z);
    // Cell 0 occupies u in [0, 0.25]; uFrameOffset shifts by 0.25 * frameIndex (0..3)
    uv.setXY(i, (bx + 0.5) * 0.25, by);
    localUv[2 * i] = bx + 0.5;
    localUv[2 * i + 1] = by;
  }
  g.setAttribute("aLocalUv", new T.BufferAttribute(localUv, 2));
  g.setAttribute("stance", new T.BufferAttribute(new Float32Array(pos.count * 4), 4));
  g.setAttribute("ankle", new T.BufferAttribute(new Float32Array(pos.count * 4), 4));
  pos.needsUpdate = normal.needsUpdate = uv.needsUpdate = true;
  return g;
}

function makePaperdollStripMaterials(
  k: Kit,
  stripTex: T.DataTexture,
  lampTexUniform: { value: T.DataTexture },
): {
  bodyMat: T.MeshLambertMaterial;
  depthMat: T.MeshDepthMaterial;
  frameOffset: { value: number };
} {
  const frameOffset = { value: 0 };
  const bodyMat = new T.MeshLambertMaterial({
    map: stripTex,
    side: T.DoubleSide,
    depthWrite: true,
    depthTest: true,
    alphaTest: 0.46,
  });
  bodyMat.customProgramCacheKey = () => "npc-hd2d-paperdoll-strip-v3";
  bodyMat.onBeforeCompile = (s) => {
    s.uniforms.dusk = k.env.dusk;
    s.uniforms.townGrid = k.env.townGrid;
    s.uniforms.townOrigin = k.env.townOrigin;
    s.uniforms.townLamps = lampTexUniform;
    s.uniforms.lampTime = k.env.t;
    s.uniforms.lampNight = k.env.dusk;
    s.uniforms.uFrameOffset = frameOffset;

    s.vertexShader =
      "attribute vec2 aLocalUv;\nvarying vec2 vNpcLocalUv;\nvarying vec3 lampPoint;\nuniform vec4 townGrid,townOrigin;\n" +
      s.vertexShader
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvNpcLocalUv=aLocalUv;")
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
      "diffuseColor*=cutout(spriteAt(map,vec2(vMapUv.x+uFrameOffset,vMapUv.y)));",
    );

    s.fragmentShader =
      `uniform float dusk;\nuniform float uFrameOffset;\nvarying vec2 vNpcLocalUv;\n${lampUniforms}\n` +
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
    map: stripTex,
    alphaTest: 0.46,
  });
  depthMat.customProgramCacheKey = () => "npc-paperdoll-strip-depth-v3";
  depthMat.onBeforeCompile = (s) => {
    s.uniforms.uFrameOffset = frameOffset;
    s.fragmentShader =
      "uniform float uFrameOffset;\n" +
      spriteShader(s.fragmentShader).replace(
        "diffuseColor*=cutout(spriteAt(map,vMapUv));",
        "diffuseColor.a*=spriteAt(map,vec2(vMapUv.x+uFrameOffset,vMapUv.y)).a;",
      );
  };

  return { bodyMat, depthMat, frameOffset };
}

export interface NpcStationsRuntimeHooks {
  readonly activeStationId?: () => string | null;
  readonly hoveredStationId?: () => string | null;
  readonly reactionFor?: (stationId: string) => NpcReactionMode | undefined;
}

export function mountNpcStations3D(
  k: Kit,
  sheets: { companions: HTMLImageElement; workshops: HTMLImageElement },
  anchors: readonly NpcVisualAnchor[],
  hooks?: NpcStationsRuntimeHooks,
): void {
  if (!anchors.length) return;
  const compTex = new T.Texture(sheets.companions);
  compTex.colorSpace = T.SRGBColorSpace;
  pixelFilter(compTex);
  compTex.needsUpdate = true;
  const workTex = new T.Texture(sheets.workshops);
  workTex.colorSpace = T.SRGBColorSpace;
  pixelFilter(workTex);
  workTex.needsUpdate = true;
  k.textures.push(compTex, workTex);

  const emptyLampTex = new T.DataTexture(new Float32Array(8), 2, 1, T.RGBAFormat, T.FloatType);
  emptyLampTex.needsUpdate = true;
  k.textures.push(emptyLampTex);
  const lampTexUniform = { value: emptyLampTex };
  let lampsBaked: ReturnType<typeof lanternGrid> | null = null;

  const makeBubbleMat = (map: T.Texture) => {
    const m = new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, depthTest: true });
    m.onBeforeCompile = (s) => {
      s.fragmentShader = spriteShader(s.fragmentShader);
    };
    k.effects.add(m);
    return m;
  };

  const contact = contacts(k);
  const appearances = resolveNpcAppearances(anchors);

  anchors.forEach((rawAnchor, idx) => {
    const appearance = appearances[idx]!;
    const dry = sanitizeNpcDryCoord(rawAnchor.x, rawAnchor.z);
    const anchor = dry.x === rawAnchor.x && dry.z === rawAnchor.z ? rawAnchor : { ...rawAnchor, ...dry };
    const baseY = npcGroundY(anchor);
    const bodyInfo = npcSpriteMetrics(anchor.sprite);
    const emoteInfo = npcEmoteMetrics(anchor.emote);

    let bodyRoot: T.Object3D | null = null;
    let frameOffset: { value: number } | null = null;
    if (!anchor.existingBody) {
      const strip = buildNpcPaperdollStrip({
        source: bodyInfo.sheet === "workshops" ? sheets.workshops : sheets.companions,
        rect: bodyInfo.rect,
        mirror: appearance.mirror,
        dye: appearance.palette,
        headgear: appearance.headgear,
        handProp: appearance.handProp,
        recipe: appearance.idleRecipe,
      });
      k.textures.push(strip.texture);
      const mats = makePaperdollStripMaterials(k, strip.texture, lampTexUniform);
      k.cutouts.add(mats.bodyMat);
      frameOffset = mats.frameOffset;

      bodyRoot = k.pivot(anchor.x, baseY, anchor.z);
      bodyRoot.rotation.set(-incline, 0, 0);
      const mesh = createPaperdollStripGeometry(
        anchor.sprite,
        strip.cellW,
        strip.cellH,
        bodyInfo.rect[2],
        bodyInfo.rect[3],
        appearance.mirror,
      );
      k.add(
        mesh,
        mats.bodyMat,
        0xffffff,
        0,
        0,
        0,
        strip.widthMetres,
        strip.heightMetres,
        1,
        0,
        0,
        0,
        bodyRoot,
      );
      contact()(anchor.x, anchor.z);
    }

    const bubbleMat = makeBubbleMat(emoteInfo.sheet === "workshops" ? workTex : compTex);
    const bubbleGeo = createEmoteQuad(
      emoteInfo.rect,
      emoteInfo.sheet === "workshops" ? workshops.width : companions.width,
      emoteInfo.sheet === "workshops" ? workshops.height : companions.height,
      `emote:${anchor.stationId}`,
    );
    const mark = k.pivot(anchor.x, baseY, anchor.z);
    mark.rotation.x = -incline;
    k.add(bubbleGeo, bubbleMat, 0xffffff, 0, 0, 0, emoteInfo.width, emoteInfo.height, 1, 0, 0, 0, mark);

    let prevKey = "";
    let since = 0;
    let wasNearHero = false;
    let waveStartTime = -99;
    k.motion.push(({ state, study, reduced }) => {
      const sharedLamps = k.getLampTexture();
      if (sharedLamps) {
        lampTexUniform.value = sharedLamps;
      } else if (!lampsBaked) {
        lampsBaked = lanternGrid(k.lamps);
        k.textures.push(lampsBaked.map);
        lampTexUniform.value = lampsBaked.map;
      } else if (idx === 0) {
        lampsBaked.update();
        lampTexUniform.value = lampsBaked.map;
      }
      const hero = state.residents[0]!;
      const dist = Math.hypot(east(hero) - anchor.x, south(hero) - anchor.z);
      const hovered = hooks?.hoveredStationId?.() === anchor.stationId;
      const active = hooks?.activeStationId?.() === anchor.stationId;
      const reaction = hooks?.reactionFor?.(anchor.stationId);
      const stateKey = `${hovered ? 1 : 0}:${active ? 1 : 0}:${reaction ?? "idle"}`;
      if (stateKey !== prevKey) {
        since = prevKey ? state.time : state.time - 1;
        prevKey = stateKey;
      }
      const nearWave = dist <= 3.2;
      if (nearWave && !wasNearHero && !active && !study && state.time - waveStartTime >= 9.0) {
        waveStartTime = state.time;
      }
      wasNearHero = nearWave;

      const sample = evaluateNpcMotion({
        idSeed: appearance.phaseSeed,
        distMetres: dist,
        hovered,
        active,
        ...(reaction !== undefined ? { reaction } : {}),
        time: state.time,
        since,
        reducedMotion: reduced,
        suppressed: Boolean(study),
        ...(anchor.emoteAtRest !== undefined ? { emoteAtRest: anchor.emoteAtRest } : {}),
      });

      if (bodyRoot && frameOffset) {
        bodyRoot.position.set(anchor.x, baseY + sample.hopMetres, anchor.z);
        bodyRoot.rotation.set(-incline, 0, 0);
        const stripFrame: NpcStripFrame = evaluateNpcStripFrame({
          breathSeed: appearance.breathSeed,
          blinkSeed: appearance.blinkSeed,
          recipeSeed: appearance.recipeSeed,
          recipe: appearance.idleRecipe,
          time: state.time,
          waveStartTime,
          dialogOpen: active || Boolean(study),
          reduced,
        });
        frameOffset.value = stripFrame * 0.25;
      }

      if (sample.bubbleScale <= 0.01 || sample.bubbleOpacity <= 0.01) {
        bubbleMat.opacity = 0;
        mark.scale.setScalar(0.0001);
        return;
      }
      const lift = bodyInfo.height + 0.08 + sample.bubbleBobMetres + sample.hopMetres;
      const clear = bubbleSpace(
        state.residents,
        anchor.x,
        anchor.z * sin - (baseY + lift) * cos,
        emoteInfo.width,
        emoteInfo.height,
      );
      mark.position.set(anchor.x, baseY + lift * cos, anchor.z - lift * sin);
      mark.scale.setScalar(Math.max(0.0001, sample.bubbleScale * clear));
      bubbleMat.opacity = sample.bubbleOpacity * clear;
    });
  });
}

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
  },
): void {
  const rise = cos / sin;
  const appearances = resolveNpcAppearances(anchors);
  anchors.forEach((anchor, idx) => {
    const appearance = appearances[idx]!;
    const y = npcGroundY(anchor);
    const footZ = anchor.z - y * rise;
    const body = npcSpriteMetrics(anchor.sprite);
    const emote = npcEmoteMetrics(anchor.emote);

    const sample = evaluateNpcMotion({
      idSeed: appearance.phaseSeed,
      distMetres: Math.hypot(east(opts.hero) - anchor.x, south(opts.hero) - anchor.z),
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
      g.translate(anchor.x, footZ);
      g.scale(appearance.mirror ? -1 : 1, 1 / sin);
      g.drawImage(sheet, ...body.rect, -body.width / 2, -body.height, body.width, body.height);
      g.restore();
    }

    if (sample.bubbleScale <= 0.01) return;

    const bubbleFoot = anchor.z - (body.height + y * cos + 0.08 + sample.bubbleBobMetres) / sin;
    const clear = bubbleSpace(opts.walkers, anchor.x, bubbleFoot * sin, emote.width, emote.height);
    if (clear <= 0.05) return;
    const sheet = emote.sheet === "workshops" ? sheets.workshops : sheets.companions;
    const s = sample.bubbleScale;
    g.save();
    g.globalAlpha = sample.bubbleOpacity * clear;
    g.translate(anchor.x, bubbleFoot);
    g.scale(s, s / sin);
    g.drawImage(sheet, ...emote.rect, -emote.width / 2, -emote.height, emote.width, emote.height);
    g.restore();
  });
}

export interface DynamicNpcStationRig {
  setAnchors(next: readonly NpcVisualAnchor[]): void;
  dispose(): void;
}

/**
 * Dynamic Three.js Group-backed NPC station rig that supports both initial mount options
 * and post-mount `stage.setNpcAnchors(anchors)` updates with zero WebGL context rebuild.
 */
export function createDynamicNpcStationRig(
  k: Kit,
  sheets: { companions: HTMLImageElement; workshops: HTMLImageElement },
  hooks?: NpcStationsRuntimeHooks,
): DynamicNpcStationRig {
  const compTex = new T.Texture(sheets.companions);
  compTex.colorSpace = T.SRGBColorSpace;
  pixelFilter(compTex);
  compTex.needsUpdate = true;
  const workTex = new T.Texture(sheets.workshops);
  workTex.colorSpace = T.SRGBColorSpace;
  pixelFilter(workTex);
  workTex.needsUpdate = true;
  k.textures.push(compTex, workTex);

  const emptyLampTex = new T.DataTexture(new Float32Array(8), 2, 1, T.RGBAFormat, T.FloatType);
  emptyLampTex.needsUpdate = true;
  const lampTexUniform = { value: emptyLampTex };
  let lampsBaked: ReturnType<typeof lanternGrid> | null = null;
  let carriedLampsRegistered = false;

  // Soft pixel-snapped ground contact shadow disc (depthWrite: false in airGroup -> 0.0px FBO depth lock).
  const contactMat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    vertexShader: `
      varying vec2 vContactLocal;
      void main(){
        vContactLocal=(uv-.5)*vec2(28.,13.);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 vContactLocal;
      void main(){
        vec2 q=floor(vContactLocal+.5)/vec2(14.,6.5);
        float r=dot(q,q);
        if(r>=1.)discard;
        gl_FragColor=vec4(.022,.012,.010,.68*(1.-smoothstep(.04,1.,r)));
      }`,
  });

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
    bodyMesh: T.Mesh | null;
    bodyMat: T.MeshLambertMaterial | null;
    depthMat: T.MeshDepthMaterial | null;
    stripTex: T.DataTexture | null;
    frameOffset: { value: number } | null;
    stripWidthM: number;
    stripHeightM: number;
    bubbleMesh: T.Mesh;
    bubbleMat: T.MeshBasicMaterial;
    ringMesh: T.Mesh;
    ringMat: T.MeshBasicMaterial;
    geos: T.BufferGeometry[];
    prevKey: string;
    since: number;
    wasNearHero: boolean;
    waveStartTime: number;
  };

  let entries: Entry[] = [];

  function clearEntries() {
    solidGroup.clear();
    airGroup.clear();
    for (const e of entries) {
      e.bodyMat?.dispose();
      e.depthMat?.dispose();
      e.stripTex?.dispose();
      e.bubbleMat.dispose();
      e.ringMat.dispose();
      for (const g of e.geos) g.dispose();
    }
    entries = [];
  }

  function setAnchors(next: readonly NpcVisualAnchor[]) {
    clearEntries();
    const appearances = resolveNpcAppearances(next);
    entries = next.map((rawAnchor, idx) => {
      const appearance = appearances[idx]!;
      const dry = sanitizeNpcDryCoord(rawAnchor.x, rawAnchor.z);
      const anchor = dry.x === rawAnchor.x && dry.z === rawAnchor.z ? rawAnchor : { ...rawAnchor, ...dry };
      const baseY = npcGroundY(anchor);
      const bodyInfo = npcSpriteMetrics(anchor.sprite);
      const emoteInfo = npcEmoteMetrics(anchor.emote);
      const geos: T.BufferGeometry[] = [];
      let bodyMesh: T.Mesh | null = null;
      let bodyMat: T.MeshLambertMaterial | null = null;
      let depthMat: T.MeshDepthMaterial | null = null;
      let stripTex: T.DataTexture | null = null;
      let frameOffset: { value: number } | null = null;
      let stripWidthM = bodyInfo.width;
      let stripHeightM = bodyInfo.height;

      if (!anchor.existingBody) {
        const strip = buildNpcPaperdollStrip({
          source: bodyInfo.sheet === "workshops" ? sheets.workshops : sheets.companions,
          rect: bodyInfo.rect,
          mirror: appearance.mirror,
          dye: appearance.palette,
          headgear: appearance.headgear,
          handProp: appearance.handProp,
          recipe: appearance.idleRecipe,
        });
        stripTex = strip.texture;
        stripWidthM = strip.widthMetres;
        stripHeightM = strip.heightMetres;

        const mats = makePaperdollStripMaterials(k, stripTex, lampTexUniform);
        bodyMat = mats.bodyMat;
        depthMat = mats.depthMat;
        frameOffset = mats.frameOffset;

        const geo = createPaperdollStripGeometry(
          anchor.sprite,
          strip.cellW,
          strip.cellH,
          bodyInfo.rect[2],
          bodyInfo.rect[3],
          appearance.mirror,
        );
        geos.push(geo);
        bodyMesh = new T.Mesh(geo, bodyMat);
        bodyMesh.customDepthMaterial = depthMat;
        bodyMesh.rotation.set(-incline, 0, 0);
        bodyMesh.position.set(anchor.x, baseY, anchor.z);
        bodyMesh.scale.set(stripWidthM, stripHeightM, 1);
        bodyMesh.castShadow = true;
        bodyMesh.receiveShadow = true;
        solidGroup.add(bodyMesh);

        if (
          !carriedLampsRegistered &&
          !lampsBaked &&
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
          k.lamps.push(lamp);
        }

        const contactDisc = new T.Mesh(k.plane, contactMat);
        contactDisc.rotation.x = -Math.PI / 2;
        contactDisc.position.set(anchor.x, baseY + 0.014, anchor.z);
        contactDisc.scale.set(28 / TEXELS_PER_METRE, 13 / TEXELS_PER_METRE, 1);
        airGroup.add(contactDisc);
      }

      const bubbleMat = new T.MeshBasicMaterial({
        map: emoteInfo.sheet === "workshops" ? workTex : compTex,
        transparent: true,
        depthWrite: false,
        depthTest: true,
      });
      bubbleMat.onBeforeCompile = (s) => {
        s.fragmentShader = spriteShader(s.fragmentShader);
      };
      const bubbleGeo = createEmoteQuad(
        emoteInfo.rect,
        emoteInfo.sheet === "workshops" ? workshops.width : companions.width,
        emoteInfo.sheet === "workshops" ? workshops.height : companions.height,
        `dyn-emote:${anchor.stationId}`,
      );
      geos.push(bubbleGeo);
      const bubbleMesh = new T.Mesh(bubbleGeo, bubbleMat);
      bubbleMesh.rotation.x = -incline;
      bubbleMesh.position.set(anchor.x, baseY, anchor.z);
      airGroup.add(bubbleMesh);

      const ringMat = new T.MeshBasicMaterial({
        color: 0xffcf6e,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        depthTest: true,
      });
      const ringMesh = new T.Mesh(k.ring, ringMat);
      ringMesh.rotation.x = -Math.PI / 2;
      ringMesh.position.set(anchor.x, baseY + 0.032, anchor.z);
      ringMesh.visible = false;
      airGroup.add(ringMesh);

      return {
        anchor,
        appearance,
        baseY,
        bodyInfo,
        emoteInfo,
        bodyMesh,
        bodyMat,
        depthMat,
        stripTex,
        frameOffset,
        stripWidthM,
        stripHeightM,
        bubbleMesh,
        bubbleMat,
        ringMesh,
        ringMat,
        geos,
        prevKey: "",
        since: 0,
        wasNearHero: false,
        waveStartTime: -99,
      };
    });
    if (next.length > 0) carriedLampsRegistered = true;
  }

  k.motion.push(({ state, study, reduced }) => {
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
    const hero = state.residents[0]!;
    const hx = east(hero);
    const hz = south(hero);
    const hoveredId = hooks?.hoveredStationId?.() ?? null;
    const activeId = hooks?.activeStationId?.() ?? null;
    for (const e of entries) {
      const {
        anchor,
        appearance,
        baseY,
        bodyInfo,
        emoteInfo,
        bodyMesh,
        frameOffset,
        stripWidthM,
        stripHeightM,
        bubbleMesh,
        bubbleMat,
        ringMesh,
        ringMat,
      } = e;
      const dist = Math.hypot(hx - anchor.x, hz - anchor.z);
      const hovered = hoveredId === anchor.stationId;
      const active = activeId === anchor.stationId;
      const reaction = hooks?.reactionFor?.(anchor.stationId);
      const stateKey = `${hovered ? 1 : 0}:${active ? 1 : 0}:${reaction ?? "idle"}`;
      if (stateKey !== e.prevKey) {
        e.since = e.prevKey ? state.time : state.time - 1;
        e.prevKey = stateKey;
      }
      const nearWave = dist <= 3.2;
      if (nearWave && !e.wasNearHero && !active && !study && state.time - e.waveStartTime >= 9.0) {
        e.waveStartTime = state.time;
      }
      e.wasNearHero = nearWave;

      const sample = evaluateNpcMotion({
        idSeed: appearance.phaseSeed,
        distMetres: dist,
        hovered,
        active,
        ...(reaction !== undefined ? { reaction } : {}),
        time: state.time,
        since: e.since,
        reducedMotion: reduced,
        suppressed: Boolean(study),
        ...(anchor.emoteAtRest !== undefined ? { emoteAtRest: anchor.emoteAtRest } : {}),
      });
      if (bodyMesh && frameOffset) {
        // Strictly pixel-pure transform: 0 Z-rotation (`rotation.z === 0`), fixed unstretched scale!
        bodyMesh.position.set(anchor.x, baseY + sample.hopMetres, anchor.z);
        bodyMesh.rotation.set(-incline, 0, 0);
        bodyMesh.scale.set(stripWidthM, stripHeightM, 1);
        const stripFrame: NpcStripFrame = evaluateNpcStripFrame({
          breathSeed: appearance.breathSeed,
          blinkSeed: appearance.blinkSeed,
          recipeSeed: appearance.recipeSeed,
          recipe: appearance.idleRecipe,
          time: state.time,
          waveStartTime: e.waveStartTime,
          dialogOpen: active || Boolean(study),
          reduced,
        });
        frameOffset.value = stripFrame * 0.25;
      }

      const isShiba = anchor.stationId === "npc-a5-shiba";
      const shibaPose = isShiba ? evaluateShibaCompanion(reduced ? 0 : state.time, hx, hz) : null;
      const effX = shibaPose ? shibaPose.x : anchor.x;
      const effZ = shibaPose ? shibaPose.z : anchor.z;
      const effY = shibaPose ? shibaPose.y : baseY;
      const effHeight = isShiba ? 0.52 : bodyInfo.height;

      // Live celebratory / alarm / active ground reaction pulse (works identically on `existingBody: true` stations)
      const showRing = !study && (active || reaction === "celebrate" || reaction === "alarm");
      if (showRing) {
        const elapsed = Math.max(0, state.time - e.since);
        ringMesh.visible = true;
        if (reaction === "celebrate") {
          const wave = reduced ? 1 : 1 + 0.18 * Math.sin(elapsed * 8.5);
          ringMat.color.setHex(0x5ef2c2);
          ringMat.opacity = 0.86;
          ringMesh.position.set(effX, effY + 0.04 + sample.hopMetres * 0.5, effZ);
          ringMesh.scale.set(0.84 * wave, 0.84 * wave, 0.9);
        } else if (reaction === "alarm") {
          const jitter = reduced ? 0 : Math.sin(elapsed * 22) * 0.045 * Math.exp(-elapsed * 2.2);
          ringMat.color.setHex(0xff7a52);
          ringMat.opacity = 0.84;
          ringMesh.position.set(effX + jitter, effY + 0.036, effZ);
          ringMesh.scale.set(0.78, 0.78, 0.9);
        } else {
          const pulse = reduced ? 1 : 1 + 0.05 * Math.sin(state.time * 3.4);
          ringMat.color.setHex(0xffcf6e);
          ringMat.opacity = 0.62;
          ringMesh.position.set(effX, effY + 0.032, effZ);
          ringMesh.scale.set(0.72 * pulse, 0.72 * pulse, 0.8);
        }
      } else {
        ringMesh.visible = false;
        ringMat.opacity = 0;
      }

      if (sample.bubbleScale <= 0.01 || sample.bubbleOpacity <= 0.01) {
        bubbleMat.opacity = 0;
        bubbleMesh.visible = false;
        continue;
      }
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
      if (clear <= 0.02) {
        bubbleMat.opacity = 0;
        bubbleMesh.visible = false;
        continue;
      }
      bubbleMesh.visible = true;
      bubbleMesh.position.set(effX, effY + lift * cos, effZ - lift * sin);
      const reactionBoost =
        anchor.existingBody && reaction === "celebrate"
          ? 1.18
          : anchor.existingBody && reaction === "alarm"
            ? 1.12
            : 1;
      const sc = sample.bubbleScale * reactionBoost * clear;
      bubbleMesh.scale.set(emoteInfo.width * sc, emoteInfo.height * sc, 1);
      bubbleMat.opacity = sample.bubbleOpacity * clear;
    }
  });

  return {
    setAnchors,
    dispose() {
      clearEntries();
      contactMat.dispose();
      emptyLampTex.dispose();
      lampsBaked?.map.dispose();
      lampsBaked = null;
    },
  };
}
