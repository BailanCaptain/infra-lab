import { type BenchmarkSeries, checkMetrics, type MetricVector } from "./benchmarks";

export interface Measurement extends MetricVector {
  concurrency: number;
}
export interface CalibrationScenario {
  output: number | null;
  dp: number;
  /** Request percentiles in a one-chunk, 8192/256 decode graph. */
  routerSweep?: boolean;
  /** A median on a closed-loop run where one prompt fills the prefill budget. */
  onePromptPerStep?: boolean;
}
export type ForecastMethod = "linear" | "log" | "cycle" | "queue" | "hybrid" | "prior" | "residual";
export function calibrationScenario(s: BenchmarkSeries, tail = false): CalibrationScenario {
  return {
    output: s.output,
    dp: s.deployment.mixed?.dp ?? 1,
    routerSweep: !tail && s.source === "22911" && s.platform === "A3" && s.input === 8192,
    onePromptPerStep:
      !tail &&
      s.statistic === "p50" &&
      s.inputKind === "fixed" &&
      s.platform === "A3" &&
      s.engine === "vllm-ascend" &&
      s.window === "full" &&
      s.prefix !== "primed" &&
      !!s.deployment.mixed &&
      s.input === s.launch?.maxTokens,
  };
}
const interpolate = (a: number, b: number, t: number) => a + (b - a) * t;
function median(data: number[]) {
  data.sort((a, b) => a - b);
  return (data[Math.floor((data.length - 1) / 2)]! + data[Math.floor(data.length / 2)]!) / 2;
}

function bracket(anchors: readonly Measurement[], target: number) {
  const ordered = [...anchors].sort((a, b) => a.concurrency - b.concurrency);
  if (
    ordered.length < 2 ||
    !Number.isSafeInteger(target) ||
    ordered.some(
      (a, i) =>
        !Number.isSafeInteger(a.concurrency) ||
        a.concurrency < 1 ||
        a.concurrency === target ||
        !checkMetrics(a) ||
        a.concurrency === ordered[i - 1]?.concurrency,
    )
  )
    return;
  const j = ordered.findIndex((p) => p.concurrency > target);
  if (j <= 0) return;
  const lo = ordered[j - 1]!,
    hi = ordered[j]!;
  return {
    ordered,
    lo,
    hi,
    t: (target - lo.concurrency) / (hi.concurrency - lo.concurrency),
    logT: Math.log(target / lo.concurrency) / Math.log(hi.concurrency / lo.concurrency),
  };
}

/** Isolated kernel. Receives only the selected anchors, never the test series.
 * "prior" and "residual" explicitly require a different run at the query
 * concurrency. Their data cost is reported separately from anchor-only fits. */
