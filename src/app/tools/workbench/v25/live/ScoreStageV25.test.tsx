import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  S2_MIXED_2439MS_ITL_FIXTURE,
  S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE,
  S4_4P4D_GATEWAY_AB_FIXTURE,
} from "../../../../../../tests/fixtures/workbench-v25/goldenFixturesV25";
import { ensureKernelsLoaded } from "../../../../../sim/pareto/a3/kernels";
import {
  runPdGatewayAbComparisonSync,
  runWorkbenchSimulationSync,
} from "../../../../../sim/pareto/a3/workbenchTrace";
import { getOrBuildWorkbenchV2Ledger } from "../../../../../sim/pareto/a3/workbenchV2Ledger";
import * as v2Query from "../../../../../sim/pareto/a3/workbenchV2Query";
import {
  createPlayableSourceFromLedger,
  type WorkbenchPlayableSource,
} from "../../../../../sim/pareto/a3/workbenchV2Query";
import { resolveScoreLayoutSpecV25 } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import { findStepForItlInterval, queryScoreAt } from "../../../../../sim/pareto/a3/workbenchV25Selectors";
import {
  computeHexContrastRatio,
  hitTestScore,
  layoutScore,
  paintScoreCanvas,
  SCORE_PALETTES_V25,
} from "../../../../../viz2d/workbench/score";
import { groupContiguousOpSpans, InPlaceLayerLens } from "./InPlaceLayerLens";
import { ScoreStageV25 } from "./ScoreStageV25";

function createRecordingCanvasContext() {
  const fillStyles: string[] = [];
  const strokeStyles: string[] = [];
  let currentFill = "";
  let currentStroke = "";
  const ctx = {
    set fillStyle(v: string) {
      currentFill = v;
    },
    get fillStyle() {
      return currentFill;
    },
    set strokeStyle(v: string) {
      currentStroke = v;
    },
    get strokeStyle() {
      return currentStroke;
    },
    lineWidth: 1,
    globalAlpha: 1,
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    setLineDash: vi.fn(),
    fillRect: vi.fn(() => {
      fillStyles.push(currentFill);
    }),
    strokeRect: vi.fn(() => {
      strokeStyles.push(currentStroke);
    }),
    fill: vi.fn(() => {
      fillStyles.push(currentFill);
    }),
    stroke: vi.fn(() => {
      strokeStyles.push(currentStroke);
    }),
  } as unknown as CanvasRenderingContext2D;
  return { ctx, fillStyles, strokeStyles };
}

