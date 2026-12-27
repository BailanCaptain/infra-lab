import { describe, expect, it } from "vitest";
import { hitTestScore } from "./hitTestScore";
import type { ScoreLayoutGeometryV25, ScoreLayoutSegmentV25 } from "./layoutScore";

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
});
