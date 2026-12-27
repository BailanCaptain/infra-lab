import type { LaneKey, RequestId, RunId } from "./workbenchContracts";
import type { Evidence, Slo, TimeRange } from "./workbenchV25Contracts";

/* ==========================================================================
   AISBench & Performance Report Public Types (§5.1)
   Frozen in G0; re-exported from workbenchV25Contracts.ts.
   Pure implementations live in aisBenchMetrics.ts (owned by Station 4).
   ========================================================================== */

export type Stat = "Avg" | "Min" | "P50" | "P75" | "P90" | "P95" | "P99" | "Max";

export const AISBENCH_STATS: readonly Stat[] = [
  "Avg",
  "Min",
  "P50",
  "P75",
  "P90",
  "P95",
  "P99",
  "Max",
] as const;

export type StatMetric =
  | "TTFT"
  | "TPOT"
  | "ITL"
  | "E2EL"
  | "InputTokens"
  | "OutputTokens"
  | "OutputTokenThroughput"
  | "PrefillTokenThroughput";

export type WindowMetric =
  | "InputTokenThroughput"
  | "OutputTokenThroughput"
  | "TotalTokenThroughput"
  | "RequestThroughput"
  | "PrefillTokenThroughput"
  | "Goodput"
  | "Success"
  | "SuccessRate"
  | "Truncation"
  | "TruncationRate"
  | "Preemptions"
  | "PreemptedRequests"
  | "Failed"
  | "Timeout"
  | "Unfinished"
  | "TotalInputTokens"
  | "TotalGeneratedTokens"
  | "Duration"
  | "MeanConcurrency";

export type Unit = "ms" | "s" | "token" | "tok/s" | "req/s" | "req" | "event" | "ratio";

export type Origin = "imported" | "derived" | "simulated";

export type Missing =
  | "not-collected"
  | "not-applicable"
  | "empty"
  | "incompatible"
  | "insufficient-detail"
  | "unverified-clock"
  | "zero-window";

export interface SampleRef {
  runId: RunId;
  reqId: RequestId | null;
  sourceKey: string | null;
  intervalIndex: number | null;
  eventId: string | null;
  lane: LaneKey | null;
  stepIndex: number | null;
  rangeMs: TimeRange | null;
  value: number;
  weight: number;
}

export interface Links {
  contributors: readonly SampleRef[];
  contributorReqIds: readonly RequestId[];
  aboveThresholdReqIds: readonly RequestId[];
  aboveThresholdRefs: readonly SampleRef[];
  tiedReqIds: readonly RequestId[];
  contributorRunIds: readonly RunId[];
}

export type Cell =
  | { value: number; origin: Origin; links: Links | null; missing: null }
  | { value: null; origin: null; links: null; missing: Missing };

export interface MetricRow {
  unit: Unit;
  sampleUnit: "request" | "interval" | "run";
  sampleCount: number | null;
  requestCount: number | null;
  sourceN: number | null;
  cells: Readonly<Record<Stat, Cell>>;
}

export interface WindowRow {
  unit: Unit;
  scalar: Cell;
  repetitions: MetricRow | null;
}

export interface ClientSample {
  reqId: RequestId;
  sourceKey: string;
  status: "success" | "failed" | "timeout" | "unfinished";
  scheduledMs: number | null;
  sentMs: number | null;
  firstMs: number | null;
  endMs: number | null;
  events: readonly { id: string; tMs: number; tokens: number | null }[] | null;
  inputTokens: number | null;
  outputTokens: number | null;
  finishReason: string | null;
  preemptions: number | null;
  failureCode: string | null;
}

export interface AisBenchPerfReport {
  schema: "v25.1";
  pointId: string;
  runId: RunId;
  evidence: Evidence;
  tool: {
    name: "AISBench" | "vllm-bench" | "msServiceProfiler" | "prometheus" | "sim";
    version: string;
    calculator: string;
    contractId: string;
    sourceKey: string;
    statsList: readonly string[];
  };
  stage: string;
  window: {
    kind: "full" | "steady" | "custom";
    rangeMs: TimeRange | null;
    durationMs: number | null;
    inclusion: string;
    clockId: string;
  };
  boundary: "sim-engine" | "client" | "server";
  quantile: "linear" | "source-defined" | "unknown";
  slo: Slo | null;
  requestCount: number | null;
  itlIntervalCount: number | null;
  itlRequestCount: number | null;
  sampleRows: Readonly<Record<StatMetric, MetricRow>>;
  totals: Readonly<Record<WindowMetric, WindowRow>>;
  counts: {
    success: number | null;
    failed: number | null;
    timeout: number | null;
    unfinished: number | null;
    passed: number | null;
    excluded: number | null;
    truncationKnown: number | null;
    preemptionsKnown: number | null;
  };
  samplesKey: string | null;
  warnings: readonly string[];
}

export interface MetricQuery {
  pointId: string;
  runId: RunId;
  cell:
    | { scope: "samples"; metric: StatMetric; stat: Stat }
    | { scope: "window"; metric: WindowMetric; stat: "value" | Stat };
}

/**
 * Paired Goodput migration between Side A (baseline) and Side B (candidate).
 * Net delta never replaces the explicit lost (`A \ B`) and gained (`B \ A`) sets.
 */
export interface GoodputMigrationSummary {
  readonly baselinePassedCount: number;
  readonly candidatePassedCount: number;
  readonly retainedReqIds: readonly RequestId[];
  readonly lostReqIds: readonly RequestId[];
  readonly gainedReqIds: readonly RequestId[];
  readonly netDelta: number;
  readonly lostSourceKeys: readonly string[];
  readonly gainedSourceKeys: readonly string[];
  readonly cohortMatched: boolean;
}

/** Reverse-lookup result mapping a live focus/interval back into report cells. */
export interface ReverseLocateResult {
  readonly metric: StatMetric;
  readonly value: number | null;
  readonly rankRange: readonly [number, number] | null;
  readonly sampleCount: number | null;
  readonly contributingStats: readonly Stat[];
  readonly matchedRef: SampleRef | null;
}
