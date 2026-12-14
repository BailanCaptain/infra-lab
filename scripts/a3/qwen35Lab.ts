import type { BenchmarkPoint, BenchmarkSeries } from "../../src/sim/pareto/a3/benchmarks";
import { sampleMetrics, type TimingPair } from "../../src/sim/pareto/a3/sampleStatistics";

// Retain only request sizes and paired latencies. The original exports include generated
// text previews, checksums and absolute paths, none of which belong to the
// benchmark corpus. See the pinned archives in publishedReports.ts.
const digest = "71c5fa249896c58e83cd7ea12fa2daf90e5e3c15950e94e709b2b80bf0c8d402";
export function decodeJobs() {
  return Array.from({ length: 48 }, (_, i) => ({ arrivalMs: 0, input: i < 10 ? 2033 : 2034, output: 2048 }));
}
function check(ok: unknown, field: string): asserts ok {
  if (!ok) throw Error("Qwen3.5-4B 复测核对失败 · " + field);
}
const close = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 1e-7;
export function decodePoint(
  summary: string,
  details: string,
  framework: string,
  line: number,
  repeat: number,
): BenchmarkPoint {
  const meta = JSON.parse(summary);
  check(
    meta.model === "qwen35-4b" &&
      meta.dataset_sha256 === digest &&
      meta.framework === framework &&
      meta.concurrency === 16 &&
      meta.request_rate === 0 &&
      meta.max_tokens === 2048 &&
      meta.requests === 48 &&
      meta.successes === 48 &&
      meta.output_tokens === 48 * 2048 &&
      meta.prompt_tokens_min === 2033 &&
      meta.prompt_tokens_max === 2034,
    "报告参数",
  );
  const rows = details
    .trim()
    .split(/\r?\n/)
    .map((t) => JSON.parse(t))
    .sort((a, b) => a.index - b.index);
  const jobs = decodeJobs();
  check(rows.length === jobs.length, "请求数量");
  for (const [i, j] of jobs.entries()) {
    const r = rows[i];
    check(
      r.index === i &&
        r.phase === "measure" &&
        r.success === true &&
        r.status === 200 &&
        r.error === null &&
        r.prompt_tokens === j.input &&
        r.completion_tokens === j.output,
      "请求 " + i,
    );
    check(
      r.ttft_s > 0 && r.tpot_ms > 0 && close(r.ttft_s + ((j.output - 1) * r.tpot_ms) / 1000, r.latency_s),
      "逐请求时延 " + i,
    );
  }
  const durationSeconds = meta.wall_s;
  const outputTps = meta.output_tokens / durationSeconds;
  const occupied = rows.reduce((a, r) => a + r.latency_s, 0) / durationSeconds;
  check(occupied > 0 && occupied <= 16 && close(outputTps, meta.output_throughput_tps), "整批时长与吞吐");
  const timingsMs: TimingPair[] = rows.map((r) => [r.ttft_s * 1000, r.tpot_ms]);
  const stats = sampleMetrics(timingsMs);
  for (const k of ["mean", "p50", "p90"] as const)
    check(
      close(meta["ttft_" + k + "_s"] * 1000, stats[k].ttftMs) &&
        close(meta["tpot_" + k + "_ms"], stats[k].tpotMs),
      k,
    );
  const { mean, ...percentiles } = stats;
  return {
    concurrency: 16,
    repeat,
    line,
    requests: 48,
    durationSeconds,
    actualConcurrency: occupied,
    outputTps,
    ...mean,
    ...percentiles,
    timingsMs,
  };
}

