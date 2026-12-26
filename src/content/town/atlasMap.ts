import { type ActId, districtAt, type WaypointTarget } from "../../sim/town/districts";
import { pavilionForAct } from "../../sim/town/pavilions";
import type { GameId } from "../../sim/town/replay";
import { type CompassDir, SIGNPOSTS, signpostById } from "../../sim/town/signposts";
import { WAYPOINTS, type WaypointId, type WaypointNode } from "../../sim/town/waypoints";
import { destinations, east, type Point, parkLandings, point, south } from "../../sim/town/world";
import type { RegistryEntry } from "../wiki/schema";
import { ARCADE_LEVELS } from "./arcadeLevels";
import { catalogue, matches, type Site, sites } from "./catalogue";
import { actAt, chapterAt } from "./course";
import { actNames, courtName } from "./courts";

export const WORLD_MAP_WIDTH = 1344;
export const WORLD_MAP_HEIGHT = 756;

export function worldMapAssetUrl(): string {
  const meta = import.meta as ImportMeta & { env?: { BASE_URL?: string } };
  const base = meta.env?.BASE_URL ?? "/";
  const normalized = base.endsWith("/") ? base : `${base}/`;
  return `${normalized}assets/town/world-map-v2.webp`;
}

export interface DistrictAtlasEntry {
  act: ActId;
  shortName: string;
  rpgTitle: string;
  englishKicker: string;
  subtitle: string;
  elevationLabel: string;
  biomeFlavor: string;
  labelUv: readonly [u: number, v: number];
  polygonUv: readonly (readonly [u: number, v: number])[];
  pierId: WaypointId;
  guildId: string;
  guildName: string;
  guildUv: readonly [u: number, v: number];
  chapters: readonly number[];
}

