import { describe, expect, it } from "vitest";
import {
  AISBENCH_P99_36_SAMPLES_FIXTURE,
  AISBENCH_TPOT_VS_ITL_TWO_REQ_FIXTURE,
  S5_C24_BATCH4096_GOODPUT_FIXTURE,
} from "../../../../../tests/fixtures/workbench-v25/goldenFixturesV25";
import {
  diffAisBenchReports,
  importAisBenchPerformanceFile,
  parseAisBenchCsv,
  parseAisBenchJson,
} from "../aisBenchImport";
import {
  AISBENCH_STATS,
  buildAisBenchReport,
  buildGoodputMigrationAuditMembers,
  type ClientSample,
  clientSamplesFromSimulateResult,
  computeGoodputMigration,
} from "../aisBenchMetrics";
import { type Job, limitsFromPlan, type MixedStepTraceFrame, simulate } from "../events";
import { GLM52_BASELINE_SCRIPT, GLM52_CHALLENGE_ID, GLM52_SYNTHETIC_JOBS } from "../glm52ChallengePreset";
import {
  getCellEvidence,
  locateContributor,
  pickPrimaryContributor,
  reverseLocate,
  reverseLocateStepIntervals,
  stepEvidenceFromMixedFrames,
} from "../metricEvidence";
import { operatorClock, type StepBill } from "../operatorClock";
import { evaluateWorkbenchDeployment } from "../workbenchTrace";
import { DEFAULT_V25_SLO, type Evidence, type Slo } from "../workbenchV25Contracts";

const SIM_EVIDENCE: Evidence = {
  kind: "sim",
  ledgerKey: "ledger-test",
  clockRev: "v25.1",
  conditional: false,
};

function makeSimpleSample(
  reqId: number,
  opts: {
    sentMs?: number;
    ttftMs: number;
    intervalsMs?: readonly number[];
    outputTokens?: number;
    inputTokens?: number;
    status?: ClientSample["status"];
    finishReason?: string | null;
    preemptions?: number | null;
  },
): ClientSample {
  const sentMs = opts.sentMs ?? 0;
  const firstMs = sentMs + opts.ttftMs;
  const intervals = opts.intervalsMs ?? [20];
  const outputTokens = opts.outputTokens ?? intervals.length + 1;
  let cur = firstMs;
  const events: { id: string; tMs: number; tokens: number | null }[] = [
    { id: `req:${reqId}:out:0`, tMs: firstMs, tokens: 1 },
  ];
  if (outputTokens > 1) {
    for (let j = 0; j < intervals.length; j++) {
      cur += intervals[j]!;
      events.push({ id: `req:${reqId}:out:${j + 1}`, tMs: cur, tokens: 1 });
    }
  }
  const endMs = cur;
  return {
    reqId,
    sourceKey: `req:${reqId}`,
    status: opts.status ?? "success",
    scheduledMs: sentMs,
    sentMs,
    firstMs,
    endMs,
    events,
    inputTokens: opts.inputTokens ?? 512,
    outputTokens,
    finishReason: opts.finishReason === undefined ? "stop" : opts.finishReason,
    preemptions: opts.preemptions === undefined ? 0 : opts.preemptions,
    failureCode: null,
  };
}

