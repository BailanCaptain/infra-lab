import { describe } from "./sampleStatistics";

export { describe, sortedPercentile } from "./sampleStatistics";

import type { DeployPlanReport } from "../../modelspec/deployCalculator";

import { type BlockLayout, blocksAtLength } from "../../modelspec/kvAdmission";

export interface Job {
  arrivalMs: number;
  input: number;
  output: number;
  cachedTokens?: number;
}

/** Preserve the actual length pair and scheduled time even after the client
 * queues, workers shard or sort jobs. Never attach arbitrary input fields. */
export function jobShape(job: Job) {
  return {
    scheduledMs: job.arrivalMs,
    input: job.input,
    output: job.output,
    cachedTokens: job.cachedTokens ?? 0,
  };
}

export interface Limits extends BlockLayout {
  dp: number;
  cards: number;
  budget: number;
  maxSeqs: number;
  maxLength: number;
  blocks: number;
  /** Extra usable blocks per DP lane above the common minimum. */
  blockOffsets?: readonly number[];
  /** For separate, preallocated recurrent state slots, retained handoffs also occupy one. */
  stateSlots?: number;
}

// Keep the ordinary planner conservative. A completed boot can replace the
// estimated pool in a replay. It cannot override a structural incompatibility.
// A "conditional" simulation explicitly assumes that the point pool can
// boot. Capacity selection and ordinary service sizing must not opt in.
export function limitsFromPlan(plan: DeployPlanReport, evidence?: readonly number[] | "conditional"): Limits {
  const observedPerDp = evidence === "conditional" ? undefined : evidence;
  const s = plan.inputSummary;
  const q = plan.fourQuestions.q2Capacity;
  if (
    plan.card.family !== "A3" ||
    s.ppSize !== 1 ||
    s.pcpSize !== 1 ||
    s.numSpecTokens ||
    plan.fourQuestions.q1Fit.verdict === "blocked" ||
    (q.oomStatus !== "fits" && !(evidence && q.oomStatus === "tight_budget_oom_risk")) ||
    q.usableBlocksPoint < 1 ||
    q.effectiveBlockSize < 1
  )
    throw new Error("Expected a fitting A3 paged-KV plan without PP, PCP or speculative decoding");
  if (
    observedPerDp &&
    (observedPerDp.length !== s.dpSize ||
      observedPerDp.some((n) => !Number.isSafeInteger(n) || n < Math.max(1, q.blocksPerMaxSeq)))
  )
    throw Error("Incomplete or insufficient measured KV capacity");
  const blocks = observedPerDp ? Math.min(...observedPerDp) : q.usableBlocksPoint;
  const layout = q.ppStageSlices?.[0]?.layout;
  if (!layout || blocksAtLength(layout, s.maxModelLen) !== q.blocksPerMaxSeq)
    throw Error("Inconsistent KV admission layout");
  return {
    dp: s.dpSize,
    cards: q.currentPhysicalCards,
    budget: s.maxNumBatchedTokens,
    maxSeqs: s.maxNumSeqs,
    maxLength: s.maxModelLen,
    ...layout,
    blocks,
    ...(observedPerDp ? { blockOffsets: observedPerDp.map((n) => n - blocks) } : {}),
    ...(q.ppStageSlices![0]!.perSeqFixedLinearStateBytes > 0 ? { stateSlots: s.maxNumSeqs } : {}),
  };
}

export interface Batch {
  chunks: { tokens: number; prefix: number }[];
  contexts: number[];
  logits: number;
}

export interface StepTime {
  ms: number;
  measured?: boolean;
}
/** For uneven DP lanes, EP operates on the actual global row count. */
export type Clock<T extends StepTime = StepTime> = ((
  batch: Batch,
  activeDp: number,
  groupRows?: number,
  maxLaneRows?: number,
  /** Every lane in this group is eligible for the one-token decode routine. */
  uniformDecode?: boolean,
  /** Configured DP size of the deployment when known by the caller. */
  configuredDp?: number,
  /** Exact row counts of all active DP lanes in this synchronized step. */
  activeLaneRows?: readonly number[],
) => T) & { readonly configuredDp?: number };
export const batchRows = (batch: Batch) => batch.chunks.reduce((m, c) => m + c.tokens, batch.contexts.length);

// vLLM v0.34 GPU model_runner.py:1426–1439 permits a one-token
// extension over an existing prefix, but not a fresh one-token prompt.
export const isDecodeBatch = (b: Batch) => b.chunks.every((c) => c.tokens === 1 && c.prefix > 0);

export function resolveUniformDecode(
  batch: Batch,
  activeDp: number,
  configuredDp: number,
  uniformDecode?: boolean,
): boolean | undefined | "invalid" {
  if (uniformDecode !== undefined && typeof uniformDecode !== "boolean") return "invalid";
  if (!positive(activeDp) || !positive(configuredDp) || activeDp > configuredDp) return "invalid";
  if (activeDp < configuredDp) return uniformDecode === true ? "invalid" : undefined;
  const localDecode = isDecodeBatch(batch);
  if (!localDecode) return uniformDecode === true ? "invalid" : false;
  if (configuredDp === 1) return uniformDecode === false ? "invalid" : true;
  return uniformDecode;
}

export interface StepSample {
  batch: Batch;
  activeDp: number;
  /** Configured DP size of the deployment where this sample was observed. */
  dp?: number;
  groupRows?: number;
  maxLaneRows?: number;
  activeLaneRows?: readonly number[];
  uniformDecode?: boolean;
  ms: number;
}

function validDpBounds(self: number, active: number, total: number, peak: number): boolean {
  if (!positive(self) || !positive(active) || !positive(total) || !positive(peak) || peak < self) {
    return false;
  }
  if (active === 1) return total === self && peak === self;
  if (peak === self) {
    const rem = total - self;
    return rem >= active - 1 && rem <= (active - 1) * peak;
  }
  const rem = total - self - peak;
  return rem >= active - 2 && rem <= (active - 2) * peak;
}

