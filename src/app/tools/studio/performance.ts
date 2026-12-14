import type { Model } from "../../../sim/modelspec/catalog";
import { getAscendCalcCard, getCardMaxRanksPerNode } from "../../../sim/modelspec/deployCards";
import { residentCapacity } from "../../../sim/modelspec/kvAdmission";
import { pdRequestShape } from "../../../sim/modelspec/pdPayload";
import { unsupportedClock } from "../../../sim/pareto/a3/clockSupport";
import { findReferences, type PerformanceReference, studyEvidence } from "../../../sim/pareto/a3/evidence";
import { measuredScale } from "../../../sim/pareto/a3/measuredScale";
import { example, type Goal, models, pairedQuota, planCapacity } from "../../../sim/pareto/a3/planning";
import { countLatency } from "../../../sim/pareto/a3/serviceWindow";
import { sizePools } from "../../../sim/pareto/pdCapacity";
import { baseline, type Plan, type Solution } from "./plan";

/** One client cap across the entire service, including all replicas and pools. */
export type Workload = Omit<Goal, "model" | "device"> & { concurrency: number };
export const defaultLoad: Workload = {
  input: example.input,
  output: example.output,
  first: example.first,
  next: example.next,
  qps: example.qps,
  reserve: example.reserve,
  budget: example.budget,
  percentile: example.percentile,
  isolated: false,
  concurrency: 8,
};
export function referenceSettings(m: Model, w: Workload): Partial<Plan> {
  const id = baseline(m);
  if (!id || !validWorkload(w)) return {};
  const ref = models[id];
  return {
    // The public run describes one full instance, not the current host/device mask.
    instanceCount: 1,
    visibleDevices: undefined,
    dpLocalSize: undefined,
    draft: undefined,
    activationDtype: undefined,
    blockSize: undefined,
    hcclBuffsizeMiB: undefined,
    dynamicEplb: undefined,
    enableSharedExpertDp: undefined,
    weightNzMode: 1,
    enableMlapo: undefined,
    maxCudagraphCaptureSize: undefined,
    cudagraphCaptureSizes: undefined,
    useV2ModelRunner: undefined,
    allowLongMaxModelLen: undefined,
    cardId: "a3-die64g",
    tpSize: ref.tp,
    dpSize: ref.dp,
    ppSize: 1,
    dcpSize: 1,
    pcpSize: 1,
    enableEp: true,
    split: false,
    enableEplb: true,
    numRedundantExperts: id === "qwen" ? 16 : 0,
    gpuMemoryUtilization: 0.9,
    weightPrecision: id === "qwen" ? "w4a8" : "w8a8_dynamic",
    kvCacheDtype: id === "glm" ? "int8" : "auto",
    // #22911 publishes Qwen's launch limit. GLM only reports request lengths.
    maxModelLen: id === "qwen" ? ref.limit : w.input + w.output,
    maxNumSeqs: 64,
    maxNumBatchedTokens: 8192,
    prefillTokens: Math.min(w.input, 8192),
    decodeContextLen: w.input,
    cudagraphMode: "FULL_DECODE_ONLY",
    numSpecTokens: undefined,
    speculativeConfig: undefined,
  };
}
export function validWorkload(w: Workload) {
  const length = w.input + w.output;
  const integers = [w.budget, w.input, w.output, w.concurrency];
  if (
    !integers.every((n) => Number.isSafeInteger(n) && n >= 1) ||
    w.budget > 100000 ||
    w.concurrency > 65536 ||
    ![w.first, w.next, w.qps].every((n) => Number.isFinite(n) && n >= 0.001 && n <= 1e7) ||
    !Number.isFinite(w.reserve) ||
    w.reserve < 0 ||
    w.reserve > 90 ||
    (w.percentile !== "P95" && w.percentile !== "P50") ||
    typeof w.isolated !== "boolean" ||
    length > 1048576
  )
    return false;
  return true;
}
/** Client slots are dealt round-robin across identical replicas, as in
 * fleet.ts: the first `concurrency % instances` replicas take one more. */
