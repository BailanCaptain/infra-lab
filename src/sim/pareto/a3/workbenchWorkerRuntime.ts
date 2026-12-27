import { ensureKernelsLoaded } from "./kernels";
import type { CompiledStepClock } from "./stepLayerClock";
import { createStepTimeCache, type StepTimeCacheOptions } from "./stepTimeCache";
import { checkWorkbenchDeploymentBounds, evaluateWorkbenchDeployment } from "./trace/deploymentEvaluator";
import { compareWorkbenchRunsV2 } from "./trace/exportBuilder";
import { runWorkbenchSimulationSync } from "./trace/simulationRunner";
import type {
  WorkbenchDeploymentInput,
  WorkbenchDeploymentReport,
  WorkbenchSimulationRun,
} from "./trace/types";
import type {
  ComparisonReportV2,
  LaneKey,
  PdGatewayAbReport,
  PdGatewayPolicy,
  PlaybackIndexBundle,
  RequestId,
  RunId,
  RunIdentity,
  SimulationCommand,
} from "./workbenchContracts";
import { buildPdGatewayAbReport } from "./workbenchV2Compare";
import {
  buildRunIdentity,
  computeEffectiveInputKey,
  computeGatewayConfigKey,
  computeTopologySignature,
} from "./workbenchV2Deployment";
import {
  clonePlaybackIndexBundle,
  extractPlaybackBundleTransferables,
  getOrBuildWorkbenchV2Ledger,
  packWorkbenchWireRunSummary,
  type WorkbenchV2Ledger,
  type WorkbenchWireRunSummary,
} from "./workbenchV2Ledger";
import {
  SWEEP_ERROR_CODES,
  type SweepCommand,
  type SweepReply,
  TOTAL_SWEEP_POOL_CACHE_BYTES,
} from "./workbenchV25Contracts";
import {
  createSweepPointStore,
  hydratePoint,
  runPointAsync,
  SweepEngineError,
  type SweepPointStoreOptions,
} from "./workloadSweepEngine";

export interface WorkbenchWorkerRequest {
  readonly requestId: number;
  readonly command: SimulationCommand;
}

export interface CompiledClockSliceEntry {
  readonly lane: LaneKey;
  readonly stepIndex: number;
  readonly clock: CompiledStepClock;
}

export type WorkbenchWorkerResponse =
  | {
      readonly requestId: number;
      readonly kind: "evaluate";
      readonly ok: true;
      readonly identity: RunIdentity;
      readonly deployment: WorkbenchDeploymentReport;
    }
  | {
      readonly requestId: number;
      readonly kind: "simulate";
      readonly ok: true;
      readonly simulated: false;
      readonly identity: RunIdentity;
      readonly deployment: WorkbenchDeploymentReport;
    }
  | {
      readonly requestId: number;
      readonly kind: "simulate";
      readonly ok: true;
      readonly simulated: true;
      readonly identity: RunIdentity;
      readonly wireSummary: WorkbenchWireRunSummary;
      readonly bundle: PlaybackIndexBundle;
    }
  | {
      readonly requestId: number;
      readonly kind: "compile-clock";
      readonly ok: true;
      readonly runId: RunId;
      readonly primary: CompiledStepClock | null;
      readonly clocks: readonly CompiledClockSliceEntry[];
    }
  | {
      readonly requestId: number;
      readonly kind: "compare";
      readonly ok: true;
      readonly baselineRunId: RunId;
      readonly candidateRunId: RunId;
      readonly reqId: RequestId | null;
      readonly report: ComparisonReportV2;
    }
  | {
      readonly requestId: number;
      readonly kind: "release";
      readonly ok: true;
      readonly releasedRunId: RunId;
    }
  | {
      readonly requestId: number;
      readonly kind: "gateway-ab";
      readonly ok: true;
      readonly identity: RunIdentity;
      readonly configKey: string;
      readonly topologySignature: string;
      readonly sharedPlaybackEndMs: number;
      readonly proxyIdentity: RunIdentity;
      readonly proxyWireSummary: WorkbenchWireRunSummary;
      readonly proxyBundle: PlaybackIndexBundle;
      readonly motorIdentity: RunIdentity;
      readonly motorWireSummary: WorkbenchWireRunSummary;
      readonly motorBundle: PlaybackIndexBundle;
      readonly comparison: ComparisonReportV2;
      readonly report: PdGatewayAbReport;
    }
  | {
      readonly requestId: number;
      readonly kind: SimulationCommand["kind"];
      readonly ok: false;
      readonly error: string;
    };

