import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { type BenchmarkCorpus, validateBenchmarks } from "../../src/sim/pareto/a3/benchmarks";
import { auditCurve } from "../../src/sim/pareto/a3/curve";
import { format } from "../models/registry";
import { checkDevices } from "./deviceEvidence";
import { extractPublicBenchmarks, sources } from "./publicBenchmarks";
import { checkStartups } from "./startupEvidence";
import { checkLinks } from "./transferEvidence";

const file = join(process.cwd(), "src/sim/pareto/a3/public.json");

function crossCheck(data: BenchmarkCorpus) {
  if (!isDeepStrictEqual(data.sources, sources)) throw Error("来源版本与清单不符");
  const lookup = new Map<string, number[]>();
  for (const s of data.series.filter((s) => s.source === "22911" && s.platform === "A3")) {
    for (const p of s.points) {
      const key = [s.id.replace(/-(?:128|8)k$/, ""), s.input! / 1024 + "K", p.concurrency].join("/");
      if (lookup.has(key) || !s.cards || !p.p95) throw Error("重复或不完整的实测档位 " + key);
      lookup.set(key, [s.cards, p.ttftMs, p.tpotMs, p.outputTps, p.p95.ttftMs, p.p95.tpotMs]);
    }
  }
  for (const name of ["sweeps", "tails"]) {
    const seen = new Set<string>();
    const csv = readFileSync("scripts/a3/" + name + ".csv", "utf8")
      .trim()
      .split(/\r?\n/)
      .slice(1);
    for (const line of csv) {
      const [model, length, c, ...values] = line.split(",");
      if (!/^(?:glm|qwen)-(?:base|fused)$/.test(model!)) continue;
      const k = [model, length, c].join("/");
      const row = lookup.get(k);
      if (
        !row ||
        seen.has(k) ||
        !isDeepStrictEqual(name === "sweeps" ? row.slice(0, 4) : row.slice(4), values.map(Number))
      )
        throw Error(name + " 历史实验数据不一致 " + k);
      seen.add(k);
    }
    if (seen.size !== lookup.size) throw Error("历史实验有缺失行 " + name);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const opt = args.indexOf("--cache");
  const cache = opt >= 0 ? args[opt + 1] : undefined;
  const refresh = args.includes("--remote") || cache !== undefined;
  const write = args.includes("--write");
  const links = args.includes("--links");
  const devices = args.includes("--devices");
  const startup = args.includes("--startup");
  if (
    (opt >= 0 && (!cache || cache.startsWith("--") || args.includes("--remote"))) ||
    (write && !refresh) ||
    [write, links, devices, startup].filter(Boolean).length > 1 ||
    args.some(
      (x, i) =>
        !(opt >= 0 && i === opt + 1) &&
        !["--remote", "--cache", "--write", "--links", "--devices", "--startup"].includes(x),
    )
  )
    throw Error(
      "用法 pnpm perf:check [--remote | --cache 文件夹] [--write | --links | --devices | --startup]",
    );
  if (startup) return checkStartups(refresh, cache);
  if (devices) return checkDevices(refresh, cache);
  if (links) return checkLinks(refresh, cache);
  const parsed = refresh ? await extractPublicBenchmarks(cache) : undefined;
  const data = parsed ?? validateBenchmarks(JSON.parse(readFileSync(file, "utf8")));
  crossCheck(data);
  if (write) writeFileSync(file, format("public.json", JSON.stringify(data, null, 2) + "\n"));
  if (!isDeepStrictEqual(JSON.parse(readFileSync(file, "utf8")), data)) throw Error("公开基准需要重新生成");
  const byPlatform = [...new Set(data.series.map((s) => s.platform))].sort().map((platform) => {
    const s = data.series.filter((s) => s.platform === platform);
    return {
      platform,
      models: new Set(s.map((c) => c.model)).size,
      series: s.length,
      points: s.flatMap((c) => c.points).length,
      sweeps: s.filter((c) => new Set(c.points.map((p) => p.concurrency)).size >= 4).length,
      holdout: s.filter((c) => auditCurve(c, c.statistic)).length,
    };
  });
  console.table(byPlatform);
  for (const x of data.windows ?? [])
    console.log("仅核对窗口", x.model, x.scope, x.window.requests + " 次，" + x.window.outputTps + " tok/s");
  for (const x of data.studies ?? [])
    console.log(
      x.id,
      x.arms.length + " 组配置，" + x.arms.flatMap((a) => a.points).length + " 条对照，仅供比较。",
    );
  for (const x of data.excluded ?? []) console.log("已隔离", x.source, x.notes);
  console.log(
    Object.keys(sources).length +
      " 份来源，历史 40 条记录与 P95 表逐项一致。" +
      (parsed ? "已复核原表和摘要。" : "本地结构校验完成。"),
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
