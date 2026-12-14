import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { publicModelName as publicIdentityName } from "../../../sim/modelspec/publicIdentity";
import { publicModelName as evidenceModelName } from "../../../sim/pareto/a3/evidence";
import {
  DIAGNOSTIC_ONLY_REASON as SIM_DIAGNOSTIC_ONLY_REASON,
  asDiagnosticBench as simAsDiagnosticBench,
  readMeasurement as simReadMeasurement,
} from "../../../sim/pareto/a3/measurements";
import { example as planningExample } from "../../../sim/pareto/a3/planning";
import { sha256Hex as simSha256Hex } from "../../../sim/shared/sha256";
import { pack, unpack } from "./archive";
import { buildSimulationRequest, runInBrowser } from "./browserExperiment";
import { packDeployConfig } from "./deployPack";
import { runExperiment } from "./experiment";
import { ImportedBench } from "./LocalBenchmark";
import {
  asDiagnosticBench,
  benchmarkCommand,
  deploymentDigest,
  deploymentTag,
  experimentForRun,
  readMeasurement,
  reconcile,
  reconcileSync,
  scoreReplay,
  sha256Hex,
} from "./measurement";
import {
  benchmarkCommandForPlan,
  type DeploymentPlanSummary,
  experimentForPlan,
  reconcileWithPlan,
} from "./measurementCore";
import { defaultLoad, requirements } from "./performance";
import { solve, starter } from "./plan";
import { LatencyHeader } from "./ReplayPanel";
import { TrafficProvider } from "./TrafficProvider";
import { defaultLoad as pureDefaultLoad, validWorkload as pureValidWorkload } from "./workload";

const m = getCatalogModel("qwen3-8b")!;
const s = starter(m);
const c = { m, s, w: { ...defaultLoad, input: 128, output: 4, concurrency: 2 } };
const run = (metadata: object) =>
  readMeasurement(
    JSON.stringify({
      num_prompts: 2,
      completed: 2,
      failed: 0,
      max_concurrency: 2,
      request_rate: "inf",
      duration: 1,
      input_lens: [128, 128],
      output_lens: [4, 4],
      ttfts: [0.1, 0.2],
      latencies: [0.7, 0.8],
      start_times: [13, 13.1],
      total_input_tokens: 256,
      total_output_tokens: 8,
      output_throughput: 8,
      ...metadata,
    }),
  );
it("binds one hardware/software/weights deployment to multiple workloads without leaking a model path", async () => {
  const first = await benchmarkCommand({ ...c, s: { ...s, cliModelName: "/private/weights/draft" } });
  const restored = unpack(pack(c, "test"));
  expect(first.tag).toMatch(/^[0-9a-f]{64}$/);
  expect(first.command).not.toContain("private");
  expect(first.command).toContain("infra_cards=1");
  expect(first.command).toContain("--num-prompts 8");
  expect(first.command).toContain("--save-detailed");
  expect((await benchmarkCommand({ ...restored, w: { ...restored.w, input: 16, concurrency: 4 } })).tag).toBe(
    first.tag,
  );
  for (const opt of [
    { weightPrecision: "w8a8" as const },
    { tpSize: 2 },
    { maxNumSeqs: 23 },
    { instanceCount: 2 },
  ]) {
    expect((await benchmarkCommand({ ...c, s: { ...s, ...opt } })).tag).not.toBe(first.tag);
  }
});
function renderBench(
  cfg: typeof c,
  report: ReturnType<typeof run>,
  check: Awaited<ReturnType<typeof reconcile>>,
) {
  const out = solve(cfg.m, cfg.s, cfg.w.isolated);
  const result = requirements(cfg.m, cfg.s, cfg.w, out)!;
  return renderToStaticMarkup(
    createElement(
      TrafficProvider,
      null,
      createElement(ImportedBench, {
        props: { ...cfg, out, result, change: () => {} },
        config: cfg,
        report,
        set: () => {},
        initialCheck: check,
      }),
    ),
  );
}

