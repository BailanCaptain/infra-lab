import {
  type BenchmarkCorpus,
  type BenchmarkSeries,
  checkMetrics,
  type MetricVector,
} from "../../src/sim/pareto/a3/benchmarks";
import { type CurveStatistic, interpolateCurve, sample, trialGrid } from "../../src/sim/pareto/a3/curve";
import { percentageError, repeatFloor, withinLimit } from "../../src/sim/pareto/a3/forecast";
import { anchorSets, summarize } from "./holdout";

function mid(a: number[]) {
  a.sort((x, y) => x - y);
  return (a[Math.floor((a.length - 1) / 2)]! + a[Math.floor(a.length / 2)]!) / 2;
}
const metrics = (f: (name: keyof MetricVector) => number): MetricVector => ({
  ttftMs: f("ttftMs"),
  tpotMs: f("tpotMs"),
  outputTps: f("outputTps"),
});
function median(v: MetricVector[]) {
  return metrics((k) => mid(v.map((x) => x[k])));
}
type Target = { s: BenchmarkSeries; stat: CurveStatistic; n: number };
function repeats({ s, n, stat }: Target) {
  return s.points.filter((p) => p.concurrency === n).map((p) => sample(p, stat, s.statistic));
}
export function scoreRepeated(target: Target, estimate: MetricVector, anchors: (number | string)[]) {
  const { s, stat, n } = target;
  const observations = repeats(target);
  if (!s.cards || !checkMetrics(estimate) || observations.length < 2) throw Error("无效的复测对照 " + s.id);
  const truth = median(observations);
  const errors = percentageError(estimate, truth);
  const trials = observations.map((x) => percentageError(estimate, x));
  return {
    id: s.id,
    target: n,
    input: s.input,
    stat,
    anchors,
    truth,
    estimate,
    errors,
    pass: withinLimit(errors),
    allPass: trials.every((x) => withinLimit(x)),
    trials,
    perCard: { truth: truth.outputTps / s.cards, estimate: estimate.outputTps / s.cards },
  };
}
type Score = ReturnType<typeof scoreRepeated>;
export function groupRepeated(name: string, stat: CurveStatistic, total: number, rows: Score[]) {
  const summary = summarize(rows);
  const all = rows.filter((r) => r.allPass).length;
  const trials = rows.flatMap((x) => x.trials);
  return {
    name,
    stat,
    total,
    summary,
    all,
    trialPass: trials.filter((t) => withinLimit(t)).length,
    trialCount: trials.length,
    rows,
  };
}

function scheduled(s: BenchmarkSeries) {
  const grid = trialGrid(s);
  if (
    !grid ||
    grid.rounds !== 3 ||
    grid.points.map((p) => p.concurrency).join() !== "1,5,10,16,32" ||
    s.source !== "qwen36-serving" ||
    s.platform !== "910B4-1" ||
    s.engine !== "vllm-ascend" ||
    s.statistic !== "mean" ||
    s.window !== "full" ||
    s.inputKind !== "fixed" ||
    !s.input ||
    s.output !== 1024 ||
    s.prefix === "primed" ||
    s.cards !== 4 ||
    !s.launch?.maxSeqs ||
    !s.launch.maxTokens ||
    grid.points.some((p) => p.requests !== 5 * p.concurrency)
  )
    throw Error("调度实验条件不一致 " + s.id);
  return { s, points: grid.points, input: s.input, max: s.launch.maxSeqs, budget: s.launch.maxTokens };
}
type Cell = ReturnType<typeof scheduled>;
function byConcurrency(cells: Cell[], stat: CurveStatistic, k: 3 | 4) {
  const rows: Score[] = [];
  let total = 0;
  for (const { s, points } of cells) {
    for (const ids of anchorSets(
      points.map((p) => p.concurrency),
      k,
      "all",
    )) {
      const anchors = points.filter((p) => ids.includes(p.concurrency));
      for (const { concurrency: n } of points) {
        if (ids.includes(n)) continue;
        total++;
        const forecast = interpolateCurve({ ...s, points: [] }, anchors, n, stat);
        if (forecast) rows.push(scoreRepeated({ s, n, stat }, forecast, ids));
      }
    }
  }
  return groupRepeated("910B4-1 C / " + k, stat, total, rows);
}
function sameStack(a: Cell, b: Cell) {
  function key({ s }: { s: BenchmarkSeries }) {
    const { maxSeqs: _s, maxTokens: _t, ...launch } = s.launch!;
    return JSON.stringify([
      s.source,
      s.platform,
      s.model,
      s.quant,
      s.engine,
      s.core,
      s.revision,
      s.deployment,
      s.prefix,
      s.cards,
      s.input,
      s.output,
      launch,
    ]);
  }
  return a.s.id !== b.s.id && (a.max !== b.max || a.budget !== b.budget) && key(a) === key(b);
}
const selectors = {
  all: () => true,
  maxSeqs: (a: Cell, b: Cell) => a.max === b.max,
  maxTokens: (a: Cell, b: Cell) => a.budget === b.budget,
  equivalent: (a: Cell, b: Cell, n: number) => {
    const active = Math.min(a.max, n);
    return (
      active === Math.min(b.max, n) &&
      (a.budget === b.budget || active * a.input <= Math.min(a.budget, b.budget))
    );
  },
};
/** The held-out deployment never supplies a metric. Selecting the
 * comparison set depends only on the supplied launch and workload. */
