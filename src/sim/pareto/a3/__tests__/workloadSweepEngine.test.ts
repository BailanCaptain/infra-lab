import { beforeAll, describe, expect, it } from "vitest";
import {
  S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE,
  S5_C24_BATCH4096_GOODPUT_FIXTURE,
} from "../../../../../tests/fixtures/workbench-v25/goldenFixturesV25";
import { requireSnapshot } from "../../../modelspec/presets/snapshots";
import { limitsFromPlan, simulate } from "../events";
import { GLM52_CHALLENGE_ID, GLM52_SYNTHETIC_JOBS } from "../glm52ChallengePreset";
import { ensureKernelsLoaded } from "../kernels";
import { simulateMixedFleet } from "../mixedFleetStepper";
import { operatorClock } from "../operatorClock";
import { simulatePlan } from "../simulatePlan";
import { createStepTimeCache } from "../stepTimeCache";
import { evaluateWorkbenchDeployment } from "../workbenchTrace";
import {
  type Axis,
  DEFAULT_CLOSED_CONCURRENCIES,
  DEFAULT_OPEN_RATES,
  DEFAULT_V25_SLO,
  SWEEP_ERROR_CODES,
  SWEEP_PHYSICS_SUMMARY_KEYS,
  SWEEP_SIM_SUMMARY_KEYS,
  type SweepInput,
} from "../workbenchV25Contracts";
import {
  buildSchedule,
  createSweepPointStore,
  createXorshift32,
  hydratePoint,
  resolveCapability,
  runPoint,
  SweepEngineError,
  type SweepJobWithSource,
} from "../workloadSweepEngine";

function buildRepeatedGlm52Jobs(rounds: number): readonly SweepJobWithSource[] {
  const out: SweepJobWithSource[] = [];
  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < GLM52_SYNTHETIC_JOBS.length; i++) {
      const j = GLM52_SYNTHETIC_JOBS[i]!;
      out.push({
        arrivalMs: j.arrivalMs,
        input: j.input,
        output: j.output,
        sourceKey: `glm52-36/${i + 1}/${r + 1}`,
      });
    }
  }
  return out;
}

