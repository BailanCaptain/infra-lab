import type { Job } from "../../../../../sim/pareto/a3/events";
import {
  GLM52_BASELINE_SCRIPT,
  GLM52_SYNTHETIC_TRACE_CSV,
} from "../../../../../sim/pareto/a3/glm52ChallengePreset";
import { parseWorkbenchTrafficCsv } from "../../../../../sim/pareto/a3/trace/scriptParser";
import type { WorkbenchConfigOverrides, WorkbenchModelInput } from "../../../../../sim/pareto/a3/trace/types";
import type { RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import type { WorkbenchPlayableSource } from "../../../../../sim/pareto/a3/workbenchV2Query";
import type {
  Axis,
  LoadPoint,
  Side,
  SweepPointSummary,
} from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import {
  DEFAULT_CLOSED_CONCURRENCIES,
  DEFAULT_OPEN_RATES,
} from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import type { SweepCurvePoint } from "../../../../../viz2d/workbench/perf/sweepPlotMath";
import type { PerfAxisKindV25, PerfWorkloadPresetV25 } from "./urlCodecV25";

export type IndexedJobV25 = Job & { readonly sourceKey: string };

/**
 * Default selected X slot for each Stage 03 axis mode (P1-03):
 * closed -> C=24, open -> λ=4 req/s, trace -> 1.
 */
export function defaultAxisXForKind(axisKind: PerfAxisKindV25): number {
  if (axisKind === "closed") return 24;
  if (axisKind === "open") return 4;
  return 1;
}

/**
 * Format AISBench `stage` field honestly for any sweep axis (P1-03):
 * closed -> `closed-c24`, open -> `open-r4`, isolated -> `iso-req17`, trace -> `trace`.
 */
export function formatAisBenchStageForAxis(axis: Axis): string {
  switch (axis.kind) {
    case "closed":
      return `closed-c${axis.concurrency}`;
    case "open":
      return `open-r${axis.rate}`;
    case "isolatedSingleReq":
      return `iso-req${axis.sourceReqId + 1}`;
    case "trace":
      return "trace";
  }
}

/**
 * Build deterministic workload jobs for sweep / trace runs (§7.1).
 * - `"trace36"`: original 36 CSV requests with original `ready` timestamps.
 * - `"sweep144"`: 4x repeated cohort (144 requests) with `ready = 0` for closed/open sweeps (S5).
 */
export function buildV25SweepJobs(
  rawCsv: string,
  customJobs: readonly Job[] | undefined,
  preset: PerfWorkloadPresetV25,
  axisKind: PerfAxisKindV25,
): readonly IndexedJobV25[] {
  const baseJobs: readonly Job[] =
    customJobs && customJobs.length > 0
      ? customJobs
      : parseWorkbenchTrafficCsv(rawCsv.trim() ? rawCsv : GLM52_SYNTHETIC_TRACE_CSV);

  const repeatRounds = preset === "sweep144" && axisKind !== "trace" ? 4 : 1;
  const zeroReady = axisKind !== "trace";
  const result: IndexedJobV25[] = [];
  let seq = 0;

  for (let round = 0; round < repeatRounds; round++) {
    for (let i = 0; i < baseJobs.length; i++) {
      const job = baseJobs[i]!;
      result.push({
        arrivalMs: zeroReady ? 0 : job.arrivalMs,
        input: job.input,
        output: job.output,
        ...(job.cachedTokens !== undefined ? { cachedTokens: job.cachedTokens } : {}),
        sourceKey: `r${round}:req${i}:seq${seq}`,
      });
      seq++;
    }
  }
  return result;
}

/**
 * Resolve the complete parent `jobs` list matching `source.requests` for isolated single-request rerun (P1-05).
 * Preserves `cachedTokens` and `sourceKey` from the parent cohort whenever available, and NEVER passes
 * a 1-element `[oneJob]` slice with a parent `sourceReqId > 0`.
 */
export function resolveParentJobsForIsolated(
  source: WorkbenchPlayableSource,
  rawCsv: string,
  customJobs: readonly Job[] | undefined,
  perfWorkloadPreset: PerfWorkloadPresetV25,
  perfAxisKind: PerfAxisKindV25,
): readonly IndexedJobV25[] {
  const requests = source.requests;
  const matchesCohort = (jobs: readonly IndexedJobV25[]): boolean => {
    if (jobs.length !== requests.length) return false;
    for (let i = 0; i < requests.length; i++) {
      const r = requests[i]!;
      const j = jobs[i]!;
      if (r.id !== i || r.inputTokens !== j.input || r.outputTokens !== j.output) {
        return false;
      }
    }
    return true;
  };

  const traceJobs = buildV25SweepJobs(rawCsv, customJobs, "trace36", "trace");
  if (matchesCohort(traceJobs)) return traceJobs;

  const sweepJobs = buildV25SweepJobs(rawCsv, customJobs, perfWorkloadPreset, perfAxisKind);
  if (matchesCohort(sweepJobs)) return sweepJobs;

  const closed144Jobs = buildV25SweepJobs(rawCsv, customJobs, "sweep144", "closed");
  if (matchesCohort(closed144Jobs)) return closed144Jobs;

  // Fallback: reconstruct full dense parent array preserving original indices
  const maxId = requests.reduce((mx, r) => Math.max(mx, r.id), -1);
  const byId = new Map(requests.map((r) => [r.id, r]));
  const reconstructed: IndexedJobV25[] = [];
  for (let id = 0; id <= maxId; id++) {
    const lc = byId.get(id);
    if (lc) {
      reconstructed.push({
        arrivalMs: lc.arrivalMs,
        input: lc.inputTokens,
        output: lc.outputTokens,
        sourceKey: `req:${id}`,
      });
    } else {
      reconstructed.push({
        arrivalMs: 0,
        input: 1,
        output: 1,
        sourceKey: `req:${id}`,
      });
    }
  }
  return reconstructed;
}

/** Resolve the list of Sweep axes for Stage 03 given axis mode & optional target point. */
export function buildV25SweepAxes(
  axisKind: PerfAxisKindV25,
  options?: {
    readonly traceKey?: string;
    readonly burstiness?: number;
    readonly clientCap?: number | null;
  },
): readonly Axis[] {
  if (axisKind === "closed") {
    return DEFAULT_CLOSED_CONCURRENCIES.map((concurrency) => ({ kind: "closed", concurrency }));
  }
  if (axisKind === "open") {
    const burstiness = options?.burstiness ?? 1;
    const clientCap = options?.clientCap ?? null;
    return DEFAULT_OPEN_RATES.map((rate) => ({ kind: "open", rate, burstiness, clientCap }));
  }
  return [{ kind: "trace", traceKey: options?.traceKey ?? "glm52-trace-36" }];
}

export function extractXSlotForAxis(axis: Axis): number {
  switch (axis.kind) {
    case "closed":
      return axis.concurrency;
    case "open":
      return axis.rate;
    case "trace":
      return 1;
    case "isolatedSingleReq":
      return axis.sourceReqId + 1;
  }
}

export function formatAxisShortLabel(axis: Axis): string {
  switch (axis.kind) {
    case "closed":
      return `C=${axis.concurrency}`;
    case "open":
      return `λ=${axis.rate}`;
    case "trace":
      return "固定轨迹";
    case "isolatedSingleReq":
      return `独占 #${axis.sourceReqId + 1}`;
  }
}

export function buildSweepCurvePoint(point: LoadPoint, summary: SweepPointSummary): SweepCurvePoint {
  return {
    point,
    summary,
    xValue: extractXSlotForAxis(point.axis),
    xLabel: formatAxisShortLabel(point.axis),
    previewProgress: point.tier === "preview" && point.n !== null ? { completed: point.n, total: 144 } : null,
  };
}

/**
 * Resolve the authoritative default initial clock and pinned request for a newly opened run (§1.1, §7.1):
 * - For 2P1D S3 (`prefillInstances=2, decodeInstances=1, round-robin-proxy`), anchors on #17 @ 13,669.000 ms
 *   so the reader immediately sees `#17 在 P01 等 D01 空出序列槽` with zero active purple pixels!
 * - For mixed S2 (`maxModelLen=8192`), anchors cleanly at the #01 2.439s ITL window midpoint when requested
 *   or at peak compute frame.
 */
export function resolveDefaultLiveAnchorV25(
  source: WorkbenchPlayableSource,
  preferred?: { readonly reqId?: RequestId | null; readonly clockMs?: number | null },
): { readonly clockMs: number; readonly reqId: RequestId | null } {
  const endMs = Math.max(0, source.playbackEndMs);
  if (preferred?.clockMs !== undefined && preferred.clockMs !== null && Number.isFinite(preferred.clockMs)) {
    return {
      clockMs: Math.max(0, Math.min(endMs, preferred.clockMs)),
      reqId: preferred.reqId ?? null,
    };
  }

  // S3 2P1D golden anchor: #17 (reqId 16) @ 13,669.000 ms
  if (
    source.topology === "pd" &&
    source.deployment.effectiveConfig.prefillInstances === 2 &&
    source.deployment.effectiveConfig.decodeInstances === 1 &&
    source.requests.some((lc) => lc.id === 16) &&
    endMs >= 13_669
  ) {
    return { clockMs: 13_669.0, reqId: preferred?.reqId ?? 16 };
  }

  // General P/D: pick first handoff wait or mid-run moment
  if (source.topology === "pd") {
    const firstTransfer = source.pdReservations.find(
      (tr) => (tr.payloadStartMs ?? tr.transferStartMs ?? 0) > 100,
    );
    if (firstTransfer) {
      const start = firstTransfer.payloadStartMs ?? firstTransfer.transferStartMs ?? 100;
      const preClock = Math.max(0, start - 1.5);
      return { clockMs: preClock, reqId: preferred?.reqId ?? firstTransfer.reqId };
    }
  }

  // General Mixed: anchor cleanly around S2 #01 ITL gap when 8192 challenge is active, else 25% of playback
  const req0 = source.requests.find((lc) => lc.id === 0);
  if (req0 && Number.isFinite(req0.firstTokenMs) && Number.isFinite(req0.endMs) && endMs >= 3600) {
    return {
      clockMs: Math.min(endMs, (1139.357693 + 3578.570202) / 2),
      reqId: preferred?.reqId ?? 0,
    };
  }

  return {
    clockMs: Math.min(endMs, endMs * 0.25),
    reqId: preferred?.reqId ?? source.requests[0]?.id ?? null,
  };
}

/**
 * Collect sorted unique timeline event timestamps (ms) for ArrowLeft/ArrowRight event stepping (§2.1, P2-06).
 * Merges ALL ledger token write events (`bundle.writeTimes`), resource ledger transitions
 * (`bundle.resourceEventTimes`: admit / allocate / reserve / preempt / ack / complete),
 * request lifecycle boundaries, P/D reservation & transfer protocol timestamps, and gateway decisions.
 */
export function collectEventClockAnchors(source: WorkbenchPlayableSource | null): readonly number[] {
  if (!source) return [];
  const raw: number[] = [0];

  // 1. All token writeback timestamps (e.g. all 4,848 output writes in S3 so ArrowRight never skips writes!)
  const writeTimes = source.bundle.writeTimes;
  for (let i = 0; i < writeTimes.length; i++) {
    raw.push(writeTimes[i]!);
  }

  // 2. All resource ledger transitions (admissions, allocations, preemptions, reserves, releases, completions)
  const resourceTimes = source.bundle.resourceEventTimes;
  for (let i = 0; i < resourceTimes.length; i++) {
    raw.push(resourceTimes[i]!);
  }

  // 3. Request lifecycle milestones & fallback writeTimestampsMs
  for (const lc of source.requests) {
    raw.push(lc.arrivalMs, lc.startMs, lc.prefillEndMs, lc.firstTokenMs, lc.endMs);
    if (writeTimes.length === 0 && lc.writeTimestampsMs.length > 0) {
      for (const wt of lc.writeTimestampsMs) raw.push(wt);
    }
  }

  // 4. P/D reservation & 4-phase transfer events (source reserve, target reserve, READ, payload, ACK, release)
  for (const tr of source.pdReservations) {
    raw.push(tr.sourceReserveMs, tr.prefillStartMs, tr.prefillEndMs, tr.sourceKvReleaseMs);
    if (tr.targetReserveMs !== null) raw.push(tr.targetReserveMs);
    if (tr.readIssuedMs !== undefined && tr.readIssuedMs !== null) raw.push(tr.readIssuedMs);
    if (tr.payloadStartMs !== undefined && tr.payloadStartMs !== null) raw.push(tr.payloadStartMs);
    if (tr.payloadEndMs !== undefined && tr.payloadEndMs !== null) raw.push(tr.payloadEndMs);
    if (tr.ackDoneMs !== undefined && tr.ackDoneMs !== null) raw.push(tr.ackDoneMs);
    if (tr.decodeStartMs !== null) raw.push(tr.decodeStartMs);
    if (tr.decodeEndMs !== null) raw.push(tr.decodeEndMs);
  }

  // 5. Gateway routing decisions
  if (source.pdGateway) {
    for (const dec of source.pdGateway.decisions) {
      raw.push(dec.timeMs);
    }
  }

  raw.push(source.playbackEndMs);
  raw.sort((a, b) => a - b);

  const unique: number[] = [];
  for (const t of raw) {
    if (!Number.isFinite(t) || t < 0) continue;
    const prev = unique[unique.length - 1];
    if (prev === undefined || t - prev > 1e-4) {
      unique.push(t);
    }
  }
  return unique;
}

/** Collect sorted unique compute step start/end boundaries for Shift+ArrowLeft/Right step stepping (§2.1). */
export function collectStepClockAnchors(source: WorkbenchPlayableSource | null): readonly number[] {
  if (!source) return [];
  const raw: number[] = [0];
  const stepTimes = source.bundle.stepTimes;
  // stepTimes has 4 Float64 per step: [startMs, computeEndMs, frameEndMs, cutoffMs]
  for (let i = 0; i < stepTimes.length; i += 4) {
    raw.push(stepTimes[i]!);
    if (i + 2 < stepTimes.length) raw.push(stepTimes[i + 2]!);
  }
  raw.push(source.playbackEndMs);
  raw.sort((a, b) => a - b);

  const unique: number[] = [];
  for (const t of raw) {
    if (!Number.isFinite(t) || t < 0) continue;
    const prev = unique[unique.length - 1];
    if (prev === undefined || t - prev > 1e-4) {
      unique.push(t);
    }
  }
  return unique;
}

export function stepClockToNeighbor(
  anchors: readonly number[],
  currentMs: number,
  direction: -1 | 1,
): number {
  if (anchors.length === 0) return Math.max(0, currentMs);
  const eps = 1e-3;
  if (direction > 0) {
    // Binary search for first anchor > currentMs + eps
    let lo = 0;
    let hi = anchors.length;
    const target = currentMs + eps;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (anchors[mid]! <= target) lo = mid + 1;
      else hi = mid;
    }
    return lo < anchors.length ? anchors[lo]! : anchors[anchors.length - 1]!;
  }
  // Binary search for last anchor < currentMs - eps
  let lo = 0;
  let hi = anchors.length;
  const target = currentMs - eps;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (anchors[mid]! < target) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 ? anchors[lo - 1]! : anchors[0]!;
}