interface ResidentRunEntry {
  readonly run: WorkbenchSimulationRun;
  readonly ledger: WorkbenchV2Ledger;
  lastAccessTick: number;
}

function evaluateWithRiskPolicy(
  input: WorkbenchDeploymentInput,
  acceptRisk: boolean,
): WorkbenchDeploymentReport {
  const initial = evaluateWorkbenchDeployment(input);
  if (
    acceptRisk &&
    initial.blockerKind === "tight-budget-risk" &&
    !initial.effectiveConfig.allowTightBudgetConditional
  ) {
    return evaluateWorkbenchDeployment({
      ...input,
      overrides: {
        ...input.overrides,
        allowTightBudgetConditional: true,
      },
    });
  }
  return initial;
}

export interface PdGatewayAbRuns {
  readonly proxyRun: WorkbenchSimulationRun;
  readonly motorRun: WorkbenchSimulationRun;
  readonly report: PdGatewayAbReport;
}

/**
 * Freeze workload / model / hardware / scheduler, then independently re-simulate
 * A = `round-robin-proxy` and B = `motor-kv-aware` (Round 2 §9.1). Requires loaded kernels.
 */
export function runPdGatewayAbComparisonSync(
  input: WorkbenchDeploymentInput,
  options?: { readonly acceptRisk?: boolean; readonly apiReplicas?: number },
): PdGatewayAbRuns {
  const runFor = (policy: PdGatewayPolicy): WorkbenchSimulationRun => {
    const deployment = evaluateWithRiskPolicy(
      {
        ...input,
        overrides: {
          ...input.overrides,
          topology: "pd",
          pdGatewayPolicy: policy,
          pdGatewayApiReplicas: Math.max(
            1,
            Math.floor(options?.apiReplicas ?? input.overrides?.pdGatewayApiReplicas ?? 1),
          ),
        },
      },
      options?.acceptRisk ?? false,
    );
    if (!deployment.canSimulateLive) {
      throw new Error(
        deployment.blockerHeadline ?? "当前 P/D 配置未通过启动或准入校验，无法执行网关 A/B 重算",
      );
    }
    return runWorkbenchSimulationSync(deployment);
  };
  const proxyRun = runFor("round-robin-proxy");
  const motorRun = runFor("motor-kv-aware");
  return { proxyRun, motorRun, report: buildPdGatewayAbReport(proxyRun, motorRun) };
}

export interface WorkbenchWorkerEngine {
  execute(req: WorkbenchWorkerRequest): Promise<{
    readonly response: WorkbenchWorkerResponse;
    readonly transfer: ArrayBuffer[];
  }>;
  hasResidentRun(runId: RunId): boolean;
  residentRunCount(): number;
}

