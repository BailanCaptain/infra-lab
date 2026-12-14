import { simulateFleet } from "../../../sim/pareto/a3/fleet";
import { kernelRevision } from "../../../sim/pareto/a3/kernels";
import { preparePullPlan } from "../../../sim/pareto/a3/pullPlan";
import { traceStats } from "../../../sim/pareto/a3/requestTrace";
import { requestLimits, serviceMargin } from "../../../sim/pareto/a3/serviceMargin";
import { latencyWindow, scoreService } from "../../../sim/pareto/a3/serviceWindow";
import {
  checkTransferSettings,
  type TransferSettings,
  transferData,
} from "../../../sim/pareto/a3/transferProfile";
import type { Configuration } from "./archive";
import {
  type Experiment,
  replayJobs,
  type ScoreCriteria,
  type SimulationConfiguration,
  validSimulationWorkload,
} from "./experiment";
import { sha256Hex } from "./measurement";
import { defaultLoad, replayBlocker, type Workload } from "./performance";
import { solve } from "./plan";
import { requestLayout } from "./requestLayout";
import {
  diffCandidateScheduler,
  hasFixedSchedulerDrift,
  type SchedulerParamChange,
  type SchedulerSearchMode,
  type SearchResult,
} from "./search";

export interface CandidateRun extends Pick<Experiment, "jobs" | "arrival" | "requests">, TransferSettings {
  configuration: Configuration | SimulationConfiguration;
  rows: Pick<SearchResult["rows"][number], "label" | "next" | "cards" | "nodes">[];
  schedulerMode?: SchedulerSearchMode;
}

function message(e: unknown) {
  return e instanceof Error ? e.message : "当前候选不能回放";
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return Object.fromEntries(entries.map(([k, v]) => [k, canonicalize(v)]));
  }
  return value;
}

export function physicalCandidateTaskKey(input: CandidateRun): string {
  const {
    configuration: { m, s, w },
    payloadGiBps,
    overheadMs = 0,
    transferProfile,
  } = input;
  const arrival: "burst" | "target" | "trace" = input.jobs ? "trace" : (input.arrival ?? "burst");
  const hasPools = s.split || input.rows.some((r) => r.next.split);
  const assumedLink = hasPools && payloadGiBps === undefined && transferProfile === undefined;
  const simQps = assumedLink || arrival === "target" ? (w.qps ?? null) : null;
  const simReserve = assumedLink ? (w.reserve ?? null) : null;
  const payload = JSON.stringify([
    m.id,
    m.name,
    canonicalize(m.origin),
    canonicalize(m.quant ?? null),
    canonicalize(m.source),
    canonicalize(s),
    input.rows.map((r) => [r.label, r.cards, r.nodes, canonicalize(r.next)]),
    input.schedulerMode ?? "joint",
    w.input,
    w.output,
    w.concurrency,
    w.isolated,
    simQps,
    simReserve,
    input.jobs ? ["trace", canonicalize(input.jobs)] : [arrival, input.requests ?? w.concurrency * 4],
    payloadGiBps ?? null,
    overheadMs,
    canonicalize(transferProfile ?? null),
  ]);
  return sha256Hex(new TextEncoder().encode(payload));
}

/** Compare the plans as displayed. Never multiply a service cap by the
 * replica count or alter a candidate's tensor/data parallel degrees. */