export const DISTRICT_ATLAS: readonly DistrictAtlasEntry[] = [
  {
    act: 1,
    shortName: actNames[0]!,
    rpgTitle: "第一幕 · 北林活字源流坊",
    englishKicker: "ACT I · TOKENIZATION & EMBEDDING",
    subtitle: actAt(1).shortName,
    elevationLabel: "海拔 +2.8m",
    biomeFlavor: "雪松飞瀑 · 水车原木锯坊",
    labelUv: [0.19, 0.085],
    polygonUv: [
      [0.02, 0.03],
      [0.35, 0.03],
      [0.34, 0.34],
      [0.02, 0.35],
    ],
    pierId: "W1",
    guildId: "G1",
    guildName: "北林字坊藏书亭",
    guildUv: [0.242, 0.132],
    chapters: [1, 2, 3, 4],
  },
  {
    act: 2,
    shortName: actNames[1]!,
    rpgTitle: "第二幕 · 镜湖星盘分水岭",
    englishKicker: "ACT II · ATTENTION & MOE",
    subtitle: actAt(2).shortName,
    elevationLabel: "海拔 +1.9m",
    biomeFlavor: "双穹日晷亭 · 镜池汀步分水",
    labelUv: [0.495, 0.075],
    polygonUv: [
      [0.35, 0.03],
      [0.67, 0.03],
      [0.67, 0.33],
      [0.34, 0.34],
    ],
    pierId: "W2",
    guildId: "G2",
    guildName: "镜湖星盘藏书亭",
    guildUv: [0.598, 0.175],
    chapters: [5, 6, 7, 8, 9, 10],
  },
  {
    act: 3,
    shortName: actNames[2]!,
    rpgTitle: "第三幕 · 浅滩词表水琴湾",
    englishKicker: "ACT III · PROJECTION & SAMPLING",
    subtitle: actAt(3).shortName,
    elevationLabel: "海拔 +1.4m",
    biomeFlavor: "翠竹石阶 · 提灯叠瀑水琴",
    labelUv: [0.84, 0.082],
    polygonUv: [
      [0.67, 0.03],
      [0.98, 0.03],
      [0.98, 0.34],
      [0.67, 0.33],
    ],
    pierId: "W3",
    guildId: "G3",
    guildName: "翠竹水琴藏书亭",
    guildUv: [0.898, 0.258],
    chapters: [11, 12],
  },
  {
    act: 4,
    shortName: actNames[3]!,
    rpgTitle: "第四幕 · 上埠双钟流式渡",
    englishKicker: "ACT IV · PREFILL & STREAMING",
    subtitle: actAt(4).shortName,
    elevationLabel: "海拔 +0.7m",
    biomeFlavor: "双石拱桥 · 双木水闸飞瀑",
    labelUv: [0.488, 0.352],
    polygonUv: [
      [0.34, 0.33],
      [0.64, 0.33],
      [0.63, 0.54],
      [0.35, 0.5],
    ],
    pierId: "W4",
    guildId: "G4",
    guildName: "上埠双闸藏书亭",
    guildUv: [0.618, 0.498],
    chapters: [13, 14, 15, 16],
  },
  {
    act: 5,
    shortName: actNames[4]!,
    rpgTitle: "第五幕 · 西岸晶格六院",
    englishKicker: "ACT V · PAGED KV & SCHEDULING",
    subtitle: actAt(5).shortName,
    elevationLabel: "海拔 0.0m",
    biomeFlavor: "粉樱花树 · 橘猫露台与荷池晶格",
    labelUv: [0.245, 0.422],
    polygonUv: [
      [0.03, 0.38],
      [0.35, 0.4],
      [0.43, 0.63],
      [0.31, 0.88],
      [0.03, 0.88],
    ],
    pierId: "W5",
    guildId: "G5",
    guildName: "西岸中枢藏书亭",
    guildUv: [0.298, 0.678],
    chapters: [17, 18, 19, 20, 21, 22],
  },
  {
    act: 6,
    shortName: actNames[5]!,
    rpgTitle: "第六幕 · 东坡达芬奇铜坊",
    englishKicker: "ACT VI · ASCEND & AI CORE",
    subtitle: actAt(6).shortName,
    elevationLabel: "海拔 −1.4m",
    biomeFlavor: "巨型双水轮 · 铜砖锻台与货栈",
    labelUv: [0.818, 0.372],
    polygonUv: [
      [0.65, 0.33],
      [0.98, 0.34],
      [0.98, 0.64],
      [0.64, 0.62],
    ],
    pierId: "W6",
    guildId: "G6",
    guildName: "东坡铜坊藏书亭",
    guildUv: [0.798, 0.542],
    chapters: [23, 24, 25, 26, 27, 28, 29],
  },
  {
    act: 7,
    shortName: actNames[6]!,
    rpgTitle: "第七幕 · 环洲多卡摆渡埠",
    englishKicker: "ACT VII · COLLECTIVES & PARALLELISM",
    subtitle: actAt(7).shortName,
    elevationLabel: "海拔 −1.9m",
    biomeFlavor: "四岛连桥环洲 · 跨溪双舟渡口",
    labelUv: [0.495, 0.645],
    polygonUv: [
      [0.31, 0.66],
      [0.64, 0.62],
      [0.65, 0.96],
      [0.31, 0.96],
    ],
    pierId: "W7",
    guildId: "G7",
    guildName: "环洲四岛藏书亭",
    guildUv: [0.392, 0.735],
    chapters: [30, 31, 32, 33, 34, 35],
  },
  {
    act: 8,
    shortName: actNames[7]!,
    rpgTitle: "第八幕 · 南湾潮汐首错灯塔",
    englishKicker: "ACT VIII · COLD BOOT & TROUBLESHOOTING",
    subtitle: actAt(8).shortName,
    elevationLabel: "海拔 −2.5m",
    biomeFlavor: "月牙潮汐港 · 防波石堤四灯塔",
    labelUv: [0.835, 0.648],
    polygonUv: [
      [0.64, 0.63],
      [0.98, 0.64],
      [0.98, 0.96],
      [0.65, 0.96],
    ],
    pierId: "W8",
    guildId: "G8",
    guildName: "南湾船坞藏书亭",
    guildUv: [0.832, 0.678],
    chapters: [36, 37, 38, 39, 40],
  },
];

export function districtMeta(act: ActId): DistrictAtlasEntry {
  return DISTRICT_ATLAS[act - 1]!;
}

/**
 * Exact visually calibrated UV coordinates [u, v] on world-map-v2.webp (1344x756)
 * for all 40 Spine courtyards (#1..#40).
 */
