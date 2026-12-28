import type { ActId } from "../../sim/town/districts";
import { markers } from "../../sim/town/markers";
import {
  type BiomeId,
  GUILD_PAVILIONS,
  type GuildPavilionId,
  type GuildPavilionNode,
  pavilionById,
  pavilionForAct,
  pavilionForChapter,
} from "../../sim/town/pavilions";
import { type Point, parkLandings } from "../../sim/town/world";
import { pageDisplayTitle } from "../wiki/param-display";
import type { RegistryEntry } from "../wiki/schema";
import { binding } from "./binding";
import { matches } from "./catalogue";
import { actAt, chapterAt, chapters } from "./course";
import { actNames, courtName } from "./courts";

export type GuildShelfKind = "main" | "topic" | "valve";

export const GUILD_SHELF_LABELS: Record<GuildShelfKind, string> = {
  main: "本幕主线院落",
  topic: "延伸专题书架",
  valve: "铜轮参数台",
};

export interface GuildPavilionLore {
  id: GuildPavilionId;
  act: ActId;
  title: string;
  districtName: string;
  keeperTitle: string;
  motto: string;
}

export const GUILD_PAVILION_LORE: Record<GuildPavilionId, GuildPavilionLore> = {
  G1: {
    id: "G1",
    act: 1,
    title: "北林字坊藏书亭",
    districtName: actNames[0]!,
    keeperTitle: "梓人刻字行会",
    motto: "雪松溪畔收纳分词、多模态编码与请求入口全部典籍。",
  },
  G2: {
    id: "G2",
    act: 2,
    title: "镜台观星藏书亭",
    districtName: actNames[1]!,
    keeperTitle: "司天光学行会",
    motto: "镜池穹顶之下汇集注意力变体、MLA、线性注意力与专家路由卷宗。",
  },
  G3: {
    id: "G3",
    act: 3,
    title: "翠竹水琴藏书亭",
    districtName: actNames[2]!,
    keeperTitle: "律吕采样行会",
    motto: "竹林叠瀑旁陈列词表投影、结构化输出与采样温控手札。",
  },
  G4: {
    id: "G4",
    act: 4,
    title: "上埠双钟藏书亭",
    districtName: actNames[3]!,
    keeperTitle: "漕运流式行会",
    motto: "双钟水闸旁收纳预填充、投机解码、KV 量化与并发流式响应船谱。",
  },
  G5: {
    id: "G5",
    act: 5,
    title: "西岸中枢藏书亭",
    districtName: actNames[4]!,
    keeperTitle: "溪谷晶格总书院",
    motto: "青石桥畔统管分页块表、前缀共享、连续批处理与多级卸载核心馆藏。",
  },
  G6: {
    id: "G6",
    act: 6,
    title: "西湾铜坊藏书亭",
    districtName: actNames[5]!,
    keeperTitle: "达芬奇百炼铜坊",
    motto: "西湾赤铜水轮下归档昇腾 NPU 架构、算子流水、量化轧制与内核调优铜阀。",
  },
  G7: {
    id: "G7",
    act: 7,
    title: "环洲摆渡藏书亭",
    districtName: actNames[6]!,
    keeperTitle: "群岛摆渡海图阁",
    motto: "四岛连桥汇集集合通信、TP/PP/DP/EP 并行、EPLB 均衡与 PD 分离阀谱。",
  },
  G8: {
    id: "G8",
    act: 8,
    title: "南湾船坞藏书亭",
    districtName: actNames[7]!,
    keeperTitle: "潮汐港务航志馆",
    motto: "防波石堤旁收录图编译冷启动、显存水位预算、压测基线与首错排障航志。",
  },
};

export interface GuildArchiveSlot {
  pageId: string;
  pavilionId: GuildPavilionId;
  act: ActId;
  chapter: number;
  shelf: GuildShelfKind;
  originKind: "court" | "wiki_lectern" | "param_valve" | "archive_board";
  isBenchmarkDossier: boolean;
  landing: Point;
}

export interface GuildCatalogueItem extends GuildArchiveSlot {
  title: string;
  chapterName: string;
  page: RegistryEntry;
  tokens: string;
}

