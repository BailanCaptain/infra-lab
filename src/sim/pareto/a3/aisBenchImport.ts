import { AISBENCH_STATS, buildAisBenchReport, STAT_METRICS, WINDOW_METRICS } from "./aisBenchMetrics";
import type {
  AisBenchPerfReport,
  Cell,
  ClientSample,
  MetricRow,
  Missing,
  Stat,
  StatMetric,
  Unit,
  WindowMetric,
  WindowRow,
} from "./aisBenchTypes";
import {
  detectTelemetryFormat,
  parseMsServiceProfilerTelemetry,
  parsePrometheusMetricsText,
  parseVllmBenchServeJson,
  type TelemetryAdapterMetadata,
  type TelemetryImportOptions,
  type TelemetryLatencySplit,
  type TelemetrySourceFormat,
  type TelemetrySplitStats,
} from "./telemetryAdapters";

export {
  detectTelemetryFormat,
  parseMsServiceProfilerTelemetry,
  parsePrometheusMetricsText,
  parseVllmBenchServeJson,
  type TelemetryAdapterMetadata,
  type TelemetryImportOptions,
  type TelemetryLatencySplit,
  type TelemetrySourceFormat,
  type TelemetrySplitStats,
};

import type { RunId } from "./workbenchContracts";
import type { Slo } from "./workbenchV25Contracts";

export interface AisBenchImportOptions {
  readonly pointId?: string;
  readonly runId?: RunId;
  readonly sourceKey: string;
  readonly toolVersion?: string;
  readonly calculator?: string;
  readonly contractId?: string;
  readonly stage?: string;
  readonly slo?: Slo | null;
}

export interface AisBenchImportResult {
  readonly importedReport: AisBenchPerfReport;
  /** Recalculated report when raw per-request details were also present; null for summary-only imports. */
  readonly derivedReport: AisBenchPerfReport | null;
  readonly rawSamples: readonly ClientSample[] | null;
  readonly warnings: readonly string[];
  /** Auto-detected telemetry source format (populated by `importTelemetryFile` / `importAisBenchPerformanceFile`). */
  readonly detectedFormat?: TelemetrySourceFormat;
  /** Normalized source metadata & queue-vs-device latency split when available. */
  readonly telemetryMeta?: TelemetryAdapterMetadata;
}

export interface AisBenchReportDiffEntry {
  readonly scope: "samples" | "window";
  readonly metric: StatMetric | WindowMetric;
  readonly stat: Stat | "value";
  readonly importedValue: number | null;
  readonly derivedValue: number | null;
  readonly delta: number | null;
  readonly relativeDeltaPct: number | null;
}

const STAT_METRIC_ALIASES: Readonly<Record<string, StatMetric>> = Object.freeze({
  ttft: "TTFT",
  "time to first token": "TTFT",
  tpot: "TPOT",
  "time per output token": "TPOT",
  itl: "ITL",
  "inter-token latency": "ITL",
  "inter token latency": "ITL",
  e2el: "E2EL",
  "e2e latency": "E2EL",
  "end-to-end latency": "E2EL",
  "end to end latency": "E2EL",
  latency: "E2EL",
  inputtokens: "InputTokens",
  "input tokens": "InputTokens",
  input_tokens: "InputTokens",
  outputtokens: "OutputTokens",
  "output tokens": "OutputTokens",
  output_tokens: "OutputTokens",
  outputtokenthroughput: "OutputTokenThroughput",
  "output token throughput": "OutputTokenThroughput",
  "generate tokens speed": "OutputTokenThroughput",
  generate_tokens_speed: "OutputTokenThroughput",
  prefilltokenthroughput: "PrefillTokenThroughput",
  "prefill token throughput": "PrefillTokenThroughput",
  prefill_tokens_speed: "PrefillTokenThroughput",
});

