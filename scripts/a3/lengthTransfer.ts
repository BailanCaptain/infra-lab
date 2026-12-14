import { isDeepStrictEqual } from "node:util";
import {
  type BenchmarkCorpus,
  type BenchmarkSeries,
  checkMetrics,
  type MetricVector,
} from "../../src/sim/pareto/a3/benchmarks";
import { percentageError, withinLimit } from "../../src/sim/pareto/a3/forecast";

// A retrospective experiment restricted to PR 22911, 8192 -> 131072
// prompt tokens, 256 generated tokens. Never exposed as a service promise.
const O = 256;
const factor = 16;
const span = (c: number, r: MetricVector) => (1000 * O * c) / r.outputTps;
const rate = (c: number, cycle: number) => (1000 * O * c) / cycle;
const metrics = ["ttftMs", "tpotMs", "outputTps"] as const;
type KernelPoint = { id: string; c: number; estimate: MetricVector };
type ShortInput = {
  dp: number;
  c: number;
  single: MetricVector;
  anchor: MetricVector;
  decodeDelta: number;
  longSingle?: MetricVector;
};
function score(id: string, c: number, cards: number, estimate: MetricVector, actual: MetricVector) {
  if (!checkMetrics(estimate) || !checkMetrics(actual) || !cards) throw Error("预测或测试数据不可用 " + id);
  const truth = { ttftMs: actual.ttftMs, tpotMs: actual.tpotMs, outputTps: actual.outputTps };
  const errors = percentageError(estimate, truth);
  return {
    id,
    c,
    cards,
    estimate,
    truth,
    perCard: { estimate: estimate.outputTps / cards, truth: actual.outputTps / cards },
    errors,
    pass: withinLimit(errors),
  };
}
type Scored = ReturnType<typeof score>;
function report(rows: Scored[]) {
  if (!rows.length) throw Error("缺少跨长度对照样本");
  return {
    n: rows.length,
    pass: rows.filter((r) => r.pass).length,
    mean: metrics.map((k) => rows.reduce((s, r) => s + r.errors[k], 0) / rows.length),
    worst: metrics.map((k) => Math.max(...rows.map((r) => r.errors[k]))),
    rows,
  };
}

/** Long C1, Cj and short C1 are the only inputs. A measured output
 * throughput can be converted to a full-window wall-time proxy.
 * We cannot add marginal quantiles as if they were means. */
export type ThreeAnchors = { shortTpot: number; firstMs: number; soloRate: number; otherRate: number };
export function predictLong(a: ThreeAnchors, other: 2 | 4, credit: boolean) {
  if (!Object.values(a).every((x) => Number.isFinite(x) && x > 0)) throw Error("无效的长请求校准点");
  const target = other === 2 ? 4 : 2;
  const base = (O * 1000) / a.soloRate;
  const slope = ((other * O * 1000) / a.otherRate - base) / (other - 1);
  if (!(slope > 0 && base > a.firstMs)) throw Error("周期斜率或首请求时延不适用");
  const delta = (target - 1) * slope;
  const cycle = base + delta;
  // Test the assumption of half the marginal work ahead of the
  // median request, capped at one additional long prompt.
  const wait = Math.min(delta / 2, a.firstMs);
  const ttftMs = a.firstMs + wait;
  const competing = (delta - wait) / a.firstMs;
  // A prefill step that also emits a token replaces a decode-only
  // step. Its incremental cost may already be in the measured slope.
  // This is why we also report the same estimate without the credit.
  const replacement = credit ? competing * factor * a.shortTpot : 0;
  const tpotMs = (cycle - ttftMs - replacement) / (O - 1);
  const estimate = { ttftMs, tpotMs, outputTps: rate(target, cycle) };
  if (!checkMetrics(estimate)) throw Error("假设下无法得到正的时延或吞吐");
  return estimate;
}

