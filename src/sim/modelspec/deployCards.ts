/**
 * 昇腾 6 款计算卡规格与节点上限单真源。
 * 由 `deployCalculator.ts` 统一 re-export 以保持外部导入 100% 向后兼容。
 */

import { type AscendFamily, VERIFIED_COMMITS } from "../rules/types";

export type AscendCalcCardId = "a2-64g" | "a2-32g" | "a3-die64g" | "310p-24g" | "950dt-128g" | "950pr-128g";

export type AscendInterconnectTier = "hccs" | "hccs-dual-die" | "pcie-duo" | "ub-mesh";

export interface AscendCalcCardSpec {
  id: AscendCalcCardId;
  name: string;
  shortName: string;
  enName: string;
  family: AscendFamily;
  /** Exact hardware column key used by `src/sim/modelspec/support/` tables. */
  supportMatrixHardwareKey: "A2" | "A3" | "310P" | "950DT" | "950PR";
  provenance?: "analytical";
  peakMxfp4Tflops?: number;
  /** Official vllm-ascend Dockerfile name for this hardware family. */
  dockerfileName: string;
  /** Case-insensitive CLI / URL / metadata aliases normalized to this SKU ID. */
  aliases: readonly string[];
  hbmGiB: number;
  /** Explicit alias of `hbmGiB` (nominal per-logical-device HBM capacity in GiB). */
  nominalHbmGiB: number;
  /** Typical OS/NPU-visible HBM GiB after firmware/driver reservation (informational; nominal `hbmGiB` remains default unless `totalDeviceGiB` is set). */
  typicalVisibleHbmGiB: number;
  diesPerPhysicalCard: number;
  physicalCardHbmGiB: number;
  /** Max logical NPU ranks per physical server node (A3 = 8 cards × 2 dies = 16; others = 8). */
  maxRanksPerNode: number;
  interconnectTier: AscendInterconnectTier;
  /** Intra-node collective link bandwidth reference (GB/s) for analytical physics models. */
  intraNodeLinkGBs: number;
  peakBf16Tflops: number | null;
  peakFp16Tflops: number;
  peakInt8Tops: number;
  peakFp8Tflops: number | null;
  hbmBandwidthGBs: number;
  supportsBf16: boolean;
  supportsNativeFp8: boolean;
  supportsNpugraphEx: boolean;
  forceWeightNz: boolean;
  halvesKvForWorkspace: boolean;
  interconnectNote: string;
  specNote: string;
  sources: readonly string[];
}

