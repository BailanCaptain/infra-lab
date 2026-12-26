import { type PdDeployPlanReport, pdClusterTotals } from "../../modelspec/pdDeployCalculator";
import { pullBoundary } from "../../modelspec/pdPayload";
import { type Clock, type Job, limitsFromPlan, type ShortRequestFirstPolicy } from "./events";
import { operatorClock, pricingAssumptions } from "./operatorClock";
import { type PdGatewayConfig, type PdPoolStepCost, type PdTraceObserver, simulatePull } from "./pdEvents";
import { latencyWindow } from "./serviceWindow";
import { checkTransferSettings, priceTransfers, type TransferSettings } from "./transferProfile";

export interface PullScenario extends TransferSettings {
  /** A trace or paced arrival predates admission to a client slot. */
  fromArrival?: boolean;
  clientConcurrency: number;
  nodeBudget?: number;
  sweep?: boolean;
  /** Optional explicit clock override (e.g. step-time memoization cache) for P pool. */
  prefillClock?: Clock<PdPoolStepCost>;
  /** Optional explicit clock override (e.g. step-time memoization cache) for D pool. */
  decodeClock?: Clock<PdPoolStepCost>;
  /** Optional conditional evidence pass-through for tight-budget simulation. */
  evidence?: readonly number[] | "conditional";
}

export interface PullRunTraceOptions {
  readonly observer?: PdTraceObserver;
  readonly shortRequestFirst?: ShortRequestFirstPolicy;
  /** Opt-in V23 pluggable gateway; omitted keeps the legacy greedy regression baseline. */
  readonly pdGateway?: PdGatewayConfig;
}

/** Share validated handoffs and operator clocks across all layouts. */
export function preparePullPlan(pd: PdDeployPlanReport, jobs: readonly Job[], s: PullScenario) {
  if (pd.connector !== "MooncakeConnectorV1" || pd.crossPoolChecks.verdict === "blocked")
    throw Error("请使用通过跨池约束检查的 Mooncake V1 拉取方案");
  const {
    clientConcurrency,
    nodeBudget,
    fromArrival,
    sweep,
    payloadGiBps: rawPayloadGiBps,
    overheadMs: rawOverheadMs,
    transferProfile,
  } = s;
  if (nodeBudget !== undefined && (!Number.isSafeInteger(nodeBudget) || nodeBudget < 1))
    throw Error("节点上限无效");
  checkTransferSettings({
    ...(rawPayloadGiBps !== undefined ? { payloadGiBps: rawPayloadGiBps } : {}),
    ...(rawOverheadMs !== undefined ? { overheadMs: rawOverheadMs } : {}),
    ...(transferProfile !== undefined ? { transferProfile } : {}),
  });
  const overheadMs = rawOverheadMs === undefined ? 0 : rawOverheadMs;
  if (typeof overheadMs !== "number" || !Number.isFinite(overheadMs) || overheadMs < 0)
    throw Error("请提供有效的跨池带宽");
  const { prefillPlan: p, decodePlan: d, clusterTotals: t } = pd;
  if (t.totalNodes !== t.prefillInstances * p.placement.nodes + t.decodeInstances * d.placement.nodes)
    throw Error("回放假设实例独占主机");
  const prefill = {
    limits: limitsFromPlan(p, s.evidence),
    clock: s.prefillClock ?? operatorClock(p),
  };
  const decode = {
    limits: limitsFromPlan(d, s.evidence),
    clock: s.decodeClock ?? operatorClock(d),
  };
  let logical = false;
  const boundaries = new Map<number, ReturnType<typeof pullBoundary>>();
  const workload = jobs.map((job) => {
    let info = boundaries.get(job.input);
    if (!info) {
      info = pullBoundary(pd, job.input);
      boundaries.set(job.input, info);
    }
    logical ||= info.payload.basis === "logical";
    return { ...job, prefillTokens: info.prefillTokens, payloadBytes: info.payload.loadBytes };
  });
  const price = transferProfile !== undefined ? priceTransfers(transferProfile, workload) : null;
  const base = price ? price.payloadGiBps : rawPayloadGiBps;
  if (typeof base !== "number" || !(base > 0 && Number.isFinite(base))) throw Error("请提供有效的跨池带宽");
  const assumptions = {
    ...(fromArrival !== undefined ? { fromArrival } : {}),
    ...(sweep !== undefined ? { sweep } : {}),
    ...(transferProfile !== undefined ? { transferProfile } : {}),
    ...(rawOverheadMs !== undefined ? { overheadMs } : {}),
    ...(nodeBudget !== undefined ? { nodeBudget } : {}),
    clientConcurrency,
    payloadGiBps: base,
    curve: price?.summary ?? null,
  };
  function run(
    P: number,
    D: number,
    payloadGiBps = assumptions.payloadGiBps,
    traceOptions?: PullRunTraceOptions,
  ) {
    const layout = pdClusterTotals(p, d, P, D);
    const result = simulatePull(workload, {
      clientConcurrency,
      ...(price
        ? { handoffMs: (bytes: number) => price.latencies.get(bytes)! * (price.payloadGiBps / payloadGiBps) }
        : { payloadGiBps, overheadMs }),
      ...(traceOptions?.observer ? { observer: traceOptions.observer } : {}),
      ...(traceOptions?.shortRequestFirst ? { shortRequestFirst: traceOptions.shortRequestFirst } : {}),
      ...(traceOptions?.pdGateway ? { pdGateway: traceOptions.pdGateway } : {}),
      prefill: { ...prefill, instances: P },
      decode: { ...decode, instances: D },
    });
    if (layout.totalPhysicalCards !== result.prefill.cards + result.decode.cards)
      throw Error("回放卡数与物理放置不一致");
    return {
      P,
      D,
      layout,
      withinBudget: nodeBudget === undefined ? true : layout.totalNodes <= nodeBudget,
      ...result,
    };
  }
  const planAssumptions = [...new Set([...pricingAssumptions(p), ...pricingAssumptions(d)])];
  return {
    run,
    logical,
    assumptions,
    planAssumptions,
    payloadBytes: workload.reduce((n, r) => n + r.payloadBytes, 0),
  };
}

