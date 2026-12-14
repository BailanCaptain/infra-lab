import { useId, useMemo, useRef } from "react";
import {
  SCHEMATIC_TRACE_BADGE_TEXT,
  type SpanRole,
  type TimelineSnapshot,
  type TimelineSpan,
} from "../../../sim/troubleshoot/timelineSandbox";
import { OSCILLOSCOPE_ZOOMS, type OscilloscopeZoom } from "./oscilloscopeLayout";

const SPAN_ROLE_STYLE: Readonly<
  Record<SpanRole, { fill: string; stroke: string; text: string; legend: string }>
> = {
  compute: {
    fill: "var(--color-weight-soft)",
    stroke: "var(--color-weight)",
    text: "var(--color-weight-ink)",
    legend: "NPU 计算",
  },
  comm: {
    fill: "var(--color-comm-soft)",
    stroke: "var(--color-comm)",
    text: "var(--color-comm-ink)",
    legend: "HCCL 通信",
  },
  host: {
    fill: "var(--color-surface-sunken)",
    stroke: "var(--color-control)",
    text: "var(--color-ink)",
    legend: "Host 调度/下发",
  },
  kv: {
    fill: "var(--color-kv-soft)",
    stroke: "var(--color-kv)",
    text: "var(--color-kv-ink)",
    legend: "KV 块池",
  },
  proxy: {
    fill: "var(--color-token-soft)",
    stroke: "var(--color-token)",
    text: "var(--color-token-ink)",
    legend: "代理透传",
  },
  output: {
    fill: "var(--color-token-soft)",
    stroke: "var(--color-token)",
    text: "var(--color-token-ink)",
    legend: "流式输出/完成",
  },
  "wait-bubble": {
    fill: "var(--color-canvas)",
    stroke: "var(--color-line-strong)",
    text: "var(--color-ink-2)",
    legend: "空泡 / 等待阻塞",
  },
  fault: {
    fill: "var(--color-danger-soft)",
    stroke: "var(--color-danger)",
    text: "var(--color-danger-ink)",
    legend: "故障 / 瓶颈热点",
  },
};

const RELATIVE_TICKS = [
  { pos: 0, label: "t₀" },
  { pos: 25, label: "t₁" },
  { pos: 50, label: "t₂" },
  { pos: 75, label: "t₃" },
  { pos: 100, label: "t₄" },
] as const;

function estimateTextWidthPx(text: string, cjkPx = 12, asciiPx = 7.5): number {
  let total = 0;
  for (const ch of text) {
    total += ch.charCodeAt(0) > 0x7f ? cjkPx : asciiPx;
  }
  return total;
}

function fitSpanLabel(label: string, spanWidthPx: number): string | null {
  if (spanWidthPx < 46) return null;
  const avail = spanWidthPx - 14;
  if (avail < 32) return null;

  if (estimateTextWidthPx(label) <= avail) return label;

  const budget = avail - 12;
  let used = 0;
  let out = "";
  let charCount = 0;
  for (const ch of label) {
    const w = ch.charCodeAt(0) > 0x7f ? 12 : 7.5;
    if (used + w > budget) break;
    out += ch;
    used += w;
    charCount += 1;
  }
  const trimmed = out.trimEnd();
  return charCount >= 2 && trimmed.length >= 2 ? `${trimmed}…` : null;
}

function computeBubbleTotal(snap: TimelineSnapshot): number {
  let total = 0;
  for (const lane of snap.lanes) {
    for (const span of lane.spans) {
      if (span.role === "wait-bubble" || span.role === "fault") {
        total += Math.max(0, span.end - span.start);
      }
    }
  }
  return total;
}