const WINDOW_METRIC_ALIASES: Readonly<Record<string, WindowMetric>> = Object.freeze({
  "input token throughput": "InputTokenThroughput",
  input_token_throughput: "InputTokenThroughput",
  "output token throughput": "OutputTokenThroughput",
  output_token_throughput: "OutputTokenThroughput",
  "total token throughput": "TotalTokenThroughput",
  total_token_throughput: "TotalTokenThroughput",
  "request throughput": "RequestThroughput",
  request_throughput: "RequestThroughput",
  "prefill token throughput": "PrefillTokenThroughput",
  goodput: "Goodput",
  success: "Success",
  "success rate": "SuccessRate",
  success_rate: "SuccessRate",
  truncation: "Truncation",
  "truncation rate": "TruncationRate",
  preemptions: "Preemptions",
  "preempted requests": "PreemptedRequests",
  failed: "Failed",
  timeout: "Timeout",
  unfinished: "Unfinished",
  "total input tokens": "TotalInputTokens",
  "total generated tokens": "TotalGeneratedTokens",
  "total output tokens": "TotalGeneratedTokens",
  duration: "Duration",
  "benchmark duration": "Duration",
  "mean concurrency": "MeanConcurrency",
  concurrency: "MeanConcurrency",
});

const STAT_HEADER_ALIASES: Readonly<Record<string, Stat>> = Object.freeze({
  avg: "Avg",
  average: "Avg",
  mean: "Avg",
  min: "Min",
  p50: "P50",
  median: "P50",
  p75: "P75",
  p90: "P90",
  p95: "P95",
  p99: "P99",
  max: "Max",
});

const DEFAULT_STAT_UNITS: Readonly<Record<StatMetric, Unit>> = Object.freeze({
  TTFT: "ms",
  TPOT: "ms",
  ITL: "ms",
  E2EL: "ms",
  InputTokens: "token",
  OutputTokens: "token",
  OutputTokenThroughput: "tok/s",
  PrefillTokenThroughput: "tok/s",
});

const DEFAULT_WINDOW_UNITS: Readonly<Record<WindowMetric, Unit>> = Object.freeze({
  InputTokenThroughput: "tok/s",
  OutputTokenThroughput: "tok/s",
  TotalTokenThroughput: "tok/s",
  RequestThroughput: "req/s",
  PrefillTokenThroughput: "tok/s",
  Goodput: "req/s",
  Success: "req",
  SuccessRate: "ratio",
  Truncation: "req",
  TruncationRate: "ratio",
  Preemptions: "event",
  PreemptedRequests: "req",
  Failed: "req",
  Timeout: "req",
  Unfinished: "req",
  TotalInputTokens: "token",
  TotalGeneratedTokens: "token",
  Duration: "s",
  MeanConcurrency: "req",
});

function makeMissingCell(missing: Missing): Cell {
  return { value: null, origin: null, links: null, missing };
}

function makeEmptySummaryRow(metric: StatMetric, missing: Missing = "not-collected"): MetricRow {
  const cells = {} as Record<Stat, Cell>;
  for (const stat of AISBENCH_STATS) {
    cells[stat] = makeMissingCell(missing);
  }
  return {
    unit: DEFAULT_STAT_UNITS[metric],
    sampleUnit: metric === "ITL" ? "interval" : "request",
    sampleCount: null,
    requestCount: null,
    sourceN: null,
    cells,
  };
}

function makeEmptyWindowRow(metric: WindowMetric, missing: Missing = "not-collected"): WindowRow {
  return {
    unit: DEFAULT_WINDOW_UNITS[metric],
    scalar: makeMissingCell(missing),
    repetitions: null,
  };
}

