import { type KeyboardEvent, useEffect, useId, useMemo, useState } from "react";
import {
  type EduBadgeTone,
  eduBtnStyle,
  type InteractiveDiagramProps,
  shouldPassKeyToRangeInput,
  WikiEduSandboxShell,
} from "./WikiEduSandboxShell";

export { PREFIX_CACHING_FIG_AGENT_TREE_APPROVED_SHA256 } from "./interactive-diagram-hashes";

export type PcSandboxMode = "sandbox" | "svg";
export const PC_EXPERIMENT_TABS = ["boundary", "tree"] as const;
export type PcExperimentTab = (typeof PC_EXPERIMENT_TABS)[number];

export const PC_BLOCK_SIZE_OPTIONS = [16, 64, 128] as const;
export type PcBlockSizeOption = (typeof PC_BLOCK_SIZE_OPTIONS)[number];

export const PC_BOUNDARY_MIN_TOKENS = 64;
export const PC_BOUNDARY_MAX_TOKENS = 512;
export const PC_QWEN3_8B_KV_KIB_PER_TOK = 144;

export const PC_CAPACITY_BLOCK_OPTIONS = [6, 7, 8, 9, 10, 12] as const;
export type PcCapacityBlocks = (typeof PC_CAPACITY_BLOCK_OPTIONS)[number];

export type PcBoundaryBlockStatus = "hit" | "forced-recompute" | "partial-tail";

export interface PcBoundaryBlockSlot {
  readonly index: number;
  readonly label: string;
  readonly startToken: number;
  readonly endToken: number;
  readonly filledTokens: number;
  readonly status: PcBoundaryBlockStatus;
  readonly hashExpr: string;
}

export interface PcBoundaryCliffState {
  readonly promptTokens: number;
  readonly blockSize: PcBlockSizeOption;
  readonly maxHitLimit: number;
  readonly cachedFullBlocks: number;
  readonly hitBlocks: number;
  readonly hitTokens: number;
  readonly recomputeTokens: number;
  readonly hitRatePct: number;
  readonly prefillLinearSkipPct: number;
  readonly forcedFullBlockRecompute: boolean;
  readonly justCrossedCliff: boolean;
  readonly blockKvMiB: number;
  readonly reusedKvMiB: number;
  readonly recomputeKvMiB: number;
  readonly ascendSilentResetWarning: boolean;
  readonly blocks: readonly PcBoundaryBlockSlot[];
  readonly cliffDropFromPrev: number;
  readonly takeawayBadge: string;
  readonly takeawayTone: EduBadgeTone;
  readonly takeaway: string;
  readonly kpi: string;
}

/**
 * 严格对齐 vllm@62d4bc3c:
 * - request.get_max_cache_hit_length() -> num_tokens - 1 (末词须跑前向产出 logits)
 * - FullAttentionManager.find_longest_cache_hit() -> 命中长度向下对齐到 block_size 整块边界
 * - vllm-ascend@4fdaeb39 refresh_block_size() -> 非混合标准模型开 APC/分块预填充时默认并强制 128 块长
 */
export function computeBoundaryCliffState(
  rawPromptTokens: number,
  blockSize: PcBlockSizeOption = 128,
): PcBoundaryCliffState {
  const promptTokens = Math.max(
    PC_BOUNDARY_MIN_TOKENS,
    Math.min(PC_BOUNDARY_MAX_TOKENS, Math.trunc(rawPromptTokens)),
  );
  const maxHitLimit = Math.max(0, promptTokens - 1);
  const cachedFullBlocks = Math.floor(promptTokens / blockSize);
  const hitBlocks = Math.min(cachedFullBlocks, Math.floor(maxHitLimit / blockSize));
  const hitTokens = hitBlocks * blockSize;
  const recomputeTokens = promptTokens - hitTokens;
  const hitRatePct = Number(((hitTokens / promptTokens) * 100).toFixed(1));
  const prefillLinearSkipPct = hitRatePct;

  const forcedFullBlockRecompute = promptTokens % blockSize === 0 && cachedFullBlocks > 0;
  const justCrossedCliff = promptTokens > blockSize && promptTokens % blockSize === 1;

  const prevPrompt = Math.max(1, promptTokens - 1);
  const prevHit = Math.floor((prevPrompt - 1) / blockSize) * blockSize;
  const prevRecompute = prevPrompt - prevHit;
  const cliffDropFromPrev = prevRecompute - recomputeTokens;

  const blockKvMiB = Number(((blockSize * PC_QWEN3_8B_KV_KIB_PER_TOK) / 1024).toFixed(2));
  const reusedKvMiB = Number(((hitTokens * PC_QWEN3_8B_KV_KIB_PER_TOK) / 1024).toFixed(2));
  const recomputeKvMiB = Number(((recomputeTokens * PC_QWEN3_8B_KV_KIB_PER_TOK) / 1024).toFixed(2));
  const ascendSilentResetWarning = blockSize !== 128;

  const totalBlocks = Math.ceil(promptTokens / blockSize);
  const blocks: PcBoundaryBlockSlot[] = [];
  for (let i = 0; i < totalBlocks; i++) {
    const startToken = i * blockSize;
    const endToken = Math.min(promptTokens - 1, (i + 1) * blockSize - 1);
    const filledTokens = endToken - startToken + 1;
    const isFull = filledTokens === blockSize;
    let status: PcBoundaryBlockStatus;
    if (i < hitBlocks) {
      status = "hit";
    } else if (isFull) {
      status = "forced-recompute";
    } else {
      status = "partial-tail";
    }
    const hashExpr = !isFull
      ? "未满整块·不登记"
      : i === 0
        ? "H0=hash(NONE, B0)"
        : `H${i}=hash(H${i - 1}, B${i})`;
    blocks.push({
      index: i,
      label: `B${i}`,
      startToken,
      endToken,
      filledTokens,
      status,
      hashExpr,
    });
  }

  let takeawayBadge: string;
  let takeawayTone: EduBadgeTone;
  let takeaway: string;

  if (forcedFullBlockRecompute) {
    takeawayBadge = `撞上整块悬崖 · 退回重算 ${recomputeTokens} 词`;
    takeawayTone = "danger";
    const nextHint =
      promptTokens < PC_BOUNDARY_MAX_TOKENS
        ? `只需把总长加 1 到 ${promptTokens + 1} 词即可观察骤降！`
        : `已达滑块上限 ${PC_BOUNDARY_MAX_TOKENS} 词，可切回 256 → 257 或 384 → 385 词观察多 1 词后的重算骤降！`;
    takeaway = `${promptTokens} 词虽全部在缓存里，但末词必须重算使上限落到 ${maxHitLimit}；向下对齐 ${blockSize} 块界后最后 1 整块（B${cachedFullBlocks - 1}）无法复用，被迫重算 ${recomputeTokens} 词。${nextHint}`;
  } else if (justCrossedCliff) {
    takeawayBadge = `跨过块界骤降 · 重算 ${blockSize} → 1 词`;
    takeawayTone = "accent";
    takeaway = `仅比 ${promptTokens - 1} 词多 1 个 token，上限 ${maxHitLimit} 恰好对齐 ${hitBlocks} 整块（${hitTokens} 词）！B${hitBlocks - 1} 立刻从重算翻转为命中，Prefill 重算量骤降 ${blockSize - 1} 词（共复用 ${reusedKvMiB.toFixed(1)} MiB KV，较 ${promptTokens - 1} 词多省 ${blockKvMiB.toFixed(1)} MiB）。`;
  } else if (hitBlocks === 0) {
    takeawayBadge = `不足 1 整块（< ${blockSize}）· 0% 命中`;
    takeawayTone = "warn";
    takeaway = `当前长度 ${promptTokens} 词尚未凑满 1 个 ${blockSize}-token 完整物理块，标准整块 APC 命中 0 词，全部 ${recomputeTokens} 词须从头 Prefill。`;
  } else {
    takeawayBadge = `命中 ${hitBlocks} 整块 (${hitTokens} 词) · 尾算 ${recomputeTokens} 词`;
    takeawayTone = "default";
    takeaway = `前 ${hitBlocks} 个写满块（0..${hitTokens - 1}）零拷贝复用 ${reusedKvMiB.toFixed(1)} MiB KV；尾部未满块 ${recomputeTokens} 词跑 Prefill 并顺带产出首词 logits。`;
  }

  const kpi = `命中 ${hitTokens}/${promptTokens} (${hitRatePct}%) · 重算 ${recomputeTokens} 词`;

  return {
    promptTokens,
    blockSize,
    maxHitLimit,
    cachedFullBlocks,
    hitBlocks,
    hitTokens,
    recomputeTokens,
    hitRatePct,
    prefillLinearSkipPct,
    forcedFullBlockRecompute,
    justCrossedCliff,
    blockKvMiB,
    reusedKvMiB,
    recomputeKvMiB,
    ascendSilentResetWarning,
    blocks,
    cliffDropFromPrev,
    takeawayBadge,
    takeawayTone,
    takeaway,
    kpi,
  };
}

export type PcAgentTurnNumber = 1 | 2 | 3 | 4 | 5;
export type PcRadixNodeId = "S" | "A1" | "A2" | "A3" | "B1" | "C1";
export type PcApcBlockKey = "B0" | "B1a" | "B2a" | "B3a" | "B4a" | "B1b" | "B2b" | "B1c" | "B2c";
export type PcVisualNodeStatus = "hit" | "new" | "cached" | "evicted" | "unseen";

export interface PcAgentTurnSpec {
  readonly turn: PcAgentTurnNumber;
  readonly shortLabel: string;
  readonly title: string;
  readonly branchLabel: string;
  readonly totalTokens: number;
  readonly segments: readonly PcRadixNodeId[];
  readonly apcFullBlocks: readonly PcApcBlockKey[];
  readonly apcTailTokens: number;
}

export const PC_RADIX_SEGMENTS: Readonly<
  Record<
    PcRadixNodeId,
    { readonly label: string; readonly tokens: number; readonly parent: PcRadixNodeId | null }
  >
> = {
  S: { label: "Sys+Tools", tokens: 200, parent: null },
  A1: { label: "A1 查日志", tokens: 184, parent: "S" },
  A2: { label: "A2 修补", tokens: 160, parent: "A1" },
  A3: { label: "A3 回归", tokens: 100, parent: "A2" },
  B1: { label: "B1 跑单测", tokens: 192, parent: "S" },
  C1: { label: "C1 审 PR", tokens: 260, parent: "S" },
};