export function clientQuotas(concurrency: number, instances: number) {
  const active = Math.min(concurrency, instances);
  const base = Math.floor(concurrency / instances);
  const extra = concurrency % instances;
  return [
    { clients: base + 1, instances: extra },
    { clients: base, instances: active - extra },
  ].filter((q) => q.instances > 0 && q.clients > 0);
}

export const HISTORY_CONFLICT =
  "当前模拟满足目标，但同模型公开压测显示需要更多资源。两者的软件环境与执行条件存在差异，建议优先复核。";

export interface HistoricalTarget {
  cards: number;
  replicas: number;
  perReplica: number;
  concurrency: number;
}
export type HistoryIssue =
  | "more-cards"
  | "concurrency-adjustable"
  | "joint-unproven"
  | "latency-undecided"
  | "no-feasible-tier";
export type JointEvidence = "meets" | "below" | "unavailable";

export function historicalTargets(reference: NonNullable<ReturnType<typeof planCapacity>>) {
  const throughput: HistoricalTarget | null = reference.best
    ? {
        cards: reference.best.activeCards,
        replicas: reference.best.replicas,
        perReplica: reference.best.concurrency,
        concurrency: reference.best.replicas * reference.best.concurrency,
      }
    : null;
  const jointReplicas = reference.bestJoint?.joint.conservativeReplicas ?? null;
  const joint: HistoricalTarget | null =
    reference.bestJoint && jointReplicas !== null
      ? {
          cards: jointReplicas * reference.groupCards,
          replicas: jointReplicas,
          perReplica: reference.bestJoint.concurrency,
          concurrency: jointReplicas * reference.bestJoint.concurrency,
        }
      : null;
  return {
    cards: { throughput: throughput?.cards ?? null, joint: joint?.cards ?? null },
    targets: { throughput, joint },
  };
}

/** Look up each replica's own client quota on the paired #22911 curve.
 * Never query the total concurrency and multiply it, never extrapolate,
 * and keep measured, interpolated and undecided points apart. Only call
 * this for the published single-replica layout. */
export function replicaHistory(
  goal: Goal,
  quotas: readonly { clients: number; instances: number }[],
  required: number,
  context?: { currentCards: number; reference: NonNullable<ReturnType<typeof planCapacity>> },
) {
  const trials = quotas.map((q) => ({ ...q, reference: pairedQuota(goal, q.clients) }));
  const rates = trials.map((q) => (q.reference?.value ? q.instances * q.reference.value.rate : null));
  const linearQps = rates.every((r) => r !== null)
    ? rates.reduce<number>((n, r) => n + (r ?? 0), 0) / goal.output
    : null;
  const hasMeasuredJoint =
    trials.length > 0 && trials.every((q) => q.reference?.joint !== null && q.reference?.joint !== undefined);
  const jointLowQps = hasMeasuredJoint
    ? trials.reduce((n, q) => n + q.instances * q.reference!.joint!.lowQps, 0)
    : null;
  const jointHighQps = hasMeasuredJoint
    ? trials.reduce((n, q) => n + q.instances * q.reference!.joint!.highQps, 0)
    : null;
  const latencyRisk = trials.some((q) => q.reference?.support === "miss");
  const rateRisk = linearQps !== null && linearQps < required * (1 - 8 * Number.EPSILON);
  const inRange =
    trials.length > 0 && trials.every((q) => q.reference?.value !== null && q.reference?.value !== undefined);
  const latencyConfirmed = trials.length > 0 && trials.every((q) => q.reference?.support === "pass");
  const latencyUndecided = !latencyRisk && !latencyConfirmed && inRange;
  const undecided = trials.some((q) => !q.reference?.value || q.reference.support === "unknown");
  const { cards, targets } = context
    ? historicalTargets(context.reference)
    : {
        cards: { throughput: null, joint: null },
        targets: { throughput: null, joint: null },
      };
  const currentCards = context?.currentCards ?? null;
  const jointEvidence: JointEvidence =
    jointLowQps === null
      ? "unavailable"
      : jointLowQps < required * (1 - 8 * Number.EPSILON)
        ? "below"
        : "meets";
  const jointRisk =
    jointEvidence === "below"
      ? true
      : jointEvidence === "meets"
        ? false
        : !latencyRisk &&
          !rateRisk &&
          inRange &&
          currentCards !== null &&
          (targets.joint === null || targets.joint.cards > currentCards);
  const issue: HistoryIssue | null =
    latencyRisk || rateRisk
      ? !context
        ? "more-cards"
        : targets.throughput === null
          ? "no-feasible-tier"
          : targets.throughput.cards > context.currentCards
            ? "more-cards"
            : "concurrency-adjustable"
      : jointRisk
        ? "joint-unproven"
        : latencyUndecided
          ? "latency-undecided"
          : null;
  return {
    trials,
    linearQps,
    jointLowQps,
    jointHighQps,
    latencyRisk,
    rateRisk,
    jointRisk,
    latencyConfirmed,
    latencyUndecided,
    jointEvidence,
    undecided,
    currentCards,
    cards,
    targets,
    issue,
  };
}

