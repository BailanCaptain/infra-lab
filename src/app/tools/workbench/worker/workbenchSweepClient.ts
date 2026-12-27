import type { Job } from "../../../../sim/pareto/a3/events";
import type { CompiledStepClock } from "../../../../sim/pareto/a3/stepLayerClock";
import type {
  LaneKey,
  PlaybackIndexBundle,
  RequestId,
  RunId,
  WorkbenchRunSummary,
} from "../../../../sim/pareto/a3/workbenchContracts";
import type { WorkbenchDeploymentInput } from "../../../../sim/pareto/a3/workbenchTrace";
import { fnv1a64Hex } from "../../../../sim/pareto/a3/workbenchV2Deployment";
import {
  unpackWorkbenchWireRunSummary,
  type WorkbenchWireRunSummary,
} from "../../../../sim/pareto/a3/workbenchV2Ledger";
import {
  type Axis,
  DEFAULT_V25_SLO,
  formatAxisKey,
  type LoadPoint,
  type Side,
  type Slo,
  SWEEP_ERROR_CODES,
  type SweepInput,
  type SweepJobKind,
  type SweepPointSummary,
  type SweepReply,
  TOTAL_SWEEP_POOL_CACHE_BYTES,
} from "../../../../sim/pareto/a3/workbenchV25Contracts";
import {
  type CompiledClockSliceEntry,
  computePerWorkerCacheQuota,
  createSweepWorkerEngine,
  type SweepWorkerEngineOptions,
  type SweepWorkerInboundMessage,
  type SweepWorkerOutboundMessage,
  type WorkerCacheQuota,
} from "../../../../sim/pareto/a3/workbenchWorkerRuntime";
import { orderSweepAxes } from "../../../../sim/pareto/a3/workloadSweepEngine";