export const PC_AGENT_TURNS: readonly PcAgentTurnSpec[] = [
  {
    turn: 1,
    shortLabel: "T1 查日志",
    title: "Turn 1 · 主 Agent 首次调工具（冷启动写入）",
    branchLabel: "分支 A",
    totalTokens: 384,
    segments: ["S", "A1"],
    apcFullBlocks: ["B0", "B1a", "B2a"],
    apcTailTokens: 0,
  },
  {
    turn: 2,
    shortLabel: "T2 修补",
    title: "Turn 2 · 主 Agent 续写根因与补丁（尾留 32 词未满块）",
    branchLabel: "分支 A",
    totalTokens: 544,
    segments: ["S", "A1", "A2"],
    apcFullBlocks: ["B0", "B1a", "B2a", "B3a"],
    apcTailTokens: 32,
  },
  {
    turn: 3,
    shortLabel: "T3 子分叉",
    title: "Turn 3 · 子 Agent 分叉跑单测（在 200 词处偏离主线）",
    branchLabel: "分支 B",
    totalTokens: 392,
    segments: ["S", "B1"],
    apcFullBlocks: ["B0", "B1b", "B2b"],
    apcTailTokens: 8,
  },
  {
    turn: 4,
    shortLabel: "T4 审 PR",
    title: "Turn 4 · 第三支路审阅 PR Diff（逼近显存池上限）",
    branchLabel: "分支 C",
    totalTokens: 460,
    segments: ["S", "C1"],
    apcFullBlocks: ["B0", "B1c", "B2c"],
    apcTailTokens: 76,
  },
  {
    turn: 5,
    shortLabel: "T5 主回归",
    title: "Turn 5 · 主 Agent 回到分支 A 续问（检验淘汰后命中损失）",
    branchLabel: "分支 A",
    totalTokens: 644,
    segments: ["S", "A1", "A2", "A3"],
    apcFullBlocks: ["B0", "B1a", "B2a", "B3a", "B4a"],
    apcTailTokens: 4,
  },
];

export interface PcEngineTurnSummary {
  readonly hitTokens: number;
  readonly recomputeTokens: number;
  readonly hitRatePct: number;
  readonly evictedThisTurn: readonly string[];
  readonly cumulativeHitTokens: number;
  readonly cumulativeTotalTokens: number;
  readonly cumulativeHitRatePct: number;
  readonly cumulativeEvictedCount: number;
}

export interface PcAgentTreeSimResult {
  readonly activeTurn: PcAgentTurnNumber;
  readonly turnSpec: PcAgentTurnSpec;
  readonly capacityBlocks: PcCapacityBlocks;
  readonly capacityTokens: number;
  readonly isRadixRootSplit: boolean;
  readonly apc: PcEngineTurnSummary & {
    readonly blockStatus: Readonly<Record<PcApcBlockKey, PcVisualNodeStatus>>;
    readonly freeQueueLabels: readonly {
      readonly label: string;
      readonly kind: "empty" | "cached" | "root";
    }[];
    readonly cachedBlockCount: number;
    readonly freeUnhashedCount: number;
  };
  readonly radix: PcEngineTurnSummary & {
    readonly nodeStatus: Readonly<Record<PcRadixNodeId, PcVisualNodeStatus>>;
    readonly nodeLastAccess: Readonly<Record<PcRadixNodeId, number | null>>;
    readonly usedTokens: number;
    readonly nextEvictLeaf: PcRadixNodeId | null;
  };
  readonly hitTokenDeltaRadixMinusApc: number;
  readonly cumulativeDeltaRadixMinusApc: number;
  readonly takeawayBadge: string;
  readonly takeawayTone: EduBadgeTone;
  readonly takeaway: string;
  readonly kpi: string;
}

interface SimPhysBlock {
  readonly physId: number;
  hashKey: PcApcBlockKey | null;
  refCnt: number;
}

/**
 * 同步推演同一 5 轮多分支 Agent 流量在两套真实机制下的精确演化：
 * 1) vLLM V1 APC (block_size=128): 固定块链式哈希 + free(reversed) 尾块先逐/首块保底 + 懒驱逐
 * 2) SGLang RadixAttention (page_size=1): 200 词处精准劈分 + lock_ref 保护 + 叶节点优先 LRU 驱逐
 */