function canonicalActiveLanes(
  self: number,
  active: number,
  total: number,
  peak: number,
  lanes?: readonly number[],
): readonly number[] | null {
  if (lanes !== undefined) {
    return Object.freeze([...lanes].sort((a, b) => a - b));
  }
  if (active === 1) return Object.freeze([self]);
  if (active === 2) {
    const peer = total - self;
    return Object.freeze(self <= peer ? [self, peer] : [peer, self]);
  }
  if (peak === 1) return Object.freeze(Array<number>(active).fill(1));
  if (total === active * peak) return Object.freeze(Array<number>(active).fill(peak));
  if (total === peak + active - 1) return Object.freeze([...Array<number>(active - 1).fill(1), peak]);
  if (total === self + (active - 1) * peak) {
    return Object.freeze([self, ...Array<number>(active - 1).fill(peak)]);
  }
  return null;
}

// Scope each set of observations to one deployment. Never match a different KV shape.
export function withSamples(
  samples: readonly StepSample[],
  fallback: Clock,
  options?: { dp?: number },
): Clock {
  const baseDp = options?.dp ?? fallback.configuredDp;
  if (
    (options?.dp !== undefined && !positive(options.dp)) ||
    (options?.dp !== undefined && fallback.configuredDp !== undefined && options.dp !== fallback.configuredDp)
  ) {
    throw new Error("Invalid step sample");
  }
  // An uneven two-lane batch has one unambiguous peer. With three or more
  // lanes the sum alone determines the widest peer only when every peer is 1.
  const inferPeak = (self: number, n: number, total: number) =>
    n === 2 ? Math.max(self, total - self) : n === 1 || total === self + n - 1 ? self : undefined;
  const validBatch = (b: Batch) =>
    Number.isSafeInteger(b.logits) &&
    b.logits >= 0 &&
    b.logits <= b.chunks.length + b.contexts.length &&
    b.contexts.every(positive) &&
    b.chunks.every((c) => positive(c.tokens) && Number.isSafeInteger(c.prefix) && c.prefix >= 0);
  const snapshotLanes = (raw: readonly number[] | undefined, errMsg: string) => {
    if (raw === undefined) return undefined;
    if (!Array.isArray(raw)) throw new Error(errMsg);
    const copy = Array.from(raw);
    if (!copy.length || !copy.every(positive)) throw new Error(errMsg);
    return Object.freeze(copy);
  };
  const key = (
    batch: Batch,
    configuredDp: number,
    dp: number,
    total: number,
    peak: number | undefined,
    canonicalLanes: readonly number[] | null,
    uniformDecode?: boolean,
  ) =>
    JSON.stringify([
      configuredDp,
      dp,
      total,
      peak,
      canonicalLanes,
      uniformDecode ?? null,
      batch.logits,
      batch.chunks.map((c) => [c.tokens, c.prefix]),
      batch.contexts,
    ]);
  const groups = new Map<string, number[]>();
  for (const {
    batch,
    activeDp,
    dp: sampleDpRaw,
    groupRows,
    maxLaneRows,
    activeLaneRows,
    uniformDecode,
    ms,
  } of samples) {
    const sampleDp = sampleDpRaw ?? activeDp;
    const self = batchRows(batch);
    const lanes = snapshotLanes(activeLaneRows, "Invalid step sample");
    const laneSum = lanes ? lanes.reduce((s, m) => s + m, 0) : undefined;
    const laneMax = lanes ? lanes.reduce((s, m) => Math.max(s, m), 0) : undefined;
    const uniform =
      positive(sampleDp) && activeDp <= sampleDp && !(activeDp < sampleDp && uniformDecode !== undefined)
        ? resolveUniformDecode(batch, activeDp, sampleDp, uniformDecode)
        : "invalid";
    if (
      uniform === "invalid" ||
      !validBatch(batch) ||
      !positive(self) ||
      !positive(activeDp) ||
      (lanes &&
        (lanes.length !== activeDp ||
          !lanes.includes(self) ||
          (groupRows !== undefined && groupRows !== laneSum) ||
          (maxLaneRows !== undefined && maxLaneRows !== laneMax))) ||
      (groupRows !== undefined &&
        (!positive(groupRows) ||
          groupRows < self + activeDp - 1 ||
          (activeDp === 1 && groupRows !== self))) ||
      !Number.isFinite(ms) ||
      ms <= 0
    )
      throw new Error("Invalid step sample");
    const total = groupRows ?? laneSum ?? (activeDp < 3 || maxLaneRows === 1 ? activeDp * self : undefined);
    const peak =
      total === undefined ? undefined : (maxLaneRows ?? laneMax ?? inferPeak(self, activeDp, total));
    if (total === undefined || peak === undefined || !validDpBounds(self, activeDp, total, peak)) {
      throw Error("Invalid lane shape");
    }
    if (sampleDp === activeDp && sampleDp > 1 && uniform === undefined) continue;
    const canonical = canonicalActiveLanes(self, activeDp, total, peak, lanes);
    if (activeDp >= 3 && canonical === null) throw Error("Invalid lane shape");
    const id = key(batch, sampleDp, activeDp, total, peak, canonical, uniform);
    const values = groups.get(id) ?? [];
    values.push(ms);
    groups.set(id, values);
  }
  const median = new Map(Array.from(groups, ([id, values]) => [id, describe(values)!.p50]));
  const fn: Clock = (batch, dp, groupRows, maxLaneRows, uniformDecode, configuredDp, activeLaneRows) => {
    if (
      configuredDp !== undefined &&
      (!positive(configuredDp) || (baseDp !== undefined && configuredDp !== baseDp))
    ) {
      throw new Error("Invalid step sample");
    }
    const fullDp = configuredDp ?? baseDp ?? dp;
    const uniform = resolveUniformDecode(batch, dp, fullDp, uniformDecode);
    if (uniform === "invalid") throw new Error("Invalid step sample");
    const self = batchRows(batch);
    const lanes = snapshotLanes(activeLaneRows, "Invalid lane shape");
    const laneSum = lanes ? lanes.reduce((s, m) => s + m, 0) : undefined;
    const laneMax = lanes ? lanes.reduce((s, m) => Math.max(s, m), 0) : undefined;
    if (
      !validBatch(batch) ||
      !positive(self) ||
      !positive(dp) ||
      dp > fullDp ||
      (lanes &&
        (lanes.length !== dp ||
          !lanes.includes(self) ||
          (groupRows !== undefined && groupRows !== laneSum) ||
          (maxLaneRows !== undefined && maxLaneRows !== laneMax))) ||
      (groupRows !== undefined &&
        (!positive(groupRows) || (dp === 1 ? groupRows !== self : groupRows < self + dp - 1))) ||
      (maxLaneRows !== undefined &&
        (!positive(maxLaneRows) || maxLaneRows < self || (dp === 1 && maxLaneRows !== self)))
    ) {
      throw new Error("Invalid lane shape");
    }
    const total = groupRows ?? laneSum ?? (dp < 3 || maxLaneRows === 1 ? dp * self : undefined);
    if (total !== undefined && (!positive(total) || (dp === 1 ? total !== self : total < self + dp - 1))) {
      throw new Error("Invalid lane shape");
    }
    const peak = total === undefined ? maxLaneRows : (maxLaneRows ?? laneMax ?? inferPeak(self, dp, total));
    if (total !== undefined && peak !== undefined && !validDpBounds(self, dp, total, peak)) {
      throw new Error("Invalid lane shape");
    }
    if (fullDp === dp && fullDp > 1 && uniform === undefined) {
      return fallback(batch, dp, groupRows, maxLaneRows, undefined, fullDp, lanes);
    }
    const canonical =
      total !== undefined && peak !== undefined ? canonicalActiveLanes(self, dp, total, peak, lanes) : null;
    const ms =
      total !== undefined && peak !== undefined && (dp < 3 || canonical !== null)
        ? median.get(key(batch, fullDp, dp, total, peak, canonical, uniform))
        : undefined;
    return ms === undefined
      ? fallback(batch, dp, groupRows, maxLaneRows, uniform, fullDp, lanes)
      : { ms, measured: true };
  };
  return baseDp === undefined ? fn : Object.assign(fn, { configuredDp: baseDp });
}