it("enforces the 3-tier deployment digest and physical-card conflict boundary", async () => {
  const { tag } = await benchmarkCommand(c);
  const r = run({ infra_plan: tag, infra_cards: "1" });
  const matched = await reconcile(c, r);
  expect(matched).toMatchObject({
    tier: "matched",
    differences: [],
    tag: "match",
    cardStatus: "match",
    reportedCards: 1,
    planCards: 1,
    canReplay: true,
    accuracyEligible: true,
    canCalibrate: false,
    outputPerCard: 8,
  });
  const matchedHtml = renderBench(c, r, matched);
  expect(matchedHtml).toContain("8 tok/s/物理卡");
  expect(matchedHtml).toContain("部署标签、卡数和压测条件与工作台一致");
  expect(matchedHtml).toContain("回放实测请求");
  expect(matchedHtml).not.toContain("诊断模式");

  // Tier 2a: Physical-card conflict forbids per-card normalization, accuracy stats, and auto-calibration.
  const cardConflictReport = run({ infra_plan: tag, infra_cards: "2" });
  const cardConflict = await reconcile(c, cardConflictReport);
  expect(cardConflict).toMatchObject({
    tier: "diagnostic",
    tag: "match",
    cardStatus: "conflict",
    reportedCards: 2,
    planCards: 1,
    outputPerCard: null,
    canReplay: true,
    accuracyEligible: false,
    canCalibrate: false,
  });
  const conflictHtml = renderBench(c, cardConflictReport, cardConflict);
  expect(conflictHtml).toContain("未确认物理卡分母");
  expect(conflictHtml).not.toContain("tok/s/物理卡");
  expect(conflictHtml).toContain("诊断模式");
  expect(conflictHtml).toContain("记录 2 张，当前方案 1 张");
  expect(conflictHtml).toContain("回放实测请求");

  // Tier 2b: Unlabeled deployment or unlabeled cards stay diagnostic-only.
  const unlabeledReport = run({});
  const unlabeled = await reconcile(c, unlabeledReport);
  expect(unlabeled).toMatchObject({
    tier: "diagnostic",
    tag: "absent",
    cardStatus: "absent",
    outputPerCard: null,
    canReplay: true,
    accuracyEligible: false,
    canCalibrate: false,
  });
  const unlabeledHtml = renderBench(c, unlabeledReport, unlabeled);
  expect(unlabeledHtml).toContain("诊断模式");
  expect(unlabeledHtml).not.toContain("tok/s/物理卡");

  // Tier 2c: Workload difference on matched tag & cards keeps replay diagnostic-only and forbids outputPerCard.
  const mismatchCfg = { ...c, w: { ...c.w, output: 8 } };
  const workloadDiff = await reconcile(mismatchCfg, r);
  expect(workloadDiff).toMatchObject({
    tier: "diagnostic",
    tag: "match",
    cardStatus: "match",
    outputPerCard: null,
    canReplay: true,
    accuracyEligible: false,
    canCalibrate: false,
  });
  const workloadDiffHtml = renderBench(mismatchCfg, r, workloadDiff);
  expect(workloadDiffHtml).toContain("诊断模式");
  expect(workloadDiffHtml).not.toContain("tok/s/物理卡");

  // Additional Tier 2 diagnostic branches: variable-length (even with identical means) & non-closed-loop.
  const varLenReport = run({
    infra_plan: tag,
    infra_cards: "1",
    input_lens: [64, 192],
    output_lens: [2, 6],
  });
  const varLenCheck = await reconcile(c, varLenReport);
  expect(varLenCheck).toMatchObject({
    tier: "diagnostic",
    outputPerCard: null,
    canReplay: true,
    accuracyEligible: false,
    canCalibrate: false,
  });
  expect(renderBench(c, varLenReport, varLenCheck)).not.toContain("tok/s/物理卡");

  const openLoopReport = run({ infra_plan: tag, infra_cards: "1", request_rate: 5 });
  const openLoopCheck = await reconcile(c, openLoopReport);
  expect(openLoopCheck).toMatchObject({
    tier: "diagnostic",
    outputPerCard: null,
    canReplay: true,
    accuracyEligible: false,
    canCalibrate: false,
  });
  expect(renderBench(c, openLoopReport, openLoopCheck)).not.toContain("tok/s/物理卡");

  const openLoopNoStarts = run({
    infra_plan: tag,
    infra_cards: "1",
    request_rate: 5,
    start_times: undefined,
  });
  const openLoopNoStartsCheck = await reconcile(c, openLoopNoStarts);
  expect(openLoopNoStartsCheck).toMatchObject({
    tier: "diagnostic",
    outputPerCard: null,
    canReplay: false,
    accuracyEligible: false,
  });
  expect(renderBench(c, openLoopNoStarts, openLoopNoStartsCheck)).not.toContain("tok/s/物理卡");

  // Tier 2d (P2-A4): Valid timeline with cap !== w.concurrency preserves diagnostic replay without mutating w.concurrency.
  const capMismatchCfg = { ...c, w: { ...c.w, concurrency: 1 } };
  const capMismatchReport = run({
    infra_plan: tag,
    infra_cards: "1",
    max_concurrency: 2,
    start_times: [10, 11],
    latencies: [0.7, 0.8],
    duration: 2,
    output_throughput: 4,
  });
  const capMismatch = await reconcile(capMismatchCfg, capMismatchReport);
  expect(capMismatch).toMatchObject({
    tier: "diagnostic",
    outputPerCard: null,
    canReplay: true,
    accuracyEligible: false,
    canCalibrate: false,
  });
  const capMismatchHtml = renderBench(capMismatchCfg, capMismatchReport, capMismatch);
  expect(capMismatchHtml).toContain("诊断模式");
  expect(capMismatchHtml).toContain("回放实测请求");
  expect(capMismatchHtml).toContain("总并发 2");
  expect(capMismatchHtml).not.toContain("tok/s/物理卡");
  expect(capMismatchCfg.w.concurrency).toBe(1);

  const noCapReport = run({ infra_plan: tag, infra_cards: "1", max_concurrency: null });
  const noCapCheck = await reconcile(c, noCapReport);
  expect(noCapCheck).toMatchObject({ tier: "diagnostic", outputPerCard: null, canReplay: false });
  expect(() => experimentForRun(c, noCapReport)).toThrow(/并发上限/);

  // Tier 3: Conflicting deployment digest rejects replay and same-env comparison even if cards match.
  const wrongTagReport = run({ infra_plan: "b".repeat(64), infra_cards: "1" });
  const rejected = await reconcile(c, wrongTagReport);
  expect(rejected).toMatchObject({
    tier: "rejected",
    tag: "different",
    outputPerCard: null,
    canReplay: false,
    accuracyEligible: false,
    canCalibrate: false,
  });
  const rejectedHtml = renderBench(c, wrongTagReport, rejected);
  expect(rejectedHtml).toContain("部署摘要不同");
  expect(rejectedHtml).toContain("未确认物理卡分母");
  expect(rejectedHtml).not.toContain("tok/s/物理卡");
  expect(rejectedHtml).not.toContain("回放实测请求");
  expect(() => experimentForRun(c, wrongTagReport)).toThrow(/部署摘要/);
  expect(() =>
    buildSimulationRequest({
      m,
      s,
      input: c.w.input,
      output: c.w.output,
      concurrency: c.w.concurrency,
      isolated: c.w.isolated,
      arrival: "burst",
      trace: wrongTagReport,
    }),
  ).toThrow(/部署摘要/);

  const x = runExperiment(experimentForRun(c, r));
  const score = scoreReplay(r, x);
  if (x.mode !== "mixed" || !score) throw Error("expected matched mixed score");
  expect(score.output).toBeCloseTo((x.result.outputPerSecond / 8 - 1) * 100);
  expect(score.p50.ttft).toBeCloseTo((x.result.ttftMs.p50 / 150 - 1) * 100);
  expect(score.p95.tpot).toBeCloseTo((x.result.tpotMs!.p95 / 200 - 1) * 100);
  expect(scoreReplay(wrongTagReport, x)).toBeNull();
  expect(scoreReplay(cardConflictReport, x)).toBeNull();
  expect(scoreReplay(unlabeledReport, x)).toBeNull();
  expect(scoreReplay(asDiagnosticBench(r), x)).toBeNull();
  // Raw diagnostic reports without asDiagnosticBench still return null across direct & postMessage Worker calls:
  expect(scoreReplay(r, runExperiment(experimentForRun(mismatchCfg, r)))).toBeNull();
  expect(scoreReplay(varLenReport, runExperiment(experimentForRun(c, varLenReport)))).toBeNull();
  expect(scoreReplay(openLoopReport, runExperiment(experimentForRun(c, openLoopReport)))).toBeNull();
  expect(
    scoreReplay(capMismatchReport, runExperiment(experimentForRun(capMismatchCfg, capMismatchReport))),
  ).toBeNull();

  const workerCapReq = structuredClone(
    buildSimulationRequest({
      m,
      s,
      input: capMismatchCfg.w.input,
      output: capMismatchCfg.w.output,
      concurrency: capMismatchCfg.w.concurrency,
      isolated: capMismatchCfg.w.isolated,
      arrival: "burst",
      trace: capMismatchReport,
    }),
  );
  const workerCapOut = runInBrowser(workerCapReq);
  expect(workerCapOut.info.clientConcurrency).toBe(2);
  expect(workerCapOut.score).toBeNull();
  expect(capMismatchCfg.w.concurrency).toBe(1);

  const workerMatchedOut = runInBrowser(
    structuredClone(
      buildSimulationRequest({
        m,
        s,
        input: c.w.input,
        output: c.w.output,
        concurrency: c.w.concurrency,
        isolated: c.w.isolated,
        arrival: "burst",
        trace: r,
      }),
    ),
  );
  expect(workerMatchedOut.score?.output).toBeCloseTo(score.output!);
  expect(() =>
    runInBrowser(
      structuredClone({
        experiment: { configuration: c, jobs: experimentForRun(c, r).jobs },
        measurement: wrongTagReport,
      }),
    ),
  ).toThrow(/部署摘要/);
  // Even bypassing experimentForRun and asDiagnosticBench, scoreReplay denies mismatched target workloads:
  expect(
    scoreReplay(r, runExperiment({ configuration: mismatchCfg, jobs: experimentForRun(c, r).jobs })),
  ).toBeNull();
  expect(() => scoreReplay(r, runExperiment({ configuration: c }))).toThrow(/同一批/);

  // P2-A5: explicit diagnosticOnly (including structuredClone) must enforce diagnostic tier across sync, async, UI, and Worker.
  const diagMatched = structuredClone(asDiagnosticBench(r));
  expect(diagMatched.diagnosticOnly).toBe(true);
  for (const check of [reconcileSync(c, diagMatched), await reconcile(c, diagMatched)]) {
    expect(check).toMatchObject({
      tier: "diagnostic",
      tag: "match",
      cardStatus: "match",
      outputPerCard: null,
      canReplay: true,
      accuracyEligible: false,
      canCalibrate: false,
    });
    expect(check.differences).toContain("已按诊断模式导入，不用于核对整套服务每卡吞吐或校准预测误差");
  }
  const diagHtml = renderBench(c, diagMatched, reconcileSync(c, diagMatched));
  expect(diagHtml).toContain("诊断模式");
  expect(diagHtml).toContain("已按诊断模式导入");
  expect(diagHtml).toContain("回放实测请求");
  expect(diagHtml).not.toContain("tok/s/物理卡");
  expect(diagHtml).not.toContain("部署标签、卡数和压测条件与工作台一致");
  expect(diagHtml).not.toContain("压测负载与当前服务目标尚未对齐");
  expect(diagHtml).not.toContain("负载未对齐，暂不换算每卡");
  expect(scoreReplay(diagMatched, runExperiment(experimentForRun(c, diagMatched)))).toBeNull();
  const workerDiagOut = runInBrowser(
    structuredClone(
      buildSimulationRequest({
        m,
        s,
        input: c.w.input,
        output: c.w.output,
        concurrency: c.w.concurrency,
        isolated: c.w.isolated,
        arrival: "burst",
        trace: diagMatched,
      }),
    ),
  );
  expect(workerDiagOut.score).toBeNull();

  const diagRejected = structuredClone(asDiagnosticBench(wrongTagReport));
  expect(reconcileSync(c, diagRejected)).toMatchObject({
    tier: "rejected",
    tag: "different",
    outputPerCard: null,
    canReplay: false,
    accuracyEligible: false,
  });
  const diagNoCap = structuredClone(asDiagnosticBench(noCapReport));
  expect(reconcileSync(c, diagNoCap)).toMatchObject({
    tier: "diagnostic",
    outputPerCard: null,
    canReplay: false,
    accuracyEligible: false,
  });
});

