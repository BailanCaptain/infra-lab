import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type BenchmarkPoint,
  type BenchmarkSeries,
  type BenchmarkSource,
  type Role,
  validateBenchmarks,
} from "../../src/sim/pareto/a3/benchmarks";
import { publishedReports } from "../../src/sim/pareto/a3/publishedReports";
import { boundedJson } from "../models/hub";
import { articles, gpuStackA2, gpuStackA3, issues, readWindows } from "./benchmarkArticles";
import { combined, common, either, metric, ms, pair, point, row, span, split } from "./benchmarkRows";
import { extractLabReport, readPublishedText } from "./labReports";
import {
  expertPooling,
  r91Speculation,
  sparseMtp,
  sparseMtpResolver,
  speculationSources,
} from "./speculativeReports";

// A PR description can change independently of Git commits. Only read the
// public Markdown. Refuse a changed digest before interpreting a single cell.
// Row references below are zero-based, output line numbers are one-based.
export const sources: Record<string, BenchmarkSource> = {
  ...speculationSources,
  ...articles,
  ...issues,
  59: {
    url: "https://github.com/EeroEternal/evolith/issues/59",
    sha256: "6665a417f40f7dd3b76d00303aa782bcf22e226324dc4d060ec7dc2f3e2d1873",
  },
  143: {
    url: "https://github.com/EeroEternal/zstep/pull/143",
    sha256: "d1cc82659dbd844ac0c39b3962436151be9bb01eb021c6ef46d90eb60c3e7adb",
  },
  145: {
    url: "https://github.com/EeroEternal/zstep/pull/145",
    sha256: "0f81c4b57987fc325c30a25172d2eb53707773b6d8865e175f0108f29876067a",
  },
  2362: {
    url: "https://github.com/xLLM-AI/xllm/pull/2362",
    sha256: "dcaffb030dd25d49ad441119b243ce860c048d489bcce5fa65f54114da157ef9",
  },
  ...publishedReports,
  "22728": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/22728",
    sha256: "4cb657b95b06ffd1ec4beb18cc132f6dfc71768f3630906053baf5d0a5c31c3b",
  },
  "23861": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/23861",
    sha256: "41447ee0ea480d0789839e5c38260b63e72a42c09fc8030d728aeb9dbd64e549",
  },
  "24228": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/24228",
    sha256: "af55328885f974f8b52ed3646a38f75e4ee59351beb878a63d40c00fdd0e76a3",
  },
  "22489": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/22489",
    sha256: "233121b7bd82a084d626a879b03a088e20920467c4f6f16495587b33a4d094f0",
  },
  "23451": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/23451",
    sha256: "f60779d3a77125b7b0078a66d0ae72eed82a5c8051abc6139602a20a2c4de032",
  },
  "24600": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/24600",
    sha256: "1f0eea11fc3110f59e40dbc760a784a1fede9a2be99ae3094e0dda60ec05831a",
  },
  "193": {
    url: "https://github.com/EeroEternal/zstep/pull/193",
    sha256: "bc5dbb1319b824afc0cfe565579be197ad2ff282561f0895b4063622b213aadb",
  },
  "205": {
    url: "https://github.com/EeroEternal/zstep/pull/205",
    sha256: "ef660744442d57f5a3c50fd76156667d9c3cf449777ef90120a051e242ea0a92",
  },
  "2172": {
    url: "https://github.com/xLLM-AI/xllm/pull/2172",
    sha256: "0305443ce5c302f36cf82b698e1a38837dbe76b661413438b03391ca370d86da",
  },
  "16625": {
    url: "https://github.com/vllm-project/vllm-ascend/issues/16625",
    sha256: "736be556c0d15bbf1752c58b01bb0eb1ffc5a9a1624e92795111fad15db22a90",
  },
  "19486": {
    url: "https://github.com/vllm-project/vllm-ascend/issues/19486",
    sha256: "8a4b4bbcc58298c29ccd3829d989e4ee5ae4bb0a32f6b1bd30fd078e6a4467b7",
  },
  "19701": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/19701",
    sha256: "e4fde0c86b879ff154e7593783db44a8522d72265653f1570ea8f2b86e5ee7a7",
  },
  "21991": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/21991",
    sha256: "e43918c432a71ea02ec6315d861e267ee753f6295754e79850851a41542e4ea8",
  },
  "22165": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/22165",
    sha256: "7b70ebcb2c5523555e3177597320bee5367674718b3785bb07416b5460a5bb9c",
  },
  "22359": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/22359",
    sha256: "13114e210ca19d0fbf5dbbd07cdf2802719ee31560d97d7dc6884eb449b712fe",
  },
  "22911": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/22911",
    sha256: "341a36f084215d28de21ec3016745f8e4b3c12b5045df1a342d82995d519065c",
  },
  "23445": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/23445",
    sha256: "e012001aba4a99437c0d99cee83504e45f0acadc8bd46181942fe8de7b1bc9e5",
  },
  "25205": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/25205",
    sha256: "b2a5094d3cdd7320561e74fcc310933e31b93f38fbd514c4cd3e720ba9ccf413",
  },
  "25271": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/25271",
    sha256: "8abd7db60a6ef44a195176e777ae827796b8318d938acda0c414f246c8593836",
  },
  "25441": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/25441",
    sha256: "48fd5f081ef08a232a31724b388cd969b304dd40e045e488522862a6b14559ac",
  },
  "40677": {
    url: "https://github.com/sgl-project/sglang/pull/40677",
    sha256: "a99b40d53f73f0673a7b8d05e74c1f250eddd10468a2349c72643da995f841d7",
  },
  "47383": {
    url: "https://github.com/sgl-project/sglang/pull/47383",
    sha256: "f9fd64ad53ce03b7c3a2412cb264c48de4843d217db0f9338abde45d320c2e24",
  },
  "49424": {
    url: "https://github.com/sgl-project/sglang/pull/49424",
    sha256: "45296ab941c78bc0dc153f9acfbcb17b411fea2c58b5b715ab5a2446acafb506",
  },
  "49701": {
    url: "https://github.com/sgl-project/sglang/pull/49701",
    sha256: "6f9f794dae7c625cedf49ba7e6fdefb9704da4a4fcdab087a21db5847cbbcd5d",
  },
  "50672": {
    url: "https://github.com/sgl-project/sglang/issues/50672",
    sha256: "80ed9585baf5428d507a7dd603b8a79fd37ff38d2186f3fe9178369c05a31d05",
  },
  "52107": {
    url: "https://github.com/sgl-project/sglang/pull/52107",
    sha256: "119a062a2f2f694c39d8758d89680cfaddd420ceefc0b48a4c68a26f42f28849",
  },
};

/** SGLang's CI bot rewrites three single-line status slots in the PR.
 * Keep the labels, slot ids and every newline. Tables, comments outside
 * the slots, recipe text, and multi-line changes must invalidate the pin. */
