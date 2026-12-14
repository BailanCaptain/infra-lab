import { describe, expect, it } from "vitest";
import {
  meanWindow,
  outputPerCard,
  totalRanks,
  validateBenchmarks,
} from "../../src/sim/pareto/a3/benchmarks";
import { queryCurve } from "../../src/sim/pareto/a3/curve";
import { estimateFromAnchors, percentageError, withinLimit } from "../../src/sim/pareto/a3/forecast";
import raw from "../../src/sim/pareto/a3/public.json";
import { compareArms } from "../../src/sim/pareto/a3/studies";
import { extractArticle } from "./benchmarkArticles";
import {
  anchorSets,
  outputRepeatability,
  relatedVariant,
  releaseGate,
  repeatability,
  summarize,
  summarizeByLoad,
  transitionEstimate,
  validateP95,
  validateSweep,
} from "./holdout";
import { sourceBody, sources } from "./publicBenchmarks";

const data = validateBenchmarks(raw);
const primary = data.series.filter((s) => s.platform === "A3" && s.input === 8192 && s.source === "22911");
const curve = (id: string) => data.series.find((s) => s.id === id)!;

describe("pinned Ascend serving measurements", () => {
  it("keeps offered rate, client limit, token hit rate and the two latency quantiles separate", () => {
    const pmu = data.series.filter((s) => s.source === "22728");
    expect(pmu).toHaveLength(18);
    expect(pmu.every((s) => s.points.length === 1 && s.cards === null && s.statistic === "p95")).toBe(true);
    const hi = curve("qwen35-pmu-2-3503-8");
    expect(hi.prefixHit).toBeCloseTo(0.3289, 6);
    expect(hi.points[0]).toMatchObject({
      clientLimit: 80,
      concurrency: 72,
      requests: 72,
      requestRate: 8,
      ttftMs: 4994.4,
      tpotMs: 110.6,
      outputTps: 126.38,
    });
    expect(hi.points[0]!.actualConcurrency).toBeUndefined();
    expect(curve("qwen35-pmu-0-7003-3").points[0]).toMatchObject({
      clientLimit: 50,
      concurrency: 50,
      requestRate: 3,
      ttftMs: 815.8,
      outputTps: 5.92,
    });
    expect(curve("qwen35-pmu128-patch")).toMatchObject({
      cards: null,
      sharedPrefix: 0.65,
      prefixHit: 0.625,
      points: [{ ttftMs: 3228.2, tpotMs: 176, outputTps: 263.89 }],
    });
    const z = curve("qwen35-pd-z-packed");
    expect(z).toMatchObject({
      cards: 8,
      window: "steady",
      points: [{ ttftMs: 1452.7, tpotMs: 20.3, outputTps: 3036.02, requests: 580, steadyRequests: 522 }],
    });
    const invalid = (s: typeof z, extra: Record<string, number>) => () =>
      validateBenchmarks({ ...data, series: [{ ...s, points: [{ ...s.points[0]!, ...extra }] }] });
    expect(invalid(hi, { concurrency: 71 })).toThrow("发送上限");
    expect(invalid(z, { steadyRequests: 581 })).toThrow("稳态请求数");
    expect(invalid(hi, { steadyRequests: 1 })).toThrow("稳态请求数");
  });
  it("tolerates only SGLang CI badge refreshes without masking evidence edits", () => {
    const url = sources["52107"]!.url;
    const slot = "Latest PR Test (Base): <!-- slot:pr-test:start -->Run #123<!-- slot:pr-test:end -->";
    const body = "| 521 | 38 |\n" + slot + "\nrecipe";
    const canonical = sourceBody(url, body);
    expect(canonical.split("\n")).toHaveLength(3);
    expect(sourceBody(url, body.replace("123", "124").replaceAll("\n", "\r\n"))).toBe(canonical);
    for (const edit of [
      ["123", "123\n"],
      ["521", "512"],
      ["recipe", "new"],
      ["Base", "Custom"],
      ["123", "<!-- -->"],
    ])
      expect(sourceBody(url, body.replace(edit[0]!, edit[1]!))).not.toBe(canonical);
    expect(sourceBody(sources["22911"]!.url, body)).toBe(body);
  });
  it("tracks all sources and avoids cross-platform pooling even for identically named models", () => {
    expect(data.sources).toEqual(sources);
    expect(data.series.filter((s) => s.platform === "A3").flatMap((s) => s.points)).toHaveLength(331);
    expect(data.series.filter((s) => s.platform === "910B4-1").flatMap((s) => s.points)).toHaveLength(270);
    expect(data.series.filter((s) => s.platform === "910B2C").flatMap((s) => s.points)).toHaveLength(11);
    expect(data.series.filter((s) => s.platform === "950DT").flatMap((s) => s.points)).toHaveLength(100);
    expect(data.series.filter((s) => s.platform === "A2").flatMap((s) => s.points)).toHaveLength(32);
    expect(primary).toHaveLength(4);
    for (const s of primary)
      expect(relatedVariant(data, s)).toMatchObject({ model: s.model, quant: s.quant, platform: "A3" });
    const q = curve("qwen-base-8k");
    expect(relatedVariant(data, { ...q, core: "unrelated" })).toBeUndefined();
    expect(relatedVariant(data, { ...q, prefix: "primed" })).toBeUndefined();
    expect(relatedVariant(data, { ...q, quant: "W8A8" })).toBeUndefined();
    expect(relatedVariant(data, curve("flashnext-42"))).toBeUndefined();
  });
  it("normalizes milliseconds, service totals and physical boards only where documented", () => {
    const glm = curve("glm53-hisparse");
    expect(totalRanks(glm.deployment)).toBe(32);
    const p = glm.points.at(-1)!;
    expect(p).toMatchObject({
      concurrency: 64,
      requests: 128,
      ttftMs: 7640,
      tpotMs: 47.6,
      outputTps: 1035.88,
    });
    expect(outputPerCard(glm, p)).toBeCloseTo(64.7425);
    expect(curve("glm52-acs-a3-8").points[0]).toMatchObject({
      ttftMs: 3381,
      tpotMs: 20.95,
      outputTps: 44.18,
    });
    const q = curve("qwen38-qmm");
    expect(outputPerCard(q, q.points[0]!)).toBeNull();
    expect(curve("ds4-xllm-dspark").points[0]).toMatchObject({
      concurrency: 1,
      ttftMs: 1239.7,
      tpotMs: 10.6,
      outputTps: 84.71,
    });
    expect(curve("flashnext-44-1").points[0]).toMatchObject({
      concurrency: 164,
      actualConcurrency: 45.3,
      requestRate: 2.0733,
      ttftMs: 6825,
      outputTps: 1891.54,
    });
  });
  it("rejects overlapping measurements, impossible per-card denominators, quantiles and invalid values", () => {
    const g = curve("glm-base-8k");
    for (const patch of [
      { cards: 7 },
      { points: [g.points[0], g.points[0]] },
      { points: [{ ...g.points[0], ttftMs: 0 }] },
      { points: [{ ...g.points[0], p95: { ttftMs: 0.1, tpotMs: 100 } }] },
    ]) {
      expect(() => validateBenchmarks({ ...data, series: [{ ...g, ...patch }] })).toThrow();
    }
  });
});