export function estimateFromAnchors(
  anchors: readonly Measurement[],
  target: number,
  scenario: CalibrationScenario,
  method: ForecastMethod = "hybrid",
  reference?: readonly Measurement[],
): MetricVector | undefined {
  const { dp, output } = scenario;
  const bounds = bracket(anchors, target);
  if (
    !bounds ||
    !Number.isSafeInteger(dp) ||
    dp < 1 ||
    output === null ||
    !Number.isSafeInteger(output) ||
    output < 2
  )
    return;
  const { ordered, lo, hi, t, logT } = bounds;
  const mix = (x: number, y: number) => interpolate(x, y, t);
  const log = (x: number, y: number) => x * (y / x) ** logT;
  let ttftMs = mix(lo.ttftMs, hi.ttftMs);
  let tpotMs = mix(lo.tpotMs, hi.tpotMs);
  // c / throughput measures whole-service wall seconds per output token
  // at client concurrency c, including queues, ramp-up and drain.
  let outputTps = target / mix(lo.concurrency / lo.outputTps, hi.concurrency / hi.outputTps);
  if (method === "linear") outputTps = mix(lo.outputTps, hi.outputTps);
  if (method === "log") {
    ttftMs = log(lo.ttftMs, hi.ttftMs);
    tpotMs = log(lo.tpotMs, hi.tpotMs);
    outputTps = log(lo.outputTps, hi.outputTps);
  }
  // A median can flatten when prompt and decode phases interleave. A
  // high quantile can keep growing through the same region, so leave P95
  // on the linear queue-delay / reciprocal-throughput baseline.
  if (
    method === "queue" &&
    scenario.onePromptPerStep &&
    ordered.length >= 3 &&
    ordered[0]?.concurrency === 1
  ) {
    const first = ordered[0].ttftMs;
    const saturated = ordered.filter((p) => p.concurrency >= 4 * dp);
    if (saturated.length) {
      const top = median(saturated.map((p) => p.ttftMs));
      const x = (target - 1) / (2 * dp);
      const ramp = Math.min(first * (1 + x), top);
      const smooth = first + ((top - first) * x * x) / (1 + x * x);
      const adjusted = (ramp + smooth) / 2;
      // These are two cycle-time proxies. Neither quantiles nor ramp-up
      // cost are additive. Use the midpoint when both imply positive TPOT.
      const byLatency = tpotMs + (ttftMs - adjusted) / (output - 1);
      const byRate = ((target * output * 1000) / outputTps - adjusted) / (output - 1);
      if (byLatency > 0 && byRate > 0) {
        tpotMs = (byLatency + byRate) / 2;
        ttftMs = adjusted;
      }
    }
  }
  if (method === "hybrid") {
    if (
      scenario.routerSweep &&
      ordered.length === 5 &&
      ordered[0]?.concurrency === 1 &&
      ordered.at(-1)?.concurrency === 64 &&
      output === 256 &&
      (dp === 1 || dp === 2)
    ) {
      // Backwards-compatible candidate from scripts/a3/accuracy.py.
      const first = ordered[0].ttftMs;
      const x = (target - 1) / (2 * dp);
      const plateau = median(ordered.slice(-3).map((a) => a.ttftMs));
      const high = median(ordered.filter((a) => a.concurrency >= 4 * dp).map((a) => a.ttftMs));
      const ramp = Math.min(first * (1 + x), plateau);
      const smooth = first + ((high - first) * x * x) / (1 + x * x);
      const adjusted = (ramp + smooth) / 2;
      tpotMs += (ttftMs - adjusted) / (output - 1);
      ttftMs = adjusted;
    } else {
      // A queue may be approximately affine at low utilization and concave as
      // batching fills. Average linear and log-axis lag in the absence of traces.
      ttftMs = (ttftMs + interpolate(lo.ttftMs, hi.ttftMs, logT)) / 2;
      tpotMs = (tpotMs + log(lo.tpotMs, hi.tpotMs)) / 2;
    }
  }
  if (method === "prior" || method === "residual") {
    if (!reference || reference.some((a) => !checkMetrics(a))) return;
    const index = new Map(reference.map((p) => [p.concurrency, p]));
    const prior = index.get(target);
    if (index.size !== reference.length || !prior) return;
    const ratio = (key: keyof MetricVector) => {
      if (method === "prior") return prior[key];
      const ratios = ordered.map((a) => {
        const ref = index.get(a.concurrency);
        return ref ? Math.log(a[key] / ref[key]) : Number.NaN;
      });
      if (!ratios.every(Number.isFinite)) return Number.NaN;
      // A revision-wide multiplicative offset is more robust than following
      // each noisy pair of neighbouring points. Median absolute deviation
      // shrinks a correction to zero if even its direction is uncertain.
      const offset = median(ratios);
      const mad = median(ratios.map((r) => Math.abs(r - offset)));
      const shrink = Math.max(0, Math.abs(offset) - mad / Math.sqrt(ratios.length));
      return prior[key] * Math.exp(Math.sign(offset) * shrink);
    };
    ttftMs = ratio("ttftMs");
    tpotMs = ratio("tpotMs");
    outputTps = ratio("outputTps");
  }
  const result = { ttftMs, tpotMs, outputTps };
  return checkMetrics(result) ? result : undefined;
}

export function percentageError(p: MetricVector, truth: MetricVector): MetricVector {
  if (!checkMetrics(p) || !checkMetrics(truth)) throw Error("误差计算需要正的有限测量值");
  return {
    ttftMs: 100 * Math.abs(p.ttftMs / truth.ttftMs - 1),
    tpotMs: 100 * Math.abs(p.tpotMs / truth.tpotMs - 1),
    outputTps: 100 * Math.abs(p.outputTps / truth.outputTps - 1),
  };
}
export function withinLimit(errors: MetricVector, percent = 3) {
  return (
    Number.isFinite(percent) &&
    percent >= 0 &&
    [errors.ttftMs, errors.tpotMs, errors.outputTps].every((x) => x >= 0 && x <= percent + 1e-10)
  );
}

/** Any single prediction on two identical inputs incurs at least this
 * worst relative error. This describes the observed repetitions only. */
export function observedRelativeFloor(values: readonly number[]) {
  if (values.length < 2 || values.some((x) => !Number.isFinite(x) || x <= 0))
    throw Error("需要至少两次有效复测");
  let lo = Infinity,
    hi = 0;
  for (const x of values) {
    lo = Math.min(lo, x);
    hi = Math.max(hi, x);
  }
  return 100 * ((hi - lo) / (hi + lo));
}
export function repeatFloor(observed: readonly MetricVector[]): MetricVector {
  if (observed.length < 2 || observed.some((p) => !checkMetrics(p))) throw Error("需要至少两次有效复测");
  const floor = (key: keyof MetricVector) => {
    return observedRelativeFloor(observed.map((p) => p[key]));
  };
  return { ttftMs: floor("ttftMs"), tpotMs: floor("tpotMs"), outputTps: floor("outputTps") };
}