export function createWorkbenchWorkerEngine(options?: {
  readonly maxUnpinnedRuns?: number;
}): WorkbenchWorkerEngine {
  const maxUnpinnedRuns = Math.max(1, options?.maxUnpinnedRuns ?? 2);
  const runs = new Map<RunId, ResidentRunEntry>();
  let pinnedBaselineId: RunId | null = null;
  let pinnedCandidateId: RunId | null = null;
  let pinnedGatewayAId: RunId | null = null;
  let pinnedGatewayBId: RunId | null = null;
  let accessTick = 1;

  function pruneUnpinned(): void {
    const unpinned: [RunId, ResidentRunEntry][] = [];
    for (const [id, entry] of runs) {
      if (
        id !== pinnedBaselineId &&
        id !== pinnedCandidateId &&
        id !== pinnedGatewayAId &&
        id !== pinnedGatewayBId
      ) {
        unpinned.push([id, entry]);
      }
    }
    if (unpinned.length <= maxUnpinnedRuns) return;
    unpinned.sort((a, b) => a[1].lastAccessTick - b[1].lastAccessTick);
    const toEvict = unpinned.length - maxUnpinnedRuns;
    for (let i = 0; i < toEvict; i++) {
      runs.delete(unpinned[i]![0]);
    }
  }

  async function execute(req: WorkbenchWorkerRequest): Promise<{
    readonly response: WorkbenchWorkerResponse;
    readonly transfer: ArrayBuffer[];
  }> {
    const { requestId, command } = req;
    try {
      switch (command.kind) {
        case "evaluate": {
          const deployment = evaluateWorkbenchDeployment(command.input);
          const identity = buildRunIdentity(deployment, {
            sessionId: command.identity.sessionId,
            runId: command.identity.runId,
            revision: command.identity.revision,
          });
          return {
            response: { requestId, kind: "evaluate", ok: true, identity, deployment },
            transfer: [],
          };
        }

        case "simulate": {
          await ensureKernelsLoaded();
          const deployment = evaluateWithRiskPolicy(command.input, command.acceptRisk);
          const effectiveKey = computeEffectiveInputKey(deployment);
          const identity = buildRunIdentity(deployment, {
            sessionId: command.identity.sessionId,
            runId:
              command.identity.runId ||
              `run:${command.identity.sessionId}:r${command.identity.revision}:${effectiveKey.slice(4, 16)}`,
            revision: command.identity.revision,
          });

          if (!deployment.canSimulateLive) {
            return {
              response: {
                requestId,
                kind: "simulate",
                ok: true,
                simulated: false,
                identity,
                deployment,
              },
              transfer: [],
            };
          }

          const run = runWorkbenchSimulationSync(deployment);
          const ledger = getOrBuildWorkbenchV2Ledger(run, identity);
          runs.set(identity.runId, {
            run,
            ledger,
            lastAccessTick: accessTick++,
          });
          if (command.roleTag === "baseline") {
            pinnedBaselineId = identity.runId;
          } else if (command.roleTag === "candidate") {
            pinnedCandidateId = identity.runId;
          }
          pruneUnpinned();

          const wireSummary = packWorkbenchWireRunSummary(ledger, command.input, command.acceptRisk);
          const bundle = clonePlaybackIndexBundle(ledger.bundle);
          const transfer = extractPlaybackBundleTransferables(bundle);
          return {
            response: {
              requestId,
              kind: "simulate",
              ok: true,
              simulated: true,
              identity,
              wireSummary,
              bundle,
            },
            transfer,
          };
        }

        case "compile-clock": {
          const entry = runs.get(command.runId);
          if (!entry) {
            return {
              response: {
                requestId,
                kind: "compile-clock",
                ok: false,
                error: `未找到驻留推演实例 (${command.runId})`,
              },
              transfer: [],
            };
          }
          entry.lastAccessTick = accessTick++;
          const clocks: CompiledClockSliceEntry[] = [];
          const primary = entry.ledger.compileLaneStepClock(command.lane, command.stepIndex);
          if (primary) {
            clocks.push({ lane: command.lane, stepIndex: command.stepIndex, clock: primary });
          }
          if (command.prefetchAdjacent) {
            for (const adj of [command.stepIndex - 1, command.stepIndex + 1]) {
              if (adj < 0) continue;
              const adjClock = entry.ledger.compileLaneStepClock(command.lane, adj);
              if (adjClock) {
                clocks.push({ lane: command.lane, stepIndex: adj, clock: adjClock });
              }
            }
          }
          return {
            response: {
              requestId,
              kind: "compile-clock",
              ok: true,
              runId: command.runId,
              primary,
              clocks: Object.freeze(clocks),
            },
            transfer: [],
          };
        }

        case "compare": {
          const baseEntry = runs.get(command.baselineRunId);
          const candEntry = runs.get(command.candidateRunId);
          if (!baseEntry || !candEntry) {
            return {
              response: {
                requestId,
                kind: "compare",
                ok: false,
                error: `对比所需驻留运行不存在 (A=${command.baselineRunId}, B=${command.candidateRunId})`,
              },
              transfer: [],
            };
          }
          baseEntry.lastAccessTick = accessTick++;
          candEntry.lastAccessTick = accessTick++;
          const report = compareWorkbenchRunsV2(
            baseEntry.run,
            candEntry.run,
            command.reqId !== null ? { focusedReqId: command.reqId } : undefined,
          );
          return {
            response: {
              requestId,
              kind: "compare",
              ok: true,
              baselineRunId: command.baselineRunId,
              candidateRunId: command.candidateRunId,
              reqId: command.reqId,
              report,
            },
            transfer: [],
          };
        }

        case "release": {
          runs.delete(command.runId);
          if (pinnedBaselineId === command.runId) pinnedBaselineId = null;
          if (pinnedCandidateId === command.runId) pinnedCandidateId = null;
          if (pinnedGatewayAId === command.runId) pinnedGatewayAId = null;
          if (pinnedGatewayBId === command.runId) pinnedGatewayBId = null;
          return {
            response: {
              requestId,
              kind: "release",
              ok: true,
              releasedRunId: command.runId,
            },
            transfer: [],
          };
        }

        case "gateway-ab": {
          await ensureKernelsLoaded();
          const apiReplicas = Math.max(
            1,
            Math.floor(command.apiReplicas ?? command.input.overrides?.pdGatewayApiReplicas ?? 1),
          );
          const { proxyRun, motorRun, report } = runPdGatewayAbComparisonSync(command.input, {
            acceptRisk: command.acceptRisk,
            apiReplicas,
          });
          const proxyInput: WorkbenchDeploymentInput = Object.freeze({
            ...command.input,
            overrides: Object.freeze({
              ...command.input.overrides,
              topology: "pd",
              pdGatewayPolicy: "round-robin-proxy",
              pdGatewayApiReplicas: apiReplicas,
            }),
          });
          const motorInput: WorkbenchDeploymentInput = Object.freeze({
            ...command.input,
            overrides: Object.freeze({
              ...command.input.overrides,
              topology: "pd",
              pdGatewayPolicy: "motor-kv-aware",
              pdGatewayApiReplicas: apiReplicas,
            }),
          });
          const proxyEffKey = computeEffectiveInputKey(proxyRun.deployment);
          const motorEffKey = computeEffectiveInputKey(motorRun.deployment);
          const proxyIdentity = buildRunIdentity(proxyRun.deployment, {
            sessionId: command.identity.sessionId,
            runId: `run:${command.identity.sessionId}:gw-a:r${command.identity.revision}:${proxyEffKey.slice(4, 16)}`,
            revision: command.identity.revision,
          });
          const motorIdentity = buildRunIdentity(motorRun.deployment, {
            sessionId: command.identity.sessionId,
            runId: `run:${command.identity.sessionId}:gw-b:r${command.identity.revision}:${motorEffKey.slice(4, 16)}`,
            revision: command.identity.revision,
          });
          const proxyLedger = getOrBuildWorkbenchV2Ledger(proxyRun, proxyIdentity);
          const motorLedger = getOrBuildWorkbenchV2Ledger(motorRun, motorIdentity);
          runs.set(proxyIdentity.runId, {
            run: proxyRun,
            ledger: proxyLedger,
            lastAccessTick: accessTick++,
          });
          runs.set(motorIdentity.runId, {
            run: motorRun,
            ledger: motorLedger,
            lastAccessTick: accessTick++,
          });
          pinnedGatewayAId = proxyIdentity.runId;
          pinnedGatewayBId = motorIdentity.runId;
          pruneUnpinned();

          const comparison = compareWorkbenchRunsV2(proxyRun, motorRun);
          const proxyWireSummary = packWorkbenchWireRunSummary(proxyLedger, proxyInput, command.acceptRisk);
          const motorWireSummary = packWorkbenchWireRunSummary(motorLedger, motorInput, command.acceptRisk);
          const proxyBundle = clonePlaybackIndexBundle(proxyLedger.bundle);
          const motorBundle = clonePlaybackIndexBundle(motorLedger.bundle);
          const transfer = [
            ...extractPlaybackBundleTransferables(proxyBundle),
            ...extractPlaybackBundleTransferables(motorBundle),
          ];
          const configKey = computeGatewayConfigKey(proxyRun.deployment);
          const topologySignature = computeTopologySignature(proxyRun.deployment.effectiveConfig);
          const sharedPlaybackEndMs = Math.max(proxyRun.playbackEndMs, motorRun.playbackEndMs);
          return {
            response: {
              requestId,
              kind: "gateway-ab",
              ok: true,
              identity: command.identity,
              configKey,
              topologySignature,
              sharedPlaybackEndMs,
              proxyIdentity,
              proxyWireSummary,
              proxyBundle,
              motorIdentity,
              motorWireSummary,
              motorBundle,
              comparison,
              report,
            },
            transfer,
          };
        }
      }
    } catch (err) {
      return {
        response: {
          requestId,
          kind: command.kind,
          ok: false,
          error: err instanceof Error ? err.message : "推演后台线程执行失败",
        },
        transfer: [],
      };
    }
  }

  return {
    execute,
    hasResidentRun: (runId) => runs.has(runId),
    residentRunCount: () => runs.size,
  };
}

