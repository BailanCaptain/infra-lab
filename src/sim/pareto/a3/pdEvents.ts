import { blocksAtLength } from "../../modelspec/kvAdmission";
import {
  addStepUs,
  type BasisTimes,
  emptyTimes,
  type OperatorTime,
  type SemanticOp,
  type Stage,
  snapshotPoolStep,
  sumOperators,
  sumSemanticOps,
} from "./costBasis";
import {
  type Batch,
  batchRows,
  type Clock,
  describe,
  isDecodeBatch,
  type Job,
  jobShape,
  type Limits,
  type StepTime,
} from "./events";
import { isNativeClock } from "./operatorClock";

export interface PullJob extends Job {
  /** Prompt tokens actually evaluated by P before the pull. */
  prefillTokens: number;
  payloadBytes: number;
}
interface Pool {
  instances: number;
  limits: Limits;
  clock: Clock<
    StepTime & {
      assumptions?: readonly string[];
      stageUs?: Record<Stage, number>;
      basisUs?: BasisTimes;
      charges?: readonly (OperatorTime & { semanticOp?: SemanticOp })[];
    }
  >;
}
interface PoolSettings {
  prefill: Pool;
  decode: Pool;
  clientConcurrency: number;
}
export type PullOptions = PoolSettings &
  (
    | {
        handoffMs?: never;
        /** Aggregate useful payload bandwidth across the shared path. */
        payloadGiBps: number;
        /** Per-transfer fixed latency on the same serialized path. */
        overheadMs?: number;
      }
    | { handoffMs: (bytes: number) => number; payloadGiBps?: never; overheadMs?: never }
  );
interface Request {
  id: number;
  job: PullJob;
  arrival: number;
  pBlocks: number;
  dBlocks: number;
  processed: number;
  emitted: number;
  pStart: number;
  pEnd: number;
  networkStart: number;
  networkEnd: number;
  dStart: number;
  first: number;
}
interface Lane {
  used: number;
  peak: number;
  reserved: number;
  held: number;
  active: Request[];
}
interface Worker {
  lanes: Lane[];
  busyMs: number;
  measuredMs: number;
  steps: number;
  end: number;
  complete?: () => void;
}
interface PoolState extends Pool {
  assumptions: Set<string>;
  basisMs: BasisTimes | null;
  operators: ReturnType<typeof sumOperators> | null;
  semanticOps: ReturnType<typeof sumSemanticOps> | null;
  workers: Worker[];
  lanes: Lane[];
}
const inf = Infinity;
const pos = (v: number) => Number.isSafeInteger(v) && v > 0;
function pool(spec: Pool, jobCount: number): PoolState {
  const { instances, limits: rawLimits, clock: rawClock } = spec;
  if (typeof rawClock !== "function" || typeof rawLimits !== "object" || rawLimits === null)
    throw Error("无效的分池容量");
  const {
    dp,
    cards,
    blocks,
    blockSize,
    maxLength,
    budget,
    maxSeqs,
    groups,
    stateSlots,
    extraBlocks,
    blockOffsets,
  } = rawLimits;
  const clock: Pool["clock"] = isNativeClock(rawClock)
    ? rawClock
    : (b, a, g, m, u, d, l) => snapshotPoolStep(rawClock(b, a, g, m, u, d, l));
  if (
    ![
      instances,
      dp,
      cards,
      blocks,
      blockSize,
      maxLength,
      budget,
      maxSeqs,
      groups ?? 1,
      stateSlots ?? 1,
    ].every(pos) ||
    !Number.isSafeInteger(extraBlocks ?? 0) ||
    (extraBlocks ?? 0) < 0 ||
    !Number.isSafeInteger(instances * cards)
  )
    throw Error("无效的分池容量");
  const l: Limits = {
    dp,
    cards,
    blocks,
    blockSize,
    maxLength,
    budget,
    maxSeqs,
    ...(groups !== undefined ? { groups } : {}),
    ...(extraBlocks !== undefined ? { extraBlocks } : {}),
    ...(stateSlots !== undefined ? { stateSlots } : {}),
    ...(blockOffsets !== undefined ? { blockOffsets: [...blockOffsets] } : {}),
  };
  // Idle workers still count toward the physical-card denominator.
  const workers = Array.from(
    { length: Math.min(jobCount, instances) },
    (): Worker => ({
      lanes: Array.from(
        { length: Math.min(jobCount, l.dp) },
        (): Lane => ({ used: 0, peak: 0, reserved: 0, held: 0, active: [] }),
      ),
      busyMs: 0,
      measuredMs: 0,
      steps: 0,
      end: inf,
    }),
  );
  // Round-robin workers first on ties before filling a second DP lane.
  const lanes = workers[0]!.lanes.flatMap((_, i) => workers.map((w) => w.lanes[i]!));
  return {
    instances,
    limits: l,
    clock,
    workers,
    lanes,
    assumptions: new Set<string>(),
    basisMs: emptyTimes(),
    operators: sumOperators(),
    semanticOps: sumSemanticOps(),
  };
}