it("enforces exact compensated peak concurrency across readMeasurement in forward and reversed orders", async () => {
  const cfg = { ...c, w: { ...c.w, concurrency: 1 } };
  const { tag } = await benchmarkCommand(cfg);
  const runSeq = (starts: readonly number[], latencies: readonly number[], duration = 2.5) =>
    readMeasurement(
      JSON.stringify({
        num_prompts: starts.length,
        completed: starts.length,
        failed: 0,
        max_concurrency: 1,
        request_rate: "inf",
        duration,
        input_lens: starts.map(() => 128),
        output_lens: starts.map(() => 4),
        ttfts: latencies.map((l) => l * 0.5),
        latencies: [...latencies],
        start_times: [...starts],
        total_input_tokens: starts.length * 128,
        total_output_tokens: starts.length * 4,
        output_throughput: (starts.length * 4) / duration,
        infra_plan: tag,
        infra_cards: "1",
      }),
    );

  const E = 1734091234;
  const U = 2 ** -22;
  const P = 2 ** 31;
  const u = 2 ** -52;
  for (const [starts, lats, ok, dur] of [
    [[E, E + 0.3], [0.3, 0.3], true, 0.65],
    [[E, E + 1 - 3 * U], [1, 1], false, 2.5],
    [[E, E + 1 - 2 * U], [1, 1], false, 2.5],
    [[E, E + U], [4 * U, 4 * U], false, 1],
    [[E, E + U], [2 * U, 2 * U], false, 1],
    [[E, E + U], [0.5e-6, 0.5e-6], false, 1],
    [[0, U], [4 * U, 4 * U], false, 1],
    [[0, 1 - 2 ** -21], [1, 1], false, 2.5],
    [[P - 1, P - 2 * U], [1, 1], false, 2.5],
    [[0.125 + u / 2, 1.25 + u, 1.75 + 2 * u], [0.125, 0.5 + 3 * u, 0.25], false, 2.5],
    [[0.125 + u / 2, 1.25 + 2 * u, 1.25 + 3 * u], [0.125, u, u], true, 2.5],
    [[0, 1 - 2 ** -52], [1, 1], false, 2.5],
    [[1.1, 1.4], [0.3, 0.3], true, 1],
  ] as const) {
    const revStarts = [...starts].reverse();
    const revLats = [...lats].reverse();
    if (ok) {
      expect(runSeq(starts, lats, dur).peakConcurrency).toBe(1);
      expect(runSeq(revStarts, revLats, dur).peakConcurrency).toBe(1);
    } else {
      expect(() => runSeq(starts, lats, dur)).toThrow(/并发/);
      expect(() => runSeq(revStarts, revLats, dur)).toThrow(/并发/);
    }
  }
});