/* ==========================================================================
   V25 Independent Sweep Worker Runtime Engine (§4.1 & §4.4)
   Pure TypeScript: zero DOM / Worker / MessageChannel globals.
   ========================================================================== */

export { TOTAL_SWEEP_POOL_CACHE_BYTES };

export interface WorkerCacheQuota {
  readonly poolSize: number;
  readonly totalBudgetBytes: number;
  readonly perWorkerTotalBytes: number;
  readonly maxLedgerBytes: number;
  readonly maxStepTimeBytes: number;
  readonly maxSummaryBytes: number;
}

/**
 * Split the cross-worker 128 MiB cache budget (§4.4 / P2-08) proportionally across `poolSize`
 * workers while preserving the 64 : 48 : 16 (ledger : stepTime : summary) ratio.
 */
export function computePerWorkerCacheQuota(
  poolSize: number,
  totalBudgetBytes = TOTAL_SWEEP_POOL_CACHE_BYTES,
): WorkerCacheQuota {
  const safePoolSize = Math.max(1, Math.floor(poolSize));
  const safeTotal = Math.max(4 * 1024 * 1024, Math.floor(totalBudgetBytes));
  const perWorkerTotalBytes = Math.floor(safeTotal / safePoolSize);
  const maxLedgerBytes = Math.max(1024 * 1024, Math.floor(perWorkerTotalBytes * 0.5));
  const maxStepTimeBytes = Math.max(1024 * 1024, Math.floor(perWorkerTotalBytes * 0.375));
  const maxSummaryBytes = Math.max(256 * 1024, perWorkerTotalBytes - maxLedgerBytes - maxStepTimeBytes);
  return Object.freeze({
    poolSize: safePoolSize,
    totalBudgetBytes: safeTotal,
    perWorkerTotalBytes,
    maxLedgerBytes,
    maxStepTimeBytes,
    maxSummaryBytes,
  });
}

