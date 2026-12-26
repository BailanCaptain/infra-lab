import type { DeployPlanReport } from "../../modelspec/deployCalculator";
import { type Execution, sameExecution, snapshotExecution, unsupportedExecution } from "./clockSupport";
import { addStepUs, emptyTimes, snapshotCustomStepBill, sumOperators, sumSemanticOps } from "./costBasis";
import {
  type Clock,
  type Job,
  type Limits,
  limitsFromPlan,
  type MixedEnqueueEvent,
  type MixedStepTraceFrame,
  type ShortRequestFirstPolicy,
  type StepRecord,
  simulate,
} from "./events";
import { kernelRevision } from "./kernels";
import {
  clockExecution,
  isNativeClock,
  operatorClock,
  pricingAssumptions,
  type Stage,
  type StepBill,
  stages,
} from "./operatorClock";

type Phase = "prefill" | "mixed" | "decode";
type Representative = {
  batch: number;
  cost: StepBill;
  prefillTokens: number;
  decodeTokens: number;
  context: number;
};
type Bucket = { steps: number; durationMs: number; representative: Representative | null };
const empty = (): Bucket => ({ steps: 0, durationMs: 0, representative: null });

interface Bin {
  startMs: number;
  endMs: number;
  steps: number;
  prefillTokens: number;
  decodeTokens: number;
  peakWaiting: number;
  peakBlocks: number;
  busyMs: number;
}
function merge(a: Bin, b: Bin): Bin {
  return {
    startMs: a.startMs,
    endMs: b.endMs,
    steps: a.steps + b.steps,
    prefillTokens: a.prefillTokens + b.prefillTokens,
    decodeTokens: a.decodeTokens + b.decodeTokens,
    peakWaiting: Math.max(a.peakWaiting, b.peakWaiting),
    peakBlocks: Math.max(a.peakBlocks, b.peakBlocks),
    busyMs: a.busyMs + b.busyMs,
  };
}

/** Bound memory for long-running schedules. Each downsampling pass joins
 * adjacent time intervals and preserves token, time and peak counts. */
function timeline() {
  const bins: Bin[] = [];
  let stride = 1;
  function append(step: StepRecord) {
    if (bins.length === 256 && bins.at(-1)!.steps === stride) {
      for (let i = 0; i < 128; i++) bins[i] = merge(bins[i * 2]!, bins[i * 2 + 1]!);
      bins.length = 128;
      stride *= 2;
    }
    const { startMs, endMs, prefillTokens, decodeTokens, waiting, blocks } = step;
    const next = {
      startMs,
      endMs,
      steps: 1,
      prefillTokens,
      decodeTokens,
      peakWaiting: waiting,
      peakBlocks: blocks,
      busyMs: endMs - startMs,
    };
    const last = bins.at(-1);
    if (last && last.steps < stride) bins[bins.length - 1] = merge(last, next);
    else bins.push(next);
  }
  return { append, bins };
}

export interface OperatorTraceOptions {
  readonly onStepTrace?: (frame: MixedStepTraceFrame<StepBill>) => void;
  readonly onRequestEnqueued?: (event: MixedEnqueueEvent) => void;
  readonly shortRequestFirst?: ShortRequestFirstPolicy;
}

export function simulatePlan(
  plan: DeployPlanReport,
  jobs: readonly Job[],
  clientConcurrency: number,
  mode: Execution = {},
  traceOptions?: OperatorTraceOptions,
) {
  const exec = snapshotExecution(mode);
  const limits = limitsFromPlan(plan);
  return replayOperators(plan, limits, jobs, clientConcurrency, exec, undefined, traceOptions);
}

/** The historical benchmark also runs with a dedicated high KV budget
 * because its actual post-initialization block count was never published.
 * Interactive plans must use simulatePlan and the real calculated pool. */
