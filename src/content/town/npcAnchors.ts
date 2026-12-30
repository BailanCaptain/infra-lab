import type { ActId } from "../../sim/town/districts";
import { ENCLAVES_BY_ACT } from "../../sim/town/enclaves";
import type { RpgEmoteKind, RpgPropPatch, RpgSpriteId } from "../../sim/town/rpgStation";
import type { NpcVisualAnchor } from "../../viz2d/town/npcStations";
import type { Lesson } from "./lessons";

export type GameAliasId = 1 | 2 | 3 | 4;
export type NpcHeadgearId = "none" | "straw_hat" | "goggles" | "scarf" | "apron";
export type NpcHandPropId = "none" | "teacup" | "ledger" | "calipers" | "scroll" | "wrench" | "lantern";
export type NpcIdleRecipeId = "tea" | "read" | "inspect" | "forge" | "watch";

export interface EnclaveOrigin {
  readonly x: number;
  readonly z: number;
  readonly y: number;
}

/**
 * Synced 1:1 with `ACT_ENCLAVES` (`3 · 2 · 3` S-Ribbon in `src/sim/town/enclaves.ts`).
 */
export const DEFAULT_ENCLAVE_CENTERS: Readonly<Record<ActId, EnclaveOrigin>> = {
  1: { x: ENCLAVES_BY_ACT[1].center[0], z: ENCLAVES_BY_ACT[1].center[1], y: ENCLAVES_BY_ACT[1].elevation },
  2: { x: ENCLAVES_BY_ACT[2].center[0], z: ENCLAVES_BY_ACT[2].center[1], y: ENCLAVES_BY_ACT[2].elevation },
  3: { x: ENCLAVES_BY_ACT[3].center[0], z: ENCLAVES_BY_ACT[3].center[1], y: ENCLAVES_BY_ACT[3].elevation },
  4: { x: ENCLAVES_BY_ACT[4].center[0], z: ENCLAVES_BY_ACT[4].center[1], y: ENCLAVES_BY_ACT[4].elevation },
  5: { x: ENCLAVES_BY_ACT[5].center[0], z: ENCLAVES_BY_ACT[5].center[1], y: ENCLAVES_BY_ACT[5].elevation },
  6: { x: ENCLAVES_BY_ACT[6].center[0], z: ENCLAVES_BY_ACT[6].center[1], y: ENCLAVES_BY_ACT[6].elevation },
  7: { x: ENCLAVES_BY_ACT[7].center[0], z: ENCLAVES_BY_ACT[7].center[1], y: ENCLAVES_BY_ACT[7].elevation },
  8: { x: ENCLAVES_BY_ACT[8].center[0], z: ENCLAVES_BY_ACT[8].center[1], y: ENCLAVES_BY_ACT[8].elevation },
};

/**
 * Lightweight visual & routing metadata needed on cold Workshop mount.
 * Full insights and examples live in lazy-loaded `npcDialogue.ts`.
 */
export interface NpcAnchorMeta {
  readonly id: string;
  readonly act: ActId;
  readonly name: string;
  readonly roleTitle: string;
  readonly sprite: RpgSpriteId;
  readonly emote: RpgEmoteKind;
  readonly spineChapters: readonly number[];
  readonly primaryChapter: number;
  readonly primaryWikiId: string;
  readonly offsetFromEnclave: { readonly dx: number; readonly dz: number };
  readonly standOffset: { readonly dx: number; readonly dz: number };
  readonly gameAlias?: GameAliasId;
  readonly isCozyEasterEgg?: boolean;
  readonly mirror?: boolean;
  readonly variant?: number;
  readonly existingBody?: boolean;
  readonly headgear?: NpcHeadgearId;
  readonly handProp?: NpcHandPropId;
  readonly idleRecipe?: NpcIdleRecipeId;
  readonly propPatch?: Omit<RpgPropPatch, "act">;
}

export type NpcStationDef = NpcAnchorMeta & NpcInsight;

export interface NpcInsight {
  readonly propLabel: string;
  readonly relatedWikiIds: readonly string[];
  readonly greeting: string;
  readonly takeaway: string;
  readonly formulaMono: string;
  readonly comparisonLabel: string;
  readonly comparisons: readonly {
    readonly label: string;
    readonly value: string;
    readonly detail: string;
  }[];
  readonly triggersFlagship?: boolean;
  readonly lessonKey?: Lesson;
}

