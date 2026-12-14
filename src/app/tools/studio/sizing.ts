import { kernelRevision } from "../../../sim/pareto/a3/kernels";
import { models, SOURCE } from "../../../sim/pareto/a3/planning";
import { type SizingOptions, sizeMixed, sizePoolsByReplay } from "../../../sim/pareto/a3/serviceSizing";
import type { Configuration } from "./archive";
import { historyConflict, replayReadiness, replicaHistory, requirements, validWorkload } from "./performance";
import { baseline, solve } from "./plan";

export interface SizingInput extends SizingOptions {
  configuration: Configuration;
  requests?: number;
}
/** Fixed, unlimited-rate client harness, with whole waves only. Placement
 * and latency goals are reapplied for every layout. Do not use a forecast
 * as a measured rate or silently replace the user's deployment. */
export function runSizing(input: SizingInput) {
  const {
    configuration: { m, s, w },
    requests = w.concurrency * 4,
    ...options
  } = input;
  if (!validWorkload(w)) throw Error("服务负载超出范围");
  if (!Number.isSafeInteger(requests) || requests < 1 || requests > 262144 || requests % w.concurrency !== 0)
    throw Error("规模推算需要完整的请求轮次，请求数须为总并发的正整数倍且不超过 262144");
  const out = solve(m, s, w.isolated);
  const error = replayReadiness(m, w, out).error;
  if (error) throw Error(error);
  const g = { ...w, waves: requests / w.concurrency };
  const result = out.pd
    ? sizePoolsByReplay(out.pd, g, options)
    : sizeMixed(out.plans[0]!, s.instanceCount, g, options);
  if (result.base.cards !== out.cards || result.base.nodes !== out.nodes)
    throw Error("当前部署与模拟排卡不一致");
  const id = baseline(m);
  const summary = result.mode === "mixed" ? requirements(m, s, w, out) : null;
  function historicalContrast() {
    if (!id || result.mode !== "mixed") return null;
    // Only the published single-replica layout may be replicated along the
    // paired curve. Any other group falls back to the labelled observations.
    if (!summary?.history || !summary.reference?.rows.length) return null;
    const reference = summary.reference;
    const goal = { ...w, model: id, device: "a3-die64g" } as const;
    const check = (candidate: typeof result.chosen | null) => {
      if (!candidate) return null;
      const history = replicaHistory(goal, candidate.quotas, result.required, {
        currentCards: candidate.cards,
        reference,
      });
      return { ...history, conflict: historyConflict(history, candidate.fits) !== null };
    };
    const jointReplicas = reference.bestJoint?.joint.conservativeReplicas ?? null;

    return {
      source: SOURCE,
      versions: models[id].versions,
      differences: summary.differences,
      fixed: check(result.chosen ?? result.fastest ?? result.resilient),
      flexible: check(result.alternative?.chosen ?? null),
      best: reference.best ?? null,
      joint:
        reference.bestJoint && jointReplicas !== null
          ? { ...reference.bestJoint, cards: jointReplicas * reference.groupCards }
          : null,
    };
  }
  const info = {
    model: m.name,
    revision: m.origin.revision ?? null,
    version: s.version,
    precision: s.weightPrecision,
    weightRevision: m.quant?.revision ?? null,
    kernelRevision,
    hardware: s.cardId,
    conditions: out.plans.map((p) => p.inputSummary),
    planAssumptions: result.planAssumptions,
    clockAssumptions: result.clockAssumptions,
    workload: g,
    requests,
    warning: "固定长度闭环模拟，未验证真实到达流、跨实例争用和服务开销。仅用于选择优先验证的布局。",
  };
  return { info, result, observed: summary?.observed ?? [], historical: historicalContrast() };
}

export type SizingReport = ReturnType<typeof runSizing>;
export type SizedRow = SizingReport["result"]["rows"][number];
