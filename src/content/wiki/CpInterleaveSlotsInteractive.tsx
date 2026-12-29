import { type KeyboardEvent, useId, useMemo, useState } from "react";
import { type EduBadgeTone, type InteractiveDiagramProps, WikiEduSandboxShell } from "./WikiEduSandboxShell";

function tokenBtnStyle(active: boolean, kind: "dark" | "teal" | "accent" = "teal") {
  if (!active) {
    return {
      background: "var(--color-surface-elevated)",
      borderColor: "var(--color-line)",
      color: "var(--color-ink)",
    } as const;
  }
  const bg =
    kind === "dark"
      ? "var(--color-ink)"
      : kind === "accent"
        ? "var(--color-accent)"
        : "var(--color-reader-accent)";
  return {
    background: bg,
    borderColor: bg,
    color: "var(--color-ink-inverse)",
  } as const;
}

export {
  CONTEXT_PARALLEL_FIG_INTERLEAVE_SLOTS_APPROVED_SHA256,
  CP_INTERLEAVE_SLOTS_APPROVED_SHA256,
} from "./interactive-diagram-hashes";

export const CP_DCP_SIZES = [1, 2, 4] as const;
export type CpDcpSize = (typeof CP_DCP_SIZES)[number];

export const CP_PCP_SIZES = [1, 2] as const;
export type CpPcpSize = (typeof CP_PCP_SIZES)[number];

export const CP_TP_SIZES = [2, 4, 8] as const;
export type CpTpSize = (typeof CP_TP_SIZES)[number];

export const CP_GQA_STRICT_Q_HEADS = 32;
export const CP_GQA_STRICT_KV_HEADS = 4;

export const CP_INTERLEAVE_SIZES = [1, 4, 16] as const;
export type CpInterleaveSize = (typeof CP_INTERLEAVE_SIZES)[number];

export const CP_ATTN_MODES = ["mla-gqa", "gqa-strict", "sfa-sparse", "kimi-fp8-mooncake"] as const;
export type CpAttnMode = (typeof CP_ATTN_MODES)[number];

export const CP_PRESET_IDS = [
  "standard-dcp2",
  "trap-tp2-pcp2-dcp4",
  "sfa-replicated-dcp4",
  "kimi-fp8-mooncake-dcp4",
] as const;
export type CpPresetId = (typeof CP_PRESET_IDS)[number];

export type CpSandboxMode = "sandbox" | "svg";

export const CP_MAX_WINDOW_START = 56;
export const CP_REAL_PHYSICAL_BLOCK_SIZE = 16;
export const CP_KIMI_KERNEL_BLOCK_SIZE = 4;
export const CP_MAIN_KV_BYTES_PER_TOK_LAYER = 1024;
export const CP_INDEXER_BYTES_PER_TOK_LAYER = 64;

interface CpScenarioPreset {
  readonly id: CpPresetId;
  readonly label: string;
  readonly tpSize: CpTpSize;
  readonly pcpSize: CpPcpSize;
  readonly dcpSize: CpDcpSize;
  readonly attnMode: CpAttnMode;
  readonly defaultWholeBlock?: boolean;
}

const CP_PRESETS: Record<CpPresetId, CpScenarioPreset> = {
  "standard-dcp2": {
    id: "standard-dcp2",
    label: "标准 DCP=2",
    tpSize: 2,
    pcpSize: 1,
    dcpSize: 2,
    attnMode: "mla-gqa",
  },
  "trap-tp2-pcp2-dcp4": {
    id: "trap-tp2-pcp2-dcp4",
    label: "防重乘 TP2·PCP2·DCP4",
    tpSize: 2,
    pcpSize: 2,
    dcpSize: 4,
    attnMode: "mla-gqa",
  },
  "sfa-replicated-dcp4": {
    id: "sfa-replicated-dcp4",
    label: "SFA 稀疏复制索引",
    tpSize: 2,
    pcpSize: 2,
    dcpSize: 4,
    attnMode: "sfa-sparse",
  },
  "kimi-fp8-mooncake-dcp4": {
    id: "kimi-fp8-mooncake-dcp4",
    label: "Kimi FP8+Mooncake",
    tpSize: 2,
    pcpSize: 2,
    dcpSize: 4,
    attnMode: "kimi-fp8-mooncake",
    defaultWholeBlock: true,
  },
};

/**
 * 对应 vllm-ascend@4fdaeb39:vllm_ascend/ops/triton/block_table/compute_slot_mappings.py 中的 _compute_slot_mappings_kernel：
 * 逻辑位置 pos 按 virtual_block_offsets // CP_INTERLEAVE % CP_SIZE == cp_rank 决定归属 DCP rank；
 * 归属本 rank 的位置写入本地物理块偏移，非本 rank 位置统一写入 PAD_ID（-1）哨兵跳过写入。
 */
export function computeDcpSlotMapping(
  positions: readonly number[],
  dcpWorldSize: number,
  interleaveSize: number,
  dcpRank: number,
  physicalBlockTable?: readonly number[],
  physicalBlockSize = 16,
): number[] {
  if (!Number.isSafeInteger(dcpWorldSize) || dcpWorldSize < 1) {
    throw new Error(`非法 dcpWorldSize: ${dcpWorldSize}`);
  }
  if (!Number.isSafeInteger(interleaveSize) || interleaveSize < 1) {
    throw new Error(`非法 interleaveSize: ${interleaveSize}`);
  }
  if (!Number.isSafeInteger(physicalBlockSize) || physicalBlockSize < interleaveSize) {
    throw new Error(`非法 physicalBlockSize: ${physicalBlockSize}`);
  }
  if (physicalBlockSize % interleaveSize !== 0) {
    throw new Error(`physicalBlockSize(${physicalBlockSize}) 必须整除 interleaveSize(${interleaveSize})`);
  }
  if (!Number.isSafeInteger(dcpRank) || dcpRank < 0 || dcpRank >= dcpWorldSize) {
    throw new Error(`dcpRank(${dcpRank}) 超出范围 [0, ${dcpWorldSize - 1}]`);
  }

  const virtualBlockSize = physicalBlockSize * dcpWorldSize;

  return positions.map((pos) => {
    if (!Number.isSafeInteger(pos) || pos < 0) {
      throw new Error(`非法逻辑位置 pos: ${pos}`);
    }
    const vBlockIdx = Math.floor(pos / virtualBlockSize);
    const vOffset = pos % virtualBlockSize;
    const chunkIdx = Math.floor(vOffset / interleaveSize);
    const withinChunk = vOffset % interleaveSize;
    const ownerRank = chunkIdx % dcpWorldSize;
    if (ownerRank !== dcpRank) return -1;
    const localOffsetInBlock = Math.floor(chunkIdx / dcpWorldSize) * interleaveSize + withinChunk;
    let physBlockId = vBlockIdx;
    if (physicalBlockTable !== undefined) {
      const tableEntry = physicalBlockTable[vBlockIdx];
      if (tableEntry === undefined || !Number.isSafeInteger(tableEntry) || tableEntry < 0) {
        throw new Error(`physicalBlockTable 缺少或包含非法虚拟块索引 ${vBlockIdx}`);
      }
      physBlockId = tableEntry;
    }
    return physBlockId * physicalBlockSize + localOffsetInBlock;
  });
}