interface State {
  job: Job;
  id: number;
  arrival: number;
  start: number | null;
  first: number | null;
  lastEmitMs: number | null;
  emitted: number;
  computed: number;
  allocated: number;
  deferred: boolean;
  preemptions: number;
}

interface Lane {
  running: State[];
  waiting: State[];
  used: number;
}

function positive(n: number) {
  return Number.isSafeInteger(n) && n > 0;
}

export interface ShortRequestFirstPolicy {
  readonly enabled: boolean;
  /** Requests with prompt tokens <= thresholdTokens enter the short queue (default 256). */
  readonly thresholdTokens?: number;
  /** Maximum wait in ms before a long request is promoted ahead of fresh short requests (0 disables aging). */
  readonly maxLongWaitMs?: number;
}

export type MixedAdmissionBlockReason = "" | "tokens" | "seq" | "kv" | "evicted" | "boundary";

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

export interface MixedLaneStepSnapshot<T extends StepTime = StepTime> {
  readonly laneIndex: number;
  readonly active: readonly MixedActiveSeqSnapshot[];
  readonly evicted: readonly number[];
  readonly preemptions: readonly MixedPreemptionEvent[];
  readonly waiting: readonly number[];
  readonly allWaitingIds?: readonly number[];
  readonly pinnedHeadId?: number;
  readonly scheduledTokens: number;
  readonly tokenBudget: number;
  readonly maxSeqs: number;
  readonly usedBlocks: number;
  readonly totalBlocks: number;
  readonly headNeededBlocks: number;
  readonly headNeededTokens: number;
  readonly blockReason: MixedAdmissionBlockReason;
  readonly ms: number;
  readonly cost: T | null;
}

export interface MixedEnqueueEvent {
  readonly reqId: number;
  readonly laneIndex: number;
  readonly arrivalMs: number;
  readonly enqueueMs: number;
}

export type SrfQueuePriorityKind =
  | "pinned-head"
  | "resume"
  | "aged-long"
  | "short"
  | "normal"
  | "after-cutoff";

export interface SrfOrderableDescriptor {
  readonly arrivalMs: number;
  readonly inputTokens: number;
  readonly preemptions: number;
  readonly computedPositions: number;
  readonly emittedTokens: number;
}

export function classifyWaitingQueuePriority(
  item: SrfOrderableDescriptor,
  nowMs: number,
  cutoffMs: number,
  policy: ShortRequestFirstPolicy | undefined,
  isPinnedHead: boolean,
): SrfQueuePriorityKind {
  if (isPinnedHead) return "pinned-head";
  if (item.arrivalMs > cutoffMs) return "after-cutoff";
  const isResume = item.preemptions > 0 || item.computedPositions > 0 || item.emittedTokens > 0;
  if (!policy?.enabled) return isResume ? "resume" : "normal";
  if (isResume) return "resume";
  const limit = policy.thresholdTokens ?? 256;
  const wait = policy.maxLongWaitMs ?? 0;
  if (item.inputTokens <= limit) return "short";
  if (wait > 0 && nowMs - item.arrivalMs >= wait) return "aged-long";
  return "normal";
}

export function projectWaitingQueueOrder<T>(
  items: readonly T[],
  describeItem: (item: T) => SrfOrderableDescriptor,
  isPinnedItem: (item: T, index: number) => boolean,
  nowMs: number,
  cutoffMs: number,
  policy: ShortRequestFirstPolicy | undefined,
): T[] {
  if (!policy?.enabled || items.length < 2) return [...items];
  const limit = policy.thresholdTokens ?? 256;
  const wait = policy.maxLongWaitMs ?? 0;
  let pinnedHead: T | undefined;
  const bins: [T[], T[], T[], T[], T[]] = [[], [], [], [], []];
  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx]!;
    if (idx === 0 && isPinnedItem(item, idx)) {
      pinnedHead = item;
      continue;
    }
    const d = describeItem(item);
    const resume = d.preemptions > 0 || d.computedPositions > 0 || d.emittedTokens > 0;
    const binIdx =
      d.arrivalMs > cutoffMs
        ? 4
        : resume
          ? 0
          : d.inputTokens <= limit
            ? 2
            : wait > 0 && nowMs - d.arrivalMs >= wait
              ? 1
              : 3;
    bins[binIdx].push(item);
  }
  const out: T[] = [];
  if (pinnedHead !== undefined) out.push(pinnedHead);
  for (const bin of bins) {
    for (const item of bin) out.push(item);
  }
  return out;
}