function bySettings(cells: Cell[], stat: CurveStatistic, method: keyof typeof selectors) {
  const rows: Score[] = [];
  for (const target of cells) {
    const others = cells.filter((c) => sameStack(target, c));
    for (const { concurrency: n } of target.points) {
      const peers = others.filter((x) => selectors[method](target, x, n));
      if (!peers.length) continue;
      const values = peers.map((x) =>
        sample(x.points.find((p) => p.concurrency === n)!, stat, x.s.statistic),
      );
      rows.push(
        scoreRepeated(
          { s: target.s, stat, n },
          median(values),
          peers.map((x) => x.s.id),
        ),
      );
    }
  }
  return groupRepeated("910B4-1 / " + method, stat, cells.length * 5, rows);
}

type LengthMethod = "linear" | "power" | "cycle";
function lengthForecast(anchors: { length: number; value: MetricVector }[], n: number, method: LengthMethod) {
  // Three-point least squares in physical or log coordinates. Reject
  // nonphysical results and publish the resulting coverage loss.
  const x = (n: number) => (method === "power" ? Math.log(n) : n);
  const estimate = metrics((k) => {
    const inverse = method === "cycle" && k === "outputTps";
    const y = (v: number) => (inverse ? 1 / v : x(v));
    const xs = anchors.map((a) => x(a.length));
    const ys = anchors.map((a) => y(a.value[k]));
    const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    const meanX = avg(xs),
      meanY = avg(ys);
    const slope =
      avg(xs.map((xi, i) => (xi - meanX) * (ys[i]! - meanY))) / avg(xs.map((xi) => (xi - meanX) ** 2));
    const p = meanY + slope * (x(n) - meanX);
    return inverse ? 1 / p : method === "power" ? Math.exp(p) : p;
  });
  return checkMetrics(estimate) ? estimate : null;
}

function byLength(series: BenchmarkSeries[], stat: CurveStatistic, method: LengthMethod) {
  const rows: Score[] = [];
  const signature = (s: BenchmarkSeries) =>
    JSON.stringify([s.model, s.quant, s.engine, s.core, s.revision, s.prefix, s.deployment, s.launch]);
  if (
    series
      .map((x) => x.input)
      .sort((a, b) => a! - b!)
      .join() !== "1024,4096,16384,65536" ||
    new Set(series.map(signature)).size !== 1 ||
    series.some(
      (s) =>
        s.platform !== "A3" ||
        s.cards !== 8 ||
        s.inputKind !== "fixed" ||
        s.output !== 1024 ||
        s.window !== "full" ||
        s.prefix !== "disabled" ||
        s.statistic !== "mean" ||
        s.points.length !== 3 ||
        s.points.some((p) => p.concurrency !== 64 || p.requests !== 256),
    )
  )
    throw Error("跨长度部署不一致");
  for (const s of series.filter((s) => s.input === 4096 || s.input === 16384)) {
    const anchors = series
      .filter((a) => a.input !== s.input)
      .map((a) => ({ length: a.input!, value: median(repeats({ s: a, n: 64, stat })) }));
    const estimate = lengthForecast(anchors, s.input!, method);
    if (estimate)
      rows.push(
        scoreRepeated(
          { s, n: 64, stat },
          estimate,
          anchors.map((x) => x.length),
        ),
      );
  }
  return groupRepeated("A3 length / " + method, stat, 2, rows);
}
function variability(series: BenchmarkSeries[]) {
  return series.flatMap((s) =>
    [...new Set(s.points.map((p) => p.concurrency))].map((n) => {
      const floor = repeatFloor(repeats({ s, n, stat: s.statistic }));
      return { id: s.id, concurrency: n, stat: s.statistic, floor, possible: withinLimit(floor) };
    }),
  );
}

export function repeatedLoads(data: BenchmarkCorpus) {
  const source = (id: string) => data.series.filter((s) => s.source === id);
  const scheduling = source("qwen36-serving").map(scheduled);
  const matrix = source("glm52-matrix");
  const spark = source("dspark-a3");
  if (scheduling.length !== 18 || spark.length !== 2) throw Error("缺少复测组");
  const tests = [];
  for (const stat of ["mean", "p99"] as const) {
    tests.push(byConcurrency(scheduling, stat, 3), byConcurrency(scheduling, stat, 4));
    for (const method of Object.keys(selectors) as (keyof typeof selectors)[])
      tests.push(bySettings(scheduling, stat, method));
    for (const method of ["linear", "power", "cycle"] as const) tests.push(byLength(matrix, stat, method));
  }
  return {
    variability: {
      "A3 Qwen3-4B": variability(spark),
      "A3 GLM-5.2": variability(matrix),
      "910B4-1 Qwen3.6-27B": variability(scheduling.map((c) => c.s)),
    },
    tests,
  };
}

export function printRepeatedLoads(data: BenchmarkCorpus, json: boolean) {
  const r = repeatedLoads(data);
  if (json) {
    console.log(JSON.stringify(r));
    return;
  }
  console.log("复测差异下限，超过 3% 表明单值无法同时覆盖已观察到的全部轮次");
  console.table(
    Object.entries(r.variability).map(([source, levels]) => ({
      source,
      loads: levels.length,
      impossible: levels.filter((x) => !x.possible).length,
      ...metrics((k) => Math.max(...levels.map((x) => x.floor[k]))),
    })),
  );
  const fmt = (x: number | undefined) => (x === undefined ? "—" : x.toFixed(2));
  console.log("各列为中位数目标的 MAPE %。三轮全过要求同一估计对该档三轮的三项误差都 ≤3%。");
  console.table(
    r.tests.map(({ name, stat, summary: s, total, all, trialPass, trialCount }) => ({
      name,
      stat,
      覆盖: (s?.rows ?? 0) + "/" + total,
      TTFT: fmt(s?.ttftMs.mean),
      TPOT: fmt(s?.tpotMs.mean),
      每卡输出: fmt(s?.outputTps.mean),
      中位过: s?.pass ?? 0,
      三轮全过: all,
      逐轮: trialPass + "/" + trialCount,
    })),
  );
}
