import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LIVE_SCORE_COPY_V25 } from "../../../../../content/workbench/v25";
import type { LaneKey, RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import type { ScoreSnapshotV25, TimeRange } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import {
  hitTestScore,
  paintScoreCanvas,
  SCORE_PALETTES_V25,
  type ScoreLayoutGeometryV25,
  type ScoreLayoutSegmentV25,
  type ScoreThemeModeV25,
} from "../../../../../viz2d/workbench/score";

export interface SharedScoreCanvasProps {
  readonly layout: ScoreLayoutGeometryV25;
  readonly snapshot: ScoreSnapshotV25;
  readonly theme: ScoreThemeModeV25;
  readonly pinnedReqId: RequestId | null;
  readonly reducedMotion?: boolean;
  readonly onSeekClock?: ((clockMs: number) => void) | undefined;
  readonly onPinRequest: (reqId: RequestId) => void;
  readonly onZoomSubPixel: (
    segment: ScoreLayoutSegmentV25,
    candidates: readonly ScoreLayoutSegmentV25[],
    zoomRangeMs: TimeRange,
  ) => void;
  readonly onOpenStepLens: (lane: LaneKey, stepIndex: number, startMs: number, endMs: number) => void;
  readonly onSelectItlGap: (reqId: RequestId, intervalIndex: number, startMs: number, endMs: number) => void;
}

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function SharedScoreCanvas(props: SharedScoreCanvasProps) {
  const { layout, snapshot, theme, pinnedReqId, reducedMotion } = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hoverRafRef = useRef<number>(0);
  const pendingHoverRef = useRef<{ x: number; y: number } | null>(null);
  const latestLayoutRef = useRef(layout);
  latestLayoutRef.current = layout;
  const latestClockRef = useRef(snapshot.clockMs);
  latestClockRef.current = snapshot.clockMs;
  const [hoveredEventId, setHoveredEventId] = useState<string | null>(null);
  const palette = SCORE_PALETTES_V25[theme];

  useIsomorphicLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const targetW = Math.max(1, Math.round(layout.width * dpr));
    const targetH = Math.max(1, Math.round(layout.contentHeight * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    paintScoreCanvas(ctx, layout, snapshot, {
      theme,
      dpr,
      pinnedReqId,
      hoveredEventId,
      reducedMotion: Boolean(reducedMotion),
    });
  }, [layout, snapshot, theme, pinnedReqId, hoveredEventId, reducedMotion]);

  useEffect(() => {
    return () => {
      if (hoverRafRef.current !== 0 && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(hoverRafRef.current);
        hoverRafRef.current = 0;
      }
      pendingHoverRef.current = null;
    };
  }, []);

  const handleSvgClick = (event: React.MouseEvent<SVGSVGElement>) => {
    const svg = event.currentTarget;
    const rect = svg.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const hit = hitTestScore(layout, x, y);
    if (!hit) return;

    if (hit.kind === "subpixel-diamond") {
      const revealed = hit.candidates.filter((seg) => seg.startMs <= snapshot.clockMs);
      if (revealed.length > 0) {
        const primary = hit.primary.startMs <= snapshot.clockMs ? hit.primary : revealed[0]!;
        props.onZoomSubPixel(primary, revealed, hit.zoomRangeMs);
        return;
      }
      if (props.onSeekClock) {
        const seekMs =
          layout.timeScale.spanMs > 0
            ? layout.timeScale.startMs +
              ((x - layout.timeScale.timeStartX) / Math.max(1, layout.timeScale.timeWidth)) *
                layout.timeScale.spanMs
            : snapshot.clockMs;
        props.onSeekClock(Math.max(0, seekMs));
      }
      return;
    }
    if (hit.kind === "itl-gap") {
      props.onSelectItlGap(hit.gap.reqId, hit.gap.intervalIndex, hit.gap.startMs, hit.gap.endMs);
      return;
    }
    if (hit.kind === "segment") {
      if (
        (hit.segment.kind === "compute-prefill" ||
          hit.segment.kind === "compute-decode" ||
          hit.segment.kind === "compute-mixed") &&
        hit.lane &&
        hit.stepIndex !== null
      ) {
        props.onOpenStepLens(hit.lane, hit.stepIndex, hit.segment.startMs, hit.segment.endMs);
        return;
      }
      if (hit.reqId !== null) {
        props.onPinRequest(hit.reqId);
        return;
      }
    }
    if (hit.kind === "time-track" && props.onSeekClock) {
      props.onSeekClock(Math.max(0, hit.timeMs));
    }
  };

  const handleSvgMove = (event: React.MouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    pendingHoverRef.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    if (hoverRafRef.current !== 0) return;
    hoverRafRef.current = requestAnimationFrame(() => {
      hoverRafRef.current = 0;
      const pt = pendingHoverRef.current;
      pendingHoverRef.current = null;
      if (!pt) return;
      const hit = hitTestScore(latestLayoutRef.current, pt.x, pt.y);
      if (hit?.kind === "subpixel-diamond") {
        const revealed = hit.candidates.find((seg) => seg.startMs <= latestClockRef.current);
        setHoveredEventId(revealed ? revealed.eventId : null);
      } else if (hit?.kind === "segment") {
        setHoveredEventId(hit.segment.eventId);
      } else {
        setHoveredEventId(null);
      }
    });
  };

  const handleSvgLeave = () => {
    if (hoverRafRef.current !== 0 && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(hoverRafRef.current);
      hoverRafRef.current = 0;
    }
    pendingHoverRef.current = null;
    setHoveredEventId(null);
  };

  // Collect revealed sub-pixel diamond interactive hitboxes (never expose future unrevealed diamonds, C-13)
  const subPixelDiamonds: ScoreLayoutSegmentV25[] = [];
  for (const row of layout.rows) {
    if (row.kind === "handoff" || row.kind === "prefillInstance" || row.kind === "decodeInstance") {
      for (const seg of row.segments) {
        if (
          seg.isSubPixel &&
          seg.kind === "transfer-payload" &&
          seg.diamondCenter &&
          seg.startMs <= snapshot.clockMs
        ) {
          subPixelDiamonds.push(seg);
        }
      }
    }
  }

  const axisBaseY = layout.timeAxisRect.y + layout.timeAxisRect.height - 6;
  const playheadTopY = layout.timeAxisRect.y;
  const playheadBottomY = layout.contentHeight;

  return (
    <>
      <canvas
        ref={canvasRef}
        className="wb25-score-canvas"
        data-testid="v25-score-canvas"
        width={layout.width}
        height={layout.contentHeight}
        style={{
          width: `${layout.width}px`,
          height: `${layout.contentHeight}px`,
        }}
      />
      <svg
        className="wb25-score-svg"
        data-testid="v25-score-svg"
        width={layout.width}
        height={layout.contentHeight}
        viewBox={`0 0 ${layout.width} ${layout.contentHeight}`}
        onClick={handleSvgClick}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" && props.onSeekClock) {
            e.preventDefault();
            props.onSeekClock(Math.max(0, snapshot.clockMs - layout.timeScale.spanMs * 0.01));
          } else if (e.key === "ArrowRight" && props.onSeekClock) {
            e.preventDefault();
            props.onSeekClock(snapshot.clockMs + layout.timeScale.spanMs * 0.01);
          }
        }}
        onMouseMove={handleSvgMove}
        onMouseLeave={handleSvgLeave}
        aria-label="共享时间总谱交互层"
      >
        <title>共享时间总谱交互层</title>
        {/* Time axis baseline & ticks (§1.2) */}
        <line
          x1={layout.timeScale.timeStartX}
          y1={axisBaseY}
          x2={layout.timeScale.timeStartX + layout.timeScale.timeWidth}
          y2={axisBaseY}
          stroke={palette.trackHairline}
          strokeWidth={1}
        />
        {layout.ticks.map((tick) => (
          <g key={tick.timeMs}>
            <line
              x1={tick.x}
              y1={axisBaseY - 4}
              x2={tick.x}
              y2={axisBaseY}
              stroke={palette.control}
              strokeWidth={1}
            />
            <text
              x={tick.x}
              y={axisBaseY - 8}
              textAnchor="middle"
              fill={palette.inkMuted}
              fontSize={12}
              fontFamily="var(--font-mono, 'JetBrains Mono', monospace)"
            >
              {tick.label}
            </text>
          </g>
        ))}

        {/* Focus cross-row transitions ONLY at real handoff/route events (§1.2 & P2-04) */}
        {layout.transitions.map((tr) => {
          const isPayload = tr.kind === "handoff-payload";
          const handoff = snapshot.activeHandoff;
          const isLive = isPayload && Boolean(handoff?.isPayloadActiveAtClock);
          const stroke = isPayload ? (isLive ? palette.comm : palette.control) : palette.control;
          const midX = (tr.x0 + tr.x1) / 2;

          if (
            isLive &&
            handoff &&
            handoff.payloadStartMs !== null &&
            handoff.payloadEndMs !== null &&
            handoff.payloadEndMs > handoff.payloadStartMs
          ) {
            const u = Math.max(
              0,
              Math.min(
                1,
                (snapshot.clockMs - handoff.payloadStartMs) / (handoff.payloadEndMs - handoff.payloadStartMs),
              ),
            );
            const payloadY = tr.fromY + (tr.toY - tr.fromY) * u;
            const dir = tr.toY >= tr.fromY ? 1 : -1;
            const pct = Math.round(u * 100);
            // Offset active transfer progress indicator beside the 2px playhead when sub-pixel coincident (P2-04)
            const nearPlayhead = layout.playheadVisible && Math.abs(midX - layout.playheadX) < 4;
            const trackX = nearPlayhead
              ? Math.min(layout.timeScale.timeStartX + layout.timeScale.timeWidth - 18, layout.playheadX + 6)
              : midX;
            const badgeX = Math.min(
              layout.timeScale.timeStartX + layout.timeScale.timeWidth - 42,
              trackX + 8,
            );
            const arrowTipY = payloadY;
            const arrowBackY = payloadY - dir * 6;
            return (
              <g key={tr.eventId} data-transition-kind={tr.kind} data-testid="v25-active-payload-indicator">
                {/* Faint guide for full P->D span */}
                <line
                  x1={trackX}
                  y1={tr.fromY}
                  x2={trackX}
                  y2={tr.toY}
                  stroke={palette.comm}
                  strokeWidth={1.25}
                  strokeDasharray="3 2"
                  opacity={0.45}
                />
                {/* Solid live progress line up to true progress u */}
                <line
                  x1={trackX}
                  y1={tr.fromY}
                  x2={trackX}
                  y2={payloadY}
                  stroke={palette.comm}
                  strokeWidth={2.5}
                />
                {/* Directional P->D arrowhead */}
                <polygon
                  points={`${trackX},${arrowTipY} ${trackX - 4.5},${arrowBackY} ${trackX + 4.5},${arrowBackY}`}
                  fill={palette.comm}
                />
                {/* Side progress badge never obscured by 2px playhead */}
                <text
                  x={badgeX}
                  y={payloadY + 4}
                  fill={palette.comm}
                  fontSize={12}
                  fontWeight={700}
                  fontFamily="var(--font-mono, 'JetBrains Mono', monospace)"
                >
                  {`${pct}%`}
                </text>
              </g>
            );
          }

          return (
            <path
              key={tr.eventId}
              data-transition-kind={tr.kind}
              d={`M ${tr.x0} ${tr.fromY} L ${midX} ${tr.fromY} L ${midX} ${tr.toY} L ${tr.x1} ${tr.toY}`}
              fill="none"
              stroke={stroke}
              strokeWidth={isPayload ? 1.5 : 1.25}
              strokeDasharray={isPayload ? undefined : "3 3"}
              opacity={0.75}
            />
          );
        })}

        {/* Single 2px Signal Vermilion Playhead (§1.2 & §7.2) */}
        {layout.playheadVisible && (
          <line
            data-testid="v25-playhead"
            x1={layout.playheadX}
            y1={playheadTopY}
            x2={layout.playheadX}
            y2={playheadBottomY}
            stroke={palette.accent}
            strokeWidth={2}
            pointerEvents="none"
          />
        )}
      </svg>

      {/* Accessible 24×24px native <button> hitboxes for sub-pixel (<1.5px) transfer diamonds (§1.2 & P2-04) */}
      {subPixelDiamonds.map((seg) => (
        <button
          key={`hit:${seg.eventId}`}
          type="button"
          data-subpixel-hit={seg.eventId}
          aria-label={`${seg.label ?? seg.eventId}，${LIVE_SCORE_COPY_V25.subPixelZoomHint}`}
          onClick={() => {
            const center = seg.diamondCenter;
            const hit = center ? hitTestScore(layout, center.x, center.y) : null;
            if (hit && hit.kind === "subpixel-diamond") {
              props.onZoomSubPixel(hit.primary, hit.candidates, hit.zoomRangeMs);
            } else {
              props.onZoomSubPixel(seg, [seg], seg.zoomRangeMs ?? [seg.startMs, seg.endMs]);
            }
          }}
          style={{
            position: "absolute",
            left: `${seg.hitRect.x}px`,
            top: `${seg.hitRect.y}px`,
            width: `${seg.hitRect.width}px`,
            height: `${seg.hitRect.height}px`,
            padding: 0,
            margin: 0,
            border: 0,
            background: "transparent",
            cursor: "zoom-in",
          }}
        />
      ))}
    </>
  );
}