function normalizeMetricKey(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function parseUnitSuffix(raw: unknown): { unit: Unit | null; isPercent: boolean } {
  if (typeof raw !== "string") return { unit: null, isPercent: false };
  const suffix = raw.trim().toLowerCase();
  if (!suffix) return { unit: null, isPercent: false };
  if (suffix === "%" || suffix === "percent" || suffix === "pct") return { unit: "ratio", isPercent: true };
  if (suffix === "ms" || suffix === "msec" || suffix === "millisecond" || suffix === "milliseconds")
    return { unit: "ms", isPercent: false };
  if (suffix === "s" || suffix === "sec" || suffix === "secs" || suffix === "second" || suffix === "seconds")
    return { unit: "s", isPercent: false };
  if (suffix === "tok/s" || suffix === "token/s" || suffix === "tokens/s")
    return { unit: "tok/s", isPercent: false };
  if (suffix === "req/s" || suffix === "requests/s" || suffix === "qps")
    return { unit: "req/s", isPercent: false };
  if (suffix === "token" || suffix === "tokens") return { unit: "token", isPercent: false };
  if (suffix === "ratio") return { unit: "ratio", isPercent: false };
  return { unit: null, isPercent: false };
}

function parseNumericWithUnit(raw: unknown): { value: number | null; unit: Unit | null; isPercent: boolean } {
  if (typeof raw === "number") {
    return Number.isFinite(raw)
      ? { value: raw, unit: null, isPercent: false }
      : { value: null, unit: null, isPercent: false };
  }
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const inner = parseNumericWithUnit(obj.value);
    if (inner.value === null) return inner;
    const objUnit = parseUnitSuffix(obj.unit);
    if (objUnit.isPercent && !inner.isPercent) {
      return { value: inner.value / 100, unit: "ratio", isPercent: true };
    }
    return { value: inner.value, unit: inner.unit ?? objUnit.unit, isPercent: inner.isPercent };
  }
  if (typeof raw !== "string") return { value: null, unit: null, isPercent: false };
  const s = raw.trim();
  if (
    !s ||
    s === "-" ||
    s === "—" ||
    s.toLowerCase() === "n/a" ||
    s.toLowerCase() === "null" ||
    s.toLowerCase() === "nan"
  ) {
    return { value: null, unit: null, isPercent: false };
  }
  const m = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(.*)$/i);
  if (!m) return { value: null, unit: null, isPercent: false };
  const num = Number(m[1]);
  if (!Number.isFinite(num)) return { value: null, unit: null, isPercent: false };
  const parsedSuffix = parseUnitSuffix(m[2] ?? "");
  if (parsedSuffix.isPercent) return { value: num / 100, unit: "ratio", isPercent: true };
  return { value: num, unit: parsedSuffix.unit, isPercent: false };
}

function convertLatencyUnit(value: number, fromUnit: Unit | null, targetUnit: Unit): number {
  if (targetUnit === "ms" && fromUnit === "s") return value * 1000;
  if (targetUnit === "s" && fromUnit === "ms") return value / 1000;
  return value;
}

