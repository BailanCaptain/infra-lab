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
});