export const ASCEND_CALC_CARDS: readonly AscendCalcCardSpec[] = [
  {
    id: "a2-64g",
    name: "Atlas 800I/T A2 (910B · 64 GiB)",
    shortName: "Atlas A2 64G",
    enName: "Atlas 800I/T A2 (910B · 64 GiB)",
    family: "A2",
    supportMatrixHardwareKey: "A2",
    dockerfileName: "Dockerfile",
    aliases: ["a2-64g", "a2", "910b", "910b2", "910b3", "atlas-a2", "atlas-a2-64g"],
    hbmGiB: 64,
    nominalHbmGiB: 64,
    typicalVisibleHbmGiB: 60.96,
    diesPerPhysicalCard: 1,
    physicalCardHbmGiB: 64,
    maxRanksPerNode: 8,
    interconnectTier: "hccs",
    intraNodeLinkGBs: 392,
    peakBf16Tflops: 320,
    peakFp16Tflops: 320,
    peakInt8Tops: 640,
    peakFp8Tflops: null,
    hbmBandwidthGBs: 1600,
    supportsBf16: true,
    supportsNativeFp8: false,
    supportsNpugraphEx: true,
    forceWeightNz: false,
    halvesKvForWorkspace: false,
    interconnectNote: "机内 HCCS（800T A2 7 链路聚合标称 392 GB/s）；跨机 RoCE",
    specNote: "Roofline 采用 320 TFLOP/s ÷ 1.6 TB/s = 200 FLOP/B 教学标尺（910B 子型号以手册为准）",
    sources: ["wiki:roofline-and-metrics", "wiki:hardware-devices"],
  },
  {
    id: "a2-32g",
    name: "Atlas 800I A2 (910B4 · 32 GiB)",
    shortName: "Atlas A2 32G",
    enName: "Atlas 800I A2 (910B4 · 32 GiB)",
    family: "A2",
    supportMatrixHardwareKey: "A2",
    dockerfileName: "Dockerfile",
    aliases: ["a2-32g", "910b4", "atlas-a2-32g"],
    hbmGiB: 32,
    nominalHbmGiB: 32,
    typicalVisibleHbmGiB: 30.5,
    diesPerPhysicalCard: 1,
    physicalCardHbmGiB: 32,
    maxRanksPerNode: 8,
    interconnectTier: "hccs",
    intraNodeLinkGBs: 392,
    peakBf16Tflops: 280,
    peakFp16Tflops: 280,
    peakInt8Tops: 560,
    peakFp8Tflops: null,
    hbmBandwidthGBs: 1200,
    supportsBf16: true,
    supportsNativeFp8: false,
    supportsNpugraphEx: true,
    forceWeightNz: false,
    halvesKvForWorkspace: false,
    interconnectNote: "机内 HCCS；单卡 32 GiB HBM（910B4 档位）",
    specNote: "910B4 32 GiB 参考档位（峰值算力与带宽为区间标尺，实机以设备手册为准）",
    sources: ["wiki:hardware-devices", "wiki:roofline-and-metrics"],
  },
  {
    id: "a3-die64g",
    name: "Atlas 800I/T A3 (单逻辑 Die 64 GiB / 双 Die 卡 128 GiB)",
    shortName: "Atlas A3 64G/Die",
    enName: "Atlas 800I/T A3 (64 GiB/Die · 128 GiB Dual-Die Card)",
    family: "A3",
    supportMatrixHardwareKey: "A3",
    dockerfileName: "Dockerfile.a3",
    aliases: ["a3-die64g", "a3", "910c", "atlas-a3", "atlas-a3-64g", "a3-64g"],
    hbmGiB: 64,
    nominalHbmGiB: 64,
    typicalVisibleHbmGiB: 61.27,
    diesPerPhysicalCard: 2,
    physicalCardHbmGiB: 128,
    maxRanksPerNode: 16,
    interconnectTier: "hccs-dual-die",
    intraNodeLinkGBs: 392,
    peakBf16Tflops: 376,
    peakFp16Tflops: 376,
    peakInt8Tops: 752,
    peakFp8Tflops: null,
    hbmBandwidthGBs: 1600,
    supportsBf16: true,
    supportsNativeFp8: false,
    supportsNpugraphEx: true,
    forceWeightNz: false,
    halvesKvForWorkspace: false,
    interconnectNote: "单物理卡含 2 逻辑 Die（须成对挂载 davinci0,1）；机内高速直连，支持 CANN_MEGAMOE",
    specNote: "按单逻辑 Die 64 GiB 记账（1 张双 Die 物理卡可提供 2 个逻辑设备共 128 GiB）",
    sources: ["wiki:hardware-devices"],
  },
  {
    id: "310p-24g",
    name: "Atlas 300I DUO (310P · 单芯 24 GiB / 双芯卡 48 GiB)",
    shortName: "Atlas 310P 24G",
    enName: "Atlas 300I DUO (310P · 24 GiB/Die · 48 GiB Dual-Die Card)",
    family: "310P",
    supportMatrixHardwareKey: "310P",
    dockerfileName: "Dockerfile.310p",
    aliases: ["310p-24g", "310p", "300i-duo", "atlas-310p", "atlas-300i-duo"],
    hbmGiB: 24,
    nominalHbmGiB: 24,
    typicalVisibleHbmGiB: 21.5,
    diesPerPhysicalCard: 2,
    physicalCardHbmGiB: 48,
    maxRanksPerNode: 8,
    interconnectTier: "pcie-duo",
    intraNodeLinkGBs: 64,
    peakBf16Tflops: null,
    peakFp16Tflops: 70,
    peakInt8Tops: 140,
    peakFp8Tflops: null,
    hbmBandwidthGBs: 204,
    supportsBf16: false,
    supportsNativeFp8: false,
    supportsNpugraphEx: false,
    forceWeightNz: true,
    halvesKvForWorkspace: true,
    interconnectNote: "单物理卡含 2 逻辑芯（48 GiB）；走 NPUWorker310、FORCE_NZ，无 NPUGRAPH_EX",
    specNote:
      "仅支持 FP16 / W8A8SC（不支持 BF16 与原生 FP8）；worker_310p 启动期将可用 KV 预算减半留作工作区",
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/_310p/worker_310p.py#L125-L140`,
      "wiki:hardware-devices",
    ],
  },
  {
    id: "950dt-128g",
    name: "Ascend 950DT (A5 · Decode · 144 GB HiZQ · analytical)",
    shortName: "Ascend 950DT 144G",
    enName: "Ascend 950DT (A5 · 144 GB HiZQ, analytical)",
    family: "A5",
    supportMatrixHardwareKey: "950DT",
    provenance: "analytical",
    peakMxfp4Tflops: 1946,
    dockerfileName: "Dockerfile.a5",
    aliases: ["950dt-128g", "950dt", "950dt-144g", "950", "a5", "ascend-950dt"],
    hbmGiB: 144,
    nominalHbmGiB: 144,
    typicalVisibleHbmGiB: 134.11,
    diesPerPhysicalCard: 1,
    physicalCardHbmGiB: 144,
    maxRanksPerNode: 8,
    interconnectTier: "ub-mesh",
    intraNodeLinkGBs: 800,
    peakBf16Tflops: 486,
    peakFp16Tflops: 486,
    peakInt8Tops: 972,
    peakFp8Tflops: 972,
    hbmBandwidthGBs: 4000,
    supportsBf16: true,
    supportsNativeFp8: true,
    supportsNpugraphEx: true,
    forceWeightNz: false,
    halvesKvForWorkspace: false,
    interconnectNote: "Unified Bus 高速互联；原生支持 FP8 / MXFP8 / MXFP4 与 L0C→UB CV 融合",
    specNote:
      "MXFP4 1946（Cube）/ 2007（Cube+Vector）TFLOPS，Cube BF16 峰值 486 TFLOPS、带宽 4.0 TB/s（脊点 121.5 FLOP/B）；《昇腾 950 NPU 架构白皮书》表 3-1 标称 950DT 高速内存 144 / 96 GB（4 栈，区别于 950PR 128 / 112 GB），此处按 144 GiB 容量作架构推演假设（若按十进制 GB 折算约为 134.11 GiB，实机以 OS 可见为准）",
    sources: ["wiki:ascend-950-architecture", "wiki:roofline-and-metrics"],
  },
  {
    id: "950pr-128g",
    name: "Ascend 950PR (A5 · Prefill · 128 GB HiBL / 119.21 GiB · analytical)",
    shortName: "Ascend 950PR 128 GB",
    enName: "Ascend 950PR (128 GB decimal / 119.21 GiB binary)",
    family: "A5",
    supportMatrixHardwareKey: "950PR",
    provenance: "analytical",
    dockerfileName: "Dockerfile.a5",
    aliases: ["950pr-128g", "950pr", "ascend-950pr", "950pr-128gb"],
    hbmGiB: 119.21,
    nominalHbmGiB: 119.21,
    typicalVisibleHbmGiB: 114,
    diesPerPhysicalCard: 1,
    physicalCardHbmGiB: 119.21,
    maxRanksPerNode: 8,
    interconnectTier: "ub-mesh",
    intraNodeLinkGBs: 800,
    peakBf16Tflops: 432,
    peakFp16Tflops: 432,
    peakInt8Tops: 919,
    peakFp8Tflops: 919,
    peakMxfp4Tflops: 1730,
    hbmBandwidthGBs: 1600,
    supportsBf16: true,
    supportsNativeFp8: true,
    supportsNpugraphEx: true,
    forceWeightNz: false,
    halvesKvForWorkspace: false,
    interconnectNote: "Unified Bus 2.0 · 节点内按 800 GB/s 试算",
    specNote:
      "《昇腾 950 NPU 架构白皮书》表 3-1 高配 Prefill 档。HiBL 128 GB decimal / 119.21 GiB binary，114 GiB 可见容量为假设。BF16/FP16 与 MXFP4 仅 Cube 为 432 / 1730 TFLOPS，Cube+Vector 为 486 / 1784 TFLOPS。FP8 919 TFLOPS 与 INT8 919 TOPS 均按 Cube+Vector。",
    sources: ["wiki:ascend-950-architecture", "wiki:roofline-and-metrics"],
  },
];