describe("V25 workloadSweepEngine — Golden S5, Exact Cache Parity, Capability & Modes", () => {
  beforeAll(async () => {
    await ensureKernelsLoaded();
  });

  it("matches S5_C24_BATCH4096_GOODPUT_FIXTURE across throughput, SLO migration (37 lost / 6 gained), goodput, and #25 hydrated mixed steps", () => {
    const f = S5_C24_BATCH4096_GOODPUT_FIXTURE;
    const jobs144 = buildRepeatedGlm52Jobs(f.workload.repeatRounds);
    expect(jobs144).toHaveLength(f.workload.totalRequests);

    const axisC24: Axis = { kind: "closed", concurrency: f.workload.concurrency };
    const cache = createStepTimeCache();
    const store = createSweepPointStore();

    const makeInput = (side: "A" | "B", batchBudget: number): SweepInput => ({
      jobId: `s5-${side}`,
      revision: 1,
      experimentId: "exp-s5",
      side,
      deployment: {
        model: { presetId: f.presetId },
        overrides: {
          ...f.sharedOverrides,
          maxNumBatchedTokens: batchBudget,
        },
      },
      jobs: jobs144,
      axes: [axisC24],
      seed: 1,
      tier: "full",
      slo: DEFAULT_V25_SLO,
    });

    const resA = runPoint(makeInput("A", f.batchBudgetA), axisC24, {
      stepTimeCache: cache,
      store,
    });
    const resB = runPoint(makeInput("B", f.batchBudgetB), axisC24, {
      stepTimeCache: cache,
      store,
    });

    expect(resA.capability.kind).toBe("sim");
    expect(resB.capability.kind).toBe("sim");
    expect(resA.point.evidence.kind).toBe("sim");
    expect(resB.point.evidence.kind).toBe("sim");

    // Peak blocks & window duration
    expect(resA.summary.peakBlocks).toBe(f.derivedBlockPool.peakBlocksA);
    expect(resB.summary.peakBlocks).toBe(f.derivedBlockPool.peakBlocksB);
    expect(resA.checksum!.elapsedMs / 1000).toBeCloseTo(f.summary.windowDurationSecA, 5);
    expect(resB.checksum!.elapsedMs / 1000).toBeCloseTo(f.summary.windowDurationSecB, 5);

    // Output tok/s & Goodput req/s
    expect(resA.summary.outputTokPerSec!).toBeCloseTo(f.summary.outputTokPerSecA, 3);
    expect(resB.summary.outputTokPerSec!).toBeCloseTo(f.summary.outputTokPerSecB, 3);
    expect(resA.summary.passed).toBe(f.summary.passedA);
    expect(resB.summary.passed).toBe(f.summary.passedB);
    expect(resA.summary.goodputReqPerSec!).toBeCloseTo(f.summary.goodputReqPerSecA, 5);
    expect(resB.summary.goodputReqPerSec!).toBeCloseTo(f.summary.goodputReqPerSecB, 5);

    // Paired SLO migration: 37 lost (A \ B) and 6 gained (B \ A), net -31
    const passedSetA = new Set(resA.requestResults.filter((r) => r.passedSlo).map((r) => r.id));
    const passedSetB = new Set(resB.requestResults.filter((r) => r.passedSlo).map((r) => r.id));
    const lost = [...passedSetA].filter((id) => !passedSetB.has(id));
    const gained = [...passedSetB].filter((id) => !passedSetA.has(id));
    expect(lost).toHaveLength(f.summary.lostCount);
    expect(gained).toHaveLength(f.summary.gainedCount);
    expect(gained.length - lost.length).toBe(f.summary.netDelta);

    // Hydrate both points and verify ledger checksums + #25 mixed-step evidence
    const hydA = hydratePoint(resA.point.id, { store });
    const hydB = hydratePoint(resB.point.id, { store });
    expect(hydA.run.deployment.kvCapacity.usableBlocksPerDpLane).toBe(f.derivedBlockPool.usableBlocksA);
    expect(hydB.run.deployment.kvCapacity.usableBlocksPerDpLane).toBe(f.derivedBlockPool.usableBlocksB);

    const req25A = hydA.run.requests[f.focusRequest25.reqId]!;
    const req25B = hydB.run.requests[f.focusRequest25.reqId]!;
    expect(req25A.label).toBe(f.focusRequest25.reqLabel);
    expect(req25A.arrivalMs).toBeCloseTo(f.focusRequest25.sentMsA, 3);
    expect(req25B.arrivalMs).toBeCloseTo(f.focusRequest25.sentMsB, 3);
    expect(req25A.ttftMs).toBeCloseTo(f.focusRequest25.ttftMsA, 3);
    expect(req25B.ttftMs).toBeCloseTo(f.focusRequest25.ttftMsB, 3);
    expect(req25A.tpotMs!).toBeCloseTo(f.focusRequest25.tpotMsA, 3);
    expect(req25B.tpotMs!).toBeCloseTo(f.focusRequest25.tpotMsB, 3);

    // Count mixed steps where #25 is decoding alongside at least one prefill/rebuild chunk
    const analyzeMixedSteps = (run: typeof hydA.run, reqId: number) => {
      const frames = run._internal.mixedInstances[0]!.frames;
      let count = 0;
      let totalMs = 0;
      let longest: { stepIndex: number; startMs: number; endMs: number; dur: number } | null = null;
      for (const frame of frames) {
        const lane = frame.lanes[0]!;
        const selfAct = lane.active.find((a) => a.id === reqId);
        if (!selfAct || selfAct.phase !== "decode") continue;
        const hasPrefillPeer = lane.active.some((a) => a.phase !== "decode");
        if (!hasPrefillPeer) continue;
        const dur = frame.endMs - frame.startMs;
        count++;
        totalMs += dur;
        if (!longest || dur > longest.dur) {
          longest = { stepIndex: frame.stepIndex, startMs: frame.startMs, endMs: frame.endMs, dur };
        }
      }
      return { count, totalMs, longest };
    };

    const mixA = analyzeMixedSteps(hydA.run, f.focusRequest25.reqId);
    const mixB = analyzeMixedSteps(hydB.run, f.focusRequest25.reqId);
    expect(mixA.count).toBe(f.focusRequest25.mixedStepCountA);
    expect(mixB.count).toBe(f.focusRequest25.mixedStepCountB);
    expect(mixA.totalMs).toBeCloseTo(f.focusRequest25.mixedStepTotalMsA, 3);
    expect(mixB.totalMs).toBeCloseTo(f.focusRequest25.mixedStepTotalMsB, 3);
    expect(mixB.longest!.stepIndex).toBe(f.focusRequest25.longestMixedStepB.stepIndex);
    expect(mixB.longest!.startMs).toBeCloseTo(f.focusRequest25.longestMixedStepB.startMs, 6);
    expect(mixB.longest!.endMs).toBeCloseTo(f.focusRequest25.longestMixedStepB.endMs, 6);

    // Missing point must throw LEDGER_MISMATCH
    expect(() => hydratePoint("pt:nonexistent", { store })).toThrowError(SweepEngineError);
    try {
      hydratePoint("pt:nonexistent", { store });
    } catch (err) {
      expect((err as SweepEngineError).code).toBe(SWEEP_ERROR_CODES.LEDGER_MISMATCH);
    }
  });

  it("produces 100% bit-identical summaries across cold sweep, warm cache rescan (0 misses), and simulatePlan across all 10 closed-loop points", () => {
    const jobs36 = buildRepeatedGlm52Jobs(1);
    const closedJobs36 = jobs36.map((j) => ({ ...j, arrivalMs: 0 }));
    const axes: readonly Axis[] = DEFAULT_CLOSED_CONCURRENCIES.map((concurrency) => ({
      kind: "closed" as const,
      concurrency,
    }));
    const dep = evaluateWorkbenchDeployment({
      model: { presetId: GLM52_CHALLENGE_ID },
      overrides: {
        topology: "mixed",
        maxModelLen: 8192,
        maxNumSeqs: 64,
        maxNumBatchedTokens: 8192,
      },
      jobs: closedJobs36,
    });
    const input: SweepInput = {
      jobId: "parity-10",
      revision: 1,
      experimentId: "exp-parity",
      side: "A",
      deployment: {
        model: { presetId: GLM52_CHALLENGE_ID },
        overrides: {
          topology: "mixed",
          maxModelLen: 8192,
          maxNumSeqs: 64,
          maxNumBatchedTokens: 8192,
        },
      },
      jobs: jobs36,
      axes,
      seed: 1,
      tier: "full",
      slo: DEFAULT_V25_SLO,
    };

    const cache = createStepTimeCache();
    const store = createSweepPointStore();

    // Cold scan
    const coldResults = axes.map((ax) =>
      runPoint(input, ax, { stepTimeCache: cache, store, preEvaluatedDeployment: dep }),
    );
    const coldStats = cache.getStats();
    expect(coldStats.misses).toBeGreaterThan(0);
    expect(coldStats.entries).toBeGreaterThan(0);

    // Warm rescan
    cache.resetStats();
    const warmResults = axes.map((ax) =>
      runPoint(input, ax, { stepTimeCache: cache, store, preEvaluatedDeployment: dep }),
    );
    const warmStats = cache.getStats();
    expect(warmStats.misses).toBe(0);
    expect(warmStats.hits).toBeGreaterThan(0);

    for (let i = 0; i < axes.length; i++) {
      const c = DEFAULT_CLOSED_CONCURRENCIES[i]!;
      const cold = coldResults[i]!;
      const warm = warmResults[i]!;
      const ref = simulatePlan(dep.primaryPlan, closedJobs36, c);

      // Exact full-field equality between cold and warm
      expect(warm.summary).toEqual(cold.summary);
      expect(warm.requestResults).toEqual(cold.requestResults);

      // Exact parity with simulatePlan
      expect(cold.summary.outputTokPerSec).toBe(ref.outputPerSecond);
      expect(cold.summary.ttftP95Ms).toBe(ref.ttftMs.p95);
      expect(cold.summary.tpotP95Ms).toBe(ref.tpotMs?.p95 ?? null);
      expect(cold.summary.preemptions).toBe(ref.preemptions);
      expect(cold.summary.peakBlocks).toBe(ref.peakBlocks);
      expect(cold.checksum!.elapsedMs).toBe(ref.elapsedMs);
    }

    // Small-budget LRU eviction must still preserve 100% parity
    const tinyCache = createStepTimeCache({ maxBytes: 128 * 1024, maxEntries: 300 });
    const tinyRes = runPoint(
      input,
      { kind: "closed", concurrency: 16 },
      {
        stepTimeCache: tinyCache,
        store,
        preEvaluatedDeployment: dep,
      },
    );
    const fullC16 = coldResults[DEFAULT_CLOSED_CONCURRENCIES.indexOf(16)]!;
    expect(tinyRes.summary).toEqual(fullC16.summary);
    expect(tinyCache.getStats().evictions).toBeGreaterThan(0);
  });
});

