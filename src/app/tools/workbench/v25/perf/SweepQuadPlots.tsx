import { useEffect, useMemo, useRef, useState } from "react";
import type { LoadPoint, Slo } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import {
  buildPolylineSegments,
  computePerfStageGeometry,
  computeSharedXTicks,
  computeYAxisScale,
  detectGoodputFeaturePoints,
  extractPanelValue,
  extractSloThresholdForPanel,
  type GoodputFeatureAnnotation,
  mapXToPx,
  SWEEP_PANELS_V25,
  type SweepCurvePoint,
  type SweepPanelDescriptor,
} from "../../../../../viz2d/workbench/perf/sweepPlotMath";

export interface SweepQuadPlotsProps {
  readonly seriesA: readonly SweepCurvePoint[];
  readonly seriesB: readonly SweepCurvePoint[];
  readonly allAxisSlots?: readonly number[] | undefined;
  readonly slo: Slo | null;
  readonly activePointId: string | null;
  readonly activeXValue: number | null;
  readonly labelA?: string | undefined;
  readonly labelB?: string | undefined;
  readonly viewportWidth?: number | undefined;
  readonly viewportContentHeight?: number | undefined;
  readonly onSelectLoadPoint: (point: LoadPoint) => void;
  readonly onJumpToLive?: ((point: LoadPoint) => void) | undefined;
}

const STROKE_A = "var(--color-control, #4e555e)";
const STROKE_B = "var(--color-kv, #3658d8)";
const STROKE_SLO = "var(--color-danger, #c92a2a)";
const STROKE_CURSOR = "var(--color-accent, #e04f26)";

