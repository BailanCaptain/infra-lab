import { isKernelsLoaded } from "../../../../sim/pareto/a3/kernels";
import {
  buildRunIdentity,
  buildWorkbenchRunSummary,
  type ComparisonReportV2,
  type CompiledStepClock,
  computeEffectiveInputKey,
  computeGatewayConfigKey,
  computeTopologySignature,
  createPlayableSourceFromSummary,
  createWorkbenchWorkerEngine,
  evaluateWorkbenchDeployment,
  getOrBuildWorkbenchV2Ledger,
  type LaneKey,
  laneKeyString,
  type PdGatewayAbReport,
  type PlaybackIndexBundle,
  type PlaybackQuery,
  queryPlayableStageSnapshotV2,
  type RequestId,
  type RunId,
  type RunIdentity,
  runWorkbenchSimulationSync,
  type SimulationCommand,
  type StageSnapshotV2,
  type UnifiedAbPairSummary,
  unpackWorkbenchWireRunSummary,
  type WorkbenchConfigOverrides,
  type WorkbenchDeploymentInput,
  type WorkbenchDeploymentReport,
  type WorkbenchRunSummary,
  type WorkbenchWorkerRequest,
  type WorkbenchWorkerResponse,
} from "../../../../sim/pareto/a3/workbenchTrace";

export type CandidateStatus =
  | "editing"
  | "invalid"
  | "checking"
  | "blocked"
  | "risk"
  | "simulating"
  | "ready"
  | "failed";

export type WorkbenchDraftField =
  | "maxNumBatchedTokens"
  | "maxNumSeqs"
  | "maxModelLen"
  | "gpuMemoryUtilization"
  | "tpSize"
  | "dpSize"
  | "payloadGiBps"
  | "prefillInstances"
  | "decodeInstances"
  | "instanceCount"
  | "decodeMaxModelLen"
  | "decodeMaxNumBatchedTokens"
  | "decodeMaxNumSeqs"
  | "decodeGpuMemoryUtilization"
  | "srfThresholdTokens"
  | "srfMaxLongWaitMs";

export interface EditorDraft {
  readonly baseOverrides: WorkbenchConfigOverrides;
  readonly committedOverrides: WorkbenchConfigOverrides;
  readonly textFields: Readonly<Partial<Record<WorkbenchDraftField, string>>>;
  readonly invalidFields: Readonly<Partial<Record<WorkbenchDraftField, string>>>;
}

export interface ResolvedExperiment {
  readonly identity: RunIdentity;
  readonly input: WorkbenchDeploymentInput;
  readonly deployment: WorkbenchDeploymentReport;
  readonly summary: WorkbenchRunSummary;
  readonly bundle: PlaybackIndexBundle;
}

/**
 * Atomic same-topology A = Proxy vs B = Motor gateway comparison pair (P1-01):
 * both playable tracks, 8-group metrics report, first divergence, and shared playback
 * horizon are bound to one `(sessionId, revision, configKey)`.
 */
export interface GatewayPair {
  readonly sessionId: string;
  readonly revision: number;
  readonly configKey: string;
  readonly topologySignature: string;
  readonly a: Readonly<ResolvedExperiment>;
  readonly b: Readonly<ResolvedExperiment>;
  readonly report: PdGatewayAbReport;
  readonly comparison: ComparisonReportV2;
  readonly sharedPlaybackEndMs: number;
}

/**
 * Single authoritative A/B context for timelines, canvases, metrics, topology badges,
 * and first divergence — eliminating any cross-topology A/B mix-up (P1-01).
 */
export interface UnifiedAbContext extends UnifiedAbPairSummary {
  readonly a: Readonly<ResolvedExperiment>;
  readonly b: Readonly<ResolvedExperiment> | null;
  readonly comparison: ComparisonReportV2 | null;
  readonly gatewayAb: PdGatewayAbReport | null;
  readonly activeTrack: "a" | "b";
}

export interface ExperimentSession {
  readonly sessionId: string;
  readonly baselineRunId: string;
  readonly revision: number;

  /** Active Track A (in `gateway-policy` mode this is same-topology Proxy; otherwise `rootBaseline`). */
  readonly baseline: Readonly<ResolvedExperiment>;
  /** Frozen session-opening baseline preserved for `resetToBaseline()`. */
  readonly rootBaseline: Readonly<ResolvedExperiment>;
  readonly draft: Readonly<EditorDraft>;
  readonly candidateKey: string | null;
  readonly candidateRunId: string | null;

  readonly status: CandidateStatus;
  readonly acceptedRiskKey: string | null;

  readonly candidate: Readonly<ResolvedExperiment> | null;
  readonly candidateDeployment: WorkbenchDeploymentReport | null;
  readonly comparison: ComparisonReportV2 | null;
  readonly errorMessage: string | null;
  /** Independently re-simulated A = Proxy vs B = Motor gateway report for the active same-topology pair. */
  readonly gatewayAb?: PdGatewayAbReport | null;
  /** Atomic same-topology Proxy/Motor pair when gateway policy comparison is active. */
  readonly gatewayPair?: Readonly<GatewayPair> | null;
  /** Which track is currently viewed as the primary live stage (`"a"` or `"b"`), never inverting `b - a` delta sign. */
  readonly activeTrack: "a" | "b";
  /** Unified single source of truth for curves, metrics, topology badges, and first divergence (P1-01). */
  readonly abContext: Readonly<UnifiedAbContext>;
}

export interface WorkbenchWorkerLike {
  onmessage: ((event: MessageEvent<WorkbenchWorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: WorkbenchWorkerRequest, options?: StructuredSerializeOptions): void;
  terminate(): void;
}

export function defaultWorkbenchWorkerFactory(): WorkbenchWorkerLike {
  return new Worker(new URL("./workbenchUnified.worker.ts", import.meta.url), {
    type: "module",
    name: "infra-workbench-sim-worker",
  });
}

/**
 * Deterministic in-process Worker adapter backed by `createWorkbenchWorkerEngine()`,
 * preserving asynchronous message delivery and Transferable ArrayBuffer extraction.
 */
export function createInMemoryWorkbenchWorkerFactory(options?: {
  readonly maxUnpinnedRuns?: number;
}): () => WorkbenchWorkerLike {
  return () => {
    const engine = createWorkbenchWorkerEngine(options);
    let terminated = false;
    let chain = Promise.resolve();
    const shim: WorkbenchWorkerLike = {
      onmessage: null,
      onerror: null,
      onmessageerror: null,
      postMessage(req: WorkbenchWorkerRequest) {
        if (terminated) return;
        chain = chain.then(async () => {
          if (terminated) return;
          const { response } = await engine.execute(req);
          if (terminated) return;
          shim.onmessage?.({ data: response } as MessageEvent<WorkbenchWorkerResponse>);
        });
      },
      terminate() {
        terminated = true;
        shim.onmessage = null;
        shim.onerror = null;
        shim.onmessageerror = null;
      },
    };
    return shim;
  };
}

interface ParsedFieldResult {
  readonly valid: boolean;
  readonly error?: string;
  readonly apply?: (prev: WorkbenchConfigOverrides) => WorkbenchConfigOverrides;
}

export function parseWorkbenchDraftField(field: WorkbenchDraftField, rawText: string): ParsedFieldResult {
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    return { valid: false, error: "输入不能为空" };
  }

  const parseIntRange = (min: number, max: number, label: string): number | string => {
    if (!/^\d+$/.test(trimmed)) return `${label}须为正整数`;
    const n = Number(trimmed);
    if (!Number.isSafeInteger(n) || n < min || n > max) {
      return `${label}须在 ${min}..${max} 范围内`;
    }
    return n;
  };

