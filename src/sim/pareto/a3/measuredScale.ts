import { getAscendCalcCard, getCardMaxRanksPerNode } from "../../modelspec/deployCards";
import type { BenchmarkPoint, BenchmarkSeries } from "./benchmarks";
import { jointCounts, marginalBounds, type Support } from "./jointBounds";

export interface MeasuredGoal {
  first: number;
  next: number;
  percentile: "P50" | "P95" | "P99";
  qps: number;
  reserve: number;
  budget: number;
  isolated: boolean;
  /** Total closed clients of the proposed service, if supplied. */
  concurrency?: number;
}

function marginal(
  s: BenchmarkSeries,
  p: BenchmarkPoint,
  key: "ttftMs" | "tpotMs",
  n: number,
  g: MeasuredGoal,
  halfUnit: number,
) {
  const mean = s.statistic === "mean" || (s.statistic === "p95/mean" && key === "tpotMs");
  const quantiles: [number, number][] = [];
  for (const [q, k] of [
    [50, "p50"],
    [90, "p90"],
    [95, "p95"],
    [99, "p99"],
  ] as const) {
    const x =
      s.statistic === k || (q === 95 && s.statistic === "p95/mean" && key === "ttftMs")
        ? p[key]
        : (p[k]?.[key] ?? (key === "ttftMs" && q === 95 ? p.ttftP95Ms : undefined));
    if (x !== undefined) quantiles.push([q, x]);
  }
  const summary = { quantiles, ...(mean ? { mean: p[key] } : {}) };
  return {
    ...marginalBounds(
      n,
      summary,
      key === "ttftMs" ? g.first : g.next,
      Number(g.percentile.slice(1)),
      halfUnit,
    ),
    ...summary,
  };
}
function combine(results: Support[]): Support {
  return results.includes("miss") ? "miss" : results.includes("unknown") ? "unknown" : "pass";
}

/** One finite cohort per row. Only protocols that report a per-request
 * mean or linear quantiles and a fixed number of generated tokens.
 * For #22911 retain the equal-arm assumption used by pairedBounds. */
function eligible(s: BenchmarkSeries) {
  const summary =
    s.inputKind === "fixed" &&
    s.engine === "vllm-ascend" &&
    ["glm52-baseline", "glm52-matrix", "dspark-a3", "19701", "22359", "22911"].includes(s.source);
  // The 48-prompt benchmark has two exact prompt lengths. It is only
  // available as its own reference workload, never for fixed-length matching.
  const paired =
    (s.source === "qwen35-paper" || s.source === "qwen35-sglang") &&
    s.inputKind === "approximate" &&
    s.input === 2034 &&
    s.output === 2048 &&
    s.points.every((p) => p.timingsMs?.length === 48);
  return (
    (summary || paired) &&
    s.platform === "A3" &&
    s.window === "full" &&
    s.input !== null &&
    s.output !== null &&
    s.output > 1 &&
    s.outputCap === undefined &&
    s.prefix !== "primed" &&
    s.cards !== null &&
    s.cards > 0 &&
    Number.isSafeInteger(s.cards) &&
    s.cardBasis !== "unknown" &&
    s.deployment.mixed &&
    (s.deployment.mixed.instances ?? 1) === 1
  );
}

/** Size copies of the *reported* service only, at its own client load.
 * Do not combine unrelated launches, add quantiles, or substitute this for
 * a replay of the user's configuration. Each replica is assessed separately. */
