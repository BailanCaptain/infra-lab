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
import { type Kit, type Paint, pair, pi } from "./scene";
import { lantern, outcrop } from "./terrain";

export interface MountVillagePropsOptions {
  atlasImage?: HTMLImageElement | HTMLCanvasElement | ImageBitmap;
  onTextureReady?: () => void;
  pavilions?: readonly GuildPavilionNode[];
  waypoints?: readonly WaypointNode[];
  signposts?: readonly SignpostNode[];
  gates?: readonly CourtyardGateNode[];
  includeSettlement?: boolean;
}

type FenceThemeName = CourtyardFenceTheme;

const PAVILION_PROJ_DIMENSIONS: Readonly<Record<number, { readonly projW: number; readonly projH: number }>> =
  {
    1: { projW: 3.85, projH: 3.85 / 0.9821 },
    2: { projW: 3.75, projH: 3.75 / 0.9683 },
    3: { projW: 4.05, projH: 4.05 / 1.2432 },
    4: { projW: 4.35, projH: 4.35 / 1.6533 },
    5: { projW: 3.95, projH: 3.95 / 1.018 },
    6: { projW: 3.95, projH: 3.95 / 1.0561 },
    7: { projW: 4.25, projH: 4.25 / 1.3224 },
    8: { projW: 4.65 * 0.4774, projH: 4.65 },
  };

function pavilionProjSize(act: number): { projW: number; projH: number } {
  return PAVILION_PROJ_DIMENSIONS[act] ?? PAVILION_PROJ_DIMENSIONS[1]!;
}

const BOOK_SPINE_TINTS = [0xd96846, 0x3b8f88, 0xe4b854, 0x5677b4, 0xc87f4a, 0x7b5698] as const;

function addBookAlcove3D(kit: Kit, cx: number, baseY: number, cz: number, spanW: number, rows = 2) {
  kit.box("trim", 0x452d1c, cx, baseY + rows * 0.19, cz - 0.04, spanW + 0.12, rows * 0.38 + 0.08, 0.16);
  for (let r = 0; r < rows; r++) {
    const sy = baseY + 0.06 + r * 0.34;
    kit.box("cedar", 0xc89e6c, cx, sy, cz + 0.02, spanW + 0.06, 0.045, 0.2);
    const count = Math.max(4, Math.floor(spanW / 0.13));
    for (let i = 0; i < count; i++) {
      const bx = cx - spanW * 0.44 + (i / Math.max(1, count - 1)) * (spanW * 0.88);
      const bh = 0.2 + ((i + r) % 3) * 0.03;
      const tint = BOOK_SPINE_TINTS[(i + r * 2) % BOOK_SPINE_TINTS.length]!;
      kit.box("plain", tint, bx, sy + 0.025 + bh * 0.5, cz + 0.03, 0.09, bh, 0.14);
    }
  }
}

function addWarmWindow3D(
  kit: Kit,
  cx: number,
  cy: number,
  cz: number,
  w: number,
  h: number,
  frameCol = 0x5e3c24,
) {
  kit.box("trim", frameCol, cx, cy, cz, w + 0.1, h + 0.1, 0.08);
  kit.box(kit.glow, 0xffe29a, cx, cy, cz + 0.02, w, h, 0.05);
  kit.box("glassLattice", 0xfff3d1, cx, cy, cz + 0.048, w, h, 0.02);
  kit.box("trim", frameCol, cx, cy, cz + 0.056, 0.036, h + 0.04, 0.03);
  kit.box("trim", frameCol, cx, cy, cz + 0.056, w + 0.04, 0.036, 0.03);
}

function addGableRoof3D(
  kit: Kit,
  eaveY: number,
  width: number,
  depth: number,
  rise: number,
  mat: Paint,
  northCol: number,
  southCol: number,
  ridgeCol = 0xcf9648,
) {
  const halfSpan = depth * 0.5 + 0.22;
  const slopeLen = Math.hypot(halfSpan, rise);
  const pitch = Math.atan2(rise, halfSpan);
  for (const s of pair) {
    kit.box(
      mat,
      s > 0 ? southCol : northCol,
      0,
      eaveY + rise * 0.5,
      s * (halfSpan * 0.48),
      width + 0.34,
      0.13,
      slopeLen,
      s * pitch,
    );
  }
  // Solid triangular gable infill steps so there is zero sky gap beneath roof slopes
  for (let tier = 0; tier < 4; tier++) {
    const t = (tier + 0.5) / 4;
    kit.box(
      "cedar",
      0xd8b17e,
      0,
      eaveY + t * rise * 0.92,
      0,
      width - 0.12,
      rise / 4 + 0.04,
      Math.max(0.24, depth * (1 - t * 0.88)),
    );
  }
  kit.box("brass", ridgeCol, 0, eaveY + rise + 0.05, 0, width + 0.4, 0.11, 0.15);
}