  const parseFloatRange = (minExclusive: number, maxInclusive: number, label: string): number | string => {
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)) return `${label}格式无效`;
    const n = Number(trimmed);
    if (!Number.isFinite(n) || n <= minExclusive || n > maxInclusive) {
      return `${label}须在 (${minExclusive}, ${maxInclusive}] 范围内`;
    }
    return n;
  };

  switch (field) {
    case "maxNumBatchedTokens": {
      const v = parseIntRange(1, 1_048_576, "每步最大 Token 数");
      return typeof v === "string"
        ? { valid: false, error: v }
        : { valid: true, apply: (p) => ({ ...p, maxNumBatchedTokens: v }) };
    }
    case "decodeMaxNumBatchedTokens": {
      const v = parseIntRange(1, 1_048_576, "D 池每步最大 Token 数");
      return typeof v === "string"
        ? { valid: false, error: v }
        : { valid: true, apply: (p) => ({ ...p, decodeMaxNumBatchedTokens: v }) };
    }
    case "maxNumSeqs": {
      const v = parseIntRange(1, 65_536, "最大并发序列数");
      return typeof v === "string"
        ? { valid: false, error: v }
        : { valid: true, apply: (p) => ({ ...p, maxNumSeqs: v }) };
    }
    case "decodeMaxNumSeqs": {
      const v = parseIntRange(1, 65_536, "D 池最大并发序列数");
      return typeof v === "string"
        ? { valid: false, error: v }
        : { valid: true, apply: (p) => ({ ...p, decodeMaxNumSeqs: v }) };
    }
    case "maxModelLen": {
      const v = parseIntRange(64, 16_777_216, "最大上下文长度");
      return typeof v === "string"
        ? { valid: false, error: v }
        : { valid: true, apply: (p) => ({ ...p, maxModelLen: v }) };
    }
    case "decodeMaxModelLen": {
      const v = parseIntRange(64, 16_777_216, "D 池最大上下文长度");
      return typeof v === "string"
        ? { valid: false, error: v }
        : { valid: true, apply: (p) => ({ ...p, decodeMaxModelLen: v }) };
    }
    case "gpuMemoryUtilization": {
      const v = parseFloatRange(0.1, 1.0, "显存利用率");
      return typeof v === "string"
        ? { valid: false, error: v }
        : { valid: true, apply: (p) => ({ ...p, gpuMemoryUtilization: v }) };
    }
    case "decodeGpuMemoryUtilization": {
      const v = parseFloatRange(0.1, 1.0, "D 池显存利用率");
      return typeof v === "string"
        ? { valid: false, error: v }
        : { valid: true, apply: (p) => ({ ...p, decodeGpuMemoryUtilization: v }) };
    }
    case "tpSize": {
      const v = parseIntRange(1, 64, "TP 并行度");
      return typeof v === "string"
        ? { valid: false, error: v }
        : { valid: true, apply: (p) => ({ ...p, tpSize: v }) };
    }
    case "dpSize": {
      const v = parseIntRange(1, 64, "DP 并行度");
      return typeof v === "string"
        ? { valid: false, error: v }
        : { valid: true, apply: (p) => ({ ...p, dpSize: v }) };
    }
    case "payloadGiBps": {
      const v = parseFloatRange(0, 10_000, "跨池带宽");
      return typeof v === "string"
        ? { valid: false, error: v }
        : { valid: true, apply: (p) => ({ ...p, payloadGiBps: v }) };
    }
    case "prefillInstances": {
      const v = parseIntRange(1, 64, "P 实例数");
      return typeof v === "string"
        ? { valid: false, error: v }
        : { valid: true, apply: (p) => ({ ...p, prefillInstances: v }) };
    }
    case "decodeInstances": {
      const v = parseIntRange(1, 64, "D 实例数");
      return typeof v === "string"
        ? { valid: false, error: v }
        : { valid: true, apply: (p) => ({ ...p, decodeInstances: v }) };
    }
    case "instanceCount": {
      const v = parseIntRange(1, 64, "实例数");
      return typeof v === "string"
        ? { valid: false, error: v }
        : { valid: true, apply: (p) => ({ ...p, instanceCount: v }) };
    }
    case "srfThresholdTokens": {
      const v = parseIntRange(1, 1_048_576, "短请求阈值");
      return typeof v === "string"
        ? { valid: false, error: v }
        : {
            valid: true,
            apply: (p) => ({
              ...p,
              shortRequestFirst: {
                enabled: p.shortRequestFirst?.enabled ?? true,
                thresholdTokens: v,
                maxLongWaitMs: p.shortRequestFirst?.maxLongWaitMs ?? 0,
              },
            }),
          };
    }
    case "srfMaxLongWaitMs": {
      const v = parseIntRange(0, 86_400_000, "长请求老化等待阈值");
      return typeof v === "string"
        ? { valid: false, error: v }
        : {
            valid: true,
            apply: (p) => ({
              ...p,
              shortRequestFirst: {
                enabled: p.shortRequestFirst?.enabled ?? true,
                thresholdTokens: p.shortRequestFirst?.thresholdTokens ?? 1024,
                maxLongWaitMs: v,
              },
            }),
          };
    }
  }
}

export interface WorkbenchSessionClientOptions {
  readonly workerFactory?: () => WorkbenchWorkerLike;
  readonly defaultTextDebounceMs?: number;
  readonly maxCachedClocksPerRun?: number;
}

export interface WorkbenchSessionClient {
  getSession(): ExperimentSession | null;
  subscribe(listener: (session: ExperimentSession | null) => void): () => void;

  /** Freezes Baseline A for a new session (Rule 1). */
  openSession(
    baselineInput: WorkbenchDeploymentInput,
    options?: { readonly acceptRisk?: boolean; readonly sessionId?: string },
  ): Promise<ExperimentSession>;

  /** Synchronous SSR-only bootstrap when A3 calibration kernels are already preloaded in memory. */
  openSessionSyncIfReady(
    baselineInput: WorkbenchDeploymentInput,
    options?: { readonly acceptRisk?: boolean; readonly sessionId?: string },
  ): ExperimentSession | null;

  /** Discrete knob/select/stepper edit on Candidate B (Rules 1, 3, 4, 6, 7, 8, 10). */
  applyOverridesPatch(
    patch: Partial<WorkbenchConfigOverrides> | ((prev: WorkbenchConfigOverrides) => WorkbenchConfigOverrides),
    options?: { readonly debounceMs?: number },
  ): void;

  /** Continuous text input draft update (Rules 2, 3, 7, 9). */
  updateDraftText(
    field: WorkbenchDraftField,
    rawText: string,
    options?: { readonly debounceMs?: number },
  ): void;

  /** Immediate Enter / blur commit of valid draft text (Rule 9). */
  commitDraftNow(): void;

  /** Escape revert of uncommitted draft text back to last committed overrides (Rule 9). */
  revertDraft(): void;

  /** Resets Candidate B back to frozen root Baseline A and revokes B & any gateway pair (Rule 10). */
  resetToBaseline(): void;

  /** Switch primary viewed track (`"a"` or `"b"`) without mutating pair identity or delta direction (P1-01). */
  setActiveTrack(track: "a" | "b"): void;

  /** Authorizes tight-budget point-estimate simulation for the exact current candidateKey ONLY. */
  acceptCandidateRisk(): void;

  /** Zero-copy main-thread playback query over Track A (`"baseline"` / `"a"`) or Track B (`"candidate"` / `"b"`). */
  queryStageV2(
    track: "baseline" | "candidate" | "a" | "b",
    query: Omit<PlaybackQuery, "runId"> & { readonly runId?: string },
  ): StageSnapshotV2 | null;

  /** On-demand step layer clock compilation from resident Worker ledger with adjacent prefetch. */
  ensureStepClockCompiled(
    runId: RunId,
    lane: LaneKey,
    stepIndex: number,
    options?: { readonly prefetchAdjacent?: boolean },
  ): Promise<CompiledStepClock | null>;

  /** Updates comparison report for a newly focused request against resident A & B. */
  recompareFocusedRequest(reqId: RequestId | null): Promise<ComparisonReportV2 | null>;

  /**
   * Freeze the current committed P/D config and let the Worker independently re-simulate
   * A = `round-robin-proxy` and B = `motor-kv-aware`; stale revisions never overwrite state.
   */
  requestGatewayAbComparison(options?: { readonly apiReplicas?: number }): Promise<PdGatewayAbReport | null>;

