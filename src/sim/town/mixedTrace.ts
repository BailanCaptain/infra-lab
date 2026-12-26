import { blocksAtLength } from "../modelspec/kvAdmission";
import type { Batch, Job, Limits } from "../pareto/a3/events";

export interface MixedActiveSeqSnapshot {
  readonly id: number;
  readonly tokens: number;
  readonly prefix: number;
  readonly emitted: number;
  readonly outputOrdinal: number;
  readonly phase: "prefill" | "decode" | "rebuild";
  readonly existing: boolean;
  readonly blocks: number;
  readonly freedBlocks: number;
}

export interface MixedPreemptionEvent {
  readonly triggerReqId: number;
  readonly evictedReqId: number;
  readonly evictedBlocks: number;
  readonly triggerPriorBlocks: number;
  readonly laneUsedBefore: number;
  readonly neededBlocks: number;
  readonly requestedTokens: number;
}

export interface MixedLaneStepSnapshot {
  readonly active: readonly MixedActiveSeqSnapshot[];
  readonly evicted: readonly number[];
  readonly preemptions: readonly MixedPreemptionEvent[];
  readonly waiting: readonly number[];
  readonly allWaitingIds: readonly number[];
  readonly scheduledTokens: number;
  readonly usedBlocks: number;
}

export interface MixedStepTraceFrame {
  readonly stepIndex: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly lanes: readonly [MixedLaneStepSnapshot];
}

export interface MixedTraceRequestResult {
  readonly id: number;
  readonly arrivalMs: number;
  readonly startMs: number;
  readonly firstMs: number;
  readonly endMs: number;
  readonly ttftMs: number;
  readonly tpotMs: number | null;
  readonly preemptions: number;
}

export interface MixedTraceResult {
  readonly steps: number;
  readonly peakBlocks: number;
  readonly preemptions: number;
  readonly requests: readonly MixedTraceRequestResult[];
}

export interface MixedTraceOptions {
  readonly reserveFullInput?: boolean;
  readonly onTokenEmit?: (reqId: number, emitMs: number, prevEmitMs: number | null) => void;
  readonly onStepTrace?: (frame: MixedStepTraceFrame) => void;
}

interface SeqState {
  readonly id: number;
  readonly job: Job;
  readonly arrival: number;
  start: number | null;
  first: number | null;
  lastEmitMs: number | null;
  emitted: number;
  computed: number;
  allocated: number;
  preemptions: number;
}

/**
 * Self-contained single-lane (dp=1) deterministic chunked-prefill & KV preemption
 * scheduler tracer for the town scenarios. Keeps town independent of uncommitted
 * workbench extensions in pareto/a3/events.ts while preserving exact scheduling semantics.
 */