export interface GuildPavilionCatalogue {
  pavilion: GuildPavilionNode;
  lore: GuildPavilionLore;
  biome: BiomeId;
  actTitle: string;
  mainCourts: readonly GuildCatalogueItem[];
  topicShelf: readonly GuildCatalogueItem[];
  valveBench: readonly GuildCatalogueItem[];
  allItems: readonly GuildCatalogueItem[];
}

const MAIN_SLOTS: readonly GuildArchiveSlot[] = chapters.map(({ id, num }) => {
  const pav = pavilionForChapter(num);
  return {
    pageId: id,
    pavilionId: pav.id,
    act: pav.act,
    chapter: num,
    shelf: "main",
    originKind: "court",
    isBenchmarkDossier: false,
    landing: parkLandings[num] ?? pav.landing,
  };
});

const ARCHIVED_WAYSIDE_SLOTS: readonly GuildArchiveSlot[] = markers.map((m) => {
  const pav = pavilionForChapter(m.chapter);
  const shelf: GuildShelfKind = m.kind === "param_valve" ? "valve" : "topic";
  return {
    pageId: binding[m.key],
    pavilionId: pav.id,
    act: pav.act,
    chapter: m.chapter,
    shelf,
    originKind: m.kind,
    isBenchmarkDossier: m.kind === "archive_board",
    // Wayside pages now walk cleanly to their District Guild Pavilion plaza
    landing: pav.landing,
  };
});

export const ALL_GUILD_SLOTS: readonly GuildArchiveSlot[] = [...MAIN_SLOTS, ...ARCHIVED_WAYSIDE_SLOTS];

const SLOT_BY_PAGE_ID = new Map<string, GuildArchiveSlot>(ALL_GUILD_SLOTS.map((s) => [s.pageId, s]));

export function guildSlotForPage(pageId: string): GuildArchiveSlot | undefined {
  return SLOT_BY_PAGE_ID.get(pageId);
}

export function buildGuildCatalogues(pages: readonly RegistryEntry[]): readonly GuildPavilionCatalogue[] {
  const pageById = new Map(pages.map((p) => [p.id, p]));

  return GUILD_PAVILIONS.map((pavilion) => {
    const lore = GUILD_PAVILION_LORE[pavilion.id];
    const actInfo = actAt(pavilion.act);
    const items: GuildCatalogueItem[] = [];

    for (const slot of ALL_GUILD_SLOTS) {
      if (slot.pavilionId !== pavilion.id) continue;
      const page = pageById.get(slot.pageId);
      if (!page) continue;
      const title = pageDisplayTitle(page);
      const chapterName = courtName(slot.chapter);
      const chapterInfo = chapterAt(slot.chapter);
      const tokens = [
        slot.pageId,
        title,
        `#${slot.chapter}`,
        slot.chapter,
        chapterName,
        chapterInfo.title,
        lore.title,
        lore.districtName,
        page.title,
        ...page.aliases,
        ...(page.legacyIds ?? []),
      ]
        .join(" ")
        .toLowerCase();

      items.push({
        ...slot,
        title,
        chapterName,
        page,
        tokens,
      });
    }

    items.sort((a, b) => a.chapter - b.chapter || a.title.localeCompare(b.title, "zh-CN"));

    return {
      pavilion,
      lore,
      biome: pavilion.biome,
      actTitle: actInfo.actTitle,
      mainCourts: items.filter((i) => i.shelf === "main"),
      topicShelf: items.filter((i) => i.shelf === "topic"),
      valveBench: items.filter((i) => i.shelf === "valve"),
      allItems: items,
    };
  });
}

export function filterGuildItems(
  catalogue: GuildPavilionCatalogue,
  shelf: GuildShelfKind | "all",
  query: string,
): readonly GuildCatalogueItem[] {
  const source =
    shelf === "main"
      ? catalogue.mainCourts
      : shelf === "topic"
        ? catalogue.topicShelf
        : shelf === "valve"
          ? catalogue.valveBench
          : catalogue.allItems;
  if (!query.trim()) return source;
  return source.filter((item) => matches(query, item.tokens));
}

export { pavilionById, pavilionForAct, pavilionForChapter };
