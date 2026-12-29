import { describe, expect, it } from "vitest";
import deepseekV4FlashRaw from "./__fixtures__/deepseek-v4-flash.json";
import { kvBytesPerTokenLayer, linearStateBytesPerSeqLayer } from "./analyze";
import { catalog, getCatalogModel } from "./catalog";
import { ASCEND_CALC_CARDS, evaluateDeployPlan } from "./deployCalculator";
import { buildLayerExecution, kvDtypeBytes, stepIndexForOp, weightPrecisionBytes } from "./layerExecution";
import { parseHfConfig } from "./parseHfConfig";

describe("layerExecution — deployment-aware single-layer execution model", () => {
  it("builds valid execution plans and DAG edges across every distinct layer family in the catalog", () => {
    const seen = new Set<string>();
    for (const m of catalog) {
      for (const l of m.spec.layers) {
        const sig = `${l.attention.kind}:${l.attention.linearVariant ?? ""}:${l.attention.v4?.ratio ?? ""}:${l.attention.isKvSource ?? ""}:${l.mlp.kind}:${Boolean(l.hyperConnection)}:${Boolean(l.residualStreams)}:${Boolean(m.spec.engram?.layerIds.includes(l.index))}`;
        if (seen.has(sig)) continue;
        seen.add(sig);

        for (const phase of ["prefill", "decode"] as const) {
          const plan = buildLayerExecution(m.spec, l.index, {
            phase,
            prefillTokens: 512,
            decodeBatch: 8,
            contextLen: 4096,
            tp: 4,
            ep: l.mlp.kind === "moe" ? 8 : 1,
            weightBytes: 1,
            kvBytes: 2,
            sharded: true,
          });
          expect(plan.steps.length, `${m.id} L${l.index} ${phase}`).toBeGreaterThanOrEqual(
            plan.graph.ops.length,
          );
          expect(plan.visibleRankCount).toBeLessThanOrEqual(4);
          expect(plan.opToStepIndex).toHaveLength(plan.graph.ops.length);
          for (let i = 0; i < plan.graph.ops.length; i++) {
            const si = stepIndexForOp(plan, i);
            expect(plan.steps[si]?.opIndex).toBe(i);
            expect(plan.steps[si]?.isCommStep).toBe(false);
          }
          for (const step of plan.steps) {
            expect(step.ranks).toHaveLength(step.visibleRankCount);
            expect(step.visibleRankCount).toBeLessThanOrEqual(4);
            expect(Number.isFinite(step.flops)).toBe(true);
            expect(Number.isFinite(step.weightReadBytes)).toBe(true);
            expect(Number.isFinite(step.kvTrafficBytes)).toBe(true);
            expect(Number.isFinite(step.commBytes)).toBe(true);
            expect(step.relativeDurationWeight).toBeGreaterThanOrEqual(0.55);
            expect(step.relativeDurationWeight).toBeLessThanOrEqual(2.2);
            for (const up of step.upstreamStepIndices) {
              expect(plan.steps[up]?.downstreamStepIndices).toContain(step.stepIndex);
            }
          }
        }
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(12);
  });

  it("consumes real DeployPlanReport.roofline workload parameters accurately", () => {
    const qwen8b = getCatalogModel("qwen3-8b")!;
    const report = evaluateDeployPlan({
      model: qwen8b.spec,
      cardId: ASCEND_CALC_CARDS[0]!.id,
      tpSize: 4,
      dpSize: 1,
      ppSize: 1,
      enableEp: false,
      weightPrecision: "bf16",
      kvCacheDtype: "auto",
      maxModelLen: 8192,
      maxNumSeqs: 32,
      maxNumBatchedTokens: 1024,
      gpuMemoryUtilization: 0.9,
      blockSize: 128,
      enforceEager: false,
      decodeBatchSize: 12,
      decodeContextLen: 3072,
    });
    expect(report.roofline.prefillTokens).toBeGreaterThan(0);
    expect(report.roofline.decodeBatchSize).toBe(12);
    expect(report.roofline.decodeContextLen).toBe(3072);

    const exec = buildLayerExecution(qwen8b.spec, 0, {
      phase: "decode",
      prefillTokens: report.roofline.prefillTokens,
      decodeBatch: report.roofline.decodeBatchSize,
      contextLen: report.roofline.decodeContextLen,
      tp: report.inputSummary.tpSize,
      ep: report.inputSummary.enableEp ? (report.inputSummary.epWorldSize ?? 1) : 1,
      weightBytes: weightPrecisionBytes(report.inputSummary.weightPrecision),
      kvBytes: kvDtypeBytes(report.inputSummary.kvCacheDtype),
      sharded: report.inputSummary.tpSize > 1,
    });
    expect(exec.decodeBatch).toBe(12);
    expect(exec.contextLen).toBe(3072);
    expect(exec.effectiveTokens).toBe(12);
    expect(exec.tp).toBe(4);
  });

  it("conserves per-rank edge shapes across Dense FFN, MLA latents, and true DAG dependencies", () => {
    const qwen8b = getCatalogModel("qwen3-8b")!;
    const decode = buildLayerExecution(qwen8b.spec, 0, {
      phase: "decode",
      prefillTokens: 2048,
      decodeBatch: 1,
      contextLen: 4096,
      tp: 4,
      ep: 1,
      weightBytes: 2,
      kvBytes: 2,
      sharded: true,
    });

    // Dense FFN Gate/Up shards last axis I / TP (NOT T), conserving shape into SwiGLU -> Down -> AllReduce
    const up = decode.steps.find((s) => s.opId.endsWith(".mlp.up"))!;
    const act = decode.steps.find((s) => s.opId.endsWith(".mlp.act"))!;
    const down = decode.steps.find((s) => s.opId.endsWith(".mlp.down") && !s.isCommStep)!;
    const ffnAr = decode.steps[down.stepIndex + 1]!;
    const expectedLocalI = Math.ceil(
      (qwen8b.spec.layers[0]!.mlp.kind === "dense" ? qwen8b.spec.layers[0]!.mlp.intermediate : 0) / 4,
    );
    expect(up.localOutputShape).toBe(`[2 × 1 × ${expectedLocalI}]`);
    expect(act.localInputShape).toBe(up.localOutputShape);
    expect(act.localOutputShape).toBe(`[1 × ${expectedLocalI}]`);
    expect(down.localInputShape).toBe(act.localOutputShape);
    expect(down.outputRole).toBe("partial");
    expect(ffnAr.comm).toBe("allreduce");
    expect(ffnAr.inputRole).toBe("partial");
    expect(ffnAr.outputRole).toBe("output");
    expect(ffnAr.localInputShape).toBe(down.localOutputShape);
    expect(ffnAr.localOutputShape).toBe(`[1 × ${qwen8b.spec.hidden}]`);

    // True DAG edges: Query and Key·Value both read from input_layernorm (NEVER Query -> Key·Value)
    const ln1 = decode.steps.find((s) => s.opId.endsWith(".input_layernorm"))!;
    const qStep = decode.steps.find((s) => s.opId.endsWith(".self_attn.q"))!;
    const kvStep = decode.steps.find((s) => s.opId.endsWith(".self_attn.kv"))!;
    expect(qStep.upstreamStepIndices).toEqual([ln1.stepIndex]);
    expect(kvStep.upstreamStepIndices).toEqual([ln1.stepIndex]);
    expect(qStep.downstreamStepIndices).not.toContain(kvStep.stepIndex);

    // MLA (DeepSeek-V3): q_a_proj / kv_a_proj stay replicated so downstream q_b_proj reads exact qLoraRank
    const mlaModel = catalog.find((m) =>
      m.spec.layers.some((l) => l.attention.kind === "mla" && Boolean(l.attention.qLoraRank)),
    )!;
    const mlaLayer = mlaModel.spec.layers.find(
      (l) => l.attention.kind === "mla" && Boolean(l.attention.qLoraRank),
    )!;
    const mlaPlan = buildLayerExecution(mlaModel.spec, mlaLayer.index, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 4,
      contextLen: 4096,
      tp: 4,
      ep: 1,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    const qa = mlaPlan.steps.find((s) => s.opId.endsWith(".self_attn.q_a"))!;
    const qb = mlaPlan.steps.find((s) => s.opId.endsWith(".self_attn.q"))!;
    const kva = mlaPlan.steps.find((s) => s.opId.endsWith(".self_attn.kv"))!;
    expect(qa.shardingAxis).toBe("replicated");
    expect(qa.localOutputShape).toBe(`[4 × ${mlaLayer.attention.qLoraRank}]`);
    expect(qb.localInputShape).toBe(qa.localOutputShape);
    expect(kva.shardingAxis).toBe("replicated");
  });

  it("enforces GQA TP > numKvHeads replication lower bound and passes tp to linearStateBytesPerSeqLayer", () => {
    const qwen8b = getCatalogModel("qwen3-8b")!;
    const kvHeads = qwen8b.spec.layers[0]!.attention.numKvHeads;
    const planAtKvHeads = buildLayerExecution(qwen8b.spec, 0, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 1,
      contextLen: 2048,
      tp: kvHeads,
      ep: 1,
      weightBytes: 2,
      kvBytes: 2,
      sharded: true,
    });
    const planOverKvHeads = buildLayerExecution(qwen8b.spec, 0, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 1,
      contextLen: 2048,
      tp: kvHeads * 2,
      ep: 1,
      weightBytes: 2,
      kvBytes: 2,
      sharded: true,
    });
    const kvAt = planAtKvHeads.steps.find((s) => s.opId.endsWith(".self_attn.kv"))!;
    const kvOver = planOverKvHeads.steps.find((s) => s.opId.endsWith(".self_attn.kv"))!;
    expect(kvOver.weightReadBytes).toBe(kvAt.weightReadBytes);
    expect(kvOver.flops).toBe(kvAt.flops);
    expect(kvOver.localOutputShape).toBe(kvAt.localOutputShape);
    expect(planOverKvHeads.kvBeforeBytesPerRank).toBe(planAtKvHeads.kvBeforeBytesPerRank);

    // GDN linear state uses linearStateBytesPerSeqLayer(a, tp)
    const qwen397 = getCatalogModel("qwen3.5-397b-a17b")!;
    const gdnPlan = buildLayerExecution(qwen397.spec, 0, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 4,
      contextLen: 4096,
      tp: 4,
      ep: 4,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    const expectedLinear = linearStateBytesPerSeqLayer(qwen397.spec.layers[0]!.attention, 4).totalBytes * 4;
    expect(gdnPlan.kvMode).toBe("linear_state");
    expect(gdnPlan.kvAfterBytesPerRank).toBe(expectedLinear);
    expect(gdnPlan.kvBeforeBytesPerRank).toBe(expectedLinear);
  });

  it("avoids double-dividing V4/V4.1 compressed KV and accounts for SWA & shared-KV attention traffic", () => {
    const v4Spec = parseHfConfig(deepseekV4FlashRaw);
    const hcaLayer = v4Spec.layers.find((l) => l.attention.v4?.ratio === 128)!;

    // V4 128:1 compressed layer MUST NOT divide by 128 twice
    const hcaPlan = buildLayerExecution(v4Spec, hcaLayer.index, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 1,
      contextLen: 4096,
      tp: 4,
      ep: 4,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    const expectedPerTok = kvBytesPerTokenLayer(hcaLayer.attention, 2);
    const hcaWin = hcaLayer.attention.slidingWindow ?? 0;
    const expectedWinBytes = Math.min(4096, hcaWin) * hcaLayer.attention.headDim * 2;
    expect(hcaPlan.kvBeforeBytesPerRank).toBe(Math.round(4096 * expectedPerTok + expectedWinBytes));
    expect(hcaPlan.kvBeforeBytesPerRank).toBeGreaterThan(4096);

    // Pure SWA layer (V4 L0 or V4.1 pure SWA): non-zero resident sliding window and non-zero attention traffic
    const swaModel = catalog.find((m) =>
      m.spec.layers.some(
        (l) =>
          l.attention.v4?.ratio === 0 ||
          (l.attention.isKvSource === false && l.attention.kvSourceLayer === undefined),
      ),
    )!;
    const swaLayer = swaModel.spec.layers.find(
      (l) =>
        l.attention.v4?.ratio === 0 ||
        (l.attention.isKvSource === false && l.attention.kvSourceLayer === undefined),
    )!;
    const swaPlan = buildLayerExecution(swaModel.spec, swaLayer.index, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 1,
      contextLen: 4096,
      tp: 4,
      ep: 4,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    expect(swaPlan.kvMode).toBe("sliding_window");
    expect(swaPlan.kvBeforeBytesPerRank).toBeGreaterThan(0);
    expect(swaPlan.kvAfterBytesPerRank).toBe(swaPlan.kvBeforeBytesPerRank);
    const swaAttn = swaPlan.steps.find((s) => s.kind === "attention")!;
    expect(swaAttn.kvTrafficBytes).toBeGreaterThan(0);

    // V4 hash router copy & zero score FLOPs
    const hashLayer = v4Spec.layers.find((l) => Boolean(l.attention.v4?.hashVocab) && l.mlp.kind === "moe");
    if (hashLayer) {
      const hashPlan = buildLayerExecution(v4Spec, hashLayer.index, {
        phase: "decode",
        prefillTokens: 512,
        decodeBatch: 4,
        contextLen: 4096,
        tp: 4,
        ep: 4,
        weightBytes: 1,
        kvBytes: 2,
        sharded: true,
      });
      const router = hashPlan.steps.find((s) => s.kind === "router")!;
      expect(router.flops).toBe(0);
      expect(router.summary).toContain("N-gram 哈希");
    }

    // V4.1 shared KV consumer layer: non-zero local sliding window + non-zero attention read traffic
    const v41Model = catalog.find((m) =>
      m.spec.layers.some((l) => l.attention.isKvSource === false && l.attention.kvSourceLayer !== undefined),
    )!;
    const sharedIdx = v41Model.spec.layers.find(
      (l) => l.attention.isKvSource === false && l.attention.kvSourceLayer !== undefined,
    )!.index;
    const sharedPlan = buildLayerExecution(v41Model.spec, sharedIdx, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 4,
      contextLen: 4096,
      tp: 4,
      ep: 4,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    expect(sharedPlan.kvMode).toBe("shared_kv");
    expect(sharedPlan.kvAfterBytesPerRank).toBeGreaterThan(0);
    const sharedAttn = sharedPlan.steps.find((s) => s.kind === "attention")!;
    expect(sharedAttn.kvTrafficBytes).toBeGreaterThan(0);
  });

  it("separates TP and EP lane domains, keeps rank >= 4 visible, orders routed_down before Dispatch, and handles zero-hit ranks", () => {
    const qwenMoe = getCatalogModel("qwen3-30b-a3b")!;
    const plan = buildLayerExecution(qwenMoe.spec, 0, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 8,
      contextLen: 4096,
      tp: 2,
      ep: 8,
      weightBytes: 1,
      kvBytes: 2,
      rank: 6,
      sharded: true,
    });

    const attnAr = plan.steps.find((s) => s.comm === "allreduce")!;
    expect(attnAr.parallelDomain).toBe("tp");
    expect(attnAr.ranks).toHaveLength(2);
    expect(attnAr.foldedRankCount).toBe(0);

    const dispatch = plan.steps.find((s) => s.comm === "alltoall_dispatch")!;
    const expert = plan.steps.find((s) => s.kind === "expert")!;
    expect(dispatch.parallelDomain).toBe("ep");
    expect(expert.parallelDomain).toBe("ep");
    expect(expert.ranks).toHaveLength(4);
    expect(expert.foldedRankCount).toBe(4);
    expect(expert.ranks.some((r) => r.rankIndex === 6)).toBe(true);

    // Zero-hit rank at high EP (EP=32 > topK=8): guaranteed to have ranks with 0 local hits reading 0 expert weights
    let foundZeroHit = false;
    for (let r = 0; r < 32; r++) {
      const p = buildLayerExecution(qwenMoe.spec, 0, {
        phase: "decode",
        prefillTokens: 512,
        decodeBatch: 1,
        contextLen: 4096,
        tp: 1,
        ep: 32,
        weightBytes: 1,
        kvBytes: 2,
        rank: r,
        sharded: true,
      });
      const ex = p.steps.find((s) => s.kind === "expert")!;
      if (ex.moe && ex.moe.localHits.length === 0) {
        foundZeroHit = true;
        expect(ex.weightReadBytes).toBe(0);
        expect(ex.flops).toBe(0);
        break;
      }
    }
    expect(foundZeroHit).toBe(true);

    // Model with routedHidden (e.g. Kimi-K3 / K3.1-Pro): mlp.routed_down runs BEFORE AllToAll Dispatch
    const routedModel = catalog.find((m) =>
      m.spec.layers.some((l) => l.mlp.kind === "moe" && Boolean(l.mlp.routedHidden)),
    );
    if (routedModel) {
      const rl = routedModel.spec.layers.find((l) => l.mlp.kind === "moe" && Boolean(l.mlp.routedHidden))!;
      const rp = buildLayerExecution(routedModel.spec, rl.index, {
        phase: "decode",
        prefillTokens: 512,
        decodeBatch: 4,
        contextLen: 4096,
        tp: 2,
        ep: 8,
        weightBytes: 1,
        kvBytes: 2,
        sharded: true,
      });
      const downIdx = rp.steps.findIndex((s) => s.opId.endsWith(".mlp.routed_down"));
      const dispIdx = rp.steps.findIndex((s) => s.comm === "alltoall_dispatch");
      const expIdx = rp.steps.findIndex((s) => s.kind === "expert");
      expect(downIdx).toBeGreaterThanOrEqual(0);
      expect(dispIdx).toBeGreaterThan(downIdx);
      expect(expIdx).toBeGreaterThan(dispIdx);
      expect(rp.steps[dispIdx]!.localInputShape).toBe(rp.steps[downIdx]!.localOutputShape);
    }
  });

  it("keeps Prefill causal FLOPs & sparse indexer invariant to decodeBatch, skips reused index score FLOPs, and separates Engram h2d_gather", () => {
    const qwen8b = getCatalogModel("qwen3-8b")!;
    const prefillSmall = buildLayerExecution(qwen8b.spec, 0, {
      phase: "prefill",
      prefillTokens: 4,
      decodeBatch: 1,
      contextLen: 4096,
      tp: 4,
      ep: 1,
      weightBytes: 2,
      kvBytes: 2,
      sharded: true,
    });
    // Tiny Prefill T=4 is memory-bound; summary must agree with bottleneck badge
    const upSmall = prefillSmall.steps.find((s) => s.opId.endsWith(".mlp.up"))!;
    expect(upSmall.bottleneck).toBe("memory");
    expect(upSmall.summary).toContain("HBM 访存带宽");

    // Causal Prefill attention FLOPs uses T*(T+1)/2
    const attnSmall = prefillSmall.steps.find((s) => s.kind === "attention")!;
    const a0 = qwen8b.spec.layers[0]!.attention;
    const expectedCausalFlops = 2 * ((4 * 5) / 2) * (a0.numHeads / 4) * (a0.headDim * 2);
    expect(attnSmall.flops).toBe(expectedCausalFlops);

    // Prefill sparse indexer is completely invariant to decodeBatch
    const dsaModel = catalog.find((m) =>
      m.spec.layers.some(
        (l) => l.attention.kind === "dsa" && l.attention.reusedIndexFrom === undefined && !l.attention.v4,
      ),
    );
    if (dsaModel) {
      const idxLayer = dsaModel.spec.layers.find(
        (l) => l.attention.kind === "dsa" && l.attention.reusedIndexFrom === undefined && !l.attention.v4,
      )!;
      const p1 = buildLayerExecution(dsaModel.spec, idxLayer.index, {
        phase: "prefill",
        prefillTokens: 512,
        decodeBatch: 1,
        contextLen: 4096,
        tp: 4,
        ep: 4,
        weightBytes: 1,
        kvBytes: 2,
        sharded: true,
      });
      const p64 = buildLayerExecution(dsaModel.spec, idxLayer.index, {
        phase: "prefill",
        prefillTokens: 512,
        decodeBatch: 64,
        contextLen: 4096,
        tp: 4,
        ep: 4,
        weightBytes: 1,
        kvBytes: 2,
        sharded: true,
      });
      const i1 = p1.steps.find((s) => s.kind === "index");
      const i64 = p64.steps.find((s) => s.kind === "index");
      if (i1 && i64) {
        expect(i1.kvTrafficBytes).toBe(i64.kvTrafficBytes);
        expect(i1.flops).toBe(i64.flops);
      }
    }

    // Reused index layer has 0 score FLOPs
    const reuseModel = catalog.find((m) =>
      m.spec.layers.some(
        (l) =>
          l.attention.reusedIndexFrom !== undefined ||
          (l.attention.v41?.indexLayer !== undefined && l.attention.v41.indexLayer !== l.index),
      ),
    );
    if (reuseModel) {
      const reuseLayer = reuseModel.spec.layers.find(
        (l) =>
          l.attention.reusedIndexFrom !== undefined ||
          (l.attention.v41?.indexLayer !== undefined && l.attention.v41.indexLayer !== l.index),
      )!;
      const rp = buildLayerExecution(reuseModel.spec, reuseLayer.index, {
        phase: "decode",
        prefillTokens: 512,
        decodeBatch: 8,
        contextLen: 4096,
        tp: 4,
        ep: 4,
        weightBytes: 1,
        kvBytes: 2,
        sharded: true,
      });
      const idxStep = rp.steps.find((s) => s.kind === "index");
      if (idxStep) {
        expect(idxStep.flops).toBe(0);
        expect(idxStep.unit).toBe("mte");
      }
    }

    // Engram host-offload uses h2d_gather and never double-counts into kvTrafficBytes
    const engramModel = catalog.find((m) => m.spec.engram?.enabled && m.spec.engram.cpuOffload !== false);
    if (engramModel) {
      const el = engramModel.spec.engram!.layerIds[0]!;
      const ep = buildLayerExecution(engramModel.spec, el, {
        phase: "decode",
        prefillTokens: 512,
        decodeBatch: 4,
        contextLen: 4096,
        tp: 1,
        ep: 1,
        weightBytes: 1,
        kvBytes: 2,
        sharded: false,
      });
      const engramStep = ep.steps.find((s) => s.kvAction === "engram_lookup")!;
      expect(engramStep.comm).toBe("h2d_gather");
      expect(engramStep.commBytes).toBeGreaterThan(0);
      expect(engramStep.kvTrafficBytes).toBe(0);
    }
  });

  it("handles PP>1 EP coordinates, per-lane expert weights, shared-expert TP/DP, flattened non-EP MoE, QSA/MSA caps, and DCP", () => {
    expect(weightPrecisionBytes("bf16 (原生 FP8 静默反量化)")).toBe(2);
    expect(weightPrecisionBytes("mxfp8")).toBeCloseTo(33 / 32, 6);

    const dsV3 = getCatalogModel("deepseek-v3.2")!;
    const moeIdx = dsV3.spec.layers.find((l) => l.mlp.kind === "moe")!.index;

    // 1. PP=2, TP=8, DP=2, EP=16: global rank 9 is (dp=0, pp=1, tp=1) -> epRank MUST be 1 (NOT 9)
    const ppEpPlan = buildLayerExecution(dsV3.spec, moeIdx, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 4,
      contextLen: 4096,
      tp: 8,
      pp: 2,
      dp: 2,
      ep: 16,
      rank: 9,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    const expertEp = ppEpPlan.steps.find((s) => s.kind === "expert")!;
    expect(expertEp.activeGroupRank).toBe(1);
    for (const lane of expertEp.ranks) {
      expect(lane.weightReadBytes).toBeDefined();
    }

    // 2. Shared expert: sharded 1/TP + AllReduce by default, replicated ONLY when enableSharedExpertDp=true
    const sharedStepDefault = ppEpPlan.steps.find((s) => s.opId.endsWith(".mlp.shared"))!;
    expect(sharedStepDefault.shardingAxis).toBe("row_tp");
    expect(ppEpPlan.steps.some((s) => s.id.endsWith(".comm.shared_allreduce"))).toBe(true);

    const sharedDpPlan = buildLayerExecution(dsV3.spec, moeIdx, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 4,
      contextLen: 4096,
      tp: 8,
      ep: 16,
      enableSharedExpertDp: true,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    const sharedStepDp = sharedDpPlan.steps.find((s) => s.opId.endsWith(".mlp.shared"))!;
    expect(sharedStepDp.shardingAxis).toBe("replicated");
    expect(sharedDpPlan.steps.some((s) => s.id.endsWith(".comm.shared_allreduce"))).toBe(false);

    // 3. Flattened non-EP MoE (TP=2, DP=4, EP=1 -> expertTpDiv=8 + comm.moe_allreduce across 8 ranks)
    const flatNoEp = buildLayerExecution(dsV3.spec, moeIdx, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 4,
      contextLen: 4096,
      tp: 2,
      dp: 4,
      ep: 1,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    const flatExpert = flatNoEp.steps.find((s) => s.kind === "expert")!;
    const flatMoeAr = flatNoEp.steps.find((s) => s.id.endsWith(".comm.moe_allreduce"))!;
    expect(flatExpert.groupTotalRanks).toBe(8);
    expect(flatMoeAr.groupTotalRanks).toBe(8);

    // 4. QSA replicated single-head index K is NOT shrunk by KV-head TP, and sparse budget caps attention read
    const qsaModel = getCatalogModel("qwen3.8-flash-next");
    if (qsaModel) {
      const qsaLayer = qsaModel.spec.layers.find((l) => Boolean(l.attention.qsa))!;
      const qsaPlan = buildLayerExecution(qsaModel.spec, qsaLayer.index, {
        phase: "decode",
        prefillTokens: 512,
        decodeBatch: 1,
        contextLen: 32768,
        tp: qsaLayer.attention.numKvHeads * 2,
        ep: 1,
        weightBytes: 1,
        kvBytes: 2,
        sharded: true,
      });
      const mainSingleHead = 2 * qsaLayer.attention.headDim * 2;
      const idxSingleHead = (qsaLayer.attention.qsa!.dim * 2) / qsaLayer.attention.qsa!.ratio;
      expect(qsaPlan.kvBeforeBytesPerRank).toBe(Math.round(32768 * (mainSingleHead + idxSingleHead)));
      const qsaAttn = qsaPlan.steps.find((s) => s.kind === "attention")!;
      expect(qsaAttn.kvTrafficBytes).toBeLessThan(qsaPlan.kvAfterBytesPerRank);
    }

    // 5. DCP>1 shards main MLA latent while keeping replicated DSA index (pure MLA halves; V3.2 DCP8 = 1152/8 + 256 = 400 B/tok)
    const pureMla = getCatalogModel("deepseek-v3-mla")!;
    const pureMlaIdx = pureMla.spec.layers.find((l) => l.mlp.kind === "moe")!.index;
    const pureDcp1 = buildLayerExecution(pureMla.spec, pureMlaIdx, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 4,
      contextLen: 4096,
      tp: 8,
      dcp: 1,
      ep: 8,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    const pureDcp2 = buildLayerExecution(pureMla.spec, pureMlaIdx, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 4,
      contextLen: 4096,
      tp: 8,
      dcp: 2,
      ep: 8,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    expect(pureDcp2.kvBeforeBytesPerRank).toBe(Math.round(pureDcp1.kvBeforeBytesPerRank / 2));

    const dcp1 = buildLayerExecution(dsV3.spec, moeIdx, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 1,
      contextLen: 4096,
      tp: 8,
      dcp: 1,
      ep: 8,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    const dcp2 = buildLayerExecution(dsV3.spec, moeIdx, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 1,
      contextLen: 4096,
      tp: 8,
      dcp: 2,
      ep: 8,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    const dcp8 = buildLayerExecution(dsV3.spec, moeIdx, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 1,
      contextLen: 4096,
      tp: 8,
      dcp: 8,
      ep: 8,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    expect(dcp1.kvBeforeBytesPerRank).toBe(4096 * (1152 + 256));
    expect(dcp2.kvBeforeBytesPerRank).toBe(4096 * (1152 / 2 + 256));
    expect(dcp8.kvBeforeBytesPerRank).toBe(4096 * 400);
  });

  it("P2-05 & P2-06: preserves V4.1 L20 128-SWA & local-only DSpark L40-42, GLM-5.4 DCP8 index replication, Kimi 2B index / main-only attention read, and Qwen4 QSA /4 index FLOPs", () => {
    // P2-05: DeepSeek-V4.1-Flash uncompressed source L20 (kvCompressRatio=1) keeps 128-SWA; DSpark L40-42 stay local-window-only
    for (const v41Id of [
      "deepseek-v4-1-flash",
      "deepseek-v4-1-flash-1017",
      "deepseek-v4-1-flash-1214",
    ] as const) {
      const v41 = getCatalogModel(v41Id)!;
      const l20 = buildLayerExecution(v41.spec, 20, {
        phase: "decode",
        prefillTokens: 512,
        decodeBatch: 1,
        contextLen: 4095,
        tp: 4,
        ep: 4,
        weightBytes: 1,
        kvBytes: 2,
        sharded: true,
      });
      expect(l20.kvMode).toBe("compressed_kv");
      // 4096 * (1024 + 130) + 128 * 1024 = 4,726,784 + 131,072 = 4,857,856 B (not 4,726,784)
      expect(l20.kvAfterBytesPerRank).toBe(4_857_856);
      expect(l20.steps.find((s) => s.kind === "attention")!.kvTrafficBytes).toBe(512 * 1024 + 128 * 1024);

      // 2:1 compressed CED source L2 & consumer L3 select Top-512 compressed slots (512 * 1024 + 128 * 1024 = 655,360 B) & 2:1 INT8 index scan (2048 * 130 = 266,240 B)
      const l2 = buildLayerExecution(v41.spec, 2, {
        phase: "decode",
        prefillTokens: 512,
        decodeBatch: 1,
        contextLen: 4095,
        tp: 4,
        ep: 4,
        weightBytes: 1,
        kvBytes: 2,
        sharded: true,
      });
      const l2Idx = l2.steps.find((s) => s.kind === "index")!;
      expect(l2Idx.kvTrafficBytes).toBe(2048 * 130);
      expect(l2Idx.flops).toBe(2 * 2048 * 32 * 128);
      expect(l2.steps.find((s) => s.kind === "attention")!.kvTrafficBytes).toBe(655_360);
      const l3 = buildLayerExecution(v41.spec, 3, {
        phase: "decode",
        prefillTokens: 512,
        decodeBatch: 1,
        contextLen: 4095,
        tp: 4,
        ep: 4,
        weightBytes: 1,
        kvBytes: 2,
        sharded: true,
      });
      expect(l3.steps.find((s) => s.kind === "attention")!.kvTrafficBytes).toBe(655_360);

      for (const draftIdx of [40, 41, 42]) {
        const draftPlan = buildLayerExecution(v41.spec, draftIdx, {
          phase: "decode",
          prefillTokens: 512,
          decodeBatch: 1,
          contextLen: 4095,
          tp: 4,
          ep: 4,
          weightBytes: 1,
          kvBytes: 2,
          sharded: true,
        });
        expect(draftPlan.kvMode).toBe("sliding_window");
        expect(draftPlan.kvBeforeBytesPerRank).toBe(131_072);
        expect(draftPlan.kvAfterBytesPerRank).toBe(131_072);
        const draftIdxStep = draftPlan.steps.find((s) => s.kind === "index");
        if (draftIdxStep) {
          expect(draftIdxStep.kvTrafficBytes).toBe(0);
          expect(draftIdxStep.flops).toBe(0);
        }
        const draftAttn = draftPlan.steps.find((s) => s.kind === "attention")!;
        expect(draftAttn.kvTrafficBytes).toBe(131_072);
      }
    }

    // P2-06(a): GLM-5.4 DCP=8 shards main 1152B latent to 144B and keeps replicated 256B index on index-owning L0 (400 B/tok)
    const glm54 = getCatalogModel("glm-5.4")!;
    const glm54L0Dcp8 = buildLayerExecution(glm54.spec, 0, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 1,
      contextLen: 1000,
      tp: 8,
      dcp: 8,
      ep: 8,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    const glm54L3Dcp8 = buildLayerExecution(glm54.spec, 3, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 1,
      contextLen: 1000,
      tp: 8,
      dcp: 8,
      ep: 8,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    expect(glm54L0Dcp8.kvBeforeBytesPerRank).toBe(1000 * 400);
    expect(glm54L3Dcp8.kvBeforeBytesPerRank).toBe(1000 * 144);

    // P2-06(b): Kimi-K3.1-Pro L3 defaults indexerKvElemBytes to 2B (2.00 MiB @ 8192 hist) and main attention reads 1,152 B/tok (not 1,408 B)
    const kimi = getCatalogModel("kimi-k3.1-pro")!;
    const kimiL3At8k = buildLayerExecution(kimi.spec, 3, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 1,
      contextLen: 8191,
      tp: 8,
      ep: 8,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    const kimiIdxStep = kimiL3At8k.steps.find((s) => s.kind === "index")!;
    const kimiAttnStep = kimiL3At8k.steps.find((s) => s.kind === "attention")!;
    expect(kimiIdxStep.kvTrafficBytes).toBe(2 * 1024 * 1024); // 2.00 MiB (8192 * 256 B)
    expect(kimiAttnStep.kvTrafficBytes).toBe(2048 * 1152); // sparseTopK=2048 * 1,152 B main latent only

    const kimiL3SingleTok = buildLayerExecution(kimi.spec, 3, {
      phase: "prefill",
      prefillTokens: 1,
      decodeBatch: 1,
      contextLen: 4096,
      tp: 8,
      ep: 8,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    expect(kimiL3SingleTok.steps.find((s) => s.kind === "attention")!.kvTrafficBytes).toBe(1152);
    const kimiInt8IdxSpec = {
      ...kimi.spec,
      layers: kimi.spec.layers.map((l) =>
        l.index === 3 ? { ...l, attention: { ...l.attention, indexerKvDtype: "int8" } } : l,
      ),
    };
    const kimiInt8L3 = buildLayerExecution(kimiInt8IdxSpec, 3, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 1,
      contextLen: 8191,
      tp: 8,
      ep: 8,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    expect(kimiInt8L3.steps.find((s) => s.kind === "index")!.kvTrafficBytes).toBe(8192 * 130);

    // P2-06(c): Qwen4-35B-A3B L3 QSA 4:1 pooled index FLOPs divide by qsa.ratio (1,048,576 at 4096 hist, not 4,194,304)
    const qwen4 = getCatalogModel("qwen4-35b-a3b")!;
    const qwen4L3 = buildLayerExecution(qwen4.spec, 3, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 1,
      contextLen: 4095,
      tp: 4,
      ep: 4,
      weightBytes: 2,
      kvBytes: 2,
      sharded: true,
    });
    const qwen4Idx = qwen4L3.steps.find((s) => s.kind === "index")!;
    expect(qwen4Idx.flops).toBe(1_048_576);
  });

  it("C1.1: scales DSA KPool=4 (GLM-5.3-Flash) index scoring FLOPs by complete pools without double-dividing KV traffic", () => {
    const glm = getCatalogModel("glm-5-3-flash")!;
    const idxLayer = glm.spec.layers.find((l) => (l.attention.indexKpool ?? 1) > 1)!;
    const a = idxLayer.attention;
    const kpool = a.indexKpool!;
    expect(kpool).toBe(4);
    const idxHeads = a.indexNumHeads!;
    const idxDim = a.indexHeadDim!;

    // Decode: contextLen=4096 -> histLen=4097 -> 1024 complete pools + 1 tail token
    const decodePlan = buildLayerExecution(glm.spec, idxLayer.index, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 16,
      contextLen: 4096,
      tp: 4,
      ep: 4,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    const decodeIdx = decodePlan.steps.find((s) => s.kind === "index")!;
    expect(decodeIdx.flops).toBe(2 * (16 * Math.floor(4097 / 4)) * idxHeads * idxDim);
    expect(decodeIdx.kvTrafficBytes).toBe(
      Math.round(4097 * ((idxDim * (a.indexerKvElemBytes ?? 1)) / 4) * 16),
    );
    expect(decodeIdx.kvSummary).toContain("1,024");
    expect(decodeIdx.kvSummary).toContain("余 1 尾词直选");
    expect(decodeIdx.kvSummary).toContain("512 池");
    expect(decodeIdx.localOutputShape).toContain("512");

    // Prefill: T=9 -> floor(t/4) for t=1..9 is 0+0+0+1+1+1+1+2+2 = 8 pairs
    const prefillPlan = buildLayerExecution(glm.spec, idxLayer.index, {
      phase: "prefill",
      prefillTokens: 9,
      decodeBatch: 1,
      contextLen: 4096,
      tp: 4,
      ep: 4,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    const prefillIdx = prefillPlan.steps.find((s) => s.kind === "index")!;
    expect(prefillIdx.flops).toBe(2 * 8 * idxHeads * idxDim);

    // #30 P2-1: Attention step preserves pooled + tail tokens (512*4 + 1 = 2049 at contextLen=4096)
    const decodeAttn = decodePlan.steps.find((s) => s.kind === "attention")!;
    expect(decodeAttn.kvSummary).toContain("2,049");
    const prefillSparsePlan = buildLayerExecution(glm.spec, idxLayer.index, {
      phase: "prefill",
      prefillTokens: 2050,
      decodeBatch: 1,
      contextLen: 4096,
      tp: 4,
      ep: 4,
      weightBytes: 1,
      kvBytes: 2,
      sharded: true,
    });
    const prefillAttn = prefillSparsePlan.steps.find((s) => s.kind === "attention")!;
    // t=1..2048 full triangle (2048*2049/2) + t=2049 selects 2049 + t=2050 selects 2050
    const expectedPrefillPairs = (2048 * 2049) / 2 + 2049 + 2050;
    const mlaDh = (a.qkNopeHeadDim ?? 128) + (a.qkRopeHeadDim ?? 64);
    const mlaDv = a.vHeadDim ?? 128;
    expect(prefillAttn.flops).toBe(2 * expectedPrefillPairs * (a.numHeads / 4) * (mlaDh + mlaDv));
    expect(prefillAttn.kvSummary).toContain("2050");
  });
});
