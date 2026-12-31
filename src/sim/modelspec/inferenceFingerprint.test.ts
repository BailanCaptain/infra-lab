import { describe, expect, it } from "vitest";
import { GLM52_MODEL_SPEC } from "../pareto/a3/glm52ChallengePreset";
import { catalog, getCatalogModel } from "./catalog";
import { evaluateDeployPlanFast } from "./deployCalculator";
import { resolveCatalogLayerSpec } from "./draftWeights";
import { executedLayerSequence } from "./executionSchedule";
import { buildLayerGraph } from "./graph";
import {
  classifyAttentionRecipe,
  deriveCacheFingerprint,
  deriveInferenceFingerprint,
  deriveParallelBreakpoints,
  expectedExpertCoverage,
} from "./inferenceFingerprint";
import type { ModelSpec } from "./types";

const spec = (id: string) => getCatalogModel(id)!.spec;
const mib = 2 ** 20;
const ced = ["CED", 40, 748494684784, 16792502384, 2885, 99778560, 383385600, 14225362530] as const;

// Recipe, physical layers, configured parameters (tables included), active,
// slope, 32K, 128K and extra draft parameters. A3, auto, one logical copy.
const snapshots = [
  ["qwen3-0.6b", "GQA", 28, 596049920, 596049920, 114688, 3758096384, null, 0],
  ["qwen3-8b", "GQA", 36, 8190735360, 8190735360, 147456, 4831838208, null, 0],
  ["qwen3-vl-8b-instruct", "GQA", 36, 8190735360, 8190735360, 147456, 4831838208, 19327352832, 0],
  ["qwen3-32b", "GQA", 64, 32762123264, 32762123264, 262144, 8589934592, null, 0],
  ["qwen3-30b-a3b", "GQA", 48, 30532122624, 3353032704, 98304, 3221225472, null, 0],
  ["minimax-m3.1-flash", "GQA + MSA", 60, 426186370176, 25974271104, 138240, 4529848320, 18119393280, 0],
  [
    "qwen3.5-397b-a17b",
    "GDN + GQA",
    60,
    396346350336,
    17349040896,
    30720,
    1198694400,
    4218593280,
    6595568128,
  ],
  ["qwen4-35b-a3b", "GDN + QSA", 40, 55518065792, 3831985280, 21120, 756607936, 2832788416, 858624768],
  ["deepseek-v3-mla", "MLA", 61, 671026419200, 37552297472, 70272, 2302672896, 9210691584, 11610068224],
  ["deepseek-v3.2", "DSA", 61, 671877944064, 38403822336, 85888, 2814377984, 11257511936, 11624027648],
  ["glm-5-3-flash", "KDA + DSA", 45, 313326811966, 17376721726, 11968, 539787264, 1716289536, 7432592416],
  ["kimi-k3.1-pro", "KDA + DSA", 93, 2779663002208, 105542543968, 33792, 1556668416, 4878557184, 0],
  ["glm-5.4", "DSA + IndexCache", 78, 743377032194, 41250542594, 95232, 3120562176, 12482248704, 9952920576],
  ["hy4", "DSA + IndexCache", 78, 769907408797, 49057546141, 95232, 3120562176, 12482248704, 3291466561],
  ["hy4-flash", "SWA + 全局 DSA", 42, 218938402893, 11641856589, 14592, 495845376, 1930297344, 845686433],
  ["deepseek-v4-1-flash", ...ced],
  ["deepseek-v4-1-flash-1017", ...ced],
  ["deepseek-v4-1-flash-1214", ...ced],
] as const;