const COURT_UVS: Record<number, readonly [number, number]> = {
  // Act 1: NW Sawmill & Waterfall
  1: [0.115, 0.145],
  2: [0.202, 0.188],
  3: [0.185, 0.258],
  4: [0.276, 0.212],
  // Act 2: North Mirror Tarn & Twin Golden Sundial Pavilions
  5: [0.435, 0.155],
  6: [0.542, 0.145],
  7: [0.446, 0.222],
  8: [0.492, 0.246],
  9: [0.545, 0.228],
  10: [0.486, 0.302],
  // Act 3: NE Bamboo Grove & Water-Harp Cascades
  11: [0.838, 0.192],
  12: [0.792, 0.262],
  // Act 4: Upper-Center Twin Stone Arch Bridges & Twin Wooden Sluice Waterfalls
  13: [0.392, 0.395],
  14: [0.436, 0.462],
  15: [0.542, 0.456],
  16: [0.592, 0.395],
  // Act 5: Left-Center Cherry Blossom Village, Waterside Cafe Terrace & Lower-Left Lotus/Crystal Basin
  17: [0.112, 0.495],
  18: [0.232, 0.808],
  19: [0.374, 0.526],
  20: [0.082, 0.625],
  21: [0.156, 0.752],
  22: [0.262, 0.482],
  // Act 6: East Slope Twin Giant Da Vinci Wheels & Copper Forge
  23: [0.938, 0.508],
  24: [0.755, 0.445],
  25: [0.688, 0.385],
  26: [0.845, 0.468],
  27: [0.932, 0.595],
  28: [0.678, 0.595],
  29: [0.668, 0.658],
  // Act 7: Four-Island Ring Archipelago & PD Twin-Boat Ferry Pier
  30: [0.505, 0.685],
  31: [0.578, 0.638],
  32: [0.396, 0.765],
  33: [0.448, 0.835],
  34: [0.584, 0.802],
  35: [0.532, 0.868],
  // Act 8: South Crescent Tidal Harbor & Four Breakwater Lighthouses
  36: [0.896, 0.692],
  37: [0.878, 0.748],
  38: [0.782, 0.758],
  39: [0.838, 0.815],
  40: [0.738, 0.818],
};

export interface CourtyardPin {
  chapter: number;
  act: ActId;
  pageId: string;
  courtTitle: string;
  chapterTitle: string;
  oneLineInsight: string;
  uv: readonly [number, number];
  worldPoint: Point;
  x: number;
  z: number;
  gameId?: GameId;
}

const GAME_BY_CHAPTER = new Map<number, GameId>(
  ARCADE_LEVELS.map((lvl) => [lvl.primaryCourt, lvl.id as GameId]),
);

export const COURTYARD_PINS: readonly CourtyardPin[] = Array.from({ length: 40 }, (_, i) => {
  const n = i + 1;
  const ch = chapterAt(n);
  const wp = parkLandings[n]!;
  const gameId = GAME_BY_CHAPTER.get(n);
  return {
    chapter: n,
    act: ch.act as ActId,
    pageId: ch.id,
    courtTitle: courtName(n),
    chapterTitle: ch.title,
    oneLineInsight: ch.oneLineInsight,
    uv: COURT_UVS[n]!,
    worldPoint: wp,
    x: east(wp),
    z: south(wp),
    ...(gameId !== undefined ? { gameId } : {}),
  };
});

export interface WaypointPin {
  id: WaypointId;
  act: ActId;
  name: string;
  hint: string;
  uv: readonly [number, number];
  node: WaypointNode;
}

