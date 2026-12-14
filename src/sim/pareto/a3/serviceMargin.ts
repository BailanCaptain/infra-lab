import type { Demand } from "./serviceWindow";

/** Per-request time multiplier allowed by both latency limits. A
 * one-token completion has no TPOT and stores zero in that column. */
export function requestLimits(timings: Float64Array, g: Pick<Demand, "first" | "next">) {
  const limits = new Float64Array(timings.length / 2);
  for (let i = 0; i < limits.length; i++)
    limits[i] = Math.min(g.first / timings[2 * i]!, g.next / timings[2 * i + 1]!);
  return limits.sort();
}

type Copies = { count: number; limits: Float64Array };
type Latency = { firstMs: number; nextMs: number | null };

/** Exact break-even for an unchanged closed-loop schedule, no turnaround,
 * ALL durations multiplied together. No assumption of independence between
 * latency metrics. Two sorted lists suffice for a balanced replica set.
 *
 * Let r_i be the i-th largest joint time limit. For at least i requests
 * to pass at scale f, f <= r_i. Those i requests alone cover the required
 * rate iff f <= i/(requiredQps * seconds). Maximize the smaller bound over
 * all i, then intersect with the two marginal percentile requirements. */
export function serviceMargin(elapsedMs: number, score: Latency, g: Demand, a: Copies, b?: Copies) {
  const ttft = g.first / score.firstMs;
  const tpot = score.nextMs === null ? null : g.next / score.nextMs;
  const need = ((elapsedMs / 1000) * g.qps) / (1 - g.reserve / 100);
  let i = a.limits.length - 1,
    j = (b?.limits.length ?? 0) - 1,
    served = 0,
    joint = 0;
  while (i >= 0 || j >= 0) {
    const left = a.limits[i] ?? -Infinity,
      right = b?.limits[j] ?? -Infinity;
    const limit = Math.max(left, right);
    if (limit <= joint) break;
    if (left >= right) {
      served += a.count;
      i--;
    } else {
      served += b!.count;
      j--;
    }
    joint = Math.max(joint, Math.min(limit, served / need));
  }
  const factor = Math.min(ttft, tpot ?? Infinity, joint);
  const binding = factor === ttft ? "TTFT" : factor === tpot ? "TPOT" : "达标 QPS";
  return { factor, ttft, tpot, joint, binding };
}