describe("hidden-load tests", () => {
  it("reproduces the existing 5+2 experiment with no direct or adjacent-run leakage", () => {
    const fixed = primary.flatMap((s) => validateSweep(data, s, 5, "fixed", "hybrid"));
    const result = summarize(fixed)!;
    expect(result).toMatchObject({ pass: 4, rows: 8 });
    expect(result.ttftMs.mean).toBeCloseTo(3.93, 2);
    expect(result.tpotMs.mean).toBeCloseTo(2.12, 2);
    expect(result.outputTps.mean).toBeCloseTo(1.97, 2);
    const all = summarize(primary.flatMap((s) => validateSweep(data, s, 5, "all", "hybrid")))!;
    expect(all).toMatchObject({ pass: 20, rows: 80, targets: 20, robust: 1 });
    for (const row of fixed) {
      expect(row.supplement).toBeUndefined();
      expect(row.anchors).not.toContain(row.target);
      const s = curve(row.id);
      const perturbed = {
        ...s,
        points: s.points.map((p) =>
          p.concurrency === row.target ? { ...p, ttftMs: p.ttftMs * 13, tpotMs: 1000, outputTps: 1 } : p,
        ),
      };
      const alter = validateSweep(
        { schema: 1, series: [perturbed], sources: {} },
        perturbed,
        5,
        "fixed",
        "hybrid",
      ).find((r) => r.target === row.target);
      expect(alter?.estimate).toEqual(row.estimate);
    }
  });
  it("rejects unbracketed, duplicate, invalid and already measured targets", () => {
    const s = curve("glm-base-8k"),
      anchors = s.points.filter((p) => [1, 4, 8].includes(p.concurrency));
    const scenario = { output: 256, dp: 1 };
    for (const target of [-1, 0, 1, 4, 8, 9, 2.3])
      expect(estimateFromAnchors(anchors, target, scenario)).toBeUndefined();
    expect(estimateFromAnchors([...anchors, anchors[0]!], 2, scenario)).toBeUndefined();
    expect(estimateFromAnchors(anchors, 2, scenario, "residual")).toBeUndefined();
    expect(anchorSets([4, 2, 1], 3, "all")).toEqual([]);
    expect(anchorSets([1, 2, 2, 4], 3, "all")).toEqual([]);
    expect(() => percentageError({ ...anchors[0]!, ttftMs: 0 }, anchors[1]!)).toThrow();
    expect(withinLimit({ ttftMs: 3, tpotMs: 3, outputTps: 3.001 })).toBe(false);
  });
  it("does not count repeats as held-out tasks and reports intrinsic spread", () => {
    expect(validateSweep(data, curve("flashnext-42"), 3, "fixed", "hybrid")).toEqual([]);
    const floor = repeatability(data);
    expect(floor.find((r) => r.id === "flashnext-42")?.errors.tpotMs).toBeCloseTo(3.49);
    expect(floor.find((r) => r.id === "flashnext-46")?.errors.ttftMs).toBeCloseTo(4.58);
  });
});
it("does not multiply SGLang attention DP twice and checks P+D and per-board denominators", () => {
  const arm = curve("sgl-eplb-on");
  expect(totalRanks(arm.deployment)).toBe(32);
  expect(arm).toMatchObject({
    cards: 16,
    window: "steady",
    points: [{ ttftMs: 25630, tpotMs: 10.52, outputTps: 3627.05 }],
  });
  expect(outputPerCard(arm, arm.points[0]!)).toBeCloseTo(226.69, 2);
  expect(curve("sgl-qsa-40")).toMatchObject({
    cards: 8,
    quant: "unreported",
    points: [{ outputTps: 395.47 }],
  });
  expect(curve("coder-low").cards).toBeNull();
  expect(curve("sgl-qwen-40")).toMatchObject({ cards: 1, points: [{ ttftMs: 4578.23, outputTps: 1778.4 }] });
  expect(() =>
    validateBenchmarks({
      ...data,
      series: [{ ...arm, deployment: { mixed: { ranks: 32, tp: 16, attentionDp: 6 } } }],
    }),
  ).toThrow("Attention DP");
  expect(outputRepeatability(data).map((s) => s.worstFloor)).toEqual([
    (100 * (222.12 - 200.12)) / (222.12 + 200.12),
    (100 * (285.74 - 258.9)) / (285.74 + 258.9),
    (100 * (282.51 - 253.82)) / (282.51 + 253.82),
  ]);
});
it("checks every calibration budget, reports per-card predictions and keeps P95 out of the P50 test", () => {
  const gate = releaseGate(data);
  expect(gate.passed).toBe(false);
  expect(gate.budgets.map((b) => b.historical?.rows)).toEqual([92, 123, 80]);
  expect(gate.budgets.map((b) => b.summary?.rows)).toEqual([86, 123, 80]);
  expect(gate.budgets.map((b) => b.diagnosticOnly?.rows ?? 0)).toEqual([6, 0, 0]);
  const loose = releaseGate({ ...data, series: data.series.filter((s) => s.inputKind === "mean") });
  expect(loose.budgets[0]?.summary).toBeUndefined();
  expect(loose.passed).toBe(false);
  expect(releaseGate({ ...data, series: [] }).passed).toBe(false);
  const s = curve("qwen-base-8k");
  const r = validateP95(data, s, 5, "fixed")[0]!;
  const target = s.points.find((p) => p.concurrency === r.target)!;
  expect(r.truth.ttftMs).toBe(target.p95!.ttftMs);
  expect(r.truth.ttftMs).not.toBe(target.ttftMs);
  expect(r.perCard?.truth).toBe(target.outputTps / 4);
  expect(r.perCard?.estimate).toBe(r.estimate.outputTps / 4);
  expect(validateP95(data, curve("ds4-xllm-dspark"), 3, "all")).toEqual([]);
});
it("quarantines the A3 Kimi report with incompatible client concurrency and mean duration", () => {
  const x = data.excluded![0]!;
  const inferred = meanWindow(x.output, x.point);
  expect(inferred.conflict).toBe(true);
  expect(inferred.impliedConcurrency).toBeCloseTo(14.82, 1);
  expect(data.series.some((s) => s.source === x.source)).toBe(false);
  const valid = curve("kimi-k3-4k");
  expect(valid.points.at(-1)?.concurrency).toBe(512);
  const p = valid.points[0]!;
  if (!valid.output) throw Error("缺少 Kimi 的实际输出长度");
  expect(meanWindow(valid.output, p).conflict).toBe(false);
  const corrupt = { ...valid, points: [{ ...p, durationSeconds: undefined, ttftMs: 1e7 }] };
  expect(() => validateBenchmarks({ ...data, series: [corrupt] })).toThrow(/超过并发/);
  expect(() =>
    validateBenchmarks({ ...data, series: [{ ...valid, points: [{ ...p, durationSeconds: 1 }] }] }),
  ).toThrow(/压测时长/);
});
describe("HTML evidence", () => {
  it("pins metrics, cell boundaries and setup while ignoring unrelated banners", () => {
    const html =
      '<aside>time</aside><article id="markdownContent"><p>DP8</p><table><tr><td>1</td><td>23</td></tr></table></article>';
    const digest = (body: string) => extractArticle("15115399", body).digest;
    expect(digest(html)).toBe(digest(html.replace("time", "later")));
    for (const edit of [
      html.replace("1</td><td>23", "12</td><td>3"),
      html.replace("DP8", "DP4"),
      html.replace("23", "24"),
    ])
      expect(digest(html)).not.toBe(digest(edit));
    expect(() => digest("")).toThrow();
  });
  it("compares matching load levels without inventing missing latency or hiding changed budgets", () => {
    const s = data.studies![0]!;
    expect(s.arms.flatMap((a) => a.points)).toHaveLength(27);
    expect(curve("gpustack-910b3-v41").points[0]).toMatchObject({
      ttftMs: 2450,
      tpotMs: 54.48,
      outputTps: 462,
      requests: 153,
    });
    const vs = compareArms(s, "base", "final");
    expect(vs.changed).toEqual(["dp", "tp", "utilization"]);
    expect(vs.slots).toEqual([128, 256]);
    expect(vs.rows[0]?.changePct.tpotMs).toBeNull();
    expect(vs.rows.at(-1)?.after).toMatchObject({ ttftMs: 1384, tpotMs: 54.94, outputPerCard: 3313.64 / 8 });
    expect(vs.rows.at(-1)?.changePct.outputTps).toBeCloseTo(27.66, 1);
    const cut = compareArms(s, "dp4", "dp8");
    expect(cut.slots).toEqual([256, 256]);
    expect(cut.rows.map((x) => x.concurrency)).toEqual([1, 50, 200]);
    expect(cut.rows[2]?.changePct.ttftMs).toBeNull();
    expect(cut.rows[2]?.after.tpotMs).toBe(55.72);
    expect(compareArms(s, "plain", "base").changed).toEqual(["speculative"]);
    expect(() => compareArms(s, "plain", "missing")).toThrow();
    expect(() => validateBenchmarks({ ...data, studies: [{ ...s, cards: 16 }] })).toThrow();
    expect(() => validateBenchmarks({ ...data, studies: [{ ...s, source: "22911" }] })).toThrow();
  });
});
it("preserves P and D replica counts, roles, first-round cache policy and repeated runs", () => {
  const run = curve("qwen36-pd-rollback");
  expect(run.deployment.prefill).toMatchObject({ ranks: 4, instances: 2, tp: 1, pp: 2, maxTokens: 32768 });
  expect(run.cards).toBe(3);
  expect(run.prefixHit).toBeCloseTo(0.896423, 6);
  expect(run.points.map((p) => p.outputTps)).toEqual([794.6183, 781.3638]);
  expect(totalRanks(curve("qwen36-pd-original").deployment)).toBe(10);
  expect(curve("glm53-resident-on-warm").points[0]?.ttftMs).toBe(20015.965);
  const chunk = data.series.filter((s) => s.source === "24600");
  expect(chunk.flatMap((s) => s.points)).toHaveLength(23);
  for (const s of chunk) {
    expect(s.statistic).toBe("p95");
    expect(s.input).not.toBe(4096);
    expect(new Set(s.points.map((p) => p.requestRate)).size).toBe(1);
  }
});

