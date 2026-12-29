import { pdClusterTotals } from "../../modelspec/pdDeployCalculator";
import { evaluateColocatedPhysics, evaluateDisaggregatedPdPhysics } from "../latencyPhysics";
import {
  diagnoseClockSupport,
  type Execution,
  snapshotExecution,
  unsupportedExecution,
} from "./clockSupport";
import { createMixedInstanceStepper, describe, type Job, limitsFromPlan, sortedPercentile } from "./events";
import { ensureKernelsLoaded, isKernelsLoaded, kernelRevision } from "./kernels";
import { createMixedFleetStepper } from "./mixedFleetStepper";
import type { PdGatewayConfig } from "./pdEvents";
import { preparePullPlan } from "./pullPlan";
import { createStepTimeCache, type StepTimeCache } from "./stepTimeCache";
import { evaluateWorkbenchDeployment } from "./trace/deploymentEvaluator";
import { runWorkbenchSimulationSync } from "./trace/simulationRunner";
import { shortRequestFirstBlocker } from "./trace/srfConstraints";
import type {
  WorkbenchDeploymentInput,
  WorkbenchDeploymentReport,
  WorkbenchSimulationRun,
} from "./trace/types";
import type { PlaybackIndexBundle, RunId, RunIdentity, WorkbenchRunSummary } from "./workbenchContracts";
import {
  buildRunIdentity,
  computeEffectiveInputKey,
  computeWorkloadIdentityKey,
  fnv1a64Hex,
} from "./workbenchV2Deployment";
import {
  buildWorkbenchRunSummary,
  clonePlaybackIndexBundle,
  getOrBuildWorkbenchV2Ledger,
  packWorkbenchWireRunSummary,
  type WorkbenchV2Ledger,
  type WorkbenchWireRunSummary,
} from "./workbenchV2Ledger";
import {
  type Axis,
  CORE_SWEEP_CONCURRENCY_ORDER,
  createEmptySweepPointSummary,
  type Evidence,
  formatAxisKey,
  type LengthPairV25,
  type LoadPoint,
  type Slo,
  SWEEP_ERROR_CODES,
  type SweepInput,
  type SweepPointSummary,
  type SweepSeriesIdentity,
} from "./workbenchV25Contracts";

export const SWEEP_PRNG_VERSION = "xorshift32-v1" as const;
export const SWEEP_PREVIEW_MAX_REQUESTS = 72;
export const DEFAULT_COOPERATIVE_YIELD_STEPS = 64;
export const DEFAULT_COOPERATIVE_YIELD_MS = 4;
export const DEFAULT_LEDGER_CACHE_MAX_BYTES = 64 * 1024 * 1024; // 64 MiB (§4.4)
export const DEFAULT_SUMMARY_CACHE_MAX_BYTES = 16 * 1024 * 1024; // 16 MiB (§4.4)

export type SweepErrorCode = (typeof SWEEP_ERROR_CODES)[keyof typeof SWEEP_ERROR_CODES];

export class SweepEngineError extends Error {
  readonly code: SweepErrorCode;
  readonly pointId: string | null;

  constructor(code: SweepErrorCode, message: string, pointId: string | null = null) {
    super(message);
    this.name = "SweepEngineError";
    this.code = code;
    this.pointId = pointId;
  }
}

export type SweepJobWithSource = Job & { readonly sourceKey: string };

export interface BuiltSweepSchedule {
  readonly axis: Axis;
  readonly axisKey: string;
  readonly jobs: readonly SweepJobWithSource[];
  readonly scheduledArrivalsMs: Float64Array;
  readonly clientConcurrency: number;
  readonly reachedTargetConcurrency: boolean;
  readonly prngVersion: typeof SWEEP_PRNG_VERSION | null;
  readonly unitIntervals: Float64Array | null;
  readonly warnings: readonly string[];
}

export type CapabilityResolution =
  | { readonly kind: "sim"; readonly reasons: readonly string[]; readonly conditional: boolean }
  | {
      readonly kind: "physics";
      readonly reasons: readonly string[];
      readonly conditional: boolean;
      readonly representative?: LengthPairV25;
    }
  | {
      readonly kind: "blocked";
      readonly reasons: readonly string[];
      readonly conditional: false;
    }
  | {
      readonly kind: "requiresConsent";
      readonly assumptions: readonly string[];
      readonly reasons: readonly string[];
      readonly conditional: false;
    }
  | {
      readonly kind: "unsupported";
      readonly reasons: readonly string[];
      readonly conditional: boolean;
    };

export interface ResolveCapabilityOptions extends Execution {
  readonly acceptTightBudgetRisk?: boolean;
  readonly execution?: Execution;
}

export interface SweepRequestOutcome {
  readonly id: number;
  readonly sourceKey: string;
  readonly scheduledMs: number;
  readonly arrivalMs: number;
  readonly clientWaitMs: number;
  readonly startMs: number;
  readonly firstMs: number;
  readonly endMs: number;
  readonly ttftMs: number;
  readonly tpotMs: number | null;
  readonly e2elMs: number;
  readonly maxItlMs: number | null;
  readonly preemptions: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly passedSlo: boolean;
  readonly excludedFromSlo: boolean;
}

export interface OpenLoopDispatchStats {
  readonly clientThrottled: boolean;
  readonly maxClientBacklog: number;
  readonly achievedSendRateReqPerSec: number | null;
  readonly scheduledArrivalsMs: Float64Array;
  readonly actualSentMs: Float64Array;
}

export interface SweepPointVerificationDigest {
  readonly requestCount: number;
  readonly totalOutputTokens: number;
  readonly elapsedMs: number;
  readonly firstArrivalMs: number;
  readonly playbackEndMs: number;
  readonly outputTokPerSec: number;
  readonly preemptions: number;
  readonly peakBlocks: number;
  readonly perRequestChecksums: readonly {
    readonly id: number;
    readonly arrivalMs: number;
    readonly firstMs: number;
    readonly endMs: number;
    readonly preemptions: number;
  }[];
}

export interface SweepPointRecipe {
  readonly experimentId: string;
  readonly side: SweepInput["side"];
  readonly deploymentInput: WorkbenchDeploymentInput;
  readonly jobs: readonly SweepJobWithSource[];
  readonly axis: Axis;
  readonly clientConcurrency: number;
  readonly seed: number;
  readonly tier: SweepInput["tier"];
  readonly execution: Execution;
  readonly conditional: boolean;
  readonly slo: Slo;
  readonly configKey: string;
  readonly workloadKey: string;
  readonly runKey: string;
}

export interface SweepPointResult {
  readonly point: LoadPoint;
  readonly summary: SweepPointSummary;
  readonly capability: CapabilityResolution;
  readonly requestResults: readonly SweepRequestOutcome[];
  readonly openLoopStats: OpenLoopDispatchStats | null;
  readonly warnings: readonly string[];
  readonly checksum: SweepPointVerificationDigest | null;
}

export interface HydratedPointResult {
  readonly point: LoadPoint;
  readonly pointId: string;
  readonly runId: RunId;
  readonly ledgerKey: string;
  readonly run: WorkbenchSimulationRun;
  readonly ledger: WorkbenchV2Ledger;
  readonly summary: WorkbenchRunSummary;
  readonly wireSummary: WorkbenchWireRunSummary;
  readonly bundle: PlaybackIndexBundle;
}

export interface RunPointOptions {
  readonly stepTimeCache?: StepTimeCache;
  readonly store?: SweepPointStore;
  readonly execution?: Execution;
  readonly preEvaluatedDeployment?: WorkbenchDeploymentReport;
}

export interface RunPointCooperativeOptions extends RunPointOptions {
  readonly yieldToEventLoop?: () => Promise<void>;
  readonly isCancelled?: () => boolean;
  readonly yieldEverySteps?: number;
  readonly yieldEveryMs?: number;
  readonly nowMs?: () => number;
}

/* ==========================================================================
   1. Deterministic xorshift32-v1 PRNG & Gamma(k, scale) Inter-arrival (§4.2)
   ========================================================================== */

export interface Xorshift32Prng {
  readonly version: typeof SWEEP_PRNG_VERSION;
  nextUint32(): number;
  nextUniform(): number;
  nextNormalCosine(): number;
  nextGammaUnitScale(shape: number): number;
}

/**
 * Fixed `xorshift32-v1` PRNG (§4.2):
 * non-zero uint32 seed -> `<< 13`, `>>> 17`, `<< 5` XOR chain -> uint32,
 * uniform `(state + 0.5) / 2^32`, Box–Muller cosine branch (discarding sine),
 * and Gamma(k, 1) via `-log(1-u)` (k=1), Marsaglia–Tsang (k>1), or `Gamma(k+1,1) * u^(1/k)` (k<1).
 */
export function createXorshift32(seed: number): Xorshift32Prng {
  if (!Number.isSafeInteger(seed) || seed <= 0 || seed > 0xffffffff) {
    throw new SweepEngineError(
      SWEEP_ERROR_CODES.INVALID_INPUT,
      `开环随机种子必须为非零 uint32（收到 ${String(seed)}）`,
    );
  }
  let state = seed >>> 0;

  function nextUint32(): number {
    let x = state;
    x = (x ^ ((x << 13) >>> 0)) >>> 0;
    x = (x ^ (x >>> 17)) >>> 0;
    x = (x ^ ((x << 5) >>> 0)) >>> 0;
    state = x >>> 0;
    return state;
  }

  function nextUniform(): number {
    return (nextUint32() + 0.5) / 4294967296;
  }

  function nextNormalCosine(): number {
    const u1 = nextUniform();
    const u2 = nextUniform();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }

  function sampleGammaGt1(k: number): number {
    const d = k - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let z = nextNormalCosine();
      let v = 1 + c * z;
      while (v <= 0) {
        z = nextNormalCosine();
        v = 1 + c * z;
      }
      v = v * v * v;
      const u = nextUniform();
      const z2 = z * z;
      if (u < 1 - 0.0331 * z2 * z2) {
        return d * v;
      }
      if (Math.log(u) < 0.5 * z2 + d * (1 - v + Math.log(v))) {
        return d * v;
      }
    }
  }

  function nextGammaUnitScale(shape: number): number {
    if (!Number.isFinite(shape) || shape <= 0) {
      throw new SweepEngineError(
        SWEEP_ERROR_CODES.INVALID_INPUT,
        `Gamma 形状参数 burstiness 必须为正有限数（收到 ${String(shape)}）`,
      );
    }
    if (shape === 1) {
      return -Math.log(1 - nextUniform());
    }
    if (shape > 1) {
      return sampleGammaGt1(shape);
    }
    const g = sampleGammaGt1(shape + 1);
    const u = nextUniform();
    return g * u ** (1 / shape);
  }

  return {
    version: SWEEP_PRNG_VERSION,
    nextUint32,
    nextUniform,
    nextNormalCosine,
    nextGammaUnitScale,
  };
}

const unitIntervalCache = new Map<string, Float64Array>();
const MAX_UNIT_INTERVAL_CACHE = 32;

