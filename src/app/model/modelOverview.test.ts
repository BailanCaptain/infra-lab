import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  resolveTelephotoMinDistance,
  syncOrbitDistanceLimits,
} from "../../../experiences/glm-flow/camera-profiles.js";
import { catalog, describeModel, getCatalogModel } from "../../sim/modelspec/catalog";
import { getCatalogDraftLayerCount } from "../../sim/modelspec/draftWeights";
import { buildLayerGraph } from "../../sim/modelspec/graph";
import { buildLayerExecution } from "../../sim/modelspec/layerExecution";
import {
  buildBuiltinCatalogWorkbenchHandoff,
  MAX_CATALOG_WORLD_SIZE,
  resolveCatalogDeployPlan,
} from "./catalogPlanLite";
import { LayerComputeStage } from "./LayerComputeStage";
import { convTapGrouping, overviewConvGrouping, routeSlotGrouping } from "./layerIdentity";
import ModelScene from "./ModelScene";
import {
  buildActiveLayerCrossSection,
  buildArchitectureSpine,
  buildLayerTensorBlueprint,
  buildRankShardingMap,
  buildWholeModelLedger,
  logMatrixExtent,
} from "./modelBlueprint";

describe("Silicon Monograph 2D Quantitative Model Blueprint (modelBlueprint & ModelScene)", () => {
  it("conserves physical weight bytes, logical backbone parameters, and active ratios across all catalog presets", () => {
    expect(catalog.length).toBeGreaterThanOrEqual(15);
    for (const m of catalog) {
      const plan = resolveCatalogDeployPlan(m, new URLSearchParams());
      const ledger = buildWholeModelLedger(m, plan, 0);

      // Physical weight segments sum strictly to totalPointBytes
      const physSum = ledger.physicalSegments.reduce((s, seg) => s + seg.value, 0);
      expect(physSum, `${m.id} physical weight conservation`).toBe(ledger.physicalTotalBytes);
      const physShareSum = ledger.physicalSegments.reduce((s, seg) => s + seg.share, 0);
      expect(physShareSum).toBeCloseTo(1, 5);

      // Logical parameter segments sum strictly to m.backbone
      const logSum = ledger.logicalSegments.reduce((s, seg) => s + seg.value, 0);
      expect(logSum, `${m.id} logical backbone conservation`).toBe(m.backbone);
      expect(ledger.activeParams).toBeLessThanOrEqual(m.backbone);
      expect(ledger.activeRatio).toBeGreaterThan(0);
      expect(ledger.activeRatio).toBeLessThanOrEqual(1);
    }

    const qwen8b = getCatalogModel("qwen3-8b")!;
    const qwen8bLedger = buildWholeModelLedger(
      qwen8b,
      resolveCatalogDeployPlan(qwen8b, new URLSearchParams()),
      0,
    );
    expect(qwen8bLedger.activeRatio).toBeCloseTo(1, 4);

    const qwen35 = getCatalogModel("qwen3.5-397b-a17b")!;
    const qwen35Ledger = buildWholeModelLedger(
      qwen35,
      resolveCatalogDeployPlan(qwen35, new URLSearchParams()),
      3,
    );
    expect(qwen35Ledger.activeRatio).toBeLessThan(0.06);
    expect(qwen35Ledger.rankKvBytesPerToken).toBeGreaterThan(0);
    expect(qwen35Ledger.rankStateBytesPerSeq).toBeGreaterThan(0);
  });

  it("folds heterogeneous layer motifs losslessly across all presets and synthetic 512-layer models", () => {
    for (const m of catalog) {
      const spine = buildArchitectureSpine(m.spec);
      const expanded = spine.motifs.flatMap((g) => g.layerIndices);
      expect(expanded, `${m.id} lossless motif expansion`).toEqual(
        Array.from({ length: m.spec.numLayers }, (_, i) => i),
      );
      const draftCount = getCatalogDraftLayerCount(m.spec);
      if (draftCount > 0) {
        expect(spine.draft?.count).toBe(draftCount);
        expect(spine.draft?.layerIndices).toEqual(
          Array.from({ length: draftCount }, (_, i) => m.spec.numLayers + i),
        );
      } else {
        expect(spine.draft).toBeNull();
      }
    }

    // Qwen3.5-397B-A17B folds 60 heterogeneous layers into 15 × (3×GDN + GQA) + 1 MTP
    const qwen35Spine = buildArchitectureSpine(getCatalogModel("qwen3.5-397b-a17b")!.spec);
    expect(qwen35Spine.motifs).toHaveLength(1);
    expect(qwen35Spine.motifs[0]!.repeatCount).toBe(15);
    expect(qwen35Spine.motifs[0]!.period).toBe(4);
    expect(qwen35Spine.motifs[0]!.title).toContain("15 × (3×GDN + GQA)");
    expect(qwen35Spine.draft?.kindLabel).toBe("MTP");

    // GLM-5.3-Flash preserves Dense L0–2 prefix, 10 × (DSA + 3×KDA) MoE body, tail, and L45 MTP
    const glm53Spine = buildArchitectureSpine(getCatalogModel("glm-5-3-flash")!.spec);
    expect(glm53Spine.motifs[0]!.startLayer).toBe(0);
    expect(glm53Spine.motifs[0]!.endLayer).toBe(2);
    expect(glm53Spine.motifs[0]!.subtitle).toContain("Dense");
    expect(glm53Spine.motifs[1]!.repeatCount).toBe(10);
    expect(glm53Spine.draft?.startLayer).toBe(45);

    // DeepSeek-V4.1-Flash preserves Engram pins, CED KV sharing, and 3 DSpark draft layers
    const dsSpine = buildArchitectureSpine(getCatalogModel("deepseek-v4-1-flash")!.spec);
    expect(dsSpine.motifs.some((g) => g.engramLayers.includes(14))).toBe(true);
    expect(dsSpine.draft?.count).toBe(3);
    expect(dsSpine.draft?.kindLabel).toBe("DSpark");

    // Synthetic 512-layer periodic model folds into 1 bounded motif without losing any layer index
    const baseSpec = getCatalogModel("qwen3.5-397b-a17b")!.spec;
    const synthLayers = Array.from({ length: 512 }, (_, idx) => ({
      ...baseSpec.layers[idx % 4]!,
      index: idx,
    }));
    const synthSpine = buildArchitectureSpine({ ...baseSpec, numLayers: 512, layers: synthLayers });
    expect(synthSpine.motifs).toHaveLength(1);
    expect(synthSpine.motifs[0]!.repeatCount).toBe(128);
    expect(synthSpine.motifs[0]!.layerIndices).toHaveLength(512);
  });

  it("preserves exact zero-RoPE MLA dimensions, GQA head ratios, and physical TP/EP/PP Rank sharding", () => {
    // GLM-5.3 L3 has qkRopeHeadDim = 0 (must not fall back to 64!)
    const glm53 = getCatalogModel("glm-5-3-flash")!;
    const glmL3 = buildActiveLayerCrossSection(glm53, buildLayerGraph(glm53.spec, 3), 3);
    expect(glmL3.attentionKind).toBe("mla");
    expect(glmL3.kvLoraRank).toBe(512);
    expect(glmL3.qkRopeHeadDim).toBe(0);

    // Default Qwen3.5 E211 maps to R3 (Node 0, Card 1, Die 1, E192–255) and KV head replication ×2
    const qwen35 = getCatalogModel("qwen3.5-397b-a17b")!;
    const qwenPlan = resolveCatalogDeployPlan(qwen35, new URLSearchParams());
    const sharding = buildRankShardingMap(qwenPlan, 3, 3, 211, 16);
    expect(sharding.expertOwnerRank).toBe(3);
    expect(sharding.expertOwnerLocationLabel).toContain("E211 → Rank 3");
    expect(sharding.expertOwnerLocationLabel).toContain("卡 1 · Die 1 · E192–255");
    const r3Slot = sharding.visibleCards.flatMap((c) => c.slots).find((s) => s.rank === 3)!;
    expect(r3Slot.isExpertOwner).toBe(true);
    expect(r3Slot.kvShardLabel).toContain("×2");

    // 24-rank TP4 × PP2 × DP3 deployment paginates cleanly and distinguishes off-stage PP ranks
    const plan24 = resolveCatalogDeployPlan(
      getCatalogModel("qwen3-30b-a3b")!,
      new URLSearchParams("card=a3-die64g&tp=4&pp=2&dp=3&ep=1"),
    );
    const map24 = buildRankShardingMap(plan24, 0, 23, null, 8);
    expect(map24.worldSize).toBe(24);
    expect(map24.totalPages).toBe(3);
    expect(map24.visibleCards.flatMap((c) => c.slots).some((s) => s.rank === 23)).toBe(true);
    const r23 = map24.visibleCards.flatMap((c) => c.slots).find((s) => s.rank === 23)!;
    expect(r23.onActiveLayerStage).toBe(false);
  });

  it("conserves per-operator weights across all inspectable layers and renders ModelScene cleanly in SSR without WebGL", () => {
    // Monotonic symmetric matrix scaling: [4096 × 12288] is wider than tall; [12288 × 4096] is exact 90-deg transpose
    const wWide = logMatrixExtent(12288, 12288, 12, 56);
    const hWide = logMatrixExtent(4096, 12288, 12, 56);
    expect(wWide).toBeGreaterThan(hWide);
    expect(logMatrixExtent(4096, 12288, 12, 56)).toBe(hWide);

    let inspectedLayers = 0;
    for (const m of catalog) {
      const plan = resolveCatalogDeployPlan(m, new URLSearchParams());
      const totalInspectable = m.spec.numLayers + getCatalogDraftLayerCount(m.spec);
      const sampleIndices = new Set([0, Math.min(3, m.spec.numLayers - 1), m.spec.numLayers - 1]);
      for (let d = m.spec.numLayers; d < totalInspectable; d++) sampleIndices.add(d);

      for (const layerIdx of sampleIndices) {
        const graph = buildLayerGraph(m.spec, layerIdx);
        const bp = buildLayerTensorBlueprint(m, plan, graph, layerIdx, 0);
        expect(bp.ops).toHaveLength(graph.ops.length);
        const opParamSum = bp.ops.reduce((s, op) => s + op.totalParams, 0);
        expect(opParamSum, `${m.id} L${layerIdx} op weight sum`).toBe(bp.totalParams);
        inspectedLayers++;
      }
    }
    expect(inspectedLayers).toBeGreaterThanOrEqual(50);

    // Pure SSR render of both overview (整个模型) and single-layer (单层结构) blueprints without window/WebGL
    const ds = getCatalogModel("deepseek-v4-1-flash")!;
    const dsPlan = resolveCatalogDeployPlan(ds, new URLSearchParams());
    const dsGraph = buildLayerGraph(ds.spec, 14);
    const overviewHtml = renderToStaticMarkup(
      createElement(ModelScene, {
        m: ds,
        plan: dsPlan,
        graph: dsGraph,
        overview: true,
        layer: 14,
        selected: 10,
        rank: 0,
        expert: null,
        pick: () => {},
        onSelectRank: () => {},
        onOpenLayerView: () => {},
        onOpenCompute: () => {},
        onLocateHardware: () => {},
      }),
    );
    expect(overviewHtml).toContain('data-testid="mx-overview-blueprint"');
    expect(overviewHtml).toContain("CSA2 · 写入");
    expect(overviewHtml).not.toContain("<canvas");

    const layerHtml = renderToStaticMarkup(
      createElement(ModelScene, {
        m: ds,
        plan: dsPlan,
        graph: dsGraph,
        overview: false,
        layer: 14,
        selected: 10,
        rank: 0,
        expert: null,
        pick: () => {},
        onSelectRank: () => {},
        onOpenLayerView: () => {},
        onOpenCompute: () => {},
        onLocateHardware: () => {},
      }),
    );
    expect(layerHtml).toContain('data-testid="mx-layer-blueprint"');
    expect(layerHtml).toContain("mHC 残差混合");
    expect(layerHtml).toContain("P<sub>r</sub>");
    expect(layerHtml).not.toContain("\u1d63");
    expect(layerHtml).not.toContain("<canvas");

    // LayerComputeStage on TP=4 row-parallel + AllReduce steps renders crisp SVG P_r & HTML P<sub>r</sub> with zero U+1D63
    const qwen8b = getCatalogModel("qwen3-8b")!;
    const tp4Exec = buildLayerExecution(qwen8b.spec, 0, {
      phase: "prefill",
      prefillTokens: 32,
      decodeBatch: 1,
      contextLen: 4096,
      tp: 4,
      ep: 1,
      weightBytes: 2,
      kvBytes: 2,
    });
    for (const step of tp4Exec.steps.filter((s) => s.outputRole === "partial" || s.comm === "allreduce")) {
      const computeHtml = renderToStaticMarkup(
        createElement(LayerComputeStage, {
          plan: tp4Exec,
          stepIndex: step.stepIndex,
          initialFraction: 0.6,
          inspectedRank: 0,
          onSelectStep: () => {},
        }),
      );
      expect(computeHtml).not.toContain("\u1d63");
      expect(computeHtml).toContain("P<sub>r</sub>");
    }

    // Slot grouping helper conservation
    expect(routeSlotGrouping(17).groupCounts.reduce((a, b) => a + b, 0)).toBe(17);
    expect(convTapGrouping(19, 12).groupCounts.reduce((a, b) => a + b, 0)).toBe(19);
    expect(overviewConvGrouping(25, 16).groupCounts.reduce((a, b) => a + b, 0)).toBe(25);
  });
});

