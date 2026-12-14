import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { assessCapacity } from "../../../sim/pareto/a3/capacitySweep";
import { traceStats } from "../../../sim/pareto/a3/requestTrace";
import { runInBrowser } from "./browserExperiment";
import { CandidateReplayPanel } from "./CandidateReplayPanel";
import { CapacityReplay } from "./CapacityReplay";
import { replayCandidates } from "./candidateReplay";
import { HistoricalCapacity } from "./HistoricalCapacity";
import { defaultLoad, requirements } from "./performance";
import { changePlan, solve, starter } from "./plan";
import { LatencyHeader, replayFlags } from "./ReplayPanel";
import { runSearch } from "./search";
import { TrafficProvider } from "./TrafficProvider";

const m = getCatalogModel("qwen3-8b")!;
const s = starter(m);
const w = { ...defaultLoad, input: 512, output: 8, concurrency: 3 };
const configuration = { m, s, w };
const mixed = runInBrowser({ experiment: { configuration, requests: 12, arrival: "burst", kvSweep: true } });
if (mixed.mode !== "mixed" || !mixed.capacity) throw Error("expected a mixed KV sweep");
const capacity = mixed.capacity;

function replay(c: typeof capacity, conditional = false) {
  return renderToStaticMarkup(
    createElement(CapacityReplay, { capacity: c, conditional, w, arrival: "burst", change: () => {} }),
  );
}

it("states a replica recommendation only when the whole KV interval agrees", () => {
  const settled = { ...capacity, groups: capacity.groups.slice(0, 1), missing: [], startupRisk: false };
  expect(assessCapacity(settled, w, "burst").stable).toBe(true);
  const sure = replay(settled);
  expect(sure).not.toContain("尚无法确认");
  expect(sure).not.toContain("按所选");
  const reasons: [Partial<typeof capacity>, boolean, string][] = [
    [{ missing: [{ low: 1, high: 2 }] }, false, "仅覆盖部分容量，尚无法确认完整区间。"],
    [{ startupRisk: true }, false, "容量下界无法容纳满长请求。"],
    [{ conditional: true }, true, "仅在成功启动的假设下成立。"],
    [{ assumedDp: true }, false, "部分 DP 容量来自推断。"],
  ];
  for (const [change, conditional, text] of reasons) {
    const html = replay({ ...settled, ...change }, conditional);
    expect(html).toContain(text);
    expect(html).toContain("按所选");
  }
  // The manual trial button is not a recommendation and stays available.
  const open = replay({ ...settled, missing: [{ low: 1, high: 2 }] });
  const trial = assessCapacity(settled, w, "burst").scenarios[0]!;
  if (trial.more?.withinBudget) expect(open).toContain("试用 " + trial.more.instances + " 个副本");
});

it("raises header flags from computed results without consulting a startup log", () => {
  expect(replayFlags(mixed, w)).not.toContain(expect.stringContaining("节点的上限"));
  expect(replayFlags({ ...mixed, info: { ...mixed.info, nodes: w.budget + 1 } }, w)).toContain(
    `当前布局需要 ${w.budget + 1} 个节点，超过 ${w.budget} 个节点的上限。`,
  );
  expect(replayFlags({ ...mixed, info: { ...mixed.info, conditional: true } }, w)).toContain(
    "当前按成功启动的假设计算。",
  );
  const risky = { ...mixed, capacity: { ...capacity, startupRisk: true } };
  expect(replayFlags(risky, w)).toContain("KV 容量下界放不下一条满长请求。");
  const logged = { ...mixed, capacity: { ...capacity, startupRisk: true, basis: "tokens" as const } };
  expect(replayFlags(logged, w)).toEqual(replayFlags(mixed, w));
});