describe("A3 external serving tables", () => {
  it("keeps unreported output, generation caps and mixed statistics out of fits", () => {
    for (const s of data.series.filter((x) => ["59", "143", "145", "zstep-207"].includes(x.source))) {
      expect(s.output).toBeNull();
      expect(queryCurve(s, 2, s.statistic).kind).toBe("unavailable");
      expect(validateSweep(data, s, 3, "all", "cycle")).toEqual([]);
    }
    const base = curve("dsv41-zstep-59");
    expect(base.points.at(-1)).toMatchObject({
      concurrency: 64,
      ttftMs: 3496.2,
      tpotMs: 89.31,
      outputTps: 514.5,
    });
    expect(base.cardBasis).toBe("full-node");
    expect(outputPerCard(base, base.points.at(-1)!)).toBe(514.5 / 8);
    expect(curve("dsv41-zstep-143").points[0]).toMatchObject({
      ttftMs: 192.5,
      tpotMs: 28.4,
      outputTps: 33.2,
      requests: 4,
    });
    expect(curve("dsv41-zstep-145").points[5]).toMatchObject({
      ttftMs: 1954.9,
      tpotMs: 114.4,
      outputTps: 435.3,
      requests: 64,
    });
    const q = curve("qwen38-207-0");
    expect(q).toMatchObject({ outputCap: 128, statistic: "p50/mean", cards: null });
    expect(q.points[1]).toMatchObject({ concurrency: 8, ttftMs: 1832.3, tpotMs: 70.87, outputTps: 76.1 });
    expect(queryCurve(q, 8, "p50").kind).toBe("unavailable");
    expect(queryCurve(q, 8, q.statistic)).toMatchObject({
      kind: "observed",
      observations: [{ outputPerCard: null, outputTps: 76.1 }],
    });
    const multi = curve("qwen38-207-node");
    expect(queryCurve(multi, 128, multi.statistic)).toMatchObject({
      kind: "observed",
      observations: [{ outputPerCard: 3692.4 / 8 }],
    });
    expect(() => validateBenchmarks({ ...data, series: [{ ...q, output: 128 }] })).toThrow(/长度/);
    const source = data.sources["zstep-207"]!;
    expect(() =>
      validateBenchmarks({
        ...data,
        sources: {
          ...data.sources,
          "zstep-207": { ...source, attachment: { ...source.attachment, url: source.url } },
        },
      }),
    ).toThrow(/附件/);
  });
  it("counts paired service restarts once per run without inventing a card count", () => {
    const baseline = curve("glm53-xllm-baseline"),
      changed = curve("glm53-xllm-candidate");
    expect(baseline.points.map((p) => p.line)).toEqual([48, 51, 52]);
    expect(changed.points.map((p) => p.line)).toEqual([49, 50, 53]);
    expect(baseline.points.map((p) => p.repeat)).toEqual([1, 2, 3]);
    expect(baseline.cards).toBeNull();
    expect(baseline.points[0]).toMatchObject({ requests: 5, outputTps: 24.6767, durationSeconds: 101.3103 });
    expect(repeatability(data).find((x) => x.id === changed.id)?.errors.tpotMs).toBeCloseTo(
      (100 * (14.56 - 14.47)) / (14.56 + 14.47),
      3,
    );
    expect(validateSweep(data, baseline, 3, "all", "log")).toEqual([]);
  });
});

