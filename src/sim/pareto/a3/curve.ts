import {
  type BenchmarkPoint,
  type BenchmarkSeries,
  type LatencyStatistic,
  type MetricVector,
  outputPerCard,
} from "./benchmarks";
import {
  calibrationScenario,
  estimateFromAnchors,
  type Measurement,
  percentageError,
  withinLimit,
} from "./forecast";

export type CurveStatistic = LatencyStatistic | "p90" | "p95" | "p99";
type CurvePoint = Omit<BenchmarkPoint, "line">;
const metrics = ["ttftMs", "tpotMs", "outputTps"] as const;
const mapMetrics = (f: (key: keyof MetricVector) => number): MetricVector => ({
  ttftMs: f("ttftMs"),
  tpotMs: f("tpotMs"),
  outputTps: f("outputTps"),
});
export function sample(p: CurvePoint, statistic: CurveStatistic, primary?: LatencyStatistic): Measurement {
  const latency =
    statistic === primary
      ? p
      : statistic === "p99"
        ? p.p99
        : statistic === "p95"
          ? p.p95
          : statistic === "p90"
            ? p.p90
            : statistic === "p50"
              ? (p.p50 ?? (primary === undefined ? p : undefined))
              : p;
  if (!latency) throw Error("缺少 " + statistic + " 实测");
  return {
    concurrency: p.concurrency,
    ttftMs: latency.ttftMs,
    tpotMs: latency.tpotMs,
    outputTps: p.outputTps,
  };
}
export function availableStatistics(
  s: Pick<BenchmarkSeries, "statistic"> & { points: readonly CurvePoint[] },
): CurveStatistic[] {
  const stats: CurveStatistic[] = [s.statistic];
  if (s.statistic === "mean" && s.points.every((p) => !!p.p50)) stats.push("p50");
  if (s.points.every((p) => !!p.p90)) stats.push("p90");
  if (s.points.every((p) => !!p.p95)) stats.push("p95");
  if (s.points.every((p) => !!p.p99)) stats.push("p99");
  return stats;
}

/** Preserve each observation in the corpus. Only complete matched sets
 * of closed-loop repeats share a curve. The independent medians are
 * interpolation inputs and do not describe any one observed request. */
export function trialGrid(s: BenchmarkSeries) {
  const groups = new Map<number, BenchmarkPoint[]>();
  for (const r of s.points) {
    const level = groups.get(r.concurrency) ?? [];
    level.push(r);
    groups.set(r.concurrency, level);
  }
  const sorted = [...groups.keys()].sort((a, b) => a - b);
  if (sorted.length === s.points.length)
    return { rounds: 1, points: sorted.map((c) => groups.get(c)![0]!) as CurvePoint[] };
  if (!sorted.length || s.inputKind !== "fixed" || s.window !== "full" || s.prefix === "primed") return;
  const codes = (a: BenchmarkPoint[]) =>
    a
      .map((p) => p.repeat)
      .sort((a, b) => a! - b!)
      .join();
  const first = groups.get(sorted[0]!)!;
  const expected = codes(first);
  const points: CurvePoint[] = [];
  for (const concurrency of sorted) {
    const rows = groups.get(concurrency)!;
    const requests = rows[0]!.requests;
    if (
      !requests ||
      rows.length !== first.length ||
      codes(rows) !== expected ||
      new Set(rows.map((x) => x.repeat)).size !== rows.length ||
      rows.some(
        (p) =>
          !p.repeat ||
          p.requests !== requests ||
          p.requestRate !== undefined ||
          p.actualConcurrency !== undefined ||
          p.outputReplicates,
      )
    )
      return;
    const mid = (xs: number[]) => {
      xs.sort((a, b) => a - b);
      return (xs[Math.floor((xs.length - 1) / 2)]! + xs[Math.floor(xs.length / 2)]!) / 2;
    };
    const center: CurvePoint = { concurrency, requests, ...mapMetrics((k) => mid(rows.map((x) => x[k]))) };
    for (const stat of ["p50", "p90", "p95", "p99"] as const)
      if (rows.every((p) => p[stat]))
        center[stat] = {
          ttftMs: mid(rows.map((p) => p[stat]!.ttftMs)),
          tpotMs: mid(rows.map((p) => p[stat]!.tpotMs)),
        };
    points.push(center);
  }
  return { rounds: first.length, points };
}

/** A finite, always-busy closed-loop run of N requests starts C at once.
 * Request i is admitted in wave ceil(i / slots) and was issued when i-C
 * finished. Summing the differences cancels all but the last C terms.
 * Equal-length jobs, FIFO and perfectly balanced DP are approximations.
 * Never use this mean identity to adjust a latency percentile. */
