import { createHash } from "node:crypto";
import type { BenchmarkSeries } from "../../src/sim/pareto/a3/benchmarks";

function requireFact(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error("GLM-5.2 基线核验失败 · " + message);
}

/** The supplement reports combined throughput only. Read every run from
 * the matching archive and link its cell to the corrected summary. The
 * launch recipe is a declaration, not the server's resolved settings. */
export function baselineSeries(
  md: string,
  recipe: string,
  files: ReadonlyMap<string, string>,
): BenchmarkSeries[] {
  const root = "run-20260902-140958/";
  function entry(name: string) {
    const content = files.get(root + name);
    requireFact(content, "缺少 " + name);
    return content;
  }
  const manifest = entry("SHA256SUMS.txt");
  const runtime = entry("runtime-identity.txt");
  const accepted = entry("EVIDENCE-GATE-STATUS.txt");
  requireFact(
    md.includes("**ACCEPTED** (corrected baseline)") &&
      md.includes("GLM52-W8A8-BASELINE-EVIDENCE-run-20260902-140958.tar.gz") &&
      accepted.includes("Evidence Completeness Gate: PASSED"),
    "验收记录",
  );
  requireFact(
    runtime.includes("vLLM Version: 0.24.0+empty") &&
      runtime.includes("/GLM-5.2-w8a8") &&
      runtime.includes("Tensor Parallel: To be extracted") &&
      md.includes(runtime.match(/SHA256: (sha256:[a-f0-9]{64})/)?.[1] ?? "missing-image-digest"),
    "运行身份",
  );
  requireFact(
    [
      "8 physical A3/910C cards, 16 logical NPU devices",
      "--tensor-parallel-size 16",
      "--max-model-len 70000",
      "--gpu-memory-utilization 0.9",
      "--no-enable-prefix-caching",
      '"cudagraph_mode": "FULL_DECODE_ONLY"',
    ].every((token) => recipe.includes(token)),
    "发布的基线参数",
  );
  const lines = md.split("\n");
  return [1, 4, 16, 64].map((k) => {
    const key = k + "K";
    const input = 1024 * k,
      output = 1024,
      requests = 256,
      concurrency = 64;
    const ix = lines.findIndex((row) => row.startsWith("| " + key + " |"));
    requireFact(ix >= 0 && accepted.includes("Cell: " + key + " "), "验收表行 " + key);
    const corrected = Number(lines[ix]!.split("|")[2]?.replaceAll("*", ""));
    let sum = 0;
    const points = [2, 3, 4].map((repeat) => {
      const name = key + "/run" + repeat + ".log";
      const raw = entry(name);
      const hash = createHash("sha256").update(raw).digest("hex");
      requireFact(
        manifest.split("\n").some((l) => l.startsWith(hash + "  ") && l.endsWith("/" + name)),
        name + " 原始文件摘要",
      );
      const launch = raw.split("\n").find((l) => l.startsWith("Namespace("));
      requireFact(
        launch &&
          [
            "bench_type='serve'",
            "backend='vllm'",
            "endpoint='/v1/completions'",
            "dataset_name='random'",
            "num_prompts=256",
            "request_rate=inf",
            "max_concurrency=64",
            "random_range_ratio='0.0'",
            "ignore_eos=True",
            "random_prefix_len=0",
            "random_input_len=" + input,
            "random_output_len=1024",
          ].every((t) => launch.includes(", " + t + ",")) &&
          raw.includes("vLLM 0.24.0+empty"),
        name + " 负载参数",
      );
      const sections = raw.split(/=+ Serving Benchmark Result =+/);
      requireFact(sections.length === 2, name + " 结果区数量");
      const rows = sections[1]!.split("\n");
      function metric(field: string) {
        const hit = rows.filter((l) => l.startsWith(field + ":"));
        const value = Number(hit[0]?.slice(field.length + 1));
        requireFact(
          hit.length === 1 && Number.isFinite(value) && value >= 0 && hit[0]!.slice(field.length + 1).trim(),
          name + " " + field,
        );
        return value;
      }
      requireFact(
        metric("Successful requests") === requests &&
          metric("Failed requests") === 0 &&
          metric("Maximum request concurrency") === concurrency &&
          metric("Total input tokens") === requests * input &&
          metric("Total generated tokens") === requests * output,
        name + " 请求对账",
      );
      const durationSeconds = metric("Benchmark duration (s)");
      const outputTps = metric("Output token throughput (tok/s)");
      const total = metric("Total token throughput (tok/s)");
      // Allow half a printed unit on both time and throughput.
      const reconciles = (tokens: number, rate: number) =>
        durationSeconds > 0.005 &&
        tokens / (durationSeconds + 0.005) <= rate + 0.005 &&
        tokens / (durationSeconds - 0.005) >= rate - 0.005;
      requireFact(
        reconciles(output * requests, outputTps) && reconciles((input + output) * requests, total),
        name + " 吞吐与时长",
      );
      sum += total;
      const pair = (stat: string) => ({
        ttftMs: metric(stat + " TTFT (ms)"),
        tpotMs: metric(stat + " TPOT (ms)"),
      });
      return {
        concurrency,
        requests,
        repeat,
        line: ix + 1,
        durationSeconds,
        outputTps,
        ...pair("Mean"),
        p50: pair("Median"),
        p99: pair("P99"),
        medianItlMs: metric("Median ITL (ms)"),
      };
    });
    requireFact(Math.abs(corrected - sum / 3) <= 0.0050001, key + " 更正后的总吞吐");
    return {
      id: "glm52-baseline-" + k + "k",
      source: "glm52-baseline",
      platform: "A3",
      model: "GLM-5.2",
      engine: "vllm-ascend",
      quant: "W8A8",
      core: "0.24.0",
      variant: "TP16 · " + key + " 输入 · 基线",
      cards: 8,
      cardBasis: "reported",
      deployment: { mixed: { ranks: 16, tp: 16, dp: 1, pp: 1, draft: 0 } },
      launch: { maxLength: 70000, graph: "FULL_DECODE_ONLY", utilization: 0.9 },
      input,
      output,
      inputKind: "fixed",
      window: "full",
      prefix: "disabled",
      statistic: "mean",
      notes:
        "并行与图模式来自作者的基线配置，压测归档没有完整启动日志，实际批 token 预算和序列上限未知。更正表给出总吞吐，时延与输出吞吐分别读取对应目录的 run2–4.log。仅作同负载方案对照。",
      points,
    };
  });
}
