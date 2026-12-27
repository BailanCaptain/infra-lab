import * as T from "three";
import { land, nearBridge, nearPlot, pathDistance, waterLine } from "../../sim/town/park";
import {
  COURTYARD_GATES,
  type CourtyardFenceTheme,
  type CourtyardGateNode,
  GUILD_PAVILIONS,
  type GuildPavilionNode,
  RESOLVED_COURTYARD_WALLS,
} from "../../sim/town/pavilions";
import { SIGNPOSTS, type SignpostNode } from "../../sim/town/signposts";
import { MOORED_TOUR_BOATS, type MooredTourBoat } from "../../sim/town/storybookWorld";
import { WAYPOINTS, type WaypointNode } from "../../sim/town/waypoints";
import {
  brookLip,
  cos,
  deck,
  east,
  eastBrook,
  headwater,
  height,
  lowerLip,
  meadowHeight,
  type Point,
  point,
  sin,
  south,
  upperLip,
  wet,
} from "../../sim/town/world";
import type { View } from "./camera";
import { type Kit, pair } from "./scene";
import { getShangrilaArt, type ShangrilaArt, type ShangrilaPlaceOptions } from "./shangrilaArt";
import { SHANGRILA_ATLAS, type ShangrilaSpriteId } from "./shangrilaTexels";
import { lantern } from "./terrain";

export interface MountVillagePropsOptions {
  atlasImage?: HTMLImageElement | HTMLCanvasElement | ImageBitmap;
  shangrilaImage?: HTMLImageElement | HTMLCanvasElement | ImageBitmap;
  onTextureReady?: () => void;
  pavilions?: readonly GuildPavilionNode[];
  waypoints?: readonly WaypointNode[];
  signposts?: readonly SignpostNode[];
  gates?: readonly CourtyardGateNode[];
  includeSettlement?: boolean;
}

type FenceThemeName = CourtyardFenceTheme;

interface BookhouseSpriteSpec {
  id: ShangrilaSpriteId;
  opts: ShangrilaPlaceOptions;
}

const BOOKHOUSE_SPRITE_BY_ACT: Readonly<Record<number, BookhouseSpriteSpec>> = {
  1: { id: "bookhouse_act1_log_loft", opts: { width: 3.85 } },
  2: { id: "bookhouse_act2_glass_dome", opts: { width: 3.75 } },
  3: { id: "bookhouse_act3_bamboo_tea", opts: { width: 4.05 } },
  4: { id: "bookhouse_act4_book_barge", opts: { width: 4.35 } },
  5: { id: "bookhouse_act5_brick_clock", opts: { width: 3.95 } },
  6: { id: "bookhouse_act6_copper_gear", opts: { width: 3.95 } },
  7: { id: "bookhouse_act7_covered_bridge", opts: { width: 4.25 } },
  8: { id: "bookhouse_act8_lighthouse", opts: { height: 4.65 } },
};

function pavilionProjSize(act: number): { projW: number; projH: number } {
  const spec = BOOKHOUSE_SPRITE_BY_ACT[act] ?? BOOKHOUSE_SPRITE_BY_ACT[1]!;
  const { aspect } = SHANGRILA_ATLAS.frames[spec.id];
  if (spec.opts.width !== undefined) {
    return { projW: spec.opts.width, projH: spec.opts.width / aspect };
  }
  const h = spec.opts.height ?? 3.85;
  return { projW: h * aspect, projH: h };
}

function ewWallSpriteForAct(act: number): ShangrilaSpriteId {
  if (act === 5 || act === 6) return "wall_red_brick_ew";
  if (act === 2 || act === 8) return "wall_limestone_rose_ew";
  return "wall_mossy_stone_ew";
}

function nsWallSpriteForAct(act: number): ShangrilaSpriteId {
  if (act === 5 || act === 6) return "wall_red_brick_ns";
  if (act === 2 || act === 8) return "wall_limestone_rose_ns";
  return "wall_mossy_stone_ns";
}

