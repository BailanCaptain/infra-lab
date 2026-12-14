import type { Goal } from "../../../sim/pareto/a3/planning";

/** One client cap across the entire service, including all replicas and pools. */
export type Workload = Omit<Goal, "model" | "device"> & { concurrency: number };

export const defaultLoad: Workload = {
  input: 8192,
  output: 256,
  first: 6000,
  next: 60,
  qps: 4,
  reserve: 20,
  budget: 3,
  percentile: "P95",
  isolated: false,
  concurrency: 8,
};

export function validWorkload(w: Workload): boolean {
  const length = w.input + w.output;
  const integers = [w.budget, w.input, w.output, w.concurrency];
  if (
    !integers.every((n) => Number.isSafeInteger(n) && n >= 1) ||
    w.budget > 100000 ||
    w.concurrency > 65536 ||
    ![w.first, w.next, w.qps].every((n) => Number.isFinite(n) && n >= 0.001 && n <= 1e7) ||
    !Number.isFinite(w.reserve) ||
    w.reserve < 0 ||
    w.reserve > 90 ||
    (w.percentile !== "P95" && w.percentile !== "P50") ||
    typeof w.isolated !== "boolean" ||
    length > 1048576
  )
    return false;
  return true;
}