it("labels a pass that only holds at the KV point estimate and counts it apart from robust passes", () => {
  const search = runSearch({
    ...configuration,
    concurrent: w.concurrency,
    mode: "single",
    morePrecisions: false,
  });
  const rows = search.rows.slice(0, 2);
  const report = replayCandidates({ configuration, rows });
  const pass = (row: (typeof report.rows)[number], kvStable: boolean): (typeof report.rows)[number] => {
    if (row.error !== null || !("kvStable" in row)) throw Error("expected mixed candidate row");
    return {
      ...row,
      kvStable,
      values: row.values.map((v) => ({ ...v, passes: true })),
    };
  };
  const patched = { ...report, rows: [pass(report.rows[0]!, false), pass(report.rows[1]!, true)] };
  const props = (load: typeof w, initialReport = patched) => ({
    m,
    s,
    w: load,
    rows,
    index: 0,
    pick: () => {},
    initialReport,
    children: null,
  });
  const render = (load: typeof w, initialReport = patched) =>
    renderToStaticMarkup(
      createElement(TrafficProvider, null, createElement(CandidateReplayPanel, props(load, initialReport))),
    );
  const html = render(w);
  expect(html).toContain("点估通过 · KV 区间待验证");
  expect(html).not.toContain("KV 敏感");
  expect(html).toContain("模拟通过 1 个");
  expect(html).toContain("1 个仅点估通过、KV 区间待验证");
  expect(html).toContain("同时满足首字和逐字时延");
  const oneLoad = { ...w, output: 1 };
  const oneRaw = replayCandidates({ configuration: { m, s, w: oneLoad }, rows });
  const onePatched = { ...oneRaw, rows: [pass(oneRaw.rows[0]!, false), pass(oneRaw.rows[1]!, true)] };
  const one = render(oneLoad, onePatched);
  expect(one).toContain("无 TPOT");
  expect(one).not.toContain("同时满足首字和逐字时延");

  // P2-05: Trace mode derives TPOT footer from actual trace requests / report TPOT, not w.output.
  const multiJobs = Array.from({ length: 8 }, (_, i) => ({ arrivalMs: i * 5, input: 128, output: 8 }));
  const multiTraceReport = replayCandidates({
    configuration: { m, s, w: { ...w, output: 1 } },
    rows,
    jobs: multiJobs,
  });
  const multiTraceHtml = renderToStaticMarkup(
    createElement(
      TrafficProvider,
      { initialSource: { jobs: multiJobs, stats: traceStats(multiJobs) } },
      createElement(CandidateReplayPanel, {
        ...props({ ...w, output: 1 }),
        initialReport: multiTraceReport,
      }),
    ),
  );
  expect(multiTraceHtml).toContain("同时满足首字和逐字时延");
  expect(multiTraceHtml).not.toContain("无 TPOT");
  expect(multiTraceHtml).not.toContain("只生成首字");

  const singleJobs = Array.from({ length: 8 }, (_, i) => ({ arrivalMs: i * 5, input: 128, output: 1 }));
  const singleTraceReport = replayCandidates({
    configuration: { m, s, w: { ...w, output: 256 } },
    rows,
    jobs: singleJobs,
  });
  const singleTraceHtml = renderToStaticMarkup(
    createElement(
      TrafficProvider,
      { initialSource: { jobs: singleJobs, stats: traceStats(singleJobs) } },
      createElement(CandidateReplayPanel, {
        ...props({ ...w, output: 256 }),
        initialReport: singleTraceReport,
      }),
    ),
  );
  expect(singleTraceHtml).toContain("无 TPOT");
  expect(singleTraceHtml).not.toContain("同时满足首字和逐字时延");

  const mixedJobs = [
    ...Array.from({ length: 5 }, (_, i) => ({ arrivalMs: i * 5, input: 128, output: 1 })),
    ...Array.from({ length: 3 }, (_, i) => ({ arrivalMs: (i + 5) * 5, input: 128, output: 8 })),
  ];
  const mixedTraceReport = replayCandidates({
    configuration: { m, s, w: { ...w, output: 1 } },
    rows,
    jobs: mixedJobs,
  });
  const mixedTraceHtml = renderToStaticMarkup(
    createElement(
      TrafficProvider,
      { initialSource: { jobs: mixedJobs, stats: traceStats(mixedJobs) } },
      createElement(CandidateReplayPanel, {
        ...props({ ...w, output: 1 }),
        initialReport: mixedTraceReport,
      }),
    ),
  );
  expect(mixedTraceHtml).toContain("单 token");
  expect(mixedTraceHtml).toContain("多 token");
});