describe("AISBench Metrics Core & Statistical Micro-Fixtures (§5.1–§5.2)", () => {
  it("computes exact 36-sample P99 linear contributor weights (35th: 0.35, 36th: 0.65) and aboveThreshold/tied sets", () => {
    const samples: ClientSample[] = Array.from({ length: 36 }, (_, idx) =>
      makeSimpleSample(idx, {
        sentMs: 0,
        ttftMs: (idx + 1) * 10, // 10, 20, ..., 360 ms
        intervalsMs: [20],
        outputTokens: 2,
      }),
    );

    const report = buildAisBenchReport({
      pointId: "pt-36",
      runId: "run-36",
      evidence: SIM_EVIDENCE,
      samples,
      slo: DEFAULT_V25_SLO,
    });

    const p99 = report.sampleRows.TTFT.cells.P99;
    expect(p99.missing).toBeNull();
    // h = 35 * 0.99 = 34.65 => 350 + (360 - 350) * 0.65 = 356.5
    expect(p99.value).toBeCloseTo(356.5, 9);
    expect(p99.links).not.toBeNull();
    expect(p99.links!.contributors).toHaveLength(2);

    const [lo, hi] = p99.links!.contributors;
    expect(lo!.reqId).toBe(AISBENCH_P99_36_SAMPLES_FIXTURE.lowerIndex0Based); // 34 (1-based 35th)
    expect(hi!.reqId).toBe(AISBENCH_P99_36_SAMPLES_FIXTURE.upperIndex0Based); // 35 (1-based 36th)
    expect(lo!.weight).toBeCloseTo(AISBENCH_P99_36_SAMPLES_FIXTURE.lowerWeight, 9); // 0.35
    expect(hi!.weight).toBeCloseTo(AISBENCH_P99_36_SAMPLES_FIXTURE.upperWeight, 9); // 0.65
    expect(p99.links!.contributorReqIds).toEqual([34, 35]);
    // Strict > 356.5 -> only req 35 (value 360)
    expect(p99.links!.aboveThresholdReqIds).toEqual([35]);
    expect(p99.links!.tiedReqIds).toEqual([]);

    // Highest-weight contributor picked by pickPrimaryContributor is req 35 (0.65 > 0.35)
    const primary = pickPrimaryContributor(p99.links);
    expect(primary?.reqId).toBe(35);

    // Single-run Goodput only fills scalar, NEVER populates repetitions 8-column row
    expect(report.totals.Goodput.scalar.value).not.toBeNull();
    expect(report.totals.Goodput.repetitions).toBeNull();

    // Avg weights are 1/36 each
    const avg = report.sampleRows.TTFT.cells.Avg;
    expect(avg.links?.contributors).toHaveLength(36);
    expect(avg.links?.contributors[0]?.weight).toBeCloseTo(1 / 36, 9);
  });

  it("matches exact 2-request TPOT vs ITL micro-fixture (TPOT Avg=60ms, ITL Avg=28ms, N_req=2, N_itl=10, ITL P99=92.8ms)", () => {
    const [r0, r1] = AISBENCH_TPOT_VS_ITL_TWO_REQ_FIXTURE.requests;
    const samples: ClientSample[] = [
      makeSimpleSample(r0.reqId, {
        sentMs: 0,
        ttftMs: 50,
        intervalsMs: r0.intervalsMs,
        outputTokens: r0.outputTokens,
      }),
      makeSimpleSample(r1.reqId, {
        sentMs: 0,
        ttftMs: 50,
        intervalsMs: r1.intervalsMs,
        outputTokens: r1.outputTokens,
      }),
    ];

    const report = buildAisBenchReport({
      pointId: "pt-2req",
      runId: "run-2req",
      evidence: SIM_EVIDENCE,
      samples,
      slo: DEFAULT_V25_SLO,
    });

    expect(report.requestCount).toBe(AISBENCH_TPOT_VS_ITL_TWO_REQ_FIXTURE.expectedRequestCount);
    expect(report.itlRequestCount).toBe(AISBENCH_TPOT_VS_ITL_TWO_REQ_FIXTURE.expectedItlRequestCount);
    expect(report.itlIntervalCount).toBe(AISBENCH_TPOT_VS_ITL_TWO_REQ_FIXTURE.expectedItlIntervalCount);

    expect(report.sampleRows.TPOT.sampleCount).toBe(2);
    expect(report.sampleRows.TPOT.cells.Avg.value).toBeCloseTo(
      AISBENCH_TPOT_VS_ITL_TWO_REQ_FIXTURE.expectedTpotAvgMs,
      9,
    );

    expect(report.sampleRows.ITL.sampleUnit).toBe("interval");
    expect(report.sampleRows.ITL.sampleCount).toBe(10);
    expect(report.sampleRows.ITL.requestCount).toBe(2);
    expect(report.sampleRows.ITL.cells.Avg.value).toBeCloseTo(
      AISBENCH_TPOT_VS_ITL_TWO_REQ_FIXTURE.expectedItlAvgMs,
      9,
    );
    expect(report.sampleRows.ITL.cells.P99.value).toBeCloseTo(
      AISBENCH_TPOT_VS_ITL_TWO_REQ_FIXTURE.expectedItlP99Ms,
      9,
    );
  });

  it("enforces single-token TPOT exclusion from ordinary distribution and all 3 Slo.singleToken policies", () => {
    const samples: ClientSample[] = [
      makeSimpleSample(0, { sentMs: 0, ttftMs: 100, intervalsMs: [], outputTokens: 1 }),
      makeSimpleSample(1, { sentMs: 0, ttftMs: 100, intervalsMs: [40, 40], outputTokens: 3 }),
      makeSimpleSample(2, { sentMs: 0, ttftMs: 100, intervalsMs: [60, 60], outputTokens: 3 }),
    ];

    const baseSlo: Omit<Slo, "singleToken"> = {
      ttftMs: 500,
      tpotMs: 100,
      e2elMs: 5000,
      maxItlMs: null,
      requireUntruncated: false,
    };

    const rZero = buildAisBenchReport({
      pointId: "pt-st-zero",
      runId: "run-st-zero",
      evidence: SIM_EVIDENCE,
      samples,
      slo: { ...baseSlo, singleToken: "zeroForSlo" },
    });
    // Single-token 0 NEVER enters ordinary TPOT percentiles!
    expect(rZero.sampleRows.TPOT.sampleCount).toBe(2);
    expect(rZero.sampleRows.TPOT.cells.Min.value).toBeCloseTo(40, 9);
    expect(rZero.sampleRows.TPOT.cells.Avg.value).toBeCloseTo(50, 9);
    expect(rZero.counts.passed).toBe(3);
    expect(rZero.counts.excluded).toBe(0);

    const rExclude = buildAisBenchReport({
      pointId: "pt-st-exc",
      runId: "run-st-exc",
      evidence: SIM_EVIDENCE,
      samples,
      slo: { ...baseSlo, singleToken: "exclude" },
    });
    expect(rExclude.sampleRows.TPOT.sampleCount).toBe(2);
    expect(rExclude.counts.passed).toBe(2);
    expect(rExclude.counts.excluded).toBe(1);

    const rFail = buildAisBenchReport({
      pointId: "pt-st-fail",
      runId: "run-st-fail",
      evidence: SIM_EVIDENCE,
      samples,
      slo: { ...baseSlo, singleToken: "fail" },
    });
    expect(rFail.sampleRows.TPOT.sampleCount).toBe(2);
    expect(rFail.counts.passed).toBe(2);
    expect(rFail.counts.excluded).toBe(0);
  });

  it("handles all-failed runs, zero-window, missing SLO fields, and multi-run repetitions honestly", () => {
    const failedSamples: ClientSample[] = [
      makeSimpleSample(0, { sentMs: 0, ttftMs: 0, status: "failed" }),
      makeSimpleSample(1, { sentMs: 100, ttftMs: 0, status: "timeout" }),
    ];

    const rAllFailed = buildAisBenchReport({
      pointId: "pt-fail",
      runId: "run-fail",
      evidence: SIM_EVIDENCE,
      samples: failedSamples,
      window: { kind: "full", rangeMs: [0, 1000] },
      slo: DEFAULT_V25_SLO,
    });
    expect(rAllFailed.totals.OutputTokenThroughput.scalar.value).toBe(0);
    expect(rAllFailed.totals.RequestThroughput.scalar.value).toBe(0);
    expect(rAllFailed.totals.Goodput.scalar.value).toBe(0);
    expect(rAllFailed.totals.SuccessRate.scalar.value).toBe(0);
    expect(rAllFailed.totals.Failed.scalar.value).toBe(1);
    expect(rAllFailed.totals.Timeout.scalar.value).toBe(1);
    expect(rAllFailed.sampleRows.TTFT.cells.P95.missing).toBe("empty");

    // Zero-window case
    const rZeroWin = buildAisBenchReport({
      pointId: "pt-zw",
      runId: "run-zw",
      evidence: SIM_EVIDENCE,
      samples: [makeSimpleSample(0, { sentMs: 100, ttftMs: 0, intervalsMs: [], outputTokens: 1 })],
      window: { kind: "custom", rangeMs: [100, 100] },
      slo: DEFAULT_V25_SLO,
    });
    expect(rZeroWin.totals.OutputTokenThroughput.scalar.missing).toBe("zero-window");
    expect(rZeroWin.totals.Goodput.scalar.missing).toBe("zero-window");
    expect(rZeroWin.totals.MeanConcurrency.scalar.missing).toBe("zero-window");

    // Missing finishReason when requireUntruncated=true -> Goodput null (never assumed pass)
    const missingFinishSample = makeSimpleSample(0, {
      sentMs: 0,
      ttftMs: 100,
      intervalsMs: [20],
      outputTokens: 2,
      finishReason: null,
    });
    const rMissingSlo = buildAisBenchReport({
      pointId: "pt-mslo",
      runId: "run-mslo",
      evidence: SIM_EVIDENCE,
      samples: [missingFinishSample],
      slo: { ...DEFAULT_V25_SLO, requireUntruncated: true },
    });
    expect(rMissingSlo.totals.Goodput.scalar.value).toBeNull();
    expect(rMissingSlo.totals.Goodput.scalar.missing).toBe("insufficient-detail");
    expect(rMissingSlo.totals.Truncation.scalar.missing).toBe("not-collected");

    // Multi-run repetitions populate WindowRow.repetitions with sampleUnit = "run"
    const rep1 = buildAisBenchReport({
      pointId: "pt-rep",
      runId: "run-1",
      evidence: SIM_EVIDENCE,
      samples: [makeSimpleSample(0, { sentMs: 0, ttftMs: 100, intervalsMs: [20], outputTokens: 2 })],
      window: { kind: "full", rangeMs: [0, 1000] },
      slo: DEFAULT_V25_SLO,
    });
    const rep2 = buildAisBenchReport({
      pointId: "pt-rep",
      runId: "run-2",
      evidence: SIM_EVIDENCE,
      samples: [
        makeSimpleSample(0, { sentMs: 0, ttftMs: 100, intervalsMs: [20], outputTokens: 2 }),
        makeSimpleSample(1, { sentMs: 0, ttftMs: 120, intervalsMs: [20], outputTokens: 2 }),
      ],
      window: { kind: "full", rangeMs: [0, 1000] },
      slo: DEFAULT_V25_SLO,
    });
    const rAgg = buildAisBenchReport({
      pointId: "pt-rep",
      runId: "run-agg",
      evidence: SIM_EVIDENCE,
      samples: [makeSimpleSample(0, { sentMs: 0, ttftMs: 100, intervalsMs: [20], outputTokens: 2 })],
      window: { kind: "full", rangeMs: [0, 1000] },
      slo: DEFAULT_V25_SLO,
      repetitions: [rep1, rep2],
    });
    expect(rAgg.totals.Goodput.repetitions).not.toBeNull();
    expect(rAgg.totals.Goodput.repetitions!.sampleUnit).toBe("run");
    expect(rAgg.totals.Goodput.repetitions!.cells.Avg.value).toBeCloseTo(1.5, 9);
    expect(rAgg.totals.Goodput.repetitions!.cells.Avg.links?.contributorRunIds).toEqual(["run-1", "run-2"]);
  });
});