export function replayOperators(
  plan: DeployPlanReport,
  limits: Limits,
  jobs: readonly Job[],
  clientConcurrency: number,
  mode: Execution = {},
  customClock?: Clock<StepBill>,
  traceOptions?: OperatorTraceOptions,
) {
  const exec = snapshotExecution(mode);
  const execReason = unsupportedExecution(plan, exec);
  if (execReason) throw Error(execReason);
  if (customClock) {
    const cExec = clockExecution(customClock);
    if (cExec && !sameExecution(cExec, exec)) throw Error("注入时钟与执行配置不一致");
  }
  const rawClock = customClock ?? operatorClock(plan, exec);
  const cfgDp = rawClock.configuredDp;
  const checkedClock: Clock<StepBill> = isNativeClock(rawClock)
    ? rawClock
    : Object.assign(
        (
          b: Parameters<Clock>[0],
          a: number,
          g?: number,
          m?: number,
          u?: boolean,
          d?: number,
          l?: readonly number[],
        ) => snapshotCustomStepBill(rawClock(b, a, g, m, u, d, l)),
        cfgDp !== undefined ? { configuredDp: cfgDp } : {},
      );
  const phases: Record<Phase, Bucket> = { prefill: empty(), decode: empty(), mixed: empty() };
  const byStage = Object.fromEntries(stages.map((s) => [s, 0])) as Record<Stage, number>;
  const byBasis = emptyTimes();
  const operators = sumOperators();
  const semantic = sumSemanticOps();
  const chargedAssumptions = new Set<string>();
  const line = timeline();
  const graph = exec.graphPadding
    ? { decode: 0, mixed: 0, eager: 0, unknown: 0, paddedSteps: 0, extraRows: 0 }
    : null;
  const summary = simulate(limits, jobs, checkedClock, {
    clientConcurrency,
    prequeue: !!exec.prequeue,
    reserveFullInput: exec.reserveFullInput !== false,
    ...(traceOptions?.onStepTrace ? { onStepTrace: traceOptions.onStepTrace } : {}),
    ...(traceOptions?.onRequestEnqueued ? { onRequestEnqueued: traceOptions.onRequestEnqueued } : {}),
    ...(traceOptions?.shortRequestFirst ? { shortRequestFirst: traceOptions.shortRequestFirst } : {}),
    onStep: line.append,
    onCriticalCost: (cost, batch) => {
      if (graph) {
        const shape = cost.graph;
        graph[shape?.kind ?? "unknown"]++;
        if (shape && shape.executed > shape.scheduled) {
          graph.paddedSteps++;
          graph.extraRows += shape.executed - shape.scheduled;
        }
      }
      const phase = batch.chunks.length ? (batch.contexts.length ? "mixed" : "prefill") : "decode";
      const bucket = phases[phase];
      bucket.steps++;
      bucket.durationMs += cost.ms;
      if (!bucket.representative || bucket.representative.cost.ms < cost.ms) {
        bucket.representative = {
          batch: bucket.steps,
          cost,
          prefillTokens: batch.chunks.reduce((n, c) => n + c.tokens, 0),
          decodeTokens: batch.contexts.length,
          context: batch.contexts.reduce((a, b) => Math.max(a, b), 0),
        };
      }
      for (const note of cost.assumptions ?? []) chargedAssumptions.add(note);
      for (const k of stages) byStage[k] += cost.stageUs[k] / 1000;
      addStepUs(byBasis, cost.basisUs);
      operators.add(cost.charges);
      semantic.add(cost.charges);
    },
  });
  return {
    kind: "operator-simulation" as const,
    revision: kernelRevision,
    assumptions: [...chargedAssumptions],
    planAssumptions: pricingAssumptions(plan),
    execution: exec,
    graph,
    limits,
    clientConcurrency,
    phases,
    stageMs: byStage,
    basisMs: byBasis,
    operatorTimes: operators.items(),
    semanticTimes: semantic.items(),
    bins: line.bins,
    ...summary,
  };
}
export type OperatorReport = ReturnType<typeof simulatePlan>;