/** Same jobs and fixed aggregate payload bandwidth in every row. Adding
 * a P or D instance does not silently upgrade the network. Absolute times
 * are experimental and must not drive the measured-SLO selector. */
export function comparePullPlan(pd: PdDeployPlanReport, jobs: readonly Job[], s: PullScenario) {
  const { run, logical, payloadBytes, assumptions, planAssumptions } = preparePullPlan(pd, jobs, s);
  const t = pd.clusterTotals;
  const P = t.prefillInstances,
    D = t.decodeInstances;
  const current = run(P, D);
  const clockAssumptions = [
    ...new Set([...current.prefill.clockAssumptions, ...current.decode.clockAssumptions]),
  ];
  const variants: (typeof current)[] = [];
  if (P < 256) variants.push(run(P + 1, D));
  if (D < 256) variants.push(run(P, D + 1));
  // Keep the full request trace only at the chosen bandwidth. Other
  // points reuse the identical schedule and operator tables, and retain
  // summary metrics only. A change in the network must not add nodes.
  const sensitivity = (s.sweep ? [0.5, 1, 2] : [1]).map((ratio) => {
    const payloadGiBps = assumptions.payloadGiBps * ratio;
    const scenarios = [current, ...variants].map((base) => {
      const r = ratio === 1 ? base : run(base.P, base.D, payloadGiBps);
      return {
        profile: latencyWindow(r, !!s.fromArrival),
        P: r.P,
        D: r.D,
        withinBudget: r.withinBudget,
        nodes: r.layout.totalNodes,
        cards: r.layout.totalPhysicalCards,
        outputPerSecond: r.outputPerSecond,
        outputPerCard: r.outputPerCard,
        qps: r.qps,
        linkBusyMs: r.linkBusyMs,
        linkBusyFraction: r.linkBusyFraction,
        dBlockedMs: r.dBlockedMs,
        pBusyFraction: r.prefill.busyFraction,
        dBusyFraction: r.decode.busyFraction,
        ttftMs: r.ttftMs,
        tpotMs: r.tpotMs,
      };
    });
    return { ratio, payloadGiBps, scenarios };
  });
  return {
    sensitivity,
    kind: "pull-simulation" as const,
    assumptions,
    clockAssumptions,
    planAssumptions,
    logical,
    payloadBytes,
    current,
    variants: variants.map((r) => ({
      ...r,
      throughputGain: r.outputPerSecond / current.outputPerSecond - 1,
    })),
  };
}