export interface MixedStepTraceFrame<T extends StepTime = StepTime> {
  readonly stepIndex: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly cutoffMs: number;
  readonly criticalLaneIndex: number;
  readonly criticalCost: T;
  readonly lanes: readonly MixedLaneStepSnapshot<T>[];
}

interface SrfQueueController {
  orderWaiting(waiting: State[], now: number, cutoff: number): void;
  pinHead(waiting: State[]): void;
  getPinnedHead(waiting: State[]): State | undefined;
}

function createSrfController(policy: ShortRequestFirstPolicy | undefined): SrfQueueController | undefined {
  if (!policy?.enabled) return undefined;
  const limit = policy.thresholdTokens ?? 256;
  const wait = policy.maxLongWaitMs ?? 0;
  if (!Number.isSafeInteger(limit) || limit < 0 || !Number.isFinite(wait) || wait < 0 || wait > 86_400_000) {
    throw new Error("Invalid short-request-first queue policy");
  }
  const held = new WeakMap<State[], { head: State; size: number }>();
  const getPinnedHead = (q: State[]): State | undefined => {
    const p = held.get(q);
    if (!p) return undefined;
    if (q.length === p.size && q[0] === p.head) return p.head;
    held.delete(q);
    return undefined;
  };
  const pinHead = (q: State[]) => {
    if (q.length > 0) held.set(q, { head: q[0]!, size: q.length });
  };
  const orderWaiting = (waiting: State[], now: number, cutoff: number) => {
    const head = getPinnedHead(waiting);
    if (waiting.length < 2) return;
    const ordered = projectWaitingQueueOrder(
      waiting,
      (q) => ({
        arrivalMs: q.arrival,
        inputTokens: q.job.input,
        preemptions: q.preemptions,
        computedPositions: q.computed,
        emittedTokens: q.emitted,
      }),
      (q) => q === head,
      now,
      cutoff,
      policy,
    );
    for (let i = 0; i < ordered.length; i++) waiting[i] = ordered[i]!;
  };
  return { orderWaiting, pinHead, getPinnedHead };
}

interface LaneSelectionTrace {
  active: MixedActiveSeqSnapshot[];
  evicted: number[];
  preemptions: MixedPreemptionEvent[];
}

// One scheduler tick per DP lane. A preempted sequence retains its output history
// but must rebuild KV for all computed tokens before it can sample again.
function select(
  lane: Lane,
  limits: Limits,
  now: number,
  cutoff: number,
  reserveFullInput: boolean,
  fits: (need: number) => boolean,
  srf?: SrfQueueController,
  trace?: LaneSelectionTrace,
) {
  const { running, waiting } = lane;
  srf?.orderWaiting(waiting, now, cutoff);
  const batch: Batch = { chunks: [], contexts: [], logits: 0 };
  const emit: State[] = [];
  let budget = limits.budget;
  let evicted = false;
  for (let i = 0; budget > 0 && i < limits.maxSeqs; i++) {
    const active = i < running.length;
    if (!active && (evicted || !waiting.length || waiting[0]!.arrival > cutoff)) break;
    const r = active ? running[i]! : waiting[0]!;
    // vLLM scheduler_reserve_full_isl checks request.num_tokens on
    // admission, including any output already known after preemption.
    // The check does not charge future decode or allocate later chunks.
    const known = r.job.input + r.emitted;
    if (!active && reserveFullInput && !fits(lane.used + blocksAtLength(limits, known))) {
      r.deferred = true;
      srf?.pinHead(waiting);
      break;
    }
    const deficit = known - r.computed;
    const n = Math.min(budget, deficit);
    const needed = blocksAtLength(limits, r.computed + n);
    while (!fits(lane.used + needed - r.allocated)) {
      if (!active) {
        srf?.pinHead(waiting);
        return { batch, emit };
      }
      const last = running.pop()!;
      if (trace) {
        trace.evicted.push(last.id);
        trace.preemptions.push({
          triggerReqId: r.id,
          evictedReqId: last.id,
          evictedBlocks: last.allocated,
          triggerPriorBlocks: r.allocated,
          laneUsedBefore: lane.used,
          neededBlocks: needed,
          requestedTokens: n,
        });
      }
      lane.used -= last.allocated;
      last.allocated = 0;
      last.computed = 0;
      last.preemptions++;
      waiting.unshift(last);
      evicted = true;
      if (last === r) return { batch, emit };
    }
    if (!active) {
      running.push(waiting.shift()!);
      r.start ??= now;
    }
    lane.used += needed - r.allocated;
    r.allocated = needed;
    const prevComputed = r.computed;
    if (r.emitted > 0 && deficit === 1) batch.contexts.push(r.computed + 1);
    else batch.chunks.push({ tokens: n, prefix: r.computed });
    budget -= n;
    if (trace) {
      const outputOrdinal = n === deficit ? r.emitted + 1 : 0;
      trace.active.push({
        id: r.id,
        tokens: n,
        prefix: prevComputed,
        emitted: r.emitted,
        outputOrdinal,
        phase: r.emitted === 0 ? "prefill" : deficit === 1 ? "decode" : "rebuild",
        existing: active,
        blocks: r.allocated,
        freedBlocks: outputOrdinal === r.job.output ? r.allocated : 0,
      });
    }
    r.computed += n;
    if (n === deficit) {
      emit.push(r);
      batch.logits++;
    }
  }
  return { batch, emit };
}

export interface StepRecord {
  startMs: number;
  endMs: number;
  busyLanes: number;
  prefillTokens: number;
  decodeTokens: number;
  waiting: number;
  blocks: number;
  measured: boolean;
}

