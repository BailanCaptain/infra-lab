import type {
  AisBenchPerfReport,
  Cell,
  ClientSample,
  GoodputMigrationSummary,
  Links,
  MetricRow,
  Missing,
  Origin,
  SampleRef,
  Stat,
  StatMetric,
  Unit,
  WindowMetric,
  WindowRow,
} from "./aisBenchTypes";
import { AISBENCH_STATS } from "./aisBenchTypes";
import { sortedPercentile } from "./sampleStatistics";
import type { LaneKey, RequestId, RunId } from "./workbenchContracts";
import type { WorkbenchSimulationRun } from "./workbenchTrace";
import type { WorkbenchPlayableSource } from "./workbenchV2Query";
import type { Evidence, Slo, TimeRange } from "./workbenchV25Contracts";

export type {
  AisBenchPerfReport,
  Cell,
  ClientSample,
  GoodputMigrationSummary,
  Links,
  MetricQuery,
  MetricRow,
  Missing,
  Origin,
  ReverseLocateResult,
  SampleRef,
  Stat,
  StatMetric,
  Unit,
  WindowMetric,
  WindowRow,
} from "./aisBenchTypes";
export { AISBENCH_STATS };

export const STAT_METRICS: readonly StatMetric[] = Object.freeze([
  "TTFT",
  "TPOT",
  "ITL",
  "E2EL",
  "InputTokens",
  "OutputTokens",
  "OutputTokenThroughput",
  "PrefillTokenThroughput",
]);

export const WINDOW_METRICS: readonly WindowMetric[] = Object.freeze([
  "InputTokenThroughput",
  "OutputTokenThroughput",
  "TotalTokenThroughput",
  "RequestThroughput",
  "PrefillTokenThroughput",
  "Goodput",
  "Success",
  "SuccessRate",
  "Truncation",
  "TruncationRate",
  "Preemptions",
  "PreemptedRequests",
  "Failed",
  "Timeout",
  "Unfinished",
  "TotalInputTokens",
  "TotalGeneratedTokens",
  "Duration",
  "MeanConcurrency",
]);

const QUANTILE_BY_STAT: Readonly<Partial<Record<Stat, number>>> = Object.freeze({
  P50: 0.5,
  P75: 0.75,
  P90: 0.9,
  P95: 0.95,
  P99: 0.99,
});

export interface AisBenchWindowInput {
  readonly kind: "full" | "steady" | "custom";
  readonly rangeMs?: TimeRange | null;
  /** Required for full/steady windows when any request is unfinished and no explicit rangeMs is given. */
  readonly observationEndMs?: number | null;
  readonly inclusion?: string;
  readonly clockId?: string;
  /** Set false when cross-host / uncalibrated clocks prevent latency subtraction (§5.2). */
  readonly verifiedClock?: boolean;
}

export interface AisBenchReportInput {
  readonly pointId: string;
  readonly runId: RunId;
  readonly evidence: Evidence;
  readonly samples: readonly ClientSample[];
  readonly slo: Slo | null;
  readonly stage?: string;
  readonly boundary?: "sim-engine" | "client" | "server";
  readonly quantile?: "linear" | "source-defined" | "unknown";
  readonly origin?: Origin;
  readonly tool?: Partial<AisBenchPerfReport["tool"]>;
  readonly window?: AisBenchWindowInput;
  readonly samplesKey?: string | null;
  readonly warnings?: readonly string[];
  /** Explicit repeated same-condition runs to populate WindowRow.repetitions (never filled for a single run). */
  readonly repetitions?: readonly AisBenchPerfReport[];
  /** Optional explicit prefill window throughput when computed by an external verified calculator contract. */
  readonly explicitPrefillWindowThroughputTokPerSec?: number | null;
}

export type SampleSloVerdict = "pass" | "fail" | "excluded" | "unknown";

export interface SampleSloEvaluation {
  readonly sample: ClientSample;
  readonly verdict: SampleSloVerdict;
  readonly reasons: readonly string[];
}

export interface GoodputMigrationInput {
  readonly samples: readonly ClientSample[];
  readonly runId?: RunId;
}

export interface SimulateRequestLike {
  readonly id: number;
  readonly scheduledMs?: number | undefined;
  readonly arrivalMs: number;
  readonly firstMs: number;
  readonly endMs: number;
  readonly input: number;
  readonly output: number;
  readonly preemptions?: number | undefined;
  readonly writeTimestampsMs?: readonly number[] | undefined;
}