  /** Test/diagnostic inspection of single-flight + 1-queued candidate pipeline. */
  getPipelineStats(): {
    readonly hasWarmWorker: boolean;
    readonly activeCandidateRevision: number | null;
    readonly queuedCandidateRevision: number | null;
    readonly pendingRpcCount: number;
  };

  isDisposed(): boolean;
  dispose(): void;
}

interface PendingCandidateTask {
  readonly sessionId: string;
  readonly rootBaselineRunId: string;
  readonly revision: number;
  readonly candidateKey: string;
  readonly gatewayConfigKey: string;
  readonly isGatewayPolicyComparison: boolean;
  readonly candidateInput: WorkbenchDeploymentInput;
  readonly acceptRisk: boolean;
  readonly focusedReqId: RequestId | null;
}

function formatTrackLabel(exp: Readonly<ResolvedExperiment>): string {
  const cfg = exp.deployment.effectiveConfig;
  const topo = computeTopologySignature(cfg);
  if (cfg.topology !== "pd") return topo;
  const prov = exp.summary.pdPolicyProvenance ?? cfg.pdGatewayPolicy ?? "legacy-greedy";
  const policyTag = prov === "round-robin-proxy" ? "Proxy" : prov === "motor-kv-aware" ? "Motor" : "Legacy";
  return `${topo} · ${policyTag}`;
}

function buildUnifiedAbContext(params: {
  readonly sessionId: string;
  readonly revision: number;
  readonly rootBaseline: Readonly<ResolvedExperiment>;
  readonly candidate: Readonly<ResolvedExperiment> | null;
  readonly comparison: ComparisonReportV2 | null;
  readonly gatewayPair: Readonly<GatewayPair> | null;
  readonly activeTrack: "a" | "b";
}): Readonly<UnifiedAbContext> {
  const { sessionId, revision, rootBaseline, candidate, comparison, gatewayPair, activeTrack } = params;
  if (gatewayPair) {
    return Object.freeze({
      mode: "gateway-policy",
      sessionId,
      revision,
      configKey: gatewayPair.configKey,
      aTopologySignature: gatewayPair.topologySignature,
      bTopologySignature: gatewayPair.topologySignature,
      aLabel: `${gatewayPair.topologySignature} · Proxy`,
      bLabel: `${gatewayPair.topologySignature} · Motor`,
      aPlaybackEndMs: gatewayPair.a.summary.playbackEndMs,
      bPlaybackEndMs: gatewayPair.b.summary.playbackEndMs,
      sharedPlaybackEndMs: gatewayPair.sharedPlaybackEndMs,
      a: gatewayPair.a,
      b: gatewayPair.b,
      comparison: gatewayPair.comparison,
      gatewayAb: gatewayPair.report,
      activeTrack,
    });
  }
  const aSig = computeTopologySignature(rootBaseline.deployment.effectiveConfig);
  const aEnd = rootBaseline.summary.playbackEndMs;
  if (candidate) {
    const bSig = computeTopologySignature(candidate.deployment.effectiveConfig);
    const bEnd = candidate.summary.playbackEndMs;
    return Object.freeze({
      mode: "topology-or-param",
      sessionId,
      revision,
      configKey: computeGatewayConfigKey(candidate.deployment),
      aTopologySignature: aSig,
      bTopologySignature: bSig,
      aLabel: formatTrackLabel(rootBaseline),
      bLabel: formatTrackLabel(candidate),
      aPlaybackEndMs: aEnd,
      bPlaybackEndMs: bEnd,
      sharedPlaybackEndMs: Math.max(aEnd, bEnd),
      a: rootBaseline,
      b: candidate,
      comparison,
      gatewayAb: null,
      activeTrack,
    });
  }
  return Object.freeze({
    mode: "none",
    sessionId,
    revision,
    configKey: computeGatewayConfigKey(rootBaseline.deployment),
    aTopologySignature: aSig,
    bTopologySignature: aSig,
    aLabel: formatTrackLabel(rootBaseline),
    bLabel: formatTrackLabel(rootBaseline),
    aPlaybackEndMs: aEnd,
    bPlaybackEndMs: aEnd,
    sharedPlaybackEndMs: aEnd,
    a: rootBaseline,
    b: null,
    comparison: null,
    gatewayAb: null,
    activeTrack: "a",
  });
}