function renderPanelPlot(params: {
  panel: SweepPanelDescriptor;
  seriesA: readonly SweepCurvePoint[];
  seriesB: readonly SweepCurvePoint[];
  allAxisSlots: readonly number[];
  xDomain: readonly [number, number];
  xTicks: ReturnType<typeof computeSharedXTicks>;
  slo: Slo | null;
  geometry: ReturnType<typeof computePerfStageGeometry>;
  activePointId: string | null;
  cursorXValue: number | null;
  featureAnnotations: readonly GoodputFeatureAnnotation[];
  onHoverX: (xValue: number | null) => void;
  onSelectPointById: (pointId: string) => void;
}) {
  const {
    panel,
    seriesA,
    seriesB,
    allAxisSlots,
    xDomain,
    xTicks,
    slo,
    geometry,
    activePointId,
    cursorXValue,
    featureAnnotations,
    onHoverX,
    onSelectPointById,
  } = params;

  const { cardWidth, cardHeight, plotPadding, plotWidth, plotHeight } = geometry;
  const sloVal = extractSloThresholdForPanel(slo, panel.key);

  const allValues: number[] = [];
  for (const pt of seriesA) {
    const v = extractPanelValue(pt.summary, panel.key, pt.point.evidence);
    if (v !== null) allValues.push(v);
  }
  for (const pt of seriesB) {
    const v = extractPanelValue(pt.summary, panel.key, pt.point.evidence);
    if (v !== null) allValues.push(v);
  }

  const yScale = computeYAxisScale(allValues, sloVal, plotHeight, panel.unit, 3);
  const segsA = buildPolylineSegments(
    seriesA,
    "A",
    panel.key,
    xDomain,
    [yScale.min, yScale.max],
    plotWidth,
    plotHeight,
    allAxisSlots,
  );
  const segsB = buildPolylineSegments(
    seriesB,
    "B",
    panel.key,
    xDomain,
    [yScale.min, yScale.max],
    plotWidth,
    plotHeight,
    allAxisSlots,
  );

  const cursorXPx = cursorXValue !== null ? mapXToPx(cursorXValue, xDomain[0], xDomain[1], plotWidth) : null;

  const panelFeature = panel.key === "goodputReqPerSec" ? (featureAnnotations[0] ?? null) : null;

  const previewBadges: { x: number; y: number; text: string; key: string }[] = [];
  for (const seg of [...segsA, ...segsB]) {
    if (seg.isPreview && seg.previewLabel && seg.nodes.length > 0) {
      const last = seg.nodes[seg.nodes.length - 1]!;
      previewBadges.push({
        x: Math.min(plotWidth - 4, last.xPx + 6),
        y: Math.max(14, last.yPx - 8),
        text: seg.previewLabel,
        key: `${seg.side}-${seg.provenanceKey}`,
      });
    }
  }

  const hasPhysicsOnly =
    allValues.length === 0 && [...seriesA, ...seriesB].some((p) => p.point.evidence.kind === "physics");

  return (
    <div key={panel.key} className="wb25-perf-plot-card" data-testid={`wb25-plot-${panel.key}`}>
      <svg
        className="wb25-perf-plot-svg"
        width={cardWidth}
        height={cardHeight}
        viewBox={`0 0 ${cardWidth} ${cardHeight}`}
        role="img"
        aria-label={`${panel.title} 负载性能曲线`}
        onMouseLeave={() => onHoverX(null)}
      >
        <text x={plotPadding.left} y={20} fontSize={14} className="wb25-perf-plot-title">
          {panel.title}
        </text>

        {panelFeature && (
          <text
            x={cardWidth - plotPadding.right}
            y={20}
            textAnchor="end"
            fontSize={12}
            fill={STROKE_CURSOR}
            fontWeight={600}
            data-testid={`wb25-plot-feature-${panel.key}`}
          >
            {panelFeature.label}
          </text>
        )}

        <g transform={`translate(${plotPadding.left}, ${plotPadding.top})`}>
          {/* Clean Y-axis spine & short Tufte ticks (keeps plot interior open canvas for >=38% whitespace) */}
          <line
            x1={0}
            y1={0}
            x2={0}
            y2={plotHeight}
            stroke="var(--color-line-strong, #c9c6be)"
            strokeWidth={1}
          />
          {yScale.ticks.map((tick) => (
            <g key={`y-${tick.value}`}>
              <line
                x1={-5}
                y1={tick.yPx}
                x2={0}
                y2={tick.yPx}
                stroke="var(--color-line-strong, #c9c6be)"
                strokeWidth={1}
              />
              <text x={-9} y={tick.yPx + 4} textAnchor="end" fontSize={12} className="wb25-perf-axis-label">
                {tick.label}
              </text>
            </g>
          ))}

          {/* X axis baseline & shared numeric ticks */}
          <line
            x1={0}
            y1={plotHeight}
            x2={plotWidth}
            y2={plotHeight}
            stroke="var(--color-line-strong, #c9c6be)"
            strokeWidth={1}
          />
          {xTicks.map((tick) => (
            <g key={`x-${tick.value}`}>
              <line
                x1={tick.xPx}
                y1={plotHeight}
                x2={tick.xPx}
                y2={plotHeight + 4}
                stroke="var(--color-line-strong, #c9c6be)"
                strokeWidth={1}
              />
              {tick.showLabel && (
                <text
                  x={tick.xPx}
                  y={plotHeight + 18}
                  textAnchor="middle"
                  fontSize={12}
                  className="wb25-perf-axis-label"
                >
                  {tick.label}
                </text>
              )}
            </g>
          ))}

          {/* SLO threshold red horizontal rule */}
          {yScale.sloLineYPx !== null && yScale.sloThresholdValue !== null && (
            <g data-testid={`wb25-slo-line-${panel.key}`}>
              <line
                x1={0}
                y1={yScale.sloLineYPx}
                x2={plotWidth}
                y2={yScale.sloLineYPx}
                stroke={STROKE_SLO}
                strokeWidth={1.5}
                strokeDasharray="4 3"
              />
              <text
                x={plotWidth - 4}
                y={Math.max(12, yScale.sloLineYPx - 5)}
                textAnchor="end"
                fontSize={12}
                className="wb25-perf-slo-label"
              >
                SLO ≤ {yScale.sloThresholdValue} {panel.unit}
              </text>
            </g>
          )}

          {/* Synchronized vertical cursor */}
          {cursorXPx !== null && (
            <line
              x1={cursorXPx}
              y1={0}
              x2={cursorXPx}
              y2={plotHeight}
              stroke={STROKE_CURSOR}
              strokeWidth={1.25}
              strokeDasharray="3 3"
              data-testid={`wb25-cursor-${panel.key}`}
            />
          )}

          {/* Side A baseline polylines: 1.5px graphite dashed (5 3) + circle */}
          {segsA.map((seg) => (
            <g key={`A-${seg.provenanceKey}-${seg.nodes[0]?.xValue}`}>
              {seg.nodes.length >= 2 && (
                <path
                  d={seg.pathD}
                  fill="none"
                  stroke={STROKE_A}
                  strokeWidth={1.5}
                  strokeDasharray={seg.isPreview ? "3 3" : "5 3"}
                  data-series="A"
                  data-preview={seg.isPreview ? "true" : "false"}
                />
              )}
              {seg.nodes.map((node) => {
                const isActive = node.pointId === activePointId;
                return (
                  <a
                    key={`pt-A-${node.pointId}`}
                    href={`#${node.pointId}`}
                    aria-label={`A 基线 ${panel.title} 负载 ${node.xValue} 数值 ${node.yValue.toFixed(3)} ${panel.unit}`}
                    data-testid={`wb25-node-A-${panel.key}-${node.xValue}`}
                    data-side="A"
                    onMouseEnter={() => onHoverX(node.xValue)}
                    onFocus={() => onHoverX(node.xValue)}
                    onClick={(e) => {
                      e.preventDefault();
                      onSelectPointById(node.pointId);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectPointById(node.pointId);
                      }
                    }}
                    style={{ cursor: "pointer" }}
                  >
                    <circle
                      cx={node.xPx}
                      cy={node.yPx}
                      r={isActive ? 5.5 : 4}
                      fill={isActive ? STROKE_CURSOR : "var(--color-canvas, #f7f6f2)"}
                      stroke={STROKE_A}
                      strokeWidth={1.5}
                    />
                  </a>
                );
              })}
            </g>
          ))}

          {/* Side B candidate polylines: 2px solid + square */}
          {segsB.map((seg) => (
            <g key={`B-${seg.provenanceKey}-${seg.nodes[0]?.xValue}`}>
              {seg.nodes.length >= 2 && (
                <path
                  d={seg.pathD}
                  fill="none"
                  stroke={STROKE_B}
                  strokeWidth={2}
                  strokeDasharray={seg.isPreview ? "4 3" : undefined}
                  data-series="B"
                  data-preview={seg.isPreview ? "true" : "false"}
                />
              )}
              {seg.nodes.map((node) => {
                const isActive = node.pointId === activePointId;
                const half = isActive ? 4.5 : 3.5;
                return (
                  <a
                    key={`pt-B-${node.pointId}`}
                    href={`#${node.pointId}`}
                    aria-label={`B 实验 ${panel.title} 负载 ${node.xValue} 数值 ${node.yValue.toFixed(3)} ${panel.unit}`}
                    data-testid={`wb25-node-B-${panel.key}-${node.xValue}`}
                    data-side="B"
                    onMouseEnter={() => onHoverX(node.xValue)}
                    onFocus={() => onHoverX(node.xValue)}
                    onClick={(e) => {
                      e.preventDefault();
                      onSelectPointById(node.pointId);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectPointById(node.pointId);
                      }
                    }}
                    style={{ cursor: "pointer" }}
                  >
                    <rect
                      x={node.xPx - half}
                      y={node.yPx - half}
                      width={half * 2}
                      height={half * 2}
                      fill={isActive ? STROKE_CURSOR : STROKE_B}
                      stroke="var(--color-canvas, #f7f6f2)"
                      strokeWidth={1}
                    />
                  </a>
                );
              })}
            </g>
          ))}

          {/* Preview badges */}
          {previewBadges.map((b) => (
            <text
              key={b.key}
              x={b.x}
              y={b.y}
              fontSize={12}
              fill="var(--color-ink-muted, #4e555e)"
              data-testid={`wb25-preview-badge-${panel.key}`}
            >
              {b.text}
            </text>
          ))}

          {/* Honest physics-only notice inside plot */}
          {hasPhysicsOnly && (
            <text
              x={plotWidth / 2}
              y={plotHeight / 2}
              textAnchor="middle"
              fontSize={12}
              fill="var(--color-ink-muted, #4e555e)"
            >
              模型估算 · 无分位与逐事件现场
            </text>
          )}
        </g>
      </svg>
    </div>
  );
}