describe("V25 workloadSweepEngine — Capability Gate, Open-Loop xorshift32-v1, Trace, Isolated & Multi-Instance Fleet", () => {
  beforeAll(async () => {
    await ensureKernelsLoaded();
  });

  it("enforces strict 3-tier capability gate: S1 70K blocked, GLM-5.2 TP8·PP2 blocked, legal uncovered clock -> physics (closed) / unsupported (open)", () => {
    const jobs36 = buildRepeatedGlm52Jobs(1);
    const closedC4: Axis = { kind: "closed", concurrency: 4 };
    const openR2: Axis = { kind: "open", rate: 2, burstiness: 1, clientCap: null };

    // 1. S1 70K missing 99 blocks -> blocked
    const s1Cap = resolveCapability(
      {
        model: { presetId: GLM52_CHALLENGE_ID },
        overrides: { topology: "mixed", maxModelLen: 70_000 },
        jobs: jobs36,
      },
      closedC4,
    );
    expect(s1Cap.kind).toBe("blocked");
    expect(s1Cap.reasons.length).toBeGreaterThan(0);

    // 2. GLM-5.2 TP8·PP2 even at 8192 (761 blocks) is blocked by q1Fit (DSA cross-stage indexer dependency)
    const glmPp2Input: SweepInput = {
      jobId: "glm-pp2",
      revision: 1,
      experimentId: "exp-cap",
      side: "A",
      deployment: {
        model: { presetId: GLM52_CHALLENGE_ID },
        overrides: {
          topology: "mixed",
          tpSize: 8,
          ppSize: 2,
          dpSize: 1,
          maxModelLen: 8192,
        },
      },
      jobs: jobs36,
      axes: [closedC4],
      seed: 1,
      tier: "full",
      slo: DEFAULT_V25_SLO,
    };
    const glmPp2Res = runPoint(glmPp2Input, closedC4);
    expect(glmPp2Res.capability.kind).toBe("blocked");
    expect(glmPp2Res.point.evidence.kind).toBe("blocked");
    for (const key of [...SWEEP_SIM_SUMMARY_KEYS, ...SWEEP_PHYSICS_SUMMARY_KEYS]) {
      expect(glmPp2Res.summary[key]).toBeNull();
    }

    // 3. Legal non-covered clock path (Qwen3-8B on A2 / 910B or legal PP=2):
    //    Closed -> physics (all sim keys strictly null); Open -> unsupported (never substitutes lambda for C!)
    const physicsInput: SweepInput = {
      jobId: "qwen-a2",
      revision: 1,
      experimentId: "exp-cap",
      side: "A",
      deployment: {
        model: { presetId: "qwen3-8b" },
        overrides: {
          topology: "mixed",
          cardId: "a2-64g",
          tpSize: 2,
          ppSize: 1,
          dpSize: 1,
          maxModelLen: 8192,
        },
      },
      jobs: jobs36,
      axes: [closedC4, openR2],
      seed: 7,
      tier: "full",
      slo: DEFAULT_V25_SLO,
    };

    const physClosed = runPoint(physicsInput, closedC4);
    expect(physClosed.capability.kind).toBe("physics");
    expect(physClosed.point.evidence.kind).toBe("physics");
    expect(physClosed.summary.estimatedTtftMs).toBeGreaterThan(0);
    expect(physClosed.summary.estimatedTpotMs).toBeGreaterThan(0);
    expect(physClosed.summary.estimatedThroughputTokPerSec).toBeGreaterThan(0);
    expect(physClosed.summary.maxSupportedConcurrency).toBeGreaterThan(0);
    // Strict §4.3 isolation: NO P95/Goodput/sim keys may be populated on physics estimates
    for (const simKey of SWEEP_SIM_SUMMARY_KEYS) {
      expect(physClosed.summary[simKey]).toBeNull();
    }

    const physOpen = runPoint(physicsInput, openR2);
    expect(physOpen.capability.kind).toBe("unsupported");
    expect(physOpen.point.evidence.kind).toBe("unsupported");
    for (const key of [...SWEEP_SIM_SUMMARY_KEYS, ...SWEEP_PHYSICS_SUMMARY_KEYS]) {
      expect(physOpen.summary[key]).toBeNull();
    }
  });

  it("generates deterministic xorshift32-v1 Gamma arrivals across k=1, k>1, k<1, scales unit intervals across lambda, and detects open-loop clientCap throttling", () => {
    // Bit-exact PRNG reproducibility across runs
    const p1 = createXorshift32(123456789);
    const p2 = createXorshift32(123456789);
    for (let i = 0; i < 32; i++) {
      expect(p1.nextUint32()).toBe(p2.nextUint32());
    }

    const jobs36 = buildRepeatedGlm52Jobs(1);
    for (const burstiness of [1, 2.5, 0.4]) {
      const schedA = buildSchedule(
        { jobs: jobs36, seed: 20260417, tier: "full" },
        { kind: "open", rate: 2, burstiness, clientCap: null },
      );
      const schedARepeat = buildSchedule(
        { jobs: jobs36, seed: 20260417, tier: "full" },
        { kind: "open", rate: 2, burstiness, clientCap: null },
      );
      const schedFast = buildSchedule(
        { jobs: jobs36, seed: 20260417, tier: "full" },
        { kind: "open", rate: 8, burstiness, clientCap: null },
      );

      expect(schedA.scheduledArrivalsMs[0]).toBe(0);
      expect(Array.from(schedA.scheduledArrivalsMs)).toEqual(Array.from(schedARepeat.scheduledArrivalsMs));
      // Same k shares exact unit-rate vector: lambda=8 arrivals must equal lambda=2 arrivals / 4
      for (let i = 0; i < jobs36.length; i++) {
        expect(schedFast.scheduledArrivalsMs[i]!).toBeCloseTo(schedA.scheduledArrivalsMs[i]! / 4, 10);
      }
    }

    // Open-loop clientCap throttling detection at high arrival rate with tiny clientCap=2
    const throttledAxis: Axis = { kind: "open", rate: 16, burstiness: 1, clientCap: 2 };
    const openInput: SweepInput = {
      jobId: "open-cap",
      revision: 1,
      experimentId: "exp-open",
      side: "A",
      deployment: {
        model: { presetId: GLM52_CHALLENGE_ID },
        overrides: { topology: "mixed", maxModelLen: 8192, maxNumSeqs: 64 },
      },
      jobs: jobs36.slice(0, 12),
      axes: [throttledAxis],
      seed: 99,
      tier: "full",
      slo: DEFAULT_V25_SLO,
    };
    const openRes = runPoint(openInput, throttledAxis);
    expect(openRes.openLoopStats).not.toBeNull();
    expect(openRes.openLoopStats!.clientThrottled).toBe(true);
    expect(openRes.openLoopStats!.maxClientBacklog).toBeGreaterThan(0);

    // Invalid inputs throw INVALID_INPUT
    expect(() =>
      buildSchedule({ jobs: [], seed: 1, tier: "full" }, { kind: "closed", concurrency: 1 }),
    ).toThrowError(SweepEngineError);
    expect(() =>
      buildSchedule(
        { jobs: jobs36, seed: 0, tier: "full" },
        { kind: "open", rate: 2, burstiness: 1, clientCap: null },
      ),
    ).toThrowError(SweepEngineError);
    expect(() =>
      buildSchedule(
        { jobs: jobs36, seed: 1, tier: "full" },
        { kind: "open", rate: -1, burstiness: 1, clientCap: null },
      ),
    ).toThrowError(SweepEngineError);
  });

  it("supports trace, isolatedSingleReq, multi-instance mixed fleet concurrency conservation, and P/D closed-loop sweep + hydration", () => {
    const jobs36 = buildRepeatedGlm52Jobs(1);
    const cache = createStepTimeCache();
    const store = createSweepPointStore();

    // 1. Multi-instance mixed fleet: instanceCount=1 matches events.simulate identically
    const depSingle = evaluateWorkbenchDeployment({
      model: { presetId: GLM52_CHALLENGE_ID },
      overrides: { topology: "mixed", maxModelLen: 8192, maxNumSeqs: 64, instanceCount: 1 },
      jobs: jobs36,
    });
    const limits = limitsFromPlan(depSingle.primaryPlan);
    const clock = operatorClock(depSingle.primaryPlan);
    const jobs16Closed = jobs36.slice(0, 16).map((j) => ({ ...j, arrivalMs: 0 }));
    const refSingle = simulate(limits, jobs16Closed, clock, { clientConcurrency: 4 });
    const fleetSingle = simulateMixedFleet(limits, jobs16Closed, clock, {
      instanceCount: 1,
      clientConcurrency: 4,
    });
    expect(fleetSingle.elapsedMs).toBe(refSingle.elapsedMs);
    expect(fleetSingle.outputPerSecond).toBe(refSingle.outputPerSecond);
    expect(fleetSingle.requests).toEqual(refSingle.requests);

    // 2. Multi-instance mixed fleet concurrency conservation: m=2, C=4 -> peakInFlight <= 4 (NEVER 8!)
    const fleet2 = simulateMixedFleet(limits, jobs16Closed, clock, {
      instanceCount: 2,
      clientConcurrency: 4,
    });
    expect(fleet2.peakInFlight).toBeLessThanOrEqual(4);
    expect(fleet2.assignedInstanceByReqId.every((m, gid) => m === gid % 2)).toBe(true);
    // Multi-instance sweep + hydrate parity
    const multiInput: SweepInput = {
      jobId: "multi-2",
      revision: 1,
      experimentId: "exp-multi",
      side: "A",
      deployment: {
        model: { presetId: GLM52_CHALLENGE_ID },
        overrides: { topology: "mixed", maxModelLen: 8192, maxNumSeqs: 64, instanceCount: 2 },
      },
      jobs: jobs36.slice(0, 16),
      axes: [{ kind: "closed", concurrency: 4 }],
      seed: 1,
      tier: "full",
      slo: DEFAULT_V25_SLO,
    };
    const multiRes = runPoint(
      multiInput,
      { kind: "closed", concurrency: 4 },
      {
        stepTimeCache: cache,
        store,
      },
    );
    const multiHyd = hydratePoint(multiRes.point.id, { store });
    expect(multiHyd.run._internal.mixedInstances).toHaveLength(2);
    expect(multiHyd.run.requests).toHaveLength(16);

    // 3. Fixed trace vs isolatedSingleReq (single req in empty system has lower E2EL than congested batch)
    const traceAxis: Axis = { kind: "trace", traceKey: "glm52-36" };
    const traceInput: SweepInput = {
      jobId: "trace-run",
      revision: 1,
      experimentId: "exp-iso",
      side: "A",
      deployment: {
        model: { presetId: GLM52_CHALLENGE_ID },
        overrides: { topology: "mixed", maxModelLen: 8192, maxNumSeqs: 64 },
      },
      jobs: jobs36,
      axes: [traceAxis],
      seed: 1,
      tier: "full",
      slo: DEFAULT_V25_SLO,
    };
    const traceRes = runPoint(traceInput, traceAxis, { stepTimeCache: cache, store });
    const isoAxis: Axis = {
      kind: "isolatedSingleReq",
      sourceRunId: traceRes.point.runId,
      sourceReqId: 4,
    };
    const isoRes = runPoint(traceInput, isoAxis, { stepTimeCache: cache, store });
    expect(isoRes.requestResults).toHaveLength(1);
    expect(isoRes.requestResults[0]!.arrivalMs).toBe(0);
    expect(isoRes.requestResults[0]!.sourceKey).toBe(jobs36[4]!.sourceKey);
    expect(isoRes.requestResults[0]!.e2elMs).toBeLessThan(traceRes.requestResults[4]!.e2elMs);

    // 4. P/D closed-loop sweep + hydratePoint verification
    const pdInput: SweepInput = {
      jobId: "pd-sweep",
      revision: 1,
      experimentId: "exp-pd",
      side: "A",
      deployment: {
        model: { presetId: GLM52_CHALLENGE_ID },
        overrides: {
          topology: "pd",
          prefillInstances: 2,
          decodeInstances: 1,
          maxModelLen: 8192,
          maxNumBatchedTokens: 8192,
          maxNumSeqs: 4,
          decodeMaxNumSeqs: 4,
          payloadGiBps: 20,
          pdGatewayPolicy: "round-robin-proxy",
          pdGatewayApiReplicas: 1,
        },
      },
      jobs: jobs36.slice(0, 12),
      axes: [{ kind: "closed", concurrency: 4 }],
      seed: 1,
      tier: "full",
      slo: DEFAULT_V25_SLO,
    };
    const pdRes = runPoint(
      pdInput,
      { kind: "closed", concurrency: 4 },
      {
        stepTimeCache: cache,
        store,
      },
    );
    expect(pdRes.capability.kind).toBe("sim");
    expect(pdRes.summary.outputTokPerSec).toBeGreaterThan(0);
    const pdHyd = hydratePoint(pdRes.point.id, { store });
    expect(pdHyd.run.topology).toBe("pd");
    expect(pdHyd.run.requests).toHaveLength(12);
  });

  it("P1-02: keeps workloadKey/cohortKey/seriesKey identical across all sweep axes while pointId/runId/ledgerKey stay unique", () => {
    const jobs36 = buildRepeatedGlm52Jobs(1);
    const closedAxes: readonly Axis[] = DEFAULT_CLOSED_CONCURRENCIES.map((concurrency) => ({
      kind: "closed" as const,
      concurrency,
    }));
    const dep = evaluateWorkbenchDeployment({
      model: { presetId: GLM52_CHALLENGE_ID },
      overrides: {
        topology: "mixed",
        maxModelLen: 8192,
        maxNumSeqs: 64,
        maxNumBatchedTokens: 8192,
      },
      jobs: jobs36.map((j) => ({ ...j, arrivalMs: 0 })),
    });
    const closedInput: SweepInput = {
      jobId: "p1-02-closed",
      revision: 1,
      experimentId: "exp-p1-02",
      side: "A",
      deployment: {
        model: { presetId: GLM52_CHALLENGE_ID },
        overrides: {
          topology: "mixed",
          maxModelLen: 8192,
          maxNumSeqs: 64,
          maxNumBatchedTokens: 8192,
        },
      },
      jobs: jobs36,
      axes: closedAxes,
      seed: 1,
      tier: "full",
      slo: DEFAULT_V25_SLO,
    };
    const cache = createStepTimeCache();
    const store = createSweepPointStore();
    const closedResults = closedAxes.map((ax) =>
      runPoint(closedInput, ax, { stepTimeCache: cache, store, preEvaluatedDeployment: dep }),
    );

    const workloadKeys = new Set(closedResults.map((r) => r.point.workloadKey));
    const cohortKeys = new Set(closedResults.map((r) => r.point.cohortKey));
    const seriesKeys = new Set(closedResults.map((r) => r.point.seriesKey));
    const pointIds = new Set(closedResults.map((r) => r.point.id));
    const runIds = new Set(closedResults.map((r) => r.point.runId));
    const ledgerKeys = new Set(
      closedResults.map((r) => (r.point.evidence.kind === "sim" ? r.point.evidence.ledgerKey : "")),
    );

    expect(workloadKeys.size).toBe(1);
    expect(cohortKeys.size).toBe(1);
    expect(seriesKeys.size).toBe(1);
    expect(pointIds.size).toBe(10);
    expect(runIds.size).toBe(10);
    expect(ledgerKeys.size).toBe(10);

    // Open-loop: same seed/burstiness/clientCap across rates shares workloadKey; different burstiness breaks it
    const openAxes: readonly Axis[] = DEFAULT_OPEN_RATES.slice(0, 4).map((rate) => ({
      kind: "open" as const,
      rate,
      burstiness: 1,
      clientCap: null,
    }));
    const openInput: SweepInput = {
      ...closedInput,
      jobId: "p1-02-open",
      jobs: jobs36.slice(0, 12),
      axes: openAxes,
      seed: 77,
    };
    const openRes = openAxes.map((ax) => runPoint(openInput, ax, { stepTimeCache: cache, store }));
    expect(new Set(openRes.map((r) => r.point.workloadKey)).size).toBe(1);
    expect(new Set(openRes.map((r) => r.point.id)).size).toBe(openAxes.length);

    const diffBurst = runPoint(
      openInput,
      {
        kind: "open",
        rate: openAxes[0]!.kind === "open" ? openAxes[0]!.rate : 1,
        burstiness: 2.5,
        clientCap: null,
      },
      { stepTimeCache: cache, store },
    );
    expect(diffBurst.point.workloadKey).not.toBe(openRes[0]!.point.workloadKey);
  });

  it("P1-05: reproduces exact S3 #17 isolated rerun (TTFT ~192.156 ms, E2EL ~2546.783 ms) by sourceReqId or sourceKey and throws INVALID_INPUT on bad input", () => {
    const f = S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE;
    const jobs36 = buildRepeatedGlm52Jobs(1);
    const cache = createStepTimeCache();
    const store = createSweepPointStore();

    const makeIsoInput = (jobs: readonly SweepJobWithSource[], axis: Axis): SweepInput => ({
      jobId: "p1-05-iso-17",
      revision: 1,
      experimentId: "exp-s3-iso",
      side: "A",
      jobKind: "isolated",
      deployment: {
        model: { presetId: f.presetId },
        overrides: f.overrides,
      },
      jobs,
      axes: [axis],
      seed: 42,
      tier: "full",
      slo: DEFAULT_V25_SLO,
    });

    // 1. Match by sourceReqId on full parent jobs
    const axisByIdx: Axis = {
      kind: "isolatedSingleReq",
      sourceRunId: "run:s3-parent",
      sourceReqId: f.focusReqId,
    };
    const resByIdx = runPoint(makeIsoInput(jobs36, axisByIdx), axisByIdx, {
      stepTimeCache: cache,
      store,
    });
    expect(resByIdx.capability.kind).toBe("sim");
    expect(resByIdx.requestResults).toHaveLength(1);
    expect(resByIdx.requestResults[0]!.sourceKey).toBe(jobs36[f.focusReqId]!.sourceKey);
    expect(resByIdx.requestResults[0]!.ttftMs).toBeCloseTo(192.156, 3);
    expect(resByIdx.requestResults[0]!.e2elMs).toBeCloseTo(2546.783, 3);

    // 2. Match by sourceKey even when passed as a single-element subset with parent sourceReqId=16
    const req17Job = jobs36[f.focusReqId]!;
    const axisByKey: Axis = {
      kind: "isolatedSingleReq",
      sourceRunId: "run:s3-parent",
      sourceReqId: f.focusReqId,
      sourceKey: req17Job.sourceKey,
    };
    const resByKey = runPoint(makeIsoInput([req17Job], axisByKey), axisByKey, {
      stepTimeCache: cache,
      store,
    });
    expect(resByKey.requestResults[0]!.ttftMs).toBeCloseTo(192.156, 3);
    expect(resByKey.requestResults[0]!.e2elMs).toBeCloseTo(2546.783, 3);

    // 3. Out-of-bounds sourceReqId without sourceKey -> explicit INVALID_INPUT
    expect(() =>
      buildSchedule(
        { jobs: [req17Job], seed: 1, tier: "full" },
        { kind: "isolatedSingleReq", sourceRunId: "run:s3-parent", sourceReqId: 16 },
      ),
    ).toThrowError(SweepEngineError);
    try {
      buildSchedule(
        { jobs: [req17Job], seed: 1, tier: "full" },
        { kind: "isolatedSingleReq", sourceRunId: "run:s3-parent", sourceReqId: 16 },
      );
    } catch (err) {
      expect((err as SweepEngineError).code).toBe(SWEEP_ERROR_CODES.INVALID_INPUT);
    }

    // 4. Unknown sourceKey -> explicit INVALID_INPUT
    try {
      buildSchedule(
        { jobs: jobs36, seed: 1, tier: "full" },
        {
          kind: "isolatedSingleReq",
          sourceRunId: "run:s3-parent",
          sourceReqId: 16,
          sourceKey: "glm52-36/missing",
        },
      );
      expect.unreachable("should throw INVALID_INPUT");
    } catch (err) {
      expect((err as SweepEngineError).code).toBe(SWEEP_ERROR_CODES.INVALID_INPUT);
    }
  });

  it("P1-11 & P2-08: distinguishes requiresConsent vs conditional sim vs physics vs blocked vs unsupported and enforces refcounted store pins", () => {
    const jobs36 = buildRepeatedGlm52Jobs(1);
    const closedC4: Axis = { kind: "closed", concurrency: 4 };
    const openR2: Axis = { kind: "open", rate: 2, burstiness: 1, clientCap: null };

    // 1. Tight-budget clock-supported config (GLM-5.2 mixed at maxModelLen=40000: lower bound 162 < req 313 <= point 448)
    const tightMixedInput = {
      model: { presetId: GLM52_CHALLENGE_ID },
      overrides: {
        topology: "mixed" as const,
        maxModelLen: 40_000,
        maxNumBatchedTokens: 8192,
      },
      jobs: jobs36,
    };
    const tightBefore = resolveCapability(tightMixedInput, closedC4);
    expect(tightBefore.kind).toBe("requiresConsent");
    if (tightBefore.kind === "requiresConsent") {
      expect(tightBefore.assumptions.length).toBeGreaterThan(0);
    }

    const tightAfter = resolveCapability(tightMixedInput, closedC4, { acceptTightBudgetRisk: true });
    expect(tightAfter.kind).toBe("sim");
    expect(tightAfter.conditional).toBe(true);

    // 2. Tight-budget EP16 (TP16 + enableEp=true, 70K, 780 point, 271-913 range, 547 req):
    //    requiresConsent before consent, conditional sim/physics after consent
    const tightEp16Input = {
      model: { presetId: GLM52_CHALLENGE_ID },
      overrides: {
        topology: "mixed" as const,
        tpSize: 16,
        dpSize: 1,
        enableEp: true,
        maxModelLen: 70_000,
        maxNumBatchedTokens: 8192,
      },
      jobs: jobs36,
    };
    const ep16Before = resolveCapability(tightEp16Input, closedC4);
    expect(ep16Before.kind).toBe("requiresConsent");
    const ep16AfterClosed = resolveCapability(tightEp16Input, closedC4, { acceptTightBudgetRisk: true });
    expect(["sim", "physics"]).toContain(ep16AfterClosed.kind);
    expect(ep16AfterClosed.conditional).toBe(true);

    // 3. Hard q1Fit blocker (TP8·PP2) remains strictly blocked even if acceptTightBudgetRisk is true
    const pp2Cap = resolveCapability(
      {
        model: { presetId: GLM52_CHALLENGE_ID },
        overrides: { topology: "mixed", tpSize: 8, ppSize: 2, dpSize: 1, maxModelLen: 8192 },
        jobs: jobs36,
      },
      closedC4,
      { acceptTightBudgetRisk: true },
    );
    expect(pp2Cap.kind).toBe("blocked");

    // 4. Uncovered clock (Qwen3-8B on A2): closed -> physics with representative length pair; open -> unsupported
    const uncoveredInput = {
      model: { presetId: "qwen3-8b" },
      overrides: { topology: "mixed" as const, cardId: "a2-64g" as const, tpSize: 2, maxModelLen: 8192 },
      jobs: jobs36,
    };
    const physCap = resolveCapability(uncoveredInput, closedC4);
    expect(physCap.kind).toBe("physics");
    if (physCap.kind === "physics") {
      expect(physCap.representative).toBeDefined();
      expect(physCap.representative!.inputLen).toBeGreaterThan(0);
    }
    const unsupCap = resolveCapability(uncoveredInput, openR2);
    expect(unsupCap.kind).toBe("unsupported");

    // 5. Reference-counted pin/unpin in SweepPointStore
    const store = createSweepPointStore({ maxLedgerBytes: 1024 * 1024 });
    const simInput: SweepInput = {
      jobId: "pin-test",
      revision: 1,
      experimentId: "exp-pin",
      side: "A",
      deployment: {
        model: { presetId: GLM52_CHALLENGE_ID },
        overrides: { topology: "mixed", maxModelLen: 8192, maxNumSeqs: 64 },
      },
      jobs: jobs36.slice(0, 6),
      axes: [closedC4],
      seed: 1,
      tier: "full",
      slo: DEFAULT_V25_SLO,
    };
    const pt = runPoint(simInput, closedC4, { store });
    hydratePoint(pt.point.id, { store });
    store.pin(pt.point.id);
    store.pin(pt.point.id);
    expect(store.getPinCount(pt.point.id)).toBe(2);
    store.unpin(pt.point.id);
    expect(store.getPinCount(pt.point.id)).toBe(1);
    store.unpin(pt.point.id);
    expect(store.getPinCount(pt.point.id)).toBe(0);
    // Recipe & summary stay intact after unpinning
    expect(store.get(pt.point.id)).toBeDefined();
  });

  it("P1-05, P1-06 & P3-06: scales closed-loop physics TPOT with steady-state context >= KV floor and passes decodeCardsPerNode independently", () => {
    const closedC4: Axis = { kind: "closed", concurrency: 4 };

    // P1-06 repro: Qwen3-8B on 950pr-128g MXFP4 TP1 1P1D enforceEager=true conc=4 out=256 across 1K / 4K / 32K prompt
    const evalQwenPdAt = (promptTokens: number) =>
      runPoint(
        {
          jobId: `qwen-pd-${promptTokens}`,
          revision: 1,
          experimentId: "exp-p106",
          side: "A",
          deployment: {
            model: { presetId: "qwen3-8b" },
            overrides: {
              topology: "pd",
              cardId: "950pr-128g",
              decodeCardId: "950pr-128g",
              weightPrecision: "mxfp4",
              decodeWeightPrecision: "mxfp4",
              tpSize: 1,
              dpSize: 1,
              ppSize: 1,
              decodeTpSize: 1,
              decodeDpSize: 1,
              decodePpSize: 1,
              prefillInstances: 1,
              decodeInstances: 1,
              maxModelLen: 32768,
              decodeMaxModelLen: 32768,
              enforceEager: true,
              decodeEnforceEager: true,
            },
          },
          jobs: [{ arrivalMs: 0, input: promptTokens, output: 256, sourceKey: `p-${promptTokens}` }],
          axes: [closedC4],
          seed: 1,
          tier: "full",
          slo: DEFAULT_V25_SLO,
        },
        closedC4,
      );

    const p1k = evalQwenPdAt(1024);
    const p4k = evalQwenPdAt(4096);
    const p32k = evalQwenPdAt(32000);
    expect(p1k.capability.kind).toBe("physics");
    expect(p32k.capability.kind).toBe("physics");
    expect(p4k.summary.estimatedTpotMs!).toBeGreaterThan(p1k.summary.estimatedTpotMs!);
    expect(p32k.summary.estimatedTpotMs!).toBeGreaterThan(p4k.summary.estimatedTpotMs! * 1.8);
    const kvFloor32kMs = ((147_456 * 32_000 * 4) / (1600e9 * 0.58)) * 1000;
    expect(p32k.summary.estimatedTpotMs!).toBeGreaterThan(kvFloor32kMs);

    // P3-06: Heterogeneous 950PR Prefill (perNode=8) + A3 Decode (perNode=16, TP4 DP4 EP16 = 16 local ranks)
    // Decode's 16 local dies fit within one A3 node and must match homogeneous A3 Decode TPOT (392 GB/s HCCS, not 25 GB/s RoCE).
    const closedC32: Axis = { kind: "closed", concurrency: 32 };
    const heteroPd = runPoint(
      {
        jobId: "hetero-950pr-a3",
        revision: 1,
        experimentId: "exp-p306",
        side: "A",
        deployment: {
          model: { presetId: "qwen3-30b-a3b" },
          overrides: {
            topology: "pd",
            cardId: "950pr-128g",
            decodeCardId: "a3-die64g",
            weightPrecision: "bf16",
            decodeWeightPrecision: "bf16",
            tpSize: 4,
            dpSize: 1,
            ppSize: 1,
            enableEp: true,
            decodeTpSize: 4,
            decodeDpSize: 4,
            decodePpSize: 1,
            decodeEnableEp: true,
            prefillInstances: 1,
            decodeInstances: 1,
            maxModelLen: 8192,
            decodeMaxModelLen: 8192,
          },
        },
        jobs: [{ arrivalMs: 0, input: 1024, output: 128, sourceKey: "het-1" }],
        axes: [closedC32],
        seed: 1,
        tier: "full",
        slo: DEFAULT_V25_SLO,
      },
      closedC32,
    );
    const homoA3Pd = runPoint(
      {
        jobId: "homo-a3-enforce-physics",
        revision: 1,
        experimentId: "exp-p306",
        side: "B",
        deployment: {
          model: { presetId: "qwen3-30b-a3b" },
          overrides: {
            topology: "pd",
            cardId: "a3-die64g",
            decodeCardId: "a3-die64g",
            weightPrecision: "bf16",
            decodeWeightPrecision: "bf16",
            tpSize: 4,
            dpSize: 1,
            ppSize: 1,
            enableEp: true,
            decodeTpSize: 4,
            decodeDpSize: 4,
            decodePpSize: 1,
            decodeEnableEp: true,
            prefillInstances: 1,
            decodeInstances: 1,
            maxModelLen: 8192,
            decodeMaxModelLen: 8192,
            kvConnector: "MooncakeLayerwiseConnector", // gates out pull-sim so both use analytical physics
          },
        },
        jobs: [{ arrivalMs: 0, input: 1024, output: 128, sourceKey: "hom-1" }],
        axes: [closedC32],
        seed: 1,
        tier: "full",
        slo: DEFAULT_V25_SLO,
      },
      closedC32,
    );
    expect(heteroPd.capability.kind).toBe("physics");
    expect(homoA3Pd.capability.kind).toBe("physics");
    expect(heteroPd.summary.estimatedTpotMs).toBe(homoA3Pd.summary.estimatedTpotMs);

    // P1-05: GLM-5.4 is gated to physics; 2-cycle (106 steps) must yield higher TTFT & TPOT than 1-cycle (78 steps)
    const rawGlm = requireSnapshot("glm-5.4").raw as {
      text_config: Record<string, unknown>;
      [k: string]: unknown;
    };
    const rawGlm1Cycle = JSON.stringify({
      ...rawGlm,
      text_config: { ...rawGlm.text_config, loop_cycles: 1 },
    });
    const evalGlm = (model: SweepInput["deployment"]["model"], id: string) =>
      runPoint(
        {
          jobId: id,
          revision: 1,
          experimentId: "exp-p105",
          side: "A",
          deployment: {
            model,
            overrides: {
              topology: "mixed",
              cardId: "950pr-128g",
              weightPrecision: "mxfp8",
              tpSize: 8,
              enableEp: true,
              maxModelLen: 8192,
              enforceEager: true,
            },
          },
          jobs: [{ arrivalMs: 0, input: 2048, output: 128, sourceKey: "glm-1" }],
          axes: [closedC4],
          seed: 1,
          tier: "full",
          slo: DEFAULT_V25_SLO,
        },
        closedC4,
      );
    const glm1Pt = evalGlm({ configJson: rawGlm1Cycle }, "glm54-c1");
    const glm2Pt = evalGlm({ presetId: "glm-5.4" }, "glm54-c2");
    expect(glm1Pt.capability.kind).toBe("physics");
    expect(glm2Pt.capability.kind).toBe("physics");
    expect(glm2Pt.summary.estimatedTtftMs!).toBeGreaterThan(glm1Pt.summary.estimatedTtftMs! * 1.25);
    expect(glm2Pt.summary.estimatedTpotMs!).toBeGreaterThan(glm1Pt.summary.estimatedTpotMs! * 1.25);
  });
});