export function createWorkbenchSessionClient(
  options?: WorkbenchSessionClientOptions,
): WorkbenchSessionClient {
  const workerFactory = options?.workerFactory ?? defaultWorkbenchWorkerFactory;
  const defaultTextDebounceMs = options?.defaultTextDebounceMs ?? 200;
  const maxCachedClocksPerRun = Math.max(8, options?.maxCachedClocksPerRun ?? 48);

  let worker: WorkbenchWorkerLike | null = null;
  let nextRequestId = 1;
  let nextSessionSeq = 1;
  let disposed = false;

  const pendingRpcs = new Map<
    number,
    {
      readonly resolve: (res: WorkbenchWorkerResponse) => void;
      readonly reject: (err: Error) => void;
    }
  >();

  const listeners = new Set<(session: ExperimentSession | null) => void>();
  const clockCachesByRun = new Map<RunId, Map<string, CompiledStepClock>>();
  const inflightClocks = new Map<string, Promise<CompiledStepClock | null>>();

  let session: ExperimentSession | null = null;
  let focusedReqForCompare: RequestId | null = null;
  let activeCandidateTask: PendingCandidateTask | null = null;
  let queuedCandidateTask: PendingCandidateTask | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  function notify(): void {
    for (const fn of listeners) fn(session);
  }

  function setSession(next: ExperimentSession | null): void {
    session = next;
    notify();
  }

  function clearDebounce(): void {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  function cacheCompiledClock(
    runId: RunId,
    lane: LaneKey,
    stepIndex: number,
    clock: CompiledStepClock,
  ): void {
    let lru = clockCachesByRun.get(runId);
    if (!lru) {
      lru = new Map();
      clockCachesByRun.set(runId, lru);
    }
    const key = `${laneKeyString(lane)}@${stepIndex}`;
    if (lru.has(key)) lru.delete(key);
    else if (lru.size >= maxCachedClocksPerRun) {
      const oldest = lru.keys().next().value;
      if (oldest !== undefined) lru.delete(oldest);
    }
    lru.set(key, clock);
  }

  function seedSummaryClocks(summary: WorkbenchRunSummary): void {
    for (const item of summary.initialCompiledClocks) {
      cacheCompiledClock(summary.identity.runId, item.lane, item.stepIndex, item.clock);
    }
  }

  async function warmInitialObservedClock(
    runId: RunId,
    summary: WorkbenchRunSummary,
    bundle: PlaybackIndexBundle,
  ): Promise<void> {
    const playable = createPlayableSourceFromSummary(summary, bundle, (lane, stepIdx) =>
      lookupCachedClock(runId, lane, stepIdx),
    );
    const probe = queryPlayableStageSnapshotV2(playable, {
      clockMs: summary.exactRecommendedInitialClockMs,
      observation: { scope: "global", reqId: null, instanceId: null, lane: null },
      windowMs: 0,
      previousClockMs: null,
    });
    const selLane = probe.observation.selectedLane;
    if (!selLane) return;
    const activeStep = probe.laneSteps.find(
      (s) => s.lane.instanceId === selLane.instanceId && s.lane.laneIndex === selLane.laneIndex,
    );
    if (!activeStep || activeStep.compiledClockId === null) return;
    await ensureStepClockCompiled(runId, selLane, activeStep.stepIndex, { prefetchAdjacent: false });
  }

  function lookupCachedClock(runId: RunId, lane: LaneKey, stepIndex: number): CompiledStepClock | null {
    const lru = clockCachesByRun.get(runId);
    if (!lru) return null;
    const key = `${laneKeyString(lane)}@${stepIndex}`;
    const hit = lru.get(key);
    if (!hit) return null;
    lru.delete(key);
    lru.set(key, hit);
    return hit;
  }

  function terminateWorkerWithError(err: Error): void {
    const w = worker;
    worker = null;
    if (w) {
      w.onmessage = null;
      w.onerror = null;
      w.onmessageerror = null;
      w.terminate();
    }
    const rpcs = [...pendingRpcs.values()];
    pendingRpcs.clear();
    for (const rpc of rpcs) rpc.reject(err);
  }

  function ensureWorker(): WorkbenchWorkerLike {
    if (disposed) throw new Error("WorkbenchSessionClient 已销毁");
    if (!worker) {
      const w = workerFactory();
      w.onmessage = (event: MessageEvent<WorkbenchWorkerResponse>) => {
        if (worker !== w) return;
        const msg = event.data;
        const entry = pendingRpcs.get(msg.requestId);
        if (!entry) return;
        pendingRpcs.delete(msg.requestId);
        entry.resolve(msg);
      };
      w.onerror = (event: ErrorEvent) => {
        if (worker !== w) return;
        terminateWorkerWithError(new Error(event?.message || "推演 Worker 执行异常"));
      };
      w.onmessageerror = () => {
        if (worker !== w) return;
        terminateWorkerWithError(new Error("推演 Worker 消息反序列化失败"));
      };
      worker = w;
    }
    return worker;
  }

  function sendRpc(command: SimulationCommand): Promise<WorkbenchWorkerResponse> {
    return new Promise<WorkbenchWorkerResponse>((resolve, reject) => {
      try {
        const w = ensureWorker();
        const requestId = nextRequestId++;
        pendingRpcs.set(requestId, { resolve, reject });
        w.postMessage({ requestId, command });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  function releaseRemoteRun(runId: RunId | null): void {
    if (!runId || !worker || disposed) return;
    clockCachesByRun.delete(runId);
    void sendRpc({ kind: "release", runId }).catch(() => {});
  }

  function matchesFourTuple(task: {
    readonly sessionId: string;
    readonly rootBaselineRunId: string;
    readonly revision: number;
    readonly candidateKey: string;
  }): boolean {
    return (
      session !== null &&
      session.sessionId === task.sessionId &&
      session.rootBaseline.identity.runId === task.rootBaselineRunId &&
      session.revision === task.revision &&
      session.candidateKey === task.candidateKey
    );
  }

  function releaseIfUnused(runId: RunId | null | undefined, cur: ExperimentSession | null): void {
    if (!runId) return;
    if (
      runId === cur?.rootBaseline.identity.runId ||
      runId === cur?.baselineRunId ||
      runId === cur?.candidateRunId
    ) {
      return;
    }
    releaseRemoteRun(runId);
  }

  function buildSessionState(params: {
    readonly sessionId: string;
    readonly revision: number;
    readonly rootBaseline: Readonly<ResolvedExperiment>;
    readonly draft: Readonly<EditorDraft>;
    readonly candidateKey: string | null;
    readonly status: CandidateStatus;
    readonly acceptedRiskKey: string | null;
    readonly candidate: Readonly<ResolvedExperiment> | null;
    readonly candidateDeployment: WorkbenchDeploymentReport | null;
    readonly comparison: ComparisonReportV2 | null;
    readonly errorMessage: string | null;
    readonly gatewayPair: Readonly<GatewayPair> | null;
    readonly activeTrack: "a" | "b";
  }): ExperimentSession {
    const gatewayPair = params.gatewayPair;
    const baseline = gatewayPair ? gatewayPair.a : params.rootBaseline;
    const candidate = gatewayPair ? gatewayPair.b : params.candidate;
    const comparison = gatewayPair ? gatewayPair.comparison : params.comparison;
    const gatewayAb = gatewayPair ? gatewayPair.report : null;
    const activeTrack: "a" | "b" = candidate ? params.activeTrack : "a";
    const abContext = buildUnifiedAbContext({
      sessionId: params.sessionId,
      revision: params.revision,
      rootBaseline: params.rootBaseline,
      candidate,
      comparison,
      gatewayPair,
      activeTrack,
    });
    return Object.freeze({
      sessionId: params.sessionId,
      baselineRunId: baseline.identity.runId,
      revision: params.revision,
      baseline,
      rootBaseline: params.rootBaseline,
      draft: params.draft,
      candidateKey: params.candidateKey,
      candidateRunId: candidate ? candidate.identity.runId : null,
      status: params.status,
      acceptedRiskKey: params.acceptedRiskKey,
      candidate,
      candidateDeployment: params.candidateDeployment,
      comparison,
      errorMessage: params.errorMessage,
      gatewayAb,
      gatewayPair,
      activeTrack,
      abContext,
    });
  }

  function buildStubIdentity(
    sessionId: string,
    revision: number,
    effectiveInputKey: string,
    tag: "base" | "cand",
  ): RunIdentity {
    return Object.freeze({
      schemaVersion: 2,
      sessionId,
      runId: `run:${sessionId}:${tag}:r${revision}:${effectiveInputKey.slice(4, 16)}`,
      revision,
      effectiveInputKey,
      modelKey: "",
      workloadKey: "",
      scriptKey: "",
      ruleVersion: "",
      kernelVersion: "",
    });
  }

  function pumpCandidateQueue(): void {
    if (activeCandidateTask !== null || queuedCandidateTask === null || disposed) return;
    const task = queuedCandidateTask;
    queuedCandidateTask = null;
    activeCandidateTask = task;

    if (matchesFourTuple(task) && session) {
      setSession(
        buildSessionState({
          sessionId: session.sessionId,
          revision: session.revision,
          rootBaseline: session.rootBaseline,
          draft: session.draft,
          candidateKey: session.candidateKey,
          status: "simulating",
          acceptedRiskKey: session.acceptedRiskKey,
          candidate: null,
          candidateDeployment: session.candidateDeployment,
          comparison: null,
          errorMessage: null,
          gatewayPair: null,
          activeTrack: session.activeTrack,
        }),
      );
    }

    const stubIdentity = buildStubIdentity(task.sessionId, task.revision, task.candidateKey, "cand");

    void (async () => {
      try {
        if (task.isGatewayPolicyComparison) {
          const gwRes = await sendRpc({
            kind: "gateway-ab",
            identity: stubIdentity,
            input: task.candidateInput,
            acceptRisk: task.acceptRisk,
            ...(task.candidateInput.overrides?.pdGatewayApiReplicas !== undefined
              ? { apiReplicas: task.candidateInput.overrides.pdGatewayApiReplicas }
              : {}),
          });

          if (!gwRes.ok || gwRes.kind !== "gateway-ab") {
            if (matchesFourTuple(task) && session) {
              setSession(
                buildSessionState({
                  sessionId: session.sessionId,
                  revision: session.revision,
                  rootBaseline: session.rootBaseline,
                  draft: session.draft,
                  candidateKey: session.candidateKey,
                  status: "failed",
                  acceptedRiskKey: session.acceptedRiskKey,
                  candidate: null,
                  candidateDeployment: session.candidateDeployment,
                  comparison: null,
                  errorMessage: !gwRes.ok ? gwRes.error : "网关 A/B 推演返回类型异常",
                  gatewayPair: null,
                  activeTrack: "a",
                }),
              );
            }
            return;
          }

          if (!matchesFourTuple(task) || gwRes.configKey !== task.gatewayConfigKey || !session) {
            releaseIfUnused(gwRes.proxyIdentity.runId, session);
            releaseIfUnused(gwRes.motorIdentity.runId, session);
            return;
          }

          const proxySummary = unpackWorkbenchWireRunSummary(gwRes.proxyWireSummary, gwRes.proxyBundle);
          const motorSummary = unpackWorkbenchWireRunSummary(gwRes.motorWireSummary, gwRes.motorBundle);
          seedSummaryClocks(proxySummary);
          seedSummaryClocks(motorSummary);
          await Promise.all([
            warmInitialObservedClock(gwRes.proxyIdentity.runId, proxySummary, gwRes.proxyBundle),
            warmInitialObservedClock(gwRes.motorIdentity.runId, motorSummary, gwRes.motorBundle),
          ]);

          if (!matchesFourTuple(task) || gwRes.configKey !== task.gatewayConfigKey || !session) {
            releaseIfUnused(gwRes.proxyIdentity.runId, session);
            releaseIfUnused(gwRes.motorIdentity.runId, session);
            return;
          }

          const prevBaseRunId = session.baselineRunId;
          const prevCandRunId = session.candidateRunId;
          const proxyExp: ResolvedExperiment = Object.freeze({
            identity: gwRes.proxyIdentity,
            input: gwRes.proxyWireSummary.deploymentInput,
            deployment: proxySummary.deployment,
            summary: proxySummary,
            bundle: gwRes.proxyBundle,
          });
          const motorExp: ResolvedExperiment = Object.freeze({
            identity: gwRes.motorIdentity,
            input: gwRes.motorWireSummary.deploymentInput,
            deployment: motorSummary.deployment,
            summary: motorSummary,
            bundle: gwRes.motorBundle,
          });
          const gatewayPair: GatewayPair = Object.freeze({
            sessionId: task.sessionId,
            revision: task.revision,
            configKey: gwRes.configKey,
            topologySignature: gwRes.topologySignature,
            a: proxyExp,
            b: motorExp,
            report: gwRes.report,
            comparison: gwRes.comparison,
            sharedPlaybackEndMs: gwRes.sharedPlaybackEndMs,
          });
          const chosenPolicy = task.candidateInput.overrides?.pdGatewayPolicy;
          const nextActiveTrack: "a" | "b" = chosenPolicy === "round-robin-proxy" ? "a" : "b";

          const nextSession = buildSessionState({
            sessionId: session.sessionId,
            revision: session.revision,
            rootBaseline: session.rootBaseline,
            draft: session.draft,
            candidateKey: session.candidateKey,
            status: "ready",
            acceptedRiskKey: session.acceptedRiskKey,
            candidate: motorExp,
            candidateDeployment:
              chosenPolicy === "round-robin-proxy" ? proxyExp.deployment : motorExp.deployment,
            comparison: gwRes.comparison,
            errorMessage: null,
            gatewayPair,
            activeTrack: nextActiveTrack,
          });
          setSession(nextSession);
          releaseIfUnused(prevBaseRunId, nextSession);
          releaseIfUnused(prevCandRunId, nextSession);
          return;
        }

        const simRes = await sendRpc({
          kind: "simulate",
          identity: stubIdentity,
          input: task.candidateInput,
          acceptRisk: task.acceptRisk,
          roleTag: "candidate",
        });

        if (!simRes.ok || simRes.kind !== "simulate") {
          if (matchesFourTuple(task) && session) {
            setSession(
              buildSessionState({
                sessionId: session.sessionId,
                revision: session.revision,
                rootBaseline: session.rootBaseline,
                draft: session.draft,
                candidateKey: session.candidateKey,
                status: "failed",
                acceptedRiskKey: session.acceptedRiskKey,
                candidate: null,
                candidateDeployment: session.candidateDeployment,
                comparison: null,
                errorMessage: !simRes.ok ? simRes.error : "候选推演返回类型异常",
                gatewayPair: null,
                activeTrack: "a",
              }),
            );
          }
          return;
        }

        if (!simRes.simulated) {
          if (!matchesFourTuple({ ...task, candidateKey: simRes.identity.effectiveInputKey }) || !session) {
            return;
          }
          const isRisk =
            simRes.deployment.canBoot &&
            simRes.deployment.blockerKind === "tight-budget-risk" &&
            !task.acceptRisk;
          setSession(
            buildSessionState({
              sessionId: session.sessionId,
              revision: session.revision,
              rootBaseline: session.rootBaseline,
              draft: session.draft,
              candidateKey: session.candidateKey,
              status: isRisk ? "risk" : "blocked",
              acceptedRiskKey: session.acceptedRiskKey,
              candidate: null,
              candidateDeployment: simRes.deployment,
              comparison: null,
              errorMessage: simRes.deployment.blockerHeadline,
              gatewayPair: null,
              activeTrack: "a",
            }),
          );
          return;
        }

        const resolvedKey = simRes.identity.effectiveInputKey;
        const newRunId = simRes.identity.runId;
        if (!matchesFourTuple({ ...task, candidateKey: resolvedKey }) || !session) {
          releaseIfUnused(newRunId, session);
          return;
        }

        const cmpRes = await sendRpc({
          kind: "compare",
          baselineRunId: task.rootBaselineRunId,
          candidateRunId: newRunId,
          reqId: task.focusedReqId,
        });

        if (!matchesFourTuple({ ...task, candidateKey: resolvedKey }) || !session) {
          releaseIfUnused(newRunId, session);
          return;
        }

        const prevBaseRunId = session.baselineRunId;
        const prevCandRunId = session.candidateRunId;
        const hydratedSummary = unpackWorkbenchWireRunSummary(simRes.wireSummary, simRes.bundle);
        seedSummaryClocks(hydratedSummary);
        await warmInitialObservedClock(newRunId, hydratedSummary, simRes.bundle);

        if (!matchesFourTuple({ ...task, candidateKey: resolvedKey }) || !session) {
          releaseIfUnused(newRunId, session);
          return;
        }

        const resolvedCandidate: ResolvedExperiment = Object.freeze({
          identity: simRes.identity,
          input: task.candidateInput,
          deployment: hydratedSummary.deployment,
          summary: hydratedSummary,
          bundle: simRes.bundle,
        });

        const nextSession = buildSessionState({
          sessionId: session.sessionId,
          revision: session.revision,
          rootBaseline: session.rootBaseline,
          draft: session.draft,
          candidateKey: session.candidateKey,
          status: "ready",
          acceptedRiskKey: session.acceptedRiskKey,
          candidate: resolvedCandidate,
          candidateDeployment: hydratedSummary.deployment,
          comparison: cmpRes.ok && cmpRes.kind === "compare" ? cmpRes.report : null,
          errorMessage: null,
          gatewayPair: null,
          activeTrack: "b",
        });
        setSession(nextSession);

        releaseIfUnused(prevBaseRunId, nextSession);
        releaseIfUnused(prevCandRunId, nextSession);
      } catch (err) {
        if (matchesFourTuple(task) && session) {
          setSession(
            buildSessionState({
              sessionId: session.sessionId,
              revision: session.revision,
              rootBaseline: session.rootBaseline,
              draft: session.draft,
              candidateKey: session.candidateKey,
              status: "failed",
              acceptedRiskKey: session.acceptedRiskKey,
              candidate: null,
              candidateDeployment: session.candidateDeployment,
              comparison: null,
              errorMessage: err instanceof Error ? err.message : String(err),
              gatewayPair: null,
              activeTrack: "a",
            }),
          );
        }
      } finally {
        activeCandidateTask = null;
        pumpCandidateQueue();
      }
    })();
  }

  function commitCandidateOverrides(nextOverrides: WorkbenchConfigOverrides, nextRevision: number): void {
    if (!session) return;
    clearDebounce();

    const prevBaseRunId = session.baselineRunId;
    const prevCandidateRunId = session.candidateRunId;
    const rootBaseline = session.rootBaseline;
    const baseInput = rootBaseline.input;
    const candidateInput: WorkbenchDeploymentInput = Object.freeze({
      ...(baseInput.model ? { model: baseInput.model } : {}),
      ...(baseInput.scriptText !== undefined ? { scriptText: baseInput.scriptText } : {}),
      ...(baseInput.jobs ? { jobs: baseInput.jobs } : {}),
      overrides: Object.freeze({ ...nextOverrides }),
    });

    const evalDep = evaluateWorkbenchDeployment(candidateInput);
    const candidateKey = computeEffectiveInputKey(evalDep);
    const nextDraft: EditorDraft = Object.freeze({
      baseOverrides: session.draft.baseOverrides,
      committedOverrides: Object.freeze({ ...nextOverrides }),
      textFields: Object.freeze({}),
      invalidFields: Object.freeze({}),
    });

    // Rule 10: Semantic equivalence with root Baseline A revokes Candidate B & any gateway pair immediately!
    if (candidateKey === rootBaseline.identity.effectiveInputKey) {
      queuedCandidateTask = null;
      const nextSession = buildSessionState({
        sessionId: session.sessionId,
        revision: nextRevision,
        rootBaseline,
        draft: nextDraft,
        candidateKey: null,
        status: "ready",
        acceptedRiskKey: null,
        candidate: null,
        candidateDeployment: null,
        comparison: null,
        errorMessage: null,
        gatewayPair: null,
        activeTrack: "a",
      });
      setSession(nextSession);
      releaseIfUnused(prevBaseRunId, nextSession);
      releaseIfUnused(prevCandidateRunId, nextSession);
      return;
    }

    const nextAcceptedRiskKey = session.acceptedRiskKey === candidateKey ? session.acceptedRiskKey : null;
    const acceptRisk = nextAcceptedRiskKey === candidateKey;

    // Rule 7: Never allow old B or old gatewayAb to impersonate new B when blocked or awaiting risk opt-in!
    if (!evalDep.canSimulateLive && !(acceptRisk && evalDep.blockerKind === "tight-budget-risk")) {
      queuedCandidateTask = null;
      const isRisk = evalDep.canBoot && evalDep.blockerKind === "tight-budget-risk";
      const nextSession = buildSessionState({
        sessionId: session.sessionId,
        revision: nextRevision,
        rootBaseline,
        draft: nextDraft,
        candidateKey,
        status: isRisk ? "risk" : "blocked",
        acceptedRiskKey: nextAcceptedRiskKey,
        candidate: null,
        candidateDeployment: evalDep,
        comparison: null,
        errorMessage: evalDep.blockerHeadline,
        gatewayPair: null,
        activeTrack: "a",
      });
      setSession(nextSession);
      releaseIfUnused(prevBaseRunId, nextSession);
      releaseIfUnused(prevCandidateRunId, nextSession);
      return;
    }

    const nextSession = buildSessionState({
      sessionId: session.sessionId,
      revision: nextRevision,
      rootBaseline,
      draft: nextDraft,
      candidateKey,
      status: activeCandidateTask !== null ? "checking" : "simulating",
      acceptedRiskKey: nextAcceptedRiskKey,
      candidate: null,
      candidateDeployment: evalDep,
      comparison: null,
      errorMessage: null,
      gatewayPair: null,
      activeTrack: "a",
    });
    setSession(nextSession);
    releaseIfUnused(prevBaseRunId, nextSession);
    releaseIfUnused(prevCandidateRunId, nextSession);

    const rootPolicy = rootBaseline.deployment.effectiveConfig.pdGatewayPolicy ?? null;
    const candPolicy = evalDep.effectiveConfig.pdGatewayPolicy ?? null;
    const isGatewayPolicyComparison =
      evalDep.effectiveConfig.topology === "pd" && candPolicy !== null && candPolicy !== rootPolicy;
    const gatewayConfigKey = computeGatewayConfigKey(evalDep);

    // Rule 4: Single-flight + 1 latest queued slot (coalesces intermediate edits!)
    queuedCandidateTask = Object.freeze({
      sessionId: nextSession.sessionId,
      rootBaselineRunId: rootBaseline.identity.runId,
      revision: nextRevision,
      candidateKey,
      gatewayConfigKey,
      isGatewayPolicyComparison,
      candidateInput,
      acceptRisk,
      focusedReqId: focusedReqForCompare,
    });
    pumpCandidateQueue();
  }

  function resolveDraftOverrides(draft: EditorDraft): {
    readonly hasInvalid: boolean;
    readonly nextOverrides: WorkbenchConfigOverrides;
  } {
    const invalidEntries = Object.values(draft.invalidFields).filter((v) => Boolean(v));
    if (invalidEntries.length > 0) {
      return { hasInvalid: true, nextOverrides: draft.committedOverrides };
    }
    let acc = { ...draft.committedOverrides };
    for (const [fieldKey, raw] of Object.entries(draft.textFields) as [WorkbenchDraftField, string][]) {
      if (raw === undefined) continue;
      const parsed = parseWorkbenchDraftField(fieldKey, raw);
      if (!parsed.valid || !parsed.apply) {
        return { hasInvalid: true, nextOverrides: draft.committedOverrides };
      }
      acc = parsed.apply(acc);
    }
    return { hasInvalid: false, nextOverrides: acc };
  }

  async function openSession(
    baselineInput: WorkbenchDeploymentInput,
    openOpts?: { readonly acceptRisk?: boolean; readonly sessionId?: string },
  ): Promise<ExperimentSession> {
    clearDebounce();
    queuedCandidateTask = null;

    const prevRootId = session?.rootBaseline.identity.runId ?? null;
    const prevBaseId = session?.baselineRunId ?? null;
    const prevCandId = session?.candidateRunId ?? null;
    const sessionId = openOpts?.sessionId ?? `session-${nextSessionSeq++}`;
    const acceptRisk = Boolean(openOpts?.acceptRisk);
    const baseDep = evaluateWorkbenchDeployment(baselineInput);
    const baseKey = computeEffectiveInputKey(baseDep);
    const stubIdentity = buildStubIdentity(sessionId, 0, baseKey, "base");

    const res = await sendRpc({
      kind: "simulate",
      identity: stubIdentity,
      input: baselineInput,
      acceptRisk,
      roleTag: "baseline",
    });

    if (!res.ok || res.kind !== "simulate") {
      throw new Error(!res.ok ? res.error : "基准方案推演返回异常");
    }
    if (!res.simulated) {
      throw new Error(res.deployment.blockerHeadline ?? "基准方案未通过上卡或准入校验");
    }

    const hydratedSummary = unpackWorkbenchWireRunSummary(
      res.wireSummary,
      res.bundle,
      acceptRisk ? undefined : baseDep,
    );
    seedSummaryClocks(hydratedSummary);
    await warmInitialObservedClock(res.identity.runId, hydratedSummary, res.bundle);

    const frozenOverrides = Object.freeze({ ...(baselineInput.overrides ?? {}) });
    const baselineExp: ResolvedExperiment = Object.freeze({
      identity: res.identity,
      input: Object.freeze({
        ...baselineInput,
        overrides: frozenOverrides,
      }),
      deployment: hydratedSummary.deployment,
      summary: hydratedSummary,
      bundle: res.bundle,
    });

    const nextSession = buildSessionState({
      sessionId,
      revision: 0,
      rootBaseline: baselineExp,
      draft: Object.freeze({
        baseOverrides: frozenOverrides,
        committedOverrides: frozenOverrides,
        textFields: Object.freeze({}),
        invalidFields: Object.freeze({}),
      }),
      candidateKey: null,
      status: "ready",
      acceptedRiskKey: null,
      candidate: null,
      candidateDeployment: null,
      comparison: null,
      errorMessage: null,
      gatewayPair: null,
      activeTrack: "a",
    });

    setSession(nextSession);
    if (prevRootId && prevRootId !== res.identity.runId) releaseRemoteRun(prevRootId);
    if (prevBaseId && prevBaseId !== res.identity.runId && prevBaseId !== prevRootId) {
      releaseRemoteRun(prevBaseId);
    }
    if (prevCandId && prevCandId !== res.identity.runId) releaseRemoteRun(prevCandId);
    return nextSession;
  }

  function openSessionSyncIfReady(
    baselineInput: WorkbenchDeploymentInput,
    openOpts?: { readonly acceptRisk?: boolean; readonly sessionId?: string },
  ): ExperimentSession | null {
    if (!isKernelsLoaded()) return null;
    const acceptRisk = Boolean(openOpts?.acceptRisk);
    let baseDep = evaluateWorkbenchDeployment(baselineInput);
    if (
      acceptRisk &&
      baseDep.blockerKind === "tight-budget-risk" &&
      !baseDep.effectiveConfig.allowTightBudgetConditional
    ) {
      baseDep = evaluateWorkbenchDeployment({
        ...baselineInput,
        overrides: {
          ...baselineInput.overrides,
          allowTightBudgetConditional: true,
        },
      });
    }
    if (!baseDep.canSimulateLive) return null;

    clearDebounce();
    queuedCandidateTask = null;

    const sessionId = openOpts?.sessionId ?? `session-${nextSessionSeq++}`;
    const baseKey = computeEffectiveInputKey(baseDep);
    const identity = buildRunIdentity(baseDep, {
      sessionId,
      runId: `run:${sessionId}:base:r0:${baseKey.slice(4, 16)}`,
      revision: 0,
    });
    const run = runWorkbenchSimulationSync(baseDep);
    const ledger = getOrBuildWorkbenchV2Ledger(run, identity);
    const summary = buildWorkbenchRunSummary(ledger);
    seedSummaryClocks(summary);

    const frozenOverrides = Object.freeze({ ...(baselineInput.overrides ?? {}) });
    const baselineExp: ResolvedExperiment = Object.freeze({
      identity,
      input: Object.freeze({
        ...baselineInput,
        overrides: frozenOverrides,
      }),
      deployment: summary.deployment,
      summary,
      bundle: ledger.bundle,
    });

    const nextSession = buildSessionState({
      sessionId,
      revision: 0,
      rootBaseline: baselineExp,
      draft: Object.freeze({
        baseOverrides: frozenOverrides,
        committedOverrides: frozenOverrides,
        textFields: Object.freeze({}),
        invalidFields: Object.freeze({}),
      }),
      candidateKey: null,
      status: "ready",
      acceptedRiskKey: null,
      candidate: null,
      candidateDeployment: null,
      comparison: null,
      errorMessage: null,
      gatewayPair: null,
      activeTrack: "a",
    });

    setSession(nextSession);
    return nextSession;
  }

  function applyOverridesPatch(
    patch: Partial<WorkbenchConfigOverrides> | ((prev: WorkbenchConfigOverrides) => WorkbenchConfigOverrides),
    patchOpts?: { readonly debounceMs?: number },
  ): void {
    if (!session) return;
    const baseCommitted = session.draft.committedOverrides;
    const nextOverrides = typeof patch === "function" ? patch(baseCommitted) : { ...baseCommitted, ...patch };
    const nextRev = session.revision + 1;
    const delay = patchOpts?.debounceMs ?? 0;

    if (delay > 0) {
      clearDebounce();
      const prevBase = session.baselineRunId;
      const prevCand = session.candidateRunId;
      const nextSession = buildSessionState({
        sessionId: session.sessionId,
        revision: nextRev,
        rootBaseline: session.rootBaseline,
        draft: Object.freeze({
          baseOverrides: session.draft.baseOverrides,
          committedOverrides: Object.freeze({ ...nextOverrides }),
          textFields: Object.freeze({}),
          invalidFields: Object.freeze({}),
        }),
        candidateKey: null,
        status: "editing",
        acceptedRiskKey: session.acceptedRiskKey,
        candidate: null,
        candidateDeployment: session.candidateDeployment,
        comparison: null,
        errorMessage: null,
        gatewayPair: null,
        activeTrack: "a",
      });
      setSession(nextSession);
      releaseIfUnused(prevBase, nextSession);
      releaseIfUnused(prevCand, nextSession);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        if (session && session.revision === nextRev) {
          commitCandidateOverrides(nextOverrides, nextRev);
        }
      }, delay);
      return;
    }

    commitCandidateOverrides(nextOverrides, nextRev);
  }

  function updateDraftText(
    field: WorkbenchDraftField,
    rawText: string,
    draftOpts?: { readonly debounceMs?: number },
  ): void {
    if (!session) return;
    clearDebounce();
    queuedCandidateTask = null;

    const nextRev = session.revision + 1;
    const prevBase = session.baselineRunId;
    const prevCand = session.candidateRunId;
    const parsed = parseWorkbenchDraftField(field, rawText);
    const nextTextFields = Object.freeze({
      ...session.draft.textFields,
      [field]: rawText,
    });
    const mutableInvalid: Partial<Record<WorkbenchDraftField, string>> = {
      ...session.draft.invalidFields,
    };
    if (parsed.valid) {
      delete mutableInvalid[field];
    } else {
      mutableInvalid[field] = parsed.error ?? "输入无效";
    }
    const nextInvalidFields = Object.freeze(mutableInvalid);
    const hasAnyInvalid = Object.keys(nextInvalidFields).length > 0;

    const nextDraft: EditorDraft = Object.freeze({
      baseOverrides: session.draft.baseOverrides,
      committedOverrides: session.draft.committedOverrides,
      textFields: nextTextFields,
      invalidFields: nextInvalidFields,
    });

    const nextSession = buildSessionState({
      sessionId: session.sessionId,
      revision: nextRev,
      rootBaseline: session.rootBaseline,
      draft: nextDraft,
      candidateKey: null,
      status: hasAnyInvalid ? "invalid" : "editing",
      acceptedRiskKey: session.acceptedRiskKey,
      candidate: null,
      candidateDeployment: null,
      comparison: null,
      errorMessage: hasAnyInvalid ? (Object.values(nextInvalidFields)[0] ?? "输入无效") : null,
      gatewayPair: null,
      activeTrack: "a",
    });
    setSession(nextSession);
    releaseIfUnused(prevBase, nextSession);
    releaseIfUnused(prevCand, nextSession);

    if (!hasAnyInvalid) {
      const delay = draftOpts?.debounceMs ?? defaultTextDebounceMs;
      const { nextOverrides } = resolveDraftOverrides(nextDraft);
      if (delay <= 0) {
        commitCandidateOverrides(nextOverrides, nextRev);
      } else {
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          if (session && session.revision === nextRev) {
            commitCandidateOverrides(nextOverrides, nextRev);
          }
        }, delay);
      }
    }
  }

  function commitDraftNow(): void {
    if (!session) return;
    clearDebounce();
    const { hasInvalid, nextOverrides } = resolveDraftOverrides(session.draft);
    if (hasInvalid) return;
    if (Object.keys(session.draft.textFields).length === 0 && session.status !== "editing") return;
    commitCandidateOverrides(nextOverrides, session.revision + 1);
  }

  function revertDraft(): void {
    if (!session) return;
    clearDebounce();
    const restored = session.draft.committedOverrides;
    commitCandidateOverrides(restored, session.revision + 1);
  }

  function resetToBaseline(): void {
    if (!session) return;
    clearDebounce();
    commitCandidateOverrides(session.draft.baseOverrides, session.revision + 1);
  }

  function setActiveTrack(track: "a" | "b"): void {
    if (!session) return;
    const nextTrack: "a" | "b" =
      track === "b" && (session.candidate !== null || session.gatewayPair !== null) ? "b" : "a";
    if (nextTrack === session.activeTrack) return;
    setSession(
      buildSessionState({
        sessionId: session.sessionId,
        revision: session.revision,
        rootBaseline: session.rootBaseline,
        draft: session.draft,
        candidateKey: session.candidateKey,
        status: session.status,
        acceptedRiskKey: session.acceptedRiskKey,
        candidate: session.candidate,
        candidateDeployment: session.candidateDeployment,
        comparison: session.comparison,
        errorMessage: session.errorMessage,
        gatewayPair: session.gatewayPair ?? null,
        activeTrack: nextTrack,
      }),
    );
  }

  function acceptCandidateRisk(): void {
    if (!session || session.status !== "risk" || !session.candidateKey) return;
    const nextRev = session.revision + 1;
    const riskKey = session.candidateKey;
    setSession(
      buildSessionState({
        sessionId: session.sessionId,
        revision: nextRev,
        rootBaseline: session.rootBaseline,
        draft: session.draft,
        candidateKey: session.candidateKey,
        status: session.status,
        acceptedRiskKey: riskKey,
        candidate: session.candidate,
        candidateDeployment: session.candidateDeployment,
        comparison: session.comparison,
        errorMessage: session.errorMessage,
        gatewayPair: null,
        activeTrack: "a",
      }),
    );
    commitCandidateOverrides(session.draft.committedOverrides, nextRev);
  }

  function queryStageV2(
    track: "baseline" | "candidate" | "a" | "b",
    query: Omit<PlaybackQuery, "runId"> & { readonly runId?: string },
  ): StageSnapshotV2 | null {
    if (!session) return null;
    const exp = track === "candidate" || track === "b" ? session.abContext.b : session.abContext.a;
    if (!exp) return null;
    const playable = createPlayableSourceFromSummary(exp.summary, exp.bundle, (lane, stepIdx) =>
      lookupCachedClock(exp.identity.runId, lane, stepIdx),
    );
    return queryPlayableStageSnapshotV2(playable, query);
  }

  function ensureStepClockCompiled(
    runId: RunId,
    lane: LaneKey,
    stepIndex: number,
    clockOpts?: { readonly prefetchAdjacent?: boolean },
  ): Promise<CompiledStepClock | null> {
    const hit = lookupCachedClock(runId, lane, stepIndex);
    if (hit) return Promise.resolve(hit);

    const inflightKey = `${runId}|${laneKeyString(lane)}@${stepIndex}`;
    const existing = inflightClocks.get(inflightKey);
    if (existing) return existing;

    const p = sendRpc({
      kind: "compile-clock",
      runId,
      lane,
      stepIndex,
      ...(clockOpts?.prefetchAdjacent !== undefined
        ? { prefetchAdjacent: clockOpts.prefetchAdjacent }
        : { prefetchAdjacent: true }),
    })
      .then((res) => {
        if (!res.ok || res.kind !== "compile-clock") return null;
        for (const item of res.clocks) {
          cacheCompiledClock(runId, item.lane, item.stepIndex, item.clock);
        }
        return res.primary;
      })
      .finally(() => {
        inflightClocks.delete(inflightKey);
      });

    inflightClocks.set(inflightKey, p);
    return p;
  }

  async function recompareFocusedRequest(reqId: RequestId | null): Promise<ComparisonReportV2 | null> {
    focusedReqForCompare = reqId;
    if (!session || session.status !== "ready" || !session.candidateRunId || !session.candidateKey) {
      return null;
    }
    const guard = {
      sessionId: session.sessionId,
      rootBaselineRunId: session.rootBaseline.identity.runId,
      revision: session.revision,
      candidateKey: session.candidateKey,
    };
    const res = await sendRpc({
      kind: "compare",
      baselineRunId: session.baselineRunId,
      candidateRunId: session.candidateRunId,
      reqId,
    });
    if (!res.ok || res.kind !== "compare" || !matchesFourTuple(guard) || !session) {
      return null;
    }
    const updatedPair: Readonly<GatewayPair> | null = session.gatewayPair
      ? Object.freeze({ ...session.gatewayPair, comparison: res.report })
      : null;
    setSession(
      buildSessionState({
        sessionId: session.sessionId,
        revision: session.revision,
        rootBaseline: session.rootBaseline,
        draft: session.draft,
        candidateKey: session.candidateKey,
        status: session.status,
        acceptedRiskKey: session.acceptedRiskKey,
        candidate: session.candidate,
        candidateDeployment: session.candidateDeployment,
        comparison: res.report,
        errorMessage: session.errorMessage,
        gatewayPair: updatedPair,
        activeTrack: session.activeTrack,
      }),
    );
    return res.report;
  }

  async function requestGatewayAbComparison(abOpts?: {
    readonly apiReplicas?: number;
  }): Promise<PdGatewayAbReport | null> {
    if (!session || disposed) return null;
    const dep = session.candidateDeployment ?? session.rootBaseline.deployment;
    if (dep.effectiveConfig.topology !== "pd") return null;
    const guardRevision = session.revision;
    const guardSessionId = session.sessionId;
    const guardConfigKey = computeGatewayConfigKey(dep);
    const baseInput = session.rootBaseline.input;
    const input: WorkbenchDeploymentInput = Object.freeze({
      ...(baseInput.model ? { model: baseInput.model } : {}),
      ...(baseInput.scriptText !== undefined ? { scriptText: baseInput.scriptText } : {}),
      ...(baseInput.jobs ? { jobs: baseInput.jobs } : {}),
      overrides: Object.freeze({ ...session.draft.committedOverrides }),
    });
    const acceptRisk = session.acceptedRiskKey !== null && session.acceptedRiskKey === session.candidateKey;
    const res = await sendRpc({
      kind: "gateway-ab",
      identity: buildStubIdentity(guardSessionId, guardRevision, computeEffectiveInputKey(dep), "cand"),
      input,
      acceptRisk,
      ...(abOpts?.apiReplicas !== undefined ? { apiReplicas: abOpts.apiReplicas } : {}),
    });
    if (
      !res.ok ||
      res.kind !== "gateway-ab" ||
      !session ||
      session.sessionId !== guardSessionId ||
      session.revision !== guardRevision ||
      res.configKey !== guardConfigKey
    ) {
      if (res.ok && res.kind === "gateway-ab") {
        releaseIfUnused(res.proxyIdentity.runId, session);
        releaseIfUnused(res.motorIdentity.runId, session);
      }
      return null;
    }
    const proxySummary = unpackWorkbenchWireRunSummary(res.proxyWireSummary, res.proxyBundle);
    const motorSummary = unpackWorkbenchWireRunSummary(res.motorWireSummary, res.motorBundle);
    seedSummaryClocks(proxySummary);
    seedSummaryClocks(motorSummary);
    await Promise.all([
      warmInitialObservedClock(res.proxyIdentity.runId, proxySummary, res.proxyBundle),
      warmInitialObservedClock(res.motorIdentity.runId, motorSummary, res.motorBundle),
    ]);
    if (
      !session ||
      session.sessionId !== guardSessionId ||
      session.revision !== guardRevision ||
      res.configKey !== guardConfigKey
    ) {
      releaseIfUnused(res.proxyIdentity.runId, session);
      releaseIfUnused(res.motorIdentity.runId, session);
      return null;
    }
    const prevBaseRunId = session.baselineRunId;
    const prevCandRunId = session.candidateRunId;
    const proxyExp: ResolvedExperiment = Object.freeze({
      identity: res.proxyIdentity,
      input: res.proxyWireSummary.deploymentInput,
      deployment: proxySummary.deployment,
      summary: proxySummary,
      bundle: res.proxyBundle,
    });
    const motorExp: ResolvedExperiment = Object.freeze({
      identity: res.motorIdentity,
      input: res.motorWireSummary.deploymentInput,
      deployment: motorSummary.deployment,
      summary: motorSummary,
      bundle: res.motorBundle,
    });
    const gatewayPair: GatewayPair = Object.freeze({
      sessionId: guardSessionId,
      revision: guardRevision,
      configKey: res.configKey,
      topologySignature: res.topologySignature,
      a: proxyExp,
      b: motorExp,
      report: res.report,
      comparison: res.comparison,
      sharedPlaybackEndMs: res.sharedPlaybackEndMs,
    });
    const nextSession = buildSessionState({
      sessionId: session.sessionId,
      revision: session.revision,
      rootBaseline: session.rootBaseline,
      draft: session.draft,
      candidateKey: session.candidateKey,
      status: "ready",
      acceptedRiskKey: session.acceptedRiskKey,
      candidate: motorExp,
      candidateDeployment: session.candidateDeployment ?? motorExp.deployment,
      comparison: res.comparison,
      errorMessage: null,
      gatewayPair,
      activeTrack: session.draft.committedOverrides.pdGatewayPolicy === "round-robin-proxy" ? "a" : "b",
    });
    setSession(nextSession);
    releaseIfUnused(prevBaseRunId, nextSession);
    releaseIfUnused(prevCandRunId, nextSession);
    return res.report;
  }

  function dispose(): void {
    disposed = true;
    clearDebounce();
    queuedCandidateTask = null;
    activeCandidateTask = null;
    clockCachesByRun.clear();
    inflightClocks.clear();
    terminateWorkerWithError(new Error("WorkbenchSessionClient 已销毁"));
    setSession(null);
    listeners.clear();
  }

  return {
    getSession: () => session,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    openSession,
    openSessionSyncIfReady,
    applyOverridesPatch,
    updateDraftText,
    commitDraftNow,
    revertDraft,
    resetToBaseline,
    setActiveTrack,
    acceptCandidateRisk,
    queryStageV2,
    ensureStepClockCompiled,
    recompareFocusedRequest,
    requestGatewayAbComparison,
    getPipelineStats: () => ({
      hasWarmWorker: worker !== null,
      activeCandidateRevision: activeCandidateTask?.revision ?? null,
      queuedCandidateRevision: queuedCandidateTask?.revision ?? null,
      pendingRpcCount: pendingRpcs.size,
    }),
    isDisposed: () => disposed,
    dispose,
  };
}