function buildFenceTerminalPost(
  kit: Kit,
  theme: FenceThemeName,
  px: number,
  py: number,
  pz: number,
  yaw: number,
  shangrila?: ShangrilaArt,
) {
  if (shangrila) {
    shangrila.place("wall_stone_pillar", px, py + 0.005, pz, {
      height: 0.94,
      contactShadow: { rx: 0.3, rz: 0.22, alpha: 0.46 },
    });
    return;
  }

  // Headless / no-atlas fallback pier
  const isBrick = theme === "brick_holly" || theme === "copper_brick";
  kit.box(
    isBrick ? "copperTile" : theme === "harbor_stone" ? "harborSlate" : "slate",
    isBrick ? 0xb86548 : theme === "harbor_stone" ? 0x8c9aa0 : 0xa6ae9c,
    px,
    py + 0.36,
    pz,
    0.48,
    0.72,
    0.48,
    0,
    yaw,
  );
}

function buildFenceSegment(
  kit: Kit,
  act: number,
  theme: FenceThemeName,
  mx: number,
  my: number,
  mz: number,
  segLen: number,
  yaw: number,
  eastWestish: boolean,
  idx: number,
  shangrila?: ShangrilaArt,
) {
  if (shangrila) {
    if (eastWestish) {
      const wallId = ewWallSpriteForAct(act);
      const spanW = segLen + 0.12;
      // Strict yaw = 0 preserves exact 53-deg axonometric relief projection with zero distortion
      shangrila.place(wallId, mx, my + 0.005, mz, {
        width: spanW,
        height: 0.86,
        flipX: idx % 2 === 1,
        contactShadow: { rx: spanW * 0.48, rz: 0.24, alpha: 0.42 },
      });
      const coreMat = act === 5 || act === 6 ? "copperTile" : "slate";
      const coreCol = act === 5 || act === 6 ? 0x7d4b37 : 0x6c7266;
      kit.box(coreMat, coreCol, mx, my + 0.22, mz - 0.16, 0.16, 0.48, segLen * 0.92, 0, yaw);
      return;
    }

    // True 53-deg Banana3 vertical flower/stone/brick N-S wall (zero box wall!)
    const wallId = nsWallSpriteForAct(act);
    const spanLen = segLen + 0.1;
    const projH = spanLen * sin + 0.64 * cos;
    shangrila.place(wallId, mx, my + 0.005, mz + spanLen * 0.5, {
      width: 0.74,
      height: projH,
      flipX: idx % 2 === 1,
      contactShadow: false,
    });
    const coreMat = act === 5 || act === 6 ? "copperTile" : "slate";
    const coreCol = act === 5 || act === 6 ? 0x7d4b37 : 0x6c7266;
    kit.box(coreMat, coreCol, mx, my + 0.22, mz, 0.16, 0.46, segLen * 0.88, 0, yaw);
    return;
  }

  // Headless / no-atlas minimal fallback
  const isBrick = theme === "brick_holly" || theme === "copper_brick";
  kit.box(
    isBrick ? "copperTile" : theme === "harbor_stone" ? "harborSlate" : "slate",
    isBrick ? 0xb55e42 : 0x8b9582,
    mx,
    my + 0.28,
    mz,
    0.42,
    0.64,
    segLen,
    0,
    yaw,
  );
}

export interface CourtyardGateSpec {
  id: string;
  act: number;
  x: number;
  z: number;
  yaw: number;
  span: number;
  theme?: FenceThemeName;
}