describe("S5 C=24 Golden Goodput Migration & #25 Step 197 Bidirectional Locate (§5.3 & §7.1)", () => {
  function runS5ClosedLoop(batchBudget: number) {
    const dep = evaluateWorkbenchDeployment({
      model: { presetId: GLM52_CHALLENGE_ID },
      scriptText: GLM52_BASELINE_SCRIPT,
      overrides: {
        ...S5_C24_BATCH4096_GOODPUT_FIXTURE.sharedOverrides,
        maxNumBatchedTokens: batchBudget,
      },
    });
    const limits = limitsFromPlan(dep.primaryPlan, "conditional");
    const clock = operatorClock(dep.primaryPlan);
    const jobs: Job[] = [];
    for (let round = 0; round < S5_C24_BATCH4096_GOODPUT_FIXTURE.workload.repeatRounds; round++) {
      for (const j of GLM52_SYNTHETIC_JOBS) {
        jobs.push({ arrivalMs: 0, input: j.input, output: j.output });
      }
    }
    const frames: MixedStepTraceFrame<StepBill>[] = [];
    const writeTimesByReq = new Map<number, number[]>();
    const sim = simulate(limits, jobs, clock, {
      clientConcurrency: S5_C24_BATCH4096_GOODPUT_FIXTURE.workload.concurrency,
      onStepTrace: (frame) => {
        frames.push(frame);
        for (const lane of frame.lanes) {
          for (const item of lane.active) {
            if (item.outputOrdinal > 0) {
              let list = writeTimesByReq.get(item.id);
              if (!list) {
                list = [];
                writeTimesByReq.set(item.id, list);
              }
              list.push(frame.endMs);
            }
          }
        }
      },
    });
    const samples = clientSamplesFromSimulateResult(
      sim.requests.map((r) => ({
        ...r,
        writeTimestampsMs: writeTimesByReq.get(r.id),
      })),
    );
    return { dep, sim, frames, samples };
  }

  it("reproduces exact S5 C=24 (8192 vs 4096) metrics: 75->44 passed, 37 lost, 6 gained, net -31, and locates #25 stepIndex=197", () => {
    const runA = runS5ClosedLoop(S5_C24_BATCH4096_GOODPUT_FIXTURE.batchBudgetA);
    const runB = runS5ClosedLoop(S5_C24_BATCH4096_GOODPUT_FIXTURE.batchBudgetB);

    const reportA = buildAisBenchReport({
      pointId: "s5-c24-A",
      runId: "run-s5-A",
      evidence: SIM_EVIDENCE,
      samples: runA.samples,
      slo: DEFAULT_V25_SLO,
    });
    const reportB = buildAisBenchReport({
      pointId: "s5-c24-B",
      runId: "run-s5-B",
      evidence: SIM_EVIDENCE,
      samples: runB.samples,
      slo: DEFAULT_V25_SLO,
    });

    const ref = S5_C24_BATCH4096_GOODPUT_FIXTURE.summary;
    expect(reportA.requestCount).toBe(144);
    expect(reportB.requestCount).toBe(144);
    expect(reportA.totals.Duration.scalar.value!).toBeCloseTo(ref.windowDurationSecA, 3);
    expect(reportB.totals.Duration.scalar.value!).toBeCloseTo(ref.windowDurationSecB, 3);
    expect(reportA.totals.OutputTokenThroughput.scalar.value!).toBeCloseTo(ref.outputTokPerSecA, 2);
    expect(reportB.totals.OutputTokenThroughput.scalar.value!).toBeCloseTo(ref.outputTokPerSecB, 2);
    expect(reportA.totals.Goodput.scalar.value!).toBeCloseTo(ref.goodputReqPerSecA, 5);
    expect(reportB.totals.Goodput.scalar.value!).toBeCloseTo(ref.goodputReqPerSecB, 5);
    expect(reportA.totals.Goodput.scalar.value!.toFixed(3)).toBe(ref.goodputDisplayA);
    expect(reportB.totals.Goodput.scalar.value!.toFixed(3)).toBe(ref.goodputDisplayB);

    const migration = computeGoodputMigration(runA.samples, runB.samples, DEFAULT_V25_SLO);
    expect(migration.cohortMatched).toBe(true);
    expect(migration.baselinePassedCount).toBe(ref.passedA); // 75
    expect(migration.candidatePassedCount).toBe(ref.passedB); // 44
    expect(migration.lostReqIds).toHaveLength(ref.lostCount); // 37
    expect(migration.gainedReqIds).toHaveLength(ref.gainedCount); // 6
    expect(migration.netDelta).toBe(ref.netDelta); // -31
    expect(migration.lostReqIds).toContain(S5_C24_BATCH4096_GOODPUT_FIXTURE.focusRequest25.reqId); // #25 (reqId 24)

    // Forward locate #25 on Side B TPOT -> longest mixed compute step = stepIndex 197
    const req25B = runB.samples.find((s) => s.reqId === 24)!;
    const tpotRefB = reportB.sampleRows.TPOT.cells.Avg.links!.contributors.find((c) => c.reqId === 24)!;
    expect(tpotRefB.value).toBeCloseTo(S5_C24_BATCH4096_GOODPUT_FIXTURE.focusRequest25.tpotMsB, 2);

    const stepsB = stepEvidenceFromMixedFrames(runB.frames, "M01");
    const located = locateContributor(tpotRefB, "TPOT", {
      pointId: "s5-c24-B",
      runId: "run-s5-B",
      evidence: SIM_EVIDENCE,
      runBoundsMs: reportB.window.rangeMs!,
      requests: [
        {
          reqId: req25B.reqId,
          sentMs: req25B.sentMs!,
          firstMs: req25B.firstMs,
          endMs: req25B.endMs,
        },
      ],
      steps: stepsB,
    });

    const refStep = S5_C24_BATCH4096_GOODPUT_FIXTURE.focusRequest25.longestMixedStepB;
    expect(located).not.toBeNull();
    expect(located!.attributionKind).toBe("mixed-step");
    expect(located!.unattributed).toBe(false);
    expect(located!.focus.reqId).toBe(24);
    expect(located!.focus.stepIndex).toBe(refStep.stepIndex); // 197
    const expectedMid = (refStep.startMs + refStep.endMs) / 2;
    expect(located!.focus.clockMs).toBeCloseTo(expectedMid, 6);
    const expectedDur = refStep.endMs - refStep.startMs;
    expect(located!.focus.rangeMs[0]).toBeCloseTo(refStep.startMs - expectedDur * 0.1, 4);
    expect(located!.focus.rangeMs[1]).toBeCloseTo(refStep.endMs + expectedDur * 0.1, 4);

    // Reverse locate from step 197 overlapping ITL intervals back into AISBench ITL distribution
    const stepItls = reverseLocateStepIntervals([refStep.startMs, refStep.endMs], reportB);
    expect(stepItls.length).toBeGreaterThan(0);
    const req25Itl = stepItls.find((entry) => entry.ref.reqId === 24);
    expect(req25Itl).toBeDefined();
    expect(req25Itl!.reverse.value).toBeGreaterThan(expectedDur - 1e-6);
    expect(req25Itl!.reverse.rankRange).not.toBeNull();
    expect(req25Itl!.reverse.sampleCount).toBe(reportB.itlIntervalCount);

    // Reverse locate specific ITL interval directly
    const revSingle = reverseLocate(
      {
        runId: "run-s5-B",
        reqId: 24,
        intervalIndex: req25Itl!.ref.intervalIndex,
        eventId: req25Itl!.ref.eventId,
      },
      "ITL",
      reportB,
    );
    expect(revSingle.value).toBeCloseTo(req25Itl!.ref.value, 9);
    expect(revSingle.contributingStats).toContain("Avg");

    // P1-03: cross-run SampleRef MUST be rejected by locateContributor & reverseLocate
    const crossRunLocated = locateContributor({ ...tpotRefB, runId: "run-s5-A" }, "TPOT", {
      pointId: "s5-c24-B",
      runId: "run-s5-B",
      evidence: SIM_EVIDENCE,
      runBoundsMs: reportB.window.rangeMs!,
      requests: [
        {
          reqId: req25B.reqId,
          sentMs: req25B.sentMs!,
          firstMs: req25B.firstMs,
          endMs: req25B.endMs,
        },
      ],
      steps: stepsB,
    });
    expect(crossRunLocated).toBeNull();
    const crossRunReverse = reverseLocate(
      { runId: "run-s5-A", reqId: 24, intervalIndex: null, eventId: null },
      "TPOT",
      reportB,
    );
    expect(crossRunReverse.matchedRef).toBeNull();

    // P1-04: buildGoodputMigrationAuditMembers reconstructs all 37 lost & 6 gained members with exact #25 TPOT violation
    const audit = buildGoodputMigrationAuditMembers({
      migration,
      reportA,
      reportB,
      slo: DEFAULT_V25_SLO,
    });
    expect(audit.lost).toHaveLength(37);
    expect(audit.gained).toHaveLength(6);
    const member25 = audit.lost.find((m) => m.targetReqId === 24)!;
    expect(member25).toBeDefined();
    expect(member25.primaryMetric).toBe("TPOT");
    expect(member25.violations.some((v) => v.metric === "TPOT" && v.actualMs > 150)).toBe(true);
    expect(member25.targetRef?.runId).toBe("run-s5-B");
  });
});

