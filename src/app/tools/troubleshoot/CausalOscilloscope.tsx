import type React from "react";
import { type PointerEvent, useId, useMemo, useRef, useState } from "react";
import type { LogAnalysisReport } from "../../../sim/troubleshoot/logAnalyzer";
import {
  computeOscilloscopeLayout,
  formatDeltaMs,
  OSCILLOSCOPE_ZOOMS,
  type OscilloscopeZoom,
} from "./oscilloscopeLayout";

export function RealFaultOscilloscopeSvg({
  report,
  highlightedLineNumber,
  onSelectSpan,
}: {
  report: LogAnalysisReport;
  highlightedLineNumber: number | null;
  onSelectSpan: (rank: number | null, lineNumber: number) => void;
}) {
  const markerId = useId().replace(/:/g, "");
  const [zoom, setZoom] = useState<OscilloscopeZoom>(1);
  const crosshairLineRef = useRef<SVGLineElement | null>(null);
  const crosshairLabelRef = useRef<SVGTextElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const layout = useMemo(() => computeOscilloscopeLayout(report, zoom), [report, zoom]);
  if (!layout) return null;

  const {
    events,
    rootEvent,
    cascadeEvents,
    useRealTime,
    minT,
    spanT,
    labelW,
    plotW,
    totalW,
    headerH,
    plotBottom,
    totalH,
    lanes,
    spanLayoutById,
    rootLayout,
    deltaTags,
  } = layout;

  const xOfPct = (pct: number) => labelW + (pct / 100) * plotW;
  const rootAnchorX = rootLayout.x + rootLayout.w;
  const rootY = rootLayout.cy;

  const updateCrosshair = (clientX: number | null) => {
    const lineEl = crosshairLineRef.current;
    const textEl = crosshairLabelRef.current;
    const svgEl = svgRef.current;
    if (!lineEl || !textEl || !svgEl) return;
    if (clientX === null) {
      lineEl.setAttribute("visibility", "hidden");
      textEl.setAttribute("visibility", "hidden");
      return;
    }
    const rect = svgEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const viewX = ((clientX - rect.left) / rect.width) * totalW;
    if (viewX < labelW || viewX > labelW + plotW) {
      lineEl.setAttribute("visibility", "hidden");
      textEl.setAttribute("visibility", "hidden");
      return;
    }
    const pct = Math.max(0, Math.min(100, ((viewX - labelW) / plotW) * 100));
    const normFrac = Math.max(0, Math.min(1, (pct - 4) / 76));
    const readout = useRealTime ? formatDeltaMs(normFrac * spanT) : `L${Math.round(minT + normFrac * spanT)}`;
    lineEl.setAttribute("x1", viewX.toFixed(1));
    lineEl.setAttribute("x2", viewX.toFixed(1));
    lineEl.setAttribute("visibility", "visible");
    textEl.setAttribute("x", Math.min(totalW - 64, Math.max(labelW + 6, viewX + 6)).toFixed(1));
    textEl.textContent = readout;
    textEl.setAttribute("visibility", "visible");
  };

  const handlePointerMove = (e: PointerEvent<SVGSVGElement>) => {
    updateCrosshair(e.clientX);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.shiftKey) return;
    e.preventDefault();
    const curIdx = OSCILLOSCOPE_ZOOMS.indexOf(zoom);
    if (e.deltaY < 0 && curIdx < OSCILLOSCOPE_ZOOMS.length - 1) {
      setZoom(OSCILLOSCOPE_ZOOMS[curIdx + 1]!);
    } else if (e.deltaY > 0 && curIdx > 0) {
      setZoom(OSCILLOSCOPE_ZOOMS[curIdx - 1]!);
    }
  };

  const haloStyle = {
    paintOrder: "stroke fill" as const,
    stroke: "var(--color-surface)",
    strokeWidth: 3.4,
    strokeLinejoin: "round" as const,
    fontVariantLigatures: "none" as const,
  };

  return (
    <section className="wt-ts-osc-card" data-testid="real-fault-oscilloscope">
      <div className="wt-ts-pane-header wt-ts-osc-head">
        <div className="wt-ts-osc-title-group">
          <span className="wt-ts-pane-title">
            <span className="wt-dot is-signal" aria-hidden="true" />
            CAUSAL OSCILLOSCOPE · 首错 Rank {rootEvent.rank} → {cascadeEvents.length} 路次生级联
          </span>
          <span className="wt-ts-osc-hint">点击任意事件块直跳左侧日志原行</span>
        </div>
        <div className="wt-ts-osc-zoom-bar" role="toolbar" aria-label="示波器时间轴缩放">
          {OSCILLOSCOPE_ZOOMS.map((z) => (
            <button
              key={z}
              type="button"
              className={`wt-ts-zoom-btn ${zoom === z ? "is-active" : ""}`}
              data-testid={`real-trace-zoom-${z}x`}
              aria-pressed={zoom === z}
              onClick={() => setZoom(z)}
            >
              {z}×
            </button>
          ))}
          {zoom !== 1 && (
            <button
              type="button"
              className="wt-ts-zoom-btn"
              data-testid="real-trace-zoom-reset"
              onClick={() => setZoom(1)}
            >
              复位
            </button>
          )}
        </div>
      </div>

      <div className="wt-ts-tl-svg-wrap wt-ts-osc-wrap" onWheel={handleWheel}>
        <svg
          ref={svgRef}
          className="wt-ts-tl-svg wt-ts-osc-svg"
          viewBox={`0 0 ${totalW} ${totalH}`}
          width={zoom > 1 ? totalW : "100%"}
          role="img"
          aria-label="多卡首错与次生超时因果传染示波器"
          onPointerMove={handlePointerMove}
          onPointerLeave={() => updateCrosshair(null)}
        >
          <defs>
            <marker
              id={`causal-arrow-${markerId}`}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5.5"
              markerHeight="5.5"
              orient="auto-start-reverse"
            >
              <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--color-comm)" />
            </marker>
          </defs>

          <line
            x1={labelW}
            y1={headerH}
            x2={labelW + plotW}
            y2={headerH}
            stroke="var(--color-line-strong)"
            strokeWidth={1}
          />

          {[4, 29, 54, 80].map((pct, i) => {
            const x = xOfPct(pct);
            const frac = Math.max(0, Math.min(1, (pct - 4) / 76));
            const tickText = useRealTime
              ? i === 0
                ? "t₀"
                : formatDeltaMs(frac * spanT)
              : `L${Math.round(minT + frac * spanT)}`;
            return (
              <g key={`rtick-${pct}`}>
                <text
                  x={x}
                  y={15}
                  textAnchor="middle"
                  fill="var(--color-ink-faint)"
                  style={{ fontFamily: "var(--font-mono)", fontSize: "10px", fontWeight: 600, ...haloStyle }}
                >
                  {tickText}
                </text>
                <line
                  x1={x}
                  y1={headerH}
                  x2={x}
                  y2={plotBottom - 2}
                  stroke="var(--color-line)"
                  strokeDasharray="2 3"
                  strokeWidth={0.9}
                />
              </g>
            );
          })}

          <line
            x1={labelW + plotW}
            y1={headerH}
            x2={labelW + plotW}
            y2={plotBottom - 2}
            stroke="var(--color-line)"
            strokeWidth={0.8}
          />
          <text
            x={labelW + plotW + 8}
            y={15}
            fill="var(--color-ink-faint)"
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: "9.5px",
              fontWeight: 600,
              letterSpacing: "0.04em",
              ...haloStyle,
            }}
          >
            Δ TIMEOUT
          </text>

          {lanes.map((lane) => (
            <g key={`rlane-${lane.rank}`}>
              <rect
                x={2}
                y={lane.y + 1}
                width={totalW - 4}
                height={lane.height - 2}
                rx={4}
                fill={
                  lane.isPrimaryRank
                    ? "color-mix(in srgb, var(--color-accent) 7%, var(--color-surface))"
                    : lane.row % 2 === 0
                      ? "var(--color-surface)"
                      : "var(--color-canvas)"
                }
                stroke={
                  lane.isPrimaryRank
                    ? "color-mix(in srgb, var(--color-accent) 42%, var(--color-line))"
                    : "var(--color-line)"
                }
                strokeWidth={0.9}
              />
              <text
                x={10}
                y={lane.y + lane.height * 0.5 + 4}
                fill={lane.isPrimaryRank ? "var(--color-accent)" : "var(--color-ink)"}
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: "11px",
                  fontWeight: 700,
                  fontVariantLigatures: "none",
                }}
              >
                {`Rank ${lane.rank}${lane.isPrimaryRank ? " ★" : ""}`}
              </text>
            </g>
          ))}

          {cascadeEvents.map((ce) => {
            const ceLayout = spanLayoutById.get(ce.id);
            if (!ceLayout) return null;
            const targetX = ceLayout.x - 4;
            const cy = ceLayout.cy;
            const startX = rootAnchorX + 2;
            const d =
              targetX > startX + 22
                ? `M ${startX.toFixed(1)} ${rootY.toFixed(1)} C ${Math.max(startX + 24, targetX - 28).toFixed(1)} ${(rootY + (cy > rootY ? 7 : -7)).toFixed(1)}, ${(targetX - 10).toFixed(1)} ${cy.toFixed(1)}, ${targetX.toFixed(1)} ${cy.toFixed(1)}`
                : (() => {
                    const elbowX = Math.max(labelW + 8, Math.min(rootLayout.x, ceLayout.x) - 10);
                    return `M ${rootLayout.x.toFixed(1)} ${rootY.toFixed(1)} C ${elbowX.toFixed(1)} ${rootY.toFixed(1)}, ${elbowX.toFixed(1)} ${cy.toFixed(1)}, ${ceLayout.x.toFixed(1)} ${cy.toFixed(1)}`;
                  })();
            return (
              <g key={`causal-${ce.id}`} data-testid={`causal-vector-r${rootEvent.rank}-r${ce.rank}`}>
                <path
                  d={d}
                  fill="none"
                  stroke="var(--color-comm)"
                  strokeWidth={1.3}
                  strokeOpacity={0.82}
                  markerEnd={`url(#causal-arrow-${markerId})`}
                />
              </g>
            );
          })}

          {events.map((ev) => {
            const lay = spanLayoutById.get(ev.id);
            if (!lay) return null;
            const isSelected = highlightedLineNumber === ev.lineNumber;
            return (
              // biome-ignore lint/a11y/useSemanticElements: SVG <g> cannot use HTML <button>
              <g
                key={ev.id}
                className={`wt-ts-tl-span ${isSelected ? "is-selected" : ""}`}
                data-testid={
                  lay.isRoot ? `osc-root-span-L${ev.lineNumber}` : `osc-cascade-span-L${ev.lineNumber}`
                }
                role="button"
                tabIndex={0}
                aria-label={`Rank ${ev.rank} L${ev.lineNumber} ${ev.signalTag}`}
                onClick={() => onSelectSpan(ev.rank, ev.lineNumber)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectSpan(ev.rank, ev.lineNumber);
                  }
                }}
              >
                <title>{`L${ev.lineNumber} [Rank ${ev.rank}] ${ev.rawLine}`}</title>
                <rect
                  x={lay.x}
                  y={lay.y}
                  width={lay.w}
                  height={lay.h}
                  rx={4}
                  fill={
                    lay.isRoot
                      ? "color-mix(in srgb, var(--color-accent) 14%, var(--color-surface))"
                      : "color-mix(in srgb, var(--color-comm) 12%, var(--color-surface))"
                  }
                  stroke={
                    isSelected ? "var(--color-ink)" : lay.isRoot ? "var(--color-accent)" : "var(--color-comm)"
                  }
                  strokeWidth={isSelected ? 2 : 1.25}
                />
                {lay.isRoot && <circle cx={lay.x + 8} cy={lay.cy} r={3} fill="var(--color-accent)" />}
                <text
                  x={lay.isRoot ? lay.x + 15 : lay.x + 7}
                  y={lay.cy + 3.5}
                  fill={lay.isRoot ? "var(--color-accent)" : "var(--color-comm)"}
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: "10.5px",
                    fontWeight: 700,
                    fontVariantLigatures: "none",
                  }}
                >
                  {`L${ev.lineNumber} ${ev.signalTag.slice(0, 14)}`}
                </text>
              </g>
            );
          })}

          {deltaTags.map((dt) => (
            <g key={`delta-${dt.event.id}`}>
              <line
                x1={dt.x1}
                y1={dt.y}
                x2={dt.x2}
                y2={dt.y}
                stroke="var(--color-comm)"
                strokeOpacity={0.35}
                strokeDasharray="2 2"
                strokeWidth={1}
              />
              <text
                x={labelW + plotW + 8}
                y={dt.y + 3.5}
                textAnchor="start"
                fill="var(--color-comm)"
                style={{ fontFamily: "var(--font-mono)", fontSize: "10.5px", fontWeight: 700, ...haloStyle }}
              >
                {dt.text}
              </text>
            </g>
          ))}

          <line
            ref={crosshairLineRef}
            data-testid="real-trace-crosshair"
            x1={labelW}
            y1={headerH}
            x2={labelW}
            y2={plotBottom}
            stroke="var(--color-accent)"
            strokeWidth={1.2}
            strokeDasharray="3 2"
            visibility="hidden"
            pointerEvents="none"
          />
          <text
            ref={crosshairLabelRef}
            x={labelW + 6}
            y={headerH + 12}
            fill="var(--color-accent)"
            visibility="hidden"
            pointerEvents="none"
            style={{ fontFamily: "var(--font-mono)", fontSize: "10px", fontWeight: 700, ...haloStyle }}
          />
        </svg>
      </div>

      {/* Compact Causal Event Quick-Index Strip directly beneath SVG (fills column naturally, 0 void) */}
      <div className="wt-ts-osc-events-strip">
        <div className="wt-ts-osc-strip-row">
          <span className="wt-ts-osc-strip-k">首错锚点</span>
          <button
            type="button"
            className="wt-ts-osc-strip-link is-root"
            onClick={() => onSelectSpan(rootEvent.rank, rootEvent.lineNumber)}
          >
            Rank {rootEvent.rank} · L{rootEvent.lineNumber} · {rootEvent.signalTag}
          </button>
        </div>
        {deltaTags.length > 0 && (
          <div className="wt-ts-osc-strip-row">
            <span className="wt-ts-osc-strip-k">次生超时</span>
            <div className="wt-ts-osc-strip-list">
              {deltaTags.map((dt) => (
                <button
                  key={`strip-${dt.event.id}`}
                  type="button"
                  className="wt-ts-osc-strip-link"
                  onClick={() => onSelectSpan(dt.event.rank, dt.event.lineNumber)}
                >
                  R{dt.event.rank} L{dt.event.lineNumber} ({dt.text})
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
