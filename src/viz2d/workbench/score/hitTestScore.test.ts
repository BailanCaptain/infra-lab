import { describe, expect, it, vi } from "vitest";
import type { ScoreSnapshotV25 } from "../../../sim/pareto/a3/workbenchV25Contracts";
import { hitTestScore } from "./hitTestScore";
import type { ScoreLayoutGeometryV25, ScoreLayoutSegmentV25 } from "./layoutScore";
import { paintScoreCanvas } from "./paintScoreCanvas";

function makeLayout(clockMs: number, segments: ScoreLayoutSegmentV25[]): ScoreLayoutGeometryV25 {
  const trackRect = { x: 100, y: 40, width: 400, height: 48 };
  return {
    width: 600,
    contentHeight: 200,
    clockMs,
    timeScale: {
      startMs: 0,
      endMs: 100,
      timeStartX: 100,
      timeWidth: 400,
      xAt: (t: number) => 100 + t * 4,
      tAt: (x: number) => (x - 100) / 4,
    },
    ruler: {
      rect: { x: 100, y: 120, width: 400, height: 60 },
      barY0: 140,
      barY1: 150,
      baselineY: 168,
      phaseBars: [],
      ttftBracket: null,
      e2elBracket: null,
      outputTicks: [],
      itlGaps: [
        {
          intervalIndex: 0,
          reqId: 1,
          startMs: 10,
          endMs: 20,
          itlMs: 10,
          x0: 140,
          x1: 180,
          hitRect: { x: 140, y: 130, width: 40, height: 24 },
        },
        {
          intervalIndex: 1,
          reqId: 1,
          startMs: 15,
          endMs: 25,
          itlMs: 10,
          x0: 160,
          x1: 200,
          hitRect: { x: 160, y: 130, width: 40, height: 24 },
        },
      ],
      isolatedBaseline: null,
    },
    rows: [
      {
        rowId: "handoff",
        kind: "handoff",
        label: "KV 传输",
        instanceId: null,
        y0: 40,
        y1: 88,
        viewportY0: 40,
        viewportY1: 88,
        height: 48,
        centerY: 64,
        inkY0: 56,
        inkY1: 72,
        inkCenterY: 64,
        anchorRect: { x: 0, y: 40, width: 96, height: 48 },
        anchorSubRects: null,
        trackRect,
        isCompressedSummary: false,
        segments,
      },
    ],
  } as unknown as ScoreLayoutGeometryV25;
}

