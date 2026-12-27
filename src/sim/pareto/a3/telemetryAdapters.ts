/**
 * Multi-Source Offline Real-Cluster Telemetry Adapters (zero network daemons).
 *
 * Auto-detects and parses alongside AISBench CSV/JSON:
 *   1. Upstream `vllm bench serve --save-result` JSON
 *   2. Ascend `msServiceProfiler` / `torch_npu` request & step CSV/JSON summaries
 *   3. vLLM Prometheus `/metrics` text snapshots (single snapshot OR `before + after` diff
 *      with strict counter-reset & monotonic bucket validation!)
 *
 * Guardrail: Never fabricates missing percentiles, never clamps counter resets to 0,
 * never extrapolates Prometheus quantiles into the unbounded `+Inf` bucket, and keeps
 * client vs engine/server measurement boundaries strictly separated.
 */

import type { AisBenchImportOptions, AisBenchImportResult } from "./aisBenchImport";
import { AISBENCH_STATS, STAT_METRICS, WINDOW_METRICS } from "./aisBenchMetrics";
import type {
  AisBenchPerfReport,
  Cell,
  MetricRow,
  Missing,
  Origin,
  Stat,
  StatMetric,
  Unit,
  WindowMetric,
  WindowRow,
} from "./aisBenchTypes";
import { sortedPercentile } from "./sampleStatistics";

export type TelemetrySourceFormat =
  | "aisbench-csv"
  | "aisbench-json"
  | "vllm-bench-json"
  | "msserviceprofiler"
  | "prometheus-metrics";

export interface TelemetrySplitStats {
  readonly avg: number | null;
  readonly p50: number | null;
  readonly p99: number | null;
}

export interface TelemetryLatencySplit {
  readonly queueWaitMs: TelemetrySplitStats | null;
  readonly prefillExecMs: TelemetrySplitStats | null;
  readonly decodeExecMs: TelemetrySplitStats | null;
  readonly clientTtftMs: number | null;
  readonly engineTtftMs: number | null;
  readonly boundaryNote: string;
}

export interface TelemetryAdapterMetadata {
  readonly format: TelemetrySourceFormat;
  readonly formatLabel: string;
  readonly model?: string | null;
  readonly backend?: string | null;
  readonly concurrency?: number | null;
  readonly requestRate?: number | null;
  readonly prometheusSnapshotMode?: "single" | "diff" | null;
  readonly prometheusCounterResets?: readonly string[];
  readonly latencySplit?: TelemetryLatencySplit | null;
}

export interface TelemetryImportOptions extends Omit<AisBenchImportOptions, "sourceKey"> {
  readonly sourceKey?: string;
  /** Optional baseline ("before") Prometheus `/metrics` snapshot text for windowed delta diffing. */
  readonly beforeText?: string | null;
}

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

function missingCell(missing: Missing): Cell {
  return { value: null, origin: null, links: null, missing };
}

function valueCell(value: number, origin: Origin = "imported"): Cell {
  return { value, origin, links: null, missing: null };
}

function emptyStatRow(metric: StatMetric, missing: Missing = "not-collected"): MetricRow {
  const cells = {} as Record<Stat, Cell>;
  for (const s of AISBENCH_STATS) cells[s] = missingCell(missing);
  return {
    unit: DEFAULT_STAT_UNITS[metric],
    sampleUnit: metric === "ITL" ? "interval" : "request",
    sampleCount: null,
    requestCount: null,
    sourceN: null,
    cells,
  };
}

function emptyWindowRow(metric: WindowMetric, missing: Missing = "not-collected"): WindowRow {
  return { unit: DEFAULT_WINDOW_UNITS[metric], scalar: missingCell(missing), repetitions: null };
}

function createSkeleton(params: {
  sourceKey: string;
  options: TelemetryImportOptions;
  toolName: AisBenchPerfReport["tool"]["name"];
  toolVersion: string;
  calculator: string;
  contractId: string;
  boundary: AisBenchPerfReport["boundary"];
  quantile: AisBenchPerfReport["quantile"];
  stage: string;
  warnings: string[];
}) {
  const sampleRows = {} as Record<StatMetric, MetricRow>;
  for (const m of STAT_METRICS) sampleRows[m] = emptyStatRow(m);
  const totals = {} as Record<WindowMetric, WindowRow>;
  for (const m of WINDOW_METRICS) totals[m] = emptyWindowRow(m);

  return {
    sampleRows,
    totals,
    finalize: (meta: {
      requestCount: number | null;
      durationMs: number | null;
      statsList: readonly string[];
      counts?: Partial<AisBenchPerfReport["counts"]>;
    }): AisBenchPerfReport => ({
      schema: "v25.1",
      pointId: params.options.pointId ?? `import:${params.sourceKey}`,
      runId: params.options.runId ?? `import-run:${params.sourceKey}`,
      evidence: { kind: "measured", sourceKey: params.sourceKey, detail: "summary" },
      tool: {
        name: params.toolName,
        version: params.toolVersion,
        calculator: params.calculator,
        contractId: params.contractId,
        sourceKey: params.sourceKey,
        statsList: meta.statsList,
      },
      stage: params.stage,
      window: {
        kind: params.stage.toLowerCase().includes("steady") ? "steady" : "full",
        rangeMs: null,
        durationMs: meta.durationMs,
        inclusion: `imported:${params.toolName}`,
        clockId: "imported-external",
      },
      boundary: params.boundary,
      quantile: params.quantile,
      slo: params.options.slo ?? null,
      requestCount: meta.requestCount,
      itlIntervalCount: null,
      itlRequestCount: null,
      sampleRows,
      totals,
      counts: {
        success: meta.counts?.success ?? null,
        failed: meta.counts?.failed ?? null,
        timeout: meta.counts?.timeout ?? null,
        unfinished: meta.counts?.unfinished ?? null,
        passed: meta.counts?.passed ?? null,
        excluded: meta.counts?.excluded ?? null,
        truncationKnown: meta.counts?.truncationKnown ?? null,
        preemptionsKnown: meta.counts?.preemptionsKnown ?? null,
      },
      samplesKey: null,
      warnings: params.warnings,
    }),
  };
}

function finiteNum(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const t = v.trim();
    if (!t || t === "-" || t.toLowerCase() === "nan" || t.toLowerCase() === "null") return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function summarizeValues(values: readonly number[]): TelemetrySplitStats | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    avg: Math.round((sum / sorted.length) * 1000) / 1000,
    p50: Math.round(sortedPercentile(sorted, 0.5) * 1000) / 1000,
    p99: Math.round(sortedPercentile(sorted, 0.99) * 1000) / 1000,
  };
}

