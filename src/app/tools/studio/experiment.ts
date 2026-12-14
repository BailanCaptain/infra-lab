import type { checkedStartupPool } from "../../../sim/modelspec/startupCapacity";
import { compareCapacity } from "../../../sim/pareto/a3/capacitySweep";
import { type Execution, snapshotExecution } from "../../../sim/pareto/a3/clockSupport";
import type { Job } from "../../../sim/pareto/a3/events";
import { simulateFleet } from "../../../sim/pareto/a3/fleet";
import { kernelRevision, kernelSources } from "../../../sim/pareto/a3/kernels";
import { pricingAssumptions } from "../../../sim/pareto/a3/operatorClock";
import { comparePullPlan } from "../../../sim/pareto/a3/pullPlan";
import { maxReplayRequests, traceStats, validateJobs } from "../../../sim/pareto/a3/requestTrace";
import { checkTransferSettings, type TransferSettings } from "../../../sim/pareto/a3/transferProfile";
import type { Configuration } from "./archive";
import { safeDeploymentDigest } from "./measurement";
import { replayBlocker } from "./performance";
import { solve } from "./plan";
import { requestLayout } from "./requestLayout";

/** Service targets evaluated dynamically at display/score time without re-running the Worker. */
export interface ScoreCriteria {
  first: number;
  next: number;
  percentile: "P50" | "P95";
  budget: number;
  qps: number;
  reserve: number;
}

/** Physical & arrival parameters that determine simulated schedules and request timings. */
export interface SimulationWorkload {
  input: number;
  output: number;
  concurrency: number;
  isolated: boolean;
  qps?: number | undefined;
  reserve?: number | undefined;
  budget?: number | undefined;
  first?: number | undefined;
  next?: number | undefined;
  percentile?: "P50" | "P95" | undefined;
}

export interface SimulationConfiguration {
  m: Configuration["m"];
  s: Configuration["s"];
  w: SimulationWorkload;
}

export function targetMinimumGiBps(
  meanPayloadBytes: number,
  overheadMs: number,
  goals: Pick<ScoreCriteria, "qps" | "reserve">,
) {
  const transferMs = (1000 * (1 - goals.reserve / 100)) / goals.qps - overheadMs;
  return transferMs > 0 ? (1000 * meanPayloadBytes) / 2 ** 30 / transferMs : null;
}

export function validSimulationWorkload(
  w: SimulationWorkload,
  requirements: { needsQps: boolean; needsReserve: boolean },
) {
  const length = w.input + w.output;
  if (
    ![w.input, w.output, w.concurrency].every((n) => Number.isSafeInteger(n) && n >= 1) ||
    w.concurrency > 65536 ||
    typeof w.isolated !== "boolean" ||
    length > 1048576
  )
    return false;
  if (w.budget !== undefined && (!Number.isSafeInteger(w.budget) || w.budget < 1 || w.budget > 100000))
    return false;
  if (w.first !== undefined && (!Number.isFinite(w.first) || w.first < 0.001 || w.first > 1e7)) return false;
  if (w.next !== undefined && (!Number.isFinite(w.next) || w.next < 0.001 || w.next > 1e7)) return false;
  if (w.percentile !== undefined && w.percentile !== "P95" && w.percentile !== "P50") return false;
  if (
    (requirements.needsQps || w.qps !== undefined) &&
    (w.qps === undefined || !Number.isFinite(w.qps) || w.qps < 0.001 || w.qps > 1e7)
  )
    return false;
  if (
    (requirements.needsReserve || w.reserve !== undefined) &&
    (w.reserve === undefined || !Number.isFinite(w.reserve) || w.reserve < 0 || w.reserve > 90)
  )
    return false;
  return true;
}

export interface Experiment extends TransferSettings {
  configuration: Configuration;
  /** Simulation-only counterfactual. Never changes launch flags or the plan digest. */
  execution?: Execution;
  /** If omitted, simulate one simultaneous wave at the selected concurrency. */
  requests?: number;
  /** A burst is submitted as slots become free. A target is periodic, without reserve. */
  arrival?: "burst" | "target";
  /** Vary aggregate cross-pool bandwidth while holding deployment and jobs fixed. */
  sweep?: boolean;
  /** Mixed deployment only. Keep the original estimate even with a local capacity observation. */
  kvSweep?: boolean;
  kvSamples?: number;
  startup?: ReturnType<typeof checkedStartupPool>;
  /** Explicit diagnostic run under the assumption the point estimate can start. */
  conditional?: true;
  /** Use the saved concurrency as client cap. A trace supplies its own lengths. */
  jobs?: readonly Job[];
  /** Closed measurement with lengths but no observed timestamps. */
  closedLoopJobs?: true;
  /** Preserves the workbench target concurrency when a diagnostic bench trace replays at its own cap. */
  targetConcurrency?: number;
}

