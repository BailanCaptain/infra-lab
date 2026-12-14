import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import {
  type DeviceEvidence,
  fixedSupport,
  kernelEffect,
  releaseTrials,
  stepSummary,
} from "../../src/sim/pareto/a3/deviceSteps";
import { analyzeChange } from "../../src/sim/pareto/a3/deviceTransfer";
import { auditProjection } from "../../src/sim/pareto/a3/projectionAudit";
import { pins } from "../../src/sim/pareto/a3/stepSources";
import { format } from "../models/registry";
import { showChange } from "./deviceTransfer";
import { extractSteps } from "./stepEvidence";

const { values } = parseArgs({
  options: {
    cache: { type: "string" },
    remote: { type: "boolean" },
    write: { type: "boolean" },
    json: { type: "boolean" },
  },
});
if (
  (values.remote && values.cache !== undefined) ||
  (values.cache !== undefined && !values.cache) ||
  (values.write && !values.cache && !values.remote)
)
  throw Error("请使用 perf:steps [--cache 原文目录 | --remote] [--write] [--json]。仅复核原文时可写入。");
const file = join(process.cwd(), "src/sim/pareto/a3/stepEvidence.json");
const fresh = values.cache || values.remote ? await extractSteps(values.cache) : null;
if (values.write && fresh)
  writeFileSync(file, format("stepEvidence.json", JSON.stringify(fresh, null, 2) + "\n"));
const data: DeviceEvidence = JSON.parse(readFileSync(file, "utf8"));
if (fresh && !isDeepStrictEqual(fresh, data)) throw Error("设备实测记录与原文不一致");
const series = ([179, 182, 185] as const).flatMap((origin) =>
  (["unchanged", "aligned", "available", "peak"] as const).map((method) => {
    const rows = releaseTrials(data, method, origin);
    return {
      origin,
      method,
      summary: stepSummary(rows),
      control: fixedSupport(rows),
      repeats: stepSummary(rows.flatMap((r) => r.rounds)),
      rows,
    };
  }),
);
const ablation = data.ablation.map(kernelEffect);
const projection = auditProjection(data.kpool);
const change = analyzeChange(data.transfer);
const limits =
  "仅核对同平台同配置跨版本变化。每卡按 8 张物理卡计。新版有设备实测，不等于无卡冷启动。三轮分别取各项中位数，单流只有一次汇总。#185→#191 单独留出，新版未披露跨轮时延聚合。排除最佳 TPOT。缺失时延不计入三项通过。";
