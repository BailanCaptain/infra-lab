import { describe, expect, it } from "vitest";
import { buildAisBenchReport, clientSamplesFromPlayableSource } from "../aisBenchMetrics";
import { GLM52_BASELINE_SCRIPT, GLM52_CHALLENGE_ID } from "../glm52ChallengePreset";
import {
  nextStepAt,
  populationAt,
  representativeClock,
  runtimeAxis,
  runtimeFacts,
  runtimeJobs,
  stepTimes,
} from "../workbenchRuntime";
import { DEPLOYMENT_DEFAULTS, DUAL_DECODE, defaultRuntimeLoad } from "../workbenchSnapshots";
import { createPlayableSourceFromSummary } from "../workbenchV2Query";
import type { SweepInput } from "../workbenchV25Contracts";
import { hydratePoint, runPoint } from "../workloadSweepEngine";

describe.each(["pd", "mixed"] as const)("%s 互斥在途账本", (topology) => {
  it.each(["open", "closed"] as const)(
    "%s 到达与完成边界、倒放、单步与 SLO 摘要",
    (kind) => {
      const { slo, concurrency } = defaultRuntimeLoad(topology);
      const axis = runtimeAxis(kind, kind === "closed" ? concurrency : 4);
      const input: SweepInput = {
        jobId: "b2",
        experimentId: "b2",
        revision: 1,
        side: "A",
        tier: "full",
        slo,
        seed: 42,
        axes: [axis],
        deployment: {
          model: { presetId: GLM52_CHALLENGE_ID },
          scriptText: GLM52_BASELINE_SCRIPT,
          overrides: { ...DEPLOYMENT_DEFAULTS, ...DUAL_DECODE, topology, instanceCount: 1 },
        },
        jobs: runtimeJobs(32768),
      };
      const { point, summary } = runPoint(input, axis);
      const { summary: ledger, bundle } = hydratePoint(point.id);
      const src = createPlayableSourceFromSummary(ledger, bundle);
      const steps = stepTimes(src);
      const anchor = representativeClock(src);
      const times = [
        0,
        anchor,
        nextStepAt(steps, anchor),
        ...src.requests.flatMap((r) => [r.arrivalMs, r.endMs]),
        ...src.preemptions.map((p) => p.timeMs),
        ...src.pdReservations.flatMap((p) => [p.prefillEndMs, p.transferStartMs ?? 0, p.transferEndMs ?? 0]),
        ...steps.filter((_, i) => i % 13 === 0),
        src.playbackEndMs,
      ].reverse();
      for (const t of times) {
        const { count, population: g } = populationAt(src, t);
        const ids = Object.values(g)
          .flat()
          .map((r) => r.id);
        const expected = src.requests.filter((r) => r.arrivalMs <= t && r.endMs > t).map((r) => r.id);
        expect(ids.length).toBe(count);
        expect(ids.sort((a, b) => a - b)).toEqual(expected);
        if (kind === "closed") {
          const remaining = src.requests.filter((r) => r.endMs > t).length;
          expect(count).toBe(Math.min(remaining, concurrency));
        }
      }
      const frame = runtimeFacts(src, anchor);
      expect(frame.count).toBeGreaterThan(0);
      if (kind === "closed") expect(frame.count).toBe(concurrency);
      if (topology === "pd") {
        expect(
          frame.lanes
            .flatMap((l) => l.handoffs)
            .map((h) => h.reqId)
            .sort(),
        ).toEqual(frame.population.handoff.map((r) => r.id).sort());
        expect(frame.lanes.flatMap((l) => l.running).length).toBe(
          frame.population.prefill.length + frame.population.decode.length,
        );
        for (const l of frame.lanes)
          expect(l.handoffs.some((h) => h.reqId === l.lastDelivered?.reqId)).toBe(false);
      } else if (kind === "closed") {
        const lane = frame.lanes[0]!;
        expect(lane.step?.members.reduce((n, m) => n + m.scheduledPositions, 0)).toBe(lane.step?.tokenBudget);
        expect(lane.previous?.members.every((m) => m.phase === "decode")).toBe(true);
        const p = lane.preemption!;
        expect(p.event.evictedBlocks).toBeGreaterThan(0);
        expect(populationAt(src, p.timeMs).population.preempted.map((r) => r.id)).toContain(
          p.event.evictedReqId,
        );
      }
      const report = buildAisBenchReport({
        samples: clientSamplesFromPlayableSource(src),
        slo,
        pointId: point.id,
        runId: point.runId,
        evidence: point.evidence,
        stage: "sim",
      });
      expect(summary.outputTokPerSec).toBeCloseTo(report.totals.OutputTokenThroughput.scalar.value!, 6);
      expect(summary.goodputReqPerSec).toBeCloseTo(report.totals.Goodput.scalar.value!, 6);
      expect(summary.ttftP95Ms).toBeCloseTo(report.sampleRows.TTFT.cells.P95.value!, 5);
      expect(summary.tpotP95Ms).toBeCloseTo(report.sampleRows.TPOT.cells.P95.value!, 5);
      expect(summary.itlP95Ms).toBeCloseTo(report.sampleRows.ITL.cells.P95.value!, 5);
    },
    30000,
  );
});