export function simulateMixedTrace(
  limits: Limits,
  jobs: readonly Job[],
  clock: (batch: Batch) => { ms: number },
  options: MixedTraceOptions = {},
): MixedTraceResult {
  const { budget, maxSeqs, maxLength, blockSize, blocks } = limits;
  const reserveFullInput = options.reserveFullInput !== false;
  const future = jobs
    .map((job, id) => {
      const cached = job.cachedTokens ?? 0;
      const required = blocksAtLength(limits, job.input + job.output - 1);
      if (job.input + job.output > maxLength || required > blocks || cached % blockSize !== 0) {
        throw new Error(`Request exceeds model or per-lane KV capacity at ${id}`);
      }
      return { job, id };
    })
    .sort((a, b) => a.job.arrivalMs - b.job.arrivalMs);

  const running: SeqState[] = [];
  const waiting: SeqState[] = [];
  const results: MixedTraceRequestResult[] = [];
  let used = 0;
  let index = 0;
  let now = future[0]!.job.arrivalMs;
  let steps = 0;
  let peakBlocks = 0;

  const arrive = (until: number) => {
    while (index < future.length) {
      const at = future[index]!.job.arrivalMs;
      if (at > until || (at === until && until > now)) break;
      const { job, id } = future[index++]!;
      waiting.push({
        id,
        job,
        arrival: Math.max(at, now),
        start: null,
        first: null,
        lastEmitMs: null,
        emitted: 0,
        computed: job.cachedTokens ?? 0,
        allocated: 0,
        preemptions: 0,
      });
    }
  };

  while (results.length < jobs.length) {
    if (index === results.length) now = Math.max(now, future[index]!.job.arrivalMs);
    arrive(now);

    const batch: Batch = { chunks: [], contexts: [], logits: 0 };
    const emit: SeqState[] = [];
    const activeSnap: MixedActiveSeqSnapshot[] = [];
    const evictedIds: number[] = [];
    const preemptionEvents: MixedPreemptionEvent[] = [];

    let remBudget = budget;
    let evicted = false;
    for (let i = 0; remBudget > 0 && i < maxSeqs; i++) {
      const isRunning = i < running.length;
      if (!isRunning && (evicted || !waiting.length || waiting[0]!.arrival > now)) break;
      const r = isRunning ? running[i]! : waiting[0]!;
      const known = r.job.input + r.emitted;
      if (!isRunning && reserveFullInput && used + blocksAtLength(limits, known) > blocks) {
        break;
      }
      const deficit = known - r.computed;
      const n = Math.min(remBudget, deficit);
      const needed = blocksAtLength(limits, r.computed + n);
      let stopSelection = false;
      while (used + needed - r.allocated > blocks) {
        if (!isRunning) {
          stopSelection = true;
          break;
        }
        const last = running.pop()!;
        evictedIds.push(last.id);
        preemptionEvents.push({
          triggerReqId: r.id,
          evictedReqId: last.id,
          evictedBlocks: last.allocated,
          triggerPriorBlocks: r.allocated,
          laneUsedBefore: used,
          neededBlocks: needed,
          requestedTokens: n,
        });
        used -= last.allocated;
        last.allocated = 0;
        last.computed = 0;
        last.preemptions += 1;
        waiting.unshift(last);
        evicted = true;
        if (last === r) {
          stopSelection = true;
          break;
        }
      }
      if (stopSelection) break;
      if (!isRunning) {
        running.push(waiting.shift()!);
        r.start ??= now;
      }
      used += needed - r.allocated;
      r.allocated = needed;
      const prevComputed = r.computed;
      if (r.emitted > 0 && deficit === 1) batch.contexts.push(r.computed + 1);
      else batch.chunks.push({ tokens: n, prefix: r.computed });
      remBudget -= n;
      const outputOrdinal = n === deficit ? r.emitted + 1 : 0;
      activeSnap.push({
        id: r.id,
        tokens: n,
        prefix: prevComputed,
        emitted: r.emitted,
        outputOrdinal,
        phase: r.emitted === 0 ? "prefill" : deficit === 1 ? "decode" : "rebuild",
        existing: isRunning,
        blocks: r.allocated,
        freedBlocks: outputOrdinal === r.job.output ? r.allocated : 0,
      });
      r.computed += n;
      if (n === deficit) {
        emit.push(r);
        batch.logits += 1;
      }
    }

    if (batch.chunks.length + batch.contexts.length === 0) throw new Error("No schedulable batch");
    const { ms } = clock(batch);
    const end = now + ms;
    const eligibleWaiting = waiting.filter((r) => r.arrival <= now);
    options.onStepTrace?.({
      stepIndex: steps,
      startMs: now,
      endMs: end,
      lanes: [
        {
          active: activeSnap,
          evicted: evictedIds,
          preemptions: preemptionEvents,
          waiting: eligibleWaiting.map((r) => r.id),
          allWaitingIds: waiting.map((r) => r.id),
          scheduledTokens: activeSnap.reduce((sum, item) => sum + item.tokens, 0),
          usedBlocks: used,
        },
      ],
    });

    steps += 1;
    peakBlocks = Math.max(peakBlocks, used);
    arrive(end);

    for (const r of emit) {
      const prevEmitMs = r.lastEmitMs;
      r.first ??= end;
      r.lastEmitMs = end;
      options.onTokenEmit?.(r.id, end, prevEmitMs);
      if (++r.emitted === r.job.output) {
        results.push({
          id: r.id,
          arrivalMs: r.arrival,
          startMs: r.start!,
          firstMs: r.first,
          endMs: end,
          ttftMs: r.first - r.arrival,
          tpotMs: r.emitted === 1 ? null : (end - r.first) / (r.emitted - 1),
          preemptions: r.preemptions,
        });
      }
    }
    for (let i = running.length - 1; i >= 0; i--) {
      const r = running[i]!;
      if (r.emitted >= r.job.output) {
        used -= r.allocated;
        running.splice(i, 1);
      }
    }
    now = end;
  }

  return {
    steps,
    peakBlocks,
    preemptions: results.reduce((sum, r) => sum + r.preemptions, 0),
    requests: results.sort((a, b) => a.id - b.id),
  };
}
