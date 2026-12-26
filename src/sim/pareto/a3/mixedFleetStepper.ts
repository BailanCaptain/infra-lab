import { blocksAtLength } from "../../modelspec/kvAdmission";
import {
  type Batch,
  type Clock,
  createMixedInstanceCore,
  describe,
  type Job,
  type Limits,
  type MixedEnqueueEvent,
  type MixedInstanceCore,
  type MixedRequestResult,
  type MixedSimulationResult,
  type MixedStepTraceFrame,
  type ShortRequestFirstPolicy,
  type StepTime,
} from "./events";

export interface MixedFleetOptions<T extends StepTime = StepTime> {
  readonly instanceCount: number;
  readonly clientConcurrency?: number;
  readonly clientTurnaroundMs?: number;
  readonly prequeue?: boolean;
  readonly reserveFullInput?: boolean;
  readonly shortRequestFirst?: ShortRequestFirstPolicy;
  readonly onInstanceStepTrace?: (machineIndex: number, frame: MixedStepTraceFrame<T>) => void;
  readonly onInstanceRequestEnqueued?: (machineIndex: number, event: MixedEnqueueEvent) => void;
  readonly onTokenEmit?: (reqId: number, emitMs: number, prevEmitMs: number | null) => void;
  readonly onCriticalCost?: (machineIndex: number, cost: T, batch: Batch) => void;
}

export interface MixedFleetSimulationResult extends MixedSimulationResult {
  readonly instanceCount: number;
  readonly peakInFlight: number;
  readonly firstArrivalMs: number;
  readonly playbackEndMs: number;
  readonly perInstanceSteps: readonly number[];
  readonly assignedInstanceByReqId: readonly number[];
  readonly globalReqIdsByInstance: readonly (readonly number[])[];
}

export interface MixedFleetStepper {
  readonly totalJobs: number;
  readonly instanceCount: number;
  isDone(): boolean;
  stepCount(): number;
  nowMs(): number;
  stepOnce(): boolean;
  finish(): MixedFleetSimulationResult;
}

function positive(n: number): boolean {
  return Number.isSafeInteger(n) && n > 0;
}

/**
 * Multi-instance mixed-fleet discrete-event stepper (§4.2).
 *
 * Advances `instanceCount` colocated replicas on a single shared global clock:
 * completions at `now` are always collected before dispatching new requests,
 * global client concurrency `C` is strictly conserved across the entire fleet
 * (`inFlight <= C`, never `m * C`), and requests follow fixed `gid % instanceCount` routing.
 */