export function generateUnitRateGammaIntervals(
  seed: number,
  burstiness: number,
  requestCount: number,
): Float64Array {
  if (!Number.isSafeInteger(requestCount) || requestCount < 1) {
    throw new SweepEngineError(
      SWEEP_ERROR_CODES.INVALID_INPUT,
      `开环请求数必须为正整数（收到 ${String(requestCount)}）`,
    );
  }
  const cacheKey = `${seed}|${burstiness.toString()}|${requestCount}`;
  const cached = unitIntervalCache.get(cacheKey);
  if (cached) {
    unitIntervalCache.delete(cacheKey);
    unitIntervalCache.set(cacheKey, cached);
    return cached;
  }
  const prng = createXorshift32(seed);
  const intervals = new Float64Array(Math.max(0, requestCount - 1));
  for (let i = 0; i < intervals.length; i++) {
    intervals[i] = prng.nextGammaUnitScale(burstiness);
  }
  if (unitIntervalCache.size >= MAX_UNIT_INTERVAL_CACHE) {
    const oldest = unitIntervalCache.keys().next().value;
    if (oldest !== undefined) unitIntervalCache.delete(oldest);
  }
  unitIntervalCache.set(cacheKey, intervals);
  return intervals;
}

/* ==========================================================================
   2. Schedule Construction, Axis Priority Ordering & Canonical Identity Keys
   ========================================================================== */

function validateJobEntry(job: SweepJobWithSource, index: number): void {
  if (!job || typeof job !== "object") {
    throw new SweepEngineError(SWEEP_ERROR_CODES.INVALID_INPUT, `第 ${index} 条请求为空`);
  }
  const { arrivalMs, input, output, cachedTokens = 0 } = job;
  if (!Number.isFinite(arrivalMs) || arrivalMs < 0) {
    throw new SweepEngineError(
      SWEEP_ERROR_CODES.INVALID_INPUT,
      `第 ${index} 条请求到达时刻无效 (${String(arrivalMs)})`,
    );
  }
  if (!Number.isSafeInteger(input) || input < 1) {
    throw new SweepEngineError(
      SWEEP_ERROR_CODES.INVALID_INPUT,
      `第 ${index} 条请求输入长度无效 (${String(input)})`,
    );
  }
  if (!Number.isSafeInteger(output) || output < 1) {
    throw new SweepEngineError(
      SWEEP_ERROR_CODES.INVALID_INPUT,
      `第 ${index} 条请求输出长度无效 (${String(output)})`,
    );
  }
  if (!Number.isSafeInteger(cachedTokens) || cachedTokens < 0 || cachedTokens >= input) {
    throw new SweepEngineError(
      SWEEP_ERROR_CODES.INVALID_INPUT,
      `第 ${index} 条请求前缀缓存长度无效 (${String(cachedTokens)})`,
    );
  }
  if (typeof job.sourceKey !== "string" || job.sourceKey.length === 0) {
    throw new SweepEngineError(SWEEP_ERROR_CODES.INVALID_INPUT, `第 ${index} 条请求缺少稳定 sourceKey`);
  }
}

export function buildSchedule(
  input: Pick<SweepInput, "jobs" | "seed" | "tier">,
  axis: Axis,
): BuiltSweepSchedule {
  if (!Array.isArray(input.jobs) || input.jobs.length === 0) {
    throw new SweepEngineError(SWEEP_ERROR_CODES.INVALID_INPUT, "工作负载请求序列不能为空");
  }
  for (let i = 0; i < input.jobs.length; i++) {
    validateJobEntry(input.jobs[i]!, i);
  }

  const axisKey = formatAxisKey(axis);
  const warnings: string[] = [];

  switch (axis.kind) {
    case "closed": {
      if (!Number.isSafeInteger(axis.concurrency) || axis.concurrency < 1) {
        throw new SweepEngineError(
          SWEEP_ERROR_CODES.INVALID_INPUT,
          `闭环并发度 C 必须为正整数（收到 ${String(axis.concurrency)}）`,
        );
      }
      const sourceSlice =
        input.tier === "preview" && input.jobs.length > SWEEP_PREVIEW_MAX_REQUESTS
          ? input.jobs.slice(0, SWEEP_PREVIEW_MAX_REQUESTS)
          : input.jobs;
      const arrivals = new Float64Array(sourceSlice.length);
      const jobs: SweepJobWithSource[] = sourceSlice.map((j) =>
        Object.freeze({
          arrivalMs: 0,
          input: j.input,
          output: j.output,
          ...(j.cachedTokens !== undefined ? { cachedTokens: j.cachedTokens } : {}),
          sourceKey: j.sourceKey,
        }),
      );
      const reachedTargetConcurrency = jobs.length >= axis.concurrency;
      if (!reachedTargetConcurrency) {
        warnings.push(
          `样本数 N=${jobs.length} 小于目标并发 C=${axis.concurrency}（未达到目标），不参与容量拐点结论`,
        );
      }
      return Object.freeze({
        axis,
        axisKey,
        jobs: Object.freeze(jobs),
        scheduledArrivalsMs: arrivals,
        clientConcurrency: axis.concurrency,
        reachedTargetConcurrency,
        prngVersion: null,
        unitIntervals: null,
        warnings: Object.freeze(warnings),
      });
    }

    case "open": {
      if (!Number.isFinite(axis.rate) || axis.rate <= 0) {
        throw new SweepEngineError(
          SWEEP_ERROR_CODES.INVALID_INPUT,
          `开环到达率 λ 必须为正有限数（收到 ${String(axis.rate)}）`,
        );
      }
      if (!Number.isFinite(axis.burstiness) || axis.burstiness <= 0) {
        throw new SweepEngineError(
          SWEEP_ERROR_CODES.INVALID_INPUT,
          `开环突发系数 burstiness 必须为正有限数（收到 ${String(axis.burstiness)}）`,
        );
      }
      if (axis.clientCap !== null && (!Number.isSafeInteger(axis.clientCap) || axis.clientCap < 1)) {
        throw new SweepEngineError(
          SWEEP_ERROR_CODES.INVALID_INPUT,
          `开环客户端并发上限 clientCap 必须为正整数或 null（收到 ${String(axis.clientCap)}）`,
        );
      }
      const sourceSlice =
        input.tier === "preview" && input.jobs.length > SWEEP_PREVIEW_MAX_REQUESTS
          ? input.jobs.slice(0, SWEEP_PREVIEW_MAX_REQUESTS)
          : input.jobs;
      const unitIntervals = generateUnitRateGammaIntervals(input.seed, axis.burstiness, sourceSlice.length);
      const scaleMs = 1000 / (axis.rate * axis.burstiness);
      const arrivals = new Float64Array(sourceSlice.length);
      arrivals[0] = 0;
      for (let i = 1; i < sourceSlice.length; i++) {
        arrivals[i] = arrivals[i - 1]! + unitIntervals[i - 1]! * scaleMs;
        if (!Number.isFinite(arrivals[i])) {
          throw new SweepEngineError(SWEEP_ERROR_CODES.INVALID_INPUT, `开环到达时刻在第 ${i} 条请求溢出`);
        }
      }
      const jobs: SweepJobWithSource[] = sourceSlice.map((j, i) =>
        Object.freeze({
          arrivalMs: arrivals[i]!,
          input: j.input,
          output: j.output,
          ...(j.cachedTokens !== undefined ? { cachedTokens: j.cachedTokens } : {}),
          sourceKey: j.sourceKey,
        }),
      );
      return Object.freeze({
        axis,
        axisKey,
        jobs: Object.freeze(jobs),
        scheduledArrivalsMs: arrivals,
        clientConcurrency: axis.clientCap ?? jobs.length,
        reachedTargetConcurrency: true,
        prngVersion: SWEEP_PRNG_VERSION,
        unitIntervals,
        warnings: Object.freeze(warnings),
      });
    }

    case "trace": {
      if (typeof axis.traceKey !== "string" || axis.traceKey.trim().length === 0) {
        throw new SweepEngineError(SWEEP_ERROR_CODES.INVALID_INPUT, "固定轨迹模式缺少有效 traceKey");
      }
      const arrivals = new Float64Array(input.jobs.length);
      const jobs: SweepJobWithSource[] = input.jobs.map((j, i) => {
        arrivals[i] = j.arrivalMs;
        return Object.freeze({
          arrivalMs: j.arrivalMs,
          input: j.input,
          output: j.output,
          ...(j.cachedTokens !== undefined ? { cachedTokens: j.cachedTokens } : {}),
          sourceKey: j.sourceKey,
        });
      });
      return Object.freeze({
        axis,
        axisKey,
        jobs: Object.freeze(jobs),
        scheduledArrivalsMs: arrivals,
        clientConcurrency: jobs.length,
        reachedTargetConcurrency: true,
        prngVersion: null,
        unitIntervals: null,
        warnings: Object.freeze(warnings),
      });
    }

    case "isolatedSingleReq": {
      if (typeof axis.sourceRunId !== "string" || axis.sourceRunId.trim().length === 0) {
        throw new SweepEngineError(
          SWEEP_ERROR_CODES.INVALID_INPUT,
          "单请求独占重跑缺少有效的父运行标识 sourceRunId",
        );
      }
      if (!Number.isSafeInteger(axis.sourceReqId) || axis.sourceReqId < 0) {
        throw new SweepEngineError(
          SWEEP_ERROR_CODES.INVALID_INPUT,
          `单请求独占重跑请求编号无效：sourceReqId=${String(axis.sourceReqId)}`,
        );
      }
      let src: SweepJobWithSource;
      if (axis.sourceKey !== undefined) {
        if (typeof axis.sourceKey !== "string" || axis.sourceKey.trim().length === 0) {
          throw new SweepEngineError(
            SWEEP_ERROR_CODES.INVALID_INPUT,
            `单请求独占重跑 sourceKey 无效 (${String(axis.sourceKey)})`,
          );
        }
        const indexed = axis.sourceReqId < input.jobs.length ? input.jobs[axis.sourceReqId] : undefined;
        const found =
          indexed && indexed.sourceKey === axis.sourceKey
            ? indexed
            : input.jobs.find((j) => j.sourceKey === axis.sourceKey);
        if (!found) {
          throw new SweepEngineError(
            SWEEP_ERROR_CODES.INVALID_INPUT,
            `单请求独占重跑未找到匹配 sourceKey=${axis.sourceKey} 的目标请求（总数=${input.jobs.length}）`,
          );
        }
        src = found;
      } else {
        if (axis.sourceReqId >= input.jobs.length) {
          throw new SweepEngineError(
            SWEEP_ERROR_CODES.INVALID_INPUT,
            `单请求独占重跑索引越界：sourceReqId=${String(axis.sourceReqId)}，总数=${input.jobs.length}`,
          );
        }
        src = input.jobs[axis.sourceReqId]!;
      }
      const arrivals = new Float64Array(1);
      arrivals[0] = 0;
      const singleJob: SweepJobWithSource = Object.freeze({
        arrivalMs: 0,
        input: src.input,
        output: src.output,
        ...(src.cachedTokens !== undefined ? { cachedTokens: src.cachedTokens } : {}),
        sourceKey: src.sourceKey,
      });
      return Object.freeze({
        axis,
        axisKey,
        jobs: Object.freeze([singleJob]),
        scheduledArrivalsMs: arrivals,
        clientConcurrency: 1,
        reachedTargetConcurrency: true,
        prngVersion: null,
        unitIntervals: null,
        warnings: Object.freeze(warnings),
      });
    }
  }
}

