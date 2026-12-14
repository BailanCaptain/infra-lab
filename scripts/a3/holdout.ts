import type { BenchmarkCorpus, BenchmarkSeries, MetricVector } from "../../src/sim/pareto/a3/benchmarks";
import { interpolateCurve, sample } from "../../src/sim/pareto/a3/curve";
import {
  calibrationScenario,
  estimateFromAnchors,
  type ForecastMethod,
  type Measurement,
  percentageError,
  repeatFloor,
  withinLimit,
} from "../../src/sim/pareto/a3/forecast";

export type Budget = 3 | 4 | 5;
export type Split = "fixed" | "all";
type DiagnosticMethod = ForecastMethod | "transition";
export interface BlindResult {
  id: string;
  target: number;
  anchors: number[];
  method: DiagnosticMethod;
  supplement?: string;
  statistic: string;
  cards: number | null;
  perCard: { truth: number; estimate: number } | null;
  truth: MetricVector;
  estimate: MetricVector;
  errors: MetricVector;
  pass: boolean;
}
function combinations(values: number[], n: number): number[][] {
  if (!n) return [[]];
  return values.flatMap((v, i) => combinations(values.slice(i + 1), n - 1).map((rest) => [v, ...rest]));
}

/** Always hold both endpoints. No choice depends on observed metrics. */
export function anchorSets(grid: readonly number[], budget: Budget, split: Split): number[][] {
  const c = [...grid].sort((a, b) => a - b);
  if (new Set(c).size !== c.length || c.some((x) => !Number.isSafeInteger(x) || x < 1) || c.length <= budget)
    return [];
  if (split === "all") return combinations(c.slice(1, -1), budget - 2).map((a) => [c[0]!, ...a, c.at(-1)!]);
  if (c.join() === "1,2,4,8,16,32,64")
    return [budget === 3 ? [1, 8, 64] : budget === 4 ? [1, 4, 16, 64] : [1, 4, 8, 32, 64]];
  return [Array.from({ length: budget }, (_, i) => c[Math.round((i * (c.length - 1)) / (budget - 1))]!)];
}
function measure(p: MetricVector): MetricVector {
  return { ttftMs: p.ttftMs, tpotMs: p.tpotMs, outputTps: p.outputTps };
}

export function relatedVariant(data: BenchmarkCorpus, s: BenchmarkSeries) {
  // Paired versions within one experiment only. No other checkpoint, topology,
  // prefix state or unrelated profile is allowed to act as a donor.
  if (s.source !== "22911" && s.source !== "21991") return;
  const arms = data.series.filter(
    (t) =>
      t.source === s.source &&
      t.id !== s.id &&
      t.variant !== s.variant &&
      (s.source === "21991" || t.revision !== s.revision),
  );
  const same = arms.filter(
    (t) =>
      t.core === s.core &&
      t.platform === s.platform &&
      t.engine === s.engine &&
      t.model === s.model &&
      t.quant === s.quant &&
      t.cards === s.cards &&
      t.cardBasis === s.cardBasis &&
      t.input === s.input &&
      t.inputKind === s.inputKind &&
      t.output === s.output &&
      JSON.stringify(t.launch) === JSON.stringify(s.launch) &&
      t.statistic === s.statistic &&
      t.window === s.window &&
      t.prefix === s.prefix &&
      t.prefixHit === s.prefixHit &&
      JSON.stringify(t.deployment) === JSON.stringify(s.deployment) &&
      t.points.map((p) => p.concurrency).join() === s.points.map((p) => p.concurrency).join(),
  );
  return same.length === 1 ? same[0] : undefined;
}

/** Exercise only the same primary curves as the product. Aggregate or
 * unspecified length sweeps may still be compared under diagnostics. */
