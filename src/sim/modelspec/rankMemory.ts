import type { DeployPlanReport, PpStageCapacitySlice } from "./deployCalculator";

/**
 * The KV pool is clamped to zero on failure. Subtracting the clamped pool
 * from the budget loses the activation/non-Torch cost on precisely those
 * plans where the deficit matters. Capture and its safety margin belong to
 * the separate 1-u reserve. 310P also carves out a per-stage workspace.
 */
export function rankMemoryBudget(report: DeployPlanReport, stage?: PpStageCapacitySlice, extraHcclBytes = 0) {
  const weight = stage?.wPointBytes ?? report.stages[2].pointEstimateBytes;
  const kv = Math.max(
    0,
    (stage?.kvPoolPointBytes ?? report.fourQuestions.q2Capacity.kvPoolPointBytes) - extraHcclBytes,
  );
  const base =
    (stage?.actPointBytes ?? report.stages[3].pointEstimateBytes) +
    report.stages[4].pointEstimateBytes +
    extraHcclBytes;
  const workspace = report.card.halvesKvForWorkspace
    ? Math.max(0, report.requestedBytes - weight - base - kv)
    : 0;
  const runtime = base + workspace;
  const postKv = report.stages[6].pointEstimateBytes;
  const over = Math.max(0, weight + runtime - report.requestedBytes);
  return { weight, runtime, kv, postKv, over };
}