function distributionRowFromValues(
  metric: StatMetric,
  values: readonly number[],
  origin: Origin = "derived",
): MetricRow {
  if (values.length === 0) return emptyStatRow(metric, "not-collected");
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const n = sorted.length;
  const cells: Record<Stat, Cell> = {
    Avg: valueCell(sum / n, origin),
    Min: valueCell(sorted[0]!, origin),
    P50: valueCell(sortedPercentile(sorted, 0.5), origin),
    P75: valueCell(sortedPercentile(sorted, 0.75), origin),
    P90: valueCell(sortedPercentile(sorted, 0.9), origin),
    P95: valueCell(sortedPercentile(sorted, 0.95), origin),
    P99: valueCell(sortedPercentile(sorted, 0.99), origin),
    Max: valueCell(sorted[n - 1]!, origin),
  };
  return {
    unit: DEFAULT_STAT_UNITS[metric],
    sampleUnit: metric === "ITL" ? "interval" : "request",
    sampleCount: metric === "ITL" ? null : n,
    requestCount: metric === "ITL" ? null : n,
    sourceN: n,
    cells,
  };
}

function parseCsvRows(csvText: string): string[][] {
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

/* ==========================================================================
   Adapter 1: Upstream `vllm bench serve --save-result` JSON
   ========================================================================== */

const VLLM_BENCH_STAT_SPEC: readonly {
  readonly metric: StatMetric;
  readonly stem: string;
}[] = [
  { metric: "TTFT", stem: "ttft_ms" },
  { metric: "TPOT", stem: "tpot_ms" },
  { metric: "ITL", stem: "itl_ms" },
  { metric: "E2EL", stem: "e2el_ms" },
];

const VLLM_STAT_PREFIXES: readonly { readonly stat: Stat; readonly prefix: string }[] = [
  { stat: "Avg", prefix: "mean" },
  { stat: "Min", prefix: "min" },
  { stat: "P50", prefix: "median" },
  { stat: "P75", prefix: "p75" },
  { stat: "P90", prefix: "p90" },
  { stat: "P95", prefix: "p95" },
  { stat: "P99", prefix: "p99" },
  { stat: "Max", prefix: "max" },
];

export function isVllmBenchServeObject(obj: Record<string, unknown>): boolean {
  if (typeof obj.summary === "object" && obj.summary !== null) return false;
  if (typeof obj.metrics === "object" && obj.metrics !== null) return false;
  if ("boundary" in obj && typeof obj.boundary === "string") return false;
  const meta = obj.metadata;
  if (
    typeof meta === "object" &&
    meta !== null &&
    typeof (meta as Record<string, unknown>).boundary === "string"
  ) {
    return false;
  }
  // Do not hijack flat AISBench JSON objects containing structured stat rows like `{ "TTFT (ms)": { Avg: ... } }`.
  for (const [k, val] of Object.entries(obj)) {
    if (
      /^(?:ttft|tpot|itl|e2el)\b/i.test(k) &&
      typeof val === "object" &&
      val !== null &&
      !Array.isArray(val)
    ) {
      return false;
    }
  }
  let hits = 0;
  for (const key of [
    "request_throughput",
    "output_throughput",
    "mean_ttft_ms",
    "median_ttft_ms",
    "p99_ttft_ms",
    "mean_tpot_ms",
    "mean_itl_ms",
    "mean_e2el_ms",
    "completed",
    "total_token_throughput",
  ]) {
    if (key in obj) hits++;
  }
  return hits >= 2;
}

export function parseVllmBenchServeJson(
  jsonText: string,
  options: TelemetryImportOptions = {},
): AisBenchImportResult {
  const sourceKey = options.sourceKey ?? "vllm-bench-serve.json";
  const warnings: string[] = [
    "已识别上游 `vllm bench serve --save-result` JSON 汇总（客户端口径，无逐请求事件，已禁用运行现场跳转）。",
  ];
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    warnings.push(`vllm bench JSON 解析失败：${err instanceof Error ? err.message : String(err)}`);
    const skel = createSkeleton({
      sourceKey,
      options,
      toolName: "vllm-bench",
      toolVersion: options.toolVersion ?? "unknown",
      calculator: "vllm_bench_serve",
      contractId: "vllm.bench.serve.save-result",
      boundary: "client",
      quantile: "source-defined",
      stage: options.stage ?? "total",
      warnings,
    });
    return {
      importedReport: skel.finalize({ requestCount: null, durationMs: null, statsList: [] }),
      derivedReport: null,
      rawSamples: null,
      warnings,
      detectedFormat: "vllm-bench-json",
      telemetryMeta: { format: "vllm-bench-json", formatLabel: "vLLM Bench Serve JSON" },
    };
  }

  const root = (
    typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : {}
  ) as Record<string, unknown>;

  const completed = finiteNum(root.completed);
  const failed = finiteNum(root.failed);
  const durationSec = finiteNum(root.duration);
  const maxConcurrency = finiteNum(root.max_concurrency ?? root.concurrency);
  const rawReqRate = root.request_rate;
  const requestRate = rawReqRate === "inf" || rawReqRate === Infinity ? null : finiteNum(rawReqRate);
  const model =
    typeof root.model_id === "string" ? root.model_id : typeof root.model === "string" ? root.model : null;
  const backend = typeof root.backend === "string" ? root.backend : null;
  const version =
    typeof root.vllm_version === "string" ? root.vllm_version : (options.toolVersion ?? "upstream");

  const skel = createSkeleton({
    sourceKey,
    options,
    toolName: "vllm-bench",
    toolVersion: version,
    calculator: "vllm_bench_serve",
    contractId: "vllm.bench.serve.save-result",
    boundary: "client",
    quantile: "source-defined",
    stage: options.stage ?? "total",
    warnings,
  });

  const statsListSet = new Set<string>();
  const completedCount = completed !== null ? Math.round(completed) : null;
  const failedCount = failed !== null ? Math.round(failed) : null;
  const totalRequests = completedCount !== null ? completedCount + (failedCount ?? 0) : failedCount;

  for (const { metric, stem } of VLLM_BENCH_STAT_SPEC) {
    const row = emptyStatRow(metric, "not-collected");
    let any = false;
    for (const { stat, prefix } of VLLM_STAT_PREFIXES) {
      const candidate =
        prefix === "median"
          ? finiteNum(root[`median_${stem}`] ?? root[`p50_${stem}`])
          : finiteNum(root[`${prefix}_${stem}`]);
      if (candidate !== null) {
        any = true;
        statsListSet.add(stat);
        (row.cells as Record<Stat, Cell>)[stat] = valueCell(candidate, "imported");
      }
    }
    if (any) {
      skel.sampleRows[metric] = {
        ...row,
        sampleCount: metric === "ITL" ? null : completedCount,
        requestCount: metric === "ITL" ? null : completedCount,
        sourceN: metric === "ITL" ? null : completedCount,
      };
    }
  }

  const setWin = (metric: WindowMetric, rawVal: unknown) => {
    const v = finiteNum(rawVal);
    if (v === null) return;
    skel.totals[metric] = {
      unit: DEFAULT_WINDOW_UNITS[metric],
      scalar: valueCell(v, "imported"),
      repetitions: null,
    };
  };

  setWin("RequestThroughput", root.request_throughput);
  setWin("OutputTokenThroughput", root.output_throughput ?? root.output_token_throughput);
  setWin("TotalTokenThroughput", root.total_token_throughput);
  setWin("Goodput", root.request_goodput ?? root.goodput);
  setWin("Success", completed);
  setWin("Failed", failed);
  setWin("TotalInputTokens", root.total_input_tokens);
  setWin("TotalGeneratedTokens", root.total_output_tokens ?? root.total_generated_tokens);
  setWin("Duration", durationSec);
  if (completed !== null && failed !== null && completed + failed > 0) {
    setWin("SuccessRate", completed / (completed + failed));
  }
  if (maxConcurrency !== null) {
    // Keep max_concurrency strictly in telemetryMeta.concurrency; never populate MeanConcurrency
    // with a concurrency ceiling to avoid false reconcile deltas against time-weighted mean concurrency.
    warnings.push(
      `vllm bench serve 仅提供 max_concurrency=${maxConcurrency}（并发上限，未写入 MeanConcurrency 列），并非时间加权平均并发。`,
    );
  }

  const importedReport = skel.finalize({
    requestCount: totalRequests,
    durationMs: durationSec !== null ? durationSec * 1000 : null,
    statsList: [...statsListSet],
    counts: {
      success: completedCount,
      failed: failedCount,
    },
  });

  return {
    importedReport,
    derivedReport: null,
    rawSamples: null,
    warnings,
    detectedFormat: "vllm-bench-json",
    telemetryMeta: {
      format: "vllm-bench-json",
      formatLabel: "vLLM Bench Serve JSON",
      model,
      backend,
      concurrency: maxConcurrency,
      requestRate,
      latencySplit: null,
    },
  };
}

