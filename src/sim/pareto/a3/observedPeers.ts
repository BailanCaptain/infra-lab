import type { BenchmarkPoint, BenchmarkSeries } from "./benchmarks";
import { availableStatistics, type CurveStatistic, sample } from "./curve";

const keys = ["ttftMs", "tpotMs", "outputPerCard"] as const;
type Field = (typeof keys)[number];
function spread(xs: number[]) {
  const sorted = [...xs].sort((a, b) => a - b);
  const i = sorted.length >> 1;
  return {
    low: sorted[0]!,
    high: sorted.at(-1)!,
    middle: sorted.length % 2 ? sorted[i]! : (sorted[i - 1]! + sorted[i]!) / 2,
  };
}
const map = <T>(pick: (key: Field) => T) =>
  Object.fromEntries(keys.map((k) => [k, pick(k)])) as Record<Field, T>;

// No fuzzy join on model names. Only these two archives were reviewed as
// comparable across separate source documents (same lab and load protocol).
function study(s: BenchmarkSeries) {
  return s.source === "glm52-baseline" || s.source === "glm52-matrix" ? "glm52-september" : s.source;
}

function pointGroup(s: BenchmarkSeries, n: number, stat: CurveStatistic) {
  if (
    s.inputKind !== "fixed" ||
    s.input === null ||
    s.output === null ||
    s.outputCap !== undefined ||
    s.cards === null ||
    s.cardBasis === "unknown" ||
    s.window !== "full" ||
    !["mean", "p50", "p90", "p95", "p99", "p95/mean", "p50/mean"].includes(stat) ||
    !availableStatistics(s).includes(stat)
  )
    return;
  const rows = s.points.filter((p) => p.concurrency === n);
  const p = rows[0];
  if (!p || (!p.requests && !p.pairedRequests)) return;
  // Multi-wave summaries do not preserve individual ranges. Their explicitly
  // paired controls (including historical builds) use speculativeComparison.
  if (rows.some((r) => r.speculation)) return;
  const fields = (pt: BenchmarkPoint) => [pt.requests, pt.pairedRequests, pt.requestRate, pt.clientLimit];
  const shape = JSON.stringify(fields(p));
  if (
    rows.some((r) => JSON.stringify(fields(r)) !== shape || r.outputReplicates || r.tailWarning) ||
    (rows.length > 1 && rows.some((r) => !r.repeat))
  )
    return;
  // Both sides of the same upstream table row share the load. #23451
  // prints the already-warm C8 rerun separately, with the same request count.
  const rowKey = s.source === "23451" || p.pairedRequests ? p.line : null;
  const join = JSON.stringify([
    rowKey,
    study(s),
    s.model,
    s.engine,
    s.platform,
    s.quant,
    s.cardBasis,
    s.cards,
    s.input,
    s.output,
    s.prefix,
    s.sharedPrefix,
    s.prefixHit,
    n,
    stat,
    shape,
  ]);
  const samples = rows.map((row) => {
    const m = sample(row, stat, s.statistic);
    return { ...m, outputPerCard: m.outputTps / s.cards! };
  });
  return {
    join,
    side: {
      series: s.id,
      variant: s.variant,
      source: s.source,
      cards: s.cards,
      cardBasis: s.cardBasis,
      rounds: rows.length,
      combinedOnly: !!p.pairedRequests,
      requests: p.requests ?? null,
      launch: s.launch ?? null,
      deployment: s.deployment,
      core: s.core ?? null,
      revision: s.revision ?? null,
      values: map((k) => spread(samples.map((x) => x[k]))),
      medianItlMs: rows.every((r) => r.medianItlMs !== undefined)
        ? spread(rows.map((r) => r.medianItlMs!))
        : null,
    },
  };
}

/** Descriptive contrasts of measured points. Each metric uses the median
 * of its own runs. The extremes span all cross-run combinations, without
 * treating matching run indices as paired observations. Never interpolate. */
export function observedPeers(
  all: readonly BenchmarkSeries[],
  selected: BenchmarkSeries,
  n: number,
  stat: CurveStatistic,
) {
  const base = pointGroup(selected, n, stat);
  if (!base) return;
  const alternatives = all.flatMap((s) => {
    if (s.id === selected.id || study(s) !== study(selected)) return [];
    const arm = pointGroup(s, n, stat);
    if (arm?.join !== base.join) return [];
    return [
      {
        ...arm.side,
        deltaPct: map((key) => {
          const a = base.side.values[key],
            b = arm.side.values[key];
          return {
            low: 100 * (b.low / a.high - 1),
            middle: 100 * (b.middle / a.middle - 1),
            high: 100 * (b.high / a.low - 1),
          };
        }),
      },
    ];
  });
  if (!alternatives.length) return;
  return {
    concurrency: n,
    stat,
    platform: selected.platform,
    input: selected.input,
    output: selected.output,
    unreportedQuantization: selected.quant === "unreported",
    unreportedPrefix: selected.prefix === "unspecified",
    base: base.side,
    alternatives,
  };
}