// G1–G4 True-3D HD-2D Guild Bookhouses (38 texels/m unified texel grid + real shadows)
function buildBookhouseAct1to4(kit: Kit, act: number) {
  if (act === 1) {
    // G1 · 北林原木活字书阁 (Alpine Cedar Log Loft)
    kit.box("stone", 0xbdb7a5, 0, 0.19, 0, 3.46, 0.38, 2.38);
    kit.box("cedar", 0xd8a872, 0, 1.32, -0.06, 3.16, 1.88, 1.98);
    for (let row = 0; row < 5; row++) {
      const ly = 0.54 + row * 0.36;
      for (const sx of pair) {
        kit.cyl("wetWood", 0x9b663d, sx * 1.66, ly, 0.86, 0.22, 0.32, 0.22, pi / 2);
        kit.cyl("wetWood", 0x8a5832, sx * 1.66, ly, -0.96, 0.22, 0.32, 0.22, pi / 2);
      }
    }
    // Front reading porch + open library shelves + warm windows
    kit.box("cedar", 0xe8c79b, 0, 0.4, 1.05, 2.6, 0.1, 0.58);
    for (const sx of pair) {
      kit.box("trim", 0x6d4528, sx * 1.12, 1.28, 1.24, 0.16, 1.68, 0.16);
      addWarmWindow3D(kit, sx * 0.96, 1.34, 0.94, 0.62, 0.74);
    }
    addBookAlcove3D(kit, 0, 0.52, 0.92, 0.96, 2);
    addGableRoof3D(kit, 2.24, 3.44, 2.26, 1.48, "wetWood", 0x7b4c2e, 0x9b623b);
    // Front attic dormer & movable-type brass finial + stone chimney
    kit.box("cedar", 0xdfb480, 0, 2.86, 0.74, 0.86, 0.66, 0.66);
    addWarmWindow3D(kit, 0, 2.86, 1.08, 0.44, 0.42);
    kit.box("stone", 0x9c988a, -1.18, 3.25, -0.68, 0.48, 1.35, 0.48);
    kit.orb("brass", 0xf2c86b, 0, 3.9, 0, 0.22, 0.28, 0.22);
    return;
  }
  if (act === 2) {
    // G2 · 镜湖琉璃星盘书房 (Brass & Glass Astrolabe Conservatory)
    kit.cyl("stone", 0xd8cfc2, 0, 0.22, 0, 3.48, 0.44, 2.48, 0, pi / 8);
    kit.cyl("stone", 0xeae1d3, 0, 1.24, 0, 3.12, 1.62, 2.22, 0, pi / 8);
    for (let i = 0; i < 6; i++) {
      const a = -pi * 0.38 + (i / 5) * (pi * 0.76);
      kit.box("brass", 0xc89246, Math.sin(a) * 1.54, 1.24, Math.cos(a) * 1.08, 0.14, 1.66, 0.14, 0, -a);
    }
    for (const sx of [-0.88, 0, 0.88]) {
      addWarmWindow3D(kit, sx, 1.28, 1.08, 0.56, 0.92, 0x9e6f34);
    }
    kit.cyl("brassPlate", 0xd6a052, 0, 2.1, 0, 3.28, 0.16, 2.34, 0, pi / 8);
    // Luminous crystal conservatory dome + brass meridian ribs + rooftop astrolabe rings
    kit.orb(kit.glow, 0xcff7f5, 0, 2.32, 0, 2.36, 1.48, 1.72);
    kit.orb(kit.glass, 0xdafafa, 0, 2.36, 0, 2.76, 1.76, 1.98);
    for (let r = 0; r < 4; r++) {
      kit.add(kit.ring, "brass", 0xe2b15e, 0, 2.36, 0, 2.78, 1.82, 0.95, 0, (r * pi) / 4);
    }
    kit.add(kit.ring, "brass", 0xf6cf78, 0, 3.68, 0, 0.68, 0.68, 0.7, 0.35, 0.4);
    kit.orb(kit.glow, 0xfff3b8, 0, 3.68, 0, 0.22, 0.22, 0.22);
    return;
  }
  if (act === 3) {
    // G3 · 浅滩翠竹茶香书斋 (Bamboo Tea & Scroll Pavilion)
    kit.box("stone", 0xb8b5a6, 0, 0.16, 0, 3.76, 0.32, 2.38);
    kit.box("cedar", 0xeac99a, 0, 0.36, 0.12, 3.62, 0.1, 2.26);
    kit.box("cedar", 0xf5ebd6, 0, 1.24, -0.08, 3.04, 1.66, 1.68);
    // Emerald bamboo corner cluster columns + glowing shoji screens + tea-scroll counter
    for (const sx of pair) {
      for (const sz of pair) {
        kit.cyl("cedar", 0x6f9e5c, sx * 1.64, 1.22, sz * 0.94, 0.16, 1.72, 0.16);
        kit.cyl("brass", 0xa8c67e, sx * 1.64, 1.05, sz * 0.94, 0.19, 0.04, 0.19);
        kit.cyl("brass", 0xa8c67e, sx * 1.64, 1.55, sz * 0.94, 0.19, 0.04, 0.19);
      }
      addWarmWindow3D(kit, sx * 0.92, 1.26, 0.78, 0.74, 0.94, 0x637e4c);
      kit.cyl(kit.glow, 0xffd982, sx * 1.56, 1.88, 1.06, 0.2, 0.26, 0.2);
    }
    addBookAlcove3D(kit, 0, 0.5, 0.78, 0.88, 2);
    // Two-tier sweeping cerulean-jade tile hip roof
    kit.box("harborSlate", 0x567f7c, 0, 2.18, 0, 4.02, 0.22, 2.52, 0.06);
    addGableRoof3D(kit, 2.28, 3.24, 1.92, 0.98, "harborSlate", 0x486e6c, 0x638f8b, 0xd9ad5b);
    return;
  }
  // G4 · 上埠双钟书船亭 (Timber Book-Ark & Twin-Bell Barge Pavilion)
  kit.box("wetWood", 0x7b4f32, 0, 0.22, 0, 3.92, 0.42, 2.12);
  kit.box("cedar", 0xe5be8c, 0, 0.48, 0, 4.12, 0.12, 2.26);
  kit.box("cedar", 0xd7a874, 0, 1.28, -0.1, 3.52, 1.48, 1.66);
  for (const sx of [-1.25, 1.25]) {
    kit.cyl("brass", 0xd8a354, sx, 1.32, 0.75, 0.44, 0.08, 0.44, pi / 2);
    kit.cyl(kit.glow, 0xffe4a0, sx, 1.32, 0.78, 0.3, 0.06, 0.3, pi / 2);
  }
  addBookAlcove3D(kit, 0, 0.58, 0.74, 1.54, 2);
  // Twin brass bells suspended under front ark beam + vaulted boat-canopy roof
  for (const sx of [-0.36, 0.36]) {
    kit.cyl("brass", 0xf0c265, sx, 1.78, 1.04, 0.22, 0.26, 0.22);
  }
  kit.cyl("wetWood", 0x8b5838, 0, 2.12, 0, 2.24, 4.18, 1.08, 0, 0, pi / 2);
  kit.box("harborSlate", 0x5c788a, 0, 2.52, 0, 4.24, 0.14, 1.42);
  kit.box("brass", 0xdfb260, 0, 2.64, 0, 4.28, 0.09, 0.14);
}

