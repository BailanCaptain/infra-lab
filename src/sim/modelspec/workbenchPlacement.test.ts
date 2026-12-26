import { describe, expect, it } from "vitest";
import { S1_70K_BLOCKED_FIXTURE } from "../../../tests/fixtures/workbench-v25/goldenFixturesV25";
import { evaluateWorkbenchDeployment } from "../pareto/a3/workbenchTrace";
import { GIB } from "./deployCalculator";
import { formatExpertRangeTag, projectDeployment } from "./workbenchPlacement";

describe("projectDeployment (V25 Stage 01 Deployment Projection)", () => {
  it("matches S1_70K_BLOCKED_FIXTURE exact HBM byte conservation, KV admission, backbone, and TP16 folding", () => {
    const report = evaluateWorkbenchDeployment();
    const proj = projectDeployment(report, { selectedMemberId: "A01:R5", selectedLayerIndex: 33 });

    // Headline & capability
    expect(proj.topology).toBe("mixed");
    expect(proj.totalLogicalDevices).toBe(16);
    expect(proj.totalPhysicalCards).toBe(8);
    expect(proj.capabilityTier).toBe("blocked");
    expect(proj.headline).toBe("70,000 上下文差 99 块");
    expect(proj.headlineSecondary).toBe("1.124 GiB / Die");

    // Immutable backbone: Embedding -> L0-2 Dense -> L3-77 DSA + MoE -> LM Head + MTP x1 (structural-only)
    expect(proj.backboneSegments.map((s) => s.kind)).toEqual(["embedding", "dense", "moe", "lm-head", "mtp"]);
    const denseSeg = proj.backboneSegments[1]!;
    expect(denseSeg.layerRange).toEqual([0, 2]);
    expect(denseSeg.layerCount).toBe(3);
    expect(denseSeg.indexerLayers).toEqual([0, 1, 2]);

    const moeSeg = proj.backboneSegments[2]!;
    expect(moeSeg.layerRange).toEqual([3, 77]);
    expect(moeSeg.layerCount).toBe(75);
    expect(moeSeg.numAttentionHeads).toBe(64);
    expect(moeSeg.routedExperts).toBe(256);
    expect(moeSeg.activeExpertsPerToken).toBe(8);
    expect(moeSeg.sharedExperts).toBe(1);
    expect(moeSeg.indexerLayers.length).toBe(18); // 21 total full indexer layers minus L0..L2

    const mtpSeg = proj.backboneSegments[4]!;
    expect(mtpSeg.status).toBe("structural-only");
    expect(mtpSeg.layerCount).toBe(1);

    // TP16 isomorphic folding -> 1 single template x16, R5 -> Card 2 / Die 1
    expect(proj.shardTemplates.length).toBe(1);
    expect(proj.shardTemplates[0]!.memberCount).toBe(16);
    expect(proj.useAuditListMode).toBe(false);
    expect(proj.selectedMember?.rank).toBe(5);
    expect(proj.selectedMember?.card).toBe(2);
    expect(proj.selectedMember?.die).toBe(1);

    // Selected layer L33 projections: Q-A / KV-A replicated, Q-B / KV-B / O sharded, kv_b_proj FLOAT fallback
    const projs = proj.selectedMember!.projections;
    expect(projs.find((p) => p.role === "q_a_proj")?.shardKind).toBe("replicated");
    expect(projs.find((p) => p.role === "kv_a_proj_with_mqa")?.shardKind).toBe("replicated");
    expect(projs.find((p) => p.role === "q_b_proj")?.shardKind).toBe("column-sharded");
    const kvB = projs.find((p) => p.role === "kv_b_proj");
    expect(kvB?.shardKind).toBe("column-sharded");
    expect(kvB?.isFallbackFloat).toBe(true);
    expect(projs.find((p) => p.role === "o_proj")?.shardKind).toBe("row-sharded");
    expect(projs.find((p) => p.role === "experts.gate_up_proj")?.shardKind).toBe("column-sharded");
    expect(projs.find((p) => p.role === "shared_experts.gate_up_proj")?.shardKind).toBe("column-sharded");

    // HBM 64 GiB byte conservation exact match to S1_70K_BLOCKED_FIXTURE
    const hbm = proj.hbmBudget;
    expect(hbm.totalHbmBytes / GIB).toBeCloseTo(S1_70K_BLOCKED_FIXTURE.hbmPerDie.totalHbmGiB, 5);
    expect(hbm.requestedBudgetBytes / GIB).toBeCloseTo(
      S1_70K_BLOCKED_FIXTURE.hbmPerDie.requestedBudgetGiB,
      5,
    );
    expect(hbm.weightBytes / GIB).toBeCloseTo(S1_70K_BLOCKED_FIXTURE.hbmPerDie.weightGiB, 5);
    expect(hbm.runtimeBytes / GIB).toBeCloseTo(S1_70K_BLOCKED_FIXTURE.hbmPerDie.runtimeGiB, 5);
    expect(hbm.kvPoolBytes / GIB).toBeCloseTo(S1_70K_BLOCKED_FIXTURE.hbmPerDie.kvPoolGiB, 5);
    expect(hbm.unbudgetedBytes / GIB).toBeCloseTo(S1_70K_BLOCKED_FIXTURE.hbmPerDie.unbudgetedReserveGiB, 5);
    expect(hbm.postKvGraphBytes / GIB).toBeCloseTo(S1_70K_BLOCKED_FIXTURE.hbmPerDie.postKvGraphPointGiB, 5);
    expect(hbm.postKvExceedsUnbudgeted).toBe(false);
    expect(hbm.overflowBytes).toBe(0);
    expect(hbm.floatFallbackModuleCount).toBe(S1_70K_BLOCKED_FIXTURE.hbmPerDie.floatFallbackModuleCount);
    expect(hbm.floatFallbackExtraBytes).toBe(S1_70K_BLOCKED_FIXTURE.hbmPerDie.floatFallbackExtraBytes);

    // Byte conservation: sum of all non-overflow segments === totalHbmBytes (postKv is NOT added on top)
    const segmentSum = hbm.segments.reduce((acc, s) => acc + s.bytes, 0);
    expect(Math.abs(segmentSum - hbm.totalHbmBytes)).toBeLessThanOrEqual(4);
    expect(hbm.usableKvBytes).toBe(
      S1_70K_BLOCKED_FIXTURE.kvAdmission.usableBlocksPoint *
        S1_70K_BLOCKED_FIXTURE.kvAdmission.kvBytesPerBlock,
    );

    // KV Admission exact match to S1_70K_BLOCKED_FIXTURE
    const kv = proj.kvAdmission;
    expect(kv.blockSizeTokens).toBe(S1_70K_BLOCKED_FIXTURE.kvAdmission.blockSizeTokens);
    expect(kv.kvBytesPerBlock).toBe(S1_70K_BLOCKED_FIXTURE.kvAdmission.kvBytesPerBlock);
    expect(kv.usableBlocksPoint).toBe(S1_70K_BLOCKED_FIXTURE.kvAdmission.usableBlocksPoint);
    expect(kv.usableBlocksRange).toEqual(S1_70K_BLOCKED_FIXTURE.kvAdmission.usableBlocksRange);
    expect(kv.requiredBlocksForMaxLen).toBe(S1_70K_BLOCKED_FIXTURE.kvAdmission.requiredBlocksForMaxLen);
    expect(kv.deficitBlocks).toBe(S1_70K_BLOCKED_FIXTURE.kvAdmission.deficitBlocks);
    expect(kv.deficitBytes).toBe(S1_70K_BLOCKED_FIXTURE.kvAdmission.deficitBytes);
    expect(kv.longestJobTokens).toBe(S1_70K_BLOCKED_FIXTURE.kvAdmission.longestJobTokens);
    expect(kv.requiredBlocksForLongestJob).toBe(
      S1_70K_BLOCKED_FIXTURE.kvAdmission.requiredBlocksForLongestJob,
    );
    expect(kv.observedPeakBlocks).toBeNull();
  });

  it("respects ASCEND_RT_VISIBLE_DEVICES remapping for physical card/die addresses", () => {
    const reversed = Array.from({ length: 16 }, (_, i) => 15 - i);
    const report = evaluateWorkbenchDeployment({
      overrides: { visibleDevices: reversed, maxModelLen: 8192 },
    });
    const proj = projectDeployment(report, { selectedMemberId: "A01:R5" });
    // Rank 5 maps to device 10 -> Card 5 / Die 0
    expect(proj.selectedMember?.deviceIndex).toBe(10);
    expect(proj.selectedMember?.card).toBe(5);
    expect(proj.selectedMember?.die).toBe(0);
  });

  it("splits TP8·DP2 into two independent ×8 templates and surfaces tight-budget warning", () => {
    const report = evaluateWorkbenchDeployment({
      overrides: { tpSize: 8, dpSize: 2, ppSize: 1, maxModelLen: 8192 },
    });
    const proj = projectDeployment(report);

    expect(proj.shardTemplates.length).toBe(2);
    expect(proj.shardTemplates.map((t) => t.memberCount)).toEqual([8, 8]);
    expect(proj.kvAdmission.usableBlocksPoint).toBe(315);
    expect(proj.kvAdmission.usableBlocksRange).toEqual([26, 523]);
    expect(proj.kvAdmission.oomStatus).toBe("tight_budget_oom_risk");
    expect(proj.commBrackets.filter((b) => b.kind === "tp-allreduce").length).toBe(2);
    expect(proj.commBrackets.some((b) => b.kind === "dp-sync")).toBe(true);
  });

  it("switches EP16 to horizontal whole-expert sharding (R5 -> E080–095) and Dispatch/Combine bracket", () => {
    const report = evaluateWorkbenchDeployment({
      overrides: { tpSize: 16, dpSize: 1, ppSize: 1, enableEp: true, maxModelLen: 8192 },
    });
    const proj = projectDeployment(report, { selectedMemberId: "A01:R5", selectedLayerIndex: 33 });

    expect(proj.shardTemplates.length).toBe(1);
    expect(proj.selectedMember?.expertRange).toEqual([80, 96]);
    expect(formatExpertRangeTag(proj.selectedMember!.expertRange, 256)).toBe("E080–095");
    expect(proj.selectedMember?.projections.find((p) => p.role === "experts")?.shardKind).toBe(
      "expert-sharded",
    );
    expect(proj.commBrackets.some((b) => b.kind === "ep-dispatch-combine")).toBe(true);
  });

  it("exposes TP8·PP2 layer split (L0–38 | L39–77), P2P arrow, and honest q1Fit blocked capabilityTier", () => {
    const report = evaluateWorkbenchDeployment({
      overrides: { tpSize: 8, dpSize: 1, ppSize: 2, maxModelLen: 8192 },
    });
    const proj = projectDeployment(report);

    expect(proj.shardTemplates.length).toBe(2);
    const ranges = proj.shardTemplates.map((t) => t.layerRange).sort((a, b) => a[0] - b[0]);
    expect(ranges).toEqual([
      [0, 38],
      [39, 77],
    ]);
    expect(proj.commBrackets.some((b) => b.kind === "pp-p2p")).toBe(true);
    expect(proj.kvAdmission.usableBlocksPoint).toBe(761);
    expect(proj.capabilityTier).toBe("blocked");
    expect(proj.kvAdmission.oomStatus).toBe("blocked");
  });

  it("preserves 64 GiB boundary with explicit overflowBytes (never normalizing) on BF16 budget overflow", () => {
    const report = evaluateWorkbenchDeployment({
      overrides: { weightPrecision: "bf16", maxModelLen: 8192 },
    });
    const proj = projectDeployment(report);

    expect(proj.capabilityTier).toBe("blocked");
    expect(proj.hbmBudget.kvPoolBytes).toBe(0);
    expect(proj.hbmBudget.overflowBytes).toBeGreaterThan(0);
    expect(proj.hbmBudget.weightBytes + proj.hbmBudget.runtimeBytes).toBeGreaterThan(
      proj.hbmBudget.requestedBudgetBytes,
    );
    expect(proj.hbmBudget.segments.some((s) => s.kind === "overflow")).toBe(true);
    expect(proj.kvAdmission.usableBlocksPoint).toBe(0);
  });

  it("supports 2P1D disaggregated topology with shared backbone, P×2 / D×1 templates, and dual-pool HBM switching", () => {
    const report = evaluateWorkbenchDeployment({
      overrides: {
        topology: "pd",
        prefillInstances: 2,
        decodeInstances: 1,
        maxModelLen: 8192,
        maxNumSeqs: 4,
        decodeMaxNumSeqs: 4,
      },
    });
    const projP = projectDeployment(report, { selectedPool: "prefill" });
    const projD = projectDeployment(report, { selectedPool: "decode" });

    expect(projP.topology).toBe("pd");
    expect(projP.shardTemplates.length).toBe(2);
    expect(projP.shardTemplates.map((t) => t.pool)).toContain("prefill");
    expect(projP.shardTemplates.map((t) => t.pool)).toContain("decode");
    expect(projP.poolHbmBudgets.prefill).toBeDefined();
    expect(projP.poolHbmBudgets.decode).toBeDefined();
    expect(projP.hbmBudget.pool).toBe("prefill");
    expect(projD.hbmBudget.pool).toBe("decode");
    expect(projP.commBrackets.some((b) => b.kind === "pd-kv-pull")).toBe(true);
  });

  it("activates audit list mode (> 3 templates) with bottleneck pinned first and handles Dense-only models", () => {
    const dp4Report = evaluateWorkbenchDeployment({
      overrides: { tpSize: 4, dpSize: 4, ppSize: 1, maxModelLen: 8192 },
    });
    const dp4Proj = projectDeployment(dp4Report);
    expect(dp4Proj.shardTemplates.length).toBe(4);
    expect(dp4Proj.useAuditListMode).toBe(true);
    expect(dp4Proj.shardTemplates[0]!.isBottleneck).toBe(true);

    const denseReport = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      scriptText: "",
      overrides: { tpSize: 2, maxModelLen: 8192 },
    });
    const denseProj = projectDeployment(denseReport, { selectedLayerIndex: 0 });
    expect(denseProj.backboneSegments.map((s) => s.kind)).toEqual(["embedding", "dense", "lm-head"]);
    expect(denseProj.selectedMember?.projections.some((p) => p.columnGroup === "ffn")).toBe(true);
  });

  it("P1-11: separates tight-budget consent (EP16 / TP8·DP2) from clockless physics estimation and hard blockers", () => {
    // 1. EP16 at 70K is tight-budget (usable 780, range [271, 913], req 547) — has A3 clock, NOT clockless physics!
    const epTightReport = evaluateWorkbenchDeployment({
      overrides: { tpSize: 16, dpSize: 1, ppSize: 1, enableEp: true, maxModelLen: 70_000 },
    });
    const epTightProj = projectDeployment(epTightReport);
    expect(epTightProj.kvAdmission.oomStatus).toBe("tight_budget_oom_risk");
    expect(epTightProj.capabilityTier).not.toBe("physics");
    expect(epTightProj.capabilityTier).toBe("blocked");
    expect(epTightProj.capability?.kind).toBe("requiresConsent");
    expect(epTightProj.capabilityReason).toContain("tight-budget-consent");
    expect(epTightProj.issues.some((i) => i.code === "TIGHT_BUDGET_CONSENT_REQUIRED")).toBe(true);

    // Confirming tight-budget assumption promotes EP16 directly into conditional discrete-event sim
    const epConfirmedReport = evaluateWorkbenchDeployment({
      overrides: {
        tpSize: 16,
        dpSize: 1,
        ppSize: 1,
        enableEp: true,
        maxModelLen: 70_000,
        allowTightBudgetConditional: true,
      },
    });
    const epConfirmedProj = projectDeployment(epConfirmedReport);
    expect(epConfirmedProj.capabilityTier).toBe("sim");
    expect(epConfirmedProj.capability?.kind).toBe("sim");
    if (epConfirmedProj.capability?.kind === "sim") {
      expect(epConfirmedProj.capability.conditional).toBe(true);
    }

    // 2. TP8·DP2 tight-budget also requires consent (not physics) and enters conditional sim once accepted
    const dp2TightProj = projectDeployment(
      evaluateWorkbenchDeployment({ overrides: { tpSize: 8, dpSize: 2, ppSize: 1, maxModelLen: 8192 } }),
    );
    expect(dp2TightProj.capabilityTier).not.toBe("physics");
    expect(dp2TightProj.capability?.kind).toBe("requiresConsent");

    const dp2ConfirmedProj = projectDeployment(
      evaluateWorkbenchDeployment({
        overrides: {
          tpSize: 8,
          dpSize: 2,
          ppSize: 1,
          maxModelLen: 8192,
          allowTightBudgetConditional: true,
        },
      }),
    );
    expect(dp2ConfirmedProj.capabilityTier).toBe("sim");
    expect(dp2ConfirmedProj.capability?.kind).toBe("sim");

    // 3. TP8·PP2 hard q1Fit blocker stays hard blocked (never requiresConsent or physics)
    const pp2Proj = projectDeployment(
      evaluateWorkbenchDeployment({ overrides: { tpSize: 8, ppSize: 2, maxModelLen: 8192 } }),
    );
    expect(pp2Proj.capabilityTier).toBe("blocked");
    expect(pp2Proj.capability?.kind).toBe("blocked");

    // 4. Legal clock-unsupported deployment (legal PP>1 Dense model) honestly returns `physics`
    const densePp2Proj = projectDeployment(
      evaluateWorkbenchDeployment({
        model: { presetId: "qwen3-8b" },
        scriptText: "",
        overrides: { tpSize: 1, ppSize: 2, maxModelLen: 8192 },
      }),
    );
    expect(densePp2Proj.capabilityTier).toBe("physics");
    expect(densePp2Proj.capability?.kind).toBe("physics");
    expect(densePp2Proj.capabilityReason).toContain("unsupported-clock-physics");
    expect(densePp2Proj.issues.some((i) => i.code === "UNSUPPORTED_CLOCK_PHYSICS")).toBe(true);
  });

  it("P1-10 & P2-03: anchors prescriptions via baselineReport and builds per-instance comm brackets", () => {
    const reportA = evaluateWorkbenchDeployment();
    const reportB = evaluateWorkbenchDeployment({
      overrides: { gpuMemoryUtilization: 0.94, maxNumBatchedTokens: 2048 },
    });
    const projB = projectDeployment(reportB, { baselineReport: reportA });
    expect(projB.prescriptions[0]!.patch).toEqual({
      gpuMemoryUtilization: 0.94,
      maxNumBatchedTokens: 2048,
    });
    expect(projB.prescriptions[0]!.changeCount).toBe(2);
    expect(projB.prescriptions[0]!.changeSummary).toContain("已命中");

    // Multi-instance 2P1D includes brackets covering P02 members as well as P01
    const pdReport = evaluateWorkbenchDeployment({
      overrides: { topology: "pd", prefillInstances: 2, decodeInstances: 1, maxModelLen: 8192 },
    });
    const pdProj = projectDeployment(pdReport, { selectedMemberId: "P02:R0" });
    expect(pdProj.commBrackets.some((b) => b.kind === "tp-allreduce" && b.memberIds.includes("P02:R0"))).toBe(
      true,
    );
  });
});