const WAYPOINT_META: Record<WaypointId, { name: string; hint: string; uv: readonly [number, number] }> = {
  W1: { name: "北林源流钟渡", hint: "第一幕锯坊溪畔 · 顺流直通上埠与西岸", uv: [0.292, 0.285] },
  W2: { name: "镜湖星盘埠", hint: "第二幕东石桥畔 · 顺流直抵西岸总渡", uv: [0.655, 0.252] },
  W3: { name: "浅滩水琴埠", hint: "第三幕竹林溪弯 · 顺流直达东坡铜坊", uv: [0.718, 0.186] },
  W4: { name: "上埠双钟渡", hint: "第四幕双石桥与双水闸下潭 · 连接北林与西岸", uv: [0.488, 0.492] },
  W5: { name: "西岸青石总渡", hint: "第五幕全园中枢 · 橘猫咖啡露台木栈渡口", uv: [0.408, 0.612] },
  W6: { name: "东坡铜坊驿", hint: "第六幕水轮渠桥 · 衔接浅滩与环洲四岛", uv: [0.746, 0.592] },
  W7: { name: "环洲摆渡埠", hint: "第七幕南岛双舟码头 · PD 跨溪枢纽", uv: [0.604, 0.914] },
  W8: { name: "南湾潮汐码头", hint: "第八幕月牙沙滩西栈桥 · 海湾航线总站", uv: [0.778, 0.762] },
  W8b: { name: "首错灯塔栈桥", hint: "第八幕防波石堤栈桥 · 直抵四座灯塔", uv: [0.762, 0.855] },
};

export const WAYPOINT_PINS: readonly WaypointPin[] = WAYPOINTS.map((node) => ({
  id: node.id,
  act: node.act,
  name: WAYPOINT_META[node.id].name,
  hint: WAYPOINT_META[node.id].hint,
  uv: WAYPOINT_META[node.id].uv,
  node,
}));

export const FERRY_SVG_PATHS: readonly { id: string; d: string }[] = [
  { id: "W1-W4", d: "M 392 215 Q 495 280 656 372" },
  { id: "W2-W4", d: "M 880 190 Q 775 285 656 372" },
  { id: "W4-W5", d: "M 656 372 Q 602 425 548 463" },
  { id: "W3-W6", d: "M 965 141 Q 1085 305 1002 448" },
  { id: "W6-W7", d: "M 1002 448 Q 915 572 812 691" },
  { id: "W5-W7", d: "M 548 463 Q 588 592 812 691" },
  { id: "W7-W8", d: "M 812 691 Q 942 680 1045 576" },
  { id: "W8-W8b", d: "M 1045 576 Q 1040 620 1024 646" },
];

export interface GameArenaPin {
  gameId: GameId;
  title: string;
  tag: string;
  goal: string;
  chapter: number;
  act: ActId;
  uv: readonly [number, number];
  worldPoint: Point;
}

export const GAME_ARENA_PINS: readonly GameArenaPin[] = ARCADE_LEVELS.map((lvl) => ({
  gameId: lvl.id as GameId,
  title: lvl.title,
  tag: lvl.code,
  goal: lvl.subtitle,
  chapter: lvl.primaryCourt,
  act: chapterAt(lvl.primaryCourt).act as ActId,
  uv: COURT_UVS[lvl.primaryCourt]!,
  worldPoint: parkLandings[lvl.primaryCourt]!,
}));

export interface GuildPavilionPin {
  id: string;
  act: ActId;
  name: string;
  uv: readonly [number, number];
  worldPoint: Point;
  sites: readonly Site[];
  counts: { total: number; courts: number; lecterns: number; valves: number; archives: number };
}

export const GUILD_PAVILION_PINS: readonly GuildPavilionPin[] = DISTRICT_ATLAS.map((d) => {
  const actSites = sites.filter((s) => chapterAt(s.chapter).act === d.act);
  const pavilion = pavilionForAct(d.act);
  return {
    id: d.guildId,
    act: d.act,
    name: d.guildName,
    uv: d.guildUv,
    worldPoint: pavilion.landing,
    sites: actSites,
    counts: {
      total: actSites.length,
      courts: actSites.filter((s) => s.kind === "court").length,
      lecterns: actSites.filter((s) => s.kind === "wiki_lectern").length,
      valves: actSites.filter((s) => s.kind === "param_valve").length,
      archives: actSites.filter((s) => s.kind === "archive_board").length,
    },
  };
});

// 51 exact control pairs (40 courts + 9 waypoints + bridge + cafe) for smooth Shepard IDW map warp.
const CONTROL_PAIRS: readonly { x: number; z: number; u: number; v: number }[] = [
  ...COURTYARD_PINS.map((c) => ({ x: c.x, z: c.z, u: c.uv[0], v: c.uv[1] })),
  ...WAYPOINT_PINS.map((w) => ({ x: w.node.x, z: w.node.z, u: w.uv[0], v: w.uv[1] })),
  { x: east(destinations.bridge), z: south(destinations.bridge), u: 0.196, v: 0.618 },
  { x: east(destinations.cafe), z: south(destinations.cafe), u: 0.322, v: 0.618 },
];

