type Percentiles = { p50: number; p95: number };
type Timing = { first: number; next: number; rate: number };
type Revision = { P50: Timing; P95: Timing };
type Target = { first: number; next: number; output: number; qps: number; reserve: number };
type Limit = { first: number; next: number };
// The paired A3 report rounds each observation to two decimal places.
// Keep ambiguity at the SLA threshold, even when the table shows equality.
const resolution = 0.005;
const roundingTolerance = (value: number, target: number, halfUnit: number) =>
  halfUnit > 0 ? 8 * Number.EPSILON * Math.max(1, Math.abs(value), Math.abs(target), halfUnit) : 0;

export interface MarginalSummary {
  mean?: number;
  quantiles: readonly (readonly [number, number])[];
}
export type Support = "pass" | "miss" | "unknown";

/** Sample quantiles use index p(n-1)/100. For a nonnegative sample the
 * number of misses also cannot exceed total latency / threshold. With
 * only a mean the ordinary case is still an unknown tail. */
export function marginalBounds(
  n: number,
  summary: MarginalSummary,
  target: number,
  percentile: number,
  halfUnit: number,
) {
  const { mean, quantiles } = summary;
  if (
    !Number.isSafeInteger(n) ||
    n < 1 ||
    n > Math.floor(Number.MAX_SAFE_INTEGER / 100) ||
    !Number.isFinite(target) ||
    target <= 0 ||
    !Number.isFinite(halfUnit) ||
    halfUnit < 0 ||
    !Number.isFinite(percentile) ||
    percentile <= 0 ||
    percentile > 100 ||
    (mean !== undefined && (!Number.isFinite(mean) || mean <= 0))
  )
    throw Error("无效分位统计");
  let low = 0,
    high = n,
    last = 0,
    previous = 0,
    pass = false,
    miss = false;
  for (const [p, value] of quantiles) {
    if (
      !(
        Number.isFinite(p) &&
        p > last &&
        p <= 100 &&
        Number.isFinite(value) &&
        value > 0 &&
        value >= previous
      )
    )
      throw Error("无效分位统计");
    last = p;
    previous = value;
    const index = (p * (n - 1)) / 100;
    const tol = roundingTolerance(value, target, halfUnit);
    if (value + halfUnit <= target + tol) {
      low = Math.max(low, Math.floor(index) + 1);
      pass ||= p >= percentile;
    }
    if (value - halfUnit > target + tol) {
      high = Math.min(high, Math.ceil(index));
      miss ||= p <= percentile;
    }
  }
  if (mean !== undefined) {
    const meanTol = roundingTolerance(mean, target, halfUnit);
    const bound = (n * Math.max(0, mean + halfUnit - meanTol)) / target;
    if (bound < n) low = Math.max(low, n - Math.floor(bound + 8 * Number.EPSILON * n));
    if (mean - halfUnit > target + meanTol) high = Math.min(high, n - 1);
  }
  const at = (percentile * (n - 1)) / 100;
  pass ||= low > Math.ceil(at);
  miss ||= high <= Math.floor(at);
  if (high < low || (pass && miss)) throw Error("均值和分位数相互冲突");
  const status: Support = pass ? "pass" : miss ? "miss" : "unknown";
  return { low, high, status };
}

export function passedBounds(n: number, percentiles: Percentiles, target: number) {
  const { low, high } = marginalBounds(
    n,
    {
      quantiles: [
        [50, percentiles.p50],
        [95, percentiles.p95],
      ],
    },
    target,
    95,
    resolution,
  );
  return { low, high };
}

export function jointCounts(
  n: number,
  first: { low: number; high: number },
  next: { low: number; high: number },
) {
  return { low: Math.max(0, first.low + next.low - n), high: Math.min(first.high, next.high) };
}

/** One value that was rounded at the report's resolution (0.01 ms for
 * the paired A3 tables). Never apply to unrounded simulation output. */
export function thresholdSupport(value: number, target: number, halfUnit = resolution): Support {
  const tol = roundingTolerance(value, target, halfUnit);
  if (value + halfUnit <= target + tol) return "pass";
  if (value - halfUnit > target + tol) return "miss";
  return "unknown";
}

/** Any explicit miss fails the set. Only an all-pass set passes. */
export function combineSupport(statuses: readonly Support[]): Support {
  if (statuses.includes("miss")) return "miss";
  return statuses.every((s) => s === "pass") ? "pass" : "unknown";
}

/** Both latency targets for one revision at the requested percentile.
 * The other reported quantile may settle a rounded tie (a passing P95
 * implies a passing P50, a failing P50 implies a failing P95). */
export function revisionSupport(n: number, rev: Revision, g: Limit, percentile: "P50" | "P95"): Support {
  const p = percentile === "P95" ? 95 : 50;
  const status = (key: keyof Limit) =>
    marginalBounds(
      n,
      {
        quantiles: [
          [50, rev.P50[key]],
          [95, rev.P95[key]],
        ],
      },
      g[key],
      p,
      resolution,
    ).status;
  return combineSupport([status("first"), status("next")]);
}

/** Assumes equal-sized, successful requests, linear sample quantiles and
 * fixed output. Combine only metrics from the SAME revision and cohort.
 * No independence assumption, repeat pooling or interpolation. */
export function pairedBounds(total: number, a: Revision, b: Revision, g: Target) {
  if (!Number.isSafeInteger(total) || total < 2 || total % 2 !== 0)
    throw Error("两个版本的请求无法按等分假设估计");
  const n = total / 2;
  function arm(rev: Revision) {
    const first = passedBounds(n, { p50: rev.P50.first, p95: rev.P95.first }, g.first);
    const next = passedBounds(n, { p50: rev.P50.next, p95: rev.P95.next }, g.next);
    const { low, high } = jointCounts(n, first, next);
    return {
      first,
      next,
      low,
      high,
      lowQps: ((low / n) * (rev.P50.rate - resolution)) / g.output,
      highQps: ((high / n) * (rev.P50.rate + resolution)) / g.output,
    };
  }
  const base = arm(a),
    fused = arm(b);
  // A deployment required to work with either revision is limited by
  // the slower one. Never combine the latency from A with the rate from B.
  const lowQps = Math.min(base.lowQps, fused.lowQps),
    highQps = Math.min(base.highQps, fused.highQps);
  const need = g.qps / (1 - g.reserve / 100);
  function count(rate: number) {
    if (rate <= 0) return null;
    const n = need / rate;
    return Math.max(1, Math.ceil(n - Number.EPSILON * n * 2));
  }
  return {
    assumedPerArm: n,
    base,
    fused,
    lowQps,
    highQps,
    minReplicas: count(highQps),
    conservativeReplicas: count(lowQps),
  };
}