function isFiniteNum(v: number | null | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function makeMissingCell(missing: Missing): Cell {
  return { value: null, origin: null, links: null, missing };
}

function makeValueCell(value: number, origin: Origin, links: Links | null): Cell {
  return { value, origin, links, missing: null };
}

function makeMissingRow(
  unit: Unit,
  sampleUnit: MetricRow["sampleUnit"],
  missing: Missing,
  sampleCount: number | null,
  requestCount: number | null,
  sourceN: number | null,
): MetricRow {
  const cells = {} as Record<Stat, Cell>;
  for (const stat of AISBENCH_STATS) {
    cells[stat] = makeMissingCell(missing);
  }
  return {
    unit,
    sampleUnit,
    sampleCount,
    requestCount,
    sourceN,
    cells,
  };
}

/** Deterministic §5.2 sort order: (value, runId, sourceKey, intervalIndex, eventId). */
export function compareSampleRefs(a: SampleRef, b: SampleRef): number {
  if (a.value !== b.value) return a.value - b.value;
  const runCmp = a.runId.localeCompare(b.runId);
  if (runCmp !== 0) return runCmp;
  const srcCmp = (a.sourceKey ?? "").localeCompare(b.sourceKey ?? "");
  if (srcCmp !== 0) return srcCmp;
  const reqCmp = (a.reqId ?? -1) - (b.reqId ?? -1);
  if (reqCmp !== 0) return reqCmp;
  const intCmp = (a.intervalIndex ?? -1) - (b.intervalIndex ?? -1);
  if (intCmp !== 0) return intCmp;
  return (a.eventId ?? "").localeCompare(b.eventId ?? "");
}

function dedupeReqIds(refs: readonly SampleRef[]): RequestId[] {
  const seen = new Set<RequestId>();
  const out: RequestId[] = [];
  for (const r of refs) {
    if (r.reqId !== null && !seen.has(r.reqId)) {
      seen.add(r.reqId);
      out.push(r.reqId);
    }
  }
  return out;
}

function dedupeRunIds(refs: readonly SampleRef[]): RunId[] {
  const seen = new Set<RunId>();
  const out: RunId[] = [];
  for (const r of refs) {
    if (!seen.has(r.runId)) {
      seen.add(r.runId);
      out.push(r.runId);
    }
  }
  return out;
}

/**
 * Compute linear-interpolated quantile and exact contributor weights (§5.2).
 * Uses `sampleStatistics.sortedPercentile` for value parity and assigns
 * weights `j - h` and `h - i` for `h = (n - 1) * q`, `i = floor(h)`, `j = ceil(h)`.
 */
export function computeDistributionRow(
  rawRefs: readonly SampleRef[],
  unit: Unit,
  sampleUnit: MetricRow["sampleUnit"],
  origin: Origin,
  requestCount: number,
  includeLinks: boolean,
): MetricRow {
  if (rawRefs.length === 0) {
    return makeMissingRow(unit, sampleUnit, "empty", 0, requestCount, 0);
  }

  const sorted = [...rawRefs].sort(compareSampleRefs);
  const values = sorted.map((r) => r.value);
  const n = sorted.length;
  const sum = values.reduce((acc, v) => acc + v, 0);
  const avgVal = sum / n;
  const minVal = values[0]!;
  const maxVal = values[n - 1]!;

  const buildLinks = (contributors: SampleRef[], statValue: number): Links | null => {
    if (!includeLinks) return null;
    const aboveThresholdRefs = sorted.filter((r) => r.value > statValue);
    const tiedRefs = sorted.filter((r) => r.value === statValue);
    return {
      contributors,
      contributorReqIds: dedupeReqIds(contributors),
      aboveThresholdReqIds: dedupeReqIds(aboveThresholdRefs),
      aboveThresholdRefs,
      tiedReqIds: dedupeReqIds(tiedRefs),
      contributorRunIds: dedupeRunIds(contributors),
    };
  };

  const cells = {} as Record<Stat, Cell>;

  // Avg: all n items with equal weight 1/n
  const avgContribs = sorted.map((r) => ({ ...r, weight: 1 / n }));
  cells.Avg = makeValueCell(avgVal, origin, buildLinks(avgContribs, avgVal));

  // Min: all tied minimums with equal weight 1/k
  const minItems = sorted.filter((r) => r.value === minVal);
  const minContribs = minItems.map((r) => ({ ...r, weight: 1 / minItems.length }));
  cells.Min = makeValueCell(minVal, origin, buildLinks(minContribs, minVal));

  // Max: all tied maximums with equal weight 1/k
  const maxItems = sorted.filter((r) => r.value === maxVal);
  const maxContribs = maxItems.map((r) => ({ ...r, weight: 1 / maxItems.length }));
  cells.Max = makeValueCell(maxVal, origin, buildLinks(maxContribs, maxVal));

  // Linear quantiles: P50, P75, P90, P95, P99
  for (const stat of ["P50", "P75", "P90", "P95", "P99"] as const) {
    const q = QUANTILE_BY_STAT[stat]!;
    const val = sortedPercentile(values, q);
    const h = (n - 1) * q;
    const i = Math.floor(h);
    const j = Math.ceil(h);
    const contributors: SampleRef[] =
      i === j
        ? [{ ...sorted[i]!, weight: 1 }]
        : [
            { ...sorted[i]!, weight: j - h },
            { ...sorted[j]!, weight: h - i },
          ];
    cells[stat] = makeValueCell(val, origin, buildLinks(contributors, val));
  }

  return {
    unit,
    sampleUnit,
    sampleCount: n,
    requestCount,
    sourceN: n,
    cells,
  };
}

function hasActiveSlo(slo: Slo | null): slo is Slo {
  if (!slo) return false;
  return (
    slo.ttftMs !== null ||
    slo.tpotMs !== null ||
    slo.e2elMs !== null ||
    slo.maxItlMs !== null ||
    slo.requireUntruncated
  );
}

/** Extract adjacent valid output intervals `u[j+1] - u[j]` for one sample without fabricating tokens (§5.2). */
export function extractSampleItlIntervals(sample: ClientSample): readonly {
  readonly intervalIndex: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly dtMs: number;
  readonly startEventId: string;
  readonly endEventId: string;
}[] {
  if (sample.status !== "success" || !sample.events || sample.events.length < 2) {
    return [];
  }
  const out: {
    intervalIndex: number;
    startMs: number;
    endMs: number;
    dtMs: number;
    startEventId: string;
    endEventId: string;
  }[] = [];
  for (let j = 0; j < sample.events.length - 1; j++) {
    const a = sample.events[j]!;
    const b = sample.events[j + 1]!;
    if (!isFiniteNum(a.tMs) || !isFiniteNum(b.tMs)) continue;
    const dt = b.tMs - a.tMs;
    if (dt < 0) continue;
    out.push({
      intervalIndex: j,
      startMs: a.tMs,
      endMs: b.tMs,
      dtMs: dt,
      startEventId: a.id,
      endEventId: b.id,
    });
  }
  return out;
}

/** Evaluate a single ClientSample against an active Slo (§5.2). */
export function evaluateSampleSlo(sample: ClientSample, slo: Slo): SampleSloEvaluation {
  if (sample.status !== "success") {
    return { sample, verdict: "fail", reasons: [`status:${sample.status}`] };
  }

  // Single-token exclusion takes precedence when TPOT or maxItl threshold is enabled
  const isSingleToken = sample.outputTokens === 1;
  const usesDecodeRateGate = slo.tpotMs !== null || slo.maxItlMs !== null;
  if (isSingleToken && usesDecodeRateGate && slo.singleToken === "exclude") {
    return { sample, verdict: "excluded", reasons: ["single-token-excluded"] };
  }

  const reasons: string[] = [];
  let hasUnknown = false;

  if (slo.requireUntruncated) {
    if (sample.finishReason === null) {
      hasUnknown = true;
      reasons.push("missing:finishReason");
    } else if (sample.finishReason.toLowerCase() === "length") {
      reasons.push("truncated:length");
    }
  }

  if (slo.ttftMs !== null) {
    if (!isFiniteNum(sample.sentMs) || !isFiniteNum(sample.firstMs)) {
      hasUnknown = true;
      reasons.push("missing:TTFT");
    } else if (sample.firstMs - sample.sentMs > slo.ttftMs) {
      reasons.push("exceeded:TTFT");
    }
  }

  if (slo.e2elMs !== null) {
    if (!isFiniteNum(sample.sentMs) || !isFiniteNum(sample.endMs)) {
      hasUnknown = true;
      reasons.push("missing:E2EL");
    } else if (sample.endMs - sample.sentMs > slo.e2elMs) {
      reasons.push("exceeded:E2EL");
    }
  }

  if (slo.tpotMs !== null) {
    if (!isFiniteNum(sample.outputTokens) || sample.outputTokens < 1) {
      hasUnknown = true;
      reasons.push("missing:outputTokens");
    } else if (sample.outputTokens === 1) {
      if (slo.singleToken === "fail") {
        reasons.push("single-token:fail");
      } else if (slo.singleToken === "zeroForSlo") {
        if (0 > slo.tpotMs) reasons.push("exceeded:TPOT");
      }
    } else {
      if (!isFiniteNum(sample.firstMs) || !isFiniteNum(sample.endMs)) {
        hasUnknown = true;
        reasons.push("missing:TPOT");
      } else {
        const tpot = (sample.endMs - sample.firstMs) / (sample.outputTokens - 1);
        if (tpot > slo.tpotMs) reasons.push("exceeded:TPOT");
      }
    }
  }

  if (slo.maxItlMs !== null) {
    if (sample.outputTokens === 1) {
      if (slo.singleToken === "fail") {
        reasons.push("single-token:fail");
      } else if (slo.singleToken === "zeroForSlo" && 0 > slo.maxItlMs) {
        reasons.push("exceeded:maxITL");
      }
    } else {
      const intervals = extractSampleItlIntervals(sample);
      if (intervals.length === 0) {
        hasUnknown = true;
        reasons.push("missing:ITL");
      } else {
        let maxItl = 0;
        for (const item of intervals) {
          if (item.dtMs > maxItl) maxItl = item.dtMs;
        }
        if (maxItl > slo.maxItlMs) reasons.push("exceeded:maxITL");
      }
    }
  }

  if (hasUnknown) {
    return { sample, verdict: "unknown", reasons };
  }
  return { sample, verdict: reasons.length === 0 ? "pass" : "fail", reasons };
}

function makeSampleRef(
  runId: RunId,
  sample: ClientSample,
  value: number,
  rangeMs: TimeRange | null,
  intervalIndex: number | null = null,
  eventId: string | null = null,
  lane: LaneKey | null = null,
  stepIndex: number | null = null,
): SampleRef {
  return {
    runId,
    reqId: sample.reqId,
    sourceKey: sample.sourceKey,
    intervalIndex,
    eventId,
    lane,
    stepIndex,
    rangeMs,
    value,
    weight: 1,
  };
}

function makeWindowLinks(refs: readonly SampleRef[], includeLinks: boolean): Links | null {
  if (!includeLinks) return null;
  const n = refs.length;
  const contributors = n > 0 ? refs.map((r) => ({ ...r, weight: 1 / n })) : [];
  return {
    contributors,
    contributorReqIds: dedupeReqIds(contributors),
    aboveThresholdReqIds: [],
    aboveThresholdRefs: [],
    tiedReqIds: [],
    contributorRunIds: dedupeRunIds(contributors),
  };
}

function resolveScopedSamplesAndWindow(
  samples: readonly ClientSample[],
  windowInput: AisBenchWindowInput | undefined,
  warnings: string[],
): {
  readonly scopedSamples: readonly ClientSample[];
  readonly kind: "full" | "steady" | "custom";
  readonly rangeMs: TimeRange | null;
  readonly durationMs: number | null;
  readonly inclusion: string;
  readonly clockId: string;
  readonly verifiedClock: boolean;
} {
  const kind = windowInput?.kind ?? "full";
  const clockId = windowInput?.clockId ?? "sim-clock";
  const verifiedClock = windowInput?.verifiedClock ?? true;

  if (kind === "custom" && windowInput?.rangeMs) {
    const [wStart, wEnd] = windowInput.rangeMs;
    const durationMs = wEnd - wStart;
    const scoped: ClientSample[] = [];
    for (const s of samples) {
      if (!isFiniteNum(s.sentMs) || s.sentMs < wStart || s.sentMs > wEnd) continue;
      if (s.status === "success" && (!isFiniteNum(s.endMs) || s.endMs > wEnd)) {
        scoped.push({ ...s, status: "unfinished", endMs: null });
      } else {
        scoped.push(s);
      }
    }
    return {
      scopedSamples: scoped,
      kind,
      rangeMs: [wStart, wEnd],
      durationMs,
      inclusion: windowInput.inclusion ?? "sent-in-window;unfinished-at-tail",
      clockId,
      verifiedClock,
    };
  }

  if (windowInput?.rangeMs) {
    const [wStart, wEnd] = windowInput.rangeMs;
    return {
      scopedSamples: samples,
      kind,
      rangeMs: [wStart, wEnd],
      durationMs: wEnd - wStart,
      inclusion: windowInput.inclusion ?? (kind === "steady" ? "steady-window" : "full-run"),
      clockId,
      verifiedClock,
    };
  }

  let minSent = Infinity;
  let maxEnd = -Infinity;
  let hasUnfinished = false;
  for (const s of samples) {
    if (isFiniteNum(s.sentMs) && s.sentMs < minSent) minSent = s.sentMs;
    if (isFiniteNum(s.endMs) && s.endMs > maxEnd) maxEnd = s.endMs;
    if (s.status === "unfinished") hasUnfinished = true;
  }

  if (hasUnfinished) {
    if (isFiniteNum(windowInput?.observationEndMs) && Number.isFinite(minSent)) {
      const obsEnd = Math.max(maxEnd, windowInput!.observationEndMs);
      return {
        scopedSamples: samples,
        kind,
        rangeMs: [minSent, obsEnd],
        durationMs: obsEnd - minSent,
        inclusion: windowInput?.inclusion ?? "full-run-with-observation-cutoff",
        clockId,
        verifiedClock,
      };
    }
    warnings.push("存在未完成请求且未提供观测截止时间，窗口时长与吞吐留空");
    return {
      scopedSamples: samples,
      kind,
      rangeMs: null,
      durationMs: null,
      inclusion: windowInput?.inclusion ?? "full-run-missing-cutoff",
      clockId,
      verifiedClock,
    };
  }

  if (Number.isFinite(minSent) && Number.isFinite(maxEnd)) {
    return {
      scopedSamples: samples,
      kind,
      rangeMs: [minSent, maxEnd],
      durationMs: maxEnd - minSent,
      inclusion: windowInput?.inclusion ?? (kind === "steady" ? "steady-window" : "full-run"),
      clockId,
      verifiedClock,
    };
  }

  return {
    scopedSamples: samples,
    kind,
    rangeMs: null,
    durationMs: null,
    inclusion: windowInput?.inclusion ?? "full-run",
    clockId,
    verifiedClock,
  };
}

function buildRepetitionsRow(
  metric: WindowMetric,
  unit: Unit,
  repetitions: readonly AisBenchPerfReport[] | undefined,
): MetricRow | null {
  if (!repetitions || repetitions.length === 0) return null;
  const refs: SampleRef[] = [];
  for (const rep of repetitions) {
    const cell = rep.totals[metric].scalar;
    if (cell.value !== null && Number.isFinite(cell.value)) {
      refs.push({
        runId: rep.runId,
        reqId: null,
        sourceKey: rep.pointId,
        intervalIndex: null,
        eventId: null,
        lane: null,
        stepIndex: null,
        rangeMs: rep.window.rangeMs,
        value: cell.value,
        weight: 1,
      });
    }
  }
  if (refs.length === 0) {
    return makeMissingRow(unit, "run", "empty", 0, 0, 0);
  }
  return computeDistributionRow(refs, unit, "run", "derived", refs.length, true);
}

/**
 * Build a complete V25.1 AISBench Performance Report (§5.1–§5.2).
 *
 * Strictly enforces:
 * - Single-run window metrics populate only `WindowRow.scalar` (never replicated across 8 percentile columns).
 * - `TPOT` distribution includes only successful requests with `outputTokens > 1`; single-token requests
 *   never inject `0` into ordinary `TPOT` percentiles and follow `slo.singleToken` exclusively in SLO checks.
 * - `ITL` flattens adjacent output intervals `u[j+1] - u[j]` with independent `itlRequestCount` and `itlIntervalCount`.
 * - Physics/blocked/summary-only evidence never fabricates fake P95/P99 or event links.
 */
export function buildAisBenchReport(input: AisBenchReportInput): AisBenchPerfReport {
  const warnings: string[] = [...(input.warnings ?? [])];
  const origin: Origin =
    input.origin ??
    (input.evidence.kind === "sim"
      ? "simulated"
      : input.evidence.kind === "measured"
        ? "imported"
        : "derived");

  const tool: AisBenchPerfReport["tool"] = {
    name: input.tool?.name ?? (input.evidence.kind === "measured" ? "AISBench" : "sim"),
    version: input.tool?.version ?? "v25.1",
    calculator: input.tool?.calculator ?? "default_perf",
    contractId: input.tool?.contractId ?? "v25.sim-engine.v1",
    sourceKey: input.tool?.sourceKey ?? input.pointId,
    statsList: input.tool?.statsList ?? AISBENCH_STATS,
  };

  const boundary = input.boundary ?? (input.evidence.kind === "sim" ? "sim-engine" : "client");
  const quantile = input.quantile ?? "linear";
  const stage = input.stage ?? "all";

  const hasDetailSamples =
    input.samples.length > 0 &&
    (input.evidence.kind === "sim" ||
      (input.evidence.kind === "measured" && input.evidence.detail !== "summary"));

  const includeLinks = hasDetailSamples;

  const { scopedSamples, kind, rangeMs, durationMs, inclusion, clockId, verifiedClock } =
    resolveScopedSamplesAndWindow(input.samples, input.window, warnings);

  // Guard: non-detail evidence (physics, interpolation, blocked, unsupported) with no samples
  if (
    !hasDetailSamples &&
    (input.evidence.kind === "physics" ||
      input.evidence.kind === "interpolation" ||
      input.evidence.kind === "blocked" ||
      input.evidence.kind === "unsupported")
  ) {
    const reason: Missing =
      input.evidence.kind === "physics" || input.evidence.kind === "interpolation"
        ? "insufficient-detail"
        : "not-applicable";
    const emptyRows = {
      TTFT: makeMissingRow("ms", "request", reason, null, null, null),
      TPOT: makeMissingRow("ms", "request", reason, null, null, null),
      ITL: makeMissingRow("ms", "interval", reason, null, null, null),
      E2EL: makeMissingRow("ms", "request", reason, null, null, null),
      InputTokens: makeMissingRow("token", "request", reason, null, null, null),
      OutputTokens: makeMissingRow("token", "request", reason, null, null, null),
      OutputTokenThroughput: makeMissingRow("tok/s", "request", reason, null, null, null),
      PrefillTokenThroughput: makeMissingRow("tok/s", "request", reason, null, null, null),
    } satisfies Record<StatMetric, MetricRow>;

    const makeEmptyWin = (unit: Unit): WindowRow => ({
      unit,
      scalar: makeMissingCell(reason),
      repetitions: null,
    });
    const emptyTotals: Record<WindowMetric, WindowRow> = {
      InputTokenThroughput: makeEmptyWin("tok/s"),
      OutputTokenThroughput: makeEmptyWin("tok/s"),
      TotalTokenThroughput: makeEmptyWin("tok/s"),
      RequestThroughput: makeEmptyWin("req/s"),
      PrefillTokenThroughput: makeEmptyWin("tok/s"),
      Goodput: makeEmptyWin("req/s"),
      Success: makeEmptyWin("req"),
      SuccessRate: makeEmptyWin("ratio"),
      Truncation: makeEmptyWin("req"),
      TruncationRate: makeEmptyWin("ratio"),
      Preemptions: makeEmptyWin("event"),
      PreemptedRequests: makeEmptyWin("req"),
      Failed: makeEmptyWin("req"),
      Timeout: makeEmptyWin("req"),
      Unfinished: makeEmptyWin("req"),
      TotalInputTokens: makeEmptyWin("token"),
      TotalGeneratedTokens: makeEmptyWin("token"),
      Duration: makeEmptyWin("s"),
      MeanConcurrency: makeEmptyWin("req"),
    };
    return {
      schema: "v25.1",
      pointId: input.pointId,
      runId: input.runId,
      evidence: input.evidence,
      tool,
      stage,
      window: { kind, rangeMs, durationMs, inclusion, clockId },
      boundary,
      quantile: "unknown",
      slo: input.slo,
      requestCount: null,
      itlIntervalCount: null,
      itlRequestCount: null,
      sampleRows: emptyRows,
      totals: emptyTotals,
      counts: {
        success: null,
        failed: null,
        timeout: null,
        unfinished: null,
        passed: null,
        excluded: null,
        truncationKnown: null,
        preemptionsKnown: null,
      },
      samplesKey: null,
      warnings,
    };
  }

  // Partition mutually exclusive request statuses
  let successCount = 0;
  let failedCount = 0;
  let timeoutCount = 0;
  let unfinishedCount = 0;
  let truncationKnown = 0;
  let truncationCount = 0;
  let preemptionsKnown = 0;
  let preemptionEventsTotal = 0;
  const preemptedReqRefs: SampleRef[] = [];

  const successRefs: SampleRef[] = [];
  const failedRefs: SampleRef[] = [];
  const timeoutRefs: SampleRef[] = [];
  const unfinishedRefs: SampleRef[] = [];
  const truncatedRefs: SampleRef[] = [];

  const ttftRefs: SampleRef[] = [];
  const tpotRefs: SampleRef[] = [];
  const itlRefs: SampleRef[] = [];
  const e2elRefs: SampleRef[] = [];
  const inputTokRefs: SampleRef[] = [];
  const outputTokRefs: SampleRef[] = [];
  const reqOutTpsRefs: SampleRef[] = [];
  const reqPrefillTpsRefs: SampleRef[] = [];

  let itlRequestCount = 0;
  let sumInputSuccess = 0;
  let sumOutputSuccess = 0;
  let inputKnownSuccess = 0;
  let outputKnownSuccess = 0;

  for (const s of scopedSamples) {
    const sampleRange: TimeRange | null =
      isFiniteNum(s.sentMs) && isFiniteNum(s.endMs) ? [s.sentMs, s.endMs] : null;

    if (s.preemptions !== null && Number.isFinite(s.preemptions)) {
      preemptionsKnown++;
      preemptionEventsTotal += s.preemptions;
      if (s.preemptions > 0) {
        preemptedReqRefs.push(makeSampleRef(input.runId, s, s.preemptions, sampleRange));
      }
    }

    if (s.status === "failed") {
      failedCount++;
      failedRefs.push(makeSampleRef(input.runId, s, 1, sampleRange));
      continue;
    }
    if (s.status === "timeout") {
      timeoutCount++;
      timeoutRefs.push(makeSampleRef(input.runId, s, 1, sampleRange));
      continue;
    }
    if (s.status === "unfinished") {
      unfinishedCount++;
      unfinishedRefs.push(makeSampleRef(input.runId, s, 1, sampleRange));
      continue;
    }

    // status === "success"
    successCount++;
    successRefs.push(makeSampleRef(input.runId, s, 1, sampleRange));

    if (s.finishReason !== null) {
      truncationKnown++;
      if (s.finishReason.toLowerCase() === "length") {
        truncationCount++;
        truncatedRefs.push(makeSampleRef(input.runId, s, 1, sampleRange));
      }
    }

    if (isFiniteNum(s.inputTokens)) {
      inputKnownSuccess++;
      sumInputSuccess += s.inputTokens;
      inputTokRefs.push(makeSampleRef(input.runId, s, s.inputTokens, sampleRange));
    }
    if (isFiniteNum(s.outputTokens)) {
      outputKnownSuccess++;
      sumOutputSuccess += s.outputTokens;
      outputTokRefs.push(makeSampleRef(input.runId, s, s.outputTokens, sampleRange));
    }

    if (verifiedClock) {
      let ttft: number | null = null;
      let e2el: number | null = null;

      if (isFiniteNum(s.sentMs) && isFiniteNum(s.firstMs) && s.firstMs >= s.sentMs) {
        ttft = s.firstMs - s.sentMs;
        ttftRefs.push(makeSampleRef(input.runId, s, ttft, [s.sentMs, s.firstMs]));
      }
      if (isFiniteNum(s.sentMs) && isFiniteNum(s.endMs) && s.endMs >= s.sentMs) {
        e2el = s.endMs - s.sentMs;
        e2elRefs.push(makeSampleRef(input.runId, s, e2el, [s.sentMs, s.endMs]));
      }
      // §5.2: TPOT strictly excludes outputTokens <= 1 from ordinary percentiles!
      if (
        isFiniteNum(s.outputTokens) &&
        s.outputTokens > 1 &&
        isFiniteNum(s.firstMs) &&
        isFiniteNum(s.endMs) &&
        s.endMs >= s.firstMs
      ) {
        const tpot = (s.endMs - s.firstMs) / (s.outputTokens - 1);
        tpotRefs.push(makeSampleRef(input.runId, s, tpot, [s.firstMs, s.endMs]));
      }

      const intervals = extractSampleItlIntervals(s);
      if (intervals.length > 0) {
        itlRequestCount++;
        for (const itv of intervals) {
          itlRefs.push(
            makeSampleRef(
              input.runId,
              s,
              itv.dtMs,
              [itv.startMs, itv.endMs],
              itv.intervalIndex,
              itv.endEventId,
            ),
          );
        }
      }

      if (isFiniteNum(s.outputTokens) && e2el !== null && e2el > 0) {
        reqOutTpsRefs.push(makeSampleRef(input.runId, s, (1000 * s.outputTokens) / e2el, sampleRange));
      }
      if (isFiniteNum(s.inputTokens) && ttft !== null && ttft > 0) {
        reqPrefillTpsRefs.push(
          makeSampleRef(
            input.runId,
            s,
            (1000 * s.inputTokens) / ttft,
            isFiniteNum(s.sentMs) && isFiniteNum(s.firstMs) ? [s.sentMs, s.firstMs] : sampleRange,
          ),
        );
      }
    }
  }

  const totalCount = scopedSamples.length;
  if (truncationKnown > 0 && truncationKnown < successCount) {
    warnings.push(`截断状态仅覆盖 ${truncationKnown}/${successCount} 条成功请求`);
  }
  if (preemptionsKnown > 0 && preemptionsKnown < totalCount) {
    warnings.push(`抢占日志仅覆盖 ${preemptionsKnown}/${totalCount} 条请求`);
  }
  if (!verifiedClock) {
    warnings.push("时钟未校准（unverified-clock），跨边界时延分布已置空");
  }

  const makeTimeRow = (
    refs: SampleRef[],
    unit: Unit,
    sampleUnit: MetricRow["sampleUnit"],
    reqCnt: number,
    rowOrigin: Origin,
  ) =>
    !verifiedClock
      ? makeMissingRow(unit, sampleUnit, "unverified-clock", 0, reqCnt, 0)
      : computeDistributionRow(refs, unit, sampleUnit, rowOrigin, reqCnt, includeLinks);

  const sampleRows: Record<StatMetric, MetricRow> = {
    TTFT: makeTimeRow(ttftRefs, "ms", "request", ttftRefs.length, origin),
    TPOT: makeTimeRow(tpotRefs, "ms", "request", tpotRefs.length, origin),
    ITL: makeTimeRow(itlRefs, "ms", "interval", itlRequestCount, origin),
    E2EL: makeTimeRow(e2elRefs, "ms", "request", e2elRefs.length, origin),
    InputTokens: computeDistributionRow(
      inputTokRefs,
      "token",
      "request",
      origin,
      inputTokRefs.length,
      includeLinks,
    ),
    OutputTokens: computeDistributionRow(
      outputTokRefs,
      "token",
      "request",
      origin,
      outputTokRefs.length,
      includeLinks,
    ),
    OutputTokenThroughput: makeTimeRow(reqOutTpsRefs, "tok/s", "request", reqOutTpsRefs.length, "derived"),
    PrefillTokenThroughput: makeTimeRow(
      reqPrefillTpsRefs,
      "tok/s",
      "request",
      reqPrefillTpsRefs.length,
      "derived",
    ),
  };

  // Evaluate SLO / Goodput
  let passedCount: number | null = null;
  let excludedCount: number | null = null;
  let sloUnknownCount = 0;
  const passedRefs: SampleRef[] = [];

  const sloActive = hasActiveSlo(input.slo);
  if (sloActive && verifiedClock) {
    passedCount = 0;
    excludedCount = 0;
    for (const s of scopedSamples) {
      const evalRes = evaluateSampleSlo(s, input.slo!);
      if (evalRes.verdict === "pass") {
        passedCount++;
        const rRange: TimeRange | null =
          isFiniteNum(s.sentMs) && isFiniteNum(s.endMs) ? [s.sentMs, s.endMs] : null;
        passedRefs.push(makeSampleRef(input.runId, s, 1, rRange));
      } else if (evalRes.verdict === "excluded") {
        excludedCount++;
      } else if (evalRes.verdict === "unknown") {
        sloUnknownCount++;
      }
    }
    if (sloUnknownCount > 0) {
      warnings.push(`Goodput 不可计算：有 ${sloUnknownCount} 条样本缺少已启用 SLO 所需字段`);
      passedCount = null;
    }
  }

  // Window duration & throughput scalars
  const hasWindow = durationMs !== null && Number.isFinite(durationMs);
  const windowMissing: Missing | null =
    totalCount === 0 ? "empty" : !hasWindow ? "insufficient-detail" : durationMs <= 0 ? "zero-window" : null;
  const windowSec = hasWindow && durationMs > 0 ? durationMs / 1000 : null;

  const makeWindowRow = (metric: WindowMetric, unit: Unit, scalar: Cell): WindowRow => ({
    unit,
    scalar,
    repetitions: buildRepetitionsRow(metric, unit, input.repetitions),
  });

  const makeThroughputScalar = (
    numerator: number,
    hasNumerator: boolean,
    refs: readonly SampleRef[],
  ): Cell => {
    if (windowMissing !== null) return makeMissingCell(windowMissing);
    if (!hasNumerator && successCount > 0) return makeMissingCell("not-collected");
    return makeValueCell(numerator / windowSec!, origin, makeWindowLinks(refs, includeLinks));
  };

  // MeanConcurrency: sum of in-flight overlap inside [wStart, wEnd] divided by durationMs (§5.2)
  let meanConcurrencyCell: Cell;
  if (windowMissing !== null || !rangeMs) {
    meanConcurrencyCell = makeMissingCell(windowMissing ?? "insufficient-detail");
  } else {
    const [wStart, wEnd] = rangeMs;
    let totalInFlightMs = 0;
    let sentKnown = 0;
    const activeRefs: SampleRef[] = [];
    for (const s of scopedSamples) {
      if (!isFiniteNum(s.sentMs)) continue;
      sentKnown++;
      const sEnd = isFiniteNum(s.endMs) ? s.endMs : wEnd;
      const overlap = Math.max(0, Math.min(sEnd, wEnd) - Math.max(s.sentMs, wStart));
      totalInFlightMs += overlap;
      if (overlap > 0) {
        activeRefs.push(
          makeSampleRef(input.runId, s, overlap, [Math.max(s.sentMs, wStart), Math.min(sEnd, wEnd)]),
        );
      }
    }
    meanConcurrencyCell =
      sentKnown === 0
        ? makeMissingCell("empty")
        : makeValueCell(totalInFlightMs / durationMs!, origin, makeWindowLinks(activeRefs, includeLinks));
  }

  let goodputCell: Cell;
  if (!sloActive) {
    goodputCell = makeMissingCell("not-applicable");
  } else if (!verifiedClock) {
    goodputCell = makeMissingCell("unverified-clock");
  } else if (sloUnknownCount > 0) {
    goodputCell = makeMissingCell("insufficient-detail");
  } else if (windowMissing !== null) {
    goodputCell = makeMissingCell(windowMissing);
  } else {
    goodputCell = makeValueCell(
      (passedCount ?? 0) / windowSec!,
      origin,
      makeWindowLinks(passedRefs, includeLinks),
    );
  }

  const prefillWindowCell: Cell = isFiniteNum(input.explicitPrefillWindowThroughputTokPerSec)
    ? makeValueCell(input.explicitPrefillWindowThroughputTokPerSec, origin, null)
    : makeMissingCell("not-applicable");

  const totals: Record<WindowMetric, WindowRow> = {
    InputTokenThroughput: makeWindowRow(
      "InputTokenThroughput",
      "tok/s",
      makeThroughputScalar(sumInputSuccess, inputKnownSuccess === successCount, successRefs),
    ),
    OutputTokenThroughput: makeWindowRow(
      "OutputTokenThroughput",
      "tok/s",
      makeThroughputScalar(sumOutputSuccess, outputKnownSuccess === successCount, successRefs),
    ),
    TotalTokenThroughput: makeWindowRow(
      "TotalTokenThroughput",
      "tok/s",
      makeThroughputScalar(
        sumInputSuccess + sumOutputSuccess,
        inputKnownSuccess === successCount && outputKnownSuccess === successCount,
        successRefs,
      ),
    ),
    RequestThroughput: makeWindowRow(
      "RequestThroughput",
      "req/s",
      windowMissing !== null
        ? makeMissingCell(windowMissing)
        : makeValueCell(successCount / windowSec!, origin, makeWindowLinks(successRefs, includeLinks)),
    ),
    PrefillTokenThroughput: makeWindowRow("PrefillTokenThroughput", "tok/s", prefillWindowCell),
    Goodput: makeWindowRow("Goodput", "req/s", goodputCell),
    Success: makeWindowRow(
      "Success",
      "req",
      totalCount === 0
        ? makeMissingCell("empty")
        : makeValueCell(successCount, origin, makeWindowLinks(successRefs, includeLinks)),
    ),
    SuccessRate: makeWindowRow(
      "SuccessRate",
      "ratio",
      totalCount === 0
        ? makeMissingCell("empty")
        : makeValueCell(successCount / totalCount, origin, makeWindowLinks(successRefs, includeLinks)),
    ),
    Truncation: makeWindowRow(
      "Truncation",
      "req",
      truncationKnown === 0
        ? makeMissingCell("not-collected")
        : makeValueCell(truncationCount, origin, makeWindowLinks(truncatedRefs, includeLinks)),
    ),
    TruncationRate: makeWindowRow(
      "TruncationRate",
      "ratio",
      truncationKnown === 0
        ? makeMissingCell("not-collected")
        : makeValueCell(
            truncationCount / truncationKnown,
            origin,
            makeWindowLinks(truncatedRefs, includeLinks),
          ),
    ),
    Preemptions: makeWindowRow(
      "Preemptions",
      "event",
      preemptionsKnown === 0
        ? makeMissingCell("not-collected")
        : makeValueCell(preemptionEventsTotal, origin, makeWindowLinks(preemptedReqRefs, includeLinks)),
    ),
    PreemptedRequests: makeWindowRow(
      "PreemptedRequests",
      "req",
      preemptionsKnown === 0
        ? makeMissingCell("not-collected")
        : makeValueCell(preemptedReqRefs.length, origin, makeWindowLinks(preemptedReqRefs, includeLinks)),
    ),
    Failed: makeWindowRow(
      "Failed",
      "req",
      totalCount === 0
        ? makeMissingCell("empty")
        : makeValueCell(failedCount, origin, makeWindowLinks(failedRefs, includeLinks)),
    ),
    Timeout: makeWindowRow(
      "Timeout",
      "req",
      totalCount === 0
        ? makeMissingCell("empty")
        : makeValueCell(timeoutCount, origin, makeWindowLinks(timeoutRefs, includeLinks)),
    ),
    Unfinished: makeWindowRow(
      "Unfinished",
      "req",
      totalCount === 0
        ? makeMissingCell("empty")
        : makeValueCell(unfinishedCount, origin, makeWindowLinks(unfinishedRefs, includeLinks)),
    ),
    TotalInputTokens: makeWindowRow(
      "TotalInputTokens",
      "token",
      totalCount === 0
        ? makeMissingCell("empty")
        : successCount > 0 && inputKnownSuccess === 0
          ? makeMissingCell("not-collected")
          : makeValueCell(sumInputSuccess, origin, makeWindowLinks(inputTokRefs, includeLinks)),
    ),
    TotalGeneratedTokens: makeWindowRow(
      "TotalGeneratedTokens",
      "token",
      totalCount === 0
        ? makeMissingCell("empty")
        : successCount > 0 && outputKnownSuccess === 0
          ? makeMissingCell("not-collected")
          : makeValueCell(sumOutputSuccess, origin, makeWindowLinks(outputTokRefs, includeLinks)),
    ),
    Duration: makeWindowRow(
      "Duration",
      "s",
      !hasWindow
        ? makeMissingCell(totalCount === 0 ? "empty" : "insufficient-detail")
        : durationMs < 0
          ? makeMissingCell("zero-window")
          : makeValueCell(durationMs / 1000, origin, null),
    ),
    MeanConcurrency: makeWindowRow("MeanConcurrency", "req", meanConcurrencyCell),
  };

  return {
    schema: "v25.1",
    pointId: input.pointId,
    runId: input.runId,
    evidence: input.evidence,
    tool,
    stage,
    window: {
      kind,
      rangeMs,
      durationMs,
      inclusion,
      clockId,
    },
    boundary,
    quantile,
    slo: input.slo,
    requestCount: totalCount,
    itlIntervalCount: itlRefs.length,
    itlRequestCount,
    sampleRows,
    totals,
    counts: {
      success: successCount,
      failed: failedCount,
      timeout: timeoutCount,
      unfinished: unfinishedCount,
      passed: passedCount,
      excluded: excludedCount,
      truncationKnown,
      preemptionsKnown,
    },
    samplesKey: input.samplesKey ?? `${input.runId}:${input.pointId}:samples`,
    warnings,
  };
}

/**
 * Paired Goodput migration between Side A (baseline) and Side B (candidate) (§5.2, §7.1 S4/S5).
 * Explicitly separates `lostReqIds` (`A \ B`), `gainedReqIds` (`B \ A`), and `retainedReqIds` (`A ∩ B`).
 */
export function computeGoodputMigration(
  baselineRun: readonly ClientSample[] | GoodputMigrationInput,
  candidateRun: readonly ClientSample[] | GoodputMigrationInput,
  slo: Slo,
): GoodputMigrationSummary {
  const baseSamples = Array.isArray(baselineRun)
    ? baselineRun
    : (baselineRun as GoodputMigrationInput).samples;
  const candSamples = Array.isArray(candidateRun)
    ? candidateRun
    : (candidateRun as GoodputMigrationInput).samples;

  const keyOf = (s: ClientSample) => (s.sourceKey && s.sourceKey.length > 0 ? s.sourceKey : `req:${s.reqId}`);

  const baseByKey = new Map<string, ClientSample>();
  const candByKey = new Map<string, ClientSample>();
  const basePassed = new Set<string>();
  const candPassed = new Set<string>();

  for (const s of baseSamples) {
    const k = keyOf(s);
    baseByKey.set(k, s);
    if (evaluateSampleSlo(s, slo).verdict === "pass") basePassed.add(k);
  }
  for (const s of candSamples) {
    const k = keyOf(s);
    candByKey.set(k, s);
    if (evaluateSampleSlo(s, slo).verdict === "pass") candPassed.add(k);
  }

  let cohortMatched = baseByKey.size === candByKey.size;
  if (cohortMatched) {
    for (const k of baseByKey.keys()) {
      if (!candByKey.has(k)) {
        cohortMatched = false;
        break;
      }
    }
  }

  const retainedReqIds: RequestId[] = [];
  const lostReqIds: RequestId[] = [];
  const lostSourceKeys: string[] = [];
  const gainedReqIds: RequestId[] = [];
  const gainedSourceKeys: string[] = [];

  for (const [k, s] of baseByKey) {
    if (basePassed.has(k)) {
      if (candPassed.has(k)) {
        retainedReqIds.push(s.reqId);
      } else {
        lostReqIds.push(s.reqId);
        lostSourceKeys.push(k);
      }
    }
  }
  for (const [k, s] of candByKey) {
    if (candPassed.has(k) && !basePassed.has(k)) {
      gainedReqIds.push(s.reqId);
      gainedSourceKeys.push(k);
    }
  }

  retainedReqIds.sort((a, b) => a - b);
  lostReqIds.sort((a, b) => a - b);
  gainedReqIds.sort((a, b) => a - b);

  return {
    baselinePassedCount: basePassed.size,
    candidatePassedCount: candPassed.size,
    retainedReqIds,
    lostReqIds,
    gainedReqIds,
    netDelta: candPassed.size - basePassed.size,
    lostSourceKeys,
    gainedSourceKeys,
    cohortMatched,
  };
}

export interface GoodputViolationDetail {
  readonly metric: StatMetric;
  readonly actualMs: number;
  readonly thresholdMs: number;
  readonly label: string;
}

export interface GoodputMigrationAuditMember {
  readonly kind: "lost" | "gained";
  readonly sourceKey: string;
  readonly reqIdA: RequestId | null;
  readonly reqIdB: RequestId | null;
  readonly targetReqId: RequestId;
  readonly targetSide: "A" | "B";
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly violations: readonly GoodputViolationDetail[];
  readonly primaryMetric: StatMetric;
  readonly targetRef: SampleRef | null;
  readonly targetPointId: string | null;
  readonly targetRunId: RunId | null;
}

function indexReportMetricBySourceKey(
  report: AisBenchPerfReport | null | undefined,
  metric: StatMetric,
): {
  readonly bySourceKey: ReadonlyMap<string, SampleRef>;
  readonly byReqId: ReadonlyMap<RequestId, SampleRef>;
} {
  const bySourceKey = new Map<string, SampleRef>();
  const byReqId = new Map<RequestId, SampleRef>();
  const refs = report?.sampleRows[metric].cells.Avg.links?.contributors ?? [];
  for (const ref of refs) {
    const sk =
      ref.sourceKey && ref.sourceKey.length > 0
        ? ref.sourceKey
        : ref.reqId !== null
          ? `req:${ref.reqId}`
          : "";
    if (sk) {
      const prev = bySourceKey.get(sk);
      if (!prev || ref.value > prev.value) bySourceKey.set(sk, ref);
    }
    if (ref.reqId !== null) {
      const prev = byReqId.get(ref.reqId);
      if (!prev || ref.value > prev.value) byReqId.set(ref.reqId, ref);
    }
  }
  return { bySourceKey, byReqId };
}

function lookupIndexedRef(
  idx: {
    readonly bySourceKey: ReadonlyMap<string, SampleRef>;
    readonly byReqId: ReadonlyMap<RequestId, SampleRef>;
  },
  sourceKey: string,
  reqId: RequestId | null,
): SampleRef | null {
  return idx.bySourceKey.get(sourceKey) ?? (reqId !== null ? (idx.byReqId.get(reqId) ?? null) : null);
}

/**
 * Reconstruct full auditable lost (`A \ B`) and gained (`B \ A`) Goodput migration members
 * paired strictly by `sourceKey`, with real SLO violation diagnostics and jumpable `SampleRef`s (P1-04).
 */
export function buildGoodputMigrationAuditMembers(params: {
  readonly migration: GoodputMigrationSummary;
  readonly reportA?: AisBenchPerfReport | null | undefined;
  readonly reportB?: AisBenchPerfReport | null | undefined;
  readonly slo?: Slo | null | undefined;
}): {
  readonly lost: readonly GoodputMigrationAuditMember[];
  readonly gained: readonly GoodputMigrationAuditMember[];
} {
  const { migration, reportA = null, reportB = null, slo = reportB?.slo ?? reportA?.slo ?? null } = params;

  const ttftA = indexReportMetricBySourceKey(reportA, "TTFT");
  const tpotA = indexReportMetricBySourceKey(reportA, "TPOT");
  const e2elA = indexReportMetricBySourceKey(reportA, "E2EL");
  const itlA = indexReportMetricBySourceKey(reportA, "ITL");
  const inA = indexReportMetricBySourceKey(reportA, "InputTokens");
  const outA = indexReportMetricBySourceKey(reportA, "OutputTokens");

  const ttftB = indexReportMetricBySourceKey(reportB, "TTFT");
  const tpotB = indexReportMetricBySourceKey(reportB, "TPOT");
  const e2elB = indexReportMetricBySourceKey(reportB, "E2EL");
  const itlB = indexReportMetricBySourceKey(reportB, "ITL");
  const inB = indexReportMetricBySourceKey(reportB, "InputTokens");
  const outB = indexReportMetricBySourceKey(reportB, "OutputTokens");

  const buildMember = (
    kind: "lost" | "gained",
    reqId: RequestId,
    explicitSourceKey: string | undefined,
  ): GoodputMigrationAuditMember => {
    const sourceKey = explicitSourceKey && explicitSourceKey.length > 0 ? explicitSourceKey : `req:${reqId}`;
    const targetSide: "A" | "B" = kind === "lost" ? "B" : "A";
    const targetReport = targetSide === "B" ? reportB : reportA;

    const refTtft = lookupIndexedRef(targetSide === "B" ? ttftB : ttftA, sourceKey, reqId);
    const refTpot = lookupIndexedRef(targetSide === "B" ? tpotB : tpotA, sourceKey, reqId);
    const refE2el = lookupIndexedRef(targetSide === "B" ? e2elB : e2elA, sourceKey, reqId);
    const refItl = lookupIndexedRef(targetSide === "B" ? itlB : itlA, sourceKey, reqId);
    const refIn =
      lookupIndexedRef(targetSide === "B" ? inB : inA, sourceKey, reqId) ??
      lookupIndexedRef(targetSide === "B" ? inA : inB, sourceKey, reqId);
    const refOut =
      lookupIndexedRef(targetSide === "B" ? outB : outA, sourceKey, reqId) ??
      lookupIndexedRef(targetSide === "B" ? outA : outB, sourceKey, reqId);

    const peerRef = lookupIndexedRef(targetSide === "B" ? ttftA : ttftB, sourceKey, reqId);
    const targetAnyRef = refTpot ?? refTtft ?? refE2el ?? refIn ?? null;
    const reqIdA = targetSide === "A" ? (targetAnyRef?.reqId ?? reqId) : (peerRef?.reqId ?? reqId);
    const reqIdB = targetSide === "B" ? (targetAnyRef?.reqId ?? reqId) : (peerRef?.reqId ?? reqId);

    const violations: GoodputViolationDetail[] = [];
    if (slo) {
      if (slo.tpotMs !== null && refTpot && refTpot.value > slo.tpotMs) {
        violations.push({
          metric: "TPOT",
          actualMs: refTpot.value,
          thresholdMs: slo.tpotMs,
          label: `TPOT ${refTpot.value.toFixed(1)} > ${slo.tpotMs} ms`,
        });
      }
      if (slo.ttftMs !== null && refTtft && refTtft.value > slo.ttftMs) {
        violations.push({
          metric: "TTFT",
          actualMs: refTtft.value,
          thresholdMs: slo.ttftMs,
          label: `TTFT ${refTtft.value.toFixed(1)} > ${slo.ttftMs} ms`,
        });
      }
      if (slo.e2elMs !== null && refE2el && refE2el.value > slo.e2elMs) {
        violations.push({
          metric: "E2EL",
          actualMs: refE2el.value,
          thresholdMs: slo.e2elMs,
          label: `E2EL ${refE2el.value.toFixed(1)} > ${slo.e2elMs} ms`,
        });
      }
      if (slo.maxItlMs !== null && refItl && refItl.value > slo.maxItlMs) {
        violations.push({
          metric: "ITL",
          actualMs: refItl.value,
          thresholdMs: slo.maxItlMs,
          label: `ITL ${refItl.value.toFixed(1)} > ${slo.maxItlMs} ms`,
        });
      }
    }

    const primaryMetric: StatMetric = violations[0]?.metric ?? (refTpot ? "TPOT" : refTtft ? "TTFT" : "E2EL");
    const primaryRef =
      primaryMetric === "TPOT"
        ? refTpot
        : primaryMetric === "TTFT"
          ? refTtft
          : primaryMetric === "ITL"
            ? refItl
            : refE2el;

    return Object.freeze({
      kind,
      sourceKey,
      reqIdA,
      reqIdB,
      targetReqId: targetSide === "B" ? (reqIdB ?? reqId) : (reqIdA ?? reqId),
      targetSide,
      inputTokens: refIn ? Math.round(refIn.value) : null,
      outputTokens: refOut ? Math.round(refOut.value) : null,
      violations: Object.freeze(violations),
      primaryMetric,
      targetRef: primaryRef ?? targetAnyRef,
      targetPointId: targetReport?.pointId ?? null,
      targetRunId: targetReport?.runId ?? null,
    });
  };

  // Match lostSourceKeys with lostReqIds preserving sourceKey pairing even when reqIds are sorted
  const lostKeyByReqId = new Map<RequestId, string>();
  for (const sk of migration.lostSourceKeys) {
    const refA = ttftA.bySourceKey.get(sk) ?? e2elA.bySourceKey.get(sk);
    if (refA && refA.reqId !== null) lostKeyByReqId.set(refA.reqId, sk);
  }
  const gainedKeyByReqId = new Map<RequestId, string>();
  for (const sk of migration.gainedSourceKeys) {
    const refB = ttftB.bySourceKey.get(sk) ?? e2elB.bySourceKey.get(sk);
    if (refB && refB.reqId !== null) gainedKeyByReqId.set(refB.reqId, sk);
  }

  const lost = migration.lostReqIds.map((reqId, idx) =>
    buildMember("lost", reqId, lostKeyByReqId.get(reqId) ?? migration.lostSourceKeys[idx]),
  );
  const gained = migration.gainedReqIds.map((reqId, idx) =>
    buildMember("gained", reqId, gainedKeyByReqId.get(reqId) ?? migration.gainedSourceKeys[idx]),
  );

  return { lost, gained };
}

/** Convert a WorkbenchSimulationRun into ClientSample[] for AISBench reporting. */
export function clientSamplesFromSimulationRun(
  run: WorkbenchSimulationRun,
  sourceKeys?: readonly string[],
): readonly ClientSample[] {
  return run.requests.map((r, idx) => ({
    reqId: r.id,
    sourceKey: sourceKeys?.[idx] ?? `req:${r.id}`,
    status: "success",
    scheduledMs: run.jobs[r.id]?.arrivalMs ?? r.arrivalMs,
    sentMs: r.arrivalMs,
    firstMs: r.firstTokenMs,
    endMs: r.endMs,
    events: r.writeTimestampsMs.map((tMs, ord) => ({
      id: `req:${r.id}:out:${ord}`,
      tMs,
      tokens: 1,
    })),
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    finishReason: "stop",
    preemptions: r.preemptions,
    failureCode: null,
  }));
}

/** Convert a WorkbenchPlayableSource into ClientSample[] preserving exact V2 TokenWriteEvent IDs. */
export function clientSamplesFromPlayableSource(
  source: WorkbenchPlayableSource,
  sourceKeys?: readonly string[],
): readonly ClientSample[] {
  return source.requests.map((r, idx) => ({
    reqId: r.id,
    sourceKey: sourceKeys?.[idx] ?? `req:${r.id}`,
    status: "success",
    scheduledMs: source.requestEnqueueMs[r.id] ?? r.arrivalMs,
    sentMs: r.arrivalMs,
    firstMs: r.firstTokenMs,
    endMs: r.endMs,
    events:
      r.writeEvents.length > 0
        ? r.writeEvents.map((w) => ({
            id: `write:${w.eventId}`,
            tMs: w.timeMs,
            tokens: 1,
          }))
        : r.writeTimestampsMs.map((tMs, ord) => ({
            id: `req:${r.id}:out:${ord}`,
            tMs,
            tokens: 1,
          })),
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    finishReason: "stop",
    preemptions: r.preemptions,
    failureCode: null,
  }));
}

/** Convert raw `events.ts simulate()` requests into ClientSample[] (used for closed-loop sweeps like S5 C=24). */
export function clientSamplesFromSimulateResult(
  requests: readonly SimulateRequestLike[],
  sourceKeys?: readonly string[],
): readonly ClientSample[] {
  return requests.map((r, idx) => ({
    reqId: r.id,
    sourceKey: sourceKeys?.[idx] ?? `req:${r.id}`,
    status: "success",
    scheduledMs: r.scheduledMs ?? r.arrivalMs,
    sentMs: r.arrivalMs,
    firstMs: r.firstMs,
    endMs: r.endMs,
    events: r.writeTimestampsMs
      ? r.writeTimestampsMs.map((tMs, ord) => ({
          id: `req:${r.id}:out:${ord}`,
          tMs,
          tokens: 1,
        }))
      : null,
    inputTokens: r.input,
    outputTokens: r.output,
    finishReason: "stop",
    preemptions: r.preemptions ?? 0,
    failureCode: null,
  }));
}