/**
 * Reorder sweep axes so user-locked priority axis runs first, followed by core closed-loop
 * points `[1, 4, 16, 32, 24, 2, 8, 12, 48, 64]` (§4.2 & §4.4), preserving relative order
 * for all remaining axes.
 */
export function orderSweepAxes(axes: readonly Axis[], priorityAxis?: Axis | null): readonly Axis[] {
  const priorityKey = priorityAxis ? formatAxisKey(priorityAxis) : null;
  const rankMap = new Map<number, number>(CORE_SWEEP_CONCURRENCY_ORDER.map((c, idx) => [c, idx]));
  return [...axes]
    .map((axis, idx) => {
      const key = formatAxisKey(axis);
      const isPriority = priorityKey !== null && key === priorityKey ? 0 : 1;
      const coreRank =
        axis.kind === "closed"
          ? (rankMap.get(axis.concurrency) ?? CORE_SWEEP_CONCURRENCY_ORDER.length + idx)
          : CORE_SWEEP_CONCURRENCY_ORDER.length + idx;
      return { axis, isPriority, coreRank, idx };
    })
    .sort((a, b) => a.isPriority - b.isPriority || a.coreRank - b.coreRank || a.idx - b.idx)
    .map((x) => x.axis);
}

export function computeSweepConfigKey(
  deployment: WorkbenchDeploymentReport,
  execution: Execution = {},
): string {
  const exec = snapshotExecution(execution);
  const eff = computeEffectiveInputKey({
    model: deployment.model,
    effectiveConfig: deployment.effectiveConfig,
    jobs: [],
    kvCapacity: deployment.kvCapacity,
  });
  return `cfg:${fnv1a64Hex(`${eff}|${JSON.stringify(exec)}`)}`;
}

function buildSweepCohortPayload(
  schedule: BuiltSweepSchedule,
  tier: SweepInput["tier"],
  seed: number,
): string {
  // Ordered request cohort identity: sourceKey, input/output lengths, and cache condition.
  // Deliberately EXCLUDES varying sweep axis values (C or λ) and λ-scaled arrival times so all
  // points in the same sweep cohort share one identical `workloadKey` / `cohortKey` (P1-02).
  const cohortParts = new Array<string>(schedule.jobs.length);
  for (let i = 0; i < schedule.jobs.length; i++) {
    const j = schedule.jobs[i]!;
    cohortParts[i] = `${j.sourceKey}\0${j.input},${j.output},${j.cachedTokens ?? 0}`;
  }
  const cohortSig = fnv1a64Hex(cohortParts.join(";"));
  const axis = schedule.axis;
  switch (axis.kind) {
    case "closed":
      return `closed|${tier}|n=${schedule.jobs.length}|${cohortSig}`;
    case "open":
      return `open|${tier}|seed=${seed}|b=${axis.burstiness.toString()}|cap=${axis.clientCap === null ? "null" : axis.clientCap}|n=${schedule.jobs.length}|${cohortSig}`;
    case "trace": {
      const traceArrivals = computeWorkloadIdentityKey(schedule.jobs);
      return `trace|${tier}|k=${axis.traceKey}|${traceArrivals}|${cohortSig}`;
    }
    case "isolatedSingleReq":
      return `isolated|${tier}|run=${axis.sourceRunId}|req=${axis.sourceReqId}|sk=${axis.sourceKey ?? ""}|${cohortSig}`;
  }
}

export function computeSweepCohortKey(
  schedule: BuiltSweepSchedule,
  tier: SweepInput["tier"],
  seed: number,
): string {
  return `coh:${fnv1a64Hex(buildSweepCohortPayload(schedule, tier, seed))}`;
}

export function computeSweepWorkloadKey(
  schedule: BuiltSweepSchedule,
  tier: SweepInput["tier"],
  seed: number,
): string {
  return `wl:${fnv1a64Hex(buildSweepCohortPayload(schedule, tier, seed))}`;
}

export function computeSweepSloKey(slo: Slo): string {
  return fnv1a64Hex(
    JSON.stringify([
      slo.ttftMs,
      slo.tpotMs,
      slo.e2elMs,
      slo.maxItlMs,
      slo.singleToken,
      slo.requireUntruncated,
    ]),
  );
}

export function computeSweepSeriesKey(identity: SweepSeriesIdentity): string {
  return `ser:${fnv1a64Hex(
    JSON.stringify([
      identity.side,
      identity.configKey,
      identity.cohortKey,
      identity.axisKind,
      identity.evidenceKind,
      identity.conditional,
      identity.tier,
      identity.windowKey,
      identity.clockRevision,
      identity.sloKey,
      identity.seed ?? null,
      identity.burstiness ?? null,
      identity.clientCap ?? null,
    ]),
  )}`;
}

export function computeSweepRunKey(
  configKey: string,
  workloadKey: string,
  conditional: boolean,
  axisKey = "",
): string {
  return `rk:${fnv1a64Hex(`${configKey}|${workloadKey}|${axisKey}|${kernelRevision}|${conditional ? "cond" : "std"}`)}`;
}

export function computeSweepPointId(
  experimentId: string,
  side: SweepInput["side"],
  axis: Axis,
  tier: SweepInput["tier"],
  runKey: string,
): string {
  return `pt:${experimentId}:${side}:${formatAxisKey(axis)}:${tier}:${runKey}`;
}

export function computeSweepReportKey(pointId: string, slo: Slo): string {
  return `rpt:${pointId}:slo=${computeSweepSloKey(slo)}`;
}

/* ==========================================================================
   3. Capability Resolution (§4.3), Physics Fallback & SLO Summary
   ========================================================================== */

function isDeploymentReportObj(
  x: WorkbenchDeploymentReport | WorkbenchDeploymentInput,
): x is WorkbenchDeploymentReport {
  return "primaryPlan" in x && "effectiveConfig" in x;
}

function extractExecutionFromCapabilityOptions(options?: ResolveCapabilityOptions): Execution {
  if (!options) return {};
  if (options.execution) return options.execution;
  const exec: Execution = {};
  if (options.useProxies !== undefined) exec.useProxies = options.useProxies;
  if (options.prequeue !== undefined) exec.prequeue = options.prequeue;
  if (options.graphPadding !== undefined) exec.graphPadding = options.graphPadding;
  if (options.reserveFullInput !== undefined) exec.reserveFullInput = options.reserveFullInput;
  if (options.flashComm1 !== undefined) exec.flashComm1 = options.flashComm1;
  if (options.fusedMc2 !== undefined) exec.fusedMc2 = options.fusedMc2;
  return exec;
}

/**
 * Discriminated capability gate executed strictly BEFORE running any curve or point (§4.3, P1-11):
 * 1) `blocked`: hard q1Fit / q2Capacity / crossPoolChecks / workload-fit blockers (always blocked)
 * 2) `requiresConsent`: tight-budget OOM risk without explicit consent (lists assumptions, never faked as physics)
 * 3) `sim`: passes `limitsFromPlan`, `unsupportedExecution`, `diagnoseClockSupport`, and PD connector checks
 *    (`conditional: true` when tight-budget risk was explicitly accepted)
 * 4) `physics` (closed axis only, with representative median length pair) or `unsupported` (open/trace/isolated without operator clock)
 */