export const _compute_dcp_slot_mapping = computeDcpSlotMapping;

export interface CpRankSlotRow {
  readonly dcpRank: number;
  readonly slotMapping: readonly number[];
  readonly ownedPositions: readonly number[];
  readonly skippedCount: number;
}

export interface CpPrefillZigzagGroup {
  readonly pcpRank: number;
  readonly positions: readonly number[];
  readonly causalPairs: number;
}

export interface CpInterleaveComputedState {
  readonly dcpSize: CpDcpSize;
  readonly pcpSize: CpPcpSize;
  readonly tpSize: CpTpSize;
  readonly attnMode: CpAttnMode;
  readonly requireWholeBlockTransfer: boolean;
  readonly windowStart: number;
  readonly visiblePositions: readonly number[];
  readonly requestedInterleaveSize: CpInterleaveSize;
  readonly effectiveInterleaveSize: CpInterleaveSize | null;
  readonly interleaveSize: CpInterleaveSize | null;
  readonly wholeBlockOverrodeInterleave: boolean;
  readonly sfaOverrodeInterleave: boolean;
  readonly interleaveValidationError: boolean;
  readonly hybridKernelInterleaveActive: boolean;
  readonly isShardedIndexer: boolean;
  readonly totalDevices: number;
  readonly validDcpSizes: readonly CpDcpSize[];
  readonly upstreamValidDcpSizes: readonly number[];
  readonly isTopologyValid: boolean;
  readonly dcpGroupsCount: number;
  readonly positionOwners: readonly number[];
  readonly rankRows: readonly CpRankSlotRow[];
  readonly prefillZigzag: readonly CpPrefillZigzagGroup[];
  readonly virtualBlockSlots: number;
  readonly legacyOverMultipliedSlots: number;
  readonly phantomSlots: number;
  readonly isOverMultiplyTrapActive: boolean;
  readonly panel2BadgeText: string;
  readonly panel2BadgeTone: "is-good" | "is-warn";
  readonly mainKvBytesPerCard: number;
  readonly replicatedIndexerBytesPerCard: number;
  readonly shardedIndexerBytesPerCard: number;
  readonly indexerBytesPerCard: number;
  readonly totalPerTokLayerBytes: number;
  readonly takeawayBadge: string;
  readonly takeawayTone: EduBadgeTone;
  readonly takeaway: string;
  readonly kpi: string;
}

export function computePrefillHeadTailPairs(pcpSize: CpPcpSize): readonly CpPrefillZigzagGroup[] {
  if (pcpSize === 1) {
    return [{ pcpRank: 0, positions: [0, 1, 2, 3, 4, 5, 6, 7], causalPairs: 36 }];
  }
  return [
    { pcpRank: 0, positions: [0, 1, 6, 7], causalPairs: 1 + 2 + 7 + 8 },
    { pcpRank: 1, positions: [2, 3, 4, 5], causalPairs: 3 + 4 + 5 + 6 },
  ];
}