// G5–G8 True-3D HD-2D Guild Bookhouses (38 texels/m unified texel grid + real shadows)
function buildBookhouseAct5to8(kit: Kit, act: number) {
  if (act === 5) {
    // G5 · 西岸暖砖钟楼书屋 (Red-Brick Clocktower Library)
    kit.box("stone", 0xc4beb0, 0, 0.2, 0, 3.58, 0.4, 2.38);
    kit.box("copperTile", 0xb85f43, 0, 1.32, -0.05, 3.26, 1.84, 2.02);
    // Cream stone corner quoins + front library windows & arched portal
    for (const sx of pair) {
      for (let q = 0; q < 4; q++) {
        kit.box("stone", 0xe4dccb, sx * 1.61, 0.56 + q * 0.44, 0.94, 0.18, 0.24, 0.2);
      }
      addWarmWindow3D(kit, sx * 0.98, 1.32, 0.98, 0.64, 0.86);
    }
    addBookAlcove3D(kit, 0, 0.48, 0.95, 0.92, 2);
    addGableRoof3D(kit, 2.24, 3.52, 2.24, 1.12, "harborSlate", 0x4b5f74, 0x627b94);
    // Central rising brick Clocktower Belfry + luminous 3D clock dial & brass hands
    kit.box("copperTile", 0xc2684b, 0, 3.16, 0.12, 1.18, 1.38, 1.08);
    kit.cyl("brass", 0xdfb05d, 0, 3.26, 0.68, 0.72, 0.08, 0.72, pi / 2);
    kit.cyl(kit.glow, 0xfff6dc, 0, 3.26, 0.71, 0.58, 0.06, 0.58, pi / 2);
    kit.box("trim", 0x2c1e14, 0.06, 3.33, 0.75, 0.04, 0.2, 0.03, 0, 0, -0.45);
    kit.box("trim", 0x2c1e14, -0.07, 3.26, 0.75, 0.16, 0.04, 0.03, 0, 0, 0.15);
    kit.cyl("harborSlate", 0x4d6278, 0, 4.18, 0.12, 0.92, 0.74, 0.92, 0, pi / 4);
    kit.orb("brass", 0xf5cd75, 0, 4.62, 0.12, 0.18, 0.24, 0.18);
    return;
  }
  if (act === 6) {
    // G6 · 西湾铜轮齿轮档案馆 (Copper-Gear Foundry Archive)
    kit.box("harborSlate", 0x7b868c, 0, 0.22, 0, 3.6, 0.44, 2.38);
    kit.box("copperTile", 0xa85d40, 0, 1.34, -0.04, 3.28, 1.82, 2.02);
    for (const sx of pair) {
      kit.box("brassPlate", 0xc88d44, sx * 1.56, 1.34, 0.95, 0.22, 1.82, 0.2);
      addWarmWindow3D(kit, sx * 0.96, 1.36, 0.99, 0.6, 0.82, 0x784a2a);
    }
    addBookAlcove3D(kit, 0, 0.5, 0.96, 0.92, 2);
    addGableRoof3D(kit, 2.24, 3.56, 2.26, 1.32, "copperTile", 0x3b6e66, 0x4d877d, 0xdf954e);
    // Signature Twin Interlocking 3D Brass Cogwheels mounted on front gable pediment
    for (const [gx, gy, r, teeth] of [
      [-0.32, 2.86, 0.44, 8],
      [0.36, 2.68, 0.32, 6],
    ] as const) {
      kit.add(kit.ring, "brass", 0xefb95c, gx, gy, 1.12, r * 2, r * 2, 0.9);
      kit.cyl("brassPlate", 0xc98a3c, gx, gy, 1.1, r * 0.9, 0.08, r * 0.9, pi / 2);
      for (let t = 0; t < teeth; t++) {
        const a = (t * 2 * pi) / teeth;
        kit.box(
          "brass",
          0xf5cb76,
          gx + Math.cos(a) * (r + 0.05),
          gy + Math.sin(a) * (r + 0.05),
          1.12,
          0.09,
          0.11,
          0.08,
          0,
          0,
          a,
        );
      }
    }
    return;
  }
  if (act === 7) {
    // G7 · 环洲廊桥古籍阁 (Covered Canal-Bridge Library)
    for (const sx of [-1.26, 1.26]) {
      kit.box("harborSlate", 0x8f9aa0, sx, 0.28, 0, 1.24, 0.56, 2.28);
    }
    // Central arched water-gate lintel + cantilevered cedar bridge deck & balustrade
    kit.box("stone", 0xb8b2a2, 0, 0.48, 0, 1.42, 0.2, 2.24);
    kit.box("cedar", 0xe6c18f, 0, 0.62, 0.08, 3.96, 0.12, 2.34);
    kit.box("cedar", 0xd8ab76, 0, 1.44, -0.08, 3.58, 1.54, 1.76);
    for (let i = -4; i <= 4; i++) {
      kit.box("trim", 0x744b2e, i * 0.44, 0.84, 1.16, 0.08, 0.36, 0.08);
    }
    kit.box("cedar", 0xcaa06d, 0, 1.02, 1.16, 3.86, 0.07, 0.1);
    for (const sx of [-1.14, 1.14]) {
      addWarmWindow3D(kit, sx, 1.46, 0.82, 0.68, 0.8);
    }
    addBookAlcove3D(kit, 0, 0.72, 0.78, 1.08, 2);
    addGableRoof3D(kit, 2.2, 4.02, 2.28, 1.12, "harborSlate", 0x4f687a, 0x678398, 0xd8a858);
    return;
  }
  // G8 · 南湾灯塔观星书塔 (4.65m projected coastal stone lighthouse book-tower)
  kit.cyl("harborSlate", 0x8e99a0, 0, 0.38, 0, 2.08, 0.76, 2.08, 0, pi / 8);
  kit.cyl("stone", 0xe6dfd0, 0, 1.56, 0, 1.82, 1.64, 1.82, 0, pi / 8);
  kit.cyl("copperTile", 0xc45a40, 0, 2.86, 0, 1.58, 1.02, 1.58, 0, pi / 8);
  kit.cyl("stone", 0xefe9dc, 0, 3.96, 0, 1.38, 1.24, 1.38, 0, pi / 8);
  addBookAlcove3D(kit, 0, 0.56, 0.86, 0.72, 2);
  addWarmWindow3D(kit, 0, 2.12, 0.84, 0.38, 0.56);
  addWarmWindow3D(kit, 0, 3.88, 0.66, 0.34, 0.52);
  // Cantilevered watch-gallery railed balcony + glass lantern room + golden Fresnel beacon
  kit.cyl("harborSlate", 0x5c6872, 0, 4.66, 0, 1.72, 0.16, 1.72, 0, pi / 8);
  kit.add(kit.ring, "brass", 0xd8a44e, 0, 4.92, 0, 1.66, 1.66, 0.8, pi / 2);
  kit.cyl(kit.glow, 0xffe896, 0, 5.26, 0, 0.74, 0.86, 0.74);
  kit.cyl(kit.glass, 0xdffafa, 0, 5.28, 0, 1.16, 1.06, 1.16);
  for (let r = 0; r < 6; r++) {
    const a = (r * pi) / 3;
    kit.box("brass", 0xcca050, Math.sin(a) * 0.58, 5.28, Math.cos(a) * 0.58, 0.06, 1.08, 0.06, 0, -a);
  }
  kit.orb("copperTile", 0x457a72, 0, 5.95, 0, 1.28, 0.68, 1.28);
  kit.rod("brass", 0xf6ce76, 0, 6.24, 0, 0, 6.82, 0, 0.05);
  kit.orb(kit.glow, 0xfff3b2, 0, 6.86, 0, 0.2, 0.2, 0.2);
}