export function productSweep(s: BenchmarkSeries) {
  return (
    s.window === "full" &&
    s.inputKind === "fixed" &&
    s.output !== null &&
    (s.statistic === "p50" || s.statistic === "mean") &&
    s.points.every((p) => p.requestRate === undefined)
  );
}
/** An experimental median of a capped ramp and two saturation curves.
 * The concurrency scale assumes two competing prompts per DP rank.
 * Keep this separate from the product forecast and score every split. */
export function transitionEstimate(
  anchors: readonly Measurement[],
  target: number,
  dp: number,
  output: number,
) {
  const cycle = estimateFromAnchors(anchors, target, { dp, output }, "cycle");
  const first = anchors.find((p) => p.concurrency === 1)?.ttftMs;
  const high = anchors
    .filter((p) => p.concurrency >= 4 * dp)
    .map((p) => p.ttftMs)
    .sort((a, b) => a - b);
  if (!cycle || anchors.length < 3 || !first || !high.length) return;
  const peak = (high[Math.floor(high.length / 2)]! + high[Math.floor((high.length - 1) / 2)]!) / 2;
  const x = (target - 1) / (2 * dp);
  const smooth = (power: number) => first + ((peak - first) * x ** power) / (1 + x ** power);
  const ttftMs = [Math.min(first * (1 + x), peak), smooth(2), smooth(3)].sort((a, b) => a - b)[1]!;
  // A full measurement window has fill and drain. This inversion is a proxy.
  const tpotMs = ((target * output * 1000) / cycle.outputTps - ttftMs) / (output - 1);
  if (!Number.isFinite(tpotMs) || !(tpotMs > 0)) return;
  return { ttftMs, tpotMs, outputTps: cycle.outputTps };
}
export function summarizeByLoad(rows: readonly BlindResult[]) {
  const targets = [...new Set(rows.map((r) => r.target))].sort((a, b) => a - b);
  return targets.map((target) => ({ target, ...summarize(rows.filter((r) => r.target === target))! }));
}
export function validateSweep(
  data: BenchmarkCorpus,
  s: BenchmarkSeries,
  budget: Budget,
  split: Split,
  method: DiagnosticMethod,
  tail = false,
): BlindResult[] {
  if (s.output === null || s.inputKind === "unreported" || s.statistic.includes("/")) return [];
  if (
    method === "transition" &&
    (tail ||
      s.source !== "22911" ||
      s.input !== 8192 ||
      s.output !== 256 ||
      s.statistic !== "p50" ||
      !s.deployment.mixed?.dp ||
      !productSweep(s))
  )
    return [];
  const prior = method === "residual" || method === "prior" ? relatedVariant(data, s) : undefined;
  if ((method === "residual" || method === "prior") && !prior) return [];
  const byConcurrency = new Map(s.points.map((p) => [p.concurrency, p]));
  const rows: BlindResult[] = [];
  for (const anchors of anchorSets(
    s.points.map((p) => p.concurrency),
    budget,
    split,
  )) {
    const calibration: Measurement[] = anchors.map((concurrency) => ({
      concurrency,
      ...measure(byConcurrency.get(concurrency)!),
    }));
    for (const p of s.points) {
      const target = p.concurrency;
      if (anchors.includes(target)) continue;
      const scenario = calibrationScenario(s, tail);
      // Exercise the shipping interpolation path for eligible service scenarios.
      // Other sweeps (e.g. undisclosed statistics) remain diagnostic-only.
      const eligible = productSweep(s);
      const estimate =
        method === "transition"
          ? transitionEstimate(calibration, target, scenario.dp, s.output)
          : method === "queue" && eligible
            ? interpolateCurve(
                s,
                anchors.map((c) => byConcurrency.get(c)!),
                target,
                tail ? "p95" : s.statistic,
              )
            : estimateFromAnchors(calibration, target, scenario, method, prior?.points);
      if (!estimate) throw Error("不能验证 " + s.id + " C" + target);
      const truth = measure(tail ? sample(p, "p95") : p);
      const errors = percentageError(estimate, truth);
      rows.push({
        id: s.id,
        target,
        anchors,
        method,
        ...(prior ? { supplement: prior.id } : {}),
        statistic: s.statistic,
        cards: s.cards,
        perCard: s.cards
          ? { truth: truth.outputTps / s.cards, estimate: estimate.outputTps / s.cards }
          : null,
        truth,
        estimate,
        errors,
        pass: withinLimit(errors),
      });
    }
  }
  return rows;
}

