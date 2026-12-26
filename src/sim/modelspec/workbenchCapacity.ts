import type { DeployPlanReport } from "./deployCalculator";
import { blocksAtLength } from "./kvAdmission";
import { rankMemoryBudget } from "./rankMemory";

export const GIB = 2 ** 30;

export function capacityLedger(input: {
  hbm: number;
  budget: number;
  weight: number;
  runtime: number;
  kv: number;
  minimumKv: number;
  availableBlocks: number;
  requiredBlocks: number;
  bytesPerBlock: number;
}) {
  const { hbm, budget, weight, runtime, minimumKv, requiredBlocks, availableBlocks } = input;
  const demand = weight + runtime + minimumKv;
  const missingBlocks = Math.max(0, requiredBlocks - availableBlocks);
  return Object.freeze({
    ...input,
    reserve: hbm - budget,
    demand,
    budgetGap: Math.max(0, demand - budget),
    physicalOverflow: Math.max(0, demand - hbm),
    missingBlocks,
    missingBlockBytes: missingBlocks * input.bytesPerBlock,
  });
}
export type DieCapacity = ReturnType<typeof capacityLedger>;

/** Bytes per logical device. Graph capture draws from the out-of-budget reserve. */
export function capacityForStage(plan: DeployPlanReport, pp: number): DieCapacity {
  const q = plan.fourQuestions.q2Capacity;
  const stage = q.ppStageSlices?.find((s) => s.stageIndex === pp);
  const { weight, runtime, kv } = rankMemoryBudget(plan, stage);
  const bytesPerBlock = stage?.kvBytesPerBlock ?? q.kvBytesPerBlock;
  const fixed = stage?.fixedLinearStateBytes ?? q.totalFixedLinearStateBytes ?? 0;
  const requiredBlocks =
    stage?.blocksPerMaxSeq ??
    (stage && bytesPerBlock > 0
      ? blocksAtLength(stage.layout, plan.inputSummary.maxModelLen)
      : q.blocksPerMaxSeq);
  // A paged KV pool owns one null block even when reserving a single request.
  const nullBlocks = requiredBlocks > 0 ? 1 : 0;
  const availableBlocks =
    bytesPerBlock > 0 ? Math.max(0, Math.floor((kv - fixed) / bytesPerBlock) - nullBlocks) : 0;
  const minimumKv =
    Math.max(fixed, stage?.perSeqFixedLinearStateBytes ?? 0) + (requiredBlocks + nullBlocks) * bytesPerBlock;
  return capacityLedger({
    hbm: plan.totalHbmBytes,
    budget: plan.requestedBytes,
    weight,
    runtime,
    kv,
    minimumKv,
    availableBlocks,
    requiredBlocks,
    bytesPerBlock,
  });
}

/** The three solid volumes are clipped by the physical case, never rescaled to fill it. */
export function capacityVolumes(c: DieCapacity) {
  let bottom = 0;
  return (["weight", "runtime", "kv"] as const).map((kind) => {
    const top = Math.min(1, bottom + c[kind] / c.hbm);
    const part = { kind, bottom, height: top - bottom };
    bottom = top;
    return part;
  });
}
