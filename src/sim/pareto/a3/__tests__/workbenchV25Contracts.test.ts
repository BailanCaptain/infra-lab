import { describe, expect, it } from "vitest";
import {
  AISBENCH_P99_36_SAMPLES_FIXTURE,
  AISBENCH_TPOT_VS_ITL_TWO_REQ_FIXTURE,
  S1_70K_BLOCKED_FIXTURE,
  S2_MIXED_2439MS_ITL_FIXTURE,
  S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE,
  S4_4P4D_GATEWAY_AB_FIXTURE,
  S5_C24_BATCH4096_GOODPUT_FIXTURE,
} from "../../../../../tests/fixtures/workbench-v25/goldenFixturesV25";
import {
  type Axis,
  createEmptySweepPointSummary,
  DEFAULT_CLOSED_CONCURRENCIES,
  DEFAULT_OPEN_RATES,
  DEFAULT_V25_SLO,
  formatAxisKey,
  resolveScoreLayoutSpecV25,
  SWEEP_PHYSICS_SUMMARY_KEYS,
  SWEEP_SIM_SUMMARY_KEYS,
} from "../workbenchV25Contracts";

describe("V25 Score five-tier layout geometry (§2.1 & §2.2)", () => {
  const FIVE_TIERS = [
    {
      width: 1280,
      height: 800,
      siteNavHeight: 44,
      expectedN: 52,
      expectedWorkArea: 748,
      expectedContent: 652,
      expectedMarginX: 24,
      expectedAnchorW: 288,
      expectedTimeStartX: 336,
      expectedTimeW: 920,
      expectedHeadline: 64,
      expectedAxis: 32,
      expectedQueue: 32,
      expectedMachineRow: 48,
      expectedHandoff: 48,
      expectedOutput: 32,
      expectedRuler: 60,
      expectedCleanCells: 1428,
      expectedMinViewportRatio: 0.357,
    },
    {
      width: 1440,
      height: 900,
      siteNavHeight: 44,
      expectedN: 52,
      expectedWorkArea: 848,
      expectedContent: 752,
      expectedMarginX: 32,
      expectedAnchorW: 312,
      expectedTimeStartX: 368,
      expectedTimeW: 1040,
      expectedHeadline: 80,
      expectedAxis: 48,
      expectedQueue: 48,
      expectedMachineRow: 48,
      expectedHandoff: 64,
      expectedOutput: 48,
      expectedRuler: 80,
      expectedCleanCells: 1966,
      expectedMinViewportRatio: 0.3883,
    },
    {
      width: 1680,
      height: 1050,
      siteNavHeight: 44,
      expectedN: 52,
      expectedWorkArea: 998,
      expectedContent: 902,
      expectedMarginX: 40,
      expectedAnchorW: 336,
      expectedTimeStartX: 400,
      expectedTimeW: 1240,
      expectedHeadline: 80,
      expectedAxis: 48,
      expectedQueue: 48,
      expectedMachineRow: 64,
      expectedHandoff: 64,
      expectedOutput: 48,
      expectedRuler: 102,
      expectedCleanCells: 3133,
      expectedMinViewportRatio: 0.4546,
    },
    {
      width: 1920,
      height: 1080,
      siteNavHeight: 50,
      expectedN: 52,
      expectedWorkArea: 1028,
      expectedContent: 932,
      expectedMarginX: 48,
      expectedAnchorW: 360,
      expectedTimeStartX: 432,
      expectedTimeW: 1440,
      expectedHeadline: 96,
      expectedAxis: 48,
      expectedQueue: 48,
      expectedMachineRow: 64,
      expectedHandoff: 64,
      expectedOutput: 48,
      expectedRuler: 116,
      expectedCleanCells: 3612,
      expectedMinViewportRatio: 0.4459,
    },
    {
      width: 2560,
      height: 1440,
      siteNavHeight: 56,
      expectedN: 56,
      expectedWorkArea: 1384,
      expectedContent: 1288,
      expectedMarginX: 64,
      expectedAnchorW: 424,
      expectedTimeStartX: 512,
      expectedTimeW: 1984,
      expectedHeadline: 112,
      expectedAxis: 64,
      expectedQueue: 64,
      expectedMachineRow: 96,
      expectedHandoff: 80,
      expectedOutput: 64,
      expectedRuler: 136,
      expectedCleanCells: 6296,
      expectedMinViewportRatio: 0.4372,
    },
  ] as const;

  for (const t of FIVE_TIERS) {
    it(`closes exact pixel height and >=35.70% whitespace budget at ${t.width}x${t.height}`, () => {
      const spec = resolveScoreLayoutSpecV25(t.width, t.height, t.siteNavHeight);

      expect(spec.widthTier).toBe(t.width);
      expect(spec.heightTier).toBe(t.width);
      expect(spec.isCompactScroll).toBe(false);
      expect(spec.siteNavReservedHeight).toBe(t.expectedN);
      expect(spec.workAreaHeight).toBe(t.expectedWorkArea);
      expect(spec.contentHeight).toBe(t.expectedContent);

      // Horizontal geometry: X = M + anchor + 24, L = W - M - X
      expect(spec.marginX).toBe(t.expectedMarginX);
      expect(spec.anchorWidth).toBe(t.expectedAnchorW);
      expect(spec.timeStartX).toBe(t.expectedTimeStartX);
      expect(spec.timeWidth).toBe(t.expectedTimeW);
      expect(spec.timeStartX).toBe(spec.marginX + spec.anchorWidth + 24);
      expect(spec.timeWidth).toBe(t.width - spec.marginX - spec.timeStartX);

      // Vertical band geometry
      expect(spec.headlineHeight).toBe(t.expectedHeadline);
      expect(spec.timeAxisHeight).toBe(t.expectedAxis);
      expect(spec.ingressQueueHeight).toBe(t.expectedQueue);
      expect(spec.machineRowHeight).toBe(t.expectedMachineRow);
      expect(spec.prefillPoolHeight).toBe(t.expectedMachineRow * 4);
      expect(spec.handoffHeight).toBe(t.expectedHandoff);
      expect(spec.decodePoolHeight).toBe(t.expectedMachineRow * 4);
      expect(spec.outputStreamHeight).toBe(t.expectedOutput);
      expect(spec.requestRulerHeight).toBe(t.expectedRuler);

      // Exact total closure: N + 48 + headline + axis + queue + P*4 + handoff + D*4 + output + ruler + 48 === H
      const totalHeight =
        spec.siteNavReservedHeight +
        spec.topBarHeight +
        spec.headlineHeight +
        spec.timeAxisHeight +
        spec.ingressQueueHeight +
        spec.prefillPoolHeight +
        spec.handoffHeight +
        spec.decodePoolHeight +
        spec.outputStreamHeight +
        spec.requestRulerHeight +
        spec.bottomBarHeight;
      expect(totalHeight).toBe(t.height);
      expect(spec.contentBandsTotalHeight).toBe(t.expectedContent);
      expect(spec.bands.bottomBar.y1).toBe(t.height);

      // Contiguous vertical bands with zero gaps or overlap
      expect(spec.bands.siteNav.y0).toBe(0);
      expect(spec.bands.topBar.y0).toBe(spec.bands.siteNav.y1);
      expect(spec.bands.headline.y0).toBe(spec.bands.topBar.y1);
      expect(spec.bands.timeAxis.y0).toBe(spec.bands.headline.y1);
      expect(spec.bands.ingressQueue.y0).toBe(spec.bands.timeAxis.y1);
      expect(spec.bands.prefillPool.y0).toBe(spec.bands.ingressQueue.y1);
      expect(spec.bands.handoff.y0).toBe(spec.bands.prefillPool.y1);
      expect(spec.bands.decodePool.y0).toBe(spec.bands.handoff.y1);
      expect(spec.bands.outputStream.y0).toBe(spec.bands.decodePool.y1);
      expect(spec.bands.requestRuler.y0).toBe(spec.bands.outputStream.y1);
      expect(spec.bands.bottomBar.y0).toBe(spec.bands.requestRuler.y1);

      // §2.2 16x16 grid guaranteed whitespace floor
      expect(spec.whitespaceBudget.guaranteedCleanCells4P4D).toBe(t.expectedCleanCells);
      expect(spec.whitespaceBudget.guaranteedViewportWhitespaceRatio).toBeGreaterThanOrEqual(
        t.expectedMinViewportRatio,
      );
      expect(spec.whitespaceBudget.guaranteedViewportWhitespaceRatio).toBeGreaterThanOrEqual(0.357);
      expect(spec.whitespaceBudget.guaranteedWorkAreaWhitespaceRatio).toBeGreaterThanOrEqual(0.35);
    });
  }

  it("matches exact 1280x800 absolute y-coordinates and 1428 clean cells (35.70% / 38.18%)", () => {
    const spec = resolveScoreLayoutSpecV25(1280, 800, 44);
    expect(spec.bands.siteNav).toEqual({ y0: 0, y1: 52, height: 52 });
    expect(spec.bands.topBar).toEqual({ y0: 52, y1: 100, height: 48 });
    expect(spec.bands.headline).toEqual({ y0: 100, y1: 164, height: 64 });
    expect(spec.bands.timeAxis).toEqual({ y0: 164, y1: 196, height: 32 });
    expect(spec.bands.ingressQueue).toEqual({ y0: 196, y1: 228, height: 32 });
    expect(spec.bands.prefillPool).toEqual({ y0: 228, y1: 420, height: 192 });
    expect(spec.bands.handoff).toEqual({ y0: 420, y1: 468, height: 48 });
    expect(spec.bands.decodePool).toEqual({ y0: 468, y1: 660, height: 192 });
    expect(spec.bands.outputStream).toEqual({ y0: 660, y1: 692, height: 32 });
    expect(spec.bands.requestRuler).toEqual({ y0: 692, y1: 752, height: 60 });
    expect(spec.bands.bottomBar).toEqual({ y0: 752, y1: 800, height: 48 });

    expect(spec.whitespaceBudget.guaranteedCleanCells4P4D).toBe(1428);
    expect(spec.whitespaceBudget.guaranteedViewportWhitespaceRatio).toBeCloseTo(0.357, 6);
    expect(spec.whitespaceBudget.guaranteedWorkAreaWhitespaceRatio).toBeCloseTo(
      (1428 * 256) / (1280 * 748),
      6,
    );
  });

  it("shrinks request ruler to 56px at 1280x800 when actual SiteNav is 56px without scrolling", () => {
    const spec = resolveScoreLayoutSpecV25(1280, 800, 56);
    expect(spec.isCompactScroll).toBe(false);
    expect(spec.siteNavReservedHeight).toBe(56);
    expect(spec.contentHeight).toBe(648);
    expect(spec.requestRulerHeight).toBe(56);
    expect(spec.bands.bottomBar.y1).toBe(800);
  });

  it("enables compact vertical scrolling below 800px while preserving >=48px machine rows", () => {
    const spec = resolveScoreLayoutSpecV25(1280, 720, 44);
    expect(spec.isCompactScroll).toBe(true);
    expect(spec.machineRowHeight).toBe(48);
    expect(spec.requestRulerHeight).toBe(60);
    expect(spec.bands.bottomBar.y1).toBe(720);
  });

  it("allocates surplus height to requestRuler when height exceeds tier minimum", () => {
    const spec = resolveScoreLayoutSpecV25(1920, 1200, 50);
    expect(spec.widthTier).toBe(1920);
    expect(spec.heightTier).toBe(1920);
    expect(spec.isCompactScroll).toBe(false);
    expect(spec.requestRulerHeight).toBe(116 + 120);
    expect(spec.bands.bottomBar.y1).toBe(1200);
  });
});

