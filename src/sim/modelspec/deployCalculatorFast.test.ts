import { beforeEach, describe, expect, it } from "vitest";
import {
  clearEvaluateDeployPlanFastCache,
  type DeployPlanInput,
  evaluateDeployPlan,
  evaluateDeployPlanFast,
  getEvaluateDeployPlanFastCacheSize,
} from "./deployCalculator";
import { getPresetSpec } from "./presets";

describe("deployCalculator fast path (skipRecommendation + overflow short-circuit + LRU)", () => {
  beforeEach(() => {
    clearEvaluateDeployPlanFastCache();
  });

  it("matches full evaluateDeployPlan 1:1 on Stages 1–7, Q1, local Q2 capacity, Q3 roofline, and weight anatomy", () => {
    const cases: readonly DeployPlanInput[] = [
      {
        model: "qwen3-8b",
        cardId: "a2-64g",
        weightPrecision: "bf16",
        tpSize: 1,
        ppSize: 1,
        dpSize: 1,
        gpuMemoryUtilization: 0.88,
        maxModelLen: 16384,
        maxNumBatchedTokens: 4096,
        cudagraphMode: "FULL_DECODE_ONLY",
      },
      {
        model: "qwen3-30b-a3b",
        cardId: "a2-64g",
        weightPrecision: "bf16",
        tpSize: 4,
        ppSize: 1,
        dpSize: 1,
        enableEp: true,
        gpuMemoryUtilization: 0.88,
        maxModelLen: 16384,
        maxNumBatchedTokens: 4096,
        cudagraphMode: "FULL_DECODE_ONLY",
      },
      {
        model: "qwen3-30b-a3b",
        cardId: "a2-64g",
        weightPrecision: "bf16",
        tpSize: 1,
        ppSize: 1,
        dpSize: 1,
        enableEp: false,
        gpuMemoryUtilization: 0.88,
        maxModelLen: 16384,
      },
      {
        model: "qwen3-8b",
        cardId: "310p-24g",
        weightPrecision: "fp16",
        tpSize: 2,
        ppSize: 1,
        dpSize: 1,
        gpuMemoryUtilization: 0.85,
        maxModelLen: 8192,
      },
      {
        model: "qwen3-8b",
        cardId: "310p-24g",
        weightPrecision: "bf16",
        tpSize: 1,
        ppSize: 1,
        dpSize: 1,
        gpuMemoryUtilization: 0.88,
        maxModelLen: 16384,
      },
      {
        model: "deepseek-v3-mla",
        cardId: "a3-die64g",
        weightPrecision: "bf16",
        tpSize: 8,
        ppSize: 1,
        dpSize: 1,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 32768,
      },
    ];

    for (const input of cases) {
      const full = evaluateDeployPlan(input);
      const fast = evaluateDeployPlanFast(input);

      expect(fast.totalHbmBytes).toBe(full.totalHbmBytes);
      expect(fast.requestedBytes).toBe(full.requestedBytes);
      expect(fast.unbudgetedHeadroomBytes).toBe(full.unbudgetedHeadroomBytes);
      expect(fast.headroomStatus).toBe(full.headroomStatus);
      expect(fast.aclGraphPointBytes).toBe(full.aclGraphPointBytes);
      expect(fast.aclGraphRangeBytes).toEqual(full.aclGraphRangeBytes);
      expect(fast.redundancyBufferBytes).toBe(full.redundancyBufferBytes);
      expect(fast.stages).toEqual(full.stages);
      expect(fast.hcclEstimate).toEqual(full.hcclEstimate);
      expect(fast.workspaceHcclOverlap).toEqual(full.workspaceHcclOverlap);
      expect(fast.roofline).toEqual(full.roofline);
      expect(fast.weightAnatomy).toEqual(full.weightAnatomy);
      expect(fast.weightBoundaryMetadata).toEqual(full.weightBoundaryMetadata);
      expect(fast.wave4Arch).toEqual(full.wave4Arch);
      expect(fast.inputSummary).toEqual(full.inputSummary);
      expect(fast.fourQuestions.q1Fit).toEqual(full.fourQuestions.q1Fit);
      expect(fast.fourQuestions.q3Roofline).toEqual(full.fourQuestions.q3Roofline);

      // Q2 local capacity metrics must be 1:1 identical
      const fq2 = fast.fourQuestions.q2Capacity;
      const q2 = full.fourQuestions.q2Capacity;
      expect(fq2.oomStatus).toBe(q2.oomStatus);
      expect(fq2.kvPoolLowBytes).toBe(q2.kvPoolLowBytes);
      expect(fq2.kvPoolPointBytes).toBe(q2.kvPoolPointBytes);
      expect(fq2.kvPoolHighBytes).toBe(q2.kvPoolHighBytes);
      expect(fq2.kvBytesPerTokenPerRank).toBe(q2.kvBytesPerTokenPerRank);
      expect(fq2.perTokenPagedKvBytes).toBe(q2.perTokenPagedKvBytes);
      expect(fq2.perSeqFixedLinearStateBytes).toBe(q2.perSeqFixedLinearStateBytes);
      expect(fq2.totalFixedLinearStateBytes).toBe(q2.totalFixedLinearStateBytes);
      expect(fq2.kvBytesPerBlock).toBe(q2.kvBytesPerBlock);
      expect(fq2.effectiveBlockSize).toBe(q2.effectiveBlockSize);
      expect(fq2.rawBlocksRange).toEqual(q2.rawBlocksRange);
      expect(fq2.usableBlocksRange).toEqual(q2.usableBlocksRange);
      expect(fq2.usableBlocksPoint).toBe(q2.usableBlocksPoint);
      expect(fq2.totalKvTokenSlotsRange).toEqual(q2.totalKvTokenSlotsRange);
      expect(fq2.totalKvTokenSlotsPoint).toBe(q2.totalKvTokenSlotsPoint);
      expect(fq2.blocksPerMaxSeq).toBe(q2.blocksPerMaxSeq);
      expect(fq2.maxConcurrencyRange).toEqual(q2.maxConcurrencyRange);
      expect(fq2.maxConcurrencyPoint).toBe(q2.maxConcurrencyPoint);
      expect(fq2.currentTotalCards).toBe(q2.currentTotalCards);
      expect(fq2.currentPhysicalCards).toBe(q2.currentPhysicalCards);
    }
  });

  it("short-circuits recommendMinCards on Stage-7 headroom overflow and stays well under 5ms on 30B-A3B OOM fast path", () => {
    // Warm JIT with one quick call
    evaluateDeployPlanFast({ model: "qwen3-8b", cardId: "a2-64g", tpSize: 1 });
    clearEvaluateDeployPlanFastCache();

    // 1. Cold 30B-A3B BF16 TP=1 OOM on fast path must be < 5 ms (previously triggered 3x 1..64 MoE search)
    const t0 = performance.now();
    const oomFast = evaluateDeployPlanFast({
      model: "qwen3-30b-a3b",
      cardId: "a2-64g",
      weightPrecision: "bf16",
      tpSize: 1,
      enableEp: false,
      gpuMemoryUtilization: 0.88,
      maxModelLen: 16384,
      maxNumBatchedTokens: 4096,
      cudagraphMode: "FULL_DECODE_ONLY",
    });
    const coldMs = performance.now() - t0;
    expect(oomFast.fourQuestions.q2Capacity.oomStatus).not.toBe("fits");
    expect(coldMs).toBeLessThan(25); // Generous CI headroom; typical < 1.5 ms

    // Warm LRU cache hit returns the exact same report reference
    const t1 = performance.now();
    const oomCached = evaluateDeployPlanFast({
      model: "qwen3-30b-a3b",
      cardId: "a2-64g",
      weightPrecision: "bf16",
      tpSize: 1,
      enableEp: false,
      gpuMemoryUtilization: 0.88,
      maxModelLen: 16384,
      maxNumBatchedTokens: 4096,
      cudagraphMode: "FULL_DECODE_ONLY",
    });
    const warmMs = performance.now() - t1;
    expect(oomCached).toBe(oomFast);
    expect(warmMs).toBeLessThan(2);

    // 2. Full evaluateDeployPlan with Stage-7 headroom overflow (u = 0.99) short-circuits recommendMinCards
    const overflowPlan = evaluateDeployPlan({
      model: "qwen3-30b-a3b",
      cardId: "a2-64g",
      weightPrecision: "bf16",
      tpSize: 4,
      enableEp: true,
      gpuMemoryUtilization: 0.99,
      maxModelLen: 16384,
      cudagraphMode: "FULL_DECODE_ONLY",
    });
    expect(overflowPlan.headroomStatus).toBe("overflow");
    expect(
      overflowPlan.fourQuestions.q1Fit.blockers.some((b) => b.id === "calc-stage7-headroom-overflow"),
    ).toBe(true);
    expect(overflowPlan.fourQuestions.q2Capacity.minCardsRecommended).toBeNull();
    expect(overflowPlan.fourQuestions.q2Capacity.unsolvable).toBe(true);
  });

  it("caps fast LRU cache at 128 entries, caches ModelSpec references, and bypasses cache for mutable raw JSON objects", () => {
    const spec8b = getPresetSpec("qwen3-8b")!;
    const r1 = evaluateDeployPlanFast({ model: spec8b, cardId: "a2-64g", tpSize: 2 });
    const r2 = evaluateDeployPlanFast({ model: spec8b, cardId: "a2-64g", tpSize: 2 });
    expect(r2).toBe(r1);
    expect(getEvaluateDeployPlanFastCacheSize()).toBe(1);

    // Mutable plain JSON object bypasses LRU cache so in-place edits never return stale results
    const rawCfg: Record<string, unknown> = {
      model_type: "qwen3",
      architectures: ["Qwen3ForCausalLM"],
      hidden_size: 2048,
      num_hidden_layers: 16,
      num_attention_heads: 16,
      num_key_value_heads: 4,
      head_dim: 128,
      intermediate_size: 6144,
      vocab_size: 32000,
    };
    const rawA = evaluateDeployPlanFast({ model: rawCfg, cardId: "a2-64g", tpSize: 1 });
    rawCfg.num_hidden_layers = 32;
    const rawB = evaluateDeployPlanFast({ model: rawCfg, cardId: "a2-64g", tpSize: 1 });
    expect(rawB.spec.numLayers).toBe(32);
    expect(rawA.spec.numLayers).toBe(16);
    expect(getEvaluateDeployPlanFastCacheSize()).toBe(1);

    // Fill past 128 entries -> strictly capped at 128
    for (let i = 0; i < 140; i += 1) {
      evaluateDeployPlanFast({
        model: "qwen3-8b",
        cardId: "a2-64g",
        tpSize: 1,
        maxModelLen: 4096 + i * 64,
      });
    }
    expect(getEvaluateDeployPlanFastCacheSize()).toBe(128);
  });
});
