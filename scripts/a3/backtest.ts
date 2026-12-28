import { readFileSync } from "node:fs";
import { evaluateDeployPlan } from "../../src/sim/modelspec/deployCalculator";
import { type BenchmarkSeries, outputPerCard, validateBenchmarks } from "../../src/sim/pareto/a3/benchmarks";
import coder from "../../src/sim/pareto/a3/calibrationFixtures/Qwen3-Coder-30B-A3B-Instruct.config.json";
import { type A3Scenario, predictA3 } from "../../src/sim/pareto/a3/predict";
import raw from "../../src/sim/pareto/a3/public.json";
import { evaluateColocatedPhysics } from "../../src/sim/pareto/latencyPhysics";
import type { MeasuredHistoricalVersion } from "../../src/sim/rules/types";
import { resolveHistoricalReplayVersion } from "../../src/sim/rules/versionNormalization";

const HISTORICAL_MEASURED_VERSION: MeasuredHistoricalVersion = "v0.30.0";

const data = validateBenchmarks(raw);
const ids = {
  coderTP4: "coder-low",
  coderTP1: "coder-single",
  coderLong: "coder-long",
  dense1: "sgl-qwen-39",
  dense64: "sgl-qwen-40",
  moe1: "sgl-qwen-41",
  moe160: "sgl-qwen-42",
};
function scenario(s: BenchmarkSeries): A3Scenario {
  const tp = s.deployment.mixed?.tp;
  const p = s.points[0]!;
  if (
    s.platform !== "A3" ||
    s.quant !== "W8A8" ||
    s.statistic !== "mean" ||
    s.window !== "full" ||
    s.points.length !== 1 ||
    !s.input ||
    !s.output ||
    s.inputKind !== "fixed" ||
    !p.requests ||
    !(tp === 1 || tp === 2 || tp === 4) ||
    !(s.model === "Qwen3-8B" || s.model === "Qwen3-30B-A3B" || s.model === "Qwen3-Coder-30B-A3B-Instruct")
  )
    throw Error("回测工况不匹配 " + s.id);
  const steps = s.deployment.mixed!.draft;
  return {
    model: s.model,
    tp,
    expertParallel: !!s.deployment.mixed!.ep,
    inputTokens: s.input,
    outputTokens: s.output,
    concurrency: p.concurrency,
    requests: p.requests,
    prefillBudget: s.model === "Qwen3-30B-A3B" ? 35000 : 16384,
    ...(steps ? { eagle: { steps, emitted: 2 } } : {}),
  };
}
const sources = Object.fromEntries(
  Object.entries(ids).map(([name, id]) => {
    const row = data.series.find((s) => s.id === id);
    if (!row) throw Error("缺少实测 " + id);
    return [name, row];
  }),
);
const cases = Object.fromEntries(Object.entries(sources).map(([name, s]) => [name, scenario(s)]));

// Compare the workbench only on ordinary vLLM workloads. Its estimates are steady-state.
function workbench(s: A3Scenario, matchRequest = false) {
  const long = s.inputTokens === 8192;
  const plan = evaluateDeployPlan({
    model: coder,
    cardId: "a3-die64g",
    version: resolveHistoricalReplayVersion(HISTORICAL_MEASURED_VERSION),
    weightPrecision: "w8a8_dynamic",
    tpSize: s.tp,
    enableEp: s.expertParallel,
    weightNzMode: 2,
    gpuMemoryUtilization: 0.95,
    maxModelLen: matchRequest ? s.inputTokens + s.outputTokens : long ? 131072 : 37364,
    maxNumSeqs: long ? 14 : 100,
    maxNumBatchedTokens: s.prefillBudget,
    cudagraphMode: "FULL_DECODE_ONLY",
    decodeBatchSize: s.concurrency,
    prefillTokens: s.inputTokens,
    decodeContextLen: s.inputTokens + Math.floor(s.outputTokens / 2),
  });
  const metrics = evaluateColocatedPhysics({
    plan,
    replicaCount: 1,
    concurrency: s.concurrency,
    inputLen: s.inputTokens,
    outputLen: s.outputTokens,
    cardsPerNode: 16,
  });
  return {
    ttftMs: metrics.estimatedTtftMs,
    tpotMs: metrics.estimatedTpotMs,
    outputPerCard: metrics.throughputPerCardTokPerSec,
    capacity: plan.fourQuestions.q2Capacity.maxConcurrencyPoint,
  };
}

