import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  S2_MIXED_2439MS_ITL_FIXTURE,
  S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE,
  S4_4P4D_GATEWAY_AB_FIXTURE,
} from "../../../../../tests/fixtures/workbench-v25/goldenFixturesV25";
import { ensureKernelsLoaded } from "../kernels";
import { runPdGatewayAbComparisonSync, runWorkbenchSimulationSync } from "../workbenchTrace";
import { getOrBuildWorkbenchV2Ledger } from "../workbenchV2Ledger";
import * as v2Query from "../workbenchV2Query";
import { createPlayableSourceFromLedger, type WorkbenchPlayableSource } from "../workbenchV2Query";
import {
  computeHandoffWaitBreakdown,
  computeSubPixelZoomRange,
  findFirstGatewayRoutingDivergence,
  findStepForItlInterval,
  HANDOFF_WAIT_REASON_BIT,
  inspectStepBatchComposition,
  inspectStepLayerLens,
  partitionHandoffWaitIntervals,
  queryLaneKvStateCountsAt,
  queryPhysicalBlockDetailsAt,
  queryScoreAt,
} from "../workbenchV25Selectors";

describe("V25 hot-path queryScoreAt & zero-grid KV counters (§1.1–§1.3, §6.1)", () => {
  let s2Source: WorkbenchPlayableSource;
  let s3Source: WorkbenchPlayableSource;
  let s4SourceA: WorkbenchPlayableSource;
  let s4SourceB: WorkbenchPlayableSource;

  beforeAll(async () => {
    await ensureKernelsLoaded();

    const s2Run = runWorkbenchSimulationSync({
      overrides: S2_MIXED_2439MS_ITL_FIXTURE.overrides,
    });
    s2Source = createPlayableSourceFromLedger(getOrBuildWorkbenchV2Ledger(s2Run));

    const s3Run = runWorkbenchSimulationSync({
      overrides: S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE.overrides,
    });
    s3Source = createPlayableSourceFromLedger(getOrBuildWorkbenchV2Ledger(s3Run));

    const s4Ab = runPdGatewayAbComparisonSync({
      overrides: S4_4P4D_GATEWAY_AB_FIXTURE.sharedOverrides,
    });
    s4SourceA = createPlayableSourceFromLedger(getOrBuildWorkbenchV2Ledger(s4Ab.proxyRun));
    s4SourceB = createPlayableSourceFromLedger(getOrBuildWorkbenchV2Ledger(s4Ab.motorRun));
  });

  it("[S3-7Frames] matches exact P01/P02/D01 blocks, D01 seqs, 6->7 payload+growth blocks, and 13669ms zero active payload", () => {
    const fx = S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE;

    for (const frame of fx.sevenFrames) {
      const snap = queryScoreAt(s3Source, frame.clockMs, {
        focusedReqId: fx.focusReqId,
      });

      const p01 = snap.rows.find((r) => r.instanceId === "P01");
      const p02 = snap.rows.find((r) => r.instanceId === "P02");
      const d01 = snap.rows.find((r) => r.instanceId === "D01");

      expect(p01?.kv?.usedBlocks).toBe(frame.p01UsedBlocks);
      expect(p02?.kv?.usedBlocks).toBe(frame.p02UsedBlocks);
      expect(d01?.kv?.usedBlocks).toBe(frame.d01UsedBlocks);
      expect(d01?.usedSeqs).toBe(frame.d01UsedSeqs);
      expect(d01?.maxSeqs).toBe(frame.d01MaxSeqs);

      // Conservation: usedBlocks === active + held + receiving + growthReserved (never double-add held!)
      for (const instRow of [p01, p02, d01]) {
        expect(instRow?.kv?.breakdownCollected).toBe(true);
        const kv = instRow!.kv!;
        expect(kv.usedBlocks).toBe(
          (kv.activeBlocks ?? 0) +
            (kv.heldBlocks ?? 0) +
            (kv.receivingBlocks ?? 0) +
            (kv.growthReservedBlocks ?? 0),
        );
        expect(kv.freeBlocks).toBe(kv.totalBlocks - kv.usedBlocks);
      }
    }

    // Specific checks at 13,669.000 ms (blocked head before transfer)
    const snap13669 = queryScoreAt(s3Source, fx.pauseClockMs, {
      focusedReqId: fx.focusReqId,
    });
    expect(snap13669.headline).toBe(fx.pauseHeadline);
    expect(snap13669.headlineReadings).toBe(fx.pauseReadings);
    expect(snap13669.activeHandoff?.isPayloadActiveAtClock).toBe(false);
    expect(snap13669.activeHandoff?.linkActiveGiBps).toBe(0);
    expect(snap13669.activeHandoff?.nextReleaserReqId).toBe(fx.releaserReqId);
    expect(snap13669.activeHandoff?.sourceBlocks).toBe(fx.metrics.sourceRetainedBlocks);
    expect(snap13669.activeHandoff?.targetBlocks).toBe(fx.metrics.targetReservedTotalBlocks);
    expect(snap13669.activeHandoff?.payloadTargetBlocks).toBe(fx.metrics.payloadTargetBlocks);
    expect(snap13669.activeHandoff?.growthReservedBlocks).toBe(fx.metrics.growthReservedBlocks);
    expect(snap13669.activeHandoff?.payloadBytes).toBe(fx.metrics.payloadBytes);

    // Queue behind #17 at 13669ms: 19 requests behind head (total 20 in handoff queue)
    const handoffQ = snap13669.queues.find((q) => q.kind === "handoff");
    expect(handoffQ?.headReqId).toBe(fx.focusReqId);
    expect((handoffQ?.totalCount ?? 0) - 1).toBe(fx.pauseQueuedBehindHeadCount);

    // In-progress timer must NEVER leak future settled 6878.079ms wait at 13669ms!
    const wb13669 = snap13669.activeHandoff?.waitBreakdown;
    expect(wb13669?.isSettled).toBe(false);
    expect(wb13669?.totalWaitMs).toBeCloseTo(fx.handoffWaitBreakdownMs.inProgressWaitAt13669Ms, 2);
    expect(snap13669.focusedRequestPath?.ttftFinal).toBe(false);
    expect(snap13669.focusedRequestPath?.e2elFinal).toBe(false);

    // Mid-transfer frame 13,672.491 ms: payload active, 6 receiving + 1 growthReserved on D01
    const snapMid = queryScoreAt(s3Source, fx.timelineMs.payloadMidpointMs, {
      focusedReqId: fx.focusReqId,
    });
    expect(snapMid.activeHandoff?.isPayloadActiveAtClock).toBe(true);
    expect(snapMid.activeHandoff?.linkActiveGiBps).toBe(20);
    const d01Mid = snapMid.rows.find((r) => r.instanceId === "D01")!;
    expect(d01Mid.kv?.receivingBlocks).toBe(6);
    expect(d01Mid.kv?.growthReservedBlocks).toBe(1);
    expect(d01Mid.kv?.usedBlocks).toBe(64);
  });

  it("[S3-WaitBreakdown] partitions #17 handoff wait into 5641.293 + 106.714 + 1130.072 = 6878.079 ms with zero overlap", () => {
    const fx = S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE;
    const rv17 = s3Source.pdReservations.find((r) => r.reqId === fx.focusReqId)!;
    const settled = computeHandoffWaitBreakdown(s3Source, rv17, fx.timelineMs.transferEndAckMs);

    expect(settled.isSettled).toBe(true);
    expect(settled.overlapMask).toBe(0);
    expect(settled.uncoveredMs).toBeCloseTo(0, 6);
    expect(settled.behindOtherHeadsMs).toBeCloseTo(fx.handoffWaitBreakdownMs.behindOtherHeadsMs, 2);
    expect(settled.linkBusyByOthersMs).toBeCloseTo(fx.handoffWaitBreakdownMs.linkBusyByOthersMs, 2);
    expect(settled.blockedAtHeadByTargetMs).toBeCloseTo(fx.handoffWaitBreakdownMs.blockedAtHeadByTargetMs, 2);
    expect(settled.totalWaitMs).toBeCloseTo(fx.handoffWaitBreakdownMs.totalWaitMs, 2);
    expect(settled.overlapUnionMs).toBeCloseTo(fx.handoffWaitBreakdownMs.totalWaitMs, 2);
  });

  it("[S2-MixedITL] captures #01 2439.213ms ITL and expands co-batch 1+1024+3072+512+3583=8192 with on-demand layer lens", () => {
    const fx = S2_MIXED_2439MS_ITL_FIXTURE;
    const midItl = (fx.output0Ms + fx.output1Ms) / 2;

    // During the mixed step: headline cites #01 stretched to 2.439 s by 4 co-batch prefills
    const snapDuring = queryScoreAt(s2Source, midItl, {
      focusedReqId: fx.focusReqId,
    });
    expect(snapDuring.headline).toContain("#01");
    expect(snapDuring.headline).toContain("4 条预填充");
    expect(snapDuring.headline).toContain("2.439 s");
    // Mixed mode has no handoff row
    expect(snapDuring.rows.some((r) => r.kind === "handoff")).toBe(false);

    // Right after output 1: ITL[0] === 2439.212509 ms
    const snapAfter = queryScoreAt(s2Source, fx.output1Ms + 1, {
      focusedReqId: fx.focusReqId,
    });
    const outEvents = snapAfter.focusedRequestPath?.outputEvents ?? [];
    expect(outEvents.length).toBeGreaterThanOrEqual(2);
    expect(outEvents[0]!.timeMs).toBeCloseTo(fx.output0Ms, 3);
    expect(outEvents[1]!.timeMs).toBeCloseTo(fx.output1Ms, 3);
    expect(outEvents[1]!.itlMs).toBeCloseTo(fx.itlMs, 3);

    // ITL gap -> step batch composition -> 1+1024+3072+512+3583 = 8192
    const batch = findStepForItlInterval(s2Source, fx.focusReqId, fx.focusIntervalIndex);
    expect(batch).not.toBeNull();
    expect(batch!.scheduledTokens).toBe(fx.coBatchStep.totalScheduledTokens);
    expect(batch!.members.map((m) => m.scheduledPositions)).toEqual([
      ...fx.coBatchStep.scheduledTokensBreakdown,
    ]);
    expect(batch!.members[0]?.reqId).toBe(fx.coBatchStep.decodeReqId);
    expect(batch!.members[0]?.phase).toBe("decode");
    expect(batch!.members[4]?.reqId).toBe(fx.coBatchStep.chunkedPrefillReqId);
    expect(batch!.members[4]?.phase).toBe("prefill");

    // On-demand layer lens compiles L33 & continuous operator chain
    const lens = inspectStepLayerLens(s2Source, batch!.lane, batch!.stepIndex, 33);
    expect(lens).not.toBeNull();
    expect(lens!.selectedLayer?.layerIndex).toBe(33);
    expect(lens!.operations.length).toBeGreaterThan(0);

    // Direct batch lookup parity
    const directBatch = inspectStepBatchComposition(s2Source, batch!.lane, batch!.stepIndex);
    expect(directBatch?.summaryText).toContain("8192/8192");
  });

  it("[S4-4P4D] locates first gateway routing divergence #05 @ 68ms (P01->P04, D02->D04) and emits 8 machine rows", () => {
    const fx = S4_4P4D_GATEWAY_AB_FIXTURE;
    const div = findFirstGatewayRoutingDivergence(s4SourceA, s4SourceB);
    expect(div).not.toBeNull();
    expect(div!.timeMs).toBe(fx.firstRoutingDivergence.timeMs);
    expect(div!.reqId).toBe(fx.firstRoutingDivergence.reqId);
    expect(div!.reqLabel).toBe(fx.firstRoutingDivergence.reqLabel);
    expect(div!.prefillInstanceA).toBe(fx.firstRoutingDivergence.prefillInstanceA);
    expect(div!.prefillInstanceB).toBe(fx.firstRoutingDivergence.prefillInstanceB);
    expect(div!.decodeInstanceA).toBe(fx.firstRoutingDivergence.decodeInstanceA);
    expect(div!.decodeInstanceB).toBe(fx.firstRoutingDivergence.decodeInstanceB);

    const snap4P4D = queryScoreAt(s4SourceA, 68, { focusedReqId: 4 });
    const machines = snap4P4D.rows.filter((r) => r.kind === "prefillInstance" || r.kind === "decodeInstance");
    expect(machines).toHaveLength(8);
    expect(machines.map((m) => m.instanceId)).toEqual([
      "P01",
      "P02",
      "P03",
      "P04",
      "D01",
      "D02",
      "D03",
      "D04",
    ]);

    // Follow mode collapses 8 instances down to <= 3 traversed instances
    const snapFollow = queryScoreAt(s4SourceA, 68, { mode: "follow", focusedReqId: 4 });
    const followMachines = snapFollow.rows.filter(
      (r) => r.kind === "prefillInstance" || r.kind === "decodeInstance",
    );
    expect(followMachines.length).toBeLessThanOrEqual(3);
    expect(followMachines.map((m) => m.instanceId)).toEqual(["P01", "D02"]);
  });

  it("[HotPath-ZeroGrid] runs 120 frames with 0 queryKvBlockGridsAt calls, 100% parity with V2 grids, and zero backward-scrub pollution", () => {
    const spy = vi.spyOn(v2Query, "queryKvBlockGridsAt");
    const endMs = s3Source.playbackEndMs;

    // Forward 120 frames
    for (let i = 0; i < 120; i++) {
      const t = (endMs * i) / 119;
      queryScoreAt(s3Source, t, { focusedReqId: 16 });
    }
    expect(spy).toHaveBeenCalledTimes(0);

    // Backward scrub parity: 13669ms queried after jumping to endMs must match fresh query
    const afterEnd = queryScoreAt(s3Source, endMs, { focusedReqId: 16 });
    expect(afterEnd.clockMs).toBe(endMs);
    const back13669 = queryScoreAt(s3Source, 13_669, { focusedReqId: 16 });
    const d01Back = back13669.rows.find((r) => r.instanceId === "D01")!;
    expect(d01Back.kv?.usedBlocks).toBe(67);
    expect(back13669.rows.find((r) => r.instanceId === "P01")?.kv?.usedBlocks).toBe(192);
    expect(spy).toHaveBeenCalledTimes(0);

    // Spot-check 100% count parity against V2 queryKvBlockGridsAt on 7 S3 frames + S2 frames
    spy.mockRestore();
    const checkTimes = [0, 7000, 12_550, 13_669, 13_672.491, 13_675, 13_710, 13_724, 15_000];
    for (const t of checkTimes) {
      const fastCounts = queryLaneKvStateCountsAt(s3Source, t);
      const phases = s3Source.requests.map((r) => v2Query.resolveRequestPhaseAtClock(s3Source.bundle, r, t));
      const v2Grids = v2Query.queryKvBlockGridsAt(s3Source, t, phases);
      expect(fastCounts).toHaveLength(v2Grids.length);
      for (let i = 0; i < v2Grids.length; i++) {
        expect(fastCounts[i]!.activeBlocks).toBe(v2Grids[i]!.computingBlocks);
        expect(fastCounts[i]!.heldBlocks).toBe(v2Grids[i]!.heldBlocks);
        expect(fastCounts[i]!.receivingBlocks).toBe(v2Grids[i]!.receivingBlocks);
        expect(fastCounts[i]!.growthReservedBlocks).toBe(v2Grids[i]!.reservedBlocks);
        expect(fastCounts[i]!.usedBlocks).toBe(v2Grids[i]!.usedBlocks);
        expect(fastCounts[i]!.freeBlocks).toBe(v2Grids[i]!.freeBlocks);
      }
    }

    // Explicit on-demand physical block detail drawer calls queryKvBlockGridsAt exactly once
    const spyOnDemand = vi.spyOn(v2Query, "queryKvBlockGridsAt");
    const details = queryPhysicalBlockDetailsAt(s3Source, 13_672.491, "D01");
    expect(spyOnDemand).toHaveBeenCalledTimes(1);
    expect(details).toHaveLength(1);
    expect(details[0]!.usedBlocks).toBe(64);
    spyOnDemand.mockRestore();
  });

  it("[SubPixelZoom] expands 3.406ms transfer by ±25% with >=1ms minimum window clipped to parent range", () => {
    const zoomed = computeSubPixelZoomRange(13_670.788, 13_674.194, [0, 16_500]);
    const dur = 13_674.194 - 13_670.788;
    expect(zoomed[0]).toBeCloseTo(13_670.788 - dur * 0.25, 6);
    expect(zoomed[1]).toBeCloseTo(13_674.194 + dur * 0.25, 6);

    const tiny = computeSubPixelZoomRange(100, 100.1, [0, 1000]);
    expect(tiny[1] - tiny[0]).toBeCloseTo(1.0, 6);

    const clipped = computeSubPixelZoomRange(0.1, 0.2, [0, 100]);
    expect(clipped[0]).toBe(0);
    expect(clipped[1]).toBeCloseTo(1.0, 6);
  });

  it("[P1-06 & P1-07 & P1-12] enforces zero pre-sent ruler bars, no premature target focus, independent bitmask overlap, and real P+D divergence times", () => {
    const fx = S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE;

    // #17 before sentMs (908 ms): ZERO phaseSegments, null TTFT/E2EL
    const snapBeforeSent = queryScoreAt(s3Source, 500, { focusedReqId: fx.focusReqId });
    expect(snapBeforeSent.focusedRequestPath?.phaseSegments).toHaveLength(0);
    expect(snapBeforeSent.focusedRequestPath?.ttftMsSoFar).toBeNull();
    expect(snapBeforeSent.focusedRequestPath?.e2elMsSoFar).toBeNull();

    // At 13,669 ms (< targetReserveMs 13,670.788 ms): P01 is owned, D01 MUST NOT be focused/owned prematurely
    const snap13669 = queryScoreAt(s3Source, fx.pauseClockMs, { focusedReqId: fx.focusReqId });
    expect(snap13669.rows.find((r) => r.instanceId === "P01")?.isFocusedRow).toBe(true);
    expect(snap13669.rows.find((r) => r.instanceId === "D01")?.isFocusedRow).toBe(false);

    // At 13,672.491 ms (mid-transfer, >= targetReserveMs): D01 IS owned, and handoff label does NOT leak 3.406 ms
    const snapMid = queryScoreAt(s3Source, fx.timelineMs.payloadMidpointMs, { focusedReqId: fx.focusReqId });
    expect(snapMid.rows.find((r) => r.instanceId === "D01")?.isFocusedRow).toBe(true);
    const handoffRow = snapMid.rows.find((r) => r.kind === "handoff")!;
    const req17Seg = handoffRow.segments.find(
      (s) => s.kind === "transfer-payload" && s.reqId === fx.focusReqId,
    )!;
    expect(req17Seg.label).not.toContain("3.406");
    expect(req17Seg.label).toContain("已传");

    // General bitmask partitioner sets independent bits without if/else masking
    const overlapRes = partitionHandoffWaitIntervals(
      0,
      100,
      {
        behindOtherHeadSpans: [{ start: 0, end: 60 }],
        otherPayloadSpans: [{ start: 40, end: 80 }],
        blockedAtHeadSpans: [{ start: 70, end: 100 }],
      },
      true,
    );
    expect(overlapRes.behindOtherHeadsMs).toBeCloseTo(60, 6);
    expect(overlapRes.linkBusyByOthersMs).toBeCloseTo(40, 6);
    expect(overlapRes.blockedAtHeadByTargetMs).toBeCloseTo(30, 6);
    expect(overlapRes.overlapUnionMs).toBeCloseTo(100, 6);
    expect(overlapRes.uncoveredMs).toBeCloseTo(0, 6);
    expect(overlapRes.overlapMask).toBe(
      HANDOFF_WAIT_REASON_BIT.BEHIND_OTHER_HEADS |
        HANDOFF_WAIT_REASON_BIT.LINK_BUSY_BY_OTHERS |
        HANDOFF_WAIT_REASON_BIT.BLOCKED_AT_HEAD_BY_TARGET,
    );

    // S4 at 68ms: D02 is NOT prematurely owned; divergence carries real P and D decision timestamps
    const snapS4 = queryScoreAt(s4SourceA, 68, { focusedReqId: 4 });
    expect(snapS4.rows.find((r) => r.instanceId === "D02")?.isFocusedRow).toBe(false);
    const div = findFirstGatewayRoutingDivergence(s4SourceA, s4SourceB)!;
    expect(div.decodeDivergence).not.toBeNull();
    expect(div.decodeDivergence!.decodeInstanceA).toBe("D02");
    expect(div.decodeDivergence!.decodeInstanceB).toBe("D04");
    expect(div.decodeDivergence!.timeMsA).toBeCloseTo(3578.57, 1);
    expect(div.decodeDivergence!.timeMsB).toBeCloseTo(1934.21, 1);
  });
});