function parseCsvLines(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function buildSummaryReportSkeleton(
  options: AisBenchImportOptions,
  statsList: readonly string[],
  stage: string,
  detail: "summary" | "client" | "trace",
  warnings: string[],
): {
  sampleRows: Record<StatMetric, MetricRow>;
  totals: Record<WindowMetric, WindowRow>;
  finalize: (meta: {
    requestCount: number | null;
    durationMs: number | null;
    counts?: Partial<AisBenchPerfReport["counts"]>;
  }) => AisBenchPerfReport;
} {
  const sampleRows = {} as Record<StatMetric, MetricRow>;
  for (const m of STAT_METRICS) {
    sampleRows[m] = makeEmptySummaryRow(m, "not-collected");
  }
  const totals = {} as Record<WindowMetric, WindowRow>;
  for (const m of WINDOW_METRICS) {
    totals[m] = makeEmptyWindowRow(m, "not-collected");
  }

  return {
    sampleRows,
    totals,
    finalize: ({ requestCount, durationMs, counts }) => ({
      schema: "v25.1",
      pointId: options.pointId ?? `import:${options.sourceKey}`,
      runId: options.runId ?? `import-run:${options.sourceKey}`,
      evidence: {
        kind: "measured",
        sourceKey: options.sourceKey,
        detail,
      },
      tool: {
        name: "AISBench",
        version: options.toolVersion ?? "unknown",
        calculator: options.calculator ?? "default_perf",
        contractId: options.contractId ?? "aisbench.default_perf.unknown",
        sourceKey: options.sourceKey,
        statsList,
      },
      stage,
      window: {
        kind: stage.toLowerCase().includes("steady") ? "steady" : "full",
        rangeMs: null,
        durationMs,
        inclusion: `imported-stage:${stage}`,
        clockId: "imported-external",
      },
      boundary: "client",
      quantile: "source-defined",
      slo: options.slo ?? null,
      requestCount,
      // §5.2: summary-only import cannot guess interval count from N
      itlIntervalCount: null,
      itlRequestCount: null,
      sampleRows,
      totals,
      counts: {
        success: counts?.success ?? null,
        failed: counts?.failed ?? null,
        timeout: counts?.timeout ?? null,
        unfinished: counts?.unfinished ?? null,
        passed: counts?.passed ?? null,
        excluded: counts?.excluded ?? null,
        truncationKnown: counts?.truncationKnown ?? null,
        preemptionsKnown: counts?.preemptionsKnown ?? null,
      },
      samplesKey: null,
      warnings,
    }),
  };
}

/**
 * Parse an AISBench `default_perf` CSV summary file (§5.2).
 * Always sets `evidence.detail = "summary"` and `links = null` so UI disables hardware event jumps.
 */
export function parseAisBenchCsv(csvText: string, options: AisBenchImportOptions): AisBenchImportResult {
  const warnings: string[] = ["仅汇总导入（AISBench CSV）：无逐请求与硬件事件明细，已禁用跳转运行现场。"];
  const rows = parseCsvLines(csvText);
  if (rows.length < 2) {
    const skel = buildSummaryReportSkeleton(options, [], options.stage ?? "total", "summary", [
      ...warnings,
      "CSV 内容为空或缺少数据行。",
    ]);
    return {
      importedReport: skel.finalize({ requestCount: null, durationMs: null }),
      derivedReport: null,
      rawSamples: null,
      warnings,
    };
  }

  const header = rows[0]!;
  const headerLower = header.map((h) => h.trim().toLowerCase());
  const paramCol = headerLower.findIndex(
    (h) => h.includes("parameter") || h.includes("metric") || h === "name" || h === "指标",
  );
  const stageCol = headerLower.findIndex((h) => h === "stage" || h === "阶段");
  const unitCol = headerLower.findIndex((h) => h === "unit" || h === "单位");
  const nCol = headerLower.findIndex((h) => h === "n" || h === "count" || h === "samples");
  const valueCol = headerLower.findIndex((h) => h === "value" || h === "值");

  const statCols = new Map<Stat, number>();
  const statsList: string[] = [];
  for (let c = 0; c < header.length; c++) {
    const mapped = STAT_HEADER_ALIASES[headerLower[c]!];
    if (mapped && !statCols.has(mapped)) {
      statCols.set(mapped, c);
      statsList.push(header[c]!);
    }
  }

  // Detect multi-stage CSVs (e.g. total + steady rows interleaved) so later stages never silently overwrite earlier ones.
  const distinctStages: string[] = [];
  if (stageCol >= 0) {
    const seenStages = new Set<string>();
    for (let r = 1; r < rows.length; r++) {
      const sVal = (rows[r]?.[stageCol] ?? "").trim();
      if (sVal && !seenStages.has(sVal.toLowerCase())) {
        seenStages.add(sVal.toLowerCase());
        distinctStages.push(sVal);
      }
    }
  }
  const preferredStage =
    options.stage ??
    distinctStages.find((s) => ["total", "full", "all", "全程"].includes(s.toLowerCase())) ??
    distinctStages[0] ??
    "total";
  if (distinctStages.length > 1) {
    warnings.push(
      `CSV 包含多个统计阶段（${distinctStages.join(" / ")}），已按 "${preferredStage}" 阶段筛选解析，避免不同阶段指标互相覆盖。`,
    );
  }
  const detectedStage = preferredStage;
  const skel = buildSummaryReportSkeleton(options, statsList, detectedStage, "summary", warnings);

  let inferredRequestCount: number | null = null;
  let inferredDurationMs: number | null = null;

  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r]!;
    const rawName = cols[paramCol >= 0 ? paramCol : 0] ?? "";
    if (!rawName) continue;
    if (stageCol >= 0 && distinctStages.length > 1) {
      const rowStage = (cols[stageCol] ?? "").trim();
      if (rowStage && rowStage.toLowerCase() !== preferredStage.toLowerCase()) {
        continue;
      }
    }
    const normName = normalizeMetricKey(rawName);

    const rowUnitText = unitCol >= 0 ? (cols[unitCol] ?? "") : "";
    const inlineUnitMatch = rawName.match(/\(([^)]+)\)/);
    const rowUnitHint = parseUnitSuffix(rowUnitText || inlineUnitMatch?.[1] || "");
    const parsedUnitHint = rowUnitHint.unit;

    const rawN = nCol >= 0 ? parseNumericWithUnit(cols[nCol] ?? "").value : null;
    const sourceN = rawN !== null && Number.isFinite(rawN) ? Math.round(rawN) : null;

    const statMetric = STAT_METRIC_ALIASES[normName];
    const windowMetric = WINDOW_METRIC_ALIASES[normName];

    // Determine whether this row carries distribution columns or only a single window scalar
    let filledStatCount = 0;
    const parsedStats: Partial<Record<Stat, number>> = {};
    for (const [stat, colIdx] of statCols) {
      const parsed = parseNumericWithUnit(cols[colIdx] ?? "");
      if (parsed.value !== null) {
        filledStatCount++;
        const targetUnit = statMetric ? DEFAULT_STAT_UNITS[statMetric] : "ms";
        const val = convertLatencyUnit(parsed.value, parsed.unit ?? parsedUnitHint, targetUnit);
        parsedStats[stat] = val;
      }
    }

    if (statMetric && (filledStatCount > 1 || (filledStatCount === 1 && !windowMetric))) {
      const cells = {} as Record<Stat, Cell>;
      for (const stat of AISBENCH_STATS) {
        const v = parsedStats[stat];
        cells[stat] =
          v !== undefined
            ? { value: v, origin: "imported", links: null, missing: null }
            : makeMissingCell("not-collected");
      }
      skel.sampleRows[statMetric] = {
        unit: DEFAULT_STAT_UNITS[statMetric],
        sampleUnit: statMetric === "ITL" ? "interval" : "request",
        sampleCount: statMetric === "ITL" ? null : sourceN,
        requestCount: statMetric === "ITL" ? null : sourceN,
        sourceN,
        cells,
      };
      if (statMetric !== "ITL" && sourceN !== null && inferredRequestCount === null) {
        inferredRequestCount = sourceN;
      }
    } else if (windowMetric) {
      const rawCellStr =
        valueCol >= 0 && cols[valueCol]
          ? cols[valueCol]!
          : statCols.has("Avg") && cols[statCols.get("Avg")!]
            ? cols[statCols.get("Avg")!]!
            : (cols[1] ?? "");
      const parsed = parseNumericWithUnit(rawCellStr);
      if (parsed.value !== null) {
        const targetUnit = DEFAULT_WINDOW_UNITS[windowMetric];
        const normalizedVal = rowUnitHint.isPercent && !parsed.isPercent ? parsed.value / 100 : parsed.value;
        const val =
          windowMetric === "Duration"
            ? convertLatencyUnit(normalizedVal, parsed.unit ?? parsedUnitHint, "s")
            : normalizedVal;
        skel.totals[windowMetric] = {
          unit: targetUnit,
          scalar: { value: val, origin: "imported", links: null, missing: null },
          repetitions: null,
        };
        if (windowMetric === "Duration") {
          inferredDurationMs = val * 1000;
        }
      }
    }
  }

  const importedReport: AisBenchPerfReport = {
    ...skel.finalize({
      requestCount: inferredRequestCount,
      durationMs: inferredDurationMs,
    }),
    stage: detectedStage,
  };

  return {
    importedReport,
    derivedReport: null,
    rawSamples: null,
    warnings,
  };
}