export interface SweepWorkerLike {
  onmessage: ((event: MessageEvent<SweepWorkerOutboundMessage>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: SweepWorkerInboundMessage, options?: StructuredSerializeOptions): void;
  terminate(): void;
}

export interface SweepWorkerPoolSizeOptions {
  readonly hardwareConcurrency?: number | undefined;
  readonly deviceMemoryGiB?: number | undefined;
}

/**
 * Determine sweep worker pool size per §4.4:
 * `min(3, max(1, hardwareConcurrency - 2))`, defaulting to 1 when hardware info
 * is missing or device memory is constrained (`<= 4 GiB`).
 */
export function resolveSweepWorkerPoolSize(options?: SweepWorkerPoolSizeOptions): number {
  const hw =
    options && "hardwareConcurrency" in options
      ? options.hardwareConcurrency
      : typeof navigator !== "undefined"
        ? navigator.hardwareConcurrency
        : undefined;
  const mem =
    options && "deviceMemoryGiB" in options
      ? options.deviceMemoryGiB
      : typeof navigator !== "undefined"
        ? (navigator as Navigator & { readonly deviceMemory?: number }).deviceMemory
        : undefined;

  if (hw === undefined || !Number.isFinite(hw) || hw <= 0) return 1;
  if (mem !== undefined && Number.isFinite(mem) && mem > 0 && mem <= 4) return 1;
  return Math.min(3, Math.max(1, Math.floor(hw) - 2));
}

export function defaultSweepWorkerFactory(): SweepWorkerLike {
  return new Worker(new URL("./workbenchUnified.worker.ts", import.meta.url), {
    type: "module",
    name: "infra-workbench-sweep-worker",
  });
}

/**
 * Deterministic in-process Sweep Worker factory backed by `createSweepWorkerEngine()`,
 * using macrotask yielding (`setTimeout(0)`) so cancellation & progressive streaming
 * behave identically to real Web Workers in Node/Vitest.
 */
export function createInMemorySweepWorkerFactory(
  engineOptions?: SweepWorkerEngineOptions,
): () => SweepWorkerLike {
  return () => {
    const yieldFn =
      engineOptions?.yieldToEventLoop ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    const engine = createSweepWorkerEngine({
      ...engineOptions,
      yieldToEventLoop: yieldFn,
    });
    let terminated = false;
    let chain = Promise.resolve();

    const emit = (msg: SweepWorkerOutboundMessage) => {
      if (terminated) return;
      shim.onmessage?.({ data: msg } as MessageEvent<SweepWorkerOutboundMessage>);
    };

    const shim: SweepWorkerLike = {
      onmessage: null,
      onerror: null,
      onmessageerror: null,
      postMessage(msg: SweepWorkerInboundMessage) {
        if (terminated) return;
        if (
          msg.type === "configure" ||
          msg.type === "cancel" ||
          msg.type === "release" ||
          msg.type === "fetch-bundle" ||
          msg.type === "compile-clock"
        ) {
          void engine.handleMessage(msg, emit);
          return;
        }
        chain = chain.then(async () => {
          if (terminated) return;
          await engine.handleMessage(msg, emit);
        });
      },
      terminate() {
        terminated = true;
        engine.clearAll();
        shim.onmessage = null;
        shim.onerror = null;
        shim.onmessageerror = null;
      },
    };
    return shim;
  };
}

export interface SweepClientOptions {
  readonly workerFactory?: () => SweepWorkerLike;
  readonly poolSize?: number;
  readonly hardwareConcurrency?: number;
  readonly deviceMemoryGiB?: number;
  /** Watchdog timeout (ms) before terminating an unresponsive cancelled worker (§4.4: 50 ms). */
  readonly cancelWatchdogMs?: number;
  /** Total cache budget shared across all workers in this pool (defaults to 128 MiB per §4.4 / P2-08). */
  readonly totalCacheBudgetBytes?: number;
}

export interface SweepStartOptions {
  readonly priorityAxis?: Axis | null;
  readonly onReply?: (reply: SweepReply) => void;
  /** Set `false` to bypass cached sweep point reuse for identical config+workload. Defaults to `true`. */
  readonly reuseCachedPoints?: boolean;
}

export interface IsolatedSingleRequestOptions {
  readonly jobId?: string;
  readonly revision?: number;
  readonly experimentId: string;
  readonly side: Side;
  readonly deployment: Omit<WorkbenchDeploymentInput, "jobs">;
  readonly jobs: readonly (Job & { sourceKey: string })[];
  readonly sourceRunId: RunId;
  readonly sourceReqId: RequestId;
  readonly sourceKey?: string;
  readonly seed?: number;
  readonly slo?: Slo;
  readonly acceptTightBudgetRisk?: boolean;
  readonly onReply?: (reply: SweepReply) => void;
}

export interface IsolatedSingleRequestResult {
  readonly reply: SweepReply;
  readonly point: LoadPoint;
  readonly summary: SweepPointSummary;
  readonly hydrated: HydratedSweepBundle;
}

export interface HydratedSweepBundle {
  readonly pointId: string;
  readonly runId: RunId;
  readonly ledgerKey: string;
  readonly summary: WorkbenchRunSummary;
  readonly wireSummary: WorkbenchWireRunSummary;
  readonly bundle: PlaybackIndexBundle;
}

export interface SweepPoolStats {
  readonly poolSize: number;
  readonly activeWorkers: number;
  readonly activeJobCount: number;
  readonly cachedPointCount: number;
  readonly reusablePointCacheCount: number;
  readonly perWorkerCacheQuota: WorkerCacheQuota;
  readonly disposed: boolean;
}

export interface WorkbenchSweepClient {
  /** Start a progressive sweep for `(jobId, revision, side)` with fair cross-side scheduling. */
  startSweep(input: SweepInput, options?: SweepStartOptions): Promise<SweepReply>;
  /**
   * Run an isolated single-request counterfactual in its own namespace (P1-05):
   * never cancels, supersedes, or poisons normal A/B sweep revisions.
   */
  runIsolatedSingleRequest(options: IsolatedSingleRequestOptions): Promise<IsolatedSingleRequestResult>;
  /** Cancel an active sweep or isolated job immediately (double-guarded by `(jobId, revision)`). */
  cancelSweep(jobId: string, revision: number): void;
  /** Hydrate a simulated point on the worker that owns it (concurrent calls deduplicate cleanly). */
  hydratePoint(jobId: string, revision: number, pointId: string): Promise<HydratedSweepBundle>;
  /** Compile an on-demand step layer clock from a hydrated point's resident worker ledger. */
  compilePointStepClock(
    ledgerKey: string,
    lane: LaneKey,
    stepIndex: number,
    options?: { readonly prefetchAdjacent?: boolean; readonly prefetchForward?: number },
  ): Promise<{
    readonly primary: CompiledStepClock | null;
    readonly clocks: readonly CompiledClockSliceEntry[];
  }>;
  /** Decrement hydrate refcount; unpins heavy ledger on worker once refcount reaches 0 while retaining recipe. */
  releasePoint(pointId: string): void;
  releasePoint(jobId: string, revision: number, pointId: string): void;
  /** Current client-side hydrate reference count for a pointId. */
  getHydrateRefCount(pointId: string): number;
  /** Subscribe to all non-stale `SweepReply` events emitted by the pool. */
  subscribe(listener: (reply: SweepReply) => void): () => void;
  getPoolStats(): SweepPoolStats;
  isDisposed(): boolean;
  dispose(): void;
}

interface WorkerSlot {
  readonly index: number;
  worker: SweepWorkerLike | null;
  activeSubJobs: Set<string>;
}

type AxisTaskStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

interface AxisTask {
  readonly parentKey: string;
  readonly job: ActiveJobTracker;
  readonly axis: Axis | null;
  readonly reuseKey: string | null;
  readonly priorityBand: 0 | 1 | 2;
  readonly isEmptyProbe: boolean;
  status: AxisTaskStatus;
  subJobId: string | null;
  subKey: string | null;
  workerIndex: number | null;
}

interface ActiveJobTracker {
  readonly jobId: string;
  readonly revision: number;
  readonly side: Side;
  readonly jobKind: SweepJobKind;
  readonly input: SweepInput;
  readonly tasks: AxisTask[];
  coreRemaining: number;
  readonly subJobToWorker: Map<string, number>;
  readonly subJobToTask: Map<string, AxisTask>;
  readonly pendingSubJobs: Set<string>;
  readonly onReply?: (reply: SweepReply) => void;
  readonly resolve: (finalReply: SweepReply) => void;
  nextSubSeq: number;
  finishedPoints: number;
  failedPoints: number;
  pendingCachedEmits: number;
  cancelled: boolean;
  settled: boolean;
  watchdogTimer: ReturnType<typeof setTimeout> | null;
}

interface PendingHydrateTracker {
  readonly jobId: string;
  readonly revision: number;
  readonly pointId: string;
  readonly workerIndex: number;
  readonly jobKind: SweepJobKind;
  readonly promise: Promise<HydratedSweepBundle>;
  readonly resolve: (bundle: HydratedSweepBundle) => void;
  readonly reject: (err: Error) => void;
  waiterCount: number;
}

interface CachedPointEntry {
  readonly point: LoadPoint;
  readonly summary: SweepPointSummary;
  readonly workerIndex: number | null;
}

const MAX_REUSABLE_POINT_CACHE = 128;

interface PendingRpcTracker {
  readonly workerIndex: number;
  readonly resolve: (msg: SweepWorkerOutboundMessage) => void;
  readonly reject: (err: Error) => void;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

function resolveJobKind(input: SweepInput): SweepJobKind {
  if (input.jobKind === "isolated") return "isolated";
  if (
    input.jobKind === undefined &&
    input.axes.length > 0 &&
    input.axes.every((axis) => axis.kind === "isolatedSingleReq")
  ) {
    return "isolated";
  }
  return "sweep";
}

function computeClientReuseKey(input: SweepInput, axis: Axis): string {
  const jobParts = new Array<string>(input.jobs.length);
  for (let i = 0; i < input.jobs.length; i++) {
    const j = input.jobs[i]!;
    jobParts[i] = `${j.arrivalMs},${j.input},${j.output},${j.cachedTokens ?? 0},${j.sourceKey}`;
  }
  const jobsSig = fnv1a64Hex(jobParts.join(";"));
  const depSig = fnv1a64Hex(stableStringify(input.deployment));
  const sloSig = fnv1a64Hex(
    JSON.stringify([
      input.slo.ttftMs,
      input.slo.tpotMs,
      input.slo.e2elMs,
      input.slo.maxItlMs,
      input.slo.singleToken,
      input.slo.requireUntruncated,
    ]),
  );
  const seedPart = axis.kind === "open" ? input.seed : 0;
  return `reuse:${fnv1a64Hex(
    `${input.experimentId}|${input.side}|${input.tier}|${formatAxisKey(axis)}|${seedPart}|${Boolean(input.acceptTightBudgetRisk)}|${depSig}|${jobsSig}|${sloSig}`,
  )}`;
}

function isSweepReplyMessage(msg: SweepWorkerOutboundMessage): msg is SweepReply {
  return (
    msg.type === "point" ||
    msg.type === "ready" ||
    msg.type === "done" ||
    msg.type === "cancelled" ||
    msg.type === "error"
  );
}

export function createWorkbenchSweepClient(options?: SweepClientOptions): WorkbenchSweepClient {
  const workerFactory = options?.workerFactory ?? defaultSweepWorkerFactory;
  const resolvedPoolSize = Math.min(
    3,
    Math.max(
      1,
      options?.poolSize ??
        resolveSweepWorkerPoolSize({
          ...(options?.hardwareConcurrency !== undefined
            ? { hardwareConcurrency: options.hardwareConcurrency }
            : {}),
          ...(options?.deviceMemoryGiB !== undefined ? { deviceMemoryGiB: options.deviceMemoryGiB } : {}),
        }),
    ),
  );
  const cancelWatchdogMs = Math.max(10, options?.cancelWatchdogMs ?? 50);
  const perWorkerCacheQuota = computePerWorkerCacheQuota(
    resolvedPoolSize,
    options?.totalCacheBudgetBytes ?? TOTAL_SWEEP_POOL_CACHE_BYTES,
  );

  const slots: WorkerSlot[] = Array.from({ length: resolvedPoolSize }, (_, index) => ({
    index,
    worker: null,
    activeSubJobs: new Set(),
  }));

  const listeners = new Set<(reply: SweepReply) => void>();
  const latestRevisionBySide = new Map<Side, number>();
  const activeJobIdBySide = new Map<Side, string>();
  const activeJobs = new Map<string, ActiveJobTracker>();
  const subJobToParentKey = new Map<string, string>();
  const pointOwnerWorker = new Map<string, number>();
  const pointJobKind = new Map<string, SweepJobKind>();
  const ledgerOwnerWorker = new Map<string, number>();
  const pendingHydrates = new Map<string, PendingHydrateTracker>();
  const hydrateRefCounts = new Map<string, number>();
  const pendingRpcs = new Map<number, PendingRpcTracker>();
  const pointResultCache = new Map<string, CachedPointEntry>();

  let nextRpcId = 1;
  let nextIsolatedSeq = 1;
  let roundRobinCursor = 0;
  let disposed = false;

  const jobMapKey = (jobId: string, revision: number): string => `${jobId}@${revision}`;

  function isStaleReply(
    jobId: string,
    revision: number,
    side: Side,
    jobKind: SweepJobKind = "sweep",
  ): boolean {
    if (disposed) return true;
    // Isolated single-request jobs live in an independent namespace and never collide with A/B sweep revisions.
    if (jobKind === "isolated") return false;
    const latestRev = latestRevisionBySide.get(side);
    if (latestRev !== undefined && revision < latestRev) return true;
    const activeJob = activeJobIdBySide.get(side);
    if (activeJob !== undefined && revision === latestRev && jobId !== activeJob) return true;
    return false;
  }

  function storeCachedPoint(reuseKey: string, entry: CachedPointEntry): void {
    if (pointResultCache.has(reuseKey)) {
      pointResultCache.delete(reuseKey);
    }
    pointResultCache.set(reuseKey, entry);
    while (pointResultCache.size > MAX_REUSABLE_POINT_CACHE) {
      const oldest = pointResultCache.keys().next().value;
      if (oldest === undefined) break;
      pointResultCache.delete(oldest);
    }
  }

  function isWorkerSlotCancelling(workerIndex: number): boolean {
    const slot = slots[workerIndex];
    if (!slot || !slot.worker) return true;
    for (const subKey of slot.activeSubJobs) {
      const parentKey = subJobToParentKey.get(subKey);
      const job = parentKey ? activeJobs.get(parentKey) : undefined;
      if (job?.cancelled) return true;
    }
    return false;
  }

  function lookupReusablePoint(reuseKey: string): CachedPointEntry | null {
    const entry = pointResultCache.get(reuseKey);
    if (!entry) return null;
    if (entry.point.evidence.kind === "sim") {
      const owner = pointOwnerWorker.get(entry.point.id);
      if (owner === undefined) {
        pointResultCache.delete(reuseKey);
        return null;
      }
      // Never reuse a cached point owned by a worker slot with a pending cancelled sub-job
      // (the cancel watchdog may terminate & replace that worker, invalidating its ledger).
      if (isWorkerSlotCancelling(owner)) {
        return null;
      }
    }
    // Refresh LRU position
    pointResultCache.delete(reuseKey);
    pointResultCache.set(reuseKey, entry);
    return entry;
  }

  function broadcastReply(reply: SweepReply, job?: ActiveJobTracker): void {
    if (disposed) return;
    job?.onReply?.(reply);
    for (const fn of listeners) fn(reply);
  }

  function clearJobWatchdog(job: ActiveJobTracker): void {
    if (job.watchdogTimer !== null) {
      clearTimeout(job.watchdogTimer);
      job.watchdogTimer = null;
    }
  }

  function hasQueuedTasks(job: ActiveJobTracker): boolean {
    for (const task of job.tasks) {
      if (task.status === "queued") return true;
    }
    return false;
  }

  function cancelQueuedTasks(job: ActiveJobTracker): void {
    for (const task of job.tasks) {
      if (task.status === "queued") {
        task.status = "cancelled";
        if (task.priorityBand < 2 && job.coreRemaining > 0) {
          job.coreRemaining--;
        }
      }
    }
  }

  function settleJob(job: ActiveJobTracker, kind: "done" | "cancelled"): void {
    if (job.settled) return;
    job.settled = true;
    clearJobWatchdog(job);
    const parentKey = jobMapKey(job.jobId, job.revision);
    activeJobs.delete(parentKey);
    for (const [subKey, wIdx] of job.subJobToWorker) {
      subJobToParentKey.delete(subKey);
      slots[wIdx]?.activeSubJobs.delete(subKey);
    }
    const finalReply: SweepReply = {
      type: kind,
      jobId: job.jobId,
      revision: job.revision,
      side: job.side,
      finished: job.finishedPoints,
    };
    if (!isStaleReply(job.jobId, job.revision, job.side, job.jobKind)) {
      broadcastReply(finalReply, job);
    }
    job.resolve(finalReply);
  }

  function maybeSettleJob(job: ActiveJobTracker): void {
    if (job.settled) return;
    if (job.cancelled) {
      cancelQueuedTasks(job);
      job.pendingCachedEmits = 0;
      if (job.pendingSubJobs.size === 0) {
        settleJob(job, "cancelled");
      }
      return;
    }
    if (job.pendingSubJobs.size === 0 && job.pendingCachedEmits === 0 && !hasQueuedTasks(job)) {
      settleJob(job, "done");
    }
  }

  function respawnWorkerSlot(slot: WorkerSlot, reason: string): void {
    const prev = slot.worker;
    slot.worker = null;
    if (prev) {
      prev.onmessage = null;
      prev.onerror = null;
      prev.onmessageerror = null;
      prev.terminate();
    }
    const orphanSubJobs = [...slot.activeSubJobs];
    slot.activeSubJobs.clear();
    for (const subKey of orphanSubJobs) {
      const parentKey = subJobToParentKey.get(subKey);
      subJobToParentKey.delete(subKey);
      const job = parentKey ? activeJobs.get(parentKey) : undefined;
      if (job) {
        job.pendingSubJobs.delete(subKey);
        const task = job.subJobToTask.get(subKey);
        if (task && task.status === "running") {
          task.status = job.cancelled ? "cancelled" : "failed";
          if (!job.cancelled) {
            job.failedPoints++;
            if (!isStaleReply(job.jobId, job.revision, job.side, job.jobKind)) {
              broadcastReply(
                {
                  type: "error",
                  jobId: job.jobId,
                  revision: job.revision,
                  side: job.side,
                  pointId: null,
                  code: SWEEP_ERROR_CODES.INTERNAL_ERROR,
                  message: reason,
                },
                job,
              );
            }
          }
          if (task.priorityBand < 2 && job.coreRemaining > 0) {
            job.coreRemaining--;
          }
        }
        maybeSettleJob(job);
      }
    }
    for (const [pid, wIdx] of pointOwnerWorker) {
      if (wIdx === slot.index) {
        pointOwnerWorker.delete(pid);
        pointJobKind.delete(pid);
        hydrateRefCounts.delete(pid);
      }
    }
    for (const [reuseKey, entry] of pointResultCache) {
      if (entry.workerIndex === slot.index) {
        pointResultCache.delete(reuseKey);
      }
    }
    for (const [lkey, wIdx] of ledgerOwnerWorker) {
      if (wIdx === slot.index) ledgerOwnerWorker.delete(lkey);
    }
    for (const [rpcId, rpc] of pendingRpcs) {
      if (rpc.workerIndex === slot.index) {
        pendingRpcs.delete(rpcId);
        rpc.reject(new Error(reason));
      }
    }
    for (const [pointId, hyd] of pendingHydrates) {
      if (hyd.workerIndex === slot.index) {
        pendingHydrates.delete(pointId);
        hyd.reject(new Error(reason));
      }
    }
    pump();
  }

  function sendWorkerRpc(
    slot: WorkerSlot,
    buildMsg: (requestId: number) => SweepWorkerInboundMessage,
  ): Promise<SweepWorkerOutboundMessage> {
    return new Promise((resolve, reject) => {
      if (disposed) {
        reject(new Error("WorkbenchSweepClient 已销毁"));
        return;
      }
      const w = ensureSlotWorker(slot);
      const requestId = nextRpcId++;
      pendingRpcs.set(requestId, { workerIndex: slot.index, resolve, reject });
      w.postMessage(buildMsg(requestId));
    });
  }

  function takeNextEligibleTask(): AxisTask | null {
    const jobs = [...activeJobs.values()].filter((j) => !j.cancelled && !j.settled);
    if (jobs.length === 0) return null;

    // Priority bands: 0 = user-locked priorityAxis / isolated, 1 = core wave, 2 = tail wave.
    // Within each band, round-robin fairly across active jobs so A and B never starve each other.
    for (const band of [0, 1, 2] as const) {
      for (let offset = 0; offset < jobs.length; offset++) {
        const idx = (roundRobinCursor + offset) % jobs.length;
        const job = jobs[idx]!;
        if (band === 2 && job.coreRemaining > 0) continue;
        const task = job.tasks.find((t) => t.status === "queued" && t.priorityBand === band);
        if (task) {
          roundRobinCursor = (idx + 1) % jobs.length;
          return task;
        }
      }
    }
    return null;
  }

  function dispatchTaskToSlot(task: AxisTask, slot: WorkerSlot): void {
    const { job } = task;
    if (job.cancelled || job.settled || disposed || task.status !== "queued") return;
    const subJobId = task.isEmptyProbe
      ? `${job.jobId}::empty`
      : `${job.jobId}::${task.priorityBand < 2 ? "core" : "tail"}:${job.nextSubSeq++}`;
    const subKey = jobMapKey(subJobId, job.revision);
    task.status = "running";
    task.subJobId = subJobId;
    task.subKey = subKey;
    task.workerIndex = slot.index;
    job.subJobToWorker.set(subKey, slot.index);
    job.subJobToTask.set(subKey, task);
    job.pendingSubJobs.add(subKey);
    subJobToParentKey.set(subKey, task.parentKey);
    slot.activeSubJobs.add(subKey);
    const w = ensureSlotWorker(slot);
    w.postMessage({
      type: "start",
      input: {
        ...job.input,
        jobId: subJobId,
        axes: task.axis ? [task.axis] : [],
      },
    });
  }

  function pump(): void {
    if (disposed) return;
    for (const slot of slots) {
      if (slot.activeSubJobs.size !== 0) continue;
      const nextTask = takeNextEligibleTask();
      if (!nextTask) break;
      dispatchTaskToSlot(nextTask, slot);
    }
  }

  function handleWorkerMessage(slot: WorkerSlot, msg: SweepWorkerOutboundMessage): void {
    if (disposed) return;

    if (msg.type === "bundle" || msg.type === "compiled-clock") {
      const rpc = pendingRpcs.get(msg.requestId);
      if (!rpc) return;
      pendingRpcs.delete(msg.requestId);
      rpc.resolve(msg);
      return;
    }

    if (!isSweepReplyMessage(msg)) return;

    // Handle hydrate replies (`ready` or `error` matching a pending hydrate keyed by pointId)
    if (msg.type === "ready") {
      ledgerOwnerWorker.set(msg.ledgerKey, slot.index);
      const pending = pendingHydrates.get(msg.pointId);
      const hydJobKind = pending?.jobKind ?? pointJobKind.get(msg.pointId) ?? "sweep";
      if (pending) {
        if (!isStaleReply(msg.jobId, msg.revision, msg.side, hydJobKind)) {
          broadcastReply(msg);
        }
        void sendWorkerRpc(slot, (requestId) => ({
          type: "fetch-bundle",
          requestId,
          ledgerKey: msg.ledgerKey,
        }))
          .then((bundleReply) => {
            if (pendingHydrates.get(msg.pointId) === pending) {
              pendingHydrates.delete(msg.pointId);
            }
            if (bundleReply.type !== "bundle" || !bundleReply.ok) {
              const errMsg =
                bundleReply.type === "bundle" && !bundleReply.ok ? bundleReply.message : "获取账本数据失败";
              pending.reject(new Error(errMsg));
              return;
            }
            hydrateRefCounts.set(msg.pointId, (hydrateRefCounts.get(msg.pointId) ?? 0) + pending.waiterCount);
            const summary = unpackWorkbenchWireRunSummary(bundleReply.wireSummary, bundleReply.bundle);
            pending.resolve(
              Object.freeze({
                pointId: msg.pointId,
                runId: msg.runId,
                ledgerKey: msg.ledgerKey,
                summary,
                wireSummary: bundleReply.wireSummary,
                bundle: bundleReply.bundle,
              }),
            );
          })
          .catch((err) => {
            if (pendingHydrates.get(msg.pointId) === pending) {
              pendingHydrates.delete(msg.pointId);
            }
            pending.reject(err instanceof Error ? err : new Error(String(err)));
          });
        return;
      }
      if (!isStaleReply(msg.jobId, msg.revision, msg.side, hydJobKind)) {
        broadcastReply(msg);
      }
      return;
    }

    if (msg.type === "error" && msg.pointId !== null) {
      const pending = pendingHydrates.get(msg.pointId);
      if (pending && pending.jobId === msg.jobId && pending.revision === msg.revision) {
        pendingHydrates.delete(msg.pointId);
        if (!isStaleReply(msg.jobId, msg.revision, msg.side, pending.jobKind)) {
          broadcastReply(msg);
        }
        const err = new Error(msg.message);
        (err as Error & { code?: string }).code = msg.code;
        pending.reject(err);
        return;
      }
    }

    // Sub-job reply routing
    const subKey = jobMapKey(msg.jobId, msg.revision);
    const parentKey = subJobToParentKey.get(subKey);
    const job = parentKey ? activeJobs.get(parentKey) : undefined;
    if (!job) return;

    const task = job.subJobToTask.get(subKey);
    const stale = job.cancelled || isStaleReply(job.jobId, job.revision, job.side, job.jobKind);

    if (msg.type === "point") {
      if (!stale && task && task.status === "running") {
        task.status = "succeeded";
        pointOwnerWorker.set(msg.point.id, slot.index);
        pointJobKind.set(msg.point.id, job.jobKind);
        if (msg.point.evidence.kind === "sim") {
          ledgerOwnerWorker.set(msg.point.evidence.ledgerKey, slot.index);
        }
        if (job.jobKind === "sweep" && task.reuseKey) {
          storeCachedPoint(task.reuseKey, {
            point: msg.point,
            summary: msg.summary,
            workerIndex: msg.point.evidence.kind === "sim" ? slot.index : null,
          });
        }
        job.finishedPoints++;
        broadcastReply(
          {
            type: "point",
            jobId: job.jobId,
            revision: job.revision,
            side: job.side,
            point: msg.point,
            summary: msg.summary,
          },
          job,
        );
      }
      return;
    }

    if (msg.type === "error") {
      if (task && task.status === "running") {
        task.status = "failed";
        job.failedPoints++;
      }
      if (!stale) {
        broadcastReply(
          {
            type: "error",
            jobId: job.jobId,
            revision: job.revision,
            side: job.side,
            pointId: msg.pointId,
            code: msg.code,
            message: msg.message,
          },
          job,
        );
      }
      return;
    }

    if (msg.type === "done" || msg.type === "cancelled") {
      slot.activeSubJobs.delete(subKey);
      job.pendingSubJobs.delete(subKey);
      if (task) {
        if (task.status === "running") {
          if (msg.type === "cancelled" || job.cancelled) {
            task.status = "cancelled";
          } else {
            // Worker finished without emitting `point` or `error`
            task.status = "failed";
            job.failedPoints++;
          }
        }
        if (task.priorityBand < 2 && job.coreRemaining > 0) {
          job.coreRemaining--;
        }
      }
      if (msg.type === "cancelled") {
        job.cancelled = true;
      }
      maybeSettleJob(job);
      pump();
    }
  }

  function ensureSlotWorker(slot: WorkerSlot): SweepWorkerLike {
    if (disposed) throw new Error("WorkbenchSweepClient 已销毁");
    if (!slot.worker) {
      const w = workerFactory();
      w.onmessage = (event: MessageEvent<SweepWorkerOutboundMessage>) => {
        if (slot.worker !== w) return;
        handleWorkerMessage(slot, event.data);
      };
      w.onerror = (event: ErrorEvent) => {
        if (slot.worker !== w) return;
        respawnWorkerSlot(slot, event?.message || "扫描 Worker 执行异常");
      };
      w.onmessageerror = () => {
        if (slot.worker !== w) return;
        respawnWorkerSlot(slot, "扫描 Worker 消息反序列化失败");
      };
      slot.worker = w;
      // Enforce cross-worker 128 MiB total cache budget split proportionally by poolSize (P2-08).
      w.postMessage({
        type: "configure",
        maxLedgerBytes: perWorkerCacheQuota.maxLedgerBytes,
        maxStepTimeBytes: perWorkerCacheQuota.maxStepTimeBytes,
        maxSummaryBytes: perWorkerCacheQuota.maxSummaryBytes,
      });
    }
    return slot.worker;
  }

  function cancelSweep(jobId: string, revision: number): void {
    const parentKey = jobMapKey(jobId, revision);
    const job = activeJobs.get(parentKey);
    if (!job || job.settled) return;
    job.cancelled = true;
    cancelQueuedTasks(job);
    if (job.pendingSubJobs.size === 0) {
      settleJob(job, "cancelled");
      pump();
      return;
    }
    for (const subKey of job.pendingSubJobs) {
      const wIdx = job.subJobToWorker.get(subKey);
      if (wIdx === undefined) continue;
      const slot = slots[wIdx]!;
      const subJobId = subKey.slice(0, subKey.lastIndexOf("@"));
      slot.worker?.postMessage({ type: "cancel", jobId: subJobId, revision });
    }
    clearJobWatchdog(job);
    job.watchdogTimer = setTimeout(() => {
      if (job.settled || disposed) return;
      // Terminate unresponsive workers still holding pending cancelled sub-jobs (§4.4 50 ms rule).
      const stuckWorkers = new Set<number>();
      for (const subKey of job.pendingSubJobs) {
        const wIdx = job.subJobToWorker.get(subKey);
        if (wIdx !== undefined) stuckWorkers.add(wIdx);
      }
      for (const wIdx of stuckWorkers) {
        respawnWorkerSlot(slots[wIdx]!, "扫描 Worker 取消超时，已强制重置");
      }
      if (!job.settled) {
        settleJob(job, "cancelled");
      }
      pump();
    }, cancelWatchdogMs);
  }

  function startSweep(input: SweepInput, startOptions?: SweepStartOptions): Promise<SweepReply> {
    if (disposed) {
      return Promise.reject(new Error("WorkbenchSweepClient 已销毁"));
    }

    const jobKind = resolveJobKind(input);
    const parentKey = jobMapKey(input.jobId, input.revision);

    if (jobKind === "sweep") {
      const prevRev = latestRevisionBySide.get(input.side);
      if (prevRev !== undefined && input.revision < prevRev) {
        const rejected: SweepReply = {
          type: "cancelled",
          jobId: input.jobId,
          revision: input.revision,
          side: input.side,
          finished: 0,
        };
        return Promise.resolve(rejected);
      }

      // Cancel any older in-flight sweep on the same side (never touch isolated jobs).
      for (const existing of [...activeJobs.values()]) {
        if (existing.jobKind === "sweep" && existing.side === input.side && !existing.settled) {
          cancelSweep(existing.jobId, existing.revision);
        }
      }

      latestRevisionBySide.set(input.side, input.revision);
      activeJobIdBySide.set(input.side, input.jobId);
    } else {
      // Isolated namespace: only cancel an exact duplicate `(jobId, revision)` if already running.
      const dup = activeJobs.get(parentKey);
      if (dup && !dup.settled) {
        cancelSweep(dup.jobId, dup.revision);
      }
    }

    const orderedAxes = [...orderSweepAxes(input.axes, startOptions?.priorityAxis)];
    const priorityKey = startOptions?.priorityAxis ? formatAxisKey(startOptions.priorityAxis) : null;
    const coreCount = Math.min(4, orderedAxes.length);
    const allowReuse = jobKind === "sweep" && startOptions?.reuseCachedPoints !== false;

    return new Promise<SweepReply>((resolve) => {
      const tracker: ActiveJobTracker = {
        jobId: input.jobId,
        revision: input.revision,
        side: input.side,
        jobKind,
        input,
        tasks: [],
        coreRemaining: 0,
        subJobToWorker: new Map(),
        subJobToTask: new Map(),
        pendingSubJobs: new Set(),
        ...(startOptions?.onReply ? { onReply: startOptions.onReply } : {}),
        resolve,
        nextSubSeq: 0,
        finishedPoints: 0,
        failedPoints: 0,
        pendingCachedEmits: 0,
        cancelled: false,
        settled: false,
        watchdogTimer: null,
      };
      activeJobs.set(parentKey, tracker);

      if (orderedAxes.length === 0) {
        // Forward empty axes via the fair scheduler so standardized INVALID_INPUT error + done fires.
        tracker.tasks.push({
          parentKey,
          job: tracker,
          axis: null,
          reuseKey: null,
          priorityBand: 0,
          isEmptyProbe: true,
          status: "queued",
          subJobId: null,
          subKey: null,
          workerIndex: null,
        });
        tracker.coreRemaining = 1;
        pump();
        return;
      }

      const cachedHits: { readonly entry: CachedPointEntry; readonly task: AxisTask }[] = [];

      for (let i = 0; i < orderedAxes.length; i++) {
        const axis = orderedAxes[i]!;
        const priorityBand: 0 | 1 | 2 =
          jobKind === "isolated"
            ? 0
            : i === 0 && priorityKey !== null && formatAxisKey(axis) === priorityKey
              ? 0
              : i < coreCount
                ? 1
                : 2;
        const reuseKey = jobKind === "sweep" ? computeClientReuseKey(input, axis) : null;
        const cached = allowReuse && reuseKey ? lookupReusablePoint(reuseKey) : null;

        if (cached) {
          const cachedTask: AxisTask = {
            parentKey,
            job: tracker,
            axis,
            reuseKey,
            priorityBand,
            isEmptyProbe: false,
            status: "succeeded",
            subJobId: null,
            subKey: null,
            workerIndex: cached.workerIndex,
          };
          tracker.tasks.push(cachedTask);
          cachedHits.push({ entry: cached, task: cachedTask });
        } else {
          tracker.tasks.push({
            parentKey,
            job: tracker,
            axis,
            reuseKey,
            priorityBand,
            isEmptyProbe: false,
            status: "queued",
            subJobId: null,
            subKey: null,
            workerIndex: null,
          });
          if (priorityBand < 2) {
            tracker.coreRemaining++;
          }
        }
      }

      if (cachedHits.length > 0) {
        tracker.pendingCachedEmits = cachedHits.length;
        queueMicrotask(() => {
          if (disposed || tracker.settled) return;
          if (
            tracker.cancelled ||
            isStaleReply(tracker.jobId, tracker.revision, tracker.side, tracker.jobKind)
          ) {
            tracker.pendingCachedEmits = 0;
            maybeSettleJob(tracker);
            pump();
            return;
          }
          for (const { entry: hit, task } of cachedHits) {
            if (disposed || tracker.cancelled || tracker.settled) break;
            if (hit.point.evidence.kind === "sim") {
              const owner = pointOwnerWorker.get(hit.point.id);
              if (owner === undefined || isWorkerSlotCancelling(owner)) {
                // Owning worker was cancelled/replaced before microtask flush; recompute cleanly.
                task.status = "queued";
                task.workerIndex = null;
                if (task.priorityBand < 2) tracker.coreRemaining++;
                continue;
              }
            }
            tracker.finishedPoints++;
            broadcastReply(
              {
                type: "point",
                jobId: tracker.jobId,
                revision: tracker.revision,
                side: tracker.side,
                point: hit.point,
                summary: hit.summary,
              },
              tracker,
            );
          }
          tracker.pendingCachedEmits = 0;
          maybeSettleJob(tracker);
          pump();
        });
      }

      if (hasQueuedTasks(tracker)) {
        pump();
      }
    });
  }

  async function runIsolatedSingleRequest(
    isoOpts: IsolatedSingleRequestOptions,
  ): Promise<IsolatedSingleRequestResult> {
    if (disposed) {
      throw new Error("WorkbenchSweepClient 已销毁");
    }
    const jobId = isoOpts.jobId ?? `iso:${isoOpts.sourceRunId}:${isoOpts.sourceReqId}:${nextIsolatedSeq++}`;
    const revision = isoOpts.revision ?? 0;
    const axis: Axis = {
      kind: "isolatedSingleReq",
      sourceRunId: isoOpts.sourceRunId,
      sourceReqId: isoOpts.sourceReqId,
      ...(isoOpts.sourceKey !== undefined ? { sourceKey: isoOpts.sourceKey } : {}),
    };

    let emittedPoint: LoadPoint | null = null;
    let emittedSummary: SweepPointSummary | null = null;
    let emittedError: { readonly code: string; readonly message: string } | null = null;

    const finalReply = await startSweep(
      {
        jobId,
        revision,
        experimentId: isoOpts.experimentId,
        side: isoOpts.side,
        jobKind: "isolated",
        ...(isoOpts.acceptTightBudgetRisk !== undefined
          ? { acceptTightBudgetRisk: isoOpts.acceptTightBudgetRisk }
          : {}),
        deployment: isoOpts.deployment,
        jobs: isoOpts.jobs,
        axes: [axis],
        seed: isoOpts.seed ?? 42,
        tier: "full",
        slo: isoOpts.slo ?? DEFAULT_V25_SLO,
      },
      {
        reuseCachedPoints: false,
        onReply: (reply) => {
          isoOpts.onReply?.(reply);
          if (reply.type === "point") {
            emittedPoint = reply.point;
            emittedSummary = reply.summary;
          } else if (reply.type === "error") {
            emittedError = { code: reply.code, message: reply.message };
          }
        },
      },
    );

    if (finalReply.type === "cancelled") {
      const err = new Error("单请求独占对照任务已取消");
      (err as Error & { code?: string }).code = SWEEP_ERROR_CODES.CANCELLED;
      throw err;
    }
    if (emittedError !== null) {
      const { code, message } = emittedError as { readonly code: string; readonly message: string };
      const err = new Error(message);
      (err as Error & { code?: string }).code = code;
      throw err;
    }
    if (!emittedPoint || !emittedSummary) {
      const err = new Error("单请求独占对照未产出有效负载点");
      (err as Error & { code?: string }).code = SWEEP_ERROR_CODES.INVALID_INPUT;
      throw err;
    }
    const point = emittedPoint as LoadPoint;
    const summary = emittedSummary as SweepPointSummary;
    if (point.evidence.kind !== "sim") {
      const reason =
        point.evidence.kind === "blocked" || point.evidence.kind === "unsupported"
          ? point.evidence.reasons.join("；")
          : "当前配置缺少离散事件时钟，无法执行单请求独占对照";
      const err = new Error(reason || "单请求独占对照不可仿真");
      (err as Error & { code?: string }).code = SWEEP_ERROR_CODES.INVALID_INPUT;
      throw err;
    }

    const hydrated = await hydratePoint(jobId, revision, point.id);
    return Object.freeze({
      reply: finalReply,
      point,
      summary,
      hydrated,
    });
  }

  function hydratePoint(jobId: string, revision: number, pointId: string): Promise<HydratedSweepBundle> {
    if (disposed) {
      return Promise.reject(new Error("WorkbenchSweepClient 已销毁"));
    }

    // Concurrent hydrate deduplication for the same pointId (P2-08): never overwrite an earlier resolver.
    const existing = pendingHydrates.get(pointId);
    if (existing) {
      existing.waiterCount++;
      return existing.promise;
    }

    const ownerIdx = pointOwnerWorker.get(pointId);
    if (ownerIdx === undefined) {
      const err = new Error(`未找到负载点所在扫描 Worker (${pointId})`);
      (err as Error & { code?: string }).code = SWEEP_ERROR_CODES.LEDGER_MISMATCH;
      return Promise.reject(err);
    }
    const slot = slots[ownerIdx]!;
    const w = ensureSlotWorker(slot);
    const jobKind = pointJobKind.get(pointId) ?? "sweep";

    let resolveFn!: (bundle: HydratedSweepBundle) => void;
    let rejectFn!: (err: Error) => void;
    const promise = new Promise<HydratedSweepBundle>((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });

    pendingHydrates.set(pointId, {
      jobId,
      revision,
      pointId,
      workerIndex: ownerIdx,
      jobKind,
      promise,
      resolve: resolveFn,
      reject: rejectFn,
      waiterCount: 1,
    });
    w.postMessage({ type: "hydrate", jobId, revision, pointId });
    return promise;
  }

  async function compilePointStepClock(
    ledgerKey: string,
    lane: LaneKey,
    stepIndex: number,
    compileOpts?: { readonly prefetchAdjacent?: boolean; readonly prefetchForward?: number },
  ): Promise<{
    readonly primary: CompiledStepClock | null;
    readonly clocks: readonly CompiledClockSliceEntry[];
  }> {
    const ownerIdx = ledgerOwnerWorker.get(ledgerKey);
    if (ownerIdx === undefined) {
      throw new Error(`未找到水合账本所在扫描 Worker (${ledgerKey})`);
    }
    const reply = await sendWorkerRpc(slots[ownerIdx]!, (requestId) => ({
      type: "compile-clock",
      requestId,
      ledgerKey,
      lane,
      stepIndex,
      ...(compileOpts?.prefetchAdjacent !== undefined
        ? { prefetchAdjacent: compileOpts.prefetchAdjacent }
        : {}),
      ...(compileOpts?.prefetchForward !== undefined
        ? { prefetchForward: compileOpts.prefetchForward }
        : {}),
    }));
    if (reply.type !== "compiled-clock" || !reply.ok) {
      throw new Error(reply.type === "compiled-clock" && !reply.ok ? reply.message : "算子步时钟编译失败");
    }
    return { primary: reply.primary, clocks: reply.clocks };
  }

  function releasePoint(pointId: string): void;
  function releasePoint(jobId: string, revision: number, pointId: string): void;
  function releasePoint(jobIdOrPointId: string, revision?: number, maybePointId?: string): void {
    if (disposed) return;
    const pointId = maybePointId !== undefined ? maybePointId : jobIdOrPointId;
    const jobId = maybePointId !== undefined ? jobIdOrPointId : "release";
    const rev = revision ?? 0;

    const curRefs = hydrateRefCounts.get(pointId) ?? 0;
    if (curRefs > 1) {
      hydrateRefCounts.set(pointId, curRefs - 1);
      return;
    }
    hydrateRefCounts.delete(pointId);
    const ownerIdx = pointOwnerWorker.get(pointId);
    if (ownerIdx !== undefined) {
      // Unpin heavy hydrated ledger priority on worker while preserving summary & recipe for re-hydration.
      slots[ownerIdx]?.worker?.postMessage({ type: "release", jobId, revision: rev, pointId });
    }
  }

  function getHydrateRefCount(pointId: string): number {
    return hydrateRefCounts.get(pointId) ?? 0;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const job of [...activeJobs.values()]) {
      clearJobWatchdog(job);
      cancelQueuedTasks(job);
      if (!job.settled) {
        job.settled = true;
        job.resolve({
          type: "cancelled",
          jobId: job.jobId,
          revision: job.revision,
          side: job.side,
          finished: job.finishedPoints,
        });
      }
    }
    activeJobs.clear();
    subJobToParentKey.clear();
    for (const hyd of pendingHydrates.values()) {
      hyd.reject(new Error("WorkbenchSweepClient 已销毁"));
    }
    pendingHydrates.clear();
    hydrateRefCounts.clear();
    for (const rpc of pendingRpcs.values()) {
      rpc.reject(new Error("WorkbenchSweepClient 已销毁"));
    }
    pendingRpcs.clear();
    for (const slot of slots) {
      slot.activeSubJobs.clear();
      if (slot.worker) {
        slot.worker.onmessage = null;
        slot.worker.onerror = null;
        slot.worker.onmessageerror = null;
        slot.worker.terminate();
        slot.worker = null;
      }
    }
    pointOwnerWorker.clear();
    pointJobKind.clear();
    ledgerOwnerWorker.clear();
    pointResultCache.clear();
    latestRevisionBySide.clear();
    activeJobIdBySide.clear();
    listeners.clear();
  }