export function shortTransfer(
  { dp, c, single, anchor, decodeDelta, longSingle }: ShortInput,
  method: "linear" | "burst" | "capped",
): MetricVector {
  if (
    ![1, 2, 4].includes(c) ||
    ![1, 2].includes(dp) ||
    !checkMetrics(single) ||
    !checkMetrics(anchor) ||
    !Number.isFinite(decodeDelta)
  )
    throw Error("短请求迁移参数无效");
  const first = longSingle?.ttftMs ?? single.ttftMs * factor;
  if (method === "linear") {
    const ttftMs = anchor.ttftMs * factor;
    return { ttftMs, tpotMs: anchor.tpotMs, outputTps: rate(c, span(c, anchor) + ttftMs - anchor.ttftMs) };
  }
  const decode = longSingle?.tpotMs ?? single.tpotMs + decodeDelta;
  const rivals = (c - 1) / dp;
  const cycle = first * (1 + rivals) + (O - 1) * decode;
  const ttftMs = first * (1 + (method === "capped" ? Math.min(1, rivals / 2) : rivals / 2));
  return {
    ttftMs,
    tpotMs: c <= dp ? anchor.tpotMs - single.tpotMs + decode : (cycle - ttftMs) / (O - 1),
    outputTps: rate(c, cycle),
  };
}
function stress(a: ThreeAnchors, other: 2 | 4, actual: MetricVector, radius: number | "rounding") {
  const err = { ttftMs: 0, tpotMs: 0, outputTps: 0 };
  // Test discrete corners, not a probabilistic or continuous guarantee.
  for (let mask = 0; mask < 16; mask++) {
    const delta = (x: number, i: number) =>
      x + ((mask >> i) & 1 ? 1 : -1) * (radius === "rounding" ? 0.005 : radius * x);
    const estimate = predictLong(
      {
        shortTpot: delta(a.shortTpot, 0),
        firstMs: delta(a.firstMs, 1),
        soloRate: delta(a.soloRate, 2),
        otherRate: delta(a.otherRate, 3),
      },
      other,
      true,
    );
    const errors = percentageError(estimate, actual);
    for (const k of metrics) err[k] = Math.max(err[k], errors[k]);
  }
  return { radius, errors: err, pass: withinLimit(err) };
}
function at(series: BenchmarkSeries, c: number) {
  const matches = series.points.filter((p) => p.concurrency === c);
  if (matches.length !== 1) throw Error("并发档缺失或重复 " + series.id + " C" + c);
  return matches[0]!;
}
function sameTest(item: BenchmarkSeries) {
  const {
    source,
    platform,
    model,
    engine,
    core,
    revision,
    variant,
    quant,
    cards,
    cardBasis,
    deployment,
    launch,
    prefix,
    prefixHit,
    sharedPrefix,
    window,
    statistic,
    inputKind,
    output,
  } = item;
  return {
    source,
    platform,
    model,
    engine,
    core,
    revision,
    variant,
    quant,
    cards,
    cardBasis,
    deployment,
    launch,
    prefix,
    prefixHit,
    sharedPrefix,
    window,
    statistic,
    inputKind,
    output,
  };
}
function pairs(database: BenchmarkCorpus, platform: "A3" | "950DT") {
  const family = database.series.filter((s) => s.platform === platform && s.source === "22911");
  const longRuns = family.filter((s) => s.input === 131072);
  if (longRuns.length !== (platform === "A3" ? 4 : 10)) throw Error("长请求测试范围变化 " + platform);
  return longRuns.map((long) => {
    const short = family.filter((s) => s.input === 8192 && isDeepStrictEqual(sameTest(s), sameTest(long)));
    if (
      long.inputKind !== "fixed" ||
      long.window !== "full" ||
      long.output !== O ||
      long.statistic !== "p50" ||
      !long.cards ||
      !long.deployment.mixed?.dp ||
      short.length !== 1 ||
      !long.revision
    )
      throw Error("两档输入条件未对齐 " + long.id);
    return { long, short: short[0]!, cards: long.cards, dp: long.deployment.mixed.dp };
  });
}

export function probeLong(database: BenchmarkCorpus, platform: "A3" | "950DT", other: 2 | 4) {
  const c = other === 2 ? 4 : 2;
  const rows = pairs(database, platform).map(({ long, short, cards }) => {
    const solo = at(long, 1);
    const a = {
      shortTpot: at(short, 1).tpotMs,
      firstMs: solo.ttftMs,
      soloRate: solo.outputTps,
      otherRate: at(long, other).outputTps,
    };
    const estimate = predictLong(a, other, true);
    const control = predictLong(a, other, false);
    const truth = at(long, c);
    return {
      ...score(long.id, c, cards, estimate, truth),
      anchors: a,
      shortId: short.id,
      control: score(long.id, c, cards, control, truth),
      stress: (["rounding", 0.001, 0.005, 0.01, 0.03] as const).map((radius) =>
        stress(a, other, truth, radius),
      ),
    };
  });
  return {
    platform,
    target: c,
    anchors: [
      [8192, 1],
      [131072, 1],
      [131072, other],
    ],
    corrected: report(rows),
    control: report(rows.map((r) => r.control)),
    cornerChecks: rows[0]!.stress.map(({ radius }, i) => ({
      radius,
      pass: rows.filter((r) => r.stress[i]!.pass).length,
      worst: Math.max(...rows.flatMap((r) => Object.values(r.stress[i]!.errors))),
    })),
  };
}