export function sourceBody(url: string, raw: string) {
  const body = raw.replaceAll("\r", "");
  if (!url.startsWith("https://github.com/sgl-project/sglang/pull/")) return body;
  return body.replace(
    /^(Latest PR Test \((?:Base|Extra|AMD ROCm 10)\): <!-- slot:(pr-test(?:-extra|-amd)?):start -->)(?:(?!<!--)[^\n])*(<!-- slot:\2:end -->)$/gm,
    "$1$3",
  );
}
export function sourceDigest(body: string) {
  return createHash("sha256").update(body).digest("hex");
}

export async function readBody(id: string, cache?: string, pin?: { sha256: string; url: string }) {
  const { sha256, url } = pin ?? sources[id]!;
  let raw: string;
  if (cache) raw = readFileSync(join(cache, id + ".md"), "utf8");
  else {
    const api = url.replace("github.com/", "api.github.com/repos/").replace("/pull/", "/issues/");
    const response = await fetch(api, {
      headers: { "User-Agent": "infra-lab-benchmark-audit" },
      credentials: "omit",
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) {
      const reset = Number(response.headers.get("x-ratelimit-reset"));
      const limited = response.headers.get("x-ratelimit-remaining") === "0" && reset > 0 && reset < 1e11;
      throw Error(
        `公开报告 ${url} 返回 HTTP ${response.status}` +
          (limited
            ? `，GitHub 配额将在 ${new Date(reset * 1000).toISOString()} 恢复。可用 --cache 复查已有原文。`
            : ""),
      );
    }
    const result = (await boundedJson(response)) as { body: string; html_url: string };
    if (result.html_url !== url || typeof result.body !== "string") throw Error("来源不匹配 " + url);
    raw = result.body;
  }
  const body = sourceBody(url, raw);
  const actual = sourceDigest(body);
  if (actual !== sha256) throw Error("实测原文已变化，需要重新核对表格和实验条件 " + url + " · " + actual);
  return body.split("\n");
}

function router(lines: string[], series: BenchmarkSeries[]) {
  const cases = [
    {
      start: 55,
      model: "GLM-5.3-Flash",
      quant: "W8A8",
      id: "glm",
      notes: "A3，INT8 KV，EPLB，FULL_DECODE_ONLY。每档取首次完成的测试。",
    },
    {
      start: 88,
      model: "Qwen3.5-397B-A17B",
      quant: "W4A8",
      id: "qwen",
      notes: "A3，单轮，逻辑设备 0–7。EPLB 冗余专家 16，分块预填充预算 8192，关闭 MTP 和前缀缓存。",
    },
    { start: 147, model: "GLM-5.3-Flash", quant: "W8A8 MXFP8", id: "950-glm", notes: "FP8 KV 与索引缓存。" },
    { start: 165, model: "Qwen3.5-397B-A17B", quant: "W8A8 MXFP8", id: "950-qwen", notes: "默认 KV 类型。" },
    {
      start: 183,
      model: "Step-3.7-Flash",
      quant: "W8A8 MXFP8",
      id: "950-step",
      notes: "共享专家 DP 和计算重叠，FlashComm1，分块预算 16328。",
    },
    { start: 201, model: "MiniMax-M3", quant: "MXFP8", id: "950-m3", notes: "除前三层外使用 FP8 KV。" },
    { start: 219, model: "GLM-5.3", quant: "W4A4C8 MXFP4", id: "950-glm53", notes: "FP8 KV 与索引缓存。" },
  ];
  for (const { start, model, quant, id, notes } of cases) {
    const a5 = id.startsWith("950-"),
      qwen = id === "qwen";
    const ranks = a5 || qwen ? 8 : 16;
    for (const input of [8192, 131072])
      for (const arm of [0, 1]) {
        const variant = arm ? "fused" : "base";
        const revision = qwen
          ? arm
            ? "b384484bcb9b2e007aa2343d31f16871574e5f50"
            : "8120485ea5db8a7ef3ba3f0387c84e011133f5a5"
          : arm
            ? a5
              ? "69c1fb780"
              : "47572362f"
            : "0919d5906";
        const points = span(start + (input === 8192 ? 0 : 7), input === 8192 ? 7 : 3).map((i) => {
          const c = row(lines, i, 7);
          const key = /^(8|128)K C(\d+)$/.exec(c[0]!);
          if (!key || Number(key[1]) * 1024 !== input) throw Error("场景不一致 L" + (i + 1));
          // A3 lists successful requests across the two arms of one
          // round. 950DT can also aggregate repeats. Preserve only A3
          // totals, explicitly separate from a single arm's requests.
          const repeat =
            id === "glm" && input === 8192 && arm === 0 && key[2] === "32"
              ? lines[66]
                  ?.match(/8K C32, baseline throughput was ([\d.]+), ([\d.]+), and ([\d.]+) tok\/s/)
                  ?.slice(1)
                  .map(metric)
              : undefined;
          return point(i, metric(key[2]), either(c[2]!, arm), either(c[4]!, arm), either(c[6]!, arm), {
            ...(!a5 ? { pairedRequests: metric(c[1]) } : {}),
            ...(repeat
              ? { outputReplicates: repeat, replicateLine: 67, outputSelection: "first" as const }
              : {}),
            p95: { ttftMs: either(c[3]!, arm), tpotMs: either(c[5]!, arm) },
          });
        });
        series.push({
          ...common,
          id: id + "-" + variant + "-" + input / 1024 + "k",
          source: "22911",
          platform: a5 ? "950DT" : "A3",
          ...(!a5
            ? {
                launch: {
                  maxTokens: 8192,
                  maxSeqs: 64,
                  graph: "FULL_DECODE_ONLY",
                  eplb: true,
                  ...(qwen
                    ? {
                        maxLength: 262144,
                        redundant: 16,
                        utilization: 0.9,
                        cann: "9.3",
                        flashComm1: true,
                        fusedMc2: true,
                      }
                    : { kv: "int8" }),
                },
              }
            : {}),
          model,
          quant,
          variant,
          revision,
          ...(qwen ? { core: "c410543d9ffff03f5f6c4a8c0ae1d3ad082c4a15" } : {}),
          deployment: combined({
            ranks,
            tp: qwen ? 4 : ranks,
            dp: qwen ? 2 : 1,
            ...(qwen ? { pp: 1, ep: 8, draft: 0 } : a5 ? { ep: 8 } : {}),
          }),
          cards: qwen ? 4 : 8,
          cardBasis: qwen ? "contiguous" : "full-node",
          input,
          output: 256,
          statistic: "p50",
          prefix: qwen ? "disabled" : "unspecified",
          notes: notes + (a5 ? " 950DT，重复测试点取中位数，单独验收。" : ""),
          points,
        });
      }
  }
}

function glm53(lines: string[], series: BenchmarkSeries[]) {
  const points = span(28, 5).map((i) => {
    const c = row(lines, i, 7);
    return point(i, metric(c[0]!.slice(1)), ms(pair(c[2]!, 0)), metric(c[3]), metric(c[5]), {
      requests: pair(c[1]!, 0),
    });
  });
  series.push({
    ...common,
    id: "glm53-hisparse",
    source: "23445",
    model: "GLM-5.3",
    quant: "W4A8C8",
    revision: "90f2e7b9114a0708b1b5e559a8d10e472aaac88c",
    core: "62d4bc3c7e33b1b6c906e233e6af2d3506c482ca",
    deployment: split(
      { ranks: 16, tp: 1, pp: 4, pcp: 4, dp: 1, draft: 1 },
      { ranks: 16, tp: 1, dp: 16, pp: 1, pcp: 1, draft: 5 },
    ),
    variant: "HiSparse · graph 30",
    cards: 16,
    cardBasis: "full-node",
    input: 32768,
    output: 1024,
    prefix: "primed",
    prefixHit: 0.8945,
    notes:
      "AISBench，前缀预热，P 段 20/20/19/19，D 端 MTP5，HiSparse 12288，图捕获上限 30。记录实际测试提交。",
    points,
  });
}

function glm52(lines: string[], series: BenchmarkSeries[]) {
  for (const start of [53, 57, 61]) {
    const a3 = start === 61,
      n = start === 57 ? 16 : 8;
    const points = span(start, 4).map((i) => {
      const c = row(lines, i, 9);
      return point(i, metric(c[1]), ms(metric(c[3])), pair(c[4]!, 0), pair(c[8]!, 0), {
        requests: pair(c[2]!, 0),
      });
    });
    series.push({
      ...common,
      id: "glm52-acs-" + (a3 ? "a3" : "a2") + "-" + n,
      source: "25271",
      model: "GLM-5.2",
      quant: "W4A8C8",
      platform: a3 ? "A3" : "A2",
      revision: "248245c",
      deployment: split(
        { ranks: n, tp: n },
        { ranks: n, tp: n === 16 ? 1 : n, dp: n === 16 ? 16 : 1, draft: 3 },
      ),
      cards: a3 ? null : n * 2,
      cardBasis: a3 ? "unknown" : "full-node",
      variant: "ACS · AVSG",
      input: 27471,
      inputKind: "mean",
      output: 2000,
      statistic: "acs-first",
      notes:
        "同一批 64 条小艺请求。TTFT 均值，TPOT 使用原表第一列，不等同于标准请求均值。逻辑 Hot 槽位 8192。" +
        (a3 ? "SDMA，未披露实际用卡映射。" : ""),
      points,
    });
  }
}
function qwen38(lines: string[], series: BenchmarkSeries[]) {
  for (const a of [0, 1]) {
    const variant = a ? "QMM" : "GMM";
    const points = span(35, 4).map((i) => {
      const c = row(lines, i, 7);
      return point(i, metric(c[0]), ms(metric(c[1 + a])), metric(c[3 + a]), metric(c[5 + a]));
    });
    series.push({
      ...common,
      id: "qwen38-" + variant.toLowerCase(),
      source: "21991",
      model: "Qwen3.8-27B",
      quant: "W4A8",
      variant,
      cards: null,
      cardBasis: "unknown",
      deployment: combined({ ranks: 4, tp: 4, draft: 0 }),
      input: 16384,
      output: 1024,
      prefix: "disabled",
      notes: "早期对照实验，图模式，未公布逻辑设备到物理卡的映射和完整框架版本。",
      points,
    });
  }
}
function xllm(lines: string[], series: BenchmarkSeries[]) {
  for (const [a, variant] of ["Baseline", "MTP", "DSpark"].entries()) {
    const points = [41, 35, 29, 23].map((j) => {
      const i = j + a,
        c = row(lines, i, 6);
      if (!c[2]!.startsWith(variant)) throw Error("xLLM 对照组不匹配");
      return point(
        i,
        metric(c[0]),
        metric(c[3]!.split(" ")[0]),
        metric(c[4]!.split(" ")[0]),
        metric(c[5]!.split(" ")[0]),
        { requests: metric(c[1]) },
      );
    });
    series.push({
      ...common,
      id: "ds4-xllm-" + variant.toLowerCase(),
      source: "2172",
      model: "DeepSeek-V4-Flash-0731",
      engine: "xllm",
      quant: "W8A8",
      variant,
      cards: 8,
      cardBasis: "full-node",
      deployment: combined({ ranks: 16, dp: 4, draft: [0, 1, 5][a]! }),
      input: 8192,
      inputKind: "mean",
      output: 1024,
      notes: "单台 Atlas A3，Torch NPU 后端，输入是均值，未给出 TP 值。",
      points,
    });
  }
}
function lite(lines: string[], series: BenchmarkSeries[]) {
  for (const a of [0, 1])
    for (const [j, label] of ["tp1", "tp2", "tp2-ep"].entries()) {
      const tp = j === 0 ? 1 : 2;
      for (const [n, input] of [16384, 65536].entries()) {
        const i = 73 + 2 * j + n,
          c = row(lines, i, 7);
        const variant = "MRV" + (a + 1);
        series.push({
          ...common,
          id: "ds2-" + label + "-" + input + "-" + variant.toLowerCase(),
          source: "19701",
          model: "DeepSeek-V2-Lite",
          quant: "W8A8",
          variant,
          core: "ced6857afa0ea7b2e3f0846a62e1394e90f15607",
          revision: "c09d3e20b9c45c80b34ae3781440d90904a44023",
          cards: tp === 1 ? 1 : null,
          cardBasis: tp === 1 ? "reported" : "unknown",
          deployment: combined({ ranks: tp, tp, dp: 1, ep: j === 2 ? 2 : 1 }),
          input,
          output: 64,
          notes: "CANN 9.2.1，16 请求预热后统计第二遍。TP2 的两个逻辑设备未注明是否同卡。",
          points: [point(i, 8, pair(c[2]!, a), pair(c[3]!, a), pair(c[5]!, a), { requests: 16 })],
        });
      }
    }
}

function glm53Xllm(lines: string[], series: BenchmarkSeries[]) {
  for (const arm of ["Baseline", "Candidate"]) {
    const points = span(47, 6).flatMap((i) => {
      const c = row(lines, i, 9);
      if (c[2] !== arm) return [];
      const n = metric(c[8]!.split("/")[0]);
      if (c[8] !== n + "/" + n || Math.abs(metric(c[5]) * 1000 - metric(c[3]) - 499 * metric(c[4])) > 3)
        throw Error("xLLM 请求时延核对失败");
      return [
        point(i, 1, metric(c[3]), metric(c[4]), metric(c[6]), {
          durationSeconds: metric(c[7]),
          repeat: metric(c[1]),
          requests: n,
        }),
      ];
    });
    series.push({
      ...common,
      engine: "xllm",
      id: "glm53-xllm-" + arm.toLowerCase(),
      model: "GLM-5.3",
      quant: "W8A8",
      source: "2362",
      deployment: combined({ ranks: 16, tp: 16, dp: 1, ep: 1, draft: 3 }),
      cards: null,
      cardBasis: "unknown",
      variant: arm,
      ...(arm === "Baseline" ? { revision: "a48d4350881aff07f78f0c0c283c88b1ee7f35ad" } : {}),
      launch: { maxTokens: 4096, maxSeqs: 16, graph: "ACLGraph · 解码上限 2", utilization: 0.9 },
      prefix: "disabled",
      input: 32768,
      output: 500,
      points,
      notes:
        "EvalScope 1.11.1，ShareGPT 定长，交替顺序三对独立重启。每轮预热 1 条后测 5 条。只披露 16 个逻辑设备。",
    });
  }
}

/** The Markdown table has the launch details. The companion JSON specifies
 * the latency statistics. Both are tied to one commit and must agree. */
async function zstep38(series: BenchmarkSeries[], cache?: string) {
  const source = "zstep-207";
  const report = sources[source]!;
  const lines = (await readPublishedText(report, source + ".md", cache)).split("\n");
  const data = JSON.parse(await readPublishedText(report.attachment!, source + ".json", cache));
  const base = {
    ...common,
    source,
    model: "Qwen3.8-Flash-Next",
    input: null,
    inputKind: "unreported",
    output: null,
    statistic: "p50/mean",
    window: "steady",
  } as const;
  const val = (s: string) => metric(s.match(/^[0-9.]+/)?.[0]);
  const verify = (p: BenchmarkPoint, d: Record<string, number>) => {
    if (
      p.ttftMs !== d.med_ttft_ms ||
      p.tpotMs !== d.mean_tpot_ms ||
      p.outputTps !== (d.out_tps ?? d.agg_out_tps)
    )
      throw Error("Qwen3.8 表格与 JSON 不符 L" + p.line);
    return p;
  };
  for (const [j, key] of [
    "vllm_ascend_0_34_0",
    "zstep_baseline0_w8a8_gmm",
    "zstep_mix_w8a8_p2p_1024",
  ].entries()) {
    const points = [22, 24, 26, 28].map((i) => {
      const c = row(lines, i, 5),
        l = row(lines, i + 1, 5);
      const n = metric(c[0]?.match(/^c=(\d+) /)?.[1]);
      if (!l[0]?.startsWith("c=" + n + " ")) throw Error("并发条件不一致");
      const [ttft, tpot] = l[j + 1]!.split(" / ");
      return verify(point(i, n, val(ttft!), val(tpot!), val(c[j + 1]!)), data.tp8_head_to_head[key]["c" + n]);
    });
    series.push({
      ...base,
      id: "qwen38-207-" + j,
      variant: ["vLLM-Ascend 0.34.0rc1", "W8A8 GMM", "融合 MoE + P2P"][j]!,
      engine: j ? "zstep" : "vllm-ascend",
      quant: j ? "W8A8" : "BF16",
      outputCap: 128,
      points,
      deployment: combined({ ranks: 8, tp: 8, ep: 8, draft: 3 }),
      launch: { maxLength: 16384, maxTokens: 4096, maxSeqs: 128, cann: "9.3.0-beta.1" },
      prefix: "disabled",
      cards: null,
      cardBasis: "unknown",
      notes:
        "每档首行取服务输出，次行取时延。剔除启动后首请求。仅披露使用 8 个逻辑设备，未给出实际输入输出长度。两引擎的权重精度不同。",
    });
  }
  const points = span(35, 3).map((i) => {
    const c = row(lines, i, 6);
    const n = metric(c[0]?.match(/^c=(\d+) /)?.[1]);
    return verify(point(i, n, val(c[3]!), val(c[4]!), val(c[1]!)), data.full_16die_2xtp8_zstep["c" + n]);
  });
  series.push({
    ...base,
    id: "qwen38-207-node",
    engine: "zstep",
    variant: "整机双实例",
    quant: "W8A8",
    deployment: combined({ ranks: 16, instances: 2, tp: 8 }),
    cards: 8,
    cardBasis: "full-node",
    window: "unreported",
    points,
    notes:
      "单机 16 个逻辑设备分为两个独立 TP8 实例，按整机 8 张物理卡折算。仅比较本表内的全服务并发。未假设沿用单实例的请求长度或统计窗口。",
  });
}

function zstep41(lines: string[], series: BenchmarkSeries[], source: "59" | "143" | "145") {
  const base = source === "59",
    second = source === "145";
  const value = (s: string) => metric(s.match(/^[0-9.]+/)?.[0]);
  const points = span(base ? 26 : second ? 16 : 14, 6).map((i) => {
    const c = row(lines, i, base ? 6 : second ? 8 : 7);
    if (base) return point(i, metric(c[0]), value(c[3]!), value(c[1]!), value(c[5]!));
    const requests = metric(c.at(-1)!.match(/\(\d+\/(\d+)\)/)?.[1]);
    return point(i, metric(c[0]), value(c[3]!), value(c[2]!), value(c[second ? 6 : 5]!), { requests });
  });
  series.push({
    ...common,
    id: "dsv41-zstep-" + source,
    source,
    model: "DeepSeek-V4.1-Flash",
    quant: "unreported",
    engine: "zstep",
    window: "unreported",
    deployment: combined({
      ranks: 16,
      tp: 8,
      dp: 2,
      ep: 16,
      draft: 3,
      ...(second ? { maxTokens: 1024 } : {}),
    }),
    variant: base ? "NPUGraph 4 档" : second ? "异步草稿回收" : "mHC 融合",
    cards: base ? 8 : null,
    cardBasis: base ? "full-node" : "unknown",
    input: null,
    inputKind: "unreported",
    output: null,
    ...(base ? {} : { outputCap: 128 }),
    statistic: base ? "p50" : "p50/unreported",
    points,
    notes: base
      ? "16 个逻辑设备单机，DSpark K=3。未报告输入输出长度、权重量化和测量窗口，仅展示各档观测。"
      : "16 个逻辑设备，DSpark K=3。只取本版本的整服务输出。未披露实际生成长度与 TPOT 统计量，不从每请求速率反算。",
  });
}

function zstep(lines: string[], series: BenchmarkSeries[], newer: boolean) {
  const source = newer ? "205" : "193";
  const groups = newer
    ? ([
        [41, 5, 8, 0, 1],
        [41, 5, 8, 0, 2],
        [55, 4, 8, 3, 1],
        [55, 4, 8, 3, 2],
        [68, 4, 4, 0, 1],
        [68, 2, 4, 3, 4],
      ] as const)
    : ([
        [29, 6, 8, 0, 0],
        [35, 4, 8, 3, 0],
        [39, 4, 4, 0, 0],
        [43, 3, 4, 3, 0],
      ] as const);
  for (const [start, length, tp, draft, col] of groups) {
    const points = span(start, length).map((i) => {
      const c = row(lines, i, newer && tp === 4 ? 5 : 6);
      if (!newer) return point(i, metric(c[1]), metric(c[4]), metric(c[3]), metric(c[2]));
      const numbers = c[col]!.match(/\d+(?:\.\d+)?/g);
      if (numbers?.length !== 3) throw Error("缺少 zstep 延迟 L" + (i + 1));
      return point(
        i,
        metric(/^short c=(\d+)$/.exec(c[0]!)?.[1]),
        metric(numbers[2]),
        metric(numbers[1]),
        metric(numbers[0]),
      );
    });
    const quant = col === 2 ? "BF16" : "mix_w8a8";
    const variant = (newer ? "Wave 7" : "Wave 6") + (draft === 3 ? " MTP3" : "");
    series.push({
      ...common,
      id: "zstep-" + source + "-" + tp + "-" + draft + "-" + col,
      source,
      model: "Qwen4-35B-A3B",
      quant,
      engine: "zstep",
      deployment: combined({ ranks: tp, tp, draft }),
      cards: null,
      cardBasis: "unknown",
      variant,
      input: newer ? null : 223,
      inputKind: newer ? "short" : "approximate",
      output: 128,
      statistic: "unreported",
      prefix: newer ? "disabled" : "unspecified",
      notes:
        "910C 流式请求。TPOT 为均值，原表未说明 TTFT 统计量。未披露物理卡映射。" +
        (newer ? "原表仅标记 short。" : "输入约 223 token。"),
      points,
    });
  }
}

function pd(lines: string[], series: BenchmarkSeries[]) {
  for (const [name, idx] of [
    ["d1", 133],
    ["d2", 173],
    ["full", 213],
  ] as const) {
    const points = [2, 3].map((k) =>
      point(
        idx,
        metric(row(lines, idx - 6, 5)[k]),
        metric(row(lines, idx, 5)[k]),
        metric(row(lines, idx + 2, 5)[k]),
        metric(row(lines, idx + 14, 5)[k]),
        { repeat: k - 1, requests: metric(row(lines, idx - 9, 5)[k]), ...r91Speculation(lines, idx, k) },
      ),
    );
    series.push({
      ...common,
      id: "ds41-r91-" + name,
      source: "22165",
      model: "DeepSeek-V4.1-Flash-1017",
      quant: "W4A8",
      deployment: split({ ranks: 16, tp: 1, dp: 4, pcp: 4 }, { ranks: 16, tp: 1, dp: 16, pcp: 1 }),
      variant: "r91 " + name,
      cards: 16,
      cardBasis: "reported",
      input: 131072,
      output: 1024,
      prefix: "primed",
      window: "steady",
      notes: "AISBench 稳态，两轮重复。D1 与 D2 轮换 32 个预热前缀，完整 PD 共享 118016 个 token。",
      points,
    });
  }
}
function flashNext(lines: string[], series: BenchmarkSeries[]) {
  for (const [name, start] of [
    ["12/12/12/12", 42],
    ["12/13/13/10", 46],
  ] as const) {
    const points = [start, start + 2].map((i, j) => {
      const c = row(lines, i, 11);
      if (c[0] !== name + " / " + (j + 1) || c[1] !== "D") throw Error("P 分区或轮次错误");
      return point(i, 128, metric(c[2]), metric(c[3]), metric(c[7]), { repeat: j + 1, requests: 512 });
    });
    series.push({
      ...common,
      id: "flashnext-" + start,
      source: "25205",
      model: "Qwen3.8-Flash-Next",
      quant: "W4A8",
      deployment: split(
        { ranks: 8, tp: 2, pp: 4, pcp: 1, dp: 1 },
        { ranks: 8, tp: 2, dp: 4, pp: 1, draft: 3 },
      ),
      variant: "Memcache · " + name,
      cards: null,
      cardBasis: "unknown",
      input: 131072,
      output: 1024,
      prefix: "primed",
      window: "unreported",
      notes: "D 工况，模版封装后输入 131124，重复率 100%。外部缓存未重置，两个启动轮次只用于复测波动分析。",
      points,
    });
  }
}
function c8(lines: string[], series: BenchmarkSeries[]) {
  for (const i of [43, 44, 46, 47])
    for (const a of [0, 1]) {
      const c = row(lines, i, 9);
      const steady = i === 43 || i === 46;
      const points = [
        point(i, either(c[1]!, a), ms(either(c[4]!, a)), either(c[5]!, a), either(c[7]!, a), {
          actualConcurrency: either(c[2]!, a),
          ...(!steady ? { requestRate: either(c[3]!, a) } : {}),
        }),
      ];
      series.push({
        ...common,
        id: "flashnext-" + i + "-" + a,
        source: "25441",
        model: "Qwen3.8-Flash-Next",
        quant: a ? "C8 KV" : "W4A8",
        deployment: split({ ranks: 8, tp: 2, pp: 4, dp: 1, ep: 2 }, { ranks: 8, tp: 2, dp: 4, pp: 1, ep: 8 }),
        variant: a ? "C8 · 3 rounds" : "historical",
        cards: 8,
        cardBasis: "reported",
        input: i < 46 ? 131072 : 16384,
        output: 1024,
        prefix: steady ? "unspecified" : i === 44 ? "primed" : "none",
        window: steady ? "steady" : "full",
        notes: steady
          ? "仅 Decode 稳态窗口。两组并发不同，不能归因于量化。"
          : "端到端，限速及并发不同。C8 未注明完整权重精度。",
        points,
      });
    }
}

function coder(lines: string[], series: BenchmarkSeries[]) {
  // d316be4f971d2ccb1ea536d0d70120c983e14bbe/recipes/models/Qwen/Qwen3-Coder-30B-A3B-Instruct.yaml
  for (const [i, label, tp] of [
    [6, "low", 4],
    [7, "single", 1],
    [8, "long", 4],
  ] as const) {
    const result = lines[i]?.match(
      /(\d+)\/(\d+) requests, ([\d.]+) output tok\/s, ([\d.]+) ms mean TTFT, ([\d.]+) ms mean TPOT/,
    );
    if (!result || result[1] !== result[2]) throw Error("Coder 实测行有缺失");
    const long = label === "long";
    series.push({
      ...common,
      id: "coder-" + label,
      model: "Qwen3-Coder-30B-A3B-Instruct",
      quant: "W8A8",
      source: "22359",
      launch: { maxTokens: 16384, graph: "FULL_DECODE_ONLY" },
      deployment: combined({ ranks: tp, tp, ...(tp === 4 ? { ep: 4 } : {}), draft: 0 }),
      variant: "v0.30.0 · " + label,
      cards: tp === 1 ? 1 : null,
      cardBasis: tp === 1 ? "contiguous" : "unknown",
      prefix: "disabled",
      input: long ? 8192 : 2048,
      output: long ? 512 : 2048,
      notes:
        "Atlas 800I A3，异步调度，FULL_DECODE_ONLY，预填充预算 16384，未启用 EAGLE3。" +
        (tp === 4 ? "EP 和 FlashComm1，未公布 4 个逻辑设备的物理排布。" : "单逻辑设备占一张物理卡。"),
      points: [
        point(i, long ? 4 : 32, metric(result[4]), metric(result[5]), metric(result[3]), {
          requests: metric(result[2]),
        }),
      ],
    });
  }
}
function sglQwen(lines: string[], series: BenchmarkSeries[]) {
  // c1e8dcc57aa1ef530a3106bcc12e0d5cf81e26e5/docs/src/snippets/configs/Qwen/qwen3-ascend-benchmarks.jsx
  for (const i of span(38, 4)) {
    const c = row(lines, i, 6),
      moe = i >= 40,
      tp = i === 39 ? 1 : 2;
    series.push({
      ...common,
      id: "sgl-qwen-" + (i + 1),
      model: moe ? "Qwen3-30B-A3B" : "Qwen3-8B",
      quant: "W8A8",
      engine: "sglang",
      source: "40677",
      launch: { cann: "9.0.0" },
      revision: "c389dd086340878934bf96bc209534f1fbb8440c",
      variant: c[0]!,
      cards: 1,
      cardBasis: "reported",
      input: 3500,
      output: 1500,
      deployment: combined({ ranks: tp, tp, draft: i === 38 ? 4 : 3 }),
      notes: "固定长度随机输入，EAGLE3，CANN 9.0.0。采用服务输出速率，整卡分母来自配套实测记录。",
      points: [
        point(i, metric(c[1]), metric(c[3]), metric(c[4]), metric(c[5]), { requests: pair(c[2]!, 0) }),
      ],
    });
  }
}
function sglPrefix(lines: string[], series: BenchmarkSeries[]) {
  for (const i of span(89, 12)) {
    const c = row(lines, i, 7);
    series.push({
      ...common,
      id: "sgl-spark-" + (i + 1),
      source: "49424",
      engine: "sglang",
      model: "DeepSeek-V4-Flash-0731",
      quant: "W8A8",
      revision: "959cfe42c4",
      variant: c[1] + " · 512-token patch",
      cards: 4,
      cardBasis: "contiguous",
      input: metric(c[0]!.replace(/K$/, "")) * 1024,
      output: 1000,
      deployment: combined({ ranks: 8, tp: 8, attentionDp: 8, ep: 8, draft: 6 }),
      prefix: "primed",
      prefixHit: 0.875,
      notes:
        "设备 2–9，DeepEP auto，额外启用未合并的 512 token 预算补丁。A 关闭混合分块，B 开启，C 另有投机协调。每行一轮。",
      points: [point(i, 32, metric(c[4]), metric(c[3]), metric(c[2]), { requests: 32 })],
    });
  }
}
function sglEplb(lines: string[], series: BenchmarkSeries[]) {
  for (const arm of [1, 2]) {
    const cell = (i: number) => metric(row(lines, i, 4)[arm]);
    const rate = cell(167);
    if (Math.abs(rate / 16 - cell(168)) > 0.006) throw Error("P+D 物理卡吞吐不符");
    const role = { ranks: 16, tp: 16, attentionDp: 16, ep: 16, pp: 1, draft: 5 };
    series.push({
      ...common,
      id: "sgl-eplb-" + (arm === 1 ? "off" : "on"),
      source: "49701",
      engine: "sglang",
      model: "DeepSeek-V4-Flash-0731",
      quant: "W8A8",
      revision: "08865d168",
      variant: arm === 1 ? "EPLB off" : "EPLB on",
      cards: 16,
      cardBasis: "reported",
      input: 16384,
      output: 1024,
      deployment: split(role, { ...role }),
      prefix: "disabled",
      window: "steady",
      notes:
        "P、D 各 8 张物理卡。DSpark K=5，冗余专家 16。吞吐仅计第 60–360 秒收到的输出增量，时延取该窗口发起且成功的请求。",
      points: [point(167, 128, ms(cell(169)), cell(170), rate, { requests: 3072, actualConcurrency: 128 })],
    });
  }
}
function sglMsa(lines: string[], series: BenchmarkSeries[]) {
  for (const i of span(195, 2)) {
    const c = lines[i]!.split("|")
      .slice(1, -1)
      .map((x) => x.trim());
    series.push({
      ...common,
      id: "sgl-glm52-" + (i + 1),
      source: "47383",
      engine: "sglang",
      model: "GLM-5.2",
      quant: "W4A8",
      variant: c[0]!,
      cards: 8,
      cardBasis: "full-node",
      input: 64000,
      output: 1024,
      deployment: combined({ ranks: 16, tp: 16, dp: 1, draft: 3 }),
      prefix: "primed",
      prefixHit: 63872 / 64000,
      notes:
        "BF16 KV，LIM/CopySFA 卸载，NEXTN 3/1/4。预热两轮，正式五轮，时延取均值，吞吐取中位数。每轮每请求复用 63872 token。",
      points: [
        point(i, 16, metric(c[3]), metric(c[4]), metric(c[2]), {
          requests: 16,
          outputSelection: "median",
          replicateLine: i + 1,
          outputReplicates: c[1]!.split(", ").map(metric),
        }),
      ],
    });
  }
}
function sglQsa(lines: string[], series: BenchmarkSeries[]) {
  for (const i of span(28, 12)) {
    const c = row(lines, i, 10);
    const tp = i < 34 ? 8 : 16,
      rate = metric(c[7]);
    if (Math.abs(rate / (tp / 2) - metric(c[8])) > 0.006) throw Error("QSA 物理卡吞吐不符");
    series.push({
      ...common,
      id: "sgl-qsa-" + (i + 1),
      source: "52107",
      engine: "sglang",
      model: "Qwen3.8-Flash-Next",
      quant: "unreported",
      launch: { cann: "9.2" },
      revision: c[3] === "main" ? "1f02e92a47" : "db185b9d55",
      variant: c[3] + " · dual stream " + c[1],
      cards: tp / 2,
      cardBasis: "reported",
      input: metric(c[2]),
      output: 128,
      deployment: combined({ ranks: tp, tp, ep: tp, ...(tp === 16 ? { attentionDp: 2 } : {}) }),
      prefix: "disabled",
      notes:
        "CANN 9.2，MTP，权重精度与投机步数未披露。固定长度 ShareGPT，预热后两轮的均值。两种 TP 的双流开关不同。",
      points: [point(i, 32, ms(metric(c[5])), metric(c[6]), rate, { requests: 32 })],
    });
  }
}

// The completed 0.23.0 run is separate from the subsequent failed version.
// 910B2C is retained as reported, including the unusual 16-card host.
function kimiK3(lines: string[], series: BenchmarkSeries[]) {
  const points = span(242, 11).map((idx, i) => {
    const c = row(lines, idx, 10),
      q = row(lines, 320 + i, 7);
    if (c[0] !== q[0] || c[1] !== c[2] || c[3] !== "0" || c[4] !== "100%")
      throw Error("Kimi 并发或完成数不一致");
    return point(idx, metric(c[0]), metric(c[5]), metric(c[6]), metric(c[7]), {
      requests: metric(c[1]),
      durationSeconds: metric(c[9]),
      p50: { ttftMs: metric(q[3]), tpotMs: metric(q[5]) },
      p90: { ttftMs: metric(q[4]), tpotMs: metric(q[6]) },
    });
  });
  if (!lines[253]?.includes("失败")) throw Error("需要复核 1024 并发测试");
  series.push({
    ...common,
    id: "kimi-k3-4k",
    source: "19486",
    platform: "910B2C",
    model: "Kimi-K3",
    quant: "W4A8",
    variant: "EvalScope · 0.23.0",
    cards: 64,
    cardBasis: "reported",
    deployment: combined({ ranks: 64, tp: 16, dp: 4 }),
    launch: { maxLength: 262144, maxSeqs: 16, maxTokens: 8192, utilization: 0.92 },
    input: 4096,
    output: 1024,
    notes:
      "4 台，每台 16 张 910B2C。0.23.0 镜像，每档请求数为并发的 5 倍。并发 1024 大量超时，未完成，不计入曲线。",
    points,
  });
}
function glmPrefix90(lines: string[], series: BenchmarkSeries[]) {
  const value = (i: number) => metric(lines[i]?.split(": ")[1]?.split(" ")[0]);
  series.push({
    ...common,
    id: "sgl-glm52-128k",
    source: "50672",
    model: "GLM-5.2",
    engine: "sglang",
    quant: "W4A8",
    variant: "DeepEP dispatch16",
    cards: 8,
    cardBasis: "reported",
    deployment: combined({ ranks: 16, tp: 16, attentionDp: 8 }),
    input: 131072,
    inputKind: "approximate",
    output: 1024,
    window: "unreported",
    prefix: "primed",
    sharedPrefix: 0.9,
    notes:
      "单轮，长度标为 128K / 1K，90% 为共享前缀比例，未报告实际命中率。NEXTN，平均接受长度 3.02。镜像使用浮动标签。",
    points: [point(21, 8, ms(value(24)), value(21), value(23), { requests: value(26) })],
  });
}
function qwen36Prefill(lines: string[], series: BenchmarkSeries[]) {
  const current = lines[59]!;
  const first = current.match(/body (\d+).*exactly (\d+), C(\d+)\/N(\d+)/);
  const prefix = current.match(/(\d+\.\d+)% P cache hits/);
  if (!first || !prefix) throw Error("缺少 Qwen3.6 分池条件");
  for (const [variant, idx, repeat] of [
    ["rollback", 65, 2],
    ["adapter", 69, 1],
    ["original", 112, 1],
    ["tiled", 113, 1],
  ] as const) {
    const long = idx < 100;
    const n = long ? metric(first[4]) : 840;
    const c = long ? metric(first[3]) : 210;
    const prefill: Role = long
      ? { instances: 2, ranks: 4, tp: 1, pp: 2, dp: 1, maxTokens: 32768, graph: "PIECEWISE" }
      : { instances: 6, ranks: 6, tp: 1, pp: 1, dp: 1 };
    const decode: Role = long
      ? { instances: 1, ranks: 2, tp: 1, dp: 2, pp: 1, draft: 3, maxTokens: 16384, graph: "FULL_DECODE_ONLY" }
      : { instances: 2, ranks: 4, tp: 1, dp: 2, pp: 1 };
    series.push({
      ...common,
      id: "qwen36-pd-" + variant,
      model: "Qwen3.6-35B-A3B",
      source: "22489",
      quant: "unreported",
      variant: long
        ? variant === "rollback"
          ? "GDN 回退 · FLA 26.9.1"
          : "适配版 · FLA 0058bb4"
        : variant === "original"
          ? "原始分块"
          : "四行分块",
      deployment: split(prefill, decode),
      cards: long ? 3 : 5,
      cardBasis: "reported",
      input: long ? metric(first[1]) : 16384,
      output: metric(first[2]),
      inputKind: "approximate",
      ...(long
        ? {
            launch: { maxLength: 135168, cann: "9.2.1" },
            prefixHit: metric(prefix[1]) / 100,
            prefix: "primed" as const,
          }
        : { prefix: "disabled" as const }),
      notes: long
        ? "GSM8K，加模板后输入 131081–131083。三张物理卡 0/2/3。适配与 FLA 同时变化，原文标记部分输出重复。"
        : "历史记录，含模板输入 16392–16394。两轮均有输出重复告警，未达 10 秒 TTFT 目标。",
      points: Array.from({ length: repeat }, (_, j) => {
        const i = idx + j * 2;
        const cells = row(lines, i, 6);
        return point(i, c, metric(cells[2]), metric(cells[3]), metric(cells[1]), {
          requests: n,
          ...(repeat > 1 ? { repeat: j + 1 } : {}),
        });
      }),
    });
  }
}
function glm53Resident(lines: string[], series: BenchmarkSeries[]) {
  for (const arm of [0, 1])
    for (const warm of [false, true]) {
      const mode = arm ? "on" : "off";
      series.push({
        ...common,
        id: "glm53-resident-" + mode + (warm ? "-warm" : ""),
        model: "GLM-5.3-Flash",
        source: "23451",
        quant: "W8A8",
        variant: "HiSparse " + mode.toUpperCase() + (warm ? " · 预热" : ""),
        core: "65ada0c4",
        deployment: combined({ ranks: 16, tp: 16, dp: 1, instances: 1, ep: 16, pp: 1, draft: 5 }),
        launch: { kv: "int8", graph: "FULL_DECODE_ONLY" },
        cards: 8,
        cardBasis: "full-node",
        input: 32768,
        output: 1024,
        notes:
          "A3 V2，MTP5，两轮各 8 个请求。驻留分支没有 H2D 回填；未混入受限池的两次冷启动。" +
          (warm ? "另有预热，未披露前缀命中率。" : ""),
        points: (warm ? [35] : [33, 34]).map((i) => {
          const c = row(lines, i, 6);
          const value = (j: number) => either(c[j]!, arm);
          return point(i, metric(c[0]?.match(/C(\d+)/)?.[1]), value(1), value(2), value(4), { requests: 8 });
        }),
      });
    }
}
function glm53Chunk(lines: string[], series: BenchmarkSeries[]) {
  // Offered rate changes across loads. Keep distinct rate groups. Omit
  // the disputed 4K/2.5K output length and the missing Triton 32K row.
  for (const arm of [0, 1]) {
    const groups = new Map<string, BenchmarkSeries>();
    for (const i of [...span(24, 4), ...span(32, arm ? 7 : 8)]) {
      const t = row(lines, i, 8);
      const input = metric(t[0]!.match(/^(\d+)K \/ 1K$/)?.[1]) * 1024;
      const rate = metric(t[3]);
      const id = "glm53-a2-" + (arm ? "triton" : "ascendc") + "-" + input + "-" + rate;
      const s: BenchmarkSeries = groups.get(id) ?? {
        ...common,
        platform: "A2",
        model: "GLM-5.3-Flash",
        id,
        source: "24600",
        variant: arm ? "Triton · chunk32" : "AscendC · chunk64",
        quant: "W8A8",
        deployment: combined({ ranks: 8, tp: 8, dp: 1, pp: 1, ep: 8 }),
        cards: 8,
        cardBasis: "full-node",
        input,
        output: 1024,
        inputKind: "approximate",
        statistic: "p95",
        window: "unreported",
        notes: "A2 v0.30.0 原型。仅报告 P95，目标发送率 " + rate + " req/s。后端和分块大小同时变化。",
        points: [],
      };
      s.points.push(
        point(i, metric(t[1]), either(t[4]!, arm), either(t[5]!, arm), either(t[7]!, arm), {
          requests: metric(t[2]),
          requestRate: rate,
        }),
      );
      groups.set(id, s);
    }
    series.push(...groups.values());
  }
}

const qwen35Bf16 = {
  ...common,
  model: "Qwen3.5-35B-A3B",
  quant: "BF16",
  window: "unreported",
  deployment: combined({ ranks: 2, tp: 2, dp: 1, draft: 3 }),
  cards: null,
  cardBasis: "unknown",
  statistic: "p95",
  prefix: "primed",
} as const;

function qwen35Pmu(lines: string[], series: BenchmarkSeries[]) {
  // Each row has a different hit population, arrival rate or client limit.
  const requests = metric(lines[33]?.match(/(\d+)\/\1 successful/)?.[1]);
  for (const i of span(26, 6)) {
    const t = row(lines, i, 9);
    const [input, output] = [pair(t[0]!, 0), pair(t[0]!, 1)];
    const requestRate = metric(t[1]);
    const clientLimit = requestRate === 3 ? 50 : 80;
    for (const [a, variant] of ["默认 PMU", "原生 PMU64", "Ascend PMU64"].entries()) {
      series.push({
        ...qwen35Bf16,
        id: `qwen35-pmu-${a}-${input}-${requestRate}`,
        source: "22728",
        variant: variant + " · " + requestRate + " req/s",
        ...(a === 2 ? { revision: "c655da0cc" } : {}),
        launch: { maxTokens: 4096, maxSeqs: 32, graph: "ACL Graph" },
        input,
        output,
        prefixHit: either(t[2]!.replaceAll("%", ""), a) / 100,
        notes:
          "MRV2 · APC · 本地 KV。每档预热 5 请求。命中率取自计数器，实际在途数未知。仅报告两个逻辑芯片。3503/25 各实现生成文本未完全一致，调度补丁另含共用兼容改动。",
        points: [
          point(i, Math.min(clientLimit, requests), either(t[3]!, a), either(t[4]!, a), either(t[8]!, a), {
            requests,
            requestRate,
            clientLimit,
          }),
        ],
      });
    }
  }
}

function qwen35Checkpoint(lines: string[], series: BenchmarkSeries[]) {
  for (const a of [0, 1]) {
    const value = (i: number) => metric(row(lines, i, 4)[a + 1]);
    series.push({
      ...qwen35Bf16,
      id: "qwen35-pmu128-" + (a ? "patch" : "native"),
      source: "24228",
      variant: a ? "历史调度补丁 · PMU128" : "原生 r210 · PMU128",
      core: "62d4bc3c7e33",
      revision: a ? "c1f11629a759" : "244832191527",
      launch: { graph: "FULL_AND_PIECEWISE" },
      input: 2048,
      output: 25,
      sharedPrefix: 0.65,
      prefixHit: 1280 / 2048,
      notes:
        "r210 · APC · GDN 检查点 · 闭环预热。标称共享 65%，每请求命中 1280 个词元。两次运行使用同一台主机的不同 TP2 设备对，未据此推断物理卡数。表中延迟与吞吐分列于 L23、24、28。",
      points: [point(22, 50, value(22), value(23), value(27), { requests: 200 })],
    });
  }
}

function qwen35PackedZ(lines: string[], series: BenchmarkSeries[]) {
  for (const a of [0, 1]) {
    const value = (i: number) => metric(row(lines, i, 3)[a + 1]!.split(" ")[0]);
    series.push({
      ...common,
      id: "qwen35-pd-z-" + (a ? "packed" : "baseline"),
      source: "23861",
      model: "Qwen3.5-397B-A17B",
      quant: "W4A8",
      variant: a ? "Packed Z · r120" : "原始 Z · r120",
      deployment: split({ ranks: 8, tp: 8, dp: 1 }, { ranks: 8, tp: 4, dp: 2, draft: 3 }),
      launch: { fusedMc2: false },
      core: "4ba787ec9",
      cards: 8,
      cardBasis: "reported",
      window: "steady",
      input: 4096,
      output: 2048,
      notes:
        "早期 r120，基于 405617bae，含额外 GDN 改动。P、D 各 4 张物理卡，MC2 关闭。GSM8K 单轮。L33 吞吐为稳态，L34–35 延迟均值的采样窗口未注明。",
      points: [point(32, 58, value(34), value(33), value(32), { requests: 580, steadyRequests: 522 })],
    });
  }
}

function kimiProfile(lines: string[]) {
  const value = (i: number) => metric(lines[i]?.split(":")[1]?.trim().split(" ")[0]);
  const concurrency = metric(lines[17]?.match(/--max-concurrency (\d+)/)?.[1]);
  const output = metric(lines[17]?.match(/output (\d+)/)?.[1]);
  return {
    source: "16625",
    platform: "A3" as const,
    model: "Kimi-K3",
    output,
    point: point(24, concurrency, value(26), value(27), value(24), {
      requests: value(22),
      durationSeconds: value(23),
    }),
    notes:
      "8 台 A3 分池，标称固定生成 700 token。均值和全程吞吐对应的平均在途请求数高于并发上限，需核对计时与请求口径。",
  };
}

export async function extractPublicBenchmarks(cache?: string) {
  const series: BenchmarkSeries[] = [];
  const excluded: ReturnType<typeof kimiProfile>[] = [];
  const parsers: Record<string, (lines: string[], series: BenchmarkSeries[]) => void> = {
    59: (lines, out) => zstep41(lines, out, "59"),
    143: (lines, out) => zstep41(lines, out, "143"),
    145: (lines, out) => zstep41(lines, out, "145"),
    2362: glm53Xllm,
    22728: qwen35Pmu,
    23861: qwen35PackedZ,
    24228: qwen35Checkpoint,
    22489: qwen36Prefill,
    23451: glm53Resident,
    24600: glm53Chunk,
    19486: kimiK3,
    50672: glmPrefix90,
    16625: (lines) => excluded.push(kimiProfile(lines)),
    22911: router,
    23445: glm53,
    25271: glm52,
    21991: qwen38,
    2172: xllm,
    19701: lite,
    193: (lines, out) => zstep(lines, out, false),
    205: (lines, out) => zstep(lines, out, true),
    22165: pd,
    23796: sparseMtp,
    24684: sparseMtpResolver,
    25096: expertPooling,
    25205: flashNext,
    25441: c8,
    22359: coder,
    40677: sglQwen,
    49424: sglPrefix,
    49701: sglEplb,
    47383: sglMsa,
    52107: sglQsa,
  };
  for (const id of Object.keys(sources)) {
    if (Object.hasOwn(articles, id) || Object.hasOwn(issues, id)) continue;
    if (id === "zstep-207") {
      await zstep38(series, cache);
      continue;
    }
    if (Object.hasOwn(publishedReports, id)) {
      series.push(...(await extractLabReport(id, cache)));
      continue;
    }
    const parse = parsers[id];
    if (!parse) throw Error("缺少来源解析器 " + id);
    parse(await readBody(id, cache), series);
  }
  series.push(await gpuStackA2(cache));
  return validateBenchmarks({
    schema: 1,
    sources,
    series,
    excluded,
    studies: [await gpuStackA3(cache)],
    windows: await readWindows(cache),
  });
}