describe("V25 frozen constants and formatAxisKey uniqueness", () => {
  it("freezes canonical default SLO and sweep axes", () => {
    expect(DEFAULT_V25_SLO).toEqual({
      ttftMs: 8000,
      tpotMs: 150,
      e2elMs: 30000,
      maxItlMs: null,
      singleToken: "zeroForSlo",
      requireUntruncated: false,
    });
    expect(DEFAULT_CLOSED_CONCURRENCIES).toEqual([1, 2, 4, 8, 12, 16, 24, 32, 48, 64]);
    expect(DEFAULT_OPEN_RATES).toEqual([0.5, 1, 2, 4, 6, 8, 12, 16]);
  });

  it("produces unique, deterministic, separator-safe keys across all Axis variants", () => {
    const axes: readonly Axis[] = [
      { kind: "closed", concurrency: 1 },
      { kind: "closed", concurrency: 24 },
      { kind: "open", rate: 1, burstiness: 1, clientCap: null },
      { kind: "open", rate: 1, burstiness: 1, clientCap: 64 },
      { kind: "open", rate: 1, burstiness: 0.5, clientCap: null },
      { kind: "open", rate: 2, burstiness: 1, clientCap: null },
      { kind: "trace", traceKey: "glm52-36" },
      { kind: "trace", traceKey: "glm52-36:c=24" },
      { kind: "trace", traceKey: "closed:c=24" },
      { kind: "isolatedSingleReq", sourceRunId: "run-1", sourceReqId: 16 },
      { kind: "isolatedSingleReq", sourceRunId: "run-1", sourceReqId: 17 },
      { kind: "isolatedSingleReq", sourceRunId: "run-1:req=16", sourceReqId: 0 },
    ];

    const keys = axes.map(formatAxisKey);
    expect(new Set(keys).size).toBe(axes.length);

    // Deterministic repeatability and -0 normalization
    expect(formatAxisKey({ kind: "closed", concurrency: -0 })).toBe(
      formatAxisKey({ kind: "closed", concurrency: 0 }),
    );
    expect(formatAxisKey(axes[2]!)).toBe(
      formatAxisKey({ kind: "open", rate: 1, burstiness: 1, clientCap: null }),
    );
  });

  it("exposes all 15 fixed SweepPointSummary keys initialized to null", () => {
    const empty = createEmptySweepPointSummary();
    const allKeys = [...SWEEP_SIM_SUMMARY_KEYS, ...SWEEP_PHYSICS_SUMMARY_KEYS];
    expect(Object.keys(empty).sort()).toEqual([...allKeys].sort());
    for (const key of allKeys) {
      expect(empty[key]).toBeNull();
    }
  });
});