export function worldToMapUv(x: number, z: number): { u: number; v: number } {
  let sumW = 0;
  let sumU = 0;
  let sumV = 0;
  for (const anchor of CONTROL_PAIRS) {
    const d2 = (x - anchor.x) ** 2 + (z - anchor.z) ** 2;
    if (d2 < 0.01) return { u: anchor.u, v: anchor.v };
    const w = 1 / (d2 * Math.sqrt(d2) + 0.35);
    sumW += w;
    sumU += w * anchor.u;
    sumV += w * anchor.v;
  }
  return {
    u: Math.max(0.03, Math.min(0.97, sumU / sumW)),
    v: Math.max(0.04, Math.min(0.96, sumV / sumW)),
  };
}

export function mapUvToWorld(u: number, v: number): Point {
  let sumW = 0;
  let sumX = 0;
  let sumZ = 0;
  for (const anchor of CONTROL_PAIRS) {
    const d2 = (u - anchor.u) ** 2 + (v - anchor.v) ** 2;
    if (d2 < 1e-6) return point(anchor.x, anchor.z);
    const w = 1 / (d2 * d2 + 1e-4);
    sumW += w;
    sumX += w * anchor.x;
    sumZ += w * anchor.z;
  }
  return point(sumX / sumW, sumZ / sumW);
}

const ARROW_GLYPH: Record<CompassDir, string> = {
  N: "↑",
  NE: "↗",
  E: "→",
  SE: "↘",
  S: "↓",
  SW: "↙",
  W: "←",
  NW: "↖",
};

export interface LocalizedSignpostArm {
  key: string;
  arrow: string;
  label: string;
  target: WaypointTarget;
}

export function signpostArmsWithLabels(signpostId: string): LocalizedSignpostArm[] {
  const post = signpostById(signpostId) ?? SIGNPOSTS[0]!;
  return post.arms.map((arm, idx) => {
    const actTitle = actNames[arm.targetAct - 1]!;
    if (arm.targetChapter !== undefined) {
      const label = `${actTitle} · #${arm.targetChapter} ${courtName(arm.targetChapter)}`;
      return {
        key: `${post.id}-${idx}`,
        arrow: ARROW_GLYPH[arm.dir],
        label,
        target: {
          kind: "court",
          id: `court-${arm.targetChapter}`,
          act: arm.targetAct,
          chapter: arm.targetChapter,
          label: `#${arm.targetChapter} ${courtName(arm.targetChapter)}`,
          point: arm.targetPoint,
        },
      };
    }
    if (arm.targetWaypointId !== undefined) {
      const wpName = WAYPOINT_META[arm.targetWaypointId].name;
      return {
        key: `${post.id}-${idx}`,
        arrow: ARROW_GLYPH[arm.dir],
        label: `${actTitle} · ${wpName}`,
        target: {
          kind: "pier",
          id: arm.targetWaypointId,
          act: arm.targetAct,
          label: wpName,
          point: arm.targetPoint,
        },
      };
    }
    const label = `${actTitle} · 橘猫露台`;
    return {
      key: `${post.id}-${idx}`,
      arrow: ARROW_GLYPH[arm.dir],
      label,
      target: {
        kind: "point",
        id: `${post.id}-spot-${idx}`,
        act: districtAt(east(arm.targetPoint), south(arm.targetPoint)),
        label: "橘猫露台",
        point: arm.targetPoint,
      },
    };
  });
}

export type AtlasFilter = "all" | "courts" | "piers" | "games" | "guilds";

export interface AtlasSearchHit {
  id: string;
  kind: WaypointTarget["kind"];
  act: ActId;
  title: string;
  subtitle: string;
  uv: readonly [number, number];
  target: WaypointTarget;
  chapter?: number;
  gameId?: GameId;
  siteId?: string;
}