export const NPC_ANCHORS: readonly NpcAnchorMeta[] = [
  {
    id: "npc-a1-courier",
    act: 1,
    name: "阿源",
    roleTitle: "源流递信使",
    sprite: "scholar_down_idle",
    emote: "book",
    spineChapters: [1],
    primaryChapter: 1,
    primaryWikiId: "request-overview",
    offsetFromEnclave: { dx: -3.75, dz: 2 },
    standOffset: { dx: -3.75, dz: 2.95 },
    variant: 0,
    headgear: "scarf",
    handProp: "scroll",
    idleRecipe: "read",
  },
  {
    id: "npc-a1-carver",
    act: 1,
    name: "墨叔",
    roleTitle: "梓人刻字匠",
    sprite: "carver",
    emote: "gear",
    spineChapters: [2],
    primaryChapter: 2,
    primaryWikiId: "token",
    offsetFromEnclave: { dx: 1.4, dz: 1.8 },
    standOffset: { dx: 1.4, dz: 2.7 },
    variant: 0,
    headgear: "apron",
    handProp: "calipers",
    idleRecipe: "inspect",
  },
  {
    id: "npc-a1-prism",
    act: 1,
    name: "清岚",
    roleTitle: "三棱司南师",
    sprite: "researcher",
    emote: "bulb",
    spineChapters: [3],
    primaryChapter: 3,
    primaryWikiId: "embedding",
    offsetFromEnclave: { dx: 4.1, dz: 2 },
    standOffset: { dx: 4.1, dz: 2.95 },
    mirror: true,
    variant: 1,
    headgear: "goggles",
    handProp: "ledger",
    idleRecipe: "read",
  },
  {
    id: "npc-a1-loom",
    act: 1,
    name: "鲁矩",
    roleTitle: "行列织梁木匠",
    sprite: "patcher",
    emote: "bolt",
    spineChapters: [4],
    primaryChapter: 4,
    primaryWikiId: "matmul-and-weights",
    offsetFromEnclave: { dx: 2.5, dz: 5.25 },
    standOffset: { dx: 2.5, dz: 6.2 },
    variant: 1,
    headgear: "straw_hat",
    handProp: "wrench",
    idleRecipe: "forge",
  },
  {
    id: "npc-a2-optician",
    act: 2,
    name: "星衡",
    roleTitle: "司天光学师",
    sprite: "optician",
    emote: "probe",
    spineChapters: [5, 6],
    primaryChapter: 5,
    primaryWikiId: "attention-qkv",
    offsetFromEnclave: { dx: 0, dz: 1 },
    standOffset: { dx: 0, dz: 1.95 },
    variant: 0,
    headgear: "goggles",
    handProp: "calipers",
    idleRecipe: "inspect",
  },
  {
    id: "npc-a2-gqa",
    act: 2,
    name: "汲叔",
    roleTitle: "共享分水井管事",
    sprite: "harbormaster",
    emote: "scale",
    spineChapters: [7],
    primaryChapter: 7,
    primaryWikiId: "gqa",
    offsetFromEnclave: { dx: -4.25, dz: 4.75 },
    standOffset: { dx: -4.25, dz: 5.7 },
    variant: 2,
    headgear: "straw_hat",
    handProp: "ledger",
    idleRecipe: "read",
  },
  {
    id: "npc-a2-mlp",
    act: 2,
    name: "砥石",
    roleTitle: "残差合流匠",
    sprite: "forgesmith",
    emote: "gear",
    spineChapters: [8],
    primaryChapter: 8,
    primaryWikiId: "mlp-residual-norm",
    offsetFromEnclave: { dx: 5, dz: 0.5 },
    standOffset: { dx: 5, dz: 1.45 },
    mirror: true,
    variant: 1,
    headgear: "apron",
    handProp: "wrench",
    idleRecipe: "forge",
  },
  {
    id: "npc-a2-layers",
    act: 2,
    name: "拾级",
    roleTitle: "叠瀑传灯学徒",
    sprite: "scholar_notes",
    emote: "bulb",
    spineChapters: [9],
    primaryChapter: 9,
    primaryWikiId: "layers-and-hidden",
    offsetFromEnclave: { dx: -2, dz: 0.5 },
    standOffset: { dx: -2, dz: 1.45 },
    variant: 1,
    headgear: "scarf",
    handProp: "lantern",
    idleRecipe: "watch",
  },
  {
    id: "npc-a2-moe",
    act: 2,
    name: "璇玑",
    roleTitle: "专家分水司闸官",
    sprite: "timekeeper",
    emote: "bolt",
    spineChapters: [10],
    primaryChapter: 10,
    primaryWikiId: "moe",
    offsetFromEnclave: { dx: 1.6, dz: 2.9 },
    standOffset: { dx: 0.8, dz: 3.4 },
    mirror: true,
    variant: 2,
    headgear: "none",
    handProp: "scroll",
    idleRecipe: "inspect",
  },
  {
    id: "npc-a3-lmhead",
    act: 3,
    name: "竹音",
    roleTitle: "司琴切片生",
    sprite: "scholar_down_idle",
    emote: "music",
    spineChapters: [11],
    primaryChapter: 11,
    primaryWikiId: "lm-head",
    offsetFromEnclave: { dx: -3.5, dz: 2.25 },
    standOffset: { dx: -3.5, dz: 3.2 },
    variant: 1,
    headgear: "scarf",
    handProp: "scroll",
    idleRecipe: "read",
  },
  {
    id: "npc-a3-sampler",
    act: 3,
    name: "茗心",
    roleTitle: "翠竹茶寮调温师",
    sprite: "sampler",
    emote: "scale",
    spineChapters: [12],
    primaryChapter: 12,
    primaryWikiId: "sampling",
    offsetFromEnclave: { dx: 2.5, dz: 2.25 },
    standOffset: { dx: 2.5, dz: 3.2 },
    variant: 0,
    headgear: "straw_hat",
    handProp: "teacup",
    idleRecipe: "tea",
  },
  {
    id: "npc-a3-stencil",
    act: 3,
    name: "规矩",
    roleTitle: "榫卯模具刻工",
    sprite: "patcher",
    emote: "gear",
    spineChapters: [],
    primaryChapter: 12,
    primaryWikiId: "structured-output",
    offsetFromEnclave: { dx: 0.2, dz: 2.9 },
    standOffset: { dx: 0.2, dz: 3.7 },
    mirror: true,
    variant: 2,
    headgear: "goggles",
    handProp: "calipers",
    idleRecipe: "inspect",
  },
  {
    id: "npc-a4-abacus",
    act: 4,
    name: "算珠",
    roleTitle: "蓄渠账房掌柜",
    sprite: "lockkeeper",
    emote: "bulb",
    spineChapters: [13, 14],
    primaryChapter: 14,
    primaryWikiId: "kv-cache",
    offsetFromEnclave: { dx: -0.5, dz: 0.5 },
    standOffset: { dx: 0.45, dz: 0.5 },
    variant: 1,
    headgear: "apron",
    handProp: "ledger",
    idleRecipe: "read",
  },
  {
    id: "npc-a4-timekeeper",
    act: 4,
    name: "叩钟",
    roleTitle: "首响双钟司辰员",
    sprite: "timekeeper",
    emote: "game",
    spineChapters: [15],
    primaryChapter: 15,
    primaryWikiId: "request-journey",
    offsetFromEnclave: { dx: -0.5, dz: 4.75 },
    standOffset: { dx: -0.5, dz: 5.7 },
    variant: 0,
    headgear: "goggles",
    handProp: "calipers",
    idleRecipe: "watch",
  },
  {
    id: "npc-a4-streamer",
    act: 4,
    name: "顺流",
    roleTitle: "快舟拼字邮差",
    sprite: "ferryman",
    emote: "ferry",
    spineChapters: [16],
    primaryChapter: 16,
    primaryWikiId: "streaming-output",
    offsetFromEnclave: { dx: 5.5, dz: 4 },
    standOffset: { dx: 5.5, dz: 4.95 },
    mirror: true,
    variant: 1,
    headgear: "straw_hat",
    handProp: "scroll",
    idleRecipe: "inspect",
  },
  {
    id: "npc-a5-lockkeeper",
    act: 5,
    name: "闸叔",
    roleTitle: "排班船闸司闸长",
    sprite: "watchkeeper",
    emote: "gear",
    spineChapters: [17],
    primaryChapter: 17,
    primaryWikiId: "continuous-batching",
    offsetFromEnclave: { dx: -0.25, dz: -3.7 },
    standOffset: { dx: -0.25, dz: -2.7 },
    variant: 2,
    headgear: "straw_hat",
    handProp: "lantern",
    idleRecipe: "watch",
  },
  {
    id: "npc-a5-patcher",
    propPatch: { crystalsLit: [4, 1, 3] },
    act: 5,
    name: "阿织",
    roleTitle: "晶格块表织线匠",
    sprite: "patcher",
    emote: "bulb",
    spineChapters: [18, 19],
    primaryChapter: 19,
    primaryWikiId: "block-table",
    offsetFromEnclave: { dx: 6.89, dz: 2.71 },
    standOffset: { dx: 6.89, dz: 1.71 },
    gameAlias: 1,
    variant: 0,
    existingBody: true,
    headgear: "apron",
    handProp: "calipers",
    idleRecipe: "inspect",
  },
  {
    id: "npc-a5-operator",
    propPatch: { valveIndex: 2 },
    act: 5,
    name: "阿轮",
    roleTitle: "分块水车调速工",
    sprite: "operator",
    emote: "bolt",
    spineChapters: [20],
    primaryChapter: 20,
    primaryWikiId: "chunked-prefill",
    offsetFromEnclave: { dx: -3.76, dz: -4.07 },
    standOffset: { dx: -2.8, dz: -3.4 },
    gameAlias: 2,
    variant: 0,
    existingBody: true,
    headgear: "goggles",
    handProp: "wrench",
    idleRecipe: "forge",
  },
  {
    id: "npc-a5-lotus",
    propPatch: { crystalsLit: [4, 1] },
    act: 5,
    name: "荷衣",
    roleTitle: "莲池盖印女学者",
    sprite: "sampler",
    emote: "bulb",
    spineChapters: [21],
    primaryChapter: 21,
    primaryWikiId: "prefix-caching",
    offsetFromEnclave: { dx: -3.5, dz: 3.5 },
    standOffset: { dx: -2.8, dz: 4.2 },
    gameAlias: 3,
    mirror: true,
    variant: 3,
    headgear: "scarf",
    handProp: "teacup",
    idleRecipe: "tea",
  },
  {
    id: "npc-a5-scheduler",
    act: 5,
    name: "枢衡",
    roleTitle: "调度总闸司水官",
    sprite: "researcher",
    emote: "gear",
    spineChapters: [22],
    primaryChapter: 22,
    primaryWikiId: "vllm-scheduler",
    offsetFromEnclave: { dx: 3.9, dz: -3.31 },
    standOffset: { dx: 2.5, dz: -3.8 },
    variant: 0,
    existingBody: true,
    headgear: "none",
    handProp: "ledger",
    idleRecipe: "read",
  },
  {
    id: "npc-a5-cat",
    propPatch: { purrHearts: 1 },
    act: 5,
    name: "橘猫团子",
    roleTitle: "樱畔留声机守望喵",
    sprite: "cat",
    emote: "music",
    spineChapters: [],
    primaryChapter: 18,
    primaryWikiId: "sleep-mode",
    offsetFromEnclave: { dx: -6.18, dz: 3.23 },
    standOffset: { dx: -5.3, dz: 3.4 },
    isCozyEasterEgg: true,
    variant: 0,
    existingBody: true,
    headgear: "none",
    handProp: "none",
    idleRecipe: "watch",
  },
  {
    id: "npc-a5-shiba",
    propPatch: { purrHearts: 1 },
    act: 5,
    name: "小柴",
    roleTitle: "溪谷巡桥犬",
    sprite: "cat",
    emote: "game",
    spineChapters: [],
    primaryChapter: 22,
    primaryWikiId: "async-scheduling",
    offsetFromEnclave: { dx: -6.9, dz: 0.9 },
    standOffset: { dx: -7.75, dz: 0.9 },
    isCozyEasterEgg: true,
    variant: 1,
    existingBody: true,
    headgear: "scarf",
    handProp: "none",
    idleRecipe: "watch",
  },
  {
    id: "npc-a6-anatomy",
    act: 6,
    name: "卷尺",
    roleTitle: "拆箱验账员",
    sprite: "scholar_notes",
    emote: "book",
    spineChapters: [23],
    primaryChapter: 23,
    primaryWikiId: "hf-model-anatomy",
    offsetFromEnclave: { dx: -8.5, dz: 5.5 },
    standOffset: { dx: -8.5, dz: 6.45 },
    variant: 2,
    headgear: "scarf",
    handProp: "ledger",
    idleRecipe: "read",
  },
  {
    id: "npc-a6-quant",
    act: 6,
    name: "赤锤",
    roleTitle: "铜片轧制匠",
    sprite: "optician",
    emote: "scale",
    spineChapters: [24],
    primaryChapter: 24,
    primaryWikiId: "quantization",
    offsetFromEnclave: { dx: -3, dz: 5.5 },
    standOffset: { dx: -3, dz: 6.45 },
    mirror: true,
    variant: 1,
    headgear: "goggles",
    handProp: "calipers",
    idleRecipe: "inspect",
  },
  {
    id: "npc-a6-roofline",
    act: 6,
    name: "脊点",
    roleTitle: "坡道称重师",
    sprite: "timekeeper",
    emote: "probe",
    spineChapters: [25],
    primaryChapter: 25,
    primaryWikiId: "roofline-and-metrics",
    offsetFromEnclave: { dx: -8.5, dz: 1 },
    standOffset: { dx: -7.8, dz: 1.7 },
    variant: 1,
    headgear: "straw_hat",
    handProp: "scroll",
    idleRecipe: "watch",
  },
  {
    id: "npc-a6-hardware",
    act: 6,
    name: "拓片",
    roleTitle: "昇腾四族博物匠",
    sprite: "carver",
    emote: "gear",
    spineChapters: [26],
    primaryChapter: 26,
    primaryWikiId: "hardware-devices",
    offsetFromEnclave: { dx: 4.5, dz: 1 },
    standOffset: { dx: 5.45, dz: 1 },
    mirror: true,
    variant: 1,
    headgear: "none",
    handProp: "lantern",
    idleRecipe: "inspect",
  },
  {
    id: "npc-a6-aicore",
    act: 6,
    name: "百炼",
    roleTitle: "达芬奇司锤总匠",
    sprite: "forgesmith",
    emote: "game",
    spineChapters: [27, 28],
    primaryChapter: 28,
    primaryWikiId: "ai-core",
    offsetFromEnclave: { dx: -4.25, dz: 1 },
    standOffset: { dx: -3.3, dz: 1 },
    variant: 0,
    headgear: "apron",
    handProp: "wrench",
    idleRecipe: "forge",
  },
  {
    id: "npc-a6-flash",
    act: 6,
    name: "流云",
    roleTitle: "速记冷却师",
    sprite: "lockkeeper",
    emote: "bulb",
    spineChapters: [29],
    primaryChapter: 29,
    primaryWikiId: "ascend-flash-attention",
    offsetFromEnclave: { dx: 4.5, dz: 5.5 },
    standOffset: { dx: 4.5, dz: 6.45 },
    mirror: true,
    variant: 2,
    headgear: "scarf",
    handProp: "teacup",
    idleRecipe: "tea",
  },
  {
    id: "npc-a7-collectives",
    act: 7,
    name: "同心",
    roleTitle: "环渠接力匠",
    sprite: "operator",
    emote: "game",
    spineChapters: [30],
    primaryChapter: 30,
    primaryWikiId: "collective-communication",
    offsetFromEnclave: { dx: 1, dz: -2 },
    standOffset: { dx: 0.3, dz: -1.3 },
    mirror: true,
    variant: 1,
    headgear: "goggles",
    handProp: "wrench",
    idleRecipe: "forge",
  },
  {
    id: "npc-a7-tp",
    act: 7,
    name: "双锯",
    roleTitle: "并列分轴木匠",
    sprite: "researcher",
    emote: "gear",
    spineChapters: [31],
    primaryChapter: 31,
    primaryWikiId: "tensor-parallel",
    offsetFromEnclave: { dx: -5.75, dz: 0 },
    standOffset: { dx: -5.05, dz: 0.7 },
    variant: 2,
    headgear: "apron",
    handProp: "calipers",
    idleRecipe: "inspect",
  },
  {
    id: "npc-a7-pp",
    act: 7,
    name: "节拍",
    roleTitle: "船梯号子手",
    sprite: "patcher",
    emote: "scale",
    spineChapters: [32],
    primaryChapter: 32,
    primaryWikiId: "pipeline-parallel",
    offsetFromEnclave: { dx: -2.5, dz: 0 },
    standOffset: { dx: -1.8, dz: 0.7 },
    mirror: true,
    variant: 3,
    headgear: "scarf",
    handProp: "teacup",
    idleRecipe: "tea",
  },
  {
    id: "npc-a7-dp",
    act: 7,
    name: "分流",
    roleTitle: "双埠引航员",
    sprite: "sampler",
    emote: "ferry",
    spineChapters: [33],
    primaryChapter: 33,
    primaryWikiId: "data-parallel",
    offsetFromEnclave: { dx: -5.25, dz: 4.5 },
    standOffset: { dx: -5.25, dz: 5.45 },
    variant: 2,
    headgear: "none",
    handProp: "ledger",
    idleRecipe: "read",
  },
  {
    id: "npc-a7-ep",
    act: 7,
    name: "飞骑",
    roleTitle: "专家驿站均衡使",
    sprite: "scholar_down_idle",
    emote: "bolt",
    spineChapters: [34],
    primaryChapter: 34,
    primaryWikiId: "expert-parallel",
    offsetFromEnclave: { dx: -2.5, dz: 4.5 },
    standOffset: { dx: -2.5, dz: 5.45 },
    mirror: true,
    variant: 2,
    headgear: "scarf",
    handProp: "scroll",
    idleRecipe: "inspect",
  },
  {
    id: "npc-a7-ferryman",
    act: 7,
    name: "渡川",
    roleTitle: "跨溪摆渡老船夫",
    sprite: "ferryman",
    emote: "ferry",
    spineChapters: [35],
    primaryChapter: 35,
    primaryWikiId: "pd-disaggregation",
    offsetFromEnclave: { dx: 1, dz: 4.5 },
    standOffset: { dx: 1, dz: 5.45 },
    gameAlias: 4,
    variant: 0,
    headgear: "straw_hat",
    handProp: "lantern",
    idleRecipe: "watch",
  },
  {
    id: "npc-a8-harbormaster",
    act: 8,
    name: "量潮",
    roleTitle: "港务水位工程师",
    sprite: "harbormaster",
    emote: "scale",
    spineChapters: [36, 37],
    primaryChapter: 37,
    primaryWikiId: "kv-cache-memory-profiling",
    offsetFromEnclave: { dx: -4.5, dz: -0.25 },
    standOffset: { dx: -4.5, dz: 0.7 },
    variant: 0,
    headgear: "goggles",
    handProp: "calipers",
    idleRecipe: "inspect",
  },
  {
    id: "npc-a8-quartermaster",
    act: 8,
    name: "排雷",
    roleTitle: "起服军需官",
    sprite: "lockkeeper",
    emote: "gear",
    spineChapters: [38],
    primaryChapter: 38,
    primaryWikiId: "ascend-env-and-serve",
    offsetFromEnclave: { dx: -1.5, dz: 0 },
    standOffset: { dx: -1.5, dz: -0.95 },
    mirror: true,
    variant: 3,
    headgear: "apron",
    handProp: "scroll",
    idleRecipe: "read",
  },
  {
    id: "npc-a8-buoy",
    act: 8,
    name: "准星",
    roleTitle: "压测航标计时员",
    sprite: "timekeeper",
    emote: "game",
    spineChapters: [39],
    primaryChapter: 39,
    primaryWikiId: "inference-benchmarking",
    offsetFromEnclave: { dx: 1.75, dz: 0 },
    standOffset: { dx: 1.75, dz: -0.95 },
    variant: 3,
    headgear: "straw_hat",
    handProp: "ledger",
    idleRecipe: "read",
  },
  {
    id: "npc-a8-watchkeeper",
    propPatch: { highlightRank: 3 },
    act: 8,
    name: "溯光",
    roleTitle: "首错灯塔守望员",
    sprite: "watchkeeper",
    emote: "alert",
    spineChapters: [40],
    primaryChapter: 40,
    primaryWikiId: "inference-troubleshooting",
    offsetFromEnclave: { dx: 5.75, dz: 3.75 },
    standOffset: { dx: 5.75, dz: 4.7 },
    variant: 0,
    headgear: "none",
    handProp: "lantern",
    idleRecipe: "watch",
  },
];