function meanWaveDelay(c: number, slots: number, n: number) {
  const sum = (count: number) => {
    const waves = Math.floor(count / slots);
    return (waves + 1) * (count - (waves * slots) / 2);
  };
  return (sum(n) - sum(n - c)) / n - 1;
}

function finiteQueue(
  s: BenchmarkSeries,
  anchors: readonly CurvePoint[],
  c: number,
  baseline: MetricVector,
): MetricVector {
  const dp = s.deployment.mixed?.dp;
  const max = s.launch?.maxSeqs;
  if (
    s.output === null ||
    !dp ||
    !max ||
    s.engine !== "vllm-ascend" ||
    s.statistic !== "mean" ||
    s.prefix === "primed"
  )
    return baseline;
  const slots = dp * max;
  const order = [...anchors].sort((a, b) => a.concurrency - b.concurrency);
  const index = order.findIndex((p) => p.concurrency > c);
  const l = order[index - 1],
    r = order[index];
  if (!l || !r || l.concurrency >= slots || r.concurrency <= slots || !r.requests) return baseline;
  const rounds = r.requests / r.concurrency;
  if (
    !Number.isSafeInteger(rounds) ||
    rounds < 1 ||
    anchors.some(
      (p) =>
        p.requests !== rounds * p.concurrency ||
        p.requestRate !== undefined ||
        p.actualConcurrency !== undefined,
    )
  )
    return baseline;
  const delay = meanWaveDelay(r.concurrency, slots, r.requests);
  if (!(delay > 0)) return baseline;
  // Infer TTFT before queuing by removing the waiting waves. With two
  // congested anchors, their slope also identifies the service duration.
  const tail = order[index + 1];
  const more = tail?.requests ? meanWaveDelay(tail.concurrency, slots, tail.requests) : 0;
  const decode = (s.output - 1) * r.tpotMs;
  const service = tail && more > delay ? (tail.ttftMs - r.ttftMs) / (more - delay) : 0;
  const zero = service > decode ? r.ttftMs - service * delay : (r.ttftMs - decode * delay) / (1 + delay);
  const first = Math.max(l.ttftMs, Math.min(zero, r.ttftMs));
  const piece = (a: number, b: number, knee: number) =>
    c <= slots
      ? a + ((knee - a) * (c - l.concurrency)) / (slots - l.concurrency)
      : knee + ((b - knee) * (c - slots)) / (r.concurrency - slots);
  const ttftMs = piece(l.ttftMs, r.ttftMs, first);
  const tpotMs = piece(l.tpotMs, r.tpotMs, r.tpotMs);
  // C / rate includes fill and drain. It cannot be less than the mean
  // residence divided by output tokens for this same wall-clock window.
  const cycle = piece(
    l.concurrency / l.outputTps,
    r.concurrency / r.outputTps,
    Math.max(slots / r.outputTps, (first + decode) / (1000 * s.output)),
  );
  const outputTps = c / Math.max(cycle, (ttftMs + (s.output - 1) * tpotMs) / (1000 * s.output));
  return { ttftMs, tpotMs, outputTps };
}

/** The kernel sees only calibration rows. For tail predictions a measured P50
 * at the query load is as off limits as a P95 at that load. */
export function interpolateCurve(
  s: BenchmarkSeries,
  anchors: readonly CurvePoint[],
  concurrency: number,
  statistic: CurveStatistic,
) {
  if (
    s.output === null ||
    s.statistic === "p95" ||
    anchors.length < 3 ||
    !["mean", "p50", "p90", "p95", "p99"].includes(statistic) ||
    anchors.some((p) => p.requestRate !== undefined) ||
    s.window !== "full" ||
    s.inputKind !== "fixed" ||
    !availableStatistics({ ...s, points: [...anchors] }).includes(statistic)
  )
    return;
  const fitFromAnchors = (stat: CurveStatistic) =>
    estimateFromAnchors(
      anchors.map((p) => sample(p, stat, s.statistic)),
      concurrency,
      calibrationScenario(s, stat === "p95" || stat === "p90" || stat === "p99"),
      "queue",
    );
  const value = fitFromAnchors(statistic);
  if (!value) return;
  if (statistic === "mean") return finiteQueue(s, anchors, concurrency, value);
  if (s.statistic === "mean") {
    const avg = fitFromAnchors("mean");
    if (!avg) return;
    value.outputTps = finiteQueue(s, anchors, concurrency, avg).outputTps;
  }
  if (statistic !== "p95" && statistic !== "p90" && statistic !== "p99") return value;
  if (s.statistic !== "p50" && !anchors.every((p) => p.p50)) return value;
  const median = fitFromAnchors("p50");
  if (!median) return;
  return {
    ...value,
    ttftMs: Math.max(median.ttftMs, value.ttftMs),
    tpotMs: Math.max(median.tpotMs, value.tpotMs),
  };
}