export function searchAtlasNodes(
  query: string,
  filter: AtlasFilter,
  pages?: readonly RegistryEntry[],
): AtlasSearchHit[] {
  const q = query.trim();
  const hits: AtlasSearchHit[] = [];

  if (filter === "all" || filter === "courts") {
    for (const c of COURTYARD_PINS) {
      const tokens =
        `${c.chapter} #${c.chapter} ${c.pageId} ${c.courtTitle} ${c.chapterTitle} ${c.oneLineInsight} ${actNames[c.act - 1]}`.toLowerCase();
      if (!q || matches(q, tokens)) {
        hits.push({
          id: `court-${c.chapter}`,
          kind: "court",
          act: c.act,
          title: `#${String(c.chapter).padStart(2, "0")} ${c.courtTitle}`,
          subtitle: c.chapterTitle,
          uv: c.uv,
          chapter: c.chapter,
          siteId: c.pageId,
          target: {
            kind: "court",
            id: `court-${c.chapter}`,
            act: c.act,
            chapter: c.chapter,
            label: `#${c.chapter} ${c.courtTitle}`,
            point: c.worldPoint,
          },
        });
      }
    }
  }

  if (filter === "all" || filter === "piers") {
    for (const w of WAYPOINT_PINS) {
      const tokens = `${w.id} ${w.name} ${w.hint} ${actNames[w.act - 1]} 渡口 驿站 快传`.toLowerCase();
      if (!q || matches(q, tokens)) {
        hits.push({
          id: w.id,
          kind: "pier",
          act: w.act,
          title: w.name,
          subtitle: w.hint,
          uv: w.uv,
          target: {
            kind: "pier",
            id: w.id,
            act: w.act,
            label: w.name,
            point: w.node.landing,
          },
        });
      }
    }
  }

  if (filter === "all" || filter === "games") {
    for (const g of GAME_ARENA_PINS) {
      const tokens = `game ${g.gameId} ${g.title} ${g.tag} ${g.goal} 闯关 挑战`.toLowerCase();
      if (!q || matches(q, tokens)) {
        hits.push({
          id: `game-${g.gameId}`,
          kind: "game",
          act: g.act,
          title: `关卡 ${g.gameId} · ${g.title}`,
          subtitle: g.goal,
          uv: g.uv,
          chapter: g.chapter,
          gameId: g.gameId,
          target: {
            kind: "game",
            id: `game-${g.gameId}`,
            act: g.act,
            chapter: g.chapter,
            label: g.title,
            point: g.worldPoint,
          },
        });
      }
    }
  }

  if ((filter === "all" || filter === "guilds") && q) {
    const normalizedQ = q.replace(/^--/, "").replaceAll("_", "-");
    if (pages && pages.length > 0) {
      for (const entry of catalogue(pages)) {
        if (entry.site.kind === "court") continue;
        const tokenBag = `${entry.tokens} ${entry.tokens.replaceAll("_", "-")}`;
        if (!matches(q, tokenBag) && !matches(normalizedQ, tokenBag)) continue;
        const act = chapterAt(entry.site.chapter).act as ActId;
        const guild = GUILD_PAVILION_PINS[act - 1]!;
        hits.push({
          id: `wiki-${entry.site.id}`,
          kind: "guild",
          act,
          title: entry.title,
          subtitle: `${guild.name} · 关联第 ${entry.site.chapter} 章`,
          uv: guild.uv,
          chapter: entry.site.chapter,
          siteId: entry.site.id,
          target: {
            kind: "guild",
            id: guild.id,
            act,
            chapter: entry.site.chapter,
            label: entry.title,
            point: entry.site.landing,
          },
        });
      }
    } else {
      for (const guild of GUILD_PAVILION_PINS) {
        for (const site of guild.sites) {
          if (site.kind === "court") continue;
          const rawTokens =
            `${site.id} ${site.id.replaceAll("-", " ")} ${guild.name} ${courtName(site.chapter)}`.toLowerCase();
          if (!matches(q, rawTokens) && !matches(normalizedQ, rawTokens)) continue;
          hits.push({
            id: `wiki-${site.id}`,
            kind: "guild",
            act: guild.act,
            title: site.id,
            subtitle: `${guild.name} · 关联第 ${site.chapter} 章`,
            uv: guild.uv,
            chapter: site.chapter,
            siteId: site.id,
            target: {
              kind: "guild",
              id: guild.id,
              act: guild.act,
              chapter: site.chapter,
              label: site.id,
              point: site.landing,
            },
          });
        }
      }
    }
  }

  return hits;
}