const ANCHOR_BY_ID = new Map<string, NpcAnchorMeta>(NPC_ANCHORS.map((s) => [s.id, s]));
const ANCHOR_BY_CHAPTER = new Map<number, NpcAnchorMeta>();
for (const anchor of NPC_ANCHORS) {
  for (const ch of anchor.spineChapters) {
    if (!ANCHOR_BY_CHAPTER.has(ch)) ANCHOR_BY_CHAPTER.set(ch, anchor);
  }
}
const ANCHOR_BY_GAME = new Map<GameAliasId, NpcAnchorMeta>();
for (const anchor of NPC_ANCHORS) {
  if (anchor.gameAlias !== undefined) ANCHOR_BY_GAME.set(anchor.gameAlias, anchor);
}

export function anchorById(id: string): NpcAnchorMeta | undefined {
  return ANCHOR_BY_ID.get(id);
}

export function anchorsForAct(act: ActId | number): readonly NpcAnchorMeta[] {
  const safeAct = Math.max(1, Math.min(8, Math.trunc(act))) as ActId;
  return NPC_ANCHORS.filter((s) => s.act === safeAct);
}

export function anchorForChapter(chapter: number): NpcAnchorMeta {
  const clamped = Math.max(1, Math.min(40, Math.trunc(chapter)));
  return ANCHOR_BY_CHAPTER.get(clamped) ?? NPC_ANCHORS[0]!;
}