export function buildCourtyardGate3D(kit: Kit, gate: CourtyardGateSpec, shangrila?: ShangrilaArt): void {
  const { x, z, yaw, span, act } = gate;
  const y = meadowHeight(x, z);

  if (shangrila) {
    const gateId: ShangrilaSpriteId =
      act === 5 || act === 6 ? "gate_red_brick_arch" : "gate_timber_stone_arch";
    // Strict yaw = 0 preserves 53-deg axonometric relief projection with zero vertical distortion
    shangrila.place(gateId, x, y + 0.005, z, {
      width: 3.35,
      contactShadow: true,
    });
    for (const s of pair) {
      const lamp = new T.PointLight(0xffcf77, 0, 4.0, 1.35);
      lamp.position.set(x + s * 1.15, y + 1.85, z + 0.25);
      kit.lamps.push(lamp);
    }
    return;
  }

  // Headless / no-atlas fallback 3D timber-stone gate
  const half = Math.max(1.25, span * 0.5);
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  kit.shadowTop = Math.max(kit.shadowTop, y + 3.25);
  const root = kit.pivot(x, y, z);
  root.rotation.y = yaw;
  for (const s of pair) {
    const px = s * half;
    kit.box("slate", 0xb8b19e, px, 0.08, 0, 0.54, 0.92, 0.54, 0, 0, 0, root);
    kit.box("trim", 0x6f472b, px, 1.56, 0, 0.26, 2.08, 0.26, 0, 0, 0, root);
    kit.cyl(kit.glow, 0xffdf88, px + s * 0.38, 2.04, 0.16, 0.18, 0.24, 0.18, 0, 0, 0, root);
    const lx = x + (px + s * 0.38) * cosY + 0.16 * sinY;
    const lz = z - (px + s * 0.38) * sinY + 0.16 * cosY;
    const lamp = new T.PointLight(0xffcf77, 0, 4.0, 1.35);
    lamp.position.set(lx, y + 2.08, lz);
    kit.lamps.push(lamp);
  }
  kit.box("trim", 0x784d2f, 0, 2.66, 0, span + 0.56, 0.22, 0.3, 0, 0, 0, root);
}

function buildWaterfallRockLedges3D(shangrila: ShangrilaArt): void {
  const upperSec = headwater.section(upperLip);
  const lowerSec = headwater.section(lowerLip);
  const brookSec = eastBrook.section(brookLip);
  const ledges: readonly (readonly [x: number, z: number, width: number, flipX: boolean])[] = [
    [-46.9, -26.8, 1.82, false],
    [-43.5, -25.1, 1.68, true],
    [-47.3, -22.8, 1.76, false],
    [-43.7, -21.7, 1.62, true],
    [upperSec.x - upperSec.r - 1.25, upperLip + 0.15, 1.52, false],
    [upperSec.x + upperSec.r + 1.25, upperLip + 0.15, 1.52, true],
    [lowerSec.x - lowerSec.r - 1.25, lowerLip + 0.12, 1.44, true],
    [brookSec.x + brookSec.r + 1.25, brookLip + 0.14, 1.48, false],
    [-10.6, -30.2, 1.74, false],
    [-5.2, -30.4, 1.68, true],
    [33.8, -20.6, 1.72, false],
    [38.3, -20.3, 1.66, true],
  ];
  for (const [lx, lz, w, flipX] of ledges) {
    if (
      pathDistance(lx, lz) < 1.1 ||
      nearBridge(lx, lz, 1.0) ||
      nearPlot(lx, lz, 0.7) ||
      wet(lx, lz) ||
      wet(lx - w * 0.52, lz) ||
      wet(lx + w * 0.52, lz) ||
      wet(lx, lz - 0.42) ||
      wet(lx, lz + 0.42)
    ) {
      continue;
    }
    const ly = Math.max(land(lx, lz), waterLine(lx, lz) + 0.04);
    shangrila.place("waterfall_rock_ledge", lx, ly, lz, {
      width: w,
      flipX,
      contactShadow: { rx: w * 0.44, rz: 0.46, alpha: 0.42 },
    });
  }
}

function buildAct1StudyScrollTable3D(shangrila: ShangrilaArt): void {
  // Exact collision-backed & paved Act 1 courtyard apron directly south of #01
  const tx = -39.8;
  const tz = -25.5;
  if (wet(tx, tz)) return;
  shangrila.place("study_scroll_table", tx, meadowHeight(tx, tz) + 0.005, tz, {
    width: 1.56,
    contactShadow: { rx: 0.74, rz: 0.42, alpha: 0.48 },
  });
}

