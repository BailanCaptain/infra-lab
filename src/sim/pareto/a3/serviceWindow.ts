import { describe } from "./events";

type Distribution = NonNullable<ReturnType<typeof describe>>;
type Window = {
  requests: readonly { clientWaitMs: number; ttftMs: number; tpotMs: number | null }[];
  elapsedMs: number;
  ttftMs: Distribution;
  tpotMs: Distribution | null;
};
type Targets = { first: number; next: number; percentile: "P50" | "P95" };
export type Demand = Targets & { budget: number; qps: number; reserve: number };
export type Arrival = "burst" | "target" | "trace";

/** In a closed loop the next request starts when a client is free. For a
 * specified arrival process, ignoring the wait for a client can make an
 * overloaded service look healthy. Add it before computing the quantile. */
export function latencyWindow(r: Window, fromArrival: boolean) {
  const timings = new Float64Array(r.requests.length * 2);
  const first = fromArrival ? new Array<number>(r.requests.length) : undefined;
  for (const [i, x] of r.requests.entries()) {
    const f = x.ttftMs + (fromArrival ? x.clientWaitMs : 0);
    if (first) first[i] = f;
    timings[i * 2] = f;
    // A one-token response has no inter-token constraint. Exclude it
    // from the TPOT distribution, but count it towards goodput.
    timings[i * 2 + 1] = x.tpotMs ?? 0;
  }
  return { timings, elapsedMs: r.elapsedMs, ttftMs: first ? describe(first)! : r.ttftMs, tpotMs: r.tpotMs };
}
type Profile = ReturnType<typeof latencyWindow>;

export function countLatency(timings: Float64Array, first: number, next: number) {
  let firstOnly = 0,
    nextOnly = 0,
    both = 0;
  for (let i = 0; i < timings.length; i += 2) {
    const late = timings[i]! > first;
    if (timings[i + 1]! > next) {
      if (late) both++;
      else nextOnly++;
    } else if (late) firstOnly++;
  }
  const total = timings.length / 2;
  return { total, pass: total - firstOnly - nextOnly - both, firstOnly, nextOnly, both };
}

/** Marginal percentile objectives and the observed joint success rate are
 * different. Neither can be reconstructed from the other. */
export function scoreService(t: Profile, g: Targets) {
  const counts = countLatency(t.timings, g.first, g.next);
  const stat = g.percentile === "P95" ? "p95" : "p50";
  return scoreWindow(counts, t.ttftMs[stat], t.tpotMs?.[stat] ?? null, t.elapsedMs, g);
}

export function scoreWindow(
  counts: ReturnType<typeof countLatency>,
  firstMs: number,
  nextMs: number | null,
  elapsedMs: number,
  g: Targets,
) {
  return {
    ...counts,
    firstMs,
    nextMs,
    goodQps: (1000 * counts.pass) / elapsedMs,
    meetsLatency: firstMs <= g.first && (nextMs === null || nextMs <= g.next),
  };
}

type Scenario = { P: number; D: number; nodes: number; cards: number; profile: Profile };
interface Sensitivity {
  ratio: number;
  payloadGiBps: number;
  scenarios: readonly Scenario[];
}
type Choice = "prefill" | "decode" | "current" | null;
export type ScaleReason =
  | "over-budget"
  | "no-room"
  | "latency"
  | "sufficient"
  | "served"
  | "no-gain"
  | "reaches-rate"
  | "improve"
  | "more-served";
const atLeast = (a: number, b: number) => a >= b - 8 * Number.EPSILON * Math.max(a, b);

/** Compare only the current layout and one-instance additions. Demand
 * capped by planned arrivals cannot certify throughput headroom. With
 * that workload, count rescued requests instead of rewarding a faster
 * drain of the final batch. Always keep the raw alternatives visible. */
function choose(group: Sensitivity, g: Demand, arrival: Arrival) {
  const requiredQps = arrival === "burst" ? g.qps / (1 - g.reserve / 100) : null;
  const scenarios = group.scenarios.map(({ P, D, nodes, cards, profile }) => ({
    P,
    D,
    nodes,
    cards,
    withinBudget: nodes <= g.budget,
    score: scoreService(profile, g),
  }));
  const current = scenarios[0]!;
  function result(reason: ScaleReason, selected: typeof current | null = null) {
    const choice: Choice = !selected
      ? null
      : selected === current
        ? "current"
        : selected.P > current.P
          ? "prefill"
          : "decode";
    return {
      ratio: group.ratio,
      payloadGiBps: group.payloadGiBps,
      scenarios,
      requiredQps,
      reason,
      choice,
      selected,
    };
  }
  if (!current.withinBudget) return result("over-budget");
  const available = scenarios.filter((r) => r.withinBudget);
  const eligible = available.filter((r) => r.score.meetsLatency && r.score.pass > 0);
  const reaches = (r: typeof current) =>
    requiredQps === null ? r.score.pass === r.score.total : atLeast(r.score.goodQps, requiredQps);
  if (eligible.includes(current) && reaches(current))
    return result(requiredQps === null ? "served" : "sufficient", current);
  if (available.length === 1) return result("no-room");
  if (!eligible.length) return result("latency");
  const value = (r: typeof current) =>
    requiredQps === null ? r.score.pass : Math.min(requiredQps, r.score.goodQps);
  const best = eligible.sort((a, b) => {
    const x = value(a),
      y = value(b);
    return atLeast(x, y) && atLeast(y, x)
      ? a.nodes - b.nodes || a.cards - b.cards || b.score.goodQps - a.score.goodQps
      : y - x;
  })[0]!;
  if (best === current) return result("no-gain", current);
  if (requiredQps === null) return result("more-served", best);
  return result(reaches(best) ? "reaches-rate" : "improve", best);
}

export function assessScale(sensitivity: readonly Sensitivity[], g: Demand, arrival: Arrival) {
  const groups = sensitivity.map((x) => choose(x, g, arrival));
  const agreement =
    groups.length < 2 ? "single" : groups.every((x) => x.choice === groups[0]!.choice) ? "same" : "changes";
  return {
    groups,
    agreement,
    fromArrival: arrival !== "burst",
    percentile: g.percentile,
    first: g.first,
    next: g.next,
  };
}