export function computeCpInterleaveState(
  dcpSize: CpDcpSize = 2,
  pcpSize: CpPcpSize = 1,
  tpSize: CpTpSize = 2,
  interleaveSize: CpInterleaveSize = 1,
  attnMode: CpAttnMode = "mla-gqa",
  windowStart = 0,
  requireWholeBlockTransfer = false,
): CpInterleaveComputedState {
  const safeWindowStart = Math.max(0, Math.min(CP_MAX_WINDOW_START, Math.trunc(windowStart)));
  const visiblePositions = Array.from({ length: 8 }, (_, idx) => safeWindowStart + idx);
  const totalDevices = tpSize * pcpSize;

  // 对齐 v0.34.0 platform.py#L1858-L1948, L2448-L2487 与 vllm/config/parallel.py#L635-L649：
  // - 通用前置规则（parallel.py）：PCP > 1 时一律要求 d ∈ {1, pcp, tp × pcp}；
  // - 普通 MLA：d 须整除 tp × pcp（PCP > 1 时受上述 {1, pcp, tp × pcp} 约束，例如 TP=4, PCP=2 禁止 DCP=4）；
  // - SFA 复制索引（含 Kimi FP8+Mooncake）：允许 d ∈ {1, pcp, tp × pcp}；
  // - 标准 GQA (32Q:4KV)：d > 1 要求 tp > 4、d <= floor(tp/4)、(Q/KV) % d == 0，且 PCP > 1 时 pcp == d（v0.34.0 Ascend 侧 _validate_target_dcp_config 仅放行 MLA/SFA）。
  const isSparseSfa = attnMode === "sfa-sparse" || attnMode === "kimi-fp8-mooncake";
  const isDcpAllowedUpstream = (d: number): boolean => {
    if (d === 1) return true;
    if (pcpSize > 1 && d !== pcpSize && d !== totalDevices) return false;
    if (isSparseSfa) {
      return d === pcpSize || d === totalDevices;
    }
    if (attnMode === "gqa-strict") {
      if (pcpSize > 1 && d !== pcpSize) return false;
      if (tpSize <= CP_GQA_STRICT_KV_HEADS) return false;
      const maxDcp = Math.floor(tpSize / CP_GQA_STRICT_KV_HEADS);
      const qPerKv = CP_GQA_STRICT_Q_HEADS / CP_GQA_STRICT_KV_HEADS;
      return d <= maxDcp && qPerKv % d === 0;
    }
    return totalDevices % d === 0;
  };

  const validDcpSizes: readonly CpDcpSize[] = CP_DCP_SIZES.filter((d) => isDcpAllowedUpstream(d));
  const upstreamCandidateSizes = Array.from(new Set<number>([...CP_DCP_SIZES, pcpSize, totalDevices])).sort(
    (a, b) => a - b,
  );
  const upstreamValidDcpSizes: readonly number[] = upstreamCandidateSizes.filter((d) =>
    isDcpAllowedUpstream(d),
  );
  const isTopologyValid = validDcpSizes.includes(dcpSize);
  const dcpGroupsCount = isTopologyValid ? totalDevices / dcpSize : 0;

  // 严格对齐 4fdaeb39:vllm_ascend/platform.py#L1858-L1948 validate_dcp_kv_interleave()：
  // 1) 仅 _uses_kimi_fp8_mooncake（KimiK31 + fp8 + Mooncake kv_transfer_config）走 hybrid_kernel_interleave，
  //    允许子块粒度（须同时整除 manager block_size 且为 kernel_block_size 的正整数倍，否则抛 ValueError）；
  // 2) 配置 kv_transfer_config（PD/KV 池）且非 hybrid_kernel_interleave 时，显式 interleave != block_size 直接抛 ValueError；
  // 3) 标准 SFA 且 DCP > 1 且非 hybrid_kernel_interleave 时，interleave != block_size 打印告警并强制改写为 block_size。
  const hybridKernelInterleaveActive =
    attnMode === "kimi-fp8-mooncake" &&
    requireWholeBlockTransfer &&
    dcpSize > 1 &&
    CP_REAL_PHYSICAL_BLOCK_SIZE % interleaveSize === 0;
  const kimiKernelMultipleError =
    hybridKernelInterleaveActive && interleaveSize % CP_KIMI_KERNEL_BLOCK_SIZE !== 0;
  const pdExplicitMismatchError =
    requireWholeBlockTransfer && dcpSize > 1 && !hybridKernelInterleaveActive && interleaveSize !== 16;
  const interleaveValidationError = kimiKernelMultipleError || pdExplicitMismatchError;
  const sfaOverrodeInterleave =
    isSparseSfa &&
    dcpSize > 1 &&
    !requireWholeBlockTransfer &&
    !hybridKernelInterleaveActive &&
    interleaveSize !== 16;
  const wholeBlockOverrodeInterleave = pdExplicitMismatchError;
  const effectiveInterleaveSize: CpInterleaveSize | null = interleaveValidationError
    ? null
    : sfaOverrodeInterleave
      ? 16
      : interleaveSize;

  const positionOwners =
    effectiveInterleaveSize === null
      ? []
      : visiblePositions.map((pos) => Math.floor(pos / effectiveInterleaveSize) % dcpSize);

  const rankRows: CpRankSlotRow[] =
    effectiveInterleaveSize === null
      ? []
      : Array.from({ length: dcpSize }, (_, dcpRank) => {
          const slotMapping = computeDcpSlotMapping(
            visiblePositions,
            dcpSize,
            effectiveInterleaveSize,
            dcpRank,
            undefined,
            CP_REAL_PHYSICAL_BLOCK_SIZE,
          );
          const ownedPositions = visiblePositions.filter((_, idx) => slotMapping[idx] !== -1);
          const skippedCount = slotMapping.filter((s) => s === -1).length;
          return { dcpRank, slotMapping, ownedPositions, skippedCount };
        });

  const prefillZigzag = computePrefillHeadTailPairs(pcpSize);
  const virtualBlockSlots = CP_REAL_PHYSICAL_BLOCK_SIZE * dcpSize;
  const legacyOverMultipliedSlots = CP_REAL_PHYSICAL_BLOCK_SIZE * pcpSize * dcpSize;
  const phantomSlots = legacyOverMultipliedSlots - virtualBlockSlots;
  const isOverMultiplyTrapActive = pcpSize > 1 && dcpSize > 1;
  const panel2BadgeText = pcpSize === 1 ? "PCP=1 新旧等值" : `防重乘省去 +${phantomSlots} 幽灵槽`;
  const panel2BadgeTone: "is-good" | "is-warn" = pcpSize === 1 ? "is-good" : "is-warn";

  // 索引器显存策略与交错粒度校验独立（vllm-ascend@4fdaeb39）：
  // - 标准 SFA（如 DeepSeek）：enable_sfa_dcp_sharded_indexer=False，64 B 索引器按 DCP 副本数每卡整份保留；
  // - Kimi（kimi_linear / kimi_k31）：utils.py#L297-L307 启用 sharded indexer，indexer.py#L520-L534 令
  //   indexer_replicas=1，索引器与 MLA 主 KV 同样随 DCP 分片（64 / dcpSize B/词·层）。
  const isShardedIndexer = attnMode === "kimi-fp8-mooncake";
  const mainKvBytesPerCard = CP_MAIN_KV_BYTES_PER_TOK_LAYER / dcpSize;
  const replicatedIndexerBytesPerCard = attnMode === "sfa-sparse" ? CP_INDEXER_BYTES_PER_TOK_LAYER : 0;
  const shardedIndexerBytesPerCard = isShardedIndexer ? CP_INDEXER_BYTES_PER_TOK_LAYER / dcpSize : 0;
  const indexerBytesPerCard = replicatedIndexerBytesPerCard + shardedIndexerBytesPerCard;
  const totalPerTokLayerBytes = mainKvBytesPerCard + indexerBytesPerCard;
  const windowLabel = `p${safeWindowStart}..p${safeWindowStart + 7}`;

  let takeawayBadge: string;
  let takeawayTone: EduBadgeTone;
  let takeaway: string;

  if (!isTopologyValid) {
    takeawayBadge = `非法拓扑 · 允许 DCP ∈ {${upstreamValidDcpSizes.join(", ")}}`;
    takeawayTone = "danger";
    takeaway = `当前 TP=${tpSize}、PCP=${pcpSize}、${attnMode} 下不支持 DCP=${dcpSize}（上游合规取值 {${upstreamValidDcpSizes.join(", ")}}）。`;
  } else if (kimiKernelMultipleError) {
    takeawayBadge = `Kimi 混合路径启动报错 · ValueError`;
    takeawayTone = "danger";
    takeaway = `Kimi FP8 + Mooncake 混合路径要求粒度整除 manager block_size=16 且为 kernel_block_size=${CP_KIMI_KERNEL_BLOCK_SIZE} 的正整数倍；当前粒度 ${interleaveSize} 启动即抛 ValueError，不建立生效槽位映射（改选 4 或 16 可通过）。`;
  } else if (pdExplicitMismatchError) {
    takeawayBadge = `PD / KV 池启动报错 · ValueError`;
    takeawayTone = "danger";
    takeaway = `配置 kv_transfer_config（PD 分离 / KV 池）且非 Kimi FP8+Mooncake 路径时，显式传入粒度 ${interleaveSize} ≠ block_size(16) 启动即抛 ValueError，不建立生效槽位映射（须设为 16 或省略由平台自动解析）。`;
  } else if (sfaOverrodeInterleave) {
    takeawayBadge = `SFA 告警改写 · 请求 ${interleaveSize} → 强制 16`;
    takeawayTone = "warn";
    takeaway = `validate_dcp_kv_interleave 在标准 SFA（DCP=${dcpSize} > 1）下不允许子块交错：打印告警并将粒度 ${interleaveSize} 强制改写回 block_size=16（仅 Kimi FP8 + Mooncake 混合内核路径放宽）；主 KV 缩至 ${mainKvBytesPerCard} B，64 B 索引器每卡整份保留。`;
  } else if (hybridKernelInterleaveActive) {
    takeawayBadge = `Kimi FP8+Mooncake 混合放宽 · 粒度 ${effectiveInterleaveSize}`;
    takeawayTone = "accent";
    takeaway = `命中 _uses_kimi_fp8_mooncake 窄特例：粒度 ${effectiveInterleaveSize} 同时整除 manager block_size=16 且为 kernel_block_size=${CP_KIMI_KERNEL_BLOCK_SIZE} 倍数，放行子块交错；kimi_k31 启用分片索引器，主 KV 缩至 ${mainKvBytesPerCard} B、索引器随 DCP=${dcpSize} 缩至 ${shardedIndexerBytesPerCard} B（合计 ${totalPerTokLayerBytes} B）。`;
  } else if (isShardedIndexer) {
    takeawayBadge = `Kimi 分片索引 · 整块粒度 ${effectiveInterleaveSize}`;
    takeawayTone = "accent";
    takeaway = `Kimi（kimi_k31）开启 DCP=${dcpSize} 时主 KV（${mainKvBytesPerCard} B）与索引器（${shardedIndexerBytesPerCard} B）均随 DCP 分片，合计 ${totalPerTokLayerBytes} B / 词·层；未开启 Mooncake 传输时按普通 SFA 整块粒度 16 处理。`;
  } else if (isSparseSfa) {
    takeawayBadge = `SFA 稀疏复制索引 · 整块粒度 ${effectiveInterleaveSize}`;
    takeawayTone = "accent";
    takeaway = `标准 SFA 开启 DCP=${dcpSize} 匹配整块粒度 block_size=16（无告警改写）；主 KV 按位置缩至 ${mainKvBytesPerCard} B，64 B 索引器每卡整份保留。`;
  } else if (isOverMultiplyTrapActive) {
    takeawayBadge = `防重乘 · 16×${dcpSize}=${virtualBlockSlots} 槽`;
    takeawayTone = "accent";
    const dcpScopeDesc =
      dcpSize === totalDevices
        ? `已复用全部 TP(${tpSize})×PCP(${pcpSize})=${totalDevices} 张卡`
        : `在 TP(${tpSize})×PCP(${pcpSize})=${totalDevices} 张卡中按每组 ${dcpSize} 卡划出 ${dcpGroupsCount} 个缓存组`;
    takeaway = `DCP=${dcpSize} ${dcpScopeDesc}，虚拟块恒为 ${virtualBlockSlots} 槽，绝不再乘 PCP 多出 +${phantomSlots} 幽灵槽。`;
  } else {
    takeawayBadge = `DCP=${dcpSize} · 粒度 ${effectiveInterleaveSize}（${windowLabel}）`;
    takeawayTone = "default";
    takeaway = `逻辑位置按粒度 ${effectiveInterleaveSize} 交错落进 ${dcpSize} 张卡的本地槽（非本卡填 −1 跳过写入），教学口径主 KV 缩至 ${mainKvBytesPerCard} B / 词·层。`;
  }

  const kpi = isShardedIndexer
    ? `虚拟块 ${virtualBlockSlots} 槽 · 主KV ${mainKvBytesPerCard}B + 分片索引 ${shardedIndexerBytesPerCard}B = ${totalPerTokLayerBytes}B`
    : isSparseSfa
      ? `虚拟块 ${virtualBlockSlots} 槽 · 主KV ${mainKvBytesPerCard}B + 复制索引 ${replicatedIndexerBytesPerCard}B`
      : `虚拟块 ${virtualBlockSlots} 槽 · 主KV ${mainKvBytesPerCard}B`;

  return {
    dcpSize,
    pcpSize,
    tpSize,
    attnMode,
    requireWholeBlockTransfer,
    windowStart: safeWindowStart,
    visiblePositions,
    requestedInterleaveSize: interleaveSize,
    effectiveInterleaveSize,
    interleaveSize: effectiveInterleaveSize,
    wholeBlockOverrodeInterleave,
    sfaOverrodeInterleave,
    interleaveValidationError,
    hybridKernelInterleaveActive,
    isShardedIndexer,
    totalDevices,
    validDcpSizes,
    upstreamValidDcpSizes,
    isTopologyValid,
    dcpGroupsCount,
    positionOwners,
    rankRows,
    prefillZigzag,
    virtualBlockSlots,
    legacyOverMultipliedSlots,
    phantomSlots,
    isOverMultiplyTrapActive,
    panel2BadgeText,
    panel2BadgeTone,
    mainKvBytesPerCard,
    replicatedIndexerBytesPerCard,
    shardedIndexerBytesPerCard,
    indexerBytesPerCard,
    totalPerTokLayerBytes,
    takeawayBadge,
    takeawayTone,
    takeaway,
    kpi,
  };
}