/**
 * Registered short display name table for the 184px model badge in WorkbenchBar (§2.1, P2-07).
 * Eliminates arbitrary 16-character mid-word ellipsis truncation; full revision lives in SettingsDrawer.
 */
const REGISTERED_MODEL_SHORT_NAMES: readonly (readonly [RegExp, string])[] = [
  [/glm[-\s]?5\.4/i, "GLM-5.4"],
  [/glm[-\s]?5\.2/i, "GLM-5.2"],
  [/glm[-\s]?5\.3[-\s]?flash/i, "GLM-5.3-Flash"],
  [/glm[-\s]?5/i, "GLM-5"],
  [/deepseek[-\s]?v4\.1[-\s]?flash[-\s]?1214/i, "DS-V4.1-1214"],
  [/deepseek[-\s]?v4\.1/i, "DeepSeek-V4.1"],
  [/deepseek[-\s]?v3\.2/i, "DeepSeek-V3.2"],
  [/deepseek[-\s]?v3/i, "DeepSeek-V3"],
  [/deepseek[-\s]?v4/i, "DeepSeek-V4"],
  [/deepseek[-\s]?r1/i, "DeepSeek-R1"],
  [/qwen\s*4[-\s]?35b/i, "Qwen4-35B"],
  [/qwen\s*3\.5[-\s]?397b/i, "Qwen3.5-397B"],
  [/qwen\s*3[-\s]?32b/i, "Qwen3-32B"],
  [/qwen\s*3[-\s]?30b/i, "Qwen3-30B"],
  [/qwen\s*3[-\s]?8b/i, "Qwen3-8B"],
  [/qwen\s*3[-\s]?0\.6b/i, "Qwen3-0.6B"],
  [/qwen\s*2\.5[-\s]?72b/i, "Qwen2.5-72B"],
  [/hy4[-\s]?flash/i, "Hy4-Flash"],
  [/\bhy4\b/i, "HY4"],
  [/kimi[-\s]?k3\.1/i, "Kimi-K3.1-Pro"],
  [/kimi[-\s]?k2/i, "Kimi-K2"],
  [/minimax[-\s]?m3\.1/i, "MiniMax-M3.1"],
  [/minimax/i, "MiniMax"],
  [/llama[-\s]?3\.3[-\s]?70b/i, "Llama-3.3-70B"],
  [/llama[-\s]?3\.1[-\s]?70b/i, "Llama-3.1-70B"],
  [/llama[-\s]?3\.1[-\s]?8b/i, "Llama-3.1-8B"],
];

