import { describe, expect, it } from "vitest";
import type { CompiledLayerSlice, CompiledStepOperation } from "../../../sim/pareto/a3/stepLayerClock";
import { parseHardwareDeployOverlayV2 } from "../../model/hardwareDeployOverlay";
import {
  applyKnobPatchToOverrides,
  buildClassifiedScriptParams,
  buildCleanPdChallengeOverrides,
  buildDeployInstancesViewModel,
  buildDeployPrescriptions,
  buildDeployVerdictViewModel,
  buildExperimentKnobs,
  buildLayerOperatorViewModel,
  buildLiveHardwareViewModel,
  buildLiveLinkageDeltaSummary,
  buildLiveQuickTrials,
  buildModelDisclosureSummary,
  buildNativeHardwareOverlayParams,
  buildOperatorOrthogonalGeometry,
  buildQueueAdmissionViewModel,
  buildTimelineViewModel,
  buildTokenWritebackSummary,
  compareWorkbenchRuns,
  computePeakWorkloadKvBlocks,
  describePdHoldBlockExplanation,
  evaluateWorkbenchDeployment,
  exportVerificationPlanMarkdown,
  findPdShowcaseFrame,
  findPdTransferShowcaseFrame,
  formatFocusBreadcrumb,
  formatRequestLivePhaseChinese,
  GLM52_BASELINE_SCRIPT,
  GLM52_CHALLENGE_ID,
  INITIAL_WORKBENCH_FOCUS_STACK,
  listWorkbenchModelPresets,
  localizeNonParticipationNotice,
  parseWorkbenchTrafficCsv,
  queryWorkbenchStageAt,
  resolveCandidateEditOutcome,
  resolveLayerSelectTransition,
  resolveOperatorSelectTransition,
  runWorkbenchSimulation,
  stepBackWorkbenchFocus,
  transitionWorkbenchFocus,
} from "./workbenchSimBridge";