export function lengthStudy(database: BenchmarkCorpus, kernels: readonly KernelPoint[]) {
  const runs = pairs(database, "A3");
  const kernel = (id: string, c: number) => {
    const matched = kernels.filter((p) => p.c === c && p.id === id);
    if (matched.length !== 1 || !checkMetrics(matched[0]!.estimate)) throw Error("算子对照未就绪 " + id);
    return matched[0]!.estimate;
  };
  const direct = [
    "operator",
    "linear",
    "ratio",
    "delta",
    "burst",
    "capped",
    "burstKnown",
    "cappedKnown",
  ] as const;
  const studies = direct.map((method) => {
    const known = method === "burstKnown" || method === "cappedKnown";
    const rows = runs.flatMap(({ short, long, dp, cards }) => {
      const single = at(short, 1);
      const decodeDelta = kernel(long.id, 1).tpotMs - kernel(short.id, 1).tpotMs;
      return (known ? [2, 4] : [1, 2, 4]).map((c) => {
        const anchor = at(short, c);
        const x = kernel(short.id, c),
          y = kernel(long.id, c);
        // The clock supplies only model estimates, never a measured target.
        function estimate() {
          if (method === "operator") return y;
          if (method === "ratio")
            return {
              ttftMs: (anchor.ttftMs * y.ttftMs) / x.ttftMs,
              tpotMs: (anchor.tpotMs * y.tpotMs) / x.tpotMs,
              outputTps: (anchor.outputTps * y.outputTps) / x.outputTps,
            };
          if (method === "delta")
            return {
              ttftMs: anchor.ttftMs + y.ttftMs - x.ttftMs,
              tpotMs: anchor.tpotMs + y.tpotMs - x.tpotMs,
              outputTps: rate(c, span(c, anchor) + span(c, y) - span(c, x)),
            };
          return shortTransfer(
            { dp, c, anchor, single, decodeDelta, ...(known ? { longSingle: at(long, 1) } : {}) },
            method === "burstKnown" ? "burst" : method === "cappedKnown" ? "capped" : method,
          );
        }
        const result = estimate();
        return score(long.id, c, cards, result, at(long, c));
      });
    });
    return { method, knownLong: known, ...report(rows) };
  });
  return {
    source: database.sources["22911"],
    retrospective: true,
    studies,
    comparisons: (["A3", "950DT"] as const).flatMap((platform) =>
      ([2, 4] as const).map((other) => probeLong(database, platform, other)),
    ),
  };
}
export function printLengthStudy(data: ReturnType<typeof lengthStudy>) {
  const fmt = (xs: number[]) => xs.map((x) => x.toFixed(2)).join("/");
  const label = (x: ReturnType<typeof report>) =>
    fmt(x.mean) + "  最坏 " + fmt(x.worst) + "  联合 " + x.pass + "/" + x.n;
  console.log("回顾实验，P50 TTFT / P50 TPOT / 每物理卡输出 MAPE (%)。同一负载的两版成对计数。");
  for (const r of data.studies)
    console.log(r.knownLong ? "含 128K C1" : "未使用 128K 实测", r.method, label(r));
  for (const r of data.comparisons) {
    console.log(r.platform, "8K C1 + 128K C1 和 C" + r.anchors[2]![1], "→ 128K C" + r.target);
    console.log("  不扣重叠", label(r.control));
    console.log("  扣除混合步", label(r.corrected));
    for (const c of r.cornerChecks)
      console.log(
        "  16 种扰动",
        c.radius === "rounding" ? "末位半单位" : 100 * c.radius + "%",
        "全部通过",
        c.pass + "/" + r.corrected.n,
        "最大误差",
        c.worst.toFixed(2) + "%",
      );
  }
}