it("does not charge a closed client for all previous requests when starts are absent", async () => {
  const cfg = { ...c, w: { ...c.w, concurrency: 1 } };
  const { tag } = await benchmarkCommand(cfg);
  const r = run({
    infra_plan: tag,
    infra_cards: "1",
    max_concurrency: 1,
    duration: 2,
    output_throughput: 4,
    start_times: undefined,
  });
  const x = runExperiment(experimentForRun(cfg, r));
  if (x.mode !== "mixed") throw Error("wrong mode");
  expect(x.result.requests[1]!.clientWaitMs).toBeGreaterThan(0);
  expect(x.info.arrival).toBe("burst");
  expect(scoreReplay(r, x)?.output).toBeTypeOf("number");

  // P1-A1-R1 end-to-end: 3-ULP and 4-ULP ultra-short overlaps at Unix epoch must be rejected at readMeasurement before ever entering matched.
  const epoch = 1734091234;
  const u = 2 ** -22;
  expect(() =>
    run({
      infra_plan: tag,
      infra_cards: "1",
      max_concurrency: 1,
      duration: 2.1,
      output_throughput: 8 / 2.1,
      ttfts: [0.2, 0.2],
      latencies: [1, 1],
      start_times: [epoch, epoch + 1 - 3 * u],
    }),
  ).toThrow(/并发/);
  expect(() =>
    run({
      infra_plan: tag,
      infra_cards: "1",
      max_concurrency: 1,
      duration: 1,
      output_throughput: 8,
      ttfts: [2 * u, 2 * u],
      latencies: [4 * u, 4 * u],
      start_times: [epoch, epoch + u],
    }),
  ).toThrow(/并发/);
});