export function SchematicSwimlaneSvg({
  snapshot,
  ghostSnapshot,
  ghostOn,
  zoom,
  onZoomChange,
  selectedSpanId,
  hoveredSpan,
  selectedSpan,
  defaultCallout,
  counterfactualOn,
  onSelectSpan,
  onHoverSpan,
}: {
  snapshot: TimelineSnapshot;
  ghostSnapshot?: TimelineSnapshot | null;
  ghostOn?: boolean;
  zoom: OscilloscopeZoom;
  onZoomChange: (next: OscilloscopeZoom) => void;
  selectedSpanId: string | null;
  hoveredSpan: TimelineSpan | null;
  selectedSpan: TimelineSpan | null;
  defaultCallout: string;
  counterfactualOn: boolean;
  onSelectSpan: (span: TimelineSpan) => void;
  onHoverSpan: (span: TimelineSpan | null) => void;
}) {
  const arrowId = useId().replace(/:/g, "");
  const svgRef = useRef<SVGSVGElement | null>(null);
  const crosshairLineRef = useRef<SVGLineElement | null>(null);
  const crosshairTextRef = useRef<SVGTextElement | null>(null);

  const labelW = 160;
  const plotW = 720 * zoom;
  const rightPad = 24;
  const totalW = labelW + plotW + rightPad;
  const laneH = 52;

  const xOf = (pct: number) => labelW + (pct / 100) * plotW;

  const sortedMarkers = [...snapshot.markers].sort((a, b) => a.at - b.at);
  const rowEnds: number[] = [];
  const laidOutMarkers = sortedMarkers.map((marker) => {
    const mx = xOf(marker.at);
    const pillText = `▲ ${marker.label}`;
    const pillW = Math.min(280, Math.max(96, Math.ceil(estimateTextWidthPx(pillText, 11.5, 7) + 20)));
    const clampedX = Math.max(labelW, Math.min(totalW - rightPad - pillW, mx - pillW * 0.5));
    const right = clampedX + pillW;

    let row = rowEnds.findIndex((endX) => clampedX >= endX + 10);
    if (row === -1) {
      row = rowEnds.length;
      rowEnds.push(right);
    } else {
      rowEnds[row] = right;
    }

    return { marker, mx, pillX: clampedX, pillW, pillText, row };
  });

  const markerRowPitch = 24;
  const markerRows = Math.max(1, rowEnds.length);
  const annoLaneH = 12 + markerRows * markerRowPitch;
  const axisBarH = 24;
  const lanesTopY = annoLaneH + axisBarH;
  const plotBottom = lanesTopY + snapshot.lanes.length * laneH;
  const totalH = plotBottom + 8;

  const inspectedSpan = hoveredSpan ?? selectedSpan;

  const bubbleCompression = useMemo(() => {
    if (!ghostOn || !ghostSnapshot) return null;
    const faultBubble = computeBubbleTotal(snapshot);
    const fixedBubble = computeBubbleTotal(ghostSnapshot);
    const saved = Math.max(0, faultBubble - fixedBubble);
    const pct = faultBubble > 0 ? Math.round((saved / faultBubble) * 100) : 0;
    return { saved, pct, faultBubble, fixedBubble };
  }, [ghostOn, ghostSnapshot, snapshot]);

  const causalLinks = useMemo(() => {
    const faultAnchors: Array<{ laneIdx: number; span: TimelineSpan }> = [];
    snapshot.lanes.forEach((lane, laneIdx) => {
      for (const span of lane.spans) {
        if (span.role === "fault") faultAnchors.push({ laneIdx, span });
      }
    });
    const primary = faultAnchors[0];
    if (!primary) return [];
    const links: Array<{ fromLane: number; fromAt: number; toLane: number; toAt: number; id: string }> = [];
    snapshot.lanes.forEach((lane, laneIdx) => {
      if (laneIdx === primary.laneIdx) return;
      const dep = lane.spans.find((s) => s.role === "wait-bubble" && s.end > primary.span.start);
      if (dep) {
        links.push({
          id: `${primary.span.id}->${dep.id}`,
          fromLane: primary.laneIdx,
          fromAt: primary.span.start + Math.min(8, (primary.span.end - primary.span.start) * 0.25),
          toLane: laneIdx,
          toAt: Math.max(primary.span.start + 4, dep.start + 2),
        });
      }
    });
    return links;
  }, [snapshot.lanes]);

  const updateCrosshair = (clientX: number | null) => {
    const lineEl = crosshairLineRef.current;
    const textEl = crosshairTextRef.current;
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
    lineEl.setAttribute("x1", viewX.toFixed(1));
    lineEl.setAttribute("x2", viewX.toFixed(1));
    lineEl.setAttribute("visibility", "visible");
    textEl.setAttribute("x", Math.min(totalW - 56, Math.max(labelW + 6, viewX + 6)).toFixed(1));
    textEl.textContent = `${pct.toFixed(0)}%`;
    textEl.setAttribute("visibility", "visible");
  };

  return (
    <div className="wt-ts-tl-stage-card" data-testid="schematic-swimlane-svg">
      <div className="wt-ts-tl-stage-head">
        <div className="wt-ts-tl-stage-title-group">
          <span className={`wt-badge-judgment ${counterfactualOn ? "is-warn" : "is-error"}`}>
            {ghostOn ? "幽灵叠影对比" : counterfactualOn ? "对策验证态" : "故障现象态"}
          </span>
          <strong className="wt-ts-tl-state-title">{snapshot.stateLabel}</strong>
          {bubbleCompression && (
            <span className="wt-ts-parse-pill is-accent" data-testid="timeline-ghost-delta">
              空泡压缩 -{bubbleCompression.pct}%（Δ-{bubbleCompression.saved} 相对格）
            </span>
          )}
        </div>
        <div className="wt-ts-osc-right-tools">
          <div className="wt-ts-osc-zoom-bar" role="toolbar" aria-label="时序轴缩放">
            {OSCILLOSCOPE_ZOOMS.map((z) => (
              <button
                key={z}
                type="button"
                className={`wt-ts-zoom-btn ${zoom === z ? "is-active" : ""}`}
                data-testid={`timeline-zoom-${z}x`}
                aria-pressed={zoom === z}
                onClick={() => onZoomChange(z)}
              >
                {z}×
              </button>
            ))}
            {zoom !== 1 && (
              <button
                type="button"
                className="wt-ts-zoom-btn"
                data-testid="timeline-zoom-reset"
                onClick={() => onZoomChange(1)}
              >
                复位
              </button>
            )}
          </div>
          <div className="wt-ts-schematic-badge" data-testid="schematic-trace-badge" role="note">
            <span>「{SCHEMATIC_TRACE_BADGE_TEXT}」</span>
          </div>
        </div>
      </div>

      <div className="wt-section-meta">{snapshot.relativeAxisCaption}</div>

      <div
        className="wt-ts-tl-svg-wrap"
        onWheel={(e) => {
          if (!e.ctrlKey && !e.shiftKey) return;
          e.preventDefault();
          const curIdx = OSCILLOSCOPE_ZOOMS.indexOf(zoom);
          if (e.deltaY < 0 && curIdx < OSCILLOSCOPE_ZOOMS.length - 1) {
            onZoomChange(OSCILLOSCOPE_ZOOMS[curIdx + 1]!);
          } else if (e.deltaY > 0 && curIdx > 0) {
            onZoomChange(OSCILLOSCOPE_ZOOMS[curIdx - 1]!);
          }
        }}
      >
        <svg
          ref={svgRef}
          className="wt-ts-tl-svg"
          viewBox={`0 0 ${totalW} ${totalH}`}
          width={zoom > 1 ? totalW : "100%"}
          role="img"
          aria-label={`${SCHEMATIC_TRACE_BADGE_TEXT}：${snapshot.stateLabel}`}
          onPointerMove={(e) => updateCrosshair(e.clientX)}
          onPointerLeave={() => updateCrosshair(null)}
        >
          <defs>
            <marker
              id={`tl-causal-${arrowId}`}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 1 1 L 9 5 L 1 9 z" fill="var(--color-comm)" />
            </marker>
          </defs>
          <rect x={0} y={0} width={totalW} height={annoLaneH} rx={8} fill="var(--color-canvas)" />
          <text
            x={12}
            y={Math.min(annoLaneH - 10, 22)}
            fill="var(--color-ink-2)"
            style={{ fontFamily: "var(--font-sans)", fontSize: "12px", fontWeight: 700 }}
          >
            关键里程碑轨道
          </text>
          <line x1={0} y1={annoLaneH} x2={totalW} y2={annoLaneH} stroke="var(--color-line)" strokeWidth={1} />

          {RELATIVE_TICKS.map((tick) => {
            const x = xOf(tick.pos);
            return (
              <g key={tick.label}>
                <text
                  x={x}
                  y={annoLaneH + 17}
                  textAnchor="middle"
                  fill="var(--color-ink-2)"
                  style={{ fontFamily: "var(--font-mono)", fontSize: "11.5px", fontWeight: 700 }}
                >
                  {tick.label}
                </text>
                <line
                  x1={x}
                  y1={lanesTopY}
                  x2={x}
                  y2={plotBottom - 4}
                  stroke="var(--color-line)"
                  strokeDasharray="3 4"
                  strokeWidth={1}
                />
              </g>
            );
          })}

          {snapshot.lanes.map((lane, idx) => {
            const y = lanesTopY + idx * laneH;
            return (
              <g key={`bg-${lane.id}`}>
                <rect
                  x={0}
                  y={y}
                  width={totalW}
                  height={laneH - 6}
                  rx={8}
                  fill={idx % 2 === 0 ? "var(--color-surface)" : "var(--color-canvas)"}
                  stroke="var(--color-line)"
                  strokeWidth={0.8}
                />
                <text
                  x={12}
                  y={y + 20}
                  fill="var(--color-ink)"
                  style={{ fontFamily: "var(--font-sans)", fontSize: "13px", fontWeight: 700 }}
                >
                  {lane.label}
                </text>
                <text
                  x={12}
                  y={y + 37}
                  fill="var(--color-ink-muted)"
                  style={{ fontFamily: "var(--font-sans)", fontSize: "11.5px" }}
                >
                  {lane.sublabel}
                </text>
              </g>
            );
          })}

          {laidOutMarkers.map(({ marker, mx }) => {
            const color =
              marker.tone === "fault"
                ? "var(--color-danger)"
                : marker.tone === "fixed"
                  ? "var(--color-token)"
                  : "var(--color-kv)";
            return (
              <line
                key={`line-${marker.at}-${marker.label}`}
                x1={mx}
                y1={annoLaneH}
                x2={mx}
                y2={plotBottom - 4}
                stroke={color}
                strokeWidth={1.6}
                strokeDasharray="5 3"
              />
            );
          })}

          {snapshot.lanes.map((lane, idx) => {
            const y = lanesTopY + idx * laneH;
            return (
              <g key={`spans-${lane.id}`}>
                {lane.spans.map((span) => {
                  const sx = xOf(span.start);
                  const sw = Math.max(12, xOf(span.end) - sx);
                  const roleStyle = SPAN_ROLE_STYLE[span.role];
                  const isSelected = selectedSpanId === span.id;
                  const fitted = fitSpanLabel(span.label, sw);
                  return (
                    // biome-ignore lint/a11y/useSemanticElements: SVG <g> cannot use HTML <button>
                    <g
                      key={span.id}
                      className={`wt-ts-tl-span ${isSelected ? "is-selected" : ""}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`${span.label}：${span.detail}`}
                      onClick={() => onSelectSpan(span)}
                      onMouseEnter={() => onHoverSpan(span)}
                      onMouseLeave={() => onHoverSpan(null)}
                      onFocus={() => onHoverSpan(span)}
                      onBlur={() => onHoverSpan(null)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelectSpan(span);
                        }
                      }}
                    >
                      <title>{`${span.label}：${span.detail}`}</title>
                      <rect
                        x={sx}
                        y={y + 7}
                        width={sw}
                        height={32}
                        rx={6}
                        fill={roleStyle.fill}
                        fillOpacity={ghostOn ? 0.55 : 1}
                        stroke={isSelected ? "var(--color-ink)" : roleStyle.stroke}
                        strokeWidth={isSelected ? 2.2 : 1.3}
                        strokeDasharray={span.role === "wait-bubble" ? "4 3" : undefined}
                      />
                      {fitted && (
                        <text
                          x={sx + 7}
                          y={y + 27}
                          fill={roleStyle.text}
                          stroke="none"
                          style={{
                            fontFamily: "var(--font-sans)",
                            fontSize: "12px",
                            fontWeight: 600,
                          }}
                        >
                          {fitted}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
            );
          })}

          {ghostOn && ghostSnapshot && (
            <g data-testid="timeline-ghost-layer" pointerEvents="none">
              {ghostSnapshot.lanes.map((gLane, idx) => {
                const y = lanesTopY + idx * laneH;
                return gLane.spans.map((gSpan) => {
                  const gx = xOf(gSpan.start);
                  const gw = Math.max(8, xOf(gSpan.end) - gx);
                  return (
                    <rect
                      key={`ghost-${gLane.id}-${gSpan.id}`}
                      x={gx}
                      y={y + 11}
                      width={gw}
                      height={24}
                      rx={4}
                      fill="var(--color-token)"
                      fillOpacity={0.22}
                      stroke="var(--color-token)"
                      strokeWidth={1.6}
                      strokeDasharray="4 2"
                    />
                  );
                });
              })}
            </g>
          )}

          {!counterfactualOn &&
            causalLinks.map((lnk) => {
              const x1 = xOf(lnk.fromAt);
              const y1 = lanesTopY + lnk.fromLane * laneH + 23;
              const x2 = xOf(lnk.toAt);
              const y2 = lanesTopY + lnk.toLane * laneH + 23;
              const cx = (x1 + x2) * 0.5;
              return (
                <path
                  key={`tlink-${lnk.id}`}
                  d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke="var(--color-comm)"
                  strokeWidth={1.4}
                  strokeOpacity={0.85}
                  markerEnd={`url(#tl-causal-${arrowId})`}
                  pointerEvents="none"
                />
              );
            })}

          <line
            ref={crosshairLineRef}
            data-testid="timeline-crosshair"
            x1={labelW}
            y1={annoLaneH}
            x2={labelW}
            y2={plotBottom}
            stroke="var(--color-accent)"
            strokeWidth={1.2}
            strokeDasharray="3 2"
            visibility="hidden"
            pointerEvents="none"
          />
          <text
            ref={crosshairTextRef}
            x={labelW + 6}
            y={lanesTopY + 13}
            fill="var(--color-accent)"
            visibility="hidden"
            pointerEvents="none"
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: "10.5px",
              fontWeight: 700,
              paintOrder: "stroke fill",
              stroke: "var(--color-surface)",
              strokeWidth: 3,
              strokeLinejoin: "round",
            }}
          />

          {laidOutMarkers.map(({ marker, pillX, pillW, pillText, row }) => {
            const fill =
              marker.tone === "fault"
                ? "var(--color-accent)"
                : marker.tone === "fixed"
                  ? "var(--color-token)"
                  : "var(--color-kv)";
            const pillY = 6 + row * markerRowPitch;
            return (
              <g key={`pill-${marker.at}-${marker.label}`}>
                <rect x={pillX} y={pillY} width={pillW} height={19} rx={4} fill={fill} />
                <text
                  x={pillX + pillW * 0.5}
                  y={pillY + 13.5}
                  textAnchor="middle"
                  fill="var(--color-ink-inverse)"
                  stroke="none"
                  style={{ fontFamily: "var(--font-sans)", fontSize: "11px", fontWeight: 700 }}
                >
                  {pillText}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div
        className="wt-ts-tl-inspector"
        data-testid={selectedSpan ? "timeline-selected-span" : "timeline-span-inspector"}
        role="status"
      >
        {inspectedSpan ? (
          <>
            <span>
              <strong>
                {hoveredSpan ? "悬停检视" : "当前选中片段"}「{inspectedSpan.label}」：
              </strong>
              {inspectedSpan.detail}
            </span>
            <span className="wt-ts-tl-inspector-meta">
              相对进度 {inspectedSpan.start}% → {inspectedSpan.end}%
            </span>
          </>
        ) : (
          <>
            <span>
              <strong>{counterfactualOn ? "对策效果读图：" : "瓶颈读图提示："}</strong>
              {defaultCallout}
            </span>
            <span className="wt-ts-tl-inspector-meta">悬停或点击任意色块查看窄片段明细</span>
          </>
        )}
      </div>

      <div className="wt-ts-tl-legend">
        {(["compute", "comm", "host", "kv", "output", "wait-bubble", "fault"] as const).map((role) => (
          <span key={role} className="wt-ts-tl-legend-item">
            <span
              className="wt-ts-tl-legend-swatch"
              style={{
                background: SPAN_ROLE_STYLE[role].fill,
                border: `1.5px solid ${SPAN_ROLE_STYLE[role].stroke}`,
              }}
            />
            <span>{SPAN_ROLE_STYLE[role].legend}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