describe("V25 golden fixture self-consistency checks (§1.1, §3.4, §5.2, §7.1)", () => {
  it("verifies S1 block deficit bytes and prescription headroom", () => {
    const kv = S1_70K_BLOCKED_FIXTURE.kvAdmission;
    expect(kv.requiredBlocksForMaxLen - kv.usableBlocksPoint).toBe(kv.deficitBlocks);
    expect(kv.deficitBlocks * kv.kvBytesPerBlock).toBe(kv.deficitBytes);
    expect(Number((kv.deficitBytes / 1024 ** 3).toFixed(3))).toBe(kv.deficitDisplayGiB);
    expect(
      S1_70K_BLOCKED_FIXTURE.prescriptions.keep70k.usableBlocksRange[0] -
        S1_70K_BLOCKED_FIXTURE.prescriptions.keep70k.requiredBlocks,
    ).toBe(S1_70K_BLOCKED_FIXTURE.prescriptions.keep70k.lowerBoundHeadroomBlocks);
  });

  it("verifies S2 ITL difference and co-batched token sum", () => {
    expect(S2_MIXED_2439MS_ITL_FIXTURE.output1Ms - S2_MIXED_2439MS_ITL_FIXTURE.output0Ms).toBeCloseTo(
      S2_MIXED_2439MS_ITL_FIXTURE.itlMs,
      6,
    );
    const sum = S2_MIXED_2439MS_ITL_FIXTURE.coBatchStep.scheduledTokensBreakdown.reduce((a, b) => a + b, 0);
    expect(sum).toBe(S2_MIXED_2439MS_ITL_FIXTURE.coBatchStep.totalScheduledTokens);
  });

  it("verifies S3 #17 seven frames and mutually exclusive handoff wait sum", () => {
    const w = S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE.handoffWaitBreakdownMs;
    const t = S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE.timelineMs;
    expect(w.behindOtherHeadsMs + w.linkBusyByOthersMs + w.blockedAtHeadByTargetMs).toBeCloseTo(
      w.totalWaitMs,
      6,
    );
    expect(t.targetReserveAndReadMs - t.prefillEndMs).toBeCloseTo(w.totalWaitMs, 6);
    expect(t.transferEndAckMs - t.targetReserveAndReadMs).toBeCloseTo(w.payloadTransferMs, 6);
    expect((t.targetReserveAndReadMs + t.transferEndAckMs) / 2).toBeCloseTo(t.payloadMidpointMs, 6);
    expect(S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE.pauseClockMs - t.prefillEndMs).toBeCloseTo(
      w.inProgressWaitAt13669Ms,
      6,
    );
    expect(S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE.sevenFrames).toHaveLength(7);
  });

  it("verifies S4, S5 and AISBench micro-fixture identities", () => {
    expect(S4_4P4D_GATEWAY_AB_FIXTURE.firstRoutingDivergence.timeMs).toBe(68);
    expect(
      S5_C24_BATCH4096_GOODPUT_FIXTURE.summary.passedB - S5_C24_BATCH4096_GOODPUT_FIXTURE.summary.passedA,
    ).toBe(S5_C24_BATCH4096_GOODPUT_FIXTURE.summary.netDelta);
    expect(
      S5_C24_BATCH4096_GOODPUT_FIXTURE.summary.gainedCount -
        S5_C24_BATCH4096_GOODPUT_FIXTURE.summary.lostCount,
    ).toBe(S5_C24_BATCH4096_GOODPUT_FIXTURE.summary.netDelta);
    expect(
      S5_C24_BATCH4096_GOODPUT_FIXTURE.summary.passedA /
        S5_C24_BATCH4096_GOODPUT_FIXTURE.summary.windowDurationSecA,
    ).toBeCloseTo(S5_C24_BATCH4096_GOODPUT_FIXTURE.summary.goodputReqPerSecA, 5);
    expect(
      AISBENCH_P99_36_SAMPLES_FIXTURE.lowerWeight + AISBENCH_P99_36_SAMPLES_FIXTURE.upperWeight,
    ).toBeCloseTo(1, 10);
    expect(AISBENCH_TPOT_VS_ITL_TWO_REQ_FIXTURE.expectedItlP99Ms).toBe(92.8);
  });
});