export interface MixedSimulateOptions<T extends StepTime = StepTime> {
  clientConcurrency?: number;
  /** Reuse a client slot this many ms after the earlier response
   * completes. This wait precedes submission, not service TTFT. */
  clientTurnaroundMs?: number;
  /** Test an execution queue one non-empty batch ahead of client feedback.
   * This is an admission boundary, not a fixed latency penalty. */
  prequeue?: boolean;
  /** Default on in vLLM v0.24, v0.30 and v0.34. */
  reserveFullInput?: boolean;
  onStep?: (e: StepRecord) => void;
  onCriticalCost?: (cost: T, batch: Batch) => void;
  onStepTrace?: (frame: MixedStepTraceFrame<T>) => void;
  onRequestEnqueued?: (event: MixedEnqueueEvent) => void;
  /** Lightweight token write callback for exact ITL collection without full step frames. */
  onTokenEmit?: (reqId: number, emitMs: number, prevEmitMs: number | null) => void;
  shortRequestFirst?: ShortRequestFirstPolicy;
}

export type MixedRequestResult = ReturnType<typeof jobShape> & {
  id: number;
  clientWaitMs: number;
  arrivalMs: number;
  startMs: number;
  firstMs: number;
  endMs: number;
  queueMs: number;
  ttftMs: number;
  tpotMs: number | null;
  deferred: boolean;
  preemptions: number;
};

export interface MixedSimulationResult {
  elapsedMs: number;
  outputPerSecond: number;
  outputPerCard: number;
  stableBlocks: { low: number; high: number | null };
  steps: number;
  peakQueue: number;
  peakBlocks: number;
  peakLaneBlocks: number;
  deferredRequests: number;
  preemptions: number;
  busyFraction: number;
  measuredTimeFraction: number;
  queueMs: NonNullable<ReturnType<typeof describe>>;
  ttftMs: NonNullable<ReturnType<typeof describe>>;
  tpotMs: ReturnType<typeof describe>;
  requests: MixedRequestResult[];
}

export interface MixedInstanceStepper {
  readonly totalJobs: number;
  isDone(): boolean;
  stepCount(): number;
  nowMs(): number;
  stepOnce(): boolean;
  finish(): MixedSimulationResult;
}