describe("hitTestScore", () => {
  it("ignores unrendered future wide transfer-payload bars while allowing reached bars and sub-pixel diamonds", () => {
    const wideFutureTransfer: ScoreLayoutSegmentV25 = {
      eventId: "tx-wide",
      rowId: "handoff",
      kind: "transfer-payload",
      startMs: 50,
      endMs: 70,
      reqId: 1,
      reqIds: [1],
      lane: null,
      stepIndex: null,
      label: "KV transfer",
      x0: 300,
      x1: 380,
      widthPx: 80,
      y0: 56,
      y1: 72,
      centerY: 64,
      isSubPixel: false,
      diamondCenter: null,
      hitRect: { x: 300, y: 56, width: 80, height: 16 },
      zoomRangeMs: null,
    };
    const subpixelFutureTransfer: ScoreLayoutSegmentV25 = {
      eventId: "tx-sub",
      rowId: "handoff",
      kind: "transfer-payload",
      startMs: 80,
      endMs: 80.1,
      reqId: 2,
      reqIds: [2],
      lane: null,
      stepIndex: null,
      label: "Tiny KV transfer",
      x0: 420,
      x1: 420.4,
      widthPx: 0.4,
      y0: 56,
      y1: 72,
      centerY: 64,
      isSubPixel: true,
      diamondCenter: { x: 420.2, y: 64 },
      hitRect: { x: 408.2, y: 52, width: 24, height: 24 },
      zoomRangeMs: [79, 81],
    };

    const beforeClock = makeLayout(30, [wideFutureTransfer, subpixelFutureTransfer]);
    const futureWideHit = hitTestScore(beforeClock, 340, 64);
    expect(futureWideHit?.kind).toBe("time-track");

    const futureSubpixelHit = hitTestScore(beforeClock, 420, 64);
    expect(futureSubpixelHit?.kind).toBe("subpixel-diamond");

    const atClock = makeLayout(55, [wideFutureTransfer, subpixelFutureTransfer]);
    const liveWideHit = hitTestScore(atClock, 340, 64);
    expect(liveWideHit?.kind).toBe("segment");
    if (liveWideHit?.kind === "segment") {
      expect(liveWideHit.segment.eventId).toBe("tx-wide");
    }
  });

  it("picks top-painted ITL gap on overlap in reverse order", () => {
    const layout = makeLayout(50, []);
    const hit = hitTestScore(layout, 170, 140);
    expect(hit?.kind).toBe("itl-gap");
    if (hit?.kind === "itl-gap") {
      expect(hit.gap.intervalIndex).toBe(1);
    }
  });

  it("matches exact reverse-paint-order and multi-bucket spatial lookup across 240 segments", () => {
    const segments: ScoreLayoutSegmentV25[] = [];
    for (let i = 0; i < 200; i++) {
      const x0 = 100 + i * 2;
      segments.push({
        eventId: `seg-${i}`,
        rowId: "handoff",
        kind: "compute-decode",
        startMs: i * 0.5,
        endMs: i * 0.5 + 1.5,
        reqId: i % 5,
        reqIds: [i % 5],
        lane: { instanceId: "D01", laneIndex: 0 },
        stepIndex: i,
        label: `step ${i}`,
        x0,
        x1: x0 + 6,
        widthPx: 6,
        y0: 56,
        y1: 72,
        centerY: 64,
        isSubPixel: false,
        diamondCenter: null,
        hitRect: { x: x0, y: 56, width: 6, height: 16 },
        zoomRangeMs: null,
      });
    }
    // Overlapping top segment spanning multiple 32px buckets
    segments.push({
      eventId: "top-wide",
      rowId: "handoff",
      kind: "compute-mixed",
      startMs: 10,
      endMs: 40,
      reqId: 3,
      reqIds: [3],
      lane: { instanceId: "D01", laneIndex: 0 },
      stepIndex: 999,
      label: "top-wide",
      x0: 140,
      x1: 260,
      widthPx: 120,
      y0: 56,
      y1: 72,
      centerY: 64,
      isSubPixel: false,
      diamondCenter: null,
      hitRect: { x: 140, y: 56, width: 120, height: 16 },
      zoomRangeMs: null,
    });

    const layout = makeLayout(200, segments);
    // Inside top-wide across multiple 32px buckets -> top-wide wins
    for (const probeX of [145, 192, 255]) {
      const hit = hitTestScore(layout, probeX, 64);
      expect(hit?.kind).toBe("segment");
      if (hit?.kind === "segment") expect(hit.segment.eventId).toBe("top-wide");
    }
    // Outside top-wide -> highest-index overlapping segment wins (reverse paint order)
    const lateHit = hitTestScore(layout, 303, 64);
    expect(lateHit?.kind).toBe("segment");
    if (lateHit?.kind === "segment") {
      // x0 = 100 + i*2 <= 303 <= x0 + 6 => i in [99, 101], highest index is 101
      expect(lateHit.segment.eventId).toBe("seg-101");
    }
  });

  it("batches paintScoreCanvas draw calls while preserving vector diagonal KV hatch", () => {
    const segments: ScoreLayoutSegmentV25[] = [];
    for (let i = 0; i < 80; i++) {
      const x0 = 100 + i * 4;
      segments.push({
        eventId: `c-${i}`,
        rowId: "handoff",
        kind: "compute-decode",
        startMs: i,
        endMs: i + 1,
        reqId: 1,
        reqIds: [1],
        lane: { instanceId: "D01", laneIndex: 0 },
        stepIndex: i,
        label: `c-${i}`,
        x0,
        x1: x0 + 3,
        widthPx: 3,
        y0: 56,
        y1: 72,
        centerY: 64,
        isSubPixel: false,
        diamondCenter: null,
        hitRect: { x: x0, y: 56, width: 3, height: 16 },
        zoomRangeMs: null,
      });
      segments.push({
        eventId: `tok-${i}`,
        rowId: "handoff",
        kind: "output-token",
        startMs: i,
        endMs: i,
        reqId: 1,
        reqIds: [1],
        lane: { instanceId: "D01", laneIndex: 0 },
        stepIndex: null,
        label: `tok-${i}`,
        x0: x0 + 1,
        x1: x0 + 1,
        widthPx: 0,
        y0: 56,
        y1: 72,
        centerY: 64,
        isSubPixel: false,
        diamondCenter: null,
        hitRect: { x: x0, y: 56, width: 2, height: 16 },
        zoomRangeMs: null,
      });
    }
    segments.push({
      eventId: "kv-1",
      rowId: "handoff",
      kind: "kv-hold",
      startMs: 5,
      endMs: 25,
      reqId: 1,
      reqIds: [1],
      lane: null,
      stepIndex: null,
      label: "kv",
      x0: 120,
      x1: 200,
      widthPx: 80,
      y0: 56,
      y1: 72,
      centerY: 64,
      isSubPixel: false,
      diamondCenter: null,
      hitRect: { x: 120, y: 56, width: 80, height: 16 },
      zoomRangeMs: null,
    });

    const fillSpy = vi.fn();
    const strokeSpy = vi.fn();
    const fillRectSpy = vi.fn();
    const createPatternSpy = vi.fn();
    const mockCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      fill: fillSpy,
      stroke: strokeSpy,
      fillRect: fillRectSpy,
      strokeRect: vi.fn(),
      setLineDash: vi.fn(),
      createPattern: createPatternSpy,
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D;

    const layout = makeLayout(100, segments);
    const snapshot = { clockMs: 100, focusedRequestPath: null } as unknown as ScoreSnapshotV25;
    paintScoreCanvas(mockCtx, layout, snapshot, { theme: "porcelain", dpr: 2, pinnedReqId: null });

    // 80 compute rects + 80 output ticks + 1 kv-hold batched into very few fill/stroke calls (<< 20 vs > 320 unbatched)
    expect(fillSpy.mock.calls.length).toBeLessThanOrEqual(6);
    expect(strokeSpy.mock.calls.length).toBeLessThanOrEqual(6);
    // Exact vector diagonal KV hatch (never CanvasPattern)
    expect(createPatternSpy).not.toHaveBeenCalled();
  });
});
