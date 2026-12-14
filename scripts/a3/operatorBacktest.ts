import { parseArgs } from "node:util";
import { corpus } from "../../src/sim/pareto/a3/corpus";
import { percentageError, withinLimit } from "../../src/sim/pareto/a3/forecast";
import { kernelRevision } from "../../src/sim/pareto/a3/kernels";
import { operatorClock } from "../../src/sim/pareto/a3/operatorClock";
import { replayOperators } from "../../src/sim/pareto/a3/simulatePlan";
import { smallInt8Proxy } from "../../src/sim/pareto/a3/smallMatmul";
import { clockFeasibility, printClockBounds } from "./clockFeasibility";
import { auditWindows, printWindows } from "./forwardAudit";
import { latencyShapeAudit, printLatencyShape } from "./latencyShape";
import { lengthStudy, printLengthStudy } from "./lengthTransfer";
import { kpoolHoldout, matrixExperiments, showMatrices } from "./matmulTransfer";
import { pairedInputs, type Scenario, scenarios } from "./pairedInputs";
import {
  printProfileTransfer,
  printSparseTransfer,
  profileTransfer,
  sparseTransfer,
} from "./profileTransfer";

function benchmark(useProxies: boolean, scenario: Scenario, matrices = false) {
  const rows = [];
  for (const { arms, key, plan, limits, input, c, n, jobs, mode, stagger, weightRevision } of pairedInputs(
    corpus,
    useProxies,
    scenario,
  )) {
    const r = replayOperators(
      plan,
      limits,
      jobs,
      c,
      mode,
      matrices ? operatorClock(plan, mode, undefined, smallInt8Proxy) : undefined,
    );
    const estimate = { ttftMs: r.ttftMs.p50, tpotMs: r.tpotMs!.p50, outputTps: r.outputPerSecond };
    for (const { id, actual, cards } of arms) {
      const errors = percentageError(estimate, actual);
      rows.push({
        key,
        id,
        input,
        c,
        n,
        estimate,
        mode,
        stagger,
        weightRevision,
        meanQueueMs: r.queueMs.mean,
        medianQueueMs: r.queueMs.p50,
        outputPerCard: r.outputPerCard,
        actual,
        actualPerCard: actual.outputTps / cards,
        errors,
        pass: withinLimit(errors),
        stageMs: r.stageMs,
        basisMs: r.basisMs,
        steps: r.steps,
        ...(r.graph ? { graph: r.graph } : {}),
      });
    }
  }
  return rows;
}
function report(rows: ReturnType<typeof benchmark>) {
  if (!rows.length) throw Error("缺少回测数据");
  const errors = rows.map((r) => r.errors);
  const values = (key: keyof (typeof errors)[number]) => errors.map((e) => e[key]);
  const aggregate = (x: number[]) => ({
    mean: x.reduce((s, t) => s + t, 0) / x.length,
    worst: Math.max(...x),
  });
  return {
    n: rows.length,
    ttft: aggregate(values("ttftMs")),
    tpot: aggregate(values("tpotMs")),
    perCard: aggregate(values("outputTps")),
    joint: rows.filter((r) => r.pass).length,
  };
}

function experiment(useProxies: boolean, scenario: Scenario, matrices = false) {
  const rows = benchmark(useProxies, scenario, matrices);
  const groups = Object.fromEntries(
    ["all", "qwen", "glm", "8192", "131072"].map((key) => [
      key,
      report(rows.filter((r) => key === "all" || r.key === key || String(r.input) === key)),
    ]),
  );
  return { scenario, groups, rows };
}

