import { type ActId, districtAt, type WaypointTarget } from "../../sim/town/districts";
import { ACT_ENCLAVES, enclaveForAct } from "../../sim/town/enclaves";
import { waterLine } from "../../sim/town/park";
import { pavilionForAct } from "../../sim/town/pavilions";
import { type CompassDir, SIGNPOSTS, signpostById } from "../../sim/town/signposts";
import {
  FERRY_ROUTES,
  sampleFerrySpline,
  WAYPOINTS,
  type WaypointId,
  type WaypointNode,
} from "../../sim/town/waypoints";
import { cos, east, height, type Point, parkLandings, point, sin, south } from "../../sim/town/world";
import type { RegistryEntry } from "../wiki/schema";
import { catalogue, matches, type Site, sites } from "./catalogue";
import { actAt, chapterAt } from "./course";
import { actNames, courtName } from "./courts";
import { GUILD_PAVILION_LORE } from "./guildPavilions";
import worldMapUrl from "./world-map-v2.webp";

export const WORLD_MAP_WIDTH = 1600;
export const WORLD_MAP_HEIGHT = 900;
/** Exact 1:1 horizontal/vertical orthographic span (metres) matching live 3D overview baking at 1600x900. */
export const WORLD_MAP_SPAN_X = 128;
export const WORLD_MAP_SPAN_Y = (WORLD_MAP_SPAN_X * WORLD_MAP_HEIGHT) / WORLD_MAP_WIDTH;

export function worldMapAssetUrl(): string {
  return worldMapUrl;
}

/**
 * Exact 1:1 orthographic projection matching live 3D WebGL2 overview (`world-map-v2.webp`, 1600×900, 128m × 72m).
 * Zero pixel drift between 3D world coordinates (x, z) and M-map pins.
 */
export function worldToMapUv(x: number, z: number): { u: number; v: number } {
  const y = height(x, z);
  const u = 0.5 + x / WORLD_MAP_SPAN_X;
  const v = 0.5 + (z * sin - y * cos) / WORLD_MAP_SPAN_Y;
  return {
    u: Math.max(0.01, Math.min(0.99, u)),
    v: Math.max(0.01, Math.min(0.99, v)),
  };
}

/**
 * Exact inverse of `worldToMapUv` solving `f(z) = z * sin - height(x, z) * cos - targetPy = 0`
 * via 64-interval sign-change bracketing + 24-step bisection across [-46, +46] (< 1e-4m even on steep cliffs).
 */
export function mapUvToWorld(u: number, v: number): Point {
  const x = (u - 0.5) * WORLD_MAP_SPAN_X;
  const targetPy = (v - 0.5) * WORLD_MAP_SPAN_Y;
  const f = (z: number) => z * sin - height(x, z) * cos - targetPy;

  const zMin = -46;
  const zMax = 46;
  const steps = 64;
  const dz = (zMax - zMin) / steps;
  const approxZ = targetPy / sin;

  let bestLo = zMin;
  let bestHi = zMax;
  let bestDist = Infinity;
  let prevZ = zMin;
  let prevF = f(prevZ);

  for (let i = 1; i <= steps; i++) {
    const curZ = zMin + i * dz;
    const curF = f(curZ);
    if ((prevF <= 0 && curF >= 0) || (prevF >= 0 && curF <= 0)) {
      const midDist = Math.abs(0.5 * (prevZ + curZ) - approxZ);
      if (midDist < bestDist) {
        bestDist = midDist;
        bestLo = prevZ;
        bestHi = curZ;
      }
    }
    prevZ = curZ;
    prevF = curF;
  }

  let lo = bestLo;
  let hi = bestHi;
  let fLo = f(lo);
  for (let i = 0; i < 24; i++) {
    const mid = 0.5 * (lo + hi);
    const fMid = f(mid);
    if (Math.abs(fMid) < 1e-6) {
      lo = mid;
      hi = mid;
      break;
    }
    if ((fLo <= 0 && fMid <= 0) || (fLo >= 0 && fMid >= 0)) {
      lo = mid;
      fLo = fMid;
    } else {
      hi = mid;
    }
  }
  return point(x, 0.5 * (lo + hi));
}

function waterToMapUv(x: number, z: number): { u: number; v: number } {
  const wy = waterLine(x, z);
  const u = 0.5 + x / WORLD_MAP_SPAN_X;
  const v = 0.5 + (z * sin - wy * cos) / WORLD_MAP_SPAN_Y;
  return {
    u: Math.max(0.01, Math.min(0.99, u)),
    v: Math.max(0.01, Math.min(0.99, v)),
  };
}