export function createMixedFleetStepper<T extends StepTime>(
  limits: Limits,
  jobs: readonly Job[],
  clock: Clock<T>,
  options: MixedFleetOptions<T>,
): MixedFleetStepper {
  const { instanceCount } = options;
  const { dp, cards, budget, maxSeqs, maxLength, blockSize, blocks, extraBlocks = 0 } = limits;
  const offsets = limits.blockOffsets;
  if (
    offsets !== undefined &&
    (offsets.length !== dp ||
      !offsets.includes(0) ||
      Array.from(offsets).some((n) => !Number.isSafeInteger(n) || n < 0 || !Number.isSafeInteger(n + blocks)))
  ) {
    throw new Error("Invalid DP block offsets");
  }
  const cap = options.clientConcurrency ?? jobs.length;
  const turnaround = options.clientTurnaroundMs ?? 0;
  if (
    !positive(instanceCount) ||
    (options.reserveFullInput !== undefined && typeof options.reserveFullInput !== "boolean") ||
    !Number.isFinite(turnaround) ||
    turnaround < 0 ||
    !jobs.length ||
    ![dp, cards, budget, maxSeqs, maxLength, blockSize, blocks, cap, limits.groups ?? 1].every(positive) ||
    !Number.isSafeInteger(extraBlocks) ||
    extraBlocks < 0
  ) {
    throw new Error("Invalid deployment or client limits");
  }

  let low = 1;
  let high = Infinity;
  const fits = (required: number): boolean => {
    if (required <= blocks) {
      low = Math.max(low, required);
      return true;
    }
    high = Math.min(high, required - 1);
    return false;
  };

  const assignedInstanceByReqId = new Array<number>(jobs.length);
  const globalReqIdsByInstance: number[][] = Array.from({ length: instanceCount }, () => []);

  const future = jobs
    .map((job, id) => {
      const { arrivalMs, input, output, cachedTokens = 0 } = job;
      if (
        !Number.isFinite(arrivalMs) ||
        arrivalMs < 0 ||
        !positive(input) ||
        !positive(output) ||
        !Number.isSafeInteger(cachedTokens) ||
        cachedTokens < 0 ||
        cachedTokens >= input ||
        cachedTokens % blockSize !== 0
      ) {
        throw new Error(`Invalid request or unaligned cached prefix at ${id}`);
      }
      const required = blocksAtLength(limits, input + output - 1);
      if (input + output > maxLength || !positive(required) || !fits(required)) {
        throw new Error(`Request exceeds model or per-lane KV capacity at ${id}`);
      }
      const machineIndex = id % instanceCount;
      assignedInstanceByReqId[id] = machineIndex;
      globalReqIdsByInstance[machineIndex]!.push(id);
      return { job, id, machineIndex };
    })
    .sort((a, b) => a.job.arrivalMs - b.job.arrivalMs);

  const cores: MixedInstanceCore[] = Array.from({ length: instanceCount }, (_, m) => {
    const instJobCount = globalReqIdsByInstance[m]!.length;
    const laneCount = Math.max(1, Math.min(dp, Math.max(1, instJobCount)));
    return createMixedInstanceCore(limits, clock, laneCount, {
      ...(options.prequeue !== undefined ? { prequeue: options.prequeue } : {}),
      ...(options.reserveFullInput !== undefined ? { reserveFullInput: options.reserveFullInput } : {}),
      ...(options.shortRequestFirst !== undefined ? { shortRequestFirst: options.shortRequestFirst } : {}),
      ...(options.onInstanceStepTrace
        ? { onStepTrace: (frame) => options.onInstanceStepTrace!(m, frame) }
        : {}),
      ...(options.onInstanceRequestEnqueued
        ? { onRequestEnqueued: (ev) => options.onInstanceRequestEnqueued!(m, ev) }
        : {}),
      ...(options.onTokenEmit ? { onTokenEmit: options.onTokenEmit } : {}),
      ...(options.onCriticalCost
        ? { onCriticalCost: (cost, batch) => options.onCriticalCost!(m, cost, batch) }
        : {}),
    });
  });

  const results: MixedRequestResult[] = [];
  let dispatched = 0;
  let now = future[0]!.job.arrivalMs;
  const origin = now;
  let globalEvents = 0;
  let peakBlocks = 0;
  let peakQueue = 0;
  let peakInFlight = 0;

  function readyAt(i: number): number {
    const arrival = future[i]!.job.arrivalMs;
    if (!turnaround || i < cap) return arrival;
    const released = results[i - cap]!.endMs + turnaround;
    if (!Number.isFinite(released)) throw new Error("Invalid client turnaround time");
    return Math.max(arrival, released);
  }

  function nextGlobalArrival(): number {
    if (dispatched < future.length && dispatched - results.length < cap) {
      return readyAt(dispatched);
    }
    return Infinity;
  }

  function stepOnce(): boolean {
    if (results.length >= jobs.length) return false;

    // 1. Collect all completions at exact global timestamp `now` first.
    for (let m = 0; m < cores.length; m++) {
      const core = cores[m]!;
      if (core.nextStepEndMs() === now) {
        core.completeStep(now, (res) => {
          results.push(res);
        });
      }
    }
    if (results.length >= jobs.length) return false;

    // 2. Dispatch newly ready requests in source order under global concurrency cap `C`.
    while (dispatched < future.length && dispatched - results.length < cap) {
      const at = readyAt(dispatched);
      if (at > now) break;
      const entry = future[dispatched++]!;
      const enqueueMs = Math.max(at, now);
      cores[entry.machineIndex]!.enqueue(entry.job, entry.id, enqueueMs);
    }

    const inFlight = dispatched - results.length;
    if (inFlight > peakInFlight) peakInFlight = inFlight;

    // 3. Start next step on every idle instance that has queued or running work.
    for (let m = 0; m < cores.length; m++) {
      const core = cores[m]!;
      if (!core.isBusy() && core.hasWork()) {
        core.startStep(now, fits);
      }
    }

    // 4. Track fleet-wide peaks.
    let usedTotal = 0;
    let waitingTotal = 0;
    for (let m = 0; m < cores.length; m++) {
      usedTotal += cores[m]!.usedBlocks();
      waitingTotal += cores[m]!.waitingCount();
    }
    if (usedTotal > peakBlocks) peakBlocks = usedTotal;
    if (waitingTotal > peakQueue) peakQueue = waitingTotal;

    // 5. Advance to minimum next step completion or global arrival.
    let next = nextGlobalArrival();
    for (let m = 0; m < cores.length; m++) {
      const end = cores[m]!.nextStepEndMs();
      if (end < next) next = end;
    }
    if (!Number.isFinite(next) || next < now) {
      throw new Error("Multi-instance mixed fleet scheduling stalled");
    }
    if (next === now) {
      // Defensive guard against zero-progress loop if an arrival arrived at exact `now`
      // without being dispatched (should never happen since step 2 dispatched all `at <= now`).
      throw new Error("Multi-instance mixed fleet clock did not advance");
    }
    now = next;
    globalEvents++;
    return results.length < jobs.length;
  }

  function finish(): MixedFleetSimulationResult {
    const elapsedMs = now - origin;
    const totalOutput = jobs.reduce((sum, j) => sum + j.output, 0);
    const outputPerSecond = (totalOutput * 1000) / elapsedMs;
    const totalBusyMs = cores.reduce((sum, c) => sum + c.busyMs(), 0);
    const totalMeasuredMs = cores.reduce((sum, c) => sum + c.measuredMs(), 0);
    const totalSteps = cores.reduce((sum, c) => sum + c.stepCount(), 0);
    const peakLaneBlocks = cores.reduce((mx, c) => Math.max(mx, c.peakLaneBlocks()), 0);
    const totalCards = cards * instanceCount;

    return {
      instanceCount,
      peakInFlight,
      firstArrivalMs: origin,
      playbackEndMs: now,
      perInstanceSteps: Object.freeze(cores.map((c) => c.stepCount())),
      assignedInstanceByReqId: Object.freeze(assignedInstanceByReqId),
      globalReqIdsByInstance: Object.freeze(globalReqIdsByInstance.map((arr) => Object.freeze(arr))),
      elapsedMs,
      outputPerSecond,
      outputPerCard: outputPerSecond / totalCards,
      stableBlocks: { low, high: Number.isFinite(high) ? high : null },
      steps: totalSteps,
      peakQueue,
      peakBlocks,
      peakLaneBlocks,
      deferredRequests: results.filter((r) => r.deferred).length,
      preemptions: results.reduce((sum, r) => sum + r.preemptions, 0),
      busyFraction: totalBusyMs / (elapsedMs * instanceCount),
      measuredTimeFraction: totalBusyMs > 0 ? totalMeasuredMs / totalBusyMs : 0,
      queueMs: describe(results.map((r) => r.queueMs))!,
      ttftMs: describe(results.map((r) => r.ttftMs))!,
      tpotMs: describe(results.flatMap((r) => (r.tpotMs === null ? [] : [r.tpotMs]))),
      requests: results.sort((a, b) => a.id - b.id),
    };
  }

  return {
    totalJobs: jobs.length,
    instanceCount,
    isDone: () => results.length >= jobs.length,
    stepCount: () => globalEvents,
    nowMs: () => now,
    stepOnce,
    finish,
  };
}

export function simulateMixedFleet<T extends StepTime>(
  limits: Limits,
  jobs: readonly Job[],
  clock: Clock<T>,
  options: MixedFleetOptions<T>,
): MixedFleetSimulationResult {
  const stepper = createMixedFleetStepper(limits, jobs, clock, options);
  while (!stepper.isDone()) stepper.stepOnce();
  return stepper.finish();
}
