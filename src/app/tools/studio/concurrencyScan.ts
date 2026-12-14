import { latencyWindow, scoreService } from "../../../sim/pareto/a3/serviceWindow";
import type { Configuration } from "./archive";
import { operatorSources, runExperiment } from "./experiment";
import type { Workload } from "./performance";

/** At most seven real simulations, always including this exact client cap.
 * No smoothing, extrapolation or assumption that QPS increases with load. */
export function scanLevels(c: number) {
  if (!Number.isSafeInteger(c) || c < 1 || c > 65536) throw Error("并发须为 1 至 65536 的整数");
  const levels = [...new Set([8, 4, 2, 1].map((n) => Math.max(1, Math.round(c / n))))];
  for (let next = 2 * c; levels.length < 7 && next <= 65536; next *= 2) levels.push(next);
  return levels;
}
export const scanWaves = 4;

function measure(configuration: Configuration, concurrency: number) {
  const run = runExperiment({
    configuration: { ...configuration, w: { ...configuration.w, concurrency } },
    requests: concurrency * scanWaves,
    arrival: "burst",
  });
  const r = run.mode === "mixed" ? run.result : run.result.current;
  const profile =
    run.mode === "mixed" ? latencyWindow(r, false) : run.result.sensitivity[0]!.scenarios[0]!.profile;
  return {
    concurrency,
    rate: r.outputPerSecond,
    sources: operatorSources(run),
    profile,
    cards: run.info.cards,
    nodes: run.info.nodes,
    link: run.mode === "pd" ? run.minimumGiBps : null,
  };
}

export function runScan(configuration: Configuration, progress?: (done: number, total: number) => void) {
  const schedule = scanLevels(configuration.w.concurrency);
  const levels = schedule.map((concurrency, i) => {
    const point = measure(configuration, concurrency);
    progress?.(i + 1, schedule.length);
    return point;
  });
  const { cards, nodes, link, sources } = levels[0]!;
  return { levels, cards, nodes, link, clockAssumptions: sources.assumptions };
}
export type ConcurrencyScan = ReturnType<typeof runScan>;

/** Percentiles and joint deadline counts use the very same requests.
 * No assumptions about pairing, steady state or the unseen loads between probes.
 * Placement is a fact of the run, the node budget is checked on every render. */
export function scoreScan(scan: ConcurrencyScan, w: Workload) {
  const required = w.qps / (1 - w.reserve / 100);
  const withinBudget = scan.nodes <= w.budget;
  const points = scan.levels.map(({ concurrency, rate, profile, sources }) => {
    const score = scoreService(profile, w);
    return { concurrency, rate, sources, first: score.firstMs, next: score.nextMs, score };
  });
  const valid = points.filter((p) => p.score.meetsLatency);
  // Over budget, the fastest level remains a diagnostic reference only.
  const fastest = valid.reduce<(typeof valid)[number] | null>(
    (best, p) => (!best || p.score.goodQps > best.score.goodQps ? p : best),
    null,
  );
  const minimum = withinBudget ? (valid.find((p) => p.score.goodQps >= required) ?? null) : null;
  return { points, required, fastest, minimum, nodes: scan.nodes, withinBudget };
}