export const ASCEND_CALC_CARD_IDS = ASCEND_CALC_CARDS.map((card) => card.id) as unknown as readonly [
  AscendCalcCardId,
  ...AscendCalcCardId[],
];

export const ASCEND_CALC_CARD_ID_SET: ReadonlySet<AscendCalcCardId> = new Set(ASCEND_CALC_CARD_IDS);

const CARD_BY_ID: ReadonlyMap<AscendCalcCardId, AscendCalcCardSpec> = new Map(
  ASCEND_CALC_CARDS.map((card) => [card.id, card]),
);

const CARD_ALIAS_MAP: ReadonlyMap<string, AscendCalcCardId> = (() => {
  const map = new Map<string, AscendCalcCardId>();
  for (const card of ASCEND_CALC_CARDS) {
    map.set(card.id.toLowerCase(), card.id);
    for (const alias of card.aliases) {
      map.set(alias.toLowerCase(), card.id);
    }
  }
  return map;
})();

export function isAscendCalcCardId(raw: unknown): raw is AscendCalcCardId {
  return typeof raw === "string" && ASCEND_CALC_CARD_ID_SET.has(raw as AscendCalcCardId);
}

/** Normalize canonical card IDs or CLI/URL aliases (`a2`, `910b`, `a3`, `310p`, `950dt`, `a5`). */
export function normalizeAscendCalcCardAlias(raw: unknown): AscendCalcCardId | undefined {
  if (typeof raw !== "string") return undefined;
  const key = raw.trim().toLowerCase();
  if (!key) return undefined;
  return CARD_ALIAS_MAP.get(key);
}

