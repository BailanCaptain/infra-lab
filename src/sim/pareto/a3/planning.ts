import { getAscendCalcCard, getCardMaxRanksPerNode } from "../../modelspec/deployCards";
import { publicModelName } from "../../modelspec/publicIdentity";
import type { BenchmarkCorpus, BenchmarkPoint, BenchmarkSeries } from "./benchmarks";
import { tryGetCorpus } from "./corpus";
import { interpolateCurve } from "./curve";
import { combineSupport, pairedBounds, revisionSupport, type Support, thresholdSupport } from "./jointBounds";

export { publicModelName };

export const SOURCE = "https://github.com/vllm-project/vllm-ascend/pull/22911";
export const models = {
  qwen: {
    id: "qwen3.5-397b-a17b",
    name: "Qwen3.5-397B-A17B",
    quant: "W4A8",
    tp: 4,
    dp: 2,
    versions: ["8120485", "b384484"],
    limit: 262144,
  },
  glm: {
    id: "glm-5-3-flash",
    name: "GLM-5.3-Flash",
    quant: "W8A8",
    tp: 16,
    dp: 1,
    versions: ["0919d5906", "47572362f"],
    limit: 262144,
  },
  deepseek: {
    id: "deepseek-v3.2",
    name: "DeepSeek-V3.2",
    quant: "W8A8",
    tp: 16,
    dp: 1,
    versions: null,
    limit: 163840,
  },
} as const;
export const devices = { "a3-die64g": "Atlas A3", "a2-64g": "910B · 64G", "950dt-128g": "950DT · A5" };
export interface Goal {
  model: keyof typeof models;
  device: keyof typeof devices;
  input: number;
  output: number;
  qps: number;
  reserve: number;
  budget: number;
  first: number;
  next: number;
  percentile: "P50" | "P95";
  isolated: boolean;
}
export const example: Goal = {
  model: "qwen",
  device: "a3-die64g",
  input: 8192,
  output: 256,
  qps: 4,
  reserve: 20,
  budget: 3,
  first: 6000,
  next: 60,
  percentile: "P95",
  isolated: false,
};

type Timing = { first: number; next: number; rate: number };
type Sample = { P50: Timing; P95: Timing };
type Pair = { pairedRequests: number; concurrency: number; base: Sample; fused: Sample };

/** Both revisions, both latencies. The report rounds to 0.01 ms, so a
 * value within half a unit of the target stays undecided. */
function pairSupport(p: Pair, g: Pick<Goal, "first" | "next" | "percentile">): Support {
  const n = p.pairedRequests / 2;
  return combineSupport([
    revisionSupport(n, p.base, g, g.percentile),
    revisionSupport(n, p.fused, g, g.percentile),
  ]);
}

// Only pair the original A3 arms. The same PR contains 950DT measurements
// at identical sequence lengths, with different weights and topology.
function loadPairs(data: BenchmarkCorpus) {
  const pairs = new Map<string, { arms: BenchmarkSeries[]; rows: Pair[] }>();
  const timing = (p: BenchmarkPoint): Sample => {
    if (!p.p95) throw Error("原表缺少 P95");
    return {
      P50: { first: p.ttftMs, next: p.tpotMs, rate: p.outputTps },
      P95: { first: p.p95.ttftMs, next: p.p95.tpotMs, rate: p.outputTps },
    };
  };
  for (const key of ["glm", "qwen"] as const)
    for (const input of [8192, 131072]) {
      const model = models[key];
      const rows = data.series.filter(
        (s) =>
          s.source === "22911" &&
          s.platform === "A3" &&
          s.input === input &&
          s.output === 256 &&
          s.model === model.name &&
          s.quant === model.quant &&
          s.statistic === "p50" &&
          s.inputKind === "fixed" &&
          s.deployment.mixed?.tp === model.tp &&
          s.deployment.mixed.dp === model.dp &&
          s.cards === (model.tp * model.dp) / 2,
      );
      const arm = (i: number) => {
        const s = rows.find((s) => s.revision?.startsWith(model.versions[i]!));
        const grid = input === 8192 ? "1,2,4,8,16,32,64" : "1,2,4";
        if (
          !s ||
          s.points
            .map((p) => p.concurrency)
            .sort((a, b) => a - b)
            .join() !== grid
        )
          throw Error("A3 实测曲线不完整 " + key);
        return s;
      };
      const base = arm(0),
        fused = arm(1);
      const other = new Map(fused.points.map((p) => [p.concurrency, p]));
      for (const p of base.points)
        if (!p.pairedRequests || p.pairedRequests !== other.get(p.concurrency)?.pairedRequests)
          throw Error("两版合计请求数不一致");
      pairs.set(key + input, {
        arms: [base, fused],
        rows: base.points
          .map((p) => ({
            concurrency: p.concurrency,
            pairedRequests: p.pairedRequests!,
            base: timing(p),
            fused: timing(other.get(p.concurrency)!),
          }))
          .sort((a, b) => a.concurrency - b.concurrency),
      });
    }
  return pairs;
}
const EMPTY_PAIRS: ReadonlyMap<string, { arms: BenchmarkSeries[]; rows: Pair[] }> = new Map();
let cachedCorpusRef: BenchmarkCorpus | null = null;
let cachedPairs: Map<string, { arms: BenchmarkSeries[]; rows: Pair[] }> | null = null;