function reserve(state: PoolState, blocks: number, decode: boolean) {
  const { limits } = state;
  let choice: Lane | undefined;
  for (const lane of state.lanes) {
    if (
      lane.held + lane.reserved >= (limits.stateSlots ?? inf) ||
      lane.reserved >= Math.min(limits.maxSeqs, decode ? limits.budget : inf) ||
      lane.used + blocks > limits.blocks
    )
      continue;
    if (
      !choice ||
      lane.reserved < choice.reserved ||
      (lane.reserved === choice.reserved && lane.used < choice.used)
    )
      choice = lane;
  }
  if (!choice) return;
  choice.reserved++;
  choice.used += blocks;
  choice.peak = Math.max(choice.peak, choice.used);
  return choice;
}

function start(
  worker: Worker,
  state: PoolState,
  decode: boolean,
  now: number,
  finish: (r: Request, lane: Lane) => void,
) {
  if (worker.end !== inf) return;
  const batches: Batch[] = [];
  const updates: { lane: Lane; r: Request; n: number }[] = [];
  for (const lane of worker.lanes) {
    const batch: Batch = { chunks: [], contexts: [], logits: 0 };
    let budget = state.limits.budget;
    for (const r of lane.active) {
      if (!budget) break;
      if (decode) {
        if (!r.emitted) r.dStart = now;
        batch.contexts.push(r.job.input + r.emitted);
        batch.logits++;
        updates.push({ lane, r, n: 1 });
        budget--;
      } else {
        if (!r.processed) r.pStart = now;
        const remaining = r.job.prefillTokens - r.processed;
        const n = Math.min(remaining, budget);
        batch.chunks.push({ tokens: n, prefix: r.processed });
        // P samples a placeholder. Only D emits user-visible tokens.
        if (n === remaining) batch.logits++;
        updates.push({ lane, r, n });
        budget -= n;
      }
    }
    if (batch.chunks.length + batch.contexts.length) batches.push(batch);
  }
  if (!batches.length) return;
  const laneRows = Object.freeze(batches.map(batchRows));
  const rows = laneRows.reduce((m, n) => m + n, 0);
  const peak = laneRows.reduce((m, n) => Math.max(m, n), 0);
  const uniform = batches.length < state.limits.dp ? undefined : batches.every(isDecodeBatch);
  const costs = batches.map((b) =>
    state.clock(b, batches.length, rows, peak, uniform, state.limits.dp, laneRows),
  );
  // Parallel lanes finish together. Charge the longest path once per
  // instance. A custom clock with no itemization has unknown provenance.
  const critical = costs.reduce((a, b) => (a.ms >= b.ms ? a : b));
  const ms = critical.ms;
  for (const note of critical.assumptions ?? []) state.assumptions.add(note);
  if (state.basisMs && critical.basisUs) addStepUs(state.basisMs, critical.basisUs);
  else state.basisMs = null;
  if (critical.charges) state.operators?.add(critical.charges);
  else state.operators = null;
  if (
    critical.charges &&
    critical.charges.every((c): c is OperatorTime & { semanticOp: SemanticOp } => c.semanticOp !== undefined)
  ) {
    state.semanticOps?.add(critical.charges);
  } else {
    state.semanticOps = null;
  }
  const end = now + ms;
  if (!Number.isFinite(end) || end <= now) throw Error("分池时间溢出");
  worker.end = end;
  worker.steps++;
  worker.busyMs += ms;
  if (costs.every((t) => t.measured)) worker.measuredMs += ms;
  worker.complete = () => {
    for (const { lane, r, n } of updates) {
      if (decode) {
        if (!r.emitted) r.first = end;
        r.emitted++;
        if (r.emitted === r.job.output) {
          lane.used -= r.dBlocks;
          lane.reserved--;
          finish(r, lane);
        }
      } else {
        r.processed += n;
        if (r.processed === r.job.prefillTokens) {
          lane.held++;
          r.pEnd = end;
          // No scheduler slot while waiting for the pull acknowledgement.
          // The source KV pages still occupy P's pool.
          lane.reserved--;
          finish(r, lane);
        }
      }
    }
    for (const lane of worker.lanes)
      lane.active = lane.active.filter((r) =>
        decode ? r.emitted < r.job.output : r.processed < r.job.prefillTokens,
      );
    worker.end = inf;
    delete worker.complete;
  };
}

