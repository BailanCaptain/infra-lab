import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { type BenchmarkSeries, validateBenchmarks } from "../../src/sim/pareto/a3/benchmarks";
import {
  outputRepeatability,
  productSweep,
  releaseGate,
  repeatability,
  summarize,
  summarizeByLoad,
  validateP95,
  validateSweep,
} from "./holdout";
import { printRepeatedLoads } from "./repeatedLoads";

const { values } = parseArgs({
  options: {
    repeats: { type: "boolean" },
    "by-load": { type: "boolean" },
    gate: { type: "boolean" },
    json: { type: "boolean" },
    all: { type: "boolean" },
  },
});
const data = validateBenchmarks(JSON.parse(readFileSync("src/sim/pareto/a3/public.json", "utf8")));
if (values.repeats) {
  if (values.gate || values["by-load"] || values.all) throw Error("复测协议单独运行，仅可搭配 --json");
  printRepeatedLoads(data, !!values.json);
} else {
  const groups: Record<string, (s: BenchmarkSeries) => boolean> = {
    "A3-primary": (s) => s.platform === "A3" && s.source === "22911",
    "A3-product": (s) => s.platform === "A3" && s.cards !== null && productSweep(s),
    "A3-cards": (s) => s.platform === "A3" && s.cards !== null,
    "A3-service": (s) => s.platform === "A3" && s.cards === null,
    "A3-mean-fixed": (s) => s.platform === "A3" && s.inputKind === "fixed" && s.statistic === "mean",
    "950DT": (s) => s.platform === "950DT",
    "910B2C": (s) => s.platform === "910B2C",
    A2: (s) => s.platform === "A2",
  };
  const runs = [];
  for (const [group, match] of Object.entries(groups))
    for (const split of ["fixed", "all"] as const) {
      const curves = data.series.filter(match);
      for (const n of [3, 4, 5] as const)
        for (const method of [
          "linear",
          "log",
          "cycle",
          "hybrid",
          "queue",
          "prior",
          "residual",
          "transition",
        ] as const) {
          if (method === "transition" && group !== "A3-primary" && group !== "950DT") continue;
          const rows = curves.flatMap((s) => validateSweep(data, s, n, split, method));
          const summary = summarize(rows);
          if (summary) runs.push({ group, split, n, method, summary, rows });
        }
    }
  for (const split of ["fixed", "all"] as const)
    for (const n of [3, 4, 5] as const) {
      const rows = data.series
        .filter((s) => s.platform === "A3" && s.cards !== null)
        .flatMap((s) => validateP95(data, s, n, split));
      const summary = summarize(rows);
      if (summary) runs.push({ group: "A3-tail", split, n, method: "queue", summary, rows });
    }
  const repeat = repeatability(data);
  const outputSpread = outputRepeatability(data);
  const gate = releaseGate(data);
  if (values.json) {
    console.log(
      JSON.stringify({
        runs: values["by-load"] ? runs.map((r) => ({ ...r, byLoad: summarizeByLoad(r.rows) })) : runs,
        repeat,
        outputSpread,
        gate,
      }),
    );
  } else {
    console.log(
      "同配置并发留出验证，误差为相对实测值的百分比。cards 组可以折算每物理卡吞吐，service 组仅有整服务值。",
    );
    console.log("A3-product 只验收同一口径的定长全程测量，A3-cards 还包含平均长度对照。");
    console.log("prior 和 residual 额外读取另一版本在目标负载的实测，独立统计。");
    if (values.all || values["by-load"])
      console.log(
        "transition 为回顾性实验，只用于同源两平台的 8K 对照，未进入产品或验收门槛。每档切分会重复使用实测。",
      );
    const all = values.all;
    console.log(
      "group split k method | TTFT / TPOT / output MAPE | worst | 三项均通过 / 总计 | 全切分均通过的目标",
    );
    for (const r of runs) {
      const byLoad =
        values["by-load"] &&
        r.split === "all" &&
        ["A3-primary", "950DT", "A3-tail"].includes(r.group) &&
        ["queue", "transition"].includes(r.method);
      if (
        !all &&
        !byLoad &&
        ((r.method !== "queue" && !(r.group === "A3-primary" && r.n === 5)) || r.split !== "fixed")
      )
        continue;
      const s = r.summary;
      const numbers = (key: "mean" | "worst") =>
        [s.ttftMs, s.tpotMs, s.outputTps].map((k) => k[key].toFixed(2)).join("/");
      console.log(
        [r.group, r.split, r.n, r.method].join(" "),
        "|",
        numbers("mean"),
        "|",
        numbers("worst"),
        "|",
        s.pass + "/" + s.rows,
        "|",
        s.robust + "/" + s.targets,
      );
      if (byLoad)
        for (const c of summarizeByLoad(r.rows)) {
          console.log(
            "  C" + c.target,
            [c.ttftMs, c.tpotMs, c.outputTps].map((v) => v.mean.toFixed(2)).join("/"),
            "联合",
            c.pass + "/" + c.rows,
            "全切分",
            c.robust + "/" + c.targets,
          );
        }
    }
    console.log("复测样本的单一预测最坏误差下限（%）");
    for (const r of repeat)
      console.log(
        r.id,
        Object.values(r.errors)
          .map((x) => x.toFixed(2))
          .join("/"),
      );
    for (const r of outputSpread) console.log(r.id, "仅吞吐", r.worstFloor.toFixed(2), r.rounds + " 轮");
    console.log(
      "A3 三至五点定长全程 3% 验收",
      gate.passed ? "通过" : "未通过",
      gate.budgets
        .map((b) => b.budget + " 点 " + (b.summary ? b.summary.pass + "/" + b.summary.rows : "无样本"))
        .join("，"),
    );
  }
  if (values.gate && !gate.passed) process.exitCode = 2;
}