function backtest(emitted?: number, transfer = false) {
  const rows = Object.entries(cases).flatMap(([name, s]) => {
    if (transfer && name !== "coderLong" && name !== "coderTP4") return [];
    if (emitted !== undefined && !s.eagle) return [];
    const input = emitted !== undefined && s.eagle ? { ...s, eagle: { ...s.eagle, emitted } } : s;
    const from = transfer ? (name === "coderLong" ? "coderTP4" : "coderLong") : undefined;
    const p = predictA3(
      input,
      from
        ? {
            scenario: cases[from]!,
            ttftMs: sources[from]!.points[0]!.ttftMs,
            tpotMs: sources[from]!.points[0]!.tpotMs,
          }
        : undefined,
    );
    const series = sources[name]!;
    const observed = series.points[0]!;
    const { ttftMs, tpotMs, outputTps } = observed;
    const measured = {
      ttftMs,
      tpotMs,
      outputPerSecond: outputTps,
      outputPerCard: outputPerCard(series, observed),
    };
    const error = (key: keyof typeof measured) => 100 * (p[key] / measured[key]! - 1);
    return [
      {
        name,
        seriesId: series.id,
        url: data.sources[series.source]!.url,
        cardBasis: series.cardBasis,
        from,
        input,
        predicted: p,
        measured,
        workbench: s.eagle || transfer ? undefined : workbench(s),
        workbenchAtRequestLength: s.eagle || transfer ? undefined : workbench(s, true),
        errorPct: {
          ttftMs: error("ttftMs"),
          tpotMs: error("tpotMs"),
          outputPerSecond: error("outputPerSecond"),
          outputPerCard: measured.outputPerCard === null ? null : error("outputPerCard"),
        },
      },
    ];
  });
  function summary(group: typeof rows) {
    const mape = (key: keyof (typeof rows)[number]["errorPct"]) => {
      const values = group.flatMap((r) => (r.errorPct[key] === null ? [] : [Math.abs(r.errorPct[key])]));
      return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    };
    return {
      n: group.length,
      ttftMs: mape("ttftMs"),
      tpotMs: mape("tpotMs"),
      outputPerSecond: mape("outputPerSecond"),
      reportedCards: group.filter((r) => r.errorPct.outputPerCard !== null).length,
      outputPerCard: mape("outputPerCard"),
    };
  }
  const eagle = rows.filter((r) => r.input.eagle);
  const ordinary = rows.filter((r) => !r.input.eagle);
  return {
    rows,
    mapePct: {
      ordinary: ordinary.length ? summary(ordinary) : undefined,
      eagle: eagle.length ? summary(eagle) : undefined,
      all: summary(rows),
    },
  };
}

const file = process.argv[2];
if (file && file !== "--json") {
  const { anchor, ...scenario } = JSON.parse(readFileSync(file, "utf8"));
  console.log(JSON.stringify(predictA3(scenario, anchor), null, 2));
} else {
  const result = backtest();
  const transfer = backtest(undefined, true);
  const sensitivity = [1, 2, 3].map((emitted) => ({ emitted, ...backtest(emitted).mapePct.eagle }));
  if (file === "--json") console.log(JSON.stringify({ ...result, sensitivity, transfer }, null, 2));
  else {
    const short = (value: number) => value.toFixed(2);
    console.log("Predicted / measured (signed error), output tok/s per allocated physical card");
    const print = (rows: typeof result.rows) =>
      console.table(
        rows.map(({ name, predicted, measured, errorPct }) => {
          const pair = (key: keyof typeof measured) =>
            measured[key] === null
              ? "n/a"
              : `${short(predicted[key])} / ${short(measured[key]!)} (${errorPct[key]!.toFixed(1)}%)`;
          return {
            name,
            ttftMs: pair("ttftMs"),
            tpotMs: pair("tpotMs"),
            outputPerSecond: pair("outputPerSecond"),
            outputPerCard: pair("outputPerCard"),
          };
        }),
      );
    print(result.rows);
    console.log("MAPE (%)");
    console.table(result.mapePct);
    console.log("Workbench steady-state (vLLM only)");
    console.table(result.rows.filter((r) => r.workbench).map((r) => ({ name: r.name, ...r.workbench })));
    console.log("Workbench with maxModelLen = input + output");
    console.table(
      result.rows
        .filter((r) => r.workbenchAtRequestLength)
        .map((r) => ({ name: r.name, ...r.workbenchAtRequestLength })),
    );
    console.log("Two-way transfer, calibrated on the other TP4 workload");
    print(transfer.rows);
    console.log("EAGLE3 sensitivity, MAPE (%)");
    console.table(sensitivity);
  }
}
