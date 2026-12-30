import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { catalog, getCatalogModel } from "../../sim/modelspec/catalog";
import { getCatalogDraftLayerCount } from "../../sim/modelspec/draftWeights";
import { buildLayerGraph } from "../../sim/modelspec/graph";
import { resolveCatalogDeployPlan } from "./catalogPlanLite";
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
    expect(layerHtml).not.toContain("<canvas");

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

  it("keeps replicated sparse index bytes separate from sharded KV across TP/DCP and avoids double counting", () => {
    const minimax = getCatalogModel("minimax-m3-1-flash");
    if (minimax) {
      const mmPlan = resolveCatalogDeployPlan(minimax, new URLSearchParams("tp=16&pp=1&dp=1"));
      const mmL3 = buildLayerTensorBlueprint(minimax, mmPlan, buildLayerGraph(minimax.spec, 3), 3, 0);
      expect(mmL3.rankKvBytesPerToken).toBe(768);
    }

    const dsv32 = getCatalogModel("deepseek-v3.2")!;
    const dsv32Plan = resolveCatalogDeployPlan(dsv32, new URLSearchParams("tp=16&pp=1&dp=1&dcp=16"));
    const dsv32L0 = buildLayerTensorBlueprint(dsv32, dsv32Plan, buildLayerGraph(dsv32.spec, 0), 0, 0);
    expect(dsv32L0.rankKvBytesPerToken).toBe(328);

    const qwen4 = getCatalogModel("qwen4-35b-a3b");
    if (qwen4) {
      const q4Plan = resolveCatalogDeployPlan(qwen4, new URLSearchParams());
      const q4L3 = buildLayerTensorBlueprint(qwen4, q4Plan, buildLayerGraph(qwen4.spec, 3), 3, 0);
      const idxOp = q4L3.ops.find((o) => o.id.endsWith(".self_attn.index"));
      expect(idxOp?.memorySlot?.secondaryLabel).toContain("+64 B/tok");
    }

    const ds = getCatalogModel("deepseek-v4-1-flash")!;
    const dsPlan = resolveCatalogDeployPlan(ds, new URLSearchParams());
    const dsL14 = buildLayerTensorBlueprint(ds, dsPlan, buildLayerGraph(ds.spec, 14), 14, 0);
    expect(dsL14.rankKvBytesPerToken).toBe(577);
    const cacheSlot = dsL14.ops.find((o) => o.id.endsWith(".self_attn.cache"))?.memorySlot;
    const indexSlot = dsL14.ops.find((o) => o.id.endsWith(".self_attn.index"))?.memorySlot;
    expect(cacheSlot?.secondaryLabel).toContain("512 B");
    expect(indexSlot?.secondaryLabel).toContain("+65 B/tok");
  });

  it("handles off-stage PP ranks, disabled-EP MoE divisor, DSpark/DFLY draft experts, and exact grouped matrices", () => {
    const q30 = getCatalogModel("qwen3-30b-a3b")!;
    const pp2Plan = resolveCatalogDeployPlan(q30, new URLSearchParams("tp=4&pp=2&dp=3&ep=1"));
    const l0OnR4 = buildLayerTensorBlueprint(q30, pp2Plan, buildLayerGraph(q30.spec, 0), 0, 4);
    expect(l0OnR4.rankOnLayerStage).toBe(false);
    expect(l0OnR4.rankKvBytesPerToken).toBe(0);
    const mapOnR4 = buildRankShardingMap(pp2Plan, 0, 4, null, 16);
    const slotR4 = mapOnR4.visibleCards.flatMap((c) => c.slots).find((s) => s.rank === 4)!;
    expect(slotR4.qShardLabel).toBe("非本层流水段");

    const noEpPlan = resolveCatalogDeployPlan(q30, new URLSearchParams("tp=2&dp=2&pp=1&ep=0"));
    const noEpL0 = buildLayerTensorBlueprint(q30, noEpPlan, buildLayerGraph(q30.spec, 0), 0, 0);
    const expOp = noEpL0.ops.find((o) => o.id.endsWith(".mlp.experts"))!;
    expect(expOp.shardBadge).toBe("专家 ÷4");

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
    if (hy4) {
      const hy4Plan = resolveCatalogDeployPlan(hy4, new URLSearchParams());
      const hy4DraftIdx = hy4.spec.numLayers;
      const hy4Draft = buildLayerTensorBlueprint(
        hy4,
        hy4Plan,
        buildLayerGraph(hy4.spec, hy4DraftIdx),
        hy4DraftIdx,
        0,
      );
      expect(hy4Draft.draftTag).toBe("DFLY 草稿层");
    }
  });
});