it("separates retrospective transition estimates from the release method, including every C4 miss", () => {
  const evaluate = (method: "queue" | "transition") =>
    primary.flatMap((s) => validateSweep(data, s, 5, "all", method));
  const old = evaluate("queue"),
    next = evaluate("transition");
  expect(summarize(next)).toMatchObject({ rows: 80, pass: 28, targets: 20, robust: 3 });
  expect(summarizeByLoad(next).map((s) => [s.target, s.rows, s.pass])).toEqual([
    [2, 16, 8],
    [4, 16, 0],
    [8, 16, 10],
    [16, 16, 7],
    [32, 16, 3],
  ]);
  expect(summarizeByLoad(old).map((s) => s.pass)).toEqual([7, 0, 6, 7, 3]);
  expect(validateSweep(data, curve("glm53-hisparse"), 3, "all", "transition")).toEqual([]);
  const q = primary[0]!;
  const subset = q.points.filter((p) => p.concurrency !== 4 && p.concurrency !== 16);
  const before = transitionEstimate(subset, 4, 1, 256);
  expect(before?.ttftMs).toBeGreaterThan(0);
  expect(before).toEqual(transitionEstimate([...subset].reverse(), 4, 1, 256));
  expect(transitionEstimate(subset, 1, 1, 256)).toBeUndefined();
  const changed = {
    ...q,
    points: q.points.map((p) => (p.concurrency === 4 ? { ...p, ttftMs: 1, tpotMs: 1, outputTps: 1 } : p)),
  };
  const prediction = (r: typeof q) =>
    validateSweep(data, r, 5, "all", "transition")
      .filter((a) => a.target === 4)
      .map((a) => a.estimate);
  expect(prediction(changed)).toEqual(prediction(q));
});