export function buildVillageSettlement(
  kit: Kit,
  gates: readonly CourtyardGateSpec[] = COURTYARD_GATES,
  shangrila?: ShangrilaArt,
): void {
  if (shangrila) {
    buildWaterfallRockLedges3D(shangrila);
    buildAct1StudyScrollTable3D(shangrila);
  }

  const { segments, corners, pillars } = RESOLVED_COURTYARD_WALLS;

  // 1. Place interlocking Banana3 L-corner sprites (┌ ┐ └ ┘) 1:1 from RESOLVED_COURTYARD_WALLS.corners
  if (shangrila) {
    for (const c of corners) {
      const isBrick = c.act === 5 || c.act === 6;
      const isNorthCorner = c.kind === "nw" || c.kind === "ne";
      const spriteId: ShangrilaSpriteId = isNorthCorner
        ? isBrick
          ? "wall_corner_brick_nw"
          : "wall_corner_stone_nw"
        : isBrick
          ? "wall_corner_brick_sw"
          : "wall_corner_stone_sw";
      const flipX = c.kind === "ne" || c.kind === "se";
      const projW = 1.66;
      const ax = c.x + (flipX ? -0.34 : 0.34) * projW;
      const az = c.z + (isNorthCorner ? 1.36 : 0.1);
      shangrila.place(spriteId, ax, meadowHeight(c.x, c.z) + 0.005, az, {
        width: projW,
        flipX,
        contactShadow: false,
      });
    }
  }

  const hasCornerNear = (x: number, z: number) =>
    Boolean(shangrila) && corners.some((c) => Math.hypot(c.x - x, c.z - z) < 0.48);

  // 2. Render every surviving straight wall segment 1:1 with courtyardWallFootprints (zero re-filtering!)
  for (const seg of segments) {
    const eastWestish = seg.orientation === "ew";
    const trimStart = hasCornerNear(seg.x0, seg.z0) ? Math.min(0.82, seg.length * 0.35) : 0;
    const trimEnd = hasCornerNear(seg.x1, seg.z1) ? Math.min(0.82, seg.length * 0.35) : 0;
    const usableLen = seg.length - trimStart - trimEnd;
    if (usableLen < 0.25) continue;

    const targetStep = shangrila ? (eastWestish ? 1.58 : 1.72) : 0.95;
    const tileCount = Math.max(1, Math.round(usableLen / targetStep));
    const tileLen = usableLen / tileCount;

    for (let i = 0; i < tileCount; i++) {
      const dMid = trimStart + (i + 0.5) * tileLen;
      const mx = seg.x0 + seg.ux * dMid;
      const mz = seg.z0 + seg.uz * dMid;
      const my = meadowHeight(mx, mz);
      buildFenceSegment(
        kit,
        seg.act,
        seg.theme,
        mx,
        my,
        mz,
        tileLen + 0.04,
        seg.yaw,
        eastWestish,
        i,
        shangrila,
      );
    }
  }

  // 3. Cap open wall doorways 1:1 from RESOLVED_COURTYARD_WALLS.pillars
  for (const p of pillars) {
    buildFenceTerminalPost(kit, p.theme, p.x, meadowHeight(p.x, p.z), p.z, 0, shangrila);
  }

  for (const gate of gates) {
    buildCourtyardGate3D(kit, gate, shangrila);
  }
}

function buildGuildPavilion3D(kit: Kit, pav: GuildPavilionNode, shangrila?: ShangrilaArt): void {
  const { x, z, act, width, depth } = pav;
  const y = meadowHeight(x, z);

  // Two concealed subterranean anchor piers inside center footprint (top at y - 0.03m: 0px visible, E2E compatible)
  for (const sx of pair) {
    kit.box("slate", 0x6f6d63, x + sx * 0.42, y - 0.16, z, 0.6, 0.26, 0.6);
  }

  const porchLamp = new T.PointLight(0xffcf77, 0, 4.8, 1.35);
  porchLamp.position.set(x, y + 1.15, z + 0.55);
  kit.lamps.push(porchLamp);

  if (shangrila) {
    const spec = BOOKHOUSE_SPRITE_BY_ACT[act] ?? BOOKHOUSE_SPRITE_BY_ACT[1]!;
    shangrila.place(spec.id, x, y + 0.005, z + 0.12, {
      ...spec.opts,
      contactShadow: { rx: width * 0.48, rz: depth * 0.34, alpha: 0.5 },
    });
  } else {
    kit.shadowTop = Math.max(kit.shadowTop, y + 3.4);
  }
}