export function formatShortModelBadge(displayName: string, precisionLabel: string): string {
  const cleaned = displayName
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/\s*（[^）]*）/g, "")
    .trim();

  let shortName: string | null = null;
  for (const [pattern, registered] of REGISTERED_MODEL_SHORT_NAMES) {
    if (pattern.test(cleaned) || pattern.test(displayName)) {
      shortName = registered;
      break;
    }
  }

  if (!shortName) {
    // Strip trailing boilerplate suffixes cleanly rather than truncating mid-word with ellipsis
    const stripped = cleaned
      .replace(/[-_\s]+(instruct|chat|base|challenge|w8a8|w4a8|bf16|fp16|fp8|dynamic)$/gi, "")
      .trim();
    const firstToken = stripped.split(/\s+/)[0] ?? stripped;
    shortName = firstToken || "自定义模型";
  }

  const precShort = precisionLabel
    .replace(/\s+Dynamic$/i, "")
    .replace(/（试算）/g, "")
    .trim();
  return precShort ? `${shortName} · ${precShort}` : shortName;
}

export function formatDefaultScriptForPreset(presetId: string): string {
  return presetId === "glm-5.2-w8a8-challenge" ? GLM52_BASELINE_SCRIPT : "";
}

export function areOverridesEqual(a: WorkbenchConfigOverrides, b: WorkbenchConfigOverrides | null): boolean {
  if (!b) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof WorkbenchConfigOverrides>;
  for (const k of keys) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

export interface OriginCellContextV25 {
  readonly pointId: string;
  readonly metric: string;
  readonly column: string;
  readonly scrollTop: number;
  readonly perfViewMode: "curves" | "report";
  readonly reportSubView: "samples" | "window";
  readonly axisKind: PerfAxisKindV25;
  readonly side: Side;
  readonly selectedXValue: number | null;
}

export interface ModelConfigSnapshotV25 {
  readonly modelInput: WorkbenchModelInput;
  readonly scriptText: string;
  readonly rawTrafficCsv: string;
}