export function simulateAgentPrefixTree(
  rawTurn: number = 4,
  capacityBlocks: PcCapacityBlocks = 8,
): PcAgentTreeSimResult {
  const activeTurn = Math.max(1, Math.min(5, Math.trunc(rawTurn))) as PcAgentTurnNumber;
  const capacityTokens = capacityBlocks * 128;

  // --- Engine A: vLLM V1 BlockPool (block_size = 128) ---
  // 物理块 0 保留为 BlockPool.null_block，此处可借容量块编号 1..capacityBlocks 与 Radix 等容对照
  const pool: SimPhysBlock[] = Array.from({ length: capacityBlocks }, (_, i) => ({
    physId: i + 1,
    hashKey: null,
    refCnt: 0,
  }));
  const freeQueue: SimPhysBlock[] = [...pool];
  const hashTable = new Map<PcApcBlockKey, SimPhysBlock>();
  const apcSeenEver = new Set<PcApcBlockKey>();
  let apcCumHit = 0;
  let apcCumTotal = 0;
  let apcCumEvicted = 0;
  let apcTurnHit = 0;
  let apcTurnRecompute = 0;
  let apcTurnEvicted: PcApcBlockKey[] = [];
  let apcLastHitKeys = new Set<PcApcBlockKey>();
  let apcLastNewKeys = new Set<PcApcBlockKey>();

  // --- Engine B: SGLang RadixAttention (page_size = 1) ---
  const radixPresent = new Set<PcRadixNodeId>();
  const radixSeenEver = new Set<PcRadixNodeId>();
  const radixLastAccess = new Map<PcRadixNodeId, number>();
  let radixCumHit = 0;
  let radixCumTotal = 0;
  let radixCumEvicted = 0;
  let radixTurnHit = 0;
  let radixTurnRecompute = 0;
  let radixTurnEvicted: PcRadixNodeId[] = [];
  let radixLastHitIds = new Set<PcRadixNodeId>();
  let radixLastNewIds = new Set<PcRadixNodeId>();

  for (let tIdx = 0; tIdx < activeTurn; tIdx++) {
    const spec = PC_AGENT_TURNS[tIdx]!;

    // 1. Run vLLM APC turn
    const maxHitBlocks = Math.floor((spec.totalTokens - 1) / 128);
    const hitBlocks: SimPhysBlock[] = [];
    const hitKeys = new Set<PcApcBlockKey>();
    for (let i = 0; i < Math.min(spec.apcFullBlocks.length, maxHitBlocks); i++) {
      const key = spec.apcFullBlocks[i]!;
      const cached = hashTable.get(key);
      if (!cached) break;
      hitBlocks.push(cached);
      hitKeys.add(key);
    }
    // touch(): remove ref_cnt=0 blocks from freeQueue & increment ref_cnt
    for (const blk of hitBlocks) {
      if (blk.refCnt === 0) {
        const qIdx = freeQueue.indexOf(blk);
        if (qIdx >= 0) freeQueue.splice(qIdx, 1);
      }
      blk.refCnt += 1;
    }

    const unhitFullKeys = spec.apcFullBlocks.slice(hitBlocks.length);
    const needTailBlock = spec.apcTailTokens > 0 ? 1 : 0;
    const needNewBlocks = unhitFullKeys.length + needTailBlock;
    const evictedNow: PcApcBlockKey[] = [];
    const allocBlocks: SimPhysBlock[] = [];
    for (let k = 0; k < needNewBlocks; k++) {
      const blk = freeQueue.shift();
      if (!blk) break;
      if (blk.hashKey !== null) {
        evictedNow.push(blk.hashKey);
        if (hashTable.get(blk.hashKey) === blk) {
          hashTable.delete(blk.hashKey);
        }
        blk.hashKey = null;
      }
      blk.refCnt = 1;
      allocBlocks.push(blk);
    }
    // Register full blocks (partial tail block stays hashKey = null)
    const newKeys = new Set<PcApcBlockKey>();
    for (let i = 0; i < unhitFullKeys.length; i++) {
      const blk = allocBlocks[i];
      const key = unhitFullKeys[i]!;
      if (blk) {
        blk.hashKey = key;
        hashTable.set(key, blk);
        apcSeenEver.add(key);
        newKeys.add(key);
      }
    }
    // SingleTypeKVCacheManager.free(reversed(req_blocks)) -> BlockPool.free_blocks
    const reqBlocks = [...hitBlocks, ...allocBlocks];
    const toFront: SimPhysBlock[] = [];
    const toBack: SimPhysBlock[] = [];
    for (let i = reqBlocks.length - 1; i >= 0; i--) {
      const blk = reqBlocks[i]!;
      blk.refCnt -= 1;
      if (blk.refCnt === 0) {
        if (blk.hashKey === null) toFront.push(blk);
        else toBack.push(blk);
      }
    }
    for (let i = toFront.length - 1; i >= 0; i--) freeQueue.unshift(toFront[i]!);
    for (const blk of toBack) freeQueue.push(blk);

    apcTurnHit = hitBlocks.length * 128;
    apcTurnRecompute = spec.totalTokens - apcTurnHit;
    apcTurnEvicted = evictedNow;
    apcCumHit += apcTurnHit;
    apcCumTotal += spec.totalTokens;
    apcCumEvicted += evictedNow.length;
    apcLastHitKeys = hitKeys;
    apcLastNewKeys = newKeys;

    // 2. Run SGLang RadixAttention turn
    const matchedIds: PcRadixNodeId[] = [];
    for (const segId of spec.segments) {
      if (radixPresent.has(segId)) {
        matchedIds.push(segId);
      } else {
        break;
      }
    }
    const lockedIds = new Set<PcRadixNodeId>(matchedIds);
    const missingIds = spec.segments.slice(matchedIds.length);
    const neededTokens = missingIds.reduce((sum, id) => sum + PC_RADIX_SEGMENTS[id].tokens, 0);
    let currentUsed = [...radixPresent].reduce((sum, id) => sum + PC_RADIX_SEGMENTS[id].tokens, 0);

    const radixEvictedNow: PcRadixNodeId[] = [];
    while (currentUsed + neededTokens > capacityTokens) {
      // Find unlocked leaves (present nodes with no present children)
      const leaves = [...radixPresent].filter((id) => {
        if (lockedIds.has(id)) return false;
        for (const other of radixPresent) {
          if (PC_RADIX_SEGMENTS[other].parent === id) return false;
        }
        return true;
      });
      if (leaves.length === 0) break;
      leaves.sort((a, b) => (radixLastAccess.get(a) ?? 0) - (radixLastAccess.get(b) ?? 0));
      const victim = leaves[0]!;
      radixPresent.delete(victim);
      currentUsed -= PC_RADIX_SEGMENTS[victim].tokens;
      radixEvictedNow.push(victim);
    }

    for (const id of matchedIds) radixLastAccess.set(id, spec.turn);
    for (const id of missingIds) {
      radixPresent.add(id);
      radixSeenEver.add(id);
      radixLastAccess.set(id, spec.turn);
    }

    const rHitTok = matchedIds.reduce((sum, id) => sum + PC_RADIX_SEGMENTS[id].tokens, 0);
    radixTurnHit = Math.min(spec.totalTokens - 1, rHitTok);
    radixTurnRecompute = spec.totalTokens - radixTurnHit;
    radixTurnEvicted = radixEvictedNow;
    radixCumHit += radixTurnHit;
    radixCumTotal += spec.totalTokens;
    radixCumEvicted += radixEvictedNow.length;
    radixLastHitIds = new Set(matchedIds);
    radixLastNewIds = new Set(missingIds);
  }

  const allApcKeys: readonly PcApcBlockKey[] = ["B0", "B1a", "B2a", "B3a", "B4a", "B1b", "B2b", "B1c", "B2c"];
  const blockStatus = {} as Record<PcApcBlockKey, PcVisualNodeStatus>;
  for (const key of allApcKeys) {
    if (apcLastHitKeys.has(key)) blockStatus[key] = "hit";
    else if (apcLastNewKeys.has(key)) blockStatus[key] = "new";
    else if (hashTable.has(key)) blockStatus[key] = "cached";
    else if (apcSeenEver.has(key)) blockStatus[key] = "evicted";
    else blockStatus[key] = "unseen";
  }

  const freeQueueLabels = freeQueue.map((blk) =>
    blk.hashKey === null
      ? { label: "空块", kind: "empty" as const }
      : blk.hashKey === "B0"
        ? { label: "B0", kind: "root" as const }
        : { label: blk.hashKey, kind: "cached" as const },
  );

  const allRadixIds: readonly PcRadixNodeId[] = ["S", "A1", "A2", "A3", "B1", "C1"];
  const nodeStatus = {} as Record<PcRadixNodeId, PcVisualNodeStatus>;
  const nodeLastAccess = {} as Record<PcRadixNodeId, number | null>;
  for (const id of allRadixIds) {
    if (radixLastHitIds.has(id)) nodeStatus[id] = "hit";
    else if (radixLastNewIds.has(id)) nodeStatus[id] = "new";
    else if (radixPresent.has(id)) nodeStatus[id] = "cached";
    else if (radixSeenEver.has(id)) nodeStatus[id] = "evicted";
    else nodeStatus[id] = "unseen";
    nodeLastAccess[id] = radixPresent.has(id) ? (radixLastAccess.get(id) ?? null) : null;
  }

  const usedTokens = [...radixPresent].reduce((sum, id) => sum + PC_RADIX_SEGMENTS[id].tokens, 0);
  const currentLeaves = [...radixPresent].filter((id) => {
    for (const other of radixPresent) {
      if (PC_RADIX_SEGMENTS[other].parent === id) return false;
    }
    return true;
  });
  currentLeaves.sort((a, b) => (radixLastAccess.get(a) ?? 0) - (radixLastAccess.get(b) ?? 0));
  const nextEvictLeaf = currentLeaves[0] ?? null;

  const turnSpec = PC_AGENT_TURNS[activeTurn - 1]!;
  const apcHitPct = Number(((apcTurnHit / turnSpec.totalTokens) * 100).toFixed(1));
  const radixHitPct = Number(((radixTurnHit / turnSpec.totalTokens) * 100).toFixed(1));
  const apcCumPct = Number(((apcCumHit / apcCumTotal) * 100).toFixed(1));
  const radixCumPct = Number(((radixCumHit / radixCumTotal) * 100).toFixed(1));
  const hitTokenDeltaRadixMinusApc = radixTurnHit - apcTurnHit;
  const cumulativeDeltaRadixMinusApc = radixCumHit - apcCumHit;

  let takeawayBadge: string;
  let takeawayTone: EduBadgeTone;
  let takeaway: string;
  if (activeTurn === 1) {
    takeawayBadge = "Turn 1 · 冷启动写满 3 整块 (384 词)";
    takeawayTone = "default";
    takeaway =
      "首轮进入空池：两套引擎均重算 384 词。vLLM 按倒序将 B2a→B1a→B0 排入空闲队列（B0 置尾保命），Radix 暂存单条压缩边 S+A1(384)。";
  } else if (activeTurn === 2) {
    takeawayBadge = "Turn 2 · 主线延续均命中 384 词 (70.6%)";
    takeawayTone = "default";
    takeaway =
      "主线继续推进：两套引擎均命中前 384 词。差异埋在尾部——vLLM 尾 32 词未满 128 块不登记（归还即插队头优先回收），Radix 完整收入 A2(160) 节点。";
  } else if (activeTurn === 3) {
    takeawayBadge = "Turn 3 · 200 词分叉劈裂（Radix 多省 72 词）";
    takeawayTone = "accent";
    takeaway =
      "子 Agent 在 200 词处分叉：vLLM 仅共享 B0(128 词)，Sys 后 72 词与新内容混装进 B1b 导致哈希断裂；Radix 在 200 词精准劈边，完整共享 200 词！";
  } else if (activeTurn === 4) {
    takeawayBadge =
      apcTurnEvicted.length > 0 && radixTurnEvicted.length === 0
        ? `Turn 4 · 容量悬殊（APC 提前逐 ${apcTurnEvicted.join("·")}，Radix 零驱逐）`
        : `Turn 4 · 三支路满池压测（APC 逐 ${apcTurnEvicted.length} 块 / Radix 逐 ${radixTurnEvicted.length} 叶）`;
    takeawayTone = apcTurnEvicted.length > radixTurnEvicted.length ? "warn" : "accent";
    takeaway =
      apcTurnEvicted.length > 0 && radixTurnEvicted.length === 0
        ? `容量 ${capacityBlocks} 块(${capacityTokens} 词)下，vLLM 因三支路各重复存 72 词被迫从队头逐出 ${apcTurnEvicted.join("、")}（好在倒序归还保住了 B0）；Radix 仅占 ${usedTokens}/${capacityTokens} 词零驱逐！`
        : `三支路并发驻留：vLLM 逐出 ${apcTurnEvicted.length ? apcTurnEvicted.join("、") : "0 块"}，Radix 按叶优先 LRU 逐出 ${radixTurnEvicted.length ? radixTurnEvicted.join("、") : "0 叶"}（共享根 S 始终安全）。`;
  } else {
    takeawayBadge = `Turn 5 · 主线回归（Radix 命中 ${radixHitPct}% vs APC ${apcHitPct}%）`;
    takeawayTone = hitTokenDeltaRadixMinusApc > 0 ? "accent" : "default";
    takeaway = `主 Agent 回到分支 A 续问：vLLM 命中 ${apcTurnHit} 词（累计 ${apcCumPct}%），Radix 命中 ${radixTurnHit} 词（累计 ${radixCumPct}%），5 轮累计多省 ${cumulativeDeltaRadixMinusApc} 词 Prefill。`;
  }

  return {
    activeTurn,
    turnSpec,
    capacityBlocks,
    capacityTokens,
    isRadixRootSplit: activeTurn >= 3,
    apc: {
      hitTokens: apcTurnHit,
      recomputeTokens: apcTurnRecompute,
      hitRatePct: apcHitPct,
      evictedThisTurn: apcTurnEvicted,
      cumulativeHitTokens: apcCumHit,
      cumulativeTotalTokens: apcCumTotal,
      cumulativeHitRatePct: apcCumPct,
      cumulativeEvictedCount: apcCumEvicted,
      blockStatus,
      freeQueueLabels,
      cachedBlockCount: hashTable.size,
      freeUnhashedCount: freeQueue.filter((b) => b.hashKey === null).length,
    },
    radix: {
      hitTokens: radixTurnHit,
      recomputeTokens: radixTurnRecompute,
      hitRatePct: radixHitPct,
      evictedThisTurn: radixTurnEvicted,
      cumulativeHitTokens: radixCumHit,
      cumulativeTotalTokens: radixCumTotal,
      cumulativeHitRatePct: radixCumPct,
      cumulativeEvictedCount: radixCumEvicted,
      nodeStatus,
      nodeLastAccess: nodeLastAccess as Record<PcRadixNodeId, number | null>,
      usedTokens,
      nextEvictLeaf,
    },
    hitTokenDeltaRadixMinusApc,
    cumulativeDeltaRadixMinusApc,
    takeawayBadge,
    takeawayTone,
    takeaway,
    kpi: `累计命中：APC ${apcCumPct}% vs Radix ${radixCumPct}% (+${cumulativeDeltaRadixMinusApc} 词)`,
  };
}

function getStatusPaint(status: PcVisualNodeStatus): {
  readonly fill: string;
  readonly stroke: string;
  readonly ink: string;
  readonly dash?: string;
} {
  switch (status) {
    case "hit":
      return { fill: "var(--color-token-soft)", stroke: "var(--color-token)", ink: "var(--color-token-ink)" };
    case "new":
      return {
        fill: "var(--color-weight-soft)",
        stroke: "var(--color-weight)",
        ink: "var(--color-weight-ink)",
      };
    case "cached":
      return { fill: "var(--color-kv-soft)", stroke: "var(--color-kv)", ink: "var(--color-kv-ink)" };
    case "evicted":
      return {
        fill: "var(--color-danger-soft)",
        stroke: "var(--color-danger)",
        ink: "var(--color-danger-ink)",
        dash: "4 2",
      };
    case "unseen":
      return {
        fill: "var(--color-surface-sunken)",
        stroke: "var(--color-line)",
        ink: "var(--color-ink-faint)",
        dash: "3 3",
      };
  }
}

interface BoundaryCliffSvgProps {
  readonly state: PcBoundaryCliffState;
  readonly markerTealId: string;
  readonly markerDangerId: string;
  readonly onSelectTokens: (tokens: number) => void;
}