function buildGuildPavilion3D(kit: Kit, pav: GuildPavilionNode): void {
  const { x, z, act } = pav;
  const y = meadowHeight(x, z);

  // Two concealed subterranean anchor piers inside center footprint
  for (const sx of pair) {
    kit.box("slate", 0x6f6d63, x + sx * 0.42, y - 0.16, z, 0.6, 0.26, 0.6);
  }

  kit.withFrame(x, y, z + 0.12, 0, 0, 0, () => {
    if (act <= 4) buildBookhouseAct1to4(kit, act);
    else buildBookhouseAct5to8(kit, act);
  });

  const topH = act === 8 ? 7.0 : 4.8;
  kit.shadowTop = Math.max(kit.shadowTop, y + topH);

  const porchLamp = new T.PointLight(0xffcf77, 0, act === 8 ? 6.4 : 4.8, 1.35);
  porchLamp.position.set(x, y + (act === 8 ? 5.25 : 1.35), z + (act === 8 ? 0.35 : 1.15));
  kit.lamps.push(porchLamp);
}

function wallPaletteFor(
  act: number,
  theme: FenceThemeName,
): {
  bodyMat: Paint;
  bodyCol: number;
  capMat: Paint;
  capCol: number;
} {
  if (act === 5 || act === 6 || theme === "brick_holly" || theme === "copper_brick") {
    return { bodyMat: "copperTile", bodyCol: 0xb65f44, capMat: "stone", capCol: 0xd8d0c0 };
  }
  if (act === 2 || act === 8 || theme === "limestone_rose" || theme === "harbor_stone") {
    return { bodyMat: "stone", bodyCol: 0xd8d0c2, capMat: "harborSlate", capCol: 0x83929b };
  }
  return { bodyMat: "slate", bodyCol: 0x9aa392, capMat: "stone", capCol: 0xc5c0b0 };
}