export function replayCandidates(input: CandidateRun, progress?: (done: number, total: number) => void) {
  const {
    configuration: { m, w, s },
    payloadGiBps,
    overheadMs = 0,
    transferProfile,
  } = input;
  checkTransferSettings(input);
  const paced = input.jobs === undefined && input.arrival === "target";
  if (!validSimulationWorkload(w, { needsQps: paced, needsReserve: false })) throw Error("服务负载超出范围");
  if (
    !Number.isFinite(overheadMs) ||
    overheadMs < 0 ||
    (payloadGiBps !== undefined && (!Number.isFinite(payloadGiBps) || payloadGiBps <= 0))
  )
    throw Error("跨池净带宽须为正，固定开销不能为负");
  const jobs = replayJobs(
    input.jobs === undefined && input.requests === undefined
      ? { ...input, requests: w.concurrency * 4 }
      : input,
  );
  const arrival: "burst" | "target" | "trace" = input.jobs ? "trace" : (input.arrival ?? "burst");
  const closed = arrival === "burst";
  const schedulerMode: SchedulerSearchMode = input.schedulerMode ?? "joint";
  const list = [{ label: "当前部署", next: s }, ...input.rows];
  const options = list.map(({ label, next }, i) => {
    const position = i - 1;
    const schedulerChanges: readonly SchedulerParamChange[] =
      position < 0 ? [] : diffCandidateScheduler(m, s, next, w.isolated);
    const meta = {
      label,
      position,
      mode: next.split ? ("pd" as const) : ("mixed" as const),
      precision: next.weightPrecision,
      schedulerChanges,
    };
    try {
      if (next.version !== s.version || next.cardId !== s.cardId) throw Error("硬件或推理版本与本次搜索不符");
      if (
        schedulerMode === "fixed" &&
        position >= 0 &&
        hasFixedSchedulerDrift(m, s, next, w.input, w.isolated)
      )
        throw Error("固定调度参数模式下候选改动了调度配置");
      const out = solve(m, next, w.isolated);
      const row = input.rows[position];
      if (row && (row.cards !== out.cards || row.nodes !== out.nodes))
        throw Error("候选与实际物理卡排布不符");
      const error = replayBlocker(m, out);
      if (error) throw Error(error);
      return { meta, out, next, bytes: requestLayout(out, jobs).meanPayloadBytes } as const;
    } catch (e) {
      return { meta, error: message(e) } as const;
    }
  });
  // Never infer a faster network for a topology just because it moves
  // more KV. Sweep two *shared* rates when the link is unspecified.
  const peak = options.reduce((n, x) => Math.max(n, x.bytes ?? 0), 0);
  const inferred = peak > 0 && payloadGiBps === undefined && transferProfile === undefined;
  if (inferred && !validSimulationWorkload(w, { needsQps: true, needsReserve: true }))
    throw Error("服务负载超出范围");
  const goals: ScoreCriteria = {
    first: w.first ?? defaultLoad.first,
    next: w.next ?? defaultLoad.next,
    percentile: w.percentile ?? defaultLoad.percentile,
    budget: w.budget ?? defaultLoad.budget,
    qps: w.qps ?? defaultLoad.qps,
    reserve: w.reserve ?? defaultLoad.reserve,
  };
  const required = goals.qps / (1 - goals.reserve / 100);
  const time = 1000 / required - overheadMs;
  const threshold = peak && time > 0 ? (1000 * peak) / 2 ** 30 / time : null;
  const bands =
    transferProfile !== undefined
      ? []
      : payloadGiBps !== undefined
        ? [payloadGiBps]
        : threshold
          ? [threshold, 2 * threshold]
          : [];
  function measure(
    profile: ReturnType<typeof latencyWindow>,
    outputPerCard: number,
    outputPerSecond: number,
    withinBudget: boolean,
  ) {
    const score = scoreService(profile, goals);
    const margin = closed
      ? serviceMargin(profile.elapsedMs, score, goals, {
          count: 1,
          limits: requestLimits(profile.timings, goals),
        })
      : null;
    return {
      profile,
      score,
      elapsedMs: profile.elapsedMs,
      outputPerCard,
      outputPerSecond,
      margin,
      passes:
        withinBudget &&
        score.meetsLatency &&
        (closed ? score.goodQps >= required * (1 - 8 * Number.EPSILON) : score.pass === score.total),
    };
  }
  const samples = options.map(({ meta, out, next, bytes, error }, i) => {
    try {
      if (!out || !next) throw Error(error);
      const withinBudget = out.nodes <= goals.budget;
      const record = { ...meta, nodes: out.nodes, cards: out.cards, withinBudget };
      if (!out.pd) {
        const r = simulateFleet(out.plans[0]!, next.instanceCount, jobs, w.concurrency);
        if (r.cards !== out.cards) throw Error("回放与当前物理卡口径不符");
        const value = measure(latencyWindow(r, !closed), r.outputPerCard, r.outputPerSecond, withinBudget);
        const q = out.plans[0]!.fourQuestions.q2Capacity;
        const [lo, hi] = q.usableBlocksRange;
        return {
          ...record,
          clockAssumptions: r.assumptions,
          values: [value],
          kvStable:
            lo >= q.blocksPerMaxSeq && lo >= r.stableBlocks.low && hi <= (r.stableBlocks.high ?? Infinity),
          error: null,
        };
      }
      if (transferProfile === undefined && !bands.length)
        throw Error("固定开销已占满传输预算，请指定同一带宽比较");
      const { run, logical, assumptions } = preparePullPlan(out.pd, jobs, {
        clientConcurrency: w.concurrency,
        ...(transferProfile !== undefined ? { transferProfile } : { payloadGiBps: bands[0]!, overheadMs }),
        ...(w.budget !== undefined ? { nodeBudget: w.budget } : {}),
      });
      const candidateAssumptions = new Set<string>();
      const values = (transferProfile !== undefined ? [assumptions.payloadGiBps] : bands).map((link) => {
        const r = run(next.instanceCount, next.decode.instanceCount, link);
        if (r.layout.totalPhysicalCards !== out.cards || r.layout.totalNodes !== out.nodes)
          throw Error("分池排布与回放不一致");
        for (const note of [...r.prefill.clockAssumptions, ...r.decode.clockAssumptions])
          candidateAssumptions.add(note);
        return {
          ...measure(latencyWindow(r, !closed), r.outputPerCard, r.outputPerSecond, withinBudget),
          payloadGiBps: link,
          linkBusy: r.linkBusyFraction,
          pBusy: r.prefill.busyFraction,
          dBusy: r.decode.busyFraction,
        };
      });
      return {
        ...record,
        clockAssumptions: [...candidateAssumptions],
        values,
        logical,
        bytes,
        curve: assumptions.curve,
        error: null,
      };
    } catch (e) {
      return { ...meta, clockAssumptions: [] as readonly string[], values: [], error: message(e) };
    } finally {
      progress?.(i + 1, options.length);
    }
  });
  const [current, ...rows] = samples;
  const covered = rows.filter((x) => x.values.length);
  const passing = covered.filter((x) => x.values.every((r) => r.passes));
  const conditional = covered.filter(
    (x) => x.values.some((r) => r.passes) && !x.values.every((r) => r.passes),
  );
  const workload: Workload = {
    input: w.input,
    output: w.output,
    first: goals.first,
    next: goals.next,
    qps: goals.qps,
    reserve: goals.reserve,
    budget: goals.budget,
    percentile: goals.percentile,
    isolated: w.isolated,
    concurrency: w.concurrency,
  };
  const taskKey = physicalCandidateTaskKey(input);
  return {
    info: {
      taskKey,
      model: m.name,
      revision: m.origin.revision ?? null,
      weightRevision: m.quant?.revision ?? null,
      version: s.version,
      card: s.cardId,
      kernelRevision,
      workload,
      schedulerMode,
      arrival,
      requests: jobs.length,
      traffic: input.jobs ? traceStats(jobs) : null,
      required: closed ? required : null,
      inferred,
      curve: transferProfile !== undefined ? transferData(transferProfile).label : null,
      bands,
      overheadMs,
      clockAssumptions: [...new Set(samples.flatMap((x) => x.clockAssumptions))],
    },
    current: current!,
    rows,
    coverage: covered.length,
    passing: passing.length,
    conditional: conditional.length,
  };
}
export type CandidateReplay = ReturnType<typeof replayCandidates>;

