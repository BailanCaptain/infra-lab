import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { BenchmarkSeries } from "../../src/sim/pareto/a3/benchmarks";
import { profileEvidence, publishedReports } from "../../src/sim/pareto/a3/publishedReports";
import { boundedText } from "../models/hub";
import { baselineSeries } from "./glmLab";
import { decodeSeries } from "./qwen35Lab";

type Pin = { url: string; sha256: string };
function check(ok: unknown, what: string): asserts ok {
  if (!ok) throw Error("实测校验失败 " + what);
}
const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const download = (url: string) => fetch(url, { signal: AbortSignal.timeout(30000), credentials: "omit" });

export async function readPublishedText(pin: Pin, file: string, cache?: string) {
  const url = pin.url.replace("github.com", "raw.githubusercontent.com").replace("/blob/", "/");
  const text = (
    cache ? readFileSync(join(cache, file), "utf8") : await boundedText(await download(url), 512 * 1024)
  ).replaceAll("\r", "");
  check(digest(text) === pin.sha256, "原始文件摘要不匹配 " + file);
  return text;
}

/** Verify the full archive before reading selected in-memory entries.
 * Never unpack paths. Both compressed and uncompressed sizes are bounded. */
export async function archive(
  pin: Pin,
  name: string,
  expected: number,
  pick: RegExp,
  count: number,
  cache?: string,
  maxOutputLength = 1024 * 1024,
) {
  async function read() {
    const r = await download(
      pin.url.includes("/blob/")
        ? pin.url.replace("github.com", "raw.githubusercontent.com").replace("/blob/", "/")
        : pin.url,
    );
    check(r.ok && r.body, "压测归档 HTTP " + r.status);
    const reader = r.body.getReader(),
      bytes = Buffer.alloc(expected);
    let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        check(size + value.length <= expected, "归档文件过大");
        bytes.set(value, size);
        size += value.length;
      }
    } finally {
      await reader.cancel();
    }
    return bytes.subarray(0, size);
  }
  const gz = cache ? readFileSync(join(cache, name)) : await read();
  check(gz.length === expected && digest(gz) === pin.sha256, "归档摘要不匹配");
  const tar = gunzipSync(gz, { maxOutputLength });
  const entries = new Map<string, string>();
  for (let pos = 0; pos + 512 <= tar.length && tar[pos] !== 0; ) {
    const file = tar.toString("ascii", pos, pos + 100).split("\0")[0]!;
    const len = Number.parseInt(tar.toString("ascii", pos + 124, pos + 136), 8);
    check(len >= 0 && pos + 512 + len <= tar.length, "归档条目长度");
    if (pick.test(file)) {
      check(tar[pos + 156] === 48 && !entries.has(file), "压测条目 " + file);
      entries.set(file, tar.toString("utf8", pos + 512, pos + 512 + len));
    }
    pos += 512 + 512 * Math.ceil(len / 512);
  }
  check(entries.size === count, "归档条目不完整 " + name);
  return entries;
}

export async function checkPilot(cache?: string) {
  const p = profileEvidence.pilot;
  const files = await archive(
    p,
    "glm52-pilot.tar.gz",
    12264,
    /^final-evidence-64k\/(?:capacity-gate\.txt|disposition-64k\.txt|kv-cache-evidence\.txt|launch-64k-candidate\.sh|benchmark-command\.txt|benchmark-64k\/run2\.log)$/,
    6,
    cache,
  );
  const file = (name: string) => files.get("final-evidence-64k/" + name)!;
  const pid = file("disposition-64k.txt").match(/^PID=(\d+)$/m)?.[1];
  check(
    pid &&
      file("capacity-gate.txt").includes(p.capacity) &&
      file("capacity-gate.txt")
        .split("\n")
        .some((r) => r.includes("EngineCore_DP0 ") && r.includes(p.capacity)) &&
      file("kv-cache-evidence.txt").includes(p.capacity),
    "64K 启动记录",
  );
  const launch = file("launch-64k-candidate.sh");
  for (const flag of [
    "--max-model-len 67000",
    "--max-num-seqs 48",
    "--max-num-batched-tokens 4096",
    "--gpu-memory-utilization 0.95",
    "--data-parallel-size 2",
    "--tensor-parallel-size 8",
    "--enable-expert-parallel",
    "--async-scheduling",
    "--no-enable-prefix-caching",
    '"cudagraph_mode": "FULL_DECODE_ONLY"',
    '"max_cudagraph_capture_size": 96',
    '"multistream_overlap_shared_expert": true',
  ])
    check(launch.includes(flag), "64K 启动参数 " + flag);
  const bench = file("benchmark-command.txt");
  for (const flag of [
    "--random-input-len " + p.prompt,
    "--random-output-len " + p.output,
    "--ignore-eos",
    "--random-range-ratio 0",
    "--request-rate inf",
    "--max-concurrency " + p.concurrency,
    "--num-prompts " + p.requests,
  ])
    check(bench.includes(flag), "64K 试跑参数 " + flag);
  const log = file("benchmark-64k/run2.log").split("\n");
  for (const [field, value] of [
    ["Successful requests", p.requests],
    ["Failed requests", 0],
    ["Benchmark duration (s)", p.seconds],
    ["Total input tokens", p.requests * p.prompt],
    ["Total generated tokens", p.requests * p.output],
    ["Output token throughput (tok/s)", Number(((p.requests * p.output) / p.seconds).toFixed(2))],
  ] as const) {
    const matches = log.filter((l) => l.startsWith(field + ":"));
    check(matches.length === 1 && Number(matches[0]!.split(":")[1]) === value, "64K 试跑数据 " + field);
  }
  return pid;
}