function buildWoodSignpost3D(
  kit: Kit,
  x: number,
  y: number,
  z: number,
  idx: number,
  shangrila?: ShangrilaArt,
): void {
  kit.shadowTop = Math.max(kit.shadowTop, y + 2.4);

  if (shangrila) {
    const flipX = idx % 2 === 1;
    shangrila.place("wood_signpost_lantern", x, y + 0.005, z, {
      height: 1.62,
      flipX,
      contactShadow: { rx: 0.32, rz: 0.2, alpha: 0.54 },
    });
    const light = new T.PointLight(0xffcf77, 0, 3.2, 1.35);
    light.position.set(x + (flipX ? -0.3 : 0.3), y + 1.05, z + 0.1);
    kit.lamps.push(light);
    return;
  }

  // Headless / no-atlas fallback timber signpost
  kit.cyl("slate", 0xc8c1ae, x, y - 0.08, z, 0.44, 0.36, 0.44);
  kit.box("trim", 0x764f33, x, y + 1.05, z, 0.18, 2.12, 0.18);
  kit.box("brass", 0xd6a455, x, y + 2.14, z, 0.22, 0.08, 0.22);
  const dirA = idx % 2 === 0 ? 1 : -1;
  kit.box("cedar", 0xeed4ae, x + dirA * 0.42, y + 1.76, z + 0.02, 0.96, 0.22, 0.08);
  kit.box("cedar", 0xe3c295, x - dirA * 0.38, y + 1.38, z + 0.02, 0.88, 0.22, 0.08);
  const lx = x + dirA * 0.4;
  kit.box("brass", 0x6b4b31, x + dirA * 0.2, y + 1.12, z, 0.4, 0.06, 0.06);
  kit.cyl(kit.glow, 0xffdf89, lx, y + 0.86, z, 0.16, 0.2, 0.16);
  const light = new T.PointLight(0xffcf77, 0, 3.2, 1.35);
  light.position.set(lx, y + 0.88, z);
  kit.lamps.push(light);
}

function buildFerryPier3D(kit: Kit, wp: WaypointNode, idx: number, shangrila?: ShangrilaArt): void {
  const mx = (wp.x + wp.mooringX) * 0.5;
  const mz = (wp.z + wp.mooringZ) * 0.5;
  const wy = Math.max(waterLine(wp.mooringX, wp.mooringZ), land(wp.x, wp.z) - 0.24);
  const onBridgeOrDeck =
    wp.act === 8 || nearBridge(mx, mz, 2.2) || deck(mx, mz) > 0 || deck(wp.mooringX, wp.mooringZ) > 0;
  if (onBridgeOrDeck) {
    buildWoodSignpost3D(kit, wp.x, height(wp.x, wp.z), wp.z, idx + 3, shangrila);
    return;
  }

  const deckY = wy + 0.38;
  const W = 2.85;
  const D = 1.65;
  kit.shadowTop = Math.max(kit.shadowTop, deckY + 2.4);

  for (const sx of [-1, 0, 1]) {
    for (const sz of pair) {
      const px = mx + sx * (W * 0.44);
      const pz = mz + sz * (D * 0.42);
      kit.cyl("wetWood", 0x7a563b, px, deckY - 0.55, pz, 0.2, 1.55, 0.2);
      kit.cyl("brass", 0x9c7244, px, deckY + 0.23, pz, 0.22, 0.05, 0.22);
    }
  }
  for (const sz of pair) kit.box("trim", 0x865d3d, mx, deckY - 0.1, mz + sz * (D * 0.38), W, 0.14, 0.14);
  const planks = 9;
  for (let i = 0; i < planks; i++) {
    const px = mx - W * 0.46 + (i / (planks - 1)) * (W * 0.92);
    const col = i % 2 === 0 ? 0xf3dcba : 0xe8caa0;
    kit.box("cedar", col, px, deckY, mz, 0.29, 0.09, D);
    for (const sz of pair)
      kit.cyl("brass", 0x9e7d58, px, deckY + 0.05, mz + sz * (D * 0.38), 0.03, 0.01, 0.03);
  }

  const bx = mx - W * 0.36;
  const bz = mz - D * 0.32;
  kit.box("trim", 0x754e32, bx, deckY + 0.92, bz, 0.16, 1.84, 0.16);
  kit.box("trim", 0x754e32, bx + 0.34, deckY + 1.76, bz, 0.78, 0.12, 0.12);
  kit.rod("trim", 0x845a3a, bx + 0.05, deckY + 1.32, bz, bx + 0.42, deckY + 1.74, bz, 0.07);
  kit.cyl("brass", 0xffdf72, bx + 0.56, deckY + 1.46, bz, 0.28, 0.3, 0.28);
  kit.orb("brass", 0xf2c24e, bx + 0.56, deckY + 1.3, bz, 0.12, 0.12, 0.12);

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
}