export interface CpInterleaveSlotsInteractiveProps extends InteractiveDiagramProps {
  readonly initialMode?: CpSandboxMode | undefined;
  readonly initialPreset?: CpPresetId | undefined;
  readonly initialInterleaveSize?: CpInterleaveSize | undefined;
  readonly initialRequireWholeBlock?: boolean | undefined;
  readonly initialWindowStart?: number | undefined;
}

const RANK_SWATCHES: readonly { readonly bg: string; readonly border: string }[] = [
  {
    bg: "color-mix(in oklab, var(--color-rank0) 16%, var(--color-surface-elevated))",
    border: "var(--color-rank0)",
  },
  {
    bg: "color-mix(in oklab, var(--color-rank1) 16%, var(--color-surface-elevated))",
    border: "var(--color-rank1)",
  },
  {
    bg: "color-mix(in oklab, var(--color-rank2) 16%, var(--color-surface-elevated))",
    border: "var(--color-rank2)",
  },
  {
    bg: "color-mix(in oklab, var(--color-rank3) 16%, var(--color-surface-elevated))",
    border: "var(--color-rank3)",
  },
];

export function CpInterleaveSlotsInteractive({
  id,
  safeSvg,
  caption,
  scrollRef,
  scrollable,
  onScroll,
  initialMode = "sandbox",
  initialPreset = "standard-dcp2",
  initialInterleaveSize = 1,
  initialRequireWholeBlock,
  initialWindowStart = 0,
}: CpInterleaveSlotsInteractiveProps) {
  const [mode, setMode] = useState<CpSandboxMode>(initialMode);
  const [presetId, setPresetId] = useState<CpPresetId>(initialPreset);
  const [interleaveSize, setInterleaveSize] = useState<CpInterleaveSize>(initialInterleaveSize);
  const [requireWholeBlock, setRequireWholeBlock] = useState<boolean>(
    initialRequireWholeBlock ?? Boolean(CP_PRESETS[initialPreset].defaultWholeBlock),
  );
  const [windowStart, setWindowStart] = useState<number>(initialWindowStart);

  const preset = CP_PRESETS[presetId];
  const state = useMemo(
    () =>
      computeCpInterleaveState(
        preset.dcpSize,
        preset.pcpSize,
        preset.tpSize,
        interleaveSize,
        preset.attnMode,
        windowStart,
        requireWholeBlock,
      ),
    [preset, interleaveSize, windowStart, requireWholeBlock],
  );

  const posSliderId = useId();
  const svgHeight = state.interleaveValidationError ? 156 : 82 + state.rankRows.length * 40;
  const maxBarScale = Math.max(128, state.legacyOverMultipliedSlots);
  const virtualBlockPct = Math.round((state.virtualBlockSlots / maxBarScale) * 100);
  const phantomPct = Math.round((state.phantomSlots / maxBarScale) * 100);
  const mainKvPct = Math.round((state.mainKvBytesPerCard / CP_MAIN_KV_BYTES_PER_TOK_LAYER) * 100);
  const indexerPct = Math.round((state.indexerBytesPerCard / CP_INDEXER_BYTES_PER_TOK_LAYER) * 100);

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const isRange =
      typeof event.target === "object" &&
      event.target !== null &&
      "tagName" in event.target &&
      (event.target as { tagName?: string; type?: string }).tagName === "INPUT" &&
      (event.target as { type?: string }).type === "range";
    if (isRange && (event.key === "ArrowLeft" || event.key === "ArrowRight")) return;
    if (event.key === "0" || event.key === "Escape") {
      event.preventDefault();
      setMode("svg");
    }
  };

  return (
    <WikiEduSandboxShell
      id={id}
      caption={caption}
      safeSvg={safeSvg}
      mode={mode}
      useTokenVariables
      onToggleMode={setMode}
      scrollRef={scrollRef}
      scrollable={scrollable}
      onScroll={onScroll}
      kickerTag="交互沙盘 · CP 交错落槽与防重乘"
      kickerTitle="上下文并行（CP）交错落槽、虚拟块防重乘与显存切分边界"
      question="为什么虚拟块不再重复乘 PCP，且只有按位置切的主 KV 随 DCP 缩小？"
      toolbarLabel="CP 典型拓扑预设、交错粒度与观察窗口控制"
      onToolbarKeyDown={handleKeyDown}
      extraRootAttrs={{
        "data-preset": presetId,
        "data-dcp": preset.dcpSize,
        "data-pcp": preset.pcpSize,
        "data-tp": preset.tpSize,
        "data-interleave":
          state.effectiveInterleaveSize === null ? "rejected" : state.effectiveInterleaveSize,
        "data-requested-interleave": interleaveSize,
        "data-attn-mode": preset.attnMode,
        "data-whole-block": String(requireWholeBlock),
        "data-interleave-error": String(state.interleaveValidationError),
        "data-sfa-override": String(state.sfaOverrodeInterleave),
        "data-sharded-indexer": String(state.isShardedIndexer),
        "data-window-start": state.windowStart,
        "data-topology-valid": String(state.isTopologyValid),
      }}
      toolbar={
        <>
          <fieldset className="wiki-edu-btn-row" aria-label="合规拓扑预设">
            {CP_PRESET_IDS.map((pid) => {
              const active = mode === "sandbox" && presetId === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  className="wiki-edu-btn"
                  data-testid={`cp-preset-${pid}`}
                  aria-pressed={active}
                  style={tokenBtnStyle(active, pid === "trap-tp2-pcp2-dcp4" ? "accent" : "dark")}
                  onClick={() => {
                    setMode("sandbox");
                    setPresetId(pid);
                    setRequireWholeBlock(Boolean(CP_PRESETS[pid].defaultWholeBlock));
                  }}
                >
                  {CP_PRESETS[pid].label}
                </button>
              );
            })}
          </fieldset>

          <fieldset className="wiki-edu-btn-row" aria-label="交错粒度、整块传输约束与观察窗口">
            {CP_INTERLEAVE_SIZES.map((gran) => {
              const active = mode === "sandbox" && interleaveSize === gran;
              const label = gran === 1 ? "粒度=1" : gran === 4 ? "粒度=4" : "粒度=16 (整块)";
              return (
                <button
                  key={gran}
                  type="button"
                  className="wiki-edu-btn"
                  data-testid={`cp-interleave-${gran}`}
                  aria-pressed={active}
                  style={tokenBtnStyle(active, "teal")}
                  onClick={() => {
                    setMode("sandbox");
                    setInterleaveSize(gran);
                  }}
                >
                  {label}
                </button>
              );
            })}
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="cp-toggle-whole-block"
              aria-pressed={mode === "sandbox" && requireWholeBlock}
              style={tokenBtnStyle(mode === "sandbox" && requireWholeBlock, "accent")}
              onClick={() => {
                setMode("sandbox");
                setRequireWholeBlock((v) => !v);
              }}
            >
              {requireWholeBlock ? "PD/KV池整块：开" : "PD/KV池整块：关"}
            </button>
            <label htmlFor={posSliderId} className="wiki-edu-slider-chip">
              <span className="mono">{`p${state.windowStart}..p${state.windowStart + 7}`}</span>
              <input
                id={posSliderId}
                type="range"
                min={0}
                max={CP_MAX_WINDOW_START}
                step={1}
                value={state.windowStart}
                data-testid="cp-pos-slider"
                aria-label="观察位置窗口起点"
                aria-valuetext={`p${state.windowStart} 至 p${state.windowStart + 7}`}
                onPointerDown={() => setMode("sandbox")}
                onChange={(e) => {
                  setMode("sandbox");
                  setWindowStart(Number(e.target.value));
                }}
              />
            </label>
          </fieldset>
        </>
      }
      takeawayBadge={state.takeawayBadge}
      takeawayTone={state.takeawayTone}
      takeaway={state.takeaway}
      kpi={state.kpi}
      detailsSummary="查看 v0.34.0 源码落槽公式、validate_dcp_kv_interleave 粒度约束与三套独立下标说明"
      detailsContent={
        <>
          <strong>v0.34.0 源码核验</strong>：<code>_compute_slot_mappings_kernel</code>（
          <code>vllm_ascend/ops/triton/block_table/compute_slot_mappings.py#L76-L117</code>，由{" "}
          <code>AscendBlockTables.compute_slot_mappings</code> 调用）按{" "}
          <code>{"virtual_block_offsets // CP_INTERLEAVE % CP_SIZE == cp_rank"}</code> 判定持有卡，非本卡填{" "}
          <code>PAD_ID (-1)</code> 跳过，并通过 <code>group_dcp_sharded</code> 仅对主 KV
          组按位置分片；虚拟块固定为 <code>kv_block_size × CP_SIZE = {state.virtualBlockSlots}</code>
          ，不再沿用早期 <code>block_size × PCP × DCP = {state.legacyOverMultipliedSlots}</code>。在{" "}
          <code>vllm/config/parallel.py#L635-L649</code> 与 <code>vllm_ascend/platform.py#L2448-L2487</code>{" "}
          中，当 <code>PCP &gt; 1</code> 时一律要求 <code>dcp ∈ {"{1, pcp, tp × pcp}"}</code>（例如{" "}
          <code>TP=4, PCP=2</code> 禁止 <code>DCP=4</code>
          ）；粒度校验见 <code>vllm_ascend/platform.py#L1858-L1948</code>（
          <code>validate_dcp_kv_interleave</code>）：标准 SFA 开启 <code>DCP &gt; 1</code> 若{" "}
          <code>interleave != block_size</code> 会打印告警并强制改写回 <code>block_size</code>；配置{" "}
          <code>kv_transfer_config</code>（PD 分离 / KV 池）且显式传不等值会直接抛 <code>ValueError</code>；仅{" "}
          <code>_uses_kimi_fp8_mooncake</code>（KimiK31 + fp8 +
          MooncakeConnectorV2/MooncakePullConnector）混合内核路径放宽为整除管理器 <code>block_size</code> 且为{" "}
          <code>kernel_block_size</code> 正整数倍的子块粒度。索引器显存策略独立于交错粒度校验：在{" "}
          <code>vllm_ascend/utils.py#L297-L307</code>、<code>attention/indexer.py#L520-L534</code> 与{" "}
          <code>core/kv_cache_interface.py#L360-L367</code> 中，标准 SFA 复制索引器（每卡整份保留{" "}
          <code>64 B</code>），而 <code>kimi_linear</code> / <code>kimi_k31</code> 启用{" "}
          <code>enable_sfa_dcp_sharded_indexer</code> 令 <code>indexer_replicas = 1</code>，索引器与主 KV
          同样随 DCP 分片（<code>64 ÷ DCP</code>）。此外 <code>tp_rank</code>、<code>dcp_rank</code>{" "}
          与物理卡号为三套独立下标。
        </>
      }
    >
      <style>{`
        .cp-desktop-svg { display: block; width: 100%; max-width: 860px; height: auto; }
        .cp-mobile-stack { display: none; }
        @container reader-main (max-width: 888px) {
          .cp-desktop-svg { display: none; }
          .cp-mobile-stack { display: flex; flex-direction: column; gap: 10px; }
        }
      `}</style>

      <div style={{ display: "flex", flexDirection: "column", gap: "12px", minWidth: 0 }}>
        <svg
          className="cp-desktop-svg"
          viewBox={`0 0 860 ${svgHeight}`}
          width="860"
          height={svgHeight}
          role="img"
          aria-label={
            state.interleaveValidationError
              ? `TP=${state.tpSize} PCP=${state.pcpSize} DCP=${state.dcpSize} 请求粒度=${state.requestedInterleaveSize} 启动校验抛 ValueError，无生效槽位映射`
              : `逻辑位置 p${state.windowStart} 至 p${state.windowStart + 7} 在 DCP=${state.dcpSize}、生效粒度=${state.effectiveInterleaveSize} 下的落槽映射`
          }
        >
          <text
            x="16"
            y="20"
            fontSize="13"
            fontWeight="700"
            fill={state.interleaveValidationError ? "var(--color-danger)" : "var(--color-ink)"}
          >
            {state.interleaveValidationError
              ? `① 启动校验被拒（TP=${state.tpSize} · PCP=${state.pcpSize} · DCP=${state.dcpSize} · 请求粒度=${state.requestedInterleaveSize} → 抛 ValueError）`
              : `① 历史落槽（TP=${state.tpSize} · PCP=${state.pcpSize} · DCP=${state.dcpSize} · 生效粒度=${state.effectiveInterleaveSize}${
                  state.sfaOverrodeInterleave
                    ? " · SFA 告警改写回整块"
                    : state.hybridKernelInterleaveActive
                      ? " · Kimi 混合路径放宽"
                      : ""
                }）`}
          </text>
          <text x="844" y="20" textAnchor="end" fontSize="12" fontWeight="700" fill="var(--color-kv)">
            {state.pcpSize === 2 ? "Prefill 查询：头尾配对各半 (18对)" : "Prefill 查询：单组共算 (36对)"}
          </text>

          {state.interleaveValidationError ? (
            <g data-testid="cp-rejected-banner">
              <rect
                x="16"
                y="34"
                width="828"
                height="108"
                rx="8"
                fill="var(--color-accent-soft)"
                stroke="var(--color-danger)"
                strokeWidth="1.6"
                strokeDasharray="6 3"
              />
              <text
                x="430"
                y="72"
                textAnchor="middle"
                fontSize="13.5"
                fontWeight="700"
                fill="var(--color-danger)"
              >
                validate_dcp_kv_interleave 在启动期直接抛 ValueError，不会建立生效槽位映射
              </text>
              <text x="430" y="102" textAnchor="middle" fontSize="12.5" fill="var(--color-ink)">
                {preset.attnMode === "kimi-fp8-mooncake"
                  ? `当前请求粒度 ${state.requestedInterleaveSize} 不是 kernel_block_size=${CP_KIMI_KERNEL_BLOCK_SIZE} 的正整数倍（合规可选 4 或 16）`
                  : `配置 kv_transfer_config（PD / KV 池）且非 Kimi 混合路径时，显式粒度 ${state.requestedInterleaveSize} ≠ block_size(16) 被直接拒绝`}
              </text>
              <text x="430" y="126" textAnchor="middle" fontSize="12" fill="var(--color-ink-muted)">
                源码位置：vllm_ascend/platform.py#L1915-L1937 · 切换至合规粒度后恢复落槽预览
              </text>
            </g>
          ) : (
            <>
              <text x="16" y="52" fontSize="12.5" fontWeight="700" fill="var(--color-ink)">
                位置归属
              </text>
              {state.visiblePositions.map((pos, idx) => {
                const owner = state.positionOwners[idx]!;
                const swatch = RANK_SWATCHES[owner % RANK_SWATCHES.length]!;
                const cellX = 112 + idx * 91;
                return (
                  <g key={pos}>
                    <rect
                      x={cellX}
                      y="32"
                      width="82"
                      height="28"
                      rx="5"
                      fill={swatch.bg}
                      stroke={swatch.border}
                      strokeWidth="1.4"
                    />
                    <text
                      x={cellX + 41}
                      y="51"
                      textAnchor="middle"
                      fontSize="12"
                      fontWeight="700"
                      fill="var(--color-ink)"
                    >
                      {`p${pos}→R${owner}`}
                    </text>
                  </g>
                );
              })}

              <line x1="16" y1="68" x2="844" y2="68" stroke="var(--color-line)" strokeWidth="1" />

              {state.rankRows.map((row, rIdx) => {
                const rowY = 78 + rIdx * 40;
                const swatch = RANK_SWATCHES[rIdx % RANK_SWATCHES.length]!;
                return (
                  <g key={row.dcpRank}>
                    <text x="16" y={rowY + 20} fontSize="12.5" fontWeight="700" fill="var(--color-ink)">
                      {`DCP R${row.dcpRank}`}
                    </text>
                    {row.slotMapping.map((slotVal, pIdx) => {
                      const pos = state.visiblePositions[pIdx]!;
                      const cellX = 112 + pIdx * 91;
                      const isLocal = slotVal !== -1;
                      return (
                        <g key={pos}>
                          <rect
                            x={cellX}
                            y={rowY}
                            width="82"
                            height="30"
                            rx="5"
                            fill={isLocal ? swatch.bg : "var(--color-surface-sunken)"}
                            stroke={isLocal ? swatch.border : "var(--color-line)"}
                            strokeWidth={isLocal ? "1.4" : "1.1"}
                            strokeDasharray={isLocal ? undefined : "3 2"}
                          />
                          <text
                            x={cellX + 41}
                            y={rowY + 20}
                            textAnchor="middle"
                            fontSize="12"
                            fontWeight={isLocal ? "700" : "500"}
                            fill="var(--color-ink)"
                          >
                            {isLocal ? `槽 ${slotVal}` : "−1 跳过"}
                          </text>
                        </g>
                      );
                    })}
                  </g>
                );
              })}
            </>
          )}
        </svg>

        <div className="cp-mobile-stack">
          {state.interleaveValidationError ? (
            <div
              className="wiki-edu-note-card is-oom"
              style={{ borderLeft: "4px solid var(--color-danger)", minWidth: 0 }}
            >
              <strong>{`启动校验被拒（请求粒度 ${state.requestedInterleaveSize} → 抛 ValueError）`}</strong>：
              {preset.attnMode === "kimi-fp8-mooncake"
                ? `Kimi FP8+Mooncake 要求粒度整除 16 且为 ${CP_KIMI_KERNEL_BLOCK_SIZE} 的倍数（4 或 16），启动即中断，无生效槽位映射。`
                : "非 Kimi 路径配置 kv_transfer_config 时显式传非整块粒度启动即抛 ValueError，无生效槽位映射。"}
            </div>
          ) : (
            <>
              <div
                className="wiki-edu-note-card"
                style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: "6px" }}
              >
                {state.visiblePositions.map((pos, idx) => {
                  const owner = state.positionOwners[idx]!;
                  const swatch = RANK_SWATCHES[owner % RANK_SWATCHES.length]!;
                  return (
                    <div
                      key={pos}
                      style={{
                        padding: "4px 6px",
                        borderRadius: "6px",
                        background: swatch.bg,
                        border: `1px solid ${swatch.border}`,
                        textAlign: "center",
                        fontSize: "12px",
                        fontWeight: 700,
                        color: "var(--color-ink)",
                      }}
                    >
                      {`p${pos}→R${owner}`}
                    </div>
                  );
                })}
              </div>
              {state.rankRows.map((row, rIdx) => {
                const swatch = RANK_SWATCHES[rIdx % RANK_SWATCHES.length]!;
                const mappedPairs = state.visiblePositions
                  .map((pos, pIdx) => {
                    const slotVal = row.slotMapping[pIdx]!;
                    return slotVal === -1 ? null : `p${pos}→槽${slotVal}`;
                  })
                  .filter((item): item is string => item !== null);
                return (
                  <div
                    key={row.dcpRank}
                    className="wiki-edu-note-card"
                    style={{ borderLeft: `4px solid ${swatch.border}`, minWidth: 0 }}
                  >
                    <strong>{`DCP R${row.dcpRank}`}</strong>：
                    {mappedPairs.length > 0 ? mappedPairs.join(" · ") : "本窗口全 −1 跳过"}
                  </div>
                );
              })}
            </>
          )}
        </div>

        {state.interleaveValidationError && (
          <button
            type="button"
            className="wiki-edu-fix-btn"
            data-testid="cp-apply-valid-interleave"
            style={{
              background: "var(--color-accent)",
              borderColor: "var(--color-accent)",
              color: "var(--color-ink-inverse)",
            }}
            onClick={() => {
              setMode("sandbox");
              setInterleaveSize(preset.attnMode === "kimi-fp8-mooncake" ? 4 : 16);
            }}
          >
            {preset.attnMode === "kimi-fp8-mooncake"
              ? `一键改用合规子块粒度 ${CP_KIMI_KERNEL_BLOCK_SIZE}（Kimi 混合路径）`
              : "一键改用合规整块粒度 16（block_size）"}
          </button>
        )}

        <div className="wiki-edu-dual-grid">
          <div className="wiki-edu-panel">
            <div className="wiki-edu-panel-head">
              <span className="wiki-edu-panel-title">② 虚拟块同比例对照（物理块 = 16）</span>
              <span className={`wiki-edu-badge ${state.panel2BadgeTone}`} data-testid="cp-panel2-badge">
                {state.panel2BadgeText}
              </span>
            </div>

            <div className="wiki-edu-lane-box">
              <div className="wiki-edu-lane-label">
                <span>{`✓ v0.34.0 现行公式：16 × DCP(${state.dcpSize})`}</span>
                <strong>{`${state.virtualBlockSlots} 槽`}</strong>
              </div>
              <div
                style={{
                  display: "flex",
                  height: "18px",
                  borderRadius: "6px",
                  background: "var(--color-surface-sunken)",
                  overflow: "hidden",
                }}
              >
                <div
                  data-testid="cp-virtual-block-bar"
                  style={{
                    width: `${virtualBlockPct}%`,
                    background: "var(--color-token-soft)",
                    border: "1.5px solid var(--color-token)",
                    borderRadius: "6px",
                    transition: "width 0.25s ease",
                  }}
                />
              </div>
            </div>

            <div className="wiki-edu-lane-box">
              <div className="wiki-edu-lane-label">
                <span>{`✗ 早期误乘：16 × PCP(${state.pcpSize}) × DCP(${state.dcpSize})`}</span>
                <strong
                  style={{ color: state.phantomSlots > 0 ? "var(--color-danger)" : "var(--color-ink)" }}
                >
                  {state.phantomSlots > 0
                    ? `${state.virtualBlockSlots} + ${state.phantomSlots} 幽灵槽 = ${state.legacyOverMultipliedSlots} 槽`
                    : `${state.legacyOverMultipliedSlots} 槽`}
                </strong>
              </div>
              <div
                style={{
                  display: "flex",
                  height: "18px",
                  borderRadius: "6px",
                  background: "var(--color-surface-sunken)",
                  overflow: "hidden",
                  gap: "2px",
                }}
              >
                <div
                  style={{
                    width: `${virtualBlockPct}%`,
                    background: "var(--color-surface)",
                    border: "1px solid var(--color-line)",
                    borderRadius: "5px",
                  }}
                />
                {state.phantomSlots > 0 && (
                  <div
                    data-testid="cp-phantom-bar"
                    style={{
                      width: `${phantomPct}%`,
                      background: "var(--color-accent-soft)",
                      border: "1.4px dashed var(--color-danger)",
                      borderRadius: "5px",
                    }}
                  />
                )}
              </div>
            </div>
          </div>

          <div className="wiki-edu-panel">
            <div className="wiki-edu-panel-head">
              <span className="wiki-edu-panel-title">③ 每卡显存切分边界（教学口径）</span>
              <span className="wiki-edu-badge is-mid">{`总卡数 ${state.totalDevices} 张`}</span>
            </div>

            <div className="wiki-edu-lane-box">
              <div className="wiki-edu-lane-label">
                <span>{`主 KV（÷ DCP=${state.dcpSize} 按位置分片）`}</span>
                <strong>{`${state.mainKvBytesPerCard} B / 词·层`}</strong>
              </div>
              <div
                style={{
                  display: "flex",
                  height: "18px",
                  borderRadius: "5px",
                  background: "var(--color-surface-sunken)",
                  overflow: "hidden",
                }}
              >
                <div
                  data-testid="cp-main-kv-bar"
                  style={{
                    width: `${mainKvPct}%`,
                    background: "color-mix(in srgb, var(--color-kv) 22%, var(--color-surface-elevated))",
                    border: "1.5px solid var(--color-kv)",
                    borderRadius: "5px",
                    transition: "width 0.25s ease",
                  }}
                />
              </div>
            </div>

            <div className="wiki-edu-lane-box">
              <div className="wiki-edu-lane-label">
                <span>
                  {state.isShardedIndexer
                    ? `Kimi 索引（÷ DCP=${state.dcpSize} 分片）`
                    : state.replicatedIndexerBytesPerCard > 0
                      ? "SFA 索引副本（每卡整份保留）"
                      : "索引副本（标准层无）"}
                </span>
                <strong>
                  {state.indexerBytesPerCard > 0 ? `${state.indexerBytesPerCard} B / 词·层` : "0 B"}
                </strong>
              </div>
              <div
                style={{
                  display: "flex",
                  height: "18px",
                  borderRadius: "5px",
                  background: "var(--color-surface-sunken)",
                  border:
                    state.indexerBytesPerCard > 0
                      ? "1px solid var(--color-line)"
                      : "1.1px dashed var(--color-line)",
                  overflow: "hidden",
                }}
              >
                {state.indexerBytesPerCard > 0 && (
                  <div
                    data-testid="cp-indexer-bar"
                    style={{
                      width: `${indexerPct}%`,
                      background: state.isShardedIndexer
                        ? "var(--color-token-soft)"
                        : "var(--color-weight-soft)",
                      border: state.isShardedIndexer
                        ? "1.4px solid var(--color-token)"
                        : "1.3px solid var(--color-weight)",
                      borderRadius: "5px",
                      transition: "width 0.25s ease",
                    }}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </WikiEduSandboxShell>
  );
}