export function historyConflictTitle(
  history: Pick<ReturnType<typeof replicaHistory>, "issue" | "latencyConfirmed" | "jointEvidence"> & {
    conflict: boolean;
  },
) {
  if (!history.conflict) return "对照历史曲线";
  if (history.issue === "latency-undecided") {
    if (history.jointEvidence === "meets") return "历史吞吐与联合下界满足，但时延处于舍入边界";
    if (history.jointEvidence === "unavailable") return "历史插值时延处于舍入边界，且缺少该档联合达标下界";
    return "历史时延处于舍入边界，且缺少保守达标保证";
  }
  if (history.issue !== "joint-unproven") return "与历史曲线不符，需复核";
  if (!history.latencyConfirmed) {
    if (history.jointEvidence === "meets") return "历史吞吐与联合下界满足，但时延处于舍入边界";
    if (history.jointEvidence === "unavailable") return "历史插值时延处于舍入边界，且缺少联合达标下界";
    return "历史时延处于舍入边界，且缺少保守达标保证";
  }
  if (history.jointEvidence === "unavailable") return "历史插值档缺少联合达标下界，尚无法确认保守达标能力";
  if (history.jointEvidence === "meets") return "对照历史曲线";
  return "历史总吞吐满足，但缺少保守达标下界保证";
}