function projectTuple(x: number, z: number): readonly [number, number] {
  const { u, v } = worldToMapUv(x, z);
  return [Number(u.toFixed(4)), Number(v.toFixed(4))] as const;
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

function guildUvFor(act: ActId): readonly [number, number] {
  const pav = pavilionForAct(act);
  return projectTuple(pav.x, pav.z);
}

function enclaveLabelUvFor(act: ActId): readonly [number, number] {
  const enc = enclaveForAct(act);
  return projectTuple(enc.center[0], enc.plazaBounds[1] - 1.2);
}

function enclavePolygonUvFor(act: ActId): readonly (readonly [number, number])[] {
  const [x0, z0, x1, z1] = enclaveForAct(act).plazaBounds;
  const padX = 2.6;
  const padZ = 2.2;
  return [
    projectTuple(x0 - padX, z0 - padZ),
    projectTuple(x1 + padX, z0 - padZ),
    projectTuple(x1 + padX, z1 + padZ),
    projectTuple(x0 - padX, z1 + padZ),
  ];
}

/**
 * 1:1 orthographic UV anchors for the 8 sequential `3 · 2 · 3` Act Enclave centers (`01 -> 08`).
 */
export const SEQUENTIAL_SPINE_UV_POINTS: readonly (readonly [u: number, v: number])[] = ACT_ENCLAVES.map(
  (enc) => projectTuple(enc.center[0], enc.center[1]),
);

/**
 * Smooth SVG path in `WORLD_MAP_WIDTH × WORLD_MAP_HEIGHT` (`1600×900`) coordinates tracing the
 * `1 -> 2 -> 3 -> 4 -> 5 -> 6 -> 7 -> 8` S-Ribbon through every Enclave center and connecting bridge (`B1..B7`).
 */
export const SEQUENTIAL_SPINE_SVG_PATH: string = (() => {
  const knots: Array<readonly [number, number]> = [];
  for (const enc of ACT_ENCLAVES) {
    knots.push(projectTuple(enc.center[0], enc.center[1]));
    if (enc.bridgeToNext) {
      knots.push(projectTuple(enc.bridgeToNext.x, enc.bridgeToNext.z));
    }
  }
  const px = (uv: readonly [number, number]) =>
    `${(uv[0] * WORLD_MAP_WIDTH).toFixed(1)} ${(uv[1] * WORLD_MAP_HEIGHT).toFixed(1)}`;
  if (knots.length === 0) return "";
  const cmds: string[] = [`M ${px(knots[0]!)}`];
  for (let i = 1; i < knots.length - 1; i++) {
    const cur = knots[i]!;
    const next = knots[i + 1]!;
    const mid: readonly [number, number] = [(cur[0] + next[0]) * 0.5, (cur[1] + next[1]) * 0.5];
    cmds.push(`Q ${px(cur)} ${px(mid)}`);
  }
  if (knots.length > 1) {
    cmds.push(`L ${px(knots[knots.length - 1]!)}`);
  }
  return cmds.join(" ");
})();

export const DISTRICT_ATLAS: readonly DistrictAtlasEntry[] = [
  {
    act: 1,
    shortName: enclaveForAct(1).name,
    rpgTitle: "第一幕 · 北林活字源流坊",
    englishKicker: "ACT I · TOKENIZATION & EMBEDDING",
    subtitle: actAt(1).shortName,
    elevationLabel: "海拔 +2.8m",
    biomeFlavor: "雪松飞瀑 · 水车原木锯坊",
    labelUv: enclaveLabelUvFor(1),
    polygonUv: enclavePolygonUvFor(1),
    pierId: "W1",
    guildId: "G1",
    guildName: GUILD_PAVILION_LORE.G1.title,
    guildUv: guildUvFor(1),
    chapters: [1, 2, 3, 4],
  },
  {
    act: 2,
    shortName: enclaveForAct(2).name,
    rpgTitle: "第二幕 · 镜台观星分水岭",
    englishKicker: "ACT II · ATTENTION & MOE",
    subtitle: actAt(2).shortName,
    elevationLabel: "海拔 +2.4m",
    biomeFlavor: "双穹日晷亭 · 镜池汀步分水",
    labelUv: enclaveLabelUvFor(2),
    polygonUv: enclavePolygonUvFor(2),
    pierId: "W2",
    guildId: "G2",
    guildName: GUILD_PAVILION_LORE.G2.title,
    guildUv: guildUvFor(2),
    chapters: [5, 6, 7, 8, 9, 10],
  },
  {
    act: 3,
    shortName: enclaveForAct(3).name,
    rpgTitle: "第三幕 · 翠竹词表水琴湾",
    englishKicker: "ACT III · PROJECTION & SAMPLING",
    subtitle: actAt(3).shortName,
    elevationLabel: "海拔 +1.9m",
    biomeFlavor: "翠竹石阶 · 提灯叠瀑水琴",
    labelUv: enclaveLabelUvFor(3),
    polygonUv: enclavePolygonUvFor(3),
    pierId: "W3",
    guildId: "G3",
    guildName: GUILD_PAVILION_LORE.G3.title,
    guildUv: guildUvFor(3),
    chapters: [11, 12],
  },
  {
    act: 4,
    shortName: enclaveForAct(4).name,
    rpgTitle: "第四幕 · 上埠双钟流式渡",
    englishKicker: "ACT IV · PREFILL & STREAMING",
    subtitle: actAt(4).shortName,
    elevationLabel: "海拔 +0.8m",
    biomeFlavor: "双石拱桥 · 双木水闸飞瀑",
    labelUv: enclaveLabelUvFor(4),
    polygonUv: enclavePolygonUvFor(4),
    pierId: "W4",
    guildId: "G4",
    guildName: GUILD_PAVILION_LORE.G4.title,
    guildUv: guildUvFor(4),
    chapters: [13, 14, 15, 16],
  },
  {
    act: 5,
    shortName: enclaveForAct(5).name,
    rpgTitle: "第五幕 · 西岸晶格中枢院",
    englishKicker: "ACT V · PAGED KV & SCHEDULING",
    subtitle: actAt(5).shortName,
    elevationLabel: "海拔 0.0m",
    biomeFlavor: "粉樱花树 · 橘猫露台与荷池晶格",
    labelUv: enclaveLabelUvFor(5),
    polygonUv: enclavePolygonUvFor(5),
    pierId: "W5",
    guildId: "G5",
    guildName: GUILD_PAVILION_LORE.G5.title,
    guildUv: guildUvFor(5),
    chapters: [17, 18, 19, 20, 21, 22],
  },
  {
    act: 6,
    shortName: enclaveForAct(6).name,
    rpgTitle: "第六幕 · 西湾达芬奇铜坊",
    englishKicker: "ACT VI · ASCEND & AI CORE",
    subtitle: actAt(6).shortName,
    elevationLabel: "海拔 −1.4m",
    biomeFlavor: "巨型双水轮 · 铜砖锻台与货栈",
    labelUv: enclaveLabelUvFor(6),
    polygonUv: enclavePolygonUvFor(6),
    pierId: "W6",
    guildId: "G6",
    guildName: GUILD_PAVILION_LORE.G6.title,
    guildUv: guildUvFor(6),
    chapters: [23, 24, 25, 26, 27, 28, 29],
  },
  {
    act: 7,
    shortName: enclaveForAct(7).name,
    rpgTitle: "第七幕 · 环洲多卡摆渡埠",
    englishKicker: "ACT VII · COLLECTIVES & PARALLELISM",
    subtitle: actAt(7).shortName,
    elevationLabel: "海拔 −1.9m",
    biomeFlavor: "四岛连桥环洲 · 跨溪双舟渡口",
    labelUv: enclaveLabelUvFor(7),
    polygonUv: enclavePolygonUvFor(7),
    pierId: "W7",
    guildId: "G7",
    guildName: GUILD_PAVILION_LORE.G7.title,
    guildUv: guildUvFor(7),
    chapters: [30, 31, 32, 33, 34, 35],
  },
  {
    act: 8,
    shortName: enclaveForAct(8).name,
    rpgTitle: "第八幕 · 南湾潮汐首错灯塔",
    englishKicker: "ACT VIII · COLD BOOT & TROUBLESHOOTING",
    subtitle: actAt(8).shortName,
    elevationLabel: "海拔 −2.5m",
    biomeFlavor: "月牙潮汐港 · 防波石堤四灯塔",
    labelUv: enclaveLabelUvFor(8),
    polygonUv: enclavePolygonUvFor(8),
    pierId: "W8",
    guildId: "G8",
    guildName: GUILD_PAVILION_LORE.G8.title,
    guildUv: guildUvFor(8),
    chapters: [36, 37, 38, 39, 40],
  },
];

export function districtMeta(act: ActId): DistrictAtlasEntry {
  return DISTRICT_ATLAS[act - 1]!;
}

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
}