export function createMixedInstanceStepper<T extends StepTime>(
  limits: Limits,
  jobs: readonly Job[],
  clock: Clock<T>,
  options: MixedSimulateOptions<T> = {},
): MixedInstanceStepper {
  const srf = createSrfController(options.shortRequestFirst);
  const { dp, cards, budget, maxSeqs, maxLength, blockSize, blocks, extraBlocks = 0 } = limits;
  const offsets = limits.blockOffsets;
  if (
    offsets !== undefined &&
    (offsets.length !== dp ||
      !offsets.includes(0) ||
      Array.from(offsets).some((n) => !Number.isSafeInteger(n) || n < 0 || !Number.isSafeInteger(n + blocks)))
  )
    throw new Error("Invalid DP block offsets");
  const cap = options.clientConcurrency ?? jobs.length;
  const turnaround = options.clientTurnaroundMs ?? 0;
  if (
    (options.reserveFullInput !== undefined && typeof options.reserveFullInput !== "boolean") ||
    !Number.isFinite(turnaround) ||
    turnaround < 0 ||
    !jobs.length ||
    ![dp, cards, budget, maxSeqs, maxLength, blockSize, blocks, cap, limits.groups ?? 1].every(positive) ||
    !Number.isSafeInteger(extraBlocks) ||
    extraBlocks < 0
  )
    throw new Error("Invalid deployment or client limits");
  // Every block-budget branch is a comparison against an integer.
  // Intersect their outcomes to certify a whole interval of identical
  // schedules for a pure clock. Include the request-fit guard as well.
  let low = 1,
    high = Infinity;
  const fits = (required: number) => {
    if (required <= blocks) {
      low = Math.max(low, required);
      return true;
    }
    high = Math.min(high, required - 1);
    return false;
  };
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
      )
        throw new Error(`Invalid request or unaligned cached prefix at ${id}`);
      const required = blocksAtLength(limits, input + output - 1);
      if (input + output > maxLength || !positive(required) || !fits(required))
        throw new Error(`Request exceeds model or per-lane KV capacity at ${id}`);
      return { job, id };
    })
    .sort((a, b) => a.job.arrivalMs - b.job.arrivalMs);
  const lanes: Lane[] = Array.from({ length: Math.min(dp, jobs.length) }, () => ({
    running: [],
    waiting: [],
    used: 0,
  }));
  const results: MixedRequestResult[] = [];
  let index = 0,
    now = future[0]!.job.arrivalMs,
    busy = 0,
    measured = 0,
    steps = 0,
    peakBlocks = 0,
    peakQueue = 0,
    peakLaneBlocks = 0;
  const origin = now;
  let submittedAt = now;
  // Until the final sort, results are in completion order. The i-th
  // queued request after the first wave takes the i-th released slot,
  // even if a later request finished before an earlier one.
  function readyAt(i: number) {
    const arrival = future[i]!.job.arrivalMs;
    if (!turnaround || i < cap) return arrival;
    const released = results[i - cap]!.endMs + turnaround;
    if (!Number.isFinite(released)) throw Error("Invalid client turnaround time");
    return Math.max(arrival, released);
  }
  // Merge two ordered event streams: client arrivals and the end of the in-flight step.
  function arrive(until: number) {
    while (index < future.length && index - results.length < cap) {
      const at = readyAt(index);
      // At a tie, release finished lanes first, then route arrivals.
      if (at > until || (at === until && until > now)) break;
      const { job, id } = future[index++]!;
      let chosenIdx = 0;
      for (let li = 1; li < lanes.length; li++) {
        const cur = lanes[li]!;
        const best = lanes[chosenIdx]!;
        if (cur.running.length + cur.waiting.length < best.running.length + best.waiting.length) {
          chosenIdx = li;
        }
      }
      const lane = lanes[chosenIdx]!;
      const enqueueMs = Math.max(at, now);
      lane.waiting.push({
        id,
        job,
        arrival: enqueueMs,
        emitted: 0,
        computed: job.cachedTokens ?? 0,
        allocated: 0,
        first: null,
        lastEmitMs: null,
        start: null,
        deferred: false,
        preemptions: 0,
      });
      options.onRequestEnqueued?.({
        reqId: id,
        laneIndex: chosenIdx,
        arrivalMs: job.arrivalMs,
        enqueueMs,
      });
    }
  }
  function stepOnce(): boolean {
    if (results.length >= jobs.length) return false;
    if (index === results.length) now = Math.max(now, readyAt(index));
    arrive(now);
    // If outstanding work was submitted during the previous step, new
    // arrivals have missed its admission boundary. When no such work
    // exists the engine starts immediately. Emissions are never delayed.
    const ahead =
      options.prequeue &&
      lanes.some((l) => l.running.length || (l.waiting[0]?.arrival ?? Infinity) <= submittedAt);
    const cutoff = ahead ? submittedAt : now;
    submittedAt = now;
    // Translate each comparison to a bound on the common minimum, so
    // the stable interval still certifies all scheduling decisions.
    const laneTraces: LaneSelectionTrace[] | undefined = options.onStepTrace
      ? lanes.map(() => ({ active: [], evicted: [], preemptions: [] }))
      : undefined;
    const batches = lanes
      .map((l, i) => {
        const extra = offsets?.[i] ?? 0;
        return select(
          l,
          limits,
          now,
          cutoff,
          options.reserveFullInput !== false,
          extra ? (need) => fits(need - extra) : fits,
          srf,
          laneTraces?.[i],
        );
      })
      .filter(({ batch: b }) => b.chunks.length + b.contexts.length > 0);
    if (!batches.length) throw new Error("No schedulable batch");
    const laneRows = Object.freeze(batches.map((x) => batchRows(x.batch)));
    const groupRows = laneRows.reduce((n, x) => n + x, 0);
    const peak = laneRows.reduce((n, x) => Math.max(n, x), 0);
    const uniform =
      batches.length < limits.dp ? undefined : batches.every(({ batch }) => isDecodeBatch(batch));
    const costs = batches.map(({ batch }) =>
      clock(batch, batches.length, groupRows, peak, uniform, limits.dp, laneRows),
    );
    if (costs.some((c) => !Number.isFinite(c.ms) || c.ms <= 0)) throw new Error("Invalid step time");
    // One wall-time charge for synchronized parallel lanes. Attribute it
    // to the limiting lane only, not the sum of the parallel work.
    let critical = 0;
    for (let i = 1; i < costs.length; i++) if (costs[i]!.ms > costs[critical]!.ms) critical = i;
    const ms = costs[critical]!.ms;
    options.onCriticalCost?.(costs[critical]!, batches[critical]!.batch);
    const end = now + ms;
    if (!Number.isFinite(end) || end <= now) throw new Error("Invalid simulation time");
    if (options.onStepTrace && laneTraces) {
      let costCursor = 0;
      let criticalLaneIndex = 0;
      const snapshots: MixedLaneStepSnapshot<T>[] = lanes.map((lane, laneIndex) => {
        const tr = laneTraces[laneIndex]!;
        const scheduledTokens = tr.active.reduce((sum, item) => sum + item.tokens, 0);
        const eligibleWaiting = lane.waiting.filter((r) => r.arrival <= cutoff);
        const head = eligibleWaiting[0];
        const headNeededBlocks = head ? blocksAtLength(limits, head.job.input + head.emitted) : 0;
        const headNeededTokens = head ? head.job.input + head.emitted - head.computed : 0;
        const totalBlocks = blocks + (offsets?.[laneIndex] ?? 0);
        const blockReason: MixedAdmissionBlockReason = !eligibleWaiting.length
          ? lane.waiting.length > 0
            ? "boundary"
            : ""
          : scheduledTokens >= budget
            ? "tokens"
            : tr.active.length >= maxSeqs
              ? "seq"
              : tr.evicted.length > 0
                ? "evicted"
                : headNeededBlocks + lane.used > totalBlocks
                  ? "kv"
                  : "boundary";
        const costIdx = tr.active.length > 0 ? costCursor++ : -1;
        if (costIdx === critical) criticalLaneIndex = laneIndex;
        const cost = costIdx >= 0 ? costs[costIdx]! : null;
        const pinned = srf?.getPinnedHead(lane.waiting);
        return {
          laneIndex,
          active: tr.active,
          evicted: tr.evicted,
          preemptions: tr.preemptions,
          waiting: eligibleWaiting.map((r) => r.id),
          allWaitingIds: lane.waiting.map((r) => r.id),
          ...(pinned && head === pinned ? { pinnedHeadId: pinned.id } : {}),
          scheduledTokens,
          tokenBudget: budget,
          maxSeqs,
          usedBlocks: lane.used,
          totalBlocks,
          headNeededBlocks,
          headNeededTokens,
          blockReason,
          ms: cost ? cost.ms : 0,
          cost,
        };
      });
      options.onStepTrace({
        stepIndex: steps,
        startMs: now,
        endMs: end,
        cutoffMs: cutoff,
        criticalLaneIndex,
        criticalCost: costs[critical]!,
        lanes: snapshots,
      });
    }
    const allMeasured = costs.every((c) => c.measured);
    if (allMeasured) measured += ms;
    busy += ms;
    steps++;
    const used = lanes.reduce((n, l) => n + l.used, 0);
    peakBlocks = Math.max(peakBlocks, used);
    for (const l of lanes) peakLaneBlocks = Math.max(peakLaneBlocks, l.used);
    // Arrivals during a kernel cannot enter its batch. Do not backdate a closed-loop refill.
    arrive(end);
    peakQueue = Math.max(
      peakQueue,
      lanes.reduce((n, l) => n + l.waiting.length, 0),
    );
    options.onStep?.({
      startMs: now,
      endMs: end,
      busyLanes: batches.length,
      prefillTokens: batches.reduce((n, { batch }) => batch.chunks.reduce((sum, c) => sum + c.tokens, n), 0),
      decodeTokens: batches.reduce((n, { batch }) => n + batch.contexts.length, 0),
      waiting: lanes.reduce((n, l) => n + l.waiting.length, 0),
      blocks: used,
      measured: allMeasured,
    });
    for (const { emit } of batches)
      for (const r of emit) {
        const prevEmitMs = r.lastEmitMs;
        r.first ??= end;
        r.lastEmitMs = end;
        options.onTokenEmit?.(r.id, end, prevEmitMs);
        if (++r.emitted === r.job.output) {
          results.push({
            id: r.id,
            ...jobShape(r.job),
            clientWaitMs: r.arrival - r.job.arrivalMs,
            arrivalMs: r.arrival,
            startMs: r.start!,
            firstMs: r.first,
            endMs: end,
            queueMs: r.start! - r.arrival,
            ttftMs: r.first - r.arrival,
            tpotMs: r.emitted === 1 ? null : (end - r.first) / (r.emitted - 1),
            deferred: r.deferred,
            preemptions: r.preemptions,
          });
        }
      }
    for (const lane of lanes)
      lane.running = lane.running.filter((r) => {
        if (r.emitted < r.job.output) return true;
        lane.used -= r.allocated;
        return false;
      });
    now = end;
    return results.length < jobs.length;
  }
  function finish(): MixedSimulationResult {
    const elapsedMs = now - origin;
    const outputPerSecond = (jobs.reduce((sum, j) => sum + j.output, 0) * 1000) / elapsedMs;
    return {
      elapsedMs,
      outputPerSecond,
      outputPerCard: outputPerSecond / cards,
      stableBlocks: { low, high: Number.isFinite(high) ? high : null },
      steps,
      peakQueue,
      peakBlocks,
      peakLaneBlocks,
      deferredRequests: results.filter((r) => r.deferred).length,
      preemptions: results.reduce((sum, r) => sum + r.preemptions, 0),
      busyFraction: busy / elapsedMs,
      measuredTimeFraction: measured / busy,
      queueMs: describe(results.map((r) => r.queueMs))!,
      ttftMs: describe(results.map((r) => r.ttftMs))!,
      tpotMs: describe(results.flatMap((r) => (r.tpotMs === null ? [] : [r.tpotMs]))),
      requests: results.sort((a, b) => a.id - b.id),
    };
  }
  return {
    totalJobs: jobs.length,
    isDone: () => results.length >= jobs.length,
    stepCount: () => steps,
    nowMs: () => now,
    stepOnce,
    finish,
  };
}

