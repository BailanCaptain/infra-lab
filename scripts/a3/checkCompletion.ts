import { parseArgs } from "node:util";
import type { MetricVector } from "../../src/sim/pareto/a3/benchmarks";
import { corpus } from "../../src/sim/pareto/a3/corpus";
import { kernelRevision } from "../../src/sim/pareto/a3/kernels";
import { completionStudy, readProgress } from "./completionStudy";

async function run() {
  const { values } = parseArgs({
    options: { cache: { type: "string" }, json: { type: "boolean" }, "no-proxies": { type: "boolean" } },
  });
  const study = completionStudy(corpus.series, await readProgress(values.cache), !values["no-proxies"]);
  if (values.json) return console.log(JSON.stringify({ ...study, kernelRevision }, null, 2));
  console.log(
    "GLM-5.2 · 仅由早期 16K 运行校准。含预填充 / 纯解码倍率",
    study.prior.split?.scale ?? study.prior.reason,
  );
  console.log(
    "早期进度",
    study.prior.positions,
    "个完成位置。整轮 / 分阶段回代平均绝对误差 ms",
    study.prior.total.meanAbsoluteMs.toFixed(1),
    study.prior.split?.meanAbsoluteMs.toFixed(1),
  );
  console.log("64K 试跑不参与校准。独立检查", study.pilot.reason ?? study.pilot.split?.scale);
  const fmt = (x: MetricVector) => [x.ttftMs, x.tpotMs, x.outputTps].map((v) => v.toFixed(2)).join(" / ");
  console.log("绝对误差 % · 首字 / 逐字 / 每物理卡输出");
  console.table(
    study.held.map((x) => ({
      输入: x.input + (x.sameLength ? " 同长复测" : ""),
      整轮: fmt(x.total.mean.errors),
      分阶段: x.split ? fmt(x.split.mean.errors) : "—",
      分阶段P99: x.split ? fmt(x.split.p99.errors) : "—",
      三轮均在3以内: x.split?.mean.allRuns ?? false,
    })),
  );
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