function BoundaryCliffSvg({ state, markerTealId, markerDangerId, onSelectTokens }: BoundaryCliffSvgProps) {
  const { promptTokens, blockSize, maxHitLimit, blocks, hitBlocks, hitTokens, recomputeTokens } = state;

  // Sawtooth chart geometry
  const plotX0 = 64;
  const plotX1 = 834;
  const plotW = plotX1 - plotX0;
  const plotYTop = 190;
  const plotYBot = 282;
  const plotH = plotYBot - plotYTop;

  const xForTok = (n: number) =>
    plotX0 + ((n - PC_BOUNDARY_MIN_TOKENS) / (PC_BOUNDARY_MAX_TOKENS - PC_BOUNDARY_MIN_TOKENS)) * plotW;
  const yForRecomp = (r: number) => plotYBot - (r / blockSize) * plotH;

  const sawtoothPath = useMemo(() => {
    const pts: string[] = [];
    for (let n = PC_BOUNDARY_MIN_TOKENS; n <= PC_BOUNDARY_MAX_TOKENS; n++) {
      const r = n - Math.floor((n - 1) / blockSize) * blockSize;
      const x =
        plotX0 + ((n - PC_BOUNDARY_MIN_TOKENS) / (PC_BOUNDARY_MAX_TOKENS - PC_BOUNDARY_MIN_TOKENS)) * plotW;
      const y = plotYBot - (r / blockSize) * plotH;
      pts.push(`${n === PC_BOUNDARY_MIN_TOKENS ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return pts.join(" ");
  }, [blockSize, plotH, plotW]);

  const curX = xForTok(promptTokens);
  const curY = yForRecomp(recomputeTokens);
  const calloutOnLeft = curX > 630;
  const calloutX = calloutOnLeft ? curX - 188 : curX + 12;
  const calloutY = Math.max(plotYTop + 2, Math.min(plotYBot - 32, curY - 14));

  const xTicks = [64, 128, 192, 256, 320, 384, 448, 512];

  const renderBlockBand = () => {
    if (blocks.length <= 4) {
      const count = blocks.length;
      const gap = 22;
      const boxW = Math.min(194, Math.floor((826 - (count - 1) * gap) / count));
      const totalW = count * boxW + (count - 1) * gap;
      const startX = Math.round((860 - totalW) / 2);

      return blocks.map((blk, i) => {
        const bx = startX + i * (boxW + gap);
        const isHit = blk.status === "hit";
        const isForced = blk.status === "forced-recompute";
        const fill = isHit
          ? "var(--color-token-soft)"
          : isForced
            ? "var(--color-danger-soft)"
            : "var(--color-weight-soft)";
        const stroke = isHit
          ? "var(--color-token)"
          : isForced
            ? "var(--color-danger)"
            : "var(--color-weight)";
        const textInk = isHit
          ? "var(--color-token-ink)"
          : isForced
            ? "var(--color-danger-ink)"
            : "var(--color-weight-ink)";
        return (
          <g key={blk.label}>
            {i > 0 && (
              <line
                x1={bx - gap + 2}
                y1="78"
                x2={bx - 3}
                y2="78"
                stroke={isHit ? "var(--color-token)" : "var(--color-danger)"}
                strokeWidth="1.8"
                strokeDasharray={isHit ? undefined : "4 2"}
                markerEnd={`url(#${isHit ? markerTealId : markerDangerId})`}
              />
            )}
            <rect
              x={bx}
              y="38"
              width={boxW}
              height="78"
              rx="7"
              fill={fill}
              stroke={stroke}
              strokeWidth={isForced ? "1.8" : "1.5"}
              strokeDasharray={isForced ? "5 3" : undefined}
            />
            <text
              x={bx + boxW / 2}
              y="58"
              textAnchor="middle"
              fontSize="13"
              fontWeight="700"
              fill="var(--color-ink)"
            >
              {`${blk.label} [${blk.startToken}..${blk.endToken}]`}
            </text>
            <text x={bx + boxW / 2} y="80" textAnchor="middle" fontSize="12" fontWeight="700" fill={textInk}>
              {isHit
                ? `✓ 命中复用 (${blk.filledTokens} 词)`
                : isForced
                  ? `✗ 退回重算 (${blk.filledTokens} 词)`
                  : `末块重算 (${blk.filledTokens} 词)`}
            </text>
            <text
              x={bx + boxW / 2}
              y="102"
              textAnchor="middle"
              fontSize="12"
              fontFamily="var(--font-mono)"
              fill="var(--color-ink-muted)"
            >
              {blk.hashExpr}
            </text>
          </g>
        );
      });
    }

    if (blocks.length <= 8) {
      const count = blocks.length;
      const gap = 8;
      const boxW = Math.floor((828 - (count - 1) * gap) / count);
      const startX = 16;
      return blocks.map((blk, i) => {
        const bx = startX + i * (boxW + gap);
        const isHit = blk.status === "hit";
        const isForced = blk.status === "forced-recompute";
        const fill = isHit
          ? "var(--color-token-soft)"
          : isForced
            ? "var(--color-danger-soft)"
            : "var(--color-weight-soft)";
        const stroke = isHit
          ? "var(--color-token)"
          : isForced
            ? "var(--color-danger)"
            : "var(--color-weight)";
        const ink = isHit
          ? "var(--color-token-ink)"
          : isForced
            ? "var(--color-danger-ink)"
            : "var(--color-weight-ink)";
        return (
          <g key={blk.label}>
            <rect
              x={bx}
              y="40"
              width={boxW}
              height="74"
              rx="6"
              fill={fill}
              stroke={stroke}
              strokeWidth="1.4"
              strokeDasharray={isForced ? "4 2" : undefined}
            />
            <text
              x={bx + boxW / 2}
              y="60"
              textAnchor="middle"
              fontSize="12.5"
              fontWeight="700"
              fill="var(--color-ink)"
            >
              {blk.label}
            </text>
            <text x={bx + boxW / 2} y="81" textAnchor="middle" fontSize="12" fontWeight="700" fill={ink}>
              {isHit ? "✓ 命中" : isForced ? "✗ 退回" : "尾重算"}
            </text>
            <text
              x={bx + boxW / 2}
              y="102"
              textAnchor="middle"
              fontSize="12"
              fontFamily="var(--font-mono)"
              fill="var(--color-ink-muted)"
            >
              {`${blk.filledTokens}t`}
            </text>
          </g>
        );
      });
    }

    // Fine-grained block_size = 16 summary strip (9..32 blocks)
    const hitW =
      hitBlocks > 0 ? Math.max(260, Math.min(540, Math.round((hitTokens / promptTokens) * 790))) : 0;
    const recompX = hitBlocks > 0 ? 16 + hitW + 24 : 16;
    const recompW = 844 - recompX;
    const isForced = state.forcedFullBlockRecompute;

    return (
      <g>
        {hitBlocks > 0 && (
          <>
            <rect
              x="16"
              y="42"
              width={hitW}
              height="70"
              rx="7"
              fill="var(--color-token-soft)"
              stroke="var(--color-token)"
              strokeWidth="1.5"
            />
            <text
              x={16 + hitW / 2}
              y="68"
              textAnchor="middle"
              fontSize="13"
              fontWeight="700"
              fill="var(--color-token-ink)"
            >
              {`✓ 连续命中 ${hitBlocks} 个满块（B0..B${hitBlocks - 1} · ${hitTokens} 词）`}
            </text>
            <text
              x={16 + hitW / 2}
              y="93"
              textAnchor="middle"
              fontSize="12"
              fontFamily="var(--font-mono)"
              fill="var(--color-ink-muted)"
            >
              {`H0 → … → H${hitBlocks - 1}（每块 ${blockSize} 词）`}
            </text>
            <line
              x1={16 + hitW + 2}
              y1="77"
              x2={recompX - 4}
              y2="77"
              stroke="var(--color-token)"
              strokeWidth="1.8"
              markerEnd={`url(#${markerTealId})`}
            />
          </>
        )}
        <rect
          x={recompX}
          y="42"
          width={recompW}
          height="70"
          rx="7"
          fill={isForced ? "var(--color-danger-soft)" : "var(--color-weight-soft)"}
          stroke={isForced ? "var(--color-danger)" : "var(--color-weight)"}
          strokeWidth="1.6"
          strokeDasharray={isForced ? "5 3" : undefined}
        />
        <text
          x={recompX + recompW / 2}
          y="68"
          textAnchor="middle"
          fontSize="13"
          fontWeight="700"
          fill={isForced ? "var(--color-danger-ink)" : "var(--color-weight-ink)"}
        >
          {isForced ? `✗ 末整块退回重算 (${recomputeTokens} 词)` : `末块重算 (${recomputeTokens} 词)`}
        </text>
        <text
          x={recompX + recompW / 2}
          y="93"
          textAnchor="middle"
          fontSize="12"
          fill="var(--color-ink-muted)"
        >
          {`上限 N−1 = ${maxHitLimit}`}
        </text>
      </g>
    );
  };

  return (
    <svg
      className="pc-desktop-svg"
      viewBox="0 0 860 322"
      width="860"
      height="322"
      role="img"
      aria-label={`Prefix Caching 块边界悬崖：输入 ${promptTokens} 词，block_size=${blockSize}，命中 ${hitTokens} 词，重算 ${recomputeTokens} 词`}
    >
      <defs>
        <marker
          id={markerTealId}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto"
        >
          <path d="M0,1 L9,5 L0,9 z" fill="var(--color-token)" />
        </marker>
        <marker
          id={markerDangerId}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto"
        >
          <path d="M0,1 L9,5 L0,9 z" fill="var(--color-danger)" />
        </marker>
      </defs>

      <text x="16" y="22" fontSize="13" fontWeight="700" fill="var(--color-ink)">
        {`① 链式哈希块对齐（block_size = ${blockSize} · 总长 ${promptTokens} 词 · 命中上限 N−1 = ${maxHitLimit}）`}
      </text>
      <text
        x="844"
        y="22"
        textAnchor="end"
        fontSize="12"
        fontWeight="700"
        fill={state.ascendSilentResetWarning ? "var(--color-weight-ink)" : "var(--color-token-ink)"}
      >
        {state.ascendSilentResetWarning
          ? "对照口径（昇腾标准模型会静默重置为 128）"
          : "昇腾 NPU 默认块长 (128)"}
      </text>

      {renderBlockBand()}

      <text x="430" y="135" textAnchor="middle" fontSize="12" fill="var(--color-ink-muted)">
        {`floor((${promptTokens} − 1) / ${blockSize}) = ${hitBlocks} 整块 → 命中 ${hitTokens} 词 · 剩余 ${recomputeTokens} 词须跑 Prefill`}
      </text>

      <line x1="16" y1="148" x2="844" y2="148" stroke="var(--color-line)" strokeWidth="1" />

      <text x="16" y="170" fontSize="12.5" fontWeight="700" fill="var(--color-ink)">
        {`② 锯齿重算曲线：Prefill 重算词数 vs 总长（64..512 · 点击 256/257 或任意点跳转）`}
      </text>
      <text x="844" y="170" textAnchor="end" fontSize="12" fill="var(--color-ink-muted)">
        {`每逢 ${blockSize} 整数倍撞峰，+1 词瞬间跌至 1`}
      </text>

      {/* Grid & Axes */}
      <line
        x1={plotX0}
        y1={plotYTop}
        x2={plotX0}
        y2={plotYBot}
        stroke="var(--color-line-strong)"
        strokeWidth="1.2"
      />
      <line
        x1={plotX0}
        y1={plotYBot}
        x2={plotX1}
        y2={plotYBot}
        stroke="var(--color-line-strong)"
        strokeWidth="1.2"
      />
      <line
        x1={plotX0}
        y1={(plotYTop + plotYBot) / 2}
        x2={plotX1}
        y2={(plotYTop + plotYBot) / 2}
        stroke="var(--color-line)"
        strokeWidth="1"
        strokeDasharray="3 3"
      />
      <text
        x={plotX0 - 8}
        y={plotYTop + 4}
        textAnchor="end"
        fontSize="12"
        fontFamily="var(--font-mono)"
        fill="var(--color-ink-muted)"
      >
        {blockSize}
      </text>
      <text
        x={plotX0 - 8}
        y={(plotYTop + plotYBot) / 2 + 4}
        textAnchor="end"
        fontSize="12"
        fontFamily="var(--font-mono)"
        fill="var(--color-ink-muted)"
      >
        {blockSize / 2}
      </text>
      <text
        x={plotX0 - 8}
        y={plotYBot + 4}
        textAnchor="end"
        fontSize="12"
        fontFamily="var(--font-mono)"
        fill="var(--color-ink-muted)"
      >
        0
      </text>

      {xTicks.map((tick) => {
        const tx = xForTok(tick);
        const isHighlight = tick === 256;
        return (
          <g key={tick}>
            <line
              x1={tx}
              y1={plotYTop}
              x2={tx}
              y2={plotYBot}
              stroke="var(--color-line)"
              strokeWidth="1"
              strokeDasharray="2 3"
            />
            <text
              x={tx}
              y={plotYBot + 19}
              textAnchor="middle"
              fontSize="12"
              fontFamily="var(--font-mono)"
              fontWeight={isHighlight ? "700" : "500"}
              fill={isHighlight ? "var(--color-accent)" : "var(--color-ink-muted)"}
            >
              {tick}
            </text>
          </g>
        );
      })}

      {/* Interactive click strip across plot */}
      <rect
        x={plotX0}
        y={plotYTop}
        width={plotW}
        height={plotH}
        fill="transparent"
        role="slider"
        tabIndex={0}
        aria-label="在锯齿曲线上点击或按方向键调节输入长度"
        aria-valuemin={PC_BOUNDARY_MIN_TOKENS}
        aria-valuemax={PC_BOUNDARY_MAX_TOKENS}
        aria-valuenow={promptTokens}
        style={{ cursor: "crosshair" }}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width <= 0) return;
          const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          const next = Math.round(
            PC_BOUNDARY_MIN_TOKENS + frac * (PC_BOUNDARY_MAX_TOKENS - PC_BOUNDARY_MIN_TOKENS),
          );
          onSelectTokens(next);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") {
            e.preventDefault();
            onSelectTokens(Math.min(PC_BOUNDARY_MAX_TOKENS, promptTokens + 1));
          } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            onSelectTokens(Math.max(PC_BOUNDARY_MIN_TOKENS, promptTokens - 1));
          }
        }}
      />

      {/* Sawtooth curve */}
      <path d={sawtoothPath} fill="none" stroke="var(--color-kv)" strokeWidth="1.9" pointerEvents="none" />

      {/* Current position marker */}
      <line
        x1={curX}
        y1={plotYTop}
        x2={curX}
        y2={plotYBot}
        stroke={state.forcedFullBlockRecompute ? "var(--color-danger)" : "var(--color-accent)"}
        strokeWidth="1.5"
        strokeDasharray="4 2"
        pointerEvents="none"
      />
      <circle
        cx={curX}
        cy={curY}
        r="5.5"
        fill={
          state.forcedFullBlockRecompute
            ? "var(--color-danger)"
            : state.justCrossedCliff
              ? "var(--color-token)"
              : "var(--color-accent)"
        }
        stroke="var(--color-surface-elevated)"
        strokeWidth="2"
        pointerEvents="none"
      />

      {/* Live callout badge */}
      <rect
        x={calloutX}
        y={calloutY}
        width="176"
        height="28"
        rx="6"
        fill="var(--color-surface-elevated)"
        stroke={
          state.forcedFullBlockRecompute
            ? "var(--color-danger)"
            : state.justCrossedCliff
              ? "var(--color-token)"
              : "var(--color-accent)"
        }
        strokeWidth="1.4"
        pointerEvents="none"
      />
      <text
        x={calloutX + 88}
        y={calloutY + 18}
        textAnchor="middle"
        fontSize="12"
        fontWeight="700"
        fontFamily="var(--font-mono)"
        fill="var(--color-ink)"
        pointerEvents="none"
      >
        {`${promptTokens} tok → 重算 ${recomputeTokens}`}
      </text>
    </svg>
  );
}