function getPairs(): ReadonlyMap<string, { arms: BenchmarkSeries[]; rows: Pair[] }> {
  const live = tryGetCorpus();
  if (!live) return EMPTY_PAIRS;
  if (live === cachedCorpusRef && cachedPairs) return cachedPairs;
  cachedPairs = loadPairs(live);
  cachedCorpusRef = live;
  return cachedPairs;
}

export function planCapacity(g: Goal & { concurrency?: number }) {
  if (
    !Object.hasOwn(models, g.model) ||
    !Object.hasOwn(devices, g.device) ||
    !["P50", "P95"].includes(g.percentile) ||
    ![g.input, g.output, g.budget].every((n) => Number.isSafeInteger(n) && n >= 1) ||
    g.budget > 100000 ||
    ![g.qps, g.first, g.next].every((n) => Number.isFinite(n) && n >= 0.001 && n <= 1e7) ||
    !Number.isFinite(g.reserve) ||
    g.reserve < 0 ||
    g.reserve > 90
  )
    return null;
  const clients = g.concurrency;
  if (clients !== undefined && (!Number.isSafeInteger(clients) || clients < 1 || clients > 65536))
    return null;
  const model = models[g.model];
  if (g.input + g.output > model.limit) return null;
  const perNode = getCardMaxRanksPerNode(g.device) / getAscendCalcCard(g.device).diesPerPhysicalCard;
  const demand = g.qps * g.output,
    usable = (100 - g.reserve) / 100;
  const required = demand / usable;

  const samples =
    g.device === "a3-die64g" && g.output === 256 ? getPairs().get(g.model + g.input)?.rows : undefined;
  const groupCards = (model.tp * model.dp) / getAscendCalcCard(g.device).diesPerPhysicalCard;
  const slots = samples && g.isolated ? 1 : Math.floor(perNode / groupCards);
  const availableCards = g.budget * (samples ? slots * groupCards : perNode);
  const floorRate = required / availableCards;
  const rows = (samples ?? []).map((s) => {
    const base = s.base[g.percentile],
      fused = s.fused[g.percentile];
    const first = Math.max(base.first, fused.first),
      next = Math.max(base.next, fused.next);
    const rate = Math.min(base.rate, fused.rate);
    // Avoid an extra replica when an exact boundary differs by one floating point unit.
    const count = required / rate;
    const replicas = Math.ceil(count - Number.EPSILON * count * 2);
    const budgetCapacity = (g.budget * slots * rate * usable) / g.output;
    const activeCards = groupCards * replicas;
    const nodes = Math.ceil(replicas / slots);
    // Only a decided pass is feasible. An undecided tie stays visible but
    // is never selected automatically as a proven operating point.
    const support = pairSupport(s, g);
    const meets = support === "pass";
    return {
      concurrency: s.concurrency,
      base,
      fused,
      first,
      next,
      rate,
      perCard: rate / groupCards,
      joint: pairedBounds(s.pairedRequests, s.base, s.fused, g),
      support,
      meets,
      replicas,
      activeCards,
      nodes,
      budgetCapacity,
      capacity: (replicas * rate * usable) / g.output,
    };
  });
  const feasible = rows.filter((r) => r.meets);
  const best = feasible.sort(
    (a, b) => a.nodes - b.nodes || a.activeCards - b.activeCards || b.rate - a.rate,
  )[0];
  const bestJoint = feasible
    .filter((r) => r.joint.conservativeReplicas !== null)
    .sort(
      (a, b) =>
        a.joint.conservativeReplicas! - b.joint.conservativeReplicas! || b.joint.lowQps - a.joint.lowQps,
    )[0];
  // A historical optimum may require many more clients than the service has.
  // Only evaluate equal client splits at published points. Adding replicas
  // without adding clients does not preserve the per-replica service rate.
  function fixedSplit(cap: number) {
    const targetQps = g.qps / usable;
    const candidates = rows.flatMap(({ concurrency, meets, joint, support }) => {
      const replicas = cap / concurrency;
      if (!Number.isInteger(replicas) || replicas > slots * g.budget) return [];
      const { lowQps, highQps, conservativeReplicas, minReplicas } = joint;
      const mayReachRate = minReplicas !== null && replicas >= minReplicas;
      return [
        {
          replicas,
          concurrency,
          nodes: Math.ceil(replicas / slots),
          cards: replicas * groupCards,
          support,
          meets,
          lowQps: replicas * lowQps,
          highQps: replicas * highQps,
          covers: meets && conservativeReplicas !== null && replicas >= conservativeReplicas,
          possible: meets && mayReachRate,
          mayReachRate,
        },
      ];
    });
    const passing = candidates.filter((r) => r.meets);
    const hasUnknown = candidates.some((r) => r.support === "unknown");
    const unknownMayReach = candidates.some((r) => r.support === "unknown" && r.mayReachRate);
    const best = passing.sort((a, b) => b.lowQps - a.lowQps || a.replicas - b.replicas)[0] ?? null;
    return {
      cap,
      targetQps,
      rows: candidates,
      best,
      hasUnknown,
      underTarget: passing.length > 0 && !passing.some((r) => r.possible) && !unknownMayReach,
    };
  }
  const fixed = clients !== undefined && rows.length > 0 ? fixedSplit(clients) : null;
  return {
    rows,
    best,
    bestJoint,
    fixed,
    perNode,
    demand,
    required,
    floorRate,
    groupCards,
    slots,
    availableCards,
  };
}