function main() {
  const { values } = parseArgs({
    options: {
      json: { type: "boolean" },
      "no-proxies": { type: "boolean" },
      shape: { type: "boolean" },
      sensitivity: { type: "boolean" },
      transfer: { type: "boolean" },
      profiles: { type: "boolean" },
      matrices: { type: "boolean" },
      windows: { type: "boolean" },
      sparse: { type: "boolean" },
      "time-bounds": { type: "boolean" },
    },
  });
  if (values.windows) {
    if (Object.keys(values).some((k) => k !== "windows" && k !== "json"))
      throw Error("--windows 仅与 --json 一起使用");
    const result = auditWindows();
    if (values.json) console.log(JSON.stringify(result, null, 2));
    else printWindows(result);
    return;
  }
  const useProxies = !values["no-proxies"];
  if (values.shape) {
    if (Object.keys(values).some((k) => !["shape", "json", "no-proxies"].includes(k)))
      throw Error("--shape 仅与 --json、--no-proxies 一起使用");
    const audit = latencyShapeAudit(corpus, useProxies);
    if (values.json)
      console.log(
        JSON.stringify(
          {
            kernelRevision,
            useProxies,
            source: corpus.sources["22911"],
            usesObservedThroughput: true,
            audit,
          },
          null,
          2,
        ),
      );
    else printLatencyShape(audit);
    return;
  }
  if (values.matrices) {
    if (
      !useProxies ||
      values["time-bounds"] ||
      values.sparse ||
      values.sensitivity ||
      values.transfer ||
      values.profiles
    )
      throw Error("--matrices 仅可与 --json 一起使用");
    const studies = matrixExperiments(),
      projection = kpoolHoldout();
    const deployments = (["reference", "publicWeights"] as const).flatMap((scenario) =>
      [false, true].map((proxy) => ({ proxy, ...experiment(true, scenario, proxy) })),
    );
    if (values.json)
      console.log(JSON.stringify({ kernelRevision, studies, deployments, projection }, null, 2));
    else {
      showMatrices(studies);
      console.log(
        "GLM KPool · 仅 BF16 矩阵乘合计变化 μs，实测",
        projection.prior.observedMatmulDeltaUs.toFixed(2),
        "估计",
        projection.delta.toFixed(2),
        "偏差 %",
        projection.errorPercent.toFixed(2),
      );
      console.log("#22911 · 只对动态 INT8 NZ 的缺失形状启用相邻估计。服务误差按 40 条记录计算。");
      console.table(
        deployments.map(({ proxy, scenario, groups }) => {
          const s = groups.all!;
          return {
            条件: scenario,
            邻近估计: proxy,
            "TTFT %": s.ttft.mean.toFixed(2),
            "TPOT %": s.tpot.mean.toFixed(2),
            "每卡输出 %": s.perCard.mean.toFixed(2),
            通过: s.joint,
          };
        }),
      );
    }
    return;
  }
  if (values["time-bounds"]) {
    if (values.sparse || values.profiles || values.sensitivity || values.transfer)
      throw Error("--time-bounds 请单独运行");
    const result = clockFeasibility(corpus, useProxies);
    if (values.json) console.log(JSON.stringify({ ...result, kernelRevision }, null, 2));
    else printClockBounds(result);
    return;
  }
  if (values.sparse) {
    if (values.sensitivity || values.transfer || values.profiles || !useProxies)
      throw Error("--sparse 仅与 --json 一起使用");
    const result = sparseTransfer(corpus);
    if (values.json) console.log(JSON.stringify({ ...result, kernelRevision }, null, 2));
    else printSparseTransfer(result);
    return;
  }
  if (values.profiles) {
    if (values.sensitivity || values.transfer)
      throw Error("--profiles、--transfer 与 --sensitivity 需分别运行");
    const result = profileTransfer(corpus, useProxies);
    if (values.json) console.log(JSON.stringify({ ...result, kernelRevision }, null, 2));
    else printProfileTransfer(result);
    return;
  }
  const { groups, rows } = experiment(useProxies, "reference");
  const others = values.sensitivity ? scenarios.slice(1).map((key) => experiment(useProxies, key)) : [];
  if (values.transfer) {
    if (values.sensitivity) throw Error("--transfer 与 --sensitivity 需分别运行");
    const data = lengthStudy(
      corpus,
      rows.map(({ id, c, estimate }) => ({ id, c, estimate })),
    );
    if (values.json) console.log(JSON.stringify({ ...data, kernelRevision, useProxies }, null, 2));
    else printLengthStudy(data);
    return;
  }
  if (values.json)
    console.log(
      JSON.stringify(
        {
          kernelRevision,
          useProxies: !values["no-proxies"],
          source: corpus.sources["22911"],
          groups,
          rows,
          scenario: "reference",
          others,
        },
        null,
        2,
      ),
    );
  else
    for (const { scenario, groups: result } of [{ scenario: "reference", groups }, ...others])
      for (const [key, g] of Object.entries(result)) {
        console.log(
          scenario,
          key,
          g.n,
          "MAPE TTFT / TPOT / 每物理卡输出",
          [g.ttft, g.tpot, g.perCard].map((t) => t.mean.toFixed(2)).join(" / "),
          "三项 ≤3%",
          g.joint,
        );
      }
}

main();