function coerceClientSample(raw: Record<string, unknown>, idx: number): ClientSample | null {
  const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

  const sentMs = numOrNull(raw.sentMs ?? raw.sent_ms ?? raw.start_time_ms);
  const firstMs = numOrNull(raw.firstMs ?? raw.first_ms ?? raw.first_token_ms);
  const endMs = numOrNull(raw.endMs ?? raw.end_ms ?? raw.end_time_ms);

  const reqIdRaw = raw.reqId ?? raw.id ?? raw.request_id ?? idx;
  const reqId = typeof reqIdRaw === "number" && Number.isFinite(reqIdRaw) ? Math.trunc(reqIdRaw) : idx;
  const sourceKey =
    typeof raw.sourceKey === "string"
      ? raw.sourceKey
      : typeof raw.source_key === "string"
        ? raw.source_key
        : `req:${reqId}`;

  let events: ClientSample["events"] = null;
  if (Array.isArray(raw.events)) {
    const parsedEvents: { id: string; tMs: number; tokens: number | null }[] = [];
    for (let j = 0; j < raw.events.length; j++) {
      const ev = raw.events[j] as Record<string, unknown>;
      const tMs = numOrNull(ev?.tMs ?? ev?.t_ms ?? ev?.timeMs);
      if (tMs === null) continue;
      parsedEvents.push({
        id: typeof ev.id === "string" ? ev.id : `import:${reqId}:ev:${j}`,
        tMs,
        tokens: numOrNull(ev.tokens),
      });
    }
    if (parsedEvents.length > 0) events = parsedEvents;
  }

  const explicitStatus = raw.status !== undefined ? String(raw.status).toLowerCase() : null;
  const explicitFailed =
    raw.success === false ||
    explicitStatus === "failed" ||
    explicitStatus === "error" ||
    explicitStatus === "timeout" ||
    explicitStatus === "unfinished";

  const hasValidTiming =
    (events !== null && events.length > 0) ||
    (sentMs !== null && firstMs !== null) ||
    (sentMs !== null && endMs !== null) ||
    (firstMs !== null && endMs !== null);

  // Reject empty/unstructured detail objects (e.g. `{}`) that carry neither valid timing/latency nor an explicit failure state.
  if (!hasValidTiming && !explicitFailed) {
    return null;
  }

  const statusRaw = explicitStatus ?? (raw.success === false ? "failed" : "success");
  const status: ClientSample["status"] =
    statusRaw === "failed" || statusRaw === "error"
      ? "failed"
      : statusRaw === "timeout"
        ? "timeout"
        : statusRaw === "unfinished"
          ? "unfinished"
          : "success";

  return {
    reqId,
    sourceKey,
    status,
    scheduledMs: numOrNull(raw.scheduledMs ?? raw.scheduled_ms ?? sentMs),
    sentMs,
    firstMs,
    endMs,
    events,
    inputTokens: numOrNull(raw.inputTokens ?? raw.input_tokens ?? raw.prompt_tokens),
    outputTokens: numOrNull(raw.outputTokens ?? raw.output_tokens ?? raw.completion_tokens),
    finishReason:
      typeof raw.finishReason === "string"
        ? raw.finishReason
        : typeof raw.finish_reason === "string"
          ? raw.finish_reason
          : null,
    preemptions: numOrNull(raw.preemptions),
    failureCode: typeof raw.failureCode === "string" ? raw.failureCode : null,
  };
}