export function summarize(rows: readonly Pick<BlindResult, "id" | "target" | "errors" | "pass">[]) {
  if (!rows.length) return;
  function score(key: keyof MetricVector) {
    const e = rows.map((r) => r.errors[key]);
    return {
      mean: e.reduce((a, b) => a + b, 0) / e.length,
      worst: Math.max(...e),
      pass: e.filter((x) => x <= 3 + 1e-10).length,
    };
  }
  const unique = new Set(rows.map((r) => r.id + "/" + r.target));
  const failed = new Set(rows.filter((r) => !r.pass).map((r) => r.id + "/" + r.target));
  return {
    rows: rows.length,
    pass: rows.filter((r) => r.pass).length,
    targets: unique.size,
    robust: unique.size - failed.size,
    ttftMs: score("ttftMs"),
    tpotMs: score("tpotMs"),
    outputTps: score("outputTps"),
  };
}
export function repeatability(data: BenchmarkCorpus) {
  return data.series
    .filter(
      (s) =>
        s.points.length >= 2 && s.points.every((p) => p.repeat && p.concurrency === s.points[0]!.concurrency),
    )
    .map((s) => ({ id: s.id, errors: repeatFloor(s.points) }));
}

/** Secondary experiment with latency percentiles. A full-run throughput has
 * no latency percentile and is left unchanged. Do not pool it with P50. */
export function validateP95(
  data: BenchmarkCorpus,
  s: BenchmarkSeries,
  budget: Budget,
  split: Split,
): BlindResult[] {
  if (s.statistic !== "p50" || !s.points.every((p) => p.p95)) return [];
  return validateSweep(data, s, budget, split, "queue", true).map((r) => ({ ...r, statistic: "p95" }));
}

/** This gate must never pass on zero eligible cases, partial metrics, or
 * forecasts using measurements from a paired revision at the query load. */
export function releaseGate(data: BenchmarkCorpus) {
  const cards = data.series.filter((s) => s.platform === "A3" && s.cards !== null);
  const eligible = cards.filter(productSweep);
  const budgets = ([3, 4, 5] as const).map((budget) => {
    const rows = eligible.flatMap((s) => validateSweep(data, s, budget, "all", "queue"));
    const summary = summarize(rows);
    const diagnostic = cards
      .filter((s) => !productSweep(s))
      .flatMap((s) => validateSweep(data, s, budget, "all", "queue"));
    const tail = summarize(eligible.flatMap((s) => validateP95(data, s, budget, "all")));
    return {
      budget,
      diagnosticOnly: summarize(diagnostic),
      historical: summarize([...rows, ...diagnostic]),
      curves: new Set(rows.map((r) => r.id)).size,
      summary,
      tail,
      passed: !!summary && summary.rows === summary.pass && !!tail && tail.rows === tail.pass,
    };
  });
  return {
    limitPercent: 3,
    method: "queue",
    platform: "A3",
    split: "all",
    budgets,
    passed: budgets.every((b) => b.passed),
  };
}
export function outputRepeatability(data: BenchmarkCorpus) {
  return data.series.flatMap((s) =>
    s.points.flatMap((p) => {
      if (!p.outputReplicates) return [];
      const min = Math.min(...p.outputReplicates),
        max = Math.max(...p.outputReplicates);
      return [
        {
          id: s.id,
          concurrency: p.concurrency,
          min,
          max,
          rounds: p.outputReplicates.length,
          worstFloor: (100 * (max - min)) / (max + min),
        },
      ];
    }),
  );
}
