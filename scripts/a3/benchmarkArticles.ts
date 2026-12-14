import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type DefaultTreeAdapterMap, parse } from "parse5";
import type { BenchmarkSeries, BenchmarkSource, WindowReport } from "../../src/sim/pareto/a3/benchmarks";
import { readTrafficWindow } from "../../src/sim/pareto/a3/measurements";
import type { Arm, Study, StudyPoint } from "../../src/sim/pareto/a3/studies";
import { boundedText } from "../models/hub";

export const articles: Record<string, BenchmarkSource> = {
  "15115399": {
    url: "https://blog.51cto.com/gpustack/15115399",
    sha256: "f23877012438f4d74f9ac61c53552cf415f480a9fe23d62c5edd6d48bfc7edc3",
  },
  "23626594": {
    url: "https://www.cnblogs.com/gpustack/p/23626594",
    sha256: "7f1d7b5164cc7e3de24a6cf42c66baa031de636c4393d153725b5d33b2ff163f",
  },
};

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];
function find(root: Node, match: (x: Element) => boolean): Element[] {
  if ("tagName" in root && match(root)) return [root];
  return "childNodes" in root ? root.childNodes.flatMap((n) => find(n, match)) : [];
}
function content(n: Node): string {
  if ("value" in n) return n.value;
  return "childNodes" in n ? n.childNodes.map(content).join("") : "";
}
const clean = (n: Node) => content(n).replace(/\s+/g, " ").trim();

/** Pin only the article body. Surrounding recommendations, counters and
 * author cards are volatile. Preserve table cells and code block contents. */
export function extractArticle(id: string, html: string) {
  const name = id === "15115399" ? "markdownContent" : "cnblogs_post_body";
  const nodes = find(parse(html), (n) => n.attrs.some((a) => a.name === "id" && a.value === name));
  if (nodes.length !== 1) throw Error("正文定位失败 " + id);
  const blocks = nodes[0]!.childNodes
    .filter((n): n is Element => "tagName" in n)
    .map((n) => {
      if (n.tagName !== "table")
        return { tag: n.tagName, value: n.tagName === "pre" ? content(n).trim() : clean(n) };
      const rows = find(n, (x) => x.tagName === "tr").map((row) =>
        find(row, (x) => x.tagName === "th" || x.tagName === "td").map(clean),
      );
      return { tag: n.tagName, rows };
    });
  const digest = createHash("sha256").update(JSON.stringify(blocks)).digest("hex");
  const tables = blocks.flatMap((b) => (b.rows ? [b.rows] : []));
  return { digest, tables };
}

async function readTables(id: string, cache?: string) {
  const { url, sha256 } = articles[id]!;
  const html = cache
    ? readFileSync(join(cache, id + ".html"), "utf8")
    : await boundedText(
        await fetch(url, { signal: AbortSignal.timeout(30000), credentials: "omit", redirect: "error" }),
        2 ** 21,
      );
  const { digest, tables } = extractArticle(id, html);
  if (digest !== sha256) throw Error("实测正文已变化，请核对实验条件和表格 " + url + " " + digest);
  return (n: number) => {
    const t = tables[n - 1];
    if (!t || t.length < 2) throw Error("缺少实测表格 " + n);
    return t.slice(1);
  };
}
const number = (text?: string) => {
  const value = text
    ?.replace(/^(?:C|[Cc]oncurrency )/, "")
    .replace(/ (?:ms|s|Tokens\/s)$/, "")
    .replaceAll(",", "");
  if (!value || !/^\d+(?:\.\d+)?$/.test(value)) throw Error("实测数值格式错误 " + text);
  return Number(value);
};
const checkpoint = "DeepSeek-V4.1-Flash-1017";

export async function gpuStackA2(cache?: string): Promise<BenchmarkSeries> {
  const table = await readTables("23626594", cache);
  const totals = table(5);
  return {
    id: "gpustack-910b3-v41",
    source: "23626594",
    platform: "A2",
    model: checkpoint,
    quant: "W8A8",
    engine: "vllm-ascend",
    variant: "GPUStack · 910B3 · v0.30.0-allgather",
    cards: 16,
    cardBasis: "reported",
    deployment: { mixed: { ranks: 16, tp: 8, dp: 2, ep: 16 } },
    input: 1024,
    output: 512,
    inputKind: "approximate",
    statistic: "mean",
    window: "unreported",
    prefix: "unspecified",
    notes: "两台 910B3。第 5 张表仅报告标称长度与平均时延，未给出实际 token 数。",
    points: [
      {
        line: 5,
        concurrency: 32,
        outputTps: number(totals[1]![1]),
        ttftMs: 1000 * number(totals[2]![1]),
        tpotMs: number(totals[3]![1]),
        requests: number(totals[5]![1]),
      },
    ],
  };
}