/**
 * Parse an AISBench JSON performance file (summary-only OR summary + per-request client details).
 * When per-request details exist, preserves BOTH immutable `importedReport` and recalculated `derivedReport` (§5.1).
 */
export function parseAisBenchJson(jsonText: string, options: AisBenchImportOptions): AisBenchImportResult {
  const warnings: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    warnings.push(`JSON 解析失败：${err instanceof Error ? err.message : String(err)}`);
    const skel = buildSummaryReportSkeleton(options, [], options.stage ?? "total", "summary", warnings);
    return {
      importedReport: skel.finalize({ requestCount: null, durationMs: null }),
      derivedReport: null,
      rawSamples: null,
      warnings,
    };
  }

  const root = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Record<string, unknown>;
  const toolVersion =
    typeof root.version === "string"
      ? root.version
      : typeof (root.tool as Record<string, unknown> | undefined)?.version === "string"
        ? String((root.tool as Record<string, unknown>).version)
        : (options.toolVersion ?? "unknown");
  const stage = typeof root.stage === "string" ? root.stage : (options.stage ?? "total");

  // Extract raw per-request samples if present
  const rawList = Array.isArray(parsed)
    ? parsed
    : Array.isArray(root.details)
      ? root.details
      : Array.isArray(root.requests)
        ? root.requests
        : Array.isArray(root.samples)
          ? root.samples
          : null;

  let rawSamples: ClientSample[] | null = null;
  let droppedInvalidDetails = 0;
  if (rawList && rawList.length > 0) {
    const valid: ClientSample[] = [];
    for (let idx = 0; idx < rawList.length; idx++) {
      const item = rawList[idx];
      const sample =
        typeof item === "object" && item !== null
          ? coerceClientSample(item as Record<string, unknown>, idx)
          : null;
      if (sample) valid.push(sample);
      else droppedInvalidDetails++;
    }
    if (droppedInvalidDetails > 0) {
      warnings.push(
        `已忽略 ${droppedInvalidDetails} 条缺少有效时间戳或时延指标的无效明细记录（未计入成功样本）。`,
      );
    }
    if (valid.length > 0) {
      rawSamples = valid;
    }
  }

  const summarySource =
    typeof root.summary === "object" && root.summary !== null
      ? (root.summary as Record<string, unknown>)
      : typeof root.metrics === "object" && root.metrics !== null
        ? (root.metrics as Record<string, unknown>)
        : root;

  const statsListSet = new Set<string>();
  const detailKind: "summary" | "client" = rawSamples && rawSamples.length > 0 ? "client" : "summary";
  if (detailKind === "summary") {
    warnings.push("仅汇总导入（AISBench JSON）：无逐请求与硬件事件明细，已禁用跳转运行现场。");
  }

  const skel = buildSummaryReportSkeleton({ ...options, toolVersion }, [], stage, detailKind, warnings);

  let inferredRequestCount: number | null = null;
  let inferredDurationMs: number | null = null;

  for (const [key, val] of Object.entries(summarySource)) {
    const norm = normalizeMetricKey(key);
    const statMetric = STAT_METRIC_ALIASES[norm];
    const windowMetric = WINDOW_METRIC_ALIASES[norm];
    const inlineUnitMatch = key.match(/\(([^)]+)\)/);
    const keyUnitHint = inlineUnitMatch
      ? parseUnitSuffix(inlineUnitMatch[1])
      : { unit: null, isPercent: false };

    if (statMetric && typeof val === "object" && val !== null && !Array.isArray(val)) {
      const obj = val as Record<string, unknown>;
      const cells = {} as Record<Stat, Cell>;
      for (const stat of AISBENCH_STATS) {
        cells[stat] = makeMissingCell("not-collected");
      }
      const rowUnitHint = parseUnitSuffix(obj.unit).unit ?? keyUnitHint.unit;
      for (const [kStat, vStat] of Object.entries(obj)) {
        const mapped = STAT_HEADER_ALIASES[kStat.trim().toLowerCase()];
        if (!mapped) continue;
        statsListSet.add(kStat);
        const pv = parseNumericWithUnit(vStat);
        if (pv.value !== null) {
          const conv = convertLatencyUnit(pv.value, pv.unit ?? rowUnitHint, DEFAULT_STAT_UNITS[statMetric]);
          cells[mapped] = { value: conv, origin: "imported", links: null, missing: null };
        }
      }
      const nParsed = parseNumericWithUnit(obj.N ?? obj.n ?? obj.count);
      const sourceN = nParsed.value !== null ? Math.round(nParsed.value) : null;
      skel.sampleRows[statMetric] = {
        unit: DEFAULT_STAT_UNITS[statMetric],
        sampleUnit: statMetric === "ITL" ? "interval" : "request",
        sampleCount: statMetric === "ITL" ? null : sourceN,
        requestCount: statMetric === "ITL" ? null : sourceN,
        sourceN,
        cells,
      };
      if (statMetric !== "ITL" && sourceN !== null && inferredRequestCount === null) {
        inferredRequestCount = sourceN;
      }
    } else if (windowMetric) {
      const pv = parseNumericWithUnit(val);
      if (pv.value !== null) {
        const effectiveUnit = pv.unit ?? keyUnitHint.unit;
        const normalizedVal = keyUnitHint.isPercent && !pv.isPercent ? pv.value / 100 : pv.value;
        const conv =
          windowMetric === "Duration" ? convertLatencyUnit(normalizedVal, effectiveUnit, "s") : normalizedVal;
        skel.totals[windowMetric] = {
          unit: DEFAULT_WINDOW_UNITS[windowMetric],
          scalar: { value: conv, origin: "imported", links: null, missing: null },
          repetitions: null,
        };
        if (windowMetric === "Duration") inferredDurationMs = conv * 1000;
      }
    }
  }

  const importedReport: AisBenchPerfReport = {
    ...skel.finalize({
      requestCount: inferredRequestCount ?? (rawSamples ? rawSamples.length : null),
      durationMs: inferredDurationMs,
    }),
    tool: {
      name: "AISBench",
      version: toolVersion,
      calculator: options.calculator ?? "default_perf",
      contractId: options.contractId ?? `aisbench.default_perf.${toolVersion}`,
      sourceKey: options.sourceKey,
      statsList: [...statsListSet],
    },
  };

  let derivedReport: AisBenchPerfReport | null = null;
  if (rawSamples && rawSamples.length > 0) {
    derivedReport = buildAisBenchReport({
      pointId: `${importedReport.pointId}:derived`,
      runId: `${importedReport.runId}:derived`,
      evidence: { kind: "measured", sourceKey: options.sourceKey, detail: "client" },
      samples: rawSamples,
      slo: options.slo ?? null,
      stage,
      boundary: "client",
      quantile: "linear",
      origin: "derived",
      tool: {
        ...importedReport.tool,
        calculator: "v25.recalculated",
      },
    });
  }

  return {
    importedReport,
    derivedReport,
    rawSamples,
    warnings,
  };
}