describe("V25 Stage 02 ScoreStageV25 geometry, rendering & interaction gates (§1–§2, §7.1)", () => {
  let s2Source: WorkbenchPlayableSource;
  let s3Source: WorkbenchPlayableSource;
  let s4SourceA: WorkbenchPlayableSource;
  let s4SourceB: WorkbenchPlayableSource;

  beforeAll(async () => {
    await ensureKernelsLoaded();
    s2Source = createPlayableSourceFromLedger(
      getOrBuildWorkbenchV2Ledger(
        runWorkbenchSimulationSync({ overrides: S2_MIXED_2439MS_ITL_FIXTURE.overrides }),
      ),
    );
    s3Source = createPlayableSourceFromLedger(
      getOrBuildWorkbenchV2Ledger(
        runWorkbenchSimulationSync({ overrides: S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE.overrides }),
      ),
    );
    const s4Ab = runPdGatewayAbComparisonSync({
      overrides: S4_4P4D_GATEWAY_AB_FIXTURE.sharedOverrides,
    });
    s4SourceA = createPlayableSourceFromLedger(getOrBuildWorkbenchV2Ledger(s4Ab.proxyRun));
    s4SourceB = createPlayableSourceFromLedger(getOrBuildWorkbenchV2Ledger(s4Ab.motorRun));
  });

  it("[S3-UI] renders #17 @ 13669ms headline, 6.876s in-progress wait (no future leak), settled 6.878s/3.406ms, and 0 grid builds", () => {
    const fx = S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE;
    const spy = vi.spyOn(v2Query, "queryKvBlockGridsAt");

    const html13669 = renderToStaticMarkup(
      <div data-workbench="v25">
        <ScoreStageV25
          source={s3Source}
          clockMs={fx.pauseClockMs}
          focusedReqId={fx.focusReqId}
          width={1280}
          height={800}
          siteNavHeight={44}
        />
      </div>,
    );

    expect(spy).toHaveBeenCalledTimes(0);
    expect(html13669).toContain(fx.pauseHeadline);
    expect(html13669).toContain(fx.pauseReadings);
    // In-progress timer must read 6.876 s, NEVER future settled 6.878 s!
    expect(html13669).toContain("已等交接 6.876 s");
    expect(html13669).not.toContain("6.878 s");
    // Continuous KV bars present (no mosaic wall) & single playhead
    expect(html13669).toContain('data-kv-bar="D01"');
    expect(html13669).toContain('data-testid="v25-playhead"');

    // Settled clock after transfer completion shows 6.878 s wait and 3.406 ms transfer
    const htmlSettled = renderToStaticMarkup(
      <div data-workbench="v25">
        <ScoreStageV25
          source={s3Source}
          clockMs={fx.timelineMs.firstTokenMs + 1}
          focusedReqId={fx.focusReqId}
          width={1280}
          height={800}
          siteNavHeight={44}
        />
      </div>,
    );
    expect(htmlSettled).toContain("交接共等 6.878 s，搬运 3.406 ms");
    expect(spy).toHaveBeenCalledTimes(0);
    spy.mockRestore();
  });

  it("[S3-SubPixelDiamond & CanvasZeroPurple] preserves exact 0.209px transfer float width with 24x24 hitbox and 0 active purple at 13669ms", () => {
    const fx = S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE;
    const spec = resolveScoreLayoutSpecV25(1280, 800, 44);
    const snap13669 = queryScoreAt(s3Source, fx.pauseClockMs, {
      focusedReqId: fx.focusReqId,
      viewRangeMs: [0, 15_000],
    });
    const layout13669 = layoutScore(spec, snap13669);

    const handoffRow = layout13669.rows.find((r) => r.kind === "handoff")!;
    const req17Payload = handoffRow.segments.find(
      (s) => s.kind === "transfer-payload" && s.reqId === fx.focusReqId,
    )!;
    expect(req17Payload).toBeDefined();
    // 3.406ms / 15000ms * 920px ≈ 0.2089 px (never artificially widened!)
    expect(req17Payload.widthPx).toBeCloseTo((3.40576 / 15_000) * 920, 2);
    expect(req17Payload.isSubPixel).toBe(true);
    expect(req17Payload.hitRect.width).toBe(24);
    expect(req17Payload.hitRect.height).toBe(24);

    // Hit-testing center of 24x24 diamond returns subpixel-diamond + ±25% zoom range
    const hit = hitTestScore(layout13669, req17Payload.diamondCenter!.x, req17Payload.diamondCenter!.y);
    expect(hit?.kind).toBe("subpixel-diamond");
    if (hit?.kind === "subpixel-diamond") {
      expect(hit.candidates.some((c) => c.eventId === req17Payload.eventId)).toBe(true);
      expect(hit.zoomRangeMs[1] - hit.zoomRangeMs[0]).toBeGreaterThanOrEqual(1);
    }

    // Canvas painter at 13669ms: ZERO purple fill for unreached #17 payload (only historical muted payloads if any)
    // Test focused window [13600, 13700] where NO historical transfer finished inside window, only future #17 exists:
    const snapWindow = queryScoreAt(s3Source, fx.pauseClockMs, {
      focusedReqId: fx.focusReqId,
      viewRangeMs: [13_600, 13_700],
    });
    const layoutWindow = layoutScore(spec, snapWindow);
    const recIdle = createRecordingCanvasContext();
    paintScoreCanvas(recIdle.ctx, layoutWindow, snapWindow, { theme: "porcelain" });
    expect(recIdle.fillStyles).not.toContain(SCORE_PALETTES_V25.porcelain.comm);
    expect(recIdle.strokeStyles).not.toContain(SCORE_PALETTES_V25.porcelain.comm);

    // At 13672.491ms (mid-transfer): purple comm color IS drawn!
    const snapActive = queryScoreAt(s3Source, fx.timelineMs.payloadMidpointMs, {
      focusedReqId: fx.focusReqId,
      viewRangeMs: [13_600, 13_700],
    });
    const layoutActive = layoutScore(spec, snapActive);
    const recActive = createRecordingCanvasContext();
    paintScoreCanvas(recActive.ctx, layoutActive, snapActive, { theme: "basalt" });
    expect(recActive.fillStyles).toContain(SCORE_PALETTES_V25.basalt.comm);
  });

  it("[S2-LayerLens] renders #01 mixed-step headline and expands InPlaceLayerLens with 1+1024+3072+512+3583=8192 & L33 op chain", () => {
    const fx = S2_MIXED_2439MS_ITL_FIXTURE;
    const midItl = (fx.output0Ms + fx.output1Ms) / 2;

    const stageHtml = renderToStaticMarkup(
      <div data-workbench="v25">
        <ScoreStageV25
          source={s2Source}
          clockMs={midItl}
          focusedReqId={fx.focusReqId}
          width={1440}
          height={900}
          siteNavHeight={44}
        />
      </div>,
    );
    expect(stageHtml).toContain("#01 的 1 个 Decode token 与 4 条预填充共用本步 · ITL 2.439 s");

    const step = findStepForItlInterval(s2Source, fx.focusReqId, fx.focusIntervalIndex)!;
    // Step 1 midpoint = 2358.963947322637 ms (P1-08)
    const stepMidpointMs = step.startMs + (step.frameEndMs - step.startMs) / 2;
    expect(stepMidpointMs).toBeCloseTo(2358.963947, 3);
    const lensHtml = renderToStaticMarkup(
      <div data-workbench="v25">
        <InPlaceLayerLens
          source={s2Source}
          target={{
            runId: s2Source.identity.runId,
            lane: step.lane,
            stepIndex: step.stepIndex,
            stepRangeMs: [step.startMs, step.frameEndMs],
            parentRangeMs: [0, s2Source.playbackEndMs],
            zoomScale: "ms",
            zoomFactor: 10,
            layerIndex: 33,
            opIndex: null,
            reqId: fx.focusReqId,
            intervalIndex: fx.focusIntervalIndex,
          }}
          rect={{ x: 24, y: 300, width: 1232, height: 180 }}
          onSelectLayer={() => {}}
          onPinRequest={() => {}}
          onClose={() => {}}
        />
      </div>,
    );

    expect(lensHtml).toContain("8192/8192");
    expect(lensHtml).toContain("#01 Decode ×1");
    expect(lensHtml).toContain("#05 Prefill ×3583");
    expect(lensHtml).toContain("L33");
    expect(lensHtml).toContain("融合投影");
    expect(lensHtml).toContain("稀疏注意力");
    expect(lensHtml).toContain('data-testid="v25-lens-op-track"');
    expect(lensHtml).toContain("L30 索引复用");

    // Verify contiguous op grouping on L33 preserves all 23 raw ops, duration conservation, and ~72% sparse attention
    const clock = s2Source.resolveCompiledClock(step.lane, step.stepIndex)!;
    const l33 = clock.layers.find((l) => l.layerIndex === 33)!;
    const spans = groupContiguousOpSpans(l33.operations, l33);
    const totalRawOps = spans.reduce((acc, sp) => acc + sp.children.length, 0);
    expect(totalRawOps).toBe(l33.operations.length);
    const totalSpanMs = spans.reduce((acc, sp) => acc + sp.durationMs, 0);
    expect(totalSpanMs).toBeCloseTo(l33.durationMs, 6);
    const attSpan = spans.find((sp) => sp.family === "att")!;
    expect(attSpan.shareOfLayerPct).toBeGreaterThan(65);
    expect(attSpan.shareOfLayerPct).toBeLessThan(80);
  });

  it("[S4-4P4D-1280x800] closes 800px with zero overlap across 8 machines, >=35.70% whitespace, and honest teaching-model label", () => {
    const spec = resolveScoreLayoutSpecV25(1280, 800, 44);
    const snap = queryScoreAt(s4SourceA, 68, { focusedReqId: 4 });
    const layout = layoutScore(spec, snap);

    // 8 machine rows + ingress + handoff + output + ruler = 12 rows
    expect(layout.rows).toHaveLength(12);
    const machines = layout.rows.filter((r) => r.kind === "prefillInstance" || r.kind === "decodeInstance");
    expect(machines).toHaveLength(8);

    // Strictly contiguous, zero overlap, exact 800px closure with bottom bar!
    for (let i = 1; i < layout.rows.length; i++) {
      expect(layout.rows[i]!.viewportY0).toBe(layout.rows[i - 1]!.viewportY1);
      expect(layout.rows[i]!.height).toBeGreaterThan(0);
    }
    expect(layout.rows[0]!.viewportY0).toBe(196);
    expect(layout.rows[layout.rows.length - 1]!.viewportY1).toBe(752);
    expect(spec.bands.bottomBar.y0).toBe(752);
    expect(spec.bands.bottomBar.y1).toBe(800);
    expect(spec.whitespaceBudget.guaranteedViewportWhitespaceRatio).toBeGreaterThanOrEqual(0.357);
    expect(spec.whitespaceBudget.guaranteedWorkAreaWhitespaceRatio).toBeGreaterThanOrEqual(0.38);

    // Follow mode collapses to <=3 machine rows, each <= 80px
    const snapFollow = queryScoreAt(s4SourceA, 68, { mode: "follow", focusedReqId: 4 });
    const layoutFollow = layoutScore(spec, snapFollow, { mode: "follow" });
    const followMachines = layoutFollow.rows.filter(
      (r) => r.kind === "prefillInstance" || r.kind === "decodeInstance",
    );
    expect(followMachines.length).toBeLessThanOrEqual(3);
    for (const fm of followMachines) {
      expect(fm.height).toBeLessThanOrEqual(80);
    }

    // S4 UI renders first divergence #05 @ 68ms (P01->P04) and uses teaching model label on B
    const htmlA = renderToStaticMarkup(
      <div data-workbench="v25">
        <ScoreStageV25
          source={s4SourceA}
          comparisonSourceB={s4SourceB}
          clockMs={68}
          focusedReqId={4}
          width={1280}
          height={800}
          siteNavHeight={44}
        />
      </div>,
    );
    expect(htmlA).toContain("首个分歧 #05 @ 68ms (P01→P04)");
    expect(htmlA).toContain("轮询 Proxy");

    const htmlB = renderToStaticMarkup(
      <div data-workbench="v25">
        <ScoreStageV25
          source={s4SourceB}
          clockMs={68}
          focusedReqId={4}
          width={1280}
          height={800}
          siteNavHeight={44}
        />
      </div>,
    );
    expect(htmlB).toContain("KV 感知均衡（教学模型）");
    expect(htmlB).not.toContain("motor-kv-aware");

    // P1-12: Fixed A->B divergence direction even when viewing B with comparisonSourceB=A, plus explicit ▾ indicator
    const htmlBWithCompare = renderToStaticMarkup(
      <div data-workbench="v25">
        <ScoreStageV25
          source={s4SourceB}
          comparisonSourceB={s4SourceA}
          activeSide="B"
          clockMs={68}
          focusedReqId={4}
          width={1280}
          height={800}
          siteNavHeight={44}
          onToggleGatewayPolicy={() => {}}
        />
      </div>,
    );
    expect(htmlBWithCompare).toContain("首个分歧 #05 @ 68ms (P01→P04)");
    expect(htmlBWithCompare).toContain("D 选路 D02→D04");
    expect(htmlBWithCompare).toContain("▾");
  });

  it("[V25-Regression: P1-06, P1-07, P1-09, P1-13, P2-04] enforces mid-transfer honesty, pre-sent zero ruler, 4P4D lens closure <=752px, narrow-window clipping, and Basalt >=3.0 contrast", () => {
    const fx = S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE;

    // P1-06 & P2-04: At 13,672.491 ms (mid-transfer), NEVER leak settled 3.406 ms; render active payload indicator
    const htmlMid = renderToStaticMarkup(
      <div data-workbench="v25">
        <ScoreStageV25
          source={s3Source}
          clockMs={fx.timelineMs.payloadMidpointMs}
          focusedReqId={fx.focusReqId}
          width={1440}
          height={900}
          siteNavHeight={44}
          theme="basalt"
        />
      </div>,
    );
    expect(htmlMid).toContain("交接已等 6.878 s · 正在搬运（已传 1.70 ms / 50%）");
    // #17's ruler anchor and #17's handoff sub-pixel hit button MUST NOT leak settled 3.406 ms before transferEndAckMs
    const rulerAnchorMatch = htmlMid.match(/data-testid="v25-request-ruler-anchor"[\s\S]*?<\/div><\/div>/);
    expect(rulerAnchorMatch?.[0]).not.toContain("3.406");
    const req17HitMatch = htmlMid.match(/data-subpixel-hit="handoff-payload:R16"[^>]*>/);
    expect(req17HitMatch?.[0]).toContain("已传 1.70 ms");
    expect(req17HitMatch?.[0]).not.toContain("3.406");
    expect(htmlMid).toContain('data-testid="v25-active-payload-indicator"');

    // P1-07: #17 before 908 ms has 0 ruler phase bars; completed #17 displays E2EL 15.270 s; narrow window clips ticks
    const spec1280 = resolveScoreLayoutSpecV25(1280, 800, 44);
    const snapPre = queryScoreAt(s3Source, 900, { focusedReqId: fx.focusReqId });
    const layoutPre = layoutScore(spec1280, snapPre);
    expect(layoutPre.ruler.phaseBars).toHaveLength(0);

    const htmlCompleted = renderToStaticMarkup(
      <div data-workbench="v25">
        <ScoreStageV25
          source={s3Source}
          clockMs={fx.timelineMs.completedMs + 10}
          focusedReqId={fx.focusReqId}
          width={1280}
          height={800}
          siteNavHeight={44}
        />
      </div>,
    );
    expect(htmlCompleted).toContain("E2EL 15.270 s");

    const snapNarrow = queryScoreAt(s3Source, fx.timelineMs.completedMs, {
      focusedReqId: fx.focusReqId,
      viewRangeMs: [13_670, 13_676],
    });
    const layoutNarrow = layoutScore(spec1280, snapNarrow);
    for (const tick of layoutNarrow.ruler.outputTicks) {
      expect(tick.x).toBeGreaterThanOrEqual(layoutNarrow.ruler.rect.x - 1);
      expect(tick.x).toBeLessThanOrEqual(layoutNarrow.ruler.rect.x + layoutNarrow.ruler.rect.width + 1);
    }
    for (const gap of layoutNarrow.ruler.itlGaps) {
      expect(gap.hitRect.x).toBeGreaterThanOrEqual(layoutNarrow.ruler.rect.x - 1);
      expect(gap.hitRect.x + gap.hitRect.width).toBeLessThanOrEqual(
        layoutNarrow.ruler.rect.x + layoutNarrow.ruler.rect.width + 1,
      );
    }

    // P1-09: 1280x800 & 1440x900 4P4D with LayerLens open MUST keep requestRuler.viewportY1 <= bottomBar.y0 (<= 752 / 852)
    for (const [w, h] of [
      [1280, 800],
      [1440, 900],
      [1680, 1050],
      [1920, 1080],
      [2560, 1440],
    ] as const) {
      const spec = resolveScoreLayoutSpecV25(w, h, 44);
      const snapS4 = queryScoreAt(s4SourceA, 68, {
        focusedReqId: 4,
        layerLensTarget: {
          runId: s4SourceA.identity.runId,
          lane: { instanceId: "P01", laneIndex: 0 },
          stepIndex: 0,
          stepRangeMs: [68, 200],
          parentRangeMs: [0, s4SourceA.playbackEndMs],
          zoomScale: "ms",
          zoomFactor: 10,
          layerIndex: 33,
          opIndex: null,
          reqId: 4,
          intervalIndex: null,
        },
      });
      const layoutLens = layoutScore(spec, snapS4, { showLayerLens: true });
      const rulerRow = layoutLens.rows.find((r) => r.kind === "requestRuler")!;
      expect(layoutLens.layerLensRect).not.toBeNull();
      expect(layoutLens.layerLensRect!.height).toBeGreaterThanOrEqual(128);
      expect(rulerRow.height).toBeGreaterThanOrEqual(56);
      expect(rulerRow.viewportY1).toBeLessThanOrEqual(spec.bands.bottomBar.y0);
    }

    // P1-13: Basalt & Porcelain non-focused compute bar contrast MUST be >= 3.2:1 against canvas
    expect(
      computeHexContrastRatio(SCORE_PALETTES_V25.basalt.weightDim, SCORE_PALETTES_V25.basalt.canvas),
    ).toBeGreaterThanOrEqual(3.2);
    expect(
      computeHexContrastRatio(SCORE_PALETTES_V25.porcelain.weightDim, SCORE_PALETTES_V25.porcelain.canvas),
    ).toBeGreaterThanOrEqual(3.2);
  });
});
