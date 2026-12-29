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
  type ShortRequestFirstPolicy,
  type StepTime,
} from "./events";
import { isNativeClock } from "./operatorClock";

export interface PullJob extends Job {
  /** Prompt tokens actually evaluated by P before the pull. */
  prefillTokens: number;
  payloadBytes: number;
}
export type PdPoolStepCost = StepTime & {
  assumptions?: readonly string[];
  stageUs?: Record<Stage, number>;
  basisUs?: BasisTimes;
  charges?: readonly (OperatorTime & { semanticOp?: SemanticOp })[];
};

export interface PdScheduledSeqSnapshot {
  readonly id: number;
  readonly tokens: number;
  readonly prefix: number;
  readonly emittedBefore: number;
  readonly willFinishPool: boolean;
}

export interface PdLaneStepSnapshot {
  readonly laneIndex: number;
  readonly usedBlocks: number;
  readonly totalBlocks: number;
  readonly reservedSeqs: number;
  readonly heldSeqs: number;
  readonly maxSeqs: number;
  readonly stateSlots?: number;
  readonly activeReqIds: readonly number[];
  readonly scheduled: readonly PdScheduledSeqSnapshot[];
  readonly scheduledTokens: number;
  readonly tokenBudget: number;
  readonly ms: number;
  readonly cost: PdPoolStepCost | null;
}

export interface PdWorkerStepTraceFrame {
  readonly pool: "P" | "D";
  readonly workerIndex: number;
  readonly stepIndex: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly criticalLaneIndex: number;
  readonly criticalCost: PdPoolStepCost;
  readonly lanes: readonly PdLaneStepSnapshot[];
}

export interface PdReservationEvent {
  readonly pool: "P" | "D";
  readonly reqId: number;
  readonly workerIndex: number;
  readonly laneIndex: number;
  readonly timeMs: number;
  readonly blocks: number;
  readonly usedAfter: number;
  readonly reservedAfter: number;
  readonly heldAtReserve: number;
}

export interface PdAdmissionHoldLaneState {
  readonly workerIndex: number;
  readonly laneIndex: number;
  readonly reservedSeqs: number;
  readonly heldSeqs: number;
  readonly maxSeqs: number;
  readonly usedBlocks: number;
  readonly totalBlocks: number;
  readonly stateSlots?: number;
  /** Bitmask: 1 = seqFull, 2 = kvInsufficient, 4 = stateSlotsFull */
  readonly reasonMask: number;
  readonly primaryReason: "seq" | "kv" | "state_slots";
  readonly occupyingReqIds: readonly number[];
  readonly heldReqIds: readonly number[];
}

export interface PdAdmissionHoldSpan {
  readonly pool: "P" | "D";
  readonly headReqId: number;
  readonly sourcePrefillWorkerIndex?: number;
  readonly sourcePrefillLaneIndex?: number;
  readonly waitingReqIds: readonly number[];
  readonly neededBlocks: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly lanes: readonly PdAdmissionHoldLaneState[];
  readonly occupyingReqIds: readonly number[];
}

/* --------------------------------------------------------------------------
   V23 pluggable P/D gateway (Round 2 §6–§8): route → enqueue → canReserve → commit.
   -------------------------------------------------------------------------- */

export type PdGatewayPolicy = "round-robin-proxy" | "motor-kv-aware";

export interface PdGatewayConfig {
  readonly policy: PdGatewayPolicy;
  /** Number of API gateway replicas `N_api` in the load term (default 1). */
  readonly apiReplicas: number;
}

export type PdGatewayBlockReason = "sequence" | "state" | "kv" | "budget" | "local-queue" | "link-busy";

export type PdHandoffWaitKind = "d-admission" | "link-busy";

export interface PdHandoffWaitSpan {
  readonly startMs: number;
  readonly endMs: number;
  readonly kind: PdHandoffWaitKind;
  readonly reasons: readonly PdGatewayBlockReason[];
}

/**
 * Immutable source-side KV transfer lease token minted when D reserves destination blocks
 * and initiates RDMA READ. Validated strictly on DONE/ACK before releasing P source blocks
 * and counters so duplicate, stale, or mismatched ACKs never corrupt a live or reused lease.
 */
export interface TransferLeaseToken {
  readonly reqId: number;
  readonly sourceInstanceId: string;
  readonly sourceLaneIndex: number;
  readonly transferId: number;
  readonly generation: number;
  readonly sourceBlockIds: readonly number[];
}

export type PdTransferProtocolStepKind =
  | "target-reserved"
  | "read-issued"
  | "payload-complete"
  | "data-ready"
  | "done-sent"
  | "ack-received"
  | "source-released";

export interface PdTransferProtocolStep {
  readonly kind: PdTransferProtocolStepKind;
  readonly timeMs: number;
  readonly sequence: number;
  readonly token: TransferLeaseToken;
}

export interface PdTransferRecord {
  readonly transferId: number;
  readonly reqId: number;
  readonly token: TransferLeaseToken;
  readonly sourceWorkerIndex: number;
  readonly sourceLaneIndex: number;
  readonly targetWorkerIndex: number;
  readonly targetLaneIndex: number;
  readonly sourceBlocks: number;
  readonly targetBlocks: number;
  readonly payloadTargetBlocks: number;
  readonly growthReservedBlocks: number;
  readonly payloadBytes: number;
  readonly targetReserveMs: number;
  readonly readIssuedMs: number;
  readonly payloadStartMs: number;
  readonly payloadEndMs: number;
  readonly ackDoneMs: number;
  readonly admissibleAtMs?: number | null;
  readonly handoffWaitSpans?: readonly PdHandoffWaitSpan[];
  readonly protocolSteps: readonly PdTransferProtocolStep[];
}

interface ActiveSourceBlockLease {
  readonly reqId: number;
  readonly workerIndex: number;
  readonly laneIndex: number;
  readonly sourceInstanceId: string;
  readonly generation: number;
  readonly blockIds: readonly number[];
  transferId: number | null;
  state: "active" | "held";
}

interface SourceLaneBlockAllocator {
  readonly owner: Int32Array;
  readonly leases: Map<number, ActiveSourceBlockLease>;
  readonly generationByReq: Map<number, number>;
  freeCount: number;
  lowestFreeHint: number;
}

function formatPrefillInstanceId(workerIndex: number): string {
  return `P${String(workerIndex + 1).padStart(2, "0")}`;
}

