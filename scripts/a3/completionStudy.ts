import type { BenchmarkSeries, MetricVector } from "../../src/sim/pareto/a3/benchmarks";
import {
  type CompletionMark,
  completionMarks,
  fitCompletionClock,
  type PhaseScale,
  timed,
} from "../../src/sim/pareto/a3/completionClock";
import { sample, trialGrid } from "../../src/sim/pareto/a3/curve";
import { describe, limitsFromPlan } from "../../src/sim/pareto/a3/events";
import { percentageError, withinLimit } from "../../src/sim/pareto/a3/forecast";
import { operatorClock } from "../../src/sim/pareto/a3/operatorClock";
import { profileEvidence, publishedReports } from "../../src/sim/pareto/a3/publishedReports";
import { closedBasis } from "./clockFeasibility";
import { archive } from "./labReports";
import { earlier16k, startupPlan, studyRevision } from "./startupEvidence";

type Basis = ReturnType<typeof closedBasis>;

const A = earlier16k,
  B = profileEvidence.pilot,
  C = publishedReports["glm52-matrix"].attachment;
export async function readProgress(cache?: string) {
  const [first, second, matrix] = await Promise.all([
    archive(
      A.source,
      "glm52-boot0.tar.gz",
      A.source.bytes,
      /\/attempt-003\/benchmark-16k\/run2\.log$/,
      1,
      cache,
      6 * 1024 * 1024,
    ),
    archive(B, "glm52-pilot.tar.gz", 12264, /\/benchmark-64k\/run2\.log$/, 1, cache),
    archive(
      C,
      "glm52-matrix.tar.gz",
      53550,
      /^fullmatrix-evidence\/cell-(?:1|4|16|64)K\/run[234]\.log$/,
      12,
      cache,
    ),
  ]);
  function parse(text: string | undefined, seconds?: number) {
    if (!text || !seconds) throw Error("缺少完成记录或时长");
    const field = (p: string) => {
      const parts = text.split(p + ":");
      if (parts.length !== 2) throw Error("压测字段缺失或重复 " + p);
      const n = Number(parts[1]!.trim().split(/\s+/)[0]);
      if (!Number.isFinite(n)) throw Error("压测字段格式异常 " + p);
      return n;
    };
    if (
      field("Successful requests") !== A.requests ||
      field("Failed requests") !== 0 ||
      field("Total generated tokens") !== A.requests * A.output ||
      Math.abs(field("Benchmark duration (s)") - seconds) > 0.005001
    )
      throw Error("进度日志缺少完整的对应压测");
    return completionMarks(text, A.requests, seconds * 1000);
  }
  return {
    earlier: parse([...first.values()][0], A.seconds),
    pilot: parse([...second.values()][0], B.seconds),
    held: (input: number, repeat: number, seconds?: number) =>
      parse(matrix.get("fullmatrix-evidence/cell-" + input / 1024 + "K/run" + repeat + ".log"), seconds),
  };
}

/** Simulation consumes only the setup and load shape. Capacity is from
 * model metadata and flags, with no KV data taken from the targets. */
export function progressShapes(proxies: boolean) {
  function make(input: number, earlier = false) {
    const plan = earlier ? startupPlan(0, 0.97, 96, true) : startupPlan(0, 0.95, 96, true, 67000);
    const limits = limitsFromPlan(plan, "conditional");
    const jobs = Array.from({ length: A.requests }, () => ({ input, output: A.output, arrivalMs: 0 }));
    const shape = closedBasis(
      limits,
      jobs,
      operatorClock(plan, { useProxies: proxies }),
      A.concurrency,
      true,
    );
    return { ...shape, input, blocks: limits.blocks, cards: limits.cards };
  }
  return { early: make(A.input, true), tests: [1, 4, 16, 64].map((k) => make(k * 1024)) };
}

function progressError(cost: Basis, marks: CompletionMark[], scale: PhaseScale) {
  const errors = marks.map((m) => timed(cost.completed[m.count - 1]!, scale) - m.elapsedMs);
  const outside = errors.map((v, i) => Math.max(0, Math.abs(v) - (i === marks.length - 1 ? 0 : 500)));
  return {
    positions: marks.length,
    absoluteMs: describe(errors.map(Math.abs))!.mean,
    outsideMs: describe([...outside])!.mean,
    firstMs: errors[0],
    endMs: errors.at(-1),
    ...(marks[0]?.count === 1 && marks.some((m) => m.count === 60)
      ? {
          span1to60: {
            measuredMs: marks.find((m) => m.count === 60)!.elapsedMs - marks[0].elapsedMs,
            predictedMs: timed(cost.completed[59]!, scale) - timed(cost.completed[0]!, scale),
          },
        }
      : {}),
  };
}

export function scoreProgress(cost: Basis & { cards: number }, series: BenchmarkSeries, scale: PhaseScale) {
  const grid = trialGrid(series);
  if (
    !grid ||
    grid.rounds !== 3 ||
    grid.points.length !== 1 ||
    series.cards !== cost.cards ||
    series.statistic !== "mean" ||
    series.output !== A.output ||
    series.source !== "glm52-matrix" ||
    series.points.some((p) => p.concurrency !== A.concurrency || p.requests !== A.requests || !p.p99)
  )
    throw Error("指标与完成进度实验条件不同");
  const ttft = describe(cost.ttft.map((x) => timed(x, scale)))!,
    tpot = describe(cost.tpot.map((x) => timed(x, scale)))!;
  const outputTps = (1000 * cost.output) / timed(cost.elapsed, scale);
  const metric = (stat: "mean" | "p99") => {
    const prediction: MetricVector = { ttftMs: ttft[stat], tpotMs: tpot[stat], outputTps };
    const observed = sample(grid.points[0]!, stat, series.statistic);
    const errors = percentageError(prediction, observed);
    const runs = series.points.map((p) => percentageError(prediction, sample(p, stat, series.statistic)));
    return {
      prediction,
      outputPerCard: outputTps / cost.cards,
      observed,
      observedPerCard: observed.outputTps / cost.cards,
      errors,
      passed: withinLimit(errors),
      runs,
      allRuns: runs.every((r) => withinLimit(r)),
    };
  };
  return { mean: metric("mean"), p99: metric("p99") };
}

export function completionStudy(
  series: readonly BenchmarkSeries[],
  progress: Awaited<ReturnType<typeof readProgress>>,
  proxies = true,
) {
  const { early, tests } = progressShapes(proxies);
  const prior = fitCompletionClock(early.completed, progress.earlier);
  // Pilot is a separate diagnostic only. Its duration and marks never
  // enter the scale used for any later trial.
  const pilot = fitCompletionClock(tests.at(-1)!.completed, progress.pilot);
  const held = tests.map((cost) => {
    const s = series.find((x) => x.id === "glm52-matrix-" + cost.input / 1024 + "k");
    if (!s || s.input !== cost.input) throw Error("缺失留出长度");
    const marks = s.points.map((p) => progress.held(cost.input, p.repeat!, p.durationSeconds));
    function score(scale: PhaseScale) {
      return {
        ...scoreProgress(cost, s!, scale),
        progress: marks.map((row) => progressError(cost, row, scale)),
      };
    }
    return {
      input: cost.input,
      blocks: cost.blocks,
      sameLength: cost.input === A.input,
      total: score(prior.total.scale),
      split: prior.split ? score(prior.split.scale) : null,
    };
  });
  return { studyRevision, proxies, prior, pilot, held, priorBlocks: early.blocks };
}
