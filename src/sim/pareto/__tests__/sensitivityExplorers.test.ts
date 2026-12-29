import { describe, expect, it } from "vitest";
import { evaluateDeployPlan } from "../../modelspec/deployCalculator";
import {
  buildPrefixCacheInputFromPlan,
  buildSpeculativeInputFromPlan,
  evaluatePrefixCacheSensitivity,
  evaluateSpeculativeCrossover,
  expectedSpeculativeProgress,
  T4_EVIDENCE_TIER,
} from "../sensitivityExplorers";

describe("4-Tier Physics Explorers (T4-parametric-envelope)", () => {
  it("enforces exact 128-token block quantization H = B * floor(min(S, L-1) / B) and last-token cliff", () => {
    // Sub-block prefix (100 < 128) -> 0 hit
    const subBlock = evaluatePrefixCacheSensitivity({
      promptTokens: 2048,
      sharedPrefixTokens: 100,
      blockSize: 128,
    });
    expect(subBlock.evidenceTier).toBe(T4_EVIDENCE_TIER);
    expect(subBlock.current.hitBlocks).toBe(0);
    expect(subBlock.current.hitTokens).toBe(0);
    expect(subBlock.current.recomputedTokens).toBe(2048);
    expect(subBlock.current.wastedPartialBlockTokens).toBe(100);
    expect(subBlock.current.prefillWorkRatio).toBe(1);

    // Exact block boundary S=127 vs S=128 step cliff
    const at127 = evaluatePrefixCacheSensitivity({
      promptTokens: 1024,
      sharedPrefixTokens: 127,
      blockSize: 128,
    });
    const at128 = evaluatePrefixCacheSensitivity({
      promptTokens: 1024,
      sharedPrefixTokens: 128,
      blockSize: 128,
    });
    expect(at127.current.hitTokens).toBe(0);
    expect(at128.current.hitTokens).toBe(128);
    expect(at128.current.isBlockCliff).toBe(true);
    expect(at128.current.prefillWorkRatio).toBeLessThan(at127.current.prefillWorkRatio);

    // Last-token recompute iron law: 256/256 -> only 128 hit (128 recomputed), vs 257/257 -> 256 hit (1 recomputed)!
    const exact256 = evaluatePrefixCacheSensitivity({
      promptTokens: 256,
      sharedPrefixTokens: 256,
      blockSize: 128,
    });
    const plusOne257 = evaluatePrefixCacheSensitivity({
      promptTokens: 257,
      sharedPrefixTokens: 257,
      blockSize: 128,
    });
    expect(exact256.current.hitTokens).toBe(128);
    expect(exact256.current.recomputedTokens).toBe(128);
    expect(exact256.lastTokenBoundaryNote).toContain("整数倍");
    expect(plusOne257.current.hitTokens).toBe(256);
    expect(plusOne257.current.recomputedTokens).toBe(1);

    // Attention KV-read retention: suffix still reads cached prefix K/V so attentionWorkRatio > linearWorkRatio
    const highHit = evaluatePrefixCacheSensitivity({
      promptTokens: 4096,
      sharedPrefixTokens: 3584,
      blockSize: 128,
      baselinePdRatio: 2.0,
    });
    expect(highHit.current.hitTokens).toBe(3584);
    expect(highHit.current.attentionWorkRatio).toBeGreaterThan(highHit.current.linearWorkRatio);
    expect(highHit.current.effectivePdRatio).toBeLessThan(2.0);
    expect(highHit.current.relativeTtftSpeedup).toBeGreaterThan(1.5);
    expect(highHit.cliffs.length).toBeGreaterThan(0);
  });

  it("models full-cycle MTP / Eagle speedup, memory-to-compute verify transition, and Goodput crossover", () => {
    // Exact geometric progress identities
    expect(expectedSpeculativeProgress(0, 3)).toBe(1);
    expect(expectedSpeculativeProgress(1, 3)).toBe(4);
    expect(expectedSpeculativeProgress(0.5, 3)).toBeCloseTo(1 + 0.5 + 0.25 + 0.125, 6);

    const plan = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a3-die64g",
      weightPrecision: "bf16",
      tpSize: 1,
      decodeContextLen: 512,
      numSpecTokens: 3,
    });
    const baseInput = buildSpeculativeInputFromPlan(plan, {
      draftTokensK: 3,
      acceptanceRateAlpha: 0.8,
      batchSize: 1,
    });
    const result = evaluateSpeculativeCrossover({
      ...baseInput,
      batchGrid: [1, 4, 16, 32, 64, 128, 256],
      alphaGrid: [0.3, 0.6, 0.8, 0.95],
    });

    expect(result.evidenceTier).toBe(T4_EVIDENCE_TIER);
    expect(result.disclaimer).toContain("T4");
    // Low batch (B=1, alpha=0.8) is memory-bound and strongly beneficial
    expect(result.current.verifyRegime).toBe("memory-bound");
    expect(result.current.speedupRatio).toBeGreaterThan(1.5);
    expect(result.current.netBeneficial).toBe(true);

    // High batch crosses into compute-bound regime and erodes speedup below 1.0 past the Goodput crossover
    const lowBatchCell = result.grid.find((c) => c.batchSize === 1 && c.alpha === 0.8)!;
    const midHighBatchCell = result.grid.find((c) => c.batchSize === 128 && c.alpha === 0.8)!;
    const highBatchCell = result.grid.find((c) => c.batchSize === 256 && c.alpha === 0.8)!;
    expect(midHighBatchCell.verifyRegime).toBe("compute-bound");
    expect(highBatchCell.verifyRegime).toBe("compute-bound");
    expect(midHighBatchCell.speedupRatio).toBeLessThan(lowBatchCell.speedupRatio);
    expect(highBatchCell.speedupRatio).toBeLessThan(1.0);

    // Long-context GQA (4096 tokens) stays KV-bandwidth-bound longer even at B=128 under true hardware compute peak
    const longCtxPlan = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a3-die64g",
      weightPrecision: "bf16",
      tpSize: 1,
      decodeContextLen: 4096,
      numSpecTokens: 3,
    });
    const longCtxRes = evaluateSpeculativeCrossover(
      buildSpeculativeInputFromPlan(longCtxPlan, {
        draftTokensK: 3,
        acceptanceRateAlpha: 0.8,
        batchSize: 128,
      }),
    );
    expect(longCtxRes.current.verifyRegime).toBe("memory-bound");

    // Break-even alpha increases as batch grows; crossover batch grows with higher alpha
    const b1Break = result.breakEvenByBatch.find((x) => x.batchSize === 1)!.breakEvenAlpha!;
    const b64Break = result.breakEvenByBatch.find((x) => x.batchSize === 64)!.breakEvenAlpha;
    expect(b1Break).toBeGreaterThan(0);
    expect(b1Break).toBeLessThan(0.5);
    if (b64Break !== null) expect(b64Break).toBeGreaterThan(b1Break);

    const crossLowAlpha = result.crossoverByAlpha.find((x) => x.alpha === 0.3)!.crossoverBatchSize;
    const crossHighAlpha = result.crossoverByAlpha.find((x) => x.alpha === 0.95)!.crossoverBatchSize!;
    expect(crossHighAlpha).toBeGreaterThan(crossLowAlpha ?? 0);

    // Parallel drafting strictly reduces draft cycle overhead relative to sequential K passes
    const parallelRes = evaluateSpeculativeCrossover({ ...baseInput, parallelDrafting: true });
    expect(parallelRes.current.draftTimeRatio).toBeLessThan(result.current.draftTimeRatio);

    // Prefix-cache helper derives Ascend blockSize directly from plan
    const prefixInput = buildPrefixCacheInputFromPlan(plan);
    expect(prefixInput.blockSize).toBe(plan.inputSummary.effectiveBlockSize);

    // P2 #4 regression: decodeBatchSize=1 plan must anchor to peak compute TFLOPS, NOT memory-clamped achieved TFLOPS
    const b1Plan = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a3-die64g",
      weightPrecision: "bf16",
      tpSize: 1,
      decodeBatchSize: 1,
      numSpecTokens: 3,
    });
    const b1SpecInput = buildSpeculativeInputFromPlan(b1Plan, {
      draftTokensK: 3,
      acceptanceRateAlpha: 0.8,
      batchSize: 1,
    });
    const b1Res = evaluateSpeculativeCrossover(b1SpecInput);
    expect(b1Res.current.verifyRegime).toBe("memory-bound");
    expect(b1Res.current.speedupRatio).toBeGreaterThan(1.5);
  });

  it("P1-1: aligns MoE+EP active weight/param ratio with EP-off and models coupon-collector touched-expert scaling", () => {
    for (const weightPrecision of ["w8a8_dynamic", "bf16"] as const) {
      const epOn = evaluateDeployPlan({
        model: "Qwen3-30B-A3B",
        cardId: "a3-die64g",
        weightPrecision,
        tpSize: 4,
        dpSize: 1,
        ppSize: 1,
        enableEp: true,
        decodeContextLen: 512,
        numSpecTokens: 3,
      });
      const epOff = evaluateDeployPlan({
        model: "Qwen3-30B-A3B",
        cardId: "a3-die64g",
        weightPrecision,
        tpSize: 4,
        dpSize: 1,
        ppSize: 1,
        enableEp: false,
        decodeContextLen: 512,
        numSpecTokens: 3,
      });
      const inOn = buildSpeculativeInputFromPlan(epOn, {
        draftTokensK: 3,
        acceptanceRateAlpha: 0.5,
        batchSize: 4,
      });
      const inOff = buildSpeculativeInputFromPlan(epOff, {
        draftTokensK: 3,
        acceptanceRateAlpha: 0.5,
        batchSize: 4,
      });
      const bppOn = inOn.activeWeightBytesPerRank / inOn.activeParamsPerRank;
      const bppOff = inOff.activeWeightBytesPerRank / inOff.activeParamsPerRank;
      // EP-on must NOT inflate bytes/param by 3-5x over EP-off
      expect(Math.abs(bppOn - bppOff)).toBeLessThan(0.05);
      if (weightPrecision === "w8a8_dynamic") {
        expect(bppOn).toBeLessThan(1.5);
      } else {
        expect(bppOn).toBeLessThan(2.2);
      }
      const resOn = evaluateSpeculativeCrossover(inOn);
      const resOff = evaluateSpeculativeCrossover(inOff);
      expect(Math.abs(resOn.ridgeTokensPerRank - resOff.ridgeTokensPerRank)).toBeLessThan(5);

      if (weightPrecision === "bf16") {
        // Counterexample: B=4, K=3, alpha=0.5 touches U(4)=7.28 vs U(16)=20.61 local experts -> net slowdown (< 1.0x)
        expect(resOn.current.speedupRatio).toBeLessThan(1.0);
        expect(resOn.current.netBeneficial).toBe(false);
        expect(resOn.current.verifyTimeRatio).toBeGreaterThan(1.8);
      }
    }
  });

  it("P2-2 & P2-3: handles non-monotonic speedup(B) crossover curves, search-cap detection, and DCP virtual block granularity", () => {
    // Non-monotonic MoE curve: at B=1 coupon-collector verify expands touched experts ~4x,
    // while at higher B both baseline and verify saturate toward all experts so speedup rises past 1.0.
    const moePlan = evaluateDeployPlan({
      model: "Qwen3-30B-A3B",
      cardId: "a3-die64g",
      weightPrecision: "bf16",
      tpSize: 8,
      enableEp: false,
      decodeContextLen: 4096,
      numSpecTokens: 3,
    });
    const moeInput = buildSpeculativeInputFromPlan(moePlan, {
      draftTokensK: 3,
      acceptanceRateAlpha: 0.28,
      batchSize: 1,
    });
    const moeRes = evaluateSpeculativeCrossover({
      ...moeInput,
      alphaGrid: [0.28, 0.95],
      batchGrid: [1, 8, 32, 64, 128],
    });
    const at028 = moeRes.crossoverByAlpha.find((x) => x.alpha === 0.28)!;
    const atB1 = moeRes.grid.find((c) => c.alpha === 0.28 && c.batchSize === 1)!;
    expect(atB1.speedupRatio).toBeLessThan(1.0);
    // Curve rises past 1.0 at mid-batch instead of falsely returning null just because B=1 < 1.0
    expect(at028.minBeneficialBatchSize).not.toBeNull();
    expect(at028.minBeneficialBatchSize!).toBeGreaterThan(1);
    expect(at028.crossoverBatchSize).not.toBeNull();
    expect(at028.crossoverBatchSize!).toBeGreaterThanOrEqual(at028.minBeneficialBatchSize!);

    // Cap detection: alpha=0.95 at long ctx stays >= 1.0 past 512 -> crossoverExceedsCap = true
    const at095 = moeRes.crossoverByAlpha.find((x) => x.alpha === 0.95)!;
    expect(at095.crossoverBatchSize).toBe(512);
    expect(at095.crossoverExceedsCap).toBe(true);

    // P2-3: DCP=2 doubles prefix-cache virtual block size (128 -> 256)
    const dcpPlan = evaluateDeployPlan({
      model: "Qwen3-8B",
      cardId: "a3-die64g",
      weightPrecision: "bf16",
      tpSize: 8,
      dcpSize: 2,
      blockSize: 128,
    });
    const dcpPrefix128 = evaluatePrefixCacheSensitivity(
      buildPrefixCacheInputFromPlan(dcpPlan, { promptTokens: 257, sharedPrefixTokens: 128 }),
    );
    expect(dcpPrefix128.blockSize).toBe(256);
    expect(dcpPrefix128.current.hitTokens).toBe(0);
    const dcpPrefix256 = evaluatePrefixCacheSensitivity(
      buildPrefixCacheInputFromPlan(dcpPlan, { promptTokens: 257, sharedPrefixTokens: 256 }),
    );
    expect(dcpPrefix256.current.hitTokens).toBe(256);

    // PP invariance: non-routed MoE weight sum must sum actual PP stages rather than multiplying
    // bottleneck stage embed_tokens / lm_head across all PP stages.
    const pp1In = buildSpeculativeInputFromPlan(
      evaluateDeployPlan({
        model: "Qwen3-30B-A3B",
        cardId: "a3-die64g",
        weightPrecision: "bf16",
        tpSize: 8,
        ppSize: 1,
      }),
    );
    const pp4In = buildSpeculativeInputFromPlan(
      evaluateDeployPlan({
        model: "Qwen3-30B-A3B",
        cardId: "a3-die64g",
        weightPrecision: "bf16",
        tpSize: 8,
        ppSize: 4,
      }),
    );
    expect(pp4In.moeRouting!.denseWeightBytesPerRank).toBe(pp1In.moeRouting!.denseWeightBytesPerRank);
    expect(pp4In.moeRouting!.residentRoutedWeightBytesPerRank).toBe(
      pp1In.moeRouting!.residentRoutedWeightBytesPerRank,
    );
  });

  it("P1-05: unrolls GLM-5.4 106-step executionSchedule across speculative active params, MoE weights, and dispatch overhead", () => {
    const plan2 = evaluateDeployPlan({
      model: "glm-5.4",
      cardId: "950pr-128g",
      weightPrecision: "mxfp8",
      tpSize: 8,
      enableEp: true,
      enforceEager: true,
      numSpecTokens: 1,
      skipRecommendation: true,
    });
    const glm1Spec = {
      ...plan2.spec,
      executionSchedule: { ...plan2.spec.executionSchedule!, cycles: 1, totalSteps: 78 },
    };
    const plan1 = evaluateDeployPlan({
      model: glm1Spec,
      cardId: "950pr-128g",
      weightPrecision: "mxfp8",
      tpSize: 8,
      enableEp: true,
      enforceEager: true,
      numSpecTokens: 1,
      skipRecommendation: true,
    });

    const in1 = buildSpeculativeInputFromPlan(plan1, { draftTokensK: 1, batchSize: 4 });
    const in2 = buildSpeculativeInputFromPlan(plan2, { draftTokensK: 1, batchSize: 4 });

    // 106 steps * 0.12 ms = 12.72 ms eager dispatch vs 78 * 0.12 = 9.36 ms
    expect(in1.dispatchOverheadMs).toBeCloseTo(78 * 0.12, 5);
    expect(in2.dispatchOverheadMs).toBeCloseTo(106 * 0.12, 5);
    // 103 MoE visits vs 75 physical MoE layers -> 103/75 = 1.3733x routed expert read pool
    expect(
      in2.moeRouting!.residentRoutedWeightBytesPerRank / in1.moeRouting!.residentRoutedWeightBytesPerRank,
    ).toBeCloseTo(103 / 75, 4);
    expect(in2.activeParamsPerRank).toBeGreaterThan(in1.activeParamsPerRank * 1.3);
    // Bytes-per-active-param ridge invariant remains consistent across loop unrolling
    const bpp1 = in1.activeWeightBytesPerRank / in1.activeParamsPerRank;
    const bpp2 = in2.activeWeightBytesPerRank / in2.activeParamsPerRank;
    expect(Math.abs(bpp2 - bpp1)).toBeLessThan(0.05);
  });
});