export function resolveCapability(
  deploymentOrInput: WorkbenchDeploymentReport | WorkbenchDeploymentInput,
  axis: Axis,
  options?: ResolveCapabilityOptions,
): CapabilityResolution {
  const deployment = isDeploymentReportObj(deploymentOrInput)
    ? deploymentOrInput
    : evaluateWorkbenchDeployment(deploymentOrInput);
  const exec = snapshotExecution(extractExecutionFromCapabilityOptions(options));
  const cfg = deployment.effectiveConfig;
  const pPlan = deployment.primaryPlan;
  const dPlan = deployment.decodePlan;
  const pdPlan = deployment.pdPlan;
  const pQ2 = pPlan.fourQuestions.q2Capacity;
  const dQ2 = dPlan?.fourQuestions.q2Capacity;

  // Step 1: Hard structural / capacity / cross-pool / workload blockers
  const blockerReasons: string[] = [];

  if (
    cfg.visibleDevices &&
    cfg.visibleDevices.length <
      Math.min(pPlan.placement.perNode, cfg.tpSize * cfg.dpSize * cfg.ppSize * cfg.pcpSize)
  ) {
    blockerReasons.push(
      `可见逻辑设备不足：ASCEND_RT_VISIBLE_DEVICES 仅声明 ${cfg.visibleDevices.length} 个，少于并行需求`,
    );
  }

  if (pPlan.fourQuestions.q1Fit.verdict === "blocked") {
    for (const b of pPlan.fourQuestions.q1Fit.blockers) {
      blockerReasons.push(`${b.title}：${b.message}`);
    }
    if (pPlan.fourQuestions.q1Fit.blockers.length === 0) {
      blockerReasons.push("部署结构或并行切分未通过 q1Fit 硬校验");
    }
  }
  if (dPlan && dPlan.fourQuestions.q1Fit.verdict === "blocked") {
    for (const b of dPlan.fourQuestions.q1Fit.blockers) {
      blockerReasons.push(`D 池 ${b.title}：${b.message}`);
    }
  }
  if (pdPlan && pdPlan.crossPoolChecks.verdict === "blocked") {
    for (const f of pdPlan.crossPoolChecks.findings) {
      if (f.severity === "error") blockerReasons.push(`跨池校验 ${f.title}：${f.message}`);
    }
    if (!blockerReasons.length) {
      blockerReasons.push("P/D 跨池一致性约束未通过校验");
    }
  }

  const isHardOom = (status: typeof pQ2.oomStatus | undefined): boolean =>
    status === "weights_exceed_budget" ||
    status === "weights_plus_activation_exceed_budget" ||
    status === "non_kv_exceeds_budget" ||
    status === "insufficient_for_single_max_len_seq";

  if (isHardOom(pQ2.oomStatus)) {
    blockerReasons.push(
      deployment.blockerHeadline ??
        `显存/KV 准入硬阻断 (${pQ2.oomStatus})：单条满上下文需 ${pQ2.blocksPerMaxSeq} 块，可用 ${pQ2.usableBlocksPoint} 块`,
    );
  }
  if (dQ2 && isHardOom(dQ2.oomStatus)) {
    blockerReasons.push(
      `D 池显存/KV 准入硬阻断 (${dQ2.oomStatus})：单条满上下文需 ${dQ2.blocksPerMaxSeq} 块，可用 ${dQ2.usableBlocksPoint} 块`,
    );
  }

  // Workload length & boundary checks
  if (pdPlan) {
    const badCheck = deployment.pdBoundaryChecks.find((c) => !c.valid);
    if (badCheck) {
      blockerReasons.push(badCheck.reason ?? "请求超出 P/D 跨池上下文或 KV 块边界");
    }
  } else {
    if (deployment.kvCapacity.longestJobTokens > cfg.maxModelLen) {
      blockerReasons.push(
        `最长请求需 ${deployment.kvCapacity.longestJobTokens} Token，超过 max-model-len (${cfg.maxModelLen})`,
      );
    } else if (
      pQ2.usableBlocksPoint > 0 &&
      deployment.kvCapacity.blocksNeededForLongestJob > pQ2.usableBlocksPoint
    ) {
      blockerReasons.push(
        `最长请求需 ${deployment.kvCapacity.blocksNeededForLongestJob} 个 KV 块，超过单通道可用 ${pQ2.usableBlocksPoint} 块`,
      );
    }
  }

  const srfBlocker = shortRequestFirstBlocker(cfg);
  if (srfBlocker) blockerReasons.push(srfBlocker);

  const unsupportedSupport =
    (deployment.ascendSupport?.primary?.unsupported ? deployment.ascendSupport.primary : null) ??
    (deployment.ascendSupport?.decode?.unsupported ? deployment.ascendSupport.decode : null);
  if (unsupportedSupport) {
    blockerReasons.push(
      deployment.blockerHeadline ??
        `vLLM-Ascend ${unsupportedSupport.version} 官方支持矩阵在 ${unsupportedSupport.hardware} 上标示不支持当前组合`,
    );
  }

  if (blockerReasons.length > 0) {
    return Object.freeze({
      kind: "blocked" as const,
      reasons: Object.freeze([...new Set(blockerReasons)]),
      conditional: false as const,
    });
  }

  // Step 2: Tight-budget risk requires explicit conditional consent before running sim or physics
  const isTight = pQ2.oomStatus === "tight_budget_oom_risk" || dQ2?.oomStatus === "tight_budget_oom_risk";
  const acceptedTight = Boolean(cfg.allowTightBudgetConditional || options?.acceptTightBudgetRisk);
  if (isTight && !acceptedTight) {
    const assumptions: string[] = [];
    if (pQ2.oomStatus === "tight_budget_oom_risk") {
      assumptions.push(
        `点估可用 KV ${pQ2.usableBlocksPoint} 块（估算区间 ${pQ2.usableBlocksRange[0]}–${pQ2.usableBlocksRange[1]} 块），满上下文需求 ${pQ2.blocksPerMaxSeq} 块；下界低于需求，需假设实际运行时显存占用不突破点估`,
      );
    }
    if (dQ2 && dQ2.oomStatus === "tight_budget_oom_risk") {
      assumptions.push(
        `D 池点估可用 KV ${dQ2.usableBlocksPoint} 块（估算区间 ${dQ2.usableBlocksRange[0]}–${dQ2.usableBlocksRange[1]} 块），满上下文需求 ${dQ2.blocksPerMaxSeq} 块；需假设 D 池实际显存占用不突破点估`,
      );
    }
    assumptions.push("显式确认后将以条件仿真模式运行，结果须标注条件前提，且不能保证实机不触发 OOM");
    const frozenAssumptions = Object.freeze([...new Set(assumptions)]);
    return Object.freeze({
      kind: "requiresConsent" as const,
      assumptions: frozenAssumptions,
      reasons: frozenAssumptions,
      conditional: false as const,
    });
  }

  const conditional = Boolean(isTight && acceptedTight);
  const evidenceMode = conditional ? ("conditional" as const) : undefined;

  // Step 3: Discrete-event simulator eligibility
  const simReasons: string[] = [];
  const checkPoolSim = (plan: typeof pPlan, tag: string) => {
    const diag = diagnoseClockSupport(plan);
    if (diag) simReasons.push(tag ? `${tag}${diag.summary}` : diag.summary);
    const execErr = unsupportedExecution(plan, exec);
    if (execErr) simReasons.push(tag ? `${tag}${execErr}` : execErr);
    try {
      limitsFromPlan(plan, evidenceMode);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "不满足离散事件仿真前提";
      if (!simReasons.some((r) => r.includes(msg))) {
        simReasons.push(tag ? `${tag}${msg}` : msg);
      }
    }
  };

  const unsupportedConnectorBlockers = (cfg.exportBlockReasons ?? []).filter((r) =>
    r.includes("不支持的 P/D KV 连接器"),
  );
  for (const reason of unsupportedConnectorBlockers) {
    if (!simReasons.includes(reason)) simReasons.push(reason);
  }

  if (pdPlan && dPlan) {
    checkPoolSim(pPlan, "P 池：");
    checkPoolSim(dPlan, "D 池：");
    if (pdPlan.connector !== "MooncakeConnectorV1") {
      simReasons.push(`P/D 连接器 ${pdPlan.connector} 尚未覆盖离散事件拉取仿真`);
    }
    if (!Number.isFinite(cfg.payloadGiBps) || cfg.payloadGiBps <= 0) {
      simReasons.push("跨池传输带宽无效");
    }
  } else {
    checkPoolSim(pPlan, "");
  }

  if (simReasons.length === 0) {
    return Object.freeze({
      kind: "sim" as const,
      reasons: Object.freeze([]),
      conditional,
    });
  }

  // Step 4: Physics estimation (closed axis only) vs unsupported (open/trace/isolated)
  const dedupedReasons = Object.freeze([...new Set(simReasons)]);
  if (axis.kind === "closed") {
    const rep = deployment.jobs.length > 0 ? selectRepresentativeMedianPair(deployment.jobs) : null;
    return Object.freeze({
      kind: "physics" as const,
      reasons: dedupedReasons,
      conditional,
      ...(rep
        ? {
            representative: Object.freeze({
              inputLen: rep.inputLen,
              outputLen: rep.outputLen,
            }),
          }
        : {}),
    });
  }
  return Object.freeze({
    kind: "unsupported" as const,
    reasons: Object.freeze([
      ...dedupedReasons,
      "当前部署缺少算子步时钟，无法对开环/轨迹/独占模式执行离散事件仿真（禁止拿 λ 冒充闭环并发 C）",
    ]),
    conditional,
  });
}

/**
 * Select the representative `(inputLen, outputLen)` pair for physics estimation (§4.3):
 * the lower-median sample when sorted by total length (`input + output`) preserving source order.
 */
export function selectRepresentativeMedianPair(jobs: readonly Job[]): {
  readonly inputLen: number;
  readonly outputLen: number;
  readonly sourceIndex: number;
} {
  if (jobs.length === 0) {
    throw new SweepEngineError(SWEEP_ERROR_CODES.INVALID_INPUT, "无法从空工作负载选取中位长度样本");
  }
  const indices = Array.from({ length: jobs.length }, (_, i) => i);
  indices.sort((a, b) => {
    const lenA = jobs[a]!.input + jobs[a]!.output;
    const lenB = jobs[b]!.input + jobs[b]!.output;
    return lenA - lenB || a - b;
  });
  const medianIdx = indices[Math.floor((indices.length - 1) / 2)]!;
  const chosen = jobs[medianIdx]!;
  return {
    inputLen: chosen.input,
    outputLen: chosen.output,
    sourceIndex: medianIdx,
  };
}

function evaluatePhysicsSummary(
  deployment: WorkbenchDeploymentReport,
  concurrency: number,
  inputLen: number,
  outputLen: number,
): SweepPointSummary {
  const cfg = deployment.effectiveConfig;
  const empty = createEmptySweepPointSummary();

  if (cfg.topology === "pd" && deployment.pdPlan) {
    const pdReport =
      deployment.pdPlan.clusterTotals.prefillInstances === cfg.prefillInstances &&
      deployment.pdPlan.clusterTotals.decodeInstances === cfg.decodeInstances
        ? deployment.pdPlan
        : {
            ...deployment.pdPlan,
            clusterTotals: pdClusterTotals(
              deployment.pdPlan.prefillPlan,
              deployment.pdPlan.decodePlan,
              cfg.prefillInstances,
              cfg.decodeInstances,
            ),
          };
    const m = evaluateDisaggregatedPdPhysics({
      pdReport,
      concurrency,
      inputLen,
      outputLen,
      cardsPerNode: pdReport.prefillPlan.placement.perNode,
      decodeCardsPerNode: pdReport.decodePlan.placement.perNode,
    });
    return Object.freeze({
      ...empty,
      estimatedTtftMs: m.estimatedTtftMs,
      estimatedTpotMs: m.estimatedTpotMs,
      estimatedThroughputTokPerSec: m.estimatedThroughputTokPerSec,
      maxSupportedConcurrency: m.maxSupportedConcurrency,
      estimatedKvTransferMs: m.kvTransferMs,
    });
  }

  const m = evaluateColocatedPhysics({
    plan: deployment.primaryPlan,
    replicaCount: cfg.instanceCount,
    concurrency,
    inputLen,
    outputLen,
    cardsPerNode: deployment.primaryPlan.placement.perNode,
  });
  return Object.freeze({
    ...empty,
    estimatedTtftMs: m.estimatedTtftMs,
    estimatedTpotMs: m.estimatedTpotMs,
    estimatedThroughputTokPerSec: m.estimatedThroughputTokPerSec,
    maxSupportedConcurrency: m.maxSupportedConcurrency,
    estimatedKvTransferMs: null,
  });
}

function evaluateRequestSlo(
  req: {
    readonly ttftMs: number;
    readonly tpotMs: number | null;
    readonly e2elMs: number;
    readonly maxItlMs: number | null;
    readonly outputTokens: number;
  },
  slo: Slo,
): { readonly passed: boolean; readonly excluded: boolean } {
  const ttftOk = slo.ttftMs === null || req.ttftMs <= slo.ttftMs;
  const e2elOk = slo.e2elMs === null || req.e2elMs <= slo.e2elMs;

  if (req.outputTokens <= 1) {
    if (slo.tpotMs !== null || slo.maxItlMs !== null) {
      if (slo.singleToken === "exclude") {
        return { passed: false, excluded: true };
      }
      if (slo.singleToken === "fail") {
        return { passed: false, excluded: false };
      }
      // "zeroForSlo": treat 1-token TPOT/ITL as 0 for SLO gate only
    }
    return { passed: ttftOk && e2elOk, excluded: false };
  }

  const tpotOk = slo.tpotMs === null || (req.tpotMs !== null && req.tpotMs <= slo.tpotMs);
  const itlOk = slo.maxItlMs === null || (req.maxItlMs !== null && req.maxItlMs <= slo.maxItlMs);
  return { passed: ttftOk && e2elOk && tpotOk && itlOk, excluded: false };
}