/**
 * Auto-detect and import any supported offline telemetry format:
 * - AISBench CSV / JSON
 * - Upstream `vllm bench serve --save-result` JSON
 * - Ascend `msServiceProfiler` / `torch_npu` request & step CSV/JSON
 * - vLLM Prometheus `/metrics` text snapshots (single OR `before + after` diff via `options.beforeText`)
 */
export function importTelemetryFile(
  text: string,
  fileName: string,
  options: TelemetryImportOptions = {},
): AisBenchImportResult {
  const sourceKey = options.sourceKey ?? fileName;
  const format = detectTelemetryFormat(text, fileName);
  if (format === "vllm-bench-json") {
    return parseVllmBenchServeJson(text, { ...options, sourceKey });
  }
  if (format === "msserviceprofiler") {
    return parseMsServiceProfilerTelemetry(text, { ...options, sourceKey });
  }
  if (format === "prometheus-metrics") {
    return parsePrometheusMetricsText(text, { ...options, sourceKey });
  }
  if (format === "aisbench-json") {
    const res = parseAisBenchJson(text, { ...options, sourceKey });
    return {
      ...res,
      detectedFormat: "aisbench-json",
      telemetryMeta: { format: "aisbench-json", formatLabel: "AISBench JSON" },
    };
  }
  const res = parseAisBenchCsv(text, { ...options, sourceKey });
  return {
    ...res,
    detectedFormat: "aisbench-csv",
    telemetryMeta: { format: "aisbench-csv", formatLabel: "AISBench CSV" },
  };
}