export function verifyEagerProfile(csv: string) {
  const e = profileEvidence.eager;
  const baseline = measurements(csv, 2).filter((x) => x.row.mode === "baseline");
  check(baseline.length === 1, "缺少普通解码 Profiler");
  const v = baseline[0]!.value;
  check(
    v("prompt_tokens") === e.input &&
      v("output_tokens") === e.output &&
      v("kernel_records") === e.kernels &&
      v("fused_infer_attention_score_calls") === e.attentionCalls &&
      v("sum_kernel_durations_ms") === e.kernelMs &&
      v("first_to_last_kernel_ms") === e.spanMs,
    "普通解码 Profiler 与摘要不符",
  );
}

async function matrix(cache?: string): Promise<BenchmarkSeries[]> {
  const source = "glm52-matrix";
  const pin = publishedReports[source];
  const text = await readPublishedText(pin, source + ".json", cache);
  const report = JSON.parse(text);
  check(
    report.model === "GLM-5.2-W8A8" &&
      report.hardware.A3_cards === 8 &&
      report.release.asset_digest === "sha256:" + pin.attachment.sha256 &&
      report.matrix.measured_runs_count === 12 &&
      report.formal_status_note === "NOT_YET_FORMALLY_ACCEPTED",
    "GLM-5.2 候选标签",
  );
  const files = await archive(
    pin.attachment,
    "glm52-matrix.tar.gz",
    53550,
    /^fullmatrix-evidence\/cell-(?:1|4|16|64)K\/(?:profile-snapshot\.json|run[234]\.(?:json|command\.txt))$/,
    28,
    cache,
  );
  const pid = await checkPilot(cache);
  const status = await readPublishedText(profileEvidence.acceptance, "glm52-acceptance.md", cache);
  check(
    status.includes("FORMAL_CANDIDATE_ACCEPTANCE_PASS") && status.includes("sha256:" + pin.attachment.sha256),
    "候选配置的后续验收",
  );

  const lines = text.split("\n");
  return [1, 4, 16, 64].map((k) => {
    const key = k + "K";
    const cell = report.cells[key];
    const input = 1024 * k,
      output = 1024;
    const path = "fullmatrix-evidence/cell-" + key + "/";
    const read = (file: string) => JSON.parse(files.get(path + file)!);
    const cfg = read("profile-snapshot.json");
    for (const [field, v] of Object.entries(report.frozen_profile))
      check(cfg[field] === v, "部署快照 " + key + " " + field);
    check(
      cell.input_len === input &&
        cell.output_len === output &&
        cfg.pid === pid &&
        cfg.reuse_decision === "YES" &&
        cfg.async_scheduling === true &&
        cfg.mtp === "OFF" &&
        cfg.expert_parallel &&
        !cfg.prefix_cache &&
        cfg.tensor_parallel_size === 8 &&
        cfg.data_parallel_size === 2,
      "GLM-5.2 形状",
    );
    return {
      id: "glm52-matrix-" + k + "k",
      source,
      platform: "A3",
      model: "GLM-5.2",
      engine: "vllm-ascend",
      quant: "W8A8",
      core: "0.24.0",
      variant: "TP8 DP2 · " + key + " 输入",
      cardBasis: "reported",
      cards: 8,
      deployment: { mixed: { ranks: 16, tp: 8, dp: 2, ep: 16, pp: 1, draft: 0 } },
      launch: {
        maxSeqs: cfg.max_num_seqs,
        maxTokens: cfg.max_num_batched_tokens,
        maxLength: cfg.max_model_len,
        graph: cfg.cudagraph_mode,
        utilization: cfg.gpu_memory_utilization,
      },
      input,
      inputKind: "fixed",
      output,
      window: "full",
      prefix: "disabled",
      statistic: "mean",
      notes:
        "固定 64 并发，每档预热一次，保留原始第 2–4 轮。逐轮核对命令、部署快照与压测 JSON。仅统计输出 token。9 月 8 日补充文件已验收该候选配置，限相同软硬件与参数。",
      points: [2, 3, 4].map((repeat) => {
        const run = "run" + repeat;
        const raw = read(run + ".json"),
          args: string[] = read(run + ".command.txt");
        const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
        const requests = 256,
          concurrency = 64;
        check(
          arg("--random-range-ratio") === "0" &&
            arg("--dataset-name") === "random" &&
            args.includes("--ignore-eos") &&
            arg("--request-rate") === "inf" &&
            arg("--random-input-len") === String(input) &&
            arg("--random-output-len") === String(output) &&
            arg("--num-prompts") === String(requests) &&
            arg("--max-concurrency") === String(concurrency),
          "启动参数 " + path + run,
        );
        check(
          raw.num_prompts === requests &&
            raw.completed === requests &&
            raw.failed === 0 &&
            raw.request_rate === "inf" &&
            raw.max_concurrency === concurrency &&
            raw.total_input_tokens === requests * input &&
            raw.total_output_tokens === requests * output &&
            Math.abs(raw.total_output_tokens / raw.duration - raw.output_throughput) < 1e-8,
          "请求对账 " + path + run,
        );
        const summary = cell.runs[run];
        for (const [k, v] of [
          ["mean_ttft_ms", raw.mean_ttft_ms],
          ["mean_tpot_ms", raw.mean_tpot_ms],
          ["p99_ttft_ms", raw.p99_ttft_ms],
          ["p99_tpot_ms", raw.p99_tpot_ms],
          ["output_token_throughput", raw.output_throughput],
          ["total_token_throughput", raw.total_token_throughput],
        ] as const) {
          check(Math.abs(summary[k] - v) <= 0.0050001, "原始与摘要不符 " + key + " " + run + " " + k);
        }
        const begin = lines.findIndex((l) => l.trim() === '"' + key + '": {');
        const line = lines.findIndex((l, i) => i > begin && l.trim() === '"' + run + '": {') + 1;
        check(
          begin >= 0 &&
            line > begin &&
            summary.successful_requests === requests &&
            summary.failed_requests === 0,
          "缺少压测表行",
        );
        return {
          concurrency,
          requests,
          line,
          repeat,
          durationSeconds: raw.duration,
          ttftMs: raw.mean_ttft_ms,
          tpotMs: raw.mean_tpot_ms,
          medianItlMs: raw.median_itl_ms,
          outputTps: raw.output_throughput,
          p50: { ttftMs: raw.median_ttft_ms, tpotMs: raw.median_tpot_ms },
          p99: { ttftMs: raw.p99_ttft_ms, tpotMs: raw.p99_tpot_ms },
        };
      }),
    };
  });
}

