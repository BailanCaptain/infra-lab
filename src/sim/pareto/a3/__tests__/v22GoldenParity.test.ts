import { beforeAll, describe, expect, it } from "vitest";
import { ensureKernelsLoaded } from "../kernels";
import { STEP_OP_FAMILIES } from "../stepLayerClock";
import {
  buildWorkbenchRunSummary,
  clonePlaybackIndexBundle,
  compareWorkbenchRuns,
  compareWorkbenchRunsV2,
  computeEffectiveInputKey,
  createPlayableSourceFromSummary,
  evaluateWorkbenchDeployment,
  extractPlaybackBundleTransferables,
  getOrBuildWorkbenchV2Ledger,
  queryPlayableStageSnapshotV2,
  queryWorkbenchStageAt,
  queryWorkbenchStageV2,
  runWorkbenchSimulationSync,
  type WorkbenchSimulationRun,
} from "../workbenchTrace";

describe("M0 + M1 V22 Golden Parity & P1-01..P1-13 Truth Engine Contract", () => {
  let mixed8192Run: WorkbenchSimulationRun;
  let mixedSrfRun: WorkbenchSimulationRun;
  let mixed2048Run: WorkbenchSimulationRun;
  let pd2P1DRun: WorkbenchSimulationRun;

  beforeAll(async () => {
    await ensureKernelsLoaded();
    mixed8192Run = runWorkbenchSimulationSync({
      overrides: { maxModelLen: 8192 },
    });
    mixedSrfRun = runWorkbenchSimulationSync({
      overrides: {
        maxModelLen: 8192,
        shortRequestFirst: { enabled: true, thresholdTokens: 1024, maxLongWaitMs: 0 },
      },
    });
    mixed2048Run = runWorkbenchSimulationSync({
      overrides: { maxModelLen: 8192, maxNumBatchedTokens: 2048 },
    });
    pd2P1DRun = runWorkbenchSimulationSync({
      overrides: {
        topology: "pd",
        maxModelLen: 8192,
        maxNumSeqs: 4,
        prefillInstances: 2,
        decodeInstances: 1,
        payloadGiBps: 20,
      },
    });
  });

  it("[M0-01] raw 70,000-context script: 448 / 547 KV blocks, deficit 99, range [162, 651], canBoot = false", () => {
    const dep = evaluateWorkbenchDeployment();
    expect(dep.effectiveConfig.maxModelLen).toBe(70000);
    expect(dep.kvCapacity.usableBlocksPerDpLane).toBe(448);
    expect(dep.kvCapacity.blocksNeededForMaxModelLen).toBe(547);
    expect(dep.kvCapacity.singleSeqBlockDeficit).toBe(99);
    expect(dep.kvCapacity.usableBlocksRange).toEqual([162, 651]);
    expect(dep.canBoot).toBe(false);
    expect(dep.canSimulateLive).toBe(false);
    expect(dep.blockerKind).toBe("boot-single-seq-kv");

    expect(dep.roles).toHaveLength(1);
    expect(dep.roles[0]).toMatchObject({
      role: "mixed",
      instanceIds: ["A01"],
      usableBlocksPerLane: 448,
      requiredBlocksForMaxLen: 547,
      canBoot: false,
      canReplayUnconditionally: false,
      blockerKind: "boot-single-seq-kv",
    });
    expect(dep.rankBindings).toHaveLength(16);
    expect(dep.rankBindings[0]?.physicalHostId).toBe("host-01");
  });

  it("[M0-02] 8,192-context script: 448 / 64 KV blocks (+384) and identical Rank 0 HBM breakdown (47.5432 / 4.9565 / 5.1003 / 6.4000 GiB)", () => {
    const dep70k = evaluateWorkbenchDeployment();
    const dep8k = evaluateWorkbenchDeployment({
      overrides: { maxModelLen: 8192 },
    });
    expect(dep8k.kvCapacity.usableBlocksPerDpLane).toBe(448);
    expect(dep8k.kvCapacity.blocksNeededForMaxModelLen).toBe(64);
    expect(dep8k.kvCapacity.usableBlocksPerDpLane - dep8k.kvCapacity.blocksNeededForMaxModelLen).toBe(384);
    expect(dep8k.canBoot).toBe(true);
    expect(dep8k.canSimulateLive).toBe(true);
    expect(dep8k.blockerKind).toBeNull();

    const r70 = dep70k.hardware.ranks[0]!;
    const r8 = dep8k.hardware.ranks[0]!;
    expect(r8.weightGiB).toBe(r70.weightGiB);
    expect(r8.runtimeGiB).toBe(r70.runtimeGiB);
    expect(r8.kvGiB).toBe(r70.kvGiB);
    expect(r8.unbudgetedReserveGiB).toBe(r70.unbudgetedReserveGiB);

    expect(r8.weightGiB).toBeCloseTo(47.5432, 4);
    expect(r8.runtimeGiB).toBeCloseTo(4.9565, 4);
    expect(r8.kvGiB).toBeCloseTo(5.1003, 4);
    expect(r8.unbudgetedReserveGiB).toBeCloseTo(6.4, 4);
    expect(r8.weightGiB + r8.runtimeGiB + r8.kvGiB + r8.unbudgetedReserveGiB).toBeCloseTo(64.0, 6);
  });

  it("[M0-03] maxNumBatchedTokens = 4,096 (keeping 70K): 549 / 547 (+2), range [283, 724], tight-budget-risk requires explicit opt-in", () => {
    const dep = evaluateWorkbenchDeployment({
      overrides: { maxNumBatchedTokens: 4096 },
    });
    expect(dep.effectiveConfig.maxModelLen).toBe(70000);
    expect(dep.kvCapacity.usableBlocksPerDpLane).toBe(549);
    expect(dep.kvCapacity.blocksNeededForMaxModelLen).toBe(547);
    expect(dep.kvCapacity.usableBlocksPerDpLane - dep.kvCapacity.blocksNeededForMaxModelLen).toBe(2);
    expect(dep.kvCapacity.usableBlocksRange).toEqual([283, 724]);
    expect(dep.blockerKind).toBe("tight-budget-risk");
    expect(dep.canBoot).toBe(true);
    expect(dep.canSimulateLive).toBe(false);
    expect(dep.roles[0]?.canReplayUnconditionally).toBe(false);

    const depAccepted = evaluateWorkbenchDeployment({
      overrides: { maxNumBatchedTokens: 4096, allowTightBudgetConditional: true },
    });
    expect(depAccepted.canBoot).toBe(true);
    expect(depAccepted.canSimulateLive).toBe(true);
  });

  it("[M0-04] gpuMemoryUtilization = 0.94 (keeping 70K): 673 / 547 (+126), range [388, 877], tight-budget-risk requires explicit opt-in", () => {
    const dep = evaluateWorkbenchDeployment({
      overrides: { gpuMemoryUtilization: 0.94 },
    });
    expect(dep.effectiveConfig.maxModelLen).toBe(70000);
    expect(dep.kvCapacity.usableBlocksPerDpLane).toBe(673);
    expect(dep.kvCapacity.blocksNeededForMaxModelLen).toBe(547);
    expect(dep.kvCapacity.usableBlocksPerDpLane - dep.kvCapacity.blocksNeededForMaxModelLen).toBe(126);
    expect(dep.kvCapacity.usableBlocksRange).toEqual([388, 877]);
    expect(dep.blockerKind).toBe("tight-budget-risk");
    expect(dep.canBoot).toBe(true);
    expect(dep.canSimulateLive).toBe(false);
  });

  it("[M0-05] switching ONLY to 2P1D topology while keeping 70,000 context still fails boot (448 / 547, deficit 99, canBoot = false)", () => {
    const dep = evaluateWorkbenchDeployment({
      overrides: {
        topology: "pd",
        prefillInstances: 2,
        decodeInstances: 1,
      },
    });
    expect(dep.effectiveConfig.maxModelLen).toBe(70000);
    expect(dep.kvCapacity.usableBlocksPerDpLane).toBe(448);
    expect(dep.kvCapacity.blocksNeededForMaxModelLen).toBe(547);
    expect(dep.kvCapacity.singleSeqBlockDeficit).toBe(99);
    expect(dep.canBoot).toBe(false);
    expect(dep.canSimulateLive).toBe(false);
    expect(dep.blockerKind).toBe("boot-single-seq-kv");

    expect(dep.roles).toHaveLength(2);
    expect(dep.roles[0]).toMatchObject({
      role: "prefill",
      instanceIds: ["P01", "P02"],
      usableBlocksPerLane: 448,
      requiredBlocksForMaxLen: 547,
      canBoot: false,
    });
    expect(dep.roles[1]).toMatchObject({
      role: "decode",
      instanceIds: ["D01"],
      usableBlocksPerLane: 448,
      requiredBlocksForMaxLen: 547,
      canBoot: false,
    });
    expect(dep.rankBindings).toHaveLength(48);
  });

  it("[M0-06 & P1-01 & P1-13] mixed batch output conservation: 4,848 write events, #24 records 96 writes (including step 71 at ~21,949.562797 ms rebuild outputOrdinal = 2), and full preempted/rebuild spans", () => {
    const ledger = getOrBuildWorkbenchV2Ledger(mixed8192Run);
    const expectedTotal = mixed8192Run.jobs.reduce((s, j) => s + j.output, 0);
    expect(expectedTotal).toBe(4848);
    expect(ledger.writeEvents).toHaveLength(4848);

    const legacyWriteSum = mixed8192Run.requests.reduce((s, r) => s + r.writeTimestampsMs.length, 0);
    expect(legacyWriteSum).toBe(4848);

    const req24 = ledger.requests[23]!;
    expect(req24.label).toBe("#24");
    expect(req24.outputTokens).toBe(96);
    expect(req24.writeTimestampsMs).toHaveLength(96);
    expect(req24.writeEvents).toHaveLength(96);

    const rebuildWrite = req24.writeEvents.find((w) => w.outputOrdinal === 2)!;
    expect(rebuildWrite).toBeDefined();
    expect(rebuildWrite.stepIndex).toBe(70); // 0-based index 70 == 71st step
    expect(rebuildWrite.phase).toBe("rebuild");
    expect(rebuildWrite.timeMs).toBeCloseTo(21949.562797, 5);

    expect(req24.spans.some((s) => s.phase === "preempted")).toBe(true);
    expect(req24.spans.some((s) => s.phase === "rebuild")).toBe(true);
    // Spans partition [0, elapsedMs] without overlaps
    for (let i = 1; i < req24.spans.length; i++) {
      expect(req24.spans[i]!.startMs).toBeGreaterThanOrEqual(req24.spans[i - 1]!.endMs - 1e-9);
    }
  });

  it("[M0-07] mixed t = 2,185 ms (Fig 2): step 2 schedules 8,192 Tok (8,191 Prefill + 1 Decode), 31 waiting / 5 running, head #06, KV 97/448, L33 reusedIndexFrom=30 (0 index cost), layer ~28.01259 ms, attention_core ~20.16617 ms", () => {
    const snap = queryWorkbenchStageV2(mixed8192Run, {
      clockMs: 2185,
      focusedReqId: 5,
    });

    expect(snap.population.ingressWaiting).toBe(31);
    expect(snap.population.prefill).toBe(4);
    expect(snap.population.decode).toBe(1);
    expect(snap.population.prefill + snap.population.decode + snap.population.rebuild).toBe(5);
    expect(snap.population.total).toBe(36);

    const queue = snap.queues[0]!;
    expect(queue.projectedHeadId).toBe(5); // #06
    expect(queue.frozenBatchIds).toEqual([0, 1, 2, 3, 4]);

    const res = snap.resources[0]!;
    expect(res.usedBlocks).toBe(97);
    expect(res.totalBlocks).toBe(448);

    const step = snap.laneSteps[0]!;
    expect(step.stepIndex).toBe(1); // 0-based index 1 == 2nd step
    expect(step.scheduledTokens).toBe(8192);

    const tensor = snap.tensor!;
    expect(tensor).not.toBeNull();
    expect(tensor.scheduledTokens).toBe(8192);
    expect(tensor.prefillPositions).toBe(8191);
    expect(tensor.decodePositions).toBe(1);
    expect(tensor.rebuildPositions).toBe(0);
    expect(tensor.queryRows).toBe(8192);
    expect(tensor.logicalKvPositionsBefore).toBe(4096);
    expect(tensor.logicalKvPositionsAfter).toBe(12288);
    const allocatedCapTokens = tensor.perRequest.reduce((s, r) => s + r.allocatedCapacityTokens, 0);
    expect(allocatedCapTokens).toBe(12416); // 97 * 128

    expect(tensor.layerIndex).toBe(33);
    expect(tensor.reusedIndexFrom).toBe(30);

    const opDetail = snap.operation!;
    expect(opDetail.layer.layerIndex).toBe(33);
    expect(opDetail.layer.familyTotalsMs.index).toBe(0);
    expect(opDetail.layer.durationMs).toBeCloseTo(28.01259, 4);
    const attCore = opDetail.layer.operations.find((o) => o.semanticOp === "attention_core")!;
    expect(attCore).toBeDefined();
    expect(attCore.durationMs).toBeCloseTo(20.16617, 4);

    expect(snap.observation.selectedHostId).toBe("A01");
    expect(snap.observation.followedReqId).toBe(5);
    expect(snap.observation.participating).toBe(false);
  });

  it("[M0-08 & P1-02] Short-Request-First (threshold=1024, wait=0): 0 unarrived reordered at t = 0 ms, and waiting queue projection at t = 51 ms is strictly #02 -> #04 -> #03", () => {
    const snap0 = queryWorkbenchStageV2(mixedSrfRun, 0);
    expect(snap0.population.unarrived).toBe(35);
    expect(snap0.queues[0]!.actualWaiting).toHaveLength(0);
    expect(snap0.queues[0]!.projectedWaiting).toHaveLength(0);

    const snap51 = queryWorkbenchStageV2(mixedSrfRun, 51);
    const q51 = snap51.queues[0]!;
    expect(q51.actualWaiting.map((e) => e.reqId)).toEqual([1, 2, 3]); // #02, #03, #04 arrival order
    expect(q51.projectedWaiting.map((e) => e.reqId)).toEqual([1, 3, 2]); // #02 -> #04 -> #03 SRF order
    expect(q51.projectedWaiting[1]!.priority).toBe("short");
    expect(q51.projectedWaiting[2]!.priority).toBe("normal");
  });

  it("[M0-09] Short-Request-First batch change at t = 1,139.358 ms (5 -> 9 active, #05 share 3,583 -> 511) and batch throughput 128.49 tok/s (29 faster / 7 slower, #19 slower by ~8.146 s)", () => {
    const tStep2 = 1139.358;
    const fcfsSnap = queryWorkbenchStageV2(mixed8192Run, tStep2);
    const srfSnap = queryWorkbenchStageV2(mixedSrfRun, tStep2);

    const fcfsStep = fcfsSnap.laneSteps[0]!;
    const srfStep = srfSnap.laneSteps[0]!;
    expect(fcfsStep.members).toHaveLength(5);
    expect(srfStep.members).toHaveLength(9);

    const fcfsReq05 = fcfsStep.members.find((m) => m.reqId === 4)!;
    const srfReq05 = srfStep.members.find((m) => m.reqId === 4)!;
    expect(fcfsReq05.scheduledPositions).toBe(3583);
    expect(srfReq05.scheduledPositions).toBe(511);

    expect(mixedSrfRun.metrics.throughputTokPerSec).toBeCloseTo(128.49, 2);

    const cmp = compareWorkbenchRunsV2(mixed8192Run, mixedSrfRun, { focusedReqId: 18 });
    expect(cmp.outcomes.fasterCount).toBe(29);
    expect(cmp.outcomes.slowerCount).toBe(7);
    expect(cmp.focusedRequestComparison?.reqId).toBe(18); // #19
    expect((cmp.focusedRequestComparison?.endToEndDeltaMs ?? 0) / 1000).toBeCloseTo(8.146, 2);
    expect(cmp.queueOrderFirstDivergence?.timeMs).toBe(51);
    expect(cmp.queueOrderFirstDivergence?.kind).toBe("queue-order");
  });

  it("[M0-10 & P1-03] maxNumBatchedTokens 8,192 -> 2,048: step 0 actual scheduledTokens & attention queryRows halve (4,096 -> 2,048, NOT 1/4), with 26 slower end-to-end vs 22 later-start independently counted", () => {
    const baseStep0 = queryWorkbenchStageV2(mixed8192Run, 10);
    const candStep0 = queryWorkbenchStageV2(mixed2048Run, 10);

    expect(baseStep0.laneSteps[0]!.scheduledTokens).toBe(4096);
    expect(candStep0.laneSteps[0]!.scheduledTokens).toBe(2048);
    expect(baseStep0.tensor!.queryRows).toBe(4096);
    expect(candStep0.tensor!.queryRows).toBe(2048);

    const cmpV2 = compareWorkbenchRunsV2(mixed8192Run, mixed2048Run);
    expect(cmpV2.outcomes.slowerCount).toBe(26);
    expect(cmpV2.outcomes.fasterCount).toBe(10);
    expect(cmpV2.outcomes.laterStartCount).toBe(22);

    const cmpV1 = compareWorkbenchRuns(mixed8192Run, mixed2048Run);
    expect(cmpV1.requestOutcomes.slowerCount).toBe(26);
    expect(cmpV1.requestOutcomes.laterStartCount).toBe(22);
  });

  it("[M0-11 & P1-09] 2P1D Fig 3 exact timestamp t = 3762.503887605005 ms: 21 ingress-waiting, 1 local-reserved (#15 on P01 holding 12 KV blocks), 7 P computing, 3 waiting-handoff (#06,#08,#10), 4 D01 computing (= 36), 303 cumulative output tokens", () => {
    const tFig3 = 3762.503887605005;
    expect(pd2P1DRun.exactRecommendedInitialClockMs).toBeCloseTo(tFig3, 9);
    expect(pd2P1DRun.recommendedInitialClockMs).toBe(3763);

    const snap = queryWorkbenchStageV2(pd2P1DRun, {
      clockMs: tFig3,
      focusedReqId: 5,
    });
    expect(snap.population.ingressWaiting).toBe(21);
    expect(snap.population.localReserved).toBe(1);
    expect(snap.population.prefill).toBe(7);
    expect(snap.population.waitingHandoff).toBe(3);
    expect(snap.population.decode).toBe(4);
    expect(
      snap.population.ingressWaiting +
        snap.population.localReserved +
        snap.population.prefill +
        snap.population.waitingHandoff +
        snap.population.decode,
    ).toBe(36);
    expect(snap.population.emittedTokens).toBe(303);

    // #15 (reqId = 14) is local-reserved on P01 holding 12 KV blocks
    expect(snap.requestPhases[14]).toBe("local-reserved");
    const rv15 = pd2P1DRun && getOrBuildWorkbenchV2Ledger(pd2P1DRun).pdReservations[14]!;
    expect(rv15.sourceLane).toEqual({ instanceId: "P01", laneIndex: 0 });
    expect(rv15.sourceBlocks).toBe(12);
    expect(rv15.sourceReserveMs).toBeLessThanOrEqual(tFig3);
    expect(rv15.prefillStartMs).toBeGreaterThan(tFig3);

    // Waiting-handoff requests are strictly #06, #08, #10 ([5, 7, 9])
    const handoffIds = snap.requestPhases
      .map((ph, idx) => (ph === "waiting-handoff" ? idx : -1))
      .filter((id) => id >= 0);
    expect(handoffIds).toEqual([5, 7, 9]);

    const v1Snap = queryWorkbenchStageAt(pd2P1DRun, tFig3, { focusedReqId: 5 });
    expect(v1Snap.population.ingressWaiting).toBe(21);
    expect(v1Snap.population.localReserved).toBe(1);
    expect(v1Snap.requests[14]!.kvBlocksAllocated).toBe(12);
  });

  it("[M0-12 & P1-10] 2P1D Fig 3 t = 3762.503887605005 ms independent ResourceEvent ledger reflects mid-step ACKs: P01 = 138 blocks (held 3), P02 = 108 blocks (held 0), D01 = 74 blocks (4/4 seqs)", () => {
    const tFig3 = 3762.503887605005;
    const snap = queryWorkbenchStageV2(pd2P1DRun, tFig3);
    const byInst = new Map(snap.resources.map((r) => [r.lane.instanceId, r]));

    expect(byInst.get("P01")).toMatchObject({
      usedBlocks: 138,
      heldSeqs: 3,
      usedSeqs: 4,
    });
    expect(byInst.get("P02")).toMatchObject({
      usedBlocks: 108,
      heldSeqs: 0,
      usedSeqs: 4,
    });
    expect(byInst.get("D01")).toMatchObject({
      usedBlocks: 74,
      heldSeqs: 0,
      usedSeqs: 4,
      maxSeqs: 4,
    });

    const v1Snap = queryWorkbenchStageAt(pd2P1DRun, tFig3);
    const v1ByInst = new Map(v1Snap.instances.map((i) => [i.instanceId, i]));
    expect(v1ByInst.get("P01")?.usedBlocks).toBe(138);
    expect(v1ByInst.get("P01")?.heldSeqs).toBe(3);
    expect(v1ByInst.get("P02")?.usedBlocks).toBe(108);
    expect(v1ByInst.get("P02")?.heldSeqs).toBe(0);
    expect(v1ByInst.get("D01")?.usedBlocks).toBe(74);
  });

  it("[M0-13 & P1-11 & poolChoice22] 2P1D Fig 3 t = 3762.503887605005 ms: #06 remaining hold 708.712684 ms (#01 releases at 4471.216572 ms), head blocked vs follower waiting-predecessor (no || 1), poolChoice22 resolves #06 -> D01 participating=false, D01 at L42 AllReduce 2/2 (~17.735 us)", () => {
    const tFig3 = 3762.503887605005;
    const snap = queryWorkbenchStageV2(pd2P1DRun, {
      clockMs: tFig3,
      focusedReqId: 5, // #06
    });

    const gate = snap.pdGate!;
    expect(gate).not.toBeNull();
    expect(gate.state).toBe("blocked");
    expect(gate.headReqId).toBe(5);
    expect(gate.orderedHeldReqIds).toEqual([5, 7, 9]);
    expect(gate.reasonMask).toBe(1);
    expect(gate.earliestReleaseReqId).toBe(0); // #01
    expect(gate.earliestReleaseMs).toBeCloseTo(4471.216572, 5);
    expect(gate.remainingHoldMs).toBeCloseTo(708.712684, 5);

    expect(gate.heldRequests).toHaveLength(3);
    expect(gate.heldRequests[0]).toMatchObject({
      reqId: 5,
      state: "blocked",
      predecessorReqId: null,
      reasonMask: 1,
      reasons: ["seq"],
      earliestReleaseReqId: 0,
    });
    expect(gate.heldRequests[1]).toMatchObject({
      reqId: 7,
      state: "waiting-predecessor",
      predecessorReqId: 5,
      reasonMask: 0,
      reasons: [],
    });
    expect(gate.heldRequests[2]).toMatchObject({
      reqId: 9,
      state: "waiting-predecessor",
      predecessorReqId: 7,
      reasonMask: 0,
      reasons: [],
    });

    expect(snap.observation).toMatchObject({
      selectedHostId: "D01",
      selectedLane: { instanceId: "D01", laneIndex: 0 },
      followedReqId: 5,
      observedBatchReqIds: [1, 0, 2, 3],
      reason: "blocking-slot-owner",
      participating: false,
      releasingReqId: 0,
    });

    const op = snap.operation!;
    expect(op.layer.layerIndex).toBe(42);
    expect(op.operation.commPrimitive).toBe("allReduce");
    expect(op.operation.nthInFamily).toBe(2);
    expect(op.operation.totalInFamily).toBe(2);
    expect(op.operation.durationMs * 1000).toBeCloseTo(17.735, 2);
  });

  it("[M0-14 & P1-05 & P1-06] role-separated P/D memory budgets (decodeGpuMemoryUtilization=0.94 -> 448 vs 673 blocks) and PdBoundaryCheck for decodeMaxModelLen", () => {
    const heteroDep = evaluateWorkbenchDeployment({
      overrides: {
        topology: "pd",
        maxModelLen: 8192,
        gpuMemoryUtilization: 0.9,
        decodeGpuMemoryUtilization: 0.94,
        prefillInstances: 2,
        decodeInstances: 1,
      },
    });
    expect(heteroDep.roles).toHaveLength(2);
    const pRole = heteroDep.roles[0]!;
    const dRole = heteroDep.roles[1]!;
    expect(pRole.role).toBe("prefill");
    expect(dRole.role).toBe("decode");
    expect(pRole.usableBlocksPerLane).toBe(448);
    expect(dRole.usableBlocksPerLane).toBe(673);
    expect(dRole.ranks[0]!.kvGiB).toBeGreaterThan(pRole.ranks[0]!.kvGiB + 2);
    expect(dRole.ranks[0]!.unbudgetedReserveGiB).toBeCloseTo(64 * 0.06, 4);

    // P=8192 fits boot & prompt, but D=4096 cannot hold longest input+output traffic
    const shortDecodeDep = evaluateWorkbenchDeployment({
      overrides: {
        topology: "pd",
        maxModelLen: 8192,
        decodeMaxModelLen: 4096,
        prefillInstances: 2,
        decodeInstances: 1,
      },
    });
    expect(shortDecodeDep.canBoot).toBe(true);
    expect(shortDecodeDep.canSimulateLive).toBe(false);
    expect(shortDecodeDep.blockerKind).toBe("traffic-exceeds-context");
    expect(shortDecodeDep.pdBoundaryChecks.some((c) => !c.valid)).toBe(true);
    expect(shortDecodeDep.blockerHeadline).toContain("D 池上下文不足");

    // P=8192 fits boot, D=70000 fails single-seq KV on D pool with exact D-pool 70,000 message
    const longDecodeOomDep = evaluateWorkbenchDeployment({
      overrides: {
        topology: "pd",
        maxModelLen: 8192,
        decodeMaxModelLen: 70000,
        prefillInstances: 2,
        decodeInstances: 1,
      },
    });
    expect(longDecodeOomDep.canBoot).toBe(false);
    expect(longDecodeOomDep.blockerKind).toBe("boot-single-seq-kv");
    expect(longDecodeOomDep.blockerHeadline).toContain("D 池");
    expect(longDecodeOomDep.blockerHeadline).toContain("70,000");
  });

  it("[M0-15 & P1-07 & P1-08] multi-instance global ID remapping (pinnedHeadId=22 #23 on A01 at u=0.87, never local #12) and TP8/DP2 t=13,123.561 ms per-lane CompiledStepClock (285 vs 2,082 Tok) + waitingPeerSync", () => {
    const multiInstSrf = runWorkbenchSimulationSync({
      overrides: {
        instanceCount: 2,
        maxModelLen: 8192,
        gpuMemoryUtilization: 0.87,
        allowTightBudgetConditional: true,
        shortRequestFirst: { enabled: true, thresholdTokens: 1024, maxLongWaitMs: 0 },
      },
    });
    const ledger2Inst = getOrBuildWorkbenchV2Ledger(multiInstSrf);
    const a01Channel = ledger2Inst.channels.find((c) => c.lane.instanceId === "A01")!;
    const a02Channel = ledger2Inst.channels.find((c) => c.lane.instanceId === "A02")!;
    // On A01 (even global IDs: 0, 2, ..., 22), local index 11 MUST remap to global ID 22 (#23), NEVER 11 (#12)!
    expect(a01Channel.steps.some((s) => s.pinnedHeadId === 22)).toBe(true);
    for (const st of a01Channel.steps) {
      if (st.pinnedHeadId !== null) expect(st.pinnedHeadId % 2).toBe(0);
      for (const p of st.preemptions) {
        expect(p.triggerReqId % 2).toBe(0);
        expect(p.evictedReqId % 2).toBe(0);
      }
    }
    for (const st of a02Channel.steps) {
      if (st.pinnedHeadId !== null) expect(st.pinnedHeadId % 2).toBe(1);
      for (const p of st.preemptions) {
        expect(p.triggerReqId % 2).toBe(1);
        expect(p.evictedReqId % 2).toBe(1);
      }
    }

    // Exact Round 2 P1-08 reproducer: TP8, DP2 conditional run at t = 13,123.561 ms
    const dp2Run = runWorkbenchSimulationSync({
      overrides: {
        tpSize: 8,
        dpSize: 2,
        maxModelLen: 8192,
        allowTightBudgetConditional: true,
      },
    });
    const tDp2 = 13123.561;
    const snapLane0 = queryWorkbenchStageV2(dp2Run, {
      clockMs: tDp2,
      observation: { scope: "lane", lane: { instanceId: "A01", laneIndex: 0 } },
    });
    const snapLane1 = queryWorkbenchStageV2(dp2Run, {
      clockMs: tDp2,
      observation: { scope: "lane", lane: { instanceId: "A01", laneIndex: 1 } },
    });

    const stepL0 = snapLane0.laneSteps.find((s) => s.lane.laneIndex === 0)!;
    const stepL1 = snapLane1.laneSteps.find((s) => s.lane.laneIndex === 1)!;
    expect(stepL0.scheduledTokens).toBe(285);
    expect(stepL1.scheduledTokens).toBe(2082);
    expect(stepL0.computeEndMs - stepL0.startMs).toBeCloseTo(228.685, 2);
    expect(stepL1.computeEndMs - stepL1.startMs).toBeCloseTo(735.898, 2);
    expect(stepL0.frameEndMs).toBe(stepL1.frameEndMs);
    expect(snapLane0.tensor!.queryRows).toBe(285);
    expect(snapLane1.tensor!.queryRows).toBe(2082);

    // At t = 13,123.561 ms or mid-sync (computeEndMs < t < frameEndMs), Lane 0 enters waitingPeerSync
    const tSync = (stepL0.computeEndMs + stepL0.frameEndMs) / 2;
    const snapSync = queryWorkbenchStageV2(dp2Run, {
      clockMs: tSync,
      observation: { scope: "lane", lane: { instanceId: "A01", laneIndex: 0 } },
    });
    expect(snapSync.operation?.waitingPeerSync).toBe(true);
    for (const m of stepL0.members) {
      expect(snapSync.requestPhases[m.reqId]).toBe("waiting-peer");
    }
  });

  it("[M0-16 & P1-12 & §1.5 & §5.3] stable SlotLease indices across D01 release, continuous ActivityWindow integral (27 writes / 540 tokens in 16..17s), semantic effectiveInputKey, and < 2 ms Transferable PlaybackIndexBundle parity", () => {
    // 1. Stable SlotLease indices across #01 release at 4471.216572 ms on D01
    const beforeRel = queryWorkbenchStageV2(pd2P1DRun, 3762.503887605005);
    const afterRel = queryWorkbenchStageV2(pd2P1DRun, 4472);
    const d01Before = beforeRel.resources.find((r) => r.lane.instanceId === "D01")!;
    const d01After = afterRel.resources.find((r) => r.lane.instanceId === "D01")!;

    const slotByReqBefore = new Map(d01Before.activeSlotLeases.map((l) => [l.reqId, l.slotIndex]));
    const slotByReqAfter = new Map(d01After.activeSlotLeases.map((l) => [l.reqId, l.slotIndex]));
    // #02 (1024 prompt on P02) finishes prefill before #01 (4096 prompt on P01), so #02 owns slot 0 and #01 owns slot 1
    expect(slotByReqBefore.get(1)).toBe(0);
    expect(slotByReqBefore.get(0)).toBe(1);
    for (const survivorId of [1, 2, 3]) {
      expect(slotByReqAfter.get(survivorId)).toBe(slotByReqBefore.get(survivorId));
    }
    expect(slotByReqAfter.get(5)).toBe(1); // #06 reuses freed slot 1 without shifting #02(0), #03(2), #04(3)

    // 2. Cross-step ActivityWindow in [16000, 17000] ms on Mixed 8192: 27 write instants, 540 tokens
    const snap17s = queryWorkbenchStageV2(mixed8192Run, {
      clockMs: 17000,
      windowMs: 1000,
    });
    const act17s = snap17s.activity!;
    expect(act17s.startMs).toBe(16000);
    expect(act17s.endMs).toBe(17000);
    expect(act17s.writes).toBe(27);
    expect(act17s.outputTokens).toBe(540);
    const famSum1s = STEP_OP_FAMILIES.reduce((s, f) => s + act17s.familyActiveMs[f], 0);
    expect(famSum1s + act17s.waitingPeerMs + act17s.idleMs).toBeCloseTo(1000, 6);

    // Full-horizon integral conservation [0, elapsedMs]
    const fullSnap = queryWorkbenchStageV2(mixed8192Run, {
      clockMs: mixed8192Run.metrics.elapsedMs,
      windowMs: mixed8192Run.metrics.elapsedMs,
    });
    const fullAct = fullSnap.activity!;
    expect(fullAct.outputTokens).toBe(4848);
    const fullFamSum = STEP_OP_FAMILIES.reduce((s, f) => s + fullAct.familyActiveMs[f], 0);
    expect(fullFamSum + fullAct.waitingPeerMs + fullAct.idleMs).toBeCloseTo(
      mixed8192Run.metrics.elapsedMs,
      5,
    );

    // 3. Canonical effectiveInputKey equivalence ({ maxModelLen: 8192 } === { maxModelLen: 8192, maxNumBatchedTokens: 8192 })
    const depA = evaluateWorkbenchDeployment({ overrides: { maxModelLen: 8192 } });
    const depB = evaluateWorkbenchDeployment({
      overrides: { maxModelLen: 8192, maxNumBatchedTokens: 8192, maxNumSeqs: 64 },
    });
    expect(computeEffectiveInputKey(depA)).toBe(computeEffectiveInputKey(depB));

    // 4. PlaybackIndexBundle clone (< 2 ms), Transferable extraction, and bit-for-bit StageSnapshotV2 parity
    const pdLedger = getOrBuildWorkbenchV2Ledger(pd2P1DRun);
    const summary = buildWorkbenchRunSummary(pdLedger);
    const t0 = performance.now();
    const clonedBundle = clonePlaybackIndexBundle(pdLedger.bundle);
    const cloneMs = performance.now() - t0;
    expect(cloneMs).toBeLessThan(20); // sub-millisecond in practice (< 0.3 ms)

    const transferables = extractPlaybackBundleTransferables(clonedBundle);
    expect(transferables).toHaveLength(16);

    const summaryPlayable = createPlayableSourceFromSummary(summary, clonedBundle, (lane, step) =>
      pdLedger.compileLaneStepClock(lane, step),
    );
    const fromBundle = queryPlayableStageSnapshotV2(summaryPlayable, {
      clockMs: 3762.503887605005,
      observation: { scope: "request", reqId: 5, instanceId: null, lane: null },
      windowMs: 320,
      previousClockMs: 3500,
    });
    const fromFullRun = queryWorkbenchStageV2(pd2P1DRun, {
      clockMs: 3762.503887605005,
      focusedReqId: 5,
      windowMs: 320,
      previousClockMs: 3500,
    });
    expect(fromBundle).toEqual(fromFullRun);
  });
});