function buildFenceTerminalPost(
  kit: Kit,
  act: number,
  theme: FenceThemeName,
  px: number,
  py: number,
  pz: number,
  yaw: number,
) {
  const pal = wallPaletteFor(act, theme);
  kit.box("stone", 0x9e9a8d, px, py + 0.08, pz, 0.52, 0.18, 0.52, 0, yaw);
  kit.box(pal.bodyMat, pal.bodyCol, px, py + 0.44, pz, 0.44, 0.58, 0.44, 0, yaw);
  kit.box(pal.capMat, pal.capCol, px, py + 0.77, pz, 0.54, 0.1, 0.54, 0, yaw);
  kit.orb("brass", 0xd8a85c, px, py + 0.88, pz, 0.18, 0.16, 0.18);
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
  idx: number,
) {
  const pal = wallPaletteFor(act, theme);
  // 3-course 3D masonry wall: stepped plinth + main ashlar/brick course + overhanging coping cap
  kit.box("stone", 0x969386, mx, my + 0.07, mz, 0.36, 0.16, segLen, 0, yaw);
  kit.box(pal.bodyMat, pal.bodyCol, mx, my + 0.35, mz, 0.28, 0.44, segLen * 0.98, 0, yaw);
  kit.box(pal.capMat, pal.capCol, mx, my + 0.61, mz, 0.36, 0.09, segLen + 0.03, 0, yaw);
  if (idx % 3 === 1) {
    kit.box("forestMoss", 0x98bf74, mx, my + 0.665, mz, 0.24, 0.03, Math.min(0.46, segLen * 0.45), 0, yaw);
  }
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

export function buildCourtyardGate3D(kit: Kit, gate: CourtyardGateSpec): void {
  const { x, z, yaw, span, act } = gate;
  const y = meadowHeight(x, z);
  const isBrick = act === 5 || act === 6;
  const half = Math.max(1.25, span * 0.5);
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  kit.shadowTop = Math.max(kit.shadowTop, y + 3.45);
  kit.withFrame(x, y, z, 0, yaw, 0, () => {
    for (const s of pair) {
      const px = s * half;
      kit.box("stone", 0xbdb6a4, px, 0.22, 0, 0.58, 0.46, 0.58);
      kit.box(
        isBrick ? "copperTile" : "trim",
        isBrick ? 0xb55e43 : 0x72492c,
        px,
        1.48,
        0,
        isBrick ? 0.38 : 0.28,
        2.12,
        isBrick ? 0.38 : 0.28,
      );
      // Bracket arm + warm glowing 3D hanging courtyard lantern
      kit.box("trim", 0x5c3a22, px - s * 0.24, 2.22, 0.16, 0.34, 0.07, 0.07);
      kit.cyl("brass", 0x8d6338, px - s * 0.36, 2.13, 0.16, 0.22, 0.05, 0.22);
      kit.cyl(kit.glow, 0xffe08c, px - s * 0.36, 1.97, 0.16, 0.18, 0.26, 0.18);
      const lx = x + (px - s * 0.36) * cosY + 0.16 * sinY;
      const lz = z - (px - s * 0.36) * sinY + 0.16 * cosY;
      const lamp = new T.PointLight(0xffcf77, 0, 4.2, 1.35);
      lamp.position.set(lx, y + 2.0, lz);
      kit.lamps.push(lamp);
    }
    // Carved lintel & tie-beam + pitched 3D tile archway roof casting real shadows
    kit.box("trim", 0x784d2f, 0, 2.42, 0, span + 0.64, 0.16, 0.28);
    kit.box("cedar", 0xd8ad78, 0, 2.62, 0, span + 0.42, 0.14, 0.22);
    addGableRoof3D(
      kit,
      2.7,
      span + 0.88,
      0.76,
      0.46,
      isBrick ? "copperTile" : "harborSlate",
      isBrick ? 0x994c35 : 0x4f687b,
      isBrick ? 0xb85f44 : 0x648096,
    );
  });
}

function buildWaterfallRockLedges3D(kit: Kit): void {
  const boulderForms = [
    kit.outcropPool("rock:0", () => outcrop(71)),
    kit.outcropPool("rock:1", () => outcrop(73)),
  ] as const;
  const upperSec = headwater.section(upperLip);
  const lowerSec = headwater.section(lowerLip);
  const brookSec = eastBrook.section(brookLip);
  const ledges: readonly (readonly [x: number, z: number, width: number, flip: boolean])[] = [
    [upperSec.x - upperSec.r - 1.25, upperLip + 0.15, 1.48, false],
    [upperSec.x + upperSec.r + 1.25, upperLip + 0.15, 1.48, true],
    [lowerSec.x - lowerSec.r - 1.25, lowerLip + 0.12, 1.42, true],
    [brookSec.x + brookSec.r + 1.25, brookLip + 0.14, 1.46, false],
    [-10.6, -30.2, 1.64, false],
    [-5.2, -30.4, 1.58, true],
    [33.8, -20.6, 1.62, false],
    [38.3, -20.3, 1.56, true],
  ];
  ledges.forEach(([lx, lz, w, flip], idx) => {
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
      return;
    }
    const ly = Math.max(land(lx, lz), waterLine(lx, lz) + 0.04);
    const form = boulderForms[idx % boulderForms.length]!;
    const s = flip ? -1 : 1;
    kit.add(form, "rock", 0xdedad0, lx, ly - 0.18, lz, w * 0.72, 0.74, 0.92, 0, s * 0.42);
    kit.add(
      form,
      "rock",
      0xebe4d4,
      lx + s * w * 0.3,
      ly - 0.16,
      lz + 0.18,
      w * 0.44,
      0.52,
      0.64,
      0,
      -s * 0.7,
    );
  });
}

