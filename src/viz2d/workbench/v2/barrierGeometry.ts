/** Quantize once in ns. A rank's slack is the difference, never another
 * rounded duration added onto the measured layer clock. */
export function barrierGeometry(computeNs: readonly number[], height: number) {
  const limit = Math.max(0, ...computeNs);
  return computeNs.map((compute, i) => {
    const filled = limit > 0 ? (height * compute) / limit : 0;
    return { i, compute, wait: limit - compute, limit, filled, empty: height - filled };
  });
}

// Round the shared line once. Derive visible slack from the two visible endpoints.
export function barrierLabels(computeNs: number, limitNs: number) {
  const digits = limitNs < 100000 ? 3 : 2;
  const factor = 10 ** digits;
  const units = Math.round((limitNs * factor) / 1e6);
  const busy = Math.round((computeNs * factor) / 1e6);
  const fmt = (n: number) => (n / factor).toFixed(digits);
  return { compute: fmt(busy), wait: fmt(units - busy), limit: fmt(units) };
}