/* ==========================================================================
   Adapter 2: Ascend `msServiceProfiler` / `torch_npu` Request & Step Summaries
   ========================================================================== */

function readMsField(
  row: Record<string, unknown>,
  msKeys: readonly string[],
  usKeys: readonly string[],
): number | null {
  for (const k of msKeys) {
    const v = finiteNum(row[k]);
    if (v !== null) return v;
  }
  for (const k of usKeys) {
    const v = finiteNum(row[k]);
    if (v !== null) return v / 1000;
  }
  return null;
}

export function isMsServiceProfilerJson(parsed: unknown): boolean {
  if (typeof parsed !== "object" || parsed === null) return false;
  if (Array.isArray(parsed)) {
    const first = parsed[0];
    if (!first || typeof first !== "object") return false;
    return hasMsProfilerKeys(first as Record<string, unknown>);
  }
  const root = parsed as Record<string, unknown>;
  const toolHint = String(root.profiler ?? root.tool ?? root.source ?? "").toLowerCase();
  if (toolHint.includes("msserviceprofiler") || toolHint.includes("torch_npu")) return true;
  if (Array.isArray(root.requests) && root.requests.length > 0 && typeof root.requests[0] === "object") {
    if (hasMsProfilerKeys(root.requests[0] as Record<string, unknown>)) return true;
  }
  if (Array.isArray(root.steps) && root.steps.length > 0 && typeof root.steps[0] === "object") {
    if (hasMsProfilerKeys(root.steps[0] as Record<string, unknown>)) return true;
  }
  return hasMsProfilerKeys(root);
}

function hasMsProfilerKeys(obj: Record<string, unknown>): boolean {
  const keys = Object.keys(obj).map((k) => k.toLowerCase());
  return keys.some(
    (k) =>
      k.includes("queue_wait") ||
      k.includes("waiting_time") ||
      k.includes("prefill_exec") ||
      k.includes("prefill_time") ||
      k.includes("decode_exec") ||
      k.includes("decode_time") ||
      k.includes("engine_ttft") ||
      k.includes("client_ttft") ||
      k.includes("npu_exec") ||
      k.includes("npu_time") ||
      k.includes("exec_time_us") ||
      k.includes("exec_us") ||
      k.includes("acl_task"),
  );
}

export function isMsServiceProfilerCsvHeader(headerLine: string): boolean {
  const lower = headerLine.toLowerCase();
  return (
    lower.includes("queue_wait") ||
    lower.includes("waiting_time") ||
    lower.includes("pending_time") ||
    lower.includes("prefill_exec") ||
    lower.includes("prefill_time") ||
    lower.includes("decode_exec") ||
    lower.includes("decode_time") ||
    lower.includes("engine_ttft") ||
    lower.includes("client_ttft") ||
    lower.includes("npu_time") ||
    (lower.includes("phase") &&
      (lower.includes("exec_ms") ||
        lower.includes("exec_us") ||
        lower.includes("exec_time") ||
        lower.includes("device_time")))
  );
}