describe("inference fingerprint", () => {
  it.each(snapshots)(
    "reconciles %s with every physical and draft operator",
    (id, recipe, n, total, active, slope, bytes32k, bytes128k, draft) => {
      const m = getCatalogModel(id)!;
      const f = deriveInferenceFingerprint(m.spec);
      expect(f.recipe).toBe(recipe);
      expect(f.layers.physicalLayers).toBe(n);
      expect(f.layers.denseLayers + f.layers.moeLayers).toBe(n);
      expect(f.cache).toMatchObject({ slope, bytes32k, bytes128k });
      expect(f.weights).toMatchObject({ total, active, backbone: m.backbone, tables: m.tables });
      expect(f.weights.hostBytes).toBe(m.tables * 2);
      expect(f.weights.activeVisits).toBe(id === "glm-5.4" ? 55493840642 : active);
      expect(f.draft?.parameters ?? 0).toBe(draft);
      let draftSum = 0;
      for (let i = 0; i < n + (f.draft?.layers ?? 0); i++) {
        const graph = buildLayerGraph(m.spec, i);
        const items = graph.ops.flatMap((op) => op.weights);
        const params = items.reduce((sum, p) => sum + p.count, 0);
        if (i < n) {
          expect(params).toBe(m.params.perLayer[i]!.total);
          expect(items.reduce((sum, p) => sum + (p.active ? p.count : 0), 0)).toBe(
            m.params.perLayer[i]!.active,
          );
        } else {
          draftSum += params;
          expect(graph.draftKind).toBe(f.draft!.kind.toLowerCase());
          expect(resolveCatalogLayerSpec(m.spec, i)?.tag).toContain(f.draft!.kind);
          if (i === n) expect(graph.ops[0]?.name).toContain(f.draft!.kind);
        }
      }
      expect(draftSum).toBe(draft);
    },
  );

  it("covers all 18 identities, ten recipes, 950 physical and 25 draft layers", () => {
    expect(snapshots.map(([id]) => id).sort()).toEqual(catalog.map((m) => m.id).sort());
    const all = catalog.map((m) => deriveInferenceFingerprint(m.spec));
    expect(new Set(all.map((f) => f.recipe)).size).toBe(10);
    expect(all.reduce((n, f) => n + f.layers.physicalLayers, 0)).toBe(950);
    expect(all.reduce((n, f) => n + (f.draft?.layers ?? 0), 0)).toBe(25);
    expect(all.filter((f) => f.draft?.kind === "MTP").every((f) => f.draft?.maxDraftTokens === null)).toBe(
      true,
    );
    expect(all.filter((f) => f.weights.hostBytes)).toHaveLength(5);
  });

  it("distinguishes the challenge, GLM Loop and HY4 despite matching IndexCache slopes", () => {
    const challenge = deriveInferenceFingerprint(GLM52_MODEL_SPEC);
    const glm = deriveInferenceFingerprint(spec("glm-5.4"));
    const hy = deriveInferenceFingerprint(spec("hy4"));
    expect(challenge.layers.steps).toBe(78);
    expect(challenge.weights).toMatchObject({ backbone: 743377019904, active: 41250530304 });
    expect(challenge.cache.slope).toBe(glm.cache.slope);
    expect(glm.layers).toMatchObject({ physicalLayers: 78, steps: 106, moeSteps: 103 });
    expect(glm.layers.visits).toEqual([...Array(26).fill(1), ...Array(28).fill(2), ...Array(24).fill(1)]);
    expect(glm.weights.routed).toBe(724775731200);
    expect(glm.weights.routedFraction).toBeCloseTo(0.975, 4);
    expect(glm.weights.activeFraction).toBeCloseTo(0.0555, 4);
    expect(glm.experts?.selectionFraction).toBe(8 / 256);
    expect(hy.layers.steps).toBe(78);
    expect(hy.draft).toMatchObject({ kind: "DFLY", layers: 5, maxDraftTokens: 7 });
    for (const f of [challenge, glm, hy]) {
      expect(f.layers.indexSources).toHaveLength(21);
      expect(f.layers.indexReuses).toHaveLength(57);
    }
    expect(glm.cache.decodeAt(4096)).toMatchObject({ readingVisits: 106, indexScans: 28 });
    expect(hy.cache.decodeAt(4096)).toMatchObject({ readingVisits: 78, indexScans: 21 });
  });

  it("distinguishes fixed states, window caps and unbounded KV from Decode reads", () => {
    const hy = deriveCacheFingerprint(spec("hy4-flash"));
    expect(hy.windows).toEqual([{ size: 512, bytesPerToken: 30 * 1152 }]);
    expect(hy.fixed).toBe(0);
    expect(hy.bytesAt(512) - hy.bytesAt(511)).toBe(49152);
    expect(hy.bytesAt(513) - hy.bytesAt(512)).toBe(14592);
    const q = deriveCacheFingerprint(spec("qwen3.5-397b-a17b"));
    expect(q.fixed / mib).toBeCloseTo(183.16, 2);
    expect(q.bytesAt(100)).toBe(q.fixed + q.slope * 100);
    const mla = deriveCacheFingerprint(spec("deepseek-v3-mla"));
    const dsa = deriveCacheFingerprint(spec("deepseek-v3.2"));
    expect(dsa.bytesAt(32768) - mla.bytesAt(32768)).toBe(488 * mib);
    expect(dsa.decodeAt(32768).mainBytes).toBe(mla.decodeAt(32768).mainBytes / 16);
    const dense = deriveCacheFingerprint(spec("qwen3-8b"));
    expect(dense.maxTokens).toBe(40960);
    expect(dense.bytes128k).toBeNull();
    expect(dense.bytesAt(131072)).toBe(18432 * mib);
  });

  it("uses the CED ABI even when auto is overridden, and distinguishes sources from refreshes", () => {
    const v = spec("deepseek-v4-1-flash");
    const f = deriveInferenceFingerprint(v, { family: "A3", kvCacheDtype: "int8" });
    expect(f.layers.kvSources).toEqual([2, 8, 14, 20]);
    expect(f.layers.indexSources).toEqual([2, 8, 14, 20, 24, 28, 32, 36]);
    expect(f.layers.indexReuses).toHaveLength(30);
    expect(f.cache).toMatchObject({ slope: 2885, windowCap: 5 * mib, fixed: 0 });
    const a5 = deriveCacheFingerprint(v, { family: "A5" });
    expect(a5).toMatchObject({ slope: 970, windowCap: 40 * 128 * 544 });
    expect(a5.bytesAt(32768) / mib).toBeCloseTo(32.97, 2);
    expect(a5.bytesAt(131072) / mib).toBeCloseTo(123.91, 2);
    expect(a5.decodeAt(32768)).toMatchObject({
      readingVisits: 40,
      indexScans: 8,
      windowBytes: 40 * 128 * 544,
    });
    expect(f.draft).toMatchObject({ kind: "DSpark", layers: 3, maxDraftTokens: 5 });
  });

  it("validates every TP degree and distinguishes copies from invalid groupings", () => {
    const counts = (id: string) => deriveParallelBreakpoints(spec(id)).tp;
    const copies = (id: string) =>
      counts(id)
        .filter((t) => t.valid)
        .map((t) => t.replicas);
    expect(counts("qwen3-8b").map((t) => t.tp)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect(copies("qwen3-8b")).toEqual([1, 1, 1, 1, 2]);
    expect(copies("qwen3-30b-a3b")).toEqual([1, 1, 1, 2, 4]);
    expect(copies("qwen3.5-397b-a17b")).toEqual([1, 1, 2, 4, 8]);
    expect(copies("deepseek-v3-mla")).toEqual([1, 2, 4, 8, 16]);
    expect(counts("deepseek-v4-1-flash")[15]).toMatchObject({
      valid: false,
      replicas: null,
      reason: expect.stringContaining("输出组"),
    });
    expect(
      counts("kimi-k3.1-pro")
        .filter((t) => t.valid)
        .map((t) => t.tp),
    ).toEqual([1, 2, 3, 4, 6, 8, 12, 16]);
    const q = spec("qwen3-8b");
    const custom = {
      ...q,
      layers: q.layers.map((l) => ({ ...l, attention: { ...l.attention, numHeads: 12, numKvHeads: 4 } })),
    };
    expect(deriveParallelBreakpoints(custom).tp[5]?.reason).toContain("KV");
    expect(classifyAttentionRecipe({ ...q, name: "GLM-5.4" })).toBe("GQA");
  });

  it("computes the heaviest EP rank and separates EPLB blockers from ordinary imbalance", () => {
    const glm = spec("glm-5-3-flash");
    const options = { ep: true, tp: 8, dp: 4, pcp: 2, sharedExpertDp: true };
    expect(deriveParallelBreakpoints(glm, options)).toMatchObject({
      epSize: 64,
      epStatus: "warning",
      expertsPerRank: 5,
      sharedExpertDp: true,
    });
    expect(deriveParallelBreakpoints(glm, { ...options, dp: 32 }).epStatus).toBe("error");
    expect(deriveParallelBreakpoints(glm, { ...options, eplb: true, redundantExperts: 1 }).epStatus).toBe(
      "error",
    );
    expect(deriveParallelBreakpoints(glm, { ...options, eplb: true, redundantExperts: 32 }).epStatus).toBe(
      "ok",
    );
    expect(deriveParallelBreakpoints(glm, { ...options, ep: false })).toMatchObject({
      epStatus: "off",
      sharedExpertDp: false,
    });
  });
});

const plan = (model: ModelSpec, batch: number, tpSize = 1) =>
  evaluateDeployPlanFast({
    model,
    cardId: "a3-die64g",
    tpSize,
    weightPrecision: "w8a8_dynamic",
    decodeBatchSize: batch,
    decodeContextLen: 4096,
    enableEp: true,
  });

describe("stage-local Decode traffic", () => {
  it.each([
    [2048, 2048, 512],
    [2049, 2049, 512],
    [2050, 2050, 512],
    [2051, 2051, 512],
    [2052, 2048, 513],
  ] as const)("scans complete GLM KPools and appends the unpooled tail at T=%i", (ctx, main, pools) => {
    const model = spec("glm-5-3-flash");
    expect(deriveCacheFingerprint(model).decodeAt(ctx)).toMatchObject({
      mainBytes: 11 * main * 1024,
      indexBytes: 11 * pools * 256,
      indexScans: 11,
    });
    const plan = evaluateDeployPlanFast({
      model,
      cardId: "a3-die64g",
      tpSize: 8,
      weightPrecision: "bf16",
      decodeContextLen: ctx,
    });
    expect(plan.roofline.effectiveDecodeContextLen).toBe(main);
  });

  it("keeps per-token DSA at Top-2048 without a KPool tail", () => {
    expect(deriveCacheFingerprint(spec("deepseek-v3.2")).decodeAt(2051)).toMatchObject({
      mainBytes: 61 * 2048 * 1152,
      indexBytes: 61 * 2051 * 256,
    });
  });

  it.each([false, true])("shards vocab on TP × PCP, respecting PP endpoints and tying (%s)", (tied) => {
    const model = { ...spec("qwen3-8b"), vocab: 64, tieWordEmbeddings: tied };
    const run = (pcpSize: number, ppSize = 1) =>
      evaluateDeployPlanFast({
        model,
        cardId: "a3-die64g",
        tpSize: 2,
        pcpSize,
        ppSize,
        weightPrecision: "bf16",
        decodeBatchSize: 32,
      });
    const baseline = run(1);
    const sharded = run(2);
    const tensor = 16 * model.hidden * 2;
    expect(sharded.weightAnatomy.embedLmHeadBytes).toBe(tied ? tensor : 2 * tensor);
    expect(baseline.weightAnatomy.embedLmHeadBytes).toBe(2 * sharded.weightAnatomy.embedLmHeadBytes);
    // Both the input lookup and output projection touch all local rows, even when tied.
    expect(
      baseline.roofline.decodeWeightTrafficBytesPerStep - sharded.roofline.decodeWeightTrafficBytesPerStep,
    ).toBe(2 * tensor);
    const slices = run(2, 3).fourQuestions.q2Capacity.ppStageSlices!;
    expect(slices.map((s) => s.weightAnatomy.embedLmHeadBytes)).toEqual([tensor, 0, tensor]);
  });

  it("charges embedding lookups per row and vocabulary projections once, including tied weights", () => {
    for (const id of ["qwen3-8b", "qwen3-0.6b"]) {
      const m = spec(id);
      const r = plan(m, 1).roofline;
      const inputTable = m.tieWordEmbeddings ? 0 : m.vocab * m.hidden * 2;
      expect(r.decodeWeightTrafficBytesPerStep).toBe(r.activeWeightBytesPerRank - inputTable + m.hidden * 2);
      expect(plan(m, 8).roofline.decodeWeightTrafficBytesPerStep - r.decodeWeightTrafficBytesPerStep).toBe(
        7 * m.hidden * 2,
      );
    }
  });
  it("charges scales with touched experts, leaving routers and shared projections at full cost", () => {
    expect(expectedExpertCoverage(8, 256, 0)).toBe(0);
    expect(expectedExpertCoverage(8, 256, 1)).toBe(8 / 256);
    expect(expectedExpertCoverage(8, 256, 32)).toBeCloseTo(0.6379, 4);
    expect(expectedExpertCoverage(8, 256, 128)).toBeCloseTo(0.9828, 4);
    const m = spec("qwen3-30b-a3b");
    const layer = m.layers[0]!.mlp;
    if (layer.kind !== "moe") throw Error("expected MoE");
    const bank =
      layer.numExperts *
      m.numLayers *
      (3 * m.hidden * layer.moeIntermediate + 2 * layer.moeIntermediate * 8 + m.hidden * 4);
    const base = plan(m, 1).roofline.decodeWeightTrafficBytesPerStep;
    const added = bank * (expectedExpertCoverage(8, 128, 32) - 8 / 128);
    expect(plan(m, 32).roofline.decodeWeightTrafficBytesPerStep).toBe(
      Math.round(base + 31 * m.hidden * 2 + added),
    );
  });
  it("matches an explicit unrolling even when looped layers have different index costs", () => {
    const model = spec("glm-5.4");
    const layers = executedLayerSequence(model).map((l, index) => ({ ...l, index }));
    const expanded = { ...model, layers, numLayers: layers.length };
    delete expanded.executionSchedule;
    const loop = plan(model, 32, 16);
    const full = plan(expanded, 32, 16);
    expect(loop.roofline.decodeWeightTrafficBytesPerStep).toBe(full.roofline.decodeWeightTrafficBytesPerStep);
    expect(loop.weightAnatomy.totalPointBytes).toBeLessThan(full.weightAnatomy.totalPointBytes);
  });
  it("explains CED, sliding windows and KDA without applying one MLA formula to all layers", () => {
    const v = plan(spec("deepseek-v4-1-flash"), 1, 8).roofline;
    expect(v.notes.join(" ")).toContain("CED");
    expect(v.notes.join(" ")).not.toContain("512 + 64");
    expect(v.decodeKvAttnIntensityFlopsPerByte).toBe(16);
    expect(plan(spec("hy4-flash"), 1, 16).roofline.notes.join(" ")).not.toContain("远高于");
    expect(plan(spec("glm-5-3-flash"), 1, 8).roofline.attentionModeLabel).toContain("KDA");
    expect(plan(spec("qwen3.5-397b-a17b"), 1, 8).roofline.notes.join(" ")).toContain("GDN");
  });
});