it("matches WebCrypto SHA-256 across block boundaries while keeping deploymentTag HTTPS gating", async () => {
  const enc = new TextEncoder();
  for (const sample of [
    "",
    "abc",
    "a".repeat(55),
    "b".repeat(56),
    "c".repeat(64),
    "昇腾A3-回放".repeat(19),
  ]) {
    const bytes = enc.encode(sample);
    const subtleHex = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("");
    expect(sha256Hex(bytes)).toBe(subtleHex);
  }
  const out = solve(c.m, c.s, c.w.isolated);
  expect(deploymentDigest(c, out)).toBe(await deploymentTag(c, out));
  const pdCfg = {
    ...c,
    s: {
      ...s,
      split: true,
      connector: "MooncakeConnectorV1" as const,
      tpSize: 2,
      decode: { ...s.decode, tpSize: 2 },
    },
  };
  const pdOut = solve(pdCfg.m, pdCfg.s, pdCfg.w.isolated);
  expect(deploymentDigest(pdCfg, pdOut)).toBe(await deploymentTag(pdCfg, pdOut));

  const desc = Object.getOwnPropertyDescriptor(globalThis.crypto, "subtle");
  if (desc?.configurable) {
    Object.defineProperty(globalThis.crypto, "subtle", { value: undefined, configurable: true });
    try {
      await expect(deploymentTag(c, out)).rejects.toThrow(/HTTPS 或 localhost/);
      expect(deploymentDigest(c, out)).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      Object.defineProperty(globalThis.crypto, "subtle", desc);
    }
  }
});