export async function gpuStackA3(cache?: string): Promise<Study> {
  const table = await readTables("15115399", cache);
  const base: Arm = {
    id: "base",
    label: "基线",
    dp: 4,
    tp: 4,
    maxSeqs: 32,
    utilization: 0.9,
    speculative: true,
    tables: [6],
    points: table(6).map(([c, out, , first, next]) => ({
      concurrency: number(c),
      outputTps: number(out),
      ttftMs: number(first),
      tpotMs: number(next),
    })),
  };
  const verify = (p: StudyPoint | undefined, rate: string | undefined, c: number) => {
    if (!p || p.concurrency !== c || p.outputTps !== number(rate)) throw Error("并发或吞吐与原表不一致");
  };
  const off: Arm = {
    ...base,
    id: "plain",
    label: "关闭 DSpark",
    speculative: false,
    tables: [7],
    points: table(7).map(([c, out, on], i) => {
      verify(base.points[i], on, number(c));
      return { concurrency: number(c), outputTps: number(out) };
    }),
  };
  const subset = (cells: string[]) =>
    [1, 50, 200].map((concurrency, i): StudyPoint => ({ concurrency, outputTps: number(cells[i + 1]) }));
  // Table 8 fixes total sequence slots at 256. Table 9 repeats the DP8
  // arm at two memory budgets. The last sweep is an independent run.
  const controlled = table(8).map((cells, i): Arm => {
    const dp = [4, 2, 8][i]!;
    const points = subset(cells);
    points[2]!.tpotMs = number(cells[4]);
    return {
      ...base,
      id: "dp" + dp,
      label: "DP" + dp + " · 等配额",
      dp,
      tp: 16 / dp,
      maxSeqs: 256 / dp,
      utilization: 0.93,
      tables: [8],
      points,
    };
  });
  const d8 = controlled[2]!;
  const budget = table(9);
  for (const [i, arm] of [
    [0, base],
    [2, d8],
  ] as const) {
    for (const [j, c] of [1, 50, 200].entries())
      verify(
        arm.points.find((p) => p.concurrency === c),
        budget[i]![j + 1],
        c,
      );
  }
  d8.tables.push(9);
  d8.points[2]!.ttftMs = number(budget[2]![4]);
  const low: Arm = {
    ...d8,
    id: "dp8-low",
    label: "DP8 · 显存 90%",
    utilization: 0.9,
    tables: [9],
    points: subset(budget[1]!),
  };
  low.points[2]!.ttftMs = number(budget[1]![4]);
  const final: Arm = {
    ...d8,
    id: "final",
    label: "最终复测",
    tables: [1, 11],
    points: table(11).map(([c, old, out, , first, next], i) => {
      verify(base.points[i], old, number(c));
      if (base.points[i]?.ttftMs !== number(first)) throw Error("基线 TTFT 不一致");
      return { concurrency: number(c), outputTps: number(out), ttftMs: number(next) };
    }),
  };
  const tail = final.points.at(-1)!;
  if (tail.concurrency !== 200 || base.points.at(-1)?.tpotMs !== number(table(1)[3]![1]))
    throw Error("汇总表不一致");
  tail.tpotMs = number(table(1)[3]![2]);
  return {
    id: "gpustack-v41",
    source: "15115399",
    model: checkpoint,
    platform: "A3",
    cards: 8,
    ranks: 16,
    software: "vLLM 0.32.0 · vLLM-Ascend 0.32.0rc1 · CANN 9.2.1",
    quant: "W8A8",
    input: 1024,
    output: 1024,
    notes:
      "同机 Random 标称长度，DSpark 开启时最终配置为 5 步。基线 C200 若按固定长度和全程均值反推，会超过并发上限。仅对照原表，不参与预测校准。",
    arms: [base, off, ...controlled, low, final],
  };
}

export const issues: Record<string, BenchmarkSource> = {
  IDCICE: {
    url: "https://gitee.com/omniai/omniinfer/issues/IDCICE",
    sha256: "7407618cd9ba9517d1bf3f499923a98bce4b4a7b9f14bbc5c3a7f8975ecadfe8",
  },
  IDF5RS: {
    url: "https://gitee.com/omniai/omniinfer/issues/IDF5RS",
    sha256: "57d36b9970df7864aea43d92adde13011b6983fb322019ae3612e6146bc4865c",
  },
};
export async function readWindows(cache?: string): Promise<WindowReport[]> {
  const reports: WindowReport[] = [];
  for (const [id, ref] of Object.entries(issues)) {
    const html = cache
      ? readFileSync(join(cache, id + ".html"), "utf8")
      : await boundedText(
          await fetch(ref.url, { credentials: "omit", signal: AbortSignal.timeout(30000) }),
          2 * 1024 * 1024,
        );
    const nodes = find(
      parse(html),
      (n) => n.tagName === "textarea" && n.attrs.some((a) => a.name === "class" && a.value === "content"),
    );
    if (nodes.length !== 1) throw Error("日志正文定位失败 " + id);
    const body = content(nodes[0]!).replaceAll("\r", "").trim();
    if (createHash("sha256").update(body).digest("hex") !== ref.sha256) throw Error("日志正文有变 " + id);
    const line = 1 + body.split("\n").findIndex((s) => s.includes("Output_Token_Throughput:"));
    const first = id === "IDCICE";
    reports.push({
      id: "omni-" + id,
      source: id,
      platform: "A3",
      model: first ? "DeepSeek-R1" : "DeepSeek-V3.1-Terminus",
      label: first
        ? "OmniInfer · SGLang · 4P8 + 1D32 · CINT8-MTP"
        : "OmniInfer · vLLM · 8P4 + 1D32 · P W4A8 / D INT8",
      scope: first ? "service" : "client",
      concurrency: first ? 1536 : 704,
      line,
      window: readTrafficWindow(body),
      notes: first
        ? "变长 TX 负载。完成计数和窗口请求数不同，不能用于校准或计算每卡吞吐。"
        : "仅一台压测客户端，共四台。报告另有超时说明，不能将单端窗口乘四当作整套服务吞吐。",
    });
  }
  return reports;
}