function shortStatusText(status: PcVisualNodeStatus): string {
  switch (status) {
    case "hit":
      return "✓ 命中";
    case "new":
      return "+ 新算";
    case "cached":
      return "已缓";
    case "evicted":
      return "✗ 已逐";
    case "unseen":
      return "待到";
  }
}

interface AgentTreeSvgProps {
  readonly sim: PcAgentTreeSimResult;
}

function AgentTreeSvg({ sim }: AgentTreeSvgProps) {
  const apc = sim.apc;
  const radix = sim.radix;

  // Compact free queue representation: always preserve head (evict first) and tail B0 (evict last)
  const compactQueue = useMemo(() => {
    const out: Array<{ id: string; label: string; kind: "empty" | "cached" | "root" | "ellipsis" }> = [];
    let emptyRun = 0;
    let emptySeq = 0;
    const flushEmpty = () => {
      if (emptyRun > 0) {
        emptySeq += 1;
        out.push({ id: `empty-${emptySeq}`, label: emptyRun > 1 ? `空×${emptyRun}` : "空块", kind: "empty" });
        emptyRun = 0;
      }
    };
    for (const item of apc.freeQueueLabels) {
      if (item.kind === "empty") {
        emptyRun += 1;
      } else {
        flushEmpty();
        out.push({ id: `blk-${item.label}`, label: item.label, kind: item.kind });
      }
    }
    flushEmpty();
    if (out.length <= 8) return out;
    return [
      ...out.slice(0, 5),
      { id: "mid-ellipsis", label: "…", kind: "ellipsis" as const },
      ...out.slice(-2),
    ];
  }, [apc.freeQueueLabels]);

  const renderApcMiniTile = (key: PcApcBlockKey, x: number, y: number, w: number, h: number) => {
    const st = apc.blockStatus[key];
    const p = getStatusPaint(st);
    return (
      <g key={key}>
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          rx="5"
          fill={p.fill}
          stroke={p.stroke}
          strokeWidth={st === "hit" || st === "evicted" ? "1.5" : "1.2"}
          strokeDasharray={p.dash}
        />
        <text
          x={x + w / 2}
          y={y + 17}
          textAnchor="middle"
          fontSize="12"
          fontWeight="700"
          fill="var(--color-ink)"
        >
          {key}
        </text>
        <text x={x + w / 2} y={y + 33} textAnchor="middle" fontSize="12" fontWeight="600" fill={p.ink}>
          {shortStatusText(st)}
        </text>
      </g>
    );
  };

  const renderApcFullTile = (
    key: PcApcBlockKey,
    subtitle: string,
    x: number,
    y: number,
    w: number,
    h: number,
  ) => {
    const st = apc.blockStatus[key];
    const p = getStatusPaint(st);
    return (
      <g key={key}>
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          rx="5"
          fill={p.fill}
          stroke={p.stroke}
          strokeWidth={st === "hit" || st === "evicted" ? "1.5" : "1.2"}
          strokeDasharray={p.dash}
        />
        <text
          x={x + w / 2}
          y={y + 17}
          textAnchor="middle"
          fontSize="12"
          fontWeight="700"
          fill="var(--color-ink)"
        >
          {`${key} · ${subtitle}`}
        </text>
        <text x={x + w / 2} y={y + 33} textAnchor="middle" fontSize="12" fontWeight="600" fill={p.ink}>
          {shortStatusText(st)}
        </text>
      </g>
    );
  };

  const renderRadixNode = (id: PcRadixNodeId, x: number, y: number, w: number, h: number) => {
    const st = radix.nodeStatus[id];
    const p = getStatusPaint(st);
    const meta = PC_RADIX_SEGMENTS[id];
    const lastT = radix.nodeLastAccess[id];
    return (
      <g key={id}>
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          rx="5"
          fill={p.fill}
          stroke={p.stroke}
          strokeWidth={st === "hit" || st === "evicted" ? "1.5" : "1.2"}
          strokeDasharray={p.dash}
        />
        <text
          x={x + w / 2}
          y={y + 17}
          textAnchor="middle"
          fontSize="12"
          fontWeight="700"
          fill="var(--color-ink)"
        >
          {`${meta.label} (${meta.tokens})`}
        </text>
        <text x={x + w / 2} y={y + 33} textAnchor="middle" fontSize="12" fontWeight="600" fill={p.ink}>
          {lastT !== null ? `${shortStatusText(st)} · T${lastT}` : shortStatusText(st)}
        </text>
      </g>
    );
  };

  const b0Paint = getStatusPaint(apc.blockStatus.B0);
  const sPaint = getStatusPaint(radix.nodeStatus.S);

  const presentRadixOrder: readonly PcRadixNodeId[] = ["S", "A1", "A2", "A3", "B1", "C1"];
  const barX0 = 442;
  const barW = 404;
  let barCursor = barX0;
  const radixBarSegs = presentRadixOrder
    .filter((id) => radix.nodeLastAccess[id] !== null)
    .map((id) => {
      const segW = Math.max(12, Math.round((PC_RADIX_SEGMENTS[id].tokens / sim.capacityTokens) * barW));
      const x = barCursor;
      barCursor += segW;
      return { id, x, w: Math.min(segW, barX0 + barW - x), paint: getStatusPaint(radix.nodeStatus[id]) };
    });

  return (
    <svg
      className="pc-desktop-svg"
      viewBox="0 0 860 338"
      width="860"
      height="338"
      role="img"
      aria-label={`Agent 多轮前缀树 Turn ${sim.activeTurn}：容量 ${sim.capacityBlocks} 块下 vLLM APC 命中 ${apc.hitTokens} 词对比 SGLang Radix 命中 ${radix.hitTokens} 词`}
    >
      {/* Header */}
      <text x="14" y="20" fontSize="13" fontWeight="700" fill="var(--color-ink)">
        {sim.turnSpec.title}
      </text>
      <text
        x="846"
        y="20"
        textAnchor="end"
        fontSize="12"
        fontWeight="700"
        fontFamily="var(--font-mono)"
        fill="var(--color-kv-ink)"
      >
        {`可借容量 ${sim.capacityBlocks} 块 (${sim.capacityTokens} tok)`}
      </text>
      <line x1="14" y1="29" x2="846" y2="29" stroke="var(--color-line)" strokeWidth="1" />
      <line x1="430" y1="33" x2="430" y2="332" stroke="var(--color-line)" strokeWidth="1" />

      {/* ===== LEFT: vLLM V1 APC ===== */}
      <text x="14" y="48" fontSize="13" fontWeight="700" fill="var(--color-kv-ink)">
        A. vLLM APC（block_size=128 · 倒序 LRU）
      </text>
      <text x="420" y="48" textAnchor="end" fontSize="12" fontWeight="700" fill="var(--color-token-ink)">
        {`本轮命中 ${apc.hitTokens} 词`}
      </text>

      {/* Root B0 */}
      <rect
        x="118"
        y="58"
        width="198"
        height="38"
        rx="6"
        fill={b0Paint.fill}
        stroke={b0Paint.stroke}
        strokeWidth="1.5"
      />
      <text x="217" y="74" textAnchor="middle" fontSize="12.5" fontWeight="700" fill="var(--color-ink)">
        B0 [0..127] · Sys 前半
      </text>
      <text x="217" y="90" textAnchor="middle" fontSize="12" fontWeight="600" fill={b0Paint.ink}>
        {`${shortStatusText(apc.blockStatus.B0)} · 跨支路唯一共享块`}
      </text>

      <path
        d="M 217 96 L 217 106 M 76 106 L 358 106 M 76 106 L 76 116 M 217 106 L 217 116 M 358 106 L 358 116"
        fill="none"
        stroke="var(--color-line-strong)"
        strokeWidth="1.4"
      />

      {/* Branch A (B1a/B2a, B3a, B4a) */}
      {renderApcMiniTile("B1a", 14, 116, 60, 40)}
      {renderApcMiniTile("B2a", 78, 116, 60, 40)}
      {renderApcFullTile("B3a", "A2", 14, 162, 124, 40)}
      {renderApcFullTile("B4a", "A3", 14, 208, 124, 40)}

      {/* Branch B (B1b/B2b) */}
      {renderApcMiniTile("B1b", 155, 116, 60, 40)}
      {renderApcMiniTile("B2b", 219, 116, 60, 40)}
      <rect
        x="155"
        y="162"
        width="124"
        height="40"
        rx="5"
        fill="var(--color-surface-sunken)"
        stroke="var(--color-line)"
        strokeWidth="1"
      />
      <text x="217" y="179" textAnchor="middle" fontSize="12" fill="var(--color-ink-muted)">
        {sim.activeTurn >= 3 ? "含 Sys 后 72 词" : "Turn 3 子分叉"}
      </text>
      <text x="217" y="195" textAnchor="middle" fontSize="12" fill="var(--color-ink-muted)">
        {sim.activeTurn >= 3 ? "尾 8 词无哈希" : "尚未到达"}
      </text>

      {/* Branch C (B1c/B2c) */}
      {renderApcMiniTile("B1c", 296, 116, 60, 40)}
      {renderApcMiniTile("B2c", 360, 116, 60, 40)}
      <rect
        x="296"
        y="162"
        width="124"
        height="40"
        rx="5"
        fill="var(--color-surface-sunken)"
        stroke="var(--color-line)"
        strokeWidth="1"
      />
      <text x="358" y="179" textAnchor="middle" fontSize="12" fill="var(--color-ink-muted)">
        {sim.activeTurn >= 4 ? "含 Sys 后 72 词" : "Turn 4 审 PR"}
      </text>
      <text x="358" y="195" textAnchor="middle" fontSize="12" fill="var(--color-ink-muted)">
        {sim.activeTurn >= 4 ? "尾 76 词无哈希" : "尚未到达"}
      </text>

      {/* Free Queue Strip */}
      <text x="14" y="272" fontSize="12" fontWeight="700" fill="var(--color-ink-muted)">
        free_block_queue（队头先逐 ← → 队尾保命）
      </text>
      {compactQueue.map((item, idx) => {
        const qCount = compactQueue.length;
        const gap = qCount >= 8 ? 3 : 4;
        const qw = Math.floor((406 - (qCount - 1) * gap) / qCount);
        const qx = 14 + idx * (qw + gap);
        const fill =
          item.kind === "empty"
            ? "var(--color-danger-soft)"
            : item.kind === "root"
              ? "var(--color-token-soft)"
              : item.kind === "ellipsis"
                ? "var(--color-surface-sunken)"
                : "var(--color-kv-soft)";
        const stroke =
          item.kind === "empty"
            ? "var(--color-danger)"
            : item.kind === "root"
              ? "var(--color-token)"
              : item.kind === "ellipsis"
                ? "var(--color-line)"
                : "var(--color-kv)";
        const ink =
          item.kind === "empty"
            ? "var(--color-danger-ink)"
            : item.kind === "root"
              ? "var(--color-token-ink)"
              : item.kind === "ellipsis"
                ? "var(--color-ink-muted)"
                : "var(--color-kv-ink)";
        return (
          <g key={item.id}>
            <rect
              x={qx}
              y="280"
              width={qw}
              height="28"
              rx="4"
              fill={fill}
              stroke={stroke}
              strokeWidth="1.2"
            />
            <text x={qx + qw / 2} y="298" textAnchor="middle" fontSize="12" fontWeight="700" fill={ink}>
              {item.label}
            </text>
          </g>
        );
      })}
      <text
        x="14"
        y="326"
        fontSize="12"
        fill={apc.evictedThisTurn.length > 0 ? "var(--color-danger-ink)" : "var(--color-ink-muted)"}
      >
        {apc.evictedThisTurn.length > 0
          ? `本轮队头逐出：${apc.evictedThisTurn.join("、")}（累计逐出 ${apc.cumulativeEvictedCount} 块）`
          : `本轮零驱逐 · 池中已缓存 ${apc.cachedBlockCount}/${sim.capacityBlocks} 块`}
      </text>

      {/* ===== RIGHT: SGLang RadixAttention ===== */}
      <text x="442" y="48" fontSize="13" fontWeight="700" fill="var(--color-comm-ink)">
        B. SGLang Radix（200 词劈分 · 叶优先 LRU）
      </text>
      <text x="846" y="48" textAnchor="end" fontSize="12" fontWeight="700" fill="var(--color-token-ink)">
        {`本轮命中 ${radix.hitTokens} 词`}
      </text>

      {!sim.isRadixRootSplit ? (
        <>
          <rect
            x="526"
            y="58"
            width="236"
            height="42"
            rx="6"
            fill={sPaint.fill}
            stroke={sPaint.stroke}
            strokeWidth="1.5"
          />
          <text x="644" y="75" textAnchor="middle" fontSize="12.5" fontWeight="700" fill="var(--color-ink)">
            S + A1 压缩边 [0..383] (384 词)
          </text>
          <text x="644" y="92" textAnchor="middle" fontSize="12" fontWeight="600" fill={sPaint.ink}>
            {`${shortStatusText(radix.nodeStatus.S)} · T${radix.nodeLastAccess.S ?? 1} · 单边未劈分`}
          </text>
          <line x1="644" y1="100" x2="644" y2="122" stroke="var(--color-line-strong)" strokeWidth="1.4" />
          {renderRadixNode("A2", 554, 122, 180, 42)}
          <rect
            x="484"
            y="184"
            width="320"
            height="42"
            rx="6"
            fill="var(--color-surface-sunken)"
            stroke="var(--color-line)"
            strokeWidth="1"
            strokeDasharray="4 3"
          />
          <text x="644" y="209" textAnchor="middle" fontSize="12" fill="var(--color-ink-muted)">
            Turn 3 子 Agent 到达时，将在 200 词处原地劈开此边
          </text>
        </>
      ) : (
        <>
          <rect
            x="526"
            y="58"
            width="236"
            height="38"
            rx="6"
            fill={sPaint.fill}
            stroke={sPaint.stroke}
            strokeWidth="1.5"
          />
          <text x="644" y="74" textAnchor="middle" fontSize="12.5" fontWeight="700" fill="var(--color-ink)">
            Sys+Tools [0..199] · 200 词
          </text>
          <text x="644" y="90" textAnchor="middle" fontSize="12" fontWeight="600" fill={sPaint.ink}>
            {`${shortStatusText(radix.nodeStatus.S)} · T${radix.nodeLastAccess.S ?? sim.activeTurn} · 精准劈分零重复`}
          </text>

          <path
            d="M 644 96 L 644 106 M 504 106 L 784 106 M 504 106 L 504 116 M 644 106 L 644 116 M 784 106 L 784 116"
            fill="none"
            stroke="var(--color-comm)"
            strokeWidth="1.4"
          />

          {renderRadixNode("A1", 442, 116, 124, 40)}
          <line x1="504" y1="156" x2="504" y2="162" stroke="var(--color-comm)" strokeWidth="1.4" />
          {renderRadixNode("A2", 442, 162, 124, 40)}
          <line x1="504" y1="202" x2="504" y2="208" stroke="var(--color-comm)" strokeWidth="1.4" />
          {renderRadixNode("A3", 442, 208, 124, 40)}

          {renderRadixNode("B1", 582, 116, 124, 42)}
          {renderRadixNode("C1", 722, 116, 124, 42)}
        </>
      )}

      {/* Radix Capacity Bar */}
      <text x="442" y="272" fontSize="12" fontWeight="700" fill="var(--color-ink-muted)">
        {`Radix 显存：${radix.usedTokens}/${sim.capacityTokens} tok · 下个可逐叶：${radix.nextEvictLeaf ? PC_RADIX_SEGMENTS[radix.nextEvictLeaf].label : "无"}`}
      </text>
      <rect
        x={barX0}
        y="280"
        width={barW}
        height="28"
        rx="4"
        fill="var(--color-surface-sunken)"
        stroke="var(--color-line)"
        strokeWidth="1.1"
      />
      {radixBarSegs.map((seg) => (
        <g key={seg.id}>
          <rect
            x={seg.x}
            y="280"
            width={seg.w}
            height="28"
            rx="3"
            fill={seg.paint.fill}
            stroke={seg.paint.stroke}
            strokeWidth="1.2"
          />
          {seg.w >= 34 && (
            <text
              x={seg.x + seg.w / 2}
              y="298"
              textAnchor="middle"
              fontSize="12"
              fontWeight="700"
              fill={seg.paint.ink}
            >
              {seg.id}
            </text>
          )}
        </g>
      ))}
      <text
        x="442"
        y="326"
        fontSize="12"
        fill={radix.evictedThisTurn.length > 0 ? "var(--color-weight-ink)" : "var(--color-token-ink)"}
      >
        {radix.evictedThisTurn.length > 0
          ? `本轮叶优先逐出：${radix.evictedThisTurn.map((id) => PC_RADIX_SEGMENTS[id as PcRadixNodeId].label).join("、")}（根 S 受保护）`
          : `本轮零驱逐 · 较 APC 多复用 +${sim.hitTokenDeltaRadixMinusApc} 词`}
      </text>
    </svg>
  );
}