/** Historical contrast only. Each revision uses its own curve. Require
 * adjacent observations on both sides of an interpolated point and never
 * turn separate aggregate percentiles into joint request-level goodput. */
export function pairedQuota(g: Goal, concurrency: number) {
  if (g.device !== "a3-die64g" || g.output !== 256 || !Number.isSafeInteger(concurrency) || concurrency < 1)
    return null;
  const pair = getPairs().get(g.model + g.input);
  if (!pair) return null;
  const row = (p: Pair) => {
    const a = p.base[g.percentile],
      b = p.fused[g.percentile];
    return {
      concurrency: p.concurrency,
      first: Math.max(a.first, b.first),
      next: Math.max(a.next, b.next),
      rate: Math.min(a.rate, b.rate),
    };
  };
  const exact = pair.rows.find((r) => r.concurrency === concurrency);
  const before = pair.rows.filter((r) => r.concurrency < concurrency).at(-1);
  const after = pair.rows.find((r) => r.concurrency > concurrency);
  const nearby = exact ? [row(exact)] : [...(before ? [row(before)] : []), ...(after ? [row(after)] : [])];
  if (exact)
    return {
      kind: "measured" as const,
      value: row(exact),
      nearby,
      support: pairSupport(exact, g),
      joint: pairedBounds(exact.pairedRequests, exact.base, exact.fused, g),
    };
  if (!before || !after) return { kind: "outside" as const, value: null, nearby, support: null, joint: null };
  const [a, b] = pair.arms.map((s) =>
    interpolateCurve(s, s.points, concurrency, g.percentile === "P95" ? "p95" : "p50"),
  );
  if (!a || !b) return { kind: "unavailable" as const, value: null, nearby, support: null, joint: null };
  const value = {
    concurrency,
    first: Math.max(a.ttftMs, b.ttftMs),
    next: Math.max(a.tpotMs, b.tpotMs),
    rate: Math.min(a.outputTps, b.outputTps),
  };
  // A convex combination of rounded values carries at most the same
  // half-unit error, so the same tie band applies.
  const support = combineSupport([
    thresholdSupport(value.first, g.first),
    thresholdSupport(value.next, g.next),
  ]);
  return { kind: "interpolated" as const, value, nearby, support, joint: null };
}