it("surfaces KV and P/D bandwidth decision flips in replayFlags and LatencyHeader", () => {
  // P3-02: Deterministic KV flip & P/D bandwidth flip.
  const g0 = capacity.groups[0]!;
  const baseRow = g0.current;
  const moreRow = g0.expanded ?? {
    ...baseRow,
    instances: baseRow.instances + 1,
    cards: baseRow.cards + 1,
  };
  const passTimings = new Float64Array([10, 1, 10, 1, 10, 1, 10, 1]);
  const failTimings = new Float64Array([99999, 999, 99999, 999, 99999, 999, 99999, 999]);
  const makeRow = (row: typeof baseRow, timings: Float64Array<ArrayBuffer>, elapsedMs: number) => ({
    ...row,
    nodes: 1,
    profile: {
      ...row.profile,
      elapsedMs,
      timings,
      ttftMs: { mean: timings[0]!, p50: timings[0]!, p95: timings[0]!, p99: timings[0]! },
      tpotMs: { mean: timings[1]!, p50: timings[1]!, p95: timings[1]!, p99: timings[1]! },
    },
  });
  const flippedKv = {
    ...mixed,
    capacity: {
      ...capacity,
      basis: "plan" as const,
      missing: [],
      startupRisk: false,
      groups: [
        {
          ...g0,
          low: 100,
          high: 120,
          current: makeRow(baseRow, passTimings, 50),
          expanded: makeRow(moreRow, passTimings, 50),
        },
        {
          ...g0,
          low: 80,
          high: 99,
          current: makeRow(baseRow, failTimings, 5000),
          expanded: makeRow(moreRow, passTimings, 50),
        },
      ],
    },
  };
  const kvMsg = "KV 容量在预计区间内变化时，副本选择会改变。";
  expect(replayFlags(flippedKv, w)).toContain(kvMsg);
  expect(renderToStaticMarkup(createElement(LatencyHeader, { data: flippedKv, w }))).toContain(kvMsg);

  const pdPlan = { ...s, split: true, tpSize: 2, decode: { ...s.decode, tpSize: 2 } };
  const pdRun = runInBrowser({
    experiment: { configuration: { m, s: pdPlan, w }, requests: 6, arrival: "burst", sweep: true },
  });
  if (pdRun.mode !== "pd") throw Error("expected pd run");
  const s0 = pdRun.sensitivity[0]!;
  const [cur, addP, addD] = s0.scenarios;
  if (!cur || !addP || !addD) throw Error("expected 3 pd scenarios");
  const patchScenario = (sc: typeof cur, timings: Float64Array<ArrayBuffer>, elapsedMs: number) => ({
    ...sc,
    nodes: 1,
    profile: {
      ...sc.profile,
      elapsedMs,
      timings,
      ttftMs: { mean: timings[0]!, p50: timings[0]!, p95: timings[0]!, p99: timings[0]! },
      tpotMs: { mean: timings[1]!, p50: timings[1]!, p95: timings[1]!, p99: timings[1]! },
    },
  });
  const flippedPd = {
    ...pdRun,
    sensitivity: [
      {
        ...s0,
        ratio: 1,
        scenarios: [
          patchScenario(cur, failTimings, 5000),
          patchScenario(addP, passTimings, 50),
          patchScenario(addD, failTimings, 5000),
        ],
      },
      {
        ...s0,
        ratio: 2,
        scenarios: [
          patchScenario(cur, failTimings, 5000),
          patchScenario(addP, failTimings, 5000),
          patchScenario(addD, passTimings, 50),
        ],
      },
    ],
  };
  const pdMsg = "跨池带宽变化时，扩容方向会改变。";
  expect(replayFlags(flippedPd, w)).toContain(pdMsg);
  expect(renderToStaticMarkup(createElement(LatencyHeader, { data: flippedPd, w }))).toContain(pdMsg);
});