export function historyConflictHeadline(
  history: Pick<
    ReturnType<typeof replicaHistory>,
    "issue" | "currentCards" | "targets" | "latencyConfirmed" | "jointEvidence"
  >,
) {
  switch (history.issue) {
    case "latency-undecided":
      if (history.jointEvidence === "meets")
        return "当前模拟满足目标。同模型公开压测在该配额下的总吞吐与逐请求联合达标速率保守下界均已覆盖需求，但时延报告值处于舍入边界，尚无法确认历史时延是否达标。";
      if (history.jointEvidence === "unavailable")
        return "当前模拟满足目标。该并发档来自同模型公开压测档间插值，时延报告值处于舍入边界无法确认是否达标，且插值档缺少逐请求联合达标速率下界。";
      return "当前模拟满足目标。同模型公开压测的时延报告值处于舍入边界，无法确认时延是否达标，且逐请求联合达标速率的保守下界不足以保证目标。";
    case "joint-unproven":
      if (!history.latencyConfirmed) {
        if (history.jointEvidence === "meets")
          return "当前模拟满足目标。同模型公开压测在该配额下的总吞吐与逐请求联合达标速率保守下界均已覆盖需求，但时延报告值处于舍入边界，尚无法确认历史时延是否达标。";
        if (history.jointEvidence === "unavailable")
          return "当前模拟满足目标。该并发档来自同模型公开压测档间插值，时延报告值处于舍入边界无法确认是否达标，且缺少可用的逐请求联合达标速率下界，尚无法确认保守达标能力。";
        return "当前模拟满足目标。同模型公开压测的时延报告值处于舍入边界，无法确认时延是否达标，且逐请求联合达标速率的保守下界不足以保证目标。";
      }
      if (history.jointEvidence === "unavailable")
        return "当前模拟满足目标。该并发档的历史时延与总吞吐来自档间插值（均在目标范围内），缺少可用的逐请求联合达标速率下界，尚无法确认保守达标能力。";
      if (history.jointEvidence === "meets")
        return "当前模拟满足目标；同模型公开压测在该配额下的时延、总吞吐与逐请求联合达标速率保守下界均已覆盖需求。";
      return "当前模拟满足目标；同模型公开压测在该配额下的时延与总吞吐也满足，但逐请求联合达标速率保守下界低于目标，尚缺少保守达标保证（并非证明实际性能不达标）。";
    case "concurrency-adjustable": {
      const t = history.targets.throughput;
      const j = history.targets.joint;
      if (history.currentCards !== null && j && j.cards <= history.currentCards)
        return `当前模拟满足目标，但当前并发配额与同模型公开压测冲突；调整总并发后（如 ${j.replicas} 副本 × 并发 ${j.perReplica}，总并发 ${j.concurrency}），现有 ${history.currentCards} 张物理卡按历史曲线仍可能满足目标。`;
      return `当前模拟满足目标，但当前并发配额与同模型公开压测冲突；调整总并发后${t ? `（如 ${t.replicas} 副本 × 并发 ${t.perReplica}，总并发 ${t.concurrency}）` : ""}现有物理卡数可满足历史总吞吐口径，仅在要求保守联合达标下界保证时才需更多物理卡。`;
    }
    case "no-feasible-tier":
      return "当前模拟满足目标，但同模型公开压测中尚无已确认满足该时延目标的并发档，单纯增加物理卡无法保证单请求时延达标，建议优先复核。";
    default:
      return HISTORY_CONFLICT;
  }
}

/** A passing simulation contradicted by or unproven under the public curve of the same layout. */
export function historyConflict<
  T extends {
    latencyRisk: boolean;
    rateRisk: boolean;
    jointRisk?: boolean;
    latencyUndecided?: boolean;
  },
>(history: T | null | undefined, fits: boolean, batch?: { requests: number; concurrency: number }) {
  if (!history || !fits) return null;
  if (batch && batch.requests < batch.concurrency) return null;
  return history.latencyRisk || history.rateRisk || history.jointRisk || history.latencyUndecided
    ? history
    : null;
}

/** Only compare historical launches at the requested checkpoint, hardware
 * family, precision and exact lengths. Keep all remaining mismatches. */