// The upstream exports have one line per record. Validate the entire row,
// including doubled quotes in structured warning and profiler fields.
function measurements(csv: string, expected: number) {
  const lines = csv.trimEnd().split("\n");
  const parse = (line: string) => {
    const fields = [...("," + line).matchAll(/,("(?:[^"]|"")*"|[^",]*)(?=,|$)/g)];
    check(fields.reduce((n, m) => n + m[0].length, 0) === line.length + 1, "CSV 单元格");
    return fields.map(([, v]) => v!.replace(/^"|"$/g, "").replaceAll('""', '"'));
  };
  const keys = parse(lines.shift()!);
  check(new Set(keys).size === keys.length && keys.every(Boolean) && lines.length === expected, "列名或行数");
  return lines.map((l, i) => {
    const cells = parse(l);
    check(cells.length === keys.length, "CSV 列数 L" + (i + 2));
    const row = Object.fromEntries(keys.map((k, j) => [k, cells[j]!]));
    const value = (k: string) => {
      check(row[k]?.trim() && Number.isFinite(Number(row[k])), "CSV 数值 L" + (i + 2) + " " + k);
      return Number(row[k]);
    };
    return { row, value, line: i + 2 };
  });
}

export function sparkSeries(md: string, csv: string): BenchmarkSeries[] {
  const source = "dspark-a3";
  const revision = "c09d3e20b9c45c80b34ae3781440d90904a44023";
  const core = "ced6857afa0ea7b2e3f0846a62e1394e90f15607";
  for (const word of [
    revision,
    core,
    "Qwen/Qwen3-4B",
    "--random-input-len 512 --random-output-len 128",
    "--ignore-eos",
    "--no-enable-prefix-caching",
    "--enforce-eager",
    "--no-async-scheduling",
    "--request-rate inf",
    "24 条固定",
  ])
    check(md.includes(word), "Qwen3-4B 实验条件 " + word);
  const csvRows = measurements(csv, 16);
  const result: BenchmarkSeries[] = [];
  for (const draft of [0, 7]) {
    const mode = draft ? "dspark" : "baseline";
    const sessions = draft ? [2, 3] : [1, 4];
    const points = [1, 4, 8, 16].flatMap((concurrency, index) => {
      const pair = sessions.map((session) => {
        const m = csvRows.filter(
          (r) =>
            r.row.mode === mode && r.value("concurrency") === concurrency && r.value("session") === session,
        );
        check(m.length === 1, "DSpark 会话或并发不完整");
        const { value: v, line } = m[0]!;
        return {
          concurrency,
          requests: 24,
          line,
          repeat: session,
          ttftMs: v("p95_ttft_ms"),
          tpotMs: v("mean_tpot_ms"),
          outputTps: v("output_tokens_per_s"),
          ...(draft ? { acceptedLength: v("acceptance_length") } : {}),
        };
      });
      const summary = md
        .split("\n")
        [8 + index]!.match(/[\d.]+/g)!
        .map(Number);
      const k = draft ? 1 : 0;
      for (const [field, col] of [
        ["outputTps", 1 + k],
        ["tpotMs", 4 + k],
        ["ttftMs", 6 + k],
      ] as const) {
        const center = (pair[0]![field] + pair[1]![field]) / 2;
        check(Math.abs(center - summary[col]!) <= 0.010001, "DSpark 中位数 " + mode + " C" + concurrency);
      }
      return pair;
    });
    result.push({
      id: "qwen3-4b-" + mode,
      source,
      platform: "A3",
      engine: "vllm-ascend",
      model: "Qwen3-4B",
      revision,
      core,
      quant: "BF16",
      variant: draft ? "DSpark block7 · 0.30.0" : "普通解码 · 0.30.0",
      deployment: { mixed: { ranks: 1, tp: 1, dp: 1, pp: 1, draft } },
      launch: { maxLength: 2048, maxTokens: 4096, maxSeqs: 16, utilization: 0.8, graph: "NONE" },
      cards: 1,
      cardBasis: "contiguous",
      input: 512,
      output: 128,
      inputKind: "fixed",
      statistic: "p95/mean",
      window: "full",
      prefix: "disabled",
      points,
      notes:
        "HiDevLab 单逻辑设备，占用一张物理卡。关闭异步调度，eager。记录按独立启动顺序编号，1/2 正向扫描、种子 42，3/4 反向、种子 43。TTFT 为每轮 P95，TPOT 为均值。" +
        (draft ? "接受长度含目标模型的一个 token。" : ""),
    });
  }
  return result;
}