describe("Silicon Monograph 2D Blueprint — edge-case accounting & sharding regressions", () => {
  it("matches simulator multi-PP stage paged KV and PCP/DCP URL topology settings", () => {
    const ds = getCatalogModel("deepseek-v4-1-flash")!;
    const dsPp3 = resolveCatalogDeployPlan(ds, new URLSearchParams("tp=4&pp=3&dp=1&ep=1"));
    const dsR8 = buildWholeModelLedger(ds, dsPp3, 8);
    expect(dsR8.rankKvBytesPerToken).toBe(1154);

    const qwen35 = getCatalogModel("qwen3.5-397b-a17b")!;
    const qwenPp2 = resolveCatalogDeployPlan(qwen35, new URLSearchParams("tp=4&pp=2&dp=1&ep=1"));
    const qwenR0 = buildWholeModelLedger(qwen35, qwenPp2, 0);
    expect(qwenR0.rankKvBytesPerToken).toBe(8192);

    // PCP=2 URL produces 8 ranks (TP4 × PP1 × DP1 × PCP2), and Qwen3.5 GDN state uses linearShards=4 (16 V heads, not 8)
    const qwenPcp2 = resolveCatalogDeployPlan(qwen35, new URLSearchParams("tp=4&pp=1&dp=1&pcp=2&ep=1"));
    expect(qwenPcp2.fourQuestions.q2Capacity.currentTotalCards).toBe(8);
    const pcpShardMap = buildRankShardingMap(qwenPcp2, 0, 0, null, 16);
    expect(pcpShardMap.pcpSize).toBe(2);
    const r0Slots = pcpShardMap.visibleCards.flatMap((c) => c.slots);
    expect(r0Slots.find((s) => s.rank === 0)?.kvShardLabel).toBe(
      r0Slots.find((s) => s.rank === 4)?.kvShardLabel,
    );
    const qwenL0Bp = buildLayerTensorBlueprint(qwen35, qwenPcp2, buildLayerGraph(qwen35.spec, 0), 0, 0);
    expect(qwenL0Bp.rankStateBytesPerSeq).toBe(1_067_008);
  });

  it("keeps replicated sparse index bytes separate from sharded KV across TP/DCP and honors CED hardware-fixed cache ABI", () => {
    const minimax = getCatalogModel("minimax-m3.1-flash");
    expect(minimax).toBeDefined();
    const mmPlan = resolveCatalogDeployPlan(minimax!, new URLSearchParams("tp=16&pp=1&dp=1"));
    const mmL3 = buildLayerTensorBlueprint(minimax!, mmPlan, buildLayerGraph(minimax!.spec, 3), 3, 0);
    expect(mmL3.rankKvBytesPerToken).toBe(768);

    const dsv32 = getCatalogModel("deepseek-v3.2")!;
    const dsv32Plan = resolveCatalogDeployPlan(dsv32, new URLSearchParams("tp=16&pp=1&dp=1&dcp=16"));
    const dsv32L0 = buildLayerTensorBlueprint(dsv32, dsv32Plan, buildLayerGraph(dsv32.spec, 0), 0, 0);
    expect(dsv32L0.rankKvBytesPerToken).toBe(328);

    const qwen4 = getCatalogModel("qwen4-35b-a3b");
    expect(qwen4).toBeDefined();
    const q4Plan = resolveCatalogDeployPlan(qwen4!, new URLSearchParams());
    const q4L3 = buildLayerTensorBlueprint(qwen4!, q4Plan, buildLayerGraph(qwen4!.spec, 3), 3, 0);
    const idxOp = q4L3.ops.find((o) => o.id.endsWith(".self_attn.index"));
    expect(idxOp?.memorySlot?.secondaryLabel).toContain("+64 B/tok");

    // DeepSeek-V4.1 CED uses hardware-fixed cache ABI: A3 (even with kv=int8) = 512 + 65 = 577 B/tok; A5 = 160 + 34 = 194 B/tok
    const ds = getCatalogModel("deepseek-v4-1-flash")!;
    const dsA3Int8Plan = resolveCatalogDeployPlan(ds, new URLSearchParams("card=a3-die64g&kv=int8"));
    const dsL14A3 = buildLayerTensorBlueprint(ds, dsA3Int8Plan, buildLayerGraph(ds.spec, 14), 14, 0);
    expect(dsL14A3.rankKvBytesPerToken).toBe(577);
    expect(dsL14A3.ops.find((o) => o.id.endsWith(".self_attn.cache"))?.memorySlot?.secondaryLabel).toContain(
      "512 B",
    );
    expect(dsL14A3.ops.find((o) => o.id.endsWith(".self_attn.index"))?.memorySlot?.secondaryLabel).toContain(
      "+65 B/tok",
    );

    const dsA5Plan = resolveCatalogDeployPlan(ds, new URLSearchParams("card=950dt-128g"));
    const dsL14A5 = buildLayerTensorBlueprint(ds, dsA5Plan, buildLayerGraph(ds.spec, 14), 14, 0);
    expect(dsL14A5.rankKvBytesPerToken).toBe(194);
    expect(dsL14A5.ops.find((o) => o.id.endsWith(".self_attn.cache"))?.memorySlot?.secondaryLabel).toContain(
      "160 B",
    );
    expect(dsL14A5.ops.find((o) => o.id.endsWith(".self_attn.index"))?.memorySlot?.secondaryLabel).toContain(
      "+34 B/tok",
    );

    // Pure local SWA layers (e.g. DeepSeek-V4.1 L00) omit global sparse Top-K budget in cross-section & SVG
    const dsL0Cross = buildActiveLayerCrossSection(ds, buildLayerGraph(ds.spec, 0), 0);
    expect(dsL0Cross.sparseTopK).toBeNull();
    const dsL0Html = renderToStaticMarkup(
      createElement(ModelScene, {
        m: ds,
        plan: dsA3Int8Plan,
        graph: buildLayerGraph(ds.spec, 0),
        overview: true,
        layer: 0,
        selected: 0,
        rank: 0,
        expert: null,
        pick: () => {},
        onSelectRank: () => {},
        onOpenLayerView: () => {},
        onOpenCompute: () => {},
        onLocateHardware: () => {},
      }),
    );
    expect(dsL0Html).not.toContain("Top ≤");
    expect(dsL0Html).toContain("滑窗 128");
  });

  it("handles off-stage PP ranks, disabled-EP MoE divisor, DSpark/DFLY draft experts, and exact grouped/KDA/GDN matrices", () => {
    const q30 = getCatalogModel("qwen3-30b-a3b")!;
    const pp2Plan = resolveCatalogDeployPlan(q30, new URLSearchParams("tp=4&pp=2&dp=3&ep=1"));
    const l0OnR4 = buildLayerTensorBlueprint(q30, pp2Plan, buildLayerGraph(q30.spec, 0), 0, 4);
    expect(l0OnR4.rankOnLayerStage).toBe(false);
    expect(l0OnR4.rankKvBytesPerToken).toBe(0);
    const r4CacheSlot = l0OnR4.ops.find((o) => o.id.endsWith(".self_attn.cache"))?.memorySlot;
    expect(r4CacheSlot?.secondaryLabel).toContain("R4 不承载本层");
    expect(r4CacheSlot?.secondaryLabel).toContain("0 B/tok");
    const mapOnR4 = buildRankShardingMap(pp2Plan, 0, 4, null, 16);
    const slotR4 = mapOnR4.visibleCards.flatMap((c) => c.slots).find((s) => s.rank === 4)!;
    expect(slotR4.qShardLabel).toBe("非本层流水段");

    const noEpPlan = resolveCatalogDeployPlan(q30, new URLSearchParams("tp=2&dp=2&pp=1&ep=0"));
    const noEpL0 = buildLayerTensorBlueprint(q30, noEpPlan, buildLayerGraph(q30.spec, 0), 0, 0);
    const expOp = noEpL0.ops.find((o) => o.id.endsWith(".mlp.experts"))!;
    expect(expOp.shardBadge).toBe("专家 ÷4");

    // Exact KDA & GDN projection matrices (zero rounded total/H fake matrices)
    const glm53 = getCatalogModel("glm-5-3-flash")!;
    const glmL0 = buildLayerTensorBlueprint(
      glm53,
      resolveCatalogDeployPlan(glm53, new URLSearchParams()),
      buildLayerGraph(glm53.spec, 0),
      0,
      0,
    );
    const glmGate = glmL0.ops.find((o) => o.id.endsWith(".linear_attn.gate"))!;
    expect(glmGate.matrices.map((mat) => mat.label)).toEqual(["b_proj", "f_a", "f_b", "g_a", "g_b"]);
    expect(glmGate.matrices.reduce((sum, mat) => sum + mat.rows * mat.cols * mat.multiplicity, 0)).toBe(
      glmGate.totalParams,
    );

    const kimi = getCatalogModel("kimi-k3.1-pro");
    expect(kimi).toBeDefined();
    const kimiL0 = buildLayerTensorBlueprint(
      kimi!,
      resolveCatalogDeployPlan(kimi!, new URLSearchParams()),
      buildLayerGraph(kimi!.spec, 0),
      0,
      0,
    );
    const kimiGate = kimiL0.ops.find((o) => o.id.endsWith(".linear_attn.gate"))!;
    expect(kimiGate.matrices.map((mat) => mat.label)).toEqual(["b_proj", "f_a", "f_b", "g_proj"]);
    expect(kimiGate.matrices.reduce((sum, mat) => sum + mat.rows * mat.cols * mat.multiplicity, 0)).toBe(
      kimiGate.totalParams,
    );
    expect(kimiGate.totalParams).toBe(91_258_880);

    const qwen35 = getCatalogModel("qwen3.5-397b-a17b")!;
    const qwen35L0 = buildLayerTensorBlueprint(
      qwen35,
      resolveCatalogDeployPlan(qwen35, new URLSearchParams()),
      buildLayerGraph(qwen35.spec, 0),
      0,
      0,
    );
    const gdnGate = qwen35L0.ops.find((o) => o.id.endsWith(".linear_attn.gate"))!;
    expect(gdnGate.matrices.map((mat) => mat.label)).toEqual(["in_proj_z", "in_proj_ba"]);
    expect(gdnGate.matrices.reduce((sum, mat) => sum + mat.rows * mat.cols * mat.multiplicity, 0)).toBe(
      gdnGate.totalParams,
    );

    // DeepSeek-V4.1 DSpark L40 has 128 draft experts (not backbone L39's 384) and exact L14 grouped output matrices
    const ds = getCatalogModel("deepseek-v4-1-flash")!;
    const dsPlan = resolveCatalogDeployPlan(ds, new URLSearchParams());
    const dsL40 = buildLayerTensorBlueprint(ds, dsPlan, buildLayerGraph(ds.spec, 40), 40, 0);
    expect(dsL40.moeNumExperts).toBe(128);

    const dsL14 = buildLayerTensorBlueprint(ds, dsPlan, buildLayerGraph(ds.spec, 14), 14, 0);
    const oProj = dsL14.ops.find((o) => o.id.endsWith(".attn.o_proj"))!;
    expect(oProj.matrices.map((mat) => mat.shapeText)).toEqual(["8 × [4096 × 1024]", "[8192 × 5120]"]);
    const engramOp = dsL14.ops.find((o) => o.id.endsWith(".engram"))!;
    expect(engramOp.matrices.map((mat) => mat.shapeText)).toEqual(["[6144 × 25600]"]);

    // HY4-Flash DFLY draft layer tag
    const hy4 = getCatalogModel("hy4-flash");
    expect(hy4).toBeDefined();
    const hy4Plan = resolveCatalogDeployPlan(hy4!, new URLSearchParams());
    const hy4DraftIdx = hy4!.spec.numLayers;
    const hy4Draft = buildLayerTensorBlueprint(
      hy4!,
      hy4Plan,
      buildLayerGraph(hy4!.spec, hy4DraftIdx),
      hy4DraftIdx,
      0,
    );
    expect(hy4Draft.draftTag).toBe("DFLY 草稿层");
  });

  it("guards unbounded worldSize URLs, wires specTokens/eplb/sharedExpertDp deep-links, renders grouped custom configs, and bounds telephoto OrbitControls", () => {
    const qwen8b = getCatalogModel("qwen3-8b")!;
    const dosPlan = resolveCatalogDeployPlan(qwen8b, new URLSearchParams("tp=64&pp=64&dp=64&pcp=64"));
    expect(dosPlan.fourQuestions.q2Capacity.currentTotalCards).toBeLessThanOrEqual(MAX_CATALOG_WORLD_SIZE);

    // Lazy O(cardsPerPage) pagination even if handed a synthetic 1,000,000-rank DeployPlanReport
    const basePlan = resolveCatalogDeployPlan(qwen8b, new URLSearchParams("tp=4&pp=2&dp=1"));
    const hugeWorld = 1_000_000;
    const hugePlan = {
      ...basePlan,
      inputSummary: { ...basePlan.inputSummary, tpSize: 4, ppSize: 2, dpSize: 125_000, pcpSize: 1 },
      placement: { ...basePlan.placement, nodes: 62_500, cards: 500_000 },
      fourQuestions: {
        ...basePlan.fourQuestions,
        q2Capacity: { ...basePlan.fourQuestions.q2Capacity, currentTotalCards: hugeWorld },
      },
    };
    const t0 = performance.now();
    const pagedHuge = buildRankShardingMap(hugePlan, 0, 777_777, null, 16);
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(40);
    expect(pagedHuge.visibleCards.flatMap((c) => c.slots).length).toBeLessThanOrEqual(16);
    expect(pagedHuge.visibleCards.flatMap((c) => c.slots).some((s) => s.rank === 777_777)).toBe(true);

    // specTokens, eplb, redundantExperts, and sharedExpertDp deep-link wiring
    const qwen35 = getCatalogModel("qwen3.5-397b-a17b")!;
    const specParams = new URLSearchParams(
      "specTokens=2&specMethod=mtp&eplb=1&redundantExperts=8&sharedExpertDp=1",
    );
    const specPlan = resolveCatalogDeployPlan(qwen35, specParams);
    expect(specPlan.inputSummary.numSpecTokens).toBe(2);
    expect(specPlan.inputSummary.enableEplb).toBe(true);
    expect(specPlan.inputSummary.numRedundantExperts).toBe(8);
    expect(specPlan.inputSummary.enableSharedExpertDp).toBe(true);
    const handoff = buildBuiltinCatalogWorkbenchHandoff(qwen35, specPlan, specParams, 3);
    expect(handoff.href).toContain("specTokens=2");
    expect(handoff.href).toContain("specMethod=mtp");
    expect(handoff.href).toContain("eplb=1");

    const qwen35SpecL0 = buildLayerTensorBlueprint(qwen35, specPlan, buildLayerGraph(qwen35.spec, 0), 0, 0);
    expect(qwen35SpecL0.rankStateBytesPerSeq).toBeGreaterThan(3_000_000);
    const eplbShard = buildRankShardingMap(specPlan, 3, 3, 211, 16);
    expect(eplbShard.expertOwnerRank).toBeNull();
    expect(eplbShard.placementNote).toContain("expert_map");
    expect(qwen35SpecL0.ops.find((o) => o.id.endsWith(".mlp.shared"))?.shardBadge).toBe("DP 复制");

    // Custom configs with convKernel=19, 24Q:8KV (exact 3:1), and topK=19 preserve exact grouping in rendered SVG/slots
    const customSpec = {
      ...qwen35.spec,
      numLayers: 2,
      layers: [
        {
          ...qwen35.spec.layers[0]!,
          index: 0,
          attention: { ...qwen35.spec.layers[0]!.attention, linearConvKernelDim: 19 },
          mlp:
            qwen35.spec.layers[0]!.mlp.kind === "moe"
              ? { ...qwen35.spec.layers[0]!.mlp, topK: 19 }
              : qwen35.spec.layers[0]!.mlp,
        },
        {
          ...qwen35.spec.layers[3]!,
          index: 1,
          attention: { ...qwen35.spec.layers[3]!.attention, numHeads: 24, numKvHeads: 8 },
        },
      ],
    };
    const customModel = describeModel(
      "local-custom-test",
      { ...qwen35.source, tier: "hf-config-json", spec: customSpec, displayName: "Custom-Hybrid" },
      { kind: "local" },
      {},
    );
    const customPlan = resolveCatalogDeployPlan(customModel, new URLSearchParams());
    const customL0Html = renderToStaticMarkup(
      createElement(ModelScene, {
        m: customModel,
        plan: customPlan,
        graph: buildLayerGraph(customModel.spec, 0),
        overview: true,
        layer: 0,
        selected: 0,
        rank: 0,
        expert: null,
        pick: () => {},
        onSelectRank: () => {},
        onOpenLayerView: () => {},
        onOpenCompute: () => {},
        onLocateHardware: () => {},
      }),
    );
    expect(customL0Html).toContain("短卷积 (19阶)");
    expect(customL0Html).toContain(overviewConvGrouping(19, 8).groupLabel!);
    expect(customL0Html).toContain(routeSlotGrouping(19).groupLabel!);

    const customL0LayerBp = buildLayerTensorBlueprint(
      customModel,
      customPlan,
      buildLayerGraph(customModel.spec, 0),
      0,
      0,
    );
    const convSlot = customL0LayerBp.ops.find((o) => o.id.endsWith(".linear_attn.conv"))?.memorySlot;
    expect(convSlot?.slotSegments.at(-1)?.label).toContain("t−1");
    expect(convSlot?.slotSegments.reduce((s, seg) => s + seg.flex, 0)).toBe(18);

    const customL1Html = renderToStaticMarkup(
      createElement(ModelScene, {
        m: customModel,
        plan: customPlan,
        graph: buildLayerGraph(customModel.spec, 1),
        overview: true,
        layer: 1,
        selected: 0,
        rank: 0,
        expert: null,
        pick: () => {},
        onSelectRank: () => {},
        onOpenLayerView: () => {},
        onOpenCompute: () => {},
        onLocateHardware: () => {},
      }),
    );
    const qTickMatches = customL1Html.match(/class="mx-svg-role-x"/g) ?? [];
    const kvTickMatches = customL1Html.match(/class="mx-svg-role-kv"/g) ?? [];
    expect(qTickMatches.length).toBe(24);
    expect(kvTickMatches.length).toBe(8);

    // Telephoto 3D OrbitControls limits: finite maxDistance even from OrbitControls default Infinity, and minDistance outside slab depth
    const mockControls = { minDistance: 0, maxDistance: Number.POSITIVE_INFINITY };
    const slabBounds = { x0: -120, x1: 120, y0: -160, y1: 160, z0: -90, z1: 0 };
    syncOrbitDistanceLimits(mockControls, 1400, slabBounds);
    expect(Number.isFinite(mockControls.maxDistance)).toBe(true);
    expect(mockControls.maxDistance).toBeGreaterThanOrEqual(18000);
    expect(mockControls.minDistance).toBeGreaterThanOrEqual(resolveTelephotoMinDistance(slabBounds, 96));
    expect(mockControls.minDistance * 0.95).toBeGreaterThan(90);
  });
});