it("requires the same measured requests and start times, including response lengths", () => {
  const r = run({});
  const input = experimentForRun(c, r);
  expect(runExperiment(input).info.arrival).toBe("trace");
  for (const override of [{ input: 256 }, { output: 3 }, { arrivalMs: 5 }]) {
    const jobs = input.jobs.map((j, i) => (i === 1 ? { ...j, ...override } : j));
    expect(() => scoreReplay(r, runExperiment({ ...input, jobs }))).toThrow(/同一批/);
  }
});

it("P2-A5-R1: async reconcile agrees with reconcileSync without WebCrypto", async () => {
  const { tag } = await benchmarkCommand(c);
  const matched = run({ infra_plan: tag, infra_cards: "1" });
  const reports = [
    matched,
    structuredClone(asDiagnosticBench(matched)),
    run({ infra_plan: "b".repeat(64), infra_cards: "1" }),
    run({}),
  ];
  const expected = reports.map((r) => reconcileSync(c, r));
  expect(expected.map((x) => x.tier)).toEqual(["matched", "diagnostic", "rejected", "diagnostic"]);
  // `subtle` usually lives on the Crypto prototype; shadow it with an own property, then remove it.
  const own = Object.getOwnPropertyDescriptor(globalThis.crypto, "subtle");
  Object.defineProperty(globalThis.crypto, "subtle", { value: undefined, configurable: true });
  try {
    expect(globalThis.crypto.subtle).toBeUndefined();
    await expect(deploymentTag(c, solve(c.m, c.s, c.w.isolated))).rejects.toThrow(/HTTPS 或 localhost/);
    for (const [i, r] of reports.entries()) expect(await reconcile(c, r)).toEqual(expected[i]);
  } finally {
    if (own) Object.defineProperty(globalThis.crypto, "subtle", own);
    else delete (globalThis.crypto as { subtle?: SubtleCrypto }).subtle;
  }
  expect(globalThis.crypto.subtle).toBeDefined();
});

it("P2-A6: replay eligibility follows the real trace limits", async () => {
  const { tag } = await benchmarkCommand(c);
  const base = run({ infra_plan: tag, infra_cards: "1" });
  // A matched closed loop with one request more than the replay limit (262144).
  const n = 262145;
  const row = base.rows[0]!;
  const big = {
    ...base,
    n,
    rows: Array.from({ length: n }, () => ({ ...row, arrivalMs: 0 })),
  };
  const check = reconcileSync(c, big);
  expect(check).toMatchObject({
    tier: "diagnostic",
    tag: "match",
    cardStatus: "match",
    canReplay: false,
    accuracyEligible: false,
    outputPerCard: null,
  });
  expect(check.differences.join("、")).toMatch(/262144/);
  expect(() => experimentForRun(c, big)).toThrow(/262144/);

  // Arrival times beyond the trace validator's safe integer range are rejected the same way.
  const far = { ...base, rows: base.rows.map((x, i) => ({ ...x, arrivalMs: i * 2 ** 60 })) };
  const farCheck = reconcileSync(c, far);
  expect(farCheck).toMatchObject({ tier: "diagnostic", canReplay: false, accuracyEligible: false });
  expect(() => experimentForRun(c, far)).toThrow(/arrivalMs/);

  // Digest conflicts remain rejected.
  expect(reconcileSync(c, { ...big, tag: "b".repeat(64) }).tier).toBe("rejected");
  // A normal matched report keeps replay and accuracy eligibility.
  expect(reconcileSync(c, base)).toMatchObject({ tier: "matched", canReplay: true, accuracyEligible: true });
});