export interface SimulationExperiment extends Omit<Experiment, "configuration"> {
  configuration: SimulationConfiguration;
}

export function replayJobs(input: Experiment | SimulationExperiment) {
  const {
    jobs,
    configuration: { w },
    requests = w.concurrency,
  } = input;
  if (jobs !== undefined) {
    if (input.requests !== undefined || input.arrival !== undefined)
      throw Error("请求轨迹不能同时指定请求数或到达模式");
    validateJobs(jobs);
    if (input.closedLoopJobs && jobs.some((j) => j.arrivalMs !== 0))
      throw Error("闭环轨迹不能带有指定的到达时间");
    return jobs;
  }
  if (input.closedLoopJobs) throw Error("闭环回放缺少请求轨迹");
  if (!Number.isSafeInteger(requests) || requests < 1 || requests > maxReplayRequests)
    throw Error("请求数须为 1 到 " + maxReplayRequests + " 的整数");
  if (input.arrival !== undefined && input.arrival !== "burst" && input.arrival !== "target")
    throw Error("请求到达模式无效");
  if (input.arrival === "target" && (w.qps === undefined || !Number.isFinite(w.qps) || w.qps < 0.001))
    throw Error("按目标速率到达需要有效的 QPS");
  const gap = input.arrival === "target" ? 1000 / w.qps! : 0;
  return Array.from({ length: requests }, (_, i) => ({
    input: w.input,
    output: w.output,
    arrivalMs: i * gap,
  }));
}

/** Shared by the workbench worker and the offline plan replayer. This is a
 * sensitivity experiment. It cannot certify a service-level objective. */
