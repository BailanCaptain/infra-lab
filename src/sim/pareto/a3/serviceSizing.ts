import type { DeployPlanReport } from "../../modelspec/deployCalculator";
import { residentCapacity } from "../../modelspec/kvAdmission";
import type { PdDeployPlanReport } from "../../modelspec/pdDeployCalculator";
import { pdRequestShape } from "../../modelspec/pdPayload";
import { replicaPlacement } from "../../modelspec/placement";
import { type Execution, snapshotExecution } from "./clockSupport";
import { type Burst, prepareClosedFleet } from "./closedFleet";
import { pricingAssumptions } from "./operatorClock";
import { preparePullPlan } from "./pullPlan";
import { requestLimits, serviceMargin } from "./serviceMargin";
import { latencyWindow, scoreService } from "./serviceWindow";
import { checkTransferSettings, type TransferSettings } from "./transferProfile";

export interface SizingOptions extends TransferSettings {
  maxLayouts?: number;
  varyConcurrency?: boolean;
  execution?: Execution;
}
function validate(g: Burst, options: SizingOptions) {
  const limit = options.maxLayouts ?? 96;
  if (!Number.isSafeInteger(limit) || limit < 3 || limit > 4096)
    throw Error("布局采样数应为 3 到 4096 的整数");
  if (
    ![g.input, g.output, g.concurrency, g.waves, g.budget].every((n) => Number.isSafeInteger(n) && n > 0) ||
    g.concurrency > 65536 ||
    g.concurrency * g.waves > 262144 ||
    !Number.isFinite(g.reserve) ||
    g.reserve < 0 ||
    g.reserve > 90 ||
    ![g.first, g.next, g.qps].every((n) => Number.isFinite(n) && n > 0) ||
    !["P50", "P95"].includes(g.percentile)
  )
    throw Error("请核对固定负载、时延目标和完整请求轮数");
  return limit;
}

/** Stratified indices keep both ends and the user's layout. Use a limited
 * set only for wide spaces, and expose that coverage beside every result. */
function select<T>(list: T[], limit: number, current: (x: T) => boolean) {
  if (list.length <= limit) return list;
  const active = list.findIndex(current);
  const m = active < 0 ? limit : limit - 1;
  const seen = new Set(Array.from({ length: m }, (_, i) => Math.round((i * (list.length - 1)) / (m - 1))));
  if (active >= 0) seen.add(active);
  if (seen.size < limit) {
    let gap = 0,
      best = 0;
    const order = [...seen].sort((a, b) => a - b);
    for (let i = 1; i < order.length; i++) {
      const width = order[i]! - order[i - 1]!;
      if (width > gap) {
        gap = width;
        best = order[i - 1]! + Math.floor(width / 2);
      }
    }
    seen.add(best);
  }
  return [...seen].sort((a, b) => a - b).map((i) => list[i]!);
}

type Cost = {
  nodes: number;
  cards: number;
  margin: ReturnType<typeof serviceMargin>;
  score: ReturnType<typeof scoreService>;
};
function rank<T extends Cost>(g: Burst, total: number, candidates: T[]) {
  const required = g.qps / (1 - g.reserve / 100);
  const rows = candidates.map((r) => ({
    ...r,
    fits: r.score.meetsLatency && r.score.pass > 0 && r.score.goodQps >= required * (1 - 8 * Number.EPSILON),
  }));
  // A cheaper deployment only wins when it satisfies both independent
  // latency targets and the rate of requests meeting them jointly.
  const cheaper = (a: T, b: T) => a.cards - b.cards || a.nodes - b.nodes || b.score.goodQps - a.score.goodQps;
  const passing = rows.filter((x) => x.fits).sort(cheaper);
  const byRate = rows
    .filter((x) => x.score.meetsLatency && x.score.pass > 0)
    .sort((a, b) => b.score.goodQps - a.score.goodQps || cheaper(a, b));
  const resilient = rows.reduce<(typeof rows)[number] | null>(
    (best, row) =>
      !best ||
      row.margin.factor > best.margin.factor ||
      (row.margin.factor === best.margin.factor && cheaper(row, best) < 0)
        ? row
        : best,
    null,
  );
  return {
    required,
    resilient,
    total,
    complete: total === rows.length,
    passed: passing.length,
    chosen: passing[0] ?? null,
    fastest: byRate[0] ?? null,
    rows: rows.sort(cheaper),
  };
}

