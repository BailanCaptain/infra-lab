/** Uniform, independent top-k sets, sampled without replacement within
 * each token. This is a sensitivity experiment. Real routing is neither
 * independent nor uniform and can move experts at runtime. */
function choose(n: number, k: number) {
  if (k > n || k < 0) return 0;
  let value = 1;
  for (let i = 1; i <= Math.min(k, n - k); i++) value *= (n - i + 1) / i;
  return value;
}

export function expectedPeak(experts: number, topK: number, ranks: number) {
  if (
    ![experts, topK, ranks].every((x) => Number.isInteger(x) && x > 0) ||
    topK > experts ||
    experts > 512 ||
    experts % ranks ||
    experts / ranks > 64
  )
    throw Error("要求不超过 512 个专家，均分且每 rank 至多 64 个");
  const slots = experts / ranks;
  // Conditional on d distinct experts, every d-subset is equiprobable.
  // [z^d] (sum_j<=cap C(slots,j) z^j)^ranks counts all subsets where
  // every rank fits within cap. Sum the complementary CDF for E[max].
  const mean = new Float64Array(experts + 1);
  const all = Array.from(mean, (_, d) => choose(experts, d));
  const coeff = Array.from({ length: slots + 1 }, (_, j) => choose(slots, j));
  for (let cap = 0; cap < slots; cap++) {
    const poly = new Float64Array(experts + 1);
    poly[0] = 1;
    for (let i = 1; i <= ranks; i++) {
      for (let d = i * cap; d > 0; d--) {
        let extra = 0;
        for (let j = 1; j <= Math.min(d, cap); j++) extra += poly[d - j]! * coeff[j]!;
        poly[d] = poly[d]! + extra;
      }
    }
    for (let d = 1; d <= experts; d++) mean[d] = mean[d]! + Math.max(0, 1 - poly[d]! / all[d]!);
  }
  // Given d already touched, the count of new distinct experts is
  // hypergeometric. Traverse once and share consecutive batch sizes.
  const transition = Array.from(mean, (_, d) =>
    Array.from(
      { length: Math.min(topK, experts - d) + 1 },
      (_, j) => (choose(d, topK - j) * choose(experts - d, j)) / choose(experts, topK),
    ),
  );
  let state = new Float64Array(experts + 1);
  state[0] = 1;
  const memo = [0];
  return function at(tokens: number) {
    if (!Number.isSafeInteger(tokens) || tokens < 0) throw Error("无效路由 token 数");
    // Union bound on the expected number of untouched experts.
    if (experts * (1 - topK / experts) ** tokens < 1e-11) return slots;
    while (memo.length <= tokens) {
      const next = new Float64Array(experts + 1);
      for (let d = 0; d <= experts; d++) {
        const p = state[d]!;
        if (!p) continue;
        const row = transition[d]!;
        for (let j = 0; j < row.length; j++) next[d + j] = next[d + j]! + p * row[j]!;
      }
      state = next;
      memo.push(
        Math.min(
          slots,
          state.reduce((s, p, d) => s + p * mean[d]!, 0),
        ),
      );
    }
    return memo[tokens]!;
  };
}

export function peakRoute() {
  const cache = new Map<string, ReturnType<typeof expectedPeak>>();
  return (experts: number, k: number, tokens: number, ranks: number) => {
    const key = [experts, k, ranks].join("/");
    let measure = cache.get(key);
    if (!measure) {
      measure = expectedPeak(experts, k, ranks);
      cache.set(key, measure);
    }
    return measure(tokens);
  };
}