function buildAct1StudyScrollTable3D(kit: Kit): void {
  const g1 = GUILD_PAVILIONS[0];
  const candidates: readonly (readonly [number, number])[] = g1
    ? [
        [g1.x + 2.6, g1.z + 1.2],
        [g1.x - 2.6, g1.z + 1.2],
        [-31.2, -23.8],
      ]
    : [[-31.2, -23.8]];

  let chosen: readonly [number, number] | null = null;
  for (const [cx, cz] of candidates) {
    if (!wet(cx, cz) && pathDistance(cx, cz) >= 1.1 && !nearBridge(cx, cz, 1.2) && !nearPlot(cx, cz, 1.1)) {
      chosen = [cx, cz];
      break;
    }
  }
  if (!chosen) return;
  const [tx, tz] = chosen;
  const ty = meadowHeight(tx, tz);
  kit.withFrame(tx, ty, tz, 0, 0, 0, () => {
    for (const sx of [-0.56, 0.56]) {
      for (const sz of [-0.28, 0.28]) {
        kit.box("trim", 0x6e462a, sx, 0.34, sz, 0.1, 0.68, 0.1);
      }
      kit.box("trim", 0x7b5031, sx, 0.18, 0, 0.08, 0.07, 0.52);
    }
    kit.box("cedar", 0xe5be8b, 0, 0.71, 0, 1.38, 0.09, 0.76);
    // Open cream parchment scroll + brass paperweight + rolled scrolls
    kit.box("plain", 0xfbf2dc, -0.1, 0.765, 0.03, 0.74, 0.025, 0.46, 0, 0.05);
    kit.cyl("plain", 0xf0e1be, -0.48, 0.785, 0.03, 0.08, 0.48, 0.08, pi / 2, 0, 0.05);
    kit.cyl("plain", 0xf0e1be, 0.28, 0.785, 0.03, 0.08, 0.48, 0.08, pi / 2, 0, 0.05);
    kit.box("brass", 0xd8a350, 0.06, 0.79, -0.08, 0.18, 0.04, 0.07);
    kit.cyl("copperTile", 0xb8583e, 0.46, 0.81, -0.12, 0.14, 0.16, 0.14);
  });
}