export function measuredScale(s: BenchmarkSeries, concurrency: number, g: MeasuredGoal) {
  if (!eligible(s) || s.cards === null || !s.output) return;
  if (
    ![g.first, g.next, g.qps].every((n) => Number.isFinite(n) && n >= 0.001 && n <= 1e7) ||
    !Number.isFinite(g.reserve) ||
    g.reserve < 0 ||
    g.reserve > 90 ||
    !Number.isSafeInteger(g.budget) ||
    g.budget < 1 ||
    g.budget > 100000 ||
    !["P50", "P95", "P99"].includes(g.percentile) ||
    (g.concurrency !== undefined &&
      (!Number.isSafeInteger(g.concurrency) || g.concurrency < 1 || g.concurrency > 65536)) ||
    typeof g.isolated !== "boolean"
  )
    throw Error("实测换算目标无效");
  if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 65536) return;
  const points = s.points.filter((p) => p.concurrency === concurrency);
  if (
    !points.length ||
    points.some(
      (p) =>
        p.requestRate !== undefined ||
        p.outputReplicates ||
        p.tailWarning ||
        !Number.isFinite(p.outputTps) ||
        p.outputTps <= 0,
    )
  )
    return;
  const equalArms = s.source === "22911";
  const n = equalArms ? (points[0]!.pairedRequests ?? 0) / 2 : points[0]!.requests;
  if (
    !n ||
    n < concurrency ||
    !Number.isSafeInteger(n) ||
    points.some((p) => (equalArms ? p.pairedRequests !== 2 * n : p.requests !== n))
  )
    return;
  const output = s.output,
    cards = s.cards;
  const exact = points.every((p) => p.timingsMs?.length === n);
  const halfUnit = exact || s.source === "glm52-matrix" ? 0 : 0.005;
  const runs = points.map((p) => {
    const first = marginal(s, p, "ttftMs", n, g, halfUnit);
    const next = marginal(s, p, "tpotMs", n, g, halfUnit);
    const bounds = jointCounts(n, first, next);
    const observed = p.timingsMs?.filter(([f, t]) => f <= g.first && t <= g.next).length;
    if (observed !== undefined && (observed < bounds.low || observed > bounds.high))
      throw Error("逐请求达标数与分位推导矛盾");
    const { low, high } = observed === undefined ? bounds : { low: observed, high: observed };
    const status = combine([first.status, next.status]);
    return {
      line: p.line,
      repeat: p.repeat ?? null,
      first,
      next,
      status,
      bounds,
      low,
      high,
      lowQps: ((low / n) * Math.max(0, p.outputTps - halfUnit)) / output,
      highQps: ((high / n) * (p.outputTps + halfUnit)) / output,
      totalQps: p.outputTps / output,
    };
  });
  const status = combine(runs.map((x) => x.status));
  // The slowest *joint* rate has to meet the goal in every retained
  // repetition. Upper and lower endpoints need not occur on the same run.
  const minimum = (key: "lowQps" | "highQps" | "totalQps") => Math.min(...runs.map((r) => r[key]));
  const lowQps = minimum("lowQps"),
    highQps = minimum("highQps"),
    totalQps = minimum("totalQps");
  const required = g.qps / (1 - g.reserve / 100);
  const device = getAscendCalcCard("a3-die64g");
  const perNode = getCardMaxRanksPerNode(device.id) / device.diesPerPhysicalCard;
  if (cards > perNode) return;
  const slots = g.isolated ? 1 : Math.floor(perNode / cards);
  function layout(replicas: number) {
    const nodes = Math.ceil(replicas / slots);
    return {
      replicas,
      nodes,
      cards: replicas * cards,
      totalConcurrency: replicas * concurrency,
      withinBudget: nodes <= g.budget,
    };
  }
  function size(rate: number) {
    if (!(rate > 0)) return null;
    const count = required / rate;
    const replicas = Math.max(1, Math.ceil(count - Number.EPSILON * count * 2));
    return Number.isSafeInteger(replicas * Math.max(cards, concurrency)) ? layout(replicas) : null;
  }
  const fixedN = g.concurrency && g.concurrency % concurrency === 0 ? g.concurrency / concurrency : 0;
  const need = required * (1 - Number.EPSILON * 2);
  const rate: Support = fixedN * highQps < need ? "miss" : fixedN * lowQps >= need ? "pass" : "unknown";
  const fixed = fixedN
    ? { ...layout(fixedN), lowQps: fixedN * lowQps, highQps: fixedN * highQps, rate }
    : null;
  return {
    fixed,
    exact,
    inputKind: s.inputKind,
    series: s.id,
    source: s.source,
    variant: s.variant,
    model: s.model,
    cardBasis: s.cardBasis,
    cards,
    concurrency,
    requests: n,
    equalArms,
    slots,
    goal: g,
    halfUnit,
    input: s.input,
    output,
    runs,
    required,
    status,
    totalQps,
    lowQps,
    highQps,
    nominal: size(totalQps),
    optimistic: status === "pass" ? size(highQps) : null,
    conservative: status === "pass" ? size(lowQps) : null,
  };
}

export type MeasuredScale = NonNullable<ReturnType<typeof measuredScale>>;
