import { describe, expect, it } from "vitest";
import { runPdConfigDoctor, runSingleConfigDoctor } from "../doctor/configDoctor";
import { extractDoctorModelTraitsFromSpec } from "../modelspec/deployCalculator";
import { dominatesPareto } from "./paretoFrontier";
import { solveParetoFrontier } from "./paretoSolver";
import { clearParetoSolverCache } from "./planCache";
import type { ParetoPlanCandidate, ParetoSolverInput } from "./types";

function assertParetoInvariant(
  pool: readonly ParetoPlanCandidate[],
  frontier: readonly ParetoPlanCandidate[],
  label: string,
) {
  // 1. No member of frontier dominates another member of frontier
  for (let i = 0; i < frontier.length; i += 1) {
    for (let j = 0; j < frontier.length; j += 1) {
      if (i === j) continue;
      expect(
        dominatesPareto(frontier[i]!, frontier[j]!),
        `${label}: frontier[${i}] (${frontier[i]!.id}) unexpectedly dominates frontier[${j}] (${frontier[j]!.id})`,
      ).toBe(false);
    }
  }

  // 2. Every non-frontier candidate in pool is either dominated by or tied with a frontier member
  const frontierIds = new Set(frontier.map((f) => f.id));
  for (const cand of pool) {
    if (frontierIds.has(cand.id)) continue;
    const covered = frontier.some(
      (f) =>
        dominatesPareto(f, cand) ||
        (Math.abs(f.metrics.estimatedTtftMs - cand.metrics.estimatedTtftMs) <= 1e-5 &&
          Math.abs(f.metrics.estimatedTpotMs - cand.metrics.estimatedTpotMs) <= 1e-5 &&
          Math.abs(f.metrics.estimatedThroughputTokPerSec - cand.metrics.estimatedThroughputTokPerSec) <=
            1e-5 &&
          f.topology.totalCardsUsed === cand.topology.totalCardsUsed),
    );
    expect(covered, `${label}: non-frontier plan ${cand.id} is neither dominated nor tied by frontier`).toBe(
      true,
    );
  }
}