export function servingSeries(md: string, csv: string): BenchmarkSeries[] {
  const source = "qwen36-serving";
  for (const word of [
    "910B4-1",
    "Tensor Parallel = 4",
    "0.21.0rc1",
    "Qwen3.6-27B",
    "固定长度",
    "ignore-eos",
    "request-rate=inf",
    "270 条 canonical",
  ])
    check(md.includes(word), "910B4-1 环境 " + word);
  const grid = new Map<string, BenchmarkSeries>();
  const rows = measurements(csv, 270);
  const hashes = new Set(rows.map((r) => r.row.experiment_config_sha256));
  check(hashes.size === 1 && /^[0-9a-f]{64}$/.test([...hashes][0]!), "调度实验配置摘要");
  for (const { row, value: v, line } of rows) {
    const maxSeqs = v("max_num_seqs"),
      maxTokens = v("max_num_batched_tokens"),
      input = v("input_len"),
      output = v("output_len"),
      concurrency = v("concurrency"),
      repeat = v("repeat_id"),
      requests = v("num_prompts");
    check(
      [16, 24, 32].includes(maxSeqs) &&
        [8192, 12288, 16384].includes(maxTokens) &&
        [1024, 4096].includes(input) &&
        output === 1024 &&
        [1, 5, 10, 16, 32].includes(concurrency) &&
        [1, 2, 3].includes(repeat) &&
        requests === 5 * concurrency,
      "910B4-1 矩阵 L" + line,
    );
    const id = "qwen36-serving-" + maxSeqs + "-" + maxTokens + "-" + input;
    check(
      row.attempt_status === "valid" &&
        v("failed_requests") === 0 &&
        v("error_count") === 0 &&
        v("preemptions") === 0,
      "含无效压测 L" + line,
    );
    if (!grid.has(id))
      grid.set(id, {
        id,
        source,
        model: "Qwen3.6-27B",
        quant: "unreported",
        engine: "vllm-ascend",
        core: "0.21.0",
        platform: "910B4-1",
        deployment: { mixed: { ranks: 4, tp: 4, dp: 1, pp: 1 } },
        variant: "序列上限 " + maxSeqs + " · 预算 " + maxTokens,
        launch: { maxSeqs, maxTokens, cann: "9.0.0" },
        cards: 4,
        cardBasis: "contiguous",
        input,
        output,
        inputKind: "fixed",
        window: "full",
        prefix: "unspecified",
        statistic: "mean",
        points: [],
        notes:
          "910B4-1，单卡 64 GiB，TP4，vLLM-Ascend 0.21.0rc1。阶段一固定种子、无限速闭环。每档三轮，CSV 来自作者筛选后的 270 条有效结果。阶段二的权重与投机参数不回填到本表。",
      });
    check(
      ["[]", '["tail_latency_warning"]'].includes(row.warning_reasons!) && row.anomaly_reasons === "[]",
      "测试状态 L" + line,
    );
    const s = grid.get(id)!;
    const outputTps = v("output_throughput_tok_s");
    check(
      Math.abs(outputTps - v("request_throughput_req_s") * output) < 1e-7 &&
        !s.points.some((p) => p.concurrency === concurrency && p.repeat === repeat),
      "吞吐或重复编号 L" + line,
    );
    s.points.push({
      concurrency,
      line,
      repeat,
      requests,
      outputTps,
      ttftMs: v("mean_ttft_ms"),
      tpotMs: v("mean_tpot_ms"),
      attempt: v("attempt_number"),
      ...(row.warning_reasons === "[]" ? {} : { tailWarning: true }),
      queueMeanMs: v("queue_mean_ms"),
      ttftP95Ms: v("p95_ttft_ms"),
      p99: { ttftMs: v("p99_ttft_ms"), tpotMs: v("p99_tpot_ms") },
    });
  }
  check(grid.size === 18, "调度实验不完整");
  return [...grid.values()];
}