describe("External AISBench CSV/JSON Import & Summary Jump Guard (§5.2)", () => {
  const SAMPLE_AISBENCH_CSV = [
    "Performance Parameters,Stage,Average,Min,Max,Median,P75,P90,P99,N",
    "TTFT,total,1.25 s,0.40 s,4.50 s,1.10 s,1.60 s,2.20 s,4.10 s,64",
    "TPOT,total,42.5 ms,18.0 ms,120.0 ms,40.0 ms,55.0 ms,78.0 ms,112.0 ms,64",
    "ITL,total,38.0 ms,15.0 ms,240.0 ms,34.0 ms,48.0 ms,70.0 ms,210.0 ms,64",
    "Output Token Throughput,total,312.4 tok/s,,,,,,,",
    "Request Throughput,total,1.85 req/s,,,,,,,",
    "Benchmark Duration,total,34.6 s,,,,,,,",
  ].join("\n");

  it("parses AISBench CSV with Median->P50, keeps missing P95 as not-collected, sets links=null, and disables live jump", () => {
    const res = parseAisBenchCsv(SAMPLE_AISBENCH_CSV, {
      sourceKey: "aisbench_run1.csv",
      toolVersion: "0.4.2",
    });

    const r = res.importedReport;
    expect(r.evidence).toEqual({
      kind: "measured",
      sourceKey: "aisbench_run1.csv",
      detail: "summary",
    });
    expect(r.sampleRows.TTFT.cells.Avg.value).toBeCloseTo(1250, 6);
    expect(r.sampleRows.TTFT.cells.P50.value).toBeCloseTo(1100, 6);
    expect(r.sampleRows.TTFT.cells.P95.value).toBeNull();
    expect(r.sampleRows.TTFT.cells.P95.missing).toBe("not-collected");
    expect(r.sampleRows.TTFT.cells.P99.value).toBeCloseTo(4100, 6);
    expect(r.sampleRows.TTFT.sourceN).toBe(64);
    expect(r.itlIntervalCount).toBeNull(); // Never fabricated from N!
    expect(r.totals.OutputTokenThroughput.scalar.value).toBeCloseTo(312.4, 6);
    expect(r.totals.Duration.scalar.value).toBeCloseTo(34.6, 6);

    // Every cell MUST have links === null
    for (const stat of AISBENCH_STATS) {
      expect(r.sampleRows.TTFT.cells[stat].links).toBeNull();
    }

    const ev = getCellEvidence(r, {
      pointId: r.pointId,
      runId: r.runId,
      cell: { scope: "samples", metric: "TTFT", stat: "P99" },
    });
    expect(ev.canLocateLive).toBe(false);
    expect(ev.disabledReason).toContain("汇总");

    // locateContributor strictly returns null for summary-only imports
    const located = locateContributor(
      {
        runId: r.runId,
        reqId: 0,
        sourceKey: "req:0",
        intervalIndex: null,
        eventId: null,
        lane: null,
        stepIndex: null,
        rangeMs: [0, 1000],
        value: 4100,
        weight: 1,
      },
      "TTFT",
      {
        pointId: r.pointId,
        runId: r.runId,
        evidence: r.evidence,
        runBoundsMs: [0, 34600],
      },
    );
    expect(located).toBeNull();
  });

  it("parses JSON with client details into dual immutable imported + derived reports and diffs them", () => {
    const jsonPayload = JSON.stringify({
      version: "0.4.2",
      stage: "steady",
      summary: {
        TTFT: { Average: 150, Min: 100, Median: 150, P95: 195, P99: 199, Max: 200, N: 2 },
      },
      details: [
        {
          reqId: 0,
          sentMs: 0,
          firstMs: 100,
          endMs: 140,
          inputTokens: 256,
          outputTokens: 3,
          finishReason: "stop",
          events: [
            { id: "e0", tMs: 100, tokens: 1 },
            { id: "e1", tMs: 120, tokens: 1 },
            { id: "e2", tMs: 140, tokens: 1 },
          ],
        },
        {
          reqId: 1,
          sentMs: 10,
          firstMs: 210,
          endMs: 290,
          inputTokens: 256,
          outputTokens: 3,
          finishReason: "stop",
          events: [
            { id: "e3", tMs: 210, tokens: 1 },
            { id: "e4", tMs: 250, tokens: 1 },
            { id: "e5", tMs: 290, tokens: 1 },
          ],
        },
      ],
    });

    const res = parseAisBenchJson(jsonPayload, {
      sourceKey: "client_detail.json",
      slo: DEFAULT_V25_SLO,
    });
    expect(res.derivedReport).not.toBeNull();
    expect(res.importedReport.pointId).not.toBe(res.derivedReport!.pointId);
    expect(res.derivedReport!.sampleRows.TTFT.cells.Avg.value).toBeCloseTo(150, 9);
    expect(res.derivedReport!.sampleRows.TTFT.cells.P95.value).toBeCloseTo(195, 9);

    const diffs = diffAisBenchReports(res.importedReport, res.derivedReport!);
    const ttftAvgDiff = diffs.find((d) => d.metric === "TTFT" && d.stat === "Avg");
    expect(ttftAvgDiff?.delta).toBeCloseTo(0, 9);

    const auto = importAisBenchPerformanceFile(SAMPLE_AISBENCH_CSV, "bench.csv");
    expect(auto.importedReport.evidence.kind).toBe("measured");
  });
});