describe("Deterministic SLA -> Pareto Configuration Solver", () => {
  it("is 100% deterministic across repeated runs and enforces exact Pareto non-dominance on Qwen3-30B-A3B (8× A2 64G)", () => {
    const input: ParetoSolverInput = {
      modelId: "qwen3-30b-a3b",
      hardwareId: "a2-64g",
      nodeCount: 1,
      cardsPerNode: 8,
      version: "v0.34.0",
      targetTtftMs: 1200,
      targetTpotMs: 45,
      concurrency: 16,
      inputLen: 2048,
      outputLen: 512,
    };

    const run1 = solveParetoFrontier(input);
    const run2 = solveParetoFrontier(input);

    expect(run1.totalEnumerated).toBeGreaterThan(30);
    expect(run1.feasibleCount).toBeGreaterThan(5);
    expect(run1.frontierPlans.length).toBeGreaterThan(0);
    expect(run1.slaFrontierPlans.length).toBeGreaterThan(0);
    expect(run1.slaDiagnostic).toBeNull();

    // Byte-for-byte deterministic IDs, metrics, and CLI outputs
    expect(run1.frontierPlans.map((p) => [p.id, p.metrics, p.cli.primaryCommand])).toEqual(
      run2.frontierPlans.map((p) => [p.id, p.metrics, p.cli.primaryCommand]),
    );
    expect(run1.eliminated.map((e) => [e.id, e.category])).toEqual(
      run2.eliminated.map((e) => [e.id, e.category]),
    );

    // Mathematical Pareto invariants
    assertParetoInvariant(run1.feasiblePlans, run1.frontierPlans, "global frontier");
    assertParetoInvariant(
      run1.feasiblePlans.filter((p) => p.meetsSla),
      run1.slaFrontierPlans,
      "SLA frontier",
    );

    // Must enumerate both colocated and disaggregated PD plans and record real OOM eliminations (e.g. TP=1 BF16 ~57GiB)
    expect(run1.feasiblePlans.some((p) => p.topology.mode === "colocated")).toBe(true);
    expect(run1.feasiblePlans.some((p) => p.topology.mode === "disaggregated_pd")).toBe(true);
    expect(run1.eliminationSummary.oom).toBeGreaterThan(0);

    // Verify real ACLGraph physics: FULL_DECODE_ONLY achieves lower TPOT than PIECEWISE on matching topology
    const fullPlan = run1.feasiblePlans.find(
      (p) =>
        p.topology.mode === "colocated" &&
        p.topology.tpSize === 4 &&
        p.topology.dpSize === 1 &&
        p.topology.replicaCount === 2 &&
        p.topology.epEnabled &&
        p.topology.weightPrecision === "w8a8_dynamic" &&
        p.topology.kvCacheDtype === "auto" &&
        p.topology.cudagraphMode === "FULL_DECODE_ONLY",
    );
    const piecewisePlan = run1.feasiblePlans.find(
      (p) =>
        p.topology.mode === "colocated" &&
        p.topology.tpSize === 4 &&
        p.topology.dpSize === 1 &&
        p.topology.replicaCount === 2 &&
        p.topology.epEnabled &&
        p.topology.weightPrecision === "w8a8_dynamic" &&
        p.topology.kvCacheDtype === "auto" &&
        p.topology.cudagraphMode === "PIECEWISE",
    );
    expect(fullPlan).toBeDefined();
    expect(piecewisePlan).toBeDefined();
    if (fullPlan && piecewisePlan) {
      expect(fullPlan.metrics.estimatedTpotMs).toBeLessThan(piecewisePlan.metrics.estimatedTpotMs);
    }

    // Named picks are populated and valid
    expect(run1.picks.balanced).not.toBeNull();
    expect(run1.picks.lowestTtft).not.toBeNull();
    expect(run1.picks.lowestTpot).not.toBeNull();
    expect(run1.picks.highestThroughput).not.toBeNull();
    expect(run1.picks.mostCompact).not.toBeNull();
  });

  it("produces valid Disaggregated PD (1P1D / mPnD) plans with real KV handoff transfer latency and Domain-4 invariants", () => {
    const res = solveParetoFrontier({
      modelId: "qwen3-8b",
      hardwareId: "a2-64g",
      nodeCount: 1,
      cardsPerNode: 8,
      version: "v0.30.0",
      targetTtftMs: 1500,
      targetTpotMs: 35,
      concurrency: 32,
      inputLen: 4096,
      outputLen: 512,
      options: {
        includeColocated: true,
        includeDisaggregatedPd: true,
        pdConnector: "MooncakeConnectorV1",
      },
    });

    const pdPlans = res.feasiblePlans.filter((p) => p.topology.mode === "disaggregated_pd");
    expect(pdPlans.length).toBeGreaterThan(0);

    for (const plan of pdPlans) {
      expect(plan.metrics.kvTransferMs).toBeGreaterThan(0);
      expect(plan.metrics.safetyHeadroomGiB).toBeGreaterThanOrEqual(0.75);
      expect(plan.topology.prefillTp! % plan.topology.decodeTp!).toBe(0);
      expect(plan.topology.ppSize).toBe(1);
      expect(plan.cli.prefillCommand).toContain("--kv-transfer-config");
      expect(plan.cli.prefillCommand).toContain("kv_producer");
      expect(plan.cli.decodeCommand).toContain("--kv-transfer-config");
      expect(plan.cli.decodeCommand).toContain("kv_consumer");
      expect(plan.pdReport?.crossPoolChecks.verdict).not.toBe("blocked");
    }

    // Check that mPnD splits (beyond 1P1D) are enumerated on an 8-card node
    expect(
      pdPlans.some((p) => (p.topology.prefillInstances ?? 0) + (p.topology.decodeInstances ?? 0) > 2),
    ).toBe(true);
  });

  it("handles Atlas 310P hardware constraints (FP16 / W8A8SC, NONE graph mode, halved KV workspace)", () => {
    const res = solveParetoFrontier({
      modelId: "qwen3-8b",
      hardwareId: "310p-24g",
      nodeCount: 1,
      cardsPerNode: 4,
      version: "v0.30.0",
      targetTtftMs: 5000,
      targetTpotMs: 120,
      concurrency: 4,
      inputLen: 1024,
      outputLen: 256,
    });

    expect(res.input.socProfile).toBe("310P");
    expect(res.feasibleCount).toBeGreaterThan(0);
    for (const plan of res.feasiblePlans) {
      expect(plan.topology.cudagraphMode).toBe("NONE");
      expect(["fp16", "w8a8sc_310p"]).toContain(plan.topology.weightPrecision);
      expect(plan.cli.primaryCommand).toContain("--enforce-eager");
      expect(plan.metrics.safetyHeadroomGiB).toBeGreaterThanOrEqual(0.25);
    }
  });

  it("unlocks native FP8 (fp8_block) on Ascend 950DT (A5) for large MLA MoE (DeepSeek-V3) on 8 cards", () => {
    const res = solveParetoFrontier({
      modelId: "deepseek-v3-mla",
      hardwareId: "950dt-128g",
      nodeCount: 1,
      cardsPerNode: 8,
      version: "v0.34.0",
      targetTtftMs: 4000,
      targetTpotMs: 60,
      concurrency: 16,
      inputLen: 2048,
      outputLen: 512,
      options: { includeDisaggregatedPd: false },
    });

    expect(res.input.socProfile).toBe("950DT");
    expect(res.feasibleCount).toBeGreaterThan(0);
    expect(res.feasiblePlans.some((p) => p.topology.weightPrecision === "fp8_block")).toBe(true);
    expect(res.feasiblePlans.some((p) => p.topology.epEnabled)).toBe(true);
    assertParetoInvariant(res.feasiblePlans, res.frontierPlans, "950DT DeepSeek-V3");
  });

  it("reports honest SLA diagnostics when SLA is impossible or cluster is completely OOM", () => {
    const tightSla = solveParetoFrontier({
      modelId: "qwen3-8b",
      hardwareId: "a2-64g",
      nodeCount: 1,
      cardsPerNode: 2,
      version: "v0.34.0",
      targetTtftMs: 2,
      targetTpotMs: 0.5,
      concurrency: 64,
      inputLen: 2048,
      outputLen: 512,
    });

    expect(tightSla.feasibleCount).toBeGreaterThan(0);
    expect(tightSla.slaMeetingCount).toBe(0);
    expect(tightSla.slaFrontierPlans).toHaveLength(0);
    expect(tightSla.frontierPlans.length).toBeGreaterThan(0);
    expect(tightSla.slaDiagnostic).toContain("未同时满足 SLA");
    expect(tightSla.picks.balanced).not.toBeNull();

    const impossibleOom = solveParetoFrontier({
      modelId: "deepseek-v3-mla",
      hardwareId: "a2-32g",
      nodeCount: 1,
      cardsPerNode: 1,
      version: "v0.30.0",
      targetTtftMs: 5000,
      targetTpotMs: 100,
      concurrency: 1,
      inputLen: 512,
      outputLen: 128,
    });

    expect(impossibleOom.feasibleCount).toBe(0);
    expect(impossibleOom.frontierPlans).toHaveLength(0);
    expect(impossibleOom.eliminationSummary.oom).toBeGreaterThan(0);
    expect(impossibleOom.slaDiagnostic).toContain("均因显存 OOM");
    expect(impossibleOom.picks.balanced).toBeNull();
  });

  it("generates copy-ready vllm serve CLI commands that pass ConfigDoctor with zero hard errors", () => {
    const res = solveParetoFrontier({
      modelId: "qwen3-30b-a3b",
      hardwareId: "a2-64g",
      nodeCount: 1,
      cardsPerNode: 8,
      version: "v0.34.0",
      targetTtftMs: 1500,
      targetTpotMs: 45,
      concurrency: 16,
      inputLen: 2048,
      outputLen: 512,
    });

    const modelTraits = extractDoctorModelTraitsFromSpec(res.resolvedModel.spec);
    const colocatedFrontier = res.frontierPlans.filter((p) => p.topology.mode === "colocated");
    expect(colocatedFrontier.length).toBeGreaterThan(0);

    for (const plan of colocatedFrontier) {
      const doc = runSingleConfigDoctor(plan.cli.primaryCommand, {
        mode: "full",
        hardwareFamily: res.card.family,
        version: res.input.version,
        modelTraitOverride: modelTraits,
      });
      expect(
        doc.errors.map((e) => `${e.id}: ${e.title}`),
        `Frontier plan ${plan.id} failed ConfigDoctor:\n${plan.cli.primaryCommand}`,
      ).toEqual([]);
    }

    const pdFrontier = res.frontierPlans.filter((p) => p.topology.mode === "disaggregated_pd");
    for (const plan of pdFrontier) {
      const pdDoc = runPdConfigDoctor(plan.cli.prefillCommand!, plan.cli.decodeCommand!, {
        hardwareFamily: res.card.family,
        version: res.input.version,
        modelTraitOverride: modelTraits,
      });
      expect(
        pdDoc.errors.map((e) => `${e.id}: ${e.title}`),
        `PD frontier plan ${plan.id} failed PdConfigDoctor:\n${plan.cli.primaryCommand}`,
      ).toEqual([]);
    }
  });

  it("scales cleanly to multi-node Atlas A3 dual-die clusters (2 nodes × 16 dies = 32 dies) on DeepSeek-V3 MLA", () => {
    const res = solveParetoFrontier({
      modelId: "deepseek-v3-mla",
      hardwareId: "a3-die64g",
      nodeCount: 2,
      cardsPerNode: 16,
      version: "v0.34.0",
      targetTtftMs: 4500,
      targetTpotMs: 65,
      concurrency: 32,
      inputLen: 2048,
      outputLen: 512,
      options: { includeDisaggregatedPd: false },
    });

    expect(res.input.socProfile).toBe("A3");
    expect(res.input.totalLogicalCards).toBe(32);
    expect(res.feasibleCount).toBeGreaterThan(0);
    expect(res.frontierPlans.length).toBeGreaterThan(0);
    // Atlas A3 has 2 logical dies per physical card
    for (const plan of res.frontierPlans) {
      expect(plan.topology.totalPhysicalCardsUsed).toBe(Math.ceil(plan.topology.totalCardsUsed / 2));
      expect(plan.metrics.safetyHeadroomGiB).toBeGreaterThanOrEqual(0.75);
      expect(Number.isInteger(plan.metrics.maxSupportedConcurrency)).toBe(true);
      expect(plan.metrics.maxConcurrentRequests).toBe(plan.metrics.maxSupportedConcurrency);
    }
    assertParetoInvariant(res.feasiblePlans, res.frontierPlans, "Atlas A3 32-die DeepSeek-V3");
  });

  it("enforces whole-integer maxSupportedConcurrency / maxConcurrentRequests and runs 32-die Atlas A3 Disaggregated PD cleanly", () => {
    clearParetoSolverCache();
    const baseInput: ParetoSolverInput = {
      modelId: "qwen3-8b",
      hardwareId: "a3-die64g",
      nodeCount: 2,
      cardsPerNode: 16,
      version: "v0.34.0",
      targetTtftMs: 1200,
      targetTpotMs: 35,
      concurrency: 32,
      inputLen: 2048,
      outputLen: 512,
      options: { includeDisaggregatedPd: true },
    };

    const coldRun = solveParetoFrontier(baseInput);
    expect(coldRun.feasiblePlans.some((p) => p.topology.mode === "colocated")).toBe(true);
    expect(coldRun.feasiblePlans.some((p) => p.topology.mode === "disaggregated_pd")).toBe(true);

    for (const plan of coldRun.feasiblePlans) {
      expect(Number.isInteger(plan.metrics.maxSupportedConcurrency)).toBe(true);
      expect(Number.isInteger(plan.metrics.maxConcurrentRequests)).toBe(true);
      expect(plan.metrics.maxConcurrentRequests).toBe(plan.metrics.maxSupportedConcurrency);
      expect(plan.metrics.maxSupportedConcurrency).toBeGreaterThanOrEqual(1);
    }

    // Warm interactive SLA/concurrency re-solve must stay < 25ms and remain deterministic
    const t0 = performance.now();
    const warmSame = solveParetoFrontier(baseInput);
    const warmSameMs = performance.now() - t0;
    const t1 = performance.now();
    const warmShifted = solveParetoFrontier({
      ...baseInput,
      targetTtftMs: 900,
      targetTpotMs: 25,
      concurrency: 64,
    });
    const warmShiftedMs = performance.now() - t1;

    expect(warmSameMs).toBeLessThan(25);
    expect(warmShiftedMs).toBeLessThan(25);
    expect(warmSame.frontierPlans.map((p) => [p.id, p.metrics, p.cli.primaryCommand])).toEqual(
      coldRun.frontierPlans.map((p) => [p.id, p.metrics, p.cli.primaryCommand]),
    );
    expect(warmShifted.feasibleCount).toBe(coldRun.feasibleCount);
    assertParetoInvariant(warmShifted.feasiblePlans, warmShifted.frontierPlans, "32-die A3 PD shifted");
  });

  it("isolates fixed-scheduler comparisons across colocated and P/D pools and rejects incompatible knobs without silent fallback", () => {
    clearParetoSolverCache();
    const base: ParetoSolverInput = {
      modelId: "qwen3-8b",
      hardwareId: "a3-die64g",
      nodeCount: 2,
      cardsPerNode: 16,
      version: "v0.34.0",
      targetTtftMs: 1200,
      targetTpotMs: 35,
      concurrency: 8,
      inputLen: 1024,
      outputLen: 256,
    };

    // Warm global LRU cache with joint mode first to prove cache keys never collide.
    const joint = solveParetoFrontier(base);
    expect(joint.feasiblePlans.length).toBeGreaterThan(0);

    const fixed = solveParetoFrontier({
      ...base,
      options: {
        includeColocated: true,
        includeDisaggregatedPd: true,
        schedulerMode: "fixed",
        fixedPrimaryScheduler: {
          maxModelLen: 16384,
          maxNumBatchedTokens: 4096,
          maxNumSeqs: 48,
          cudagraphMode: "PIECEWISE",
          maxCudagraphCaptureSize: 32,
          blockSize: 32,
        },
        fixedDecodeScheduler: {
          maxModelLen: 24576,
          maxNumBatchedTokens: 2048,
          maxNumSeqs: 96,
          cudagraphMode: "FULL_DECODE_ONLY",
          maxCudagraphCaptureSize: 64,
          blockSize: 32,
        },
        fixedPrefillInflightTokens: 1536,
      },
    });
    const coloc = fixed.feasiblePlans.filter((p) => p.topology.mode === "colocated");
    const pds = fixed.feasiblePlans.filter((p) => p.topology.mode === "disaggregated_pd");
    expect(coloc).toHaveLength(0);
    expect(
      fixed.eliminated.some(
        (e) => e.mode === "colocated" && e.ruleIds.includes("fixed-asymmetric-pd-colocated"),
      ),
    ).toBe(true);
    expect(pds.length).toBeGreaterThan(0);
    expect(fixed.feasibleCount + fixed.eliminated.length).toBe(fixed.totalEnumerated);
    for (const p of pds) {
      const ps = p.pdReport!.prefillPlan.inputSummary;
      const ds = p.pdReport!.decodePlan.inputSummary;
      expect([ps.maxModelLen, ps.maxNumBatchedTokens, ps.maxNumSeqs, ps.cudagraphMode]).toEqual([
        16384,
        4096,
        48,
        "PIECEWISE",
      ]);
      expect([ds.maxModelLen, ds.maxNumBatchedTokens, ds.maxNumSeqs, ds.cudagraphMode]).toEqual([
        24576,
        2048,
        96,
        "FULL_DECODE_ONLY",
      ]);
      expect(ps.maxCudagraphCaptureSize).toBe(32);
      expect(ds.maxCudagraphCaptureSize).toBe(64);
    }

    // Symmetric fixed P/D scheduler allows colocated single-pool candidates that preserve all shared knobs.
    const symmetricFixed = solveParetoFrontier({
      ...base,
      options: {
        includeColocated: true,
        includeDisaggregatedPd: false,
        schedulerMode: "fixed",
        fixedPrimaryScheduler: {
          maxModelLen: 16384,
          maxNumBatchedTokens: 4096,
          maxNumSeqs: 48,
          cudagraphMode: "PIECEWISE",
          maxCudagraphCaptureSize: 32,
          blockSize: 32,
        },
        fixedDecodeScheduler: {
          maxModelLen: 16384,
          maxNumBatchedTokens: 4096,
          maxNumSeqs: 48,
          cudagraphMode: "PIECEWISE",
          maxCudagraphCaptureSize: 32,
          blockSize: 32,
        },
      },
    });
    expect(symmetricFixed.feasiblePlans.length).toBeGreaterThan(0);
    for (const c of symmetricFixed.feasiblePlans) {
      const s = c.deployReport!.inputSummary;
      expect(s.maxModelLen).toBe(16384);
      expect(s.maxNumBatchedTokens).toBe(4096);
      expect(s.maxNumSeqs).toBe(48);
      expect(s.cudagraphMode).toBe("PIECEWISE");
      expect(s.maxCudagraphCaptureSize).toBe(32);
      expect(s.requestedBlockSize).toBe(32);
    }

    // 1. maxModelLen < inputLen + outputLen must be explicitly rejected across colocated & PD without losing cached replica eliminations.
    const shortLen = solveParetoFrontier({
      ...base,
      options: {
        includeColocated: true,
        includeDisaggregatedPd: true,
        schedulerMode: "fixed",
        fixedPrimaryScheduler: {
          maxModelLen: 512,
          maxNumBatchedTokens: 4096,
          maxNumSeqs: 64,
          cudagraphMode: "PIECEWISE",
        },
      },
    });
    expect(shortLen.feasibleCount).toBe(0);
    expect(shortLen.totalEnumerated).toBeGreaterThan(2);
    expect((shortLen as { poolEvaluatedCount?: number }).poolEvaluatedCount).toBeLessThan(
      shortLen.totalEnumerated,
    );
    expect(shortLen.eliminated).toHaveLength(shortLen.totalEnumerated);
    expect(shortLen.eliminated.every((e) => e.reason.includes("长度上限"))).toBe(true);

    // Weight-OOM short-circuit must also preserve elimination records for every enumerated replica topology.
    const oomAll = solveParetoFrontier({
      ...base,
      modelId: "deepseek-v3-mla",
      hardwareId: "a2-32g",
      nodeCount: 2,
      cardsPerNode: 8,
      options: {
        allowedPrecisions: ["bf16"],
        includeColocated: true,
        includeDisaggregatedPd: false,
      },
    });
    expect(oomAll.feasibleCount).toBe(0);
    expect(oomAll.eliminated).toHaveLength(oomAll.totalEnumerated);

    // 2. maxNumBatchedTokens < maxNumSeqs on PD Decode pool must be explicitly rejected across all mPnD variants.
    const badPdBatch = solveParetoFrontier({
      ...base,
      options: {
        includeColocated: false,
        includeDisaggregatedPd: true,
        schedulerMode: "fixed",
        fixedPrimaryScheduler: {
          maxModelLen: 16384,
          maxNumBatchedTokens: 4096,
          maxNumSeqs: 64,
          cudagraphMode: "PIECEWISE",
        },
        fixedDecodeScheduler: {
          maxModelLen: 16384,
          maxNumBatchedTokens: 64,
          maxNumSeqs: 128,
          cudagraphMode: "FULL_DECODE_ONLY",
        },
      },
    });
    expect(badPdBatch.feasibleCount).toBe(0);
    expect(badPdBatch.eliminated).toHaveLength(badPdBatch.totalEnumerated);
    expect(badPdBatch.eliminated.some((e) => /max_num_batched_tokens|调度预算/.test(e.reason))).toBe(true);

    // 3. Incompatible cudagraphMode on 310P must be explicitly rejected with fixed-310p-graph-mode, never silently replaced by NONE.
    const bad310pGraph = solveParetoFrontier({
      modelId: "qwen3-8b",
      hardwareId: "310p-24g",
      nodeCount: 1,
      cardsPerNode: 4,
      version: "v0.30.0",
      targetTtftMs: 5000,
      targetTpotMs: 120,
      concurrency: 4,
      inputLen: 1024,
      outputLen: 256,
      options: {
        includeDisaggregatedPd: false,
        schedulerMode: "fixed",
        fixedPrimaryScheduler: {
          maxModelLen: 4096,
          maxNumBatchedTokens: 2048,
          maxNumSeqs: 32,
          cudagraphMode: "PIECEWISE",
        },
      },
    });
    expect(bad310pGraph.feasibleCount).toBe(0);
    expect(bad310pGraph.eliminated).toHaveLength(bad310pGraph.totalEnumerated);
    expect(
      bad310pGraph.eliminated.every(
        (e) => e.ruleIds.includes("fixed-310p-graph-mode") && e.reason.includes("310P"),
      ),
    ).toBe(true);
  });
});