export type SweepWorkerInboundMessage =
  | SweepCommand
  | {
      readonly type: "configure";
      readonly maxLedgerBytes?: number;
      readonly maxStepTimeBytes?: number;
      readonly maxSummaryBytes?: number;
    }
  | {
      readonly type: "fetch-bundle";
      readonly requestId: number;
      readonly ledgerKey: string;
    }
  | {
      readonly type: "compile-clock";
      readonly requestId: number;
      readonly ledgerKey: string;
      readonly lane: LaneKey;
      readonly stepIndex: number;
      readonly prefetchAdjacent?: boolean;
      readonly prefetchForward?: number;
    };

export type SweepWorkerOutboundMessage =
  | SweepReply
  | {
      readonly type: "bundle";
      readonly requestId: number;
      readonly ok: true;
      readonly ledgerKey: string;
      readonly runId: RunId;
      readonly wireSummary: WorkbenchWireRunSummary;
      readonly bundle: PlaybackIndexBundle;
    }
  | {
      readonly type: "bundle";
      readonly requestId: number;
      readonly ok: false;
      readonly ledgerKey: string;
      readonly code: string;
      readonly message: string;
    }
  | {
      readonly type: "compiled-clock";
      readonly requestId: number;
      readonly ok: true;
      readonly ledgerKey: string;
      readonly runId: RunId;
      readonly primary: CompiledStepClock | null;
      readonly clocks: readonly CompiledClockSliceEntry[];
    }
  | {
      readonly type: "compiled-clock";
      readonly requestId: number;
      readonly ok: false;
      readonly ledgerKey: string;
      readonly message: string;
    };