export function buildVillageSettlement(
  kit: Kit,
  gates: readonly CourtyardGateSpec[] = COURTYARD_GATES,
): void {
  buildWaterfallRockLedges3D(kit);
  buildAct1StudyScrollTable3D(kit);

  const { segments, corners, pillars } = RESOLVED_COURTYARD_WALLS;

  for (const c of corners) {
    const theme: FenceThemeName =
      c.act === 5 || c.act === 6
        ? "brick_holly"
        : c.act === 2 || c.act === 8
          ? "limestone_rose"
          : "timber_moss";
    buildFenceTerminalPost(kit, c.act, theme, c.x, meadowHeight(c.x, c.z), c.z, 0);
  }

  const hasCornerNear = (x: number, z: number) => corners.some((c) => Math.hypot(c.x - x, c.z - z) < 0.42);

  for (const seg of segments) {
    const trimStart = hasCornerNear(seg.x0, seg.z0) ? Math.min(0.32, seg.length * 0.22) : 0;
    const trimEnd = hasCornerNear(seg.x1, seg.z1) ? Math.min(0.32, seg.length * 0.22) : 0;
    const usableLen = seg.length - trimStart - trimEnd;
    if (usableLen < 0.22) continue;

    const tileCount = Math.max(1, Math.round(usableLen / 1.05));
    const tileLen = usableLen / tileCount;

    for (let i = 0; i < tileCount; i++) {
      const dMid = trimStart + (i + 0.5) * tileLen;
      const mx = seg.x0 + seg.ux * dMid;
      const mz = seg.z0 + seg.uz * dMid;
      const my = meadowHeight(mx, mz);
      buildFenceSegment(kit, seg.act, seg.theme, mx, my, mz, tileLen + 0.03, seg.yaw, i);
    }
  }

  for (const p of pillars) {
    buildFenceTerminalPost(kit, p.act, p.theme, p.x, meadowHeight(p.x, p.z), p.z, 0);
  }

  for (const gate of gates) {
    buildCourtyardGate3D(kit, gate);
  }
}