function buildSimSummaryAndOutcomes(params: {
  readonly rawRequests: readonly {
    readonly id: number;
    readonly scheduledMs: number;
    readonly arrivalMs: number;
    readonly clientWaitMs: number;
    readonly startMs: number;
    readonly firstMs: number;
    readonly endMs: number;
    readonly ttftMs: number;
    readonly tpotMs: number | null;
    readonly preemptions: number;
    readonly input: number;
    readonly output: number;
  }[];
  readonly jobs: readonly SweepJobWithSource[];
  readonly itls: number[];
  readonly maxItlByReq: ReadonlyMap<number, number>;
  readonly elapsedMs: number;
  readonly peakBlocks: number;
  readonly totalPreemptions: number;
  readonly slo: Slo;
}): {
  readonly summary: SweepPointSummary;
  readonly outcomes: readonly SweepRequestOutcome[];
} {
  const { rawRequests, jobs, itls, maxItlByReq, elapsedMs, peakBlocks, totalPreemptions, slo } = params;
  const empty = createEmptySweepPointSummary();
  const outcomes: SweepRequestOutcome[] = new Array(rawRequests.length);
  const ttfts: number[] = [];
  const tpots: number[] = [];
  const e2els: number[] = [];
  let passed = 0;
  let failed = 0;
  let totalOutputTokens = 0;

  for (let i = 0; i < rawRequests.length; i++) {
    const r = rawRequests[i]!;
    const e2elMs = r.endMs - r.arrivalMs;
    const maxItlMs = maxItlByReq.get(r.id) ?? null;
    const verdict = evaluateRequestSlo(
      {
        ttftMs: r.ttftMs,
        tpotMs: r.tpotMs,
        e2elMs,
        maxItlMs,
        outputTokens: r.output,
      },
      slo,
    );
    if (!verdict.excluded) {
      if (verdict.passed) passed++;
      else failed++;
    }
    ttfts.push(r.ttftMs);
    if (r.tpotMs !== null) tpots.push(r.tpotMs);
    e2els.push(e2elMs);
    totalOutputTokens += r.output;

    outcomes[i] = Object.freeze({
      id: r.id,
      sourceKey: jobs[r.id]!.sourceKey,
      scheduledMs: r.scheduledMs,
      arrivalMs: r.arrivalMs,
      clientWaitMs: r.clientWaitMs,
      startMs: r.startMs,
      firstMs: r.firstMs,
      endMs: r.endMs,
      ttftMs: r.ttftMs,
      tpotMs: r.tpotMs,
      e2elMs,
      maxItlMs,
      preemptions: r.preemptions,
      inputTokens: r.input,
      outputTokens: r.output,
      passedSlo: verdict.passed,
      excludedFromSlo: verdict.excluded,
    });
  }

  const outputTokPerSec = elapsedMs > 0 ? (totalOutputTokens * 1000) / elapsedMs : null;
  const hasAnySloThreshold =
    slo.ttftMs !== null ||
    slo.tpotMs !== null ||
    slo.e2elMs !== null ||
    slo.maxItlMs !== null ||
    slo.requireUntruncated;
  const goodputReqPerSec = hasAnySloThreshold && elapsedMs > 0 ? (passed * 1000) / elapsedMs : null;

  const ttftStats = describe(ttfts);
  const tpotStats = tpots.length > 0 ? describe(tpots) : null;
  const e2elStats = describe(e2els);
  let itlP99Ms: number | null = null;
  if (itls.length > 0) {
    itls.sort((a, b) => a - b);
    itlP99Ms = sortedPercentile(itls, 0.99);
  }

  const summary: SweepPointSummary = Object.freeze({
    ...empty,
    outputTokPerSec,
    goodputReqPerSec,
    ttftP95Ms: ttftStats?.p95 ?? null,
    tpotP95Ms: tpotStats?.p95 ?? null,
    e2elP95Ms: e2elStats?.p95 ?? null,
    itlP95Ms: itls.length ? sortedPercentile(itls, 0.95) : null,
    itlP99Ms,
    passed: hasAnySloThreshold ? passed : null,
    failed: hasAnySloThreshold ? failed : null,
    preemptions: totalPreemptions,
    peakBlocks,
  });
  return { summary, outcomes: Object.freeze(outcomes) };
}

/* ==========================================================================
   4. Point Store (LRU Budgeted), Execution & Verified Ledger Hydration
   ========================================================================== */

interface StoredPointRecord {
  readonly point: LoadPoint;
  readonly summary: SweepPointSummary;
  readonly recipe: SweepPointRecipe;
  readonly requestResults: readonly SweepRequestOutcome[];
  readonly openLoopStats: OpenLoopDispatchStats | null;
  readonly warnings: readonly string[];
  readonly checksum: SweepPointVerificationDigest | null;
  readonly summaryBytes: number;
  hydrated: {
    readonly run: WorkbenchSimulationRun;
    readonly ledger: WorkbenchV2Ledger;
    readonly summary: WorkbenchRunSummary;
    readonly wireSummary: WorkbenchWireRunSummary;
    readonly bytes: number;
  } | null;
  lastAccessTick: number;
}

export interface SweepPointStoreOptions {
  readonly maxLedgerBytes?: number;
  readonly maxSummaryBytes?: number;
}

export interface SweepPointStore {
  put(record: Omit<StoredPointRecord, "hydrated" | "summaryBytes" | "lastAccessTick">): void;
  get(pointId: string): StoredPointRecord | undefined;
  getByLedgerKey(ledgerKey: string): StoredPointRecord | undefined;
  pin(pointId: string): void;
  unpin(pointId: string): void;
  unpinAll(pointId: string): void;
  getPinCount(pointId: string): number;
  release(pointId: string): boolean;
  setHydrated(pointId: string, hydrated: NonNullable<StoredPointRecord["hydrated"]>): void;
  setBudgets(options: SweepPointStoreOptions): void;
  clear(): void;
  stats(): {
    readonly pointCount: number;
    readonly hydratedCount: number;
    readonly pinnedCount: number;
    readonly summaryBytes: number;
    readonly ledgerBytes: number;
    readonly maxLedgerBytes: number;
    readonly maxSummaryBytes: number;
  };
}

function estimateBundleBytes(bundle: PlaybackIndexBundle): number {
  return (
    bundle.stepTimes.byteLength +
    bundle.stepOffsets.byteLength +
    bundle.stepMeta.byteLength +
    bundle.stepMemberInts.byteLength +
    bundle.stepWaitingIds.byteLength +
    bundle.stepFamilyPrefixMs.byteLength +
    bundle.requestEventTimes.byteLength +
    bundle.requestEventOffsets.byteLength +
    bundle.requestEventMeta.byteLength +
    bundle.resourceEventTimes.byteLength +
    bundle.resourceDeltas.byteLength +
    bundle.resourcePrefixSums.byteLength +
    bundle.writeTimes.byteLength +
    bundle.writeRequestIds.byteLength +
    bundle.writeOrdinals.byteLength +
    bundle.writeMeta.byteLength
  );
}

export function createSweepPointStore(options?: SweepPointStoreOptions): SweepPointStore {
  let maxLedgerBytes = Math.max(1024 * 1024, options?.maxLedgerBytes ?? DEFAULT_LEDGER_CACHE_MAX_BYTES);
  let maxSummaryBytes = Math.max(256 * 1024, options?.maxSummaryBytes ?? DEFAULT_SUMMARY_CACHE_MAX_BYTES);
  const records = new Map<string, StoredPointRecord>();
  const ledgerKeyToPointId = new Map<string, string>();
  const pinCounts = new Map<string, number>();
  let tick = 1;
  let totalSummaryBytes = 0;
  let totalLedgerBytes = 0;

  function isPinned(pointId: string): boolean {
    return (pinCounts.get(pointId) ?? 0) > 0;
  }

  function evictLedgersIfNeeded(protectPointId?: string): void {
    if (totalLedgerBytes <= maxLedgerBytes) return;
    const candidates: StoredPointRecord[] = [];
    for (const rec of records.values()) {
      if (rec.hydrated && rec.point.id !== protectPointId && !isPinned(rec.point.id)) {
        candidates.push(rec);
      }
    }
    candidates.sort((a, b) => a.lastAccessTick - b.lastAccessTick);
    for (const rec of candidates) {
      if (totalLedgerBytes <= maxLedgerBytes) break;
      if (rec.hydrated) {
        totalLedgerBytes -= rec.hydrated.bytes;
        rec.hydrated = null;
      }
    }
  }

  function evictSummariesIfNeeded(protectPointId?: string): void {
    if (totalSummaryBytes <= maxSummaryBytes) return;
    const candidates: StoredPointRecord[] = [];
    for (const rec of records.values()) {
      if (rec.point.id !== protectPointId && !isPinned(rec.point.id)) {
        candidates.push(rec);
      }
    }
    candidates.sort((a, b) => a.lastAccessTick - b.lastAccessTick);
    for (const rec of candidates) {
      if (totalSummaryBytes <= maxSummaryBytes) break;
      release(rec.point.id);
    }
  }

  function release(pointId: string): boolean {
    const existing = records.get(pointId);
    if (!existing) return false;
    records.delete(pointId);
    pinCounts.delete(pointId);
    if (existing.point.evidence.kind === "sim") {
      if (ledgerKeyToPointId.get(existing.point.evidence.ledgerKey) === pointId) {
        ledgerKeyToPointId.delete(existing.point.evidence.ledgerKey);
      }
    }
    totalSummaryBytes -= existing.summaryBytes;
    if (existing.hydrated) {
      totalLedgerBytes -= existing.hydrated.bytes;
      existing.hydrated = null;
    }
    return true;
  }

  function put(raw: Omit<StoredPointRecord, "hydrated" | "summaryBytes" | "lastAccessTick">): void {
    const existing = records.get(raw.point.id);
    const preservedHydrated = existing?.hydrated ?? null;
    if (existing) {
      totalSummaryBytes -= existing.summaryBytes;
    }
    const summaryBytes = 512 + raw.requestResults.length * 160 + raw.recipe.jobs.length * 64;
    const rec: StoredPointRecord = {
      ...raw,
      summaryBytes,
      hydrated: preservedHydrated,
      lastAccessTick: tick++,
    };
    records.set(raw.point.id, rec);
    if (raw.point.evidence.kind === "sim") {
      ledgerKeyToPointId.set(raw.point.evidence.ledgerKey, raw.point.id);
    }
    totalSummaryBytes += summaryBytes;
    evictSummariesIfNeeded(raw.point.id);
  }

  function get(pointId: string): StoredPointRecord | undefined {
    const rec = records.get(pointId);
    if (rec) rec.lastAccessTick = tick++;
    return rec;
  }

  function getByLedgerKey(ledgerKey: string): StoredPointRecord | undefined {
    const pid = ledgerKeyToPointId.get(ledgerKey);
    return pid ? get(pid) : undefined;
  }

  function setHydrated(pointId: string, hydrated: NonNullable<StoredPointRecord["hydrated"]>): void {
    const rec = records.get(pointId);
    if (!rec) return;
    if (rec.hydrated) {
      totalLedgerBytes -= rec.hydrated.bytes;
    }
    rec.hydrated = hydrated;
    rec.lastAccessTick = tick++;
    totalLedgerBytes += hydrated.bytes;
    evictLedgersIfNeeded(pointId);
  }

  function setBudgets(next: SweepPointStoreOptions): void {
    if (next.maxLedgerBytes !== undefined && Number.isFinite(next.maxLedgerBytes)) {
      maxLedgerBytes = Math.max(1024 * 1024, Math.floor(next.maxLedgerBytes));
    }
    if (next.maxSummaryBytes !== undefined && Number.isFinite(next.maxSummaryBytes)) {
      maxSummaryBytes = Math.max(256 * 1024, Math.floor(next.maxSummaryBytes));
    }
    evictLedgersIfNeeded();
    evictSummariesIfNeeded();
  }

  function clear(): void {
    records.clear();
    ledgerKeyToPointId.clear();
    pinCounts.clear();
    totalSummaryBytes = 0;
    totalLedgerBytes = 0;
  }

  return {
    put,
    get,
    getByLedgerKey,
    pin: (pointId) => {
      if (!records.has(pointId)) return;
      pinCounts.set(pointId, (pinCounts.get(pointId) ?? 0) + 1);
    },
    unpin: (pointId) => {
      const cur = pinCounts.get(pointId) ?? 0;
      if (cur <= 1) {
        pinCounts.delete(pointId);
        evictLedgersIfNeeded();
      } else {
        pinCounts.set(pointId, cur - 1);
      }
    },
    unpinAll: (pointId) => {
      if (pinCounts.delete(pointId)) {
        evictLedgersIfNeeded();
      }
    },
    getPinCount: (pointId) => pinCounts.get(pointId) ?? 0,
    release,
    setHydrated,
    setBudgets,
    clear,
    stats: () => {
      let hydratedCount = 0;
      for (const r of records.values()) if (r.hydrated) hydratedCount++;
      return Object.freeze({
        pointCount: records.size,
        hydratedCount,
        pinnedCount: pinCounts.size,
        summaryBytes: totalSummaryBytes,
        ledgerBytes: totalLedgerBytes,
        maxLedgerBytes,
        maxSummaryBytes,
      });
    },
  };
}