export interface SweepWorkerEngineOptions {
  readonly stepTimeCacheOptions?: StepTimeCacheOptions;
  readonly pointStoreOptions?: SweepPointStoreOptions;
  readonly yieldToEventLoop?: () => Promise<void>;
  readonly yieldEverySteps?: number;
  readonly yieldEveryMs?: number;
  readonly nowMs?: () => number;
}

export interface SweepWorkerEngine {
  handleMessage(
    message: SweepWorkerInboundMessage,
    emit: (msg: SweepWorkerOutboundMessage, transfer?: ArrayBuffer[]) => void,
  ): Promise<void>;
  getCacheStats(): {
    readonly stepTime: ReturnType<ReturnType<typeof createStepTimeCache>["getStats"]>;
    readonly pointStore: ReturnType<ReturnType<typeof createSweepPointStore>["stats"]>;
  };
  clearAll(): void;
}

export function createSweepWorkerEngine(options?: SweepWorkerEngineOptions): SweepWorkerEngine {
  let stepTimeCache = createStepTimeCache(options?.stepTimeCacheOptions);
  const store = createSweepPointStore(options?.pointStoreOptions);
  const cancelledJobs = new Set<string>();
  const jobSideMap = new Map<string, "A" | "B">();

  const jobKey = (jobId: string, revision: number): string => `${jobId}@${revision}`;

  function pruneCancelledKeys(): void {
    if (cancelledJobs.size > 256) {
      const iter = cancelledJobs.values();
      for (let i = 0; i < 128; i++) {
        const k = iter.next().value;
        if (k !== undefined) cancelledJobs.delete(k);
      }
    }
  }

  async function handleMessage(
    message: SweepWorkerInboundMessage,
    emit: (msg: SweepWorkerOutboundMessage, transfer?: ArrayBuffer[]) => void,
  ): Promise<void> {
    if (message.type === "configure") {
      if (message.maxLedgerBytes !== undefined || message.maxSummaryBytes !== undefined) {
        store.setBudgets({
          ...(message.maxLedgerBytes !== undefined ? { maxLedgerBytes: message.maxLedgerBytes } : {}),
          ...(message.maxSummaryBytes !== undefined ? { maxSummaryBytes: message.maxSummaryBytes } : {}),
        });
      }
      if (
        message.maxStepTimeBytes !== undefined &&
        Number.isFinite(message.maxStepTimeBytes) &&
        stepTimeCache.getStats().maxBytes !== Math.floor(message.maxStepTimeBytes)
      ) {
        stepTimeCache = createStepTimeCache({
          ...options?.stepTimeCacheOptions,
          maxBytes: Math.max(1024 * 1024, Math.floor(message.maxStepTimeBytes)),
        });
      }
      return;
    }

    if (message.type === "cancel") {
      cancelledJobs.add(jobKey(message.jobId, message.revision));
      pruneCancelledKeys();
      return;
    }

    if (message.type === "release") {
      // Unpin heavy hydrated ledger priority while retaining lightweight summary & recipe (P2-08).
      store.unpinAll(message.pointId);
      return;
    }

    if (message.type === "fetch-bundle") {
      const rec = store.getByLedgerKey(message.ledgerKey);
      if (!rec || !rec.hydrated) {
        emit({
          type: "bundle",
          requestId: message.requestId,
          ok: false,
          ledgerKey: message.ledgerKey,
          code: SWEEP_ERROR_CODES.LEDGER_MISMATCH,
          message: `未找到已水合的账本 (${message.ledgerKey})`,
        });
        return;
      }
      const clonedBundle = clonePlaybackIndexBundle(rec.hydrated.ledger.bundle);
      const transfer = extractPlaybackBundleTransferables(clonedBundle);
      emit(
        {
          type: "bundle",
          requestId: message.requestId,
          ok: true,
          ledgerKey: message.ledgerKey,
          runId: rec.point.runId,
          wireSummary: rec.hydrated.wireSummary,
          bundle: clonedBundle,
        },
        transfer,
      );
      return;
    }

    if (message.type === "compile-clock") {
      const rec = store.getByLedgerKey(message.ledgerKey);
      if (!rec || !rec.hydrated) {
        emit({
          type: "compiled-clock",
          requestId: message.requestId,
          ok: false,
          ledgerKey: message.ledgerKey,
          message: `未找到已水合的账本 (${message.ledgerKey})`,
        });
        return;
      }
      const clocks: CompiledClockSliceEntry[] = [];
      const seenSteps = new Set<number>([message.stepIndex]);
      const primary = rec.hydrated.ledger.compileLaneStepClock(message.lane, message.stepIndex);
      if (primary) {
        clocks.push({ lane: message.lane, stepIndex: message.stepIndex, clock: primary });
      }
      if (message.prefetchAdjacent) {
        for (const adj of [message.stepIndex - 1, message.stepIndex + 1]) {
          if (adj < 0 || seenSteps.has(adj)) continue;
          seenSteps.add(adj);
          const adjClock = rec.hydrated.ledger.compileLaneStepClock(message.lane, adj);
          if (adjClock) {
            clocks.push({ lane: message.lane, stepIndex: adj, clock: adjClock });
          }
        }
      }
      const forwardCount = Math.max(0, Math.min(64, Math.trunc(message.prefetchForward ?? 0)));
      if (forwardCount > 0) {
        for (let offset = 1; offset <= forwardCount; offset++) {
          const targetStep = message.stepIndex + offset;
          if (seenSteps.has(targetStep)) continue;
          seenSteps.add(targetStep);
          const fwdClock = rec.hydrated.ledger.compileLaneStepClock(message.lane, targetStep);
          if (fwdClock) {
            clocks.push({ lane: message.lane, stepIndex: targetStep, clock: fwdClock });
          }
        }
      }
      emit({
        type: "compiled-clock",
        requestId: message.requestId,
        ok: true,
        ledgerKey: message.ledgerKey,
        runId: rec.point.runId,
        primary,
        clocks: Object.freeze(clocks),
      });
      return;
    }

    if (message.type === "hydrate") {
      const key = jobKey(message.jobId, message.revision);
      const rec = store.get(message.pointId);
      const side = rec?.point.side ?? jobSideMap.get(key) ?? "A";
      try {
        await ensureKernelsLoaded();
        const hydrated = hydratePoint(message.pointId, {
          store,
          revision: message.revision,
        });
        store.pin(message.pointId);
        emit({
          type: "ready",
          jobId: message.jobId,
          revision: message.revision,
          side: hydrated.point.side,
          pointId: hydrated.pointId,
          runId: hydrated.runId,
          ledgerKey: hydrated.ledgerKey,
        });
      } catch (err) {
        const code = err instanceof SweepEngineError ? err.code : SWEEP_ERROR_CODES.INTERNAL_ERROR;
        emit({
          type: "error",
          jobId: message.jobId,
          revision: message.revision,
          side,
          pointId: message.pointId,
          code,
          message: err instanceof Error ? err.message : "账本水合失败",
        });
      }
      return;
    }

    if (message.type === "start") {
      const { input } = message;
      const key = jobKey(input.jobId, input.revision);
      jobSideMap.set(key, input.side);

      if (!Array.isArray(input.axes) || input.axes.length === 0) {
        emit({
          type: "error",
          jobId: input.jobId,
          revision: input.revision,
          side: input.side,
          pointId: null,
          code: SWEEP_ERROR_CODES.INVALID_INPUT,
          message: "扫描轴列表不能为空",
        });
        emit({
          type: "done",
          jobId: input.jobId,
          revision: input.revision,
          side: input.side,
          finished: 0,
        });
        return;
      }

      const boundsError = checkWorkbenchDeploymentBounds(input.deployment);
      if (boundsError) {
        emit({
          type: "error",
          jobId: input.jobId,
          revision: input.revision,
          side: input.side,
          pointId: null,
          code: SWEEP_ERROR_CODES.INVALID_INPUT,
          message: boundsError,
        });
        emit({
          type: "done",
          jobId: input.jobId,
          revision: input.revision,
          side: input.side,
          finished: 0,
        });
        return;
      }

      const isCancelled = () => cancelledJobs.has(key);
      let finished = 0;

      // Evaluate deployment once for shared closed/open/trace axes when shapes match.
      let sharedDeployment: WorkbenchDeploymentReport | undefined;
      try {
        const previewJobs =
          input.tier === "preview" && input.jobs.length > 72 ? input.jobs.slice(0, 72) : input.jobs;
        if (previewJobs.length > 0 && input.axes.every((a) => a.kind !== "isolatedSingleReq")) {
          const sharedOverrides =
            input.acceptTightBudgetRisk && !input.deployment.overrides?.allowTightBudgetConditional
              ? { ...input.deployment.overrides, allowTightBudgetConditional: true }
              : input.deployment.overrides;
          sharedDeployment = evaluateWorkbenchDeployment({
            ...input.deployment,
            ...(sharedOverrides ? { overrides: sharedOverrides } : {}),
            jobs: previewJobs,
          });
        }
      } catch {
        // Defer exact validation error to per-axis `runPointAsync`.
        sharedDeployment = undefined;
      }

      for (const axis of input.axes) {
        if (isCancelled()) {
          emit({
            type: "cancelled",
            jobId: input.jobId,
            revision: input.revision,
            side: input.side,
            finished,
          });
          return;
        }
        try {
          const result = await runPointAsync(input, axis, {
            stepTimeCache,
            store,
            ...(sharedDeployment && axis.kind !== "isolatedSingleReq"
              ? { preEvaluatedDeployment: sharedDeployment }
              : {}),
            ...(options?.yieldToEventLoop ? { yieldToEventLoop: options.yieldToEventLoop } : {}),
            isCancelled,
            ...(options?.yieldEverySteps !== undefined ? { yieldEverySteps: options.yieldEverySteps } : {}),
            ...(options?.yieldEveryMs !== undefined ? { yieldEveryMs: options.yieldEveryMs } : {}),
            ...(options?.nowMs ? { nowMs: options.nowMs } : {}),
          });
          if (isCancelled()) {
            emit({
              type: "cancelled",
              jobId: input.jobId,
              revision: input.revision,
              side: input.side,
              finished,
            });
            return;
          }
          finished++;
          emit({
            type: "point",
            jobId: input.jobId,
            revision: input.revision,
            side: input.side,
            point: result.point,
            summary: result.summary,
          });
        } catch (err) {
          if (err instanceof SweepEngineError && err.code === SWEEP_ERROR_CODES.CANCELLED) {
            emit({
              type: "cancelled",
              jobId: input.jobId,
              revision: input.revision,
              side: input.side,
              finished,
            });
            return;
          }
          const code = err instanceof SweepEngineError ? err.code : SWEEP_ERROR_CODES.INTERNAL_ERROR;
          const pointId = err instanceof SweepEngineError ? err.pointId : null;
          emit({
            type: "error",
            jobId: input.jobId,
            revision: input.revision,
            side: input.side,
            pointId,
            code,
            message: err instanceof Error ? err.message : "单点扫描执行异常",
          });
        }
      }

      if (isCancelled()) {
        emit({
          type: "cancelled",
          jobId: input.jobId,
          revision: input.revision,
          side: input.side,
          finished,
        });
        return;
      }

      emit({
        type: "done",
        jobId: input.jobId,
        revision: input.revision,
        side: input.side,
        finished,
      });
    }
  }

  return {
    handleMessage,
    getCacheStats: () => ({
      stepTime: stepTimeCache.getStats(),
      pointStore: store.stats(),
    }),
    clearAll: () => {
      cancelledJobs.clear();
      jobSideMap.clear();
      stepTimeCache.clear();
      store.clear();
    },
  };
}
