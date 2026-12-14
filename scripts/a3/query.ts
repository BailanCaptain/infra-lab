import { parseArgs } from "node:util";
import { corpus } from "../../src/sim/pareto/a3/corpus";
import { availableStatistics, type CurveStatistic, queryCurve } from "../../src/sim/pareto/a3/curve";
import { measuredScale } from "../../src/sim/pareto/a3/measuredScale";
import { auditWindow } from "../../src/sim/pareto/a3/measurements";
import { observedPeers } from "../../src/sim/pareto/a3/observedPeers";
import { speculativeComparison } from "../../src/sim/pareto/a3/speculativeComparison";
import { compareArms } from "../../src/sim/pareto/a3/studies";

const usage = `pnpm -s perf:query list [关键词]
pnpm -s perf:query show <数据集>
pnpm -s perf:query at <曲线> <并发> [mean|p50|p90|p95|p99]
pnpm -s perf:query peers <曲线> <并发> [mean|p50|p90|p95|p99]
pnpm -s perf:query scale <曲线> <每副本并发> <P50|P95|P99> <TTFT ms> <TPOT ms> <QPS> <预留百分比> <节点上限> [packed|isolated]
pnpm -s perf:query compare <对照实验> <配置 A> <配置 B>
输出吞吐单位为 token/s。outputTps 表示服务总量，outputPerCard 按物理卡数折算，未披露时为空。时延单位为 ms。speculation 只核对已测的时长与接受长度，不能用于预测。stress 是逐档留出偏差对应的敏感范围，不能作为置信区间。`;

function query(args: string[]) {
  const [mode, id, a, b] = args;
  const studies = corpus.studies ?? [];
  const windows = corpus.windows ?? [];
  if (mode === "list" && args.length <= 2) {
    const filter = (x: { model: string; platform: string; id: string }) =>
      [x.model, x.platform, x.id].some((field) => field.toLowerCase().includes(id?.toLowerCase() ?? ""));
    return {
      curves: corpus.series.filter(filter).map((s) => ({
        id: s.id,
        model: s.model,
        platform: s.platform,
        source: s.source,
        variant: s.variant,
        input: s.input,
        inputKind: s.inputKind,
        output: s.output,
        cards: s.cards,
        stats: availableStatistics(s),
        concurrency: s.points.map((p) => p.concurrency),
      })),
      windows: windows
        .filter(filter)
        .map((w) => ({ id: w.id, model: w.model, scope: w.scope, source: w.source })),
      studies: studies
        .filter(filter)
        .map((s) => ({ id: s.id, model: s.model, platform: s.platform, arms: s.arms.map((x) => x.id) })),
    };
  }
  const series = corpus.series.find((s) => s.id === id),
    study = studies.find((x) => x.id === id);
  const report = windows.find((w) => w.id === id);
  const row = series ?? study ?? report;
  if (!row) throw Error("请先用 list 查询数据集名称");
  const source = corpus.sources[row.source]!;
  if (mode === "show" && args.length === 2)
    return { source, data: row, ...(report ? { audit: auditWindow(report.window) } : {}) };
  if (study && mode === "compare" && args.length === 4) {
    const { arms: _, ...details } = study;
    return { source, study: details, ...compareArms(study, a!, b!) };
  }
  if (series && mode === "peers" && a && /^\d+$/.test(a) && args.length <= 4) {
    const statistic = (b ?? series.statistic) as CurveStatistic;
    const result = observedPeers(corpus.series, series, Number(a), statistic);
    if (!result) throw Error("该并发和统计口径没有同负载、同物理卡数的对照实测");
    const sources = Object.fromEntries(
      [result.base, ...result.alternatives].map((s) => [s.source, corpus.sources[s.source]]),
    );
    return {
      sources,
      ...result,
      note: "比较整套方案。变化率按各项复测中位数计算，上下界取所有跨轮组合，不是置信区间。combinedOnly 表示只披露了双方合计请求数。",
    };
  }
  if (
    series &&
    mode === "scale" &&
    a &&
    /^\d+$/.test(a) &&
    (b === "P50" || b === "P95" || b === "P99") &&
    (args.length === 9 || args.length === 10)
  ) {
    const [, , , , first, next, qps, reserve, budget, packing = "packed"] = args;
    if (
      (packing !== "packed" && packing !== "isolated") ||
      ![first, next, qps, reserve, budget].every((v) => v && /^(?:\d+\.?\d*|\.\d+)$/.test(v))
    )
      throw Error(usage);
    const result = measuredScale(series, Number(a), {
      percentile: b,
      first: Number(first),
      next: Number(next),
      qps: Number(qps),
      reserve: Number(reserve),
      budget: Number(budget),
      isolated: packing === "isolated",
    });
    if (!result) throw Error("没有符合换算条件的原始实测，请检查报告、物理卡数与并发档位");
    const { points: _, ...conditions } = series;
    return {
      source,
      conditions,
      result,
      note: "按报告单副本负载线性复制。每轮独立判断分位和联合达标请求数，速率取各轮最小值。假设输出定长、线性样本分位与均匀分流。exact 表示逐条核对联合达标，其余为汇总推导。未验证多副本争用。",
    };
  }
  if (series && mode === "at" && a && /^\d+$/.test(a) && args.length <= 4) {
    const statistic = (b ?? series.statistic) as CurveStatistic;
    const { points: _, ...conditions } = series;
    return {
      source,
      conditions,
      statistic,
      concurrency: Number(a),
      result: queryCurve(series, Number(a), statistic),
      ...(statistic === "mean"
        ? { speculation: speculativeComparison(corpus.series, series, Number(a)) }
        : {}),
    };
  }
  throw Error(usage);
}

try {
  const { values, positionals } = parseArgs({
    options: { help: { type: "boolean", short: "h" } },
    allowPositionals: true,
  });
  if (values.help || !positionals.length) console.log(usage);
  else console.log(JSON.stringify(query(positionals), null, 2));
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