const defaultPointStore = createSweepPointStore();
const defaultStepTimeCache = createStepTimeCache();

function computeOpenLoopDispatchStats(
  schedule: BuiltSweepSchedule,
  requests: readonly { readonly id: number; readonly arrivalMs: number; readonly clientWaitMs: number }[],
): OpenLoopDispatchStats | null {
  if (schedule.axis.kind !== "open") return null;
  const n = schedule.jobs.length;
  const actualSentMs = new Float64Array(n);
  let clientThrottled = false;
  const events: { readonly t: number; readonly delta: 1 | -1 }[] = [];

  for (const r of requests) {
    actualSentMs[r.id] = r.arrivalMs;
    const sched = schedule.scheduledArrivalsMs[r.id]!;
    if (r.clientWaitMs > 1e-9 || r.arrivalMs - sched > 1e-9) {
      clientThrottled = true;
      events.push({ t: sched, delta: 1 }, { t: r.arrivalMs, delta: -1 });
    }
  }
  events.sort((a, b) => a.t - b.t || a.delta - b.delta);
  let curBacklog = 0;
  let maxClientBacklog = 0;
  for (const ev of events) {
    curBacklog += ev.delta;
    if (curBacklog > maxClientBacklog) maxClientBacklog = curBacklog;
  }

  let minSent = Infinity;
  let maxSent = -Infinity;
  for (let i = 0; i < n; i++) {
    const s = actualSentMs[i]!;
    if (s < minSent) minSent = s;
    if (s > maxSent) maxSent = s;
  }
  const spanSec = (maxSent - minSent) / 1000;
  const achievedSendRateReqPerSec = n > 1 && spanSec > 0 ? (n - 1) / spanSec : null;

  return Object.freeze({
    clientThrottled,
    maxClientBacklog,
    achievedSendRateReqPerSec,
    scheduledArrivalsMs: schedule.scheduledArrivalsMs,
    actualSentMs,
  });
}

function buildVerificationDigest(params: {
  readonly requests: readonly {
    readonly id: number;
    readonly arrivalMs: number;
    readonly firstMs: number;
    readonly endMs: number;
    readonly preemptions: number;
    readonly output: number;
  }[];
  readonly elapsedMs: number;
  readonly firstArrivalMs: number;
  readonly playbackEndMs: number;
  readonly outputTokPerSec: number;
  readonly preemptions: number;
  readonly peakBlocks: number;
}): SweepPointVerificationDigest {
  const totalOutputTokens = params.requests.reduce((s, r) => s + r.output, 0);
  return Object.freeze({
    requestCount: params.requests.length,
    totalOutputTokens,
    elapsedMs: params.elapsedMs,
    firstArrivalMs: params.firstArrivalMs,
    playbackEndMs: params.playbackEndMs,
    outputTokPerSec: params.outputTokPerSec,
    preemptions: params.preemptions,
    peakBlocks: params.peakBlocks,
    perRequestChecksums: Object.freeze(
      params.requests.map((r) =>
        Object.freeze({
          id: r.id,
          arrivalMs: r.arrivalMs,
          firstMs: r.firstMs,
          endMs: r.endMs,
          preemptions: r.preemptions,
        }),
      ),
    ),
  });
}

function verifyHydratedRunAgainstDigest(
  pointId: string,
  run: WorkbenchSimulationRun,
  digest: SweepPointVerificationDigest,
): void {
  const tolMs = 1e-6;
  if (run.requests.length !== digest.requestCount) {
    throw new SweepEngineError(
      SWEEP_ERROR_CODES.LEDGER_MISMATCH,
      `账本恢复请求数不一致：预期 ${digest.requestCount}，实际 ${run.requests.length}`,
      pointId,
    );
  }
  if (run.metrics.totalOutputTokens !== digest.totalOutputTokens) {
    throw new SweepEngineError(
      SWEEP_ERROR_CODES.LEDGER_MISMATCH,
      `账本恢复总输出 Token 不一致：预期 ${digest.totalOutputTokens}，实际 ${run.metrics.totalOutputTokens}`,
      pointId,
    );
  }
  if (run.metrics.preemptions !== digest.preemptions) {
    throw new SweepEngineError(
      SWEEP_ERROR_CODES.LEDGER_MISMATCH,
      `账本恢复抢占次数不一致：预期 ${digest.preemptions}，实际 ${run.metrics.preemptions}`,
      pointId,
    );
  }
  if (Math.abs(run.makespanDurationMs - digest.elapsedMs) > tolMs) {
    throw new SweepEngineError(
      SWEEP_ERROR_CODES.LEDGER_MISMATCH,
      `账本恢复窗口时长不一致：预期 ${digest.elapsedMs} ms，实际 ${run.makespanDurationMs} ms`,
      pointId,
    );
  }
  for (let i = 0; i < digest.perRequestChecksums.length; i++) {
    const exp = digest.perRequestChecksums[i]!;
    const got = run.requests[i]!;
    if (
      got.id !== exp.id ||
      got.preemptions !== exp.preemptions ||
      Math.abs(got.arrivalMs - exp.arrivalMs) > tolMs ||
      Math.abs(got.firstTokenMs - exp.firstMs) > tolMs ||
      Math.abs(got.endMs - exp.endMs) > tolMs
    ) {
      throw new SweepEngineError(
        SWEEP_ERROR_CODES.LEDGER_MISMATCH,
        `账本恢复请求 #${exp.id + 1} 时序校验不一致`,
        pointId,
      );
    }
  }
}

interface RawSimExecutionOutput {
  readonly requests: readonly {
    readonly id: number;
    readonly scheduledMs: number;
    readonly arrivalMs: number;
    readonly clientWaitMs: number;
    readonly startMs: number;
    readonly firstMs: number;
    readonly endMs: number;
    readonly ttftMs: number;
    readonly tpotMs: number | null;
    readonly preemptions: number;
    readonly input: number;
    readonly output: number;
  }[];
  readonly itls: number[];
  readonly maxItlByReq: Map<number, number>;
  readonly elapsedMs: number;
  readonly firstArrivalMs: number;
  readonly playbackEndMs: number;
  readonly outputPerSecond: number;
  readonly peakBlocks: number;
  readonly preemptions: number;
}

function executeSimPointSync(params: {
  readonly deployment: WorkbenchDeploymentReport;
  readonly schedule: BuiltSweepSchedule;
  readonly execution: Execution;
  readonly conditional: boolean;
  readonly stepTimeCache: StepTimeCache;
}): RawSimExecutionOutput {
  const { deployment, schedule, execution, conditional, stepTimeCache } = params;
  const cfg = deployment.effectiveConfig;
  const evidenceMode = conditional ? ("conditional" as const) : undefined;
  const itls: number[] = [];
  const maxItlByReq = new Map<number, number>();
  const onTokenEmit = (reqId: number, emitMs: number, prevEmitMs: number | null) => {
    if (prevEmitMs === null) return;
    const dt = emitMs - prevEmitMs;
    itls.push(dt);
    const prevMax = maxItlByReq.get(reqId);
    if (prevMax === undefined || dt > prevMax) maxItlByReq.set(reqId, dt);
  };

  if (cfg.topology === "pd" && deployment.pdPlan && deployment.decodePlan) {
    const pdPlan = deployment.pdPlan;
    const t = pdPlan.clusterTotals;
    const needsNorm =
      t.totalNodes !==
      t.prefillInstances * pdPlan.prefillPlan.placement.nodes +
        t.decodeInstances * pdPlan.decodePlan.placement.nodes;
    const pdForPrepare = needsNorm
      ? {
          ...pdPlan,
          clusterTotals: pdClusterTotals(pdPlan.prefillPlan, pdPlan.decodePlan, 1, 1),
        }
      : pdPlan;
    const prefillClock = stepTimeCache.wrapClock(pdPlan.prefillPlan, execution);
    const decodeClock = stepTimeCache.wrapClock(pdPlan.decodePlan, execution);
    const prepared = preparePullPlan(pdForPrepare, schedule.jobs, {
      clientConcurrency: schedule.clientConcurrency,
      payloadGiBps: cfg.payloadGiBps,
      prefillClock,
      decodeClock,
      ...(evidenceMode ? { evidence: evidenceMode } : {}),
    });
    const pdGateway: PdGatewayConfig | undefined = cfg.pdGatewayPolicy
      ? {
          policy: cfg.pdGatewayPolicy,
          apiReplicas: Math.max(1, Math.floor(cfg.pdGatewayApiReplicas ?? 1)),
        }
      : undefined;
    const sim = prepared.run(cfg.prefillInstances, cfg.decodeInstances, cfg.payloadGiBps, {
      ...(cfg.shortRequestFirst ? { shortRequestFirst: cfg.shortRequestFirst } : {}),
      ...(pdGateway ? { pdGateway } : {}),
      observer: { onTokenEmit },
    });
    return {
      requests: sim.requests.map((r) => ({ ...r, preemptions: 0 })),
      itls,
      maxItlByReq,
      elapsedMs: sim.elapsedMs,
      firstArrivalMs: sim.firstArrivalMs,
      playbackEndMs: sim.playbackEndMs,
      outputPerSecond: sim.outputPerSecond,
      peakBlocks: Math.max(sim.prefill.peakLaneBlocks, sim.decode.peakLaneBlocks),
      preemptions: 0,
    };
  }

  const limits = limitsFromPlan(deployment.primaryPlan, evidenceMode);
  const clock = stepTimeCache.wrapClock(deployment.primaryPlan, execution);
  if (cfg.instanceCount > 1) {
    const stepper = createMixedFleetStepper(limits, schedule.jobs, clock, {
      instanceCount: cfg.instanceCount,
      clientConcurrency: schedule.clientConcurrency,
      prequeue: !!execution.prequeue,
      reserveFullInput: execution.reserveFullInput !== false,
      ...(cfg.shortRequestFirst ? { shortRequestFirst: cfg.shortRequestFirst } : {}),
      onTokenEmit,
    });
    while (!stepper.isDone()) stepper.stepOnce();
    const res = stepper.finish();
    return {
      requests: res.requests,
      itls,
      maxItlByReq,
      elapsedMs: res.elapsedMs,
      firstArrivalMs: res.firstArrivalMs,
      playbackEndMs: res.playbackEndMs,
      outputPerSecond: res.outputPerSecond,
      peakBlocks: res.peakBlocks,
      preemptions: res.preemptions,
    };
  }

  const stepper = createMixedInstanceStepper(limits, schedule.jobs, clock, {
    clientConcurrency: schedule.clientConcurrency,
    prequeue: !!execution.prequeue,
    reserveFullInput: execution.reserveFullInput !== false,
    ...(cfg.shortRequestFirst ? { shortRequestFirst: cfg.shortRequestFirst } : {}),
    onTokenEmit,
  });
  while (!stepper.isDone()) stepper.stepOnce();
  const res = stepper.finish();
  const firstArrivalMs = res.requests.reduce((mn, r) => Math.min(mn, r.arrivalMs), Infinity);
  const playbackEndMs = res.requests.reduce((mx, r) => Math.max(mx, r.endMs), 0);
  return {
    requests: res.requests,
    itls,
    maxItlByReq,
    elapsedMs: res.elapsedMs,
    firstArrivalMs: Number.isFinite(firstArrivalMs) ? firstArrivalMs : 0,
    playbackEndMs,
    outputPerSecond: res.outputPerSecond,
    peakBlocks: res.peakBlocks,
    preemptions: res.preemptions,
  };
}