export function simulate<T extends StepTime>(
  limits: Limits,
  jobs: readonly Job[],
  clock: Clock<T>,
  options: MixedSimulateOptions<T> = {},
): MixedSimulationResult {
  const stepper = createMixedInstanceStepper(limits, jobs, clock, options);
  while (!stepper.isDone()) stepper.stepOnce();
  return stepper.finish();
}

export interface MixedInstanceCoreOptions<T extends StepTime = StepTime> {
  readonly prequeue?: boolean;
  readonly reserveFullInput?: boolean;
  readonly shortRequestFirst?: ShortRequestFirstPolicy;
  readonly onStepTrace?: (frame: MixedStepTraceFrame<T>) => void;
  readonly onRequestEnqueued?: (event: MixedEnqueueEvent) => void;
  readonly onTokenEmit?: (reqId: number, emitMs: number, prevEmitMs: number | null) => void;
  readonly onCriticalCost?: (cost: T, batch: Batch) => void;
}

export interface MixedInstanceCore {
  readonly laneCount: number;
  enqueue(job: Job, id: number, enqueueMs: number): void;
  hasWork(): boolean;
  isBusy(): boolean;
  nextStepEndMs(): number;
  usedBlocks(): number;
  waitingCount(): number;
  peakBlocks(): number;
  peakLaneBlocks(): number;
  busyMs(): number;
  measuredMs(): number;
  stepCount(): number;
  startStep(now: number, fits: (required: number) => boolean): boolean;
  completeStep(now: number, onRequestCompleted: (res: MixedRequestResult) => void): number;
}

/**
 * Resumable per-instance mixed scheduler core sharing exact `select`, SRF, prequeue,
 * `reserveFullInput`, and DP synchronization semantics with `events.simulate`.
 * Consumed by `mixedFleetStepper.ts` to advance multiple mixed replicas on a single clock.
 */