export const COURTYARD_PINS: readonly CourtyardPin[] = Array.from({ length: 40 }, (_, i) => {
  const n = i + 1;
  const ch = chapterAt(n);
  const wp = parkLandings[n]!;
  const x = east(wp);
  const z = south(wp);
  return {
    chapter: n,
    act: ch.act as ActId,
    pageId: ch.id,
    courtTitle: courtName(n),
    chapterTitle: ch.title,
    oneLineInsight: ch.oneLineInsight,
    uv: projectTuple(x, z),
    worldPoint: wp,
    x,
    z,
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

const WAYPOINT_META: Record<WaypointId, { name: string; hint: string }> = {
  W1: { name: "北林源流钟渡", hint: "第一幕锯坊溪畔 · 顺流衔接镜台与西湾水系" },
  W2: { name: "镜湖星盘埠", hint: "第二幕观星石桥畔 · 顺流直抵西岸总渡" },
  W3: { name: "浅滩水琴埠", hint: "第三幕翠竹溪弯 · 顺流直达上埠双钟渡" },
  W4: { name: "上埠双钟渡", hint: "第四幕东岸双水闸下潭 · 衔接翠竹水琴与西岸中枢" },
  W5: { name: "西岸青石总渡", hint: "第五幕全园中枢 · 橘猫咖啡露台木栈渡口" },
  W6: { name: "西湾铜坊驿", hint: "第六幕铜坊锻台渠桥 · 衔接西岸中枢与环洲渡口" },
  W7: { name: "环洲摆渡埠", hint: "第七幕南洲双舟码头 · 多卡跨溪通信枢纽" },
  W8: { name: "南湾潮汐码头", hint: "第八幕月牙港主栈桥 · 海湾航线总站" },
  W8b: { name: "首错灯塔栈桥", hint: "第八幕防波石堤栈桥 · 直抵南湾灯塔群" },
};

export const WAYPOINT_PINS: readonly WaypointPin[] = WAYPOINTS.map((node) => ({
  id: node.id,
  act: node.act,
  name: WAYPOINT_META[node.id].name,
  hint: WAYPOINT_META[node.id].hint,
  uv: projectTuple(node.x, node.z),
  node,
}));

const FERRY_SPLINE_SAMPLES = 24;

export const FERRY_SVG_PATHS: readonly { id: string; d: string }[] = FERRY_ROUTES.filter(
  (_, idx) => idx % 2 === 0,
).map((route) => {
  const cmds: string[] = [];
  for (let i = 0; i <= FERRY_SPLINE_SAMPLES; i++) {
    const sample = sampleFerrySpline(route.knots, i / FERRY_SPLINE_SAMPLES);
    const { u, v } = waterToMapUv(sample.x, sample.z);
    const px = (u * WORLD_MAP_WIDTH).toFixed(1);
    const py = (v * WORLD_MAP_HEIGHT).toFixed(1);
    cmds.push(`${i === 0 ? "M" : "L"} ${px} ${py}`);
  }
  return { id: `${route.from}-${route.to}`, d: cmds.join(" ") };
});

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

export type AtlasFilter = "all" | "courts" | "piers" | "guilds";

export interface AtlasSearchHit {
  id: string;
  kind: WaypointTarget["kind"];
  act: ActId;
  title: string;
  subtitle: string;
  uv: readonly [number, number];
  target: WaypointTarget;
  chapter?: number;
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
    const numericMatch = q.match(/^#?0*(\d{1,2})$/);
    const exactChapter = numericMatch ? Number(numericMatch[1]) : null;
    const exactCourtHits: AtlasSearchHit[] = [];
    const fuzzyCourtHits: AtlasSearchHit[] = [];
    for (const c of COURTYARD_PINS) {
      const pad = String(c.chapter).padStart(2, "0");
      const tokens =
        `${pad} #${pad} ${c.chapter} #${c.chapter} 第${c.chapter}章 第${pad}章 ${c.pageId} ${c.courtTitle} ${c.chapterTitle} ${c.oneLineInsight} ${DISTRICT_ATLAS[c.act - 1]!.shortName} ${actNames[c.act - 1]}`.toLowerCase();
      const isExact = exactChapter !== null && c.chapter === exactChapter;
      if (!q || isExact || matches(q, tokens)) {
        const hit: AtlasSearchHit = {
          id: `court-${c.chapter}`,
          kind: "court",
          act: c.act,
          title: `#${pad} ${c.courtTitle}`,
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
        };
        if (isExact) exactCourtHits.push(hit);
        else fuzzyCourtHits.push(hit);
      }
    }
    hits.push(...exactCourtHits, ...fuzzyCourtHits);
  }

  if (filter === "all" || filter === "piers") {
    for (const w of WAYPOINT_PINS) {
      const tokens =
        `${w.id} ${w.name} ${w.hint} ${DISTRICT_ATLAS[w.act - 1]!.shortName} ${actNames[w.act - 1]} 渡口 驿站 快传`.toLowerCase();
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
            point: guild.worldPoint,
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
              point: guild.worldPoint,
            },
          });
        }
      }
    }
  }

  return hits;
}
