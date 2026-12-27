import { type V4Layout, v4Blocks } from "./deepseekV4Cache";
import type { DeployPlanReport } from "./deployCalculator";

/** Serializable per-stage rule. A pooled recurrent state has a per-request cost,
 * while compressed histories and sliding windows grow at different rates. */
export interface BlockLayout {
  blockSize: number;
  groups?: number;
  extraBlocks?: number;
  cedSwa?: {
    swaBlockSize: number;
    maxSwaTokens: number;
    swaGroups: number;
  };
  v4?: V4Layout;
}

export function blocksAtLength(layout: BlockLayout, length: number) {
  if (layout.v4) {
    const v4 =
      layout.blockSize !== layout.v4.block
        ? {
            ...layout.v4,
            block: layout.blockSize,
            c128StateBlock: (layout.v4.c128StateBlock * layout.blockSize) / layout.v4.block,
          }
        : layout.v4;
    return v4Blocks(v4, length).total;
  }
  const swaBlocks = layout.cedSwa
    ? layout.cedSwa.swaGroups *
      (Math.ceil(Math.min(length, layout.cedSwa.maxSwaTokens) / layout.cedSwa.swaBlockSize) + 1)
    : 0;
  return Math.ceil(length / layout.blockSize) * (layout.groups ?? 1) + (layout.extraBlocks ?? 0) + swaBlocks;
}

/** Number of same-length requests that can reside simultaneously. Page pools
 * are private to each DP lane and follow vLLM's unified global min_num_blocks
 * across pipeline stages. Does not assume prefix sharing, scheduling overlap
 * or sufficient throughput. */
export function residentCapacity(plan: DeployPlanReport, length: number) {
  const { maxModelLen, maxNumSeqs, dpSize } = plan.inputSummary;
  if (!Number.isSafeInteger(length) || length < 1 || length > maxModelLen)
    throw Error("请求长度超出当前方案的上下文范围");
  const stages = plan.fourQuestions.q2Capacity.ppStageSlices;
  if (!stages?.length) throw Error("缺少各流水段的 KV 块布局");

  // Upstream kv_cache_planning.py unifies all PP stages onto a single global min_num_blocks pool.
  const pagedStages = stages.filter((stage) => stage.kvBytesPerBlock > 0);
  const unifiedPages = (poolKey: "kvPoolLowBytes" | "kvPoolPointBytes" | "kvPoolHighBytes") =>
    pagedStages.length > 0
      ? Math.min(
          ...pagedStages.map((s) =>
            s[poolKey] < s.fixedLinearStateBytes
              ? 0
              : Math.max(0, Math.floor((s[poolKey] - s.fixedLinearStateBytes) / s.kvBytesPerBlock) - 1),
          ),
        )
      : 0;
  const minPagesLow = unifiedPages("kvPoolLowBytes");
  const minPagesPoint = unifiedPages("kvPoolPointBytes");
  const minPagesHigh = unifiedPages("kvPoolHighBytes");

  const rows = stages.map((stage) => {
    const { kvBytesPerBlock, fixedLinearStateBytes, perSeqFixedLinearStateBytes } = stage;
    const blocks = kvBytesPerBlock > 0 ? blocksAtLength(stage.layout, length) : 0;
    function fitSequences(poolBytes: number, sharedPages: number) {
      if (poolBytes < fixedLinearStateBytes) return 0;
      const linear =
        perSeqFixedLinearStateBytes > 0 ? Math.floor(poolBytes / perSeqFixedLinearStateBytes) : maxNumSeqs;
      return Math.max(
        0,
        Math.min(maxNumSeqs, linear, blocks > 0 ? Math.floor(sharedPages / blocks) : maxNumSeqs),
      );
    }
    return {
      stage: stage.stageIndex,
      blocks,
      low: fitSequences(stage.kvPoolLowBytes, minPagesLow),
      point: fitSequences(stage.kvPoolPointBytes, minPagesPoint),
      high: fitSequences(stage.kvPoolHighBytes, minPagesHigh),
    };
  });
  const min = (key: "low" | "point" | "high") => Math.min(...rows.map((r) => r[key])) * dpSize;
  return { length, low: min("low"), point: min("point"), high: min("high"), perLane: rows };
}