export function anchorForGameAlias(game: number): NpcAnchorMeta | undefined {
  if (game === 1 || game === 2 || game === 3 || game === 4) {
    return ANCHOR_BY_GAME.get(game);
  }
  return undefined;
}

export function resolveNpcWorldCoord(
  station: Pick<NpcAnchorMeta, "act" | "offsetFromEnclave">,
  enclaveCenter: { readonly x: number; readonly z: number } = DEFAULT_ENCLAVE_CENTERS[station.act],
): { readonly x: number; readonly z: number } {
  return {
    x: Number((enclaveCenter.x + station.offsetFromEnclave.dx).toFixed(3)),
    z: Number((enclaveCenter.z + station.offsetFromEnclave.dz).toFixed(3)),
  };
}

export function resolveNpcStandCoord(
  station: Pick<NpcAnchorMeta, "act" | "standOffset">,
  enclaveCenter: { readonly x: number; readonly z: number } = DEFAULT_ENCLAVE_CENTERS[station.act],
): { readonly x: number; readonly z: number } {
  return {
    x: Number((enclaveCenter.x + station.standOffset.dx).toFixed(3)),
    z: Number((enclaveCenter.z + station.standOffset.dz).toFixed(3)),
  };
}

export function toNpcVisualAnchor(
  station: Pick<
    NpcAnchorMeta,
    | "id"
    | "act"
    | "primaryChapter"
    | "sprite"
    | "emote"
    | "offsetFromEnclave"
    | "mirror"
    | "variant"
    | "headgear"
    | "handProp"
    | "idleRecipe"
    | "existingBody"
  >,
  enclaveCenter?: { readonly x: number; readonly z: number },
  existingBody?: boolean,
): NpcVisualAnchor {
  const pos = resolveNpcWorldCoord(station, enclaveCenter);
  const useExistingBody = Boolean(existingBody) || Boolean(station.existingBody);
  return {
    stationId: station.id,
    act: station.act,
    chapter: station.primaryChapter,
    x: pos.x,
    z: pos.z,
    sprite: station.sprite,
    emote: station.emote,
    emoteAtRest: true,
    ...(station.mirror ? { mirror: true } : {}),
    ...(station.variant !== undefined ? { variant: station.variant } : {}),
    ...(station.headgear ? { headgear: station.headgear } : {}),
    ...(station.handProp ? { handProp: station.handProp } : {}),
    ...(station.idleRecipe ? { idleRecipe: station.idleRecipe } : {}),
    ...(useExistingBody ? { existingBody: true } : {}),
  };
}
