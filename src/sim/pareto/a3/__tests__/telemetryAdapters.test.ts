import { describe, expect, it } from "vitest";
import {
  detectTelemetryFormat,
  importTelemetryFile,
  parseMsServiceProfilerTelemetry,
  parsePrometheusMetricsText,
  parseVllmBenchServeJson,
} from "../aisBenchImport";
import { readMeasurement, reconcile } from "../aisBenchReconcile";
import type { RuntimeLoad } from "../workbenchSnapshots";
import { DEFAULT_V25_SLO } from "../workbenchV25Contracts";

const BASE_LOAD: RuntimeLoad = {
  kind: "closed",
  concurrency: 32,
  qps: 4,
  slo: DEFAULT_V25_SLO,
};

const BASE_CONTEXT = {
  model: "Qwen/Qwen3-30B-A3B",
  topology: "mixed",
  load: BASE_LOAD,
};

describe("Multi-Source Offline Telemetry Adapters (vllm bench serve, msServiceProfiler, Prometheus)", () => {
  it("auto-detects and parses upstream `vllm bench serve --save-result` JSON without fabricating missing stats", () => {
    const vllmJson = JSON.stringify({
      backend: "vllm",
      model_id: "Qwen/Qwen3-30B-A3B",
      completed: 120,
      failed: 2,
      duration: 24.5,
      request_throughput: 4.898,
      output_throughput: 1254.2,
      total_token_throughput: 3680.5,
      total_input_tokens: 59444,
      total_output_tokens: 30728,
      max_concurrency: 32,
      mean_ttft_ms: 142.3,
      median_ttft_ms: 118.0,
      p99_ttft_ms: 410.6,
      mean_tpot_ms: 21.4,
      median_tpot_ms: 20.8,
      p99_tpot_ms: 34.9,
      mean_itl_ms: 21.1,
      median_itl_ms: 20.5,
      p99_itl_ms: 49.2,
      mean_e2el_ms: 5610.4,
      median_e2el_ms: 5400.0,
      p99_e2el_ms: 8220.0,
    });

    expect(detectTelemetryFormat(vllmJson, "bench_result.json")).toBe("vllm-bench-json");
    const res = importTelemetryFile(vllmJson, "bench_result.json");
    expect(res.detectedFormat).toBe("vllm-bench-json");
    expect(res.importedReport.tool.name).toBe("vllm-bench");
    expect(res.importedReport.boundary).toBe("client");
    expect(res.importedReport.sampleRows.TTFT.cells.Avg.value).toBe(142.3);
    expect(res.importedReport.sampleRows.TTFT.cells.P50.value).toBe(118.0);
    expect(res.importedReport.sampleRows.TTFT.cells.P99.value).toBe(410.6);
    expect(res.importedReport.sampleRows.TTFT.cells.P95.value).toBeNull();
    expect(res.importedReport.sampleRows.TTFT.cells.P95.missing).toBe("not-collected");
    expect(res.importedReport.sampleRows.ITL.cells.P99.value).toBe(49.2);
    expect(res.importedReport.itlIntervalCount).toBeNull();
    expect(res.importedReport.totals.OutputTokenThroughput.scalar.value).toBe(1254.2);
    expect(res.importedReport.totals.RequestThroughput.scalar.value).toBe(4.898);
    expect(res.importedReport.totals.Success.scalar.value).toBe(120);
    expect(res.importedReport.totals.Failed.scalar.value).toBe(2);
    expect(res.importedReport.totals.MeanConcurrency.scalar.value).toBeNull();
    expect(res.importedReport.requestCount).toBe(122);
    expect(res.telemetryMeta?.model).toBe("Qwen/Qwen3-30B-A3B");
    expect(res.telemetryMeta?.concurrency).toBe(32);

    // Flat AISBench JSON with structured stat rows or metadata.boundary must NOT be hijacked as vllm-bench-json
    const flatAisBench = JSON.stringify({
      completed: 10,
      request_throughput: 2.5,
      "TTFT (ms)": { Avg: 120, P99: 300 },
    });
    expect(detectTelemetryFormat(flatAisBench, "flat.json")).toBe("aisbench-json");
    const metaBoundaryJson = JSON.stringify({
      completed: 10,
      request_throughput: 2.5,
      mean_ttft_ms: 120,
      metadata: { boundary: "client" },
    });
    expect(detectTelemetryFormat(metaBoundaryJson, "meta_boundary.json")).toBe("aisbench-json");

    const measured = readMeasurement(vllmJson, "bench_result.json", BASE_CONTEXT);
    expect(measured.detectedFormat).toBe("vllm-bench-json");
    expect(measured.issues).toEqual([]);

    // Malformed JSON degrades gracefully with explicit warning
    const malformed = parseVllmBenchServeJson("{broken json");
    expect(malformed.warnings.some((w) => w.includes("解析失败"))).toBe(true);
  });

  it("parses Ascend msServiceProfiler request CSV & step CSV/JSON separating queue wait, prefill/decode exec, and client vs engine TTFT", () => {
    const reqCsv = [
      "req_id,queue_wait_us,prefill_exec_ms,decode_exec_ms,client_ttft_ms,engine_ttft_ms,input_tokens,output_tokens,status",
      "r1,12000,45.0,620.0,78.0,57.0,1024,63,success",
      "r2,28000,52.0,640.0,102.0,80.0,1024,65,success",
      "r3,40000,60.0,700.0,125.0,100.0,1024,71,success",
      "r4,5000,10.0,0,0,0,512,0,failed",
    ].join("\n");

    expect(detectTelemetryFormat(reqCsv, "req_summary.csv")).toBe("msserviceprofiler");
    const res = importTelemetryFile(reqCsv, "req_summary.csv");
    expect(res.importedReport.tool.name).toBe("msServiceProfiler");
    expect(res.importedReport.boundary).toBe("server");
    expect(res.importedReport.totals.Success.scalar.value).toBe(3);
    expect(res.importedReport.totals.Failed.scalar.value).toBe(1);
    expect(res.importedReport.requestCount).toBe(4);
    // queue_wait_us converted to ms: [12, 28, 40] -> avg ~26.667 ms
    expect(res.telemetryMeta?.latencySplit?.queueWaitMs?.avg).toBeCloseTo(26.667, 2);
    expect(res.telemetryMeta?.latencySplit?.prefillExecMs?.avg).toBeCloseTo(52.333, 2);
    expect(res.telemetryMeta?.latencySplit?.decodeExecMs?.avg).toBeCloseTo(653.333, 2);
    expect(res.telemetryMeta?.latencySplit?.clientTtftMs).toBeCloseTo(101.667, 2);
    expect(res.telemetryMeta?.latencySplit?.engineTtftMs).toBeCloseTo(79.0, 2);

    // Step-level JSON must NOT count step rows as completed requests (`Success` stays null)
    const stepJson = JSON.stringify({
      tool: "msServiceProfiler",
      model: "Qwen/Qwen3-30B-A3B",
      steps: [
        { phase: "prefill", queue_wait_ms: 18, exec_time_ms: 62 },
        { phase: "decode", exec_time_ms: 19.5, itl_us: 19500 },
        { phase: "decode", exec_time_ms: 20.5, itl_us: 20500 },
      ],
    });
    expect(detectTelemetryFormat(stepJson, "steps.json")).toBe("msserviceprofiler");
    const engineRes = parseMsServiceProfilerTelemetry(stepJson);
    expect(engineRes.importedReport.boundary).toBe("server");
    expect(engineRes.importedReport.totals.Success.scalar.value).toBeNull();
    expect(engineRes.importedReport.sampleRows.ITL.cells.Avg.value).toBeCloseTo(20, 3);
    expect(engineRes.importedReport.sampleRows.TPOT.cells.Avg.value).toBeNull();
    expect(engineRes.telemetryMeta?.latencySplit?.clientTtftMs).toBeNull();
    expect(engineRes.telemetryMeta?.latencySplit?.engineTtftMs).toBe(80);

    // Step rows carrying `req_id` must STILL be recognized as step rows (not inflating request Success count)
    const stepWithReqIdCsv = [
      "req_id,phase,exec_time_ms,itl_ms",
      "r1,prefill,48.0,",
      "r1,decode,18.0,18.0",
      "r1,decode,20.0,20.0",
    ].join("\n");
    const stepReqRes = parseMsServiceProfilerTelemetry(stepWithReqIdCsv);
    expect(stepReqRes.importedReport.totals.Success.scalar.value).toBeNull();
    expect(stepReqRes.importedReport.sampleRows.ITL.cells.Avg.value).toBeCloseTo(19, 3);

    // Mixed client_ttft_ms + client_e2el_ms + engine decode_exec_ms (TPOT) MUST stay server mixed-boundary
    const mixedClientEngineCsv = [
      "req_id,client_ttft_ms,client_e2el_ms,decode_exec_ms,output_tokens,status",
      "r1,80.0,700.0,600.0,61,success",
      "r2,90.0,720.0,610.0,62,success",
    ].join("\n");
    const mixedRes = parseMsServiceProfilerTelemetry(mixedClientEngineCsv);
    expect(mixedRes.importedReport.boundary).toBe("server");
    expect(mixedRes.warnings.some((w) => w.includes("混合口径"))).toBe(true);

    const measured = readMeasurement(stepJson, "steps.json", BASE_CONTEXT);
    expect(measured.issues.some((i) => i.includes("引擎侧（server）"))).toBe(true);
  });

  it("parses Prometheus `/metrics` single & before+after diff, rejects counter resets, non-monotonic buckets, and +Inf extrapolation", () => {
    const beforeProm = [
      "# HELP vllm:time_to_first_token_seconds TTFT histogram",
      "# TYPE vllm:time_to_first_token_seconds histogram",
      'vllm:time_to_first_token_seconds_bucket{model_name="Qwen/Qwen3-30B-A3B",le="0.05"} 10',
      'vllm:time_to_first_token_seconds_bucket{model_name="Qwen/Qwen3-30B-A3B",le="0.1"} 30',
      'vllm:time_to_first_token_seconds_bucket{model_name="Qwen/Qwen3-30B-A3B",le="0.25"} 48',
      'vllm:time_to_first_token_seconds_bucket{model_name="Qwen/Qwen3-30B-A3B",le="+Inf"} 50',
      'vllm:time_to_first_token_seconds_sum{model_name="Qwen/Qwen3-30B-A3B"} 5.0',
      'vllm:time_to_first_token_seconds_count{model_name="Qwen/Qwen3-30B-A3B"} 50',
      'vllm:request_queue_time_seconds_bucket{model_name="Qwen/Qwen3-30B-A3B",le="0.02"} 40',
      'vllm:request_queue_time_seconds_bucket{model_name="Qwen/Qwen3-30B-A3B",le="+Inf"} 50',
      'vllm:request_queue_time_seconds_sum{model_name="Qwen/Qwen3-30B-A3B"} 0.5',
      'vllm:request_queue_time_seconds_count{model_name="Qwen/Qwen3-30B-A3B"} 50',
      'vllm:num_preemptions_total{model_name="Qwen/Qwen3-30B-A3B"} 2',
      'vllm:request_success_total{model_name="Qwen/Qwen3-30B-A3B",finished_reason="stop"} 45',
      'vllm:request_success_total{model_name="Qwen/Qwen3-30B-A3B",finished_reason="length"} 5',
    ].join("\n");

    const afterProm = [
      'vllm:time_to_first_token_seconds_bucket{model_name="Qwen/Qwen3-30B-A3B",le="0.05"} 30',
      'vllm:time_to_first_token_seconds_bucket{model_name="Qwen/Qwen3-30B-A3B",le="0.1"} 110',
      'vllm:time_to_first_token_seconds_bucket{model_name="Qwen/Qwen3-30B-A3B",le="0.25"} 145',
      'vllm:time_to_first_token_seconds_bucket{model_name="Qwen/Qwen3-30B-A3B",le="+Inf"} 150',
      'vllm:time_to_first_token_seconds_sum{model_name="Qwen/Qwen3-30B-A3B"} 15.0',
      'vllm:time_to_first_token_seconds_count{model_name="Qwen/Qwen3-30B-A3B"} 150',
      'vllm:request_queue_time_seconds_bucket{model_name="Qwen/Qwen3-30B-A3B",le="0.02"} 130',
      'vllm:request_queue_time_seconds_bucket{model_name="Qwen/Qwen3-30B-A3B",le="+Inf"} 150',
      'vllm:request_queue_time_seconds_sum{model_name="Qwen/Qwen3-30B-A3B"} 2.0',
      'vllm:request_queue_time_seconds_count{model_name="Qwen/Qwen3-30B-A3B"} 150',
      'vllm:num_preemptions_total{model_name="Qwen/Qwen3-30B-A3B"} 7',
      'vllm:request_success_total{model_name="Qwen/Qwen3-30B-A3B",finished_reason="stop"} 135',
      'vllm:request_success_total{model_name="Qwen/Qwen3-30B-A3B",finished_reason="length"} 15',
    ].join("\n");

    expect(detectTelemetryFormat(afterProm, "scrape.prom")).toBe("prometheus-metrics");

    // Diff mode: delta count = 100, delta sum = 10.0s -> exact mean = 100 ms;
    // delta buckets: le=0.05 -> 20, le=0.1 -> 80, le=0.25 -> 97, +Inf -> 100
    // P50 rank=50 falls in (0.05, 0.1]: 50 + 50 * (50-20)/(80-20) = 75 ms
    // P99 rank=99 falls in (+Inf) bucket (> 97) -> MUST refuse to extrapolate (missing = "insufficient-detail")!
    const diffRes = importTelemetryFile(afterProm, "after.prom", { beforeText: beforeProm });
    expect(diffRes.telemetryMeta?.prometheusSnapshotMode).toBe("diff");
    expect(diffRes.telemetryMeta?.prometheusCounterResets).toEqual([]);
    expect(diffRes.importedReport.sampleRows.TTFT.cells.Avg.value).toBeCloseTo(100, 3);
    expect(diffRes.importedReport.sampleRows.TTFT.cells.P50.value).toBeCloseTo(75, 3);
    expect(diffRes.importedReport.sampleRows.TTFT.cells.P99.value).toBeNull();
    expect(diffRes.importedReport.sampleRows.TTFT.cells.P99.missing).toBe("insufficient-detail");
    expect(diffRes.importedReport.totals.Preemptions.scalar.value).toBe(5);
    expect(diffRes.importedReport.totals.Success.scalar.value).toBe(100);
    expect(diffRes.importedReport.totals.Truncation.scalar.value).toBe(10);
    expect(diffRes.telemetryMeta?.latencySplit?.queueWaitMs?.avg).toBeCloseTo(15, 3);

    // Inline `# --- AFTER ---` separator produces identical diff
    const inlineDiff = parsePrometheusMetricsText(`${beforeProm}\n# --- AFTER ---\n${afterProm}`);
    expect(inlineDiff.importedReport.sampleRows.TTFT.cells.Avg.value).toBeCloseTo(100, 3);
    expect(inlineDiff.importedReport.totals.Preemptions.scalar.value).toBe(5);

    // Counter reset (after < before) MUST reject affected metrics as "incompatible" instead of clamping to 0
    const resetAfter = [
      'vllm:time_to_first_token_seconds_bucket{le="0.1"} 5',
      'vllm:time_to_first_token_seconds_bucket{le="+Inf"} 5',
      "vllm:time_to_first_token_seconds_sum 0.4",
      "vllm:time_to_first_token_seconds_count 5",
      "vllm:num_preemptions_total 0",
      'vllm:e2e_request_latency_seconds_bucket{le="1.0"} 10',
      'vllm:e2e_request_latency_seconds_bucket{le="+Inf"} 10',
      "vllm:e2e_request_latency_seconds_sum 5.0",
      "vllm:e2e_request_latency_seconds_count 10",
    ].join("\n");
    const resetRes = parsePrometheusMetricsText(resetAfter, { beforeText: beforeProm });
    expect(resetRes.telemetryMeta?.prometheusCounterResets).toContain("vllm:time_to_first_token_seconds");
    expect(resetRes.telemetryMeta?.prometheusCounterResets).toContain("vllm:num_preemptions_total");
    expect(resetRes.importedReport.sampleRows.TTFT.cells.Avg.value).toBeNull();
    expect(resetRes.importedReport.sampleRows.TTFT.cells.Avg.missing).toBe("incompatible");
    expect(resetRes.importedReport.totals.Preemptions.scalar.missing).toBe("incompatible");
    // Un-reset metric still parses cleanly
    expect(resetRes.importedReport.sampleRows.E2EL.cells.Avg.value).toBeCloseTo(500, 3);

    // Non-monotonic cumulative buckets MUST be rejected
    const nonMono = [
      'vllm:time_to_first_token_seconds_bucket{le="0.05"} 20',
      'vllm:time_to_first_token_seconds_bucket{le="0.1"} 10',
      'vllm:time_to_first_token_seconds_bucket{le="+Inf"} 25',
      "vllm:time_to_first_token_seconds_sum 2.0",
      "vllm:time_to_first_token_seconds_count 25",
    ].join("\n");
    const nonMonoRes = parsePrometheusMetricsText(nonMono);
    expect(nonMonoRes.importedReport.sampleRows.TTFT.cells.Avg.missing).toBe("incompatible");

    // Per-series reset detection: engine 1 restarting (100 -> 5) MUST NOT be hidden by engine 0 (100 -> 300)
    const multiBefore = [
      'vllm:num_preemptions_total{engine="0"} 100',
      'vllm:num_preemptions_total{engine="1"} 100',
    ].join("\n");
    const multiAfter = [
      'vllm:num_preemptions_total{engine="0"} 300',
      'vllm:num_preemptions_total{engine="1"} 5',
    ].join("\n");
    const multiResetRes = parsePrometheusMetricsText(multiAfter, { beforeText: multiBefore });
    expect(multiResetRes.telemetryMeta?.prometheusCounterResets).toContain("vllm:num_preemptions_total");
    expect(multiResetRes.importedReport.totals.Preemptions.scalar.missing).toBe("incompatible");

    // Mismatched `le` bucket boundaries across multi-series histograms MUST be rejected instead of summing partial buckets
    const heteroLeProm = [
      'vllm:time_to_first_token_seconds_bucket{engine="0",le="0.05"} 10',
      'vllm:time_to_first_token_seconds_bucket{engine="0",le="0.1"} 20',
      'vllm:time_to_first_token_seconds_bucket{engine="0",le="+Inf"} 20',
      'vllm:time_to_first_token_seconds_sum{engine="0"} 1.0',
      'vllm:time_to_first_token_seconds_count{engine="0"} 20',
      'vllm:time_to_first_token_seconds_bucket{engine="1",le="0.05"} 5',
      'vllm:time_to_first_token_seconds_bucket{engine="1",le="0.2"} 15',
      'vllm:time_to_first_token_seconds_bucket{engine="1",le="+Inf"} 15',
      'vllm:time_to_first_token_seconds_sum{engine="1"} 1.5',
      'vllm:time_to_first_token_seconds_count{engine="1"} 15',
    ].join("\n");
    const heteroLeRes = parsePrometheusMetricsText(heteroLeProm);
    expect(heteroLeRes.importedReport.sampleRows.TTFT.cells.Avg.missing).toBe("incompatible");
    expect(heteroLeRes.warnings.some((w) => w.includes("桶边界不一致"))).toBe(true);

    // Reconcile suppresses misleading relativeDeltaPct when boundary=server warning is present
    const measuredProm = readMeasurement(afterProm, "after.prom", BASE_CONTEXT, false, {
      beforeText: beforeProm,
    });
    const rec = reconcile(measuredProm.report, measuredProm, BASE_CONTEXT);
    expect(rec.issues.length).toBeGreaterThan(0);
    expect(rec.rows.every((r) => r.relativeDeltaPct === null)).toBe(true);
  });
});