export function sizeMixed(plan: DeployPlanReport, current: number, g: Burst, opts: SizingOptions = {}) {
  const limit = validate(g, opts);
  if (opts.payloadGiBps !== undefined || opts.overheadMs !== undefined || opts.transferProfile !== undefined)
    throw Error("混部规模推算不使用跨池带宽");
  if (!Number.isSafeInteger(current) || current < 1 || current > 100000) throw Error("混部实例数无效");
  const slot = replicaPlacement(plan, 1, g.isolated);
  const budget = Math.min(100000, Math.floor(g.budget / slot.nodes) * slot.slots);
  // Extra replicas beyond the client cap are idle. They cannot reduce
  // latency for identical sticky client slots or improve service goodput.
  const count = Math.min(g.concurrency, budget);
  const instances = select(
    Array.from({ length: count }, (_, i) => i + 1),
    limit,
    (n) => n === current,
  );
  const exec = snapshotExecution(opts.execution);
  const fleet = prepareClosedFleet(plan, g, exec);
  const rows = instances.map((i) => fleet(i));
  const base = rows.find((r) => r.instances === current) ?? fleet(current);
  const q = plan.fourQuestions.q2Capacity;
  // Separate counterfactual: if the client cap is negotiable, try
  // balanced occupancy up to one full resident wave per replica. Scaling
  // an identical quota multiplies joint goodput, not its percentile.
  // Recompute the percentile of the repeated distribution at the first
  // candidate count. If the rate is unreachable, show the capped trial.
  function alternatives() {
    const requestCap = Math.min(65536, Math.floor(262144 / g.waves));
    const maximum = budget ? Math.min(requestCap, residentCapacity(plan, g.input + g.output).point) : 0;
    const levels = select(
      Array.from({ length: maximum }, (_, i) => i + 1),
      limit,
      (n) => n === Math.ceil(g.concurrency / current),
    );
    const required = g.qps / (1 - g.reserve / 100);
    const probes = levels.map((clients) => {
      const alone = fleet(1, clients);
      const rate = alone.score.goodQps;
      const projected =
        rate > 0 ? Math.max(1, Math.ceil((required * (1 - 8 * Number.EPSILON)) / rate)) : null;
      const feasible = Math.min(budget, Math.floor(requestCap / clients));
      const k = Math.min(feasible, projected ?? 1);
      const row = k === 1 ? alone : fleet(k, k * clients);
      return { ...row, perInstance: clients, neededForRate: projected, requestCount: g.waves * k * clients };
    });
    return {
      ...rank(g, maximum, probes),
      kvStableChoice: rank(
        g,
        maximum,
        probes.filter((x) => x.kvStable),
      ).chosen,
      requestCap,
    };
  }
  const alternative = opts.varyConcurrency ? alternatives() : null;
  const clockAssumptions = [
    ...new Set([base, ...rows, ...(alternative?.rows ?? [])].flatMap((r) => r.clockAssumptions)),
  ];
  return {
    mode: "mixed" as const,
    clockAssumptions,
    planAssumptions: pricingAssumptions(plan),
    budget,
    base,
    alternative,
    execution: { ...exec },
    kvRange: q.usableBlocksRange,
    kvPoint: q.usableBlocksPoint,
    ...rank(g, count, rows),
    kvStableChoice: rank(
      g,
      count,
      rows.filter((r) => r.kvStable),
    ).chosen,
  };
}