/** Leave out one interior level at a time. This is observed interpolation
 * sensitivity on this curve, not a confidence interval or a general error bound. */
export function auditCurve(s: BenchmarkSeries, statistic: CurveStatistic) {
  if (!availableStatistics(s).includes(statistic)) return;
  const grid = trialGrid(s);
  if (!grid || grid.points.length < 4) return;
  const { points, rounds } = grid;
  const tests = points.slice(1, -1).flatMap((p) => {
    const prediction = interpolateCurve(
      s,
      points.filter((x) => x !== p),
      p.concurrency,
      statistic,
    );
    if (!prediction) return [];
    const truth = sample(p, statistic, s.statistic);
    const errors = percentageError(prediction, truth);
    const observed = s.points
      .filter((r) => r.concurrency === p.concurrency)
      .map((r) => sample(r, statistic, s.statistic));
    const allPass = observed.every((y) => withinLimit(percentageError(prediction, y)));
    return [
      { concurrency: p.concurrency, truth, prediction, errors, pass: withinLimit(errors), allPass, observed },
    ];
  });
  if (tests.length !== points.length - 2) return;
  const mean = mapMetrics((k) => tests.reduce((n, t) => n + t.errors[k], 0) / tests.length);
  const worst = mapMetrics((k) => Math.max(...tests.map((t) => t.errors[k])));
  const factor = mapMetrics((k) =>
    Math.max(
      ...tests.flatMap((t) =>
        t.observed.map((actual) => Math.max(t.prediction[k] / actual[k], actual[k] / t.prediction[k])),
      ),
    ),
  );
  return {
    tests,
    rounds,
    allRounds: tests.filter((t) => t.allPass).length,
    mean,
    worst,
    factor,
    pass: tests.filter((t) => t.pass).length,
    count: tests.length,
  };
}

export function queryCurve(s: BenchmarkSeries, concurrency: number, statistic: CurveStatistic) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw Error("并发需为正整数");
  if (!availableStatistics(s).includes(statistic))
    return { kind: "unavailable" as const, reason: "未披露所选时延统计口径" };
  const recorded = s.points.filter((p) => p.concurrency === concurrency);
  if (recorded.length) {
    const observations = recorded.map((p) => ({
      ...sample(p, statistic, s.statistic),
      line: p.line,
      repeat: p.repeat,
      ttftP95Ms: p.ttftP95Ms,
      attempt: p.attempt,
      tailWarning: p.tailWarning,
      queueMeanMs: p.queueMeanMs,
      acceptedLength: p.acceptedLength,
      speculation: p.speculation,
      requests: p.requests,
      clientLimit: p.clientLimit,
      requestRate: p.requestRate,
      actualConcurrency: p.actualConcurrency,
      steadyRequests: p.steadyRequests,
      outputPerCard: outputPerCard(s, p),
      outputReplicates: p.outputReplicates,
      outputSelection: p.outputSelection,
    }));
    return { kind: "observed" as const, observations };
  }
  const levels = trialGrid(s);
  if (!levels) return { kind: "unavailable" as const, reason: "各档复测或请求条件不一致" };
  const grid = levels.points.map((p) => p.concurrency);
  if (concurrency < grid[0]! || concurrency > grid.at(-1)!)
    return { kind: "unavailable" as const, reason: "超出实测并发范围" };
  const estimate = interpolateCurve(s, levels.points, concurrency, statistic);
  if (!estimate) return { kind: "unavailable" as const, reason: "缺少同一口径的三档定长、全程实测" };
  const audit = auditCurve(s, statistic);
  const bands = audit ? mapMetrics((k) => estimate[k] / audit.factor[k]) : null;
  const high = audit ? mapMetrics((k) => estimate[k] * audit.factor[k]) : null;
  const stress =
    bands && high && metrics.every((k) => Number.isFinite(high[k]))
      ? {
          low: bands,
          high,
          perCard:
            s.cards === null ? null : { low: bands.outputTps / s.cards, high: high.outputTps / s.cards },
        }
      : null;
  return {
    kind: "interpolated" as const,
    estimate,
    outputPerCard: outputPerCard(s, estimate),
    anchors: grid,
    rounds: levels.rounds,
    audit,
    stress,
  };
}