export function SweepQuadPlots({
  seriesA,
  seriesB,
  allAxisSlots,
  slo,
  activePointId,
  activeXValue,
  labelA = "A 基线",
  labelB = "B 实验",
  viewportWidth = 1280,
  viewportContentHeight = 652,
  onSelectLoadPoint,
  onJumpToLive,
}: SweepQuadPlotsProps) {
  const [hoveredX, setHoveredX] = useState<number | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [measuredCardSize, setMeasuredCardSize] = useState<{
    readonly width: number;
    readonly height: number;
  } | null>(null);

  const baseGeometry = useMemo(
    () => computePerfStageGeometry(viewportWidth, viewportContentHeight),
    [viewportWidth, viewportContentHeight],
  );

  // Measure real CSS box of the 2x2 grid so SVG viewBox is strictly 1:1 with rendered CSS px
  // (guarantees 12px SVG labels NEVER downscale to 11.17px on any viewport, P1-13)
  useEffect(() => {
    const el = gridRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (!(rect.width > 120 && rect.height > 120)) return;
      const isSingleCol = rect.width < 912;
      const colGap = 24;
      const rowGap = 10;
      const w = Math.floor(isSingleCol ? rect.width : (rect.width - colGap) / 2);
      const h = Math.floor(isSingleCol ? Math.max(180, rect.height / 4) : (rect.height - rowGap) / 2);
      if (w >= 180 && h >= 120) {
        setMeasuredCardSize((prev) =>
          prev && prev.width === w && prev.height === h ? prev : { width: w, height: h },
        );
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geometry = useMemo(() => {
    const fallbackH = Math.max(150, Math.floor((baseGeometry.mainHeight - 44 - 10) / 2));
    const cardWidth = measuredCardSize?.width ?? baseGeometry.cardWidth;
    const cardHeight = measuredCardSize?.height ?? Math.min(baseGeometry.cardHeight, fallbackH);
    const plotPadding = baseGeometry.plotPadding;
    const plotWidth = Math.max(160, cardWidth - plotPadding.left - plotPadding.right);
    const plotHeight = Math.max(88, cardHeight - plotPadding.top - plotPadding.bottom);
    return {
      ...baseGeometry,
      cardWidth,
      cardHeight,
      plotWidth,
      plotHeight,
    };
  }, [baseGeometry, measuredCardSize]);

  const pointById = useMemo(() => {
    const map = new Map<string, LoadPoint>();
    for (const p of seriesA) map.set(p.point.id, p.point);
    for (const p of seriesB) map.set(p.point.id, p.point);
    return map;
  }, [seriesA, seriesB]);

  const axisKind = seriesA[0]?.point.axis.kind ?? seriesB[0]?.point.axis.kind ?? "closed";

  const mergedSlots = useMemo(() => {
    if (allAxisSlots && allAxisSlots.length > 0) return [...new Set(allAxisSlots)].sort((a, b) => a - b);
    const xs = [...seriesA.map((p) => p.xValue), ...seriesB.map((p) => p.xValue)];
    return [...new Set(xs)].sort((a, b) => a - b);
  }, [allAxisSlots, seriesA, seriesB]);

  const xDomain: readonly [number, number] =
    mergedSlots.length >= 2
      ? [mergedSlots[0]!, mergedSlots[mergedSlots.length - 1]!]
      : mergedSlots.length === 1
        ? [0, Math.max(1, mergedSlots[0]! * 2)]
        : [0, 64];

  const xTicks = useMemo(
    () => computeSharedXTicks(mergedSlots, geometry.plotWidth, axisKind, 8),
    [mergedSlots, geometry.plotWidth, axisKind],
  );

  const featureAnnotations = useMemo(
    () => detectGoodputFeaturePoints(seriesA, seriesB, mergedSlots),
    [seriesA, seriesB, mergedSlots],
  );

  const cursorX = hoveredX ?? activeXValue;

  const handleSelectById = (pointId: string) => {
    const pt = pointById.get(pointId);
    if (pt) onSelectLoadPoint(pt);
  };

  return (
    <div className="wb25-perf-quad-wrap" data-testid="wb25-sweep-quad-plots">
      <div className="wb25-perf-legend-row">
        <section className="wb25-perf-legend-group" aria-label="A/B 图例">
          <span className="wb25-perf-legend-item" data-testid="wb25-legend-A">
            <svg width="28" height="12" aria-hidden="true">
              <line x1="0" y1="6" x2="28" y2="6" stroke={STROKE_A} strokeWidth="1.5" strokeDasharray="5 3" />
              <circle
                cx="14"
                cy="6"
                r="3.5"
                fill="var(--color-canvas, #f7f6f2)"
                stroke={STROKE_A}
                strokeWidth="1.5"
              />
            </svg>
            <span>{labelA}（虚线 · 圆点）</span>
          </span>

          {seriesB.length > 0 && (
            <span className="wb25-perf-legend-item" data-testid="wb25-legend-B">
              <svg width="28" height="12" aria-hidden="true">
                <line x1="0" y1="6" x2="28" y2="6" stroke={STROKE_B} strokeWidth="2" />
                <rect x="10.5" y="2.5" width="7" height="7" fill={STROKE_B} />
              </svg>
              <span>{labelB}（实线 · 方点）</span>
            </span>
          )}

          {slo && (slo.ttftMs !== null || slo.tpotMs !== null) && (
            <span className="wb25-perf-legend-item">
              <svg width="24" height="12" aria-hidden="true">
                <line
                  x1="0"
                  y1="6"
                  x2="24"
                  y2="6"
                  stroke={STROKE_SLO}
                  strokeWidth="1.5"
                  strokeDasharray="4 3"
                />
              </svg>
              <span>SLO 阈值（单指标参考，非联合达标率）</span>
            </span>
          )}
        </section>

        <div className="wb25-perf-legend-group">
          {featureAnnotations.length > 0 ? (
            featureAnnotations.map((feat) => (
              <button
                key={`${feat.kind}-${feat.side}-${feat.pointId}`}
                type="button"
                className="wb25-perf-feature-pill"
                data-testid={`wb25-feature-pill-${feat.kind}`}
                onClick={() => {
                  const pt = pointById.get(feat.pointId);
                  if (pt) {
                    onSelectLoadPoint(pt);
                    onJumpToLive?.(pt);
                  }
                }}
              >
                {feat.label} · 看现场
              </button>
            ))
          ) : (
            <span className="wb25-perf-legend-item" data-testid="wb25-selected-slot-badge">
              {activeXValue !== null
                ? `已选档 ${axisKind === "closed" ? `C=${activeXValue}` : activeXValue}`
                : "选择负载档"}
            </span>
          )}
        </div>
      </div>

      <div ref={gridRef} className="wb25-perf-quad-grid">
        {SWEEP_PANELS_V25.map((panel) =>
          renderPanelPlot({
            panel,
            seriesA,
            seriesB,
            allAxisSlots: mergedSlots,
            xDomain,
            xTicks,
            slo,
            geometry,
            activePointId,
            cursorXValue: cursorX,
            featureAnnotations,
            onHoverX: setHoveredX,
            onSelectPointById: handleSelectById,
          }),
        )}
      </div>
    </div>
  );
}