it("preserves tri-state unknown summaries in HistoricalCapacity and distinguishes joint-unproven, quota mismatch, and under-filled runs in LatencyHeader", () => {
  const q = getCatalogModel("qwen3.5-397b-a17b")!;
  const qPlan = changePlan(starter(q), {
    cardId: "a3-die64g",
    tpSize: 4,
    dpSize: 2,
    enableEp: true,
    weightPrecision: "w4a8",
  });
  // P2-03: Fixed concurrency 1xC16 at exact 5963.06 / 58.46 tie -> unknown, not latency failure.
  const tieLoad = {
    ...defaultLoad,
    concurrency: 16,
    isolated: true,
    budget: 1,
    first: 5963.06,
    next: 58.46,
    percentile: "P95" as const,
  };
  const tieReq = requirements(q, qPlan, tieLoad, solve(q, qPlan, true))!;
  const fixedTieHtml = renderToStaticMarkup(
    createElement(HistoricalCapacity, {
      m: q,
      s: qPlan,
      w: tieLoad,
      result: tieReq,
      set: () => {},
      change: () => {},
    }),
  );
  expect(fixedTieHtml).toContain("边界未定");
  expect(fixedTieHtml).not.toContain("这些均分组合都超出时延目标。");

  // Adjustable concurrency when C1 is at tie (P95 TTFT of C1) so only unknown + miss exist (best === undefined):
  const c1First = tieReq.reference!.rows.find((r) => r.concurrency === 1)!.first;
  const c1Next = tieReq.reference!.rows.find((r) => r.concurrency === 1)!.next;
  const allUndecidedOrMissLoad = { ...tieLoad, first: c1First, next: c1Next };
  const allUndecidedReq = requirements(q, qPlan, allUndecidedOrMissLoad, solve(q, qPlan, true))!;
  expect(allUndecidedReq.reference?.best).toBeUndefined();
  const adjTieHtml = renderToStaticMarkup(
    createElement(HistoricalCapacity, {
      m: q,
      s: qPlan,
      w: allUndecidedOrMissLoad,
      result: allUndecidedReq,
      set: () => {},
      change: () => {},
    }),
  );
  expect(adjTieHtml).not.toContain("时延未达标。");
  expect(adjTieHtml).toContain("舍入边界");

  // Controlled passing simulation output helper for LatencyHeader:
  const passingSim = (cards: number, nodes: number, requests: number): typeof mixed => {
    const timings = new Float64Array(requests * 2);
    for (let i = 0; i < requests; i++) {
      timings[i * 2] = 500;
      timings[i * 2 + 1] = 10;
    }
    return {
      ...mixed,
      outputPerCard: 100,
      outputPerSecond: 100 * cards,
      elapsedMs: (requests / 20) * 1000,
      qps: 20,
      timings,
      tpotMs: { mean: 10, p50: 10, p95: 10, p99: 10 },
      profile: {
        ...mixed.profile,
        elapsedMs: (requests / 20) * 1000,
        timings,
        ttftMs: { mean: 500, p50: 500, p95: 500, p99: 500 },
        tpotMs: { mean: 10, p50: 10, p95: 10, p99: 10 },
      },
      info: { ...mixed.info, cards, nodes, requests, arrival: "burst", trace: false, conditional: false },
    };
  };

  // P1-01: 5 replicas (20 cards), C80 -> LatencyHeader flags lack of conservative joint guarantee, showing 20 (C80) & 24 (C96) cards.
  const fivePlan = { ...qPlan, instanceCount: 5 };
  const c80Load = { ...defaultLoad, concurrency: 80 };
  const req80 = requirements(q, fivePlan, c80Load, solve(q, fivePlan, false))!;
  const html80 = renderToStaticMarkup(
    createElement(LatencyHeader, { data: passingSim(20, 3, 320), w: c80Load, history: req80.history }),
  );
  expect(html80).toContain('data-risk="true"');
  expect(html80).toContain("20 张物理卡");
  expect(html80).toContain("总并发 80");
  expect(html80).toContain("24 张物理卡");
  expect(html80).toContain("总并发 96");
  expect(html80).not.toContain("需要更多资源");

  // P2-01: 1 replica (4 cards), C8, 0.6 QPS (required 0.75 QPS) -> quota conflict without "需要更多资源".
  const c8Low = { ...defaultLoad, concurrency: 8, qps: 0.6, reserve: 20 };
  const req8Low = requirements(q, qPlan, c8Low, solve(q, qPlan, false))!;
  const html8Low = renderToStaticMarkup(
    createElement(LatencyHeader, { data: passingSim(4, 1, 32), w: c8Low, history: req8Low.history }),
  );
  expect(html8Low).toContain('data-risk="true"');
  expect(html8Low).not.toContain("需要更多资源");

  // P2-02: Under-filled batch (requests = 1 < concurrency = 32) -> skips historical conflict risk, explains under-filled load.
  const c32Low = { ...defaultLoad, concurrency: 32, qps: 0.1, reserve: 20 };
  const req32Low = requirements(q, qPlan, c32Low, solve(q, qPlan, false))!;
  const htmlUnderfilled = renderToStaticMarkup(
    createElement(LatencyHeader, { data: passingSim(4, 1, 1), w: c32Low, history: req32Low.history }),
  );
  expect(htmlUnderfilled).not.toContain('data-risk="true"');
  expect(htmlUnderfilled).not.toContain("需要更多资源");
  expect(htmlUnderfilled).toContain("未达到目标并发 32");

  // P2-03 residual: C16 and 5xC16=C80 at exact 5963.06 / 58.46 rounding tie keep joint risk without claiming latency passed.
  const c16TieLoad = {
    ...defaultLoad,
    concurrency: 16,
    qps: 0.6,
    reserve: 20,
    first: 5963.06,
    next: 58.46,
    isolated: true,
    budget: 1,
  };
  const c16TieRun = runInBrowser({
    experiment: { configuration: { m: q, s: qPlan, w: c16TieLoad }, requests: 64, arrival: "burst" },
  });
  const req16Tie = requirements(q, qPlan, c16TieLoad, solve(q, qPlan, true))!;
  const html16Tie = renderToStaticMarkup(
    createElement(LatencyHeader, { data: c16TieRun, w: c16TieLoad, history: req16Tie.history }),
  );
  expect(html16Tie).toContain('data-risk="true"');
  expect(html16Tie).toContain("舍入边界");
  expect(html16Tie).toContain("保守下界");
  expect(html16Tie).not.toMatch(/公开压测[^。]*时延[^。]*满足/);

  const c80TieLoad = { ...defaultLoad, concurrency: 80, first: 5963.06, next: 58.46 };
  const req80Tie = requirements(q, fivePlan, c80TieLoad, solve(q, fivePlan, false))!;
  const html80Tie = renderToStaticMarkup(
    createElement(LatencyHeader, { data: passingSim(20, 3, 320), w: c80TieLoad, history: req80Tie.history }),
  );
  expect(html80Tie).toContain('data-risk="true"');
  expect(html80Tie).toContain("舍入边界");
  expect(html80Tie).not.toMatch(/公开压测[^。]*时延[^。]*满足/);

  // P2-06: C15 interpolated has jointLowQps === null -> states bound is unavailable, never "below target".
  const c15Load = { ...defaultLoad, concurrency: 15, qps: 0.72, reserve: 20 };
  const c15Run = runInBrowser({
    experiment: { configuration: { m: q, s: qPlan, w: c15Load }, requests: 60, arrival: "burst" },
  });
  const req15 = requirements(q, qPlan, c15Load, solve(q, qPlan, false))!;
  const html15 = renderToStaticMarkup(
    createElement(LatencyHeader, { data: c15Run, w: c15Load, history: req15.history }),
  );
  expect(html15).toContain('data-risk="true"');
  expect(html15).toContain("档间插值");
  expect(html15).not.toContain("下界低于目标");
  expect(html15).not.toContain("下界不足");

  // P2-07: C1 at 1049.77 / 60 ms (0.03 QPS, 20% reserve) has jointLowQps > required (meets) and support === "unknown".
  const c1TieLoad = {
    ...defaultLoad,
    concurrency: 1,
    qps: 0.03,
    reserve: 20,
    first: 1049.77,
    next: 60,
    isolated: true,
    budget: 1,
  };
  const c1TieRun = runInBrowser({
    experiment: { configuration: { m: q, s: qPlan, w: c1TieLoad }, requests: 4, arrival: "burst" },
  });
  const req1Tie = requirements(q, qPlan, c1TieLoad, solve(q, qPlan, true))!;
  const html1Tie = renderToStaticMarkup(
    createElement(LatencyHeader, { data: c1TieRun, w: c1TieLoad, history: req1Tie.history }),
  );
  expect(html1Tie).toContain('data-risk="true"');
  expect(html1Tie).toContain("舍入边界");
  expect(html1Tie).toContain("已覆盖");
  expect(html1Tie).not.toContain("下界不足");
  expect(html1Tie).not.toContain("下界低于目标");
  expect(html1Tie).not.toMatch(/公开压测[^。]*时延[^。]*满足/);
});