function result(r: Request, end: number) {
  const { id, arrival, pStart, pEnd, networkStart, networkEnd, dStart, first, job } = r;
  return {
    id,
    ...jobShape(job),
    clientWaitMs: arrival - job.arrivalMs,
    arrivalMs: arrival,
    startMs: pStart,
    pEndMs: pEnd,
    networkStartMs: networkStart,
    networkEndMs: networkEnd,
    dStartMs: dStart,
    firstMs: first,
    endMs: end,
    waitPrefillMs: pStart - arrival,
    prefillMs: pEnd - pStart,
    waitTransferMs: networkStart - pEnd,
    transferMs: networkEnd - networkStart,
    waitDecodeMs: dStart - networkEnd,
    firstStepMs: first - dStart,
    ttftMs: first - arrival,
    tpotMs: job.output === 1 ? null : (end - first) / (job.output - 1),
  };
}

/** Cold, pull-based P/D replay. Each instance advances independently,
 * each synchronized DP group pays its slowest lane, and transfers use
 * a shared FIFO link. Reserve the known final sequence length on D
 * before pulling, so this conservative policy cannot overcommit KV.
 * It does not model preemption, prefix sharing or layerwise push. */
export function simulatePull(jobs: readonly PullJob[], options: PullOptions) {
  const {
    prefill: prefillSpec,
    decode: decodeSpec,
    clientConcurrency: cap,
    handoffMs,
    payloadGiBps,
    overheadMs: rawOverheadMs,
  } = options;
  const overheadMs = rawOverheadMs === undefined ? 0 : rawOverheadMs;
  if (
    !jobs.length ||
    !pos(cap) ||
    (handoffMs === undefined
      ? typeof payloadGiBps !== "number" ||
        !Number.isFinite(payloadGiBps) ||
        payloadGiBps <= 0 ||
        typeof overheadMs !== "number" ||
        !Number.isFinite(overheadMs) ||
        overheadMs < 0
      : typeof handoffMs !== "function" || payloadGiBps !== undefined || rawOverheadMs !== undefined)
  )
    throw Error("无效的请求、并发或跨池带宽");
  const p = pool(prefillSpec, jobs.length),
    d = pool(decodeSpec, jobs.length);
  const workers = [...p.workers, ...d.workers];
  const future = jobs
    .map((job, id): Request => {
      const { input, output, prefillTokens, payloadBytes, arrivalMs } = job;
      const pBlocks = blocksAtLength(p.limits, prefillTokens);
      const dBlocks = blocksAtLength(d.limits, input + output - 1);
      if (
        ![input, output, prefillTokens, payloadBytes, pBlocks, dBlocks].every(pos) ||
        !Number.isFinite(arrivalMs) ||
        arrivalMs < 0 ||
        (job.cachedTokens ?? 0) !== 0 ||
        prefillTokens > input ||
        prefillTokens < input - 1 ||
        // The proxy must admit the original prompt and one output before truncation.
        input + 1 > p.limits.maxLength ||
        input + output > d.limits.maxLength ||
        pBlocks > p.limits.blocks ||
        dBlocks > d.limits.blocks
      )
        throw Error("请求超出冷启动交接范围 " + id);
      return {
        id,
        job,
        pBlocks,
        dBlocks,
        arrival: arrivalMs,
        processed: 0,
        emitted: 0,
        pStart: 0,
        pEnd: 0,
        networkStart: 0,
        networkEnd: 0,
        dStart: 0,
        first: 0,
      };
    })
    .sort((a, b) => a.arrival - b.arrival);
  const origin = future[0]!.arrival;
  const waiting: Request[] = [];
  const queue: { r: Request; src: Lane }[] = [];
  const results: ReturnType<typeof result>[] = [];
  let cursor = 0,
    now = origin,
    networkEnd = inf,
    ack: (() => void) | undefined;
  let linkBusyMs = 0,
    dBlockedMs = 0,
    held = 0,
    peakHeldBlocks = 0,
    peakHandoffs = 0;
  const nextArrival = () =>
    cursor - results.length < cap && cursor < future.length ? future[cursor]!.arrival : inf;
  while (results.length < jobs.length) {
    // Finish tied events before admitting a new request or batch.
    if (networkEnd === now) {
      ack!();
      ack = undefined;
      networkEnd = inf;
    }
    for (const worker of workers) if (worker.end === now) worker.complete!();
    if (results.length === jobs.length) break;
    while (nextArrival() <= now) {
      const r = future[cursor++]!;
      // A job held back by the client cap has not yet been sent.
      r.arrival = now;
      waiting.push(r);
    }
    if (networkEnd === inf && queue.length) {
      const { r, src } = queue[0]!;
      const dst = reserve(d, r.dBlocks, true);
      if (dst) {
        queue.shift();
        const time = handoffMs
          ? handoffMs(r.job.payloadBytes)
          : overheadMs + (1000 * r.job.payloadBytes) / 2 ** 30 / payloadGiBps!;
        if (typeof time !== "number") throw Error("无效的 KV 传输耗时");
        networkEnd = now + time;
        if (!Number.isFinite(networkEnd) || networkEnd <= now) throw Error("无效的 KV 传输耗时");
        linkBusyMs += time;
        r.networkStart = now;
        r.networkEnd = networkEnd;
        ack = () => {
          held -= r.pBlocks;
          src.used -= r.pBlocks;
          src.held--;
          dst.active.push(r);
        };
      }
    }
    while (waiting.length) {
      const src = reserve(p, waiting[0]!.pBlocks, false);
      if (!src) break;
      src.active.push(waiting.shift()!);
    }
    for (const worker of p.workers)
      start(worker, p, false, now, (r, src) => {
        queue.push({ r, src });
        held += r.pBlocks;
        peakHeldBlocks = Math.max(peakHeldBlocks, held);
        peakHandoffs = Math.max(peakHandoffs, queue.length + Number(networkEnd !== inf));
      });
    for (const worker of d.workers) start(worker, d, true, now, (r) => results.push(result(r, now)));
    const next = workers.reduce((time, w) => Math.min(time, w.end), Math.min(networkEnd, nextArrival()));
    if (!Number.isFinite(next) || next <= now) throw Error("分池调度停滞");
    if (queue.length && networkEnd === inf) dBlockedMs += next - now;
    now = next;
  }
  const elapsedMs = now - origin;
  function summary(s: PoolState) {
    const busy = s.workers.reduce((n, w) => n + w.busyMs, 0);
    if (s.lanes.some((l) => l.used || l.active.length || l.reserved || l.held))
      throw Error("仍有未释放的 KV 块");
    const clockAssumptions = [...s.assumptions];
    return {
      assumptions: clockAssumptions,
      clockAssumptions,
      basisMs: s.basisMs,
      operatorTimes: s.operators?.items() ?? [],
      semanticTimes: s.semanticOps?.items() ?? [],
      busyFraction: busy / elapsedMs / s.instances,
      steps: s.workers.reduce((n, w) => n + w.steps, 0),
      peakLaneBlocks: s.lanes.reduce((n, l) => Math.max(n, l.peak), 0),
      cards: s.instances * s.limits.cards,
      measuredTimeFraction: s.workers.reduce((n, w) => n + w.measuredMs, 0) / busy,
    };
  }
  const prefill = summary(p),
    decode = summary(d);
  const outputPerSecond = (jobs.reduce((n, r) => n + r.output, 0) * 1000) / elapsedMs;
  return {
    elapsedMs,
    prefill,
    decode,
    linkBusyMs,
    dBlockedMs,
    linkBusyFraction: linkBusyMs / elapsedMs,
    peakHeldBlocks,
    peakHandoffs,
    requests: results.sort((a, b) => a.id - b.id),
    outputPerSecond,
    outputPerCard: outputPerSecond / (prefill.cards + decode.cards),
    qps: (1000 * jobs.length) / elapsedMs,
    ttftMs: describe(results.map((r) => r.ttftMs))!,
    tpotMs: describe(results.flatMap((r) => (r.tpotMs === null ? [] : [r.tpotMs]))),
  };
}
