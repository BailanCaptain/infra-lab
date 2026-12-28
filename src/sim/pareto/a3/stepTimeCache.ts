import type { DeployPlanReport } from "../../modelspec/deployCalculator";
import { type Execution, snapshotExecution } from "./clockSupport";
import type { Batch, Clock, StepTime } from "./events";
import { kernelRevision } from "./kernels";
import { operatorClock, type StepBill } from "./operatorClock";
import {
  computeCanonicalQuantMapHash,
  computeCanonicalSpecHash,
  fnv1a64Hex,
} from "./workbenchV2Deployment";

export const DEFAULT_STEP_TIME_CACHE_MAX_BYTES = 48 * 1024 * 1024; // 48 MiB (§4.4)
export const DEFAULT_STEP_TIME_CACHE_MAX_ENTRIES = 250_000;
export const DEFAULT_STEP_TIME_CACHE_MAX_PLANS = 16;

export interface StepTimeCacheOptions {
  readonly maxBytes?: number;
  readonly maxEntries?: number;
  readonly maxPlanClocks?: number;
}

export interface CachedStepTimeEntry {
  readonly ms: number;
  readonly measured: boolean;
}

export interface StepTimeCacheStats {
  readonly hits: number;
  readonly misses: number;
  readonly evictions: number;
  readonly entries: number;
  readonly estimatedBytes: number;
  readonly maxBytes: number;
  readonly planClocks: number;
}

export interface WrapClockOptions {
  /** Optional timing calibration scope (e.g. empirical sample set hash). */
  readonly calibrationId?: string;
  /** Optional custom underlying clock (defaults to `operatorClock(plan, execution)`). */
  readonly baseClock?: Clock<StepTime>;
  /** Optional explicit scope key override when caller already hashed plan+execution. */
  readonly scopeKey?: string;
}

export interface StepTimeCache {
  wrapClock(
    plan: DeployPlanReport,
    execution?: Execution,
    options?: WrapClockOptions,
  ): Clock<CachedStepTimeEntry>;
  getStats(): StepTimeCacheStats;
  resetStats(): void;
  invalidatePlan(scopeKey: string): void;
  clear(): void;
}

function estimateEntryBytes(key: string): number {
  // JS UTF-16 string storage (~2 bytes/char) + Map node & frozen {ms, measured} overhead
  return key.length * 2 + 96;
}

function serializeExecutionScope(exec: Execution): string {
  return [
    exec.useProxies === undefined ? "u" : exec.useProxies ? "1" : "0",
    exec.prequeue === undefined ? "u" : exec.prequeue ? "1" : "0",
    exec.graphPadding === undefined ? "u" : exec.graphPadding ? "1" : "0",
    exec.reserveFullInput === undefined ? "u" : exec.reserveFullInput ? "1" : "0",
    exec.flashComm1 === undefined ? "u" : exec.flashComm1 ? "1" : "0",
    exec.fusedMc2 ?? "u",
  ].join("|");
}

/**
 * Deterministic scope key covering plan model/quant/hardware/topology/graph config,
 * rule version, kernel calibration revision, execution flags, and optional calibration ID.
 */
