import { describe, expect, it } from "vitest";
import {
  GLM52_BASELINE_SCRIPT,
  GLM52_CHALLENGE_ID,
  GLM52_SYNTHETIC_JOBS,
  GLM52_SYNTHETIC_TRACE_CSV,
} from "../glm52ChallengePreset";
import { compileStepLayerClock } from "../stepLayerClock";
import {
  compareWorkbenchRuns,
  evaluateWorkbenchDeployment,
  exportVerificationPlanMarkdown,
  parseWorkbenchScript,
  parseWorkbenchTrafficCsv,
  queryWorkbenchStageAt,
  runWorkbenchSimulation,
} from "../workbenchTrace";

const GLM52_SYNTHETIC_JOBS_SHORT = GLM52_SYNTHETIC_JOBS.slice(0, 4);

describe("workbenchTrace V23 deterministic simulation engine", () => {
  it("① blocks GLM-5.2 70k context (547 > 448 KV blocks), discloses rope_interleave, maps 8x8 cells, and 3-tier classifies script params", () => {
    const dep = evaluateWorkbenchDeployment();
    expect(dep.model.id).toBe(GLM52_CHALLENGE_ID);
    expect(dep.model.unrecognizedFields).toContain("rope_interleave");
    expect(dep.canBoot).toBe(false);
    expect(dep.canSimulateLive).toBe(false);
    expect(dep.kvCapacity.blocksNeededForMaxModelLen).toBe(547);
    expect(dep.kvCapacity.usableBlocksPerDpLane).toBe(448);
    expect(dep.recommendedAction.kind).toBe("adjust-max-model-len");
    expect(dep.recommendedAction.patch?.maxModelLen).toBe(8192);

    expect(dep.hardware.ranks).toHaveLength(16);
    const rank0 = dep.hardware.ranks[0]!;
    expect(rank0.cells64).toHaveLength(64);
    const totalCellGiB = rank0.cells64.reduce(
      (sum, c) => sum + c.segments.reduce((s, seg) => s + seg.gib, 0),
      0,
    );
    expect(Math.abs(totalCellGiB - rank0.hbmGiB)).toBeLessThan(1e-6);

    const baselineAudit = parseWorkbenchScript(GLM52_BASELINE_SCRIPT);
    expect(baselineAudit.modeledParams.map((p) => p.name)).toEqual(
      expect.arrayContaining([
        "--tensor-parallel-size",
        "--max-model-len",
        "--gpu-memory-utilization",
        "--compilation-config.cudagraph_mode",
      ]),
    );
    expect(baselineAudit.checkedOnlyParams.map((p) => p.name)).toEqual(
      expect.arrayContaining(["--quantization", "--enable-prefix-caching", "ASCEND_RT_VISIBLE_DEVICES"]),
    );
    expect(baselineAudit.unmodeledParams).toHaveLength(0);

    const unmodeledScript = `export HCCL_BUFFSIZE=200\nexport VLLM_USE_V2_MODEL_RUNNER=1\n${GLM52_BASELINE_SCRIPT.replace("--no-enable-prefix-caching", "--enable-prefix-caching \\\n  --async-scheduling")}`;
    const customAudit = parseWorkbenchScript(unmodeledScript);
    expect(customAudit.modeledParams.map((p) => p.name)).toContain("HCCL_BUFFSIZE");
    expect(customAudit.checkedOnlyParams.map((p) => p.name)).toContain("VLLM_USE_V2_MODEL_RUNNER");
    expect(customAudit.unmodeledParams.map((p) => p.name)).toEqual(
      expect.arrayContaining(["--enable-prefix-caching", "--async-scheduling"]),
    );
    expect(customAudit.warnings.length).toBeGreaterThan(0);
  });

  it("② captures 8192/8192 token bottleneck at 2.185 s in mixed mode and enforces focusedRequestInActiveBatch guard", async () => {
    const run = await runWorkbenchSimulation({
      overrides: { maxModelLen: 8192 },
    });
    expect(run.recommendedInitialClockMs).toBe(2185);
    expect(run.metrics.throughputTokPerSec).toBeCloseTo(125.6, 1);
    expect(run.metrics.elapsedMs).toBeCloseTo(38597.98, 0);

    const snapBlocked = queryWorkbenchStageAt(run, 2185, { focusedReqId: 5 });
    expect(snapBlocked.population.waiting).toBe(31);
    expect(snapBlocked.population.runningTotal).toBe(5);
    expect(snapBlocked.admission.primaryBottleneck).toBe("tokens");
    expect(snapBlocked.admission.tokenRuler.used).toBe(8192);
    expect(snapBlocked.admission.tokenRuler.limit).toBe(8192);
    expect(snapBlocked.admission.tokenRuler.segments.map((s) => s.tokens)).toEqual([
      1, 1024, 3072, 512, 3583,
    ]);
    expect(snapBlocked.admission.tokenRuler.blockedHead).toEqual({
      reqId: 5,
      label: "#06",
      neededTokens: 1536,
      remainingBudget: 0,
    });
    expect(snapBlocked.activeComputation.currentLayer?.layerIndex).toBe(33);
    expect(snapBlocked.activeComputation.currentLayer?.archKind).toBe("DSA·MoE");
    expect(snapBlocked.activeComputation.focusedRequestInActiveBatch).toBe(false);
    expect(snapBlocked.activeComputation.nonParticipationNotice).toContain("#06");

    const snapInBatch = queryWorkbenchStageAt(run, 2185, { focusedReqId: 2 });
    expect(snapInBatch.activeComputation.focusedRequestInActiveBatch).toBe(true);
    expect(snapInBatch.activeComputation.nonParticipationNotice).toBeNull();
  });

  it("③ detects +0.48% global gain vs 26/36 slower local trade-off and 599->600 KV block sensitivity flip on batch 8192->2048", async () => {
    const baseRun = await runWorkbenchSimulation({
      overrides: { maxModelLen: 8192, maxNumBatchedTokens: 8192 },
    });
    const candRun = await runWorkbenchSimulation({
      overrides: { maxModelLen: 8192, maxNumBatchedTokens: 2048 },
    });

    expect(baseRun.deployment.kvCapacity.usableBlocksPerDpLane).toBe(448);
    expect(candRun.deployment.kvCapacity.usableBlocksPerDpLane).toBe(599);

    const cmp = compareWorkbenchRuns(baseRun, candRun, { focusedReqId: 7 });
    expect(cmp.metricsDelta.throughputDeltaPct).toBeCloseTo(0.482, 2);
    expect(cmp.requestOutcomes.slowerCount).toBe(26);
    expect(cmp.requestOutcomes.fasterCount).toBe(10);
    expect(cmp.requestOutcomes.conflictNotice).toContain("26");
    expect(cmp.focusedRequestDivergence?.label).toBe("#08");
    expect(cmp.focusedRequestDivergence?.endToEndDeltaMs).toBeGreaterThan(2900);

    expect(cmp.sensitivity.isSensitive).toBe(true);
    expect(cmp.sensitivity.throughputWithinNoiseBand).toBe(true);
    expect(cmp.sensitivity.kvBlockBoundaryFlip).toBe(true);
    expect(cmp.sensitivity.candidateBlocks).toBe(599);
    expect(cmp.sensitivity.probedPlusOneBlocks).toBe(600);
    expect(cmp.sensitivity.candidateElapsedDeltaMs).toBeLessThan(0);
    expect(cmp.sensitivity.plusOneElapsedDeltaMs).toBeGreaterThan(0);
    expect(cmp.sensitivity.warning).toContain("599");
    expect(cmp.sensitivity.warning).toContain("600");

    const md = exportVerificationPlanMarkdown({
      baseRun,
      candidateRun: candRun,
      comparison: cmp,
      focusedReqId: 7,
    });
    expect(md).toContain("maxNumBatchedTokens");
    expect(md).toContain("rope_interleave");
    expect(md).toContain("599");
    expect(md).toContain("600");
  });

  it("④ reorders waiting queue under v0.30.0 short-request-first policy (thresholdTokens=1024)", async () => {
    const baseRun = await runWorkbenchSimulation({
      overrides: { maxModelLen: 8192 },
    });
    const srfRun = await runWorkbenchSimulation({
      overrides: {
        maxModelLen: 8192,
        shortRequestFirst: { enabled: true, thresholdTokens: 1024, maxLongWaitMs: 0 },
      },
    });

    const step2Snap = queryWorkbenchStageAt(srfRun, 1200);
    expect(step2Snap.population.runningTotal).toBe(9);
    // Short requests (<= 1024 tokens: #02, #04, #08, #11, #13, #17) jump ahead of long requests (#03, #05)
    expect(step2Snap.instances[0]!.activeBatchReqIds).toEqual([0, 1, 3, 7, 10, 12, 16, 2, 4]);

    const cmp = compareWorkbenchRuns(baseRun, srfRun, { focusedReqId: 3 });
    expect(cmp.metricsDelta.throughputDeltaPct).toBeCloseTo(2.3, 1);
    expect(cmp.requestOutcomes.slowerCount).toBe(7);
    expect(cmp.globalFirstDivergence).not.toBeNull();
  });

  it("⑤ distinguishes P01 KV retention vs idle link vs D01 4/4 slot saturation at 3.763 s in 2P1D vs 1P2D", async () => {
    const run2P1D = await runWorkbenchSimulation({
      overrides: {
        topology: "pd",
        maxModelLen: 8192,
        maxNumSeqs: 4,
        prefillInstances: 2,
        decodeInstances: 1,
        payloadGiBps: 20,
      },
    });

    expect(run2P1D.metrics.throughputTokPerSec).toBeCloseTo(137.51, 1);
    expect(run2P1D.recommendedInitialClockMs).toBe(3763);
    const firstHoldPin = run2P1D.eventPins.find((p) => p.id === "pd-first-hold");
    expect(firstHoldPin?.clockMs).toBe(3054);
    expect(run2P1D.eventPins.some((p) => p.id === "pd-hold-peak" && p.clockMs > 10000)).toBe(true);
    const snap = queryWorkbenchStageAt(run2P1D, run2P1D.recommendedInitialClockMs, { focusedReqId: 5 });
    expect(snap.requests[5]!.phase).toBe("waiting-transfer");
    expect(snap.requests[5]!.instanceId).toBe("P01");
    expect(snap.pdLink?.state).toBe("idle");
    expect(snap.pdLink?.activeTransfer).toBeNull();

    const held06 = snap.pdLink?.heldQueue.find((h) => h.reqId === 5);
    expect(held06).toBeDefined();
    expect(held06?.heldOnInstanceId).toBe("P01");
    expect(held06?.blockedByInstanceId).toBe("D01");
    expect(held06?.blockingReason).toBe("seq");
    expect(held06?.occupyingReqIds).toEqual([0, 1, 2, 3]);
    expect(held06?.earliestReleaseReqId).toBe(0);
    expect(held06?.expectedReleaseMs).toBeCloseTo(4471.22, 1);

    const d01 = snap.instances.find((inst) => inst.instanceId === "D01")!;
    expect(d01.usedSeqs).toBe(4);
    expect(d01.maxSeqs).toBe(4);

    expect(snap.activeComputation.instanceId).toBe("D01");
    expect(snap.activeComputation.focusedRequestInActiveBatch).toBe(false);
    expect(snap.activeComputation.currentLayer?.layerIndex).toBe(44);
    expect(snap.activeComputation.currentLayer?.archKind).toBe("DSA·MoE");
    expect(snap.activeComputation.nonParticipationNotice).toContain("#06");
    expect(snap.activeComputation.nonParticipationNotice).toContain("#01");

    const run1P2D = await runWorkbenchSimulation({
      overrides: {
        topology: "pd",
        maxModelLen: 8192,
        maxNumSeqs: 4,
        prefillInstances: 1,
        decodeInstances: 2,
        payloadGiBps: 20,
      },
    });
    const cmpPd = compareWorkbenchRuns(run2P1D, run1P2D, { focusedReqId: 5 });
    expect(cmpPd.metricsDelta.throughputDeltaPct).toBeCloseTo(5.91, 1);
    expect(cmpPd.focusedRequestDivergence?.stageDeltasMs.waitTransfer).toBeLessThan(-1350);
    expect(cmpPd.focusedRequestDivergence?.stageDeltasMs.waitPrefill).toBeGreaterThan(2000);
    expect(cmpPd.focusedRequestDivergence?.endToEndDeltaMs).toBeCloseTo(1150, -1);
  });

  it("⑥ runs full deployment, simulation, stage query, and comparison on an unseen catalog model (qwen3-30b-a3b)", async () => {
    const customJobs = parseWorkbenchTrafficCsv(GLM52_SYNTHETIC_TRACE_CSV).slice(0, 12);
    const runA = await runWorkbenchSimulation({
      model: { presetId: "qwen3-30b-a3b" },
      jobs: customJobs,
      overrides: { maxNumBatchedTokens: 4096 },
    });
    expect(runA.deployment.canSimulateLive).toBe(true);
    expect(runA.metrics.throughputTokPerSec).toBeGreaterThan(50);

    const midSnap = queryWorkbenchStageAt(runA, runA.recommendedInitialClockMs, { focusedReqId: 0 });
    expect(midSnap.population.total).toBe(12);
    expect(midSnap.instances[0]!.instanceId).toBe("A01");

    const runB = await runWorkbenchSimulation({
      model: { presetId: "qwen3-30b-a3b" },
      jobs: customJobs,
      overrides: { maxNumBatchedTokens: 2048 },
    });
    const cmp = compareWorkbenchRuns(runA, runB, { focusedReqId: 0 });
    expect(cmp.requestOutcomes.total).toBe(12);
  });

  it("⑦ enforces step layer clock conservation (< 1e-6 ms) and zero drift across forward/backward timeline scrubbing", async () => {
    const mixedRun = await runWorkbenchSimulation({ overrides: { maxModelLen: 8192 } });
    for (const frame of mixedRun._internal.mixedInstances[0]!.frames) {
      const plan = mixedRun.deployment.primaryPlan;
      const compiled = compileStepLayerClock(frame.criticalCost.charges, plan.spec.numLayers, {
        spec: plan.spec,
        tpSize: plan.inputSummary.tpSize,
        dpSize: plan.inputSummary.dpSize,
        enableEp: plan.inputSummary.enableEp,
        stepDurationMs: frame.criticalCost.ms,
      });
      expect(compiled.conservationErrorMs).toBeLessThan(1e-6);
      const opSum = compiled.operations.reduce((s, op) => s + op.durationMs, 0);
      expect(Math.abs(opSum - (frame.endMs - frame.startMs))).toBeLessThan(1e-6);
    }

    const firstAt2185 = queryWorkbenchStageAt(mixedRun, 2185, { focusedReqId: 5 });
    queryWorkbenchStageAt(mixedRun, 0, { focusedReqId: 0 });
    queryWorkbenchStageAt(mixedRun, 19500.4, { focusedReqId: 18 });
    queryWorkbenchStageAt(mixedRun, mixedRun.metrics.elapsedMs, { focusedReqId: 35 });
    queryWorkbenchStageAt(mixedRun, 412.75, { focusedReqId: 1 });
    const secondAt2185 = queryWorkbenchStageAt(mixedRun, 2185, { focusedReqId: 5 });

    expect(secondAt2185).toEqual(firstAt2185);
  });

  it("⑧ [V23.1 P1-02 & P1-04] attaches explicit communication payloadBytes/commDomain/participantRanks and preserves true causal execution order (Dispatch -> Experts -> Combine)", async () => {
    // 1. GLM-5.2 with EP enabled (TP=16, EP=16): check small metadata AllGather vs AllToAllV vs TP AllReduce & causal order
    const epRun = await runWorkbenchSimulation({
      jobs: GLM52_SYNTHETIC_JOBS_SHORT,
      overrides: { maxModelLen: 8192, enableEp: true },
    });
    const snapEp = queryWorkbenchStageAt(epRun, 10);
    const moeLayer = snapEp.activeComputation.compiledClock!.layers[3]!;
    const ops = moeLayer.operations;

    const findIdx = (pred: (op: (typeof ops)[number]) => boolean) => ops.findIndex(pred);
    const idxAttnCore = findIdx((o) => o.semanticOp === "attention_core");
    const idxAttnOutProj = findIdx(
      (o) => o.opPhase === "attn_out_proj" && o.semanticOp === "attention_linear",
    );
    const idxAttnOutComm = findIdx((o) => o.opPhase === "attn_out");
    const idxRouterTopk = findIdx((o) => o.semanticOp === "router_topk");
    const idxMoeDispatch = findIdx((o) => o.opPhase === "moe_dispatch");
    const idxExpertUp = findIdx((o) => o.semanticOp === "expert_gate_up");
    const idxExpertDown = findIdx((o) => o.semanticOp === "expert_down");
    const idxMoeCombine = findIdx((o) => o.opPhase === "moe_combine");
    const idxWeightedCombine = findIdx((o) => o.semanticOp === "route_weighted_combine");
    const idxFfnOutComm = findIdx((o) => o.opPhase === "ffn_out");

    expect(idxAttnCore).toBeGreaterThan(0);
    expect(idxAttnOutProj).toBeGreaterThan(idxAttnCore);
    expect(idxAttnOutComm).toBeGreaterThan(idxAttnOutProj);
    expect(idxRouterTopk).toBeGreaterThan(idxAttnOutComm);
    expect(idxMoeDispatch).toBeGreaterThan(idxRouterTopk);
    expect(idxExpertUp).toBeGreaterThan(idxMoeDispatch);
    expect(idxExpertDown).toBeGreaterThan(idxExpertUp);
    expect(idxMoeCombine).toBeGreaterThan(idxExpertDown);
    if (idxWeightedCombine >= 0) {
      expect(idxWeightedCombine).toBeGreaterThan(idxMoeCombine);
    }
    expect(idxFfnOutComm).toBeGreaterThan(idxMoeCombine);

    // Explicit communication bytes/domain/ranks without heuristic guessing
    const attnAllReduce = ops[idxAttnOutComm]!;
    expect(attnAllReduce.communication).toMatchObject({
      domain: "tp",
      participantRanks: 16,
      primitive: "allReduce",
      payloadBytes: 4096 * 6144 * 2,
    });
    const expertCountGather = ops.find(
      (o) => o.opPhase === "moe_dispatch" && o.commPrimitive === "allGather",
    );
    if (expertCountGather) {
      // 4 * slots(16) * ep(16) = 1024 B, never inflated to full hidden state!
      expect(expertCountGather.payloadBytes).toBe(1024);
      expect(expertCountGather.commDomain).toBe("ep");
      expect(expertCountGather.participantRanks).toBe(16);
    }

    // 2. DP=2 without EP on Qwen3-30B-A3B (TP=4, DP=2, enableEp=false): DP collectives report commDomain='dp', participantRanks=2
    const dpRun = await runWorkbenchSimulation({
      model: { presetId: "qwen3-30b-a3b" },
      jobs: GLM52_SYNTHETIC_JOBS_SHORT,
      overrides: { maxModelLen: 8192, tpSize: 4, dpSize: 2, enableEp: false },
    });
    const dpClock = queryWorkbenchStageAt(dpRun, 10).activeComputation.compiledClock!;
    const dpOps = dpClock.layers[0]!.operations;
    const dpGather = dpOps.find((o) => o.commDomain === "dp" && o.commPrimitive === "allGather");
    expect(dpGather).toBeDefined();
    expect(dpGather?.participantRanks).toBe(2);
    expect(dpGather?.parallelism.domain).toBe("DP");
  });

  it("⑨ [V23.1 P1-06, P1-07 & P1-08] validates --dtype classification, P/D KV-insufficient & link-busy explanations, and reproducible degraded/not-probed Markdown plans", async () => {
    // P1-07: --dtype & invalid value audit
    const dtypeBf16 = parseWorkbenchScript("vllm serve /models/m --dtype bfloat16");
    expect(dtypeBf16.modeledParams.some((p) => p.name === "--dtype")).toBe(true);
    expect(dtypeBf16.extractedOverrides.activationDtype).toBe("bfloat16");

    const dtypeAuto = parseWorkbenchScript("vllm serve /models/m --dtype auto");
    expect(dtypeAuto.checkedOnlyParams.some((p) => p.name === "--dtype")).toBe(true);
    expect(dtypeAuto.extractedOverrides.activationDtype).toBeUndefined();

    const dtypeBad = parseWorkbenchScript(
      "vllm serve /models/m --dtype fp8 --kv-cache-dtype fp8_e4m3 --gpu-memory-utilization 1.5",
    );
    expect(dtypeBad.modeledParams).toHaveLength(0);
    expect(dtypeBad.unmodeledParams.map((p) => p.name)).toEqual([
      "--dtype",
      "--kv-cache-dtype",
      "--gpu-memory-utilization",
    ]);
    expect(dtypeBad.extractedOverrides.activationDtype).toBeUndefined();
    expect(dtypeBad.warnings.length).toBeGreaterThan(0);

    // P1-06: P/D non-slot hold explanations (KV-block insufficient & link-busy at normal u=0.90 where 8 * 60 = 480 > 448 blocks while 7/64 seqs free!)
    const kvTightPd = await runWorkbenchSimulation({
      jobs: Array.from({ length: 8 }, (_, i) => ({
        arrivalMs: i * 10,
        input: 6144,
        output: 1536,
      })),
      overrides: {
        topology: "pd",
        maxModelLen: 8192,
        maxNumSeqs: 64,
        prefillInstances: 2,
        decodeInstances: 1,
        payloadGiBps: 1,
      },
    });
    // Find a link-busy timestamp while request 0 or 1 is actively transferring and a peer is waiting
    const xferReq = kvTightPd.requests.find(
      (r) =>
        r.networkStartMs !== undefined &&
        r.networkEndMs !== undefined &&
        kvTightPd.requests.some(
          (other) =>
            other.id !== r.id &&
            other.prefillEndMs < r.networkEndMs! - 1 &&
            (other.networkStartMs ?? 0) >= r.networkEndMs! - 1e-6,
        ),
    );
    expect(xferReq).toBeDefined();
    const linkBusyClock = (xferReq!.networkStartMs! + xferReq!.networkEndMs!) / 2;
    const waitingPeer = kvTightPd.requests.find(
      (other) =>
        other.id !== xferReq!.id &&
        other.prefillEndMs <= linkBusyClock &&
        (other.networkStartMs ?? 0) > linkBusyClock,
    )!;
    const linkSnap = queryWorkbenchStageAt(kvTightPd, linkBusyClock, { focusedReqId: waitingPeer.id });
    expect(linkSnap.pdLink?.state).toBe("transferring");
    const heldOnLink = linkSnap.pdLink?.heldQueue.find((h) => h.reqId === waitingPeer.id);
    expect(heldOnLink?.blockingReason).toBe("link-busy");
    expect(linkSnap.activeComputation.nonParticipationNotice).toContain("跨池传输链路");
    expect(linkSnap.activeComputation.nonParticipationNotice).not.toContain("占满 D01 序列槽位");

    // Check KV-block hold on D01 when maxNumSeqs=64 has plenty of slots
    const kvHoldSpan = kvTightPd._internal.pdHolds.find(
      (h) => h.pool === "D" && h.endMs - h.startMs > 5 && h.lanes[0]?.primaryReason === "kv",
    );
    expect(kvHoldSpan).toBeDefined();
    const kvHoldClock = (kvHoldSpan!.startMs + kvHoldSpan!.endMs) / 2;
    const kvHoldSnap = queryWorkbenchStageAt(kvTightPd, kvHoldClock, {
      focusedReqId: kvHoldSpan!.headReqId,
    });
    expect(kvHoldSnap.admission.primaryBottleneck).toBe("kv");
    expect(kvHoldSnap.activeComputation.nonParticipationNotice).toContain("KV 块");
    expect(kvHoldSnap.activeComputation.nonParticipationNotice).not.toContain("占满 D01 序列槽位");

    // P1-08: Degraded candidate Markdown on 12-request Qwen3-30B-A3B & not-probed P/D Markdown
    const jobs12 = parseWorkbenchTrafficCsv(GLM52_SYNTHETIC_TRACE_CSV).slice(0, 12);
    const qwenBase = await runWorkbenchSimulation({
      model: { presetId: "qwen3-30b-a3b" },
      jobs: jobs12,
      overrides: { maxNumBatchedTokens: 8192 },
    });
    const qwenDegraded = await runWorkbenchSimulation({
      model: { presetId: "qwen3-30b-a3b" },
      jobs: jobs12,
      overrides: { maxNumBatchedTokens: 2048 },
    });
    const qwenCmp = compareWorkbenchRuns(qwenBase, qwenDegraded);
    expect(qwenCmp.sensitivity.status).toBe("degraded");
    const qwenMd = exportVerificationPlanMarkdown({
      baseRun: qwenBase,
      candidateRun: qwenDegraded,
      comparison: qwenCmp,
    });
    expect(qwenMd).toContain("12 条");
    expect(qwenMd).not.toContain("36 条");
    expect(qwenMd).toContain("候选方案整体退化，不建议采用");
    expect(qwenMd).not.toContain("收益超出块边界单步抖动带");
    expect(qwenMd).toContain("arrivalMs,input,output");
  });

  it("⑩ [V23.1.1] validates topology-neutral collective titles, 4.472 s P/D reserved transferring slot & 12 vs 14 KV split, 0.00 s preemption eviction wait + rebuild identity, multi-D/multi-DP attribution, script override audit, and 100-request lossless CSV round-trip", async () => {
    // 1. Topology-neutral operator titles: zero hardcoded "跨卡" on 1-card 2-Die Qwen3-30B-A3B
    const qwen2DieRun = await runWorkbenchSimulation({
      model: { presetId: "qwen3-30b-a3b" },
      jobs: GLM52_SYNTHETIC_JOBS_SHORT,
      overrides: { tpSize: 2, dpSize: 1, maxModelLen: 8192 },
    });
    const qwenOps = queryWorkbenchStageAt(qwen2DieRun, 5).activeComputation.compiledClock!.operations;
    expect(qwenOps.length).toBeGreaterThan(0);
    for (const op of qwenOps) {
      expect(op.title).not.toContain("跨卡");
    }
    expect(qwenOps.some((o) => o.title === "AllReduce 集合归约")).toBe(true);

    // 2. 4.472 s on 2P1D (maxNumSeqs=4): D01 4/4 (3 active + 1 reserved transferring #06) & P12 vs D14 block separation
    const run2P1D = await runWorkbenchSimulation({
      overrides: {
        topology: "pd",
        maxModelLen: 8192,
        maxNumSeqs: 4,
        prefillInstances: 2,
        decodeInstances: 1,
        payloadGiBps: 20,
      },
    });
    const xferSnap = queryWorkbenchStageAt(run2P1D, 4472, { focusedReqId: 5 });
    const req06 = xferSnap.requests[5]!;
    expect(req06.phase).toBe("transferring");
    expect(req06.kvBlocksAllocated).toBe(12); // P-side wire blocks, NEVER 12 + 14 = 26!
    expect(req06.sourceKvBlocks).toBe(12);
    expect(req06.targetReservedKvBlocks).toBe(14);
    expect(req06.targetInstanceId).toBe("D01");
    expect(xferSnap.pdLink?.state).toBe("transferring");
    expect(xferSnap.pdLink?.activeTransfer?.sourceBlocks).toBe(12);
    expect(xferSnap.pdLink?.activeTransfer?.targetReservedBlocks).toBe(14);
    expect(xferSnap.pdLink?.activeTransfer?.payloadMiB).toBeCloseTo(139.5, 1);

    const d01At4472 = xferSnap.instances.find((i) => i.instanceId === "D01")!;
    expect(d01At4472.usedSeqs).toBe(4);
    expect(d01At4472.maxSeqs).toBe(4);
    expect(d01At4472.usedBlocks).toBe(55);
    expect(d01At4472.activeBatchReqIds).toEqual([1, 2, 3]);
    expect(d01At4472.reservedTransferringReqIds).toEqual([5]);
    expect(d01At4472.slotOccupants).toHaveLength(4);
    expect(d01At4472.slotOccupants.filter((s) => s.state === "active")).toHaveLength(3);
    expect(d01At4472.slotOccupants[3]).toMatchObject({
      reqId: 5,
      label: "#06",
      state: "reserved-transferring",
    });

    // 3. First KV preemption eviction wait (evictedWaitMs === 0 at eviction instant, separated from totalResidentMs) & rebuild identity
    const preemptRun = await runWorkbenchSimulation({
      jobs: Array.from({ length: 28 }, (_, i) => ({
        arrivalMs: i * 50,
        input: 1536,
        output: 640,
      })),
      overrides: {
        maxModelLen: 8192,
        gpuMemoryUtilization: 0.86,
        allowTightBudgetConditional: true,
      },
    });
    const firstPreemptPin = preemptRun.eventPins.find((p) => p.kind === "first-preempt");
    const firstRebuildPin = preemptRun.eventPins.find((p) => p.kind === "first-rebuild");
    expect(firstPreemptPin).toBeDefined();
    expect(firstRebuildPin).toBeDefined();

    const evictedId = firstPreemptPin!.relatedReqId!;
    const snapAtPreempt = queryWorkbenchStageAt(preemptRun, firstPreemptPin!.clockMs, {
      focusedReqId: evictedId,
    });
    const evictedSnap = snapAtPreempt.requests[evictedId]!;
    expect(evictedSnap.wasPreempted).toBe(true);
    expect(evictedSnap.evictedAtMs).toBeCloseTo(firstPreemptPin!.clockMs, 5);
    expect(evictedSnap.evictedWaitMs).toBeCloseTo(0, 5);
    expect(evictedSnap.waitedMs).toBeCloseTo(0, 5);
    expect(evictedSnap.totalResidentMs).toBeGreaterThan(1000);

    const rebId = firstRebuildPin!.relatedReqId!;
    const snapAtRebuild = queryWorkbenchStageAt(preemptRun, firstRebuildPin!.clockMs + 0.5, {
      focusedReqId: rebId,
    });
    const rebSnap = snapAtRebuild.requests[rebId]!;
    expect(rebSnap.phase).toBe("rebuild");
    expect(rebSnap.isRebuilding).toBe(true);
    expect(rebSnap.rebuildElapsedMs).toBeCloseTo(0.5, 3);
    expect(rebSnap.rebuildTargetTokens).toBeGreaterThan(rebSnap.inputTokens);

    // 4. Multi-DP single-lane deficit (639 < 782 < 639 * 2 = 1278!) & 1P2D heterogeneous multi-D attribution
    const dp2BlockedDep = evaluateWorkbenchDeployment({
      overrides: { tpSize: 8, dpSize: 2, enableEp: true, maxModelLen: 100000 },
    });
    expect(dp2BlockedDep.canBoot).toBe(false);
    expect(dp2BlockedDep.blockerKind).toBe("boot-single-seq-kv");
    expect(dp2BlockedDep.kvCapacity.usableBlocksPerDpLane).toBe(639);
    expect(dp2BlockedDep.kvCapacity.blocksNeededForMaxModelLen).toBe(782);
    // Crucial: 639 * 2 = 1278 > 782, yet single-lane deficit MUST still be 782 - 639 = 143 (never 0!)
    expect(dp2BlockedDep.kvCapacity.singleSeqBlockDeficit).toBe(143);
    expect(dp2BlockedDep.kvCapacity.singleSeqByteDeficit).toBe(
      143 * dp2BlockedDep.kvCapacity.kvBytesPerBlock,
    );

    // Construct 1P2D where D01 fills 8/8 slots (seqFull, 136/448 blocks) with long outputs while D02 fills 441/448 KV blocks (kvShort at 7/8 slots) and unlocks first!
    const heteroJobs = Array.from(
      { length: 16 },
      (_, i) =>
        i === 15
          ? { arrivalMs: 15, input: 2048, output: 128 } // #16 needs 17 blocks -> D01 is 8/8 seqFull, D02 is 441+17=458>448 kvShort!
          : i % 2 === 0
            ? { arrivalMs: i, input: 128, output: 2000 } // -> D01 (long decode)
            : { arrivalMs: i, input: 7168, output: 800 }, // -> D02 (63 blocks each * 7 = 441/448 blocks, 7/8 slots, finishes earlier!)
    );
    const hetero1P2D = await runWorkbenchSimulation({
      jobs: heteroJobs,
      overrides: {
        topology: "pd",
        maxModelLen: 8192,
        maxNumSeqs: 8,
        prefillInstances: 1,
        decodeInstances: 2,
        payloadGiBps: 50,
      },
    });
    const heteroHold = hetero1P2D._internal.pdHolds.find((h) => h.pool === "D" && h.headReqId === 15);
    expect(heteroHold).toBeDefined();
    expect(heteroHold!.laneDiagnostics).toHaveLength(2);
    const diagD01 = heteroHold!.laneDiagnostics.find((d) => d.instanceId === "D01")!;
    const diagD02 = heteroHold!.laneDiagnostics.find((d) => d.instanceId === "D02")!;
    expect(diagD01.blockingReason).toBe("seq");
    expect(diagD01.usedSeqs).toBe(8);
    expect(diagD02.blockingReason).toBe("kv");
    expect(diagD02.usedSeqs).toBe(7);
    expect(diagD02.usedBlocks).toBe(441);
    expect(heteroHold!.blockedByInstanceId).toBe("D02"); // D02 unlocks earliest!
    expect(heteroHold!.earliestReleaseReqId).toBe(1); // #02 on D02
    expect(heteroHold!.reasonDetail).toContain("D01 并发序列槽位满载（8/8）");
    expect(heteroHold!.reasonDetail).toContain("D02 可用 KV 块不足（已用 441/448 块，需 17 块）");

    const heteroLiveSnap = queryWorkbenchStageAt(hetero1P2D, (heteroHold!.startMs + heteroHold!.endMs) / 2, {
      focusedReqId: 15,
    });
    const liveHeld16 = heteroLiveSnap.pdLink?.heldQueue.find((h) => h.reqId === 15);
    expect(liveHeld16?.blockedByInstanceId).toBe("D02");
    expect(liveHeld16?.blockingReason).toBe("kv");
    expect(liveHeld16?.earliestReleaseReqId).toBe(1);
    expect(heteroLiveSnap.activeComputation.instanceId).toBe("D02");
    expect(heteroLiveSnap.admission.primaryBottleneck).toBe("kv");
    expect(heteroLiveSnap.activeComputation.nonParticipationNotice).toContain("D02");
    expect(heteroLiveSnap.activeComputation.nonParticipationNotice).toContain("#02");

    // 5. Script override audit (scriptValue=70000 -> effectiveValue=8192) & 100-request lossless Markdown CSV round-trip
    const overriddenDep = evaluateWorkbenchDeployment({
      overrides: { maxModelLen: 8192 },
    });
    const maxLenEntry = overriddenDep.scriptAudit!.modeledParams.find((p) => p.name === "--max-model-len")!;
    expect(maxLenEntry.scriptValue).toBe(70000);
    expect(maxLenEntry.effectiveValue).toBe(8192);
    expect(maxLenEntry.isOverridden).toBe(true);
    expect(maxLenEntry.overrideSource).toBe("experiment-override");

    const jobs100 = Array.from({ length: 100 }, (_, i) => ({
      arrivalMs: 25 + i * 20,
      input: 256 + (i % 8) * 128,
      output: 32 + (i % 5) * 16,
    }));
    const run100A = await runWorkbenchSimulation({
      jobs: jobs100,
      overrides: { maxModelLen: 8192, maxNumBatchedTokens: 8192 },
    });
    const run100B = await runWorkbenchSimulation({
      jobs: jobs100,
      overrides: { maxModelLen: 8192, maxNumBatchedTokens: 4096 },
    });
    const md100 = exportVerificationPlanMarkdown({
      baseRun: run100A,
      candidateRun: run100B,
    });
    expect(md100).toContain("100 条");
    expect(md100).not.toContain("已省略");
    expect(md100).toContain("脚本原值 `70000` → 实验生效 `8192`");
    for (const key of [
      "activationDtype",
      "blockSize",
      "dpLocalSize",
      "enforceEager",
      "maxCudagraphCaptureSize",
      "hcclBuffsizeMiB",
      "visibleDevices",
      "decodeMaxNumBatchedTokens",
      "decodeMaxNumSeqs",
      "decodeGpuMemoryUtilization",
      "decodeMaxModelLen",
      "allowTightBudgetConditional",
    ]) {
      expect(md100).toContain(`\`${key}\``);
    }

    const csvMatch = md100.match(/```csv\n([\s\S]*?)\n```/);
    expect(csvMatch).not.toBeNull();
    const reimportedJobs100 = parseWorkbenchTrafficCsv(csvMatch![1]!);
    expect(reimportedJobs100).toHaveLength(100);
    expect(reimportedJobs100).toEqual(jobs100);
  });

  it("⑪ [V23.1.2 signoff] verifies exact KV block release & subsequent request admission across completion boundary, per-DP-lane dpLanes distinct usedBlocks, and 65-row CSV boundary round-trip", async () => {
    // 1. Mixed mode KV-blocked completion -> release -> immediate admission conservation
    // 7 requests of 7936 tokens (62 blocks each = 434/448 blocks), where req #01 finishes after 16 outputs and frees 63 blocks so #08 (32 blocks) immediately enters!
    const releaseJobs = [
      { arrivalMs: 0, input: 7936, output: 16 }, // #01: 63 blocks at end, finishes earliest!
      { arrivalMs: 1, input: 7936, output: 120 },
      { arrivalMs: 2, input: 7936, output: 120 },
      { arrivalMs: 3, input: 7936, output: 120 },
      { arrivalMs: 4, input: 7936, output: 120 },
      { arrivalMs: 5, input: 7936, output: 120 },
      { arrivalMs: 6, input: 7936, output: 120 }, // 7 * 63 = 441 / 448 blocks!
      { arrivalMs: 7, input: 4096, output: 32 }, // #08: needs 32 blocks > 7 free blocks -> blocked on 'kv' until #01 completes!
    ];
    const releaseRun = await runWorkbenchSimulation({
      jobs: releaseJobs,
      overrides: { maxModelLen: 8192, maxNumBatchedTokens: 8192 },
    });
    const req01End = releaseRun.requests[0]!.endMs;
    const beforeRel = queryWorkbenchStageAt(releaseRun, req01End - 0.05, { focusedReqId: 7 });
    const afterRel = queryWorkbenchStageAt(releaseRun, req01End + 0.05, { focusedReqId: 7 });

    expect(beforeRel.requests[0]!.phase).toBe("decode");
    const freedByReq01 = beforeRel.requests[0]!.kvBlocksAllocated;
    expect(freedByReq01).toBe(63);
    expect(beforeRel.requests[7]!.phase).toBe("waiting");
    expect(beforeRel.admission.primaryBottleneck).toBe("kv");

    expect(afterRel.requests[0]!.phase).toBe("completed");
    expect(afterRel.requests[0]!.kvBlocksAllocated).toBe(0);
    expect(afterRel.requests[7]!.phase).toBe("prefill");
    expect(afterRel.instances[0]!.activeBatchReqIds).toContain(7);
    const newlyAllocatedByReq08 = afterRel.requests[7]!.kvBlocksAllocated;
    expect(newlyAllocatedByReq08).toBe(32);
    // Exact integer block conservation across completion + next-step admission (6 peers didn't cross a 128-tok block boundary on this step)
    const peersBefore = [1, 2, 3, 4, 5, 6].reduce(
      (s, id) => s + beforeRel.requests[id]!.kvBlocksAllocated,
      0,
    );
    const peersAfter = [1, 2, 3, 4, 5, 6].reduce((s, id) => s + afterRel.requests[id]!.kvBlocksAllocated, 0);
    expect(afterRel.instances[0]!.usedBlocks).toBe(
      beforeRel.instances[0]!.usedBlocks - freedByReq01 + newlyAllocatedByReq08 + (peersAfter - peersBefore),
    );

    // 2. Per-DP-lane distinct dynamic usedBlocks (DP0 vs DP1 never collapsed to average in dpLanes)
    const dpAsymRun = await runWorkbenchSimulation({
      model: { presetId: "qwen3-30b-a3b" },
      jobs: [
        { arrivalMs: 0, input: 6144, output: 128 }, // DP0: large KV blocks
        { arrivalMs: 1, input: 256, output: 128 }, // DP1: tiny KV blocks
      ],
      overrides: { maxModelLen: 8192, tpSize: 4, dpSize: 2, enableEp: false },
    });
    const dpSnap = queryWorkbenchStageAt(dpAsymRun, dpAsymRun.requests[0]!.firstTokenMs + 5);
    const instA01 = dpSnap.instances[0]!;
    expect(instA01.dpLanes).toHaveLength(2);
    expect(instA01.dpLanes[0]!.usedBlocks).toBeGreaterThan(instA01.dpLanes[1]!.usedBlocks);
    expect(instA01.dpLanes[0]!.usedBlocks + instA01.dpLanes[1]!.usedBlocks).toBe(instA01.usedBlocks);

    // 3. Exact 65-request (64 + 1 boundary) Markdown CSV export -> re-import lossless round-trip
    const jobs65 = Array.from({ length: 65 }, (_, i) => ({
      arrivalMs: 10 + i * 15,
      input: 128 + (i % 6) * 128,
      output: 16 + (i % 4) * 16,
    }));
    const run65A = await runWorkbenchSimulation({
      jobs: jobs65,
      overrides: { maxModelLen: 8192, maxNumBatchedTokens: 8192 },
    });
    const run65B = await runWorkbenchSimulation({
      jobs: jobs65,
      overrides: { maxModelLen: 8192, maxNumBatchedTokens: 4096 },
    });
    const md65 = exportVerificationPlanMarkdown({ baseRun: run65A, candidateRun: run65B });
    expect(md65).toContain("65 条");
    expect(md65).not.toContain("已省略");
    const csv65Match = md65.match(/```csv\n([\s\S]*?)\n```/);
    expect(csv65Match).not.toBeNull();
    const reimported65 = parseWorkbenchTrafficCsv(csv65Match![1]!);
    expect(reimported65).toHaveLength(65);
    expect(reimported65).toEqual(jobs65);
  });
});