describe("workbenchSimBridge V23 view-model adapter", () => {
  it("keeps the selected execution version when toggling short-request-first", () => {
    for (const version of ["v0.34.0", "main"] as const) {
      const patched = applyKnobPatchToOverrides({ version }, "shortRequestFirst", true);
      expect(patched).toMatchObject({ version, shortRequestFirst: { enabled: true } });
    }
  });

  it("maps Stage 1 GLM-5.2 70k context blocker (547 > 448), 78+1 MTP layer disclosure, and conserved 8x8 HBM cells (P1-01 & P2-08)", () => {
    const presets = listWorkbenchModelPresets();
    expect(presets.length).toBeGreaterThan(5);

    const dep = evaluateWorkbenchDeployment();
    const model = buildModelDisclosureSummary(dep);
    expect(model.displayName).toBe("GLM-5.2");
    expect(model.numLayers).toBe(78);
    expect(model.architectureSummary).toContain("+1 MTP 预测层");
    expect(model.precisionSummary).toContain("78 主干层 + 1 MTP 预测层");
    expect(model.unrecognizedFields).toContain("rope_interleave");

    const verdict = buildDeployVerdictViewModel(dep);
    expect(verdict.status).toBe("blocked");
    expect(verdict.recommendedFallbackLenTokens).toBe(8192);
    expect(verdict.primaryActionLabel).toContain("8,192");

    const instances = buildDeployInstancesViewModel(dep);
    expect(instances).toHaveLength(1);
    const inst = instances[0]!;
    expect(inst.ranks).toHaveLength(16);

    // P1-01: Two-tier HBM conservation `64.0 = 47.5 + 5.0 + 5.1 + 6.4`
    const mem = inst.memory;
    const round1 = (v: number) => Math.round(v * 10) / 10;
    expect(round1(mem.perRankCapacityGiB)).toBe(64.0);
    expect(round1(mem.weightGiB)).toBe(47.5);
    expect(round1(mem.runtimeGiB)).toBe(5.0);
    expect(round1(mem.kvBudgetGiB)).toBe(5.1);
    expect(round1(mem.unbudgetedReserveGiB ?? 0)).toBe(6.4);
    expect(
      +(
        round1(mem.weightGiB) +
        round1(mem.runtimeGiB) +
        round1(mem.kvBudgetGiB) +
        round1(mem.unbudgetedReserveGiB ?? 0)
      ).toFixed(1),
    ).toBe(64.0);

    // 64 physical cells strictly separate `system-reserve` (1 - u) from allocatable `kv-free`
    const grid = inst.ranks[0]!.memoryGrid64;
    const rawCells = dep.hardware.ranks[0]!.cells64;
    expect(grid).toHaveLength(64);
    const countByKind = (k: string) => grid.filter((c) => c.kind === k).length;
    expect(countByKind("system-reserve")).toBe(rawCells.filter((c) => c.dominantRole === "reserve").length);
    expect(countByKind("system-reserve")).toBe(6);
    expect(countByKind("kv-free")).toBe(rawCells.filter((c) => c.dominantRole === "kv").length);
    expect(
      countByKind("weight") + countByKind("runtime") + countByKind("kv-free") + countByKind("system-reserve"),
    ).toBe(64);

    const params = buildClassifiedScriptParams(dep);
    expect(params.some((p) => p.tier === "modeled")).toBe(true);
    expect(params.some((p) => p.tier === "checked-only")).toBe(true);
  });

  it("maps Stage 2 mixed 2.185 s bottleneck, proportional rulers, L33 2D section, and non-participant guard", async () => {
    const run = await runWorkbenchSimulation({
      scriptText: GLM52_BASELINE_SCRIPT,
      overrides: { maxModelLen: 8192 },
    });
    const snap = queryWorkbenchStageAt(run, 2185, { focusedReqId: 5 });

    const queue = buildQueueAdmissionViewModel(run, snap);
    expect(queue.counts.total).toBe(36);
    expect(queue.counts.queued).toBe(31);
    const tokRuler = queue.rulers.find((r) => r.resource === "tokens")!;
    expect(tokRuler.isLimiting).toBe(true);
    expect(tokRuler.used).toBe(8192);
    expect(tokRuler.capacity).toBe(8192);
    expect(tokRuler.blockedHeadDemand?.displayLabel).toBe("#06");
    expect(tokRuler.blockedHeadDemand?.requiredAmount).toBe(1536);

    const anatomyBlocked = buildLayerOperatorViewModel(run, snap, { kind: "request", requestId: "#06" });
    expect(anatomyBlocked.activeLayerIndex).toBe(33);
    expect(anatomyBlocked.focusedRequestInActiveBatch).toBe(false);
    expect(anatomyBlocked.nonParticipantExplanation?.headline).toContain("#06 未参与本批计算");
    expect(anatomyBlocked.nonParticipantExplanation?.detail).not.toContain("受阻原因：tokens");
    expect(anatomyBlocked.nonParticipantExplanation?.detail).toContain("Token 预算已满");
    const l33Ops = anatomyBlocked.activeLayerProfile?.operators ?? [];
    expect(l33Ops.length).toBeGreaterThan(0);

    // Only real attention kernels (`attention_core`) map to `"attention"` (`attention_linear` o_proj MUST be `"norm-proj"`!)
    const attentionKindOps = l33Ops.filter((op) => op.kind === "attention");
    expect(attentionKindOps).toHaveLength(1);
    expect(attentionKindOps[0]?.operatorId.endsWith("-attention_core")).toBe(true);
    const attnLinearOps = l33Ops.filter((op) => op.operatorId.endsWith("-attention_linear"));
    expect(attnLinearOps.length).toBeGreaterThan(0);
    for (const linOp of attnLinearOps) {
      expect(linOp.kind).toBe("norm-proj");
    }

    const inputQuantOps = l33Ops.filter((op) => op.operatorId.endsWith("-input_quant"));
    expect(inputQuantOps.length).toBeGreaterThan(0);
    for (const iq of inputQuantOps) {
      expect(iq.kind).toBe("norm-proj");
    }

    const moeExpertOps = l33Ops.filter((op) => op.kind === "moe-experts");
    expect(moeExpertOps.length).toBeGreaterThan(0);
    expect(moeExpertOps[0]?.geometry.moeRouting?.avgTokensPerSelectedExpert).toBe(256);

    const allReduceOp = l33Ops.find((op) => op.operatorId.endsWith("-collective_all_reduce"));
    expect(allReduceOp).toBeDefined();
    expect(allReduceOp?.geometry.collectiveComm?.payloadMiB).toBe(96);
    expect(allReduceOp?.geometry.collectiveComm?.payloadBytes).toBe(96 * 1024 * 1024);
    expect(allReduceOp?.geometry.inputShape).toEqual([8192, 6144]);

    // Attention sparse KV distinguishes allocated block capacity (97 * 128 = 12,416) from valid batch KV tokens
    const attnOp = l33Ops.find((op) => op.kind === "attention");
    expect(attnOp).toBeDefined();
    expect(attnOp?.geometry.attentionSpan?.allocatedBlockCapacityTokens).toBe(97 * 128);
    expect(attnOp?.geometry.attentionSpan?.totalCachedKvTokens).toBeLessThan(97 * 128);
    expect(attnOp?.costBasis.boundaryNote).toContain("12,416");

    const snapInBatch = queryWorkbenchStageAt(run, 2185, { focusedReqId: 2 });
    const anatomyInBatch = buildLayerOperatorViewModel(run, snapInBatch, {
      kind: "request",
      requestId: "#03",
    });
    expect(anatomyInBatch.focusedRequestInActiveBatch).toBe(true);
    expect(anatomyInBatch.nonParticipantExplanation).toBeNull();
  });

  it("maps Stage 2 A/B batch 8192->2048 sensitivity warning and P/D 2P1D 3.763 s idle-corridor retention", async () => {
    const baseOv = { maxModelLen: 8192, maxNumBatchedTokens: 8192 };
    const candOv = applyKnobPatchToOverrides(baseOv, "maxNumBatchedTokens", 2048);
    const baseRun = await runWorkbenchSimulation({ overrides: baseOv });
    const candRun = await runWorkbenchSimulation({ overrides: candOv });

    const knobs = buildExperimentKnobs(baseRun.deployment, candRun.deployment);
    expect(knobs.find((k) => k.id === "maxNumBatchedTokens")?.isDirty).toBe(true);

    const cmp = compareWorkbenchRuns(baseRun, candRun, { focusedReqId: 7 });
    const snap = queryWorkbenchStageAt(candRun, 2185, { focusedReqId: 7 });
    const tl = buildTimelineViewModel({
      displayedRun: candRun,
      snapshot: snap,
      focus: { kind: "request", requestId: "#08" },
      baselineRun: baseRun,
      candidateRun: candRun,
      comparison: cmp,
      activeAbTrack: "candidate",
    });
    expect(tl.abComparison).not.toBeNull();
    expect(tl.sensitivityWarning).toContain("599");
    expect(tl.sensitivityWarning).toContain("600");
    expect(tl.focusedRequestTrack?.baselineSegments?.length).toBeGreaterThan(0);

    // Timeline queue-peak pin follows active track (Candidate B = 33 waiting; Baseline A = 31 waiting)
    const candPeakPin = tl.eventPins.find((p) => p.kind === "queue-peak");
    expect(candPeakPin?.label).toBe("排队峰值 (B)");
    expect(candPeakPin?.detail).toContain("[候选 B]");
    expect(candPeakPin?.detail).toContain("33 条");

    const baseSnapAtPeak = queryWorkbenchStageAt(baseRun, 2185, { focusedReqId: 7 });
    const tlOnBaselineTrack = buildTimelineViewModel({
      displayedRun: baseRun,
      snapshot: baseSnapAtPeak,
      focus: { kind: "request", requestId: "#08" },
      baselineRun: baseRun,
      candidateRun: candRun,
      comparison: cmp,
      activeAbTrack: "baseline",
    });
    const basePeakPin = tlOnBaselineTrack.eventPins.find((p) => p.kind === "queue-peak");
    expect(basePeakPin?.label).toBe("排队峰值 (A)");
    expect(basePeakPin?.detail).toContain("[基准 A]");
    expect(basePeakPin?.detail).toContain("31 条");

    const md = exportVerificationPlanMarkdown({ baseRun, candidateRun: candRun, comparison: cmp });
    expect(md).toContain("599");

    // 2P1D default Proxy showcase check (even after dirty mixed-mode overrides like batch 2048 + shortRequestFirst!)
    const dirtyMixedOv = {
      maxModelLen: 8192,
      maxNumBatchedTokens: 2048,
      shortRequestFirst: { enabled: true, thresholdTokens: 1024, maxLongWaitMs: 0 },
    };
    const pdRun = await runWorkbenchSimulation({
      overrides: buildCleanPdChallengeOverrides("2P1D", dirtyMixedOv),
    });
    expect(pdRun.deployment.effectiveConfig.pdGatewayPolicy).toBe("round-robin-proxy");
    const holdFrame = findPdShowcaseFrame(pdRun)!;
    expect(holdFrame).not.toBeNull();
    expect(holdFrame.blockedReqId).toBe(16); // #17
    expect(holdFrame.gateInstanceId).toBe("D01");
    expect(holdFrame.gateReason).toBe("seq");
    expect(holdFrame.heldBlocksByInstance).toEqual({ P01: 192, P02: 222 });
    expect(holdFrame.usedByInstance).toEqual({ P01: 192, P02: 222, D01: 67 });
    const pdSnap = queryWorkbenchStageAt(pdRun, holdFrame.tMs, { focusedReqId: holdFrame.blockedReqId });
    const pdHw = buildLiveHardwareViewModel(pdRun, pdSnap, holdFrame.blockedReqId);
    expect(pdHw.mode).toBe("live-pd");
    expect(pdHw.pdLinks[0]?.status).toBe("idle");
    const srcInst = pdHw.instances.find((i) => i.instanceId === holdFrame.blockedSourceInstanceId)!;
    const blockedLabel = `#${String(holdFrame.blockedReqId + 1).padStart(2, "0")}`;
    const releaseLabel = `#${String(holdFrame.earliestReleaseReqId! + 1).padStart(2, "0")}`;
    const heldBlocked = srcInst.retainedPrefillKv?.find((item) => item.requestId === blockedLabel);
    expect(heldBlocked).toBeDefined();
    expect(heldBlocked?.earliestSlotReleaseReqId).toBe(releaseLabel);
    expect(heldBlocked?.earliestSlotReleaseMs).toBeCloseTo(holdFrame.tMs + holdFrame.earliestReleaseInMs!, 1);
    const d01 = pdHw.instances.find((i) => i.instanceId === "D01")!;
    expect(d01.sequenceSlots?.filter((s) => s.status === "occupied")).toHaveLength(4);
  });

  it("preserves small 1,024 B communication payloads and DP domain participant ranks without threshold inflation (P1-02)", () => {
    const dummyLayer = {
      layerIndex: 5,
      archKind: "DSA·MoE",
      attentionKind: "dsa",
      mlpKind: "moe",
      startOffsetMs: 0,
      endOffsetMs: 1,
      durationMs: 1,
      shareOfStepPct: 1,
      firstOpIndex: 0,
      endOpIndex: 1,
      familyTotalsMs: { proj: 0, index: 0, state: 0, att: 0, route: 0, up: 0, ffn: 0, comm: 1, out: 0 },
      operations: [],
    } satisfies CompiledLayerSlice;

    const smallCountExchangeOp: CompiledStepOperation = {
      opIndex: 3,
      layerIndex: 5,
      isVocabHead: false,
      family: "comm",
      stage: "communication",
      semanticOp: "collective_all_gather",
      operator: "HcclAllGather",
      title: "AllGather 集合汇集",
      basis: "estimate",
      startOffsetMs: 0.2,
      endOffsetMs: 0.25,
      durationMs: 0.05,
      shareOfLayerPct: 5,
      shareOfStepPct: 0.1,
      rows: 1024,
      dims: [2],
      payloadBytes: 1024,
      commDomain: "dp",
      participantRanks: 2,
      commPrimitive: "allGather",
      communication: {
        payloadBytes: 1024,
        domain: "dp",
        participantRanks: 2,
        primitive: "allGather",
      },
      callCount: 1,
      sharedLayerCount: 1,
      orderRank: 55,
      nthInFamily: 1,
      totalInFamily: 1,
      parallelism: { tpSize: 8, dpSize: 2, epWorldSize: 16, domain: "DP", participantRanks: 2 },
    };

    const geom = buildOperatorOrthogonalGeometry(smallCountExchangeOp, dummyLayer, 2048, 4096, 6144);
    expect(geom.collectiveComm).toBeDefined();
    expect(geom.collectiveComm?.parallelGroup).toBe("DP");
    expect(geom.collectiveComm?.participantRanks).toBe(2);
    expect(geom.collectiveComm?.primitive).toBe("AllGather");
    expect(geom.collectiveComm?.payloadBytes).toBe(1024);
    expect(geom.collectiveComm?.payloadLabel).toBe("1.00 KiB");
    // Must NEVER inflate 1,024 B into 2048 * 6144 * 2 = 24 MiB!
    expect(geom.collectiveComm?.payloadMiB).toBeCloseTo(1024 / (1024 * 1024), 8);
    expect(geom.partitionLabel).toContain("DP2");
    expect(geom.partitionLabel).toContain("1.00 KiB");
  });

  it("distinguishes non-slot P/D hold reasons (kv, state_slots, link-busy) without hardcoding slot fullness (P1-06)", async () => {
    expect(
      describePdHoldBlockExplanation({
        heldOnInstanceId: "P01",
        blockedByInstanceId: "D01",
        blockingReason: "kv",
        neededDecodeBlocks: 32,
      }),
    ).toContain("KV 块");
    expect(
      describePdHoldBlockExplanation({
        heldOnInstanceId: "P01",
        blockedByInstanceId: "D01",
        blockingReason: "kv",
        neededDecodeBlocks: 32,
      }),
    ).not.toContain("释放槽位");

    expect(
      describePdHoldBlockExplanation({
        heldOnInstanceId: "P01",
        blockedByInstanceId: "D01",
        blockingReason: "state_slots",
        neededDecodeBlocks: 12,
      }),
    ).toContain("状态槽");

    expect(
      describePdHoldBlockExplanation({
        heldOnInstanceId: "P01",
        blockedByInstanceId: "D01",
        blockingReason: "link-busy",
        neededDecodeBlocks: 12,
        reasonDetail: "跨池传输链路正由 #05 占用",
      }),
    ).toContain("跨池传输链路正由 #05 占用");

    // Verify synthetic snapshot with `blockingReason: "kv"` and `"link-busy"` in `buildLayerOperatorViewModel` & `buildQueueAdmissionViewModel`
    const pdRun = await runWorkbenchSimulation({
      overrides: buildCleanPdChallengeOverrides("2P1D"),
    });
    const holdFrame = findPdShowcaseFrame(pdRun)!;
    const focusId = holdFrame.blockedReqId;
    const focusLabel = `#${String(focusId + 1).padStart(2, "0")}`;
    const baseSnap = queryWorkbenchStageAt(pdRun, holdFrame.tMs, { focusedReqId: focusId });
    const kvBlockedSnap = {
      ...baseSnap,
      pdLink: baseSnap.pdLink
        ? {
            ...baseSnap.pdLink,
            heldQueue: baseSnap.pdLink.heldQueue.map((h) =>
              h.reqId === focusId
                ? {
                    ...h,
                    blockingReason: "kv" as const,
                    reasonMask: 2,
                    reasonDetail: `D01 可用 KV 块不足（已用 440/448 块，拉取 ${focusLabel} 需 13 块）`,
                  }
                : h,
            ),
          }
        : null,
      activeComputation: {
        ...baseSnap.activeComputation,
        nonParticipationNotice: `${focusLabel} 已在 ${holdFrame.blockedSourceInstanceId} 完成预填并押块留存，当前未参与任何算子计算；下方展示的是占用 D01 KV 块池的在算批次。`,
      },
    };

    const queueVm = buildQueueAdmissionViewModel(pdRun, kvBlockedSnap);
    const reqFocus = queueVm.requests.find((r) => r.requestId === focusLabel)!;
    expect(reqFocus.blockReason).toBe("pd-d-kv");
    expect(reqFocus.blockExplanation).toContain("KV 块不足");
    expect(reqFocus.blockExplanation).not.toContain("释放槽位");

    const anatomyVm = buildLayerOperatorViewModel(pdRun, kvBlockedSnap, {
      kind: "request",
      requestId: focusLabel,
    });
    expect(anatomyVm.nonParticipantExplanation?.focusedRequestStateSummary).toContain("KV 块");
    expect(anatomyVm.nonParticipantExplanation?.focusedRequestStateSummary).not.toContain("等待 D01 槽位");
    expect(anatomyVm.nonParticipantExplanation?.detail).toContain("KV 块池");

    // Verify 2P1D post-transfer `waiting-decode` phase never leaks raw English `waiting-decode`
    const waitingDecodeSnap = {
      ...baseSnap,
      pdLink: baseSnap.pdLink ? { ...baseSnap.pdLink, heldQueue: [] } : null,
      requests: baseSnap.requests.map((r) =>
        r.id === focusId
          ? {
              ...r,
              phase: "waiting-decode" as const,
              instanceId: "D01",
              waitedMs: 1.4,
            }
          : r,
      ),
      activeComputation: {
        ...baseSnap.activeComputation,
        nonParticipationNotice: `${focusLabel} 当前处于 waiting-decode 状态，未参与 D01 当前批次的层与算子计算。`,
      },
    };
    const waitingDecodeAnatomy = buildLayerOperatorViewModel(pdRun, waitingDecodeSnap, {
      kind: "request",
      requestId: focusLabel,
    });
    expect(waitingDecodeAnatomy.nonParticipantExplanation).not.toBeNull();
    expect(waitingDecodeAnatomy.nonParticipantExplanation?.focusedRequestStateSummary).toContain(
      "已抵达 D01 等待下一生成步入批",
    );
    expect(waitingDecodeAnatomy.nonParticipantExplanation?.focusedRequestStateSummary).not.toContain(
      "waiting-decode",
    );
    expect(waitingDecodeAnatomy.nonParticipantExplanation?.detail).toContain(
      "已传完 KV 抵达生成端、等待下一解码步组批",
    );
    expect(waitingDecodeAnatomy.nonParticipantExplanation?.detail).not.toContain("waiting-decode");
    expect(
      formatRequestLivePhaseChinese({
        ...baseSnap.requests[5]!,
        phase: "transferring",
      }),
    ).toBe("正在跨池链路传输 KV 缓存");
    expect(localizeNonParticipationNotice("#08 当前在 A01 门外排队（队序 #5，受阻原因：tokens）")).toContain(
      "受阻原因：本步 Token 预算已满",
    );
    expect(
      localizeNonParticipationNotice(
        "#24 当前在 A01 门外排队（队序 #1，受阻原因：evicted），尚未进入本步批次；",
      ),
    ).toContain("受阻原因：KV 显存触顶抢占逐出待重排");
    expect(
      localizeNonParticipationNotice("#24 当前在 A01 门外排队（队序 #1，受阻原因：evicted）"),
    ).not.toContain("evicted");
  });

  it("clears stale Candidate B on invalid config edit (P1-09) and decouples operator inspection from clockMs with hierarchical Esc stack (P2-05)", async () => {
    const baselineOverrides = { maxModelLen: 8192, maxNumBatchedTokens: 8192 };
    const modelInput = { presetId: GLM52_CHALLENGE_ID };

    // 1. Valid B (8,192 -> 2,048)
    const validCandOv = applyKnobPatchToOverrides(baselineOverrides, "maxNumBatchedTokens", 2048);
    const validOutcome = resolveCandidateEditOutcome({
      baselineOverrides,
      nextOverrides: validCandOv,
      modelInput,
      scriptText: GLM52_BASELINE_SCRIPT,
    });
    expect(validOutcome.kind).toBe("runnable");

    // 2a. Invalid B (tight budget risk at 70,000 context when batch=2,048) clears stale candidateRun
    const tightBlockedOv = applyKnobPatchToOverrides(validCandOv, "maxModelLen", 70000);
    const tightBlockedOutcome = resolveCandidateEditOutcome({
      baselineOverrides,
      nextOverrides: tightBlockedOv,
      modelInput,
      scriptText: GLM52_BASELINE_SCRIPT,
    });
    expect(tightBlockedOutcome.kind).toBe("blocked");
    if (tightBlockedOutcome.kind === "blocked") {
      expect(tightBlockedOutcome.candidateRun).toBeNull();
      expect(tightBlockedOutcome.activeAbTrack).toBe("baseline");
      expect(tightBlockedOutcome.candidateBlockNotice.severity).toBe("tight-risk");
      expect(tightBlockedOutcome.candidateBlockNotice.title).toContain("显存预算紧缺风险");
      expect(
        tightBlockedOutcome.candidateBlockNotice.confirmConditionalPatch?.allowTightBudgetConditional,
      ).toBe(true);
      expect(tightBlockedOutcome.candidateBlockNotice.headline.length).toBeGreaterThan(0);
    }

    // 2b. Invalid B (hard OOM / insufficient KV blocks when gpuMemoryUtilization drops to 0.80) clears stale candidateRun
    const oomCandOv = applyKnobPatchToOverrides(validCandOv, "gpuMemoryUtilization", 0.8);
    const blockedOutcome = resolveCandidateEditOutcome({
      baselineOverrides,
      nextOverrides: oomCandOv,
      modelInput,
      scriptText: GLM52_BASELINE_SCRIPT,
    });
    expect(blockedOutcome.kind).toBe("blocked");
    if (blockedOutcome.kind === "blocked") {
      expect(blockedOutcome.candidateRun).toBeNull();
      expect(blockedOutcome.activeAbTrack).toBe("baseline");
      expect(blockedOutcome.candidateBlockNotice.severity).toBe("blocked");
      expect(blockedOutcome.candidateBlockNotice.title).toContain("无法启动");
      expect(blockedOutcome.candidateBlockNotice.headline).toContain("无法启动");
    }

    // 3. Revert back to Baseline A
    const resetOutcome = resolveCandidateEditOutcome({
      baselineOverrides,
      nextOverrides: baselineOverrides,
      modelInput,
      scriptText: GLM52_BASELINE_SCRIPT,
    });
    expect(resetOutcome.kind).toBe("reset-to-baseline");
    if (resetOutcome.kind === "reset-to-baseline") {
      expect(resetOutcome.candidateRun).toBeNull();
      expect(resetOutcome.candidateBlockNotice).toBeNull();
    }

    // 4. P2-05: Follow #06 -> click active operator at 2,185 ms -> clockMs stays strictly 2,185 ms, Esc pops #06 -> Esc pops global
    const run = await runWorkbenchSimulation({
      scriptText: GLM52_BASELINE_SCRIPT,
      overrides: baselineOverrides,
    });
    const snap2185 = queryWorkbenchStageAt(run, 2185, { focusedReqId: 5 });

    const s0 = INITIAL_WORKBENCH_FOCUS_STACK;
    const sFollow06 = transitionWorkbenchFocus(s0, { kind: "request", requestId: "#06" });
    expect(sFollow06.focus).toEqual({ kind: "request", requestId: "#06" });
    expect(sFollow06.savedRequestFocus).toEqual({ kind: "request", requestId: "#06" });

    const opClick = resolveOperatorSelectTransition(sFollow06, 2185, "A01", 33, "L33-op5-attention_core");
    expect(opClick.nextClockMs).toBe(2185);
    expect(opClick.nextFocusStack.focus).toEqual({
      kind: "operator",
      instanceId: "A01",
      layerIndex: 33,
      operatorId: "L33-op5-attention_core",
    });
    expect(opClick.nextFocusStack.savedRequestFocus).toEqual({ kind: "request", requestId: "#06" });
    expect(
      formatFocusBreadcrumb(opClick.nextFocusStack.focus, opClick.nextFocusStack.savedRequestFocus),
    ).toBe("跟随 #06 ▸ A01 · L33 算子");

    // Non-participant guard for #06 remains visible while inspecting L33 operator
    const anatomyDuringOpFocus = buildLayerOperatorViewModel(
      run,
      snap2185,
      opClick.nextFocusStack.focus,
      null,
      opClick.nextFocusStack.savedRequestFocus,
    );
    expect(anatomyDuringOpFocus.focusedRequestId).toBe("#06");
    expect(anatomyDuringOpFocus.focusedRequestInActiveBatch).toBe(false);
    expect(anatomyDuringOpFocus.nonParticipantExplanation?.headline).toContain("#06 未参与本批计算");

    // Clicking active layer L33 keeps clockMs === 2185; clicking non-current layer L10 seeks to L10 window
    const sameLayerClick = resolveLayerSelectTransition(sFollow06, 2185, snap2185, "A01", 33);
    expect(sameLayerClick.nextClockMs).toBe(2185);
    const otherLayerClick = resolveLayerSelectTransition(sFollow06, 2185, snap2185, "A01", 10);
    expect(otherLayerClick.nextClockMs).not.toBe(2185);
    expect(otherLayerClick.nextClockMs).toBeLessThan(2185);

    // 1st Esc returns to following #06; 2nd Esc returns to global
    const afterFirstEsc = stepBackWorkbenchFocus(opClick.nextFocusStack);
    expect(afterFirstEsc.focus).toEqual({ kind: "request", requestId: "#06" });
    expect(afterFirstEsc.inspectedOperatorId).toBeNull();

    const afterSecondEsc = stepBackWorkbenchFocus(afterFirstEsc);
    expect(afterSecondEsc.focus).toEqual({ kind: "global" });
    expect(afterSecondEsc.savedRequestFocus).toBeNull();
  });

  it("closes V23.1.1 accounting contracts: 4.472s reserved D01 slot + 12/14 KV split, 0.00s eviction wait + rebuild tag, per-lane DP deficit, zero 跨卡 op titles, and script override audit", async () => {
    // 1. 2P1D mid-transfer showcase frame: focus request transferring KV on wire (source P blocks -> target D reserved blocks; D01 3 occupied + 1 reserved = 4/4)
    const pdRun = await runWorkbenchSimulation({
      overrides: buildCleanPdChallengeOverrides("2P1D"),
    });
    const xferFrame = findPdTransferShowcaseFrame(pdRun)!;
    expect(xferFrame).not.toBeNull();
    const xferLabel = `#${String(xferFrame.reqId + 1).padStart(2, "0")}`;
    const snapXfer = queryWorkbenchStageAt(pdRun, xferFrame.tMs, { focusedReqId: xferFrame.reqId });
    const pdHw = buildLiveHardwareViewModel(pdRun, snapXfer, xferFrame.reqId);
    const d01 = pdHw.instances.find((i) => i.instanceId === xferFrame.targetInstanceId)!;
    const occupiedSlots = d01.sequenceSlots?.filter((s) => s.status === "occupied") ?? [];
    const reservedSlots = d01.sequenceSlots?.filter((s) => s.status === "reserved") ?? [];
    expect(occupiedSlots).toHaveLength(3);
    expect(reservedSlots).toHaveLength(1);
    expect(reservedSlots[0]?.occupantRequestId).toBe(xferLabel);
    expect(reservedSlots[0]?.reservationPhase).toBe("transferring");
    expect(reservedSlots[0]?.kvBlocksHeld).toBe(xferFrame.targetBlocks);

    const pdQueue = buildQueueAdmissionViewModel(pdRun, snapXfer);
    const reqXfer = pdQueue.requests.find((r) => r.requestId === xferLabel)!;
    expect(reqXfer.status).toBe("kv-transferring");
    expect(reqXfer.kvBlocksHeld).toBe(xferFrame.sourceBlocks);
    expect(reqXfer.reservedDecodeKvBlocks).toBe(xferFrame.targetBlocks);
    expect(reqXfer.kvBlocksNeededNext).toBe(xferFrame.targetBlocks);

    // 2. Mixed preemption instant (~20.952 s): post-eviction wait is 0.00 s (not cumulative age ~19.61 s), and recovery preserves `isRebuilding`
    const mixedRun = await runWorkbenchSimulation({
      scriptText: GLM52_BASELINE_SCRIPT,
      overrides: { maxModelLen: 8192 },
    });
    const firstPreemptPin = mixedRun.eventPins.find((p) => p.kind === "first-preempt");
    expect(firstPreemptPin).toBeDefined();
    const preemptSnap = queryWorkbenchStageAt(mixedRun, firstPreemptPin!.clockMs, {
      ...(firstPreemptPin!.relatedReqId !== undefined ? { focusedReqId: firstPreemptPin!.relatedReqId } : {}),
    });
    const preemptQueue = buildQueueAdmissionViewModel(mixedRun, preemptSnap);
    const evictedReq = preemptQueue.requests.find((r) => r.status === "evicted");
    expect(evictedReq).toBeDefined();
    expect(evictedReq!.currentWaitDurationMs).toBeCloseTo(0, 3);
    expect(evictedReq!.totalResidentMs ?? 0).toBeGreaterThan(10000);

    const firstRebuildPin = mixedRun.eventPins.find((p) => p.kind === "first-rebuild");
    expect(firstRebuildPin).toBeDefined();
    if (firstRebuildPin) {
      const rebuildSnap = queryWorkbenchStageAt(mixedRun, firstRebuildPin.clockMs + 1);
      const rebuildQueue = buildQueueAdmissionViewModel(mixedRun, rebuildSnap);
      const rebuildingReq = rebuildQueue.requests.find((r) => r.isRebuilding === true);
      expect(rebuildingReq).toBeDefined();
      expect(rebuildingReq!.rebuildTargetTokens).toBe(
        rebuildingReq!.promptTokens + rebuildingReq!.generatedTokens,
      );
      expect(rebuildingReq!.rebuildTargetTokens).toBe(1537);
      expect(rebuildingReq!.currentStepTokens).toBe(1537);
    }

    // Also verify exact 20.990 s snapshot (`#24` `恢复重算 0/1,537` matching `A01 +1,537`)
    const snap20990 = queryWorkbenchStageAt(mixedRun, 20990, { focusedReqId: 23 });
    const queue20990 = buildQueueAdmissionViewModel(mixedRun, snap20990);
    const req24At20990 = queue20990.requests.find((r) => r.requestId === "#24")!;
    expect(req24At20990.isRebuilding).toBe(true);
    expect(req24At20990.prefilledTokens).toBe(0);
    expect(req24At20990.rebuildTargetTokens).toBe(1537);
    expect(req24At20990.currentStepTokens).toBe(1537);

    // 3. Script override audit (`--max-model-len`: script 70000 -> effective 8192) & per-DP-lane KV block capacity
    const overriddenParams = buildClassifiedScriptParams(mixedRun.deployment);
    const maxLenParam = overriddenParams.find((p) => p.rawFlagOrEnv === "--max-model-len");
    expect(maxLenParam?.isOverridden).toBe(true);
    expect(maxLenParam?.scriptValue).toBe(70000);
    expect(maxLenParam?.effectiveValue).toBe(8192);

    const dp2Dep = evaluateWorkbenchDeployment({
      scriptText: GLM52_BASELINE_SCRIPT,
      overrides: { tpSize: 8, dpSize: 2, enableEp: true, maxModelLen: 100000 },
    });
    const dp2Inst = buildDeployInstancesViewModel(dp2Dep)[0]!;
    expect(dp2Inst.memory.perDpLaneKvBlocks).toBe(dp2Dep.kvCapacity.usableBlocksPerDpLane);
    expect(dp2Inst.memory.totalKvBlocks).toBe(dp2Dep.kvCapacity.usableBlocksPerDpLane * 2);
    expect(dp2Inst.memory.singleFullContextRequiredBlocks).toBeGreaterThan(
      dp2Inst.memory.perDpLaneKvBlocks ?? 0,
    );

    // 3b. Live `DP=2` simulation: per-DP-lane `dpLaneUsedKvBlocks` & Rank `rk.dp` dynamic occupancy
    const dp2Jobs = parseWorkbenchTrafficCsv("arrival_ms,input_tokens,output_tokens\n0,4096,128\n5,512,32");
    const dp2LiveRun = await runWorkbenchSimulation({
      scriptText: GLM52_BASELINE_SCRIPT,
      jobs: dp2Jobs,
      overrides: { tpSize: 8, dpSize: 2, enableEp: true, maxModelLen: 8192 },
    });
    const dp2MidClock = Math.min(dp2LiveRun.metrics.elapsedMs * 0.4, 800);
    const dp2Snap = queryWorkbenchStageAt(dp2LiveRun, dp2MidClock);
    const dp2LiveHw = buildLiveHardwareViewModel(dp2LiveRun, dp2Snap, null);
    const dp2LiveInst = dp2LiveHw.instances[0]!;
    const rawLanes = dp2Snap.instances[0]!.dpLanes;
    expect(rawLanes).toHaveLength(2);
    expect(dp2LiveInst.memory.dpLaneUsedKvBlocks).toEqual(rawLanes.map((l) => l.usedBlocks));
    expect(dp2LiveInst.memory.dpLaneTotalKvBlocks).toEqual(rawLanes.map((l) => l.totalBlocks));
    const rankDp0 = dp2LiveInst.ranks.find((r) => r.dpGroup === 0)!;
    const rankDp1 = dp2LiveInst.ranks.find((r) => r.dpGroup === 1)!;
    expect(rankDp0.dpLaneUsedKvBlocks).toBe(rawLanes[0]!.usedBlocks);
    expect(rankDp1.dpLaneUsedKvBlocks).toBe(rawLanes[1]!.usedBlocks);
    expect(rawLanes[0]!.usedBlocks).toBeGreaterThan(rawLanes[1]!.usedBlocks);
    expect(rankDp0.kvUsedGiB).toBeGreaterThan(rankDp1.kvUsedGiB);

    // 4. Qwen3-30B-A3B (`1 卡 2 Die · TP2 · EP2`) collective operator labels have ZERO hardcoded "跨卡"
    const qwenRun = await runWorkbenchSimulation({
      model: { presetId: "qwen3-30b-a3b" },
      overrides: { maxModelLen: 8192 },
    });
    const qwenSnap = queryWorkbenchStageAt(qwenRun, qwenRun.recommendedInitialClockMs);
    const qwenAnatomy = buildLayerOperatorViewModel(qwenRun, qwenSnap, { kind: "global" });
    for (const op of qwenAnatomy.activeLayerProfile?.operators ?? []) {
      expect(op.label).not.toContain("跨卡");
    }
    const qwenCommStage = qwenAnatomy.stepAggregatedOperators?.find((s) => s.stageId === "comm-reduce");
    expect(qwenCommStage?.summary).toBe("TP2 同卡双 Die 集合归约");
  });

  it("builds Stage 01 5 deploy prescriptions, 795-block workload peak, and valid native 3D hardware overlay params", () => {
    const dep = evaluateWorkbenchDeployment({
      model: { presetId: GLM52_CHALLENGE_ID },
      scriptText: GLM52_BASELINE_SCRIPT,
      overrides: {},
    });
    expect(computePeakWorkloadKvBlocks(dep)).toBe(795);

    const prescriptions = buildDeployPrescriptions({
      modelInput: { presetId: GLM52_CHALLENGE_ID },
      scriptText: GLM52_BASELINE_SCRIPT,
      currentOverrides: {},
      currentDeployment: dep,
    });
    expect(prescriptions).toHaveLength(5);

    const pRaw = prescriptions.find((p) => p.id === "raw-baseline")!;
    expect(pRaw.isActive).toBe(true);
    expect(pRaw.launchable).toBe(false);
    expect(pRaw.resultingKvBlocks).toBe(448);
    expect(pRaw.requiredKvBlocks).toBe(547);
    expect(pRaw.detail).toContain("还差 99 块");

    const p8k = prescriptions.find((p) => p.id === "context-8192")!;
    expect(p8k.launchable).toBe(true);
    expect(p8k.riskStatus).toBe("ready");
    expect(p8k.requiresRiskOptIn).toBe(false);
    expect(p8k.resultingKvBlocks).toBe(448);
    expect(p8k.requiredKvBlocks).toBe(64);

    const p4kBatch = prescriptions.find((p) => p.id === "keep-context-batch-4096")!;
    expect(p4kBatch.launchable).toBe(false);
    expect(p4kBatch.riskStatus).toBe("tight-risk");
    expect(p4kBatch.requiresRiskOptIn).toBe(true);
    expect(p4kBatch.resultingKvBlocks).toBeGreaterThanOrEqual(547);
    expect(p4kBatch.requiredKvBlocks).toBe(547);

    const p94Util = prescriptions.find((p) => p.id === "keep-context-util-94")!;
    expect(p94Util.launchable).toBe(false);
    expect(p94Util.riskStatus).toBe("tight-risk");
    expect(p94Util.requiresRiskOptIn).toBe(true);
    expect(p94Util.resultingKvBlocks).toBe(673);
    expect(p94Util.requiredKvBlocks).toBe(547);

    const pPd = prescriptions.find((p) => p.id === "switch-pd-2p1d")!;
    expect(pPd.launchable).toBe(true);
    expect(pPd.label).toContain("3 台分池联合配置");
    expect(pPd.detail).toContain("448 / 547");

    const overlayStr = buildNativeHardwareOverlayParams(dep, {
      defaultLevel: "1",
      preserveParams: new URLSearchParams("fromPage=hf-model-anatomy"),
    });
    expect(overlayStr).not.toBeNull();
    const parsedParams = new URLSearchParams(overlayStr!);
    expect(parsedParams.get("model")).toBe("atlas-800i-a3");
    expect(parsedParams.get("level")).toBe("1");
    expect(parsedParams.get("studio")).toBeNull();
    expect(parsedParams.get("fromPage")).toBe("hf-model-anatomy");
    const decodedOverlay = parseHardwareDeployOverlayV2(parsedParams.get("deploy"));
    expect(decodedOverlay).not.toBeNull();
    expect(decodedOverlay?.mode).toBe("single");

    const pdDep = evaluateWorkbenchDeployment({
      model: { presetId: GLM52_CHALLENGE_ID },
      scriptText: GLM52_BASELINE_SCRIPT,
      overrides: pPd.overrides,
    });
    const pdOverlayStr = buildNativeHardwareOverlayParams(pdDep);
    const pdParams = new URLSearchParams(pdOverlayStr!);
    expect(pdParams.get("level")).toBe("pd-overview");
    expect(parseHardwareDeployOverlayV2(pdParams.get("deploy"))?.mode).toBe("pd");
  });

  it("builds fixed 5-stage anti-flicker step pipeline, closed-loop token writeback, quick trials, and linkage delta summary", async () => {
    const baseOv = { maxModelLen: 8192, maxNumBatchedTokens: 8192 };
    const candOv = applyKnobPatchToOverrides(baseOv, "maxNumBatchedTokens", 2048);
    const baseRun = await runWorkbenchSimulation({
      scriptText: GLM52_BASELINE_SCRIPT,
      overrides: baseOv,
    });
    const candRun = await runWorkbenchSimulation({
      scriptText: GLM52_BASELINE_SCRIPT,
      overrides: candOv,
    });

    // Sweep 3 clocks within Step 2 (1400 -> 2185 -> 3300 ms): stage keys stay fixed & monotonic!
    const clocks = [1400, 2185, 3300] as const;
    const progresses = clocks.map((t) => {
      const snap = queryWorkbenchStageAt(baseRun, t);
      const vm = buildLayerOperatorViewModel(baseRun, snap, { kind: "global" });
      expect(vm.stepAggregatedOperators?.map((s) => s.stageId)).toEqual([
        "norm-proj",
        "sparse-index",
        "attention",
        "moe-experts",
        "comm-reduce",
      ]);
      const shareSum = (vm.stepAggregatedOperators ?? []).reduce((acc, s) => acc + s.shareOfStep01, 0);
      expect(shareSum).toBeCloseTo(1.0, 5);
      return {
        stepProgress: vm.stepProgress01 ?? 0,
        attnDone:
          vm.stepAggregatedOperators?.find((s) => s.stageId === "attention")?.completedProgress01 ?? 0,
      };
    });
    expect(progresses[1]!.stepProgress).toBeGreaterThan(progresses[0]!.stepProgress);
    expect(progresses[2]!.stepProgress).toBeGreaterThan(progresses[1]!.stepProgress);
    expect(progresses[1]!.attnDone).toBeGreaterThan(progresses[0]!.attnDone);
    expect(progresses[2]!.attnDone).toBeGreaterThan(progresses[1]!.attnDone);

    // Token writeback closed-loop summary
    const snap2185 = queryWorkbenchStageAt(baseRun, 2185);
    const wb = buildTokenWritebackSummary(baseRun, snap2185);
    expect(wb.stepIndex).toBeGreaterThan(0);
    expect(wb.activeRecipientLabels).toEqual(["#01", "#02", "#03", "#04", "#05"]);
    expect(wb.decodeTokensEmitted).toBe(4);
    expect(wb.totalRequestsCount).toBe(36);

    // Quick trials + A/B linkage delta summary + ruler baseline capacities
    const trials = buildLiveQuickTrials({
      baselineRun: baseRun,
      currentDeployment: candRun.deployment,
      hasCandidateComparison: true,
      hasCandidateBlocker: false,
    });
    expect(trials.find((t) => t.id === "mixed-batch-2048")?.isActive).toBe(true);

    const cmp = compareWorkbenchRuns(baseRun, candRun);
    const deltaText = buildLiveLinkageDeltaSummary(baseRun, candRun, cmp);
    expect(deltaText).toContain("8,192→2,048 Tok");
    expect(deltaText).toContain("448→599 块 (+151)");
    expect(deltaText).toContain("1/4");
    expect(deltaText).toContain("+0.48%");

    const candSnap2185 = queryWorkbenchStageAt(candRun, 2185);
    const queueWithBase = buildQueueAdmissionViewModel(candRun, candSnap2185, baseRun, candRun, snap2185);
    const kvRuler = queueWithBase.rulers.find((r) => r.resource === "kv-blocks")!;
    expect(kvRuler.capacity).toBe(599);
    expect(kvRuler.baselineCapacity).toBe(448);
  });
});