it("P3-A9: scoreReplay returns null instead of Infinity across JS, JSON, and React UI on extreme observations", async () => {
  const { tag } = await benchmarkCommand(c);
  const cases = [
    {
      name: "huge-duration",
      patch: {
        infra_plan: tag,
        infra_cards: "1",
        duration: 1.5e305,
        start_times: [0, 0],
        latencies: [1.5e305, 1.5e305],
        ttfts: [1.5e305, 1.5e305],
        output_throughput: 8 / 1.5e305,
      },
      expectNullOutput: true,
      expectNullTtft: false,
    },
    {
      name: "tiny-ttft",
      patch: {
        infra_plan: tag,
        infra_cards: "1",
        duration: 1,
        start_times: [0, 0],
        latencies: [0.5, 0.5],
        ttfts: [1e-310, 1e-310],
        output_throughput: 8,
      },
      expectNullOutput: false,
      expectNullTtft: true,
    },
  ] as const;

  for (const tc of cases) {
    const r = run(tc.patch);
    const check = reconcileSync(c, r);
    expect(check).toMatchObject({ tier: "matched", canReplay: true, accuracyEligible: true });
    const x = runExperiment(experimentForRun(c, r));
    const score = scoreReplay(r, x);
    expect(score).not.toBeNull();
    if (!score) throw Error(tc.name);
    if (tc.expectNullOutput) expect(score.output).toBeNull();
    if (tc.expectNullTtft) {
      expect(score.p50.ttft).toBeNull();
      expect(score.p95.ttft).toBeNull();
    }
    for (const v of [score.output, score.p50.ttft, score.p50.tpot, score.p95.ttft, score.p95.tpot])
      if (v !== null) expect(Number.isFinite(v)).toBe(true);
    expect(JSON.parse(JSON.stringify(score))).toEqual(score);

    const browserOut = runInBrowser(
      structuredClone(
        buildSimulationRequest({
          m,
          s,
          input: c.w.input,
          output: c.w.output,
          concurrency: c.w.concurrency,
          isolated: c.w.isolated,
          arrival: "burst",
          trace: r,
        }),
      ),
    );
    expect(browserOut.score).toEqual(score);
    const headerHtml = renderToStaticMarkup(createElement(LatencyHeader, { data: browserOut, w: c.w }));
    expect(headerHtml).not.toMatch(/∞|Infinity/);
    const benchHtml = renderBench(c, r, check);
    expect(benchHtml).not.toMatch(/∞|Infinity/);
  }
});