export function getDefaultCardIdForFamily(family: AscendFamily): AscendCalcCardId {
  const card = ASCEND_CALC_CARDS.find((c) => c.family === family);
  if (!card) throw new Error(`未知昇腾硬件代际：${family}`);
  return card.id;
}

export function getAscendCalcCard(cardId: AscendCalcCardId): AscendCalcCardSpec {
  const card = CARD_BY_ID.get(cardId);
  if (!card) throw new Error(`未知昇腾卡型：${cardId}`);
  return card;
}

/** 单物理节点最大逻辑 NPU Rank 数（Atlas 800I A3 为 8 卡 × 2 Die = 16，其余机型均为 8）。 */
export function getCardMaxRanksPerNode(cardId: AscendCalcCardId): number {
  return getAscendCalcCard(cardId).maxRanksPerNode;
}

/** The device total from init_snapshot belongs to one logical NPU.
 * Free memory is a separate startup constraint, never a utilization base. */
export function validDeviceTotal(cardId: AscendCalcCardId, value: number): boolean {
  return Number.isFinite(value) && value >= 1 / 2 ** 30 && value <= getAscendCalcCard(cardId).hbmGiB;
}

const EXPLICIT_950PR_RE = /(?:^|[^a-z0-9])950[-_]?pr(?:$|[^a-z0-9])/i;
const EXPLICIT_950DT_RE = /(?:^|[^a-z0-9])950[-_]?dt(?:$|[^a-z0-9])/i;

/**
 * Detect an unambiguous explicit Ascend 950 SKU (`950PR` vs `950DT`) in a command line or checkpoint path.
 * Returns `undefined` when neither or both appear so callers fall back to explicit card/family selection.
 */
export function inferExplicitA5CardFromText(
  raw: string | null | undefined,
): "950pr-128g" | "950dt-128g" | undefined {
  if (!raw) return undefined;
  const hasPr = EXPLICIT_950PR_RE.test(raw);
  const hasDt = EXPLICIT_950DT_RE.test(raw);
  if (hasPr && !hasDt) return "950pr-128g";
  if (hasDt && !hasPr) return "950dt-128g";
  return undefined;
}
