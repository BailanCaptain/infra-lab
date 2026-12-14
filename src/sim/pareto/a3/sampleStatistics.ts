/** Linear interpolation on a nonempty sample sorted in ascending order. */
export function sortedPercentile(xs: readonly number[], q: number) {
  if (!xs.length || !(q >= 0 && q <= 1)) throw Error("无效的分位数或空样本");
  const i = q * (xs.length - 1),
    a = Math.floor(i);
  return xs[a]! + (xs[Math.ceil(i)]! - xs[a]!) * (i - a);
}
export function describe(xs: number[]) {
  if (!xs.length) return null;
  xs.sort((a, b) => a - b);
  const percentile = (q: number) => sortedPercentile(xs, q);
  return {
    mean: xs.reduce((a, b) => a + b, 0) / xs.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
  };
}

export type TimingPair = [ttftMs: number, tpotMs: number];

/** Project only numeric request timings. Sort private copies by metric so
 * requests stay paired for joint SLA counts and preserve their source order. */
export function sampleMetrics(rows: readonly TimingPair[]) {
  if (
    !rows.length ||
    !rows.every((r) => Array.isArray(r) && r.length === 2 && r.every((x) => Number.isFinite(x) && x > 0))
  )
    throw Error("逐请求时延无效");
  const stats = (xs: number[]) => ({ ...describe(xs)!, p90: sortedPercentile(xs, 0.9) });
  const first = stats(rows.map((r) => r[0])),
    next = stats(rows.map((r) => r[1]));
  const metric = (k: keyof typeof first) => ({ ttftMs: first[k], tpotMs: next[k] });
  return {
    mean: metric("mean"),
    p50: metric("p50"),
    p90: metric("p90"),
    p95: metric("p95"),
    p99: metric("p99"),
  };
}