async function executeSimPointCooperative(params: {
  readonly deployment: WorkbenchDeploymentReport;
  readonly schedule: BuiltSweepSchedule;
  readonly execution: Execution;
  readonly conditional: boolean;
  readonly stepTimeCache: StepTimeCache;
  readonly yieldToEventLoop?: () => Promise<void>;
  readonly isCancelled?: () => boolean;
  readonly yieldEverySteps: number;
  readonly yieldEveryMs: number;
  readonly nowMs: () => number;
  readonly pointId: string;
}): Promise<RawSimExecutionOutput> {
  const {
    deployment,
    schedule,
    execution,
    conditional,
    stepTimeCache,
    yieldToEventLoop,
    isCancelled,
    yieldEverySteps,
    yieldEveryMs,
    nowMs,
    pointId,
  } = params;
  const cfg = deployment.effectiveConfig;
  if (cfg.topology === "pd") {
    if (isCancelled?.()) {
      throw new SweepEngineError(SWEEP_ERROR_CODES.CANCELLED, "扫描任务已取消", pointId);
    }
    return executeSimPointSync({ deployment, schedule, execution, conditional, stepTimeCache });
  }

  const evidenceMode = conditional ? ("conditional" as const) : undefined;
  const limits = limitsFromPlan(deployment.primaryPlan, evidenceMode);
  const clock = stepTimeCache.wrapClock(deployment.primaryPlan, execution);
  const itls: number[] = [];
  const maxItlByReq = new Map<number, number>();
  const onTokenEmit = (reqId: number, emitMs: number, prevEmitMs: number | null) => {
    if (prevEmitMs === null) return;
    const dt = emitMs - prevEmitMs;
    itls.push(dt);
    const prevMax = maxItlByReq.get(reqId);
    if (prevMax === undefined || dt > prevMax) maxItlByReq.set(reqId, dt);
  };

  const runLoop = async (stepper: { isDone(): boolean; stepOnce(): boolean }): Promise<void> => {
    let stepsSinceYield = 0;
    let lastYieldMs = nowMs();
    while (!stepper.isDone()) {
      if (isCancelled?.()) {
        throw new SweepEngineError(SWEEP_ERROR_CODES.CANCELLED, "扫描任务已取消", pointId);
      }
      stepper.stepOnce();
      stepsSinceYield++;
      if (yieldToEventLoop && (stepsSinceYield >= yieldEverySteps || nowMs() - lastYieldMs >= yieldEveryMs)) {
        await yieldToEventLoop();
        stepsSinceYield = 0;
        lastYieldMs = nowMs();
      }
    }
    if (isCancelled?.()) {
      throw new SweepEngineError(SWEEP_ERROR_CODES.CANCELLED, "扫描任务已取消", pointId);
    }
  };

  if (cfg.instanceCount > 1) {
    const stepper = createMixedFleetStepper(limits, schedule.jobs, clock, {
      instanceCount: cfg.instanceCount,
      clientConcurrency: schedule.clientConcurrency,
      prequeue: !!execution.prequeue,
      reserveFullInput: execution.reserveFullInput !== false,
      ...(cfg.shortRequestFirst ? { shortRequestFirst: cfg.shortRequestFirst } : {}),
      onTokenEmit,
    });
    await runLoop(stepper);
    const res = stepper.finish();
    return {
      requests: res.requests,
      itls,
      maxItlByReq,
      elapsedMs: res.elapsedMs,
      firstArrivalMs: res.firstArrivalMs,
      playbackEndMs: res.playbackEndMs,
      outputPerSecond: res.outputPerSecond,
      peakBlocks: res.peakBlocks,
      preemptions: res.preemptions,
    };
  }

  const stepper = createMixedInstanceStepper(limits, schedule.jobs, clock, {
    clientConcurrency: schedule.clientConcurrency,
    prequeue: !!execution.prequeue,
    reserveFullInput: execution.reserveFullInput !== false,
    ...(cfg.shortRequestFirst ? { shortRequestFirst: cfg.shortRequestFirst } : {}),
    onTokenEmit,
  });
  await runLoop(stepper);
  const res = stepper.finish();
  const firstArrivalMs = res.requests.reduce((mn, r) => Math.min(mn, r.arrivalMs), Infinity);
  const playbackEndMs = res.requests.reduce((mx, r) => Math.max(mx, r.endMs), 0);
  return {
    requests: res.requests,
    itls,
    maxItlByReq,
    elapsedMs: res.elapsedMs,
    firstArrivalMs: Number.isFinite(firstArrivalMs) ? firstArrivalMs : 0,
    playbackEndMs,
    outputPerSecond: res.outputPerSecond,
    peakBlocks: res.peakBlocks,
    preemptions: res.preemptions,
  };
}

function finalizePointResult(params: {
  readonly input: SweepInput;
  readonly schedule: BuiltSweepSchedule;
  readonly deployment: WorkbenchDeploymentReport;
  readonly deploymentInput: WorkbenchDeploymentInput;
  readonly capability: CapabilityResolution;
  readonly execution: Execution;
  readonly configKey: string;
  readonly workloadKey: string;
  readonly cohortKey: string;
  readonly runKey: string;
  readonly pointId: string;
  readonly runId: RunId;
  readonly store: SweepPointStore;
  readonly simRaw?: RawSimExecutionOutput;
}): SweepPointResult {
  const {
    input,
    schedule,
    deployment,
    deploymentInput,
    capability,
    execution,
    configKey,
    workloadKey,
    cohortKey,
    runKey,
    pointId,
    runId,
    store,
    simRaw,
  } = params;
  const reportKey = computeSweepReportKey(pointId, input.slo);
  const sloKey = computeSweepSloKey(input.slo);
  const warnings = [...schedule.warnings];
  const makeSeriesKey = (evidenceKind: Evidence["kind"], conditional: boolean): string =>
    computeSweepSeriesKey({
      side: input.side,
      configKey,
      cohortKey,
      axisKind: schedule.axis.kind,
      evidenceKind,
      conditional,
      tier: input.tier,
      windowKey: "full",
      clockRevision: kernelRevision,
      sloKey,
      ...(schedule.axis.kind === "open"
        ? {
            seed: input.seed,
            burstiness: schedule.axis.burstiness,
            clientCap: schedule.axis.clientCap,
          }
        : {}),
    });

  if (capability.kind === "blocked" || capability.kind === "requiresConsent") {
    const reasons = capability.kind === "requiresConsent" ? capability.assumptions : capability.reasons;
    const evidence: Evidence = Object.freeze({
      kind: "blocked",
      reasons,
    });
    const point: LoadPoint = Object.freeze({
      id: pointId,
      experimentId: input.experimentId,
      runId,
      side: input.side,
      axis: schedule.axis,
      tier: input.tier,
      n: schedule.jobs.length,
      configKey,
      workloadKey,
      cohortKey,
      seriesKey: makeSeriesKey("blocked", false),
      evidence,
      capability,
      reportKey: null,
    });
    return Object.freeze({
      point,
      summary: Object.freeze(createEmptySweepPointSummary()),
      capability,
      requestResults: Object.freeze([]),
      openLoopStats: null,
      warnings: Object.freeze(warnings),
      checksum: null,
    });
  }

  if (capability.kind === "unsupported") {
    const evidence: Evidence = Object.freeze({
      kind: "unsupported",
      reasons: capability.reasons,
    });
    const point: LoadPoint = Object.freeze({
      id: pointId,
      experimentId: input.experimentId,
      runId,
      side: input.side,
      axis: schedule.axis,
      tier: input.tier,
      n: schedule.jobs.length,
      configKey,
      workloadKey,
      cohortKey,
      seriesKey: makeSeriesKey("unsupported", capability.conditional),
      evidence,
      capability,
      reportKey: null,
    });
    return Object.freeze({
      point,
      summary: Object.freeze(createEmptySweepPointSummary()),
      capability,
      requestResults: Object.freeze([]),
      openLoopStats: null,
      warnings: Object.freeze(warnings),
      checksum: null,
    });
  }

  if (capability.kind === "physics") {
    const median = selectRepresentativeMedianPair(schedule.jobs);
    const concurrency = schedule.axis.kind === "closed" ? schedule.axis.concurrency : 1;
    const summary = evaluatePhysicsSummary(deployment, concurrency, median.inputLen, median.outputLen);
    const evidence: Evidence = Object.freeze({
      kind: "physics",
      reason: capability.reasons.join("；") || "模型估算 · 无逐事件现场",
      inputLen: median.inputLen,
      outputLen: median.outputLen,
    });
    const point: LoadPoint = Object.freeze({
      id: pointId,
      experimentId: input.experimentId,
      runId,
      side: input.side,
      axis: schedule.axis,
      tier: input.tier,
      n: schedule.jobs.length,
      configKey,
      workloadKey,
      cohortKey,
      seriesKey: makeSeriesKey("physics", capability.conditional),
      evidence,
      capability,
      reportKey: null,
    });
    return Object.freeze({
      point,
      summary,
      capability,
      requestResults: Object.freeze([]),
      openLoopStats: null,
      warnings: Object.freeze(warnings),
      checksum: null,
    });
  }

  // capability.kind === "sim"
  if (!simRaw) {
    throw new SweepEngineError(SWEEP_ERROR_CODES.INTERNAL_ERROR, "仿真执行输出缺失", pointId);
  }
  const { summary, outcomes } = buildSimSummaryAndOutcomes({
    rawRequests: simRaw.requests,
    jobs: schedule.jobs,
    itls: simRaw.itls,
    maxItlByReq: simRaw.maxItlByReq,
    elapsedMs: simRaw.elapsedMs,
    peakBlocks: simRaw.peakBlocks,
    totalPreemptions: simRaw.preemptions,
    slo: input.slo,
  });
  const openLoopStats = computeOpenLoopDispatchStats(schedule, simRaw.requests);
  if (openLoopStats?.clientThrottled) {
    warnings.push(
      `客户端限流：最大客户端积压 ${openLoopStats.maxClientBacklog} 条，实际发包速率 ${openLoopStats.achievedSendRateReqPerSec?.toFixed(2) ?? "—"} req/s`,
    );
  }
  const checksum = buildVerificationDigest({
    requests: simRaw.requests,
    elapsedMs: simRaw.elapsedMs,
    firstArrivalMs: simRaw.firstArrivalMs,
    playbackEndMs: simRaw.playbackEndMs,
    outputTokPerSec: simRaw.outputPerSecond,
    preemptions: simRaw.preemptions,
    peakBlocks: simRaw.peakBlocks,
  });
  const ledgerKey = `ldg:${input.side}:${runKey}`;
  const evidence: Evidence = Object.freeze({
    kind: "sim",
    ledgerKey,
    clockRev: kernelRevision,
    conditional: capability.conditional,
  });
  const point: LoadPoint = Object.freeze({
    id: pointId,
    experimentId: input.experimentId,
    runId,
    side: input.side,
    axis: schedule.axis,
    tier: input.tier,
    n: schedule.jobs.length,
    configKey,
    workloadKey,
    cohortKey,
    seriesKey: makeSeriesKey("sim", capability.conditional),
    evidence,
    capability,
    reportKey,
  });
  const recipe: SweepPointRecipe = Object.freeze({
    experimentId: input.experimentId,
    side: input.side,
    deploymentInput,
    jobs: schedule.jobs,
    axis: schedule.axis,
    clientConcurrency: schedule.clientConcurrency,
    seed: input.seed,
    tier: input.tier,
    execution,
    conditional: capability.conditional,
    slo: input.slo,
    configKey,
    workloadKey,
    runKey,
  });
  store.put({
    point,
    summary,
    recipe,
    requestResults: outcomes,
    openLoopStats,
    warnings: Object.freeze(warnings),
    checksum,
  });

  return Object.freeze({
    point,
    summary,
    capability,
    requestResults: outcomes,
    openLoopStats,
    warnings: Object.freeze(warnings),
    checksum,
  });
}