  return {
    startSweep,
    runIsolatedSingleRequest,
    cancelSweep,
    hydratePoint,
    compilePointStepClock,
    releasePoint,
    getHydrateRefCount,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getPoolStats: () =>
      Object.freeze({
        poolSize: resolvedPoolSize,
        activeWorkers: slots.filter((s) => s.worker !== null).length,
        activeJobCount: activeJobs.size,
        cachedPointCount: pointOwnerWorker.size,
        reusablePointCacheCount: pointResultCache.size,
        perWorkerCacheQuota,
        disposed,
      }),
    isDisposed: () => disposed,
    dispose,
  };
}

let sharedSweepClient: WorkbenchSweepClient | null = null;
let sharedSweepRefs = 0;
let sharedSweepIdleTimer: ReturnType<typeof setTimeout> | null = null;
let sharedSweepRevisionSeq = 1;
const SHARED_SWEEP_IDLE_DISPOSE_MS = 15_000;

/** Monotonic revision allocator shared by all hooks bound to the shared sweep worker pool. */
export function allocateSharedSweepRevision(): number {
  return sharedSweepRevisionSeq++;
}

/**
 * Acquire a single persistent bounded sweep worker pool shared across Act 02 Runtime,
 * A/B AnalysisStage, and Stage 03 PerformanceStageV25 so stage transitions, SLO edits,
 * and X-slot switches preserve warm Web Workers, kernels.json, StepTimeCache, and cached points.
 */
export function acquireSharedSweepClient(): WorkbenchSweepClient {
  if (sharedSweepIdleTimer !== null) {
    clearTimeout(sharedSweepIdleTimer);
    sharedSweepIdleTimer = null;
  }
  if (!sharedSweepClient || sharedSweepClient.isDisposed()) {
    sharedSweepClient = createWorkbenchSweepClient({
      workerFactory:
        typeof Worker !== "undefined" ? defaultSweepWorkerFactory : createInMemorySweepWorkerFactory(),
    });
  }
  sharedSweepRefs++;
  return sharedSweepClient;
}

export function releaseSharedSweepClient(client: WorkbenchSweepClient): void {
  if (client !== sharedSweepClient) return;
  sharedSweepRefs = Math.max(0, sharedSweepRefs - 1);
  if (sharedSweepRefs === 0 && sharedSweepIdleTimer === null) {
    sharedSweepIdleTimer = setTimeout(() => {
      sharedSweepIdleTimer = null;
      if (sharedSweepRefs === 0 && sharedSweepClient && !sharedSweepClient.isDisposed()) {
        sharedSweepClient.dispose();
        sharedSweepClient = null;
      }
    }, SHARED_SWEEP_IDLE_DISPOSE_MS);
  }
}

export function disposeSharedSweepClientForTests(): void {
  if (sharedSweepIdleTimer !== null) {
    clearTimeout(sharedSweepIdleTimer);
    sharedSweepIdleTimer = null;
  }
  sharedSweepRefs = 0;
  if (sharedSweepClient && !sharedSweepClient.isDisposed()) {
    sharedSweepClient.dispose();
  }
  sharedSweepClient = null;
}