export function parseMsServiceProfilerTelemetry(
  text: string,
  options: TelemetryImportOptions = {},
): AisBenchImportResult {
  const sourceKey = options.sourceKey ?? "msserviceprofiler.csv";
  const warnings: string[] = [
    "已识别昇腾 msServiceProfiler / torch_npu 分段耗时摘要：严格区分排队等待、Prefill/Decode 设备执行与客户端/引擎侧 TTFT 口径。",
  ];

  const records: Record<string, unknown>[] = [];
  let model: string | null = null;
  let concurrency: number | null = null;
  let fromStepsArray = false;
  const trimmed = text.trim();

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === "object") records.push(item as Record<string, unknown>);
        }
      } else if (parsed && typeof parsed === "object") {
        const root = parsed as Record<string, unknown>;
        if (typeof root.model === "string") model = root.model;
        if (finiteNum(root.concurrency) !== null) concurrency = finiteNum(root.concurrency);
        if (!Array.isArray(root.requests) && Array.isArray(root.steps)) {
          fromStepsArray = true;
        }
        const list = Array.isArray(root.requests)
          ? root.requests
          : Array.isArray(root.steps)
            ? root.steps
            : Array.isArray(root.records)
              ? root.records
              : [root];
        for (const item of list) {
          if (item && typeof item === "object") records.push(item as Record<string, unknown>);
        }
      }
    } catch (err) {
      warnings.push(`msServiceProfiler JSON 解析失败：${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    const rows = parseCsvRows(trimmed);
    if (rows.length >= 2) {
      const header = rows[0]!.map((h) => h.trim().toLowerCase());
      for (let r = 1; r < rows.length; r++) {
        const cols = rows[r]!;
        const rec: Record<string, unknown> = {};
        for (let c = 0; c < header.length; c++) {
          rec[header[c]!] = cols[c] ?? "";
        }
        records.push(rec);
      }
    }
  }

  const queueWaits: number[] = [];
  const prefillExecs: number[] = [];
  const decodeExecs: number[] = [];
  const clientTtfts: number[] = [];
  const engineTtfts: number[] = [];
  const tpots: number[] = [];
  const itls: number[] = [];
  const e2els: number[] = [];
  const inputToks: number[] = [];
  const outputToks: number[] = [];
  let requestRowSuccessCount = 0;
  let stepRowCount = 0;
  let failedCount = 0;
  let hasEngineDerivedE2e = false;

  for (const raw of records) {
    // Normalize keys to lowercase for uniform lookup
    const rec: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) rec[k.trim().toLowerCase()] = v;

    if (!model && typeof rec.model === "string" && rec.model.trim()) model = rec.model.trim();
    const statusStr = typeof rec.status === "string" ? rec.status.trim().toLowerCase() : "";
    if (statusStr === "failed" || statusStr === "error") {
      failedCount++;
      continue;
    }

    const qMs = readMsField(
      rec,
      ["queue_wait_ms", "waiting_time_ms", "wait_time_ms", "pending_ms", "queue_ms"],
      ["queue_wait_us", "waiting_time_us", "wait_time_us", "pending_us"],
    );
    if (qMs !== null && qMs >= 0) queueWaits.push(qMs);

    const phase = String(rec.phase ?? rec.stage ?? "")
      .trim()
      .toLowerCase();
    const stepExecMs = readMsField(
      rec,
      ["exec_time_ms", "exec_ms", "npu_time_ms", "npu_exec_ms", "device_time_ms"],
      ["exec_time_us", "exec_us", "npu_time_us", "npu_exec_us", "device_time_us"],
    );

    const cTtft = readMsField(rec, ["client_ttft_ms"], ["client_ttft_us"]);
    const eTtft = readMsField(
      rec,
      ["engine_ttft_ms", "ttft_ms", "first_token_ms"],
      ["engine_ttft_us", "ttft_us"],
    );
    const hasExplicitPhaseExec =
      rec.prefill_exec_ms !== undefined ||
      rec.prefill_time_ms !== undefined ||
      rec.prefill_ms !== undefined ||
      rec.prefill_exec_us !== undefined ||
      rec.prefill_time_us !== undefined ||
      rec.decode_exec_ms !== undefined ||
      rec.decode_time_ms !== undefined ||
      rec.decode_ms !== undefined ||
      rec.decode_exec_us !== undefined ||
      rec.decode_time_us !== undefined;
    const isStepRow =
      fromStepsArray ||
      ((phase === "prefill" || phase === "decode") &&
        stepExecMs !== null &&
        !hasExplicitPhaseExec &&
        cTtft === null &&
        eTtft === null);
    if (isStepRow) stepRowCount++;

    const pMs =
      readMsField(
        rec,
        ["prefill_exec_ms", "prefill_time_ms", "prefill_ms"],
        ["prefill_exec_us", "prefill_time_us"],
      ) ?? (phase === "prefill" ? stepExecMs : null);
    if (pMs !== null && pMs >= 0) prefillExecs.push(pMs);

    const dMs =
      readMsField(
        rec,
        ["decode_exec_ms", "decode_time_ms", "decode_ms"],
        ["decode_exec_us", "decode_time_us"],
      ) ?? (phase === "decode" ? stepExecMs : null);
    if (dMs !== null && dMs >= 0) decodeExecs.push(dMs);

    if (cTtft !== null && cTtft >= 0) clientTtfts.push(cTtft);
    if (eTtft !== null && eTtft >= 0) {
      engineTtfts.push(eTtft);
    } else if (qMs !== null && pMs !== null) {
      engineTtfts.push(qMs + pMs);
    }

    const tpot = readMsField(rec, ["tpot_ms"], ["tpot_us"]);
    const itl = readMsField(rec, ["itl_ms"], ["itl_us"]);
    const outTok = finiteNum(
      rec.output_tokens ?? rec.decode_tokens ?? rec.generated_tokens ?? rec.completion_tokens,
    );
    const inTok = finiteNum(rec.input_tokens ?? rec.prompt_tokens);
    if (!isStepRow && inTok !== null && inTok >= 0) inputToks.push(inTok);
    if (!isStepRow && outTok !== null && outTok >= 0) outputToks.push(outTok);

    if (tpot !== null && tpot >= 0) {
      tpots.push(tpot);
    } else if (!isStepRow && dMs !== null && outTok !== null && outTok > 1) {
      tpots.push(dMs / (outTok - 1));
    }
    if (itl !== null && itl >= 0) {
      itls.push(itl);
    }

    const clientE2e = readMsField(
      rec,
      ["client_e2el_ms", "client_e2e_ms"],
      ["client_e2el_us", "client_e2e_us"],
    );
    if (clientE2e !== null && clientE2e >= 0) {
      e2els.push(clientE2e);
    } else {
      const e2e = readMsField(
        rec,
        ["e2el_ms", "e2e_ms", "total_time_ms", "latency_ms"],
        ["e2el_us", "e2e_us"],
      );
      if (e2e !== null && e2e >= 0) {
        hasEngineDerivedE2e = true;
        e2els.push(e2e);
      } else if (!isStepRow && qMs !== null && pMs !== null && dMs !== null) {
        hasEngineDerivedE2e = true;
        e2els.push(qMs + pMs + dMs);
      }
    }

    if (!isStepRow && (cTtft !== null || eTtft !== null || pMs !== null || dMs !== null)) {
      requestRowSuccessCount++;
    }
  }

  const hasClientTtft = clientTtfts.length > 0;
  const hasEngineTpotOrE2e = tpots.length > 0 || itls.length > 0 || hasEngineDerivedE2e;
  const pureClientBoundary = hasClientTtft && !hasEngineTpotOrE2e;
  const primaryTtft = hasClientTtft ? clientTtfts : engineTtfts;
  if (!hasClientTtft && engineTtfts.length > 0) {
    warnings.push(
      "当前 msServiceProfiler 仅含引擎侧（server）TTFT，未含客户端网络/HTTP 排队时延；与客户端 SLO 对账时请勿混同。",
    );
  } else if (hasClientTtft && hasEngineTpotOrE2e) {
    warnings.push(
      "msServiceProfiler 包含客户端 TTFT 与引擎侧 TPOT/E2EL 混合口径（非纯端到端客户端观测），已标注为 server 混合边界以避免误做百分比偏差。",
    );
  }
  if (stepRowCount > 0 && requestRowSuccessCount === 0) {
    warnings.push(
      `检测到 ${stepRowCount} 条步级（step）剖析记录而非逐请求汇总，已跳过将步数误记为请求成功数（Success/requestCount 留空）。`,
    );
  }

  const skel = createSkeleton({
    sourceKey,
    options,
    toolName: "msServiceProfiler",
    toolVersion: options.toolVersion ?? "ascend-profiler",
    calculator: "msserviceprofiler_summary",
    contractId: "ascend.msserviceprofiler.v1",
    boundary: pureClientBoundary ? "client" : "server",
    quantile: primaryTtft.length > 1 || tpots.length > 1 ? "linear" : "source-defined",
    stage: options.stage ?? "total",
    warnings,
  });

  if (primaryTtft.length > 0)
    skel.sampleRows.TTFT = distributionRowFromValues("TTFT", primaryTtft, "derived");
  if (tpots.length > 0) skel.sampleRows.TPOT = distributionRowFromValues("TPOT", tpots, "derived");
  if (itls.length > 0) skel.sampleRows.ITL = distributionRowFromValues("ITL", itls, "derived");
  if (e2els.length > 0) skel.sampleRows.E2EL = distributionRowFromValues("E2EL", e2els, "derived");
  if (inputToks.length > 0)
    skel.sampleRows.InputTokens = distributionRowFromValues("InputTokens", inputToks, "derived");
  if (outputToks.length > 0)
    skel.sampleRows.OutputTokens = distributionRowFromValues("OutputTokens", outputToks, "derived");

  const validRequestCount = requestRowSuccessCount > 0 ? requestRowSuccessCount : null;
  if (validRequestCount !== null) {
    skel.totals.Success = { unit: "req", scalar: valueCell(validRequestCount, "derived"), repetitions: null };
  }
  if (failedCount > 0) {
    skel.totals.Failed = { unit: "req", scalar: valueCell(failedCount, "derived"), repetitions: null };
  }
  if (inputToks.length > 0) {
    const totalIn = inputToks.reduce((a, b) => a + b, 0);
    skel.totals.TotalInputTokens = {
      unit: "token",
      scalar: valueCell(totalIn, "derived"),
      repetitions: null,
    };
  }
  if (outputToks.length > 0) {
    const totalOut = outputToks.reduce((a, b) => a + b, 0);
    skel.totals.TotalGeneratedTokens = {
      unit: "token",
      scalar: valueCell(totalOut, "derived"),
      repetitions: null,
    };
  }

  const queueSplit = summarizeValues(queueWaits);
  const prefillSplit = summarizeValues(prefillExecs);
  const decodeSplit = summarizeValues(decodeExecs);
  const clientTtftAvg = summarizeValues(clientTtfts)?.avg ?? null;
  const engineTtftAvg = summarizeValues(engineTtfts)?.avg ?? null;

  const latencySplit: TelemetryLatencySplit = {
    queueWaitMs: queueSplit,
    prefillExecMs: prefillSplit,
    decodeExecMs: decodeSplit,
    clientTtftMs: clientTtftAvg,
    engineTtftMs: engineTtftAvg,
    boundaryNote: hasClientTtft
      ? "同时包含客户端 TTFT 与引擎侧队列/设备执行分段，可直接区分网络/代理耗时与 NPU 执行耗时。"
      : "仅含引擎侧（server）队列等待与 NPU 执行分段，不含客户端网络往返与 HTTP 网关耗时。",
  };

  const importedReport = skel.finalize({
    requestCount: validRequestCount !== null ? validRequestCount + failedCount : null,
    durationMs: null,
    statsList:
      primaryTtft.length > 0 || tpots.length > 0 || itls.length > 0 || e2els.length > 0
        ? [...AISBENCH_STATS]
        : [],
    counts: {
      success: validRequestCount,
      failed: failedCount > 0 ? failedCount : null,
    },
  });

  return {
    importedReport,
    derivedReport: null,
    rawSamples: null,
    warnings,
    detectedFormat: "msserviceprofiler",
    telemetryMeta: {
      format: "msserviceprofiler",
      formatLabel: "Ascend msServiceProfiler",
      model,
      concurrency,
      latencySplit,
    },
  };
}

/* ==========================================================================
   Adapter 3: vLLM Prometheus `/metrics` Text Snapshots (Single or Before+After Diff)
   ========================================================================== */

interface PromHistogramData {
  /** Cumulative counts keyed by numeric `le` upper bound (excluding `+Inf`). */
  readonly buckets: Map<number, number>;
  infBucket: number | null;
  sum: number | null;
  count: number | null;
}

interface ParsedPromSnapshot {
  /** Metric name -> series label key -> histogram data (diffed per series before aggregation). */
  readonly histograms: Map<string, Map<string, PromHistogramData>>;
  /** Metric name -> series label key -> counter value (diffed per series so single-replica resets are never hidden). */
  readonly counters: Map<string, Map<string, number>>;
  readonly gauges: Map<string, number>;
  modelName: string | null;
  malformedLines: number;
}

const PROM_LINE_RE =
  /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{([^}]*)\})?\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[+-]?Inf|NaN)(?:\s+\d+)?$/;

function parsePromLabels(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  const out: Record<string, string> = {};
  const re = /([a-zA-Z_][a-zA-Z0-9_]*)="((?:\\.|[^"\\])*)"/g;
  for (const m of raw.matchAll(re)) {
    out[m[1]!] = m[2]!.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  return out;
}

function seriesKeyFromLabels(labels: Record<string, string>, omitLe: boolean): string {
  const keys = Object.keys(labels)
    .filter((k) => !(omitLe && k === "le"))
    .sort();
  if (keys.length === 0) return "__default__";
  return keys.map((k) => `${k}=${JSON.stringify(labels[k]!)}`).join(",");
}

function normalizePromMetricName(name: string): string {
  // Normalize `vllm_` <-> `vllm:` consistently to `vllm:`
  return name.startsWith("vllm_") ? `vllm:${name.slice(5)}` : name;
}

function parseSinglePromSnapshot(text: string): ParsedPromSnapshot {
  const histograms = new Map<string, Map<string, PromHistogramData>>();
  const counters = new Map<string, Map<string, number>>();
  const gauges = new Map<string, number>();
  let modelName: string | null = null;
  let malformedLines = 0;

  const getHistSeries = (base: string, skey: string): PromHistogramData => {
    let bySeries = histograms.get(base);
    if (!bySeries) {
      bySeries = new Map<string, PromHistogramData>();
      histograms.set(base, bySeries);
    }
    let h = bySeries.get(skey);
    if (!h) {
      h = { buckets: new Map<number, number>(), infBucket: null, sum: null, count: null };
      bySeries.set(skey, h);
    }
    return h;
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = PROM_LINE_RE.exec(line);
    if (!m) {
      malformedLines++;
      continue;
    }
    const metricName = normalizePromMetricName(m[1]!);
    const labels = parsePromLabels(m[2]);
    const valStr = m[3]!;
    const val = Number(valStr);
    if (!Number.isFinite(val)) {
      malformedLines++;
      continue;
    }

    if (!modelName && typeof labels.model_name === "string" && labels.model_name.trim()) {
      modelName = labels.model_name.trim();
    }

    if (metricName.endsWith("_bucket")) {
      const base = metricName.slice(0, -"_bucket".length);
      const h = getHistSeries(base, seriesKeyFromLabels(labels, true));
      const leRaw = labels.le;
      if (leRaw === "+Inf" || leRaw === "Inf") {
        h.infBucket = val;
      } else if (leRaw !== undefined) {
        const leNum = Number(leRaw);
        if (Number.isFinite(leNum)) {
          h.buckets.set(leNum, val);
        }
      }
    } else if (metricName.endsWith("_sum")) {
      const base = metricName.slice(0, -"_sum".length);
      const h = getHistSeries(base, seriesKeyFromLabels(labels, true));
      h.sum = val;
    } else if (metricName.endsWith("_count")) {
      const base = metricName.slice(0, -"_count".length);
      const h = getHistSeries(base, seriesKeyFromLabels(labels, true));
      h.count = val;
    } else if (metricName.endsWith("_total")) {
      let bySeries = counters.get(metricName);
      if (!bySeries) {
        bySeries = new Map<string, number>();
        counters.set(metricName, bySeries);
      }
      bySeries.set(seriesKeyFromLabels(labels, false), val);
    } else {
      gauges.set(metricName, (gauges.get(metricName) ?? 0) + val);
    }
  }

  return { histograms, counters, gauges, modelName, malformedLines };
}

interface ResolvedHistogram {
  readonly valid: boolean;
  readonly resetReason?: string;
  readonly count: number;
  readonly sum: number;
  readonly buckets: readonly { readonly le: number; readonly cumCount: number }[];
  readonly totalBucketCount: number;
}

function resolveSingleSeriesHistogram(
  metricName: string,
  seriesKey: string,
  after: PromHistogramData | undefined,
  before: PromHistogramData | undefined,
  isDiff: boolean,
): ResolvedHistogram | null {
  if (!after) {
    if (isDiff && before && (before.count ?? before.infBucket ?? 0) > 0) {
      return {
        valid: false,
        resetReason: `${metricName}{${seriesKey}}（序列在 after 快照中消失，疑似实例重启）`,
        count: 0,
        sum: 0,
        buckets: [],
        totalBucketCount: 0,
      };
    }
    return null;
  }
  const allLes = new Set<number>(after.buckets.keys());
  if (isDiff && before) {
    for (const k of before.buckets.keys()) allLes.add(k);
  }
  const sortedLes = Array.from(allLes).sort((a, b) => a - b);

  const countAfter = after.count ?? after.infBucket ?? null;
  const countBefore = isDiff ? (before?.count ?? before?.infBucket ?? 0) : 0;
  const sumAfter = after.sum ?? null;
  const sumBefore = isDiff ? (before?.sum ?? 0) : 0;

  if (countAfter === null || sumAfter === null) return null;
  const deltaCount = countAfter - countBefore;
  const deltaSum = sumAfter - sumBefore;
  if (deltaCount < 0 || deltaSum < -1e-9) {
    return {
      valid: false,
      resetReason: `${metricName}{${seriesKey}}（_count 或 _sum 发生计数器回绕/进程重启：after < before）`,
      count: 0,
      sum: 0,
      buckets: [],
      totalBucketCount: 0,
    };
  }

  const buckets: { le: number; cumCount: number }[] = [];
  let prevCum = 0;
  for (const le of sortedLes) {
    const aVal = after.buckets.get(le) ?? 0;
    const bVal = isDiff ? (before?.buckets.get(le) ?? 0) : 0;
    const dVal = aVal - bVal;
    if (dVal < -1e-9) {
      return {
        valid: false,
        resetReason: `${metricName}{${seriesKey}}（le=${le} 桶计数发生回绕：after < before）`,
        count: 0,
        sum: 0,
        buckets: [],
        totalBucketCount: 0,
      };
    }
    if (dVal + 1e-9 < prevCum) {
      return {
        valid: false,
        resetReason: `${metricName}{${seriesKey}}（累积直方图桶非单调递增：le=${le}）`,
        count: 0,
        sum: 0,
        buckets: [],
        totalBucketCount: 0,
      };
    }
    prevCum = dVal;
    buckets.push({ le, cumCount: dVal });
  }

  const infAfter = after.infBucket ?? countAfter;
  const infBefore = isDiff ? (before?.infBucket ?? countBefore) : 0;
  const totalBucketCount = infAfter - infBefore;
  if (totalBucketCount < -1e-9 || totalBucketCount + 1e-9 < prevCum) {
    return {
      valid: false,
      resetReason: `${metricName}{${seriesKey}}（+Inf 桶发生回绕或小于有限桶）`,
      count: 0,
      sum: 0,
      buckets: [],
      totalBucketCount: 0,
    };
  }

  return { valid: true, count: deltaCount, sum: Math.max(0, deltaSum), buckets, totalBucketCount };
}

/**
 * Diff & monotonicity-check histograms PER LABEL SERIES before summing across series,
 * so one restarted DP engine (`100 -> 5`) is never hidden by another healthy engine (`100 -> 300`).
 */
function resolveHistogram(
  metricName: string,
  afterMap: Map<string, PromHistogramData> | undefined,
  beforeMap: Map<string, PromHistogramData> | undefined,
  isDiff: boolean,
): ResolvedHistogram | null {
  if (!afterMap && (!isDiff || !beforeMap)) return null;
  const seriesKeys = new Set<string>();
  if (afterMap) for (const k of afterMap.keys()) seriesKeys.add(k);
  if (isDiff && beforeMap) for (const k of beforeMap.keys()) seriesKeys.add(k);
  if (seriesKeys.size === 0) return null;

  let totalCount = 0;
  let totalSum = 0;
  let totalInf = 0;
  const aggBuckets = new Map<number, number>();
  let expectedLes: number[] | null = null;
  let anyResolved = false;

  for (const skey of seriesKeys) {
    const res = resolveSingleSeriesHistogram(
      metricName,
      skey,
      afterMap?.get(skey),
      beforeMap?.get(skey),
      isDiff,
    );
    if (!res) continue;
    if (!res.valid) return res;
    const seriesLes = res.buckets.map((b) => b.le);
    if (expectedLes === null) {
      expectedLes = seriesLes;
    } else if (
      seriesLes.length !== expectedLes.length ||
      seriesLes.some((le, idx) => Math.abs(le - expectedLes![idx]!) > 1e-12)
    ) {
      return {
        valid: false,
        resetReason: `${metricName} 不同标签序列的直方图 le 桶边界不一致，拒绝跨异构桶直接求和插值`,
        count: 0,
        sum: 0,
        buckets: [],
        totalBucketCount: 0,
      };
    }
    anyResolved = true;
    totalCount += res.count;
    totalSum += res.sum;
    totalInf += res.totalBucketCount;
    for (const b of res.buckets) {
      aggBuckets.set(b.le, (aggBuckets.get(b.le) ?? 0) + b.cumCount);
    }
  }

  if (!anyResolved) return null;
  const sortedLes = Array.from(aggBuckets.keys()).sort((a, b) => a - b);
  return {
    valid: true,
    count: totalCount,
    sum: totalSum,
    buckets: sortedLes.map((le) => ({ le, cumCount: aggBuckets.get(le)! })),
    totalBucketCount: totalInf,
  };
}

/**
 * Standard PromQL `histogram_quantile` linear-within-bucket interpolation.
 * Strictly refuses to extrapolate into the unbounded `+Inf` bucket (returns null -> `insufficient-detail`).
 */
function promHistogramQuantileMs(h: ResolvedHistogram, q: number): number | null {
  if (!h.valid || h.totalBucketCount <= 0 || h.buckets.length === 0) return null;
  const rank = q * h.totalBucketCount;
  let prevLe = 0;
  let prevCount = 0;
  for (const b of h.buckets) {
    if (b.cumCount >= rank) {
      const bucketSpan = b.cumCount - prevCount;
      const frac = bucketSpan > 0 ? (rank - prevCount) / bucketSpan : 0;
      const sec = prevLe + (b.le - prevLe) * Math.min(1, Math.max(0, frac));
      return sec * 1000;
    }
    prevLe = b.le;
    prevCount = b.cumCount;
  }
  // Target quantile falls in the unbounded (+Inf) bucket -> do NOT fabricate upper bound!
  return null;
}

const INLINE_DIFF_SPLIT_RE = /^\s*#\s*-{3,}\s*after\s*-{3,}\s*$/im;

export function isPrometheusMetricsText(text: string, fileName = ""): boolean {
  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith(".prom") || lowerName.endsWith(".metrics")) return true;
  if (/^#\s*(HELP|TYPE)\s+vllm[:_]/m.test(text)) return true;
  return /^vllm[:_](?:e2e_request_latency_seconds|time_to_first_token_seconds|time_per_output_token_seconds|request_time_per_output_token_seconds|inter_token_latency_seconds|request_queue_time_seconds|request_prefill_time_seconds|request_decode_time_seconds|num_preemptions_total|prompt_tokens_total|generation_tokens_total|request_success_total|num_requests_running)/m.test(
    text,
  );
}

export function parsePrometheusMetricsText(
  text: string,
  options: TelemetryImportOptions = {},
): AisBenchImportResult {
  const sourceKey = options.sourceKey ?? "prometheus-metrics.prom";
  let beforeRaw = options.beforeText ?? null;
  let afterRaw = text;

  if (!beforeRaw && INLINE_DIFF_SPLIT_RE.test(text)) {
    const parts = text.split(INLINE_DIFF_SPLIT_RE);
    if (parts.length >= 2) {
      beforeRaw = parts[0]!;
      afterRaw = parts.slice(1).join("\n");
    }
  }

  const isDiff = Boolean(beforeRaw && beforeRaw.trim().length > 0);
  const afterSnap = parseSinglePromSnapshot(afterRaw);
  const beforeSnap = isDiff ? parseSinglePromSnapshot(beforeRaw!) : null;
  const counterResets: string[] = [];
  const warnings: string[] = [
    isDiff
      ? "已识别 vLLM Prometheus `/metrics` 前后快照差分（before + after）：分位为 PromQL 桶内线性插值（非逐请求精确分位），测量边界为引擎侧（server）。"
      : "已识别 vLLM Prometheus `/metrics` 单快照（自进程启动累计值，建议提供 before + after 快照对以隔离压测窗口）；分位为 PromQL 桶内线性插值，边界为引擎侧（server）。",
  ];
  if (afterSnap.malformedLines > 0 || (beforeSnap?.malformedLines ?? 0) > 0) {
    warnings.push(
      `已跳过 ${afterSnap.malformedLines + (beforeSnap?.malformedLines ?? 0)} 行格式无效或非有限数值的 Prometheus 文本行。`,
    );
  }

  const skel = createSkeleton({
    sourceKey,
    options,
    toolName: "prometheus",
    toolVersion: isDiff ? "metrics-diff" : "metrics-snapshot",
    calculator: isDiff ? "prometheus_histogram_diff" : "prometheus_histogram_snapshot",
    contractId: "vllm.prometheus.metrics.v1",
    boundary: "server",
    quantile: "source-defined",
    stage: options.stage ?? (isDiff ? "window-diff" : "cumulative"),
    warnings,
  });

  const histMapping: readonly { readonly metric: StatMetric; readonly names: readonly string[] }[] = [
    { metric: "TTFT", names: ["vllm:time_to_first_token_seconds"] },
    {
      metric: "TPOT",
      names: ["vllm:time_per_output_token_seconds", "vllm:request_time_per_output_token_seconds"],
    },
    { metric: "ITL", names: ["vllm:inter_token_latency_seconds"] },
    { metric: "E2EL", names: ["vllm:e2e_request_latency_seconds"] },
  ];

  const statsListSet = new Set<string>();
  let inferredRequestCount: number | null = null;
  let overflowInfWarned = false;

  for (const { metric, names } of histMapping) {
    const matchedName = names.find((n) => afterSnap.histograms.has(n));
    if (!matchedName) continue;
    const resolved = resolveHistogram(
      matchedName,
      afterSnap.histograms.get(matchedName),
      beforeSnap?.histograms.get(matchedName),
      isDiff,
    );
    if (!resolved) continue;
    if (!resolved.valid) {
      counterResets.push(matchedName);
      warnings.push(`检测到计数器回绕或桶异常，已拒绝该指标差分：${resolved.resetReason}`);
      skel.sampleRows[metric] = emptyStatRow(metric, "incompatible");
      continue;
    }
    if (resolved.count <= 0) {
      skel.sampleRows[metric] = emptyStatRow(metric, "empty");
      continue;
    }

    const row = emptyStatRow(metric, "not-collected");
    const avgMs = (resolved.sum / resolved.count) * 1000;
    (row.cells as Record<Stat, Cell>).Avg = valueCell(avgMs, "derived");
    statsListSet.add("Avg");

    for (const [stat, q] of [
      ["P50", 0.5],
      ["P75", 0.75],
      ["P90", 0.9],
      ["P95", 0.95],
      ["P99", 0.99],
    ] as const) {
      const qMs = promHistogramQuantileMs(resolved, q);
      if (qMs !== null) {
        (row.cells as Record<Stat, Cell>)[stat] = valueCell(qMs, "derived");
        statsListSet.add(stat);
      } else if (resolved.buckets.length > 0) {
        (row.cells as Record<Stat, Cell>)[stat] = missingCell("insufficient-detail");
        if (!overflowInfWarned) {
          overflowInfWarned = true;
          warnings.push(
            "部分高分位落在 Prometheus `+Inf` 无界桶内，已置空（insufficient-detail）而不外推伪造上限。",
          );
        }
      }
    }

    const n = Math.round(resolved.count);
    skel.sampleRows[metric] = {
      ...row,
      sampleCount: metric === "ITL" ? null : n,
      requestCount: metric === "ITL" ? null : n,
      sourceN: metric === "ITL" ? null : n,
    };
    if (metric !== "ITL" && inferredRequestCount === null) inferredRequestCount = n;
  }

  // Resolve engine stage split histograms if exported by vLLM
  const splitHistStats = (name: string): TelemetrySplitStats | null => {
    const res = resolveHistogram(
      name,
      afterSnap.histograms.get(name),
      beforeSnap?.histograms.get(name),
      isDiff,
    );
    if (!res) return null;
    if (!res.valid) {
      counterResets.push(name);
      warnings.push(`检测到计数器回绕，已拒绝分段耗时差分：${res.resetReason}`);
      return null;
    }
    if (res.count <= 0) return null;
    return {
      avg: Math.round((res.sum / res.count) * 1000 * 1000) / 1000,
      p50: promHistogramQuantileMs(res, 0.5),
      p99: promHistogramQuantileMs(res, 0.99),
    };
  };

  const queueSplit = splitHistStats("vllm:request_queue_time_seconds");
  const prefillSplit = splitHistStats("vllm:request_prefill_time_seconds");
  const decodeSplit = splitHistStats("vllm:request_decode_time_seconds");

  const resolveCounter = (
    name: string,
    seriesPredicate?: (seriesKey: string) => boolean,
  ): number | "reset" | null => {
    const afterMap = afterSnap.counters.get(name);
    const beforeMap = isDiff ? beforeSnap?.counters.get(name) : undefined;
    if (!afterMap && !beforeMap) return null;
    const keys = new Set<string>();
    if (afterMap) for (const k of afterMap.keys()) if (!seriesPredicate || seriesPredicate(k)) keys.add(k);
    if (beforeMap) for (const k of beforeMap.keys()) if (!seriesPredicate || seriesPredicate(k)) keys.add(k);
    if (keys.size === 0) return null;

    let total = 0;
    for (const skey of keys) {
      const a = afterMap?.get(skey);
      const b = isDiff ? (beforeMap?.get(skey) ?? 0) : 0;
      if (a === undefined) {
        if (isDiff && b > 0) {
          counterResets.push(name);
          warnings.push(`检测到计数器序列消失（疑似实例重启），已拒绝 ${name}{${skey}} 差分。`);
          return "reset";
        }
        continue;
      }
      const d = a - b;
      if (d < -1e-9) {
        counterResets.push(name);
        warnings.push(`检测到计数器回绕（after < before），已拒绝 ${name}{${skey}} 差分。`);
        return "reset";
      }
      total += d;
    }
    return total;
  };

  const setCounterWindow = (metric: WindowMetric, promName: string) => {
    const val = resolveCounter(promName);
    if (val === null) return;
    if (val === "reset") {
      skel.totals[metric] = emptyWindowRow(metric, "incompatible");
      return;
    }
    skel.totals[metric] = {
      unit: DEFAULT_WINDOW_UNITS[metric],
      scalar: valueCell(Math.round(val), "derived"),
      repetitions: null,
    };
  };

  setCounterWindow("TotalInputTokens", "vllm:prompt_tokens_total");
  setCounterWindow("TotalGeneratedTokens", "vllm:generation_tokens_total");
  setCounterWindow("Success", "vllm:request_success_total");
  setCounterWindow("Preemptions", "vllm:num_preemptions_total");

  // Extract truncation count (`finished_reason="length"`) per label series
  const truncVal = resolveCounter("vllm:request_success_total", (skey) =>
    skey.includes('finished_reason="length"'),
  );
  if (truncVal === "reset") {
    skel.totals.Truncation = emptyWindowRow("Truncation", "incompatible");
  } else if (truncVal !== null) {
    skel.totals.Truncation = {
      unit: "req",
      scalar: valueCell(Math.round(truncVal), "derived"),
      repetitions: null,
    };
  }

  const succVal = skel.totals.Success.scalar.value;
  if (inferredRequestCount === null && succVal !== null) {
    inferredRequestCount = Math.round(succVal);
  }

  const engineTtftAvg = skel.sampleRows.TTFT.cells.Avg.value;
  const latencySplit: TelemetryLatencySplit | null =
    queueSplit || prefillSplit || decodeSplit || engineTtftAvg !== null
      ? {
          queueWaitMs: queueSplit,
          prefillExecMs: prefillSplit,
          decodeExecMs: decodeSplit,
          clientTtftMs: null,
          engineTtftMs: engineTtftAvg !== null ? Math.round(engineTtftAvg * 1000) / 1000 : null,
          boundaryNote: "Prometheus `/metrics` 属于引擎侧（server）直方图观测，不含客户端网络往返耗时。",
        }
      : null;

  const importedReport = skel.finalize({
    requestCount: inferredRequestCount,
    durationMs: null,
    statsList: [...statsListSet],
    counts: {
      success: succVal !== null ? Math.round(succVal) : null,
      preemptionsKnown: skel.totals.Preemptions.scalar.value !== null ? (inferredRequestCount ?? 1) : null,
    },
  });

  return {
    importedReport,
    derivedReport: null,
    rawSamples: null,
    warnings,
    detectedFormat: "prometheus-metrics",
    telemetryMeta: {
      format: "prometheus-metrics",
      formatLabel: isDiff ? "vLLM Prometheus /metrics (Diff)" : "vLLM Prometheus /metrics",
      model: afterSnap.modelName ?? beforeSnap?.modelName ?? null,
      prometheusSnapshotMode: isDiff ? "diff" : "single",
      prometheusCounterResets: counterResets,
      latencySplit,
    },
  };
}

/** Auto-detect telemetry format from raw file/paste text and optional file name. */
export function detectTelemetryFormat(text: string, fileName = ""): TelemetrySourceFormat {
  const trimmed = text.trim().replace(/^\uFEFF/, "");
  const lowerName = fileName.toLowerCase();

  if (isPrometheusMetricsText(trimmed, lowerName)) {
    return "prometheus-metrics";
  }
  if (lowerName.endsWith(".json") || trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (isMsServiceProfilerJson(parsed)) return "msserviceprofiler";
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        if (isVllmBenchServeObject(parsed as Record<string, unknown>)) {
          return "vllm-bench-json";
        }
      }
    } catch {
      // Fall through to AISBench JSON error reporting
    }
    return "aisbench-json";
  }

  const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? "";
  if (isMsServiceProfilerCsvHeader(firstLine)) {
    return "msserviceprofiler";
  }
  return "aisbench-csv";
}