export async function extractLabReport(id: string, cache?: string) {
  if (id === "qwen35-paper" || id === "qwen35-sglang") {
    const pin = publishedReports[id];
    const md = await readPublishedText(pin, id + ".md", cache);
    const paper = id === "qwen35-paper";
    const pick = paper
      ? /^export\/(launch_vllm\.sh|results\/(?:vllm|xllm)[^/]+\/(?:summary\.json|details\.jsonl))$/
      : /^results\/sglang-bf16-[^/]+\/(?:summary\.json|details\.jsonl)$/;
    const entries = await archive(
      pin.attachment,
      id + ".tar.gz",
      paper ? 170646 : 173887,
      pick,
      paper ? 25 : 12,
      cache,
      paper ? 1792512 : 1157120,
    );
    return decodeSeries(id, md, entries);
  }
  if (id === "glm52-baseline") {
    const pin = publishedReports[id];
    const text = await readPublishedText(pin, id + ".md", cache);
    const recipe = await readPublishedText(profileEvidence.baseline, "glm52-launch.md", cache);
    const files = await archive(
      pin.attachment,
      id + ".tar.gz",
      50319,
      /^run-20260902-140958\/(?:(?:1|4|16|64)K\/run[234]\.log|SHA256SUMS\.txt|runtime-identity\.txt|EVIDENCE-GATE-STATUS\.txt)$/,
      15,
      cache,
    );
    return baselineSeries(text, recipe, files);
  }
  if (id === "glm52-matrix") return matrix(cache);
  check(id === "dspark-a3" || id === "qwen36-serving", "未知来源 " + id);
  const pin = publishedReports[id];
  const md = await readPublishedText(pin, id + ".md", cache);
  const csv = await readPublishedText(pin.attachment, id + ".csv", cache);
  if (id === "dspark-a3") {
    const profile = profileEvidence.eager;
    verifyEagerProfile(await readPublishedText(profile, "dspark-profile.csv", cache));
  }
  return id === "dspark-a3" ? sparkSeries(md, csv) : servingSeries(md, csv);
}