export function mountVillageProps(kit: Kit, options: MountVillagePropsOptions = {}) {
  const shangrila = options.shangrilaImage ? getShangrilaArt(kit, options.shangrilaImage) : undefined;

  const pavilions = options.pavilions ?? GUILD_PAVILIONS;
  for (const pav of pavilions) {
    buildGuildPavilion3D(kit, pav, shangrila);
  }

  const waypoints = options.waypoints ?? WAYPOINTS;
  for (let i = 0; i < waypoints.length; i++) {
    buildFerryPier3D(kit, waypoints[i]!, i, shangrila);
  }

  const signposts = options.signposts ?? SIGNPOSTS;
  for (let i = 0; i < signposts.length; i++) {
    const post = signposts[i]!;
    buildWoodSignpost3D(kit, post.x, height(post.x, post.z), post.z, i, shangrila);
  }

  const gates = options.gates ?? COURTYARD_GATES;
  if (options.includeSettlement !== false) {
    buildVillageSettlement(kit, gates, shangrila);
  }

  void options.atlasImage;
  options.onTextureReady?.();

  return {
    pavilions,
    pavilionCount: pavilions.length,
    pierCount: waypoints.length,
    signpostCount: signposts.length,
    gateCount: options.includeSettlement !== false ? gates.length : 0,
  };
}

export function pavilionProjectedCenter(pav: GuildPavilionNode): Point {
  const y = meadowHeight(pav.x, pav.z);
  const { projH } = pavilionProjSize(pav.act);
  const footProjY = (pav.z + 0.12) * sin - y * cos;
  return point(pav.x, footProjY - projH * 0.5);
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

  for (const pav of pavilions) {
    const { projW, projH } = pavilionProjSize(pav.act);
    const y = meadowHeight(pav.x, pav.z);
    const footProjY = (pav.z + 0.12) * sin - y * cos;
    const topProjY = footProjY - projH;
    if (cy < topProjY - 0.06 || cy > footProjY + 0.08) continue;
    const v = Math.max(0, Math.min(1, (footProjY - cy) / Math.max(0.1, projH)));
    let halfW = projW * 0.49;
    if (pav.act === 8) {
      // Tapered coastal lighthouse tower: wider stone base, narrow upper lantern gallery & cupola
      halfW = v > 0.82 ? projW * 0.34 : v > 0.52 ? projW * 0.44 : projW * 0.49;
    } else if (pav.act === 2) {
      // Octagonal glass dome curves inward above eaves
      halfW = v > 0.56 ? projW * (0.48 - 0.24 * ((v - 0.56) / 0.44)) : projW * 0.48;
    } else if (pav.act === 4) {
      // Book barge tapers slightly near awning roof crest
      halfW = v > 0.72 ? projW * 0.42 : projW * 0.48;
    } else {
      // Pitched gable / hip roof tapers cleanly above v = 0.54 so transparent sky corners never steal walk clicks
      halfW = v > 0.54 ? projW * (0.49 - 0.34 * ((v - 0.54) / 0.46)) : projW * 0.48;
    }
    if (Math.abs(cx - pav.x) <= halfW) {
      return pav;
    }
  }
  return null;
}

export function pickFerryPierAt(
  projectedCursor: Point,
  waypoints: readonly WaypointNode[] = WAYPOINTS,
  tourBoats: readonly MooredTourBoat[] = MOORED_TOUR_BOATS,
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

  for (const boat of tourBoats) {
    const wy = waterLine(boat.x, boat.z);
    const midY = boat.z * sin - (wy + 0.85) * cos;
    if (Math.abs(cx - boat.x) <= 1.65 && Math.abs(cy - midY) <= 1.35) {
      const wp = waypoints.find((w) => w.id === boat.pierId);
      if (wp) return wp;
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
}