/** Auto-detect CSV / JSON / vLLM-bench / msServiceProfiler / Prometheus and import external performance telemetry. */
export function importAisBenchPerformanceFile(
  text: string,
  fileName: string,
  options: TelemetryImportOptions = {},
): AisBenchImportResult {
  return importTelemetryFile(text, fileName, options);
}

/** Compare an imported summary report against a recalculated client-detail report (§5.1). */
export function diffAisBenchReports(
  importedReport: AisBenchPerfReport,
  derivedReport: AisBenchPerfReport,
): readonly AisBenchReportDiffEntry[] {
  const entries: AisBenchReportDiffEntry[] = [];

  for (const metric of STAT_METRICS) {
    for (const stat of AISBENCH_STATS) {
      const imp = importedReport.sampleRows[metric].cells[stat].value;
      const der = derivedReport.sampleRows[metric].cells[stat].value;
      if (imp === null && der === null) continue;
      const delta = imp !== null && der !== null ? der - imp : null;
      const relativeDeltaPct =
        delta !== null && imp !== null && Math.abs(imp) > 1e-12 ? (delta / imp) * 100 : null;
      entries.push({
        scope: "samples",
        metric,
        stat,
        importedValue: imp,
        derivedValue: der,
        delta,
        relativeDeltaPct,
      });
    }
  }

  for (const metric of WINDOW_METRICS) {
    const imp = importedReport.totals[metric].scalar.value;
    const der = derivedReport.totals[metric].scalar.value;
    if (imp === null && der === null) continue;
    const delta = imp !== null && der !== null ? der - imp : null;
    const relativeDeltaPct =
      delta !== null && imp !== null && Math.abs(imp) > 1e-12 ? (delta / imp) * 100 : null;
    entries.push({
      scope: "window",
      metric,
      stat: "value",
      importedValue: imp,
      derivedValue: der,
      delta,
      relativeDeltaPct,
    });
  }

  return entries;
}
