import { describe, expect, it } from "vitest";
import { analyzeParams } from "../../modelspec/analyze";
import { evaluateDeployPlan } from "../../modelspec/deployCalculator";
import { executionCounts } from "../../modelspec/executionSchedule";
import { getPresetSpec } from "../../modelspec/presets";
import { evaluateWorkbenchDeployment } from "../a3/workbenchTrace";
import {
  evaluateColocatedPhysics,
  evaluateDisaggregatedPdPhysics,
  executedActiveParams,
  layerResidualStreams,
  moeEpPairBytes,
  totalDecodeKvReadPerSeqAcrossPp,
} from "../latencyPhysics";

describe("Pareto & Analytical Latency Physics (P1-05, P1-06, P2-07, P2-08, P3-06)", () => {
  it("P1-05: unrolls GLM-5.4 106-step executionSchedule across FLOPs, weights, dispatch, 212 TP ARs, and 103 MoE EP steps", () => {
    const glm2Spec = getPresetSpec("glm-5.4");
    const counts2 = executionCounts(glm2Spec);
    expect(counts2).toEqual({
      steps: 106,
      moeSteps: 103,
      attentionSteps: 106,
      physicalLayers: 78,
    });

    const glm1Spec = {
      ...glm2Spec,
      executionSchedule: {
        ...glm2Spec.executionSchedule!,
        cycles: 1,
        totalSteps: 78,
      },
    };
    const bd = analyzeParams(glm2Spec);
    const execActive2 = executedActiveParams(glm2Spec, bd);
    const execActive1 = executedActiveParams(glm1Spec, bd);
    // Repeating 28 MoE+DSA layers L26..53 adds +14.24B active parameter executions (+28.49 GFLOPs/token)
    expect((execActive2 - execActive1) / 1e9).toBeCloseTo(14.24, 1);

    const plan1 = evaluateDeployPlan({
      model: glm1Spec,
      cardId: "950pr-128g",
      weightPrecision: "mxfp8",
      tpSize: 8,
      enableEp: true,
      enforceEager: true,
      skipRecommendation: true,
    });
    const plan2 = evaluateDeployPlan({
      model: glm2Spec,
      cardId: "950pr-128g",
      weightPrecision: "mxfp8",
      tpSize: 8,
      enableEp: true,
      enforceEager: true,
      skipRecommendation: true,
    });

    const m1 = evaluateColocatedPhysics({
      plan: plan1,
      replicaCount: 1,
      concurrency: 4,
      inputLen: 2048,
      outputLen: 128,
      cardsPerNode: 8,
    });
    const m2 = evaluateColocatedPhysics({
      plan: plan2,
      replicaCount: 1,
      concurrency: 4,
      inputLen: 2048,
      outputLen: 128,
      cardsPerNode: 8,
    });

    // Changing cycles 1 -> 2 (78 -> 106 steps) must increase both TTFT and TPOT substantially
    expect(m2.estimatedTtftMs).toBeGreaterThan(m1.estimatedTtftMs * 1.25);
    expect(m2.estimatedTpotMs).toBeGreaterThan(m1.estimatedTpotMs * 1.25);
  });

  it("P1-06: recomputes Decode KV traffic at steady-state context inputLen + (outputLen - 1)/2 and stays above HBM KV-only floor at 32K", () => {
    const pdReport = evaluateWorkbenchDeployment({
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
    }).pdPlan!;

    const evalAt = (inputLen: number) =>
      evaluateDisaggregatedPdPhysics({
        pdReport,
        concurrency: 4,
        inputLen,
        outputLen: 256,
        cardsPerNode: 8,
      });

    const at1k = evalAt(1024);
    const at4k = evalAt(4096);
    const at32k = evalAt(32000);

    expect(at4k.estimatedTpotMs).toBeGreaterThan(at1k.estimatedTpotMs);
    expect(at32k.estimatedTpotMs).toBeGreaterThan(at4k.estimatedTpotMs * 1.8);

    // Physical KV-only floor at 32,000 prompt tokens: 147,456 B/tok * 32,000 * 4 / (1600 GB/s * 0.58) = 20.34 ms
    const kvOnlyFloor32kMs = ((147_456 * 32_000 * 4) / (1600e9 * 0.58)) * 1000;
    expect(kvOnlyFloor32kMs).toBeCloseTo(20.34, 2);
    expect(at32k.estimatedTpotMs).toBeGreaterThan(kvOnlyFloor32kMs);
  });

  it("P3-06: uses independent decodeCardsPerNode for heterogeneous 950PR Prefill (8/node) + A3 Decode (16/node)", () => {
    const pdReport = evaluateWorkbenchDeployment({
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
        decodeTpSize: 8,
        decodeDpSize: 2,
        decodePpSize: 1,
        decodeEnableEp: true,
        prefillInstances: 1,
        decodeInstances: 1,
        maxModelLen: 8192,
        decodeMaxModelLen: 8192,
      },
    }).pdPlan!;

    // Decode has 16 local ranks (TP8 * DP2), which fits inside one 16-die A3 node (392 GB/s HCCS)
    const intraNodeDecode = evaluateDisaggregatedPdPhysics({
      pdReport,
      concurrency: 32,
      inputLen: 1024,
      outputLen: 128,
      cardsPerNode: 8,
      decodeCardsPerNode: 16,
    });
    const forcedRoceDecode = evaluateDisaggregatedPdPhysics({
      pdReport,
      concurrency: 32,
      inputLen: 1024,
      outputLen: 128,
      cardsPerNode: 8,
      decodeCardsPerNode: 8,
    });

    expect(intraNodeDecode.estimatedTpotMs).toBeLessThan(forcedRoceDecode.estimatedTpotMs);
  });

  it("P2-07 & P2-08: prices Latent-MoE EP payload on routedHidden (3584 / 1536) and multiplies PP P2P by 4 residual streams", () => {
    // 1. Latent-MoE routedHidden: Kimi-K3.1-Pro (7168 -> 3584) & Hy4-flash (3072 -> 1536)
    for (const [id, expectedRouted] of [
      ["kimi-k3.1-pro", 3584],
      ["hy4-flash", 1536],
    ] as const) {
      const spec = getPresetSpec(id);
      const moeLayer = spec.layers.find((l) => l.mlp.kind === "moe")!;
      expect(moeLayer.mlp.kind === "moe" && moeLayer.mlp.routedHidden).toBe(expectedRouted);

      const unprojectedSpec = {
        ...spec,
        layers: spec.layers.map((l) =>
          l.mlp.kind === "moe" ? { ...l, mlp: { ...l.mlp, routedHidden: undefined } } : l,
        ),
      };
      const latentPlan = evaluateDeployPlan({
        model: spec,
        cardId: "950dt-128g",
        weightPrecision: "w8a8_dynamic",
        tpSize: 8,
        ppSize: id === "kimi-k3.1-pro" ? 4 : 1,
        enableEp: true,
        skipRecommendation: true,
      });
      const fullHiddenPlan = evaluateDeployPlan({
        model: unprojectedSpec,
        cardId: "950dt-128g",
        weightPrecision: "w8a8_dynamic",
        tpSize: 8,
        ppSize: id === "kimi-k3.1-pro" ? 4 : 1,
        enableEp: true,
        skipRecommendation: true,
      });

      const latentM = evaluateColocatedPhysics({
        plan: latentPlan,
        paramBreakdown: analyzeParams(spec),
        replicaCount: 1,
        concurrency: 8,
        inputLen: 4096,
        outputLen: 64,
        cardsPerNode: 8,
      });
      const fullM = evaluateColocatedPhysics({
        plan: fullHiddenPlan,
        paramBreakdown: analyzeParams(spec),
        replicaCount: 1,
        concurrency: 8,
        inputLen: 4096,
        outputLen: 64,
        cardsPerNode: 8,
      });
      expect(latentM.estimatedTtftMs).toBeLessThan(fullM.estimatedTtftMs);
    }

    // 2. Multi-stream residual PP stage-to-stage P2P (4x on mHC / IHC / HC / V4.1)
    for (const id of ["hy4", "hy4-flash", "deepseek-v4-1-flash-1214", "qwen4-35b-a3b", "glm-5-3-flash"]) {
      expect(layerResidualStreams(getPresetSpec(id).layers[0]), id).toBe(4);
    }
    expect(layerResidualStreams(getPresetSpec("qwen3-8b").layers[0])).toBe(1);

    const hy4Flash = getPresetSpec("hy4-flash");
    const singleStreamClone = {
      ...hy4Flash,
      layers: hy4Flash.layers.map((l) => ({ ...l, ihcStreams: 1 })),
    };
    const pp2FourStream = evaluateDeployPlan({
      model: hy4Flash,
      cardId: "950pr-128g",
      weightPrecision: "bf16",
      tpSize: 8,
      ppSize: 2,
      enableEp: true,
      maxNumBatchedTokens: 4096,
      skipRecommendation: true,
    });
    const pp2SingleStream = evaluateDeployPlan({
      model: singleStreamClone,
      cardId: "950pr-128g",
      weightPrecision: "bf16",
      tpSize: 8,
      ppSize: 2,
      enableEp: true,
      maxNumBatchedTokens: 4096,
      skipRecommendation: true,
    });
    // Cross-node PP=2 (16 ranks > 8 cardsPerNode -> 25 GB/s RoCE):
    // 4 streams = 100,663,296 B (4.03 ms) vs 1 stream = 25,165,824 B (1.01 ms) -> +3.02 ms P2P delta
    const m4 = evaluateColocatedPhysics({
      plan: pp2FourStream,
      paramBreakdown: analyzeParams(hy4Flash),
      replicaCount: 1,
      concurrency: 1,
      inputLen: 4096,
      outputLen: 16,
      cardsPerNode: 8,
    });
    const m1 = evaluateColocatedPhysics({
      plan: pp2SingleStream,
      paramBreakdown: analyzeParams(hy4Flash),
      replicaCount: 1,
      concurrency: 1,
      inputLen: 4096,
      outputLen: 16,
      cardsPerNode: 8,
    });
    expect(m4.estimatedTtftMs - m1.estimatedTtftMs).toBeCloseTo(3.02, 1);
  });

  it("keeps EP intra-node under PP>1, enforces multi-chunk prefill HBM floor, sums uneven PP8 KV exactly, and avoids future-context TTFT leak", () => {
    // 1. Uneven PP8 (Qwen3-8B 36 layers -> [4,4,4,5,5,5,5,4]): full-stack KV read = 36 * 4096 * 4096 = 576 MiB (not 8 * 4 = 512 MiB)
    const pp8Plan = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      weightPrecision: "bf16",
      tpSize: 1,
      ppSize: 8,
      decodeContextLen: 4096,
      skipRecommendation: true,
    });
    expect(totalDecodeKvReadPerSeqAcrossPp(pp8Plan, 4096)).toBe(36 * 4096 * 4096);

    // 2. Multi-chunk prefill (4096 tokens over maxNumBatchedTokens=2048 -> 2 chunks) respects 2-chunk HBM weight floor
    const glmNoEp = evaluateDeployPlan({
      model: "glm-5.4",
      cardId: "950pr-128g",
      weightPrecision: "mxfp8",
      tpSize: 8,
      enableEp: false,
      maxNumBatchedTokens: 2048,
      enforceEager: true,
      skipRecommendation: true,
    });
    const chunked1 = evaluateColocatedPhysics({
      plan: glmNoEp,
      replicaCount: 1,
      concurrency: 1,
      inputLen: 2048,
      outputLen: 16,
      cardsPerNode: 8,
    });
    const chunked2 = evaluateColocatedPhysics({
      plan: glmNoEp,
      replicaCount: 1,
      concurrency: 1,
      inputLen: 4096,
      outputLen: 16,
      cardsPerNode: 8,
    });
    expect(chunked2.estimatedTtftMs).toBeGreaterThan(chunked1.estimatedTtftMs * 1.85);

    // 3. Quantized EP pair bytes align between latencyPhysics and FormulaRuler (Hy4-flash W8A8_DYNAMIC: 16 * (1536 + 4 + 3072) = 73,792 B)
    const pair = moeEpPairBytes(1536, "w8a8_dynamic");
    expect(16 * (pair.dispatchBytes + pair.combineBytes)).toBe(73_792);

    // 4. First-token replay on Mooncake V1 uses prompt context (inputLen=1024), not future generated output tokens
    const qwenPd = evaluateWorkbenchDeployment({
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
    }).pdPlan!;
    const shortOut = evaluateDisaggregatedPdPhysics({
      pdReport: qwenPd,
      concurrency: 1,
      inputLen: 1024,
      outputLen: 257,
      cardsPerNode: 8,
    });
    const longOut = evaluateDisaggregatedPdPhysics({
      pdReport: qwenPd,
      concurrency: 1,
      inputLen: 1024,
      outputLen: 16385,
      cardsPerNode: 8,
    });
    // Longer output reduces arrival rate (prefillRho), so TTFT must never increase when outputLen grows!
    expect(longOut.estimatedTtftMs).toBeLessThanOrEqual(shortOut.estimatedTtftMs);
    expect(longOut.estimatedTpotMs).toBeGreaterThan(shortOut.estimatedTpotMs);
  });

  it("GPT-6.3 Review #3, #4, #5: uses exact [DP,PP,PCP,TP] node locality for EP/PP, stays invariant to reference decodeBatchSize, and respects maxNumBatchedTokens < 256", () => {
    // #3: Qwen3-30B-A3B on 950PR (8 cards/node), TP4 PP2 DP2 EP: Stage-0 EP spans [0..3, 8..11] (cross-node RoCE) while PP 0->1 stays intra-node
    const moePpDp = evaluateDeployPlan({
      model: "qwen3-30b-a3b",
      cardId: "950pr-128g",
      tpSize: 4,
      ppSize: 2,
      dpSize: 2,
      enableEp: true,
      skipRecommendation: true,
    });
    const crossNodeEp = evaluateColocatedPhysics({
      plan: moePpDp,
      replicaCount: 1,
      concurrency: 16,
      inputLen: 2048,
      outputLen: 128,
      cardsPerNode: 8,
    });
    const singleBigNode = evaluateColocatedPhysics({
      plan: moePpDp,
      replicaCount: 1,
      concurrency: 16,
      inputLen: 2048,
      outputLen: 128,
      cardsPerNode: 16,
    });
    expect(crossNodeEp.estimatedTtftMs).toBeGreaterThan(singleBigNode.estimatedTtftMs + 50);

    // #4: Reference decodeBatchSize (1 vs 32) on evaluateDeployPlan must not change workload-sweep TPOT/throughput
    const refBatch1 = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "950pr-128g",
      tpSize: 1,
      weightPrecision: "bf16",
      enforceEager: true,
      maxNumSeqs: 256,
      decodeBatchSize: 1,
      skipRecommendation: true,
    });
    const refBatch32 = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "950pr-128g",
      tpSize: 1,
      weightPrecision: "bf16",
      enforceEager: true,
      maxNumSeqs: 256,
      decodeBatchSize: 32,
      skipRecommendation: true,
    });
    const m1 = evaluateColocatedPhysics({
      plan: refBatch1,
      replicaCount: 1,
      concurrency: 32,
      inputLen: 1024,
      outputLen: 256,
      cardsPerNode: 8,
    });
    const m32 = evaluateColocatedPhysics({
      plan: refBatch32,
      replicaCount: 1,
      concurrency: 32,
      inputLen: 1024,
      outputLen: 256,
      cardsPerNode: 8,
    });
    expect(m1.estimatedTpotMs).toBeCloseTo(m32.estimatedTpotMs, 6);
    expect(m1.estimatedThroughputTokPerSec).toBeCloseTo(m32.estimatedThroughputTokPerSec, 6);

    // #5: maxNumBatchedTokens=64 chunks a 2,048-token prompt into 32 passes (exceeding 32-pass MLP HBM read floor 217.43 ms)
    const smallBudget = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "950pr-128g",
      tpSize: 1,
      weightPrecision: "bf16",
      weightNzMode: 0,
      enforceEager: true,
      maxNumBatchedTokens: 64,
      maxNumSeqs: 32,
      skipRecommendation: true,
    });
    const smallBudgetRes = evaluateColocatedPhysics({
      plan: smallBudget,
      replicaCount: 1,
      concurrency: 1,
      inputLen: 2048,
      outputLen: 16,
      cardsPerNode: 8,
    });
    expect(smallBudgetRes.estimatedTtftMs).toBeGreaterThan(217.43);
  });
});