it("M1-WP1 PR-1A: preserves exact parity across sim-layer primitives, measurementCore, workload, and publicIdentity", async () => {
  // 1. sim/shared/sha256 NIST vectors & facade identity
  expect(simSha256Hex).toBe(sha256Hex);
  expect(simSha256Hex(new Uint8Array())).toBe(
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  );
  expect(simSha256Hex(new TextEncoder().encode("abc"))).toBe(
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );

  // 2. sim/pareto/a3/measurements readMeasurement handles UTF-8 BOM & exports identical symbols
  expect(simReadMeasurement).toBe(readMeasurement);
  expect(simAsDiagnosticBench).toBe(asDiagnosticBench);
  expect(SIM_DIAGNOSTIC_ONLY_REASON).toContain("诊断模式");
  const bomJson =
    "\uFEFF" +
    JSON.stringify({
      num_prompts: 2,
      completed: 2,
      failed: 0,
      max_concurrency: 2,
      request_rate: "inf",
      duration: 1,
      input_lens: [128, 128],
      output_lens: [4, 4],
      ttfts: [0.1, 0.2],
      latencies: [0.7, 0.8],
      start_times: [13, 13.1],
      total_input_tokens: 256,
      total_output_tokens: 8,
      output_throughput: 8,
    });
  expect(simReadMeasurement(bomJson).n).toBe(2);

  // 3. pure workload defaults stay aligned with planning.ts example & deployPack matches archive.pack
  expect(pureDefaultLoad).toEqual(defaultLoad);
  expect({
    input: pureDefaultLoad.input,
    output: pureDefaultLoad.output,
    first: pureDefaultLoad.first,
    next: pureDefaultLoad.next,
    qps: pureDefaultLoad.qps,
    reserve: pureDefaultLoad.reserve,
    budget: pureDefaultLoad.budget,
    percentile: pureDefaultLoad.percentile,
  }).toEqual({
    input: planningExample.input,
    output: planningExample.output,
    first: planningExample.first,
    next: planningExample.next,
    qps: planningExample.qps,
    reserve: planningExample.reserve,
    budget: planningExample.budget,
    percentile: planningExample.percentile,
  });
  expect(pureValidWorkload(pureDefaultLoad)).toBe(true);
  expect(packDeployConfig(c, "parity")).toBe(pack(c, "parity"));

  // 4. publicIdentity matches evidence re-export
  expect(publicIdentityName).toBe(evidenceModelName);
  expect(publicIdentityName(m)).toBe("Qwen3-8B");

  // 5. measurementCore accepts structural DeploymentPlanSummary with zero ./plan solve() calls
  const solved = solve(c.m, c.s, c.w.isolated);
  const minimalSummary: DeploymentPlanSummary = {
    cards: solved.cards,
    pd: solved.pd,
    verdict: solved.verdict,
    support: solved.support.map((item) => ({
      unsupported: item.unsupported,
      env: { commit: item.env.commit },
    })),
    plans: solved.plans.map((p) => ({
      inputSummary: { maxModelLen: p.inputSummary.maxModelLen },
    })),
  };
  const cmdViaCore = await benchmarkCommandForPlan(c, minimalSummary);
  const cmdViaFacade = await benchmarkCommand(c);
  expect(cmdViaCore).toEqual(cmdViaFacade);

  const report = run({ infra_plan: cmdViaCore.tag, infra_cards: String(cmdViaCore.cards) });
  expect(reconcileWithPlan(c, report, minimalSummary)).toEqual(reconcileSync(c, report));
  expect(experimentForPlan(c, report, minimalSummary)).toEqual(experimentForRun(c, report));
});

it("M1-WP1 / P2-WP1: enforces strict side-effect isolation in studioImportTasks, measurementCore, workload, deployPack, and sim primitives", () => {
  const readSrc = (relPath: string) => readFileSync(new URL(relPath, import.meta.url), "utf8");

  const workerSrc = readSrc("./studioImportTasks.ts");
  expect(workerSrc).not.toMatch(/from\s+["']\.\/measurement["']/);
  expect(workerSrc).not.toMatch(/from\s+["']\.\/plan["']/);
  expect(workerSrc).toMatch(/from\s+["']\.\.\/\.\.\/\.\.\/sim\/pareto\/a3\/measurements["']/);

  const coreSrc = readSrc("./measurementCore.ts");
  expect(coreSrc).not.toMatch(/from\s+["']\.\/plan["']/);
  expect(coreSrc).not.toMatch(/from\s+["']\.\/archive["']/);
  expect(coreSrc).not.toMatch(/from\s+["']\.\/performance["']/);
  expect(coreSrc).not.toMatch(/from\s+["']\.\/route["']/);
  expect(coreSrc).not.toMatch(/modelslim/);

  const workloadSrc = readSrc("./workload.ts");
  // Only a type-only import of Goal is allowed; zero runtime imports
  expect(workloadSrc).not.toMatch(/^import\s+(?!type\b)/m);

  const packSrc = readSrc("./deployPack.ts");
  expect(packSrc).not.toMatch(/import\s+(?!type\b)[^;]*from\s+["']\.\/plan["']/);
  expect(packSrc).not.toMatch(/modelslim/);

  const identitySrc = readSrc("../../../sim/modelspec/publicIdentity.ts");
  expect(identitySrc).not.toMatch(/corpus|public\.json|kernels/);

  const shaSrc = readSrc("../../../sim/shared/sha256.ts");
  expect(shaSrc).not.toMatch(/^\s*import\b/m);
});