export function computePlanClockScopeKey(
  plan: DeployPlanReport,
  execution: Execution = {},
  calibrationId = "native",
): string {
  const exec = snapshotExecution(execution);
  const s = plan.inputSummary;
  const specHash = computeCanonicalSpecHash(plan.spec);
  const quantSig = computeCanonicalQuantMapHash(plan.quantPrecisionMap);
  const graphSig = plan.graphCapture
    ? `${plan.graphCapture.error ?? ""}:${plan.graphCapture.sharedTokenLimit ?? ""}:${plan.graphCapture.decodeTokens.join(",")}:${plan.graphCapture.mixedTokens.join(",")}`
    : "no-gc";
  const payload = JSON.stringify({
    k: kernelRevision,
    v: plan.version,
    c: calibrationId,
    e: serializeExecutionScope(exec),
    card: plan.card.id,
    model: specHash,
    qm: quantSig,
    nodes: plan.placement.nodes,
    perNode: plan.placement.perNode,
    cards: plan.placement.cards,
    s: [
      s.weightPrecision,
      s.effectiveWeightPrecision,
      s.activationDtype ?? "auto",
      s.kvCacheDtype,
      s.weightNzMode,
      s.effectiveBlockSize,
      s.tpSize,
      s.dpSize,
      s.dpLocalSize ?? null,
      s.ppSize,
      s.pcpSize,
      s.dcpSize,
      s.enableEp ? 1 : 0,
      s.enableSharedExpertDp ? 1 : 0,
      s.enableEplb ? 1 : 0,
      s.numRedundantExperts ?? 0,
      s.numSpecTokens ?? 0,
      s.cudagraphMode,
      s.enforceEager ? 1 : 0,
      s.enableMlapo ? 1 : 0,
      s.maxCudagraphCaptureSize ?? null,
      s.mc2TokensCapacity ?? null,
      s.useV2ModelRunner ?? null,
      s.maxModelLen,
      s.maxNumBatchedTokens,
      s.maxNumSeqs,
    ],
    gc: graphSig,
  });
  return `clk:${fnv1a64Hex(payload)}`;
}

/**
 * Build a collision-free exact key covering scope, full ordered chunks `(tokens, prefix)`,
 * ordered `contexts`, `logits`, `activeDp`, `groupRows`, `maxLaneRows`, `uniformDecode`,
 * `configuredDp`, and `activeLaneRows`, strictly distinguishing omitted (`undefined`)
 * from explicit values (§4.4).
 */
export function buildExactStepTimeKey(
  scopeKey: string,
  batch: Batch,
  activeDp: number,
  groupRows?: number,
  maxLaneRows?: number,
  uniformDecode?: boolean,
  configuredDp?: number,
  activeLaneRows?: readonly number[],
): string {
  const chunksPart =
    batch.chunks.length === 0 ? "" : batch.chunks.map((c) => `${c.tokens}/${c.prefix}`).join(",");
  const contextsPart = batch.contexts.length === 0 ? "" : batch.contexts.join(",");
  const lanesPart = activeLaneRows === undefined ? "u" : activeLaneRows.join(",");
  const uniformPart = uniformDecode === undefined ? "u" : uniformDecode ? "1" : "0";
  const groupPart = groupRows === undefined ? "u" : String(groupRows);
  const peakPart = maxLaneRows === undefined ? "u" : String(maxLaneRows);
  const cfgDpPart = configuredDp === undefined ? "u" : String(configuredDp);

  return `${scopeKey}|${activeDp}|${groupPart}|${peakPart}|${uniformPart}|${cfgDpPart}|${lanesPart}|${batch.logits}|${chunksPart}|${contextsPart}`;
}

/**
 * Exact step-time memoization cache with LRU eviction under a fixed memory budget.
 * Caches only `{ ms, measured }` (never partial/unverified operator bills) so cold
 * and warm sweeps stay 100% bit-identical to `simulatePlan` / `operatorClock`.
 */