function reportedScales(references: PerformanceReference[], s: Plan, w: Workload) {
  if (s.split || s.cardId !== "a3-die64g") return [];
  const keys = ["检查点", "硬件", "推理框架", "权重精度"];
  return references.flatMap((ref) => {
    if (
      !ref.lengths ||
      ref.differences.some((d) => keys.includes(d.field)) ||
      ref.unknown.some((k) => keys.includes(k))
    )
      return [];
    const levels = [...new Set(ref.series.points.map((p) => p.concurrency))];
    levels.sort(
      (a, b) =>
        Number(w.concurrency % b === 0) - Number(w.concurrency % a === 0) ||
        Math.abs(a - w.concurrency) - Math.abs(b - w.concurrency) ||
        a - b,
    );
    return levels.flatMap((c) => {
      const value = measuredScale(ref.series, c, w);
      return value
        ? [{ value, differences: ref.differences, unknown: ref.unknown, url: ref.source.url }]
        : [];
    });
  });
}
export function requirements(m: Model, s: Plan, w: Workload, out: Solution) {
  if (!validWorkload(w)) return null;
  const env = out.support[0]!.env;
  const references = findReferences({
    model: m,
    plan: out.plans[0]!,
    pd: out.pd,
    instances: s.instanceCount,
    engineCommit: env.commit,
    cann: env.cann,
    input: w.input,
    output: w.output,
    concurrency: w.concurrency,
    statistic: w.percentile === "P95" ? "p95" : "p50",
  });
  const length = w.input + w.output;
  const usable = 1 - w.reserve / 100;
  const rate = (w.qps * w.output) / usable;
  const nodeCards = getCardMaxRanksPerNode(s.cardId) / getAscendCalcCard(s.cardId).diesPerPhysicalCard;
  const id = baseline(m);
  const reference = id ? planCapacity({ ...w, model: id, device: "a3-die64g" }) : null;
  const target = referenceSettings(m, w);
  const differences: string[] = [];
  if (id) {
    const checks: Array<[keyof Plan, string]> = [
      ["cardId", "硬件"],
      ["weightPrecision", "权重精度"],
      ["split", "部署模式"],
      ["tpSize", "TP"],
      ["dpSize", "DP"],
      ["ppSize", "PP"],
      ["pcpSize", "PCP"],
      ["dcpSize", "DCP"],
      ["enableEp", "EP"],
      ["enableEplb", "EPLB"],
      ["numRedundantExperts", "冗余专家"],
      ["kvCacheDtype", "KV 精度"],
      ["maxNumSeqs", "序列数上限"],
      ["maxNumBatchedTokens", "调度预算"],
      ["cudagraphMode", "图模式"],
    ];
    if (id === "qwen") checks.push(["maxModelLen", "最大序列长度"], ["gpuMemoryUtilization", "显存利用率"]);
    for (const [k, name] of checks) if ((s[k] ?? 0) !== (target[k] ?? 0)) differences.push(name);
    if (s.visibleDevices || s.dpLocalSize) differences.push("本机分配");
    if (s.maxCudagraphCaptureSize !== undefined || s.cudagraphCaptureSizes)
      differences.push("自定义录图尺寸");
    if (s.enableSharedExpertDp) differences.push("共享专家 DP");
    if (s.indexerKvDtype) differences.push("索引缓存");
    if (s.dynamicEplb) differences.push("旧版动态均衡");
    if (s.numSpecTokens || s.speculativeConfig || s.draft) differences.push("投机解码");
    if (m.source.quantPrecisionMap)
      differences.push(m.quant?.kind === "modelscope" ? "权重提交未经原报告确认" : "自定义量化描述");
  }
  const pdRequest = out.pd ? pdRequestShape(out.pd, w.input, w.output) : null;
  // The published group can be replicated, but each replica must have the
  // same layout and physical cards. A different group is never rescaled.
  const comparable =
    !!id &&
    reference !== null &&
    reference.rows.length > 0 &&
    !s.split &&
    s.cardId === target.cardId &&
    s.tpSize === target.tpSize &&
    s.dpSize === target.dpSize &&
    s.ppSize === 1 &&
    s.enableEp === true &&
    s.pcpSize === 1 &&
    s.dcpSize === 1 &&
    s.weightPrecision === target.weightPrecision &&
    !s.draft &&
    !s.numSpecTokens &&
    !s.speculativeConfig &&
    out.plans[0]!.placement.cards === reference.groupCards &&
    out.cards === s.instanceCount * reference.groupCards;
  // A like-sized public run is a historical counterexample, never a
  // substitute for measurements of this deployment or this software.
  const peer =
    comparable && reference && s.instanceCount === 1
      ? (reference.rows.find((r) => r.concurrency === w.concurrency) ?? null)
      : null;
  const history =
    comparable && id && reference
      ? replicaHistory(
          { ...w, model: id, device: "a3-die64g" },
          clientQuotas(w.concurrency, s.instanceCount),
          w.qps / usable,
          { currentCards: out.cards, reference },
        )
      : null;
  const context = out.plans.at(-1)!.inputSummary.maxModelLen;
  const contextBlocked = pdRequest ? !pdRequest.prefillFits || !pdRequest.decodeFits : length > context;
  if (contextBlocked && !differences.includes("最大序列长度")) differences.push("最大序列长度");
  const requiredPerCard = rate / (w.budget * nodeCards);
  const activePerCard = rate / out.cards;
  const first = out.plans[0]!;
  const packedCards = Math.floor(w.budget / first.placement.nodes) * out.layout.slots * first.placement.cards;
  const packedPerCard = packedCards > 0 ? rate / packedCards : null;
  const payload = pdRequest?.payload ?? null;
  const transferMiB = (payload?.loadBytes ?? 0) / 2 ** 20;
  const cluster = out.pd?.clusterTotals;
  const shape = cluster
    ? {
        p: cluster.prefillInstances,
        d: cluster.decodeInstances,
        pNodes: cluster.prefillNodesPerInstance,
        dNodes: cluster.decodeNodesPerInstance,
        transferMiB,
      }
    : null;
  const sizing = shape ? sizePools(shape, w) : null;
  const perPool =
    shape && sizing
      ? {
          shape,
          payload,
          transferMiB,
          transferRateGiB: sizing.transferRateGiB,
          inputRate: sizing.current.inputRate,
          outputRate: sizing.current.outputRate,
        }
      : null;
  return {
    length,
    context,
    contextBlocked,
    pdRequest,
    targetQps: w.qps / usable,
    rate,
    activePerCard,
    requiredPerCard,
    packedCards,
    packedPerCard,
    nodeCards,
    reference,
    peer,
    history,
    references,
    observed: reportedScales(references, s, w),
    ...studyEvidence(m),
    differences,
    perPool,
  };
}