export function runExperiment(input: Experiment | SimulationExperiment) {
  const {
    configuration: { m, s, w },
  } = input;
  const assumedLink = s.split && input.payloadGiBps === undefined && input.transferProfile === undefined;
  const paced = input.jobs === undefined && input.arrival === "target";
  const targetConcurrency = input.targetConcurrency ?? w.concurrency;
  if (
    !validSimulationWorkload(w, { needsQps: assumedLink || paced, needsReserve: assumedLink }) ||
    !Number.isSafeInteger(targetConcurrency) ||
    targetConcurrency < 1 ||
    targetConcurrency > 65536
  )
    throw Error("服务负载超出范围");
  const out = solve(m, s, w.isolated);
  if (out.pd && input.conditional) throw Error("仅混部支持假设启动成功的回放");
  const conditional =
    input.conditional === true &&
    out.plans[0]?.fourQuestions.q2Capacity.oomStatus === "tight_budget_oom_risk";
  const error = replayBlocker(m, out, conditional);
  if (error) throw Error(error);
  if (out.pd && (input.kvSweep || input.kvSamples !== undefined || input.startup))
    throw Error("仅混部实验支持逐副本 KV 容量对照");
  const rawExec = input.execution;
  if (out.pd && rawExec !== undefined) throw Error("执行路径对照仅适用于混部回放");
  const exec = out.pd ? null : snapshotExecution(rawExec);
  const jobs = replayJobs(input);
  const { meanPayloadBytes } = requestLayout(out, jobs);
  const planAssumptions = [...new Set(out.plans.flatMap((p) => pricingAssumptions(p)))];
  const deploymentTag = safeDeploymentDigest({ m, s, w }, out);
  const makeInfo = (clockAssumptions: readonly string[]) => ({
    model: m.name,
    revision: m.origin.revision ?? null,
    version: s.version,
    weight: s.weightPrecision,
    weightRevision: m.quant?.revision ?? null,
    weightSource: m.quant?.kind === "modelscope" ? "modelscope" : m.quant ? "local" : "scenario",
    deploymentTag,
    cards: out.cards,
    nodes: out.nodes,
    hardware: s.cardId,
    clientConcurrency: w.concurrency,
    targetWorkload: {
      input: w.input,
      output: w.output,
      concurrency: targetConcurrency,
    },
    requests: jobs.length,
    trace: !!input.jobs,
    traffic: input.jobs ? traceStats(jobs) : null,
    arrival:
      input.jobs && !input.closedLoopJobs
        ? ("trace" as const)
        : ((input.arrival ?? "burst") as "burst" | "target"),
    kernelRevision,
    execution: exec ? { ...exec } : null,
    conditions: out.plans.map((p) => p.inputSummary),
    planAssumptions,
    clockAssumptions,
    conditional,
    warning:
      (conditional ? "显存下界不足，本轮假设启动成功。" : "") +
      (clockAssumptions.length ? `${clockAssumptions.join("")}` : "") +
      "无卡模拟，算子表跨软件版本。按均匀路由估算，未计全部框架和服务开销。不可直接用于 SLO 验收。",
  });
  const arrival =
    input.jobs && !input.closedLoopJobs
      ? ("trace" as const)
      : ((input.arrival ?? "burst") as "burst" | "target");
  if (out.pd) {
    checkTransferSettings(input);
    const pd = out.pd;
    const rawOverhead = input.overheadMs;
    const overheadMs = rawOverhead === undefined ? 0 : rawOverhead;
    if (typeof overheadMs !== "number" || !Number.isFinite(overheadMs) || overheadMs < 0)
      throw Error("无效的请求、并发或跨池带宽");
    const minimumGiBps =
      w.qps !== undefined && w.reserve !== undefined
        ? targetMinimumGiBps(meanPayloadBytes, overheadMs, { qps: w.qps, reserve: w.reserve })
        : null;
    const payloadGiBps = input.payloadGiBps === undefined ? minimumGiBps : input.payloadGiBps;
    if (input.transferProfile === undefined && payloadGiBps === null)
      throw Error("仅固定开销已占满传输预算，任何带宽都无法达到目标。请指定实际带宽以分析差距。");
    const result = comparePullPlan(pd, jobs, {
      clientConcurrency: w.concurrency,
      ...(input.transferProfile !== undefined
        ? { transferProfile: input.transferProfile }
        : { payloadGiBps: payloadGiBps!, ...(rawOverhead !== undefined ? { overheadMs } : {}) }),
      ...(w.budget !== undefined ? { nodeBudget: w.budget } : {}),
      fromArrival: arrival !== "burst",
      sweep: input.sweep ?? false,
    });
    return {
      info: makeInfo(result.clockAssumptions),
      mode: "pd" as const,
      minimumGiBps,
      assumedLink: input.payloadGiBps === undefined && input.transferProfile === undefined,
      result,
    };
  }
  if (
    input.sweep ||
    input.transferProfile !== undefined ||
    input.payloadGiBps !== undefined ||
    input.overheadMs !== undefined
  )
    throw Error("只有分池实验使用跨池带宽和固定开销");
  const plan = out.plans[0]!;
  const pool = input.startup;
  const result = simulateFleet(plan, s.instanceCount, jobs, w.concurrency, exec!, { conditional });
  if (result.cards !== out.cards) throw Error("模拟与实际排卡不一致");
  const capacity =
    input.kvSweep || input.kvSamples !== undefined || pool
      ? compareCapacity(plan, result, jobs, w.concurrency, {
          exclusive: w.isolated,
          conditional,
          fromArrival: arrival !== "burst",
          ...(input.kvSamples !== undefined ? { maxSamples: input.kvSamples } : {}),
          execution: exec!,
          ...(pool ? { startup: pool } : {}),
        })
      : null;
  return { info: makeInfo(result.assumptions), mode: "mixed" as const, result, capacity };
}
export type ExperimentResult = ReturnType<typeof runExperiment>;

/** Sum step durations within each pool. Separate workers can overlap.
 * Display the composition of operator time, never add this up as service latency. */
export function operatorSources(run: ExperimentResult) {
  const groups =
    run.mode === "mixed"
      ? [
          {
            name: "混部",
            ms: run.result.basisMs,
            operators: run.result.operatorTimes,
            assumptions: run.result.assumptions,
          },
        ]
      : [
          {
            name: "Prefill",
            ms: run.result.current.prefill.basisMs,
            operators: run.result.current.prefill.operatorTimes,
            assumptions: run.result.current.prefill.clockAssumptions,
          },
          {
            name: "Decode",
            ms: run.result.current.decode.basisMs,
            operators: run.result.current.decode.operatorTimes,
            assumptions: run.result.current.decode.clockAssumptions,
          },
        ];
  return {
    revision: run.info.kernelRevision,
    versions: [...new Set(kernelSources.map((s) => s.version))].sort(),
    assumptions: run.info.clockAssumptions,
    groups,
  };
}
