import { type V4Layout, v4Blocks } from "./deepseekV4Cache";
import type { DeployPlanReport } from "./deployCalculator";

/** Serializable per-stage rule. A pooled recurrent state has a per-request cost,
 * while compressed histories and sliding windows grow at different rates. */
export interface BlockLayout {
  blockSize: number;
  groups?: number;
  extraBlocks?: number;
  v4?: V4Layout;
}

export function blocksAtLength(layout: BlockLayout, length: number) {
  if (layout.v4) return v4Blocks(layout.v4, length).total;
  return Math.ceil(length / layout.blockSize) * (layout.groups ?? 1) + (layout.extraBlocks ?? 0);
}

/** Number of same-length requests that can reside simultaneously. Page pools
 * are private to each DP lane and limited by the tightest pipeline stage.
 * Does not assume prefix sharing, scheduling overlap or sufficient throughput. */
export function residentCapacity(plan: DeployPlanReport, length: number) {
  const { maxModelLen, maxNumSeqs, dpSize } = plan.inputSummary;
  if (!Number.isSafeInteger(length) || length < 1 || length > maxModelLen)
    throw Error("请求长度超出当前方案的上下文范围");
  const stages = plan.fourQuestions.q2Capacity.ppStageSlices;
  if (!stages?.length) throw Error("缺少各流水段的 KV 块布局");
  const rows = stages.map((stage) => {
    const { kvBytesPerBlock, fixedLinearStateBytes, perSeqFixedLinearStateBytes } = stage;
    const blocks = kvBytesPerBlock > 0 ? blocksAtLength(stage.layout, length) : 0;
    function fitSequences(poolBytes: number) {
      if (poolBytes < fixedLinearStateBytes) return 0;
      const pages =
        blocks > 0 ? Math.max(0, Math.floor((poolBytes - fixedLinearStateBytes) / kvBytesPerBlock) - 1) : 0;
      const linear =
        perSeqFixedLinearStateBytes > 0 ? Math.floor(poolBytes / perSeqFixedLinearStateBytes) : maxNumSeqs;
      return Math.max(0, Math.min(maxNumSeqs, linear, blocks > 0 ? Math.floor(pages / blocks) : maxNumSeqs));
    }
    return {
      stage: stage.stageIndex,
      blocks,
      low: fitSequences(stage.kvPoolLowBytes),
      point: fitSequences(stage.kvPoolPointBytes),
      high: fitSequences(stage.kvPoolHighBytes),
    };
  });
  const min = (key: "low" | "point" | "high") => Math.min(...rows.map((r) => r[key])) * dpSize;
  return { length, low: min("low"), point: min("point"), high: min("high"), perLane: rows };
}