export type Demand = NonNullable<ReturnType<typeof requirements>>;

/** Keep static eligibility in sync with the worker. An imported trace
 * can have different request lengths from the service goal. */
export function replayBlocker(m: Model, out: Solution, conditional = false) {
  if (out.verdict === "blocked") return "请先处理部署配置中的阻断项";
  if (out.support.some((x) => x.unsupported)) return "当前版本的支持矩阵排除了所选配置";
  if (m.source.quantPrecisionMap && out.plans.some((p) => !p.quantPrecisionMap))
    return "存在与已绑定权重不一致的精度，请切回对应精度或解除绑定";
  for (const p of out.plans) {
    const error = unsupportedClock(p);
    if (error) return error;
  }
  if (
    out.plans.some((p) => p.fourQuestions.q2Capacity.oomStatus === "tight_budget_oom_risk") &&
    (!conditional || out.pd)
  )
    return out.pd ? "分池显存下界不足，请先调整配置" : "显存下界不足，仅支持假设启动成功的混部回放";
  if (out.pd && out.pd.connector !== "MooncakeConnectorV1") return "分池回放仅覆盖 Mooncake V1 冷拉取";
}

/** An overfull wave is queueable. Do not present it as a resident batch. */
export function replayReadiness(m: Model, w: Workload, out: Solution, conditional = false) {
  const error = replayBlocker(m, out, conditional);
  if (error) return { error };
  if (!validWorkload(w)) return { error: "服务负载超出范围" };
  const shape = out.pd ? pdRequestShape(out.pd, w.input, w.output) : null;
  const plan = out.plans.at(-1)!;
  const length = w.input + w.output;
  if (shape ? !shape.prefillFits || !shape.decodeFits : length > plan.inputSummary.maxModelLen)
    return { error: "请求长度超出当前方案的上下文范围" };
  const pools = out.pd?.clusterTotals;
  const decode =
    residentCapacity(plan, length).point * (pools?.decodeInstances ?? out.cards / plan.placement.cards);
  const prefill =
    pools && shape
      ? residentCapacity(out.plans[0]!, shape.prefillLength).point * pools.prefillInstances
      : null;
  if (!decode || prefill === 0) return { error: "按当前 KV 空间与调度限制，无法完整驻留一条请求" };
  const slots = Math.min(decode, prefill ?? decode);
  const queue = w.concurrency > slots;
  return {
    physicalCards: out.cards,
    prefill,
    decode,
    queue,
    hasTPOT: w.output >= 2,
    note: queue
      ? `按当前请求长度，${pools ? "较小的池中" : ""}KV 约可驻留 ${slots} 条。并发 ${w.concurrency} 的回放会计入排队。`
      : undefined,
  };
}
/** A single-token response has no inter-token interval to constrain. */
export function latencyPassCount(timings: Float64Array, first: number, next: number) {
  return countLatency(timings, first, next).pass;
}