function preparePointContext(input: SweepInput, axis: Axis, options?: RunPointOptions) {
  const execution = snapshotExecution(options?.execution);
  const schedule = buildSchedule(input, axis);
  const effectiveOverrides =
    input.acceptTightBudgetRisk && !input.deployment.overrides?.allowTightBudgetConditional
      ? { ...input.deployment.overrides, allowTightBudgetConditional: true }
      : input.deployment.overrides;
  const deploymentInput: WorkbenchDeploymentInput = Object.freeze({
    ...input.deployment,
    ...(effectiveOverrides ? { overrides: effectiveOverrides } : {}),
    jobs: schedule.jobs,
  });
  const deployment =
    options?.preEvaluatedDeployment &&
    (!input.acceptTightBudgetRisk ||
      options.preEvaluatedDeployment.effectiveConfig.allowTightBudgetConditional)
      ? options.preEvaluatedDeployment
      : evaluateWorkbenchDeployment(deploymentInput);
  const capability = resolveCapability(deployment, axis, {
    execution,
    ...(input.acceptTightBudgetRisk !== undefined
      ? { acceptTightBudgetRisk: input.acceptTightBudgetRisk }
      : {}),
  });
  const configKey = computeSweepConfigKey(deployment, execution);
  const cohortKey = computeSweepCohortKey(schedule, input.tier, input.seed);
  const workloadKey = computeSweepWorkloadKey(schedule, input.tier, input.seed);
  const runKey = computeSweepRunKey(
    configKey,
    workloadKey,
    capability.conditional,
    `${schedule.axisKey}|c=${schedule.clientConcurrency}|t=${input.tier}`,
  );
  const pointId = computeSweepPointId(input.experimentId, input.side, axis, input.tier, runKey);
  const runId: RunId = `run:${input.experimentId}:${input.side}:${runKey}`;
  return {
    execution,
    schedule,
    deploymentInput,
    deployment,
    capability,
    configKey,
    cohortKey,
    workloadKey,
    runKey,
    pointId,
    runId,
  };
}

/**
 * Synchronous pure-TS single-point runner (§4.2).
 * Evaluates capability first; requires loaded A3 kernels only when `capability.kind === "sim"`.
 */
export function runPoint(input: SweepInput, axis: Axis, options?: RunPointOptions): SweepPointResult {
  const ctx = preparePointContext(input, axis, options);
  const store = options?.store ?? defaultPointStore;
  const stepTimeCache = options?.stepTimeCache ?? defaultStepTimeCache;

  if (ctx.capability.kind !== "sim") {
    return finalizePointResult({ ...ctx, input, store });
  }
  if (!isKernelsLoaded()) {
    throw new SweepEngineError(
      SWEEP_ERROR_CODES.INTERNAL_ERROR,
      "A3 算子耗时标定表尚未加载，请先调用 await ensureKernelsLoaded() 或 runPointAsync()",
      ctx.pointId,
    );
  }
  const simRaw = executeSimPointSync({
    deployment: ctx.deployment,
    schedule: ctx.schedule,
    execution: ctx.execution,
    conditional: ctx.capability.conditional,
    stepTimeCache,
  });
  return finalizePointResult({ ...ctx, input, store, simRaw });
}

/**
 * Cooperative async single-point runner for Sweep Workers (§4.4):
 * loads kernels on demand and yields every 64 steps or 4 ms to service cancellation promptly.
 */
export async function runPointAsync(
  input: SweepInput,
  axis: Axis,
  options?: RunPointCooperativeOptions,
): Promise<SweepPointResult> {
  const ctx = preparePointContext(input, axis, options);
  const store = options?.store ?? defaultPointStore;
  const stepTimeCache = options?.stepTimeCache ?? defaultStepTimeCache;

  if (ctx.capability.kind !== "sim") {
    return finalizePointResult({ ...ctx, input, store });
  }
  await ensureKernelsLoaded();
  const simRaw = await executeSimPointCooperative({
    deployment: ctx.deployment,
    schedule: ctx.schedule,
    execution: ctx.execution,
    conditional: ctx.capability.conditional,
    stepTimeCache,
    ...(options?.yieldToEventLoop ? { yieldToEventLoop: options.yieldToEventLoop } : {}),
    ...(options?.isCancelled ? { isCancelled: options.isCancelled } : {}),
    yieldEverySteps: Math.max(1, options?.yieldEverySteps ?? DEFAULT_COOPERATIVE_YIELD_STEPS),
    yieldEveryMs: Math.max(0.5, options?.yieldEveryMs ?? DEFAULT_COOPERATIVE_YIELD_MS),
    nowMs: options?.nowMs ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now())),
    pointId: ctx.pointId,
  });
  return finalizePointResult({ ...ctx, input, store, simRaw });
}

/**
 * Rebuild and verify a full `WorkbenchRunSummary` + `PlaybackIndexBundle` from a
 * stored point recipe (§4.2 & §4.4). Throws `LEDGER_MISMATCH` on missing point or
 * digest discrepancy; always clones `bundle` so cached originals are never detached.
 */
export function hydratePoint(
  pointId: string,
  options?: {
    readonly store?: SweepPointStore;
    readonly revision?: number;
    readonly sessionId?: string;
  },
): HydratedPointResult {
  const store = options?.store ?? defaultPointStore;
  const rec = store.get(pointId);
  if (!rec) {
    throw new SweepEngineError(
      SWEEP_ERROR_CODES.LEDGER_MISMATCH,
      `未找到负载点配方，无法恢复现场账本 (${pointId})`,
      pointId,
    );
  }
  if (rec.point.evidence.kind !== "sim" || !rec.checksum) {
    throw new SweepEngineError(
      SWEEP_ERROR_CODES.INVALID_INPUT,
      `负载点 ${pointId} 不含离散事件仿真证据，无法恢复现场账本`,
      pointId,
    );
  }
  const ledgerKey = rec.point.evidence.ledgerKey;

  if (rec.hydrated) {
    return Object.freeze({
      point: rec.point,
      pointId,
      runId: rec.point.runId,
      ledgerKey,
      run: rec.hydrated.run,
      ledger: rec.hydrated.ledger,
      summary: rec.hydrated.summary,
      wireSummary: rec.hydrated.wireSummary,
      bundle: clonePlaybackIndexBundle(rec.hydrated.ledger.bundle),
    });
  }

  if (!isKernelsLoaded()) {
    throw new SweepEngineError(
      SWEEP_ERROR_CODES.INTERNAL_ERROR,
      "A3 算子耗时标定表尚未加载，无法重建完整账本",
      pointId,
    );
  }

  const deployment = evaluateWorkbenchDeployment(rec.recipe.deploymentInput);
  const run = runWorkbenchSimulationSync(deployment, {
    clientConcurrency: rec.recipe.clientConcurrency,
    execution: rec.recipe.execution,
  });
  verifyHydratedRunAgainstDigest(pointId, run, rec.checksum);

  const identity: RunIdentity = buildRunIdentity(deployment, {
    sessionId: options?.sessionId ?? rec.recipe.experimentId,
    runId: rec.point.runId,
    revision: options?.revision ?? 0,
  });
  const ledger = getOrBuildWorkbenchV2Ledger(run, identity);
  const summary = buildWorkbenchRunSummary(ledger);
  const wireSummary = packWorkbenchWireRunSummary(ledger, rec.recipe.deploymentInput, rec.recipe.conditional);
  const bytes = estimateBundleBytes(ledger.bundle) + 64 * 1024;
  store.setHydrated(pointId, {
    run,
    ledger,
    summary,
    wireSummary,
    bytes,
  });

  return Object.freeze({
    point: rec.point,
    pointId,
    runId: rec.point.runId,
    ledgerKey,
    run,
    ledger,
    summary,
    wireSummary,
    bundle: clonePlaybackIndexBundle(ledger.bundle),
  });
}

export function getDefaultSweepPointStore(): SweepPointStore {
  return defaultPointStore;
}

export function getDefaultStepTimeCache(): StepTimeCache {
  return defaultStepTimeCache;
}