function scoreSample<T extends CandidateReplay["rows"][number]>(
  item: T,
  w: ScoreCriteria,
  closed: boolean,
  required: number,
): T {
  if (item.error !== null) return item;
  const withinBudget = item.nodes <= w.budget;
  const values = item.values.map((v) => {
    const score = scoreService(v.profile, w);
    const margin = closed
      ? serviceMargin(v.profile.elapsedMs, score, w, {
          count: 1,
          limits: requestLimits(v.profile.timings, w),
        })
      : null;
    const passes =
      withinBudget &&
      score.meetsLatency &&
      (closed ? score.goodQps >= required * (1 - 8 * Number.EPSILON) : score.pass === score.total);
    return { ...v, score, margin, passes };
  });
  return { ...item, withinBudget, values } as T;
}

export function matchesCandidateReplayTask(report: CandidateReplay, input: CandidateRun): boolean {
  return typeof report.info.taskKey === "string" && report.info.taskKey === physicalCandidateTaskKey(input);
}

export function validScoreCriteria(w: ScoreCriteria): boolean {
  return (
    Number.isSafeInteger(w.budget) &&
    w.budget >= 1 &&
    w.budget <= 100000 &&
    [w.first, w.next, w.qps].every(
      (n) => typeof n === "number" && Number.isFinite(n) && n >= 0.001 && n <= 1e7,
    ) &&
    typeof w.reserve === "number" &&
    Number.isFinite(w.reserve) &&
    w.reserve >= 0 &&
    w.reserve <= 90 &&
    (w.percentile === "P50" || w.percentile === "P95")
  );
}

export function canRescoreCandidateReplay(report: CandidateReplay, w: ScoreCriteria): boolean {
  if (!validScoreCriteria(w)) return false;
  if (report.info.arrival === "target" && !Object.is(w.qps, report.info.workload.qps)) return false;
  if (
    report.info.inferred &&
    (!Object.is(w.qps, report.info.workload.qps) || !Object.is(w.reserve, report.info.workload.reserve))
  )
    return false;
  return true;
}

export function scoreCandidateReplay(report: CandidateReplay, w: ScoreCriteria): CandidateReplay {
  if (!validScoreCriteria(w)) throw Error("服务评分参数超出有效范围");
  if (report.info.arrival === "target" && !Object.is(w.qps, report.info.workload.qps))
    throw Error("按目标速率到达的回放结果已绑定采样 QPS，修改 QPS 后需重新回放");
  if (
    report.info.inferred &&
    (!Object.is(w.qps, report.info.workload.qps) || !Object.is(w.reserve, report.info.workload.reserve))
  )
    throw Error("自动反推共享带宽的分池回放已绑定采样 QPS 与预留，修改后需重新回放");
  const closed = report.info.arrival === "burst";
  const required = w.qps / (1 - w.reserve / 100);
  const current = scoreSample(report.current, w, closed, required);
  const rows = report.rows.map((item) => scoreSample(item, w, closed, required));
  const covered = rows.filter((x) => x.values.length);
  const passing = covered.filter((x) => x.values.every((r) => r.passes));
  const conditional = covered.filter(
    (x) => x.values.some((r) => r.passes) && !x.values.every((r) => r.passes),
  );
  return {
    ...report,
    info: {
      ...report.info,
      workload: {
        ...report.info.workload,
        first: w.first,
        next: w.next,
        percentile: w.percentile,
        budget: w.budget,
        qps: w.qps,
        reserve: w.reserve,
      },
      required: closed ? required : null,
    },
    current,
    rows,
    coverage: covered.length,
    passing: passing.length,
    conditional: conditional.length,
  };
}
