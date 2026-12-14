import type { checkedStartupPool } from "../../../sim/modelspec/startupCapacity";
import type { Execution } from "../../../sim/pareto/a3/clockSupport";
import { describe, type Job } from "../../../sim/pareto/a3/events";
import type { BenchReport } from "../../../sim/pareto/a3/measurements";
import { latencyWindow } from "../../../sim/pareto/a3/serviceWindow";
import type { TransferSettings } from "../../../sim/pareto/a3/transferProfile";
import type { Configuration } from "./archive";
import type { CandidateReplay, CandidateRun } from "./candidateReplay";
import type { ConcurrencyScan } from "./concurrencyScan";
import {
  type Experiment,
  type ExperimentResult,
  operatorSources,
  runExperiment,
  type ScoreCriteria,
  type SimulationExperiment,
  type SimulationWorkload,
  targetMinimumGiBps,
} from "./experiment";
import { experimentForRun, scoreReplay } from "./measurement";
import type { SizingInput, SizingReport } from "./sizing";

type Fleet = Extract<ExperimentResult, { mode: "mixed" }>["result"];
type Pull = Extract<ExperimentResult, { mode: "pd" }>["result"];
export type RequestTiming = Fleet["requests"][number] | Pull["current"]["requests"][number];

export interface ReplayInput {
  experiment: Experiment | SimulationExperiment;
  measurement?: BenchReport | undefined;
}

/** Keep two numbers per request (at most 4 MiB), so editing latency goals
 * never replays the schedule. Only the waterfall uses a subsample. */
export function summarizeRequests(requests: readonly RequestTiming[]) {
  const size = Math.min(requests.length, 12);
  const ordered = [...requests].sort((a, b) => a.arrivalMs - b.arrivalMs || a.id - b.id);
  const sample = Array.from(
    { length: size },
    (_, i) => ordered[Math.round(((ordered.length - 1) * i) / Math.max(1, size - 1))]!,
  );
  const wait = describe(requests.map((x) => x.clientWaitMs))!;
  const clientFirst = describe(requests.map((x) => x.clientWaitMs + x.ttftMs))!;
  const waiting = describe(
    requests.map((x) => ("queueMs" in x ? x.queueMs : x.waitPrefillMs + x.waitTransferMs + x.waitDecodeMs)),
  )!;
  return { sample, wait, waiting, clientFirst };
}

export function runInBrowser({ experiment, measurement }: ReplayInput) {
  const run = runExperiment(experiment);
  if (measurement?.tag && measurement.tag !== run.info.deploymentTag)
    throw Error("部署摘要与当前方案冲突，已拒绝轨迹回放。");
  const main = run.mode === "mixed" ? run.result : run.result.current;
  // One array per scenario, including the base. Keep service-only TTFT
  // available independently for comparison with vLLM's measured latency.
  const base =
    run.mode === "pd"
      ? run.result.sensitivity.find((x) => x.ratio === 1)!.scenarios[0]!.profile
      : (run.capacity?.primary.profile ?? latencyWindow(main, run.info.arrival !== "burst"));
  const common = {
    profile: base,
    sources: operatorSources(run),
    clockAssumptions: run.info.clockAssumptions,
    planAssumptions: run.info.planAssumptions,
    timings: run.info.arrival === "burst" ? base.timings : latencyWindow(main, false).timings,
    info: run.info,
    score: measurement ? scoreReplay(measurement, run) : null,
    ...summarizeRequests(main.requests),
    elapsedMs: main.elapsedMs,
    qps: main.qps,
    ttftMs: main.ttftMs,
    tpotMs: main.tpotMs,
    outputPerSecond: main.outputPerSecond,
    outputPerCard: main.outputPerCard,
  };
  if (run.mode === "mixed") {
    const { assumptions, critical, instances, criticalIndex, replicas, busyFraction, basisMs } = run.result;
    const { graph, limits, bins, phases, stageMs, steps, peakLaneBlocks, peakQueue } = critical;
    return {
      ...common,
      mode: "mixed" as const,
      assumptions,
      capacity: run.capacity,
      critical: {
        assumptions: critical.assumptions,
        graph,
        limits,
        bins,
        phases,
        stageMs,
        steps,
        peakLaneBlocks,
        peakQueue,
        basisMs: critical.basisMs,
      },
      instances,
      criticalIndex,
      busyFraction,
      basisMs,
      active: replicas.length,
      deferredRequests: replicas.reduce((n, r) => n + r.deferredRequests, 0),
      preemptions: replicas.reduce((v, r) => v + r.preemptions, 0),
    };
  }
  const { logical, assumptions, current, sensitivity, payloadBytes } = run.result;
  const { nodeBudget: _ignoredBudget, ...cleanAssumptions } = assumptions;
  const cleanSensitivity = sensitivity.map((group) => ({
    ratio: group.ratio,
    payloadGiBps: group.payloadGiBps,
    scenarios: group.scenarios.map(({ withinBudget: _ignoredWithin, ...scenario }) => scenario),
  }));
  return {
    ...common,
    mode: "pd" as const,
    logical,
    assumptions: cleanAssumptions,
    minimumGiBps: run.minimumGiBps,
    assumedLink: run.assumedLink,
    sensitivity: cleanSensitivity,
    payloadBytes,
    prefill: current.prefill,
    decode: current.decode,
    peakHeldBlocks: current.peakHeldBlocks,
    peakHandoffs: current.peakHandoffs,
  };
}