export function createStepTimeCache(options?: StepTimeCacheOptions): StepTimeCache {
  const maxBytes = Math.max(64 * 1024, options?.maxBytes ?? DEFAULT_STEP_TIME_CACHE_MAX_BYTES);
  const maxEntries = Math.max(256, options?.maxEntries ?? DEFAULT_STEP_TIME_CACHE_MAX_ENTRIES);
  const maxPlanClocks = Math.max(1, options?.maxPlanClocks ?? DEFAULT_STEP_TIME_CACHE_MAX_PLANS);

  const entries = new Map<string, { readonly value: CachedStepTimeEntry; readonly bytes: number }>();
  const planClocks = new Map<string, Clock<StepBill>>();

  let estimatedBytes = 0;
  let hits = 0;
  let misses = 0;
  let evictions = 0;

  function touchEntry(
    key: string,
    node: { readonly value: CachedStepTimeEntry; readonly bytes: number },
  ): void {
    entries.delete(key);
    entries.set(key, node);
  }

  function putEntry(key: string, value: CachedStepTimeEntry): void {
    const existing = entries.get(key);
    if (existing) {
      estimatedBytes -= existing.bytes;
      entries.delete(key);
    }
    const bytes = estimateEntryBytes(key);
    if (bytes > maxBytes) return;
    while (entries.size >= maxEntries || estimatedBytes + bytes > maxBytes) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = entries.get(oldestKey)!;
      entries.delete(oldestKey);
      estimatedBytes -= oldest.bytes;
      evictions++;
    }
    entries.set(key, { value, bytes });
    estimatedBytes += bytes;
  }

  function getOrCreatePlanClock(scopeKey: string, plan: DeployPlanReport, exec: Execution): Clock<StepBill> {
    const existing = planClocks.get(scopeKey);
    if (existing) {
      planClocks.delete(scopeKey);
      planClocks.set(scopeKey, existing);
      return existing;
    }
    const created = operatorClock(plan, exec);
    if (planClocks.size >= maxPlanClocks) {
      const oldest = planClocks.keys().next().value;
      if (oldest !== undefined) planClocks.delete(oldest);
    }
    planClocks.set(scopeKey, created);
    return created;
  }

  function wrapClock(
    plan: DeployPlanReport,
    execution: Execution = {},
    wrapOptions?: WrapClockOptions,
  ): Clock<CachedStepTimeEntry> {
    const exec = snapshotExecution(execution);
    const scopeKey =
      wrapOptions?.scopeKey ?? computePlanClockScopeKey(plan, exec, wrapOptions?.calibrationId ?? "native");
    const underlying: Clock<StepTime> = wrapOptions?.baseClock ?? getOrCreatePlanClock(scopeKey, plan, exec);
    const configuredDp = underlying.configuredDp ?? plan.inputSummary.dpSize;

    const cachedClock: Clock<CachedStepTimeEntry> = (
      batch,
      activeDp,
      groupRows,
      maxLaneRows,
      uniformDecode,
      cfgDp,
      activeLaneRows,
    ) => {
      const key = buildExactStepTimeKey(
        scopeKey,
        batch,
        activeDp,
        groupRows,
        maxLaneRows,
        uniformDecode,
        cfgDp,
        activeLaneRows,
      );
      const hit = entries.get(key);
      if (hit) {
        hits++;
        touchEntry(key, hit);
        return hit.value;
      }
      misses++;
      const cost = underlying(batch, activeDp, groupRows, maxLaneRows, uniformDecode, cfgDp, activeLaneRows);
      const entry: CachedStepTimeEntry = Object.freeze({
        ms: cost.ms,
        measured: cost.measured === true,
      });
      putEntry(key, entry);
      return entry;
    };

    return Object.freeze(Object.assign(cachedClock, { configuredDp }));
  }

  function invalidatePlan(scopeKey: string): void {
    planClocks.delete(scopeKey);
    const prefix = `${scopeKey}|`;
    for (const [key, node] of entries) {
      if (key.startsWith(prefix)) {
        entries.delete(key);
        estimatedBytes -= node.bytes;
      }
    }
  }

  function clear(): void {
    entries.clear();
    planClocks.clear();
    estimatedBytes = 0;
  }

  function resetStats(): void {
    hits = 0;
    misses = 0;
    evictions = 0;
  }

  function getStats(): StepTimeCacheStats {
    return Object.freeze({
      hits,
      misses,
      evictions,
      entries: entries.size,
      estimatedBytes,
      maxBytes,
      planClocks: planClocks.size,
    });
  }

  return {
    wrapClock,
    getStats,
    resetStats,
    invalidatePlan,
    clear,
  };
}