export function createMixedInstanceCore<T extends StepTime>(
  limits: Limits,
  clock: Clock<T>,
  laneCount: number,
  options: MixedInstanceCoreOptions<T> = {},
): MixedInstanceCore {
  const srf = createSrfController(options.shortRequestFirst);
  const { budget, maxSeqs, blocks } = limits;
  const offsets = limits.blockOffsets;
  const lanes: Lane[] = Array.from({ length: Math.max(1, laneCount) }, () => ({
    running: [],
    waiting: [],
    used: 0,
  }));

  let submittedAt = -Infinity;
  let busyMsTotal = 0;
  let measuredMsTotal = 0;
  let steps = 0;
  let peakBlocksTotal = 0;
  let peakLaneBlocksMax = 0;
  let inFlight: {
    readonly endMs: number;
    readonly batches: { readonly batch: Batch; readonly emit: State[] }[];
  } | null = null;

  function enqueue(job: Job, id: number, enqueueMs: number): void {
    let chosenIdx = 0;
    for (let li = 1; li < lanes.length; li++) {
      const cur = lanes[li]!;
      const best = lanes[chosenIdx]!;
      if (cur.running.length + cur.waiting.length < best.running.length + best.waiting.length) {
        chosenIdx = li;
      }
    }
    const lane = lanes[chosenIdx]!;
    lane.waiting.push({
      id,
      job,
      arrival: enqueueMs,
      emitted: 0,
      computed: job.cachedTokens ?? 0,
      allocated: 0,
      first: null,
      lastEmitMs: null,
      start: null,
      deferred: false,
      preemptions: 0,
    });
    options.onRequestEnqueued?.({
      reqId: id,
      laneIndex: chosenIdx,
      arrivalMs: job.arrivalMs,
      enqueueMs,
    });
  }

  function hasWork(): boolean {
    for (const l of lanes) {
      if (l.running.length > 0 || l.waiting.length > 0) return true;
    }
    return false;
  }

  function startStep(now: number, fits: (required: number) => boolean): boolean {
    if (inFlight !== null || !hasWork()) return false;
    const ahead =
      options.prequeue &&
      submittedAt !== -Infinity &&
      lanes.some((l) => l.running.length || (l.waiting[0]?.arrival ?? Infinity) <= submittedAt);
    const cutoff = ahead ? submittedAt : now;
    submittedAt = now;

    const laneTraces: LaneSelectionTrace[] | undefined = options.onStepTrace
      ? lanes.map(() => ({ active: [], evicted: [], preemptions: [] }))
      : undefined;
    const batches = lanes
      .map((l, i) => {
        const extra = offsets?.[i] ?? 0;
        return select(
          l,
          limits,
          now,
          cutoff,
          options.reserveFullInput !== false,
          extra ? (need) => fits(need - extra) : fits,
          srf,
          laneTraces?.[i],
        );
      })
      .filter(({ batch: b }) => b.chunks.length + b.contexts.length > 0);
    if (!batches.length) return false;

    const laneRows = Object.freeze(batches.map((x) => batchRows(x.batch)));
    const groupRows = laneRows.reduce((n, x) => n + x, 0);
    const peak = laneRows.reduce((n, x) => Math.max(n, x), 0);
    const uniform =
      batches.length < limits.dp ? undefined : batches.every(({ batch }) => isDecodeBatch(batch));
    const costs = batches.map(({ batch }) =>
      clock(batch, batches.length, groupRows, peak, uniform, limits.dp, laneRows),
    );
    if (costs.some((c) => !Number.isFinite(c.ms) || c.ms <= 0)) throw new Error("Invalid step time");

    let critical = 0;
    for (let i = 1; i < costs.length; i++) if (costs[i]!.ms > costs[critical]!.ms) critical = i;
    const ms = costs[critical]!.ms;
    options.onCriticalCost?.(costs[critical]!, batches[critical]!.batch);
    const end = now + ms;
    if (!Number.isFinite(end) || end <= now) throw new Error("Invalid simulation time");

    if (options.onStepTrace && laneTraces) {
      let costCursor = 0;
      let criticalLaneIndex = 0;
      const snapshots: MixedLaneStepSnapshot<T>[] = lanes.map((lane, laneIndex) => {
        const tr = laneTraces[laneIndex]!;
        const scheduledTokens = tr.active.reduce((sum, item) => sum + item.tokens, 0);
        const eligibleWaiting = lane.waiting.filter((r) => r.arrival <= cutoff);
        const head = eligibleWaiting[0];
        const headNeededBlocks = head ? blocksAtLength(limits, head.job.input + head.emitted) : 0;
        const headNeededTokens = head ? head.job.input + head.emitted - head.computed : 0;
        const totalBlocks = blocks + (offsets?.[laneIndex] ?? 0);
        const blockReason: MixedAdmissionBlockReason = !eligibleWaiting.length
          ? lane.waiting.length > 0
            ? "boundary"
            : ""
          : scheduledTokens >= budget
            ? "tokens"
            : tr.active.length >= maxSeqs
              ? "seq"
              : tr.evicted.length > 0
                ? "evicted"
                : headNeededBlocks + lane.used > totalBlocks
                  ? "kv"
                  : "boundary";
        const costIdx = tr.active.length > 0 ? costCursor++ : -1;
        if (costIdx === critical) criticalLaneIndex = laneIndex;
        const cost = costIdx >= 0 ? costs[costIdx]! : null;
        const pinned = srf?.getPinnedHead(lane.waiting);
        return {
          laneIndex,
          active: tr.active,
          evicted: tr.evicted,
          preemptions: tr.preemptions,
          waiting: eligibleWaiting.map((r) => r.id),
          allWaitingIds: lane.waiting.map((r) => r.id),
          ...(pinned && head === pinned ? { pinnedHeadId: pinned.id } : {}),
          scheduledTokens,
          tokenBudget: budget,
          maxSeqs,
          usedBlocks: lane.used,
          totalBlocks,
          headNeededBlocks,
          headNeededTokens,
          blockReason,
          ms: cost ? cost.ms : 0,
          cost,
        };
      });
      options.onStepTrace({
        stepIndex: steps,
        startMs: now,
        endMs: end,
        cutoffMs: cutoff,
        criticalLaneIndex,
        criticalCost: costs[critical]!,
        lanes: snapshots,
      });
    }

    const allMeasured = costs.every((c) => c.measured);
    if (allMeasured) measuredMsTotal += ms;
    busyMsTotal += ms;
    steps++;
    const used = lanes.reduce((n, l) => n + l.used, 0);
    peakBlocksTotal = Math.max(peakBlocksTotal, used);
    for (const l of lanes) peakLaneBlocksMax = Math.max(peakLaneBlocksMax, l.used);
    inFlight = { endMs: end, batches };
    return true;
  }

  function completeStep(now: number, onRequestCompleted: (res: MixedRequestResult) => void): number {
    if (!inFlight || inFlight.endMs !== now) return 0;
    const { batches } = inFlight;
    inFlight = null;
    let completed = 0;
    for (const { emit } of batches) {
      for (const r of emit) {
        const prevEmitMs = r.lastEmitMs;
        r.first ??= now;
        r.lastEmitMs = now;
        options.onTokenEmit?.(r.id, now, prevEmitMs);
        if (++r.emitted === r.job.output) {
          completed++;
          onRequestCompleted({
            id: r.id,
            ...jobShape(r.job),
            clientWaitMs: r.arrival - r.job.arrivalMs,
            arrivalMs: r.arrival,
            startMs: r.start!,
            firstMs: r.first,
            endMs: now,
            queueMs: r.start! - r.arrival,
            ttftMs: r.first - r.arrival,
            tpotMs: r.emitted === 1 ? null : (now - r.first) / (r.emitted - 1),
            deferred: r.deferred,
            preemptions: r.preemptions,
          });
        }
      }
    }
    for (const lane of lanes) {
      lane.running = lane.running.filter((r) => {
        if (r.emitted < r.job.output) return true;
        lane.used -= r.allocated;
        return false;
      });
    }
    return completed;
  }

  return {
    laneCount: lanes.length,
    enqueue,
    hasWork,
    isBusy: () => inFlight !== null,
    nextStepEndMs: () => inFlight?.endMs ?? Infinity,
    usedBlocks: () => lanes.reduce((n, l) => n + l.used, 0),
    waitingCount: () => lanes.reduce((n, l) => n + l.waiting.length, 0),
    peakBlocks: () => peakBlocksTotal,
    peakLaneBlocks: () => peakLaneBlocksMax,
    busyMs: () => busyMsTotal,
    measuredMs: () => measuredMsTotal,
    stepCount: () => steps,
    startStep,
    completeStep,
  };
}