function sameBlockIds(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export type SourceAckReleaseResult =
  | { readonly accepted: true; readonly releasedBlockIds: readonly number[] }
  | {
      readonly accepted: false;
      readonly reason:
        | "missing-lease"
        | "not-held"
        | "transfer-id-mismatch"
        | "generation-mismatch"
        | "block-ids-mismatch";
    };

/**
 * Runtime P-pool source lease & block-address tracker used by both gateway and legacy loops.
 * Enforces lowest-free-ID allocation, in-place `active -> held` retention, and strict
 * `TransferLeaseToken` verification on DONE/ACK release.
 */
export class PdSourceLeaseTracker {
  private readonly allocators = new Map<string, SourceLaneBlockAllocator>();
  private nextTransferId = 0;
  private rejectedAcks = 0;

  constructor(
    lanes: readonly {
      readonly workerIndex: number;
      readonly laneIndex: number;
      readonly capacityBlocks: number;
    }[],
  ) {
    for (const lane of lanes) {
      const key = `${formatPrefillInstanceId(lane.workerIndex)}#${lane.laneIndex}`;
      this.allocators.set(key, {
        owner: new Int32Array(lane.capacityBlocks).fill(-1),
        leases: new Map(),
        generationByReq: new Map(),
        freeCount: lane.capacityBlocks,
        lowestFreeHint: 0,
      });
    }
  }

  get rejectedAckCount(): number {
    return this.rejectedAcks;
  }

  private laneKey(instanceId: string, laneIndex: number): string {
    return `${instanceId}#${laneIndex}`;
  }

  allocate(workerIndex: number, laneIndex: number, reqId: number, blockCount: number): readonly number[] {
    const sourceInstanceId = formatPrefillInstanceId(workerIndex);
    const alloc = this.allocators.get(this.laneKey(sourceInstanceId, laneIndex));
    if (!alloc) throw Error(`未知的 P 源块池 ${sourceInstanceId}#${laneIndex}`);
    if (blockCount > alloc.freeCount) {
      throw Error(
        `P 源块池容量不足 (${sourceInstanceId}#${laneIndex}): 需要 ${blockCount}，空闲 ${alloc.freeCount}`,
      );
    }
    if (alloc.leases.has(reqId)) {
      throw Error(`P 源块池重复分配同一活跃请求 (${sourceInstanceId}#${laneIndex} #${reqId})`);
    }
    const generation = (alloc.generationByReq.get(reqId) ?? 0) + 1;
    alloc.generationByReq.set(reqId, generation);
    const ids: number[] = [];
    let cursor = alloc.lowestFreeHint;
    while (ids.length < blockCount) {
      if (alloc.owner[cursor] === -1) {
        alloc.owner[cursor] = reqId;
        ids.push(cursor);
      }
      cursor++;
    }
    alloc.lowestFreeHint = cursor;
    alloc.freeCount -= blockCount;
    const frozenIds = Object.freeze(ids);
    alloc.leases.set(reqId, {
      reqId,
      workerIndex,
      laneIndex,
      sourceInstanceId,
      generation,
      blockIds: frozenIds,
      transferId: null,
      state: "active",
    });
    return frozenIds;
  }

  markHeld(workerIndex: number, laneIndex: number, reqId: number): void {
    const alloc = this.allocators.get(this.laneKey(formatPrefillInstanceId(workerIndex), laneIndex));
    const lease = alloc?.leases.get(reqId);
    if (!lease) throw Error(`标记押留失败：找不到 P 源租约 #${reqId}`);
    lease.state = "held";
  }

  mintTransferToken(workerIndex: number, laneIndex: number, reqId: number): TransferLeaseToken {
    const alloc = this.allocators.get(this.laneKey(formatPrefillInstanceId(workerIndex), laneIndex));
    const lease = alloc?.leases.get(reqId);
    if (!lease || lease.state !== "held") {
      throw Error(`签发传输租约凭证失败：请求 #${reqId} 不处于源端押留状态`);
    }
    const transferId = ++this.nextTransferId;
    lease.transferId = transferId;
    return Object.freeze({
      reqId,
      sourceInstanceId: lease.sourceInstanceId,
      sourceLaneIndex: lease.laneIndex,
      transferId,
      generation: lease.generation,
      sourceBlockIds: lease.blockIds,
    });
  }

  releaseWithAck(token: TransferLeaseToken): SourceAckReleaseResult {
    const alloc = this.allocators.get(this.laneKey(token.sourceInstanceId, token.sourceLaneIndex));
    const lease = alloc?.leases.get(token.reqId);
    if (!alloc || !lease) {
      this.rejectedAcks++;
      return { accepted: false, reason: "missing-lease" };
    }
    if (lease.state !== "held") {
      this.rejectedAcks++;
      return { accepted: false, reason: "not-held" };
    }
    if (lease.transferId !== token.transferId) {
      this.rejectedAcks++;
      return { accepted: false, reason: "transfer-id-mismatch" };
    }
    if (lease.generation !== token.generation) {
      this.rejectedAcks++;
      return { accepted: false, reason: "generation-mismatch" };
    }
    if (!sameBlockIds(lease.blockIds, token.sourceBlockIds)) {
      this.rejectedAcks++;
      return { accepted: false, reason: "block-ids-mismatch" };
    }
    alloc.leases.delete(token.reqId);
    for (const id of lease.blockIds) {
      alloc.owner[id] = -1;
      alloc.freeCount++;
      if (id < alloc.lowestFreeHint) alloc.lowestFreeHint = id;
    }
    return { accepted: true, releasedBlockIds: lease.blockIds };
  }

  activeBlockIds(workerIndex: number, laneIndex: number, reqId: number): readonly number[] {
    const alloc = this.allocators.get(this.laneKey(formatPrefillInstanceId(workerIndex), laneIndex));
    return alloc?.leases.get(reqId)?.blockIds ?? [];
  }

  freeBlocks(workerIndex: number, laneIndex: number): number {
    const alloc = this.allocators.get(this.laneKey(formatPrefillInstanceId(workerIndex), laneIndex));
    return alloc?.freeCount ?? 0;
  }
}

export interface PdGatewayScoreInput {
  /** `w_g`: requests waiting in the target lane's local queue. */
  readonly waiting: number;
  /** `r_g`: admitted requests (including destination receive reservations). */
  readonly running: number;
  /** `h_g`: source-side handoffs not yet released by a valid ACK. */
  readonly held: number;
  /** Used blocks already including held blocks (never add heldBlocks twice). */
  readonly usedBlocks: number;
  readonly capacityBlocks: number;
}

export interface PdGatewayScore {
  readonly inflight: number;
  readonly kvUtilization: number;
  readonly baseScore: number;
  readonly kvPenalty: number;
  readonly score: number;
}

/**
 * Reference load + KV-watermark score (vLLM v0.34.0 DP routing formula, teaching mapping):
 * `S_g = max(N_api * i_g, w_g + r_g) + 6 * max(0, u_g - 0.5) * w_g`, with `i_g = w_g + r_g + h_g`.
 * When `w_g = 0` the KV ramp penalty is exactly zero even at 90 % utilization.
 */
export function scorePdGatewayCandidate(input: PdGatewayScoreInput, apiReplicas = 1): PdGatewayScore {
  const { waiting, running, held, usedBlocks, capacityBlocks } = input;
  const inflight = waiting + running + held;
  const kvUtilization = capacityBlocks > 0 ? usedBlocks / capacityBlocks : 0;
  const baseScore = Math.max(apiReplicas * inflight, waiting + running);
  const kvPenalty = 6 * Math.max(0, kvUtilization - 0.5) * waiting;
  return { inflight, kvUtilization, baseScore, kvPenalty, score: baseScore + kvPenalty };
}

export interface PdGatewayLaneCandidate {
  readonly workerIndex: number;
  readonly laneIndex: number;
  readonly waiting: number;
  readonly running: number;
  readonly held: number;
  readonly inflight: number;
  readonly usedBlocks: number;
  readonly heldBlocks: number;
  readonly capacityBlocks: number;
  readonly baseScore: number;
  readonly kvPenalty: number;
  readonly score: number;
  /** Position of this lane in the upcoming round-robin order (0 = next proxy target). */
  readonly rrNextRank: number;
  readonly admissibleNow: boolean;
  readonly blockedBy: readonly PdGatewayBlockReason[];
}

export interface PdGatewayDecisionEvent {
  readonly timeMs: number;
  readonly reqId: number;
  readonly pool: "P" | "D";
  /** Zero-based independent cursor: `prefillOrdinal` for P, `handoffOrdinal` for D. */
  readonly ordinal: number;
  readonly policy: PdGatewayPolicy;
  readonly workerIndex: number;
  readonly laneIndex: number;
  readonly demandBlocks: number;
  readonly candidates: readonly PdGatewayLaneCandidate[];
}

export interface PdTraceObserver {
  readonly onReserve?: (event: PdReservationEvent) => void;
  readonly onWorkerStep?: (frame: PdWorkerStepTraceFrame) => void;
  readonly onAdmissionHold?: (span: PdAdmissionHoldSpan) => void;
  /** Fires once per routing decision (P on gateway arrival, D on `kv_transfer_params` return). */
  readonly onGatewayDecision?: (event: PdGatewayDecisionEvent) => void;
  /** Fires once per completed cross-pool KV transfer with its validated TransferLeaseToken & protocol steps. */
  readonly onTransferComplete?: (record: PdTransferRecord) => void;
  /** Lightweight token emit hook for exact ITL collection without full step frames. */
  readonly onTokenEmit?: (reqId: number, emitMs: number, prevEmitMs: number | null) => void;
}

interface Pool {
  instances: number;
  limits: Limits;
  clock: Clock<PdPoolStepCost>;
}
interface PoolSettings {
  prefill: Pool;
  decode: Pool;
  clientConcurrency: number;
  observer?: PdTraceObserver;
  shortRequestFirst?: ShortRequestFirstPolicy;
  /**
   * Opt-in V23 gateway. When omitted, the historical greedy `reserve()` path runs unchanged
   * (legacy regression baseline). When set, routing happens exactly once per request into a
   * fixed target lane's local queue, and each D instance owns an independent serialized link.
   */
  pdGateway?: PdGatewayConfig;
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
  dPayloadBlocks: number;
  processed: number;
  emitted: number;
  pStart: number;
  pEnd: number;
  networkStart: number;
  networkEnd: number;
  dStart: number;
  first: number;
  lastEmitMs: number | null;
}
interface Lane {
  workerIndex: number;
  laneIndex: number;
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
    cedSwa,
    v4,
  } = rawLimits;
  const clock: Pool["clock"] = isNativeClock(rawClock)
    ? rawClock
    : (b, a, g, m, u, d, l) => snapshotPoolStep(rawClock(b, a, g, m, u, d, l));
  const invalidCedSwa =
    cedSwa !== undefined &&
    (!pos(cedSwa.swaBlockSize) ||
      !pos(cedSwa.maxSwaTokens) ||
      !Number.isSafeInteger(cedSwa.swaGroups) ||
      cedSwa.swaGroups < 0);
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
    invalidCedSwa ||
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
    ...(cedSwa !== undefined ? { cedSwa: { ...cedSwa } } : {}),
    ...(v4 !== undefined ? { v4: { ...v4 } } : {}),
  };
  // Idle workers still count toward the physical-card denominator.
  const workers = Array.from(
    { length: Math.min(jobCount, instances) },
    (_, workerIndex): Worker => ({
      lanes: Array.from(
        { length: Math.min(jobCount, l.dp) },
        (_, laneIndex): Lane => ({
          workerIndex,
          laneIndex,
          used: 0,
          peak: 0,
          reserved: 0,
          held: 0,
          active: [],
        }),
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

function orderPrefillActive(
  active: Request[],
  now: number,
  enqueueClock: WeakMap<Request, number>,
  policy: ShortRequestFirstPolicy,
) {
  if (!policy.enabled || active.length < 2) return;
  const limit = policy.thresholdTokens ?? 256;
  const wait = policy.maxLongWaitMs ?? 0;
  const bins: [Request[], Request[], Request[], Request[]] = [[], [], [], []];
  for (const q of active) {
    const stamp = enqueueClock.get(q) ?? q.arrival;
    const resume = q.processed > 0 || q.emitted > 0;
    const priority = resume ? 0 : q.job.prefillTokens <= limit ? 2 : wait > 0 && now - stamp >= wait ? 1 : 3;
    bins[priority].push(q);
  }
  let pos = 0;
  for (const bin of bins) {
    for (const q of bin) active[pos++] = q;
  }
}

function start(
  worker: Worker,
  workerIndex: number,
  state: PoolState,
  decode: boolean,
  now: number,
  finish: (r: Request, lane: Lane) => void,
  srf?: { policy: ShortRequestFirstPolicy; enqueueClock: WeakMap<Request, number> },
  observer?: PdTraceObserver,
) {
  if (worker.end !== inf) return;
  const batches: Batch[] = [];
  const activeLaneIndices: number[] = [];
  const updates: { lane: Lane; r: Request; n: number; prefixBefore: number; emittedBefore: number }[] = [];
  for (const lane of worker.lanes) {
    const batch: Batch = { chunks: [], contexts: [], logits: 0 };
    let budget = state.limits.budget;
    if (!decode && srf) orderPrefillActive(lane.active, now, srf.enqueueClock, srf.policy);
    for (const r of lane.active) {
      if (!budget) break;
      if (decode) {
        if (!r.emitted) r.dStart = now;
        batch.contexts.push(r.job.input + r.emitted);
        batch.logits++;
        updates.push({ lane, r, n: 1, prefixBefore: r.job.input + r.emitted, emittedBefore: r.emitted });
        budget--;
      } else {
        if (!r.processed) r.pStart = now;
        const remaining = r.job.prefillTokens - r.processed;
        const n = Math.min(remaining, budget);
        const prefixBefore = r.processed;
        batch.chunks.push({ tokens: n, prefix: prefixBefore });
        // P samples a placeholder. Only D emits user-visible tokens.
        if (n === remaining) batch.logits++;
        updates.push({ lane, r, n, prefixBefore, emittedBefore: r.emitted });
        budget -= n;
      }
    }
    if (batch.chunks.length + batch.contexts.length) {
      batches.push(batch);
      activeLaneIndices.push(lane.laneIndex);
    }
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
  let criticalCostIdx = 0;
  for (let i = 1; i < costs.length; i++) {
    if (costs[i]!.ms > costs[criticalCostIdx]!.ms) criticalCostIdx = i;
  }
  const critical = costs[criticalCostIdx]!;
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
  if (observer?.onWorkerStep) {
    const maxSeqCap = Math.min(state.limits.maxSeqs, decode ? state.limits.budget : inf);
    const laneSnapshots: PdLaneStepSnapshot[] = worker.lanes.map((lane) => {
      const costPos = activeLaneIndices.indexOf(lane.laneIndex);
      const cost = costPos >= 0 ? costs[costPos]! : null;
      const laneUpdates = updates.filter((u) => u.lane === lane);
      const scheduled: PdScheduledSeqSnapshot[] = laneUpdates.map((u) => ({
        id: u.r.id,
        tokens: u.n,
        prefix: u.prefixBefore,
        emittedBefore: u.emittedBefore,
        willFinishPool: decode
          ? u.emittedBefore + 1 === u.r.job.output
          : u.prefixBefore + u.n === u.r.job.prefillTokens,
      }));
      return {
        laneIndex: lane.laneIndex,
        usedBlocks: lane.used + (state.limits.blockOffsets?.[lane.laneIndex] ? 0 : 0),
        totalBlocks: state.limits.blocks + (state.limits.blockOffsets?.[lane.laneIndex] ?? 0),
        reservedSeqs: lane.reserved,
        heldSeqs: lane.held,
        maxSeqs: maxSeqCap,
        ...(state.limits.stateSlots !== undefined ? { stateSlots: state.limits.stateSlots } : {}),
        activeReqIds: lane.active.map((r) => r.id),
        scheduled,
        scheduledTokens: scheduled.reduce((sum, s) => sum + s.tokens, 0),
        tokenBudget: state.limits.budget,
        ms: cost ? cost.ms : 0,
        cost,
      };
    });
    observer.onWorkerStep({
      pool: decode ? "D" : "P",
      workerIndex,
      stepIndex: worker.steps - 1,
      startMs: now,
      endMs: end,
      criticalLaneIndex: activeLaneIndices[criticalCostIdx] ?? 0,
      criticalCost: critical,
      lanes: laneSnapshots,
    });
  }
  worker.complete = () => {
    for (const { lane, r, n } of updates) {
      if (decode) {
        const prevEmitMs = r.lastEmitMs;
        if (!r.emitted) r.first = end;
        r.lastEmitMs = end;
        observer?.onTokenEmit?.(r.id, end, prevEmitMs);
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

interface GatewayLoopContext {
  readonly p: PoolState;
  readonly d: PoolState;
  readonly future: Request[];
  readonly results: ReturnType<typeof result>[];
  readonly cap: number;
  readonly origin: number;
  readonly totalJobs: number;
  readonly overheadMs: number;
  readonly transferTime: (bytes: number) => number;
  readonly sourceLeases: PdSourceLeaseTracker;
  readonly config: PdGatewayConfig;
  readonly observer?: PdTraceObserver;
  readonly srfCtx?: { policy: ShortRequestFirstPolicy; enqueueClock: WeakMap<Request, number> };
}

interface GatewayLoopResult {
  readonly now: number;
  readonly linkBusyMs: number;
  readonly dBlockedMs: number;
  readonly peakHeldBlocks: number;
  readonly peakHandoffs: number;
  readonly policy: PdGatewayPolicy;
  readonly apiReplicas: number;
  readonly prefillDecisions: number;
  readonly handoffDecisions: number;
  readonly peakPrefillLocalQueue: number;
  readonly peakDecodeLocalQueue: number;
}

interface GatewayHandoff {
  readonly r: Request;
  readonly src: Lane;
  readonly waitSpans: PdHandoffWaitSpan[];
}

interface GatewayTransfer {
  readonly r: Request;
  readonly src: Lane;
  readonly dst: Lane;
  readonly token: TransferLeaseToken;
  readonly targetReserveMs: number;
  readonly readIssuedMs: number;
  readonly payloadStartMs: number;
  readonly payloadEndMs: number;
  readonly end: number;
  readonly admissibleAtMs: number;
  readonly handoffWaitSpans: readonly PdHandoffWaitSpan[];
  readonly protocolSteps: PdTransferProtocolStep[];
}

function appendHandoffWaitSpan(
  spans: PdHandoffWaitSpan[],
  startMs: number,
  endMs: number,
  kind: PdHandoffWaitKind,
  reasons: readonly PdGatewayBlockReason[],
): void {
  if (!(endMs > startMs + 1e-12)) return;
  const prev = spans.at(-1);
  if (prev && prev.kind === kind && Math.abs(prev.endMs - startMs) <= 1e-9) {
    const mergedReasons = [...prev.reasons];
    for (const reason of reasons) {
      if (!mergedReasons.includes(reason)) mergedReasons.push(reason);
    }
    spans[spans.length - 1] = Object.freeze({
      startMs: prev.startMs,
      endMs,
      kind,
      reasons: Object.freeze(mergedReasons),
    });
    return;
  }
  spans.push(
    Object.freeze({
      startMs,
      endMs,
      kind,
      reasons: Object.freeze([...reasons]),
    }),
  );
}

function computeAdmissibleAtMs(
  prefillEndMs: number,
  transferStartMs: number,
  waitSpans: readonly PdHandoffWaitSpan[],
): number {
  if (transferStartMs <= prefillEndMs + 1e-12 || waitSpans.length === 0) return prefillEndMs;
  const last = waitSpans.at(-1)!;
  if (last.kind === "link-busy") return last.startMs;
  return transferStartMs;
}

/**
 * V23 gateway event loop (Round 2 §8.2). Routing happens exactly once per request:
 * P on gateway arrival (`prefillOrdinal`), D when Prefill returns `kv_transfer_params`
 * (`handoffOrdinal`, same-timestamp ties by stable request id). A lane-local FCFS queue
 * never borrows another lane's capacity, so one saturated P01 cannot stall P02, and a
 * blocked D01 handoff keeps its source KV held on P while D02 handoffs proceed.
 */
function runGatewayLoop(ctx: GatewayLoopContext): GatewayLoopResult {
  const {
    p,
    d,
    future,
    results,
    cap,
    origin,
    totalJobs,
    overheadMs,
    transferTime,
    sourceLeases,
    config,
    observer,
    srfCtx,
  } = ctx;
  const pQueues = new Map<Lane, Request[]>(p.lanes.map((lane) => [lane, []]));
  const dQueues = new Map<Lane, GatewayHandoff[]>(d.lanes.map((lane) => [lane, []]));
  const heldBlocksByLane = new Map<Lane, number>(p.lanes.map((lane) => [lane, 0]));
  const links: (GatewayTransfer | null)[] = d.workers.map(() => null);
  const readyHandoffs: GatewayHandoff[] = [];
  let prefillOrdinal = 0;
  let handoffOrdinal = 0;
  let protocolSeq = 0;
  let cursor = 0;
  let now = origin;
  let linkBusyMs = 0;
  let dBlockedMs = 0;
  let held = 0;
  let peakHeldBlocks = 0;
  let peakHandoffs = 0;
  let peakPrefillLocalQueue = 0;
  let peakDecodeLocalQueue = 0;

  const nextArrival = () =>
    cursor - results.length < cap && cursor < future.length ? future[cursor]!.arrival : inf;
  const queueLength = (lane: Lane, decode: boolean) =>
    decode ? dQueues.get(lane)!.length : pQueues.get(lane)!.length;

  const resourceReasons = (state: PoolState, lane: Lane, blocks: number, decode: boolean) => {
    const l = state.limits;
    const reasons: PdGatewayBlockReason[] = [];
    if (lane.reserved >= l.maxSeqs) reasons.push("sequence");
    else if (decode && lane.reserved >= l.budget) reasons.push("budget");
    if (lane.held + lane.reserved >= (l.stateSlots ?? inf)) reasons.push("state");
    if (lane.used + blocks > l.blocks) reasons.push("kv");
    return reasons;
  };

  /**
   * Unified admission predicate shared by `describeCandidates` and `drainDecode` / `drainPrefill`
   * (P1-07): a Decode candidate is immediately admissible iff its local queue is empty, its
   * per-instance RDMA pull link is idle, and sequence/budget/state/KV resources all fit.
   */
  const admissionBlockedReasons = (
    state: PoolState,
    lane: Lane,
    blocks: number,
    decode: boolean,
    checkLocalQueue: boolean,
  ): PdGatewayBlockReason[] => {
    const reasons: PdGatewayBlockReason[] = [];
    if (checkLocalQueue && queueLength(lane, decode) > 0) reasons.push("local-queue");
    if (decode && links[lane.workerIndex] !== null) reasons.push("link-busy");
    reasons.push(...resourceReasons(state, lane, blocks, decode));
    return reasons;
  };

  const canAdmitHeadNow = (state: PoolState, lane: Lane, blocks: number, decode: boolean) =>
    admissionBlockedReasons(state, lane, blocks, decode, false).length === 0;

  const commit = (lane: Lane, blocks: number) => {
    lane.reserved++;
    lane.used += blocks;
    lane.peak = Math.max(lane.peak, lane.used);
  };

  const describeCandidates = (
    state: PoolState,
    decode: boolean,
    blocks: number,
    ordinal: number,
  ): PdGatewayLaneCandidate[] => {
    const n = state.lanes.length;
    return state.lanes.map((lane, idx) => {
      const waiting = queueLength(lane, decode);
      const score = scorePdGatewayCandidate(
        {
          waiting,
          running: lane.reserved,
          held: lane.held,
          usedBlocks: lane.used,
          capacityBlocks: state.limits.blocks,
        },
        config.apiReplicas,
      );
      const blockedBy = admissionBlockedReasons(state, lane, blocks, decode, true);
      return Object.freeze({
        workerIndex: lane.workerIndex,
        laneIndex: lane.laneIndex,
        waiting,
        running: lane.reserved,
        held: lane.held,
        inflight: score.inflight,
        usedBlocks: lane.used,
        heldBlocks: decode ? 0 : (heldBlocksByLane.get(lane) ?? 0),
        capacityBlocks: state.limits.blocks,
        baseScore: score.baseScore,
        kvPenalty: score.kvPenalty,
        score: score.score,
        rrNextRank: (idx - (ordinal % n) + n) % n,
        admissibleNow: blockedBy.length === 0,
        blockedBy: Object.freeze(blockedBy),
      });
    });
  };

  const route = (state: PoolState, decode: boolean, r: Request, blocks: number): Lane => {
    const ordinal = decode ? handoffOrdinal++ : prefillOrdinal++;
    const candidates = describeCandidates(state, decode, blocks, ordinal);
    let chosen = ordinal % state.lanes.length;
    if (config.policy === "motor-kv-aware") {
      let best = -1;
      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i]!;
        // Static feasibility filter: a lane that can never hold the request is skipped.
        if (blocks > c.capacityBlocks) continue;
        if (best < 0) {
          best = i;
          continue;
        }
        const b = candidates[best]!;
        const key = [
          (c.admissibleNow ? 0 : 1) - (b.admissibleNow ? 0 : 1),
          c.score - b.score,
          c.usedBlocks / c.capacityBlocks - b.usedBlocks / b.capacityBlocks,
          c.workerIndex - b.workerIndex,
          c.laneIndex - b.laneIndex,
        ];
        const firstNonZero = key.find((v) => v !== 0) ?? 0;
        if (firstNonZero < 0) best = i;
      }
      if (best < 0) throw Error("P/D 网关找不到可静态容纳该请求的实例");
      chosen = best;
    }
    const lane = state.lanes[chosen]!;
    observer?.onGatewayDecision?.({
      timeMs: now,
      reqId: r.id,
      pool: decode ? "D" : "P",
      ordinal,
      policy: config.policy,
      workerIndex: lane.workerIndex,
      laneIndex: lane.laneIndex,
      demandBlocks: blocks,
      candidates: Object.freeze(candidates),
    });
    return lane;
  };

  const drainPrefill = (lane: Lane) => {
    const q = pQueues.get(lane)!;
    while (q.length && canAdmitHeadNow(p, lane, q[0]!.pBlocks, false)) {
      const admitted = q.shift()!;
      commit(lane, admitted.pBlocks);
      sourceLeases.allocate(lane.workerIndex, lane.laneIndex, admitted.id, admitted.pBlocks);
      srfCtx?.enqueueClock.set(admitted, now);
      lane.active.push(admitted);
      observer?.onReserve?.({
        pool: "P",
        reqId: admitted.id,
        workerIndex: lane.workerIndex,
        laneIndex: lane.laneIndex,
        timeMs: now,
        blocks: admitted.pBlocks,
        usedAfter: lane.used,
        reservedAfter: lane.reserved,
        heldAtReserve: lane.held,
      });
    }
  };

  // D admission = destination receive reservation, immediately followed by RDMA READ on
  // this D instance's own link. A busy link or missing resources keep the source KV held.
  const drainDecode = (lane: Lane) => {
    const q = dQueues.get(lane)!;
    while (q.length && canAdmitHeadNow(d, lane, q[0]!.r.dBlocks, true)) {
      const { r, src, waitSpans } = q.shift()!;
      commit(lane, r.dBlocks);
      const time = transferTime(r.job.payloadBytes);
      const end = now + time;
      if (!Number.isFinite(end) || end <= now) throw Error("无效的 KV 传输耗时");
      const token = sourceLeases.mintTransferToken(src.workerIndex, src.laneIndex, r.id);
      const payloadStartMs = Math.min(end, now + overheadMs);
      const protocolSteps: PdTransferProtocolStep[] = [
        Object.freeze({ kind: "target-reserved", timeMs: now, sequence: protocolSeq++, token }),
        Object.freeze({ kind: "read-issued", timeMs: now, sequence: protocolSeq++, token }),
      ];
      const frozenWaitSpans = Object.freeze([...waitSpans]);
      const admissibleAtMs = computeAdmissibleAtMs(r.pEnd, now, frozenWaitSpans);
      linkBusyMs += time;
      r.networkStart = now;
      r.networkEnd = end;
      links[lane.workerIndex] = {
        r,
        src,
        dst: lane,
        token,
        targetReserveMs: now,
        readIssuedMs: now,
        payloadStartMs,
        payloadEndMs: end,
        end,
        admissibleAtMs,
        handoffWaitSpans: frozenWaitSpans,
        protocolSteps,
      };
      observer?.onReserve?.({
        pool: "D",
        reqId: r.id,
        workerIndex: lane.workerIndex,
        laneIndex: lane.laneIndex,
        timeMs: now,
        blocks: r.dBlocks,
        usedAfter: lane.used,
        reservedAfter: lane.reserved,
        heldAtReserve: lane.held,
      });
    }
  };

  const onPrefillDone = (r: Request, src: Lane) => {
    sourceLeases.markHeld(src.workerIndex, src.laneIndex, r.id);
    readyHandoffs.push({ r, src, waitSpans: [] });
    held += r.pBlocks;
    heldBlocksByLane.set(src, (heldBlocksByLane.get(src) ?? 0) + r.pBlocks);
    peakHeldBlocks = Math.max(peakHeldBlocks, held);
  };

  while (results.length < totalJobs) {
    // 1. Transfer completion: data ready on D, DONE/ACK strictly validates TransferLeaseToken before P release.
    for (let wi = 0; wi < links.length; wi++) {
      const xfer = links[wi];
      if (!xfer || xfer.end !== now) continue;
      xfer.protocolSteps.push(
        Object.freeze({ kind: "payload-complete", timeMs: now, sequence: protocolSeq++, token: xfer.token }),
        Object.freeze({ kind: "data-ready", timeMs: now, sequence: protocolSeq++, token: xfer.token }),
        Object.freeze({ kind: "done-sent", timeMs: now, sequence: protocolSeq++, token: xfer.token }),
        Object.freeze({ kind: "ack-received", timeMs: now, sequence: protocolSeq++, token: xfer.token }),
      );
      const releaseRes = sourceLeases.releaseWithAck(xfer.token);
      if (!releaseRes.accepted) {
        throw Error(
          `跨池 ACK 租约校验失败 (#${xfer.r.id}, transferId=${xfer.token.transferId}, reason=${releaseRes.reason})`,
        );
      }
      xfer.protocolSteps.push(
        Object.freeze({ kind: "source-released", timeMs: now, sequence: protocolSeq++, token: xfer.token }),
      );
      const releasedCount = releaseRes.releasedBlockIds.length;
      held -= releasedCount;
      heldBlocksByLane.set(xfer.src, (heldBlocksByLane.get(xfer.src) ?? 0) - releasedCount);
      xfer.src.used -= releasedCount;
      xfer.src.held--;
      xfer.dst.active.push(xfer.r);
      observer?.onTransferComplete?.(
        Object.freeze({
          transferId: xfer.token.transferId,
          reqId: xfer.r.id,
          token: xfer.token,
          sourceWorkerIndex: xfer.src.workerIndex,
          sourceLaneIndex: xfer.src.laneIndex,
          targetWorkerIndex: xfer.dst.workerIndex,
          targetLaneIndex: xfer.dst.laneIndex,
          sourceBlocks: xfer.r.pBlocks,
          targetBlocks: xfer.r.dBlocks,
          payloadTargetBlocks: xfer.r.dPayloadBlocks,
          growthReservedBlocks: Math.max(0, xfer.r.dBlocks - xfer.r.dPayloadBlocks),
          payloadBytes: xfer.r.job.payloadBytes,
          targetReserveMs: xfer.targetReserveMs,
          readIssuedMs: xfer.readIssuedMs,
          payloadStartMs: xfer.payloadStartMs,
          payloadEndMs: xfer.payloadEndMs,
          ackDoneMs: now,
          admissibleAtMs: xfer.admissibleAtMs,
          handoffWaitSpans: xfer.handoffWaitSpans,
          protocolSteps: Object.freeze([...xfer.protocolSteps]),
        }),
      );
      links[wi] = null;
    }
    // 2. Compute completions (P completions produce kv_transfer_params into readyHandoffs).
    readyHandoffs.length = 0;
    for (const w of p.workers) if (w.end === now) w.complete!();
    for (const w of d.workers) if (w.end === now) w.complete!();
    if (results.length === totalJobs) break;
    // 3. Gateway arrivals at this instant (stable arrival order).
    const arrivals: Request[] = [];
    while (nextArrival() <= now) {
      const r = future[cursor++]!;
      r.arrival = now;
      arrivals.push(r);
    }
    // 4-5. Decode pool: drain existing local queues, then route new handoffs one by one.
    for (const lane of d.lanes) drainDecode(lane);
    readyHandoffs.sort((a, b) => a.r.id - b.r.id);
    for (const h of readyHandoffs) {
      const dst = route(d, true, h.r, h.r.dBlocks);
      dQueues.get(dst)!.push(h);
      for (const lane of d.lanes) drainDecode(lane);
    }
    // 6-7. Prefill pool: drain local queues, then route arrivals one by one.
    for (const lane of p.lanes) drainPrefill(lane);
    for (const r of arrivals) {
      const lane = route(p, false, r, r.pBlocks);
      pQueues.get(lane)!.push(r);
      drainPrefill(lane);
    }
    // 8. Schedule compute on every idle instance independently.
    for (let wi = 0; wi < p.workers.length; wi++) {
      start(p.workers[wi]!, wi, p, false, now, onPrefillDone, srfCtx, observer);
    }
    for (let wi = 0; wi < d.workers.length; wi++) {
      start(d.workers[wi]!, wi, d, true, now, (r) => results.push(result(r, now)), undefined, observer);
    }

    let pendingHandoffs = 0;
    for (const q of dQueues.values()) {
      pendingHandoffs += q.length;
      peakDecodeLocalQueue = Math.max(peakDecodeLocalQueue, q.length);
    }
    for (const q of pQueues.values()) peakPrefillLocalQueue = Math.max(peakPrefillLocalQueue, q.length);
    const activeLinks = links.reduce((n, x) => n + Number(x !== null), 0);
    peakHandoffs = Math.max(peakHandoffs, pendingHandoffs + activeLinks);

    let next = nextArrival();
    for (const x of links) if (x) next = Math.min(next, x.end);
    for (const w of p.workers) next = Math.min(next, w.end);
    for (const w of d.workers) next = Math.min(next, w.end);
    if (!Number.isFinite(next) || next <= now) {
      throw Error(`分池网关调度停滞：${explainGatewayStall(p, d, pQueues, dQueues, links)}`);
    }
    let dStalled = false;
    const dMaxSeqCap = Math.min(d.limits.maxSeqs, d.limits.budget);
    const dStateCap = d.limits.stateSlots ?? inf;
    for (const lane of d.lanes) {
      const q = dQueues.get(lane)!;
      if (!q.length) continue;
      const linkBusy = links[lane.workerIndex] !== null;
      if (!linkBusy) dStalled = true;
      let cumBlocks = lane.used;
      for (let qi = 0; qi < q.length; qi++) {
        const item = q[qi]!;
        const cumSeqs = lane.reserved + qi;
        const cumState = lane.held + lane.reserved + qi;
        cumBlocks += item.r.dBlocks;
        const reasons: PdGatewayBlockReason[] = [];
        if (qi > 0) reasons.push("local-queue");
        if (linkBusy) reasons.push("link-busy");
        if (cumSeqs >= d.limits.maxSeqs) reasons.push("sequence");
        else if (cumSeqs >= dMaxSeqCap) reasons.push("budget");
        if (cumState >= dStateCap) reasons.push("state");
        if (cumBlocks > d.limits.blocks) reasons.push("kv");
        const hasResourceBlock =
          cumSeqs >= dMaxSeqCap || cumState >= dStateCap || cumBlocks > d.limits.blocks;
        appendHandoffWaitSpan(
          item.waitSpans,
          now,
          next,
          !hasResourceBlock && linkBusy ? "link-busy" : "d-admission",
          reasons.length > 0 ? reasons : ["sequence"],
        );
      }
    }
    if (dStalled) dBlockedMs += next - now;
    if (observer?.onAdmissionHold) {
      emitGatewayHolds(observer, p, d, pQueues, dQueues, links, now, next);
    }
    now = next;
  }

  for (const [lane, q] of pQueues) {
    if (q.length) throw Error(`P${lane.workerIndex + 1} 本地队列未清空`);
  }
  for (const [lane, q] of dQueues) {
    if (q.length) throw Error(`D${lane.workerIndex + 1} 交接队列未清空`);
  }
  if (links.some((x) => x !== null) || held !== 0) throw Error("仍有未确认释放的跨池传输");

  return {
    now,
    linkBusyMs,
    dBlockedMs,
    peakHeldBlocks,
    peakHandoffs,
    policy: config.policy,
    apiReplicas: config.apiReplicas,
    prefillDecisions: prefillOrdinal,
    handoffDecisions: handoffOrdinal,
    peakPrefillLocalQueue,
    peakDecodeLocalQueue,
  };
}

/** Full blocking explanation when work remains but no event can fire (never fake completion). */
function explainGatewayStall(
  p: PoolState,
  d: PoolState,
  pQueues: ReadonlyMap<Lane, Request[]>,
  dQueues: ReadonlyMap<Lane, GatewayHandoff[]>,
  links: readonly (GatewayTransfer | null)[],
): string {
  const parts: string[] = [];
  for (const [state, tag, queues] of [
    [p, "P", pQueues],
    [d, "D", dQueues],
  ] as const) {
    for (const lane of state.lanes) {
      const q = (queues as ReadonlyMap<Lane, unknown[]>).get(lane) ?? [];
      parts.push(
        `${tag}${lane.workerIndex + 1}#${lane.laneIndex} 队列 ${q.length} · 预留 ${lane.reserved} · 押留 ${lane.held} · KV ${lane.used}/${state.limits.blocks}`,
      );
    }
  }
  parts.push(`在途传输 ${links.filter((x) => x !== null).length}`);
  return parts.join("；");
}

function laneHoldState(
  state: PoolState,
  lane: Lane,
  neededBlocks: number,
  decode: boolean,
  heldReqIds: number[],
) {
  const l = state.limits;
  const maxSeqCap = Math.min(l.maxSeqs, decode ? l.budget : inf);
  const totalBlocks = l.blocks + (l.blockOffsets?.[lane.laneIndex] ?? 0);
  const seqFull = lane.reserved >= maxSeqCap;
  const kvShort = lane.used + neededBlocks > l.blocks;
  const slotsFull = lane.reserved + lane.held >= (l.stateSlots ?? inf);
  const reasonMask = Number(seqFull) + 2 * Number(kvShort) + 4 * Number(slotsFull);
  const primaryReason: "seq" | "kv" | "state_slots" = seqFull ? "seq" : slotsFull ? "state_slots" : "kv";
  return {
    workerIndex: lane.workerIndex,
    laneIndex: lane.laneIndex,
    reservedSeqs: lane.reserved,
    heldSeqs: lane.held,
    maxSeqs: maxSeqCap,
    usedBlocks: lane.used,
    totalBlocks,
    ...(l.stateSlots !== undefined ? { stateSlots: l.stateSlots } : {}),
    reasonMask,
    primaryReason,
    occupyingReqIds: lane.active.map((r) => r.id),
    heldReqIds,
  };
}

/** Lane-scoped admission-hold spans: each routed head is explained against its own target only. */
function emitGatewayHolds(
  observer: PdTraceObserver,
  p: PoolState,
  d: PoolState,
  pQueues: ReadonlyMap<Lane, Request[]>,
  dQueues: ReadonlyMap<Lane, GatewayHandoff[]>,
  links: readonly (GatewayTransfer | null)[],
  startMs: number,
  endMs: number,
) {
  for (const lane of d.lanes) {
    const q = dQueues.get(lane)!;
    if (!q.length || links[lane.workerIndex] !== null) continue;
    const head = q[0]!;
    const laneState = laneHoldState(d, lane, head.r.dBlocks, true, []);
    observer.onAdmissionHold!({
      pool: "D",
      headReqId: head.r.id,
      sourcePrefillWorkerIndex: head.src.workerIndex,
      sourcePrefillLaneIndex: head.src.laneIndex,
      waitingReqIds: q.map((h) => h.r.id),
      neededBlocks: head.r.dBlocks,
      startMs,
      endMs,
      lanes: [laneState],
      occupyingReqIds: [...laneState.occupyingReqIds].sort((a, b) => a - b),
    });
  }
  for (const lane of p.lanes) {
    const q = pQueues.get(lane)!;
    if (!q.length) continue;
    const heldReqIds: number[] = [];
    for (const dq of dQueues.values()) for (const h of dq) if (h.src === lane) heldReqIds.push(h.r.id);
    for (const x of links) if (x && x.src === lane) heldReqIds.push(x.r.id);
    const laneState = laneHoldState(p, lane, q[0]!.pBlocks, false, heldReqIds);
    observer.onAdmissionHold!({
      pool: "P",
      headReqId: q[0]!.id,
      waitingReqIds: q.map((r) => r.id),
      neededBlocks: q[0]!.pBlocks,
      startMs,
      endMs,
      lanes: [laneState],
      occupyingReqIds: [...laneState.occupyingReqIds].sort((a, b) => a - b),
    });
  }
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
    observer,
    shortRequestFirst,
    pdGateway,
  } = options;
  if (
    pdGateway !== undefined &&
    ((pdGateway.policy !== "round-robin-proxy" && pdGateway.policy !== "motor-kv-aware") ||
      !pos(pdGateway.apiReplicas))
  ) {
    throw Error("无效的 P/D 网关策略");
  }
  if (shortRequestFirst?.enabled) {
    const limit = shortRequestFirst.thresholdTokens ?? 256;
    const wait = shortRequestFirst.maxLongWaitMs ?? 0;
    if (
      !Number.isSafeInteger(limit) ||
      limit < 0 ||
      !Number.isFinite(wait) ||
      wait < 0 ||
      wait > 86_400_000
    ) {
      throw Error("无效的短请求优先策略");
    }
  }
  const srfCtx = shortRequestFirst?.enabled
    ? { policy: shortRequestFirst, enqueueClock: new WeakMap<Request, number>() }
    : undefined;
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
      const dPayloadBlocks = Math.min(dBlocks, blocksAtLength(d.limits, prefillTokens));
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
        throw Error(`请求超出冷启动交接范围 ${id}`);
      return {
        id,
        job,
        pBlocks,
        dBlocks,
        dPayloadBlocks,
        arrival: arrivalMs,
        processed: 0,
        emitted: 0,
        pStart: 0,
        pEnd: 0,
        networkStart: 0,
        networkEnd: 0,
        dStart: 0,
        first: 0,
        lastEmitMs: null,
      };
    })
    .sort((a, b) => a.arrival - b.arrival);
  const sourceLeases = new PdSourceLeaseTracker(
    p.lanes.map((lane) => ({
      workerIndex: lane.workerIndex,
      laneIndex: lane.laneIndex,
      capacityBlocks: p.limits.blocks + (p.limits.blockOffsets?.[lane.laneIndex] ?? 0),
    })),
  );
  const origin = future[0]!.arrival;
  const waiting: Request[] = [];
  const queue: { r: Request; src: Lane; waitSpans: PdHandoffWaitSpan[] }[] = [];
  const results: ReturnType<typeof result>[] = [];
  let cursor = 0,
    now = origin,
    networkEnd = inf,
    legacyProtocolSeq = 0,
    ack: (() => void) | undefined;
  let linkBusyMs = 0,
    dBlockedMs = 0,
    held = 0,
    peakHeldBlocks = 0,
    peakHandoffs = 0;
  const nextArrival = () =>
    cursor - results.length < cap && cursor < future.length ? future[cursor]!.arrival : inf;
  let gatewayStats: GatewayLoopResult | null = null;
  if (pdGateway) {
    const transferTime = (bytes: number): number => {
      const time = handoffMs ? handoffMs(bytes) : overheadMs + (1000 * bytes) / 2 ** 30 / payloadGiBps!;
      if (typeof time !== "number" || !Number.isFinite(time) || time <= 0) throw Error("无效的 KV 传输耗时");
      return time;
    };
    gatewayStats = runGatewayLoop({
      p,
      d,
      future,
      results,
      cap,
      origin,
      totalJobs: jobs.length,
      overheadMs,
      transferTime,
      sourceLeases,
      config: pdGateway,
      ...(observer ? { observer } : {}),
      ...(srfCtx ? { srfCtx } : {}),
    });
    now = gatewayStats.now;
    linkBusyMs = gatewayStats.linkBusyMs;
    dBlockedMs = gatewayStats.dBlockedMs;
    peakHeldBlocks = gatewayStats.peakHeldBlocks;
    peakHandoffs = gatewayStats.peakHandoffs;
  }
  while (!pdGateway && results.length < jobs.length) {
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
      const { r, src, waitSpans } = queue[0]!;
      const dst = reserve(d, r.dBlocks, true);
      if (dst) {
        queue.shift();
        const frozenWaitSpans = Object.freeze([...waitSpans]);
        const admissibleAtMs = computeAdmissibleAtMs(r.pEnd, now, frozenWaitSpans);
        const time = handoffMs
          ? handoffMs(r.job.payloadBytes)
          : overheadMs + (1000 * r.job.payloadBytes) / 2 ** 30 / payloadGiBps!;
        if (typeof time !== "number") throw Error("无效的 KV 传输耗时");
        networkEnd = now + time;
        if (!Number.isFinite(networkEnd) || networkEnd <= now) throw Error("无效的 KV 传输耗时");
        const token = sourceLeases.mintTransferToken(src.workerIndex, src.laneIndex, r.id);
        const targetReserveMs = now;
        const readIssuedMs = now;
        const payloadStartMs = Math.min(networkEnd, now + overheadMs);
        const payloadEndMs = networkEnd;
        const protocolSteps: PdTransferProtocolStep[] = [
          Object.freeze({ kind: "target-reserved", timeMs: now, sequence: legacyProtocolSeq++, token }),
          Object.freeze({ kind: "read-issued", timeMs: now, sequence: legacyProtocolSeq++, token }),
        ];
        linkBusyMs += time;
        r.networkStart = now;
        r.networkEnd = networkEnd;
        observer?.onReserve?.({
          pool: "D",
          reqId: r.id,
          workerIndex: dst.workerIndex,
          laneIndex: dst.laneIndex,
          timeMs: now,
          blocks: r.dBlocks,
          usedAfter: dst.used,
          reservedAfter: dst.reserved,
          heldAtReserve: dst.held,
        });
        ack = () => {
          protocolSteps.push(
            Object.freeze({ kind: "payload-complete", timeMs: now, sequence: legacyProtocolSeq++, token }),
            Object.freeze({ kind: "data-ready", timeMs: now, sequence: legacyProtocolSeq++, token }),
            Object.freeze({ kind: "done-sent", timeMs: now, sequence: legacyProtocolSeq++, token }),
            Object.freeze({ kind: "ack-received", timeMs: now, sequence: legacyProtocolSeq++, token }),
          );
          const releaseRes = sourceLeases.releaseWithAck(token);
          if (!releaseRes.accepted) {
            throw Error(
              `跨池 ACK 租约校验失败 (#${r.id}, transferId=${token.transferId}, reason=${releaseRes.reason})`,
            );
          }
          protocolSteps.push(
            Object.freeze({ kind: "source-released", timeMs: now, sequence: legacyProtocolSeq++, token }),
          );
          const releasedCount = releaseRes.releasedBlockIds.length;
          held -= releasedCount;
          src.used -= releasedCount;
          src.held--;
          dst.active.push(r);
          observer?.onTransferComplete?.(
            Object.freeze({
              transferId: token.transferId,
              reqId: r.id,
              token,
              sourceWorkerIndex: src.workerIndex,
              sourceLaneIndex: src.laneIndex,
              targetWorkerIndex: dst.workerIndex,
              targetLaneIndex: dst.laneIndex,
              sourceBlocks: r.pBlocks,
              targetBlocks: r.dBlocks,
              payloadTargetBlocks: r.dPayloadBlocks,
              growthReservedBlocks: Math.max(0, r.dBlocks - r.dPayloadBlocks),
              payloadBytes: r.job.payloadBytes,
              targetReserveMs,
              readIssuedMs,
              payloadStartMs,
              payloadEndMs,
              ackDoneMs: now,
              admissibleAtMs,
              handoffWaitSpans: frozenWaitSpans,
              protocolSteps: Object.freeze([...protocolSteps]),
            }),
          );
        };
      }
    }
    while (waiting.length) {
      const candidate = waiting[0]!;
      const src = reserve(p, candidate.pBlocks, false);
      if (!src) break;
      const admitted = waiting.shift()!;
      sourceLeases.allocate(src.workerIndex, src.laneIndex, admitted.id, admitted.pBlocks);
      srfCtx?.enqueueClock.set(admitted, now);
      src.active.push(admitted);
      observer?.onReserve?.({
        pool: "P",
        reqId: admitted.id,
        workerIndex: src.workerIndex,
        laneIndex: src.laneIndex,
        timeMs: now,
        blocks: admitted.pBlocks,
        usedAfter: src.used,
        reservedAfter: src.reserved,
        heldAtReserve: src.held,
      });
    }
    for (let wi = 0; wi < p.workers.length; wi++) {
      start(
        p.workers[wi]!,
        wi,
        p,
        false,
        now,
        (r, src) => {
          sourceLeases.markHeld(src.workerIndex, src.laneIndex, r.id);
          queue.push({ r, src, waitSpans: [] });
          held += r.pBlocks;
          peakHeldBlocks = Math.max(peakHeldBlocks, held);
          peakHandoffs = Math.max(peakHandoffs, queue.length + Number(networkEnd !== inf));
        },
        srfCtx,
        observer,
      );
    }
    for (let wi = 0; wi < d.workers.length; wi++) {
      start(d.workers[wi]!, wi, d, true, now, (r) => results.push(result(r, now)), undefined, observer);
    }
    const next = workers.reduce((time, w) => Math.min(time, w.end), Math.min(networkEnd, nextArrival()));
    if (!Number.isFinite(next) || next <= now) throw Error("分池调度停滞");
    if (queue.length && networkEnd === inf) dBlockedMs += next - now;
    if (queue.length) {
      const linkBusy = networkEnd !== inf;
      const dMaxSeqCap = Math.min(d.limits.maxSeqs, d.limits.budget);
      const dStateCap = d.limits.stateSlots ?? inf;
      const simLanes = d.lanes.map((lane) => ({
        reserved: lane.reserved,
        used: lane.used,
        held: lane.held,
      }));
      for (let qi = 0; qi < queue.length; qi++) {
        const item = queue[qi]!;
        let choice: (typeof simLanes)[number] | undefined;
        for (const lane of simLanes) {
          if (
            lane.held + lane.reserved >= dStateCap ||
            lane.reserved >= dMaxSeqCap ||
            lane.used + item.r.dBlocks > d.limits.blocks
          )
            continue;
          if (
            !choice ||
            lane.reserved < choice.reserved ||
            (lane.reserved === choice.reserved && lane.used < choice.used)
          )
            choice = lane;
        }
        const reasons: PdGatewayBlockReason[] = [];
        if (qi > 0) reasons.push("local-queue");
        if (linkBusy) reasons.push("link-busy");
        if (choice) {
          choice.reserved++;
          choice.used += item.r.dBlocks;
          appendHandoffWaitSpan(
            item.waitSpans,
            now,
            next,
            linkBusy ? "link-busy" : "d-admission",
            reasons.length > 0 ? reasons : ["link-busy"],
          );
        } else {
          if (simLanes.every((lane) => lane.reserved >= d.limits.maxSeqs)) reasons.push("sequence");
          else if (simLanes.every((lane) => lane.reserved >= dMaxSeqCap)) reasons.push("budget");
          if (simLanes.every((lane) => lane.held + lane.reserved >= dStateCap)) reasons.push("state");
          if (simLanes.every((lane) => lane.used + item.r.dBlocks > d.limits.blocks)) reasons.push("kv");
          appendHandoffWaitSpan(
            item.waitSpans,
            now,
            next,
            "d-admission",
            reasons.length > 0 ? reasons : ["sequence"],
          );
        }
      }
    }
    if (observer?.onAdmissionHold) {
      const emitHold = (
        state: PoolState,
        isDecode: boolean,
        headReqId: number,
        neededBlocks: number,
        waitingReqIds: readonly number[],
        sourceLane?: Lane,
      ) => {
        const l = state.limits;
        const maxSeqCap = Math.min(l.maxSeqs, isDecode ? l.budget : inf);
        const occSet = new Set<number>();
        const laneStates: PdAdmissionHoldLaneState[] = state.workers.flatMap((w) =>
          w.lanes.map((lane) => {
            const totalBlocks = l.blocks + (l.blockOffsets?.[lane.laneIndex] ?? 0);
            const seqFull = lane.reserved >= maxSeqCap;
            const kvShort = lane.used + neededBlocks > totalBlocks;
            const slotsFull = lane.reserved + lane.held >= (l.stateSlots ?? inf);
            const reasonMask = Number(seqFull) + 2 * Number(kvShort) + 4 * Number(slotsFull);
            const primaryReason: "seq" | "kv" | "state_slots" = seqFull
              ? "seq"
              : slotsFull
                ? "state_slots"
                : "kv";
            const occupyingReqIds = lane.active.map((r) => r.id);
            for (const id of occupyingReqIds) occSet.add(id);
            const heldReqIds = isDecode ? [] : queue.filter((q) => q.src === lane).map((q) => q.r.id);
            return {
              workerIndex: lane.workerIndex,
              laneIndex: lane.laneIndex,
              reservedSeqs: lane.reserved,
              heldSeqs: lane.held,
              maxSeqs: maxSeqCap,
              usedBlocks: lane.used,
              totalBlocks,
              ...(l.stateSlots !== undefined ? { stateSlots: l.stateSlots } : {}),
              reasonMask,
              primaryReason,
              occupyingReqIds,
              heldReqIds,
            };
          }),
        );
        observer.onAdmissionHold!({
          pool: isDecode ? "D" : "P",
          headReqId,
          ...(sourceLane
            ? {
                sourcePrefillWorkerIndex: sourceLane.workerIndex,
                sourcePrefillLaneIndex: sourceLane.laneIndex,
              }
            : {}),
          waitingReqIds,
          neededBlocks,
          startMs: now,
          endMs: next,
          lanes: laneStates,
          occupyingReqIds: [...occSet].sort((a, b) => a - b),
        });
      };
      if (queue.length && networkEnd === inf) {
        const headEntry = queue[0]!;
        emitHold(
          d,
          true,
          headEntry.r.id,
          headEntry.r.dBlocks,
          queue.map((q) => q.r.id),
          headEntry.src,
        );
      }
      if (waiting.length) {
        const headReq = waiting[0]!;
        emitHold(
          p,
          false,
          headReq.id,
          headReq.pBlocks,
          waiting.map((r) => r.id),
        );
      }
    }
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
    playbackEndMs: now,
    firstArrivalMs: origin,
    rejectedAckCount: sourceLeases.rejectedAckCount,
    prefill,
    decode,
    linkBusyMs,
    dBlockedMs,
    linkBusyFraction: linkBusyMs / elapsedMs,
    peakHeldBlocks,
    peakHandoffs,
    ...(gatewayStats
      ? {
          gateway: {
            policy: gatewayStats.policy,
            apiReplicas: gatewayStats.apiReplicas,
            prefillDecisions: gatewayStats.prefillDecisions,
            handoffDecisions: gatewayStats.handoffDecisions,
            peakPrefillLocalQueue: gatewayStats.peakPrefillLocalQueue,
            peakDecodeLocalQueue: gatewayStats.peakDecodeLocalQueue,
          },
        }
      : {}),
    requests: results.sort((a, b) => a.id - b.id),
    outputPerSecond,
    outputPerCard: outputPerSecond / (prefill.cards + decode.cards),
    qps: (1000 * jobs.length) / elapsedMs,
    ttftMs: describe(results.map((r) => r.ttftMs))!,
    tpotMs: describe(results.flatMap((r) => (r.tpotMs === null ? [] : [r.tpotMs]))),
  };
}