export type ReplayOutput = ReturnType<typeof runInBrowser>;

export function liveMinimumGiBps(
  data: Pick<Extract<ReplayOutput, { mode: "pd" }>, "payloadBytes" | "assumptions" | "info">,
  goals: Pick<ScoreCriteria, "qps" | "reserve">,
) {
  return targetMinimumGiBps(data.payloadBytes / data.info.requests, data.assumptions.overheadMs ?? 0, goals);
}

export function simulationRateDeps(
  options: {
    split: boolean;
    payloadGiBps?: number | undefined;
    transferProfile?: TransferSettings["transferProfile"] | undefined;
    arrival: "burst" | "target" | "trace";
    hasBenchTrace?: boolean | undefined;
  },
  goals: Pick<ScoreCriteria, "qps" | "reserve">,
) {
  const assumedLink =
    options.split && options.payloadGiBps === undefined && options.transferProfile === undefined;
  const paced = !options.hasBenchTrace && options.arrival === "target";
  return {
    simQps: assumedLink || paced ? goals.qps : undefined,
    simReserve: assumedLink ? goals.reserve : undefined,
  };
}

export interface SimulationRequestParams {
  m: Configuration["m"];
  s: Configuration["s"];
  input: number;
  output: number;
  concurrency: number;
  isolated: boolean;
  simQps?: number | undefined;
  simReserve?: number | undefined;
  requests?: number | undefined;
  arrival: "burst" | "target" | "trace";
  trace?: BenchReport | undefined;
  jobs?: readonly Job[] | undefined;
  transfer?: TransferSettings | undefined;
  execution?: Execution | undefined;
  sweep?: boolean | undefined;
  kvSweep?: boolean | undefined;
  conditional?: boolean | undefined;
  pool?: ReturnType<typeof checkedStartupPool> | undefined;
}

export function buildSimulationRequest(params: SimulationRequestParams): ReplayInput {
  const {
    m,
    s,
    input,
    output,
    concurrency,
    isolated,
    simQps,
    simReserve,
    requests,
    arrival,
    trace,
    jobs,
    transfer,
    execution,
    sweep,
    kvSweep,
    conditional,
    pool,
  } = params;
  const w: SimulationWorkload = {
    input,
    output,
    concurrency,
    isolated,
    ...(simQps !== undefined ? { qps: simQps } : {}),
    ...(simReserve !== undefined ? { reserve: simReserve } : {}),
  };
  const configuration = { m, s, w };
  const baseExperiment = trace
    ? experimentForRun(configuration, trace)
    : arrival === "trace"
      ? { configuration, jobs: jobs ?? [] }
      : { configuration, ...(requests !== undefined ? { requests } : {}), arrival };
  return {
    experiment: {
      ...baseExperiment,
      ...(execution ? { execution } : {}),
      ...(s.split
        ? {
            ...(sweep ? { sweep: true } : {}),
            ...(transfer ?? {}),
          }
        : {
            ...(kvSweep ? { kvSweep: true } : {}),
            ...(conditional ? { conditional: true as const } : {}),
            ...(pool ? { startup: pool } : {}),
          }),
    },
    ...(trace ? { measurement: trace } : {}),
  };
}
export function replayTransfers(output: ReplayOutput) {
  const buffers = new Set([output.timings.buffer, output.profile.timings.buffer]);
  if (output.mode === "pd")
    for (const group of output.sensitivity)
      for (const row of group.scenarios) buffers.add(row.profile.timings.buffer);
  else if (output.capacity)
    for (const row of output.capacity.groups) {
      buffers.add(row.current.profile.timings.buffer);
      if (row.expanded) buffers.add(row.expanded.profile.timings.buffer);
    }
  return [...buffers];
}
export function candidateReplayTransfers(output: CandidateReplay) {
  const buffers = new Set<ArrayBuffer>();
  for (const item of [output.current, ...output.rows]) {
    for (const v of item.values) buffers.add(v.profile.timings.buffer);
  }
  return [...buffers];
}
export type WorkerInput =
  | { scan: Configuration }
  | ReplayInput
  | { sizing: SizingInput }
  | { candidates: CandidateRun };
export type RunProgress = { done: number; total: number };
export type WorkerReply =
  | { result: ReplayOutput | SizingReport | CandidateReplay | ConcurrencyScan }
  | { error: string };