export function sizePoolsByReplay(pd: PdDeployPlanReport, g: Burst, opts: SizingOptions = {}) {
  const limit = validate(g, opts);
  if (opts.varyConcurrency) throw Error("分池回放请固定总并发后单独比较布局");
  if (opts.execution !== undefined) throw Error("分池规模推算不使用混部执行参数");
  const { prefillPlan: p, decodePlan: d, clusterTotals: t } = pd;
  const shape = pdRequestShape(pd, g.input, g.output);
  if (!shape.prefillFits || !shape.decodeFits) throw Error("请求超过 P/D 形状上限");
  checkTransferSettings(opts);
  const rawOverhead = opts.overheadMs;
  const overheadMs = rawOverhead === undefined ? 0 : rawOverhead;
  if (typeof overheadMs !== "number" || !Number.isFinite(overheadMs) || overheadMs < 0)
    throw Error("请提供有效的跨池带宽与交接耗时");
  const transferMs = (1000 * (1 - g.reserve / 100)) / g.qps - overheadMs;
  const minimum = transferMs > 0 ? (1000 * shape.payload.loadBytes) / 2 ** 30 / transferMs : null;
  const rate = opts.payloadGiBps ?? minimum;
  if (rate === null || typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0)
    throw Error("请提供有效的跨池带宽与交接耗时");
  const placements: { P: number; D: number; nodes: number; cards: number }[] = [];
  const cap = Math.min(256, g.concurrency);
  for (let P = 1; P <= cap; P++)
    for (let D = 1; D <= cap; D++) {
      const nodes = P * p.placement.nodes + D * d.placement.nodes;
      if (nodes > g.budget) break;
      placements.push({ P, D, nodes, cards: P * p.placement.cards + D * d.placement.cards });
    }
  placements.sort((a, b) => a.cards - b.cards || a.nodes - b.nodes || a.P - b.P);
  const baseShape = (r: { P: number; D: number }) => r.P === t.prefillInstances && r.D === t.decodeInstances;
  const sampled = select(placements, limit, baseShape);
  const jobs = Array.from({ length: g.waves * g.concurrency }, () => ({
    arrivalMs: 0,
    input: g.input,
    output: g.output,
  }));
  const { run, logical, assumptions, planAssumptions } = preparePullPlan(pd, jobs, {
    clientConcurrency: g.concurrency,
    ...(opts.transferProfile !== undefined
      ? { transferProfile: opts.transferProfile }
      : { payloadGiBps: rate, overheadMs }),
    nodeBudget: g.budget,
  });
  const link = assumptions.payloadGiBps;
  const probe = ({ P, D }: { P: number; D: number }, ratio: number) => {
    const r = run(P, D, link * ratio);
    const profile = latencyWindow(r, false);
    const score = scoreService(profile, g);
    const margin = serviceMargin(r.elapsedMs, score, g, {
      count: 1,
      limits: requestLimits(profile.timings, g),
    });
    return {
      mode: "pd" as const,
      clockAssumptions: [...new Set([...r.prefill.clockAssumptions, ...r.decode.clockAssumptions])],
      P,
      D,
      concurrency: g.concurrency,
      nodes: r.layout.totalNodes,
      cards: r.layout.totalPhysicalCards,
      score,
      margin,
      qps: r.qps,
      outputPerCard: r.outputPerCard,
      outputPerSecond: r.outputPerSecond,
      linkBusy: r.linkBusyFraction,
      blockedMs: r.dBlockedMs,
      pBusy: r.prefill.busyFraction,
      dBusy: r.decode.busyFraction,
    };
  };
  const bands = [0.5, 1, 2].map((ratio) => {
    const rows = sampled.map((x) => probe(x, ratio));
    const base = rows.find(baseShape) ?? probe({ P: t.prefillInstances, D: t.decodeInstances }, ratio);
    return { ratio, payloadGiBps: ratio * link, base, ...rank(g, placements.length, rows) };
  });
  const middle = bands[1]!;
  const chosen = middle.chosen;
  const allLinks = middle.rows.filter((r) =>
    bands.every((b) => b.rows.some((x) => x.P === r.P && x.D === r.D && x.fits)),
  );
  const clockAssumptions = [
    ...new Set(bands.flatMap((b) => [b.base, ...b.rows]).flatMap((r) => r.clockAssumptions)),
  ];
  return {
    mode: "pd" as const,
    clockAssumptions,
    planAssumptions,
    logical,
    minimum,
    assumed: opts.payloadGiBps === undefined && opts.transferProfile === undefined,
    curve: assumptions.curve,
    overheadMs,
    ...middle,
    bands,
    allLinks: allLinks[0] ?? null,
    changes: bands.some((b) => b.chosen?.P !== chosen?.P || b.chosen?.D !== chosen?.D),
  };
}