function buildWoodSignpost3D(kit: Kit, x: number, y: number, z: number, idx: number): void {
  kit.shadowTop = Math.max(kit.shadowTop, y + 2.4);
  kit.box("stone", 0xc6c0ae, x, y + 0.07, z, 0.44, 0.16, 0.44);
  kit.box("trim", 0x764f33, x, y + 1.08, z, 0.16, 2.04, 0.16);
  kit.box("brass", 0xdba858, x, y + 2.13, z, 0.22, 0.09, 0.22);
  const dirA = idx % 2 === 0 ? 1 : -1;
  kit.box("cedar", 0xf0d5ae, x + dirA * 0.4, y + 1.74, z + 0.02, 0.92, 0.22, 0.08, 0, dirA * 0.08);
  kit.box("cedar", 0xe3c295, x - dirA * 0.36, y + 1.38, z + 0.02, 0.84, 0.21, 0.08, 0, -dirA * 0.08);
  const lx = x + dirA * 0.36;
  kit.box("brass", 0x6b4b31, x + dirA * 0.18, y + 1.12, z, 0.38, 0.06, 0.06);
  kit.cyl("brass", 0x8f6539, lx, y + 1.03, z, 0.2, 0.05, 0.2);
  kit.cyl(kit.glow, 0xffdf89, lx, y + 0.89, z, 0.16, 0.22, 0.16);
  const light = new T.PointLight(0xffcf77, 0, 3.2, 1.35);
  light.position.set(lx, y + 0.9, z);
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
  // Explicitly ignore 2D pasted cutout textures (atlasImage):
  // 100% True-3D Volumetric Kit HD-2D geometry with unified 38 texels/m shaders & real shadows.
  void options.atlasImage;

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

  const gates = options.gates ?? COURTYARD_GATES;
  if (options.includeSettlement !== false) {
    buildVillageSettlement(kit, gates);
  }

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
  const groundY = meadowHeight(pav.x, pav.z);
  const { projH } = pavilionProjSize(pav.act);
  const footProjY = (pav.z + 0.12) * sin - groundY * cos;
  const p = point(pav.x, footProjY - projH * 0.48);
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
      halfW = v > 0.82 ? projW * 0.34 : v > 0.52 ? projW * 0.44 : projW * 0.49;
    } else if (pav.act === 2) {
      halfW = v > 0.56 ? projW * (0.48 - 0.24 * ((v - 0.56) / 0.44)) : projW * 0.48;
    } else if (pav.act === 4) {
      halfW = v > 0.72 ? projW * 0.42 : projW * 0.48;
    } else {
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

  for (const wp of waypoints) {
    const landY = land(wp.x, wp.z);
    const waterY = waterLine(wp.mooringX, wp.mooringZ);
    const wy = Math.max(waterY, landY - 0.24);
    const mx = (wp.x + wp.mooringX) * 0.5;
    const mz = (wp.z + wp.mooringZ) * 0.5;
    const onBridgeOrDeck =
      wp.act === 8 || nearBridge(mx, mz, 2.2) || deck(mx, mz) > 0 || deck(wp.mooringX, wp.mooringZ) > 0;

    if (onBridgeOrDeck) {
      // Bridge/harbor quays (e.g. W7, W8, W8b) render a compact shore signpost at (wp.x, wp.z)
      // and moor at (wp.mooringX, wp.mooringZ) rather than a 2.85m timber deck.
      const shoreFootY = wp.z * sin - (landY - 0.08) * cos;
      const shoreTopY = wp.z * sin - (landY + 2.05) * cos;
      const boatY = wp.mooringZ * sin - (waterY + 0.35) * cos;
      if (
        (Math.abs(cx - wp.x) <= 0.72 && cy >= shoreTopY && cy <= shoreFootY) ||
        (Math.abs(cx - wp.mooringX) <= 1.05 && Math.abs(cy - boatY) <= 0.85)
      ) {
        return wp;
      }
      continue;
    }

    // Wooden ferry bell-piers (W1..W7): bound strictly to the 2.85m x 1.65m 3D plank deck + corner bell post
    // and the shore-to-mooring jetty axis (for N-S bay piers like W7) without bleeding onto inland meadow grass.
    const deckY = wy + 0.38;
    const spanMinX = Math.min(mx - 1.44, Math.min(wp.x, wp.mooringX) - 0.18);
    const spanMaxX = Math.max(mx + 1.44, Math.max(wp.x, wp.mooringX) + 0.16);
    const deckMinCy = Math.min(
      (mz - 0.84) * sin - (deckY + 0.42) * cos,
      (Math.min(wp.z, wp.mooringZ) - 0.32) * sin - (Math.max(landY, deckY) + 0.62) * cos,
    );
    const deckMaxCy = Math.max(
      (mz + 0.84) * sin - (deckY - 0.14) * cos,
      (Math.max(wp.z, wp.mooringZ) + 0.32) * sin - Math.min(waterY, deckY - 0.14) * cos,
    );
    const bx = mx - 2.85 * 0.36;
    const bz = mz - 1.65 * 0.32;
    const bellMinCy = bz * sin - (deckY + 1.88) * cos;
    const bellMaxCy = bz * sin - deckY * cos;
    if (
      (cx >= spanMinX && cx <= spanMaxX && cy >= deckMinCy && cy <= deckMaxCy) ||
      (cx >= bx - 0.24 && cx <= bx + 0.78 && cy >= bellMinCy && cy <= bellMaxCy)
    ) {
      return wp;
    }
  }

  for (const boat of tourBoats) {
    const wy = waterLine(boat.x, boat.z);
    const halfBoatW = boat.spriteOrientation === "horizontal" ? 1.28 : 1.05;
    const boatMinCy = (boat.z - 0.56) * sin - (wy + 1.32) * cos;
    const boatMaxCy = (boat.z + 0.56) * sin - (wy - 0.08) * cos;
    if (Math.abs(cx - boat.x) <= halfBoatW && cy >= boatMinCy && cy <= boatMaxCy) {
      const wp = waypoints.find((w) => w.id === boat.pierId);
      if (wp) return wp;
    }
  }
  return null;
}

const tilt = cos / sin;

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