if (values.json) console.log(JSON.stringify({ pins, limits, series, ablation, projection, change }, null, 2));
else {
  const num = (x: number | null) => (x === null ? "—" : x.toFixed(2));
  const map = {
    unchanged: "沿用旧版",
    aligned: "仅匹配批次",
    available: "无步时沿用旧版",
    peak: "统一用 C64 步时",
  };
  console.log("DeepSeek-V4.1-Flash · 910_9362 · ZStep · 128 → 100 · DSpark · 未启用前缀缓存");
  console.log(limits);
  console.table(
    series.map(({ origin, method, summary: s, repeats: r }) => ({
      基线: origin,
      方法: map[method],
      负载: s.n,
      "TTFT MAPE %": num(s.ttftMs.mean) + " (" + s.ttftMs.n + ")",
      "TPOT MAPE %": num(s.tpotMs.mean),
      "每卡 MAPE %": num(s.outputTps.mean),
      三项通过: s.passed + "/" + s.complete,
      逐轮TPOT通过: r.tpotMs.n ? r.tpotMs.passed + "/" + r.tpotMs.n : "—",
      逐轮每卡通过: r.outputTps.n ? r.outputTps.passed + "/" + r.outputTps.n : "—",
    })),
  );
  const aligned = series.filter((s) => s.method === "aligned");
  console.log("同一组负载的对照 · 仅取新旧均有对应验证批次的记录。误差取绝对值后平均。");
  console.table(
    aligned.flatMap((s) =>
      [s.control.prior, s.summary].map((v, i) => ({
        基线: s.origin,
        预测: i ? "按验证步时换算" : "沿用旧值",
        样本: v.n,
        "TTFT %": num(v.ttftMs.mean),
        "TPOT %": num(v.tpotMs.mean),
        "每卡 %": num(v.outputTps.mean),
        三项: v.passed + "/" + v.complete,
      })),
    ),
  );
  console.log("C64 首字敏感性 · 同批次 B4 预填充对照。实际服务的批次构成未知，缺失首字或预填充步时均跳过。");
  console.table(
    aligned.flatMap((s) =>
      s.control.phases.map((p) => ({
        基线: p.from,
        目标: p.to,
        DP: p.dp,
        实测: p.truth,
        验证换算: num(p.verify),
        预填充换算: num(p.estimate),
        "验证偏差 %": num(p.verifyError),
        "预填充偏差 %": num(p.prefillError),
      })),
    ),
  );
  console.log("同一预测值覆盖各轮的最小最坏偏差 · 无逐轮 TTFT。");
  console.table(
    series[0]!.rows
      .filter((x) => x.rounds.length)
      .map((x) => ({
        版本: x.to,
        DP: x.dp,
        并发: x.concurrency,
        "TPOT 下限 %": num(x.floor.tpotMs),
        "每卡下限 %": num(x.floor.outputTps),
      })),
  );
  console.log("#185 → #191 留出 · 跨轮时延聚合未知。DP4 C10 批次不明，DP4 C32 和 C64 只有最佳 TPOT。");
  console.table(
    aligned
      .find((s) => s.origin === 185)!
      .rows.map((x) => ({
        DP: x.dp,
        并发: x.concurrency,
        估计每卡: num(x.perCard.estimate),
        实测每卡: num(x.perCard.truth),
        "首字偏差 %": num(x.errors.ttftMs),
        "逐字偏差 %": num(x.errors.tpotMs),
        "每卡偏差 %": num(x.errors.outputTps),
      })),
  );
  console.log("以 #179 为基线的逐项有符号误差 %。验稿批次为空时沿用旧值。");
  console.table(
    series
      .find((s) => s.method === "available")!
      .rows.map((x) => ({
        版本: x.to,
        DP: x.dp,
        并发: x.concurrency,
        批次: x.batch ?? "—",
        首字: num(x.errors.ttftMs),
        逐字: num(x.errors.tpotMs),
        每卡: num(x.errors.outputTps),
        估计输出每卡: num(x.perCard.estimate),
        实测输出每卡: num(x.perCard.truth),
      })),
  );
  console.log(
    "910_9392 · 43 次 MegaMoe 与 86 次共享专家矩阵乘。设备核时间总和未扣除重叠，C10 只有 P99 ITL，不作为 TPOT。",
  );
  console.table(
    ablation.map((x) => ({
      DP: x.dp,
      并发: x.concurrency,
      两算子节省ms: num(x.attributed),
      全核节省ms: num(x.measured),
      "两算子推吞吐误差 %": num(x.operators.errors.outputTps),
      "全核推吞吐误差 %": num(x.summed.errors.outputTps),
    })),
  );
  console.log(
    "GLM-5.3-Flash · KPool · 仅单个 Decode rank MTP 尾部的 BF16 矩阵乘。分开和融合的误差 %",
    num(projection.split.errorPercent),
    num(projection.fused.errorPercent),
  );
  console.log(
    "仅矩阵乘合计变化 μs，估计",
    num(projection.estimatedMatmulDeltaUs),
    "实测",
    num(projection.observedMatmulDeltaUs),
  );
  if (!projection.tpotConsistent)
    console.log(
      "原文 TPOT 差值",
      num(projection.reportedTpotDeltaMs),
      "ms，端点复算",
      num(projection.tpotDeltaMs),
      "ms，未用于校准。",
    );
  showChange(change);
  if (fresh) console.log(`${Object.keys(pins).length} 份来源已复核。`);
}
