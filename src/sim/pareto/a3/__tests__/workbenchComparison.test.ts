import { describe, expect, it } from "vitest";
import { buildAisBenchReport, clientSamplesFromPlayableSource } from "../aisBenchMetrics";
import { GLM52_BASELINE_SCRIPT, GLM52_CHALLENGE_ID } from "../glm52ChallengePreset";
import {
  bottleneckClock,
  budgetExample,
  comparisonSnapshot,
  firstSchedulingDivergence,
  pairedRequests,
  tokenGoodput,
  topologyExample,
  waitingForDecode,
} from "../workbenchComparison";
import { runtimeAxis } from "../workbenchRuntime";
import { DEPLOYMENT_DEFAULTS, DUAL_DECODE, defaultRuntimeLoad } from "../workbenchSnapshots";
import { createPlayableSourceFromSummary } from "../workbenchV2Query";
import type { SweepInput } from "../workbenchV25Contracts";
import { hydratePoint, runPoint } from "../workloadSweepEngine";

function simulate(side: "A" | "B", example = true) {
  const { jobs, qps } = budgetExample();
  const axis = example ? runtimeAxis("open", qps) : runtimeAxis("closed", 32);
  const series: SweepInput = {
    jobId: `comparison-${side}`,
    experimentId: "comparison",
    revision: 1,
    side,
    tier: "full",
    slo: defaultRuntimeLoad("pd").slo,
    seed: 42,
    axes: [axis],
    deployment: {
      model: { presetId: GLM52_CHALLENGE_ID },
      scriptText: GLM52_BASELINE_SCRIPT,
      overrides: {
        ...DEPLOYMENT_DEFAULTS,
        ...DUAL_DECODE,
        ...(example
          ? { maxNumBatchedTokens: side === "A" ? 8192 : 4096 }
          : {
              decodeMaxNumSeqs: 16,
              prefillInstances: side === "A" ? 3 : 2,
              decodeInstances: side === "A" ? 1 : 2,
            }),
      },
    },
    jobs: example ? jobs : topologyExample(),
  };
  const { point } = runPoint(series, axis);
  const { summary, bundle } = hydratePoint(point.id);
  const src = createPlayableSourceFromSummary(summary, bundle);
  const report = buildAisBenchReport({
    pointId: point.id,
    runId: point.runId,
    evidence: point.evidence,
    samples: clientSamplesFromPlayableSource(
      src,
      series.jobs.map((j) => j.sourceKey),
    ),
    slo: series.slo,
    stage: "test",
  });
  return { src, series, report };
}
describe("A/B 事件账本", () => {
  it("预算算例第 9 条在真实调度帧首次分块，守恒且无自比较分歧", () => {
    const a = simulate("A"),
      b = simulate("B"),
      snap = comparisonSnapshot(a, b);
    console.log(
      "预算",
      snap.first,
      snap.improved,
      snap.unchanged,
      snap.regressed.length,
      a.report.sampleRows.TTFT.cells.P95.value,
      b.report.sampleRows.TTFT.cells.P95.value,
      a.report.sampleRows.TTFT.cells.P99.value,
      b.report.sampleRows.TTFT.cells.P99.value,
    );
    expect(b.report.sampleRows.TTFT.cells.P95.value!).toBeLessThan(a.report.sampleRows.TTFT.cells.P95.value!);
    expect(b.report.sampleRows.TTFT.cells.P99.value!).toBeGreaterThan(
      a.report.sampleRows.TTFT.cells.P99.value!,
    );
    expect(snap.first?.at).toBeCloseTo(2840, 5);
    expect(snap.first).toMatchObject({
      id: 8,
      a: { tokens: 6144, remaining: 0 },
      b: { tokens: 4096, remaining: 2048 },
    });
    expect(snap.improved + snap.unchanged + snap.regressed.length).toBe(snap.pairs.length);
    expect(snap.regressed.length).toBeGreaterThan(0);
    expect(snap.pairs.length).toBe(72);
    expect(firstSchedulingDivergence(a, a)).toBeNull();
    const jobs = [...a.series.jobs];
    jobs[1] = jobs[0]!;
    expect(pairedRequests({ ...a, series: { ...a.series, jobs } }, b)).toHaveLength(70);
    expect(tokenGoodput(b)).toBeLessThanOrEqual(b.report.totals.OutputTokenThroughput.scalar.value!);
  }, 30000);
  it("固定 4 机配比按真实选路比较", () => {
    const a = simulate("A", false),
      b = simulate("B", false);
    expect(a.src.deployment.hardware.totalNodes).toBe(4);
    expect(b.src.deployment.hardware.totalNodes).toBe(4);
    expect(firstSchedulingDivergence(a, b)).not.toBeNull();
    const t = bottleneckClock(a.src, b.src)!;
    expect(waitingForDecode(a.src, t).length).toBeGreaterThan(0);
    expect(waitingForDecode(b.src, t)).toHaveLength(0);
    expect(b.report.totals.OutputTokenThroughput.scalar.value!).toBeGreaterThan(
      a.report.totals.OutputTokenThroughput.scalar.value!,
    );
  }, 30000);
});