export interface PrefixCachingTreeInteractiveProps extends InteractiveDiagramProps {
  readonly initialMode?: PcSandboxMode | undefined;
  readonly initialTab?: PcExperimentTab | undefined;
  readonly initialPromptTokens?: number | undefined;
  readonly initialBlockSize?: PcBlockSizeOption | undefined;
  readonly initialTurn?: PcAgentTurnNumber | undefined;
  readonly initialCapacityBlocks?: PcCapacityBlocks | undefined;
}

export function PrefixCachingTreeInteractive({
  id,
  safeSvg,
  caption,
  scrollRef,
  scrollable,
  onScroll,
  initialMode = "sandbox",
  initialTab = "boundary",
  initialPromptTokens = 256,
  initialBlockSize = 128,
  initialTurn = 4,
  initialCapacityBlocks = 8,
}: PrefixCachingTreeInteractiveProps) {
  const [mode, setMode] = useState<PcSandboxMode>(initialMode);
  const [tab, setTab] = useState<PcExperimentTab>(initialTab);
  const [promptTokens, setPromptTokens] = useState<number>(initialPromptTokens);
  const [blockSize, setBlockSize] = useState<PcBlockSizeOption>(initialBlockSize);
  const [turn, setTurn] = useState<PcAgentTurnNumber>(initialTurn);
  const [capacityBlocks, setCapacityBlocks] = useState<PcCapacityBlocks>(initialCapacityBlocks);
  const [playing, setPlaying] = useState(false);

  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const promptSliderId = useId();
  const capSliderId = useId();
  const mTeal = `${id}-${uid}-pc-teal`;
  const mDanger = `${id}-${uid}-pc-danger`;

  const boundaryState = useMemo(
    () => computeBoundaryCliffState(promptTokens, blockSize),
    [promptTokens, blockSize],
  );
  const treeSim = useMemo(() => simulateAgentPrefixTree(turn, capacityBlocks), [turn, capacityBlocks]);

  useEffect(() => {
    if (!playing || mode !== "sandbox" || tab !== "tree") return;
    const timer = setInterval(() => {
      setTurn((prev) => {
        if (prev >= 5) {
          setPlaying(false);
          return 5;
        }
        return (prev + 1) as PcAgentTurnNumber;
      });
    }, 1750);
    return () => clearInterval(timer);
  }, [playing, mode, tab]);

  const switchTab = (next: PcExperimentTab) => {
    setPlaying(false);
    setMode("sandbox");
    setTab(next);
  };

  const toggleAutoplay = () => {
    setMode("sandbox");
    setTab("tree");
    if (playing) {
      setPlaying(false);
      return;
    }
    if (turn >= 5) setTurn(1);
    setPlaying(true);
  };

  const capIdx = PC_CAPACITY_BLOCK_OPTIONS.indexOf(capacityBlocks);

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (shouldPassKeyToRangeInput(event.target, event.key)) return;
    if (event.key === "0" || event.key === "Escape") {
      event.preventDefault();
      setPlaying(false);
      setMode("svg");
      return;
    }
    if (tab === "tree") {
      if (event.key === "ArrowRight") {
        event.preventDefault();
        setPlaying(false);
        setTurn((t) => Math.min(5, t + 1) as PcAgentTurnNumber);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        setPlaying(false);
        setTurn((t) => Math.max(1, t - 1) as PcAgentTurnNumber);
      } else if (["1", "2", "3", "4", "5"].includes(event.key)) {
        event.preventDefault();
        setPlaying(false);
        setTurn(Number(event.key) as PcAgentTurnNumber);
      }
    }
  };

  const activeBadge = tab === "boundary" ? boundaryState.takeawayBadge : treeSim.takeawayBadge;
  const activeTone = tab === "boundary" ? boundaryState.takeawayTone : treeSim.takeawayTone;
  const activeTakeaway = tab === "boundary" ? boundaryState.takeaway : treeSim.takeaway;
  const activeKpi = tab === "boundary" ? boundaryState.kpi : treeSim.kpi;

  return (
    <WikiEduSandboxShell
      id={id}
      caption={caption}
      safeSvg={safeSvg}
      mode={mode}
      useTokenVariables
      onToggleMode={(next) => {
        setPlaying(false);
        setMode(next);
      }}
      scrollRef={scrollRef}
      scrollable={scrollable}
      onScroll={onScroll}
      kickerTag="交互沙盘 · 块边界悬崖 × Agent 前缀树"
      kickerTitle="Prefix Caching：256→257 边界骤降与 Agent 多轮树状驱逐"
      question="为什么 256 词全重复反而比 257 词多算 127 词？多轮 Agent 分叉时 vLLM 固定块池与 SGLang 基数树谁被先淘汰？"
      toolbarLabel="Prefix Caching 边界悬崖与 Agent 多轮前缀树交互控制"
      onToolbarKeyDown={handleKeyDown}
      extraRootAttrs={{
        "data-tab": tab,
        "data-prompt-tokens": boundaryState.promptTokens,
        "data-block-size": boundaryState.blockSize,
        "data-turn": treeSim.activeTurn,
        "data-capacity-blocks": treeSim.capacityBlocks,
      }}
      toolbar={
        <>
          <fieldset className="wiki-edu-btn-row" aria-label="实验模式切换">
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="pc-tab-boundary"
              aria-pressed={tab === "boundary"}
              style={eduBtnStyle(tab === "boundary", "dark")}
              onClick={() => switchTab("boundary")}
            >
              ① 256→257 块边界悬崖
            </button>
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="pc-tab-tree"
              aria-pressed={tab === "tree"}
              style={eduBtnStyle(tab === "tree", "dark")}
              onClick={() => switchTab("tree")}
            >
              ② Agent 多轮前缀树 (APC vs Radix)
            </button>
          </fieldset>

          {tab === "boundary" ? (
            <fieldset className="wiki-edu-btn-row" aria-label="边界长度与块长调节">
              <button
                type="button"
                className="wiki-edu-btn"
                data-testid="pc-preset-256"
                aria-pressed={promptTokens === 256}
                style={eduBtnStyle(promptTokens === 256, "accent")}
                onClick={() => {
                  setMode("sandbox");
                  setPromptTokens(256);
                }}
              >
                256 词 (撞崖)
              </button>
              <button
                type="button"
                className="wiki-edu-btn"
                data-testid="pc-preset-257"
                aria-pressed={promptTokens === 257}
                style={eduBtnStyle(promptTokens === 257, "teal")}
                onClick={() => {
                  setMode("sandbox");
                  setPromptTokens(257);
                }}
              >
                257 词 (+1 骤降)
              </button>
              {PC_BLOCK_SIZE_OPTIONS.map((bs) => (
                <button
                  key={bs}
                  type="button"
                  className="wiki-edu-btn"
                  data-testid={`pc-bs-${bs}`}
                  aria-pressed={blockSize === bs}
                  style={eduBtnStyle(blockSize === bs, "teal")}
                  onClick={() => {
                    setMode("sandbox");
                    setBlockSize(bs);
                  }}
                >
                  {`块=${bs}`}
                </button>
              ))}
              <label htmlFor={promptSliderId} className="wiki-edu-slider-chip">
                <span className="mono">{`${boundaryState.promptTokens} tok`}</span>
                <input
                  id={promptSliderId}
                  type="range"
                  min={PC_BOUNDARY_MIN_TOKENS}
                  max={PC_BOUNDARY_MAX_TOKENS}
                  step={1}
                  value={boundaryState.promptTokens}
                  data-testid="pc-prompt-slider"
                  aria-label="完全重复提示词总长度"
                  aria-valuetext={`${boundaryState.promptTokens} token`}
                  onPointerDown={() => setMode("sandbox")}
                  onChange={(e) => {
                    setMode("sandbox");
                    setPromptTokens(Number(e.target.value));
                  }}
                />
              </label>
            </fieldset>
          ) : (
            <fieldset className="wiki-edu-btn-row" aria-label="多轮步进与 KV 池容量控制">
              <button
                type="button"
                className="wiki-edu-btn"
                data-testid="pc-tree-autoplay"
                aria-pressed={playing}
                style={eduBtnStyle(playing, "accent")}
                onClick={toggleAutoplay}
              >
                {playing ? "暂停" : "▶ 自动演示"}
              </button>
              {PC_AGENT_TURNS.map((spec) => (
                <button
                  key={spec.turn}
                  type="button"
                  className="wiki-edu-btn"
                  data-testid={`pc-turn-${spec.turn}`}
                  aria-pressed={turn === spec.turn}
                  style={eduBtnStyle(turn === spec.turn, "teal")}
                  onClick={() => {
                    setPlaying(false);
                    setMode("sandbox");
                    setTurn(spec.turn);
                  }}
                >
                  {spec.shortLabel}
                </button>
              ))}
              <label htmlFor={capSliderId} className="wiki-edu-slider-chip">
                <span className="mono">{`可借容量 ${capacityBlocks} 块`}</span>
                <input
                  id={capSliderId}
                  type="range"
                  min={0}
                  max={PC_CAPACITY_BLOCK_OPTIONS.length - 1}
                  step={1}
                  value={capIdx >= 0 ? capIdx : 2}
                  data-testid="pc-capacity-slider"
                  aria-label="KV 块池容量"
                  aria-valuetext={`${capacityBlocks} 块 (${capacityBlocks * 128} token)`}
                  onPointerDown={() => setMode("sandbox")}
                  onChange={(e) => {
                    setMode("sandbox");
                    const nextCap = PC_CAPACITY_BLOCK_OPTIONS[Number(e.target.value)] ?? 8;
                    setCapacityBlocks(nextCap);
                  }}
                />
              </label>
            </fieldset>
          )}
        </>
      }
      takeawayBadge={activeBadge}
      takeawayTone={activeTone}
      takeaway={activeTakeaway}
      kpi={activeKpi}
      detailsSummary="查看 vllm@62d4bc3c / vllm-ascend@4fdaeb39 源码依据、TTFT 节省口径与 Radix 分页边界"
      detailsContent={
        <>
          <strong>源码与机制口径核验</strong>：① <code>KVCacheManager.get_computed_blocks</code>（
          <code>vllm@62d4bc3c:vllm/v1/core/kv_cache_manager.py#L288-L350</code>）调用{" "}
          <code>request.get_max_cache_hit_length()</code>（<code>request.py#L352-L356</code>）将命中上限硬截在{" "}
          <code>num_tokens - 1</code>，再由 <code>FullAttentionManager.find_longest_cache_hit</code>{" "}
          向下对齐到整块 <code>block_size</code>；② 昇腾 <code>refresh_block_size</code>（
          <code>vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1557-L1629</code>）在非混合标准模型开启 APC
          或分块预填充时强制将块长设为 <code>128</code>（本沙盘提供 <code>16 / 64</code> 用于对照块长影响）；③{" "}
          <code>SingleTypeKVCacheManager.free</code>（<code>single_type_kv_cache_manager.py#L596-L604</code>
          ）倒序归还至 <code>BlockPool.free_blocks</code>（<code>block_pool.py#L798-L838</code>
          ），无哈希尾块头插 LIFO 优先回收、满块尾插 FIFO 做 LRU，
          <code>get_new_blocks</code> 弹出时调用 <code>_maybe_evict_cached_block</code> 懒抹哈希；④ SGLang
          RadixAttention（<code>arXiv:2312.07104</code>）以 <code>page_size=1</code> 展示理想逐词劈分与叶优先
          LRU，分页部署（<code>page_size &gt; 1</code>）同样须向下对齐页边界，而 vLLM APC 换取了无树劈分维护的{" "}
          <code>O(1)</code> 哈希查找与昇腾 128 向量化算子对齐。Prefill 节省比例指词嵌入与线性/FFN
          前向重算词数降幅（新后缀过注意力层时仍须从 HBM 读取全部历史 KV，实测 TTFT 收益随模型与负载波动）。
        </>
      }
    >
      <style>{`
        .pc-desktop-svg { display: block; width: 100%; max-width: 900px; height: auto; }
        .pc-mobile-stack { display: none; }
        @container reader-main (max-width: 820px) {
          .pc-desktop-svg { display: none; }
          .pc-mobile-stack { display: flex; flex-direction: column; gap: 10px; }
        }
      `}</style>

      <div style={{ display: "flex", flexDirection: "column", gap: "12px", minWidth: 0 }}>
        {tab === "boundary" ? (
          <>
            <BoundaryCliffSvg
              state={boundaryState}
              markerTealId={mTeal}
              markerDangerId={mDanger}
              onSelectTokens={(tok) => {
                setMode("sandbox");
                setPromptTokens(tok);
              }}
            />

            <div className="pc-mobile-stack">
              <div className="wiki-edu-note-card">
                <strong>{`输入 ${boundaryState.promptTokens} tok（block_size=${boundaryState.blockSize}）`}</strong>
                ：
                {`命中上限 ${boundaryState.maxHitLimit} → 复用 ${boundaryState.hitBlocks} 整块 (${boundaryState.hitTokens} tok)，重算 ${boundaryState.recomputeTokens} tok。`}
              </div>
            </div>

            <div className="wiki-edu-dual-grid">
              <div className="wiki-edu-panel">
                <div className="wiki-edu-panel-head">
                  <span className="wiki-edu-panel-title">Prefill 重算与线性算力节省</span>
                  <span
                    className={`w-tag ${boundaryState.forcedFullBlockRecompute ? "is-bad" : "is-tok"}`}
                    data-testid="pc-boundary-recompute-tag"
                  >
                    {`重算 ${boundaryState.recomputeTokens} tok`}
                  </span>
                </div>
                <div className="wiki-edu-lane-label">
                  <span>{`跳过词嵌入 / QKV / FFN 重算：${boundaryState.hitTokens} / ${boundaryState.promptTokens}`}</span>
                  <strong className="mono">{`${boundaryState.prefillLinearSkipPct}%`}</strong>
                </div>
                <div className="wiki-edu-track">
                  <div
                    style={{
                      width: `${boundaryState.hitRatePct}%`,
                      background: "var(--color-token)",
                      transition: "width 0.2s ease",
                    }}
                  />
                  <div
                    style={{
                      width: `${Math.max(0, 100 - boundaryState.hitRatePct)}%`,
                      background: boundaryState.forcedFullBlockRecompute
                        ? "var(--color-danger)"
                        : "var(--color-weight)",
                      transition: "width 0.2s ease",
                    }}
                  />
                </div>
              </div>

              <div className="wiki-edu-panel">
                <div className="wiki-edu-panel-head">
                  <span className="wiki-edu-panel-title">Qwen3-8B HBM 零拷贝复用（144 KiB/tok）</span>
                  <span className="w-tag is-mono is-border">{`单块 ${boundaryState.blockKvMiB} MiB`}</span>
                </div>
                <div className="wiki-edu-lane-label">
                  <span>{`零拷贝共享 KV：${boundaryState.reusedKvMiB.toFixed(2)} MiB`}</span>
                  <strong className="mono">{`新算写回 ${boundaryState.recomputeKvMiB.toFixed(2)} MiB`}</strong>
                </div>
                <div className="w-note" style={{ fontSize: "12px" }}>
                  {boundaryState.ascendSilentResetWarning
                    ? "注：昇腾标准模型开启 APC/分块预填充时，手传 16/64 会被 refresh_block_size 静默重置为 128。"
                    : "当前即昇腾默认 128 块长；新后缀过注意力层仍须读取全部已命中历史 KV。"}
                </div>
              </div>
            </div>
          </>
        ) : (
          <>
            <AgentTreeSvg sim={treeSim} />

            <div className="pc-mobile-stack">
              <div className="wiki-edu-note-card">
                <strong>vLLM APC (block_size=128)</strong>：
                {`本轮命中 ${treeSim.apc.hitTokens} tok（${treeSim.apc.hitRatePct}%），累计 ${treeSim.apc.cumulativeHitRatePct}%，本轮逐出 ${treeSim.apc.evictedThisTurn.length ? treeSim.apc.evictedThisTurn.join("、") : "无"}。`}
              </div>
              <div className="wiki-edu-note-card">
                <strong>SGLang Radix (page_size=1)</strong>：
                {`本轮命中 ${treeSim.radix.hitTokens} tok（${treeSim.radix.hitRatePct}%），累计 ${treeSim.radix.cumulativeHitRatePct}%，本轮逐出 ${treeSim.radix.evictedThisTurn.length ? treeSim.radix.evictedThisTurn.join("、") : "无"}。`}
              </div>
            </div>

            <div className="wiki-edu-dual-grid">
              <div className="wiki-edu-panel">
                <div className="wiki-edu-panel-head">
                  <span className="wiki-edu-panel-title">vLLM V1 APC（固定 128 块哈希池）</span>
                  <span className="w-tag is-mono is-border" data-testid="pc-apc-hitrate">
                    {`累计 ${treeSim.apc.cumulativeHitRatePct}%`}
                  </span>
                </div>
                <div className="wiki-edu-lane-label">
                  <span>{`本轮命中 ${treeSim.apc.hitTokens} / ${treeSim.turnSpec.totalTokens} tok`}</span>
                  <strong className="mono">{`累计逐出 ${treeSim.apc.cumulativeEvictedCount} 块`}</strong>
                </div>
                <div className="wiki-edu-track">
                  <div
                    style={{
                      width: `${treeSim.apc.cumulativeHitRatePct}%`,
                      background: "var(--color-kv)",
                      transition: "width 0.2s ease",
                    }}
                  />
                </div>
              </div>

              <div className="wiki-edu-panel">
                <div className="wiki-edu-panel-head">
                  <span className="wiki-edu-panel-title">SGLang RadixAttention（变长树叶 LRU）</span>
                  <span className="w-tag is-tok" data-testid="pc-radix-hitrate">
                    {`累计 ${treeSim.radix.cumulativeHitRatePct}% (+${treeSim.cumulativeDeltaRadixMinusApc} 词)`}
                  </span>
                </div>
                <div className="wiki-edu-lane-label">
                  <span>{`本轮命中 ${treeSim.radix.hitTokens} / ${treeSim.turnSpec.totalTokens} tok`}</span>
                  <strong className="mono">{`累计逐出 ${treeSim.radix.cumulativeEvictedCount} 叶`}</strong>
                </div>
                <div className="wiki-edu-track">
                  <div
                    style={{
                      width: `${treeSim.radix.cumulativeHitRatePct}%`,
                      background: "var(--color-token)",
                      transition: "width 0.2s ease",
                    }}
                  />
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </WikiEduSandboxShell>
  );
}