type Mode = {
  id: string;
  line: number;
  engine: BenchmarkSeries["engine"];
  variant: string;
  path: string;
  framework: string;
  graph: string;
};
const paper: Mode[] = [
  {
    id: "xllm-overlap",
    line: 9,
    engine: "xllm",
    variant: "Graph 关 · Overlap 开",
    path: "xllm-overlap-valid-c16",
    framework: "xllm-graph-off-overlap-on",
    graph: "off",
  },
  {
    id: "xllm-serial",
    line: 10,
    engine: "xllm",
    variant: "Graph 关 · Overlap 关",
    path: "xllm-overlap-off-valid-c16",
    framework: "xllm-graph-off-overlap-off",
    graph: "off",
  },
  {
    id: "xllm-graph",
    line: 11,
    engine: "xllm",
    variant: "Graph 开 · Overlap 开",
    path: "xllm-graph-on-valid-c16",
    framework: "xllm-graph-on-overlap-on",
    graph: "on",
  },
  {
    id: "vllm-rc2",
    line: 12,
    engine: "vllm-ascend",
    variant: "v0.30.0rc2-a3 · Async",
    path: "vllm-rc2-graph-async-c16",
    framework: "vllm-rc2-graph-async",
    graph: "FULL_DECODE_ONLY",
  },
];
const sglang: Mode[] = [
  {
    id: "sgl-overlap",
    line: 10,
    engine: "sglang",
    variant: "BF16 state · Overlap 开",
    path: "sglang-bf16-c16",
    framework: "sglang-bf16-graph-c16",
    graph: "Decode Full Graph",
  },
  {
    id: "sgl-serial",
    line: 12,
    engine: "sglang",
    variant: "BF16 state · Overlap 关",
    path: "sglang-bf16-overlap-off-c16",
    framework: "sglang-bf16-graph-overlap-off-c16",
    graph: "Decode Full Graph",
  },
];
export function decodeSeries(
  source: "qwen35-paper" | "qwen35-sglang",
  md: string,
  files: Map<string, string>,
): BenchmarkSeries[] {
  const base = source === "qwen35-paper";
  check(
    md.includes("910C-64G") &&
      md.includes("同一张物理卡") &&
      md.includes("Qwen3.5-4B BF16") &&
      md.includes("2033–2034") &&
      md.includes("request_rate=0"),
    "环境与输入",
  );
  if (base) {
    const launch = files.get("export/launch_vllm.sh")!;
    for (const flag of [
      "ASCEND_RT_VISIBLE_DEVICES=0",
      "--tensor-parallel-size 1",
      "--dtype bfloat16",
      "--max-model-len 8192",
      "--max-num-seqs 16",
      "--max-num-batched-tokens 8192",
      "--gpu-memory-utilization 0.90",
      "--no-enable-prefix-caching",
      "--async-scheduling",
      "FULL_DECODE_ONLY",
      "[1,2,4,8,16]",
    ])
      check(launch.includes(flag), flag);
  }
  return (base ? paper : sglang).map(({ id, line, engine, variant, path, framework, graph }) => {
    const points = [1, 2, 3].map((repeat) => {
      const suffix = engine === "vllm-ascend" && repeat === 1 ? "" : "-r" + repeat;
      const dir = (base ? "export/" : "") + "results/" + path + suffix + "/";
      const run = framework + (base ? "" : suffix);
      const summary = files.get(dir + "summary.json"),
        details = files.get(dir + "details.jsonl");
      check(summary && details, dir);
      return decodePoint(summary, details, run, line, repeat);
    });
    const row = md.split("\n")[line - 1]!;
    for (const [field, digits] of [
      [(p: BenchmarkPoint) => p.outputTps, 2],
      [(p: BenchmarkPoint) => p.p90!.ttftMs / 1000, 3],
      [(p: BenchmarkPoint) => p.tpotMs, 3],
    ] as const) {
      const mean = points.reduce((x, p) => x + field(p), 0) / points.length;
      check(row.includes(mean.toFixed(digits)), "报告表格 " + id + " " + mean);
    }
    return {
      id: "qwen35-4b-" + id,
      source,
      model: "Qwen3.5-4B",
      quant: "BF16",
      platform: "A3",
      engine,
      variant,
      ...(engine === "vllm-ascend"
        ? {
            core: "0.30.0+empty",
            launch: { maxLength: 8192, maxTokens: 8192, maxSeqs: 16, graph, utilization: 0.9 },
          }
        : engine === "xllm"
          ? {
              core: "0.11.0",
              revision: "53f22bb603556dfb933f3f14a993cfbd20ce2e26",
              launch: { maxTokens: 8192, maxSeqs: 16, graph },
            }
          : { core: "0.5.23.dev315+ge9b22a081", revision: "e9b22a081", launch: { graph } }),
      deployment: { mixed: { ranks: 1, tp: 1, dp: 1, pp: 1, graph, draft: 0 } },
      cardBasis: "reported",
      cards: 1,
      input: 2034,
      inputKind: "approximate",
      output: 2048,
      statistic: "mean",
      window: "full",
      prefix: "disabled",
      notes:
        "独占同一 910C 设备 0，使用 1 个逻辑设备，按占用 1 张物理卡计。48 条请求中前 10 条输入 2033，其余 2034。预热 2 条，闭环并发 16。分位数由逐请求记录线性计算。保留三轮，不能跨框架合并。" +
        (engine === "sglang" ? "报告中有冷态扰动，未排除异常轮次。" : ""),
      points,
    };
  });
}
