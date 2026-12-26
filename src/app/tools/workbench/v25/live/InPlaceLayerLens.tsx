import { useMemo, useState } from "react";
import {
  formatDurationSmartV25,
  formatOpChainTitleV25,
  LIVE_SCORE_COPY_V25,
} from "../../../../../content/workbench/v25";
import type {
  CompiledLayerSlice,
  CompiledStepOperation,
  StepOpFamily,
} from "../../../../../sim/pareto/a3/stepLayerClock";
import type { RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import type { WorkbenchPlayableSource } from "../../../../../sim/pareto/a3/workbenchV2Query";
import type { ScoreLayerLensTargetV25 } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import { formatReqLabelV25, inspectStepLayerLens } from "../../../../../sim/pareto/a3/workbenchV25Selectors";
import type { CssRect } from "../../../../../viz2d/workbench/score";

export interface LayerOpSpanV25 {
  readonly spanIndex: number;
  readonly semanticKey: string;
  readonly family: StepOpFamily;
  readonly title: string;
  readonly firstOpIndex: number;
  readonly lastOpIndex: number;
  readonly startOffsetMs: number;
  readonly endOffsetMs: number;
  readonly durationMs: number;
  readonly shareOfLayerPct: number;
  readonly isZeroCostReuse: boolean;
  readonly reusedIndexFrom: number | null;
  readonly children: readonly CompiledStepOperation[];
}

/**
 * Group contiguous same-semantic operators into an order-preserving, duration-conserving
 * continuous process band (P1-09). Never merges non-adjacent ops across different phases
 * (e.g. separate pre-FFN and post-FFN communications remain distinct spans).
 */
export function groupContiguousOpSpans(
  operations: readonly CompiledStepOperation[],
  selectedLayer: CompiledLayerSlice | null,
): readonly LayerOpSpanV25[] {
  if (!selectedLayer || operations.length === 0) return [];

  const layerDur = Math.max(1e-12, selectedLayer.durationMs);
  const rawSpans: Omit<LayerOpSpanV25, "spanIndex">[] = [];

  for (const op of operations) {
    const reuseFrom =
      op.family === "index" ? (op.reusedIndexFrom ?? selectedLayer.reusedIndexFrom ?? null) : null;
    const semanticKey =
      op.family === "index" && reuseFrom !== null
        ? `index:reuse:${reuseFrom}`
        : op.family === "comm"
          ? `comm:${op.commDomain ?? "local"}:${op.commPrimitive ?? "comm"}`
          : `${op.family}`;
    const title = formatOpChainTitleV25(
      op.family,
      reuseFrom ?? selectedLayer.reusedIndexFrom,
      op.moe?.topK ?? selectedLayer.moe?.topK,
    );

    const prev = rawSpans[rawSpans.length - 1];
    if (prev && prev.semanticKey === semanticKey) {
      const nextDuration = prev.durationMs + op.durationMs;
      const nextChildren = [...prev.children, op];
      rawSpans[rawSpans.length - 1] = {
        ...prev,
        lastOpIndex: op.opIndex,
        endOffsetMs: Math.max(prev.endOffsetMs, op.endOffsetMs),
        durationMs: nextDuration,
        shareOfLayerPct: (nextDuration / layerDur) * 100,
        children: nextChildren,
      };
    } else {
      rawSpans.push({
        semanticKey,
        family: op.family,
        title,
        firstOpIndex: op.opIndex,
        lastOpIndex: op.opIndex,
        startOffsetMs: op.startOffsetMs,
        endOffsetMs: op.endOffsetMs,
        durationMs: op.durationMs,
        shareOfLayerPct: (op.durationMs / layerDur) * 100,
        isZeroCostReuse: op.family === "index" && op.durationMs <= 1e-9 && reuseFrom !== null,
        reusedIndexFrom: reuseFrom,
        children: [op],
      });
    }
  }

  // If this layer reuses an earlier indexer layer (e.g. L33 reuses L30) and no explicit index op exists,
  // insert a crisp 0-cost reuse marker directly before the first attention span without fabricating time.
  const layerReuse = selectedLayer.reusedIndexFrom ?? null;
  if (layerReuse !== null && !rawSpans.some((s) => s.family === "index")) {
    const firstAttIdx = rawSpans.findIndex((s) => s.family === "att");
    const anchorMs = firstAttIdx >= 0 ? rawSpans[firstAttIdx]!.startOffsetMs : selectedLayer.startOffsetMs;
    const reuseSpan: Omit<LayerOpSpanV25, "spanIndex"> = {
      semanticKey: `index:reuse:${layerReuse}`,
      family: "index",
      title: `L${layerReuse} 索引复用`,
      firstOpIndex: -1,
      lastOpIndex: -1,
      startOffsetMs: anchorMs,
      endOffsetMs: anchorMs,
      durationMs: 0,
      shareOfLayerPct: 0,
      isZeroCostReuse: true,
      reusedIndexFrom: layerReuse,
      children: [],
    };
    if (firstAttIdx >= 0) rawSpans.splice(firstAttIdx, 0, reuseSpan);
    else rawSpans.unshift(reuseSpan);
  }

  return Object.freeze(
    rawSpans.map((s, spanIndex) =>
      Object.freeze({
        ...s,
        spanIndex,
        children: Object.freeze(s.children),
      }),
    ),
  );
}

function opSpanColor(family: StepOpFamily): string {
  switch (family) {
    case "att":
      return "var(--color-kv, #3658d8)";
    case "proj":
    case "up":
    case "ffn":
      return "var(--color-weight, #c07a10)";
    case "comm":
      return "var(--color-comm, #8f3ab8)";
    case "route":
    case "state":
      return "var(--color-token, #0b877d)";
    case "index":
      return "var(--color-control, #4e555e)";
    case "out":
      return "var(--color-accent, #e04f26)";
  }
}

export interface InPlaceLayerLensProps {
  readonly source: WorkbenchPlayableSource;
  readonly target: ScoreLayerLensTargetV25;
  readonly rect: CssRect;
  readonly expandedSpanIdx?: number | null | undefined;
  readonly onChangeExpandedSpanIdx?: ((idx: number | null) => void) | undefined;
  readonly onSelectLayer: (layerIndex: number) => void;
  readonly onPinRequest: (reqId: RequestId) => void;
  readonly onClose: () => void;
}

export function InPlaceLayerLens(props: InPlaceLayerLensProps) {
  const { source, target, rect, onSelectLayer, onPinRequest, onClose } = props;
  const [internalExpandedSpanIdx, setInternalExpandedSpanIdx] = useState<number | null>(null);
  const expandedSpanIdx =
    props.expandedSpanIdx !== undefined ? props.expandedSpanIdx : internalExpandedSpanIdx;
  const setExpandedSpanIdx = (next: number | null | ((prev: number | null) => number | null)) => {
    const resolved = typeof next === "function" ? next(expandedSpanIdx) : next;
    if (props.onChangeExpandedSpanIdx) props.onChangeExpandedSpanIdx(resolved);
    if (props.expandedSpanIdx === undefined) setInternalExpandedSpanIdx(resolved);
  };

  const detail = inspectStepLayerLens(source, target.lane, target.stepIndex, target.layerIndex);
  const opSpans = useMemo(
    () => (detail ? groupContiguousOpSpans(detail.operations, detail.selectedLayer) : []),
    [detail],
  );

  if (!detail) return null;

  const { batch, clock, selectedLayer, operations } = detail;
  const stepDurMs = Math.max(0, batch.frameEndMs - batch.startMs);
  const parentSpanMs = Math.max(1e-6, target.parentRangeMs[1] - target.parentRangeMs[0]);
  const zoomFactor = stepDurMs > 0 ? Math.max(1, parentSpanMs / stepDurMs) : target.zoomFactor;

  const layerStart = selectedLayer?.startOffsetMs ?? 0;
  const layerDuration = Math.max(1e-9, selectedLayer?.durationMs ?? 1);
  const totalBudget = Math.max(1, batch.tokenBudget);

  // Cumulative endpoints for co-batch token budget bar (ZERO Math.max(1.5, pct) distortion, P1-09)
  let cumTokens = 0;
  const batchSlices = batch.members.map((m) => {
    const startPct = (cumTokens / totalBudget) * 100;
    cumTokens += m.scheduledPositions;
    const endPct = (cumTokens / totalBudget) * 100;
    return {
      member: m,
      startPct,
      widthPct: Math.max(0, endPct - startPct),
      centerPct: (startPct + endPct) / 2,
    };
  });

  const expandedSpan =
    expandedSpanIdx !== null ? (opSpans.find((s) => s.spanIndex === expandedSpanIdx) ?? null) : null;

  return (
    <section
      className="wb25-layer-lens"
      data-testid="v25-in-place-layer-lens"
      aria-label={`原位算子透镜 ${target.lane.instanceId} Step ${target.stepIndex}`}
      style={{
        left: `${rect.x}px`,
        top: `${rect.y}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      }}
    >
      <div className="wb25-lens-header">
        <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
          <span className="wb25-mono" style={{ fontWeight: 700 }}>
            {`${target.lane.instanceId}·L${target.lane.laneIndex} Step ${target.stepIndex}`}
          </span>
          <span className="wb25-mono" style={{ color: "var(--color-ink-muted, #4e555e)" }}>
            {`父窗 ${formatDurationSmartV25(target.parentRangeMs[0])}–${formatDurationSmartV25(target.parentRangeMs[1])} · ×${zoomFactor.toFixed(1)} (${target.zoomScale})`}
          </span>
          <span className="wb25-mono" data-testid="v25-lens-batch-summary">
            {batch.summaryText}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          {clock && clock.layers.length > 0 && selectedLayer && (
            <label style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
              <span>层</span>
              <select
                className="wb25-live-btn wb25-mono"
                aria-label="选择模型层"
                value={selectedLayer.layerIndex}
                onChange={(e) => {
                  setExpandedSpanIdx(null);
                  onSelectLayer(Number(e.target.value));
                }}
              >
                {clock.layers.map((layer) => (
                  <option key={layer.layerIndex} value={layer.layerIndex}>
                    {`L${layer.layerIndex} · ${layer.archKind} (${formatDurationSmartV25(layer.durationMs)})`}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="button" className="wb25-live-btn" data-testid="v25-lens-close" onClick={onClose}>
            {LIVE_SCORE_COPY_V25.lensBackHint}
          </button>
        </div>
      </div>

      {/* Co-batch token budget proportional bar (true cumulative endpoints + transparent hitboxes for 1/8192!) */}
      <div className="wb25-lens-batch-bar" data-testid="v25-lens-batch-bar">
        {batchSlices.map(({ member: m, startPct, widthPct, centerPct }) => {
          const isDecode = m.phase === "decode";
          const isTiny = widthPct < 1.5;
          return (
            <div key={`${m.reqId}:${m.phase}`} style={{ display: "contents" }}>
              <span
                className="wb25-lens-batch-seg"
                data-batch-req={m.reqId}
                style={{
                  left: `${startPct}%`,
                  width: `${widthPct}%`,
                  backgroundColor: isDecode ? "var(--color-token, #0b877d)" : "var(--color-weight, #c07a10)",
                }}
              >
                {widthPct >= 10 ? `${m.label} ×${m.scheduledPositions}` : ""}
              </span>
              <button
                type="button"
                className="wb25-lens-batch-hit"
                aria-label={`${m.label} ${m.phase} ×${m.scheduledPositions} tokens (${widthPct.toFixed(2)}%)`}
                title={`${m.label} ${m.phase} ×${m.scheduledPositions} tokens (KV ${m.blocksDuring} 块)`}
                onClick={() => onPinRequest(m.reqId)}
                style={{
                  left: isTiny ? `calc(${centerPct}% - 8px)` : `${startPct}%`,
                  width: isTiny ? "16px" : `${widthPct}%`,
                }}
              />
            </div>
          );
        })}
      </div>

      {/* Co-batch member chips (clickable to trace #01 Decode ×1, #05 Prefill ×3583, etc.) */}
      <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
        {batch.members.map((m) => (
          <button
            key={`chip:${m.reqId}:${m.phase}`}
            type="button"
            className="wb25-req-chip wb25-mono"
            data-pinned={target.reqId === m.reqId ? "true" : "false"}
            onClick={() => onPinRequest(m.reqId)}
          >
            {`${formatReqLabelV25(m.reqId)} ${m.phase === "decode" ? "Decode" : m.phase === "rebuild" ? "Rebuild" : "Prefill"} ×${m.scheduledPositions}`}
          </button>
        ))}
      </div>

      {/* Continuous proportional operator band (ZERO horizontal overflow, P1-09) */}
      {selectedLayer && opSpans.length > 0 && (
        <div className="wb25-lens-op-section" data-testid="v25-lens-op-chain">
          <section
            className="wb25-lens-op-track"
            data-testid="v25-lens-op-track"
            aria-label={`L${selectedLayer.layerIndex} 连续比例工序带（共 ${operations.length} 个原始算子，总耗时 ${formatDurationSmartV25(selectedLayer.durationMs)}）`}
          >
            {opSpans.map((span) => {
              const leftPct = Math.max(
                0,
                Math.min(100, ((span.startOffsetMs - layerStart) / layerDuration) * 100),
              );
              const widthPct = Math.max(0, Math.min(100 - leftPct, (span.durationMs / layerDuration) * 100));
              const isSelected = expandedSpanIdx === span.spanIndex;

              if (span.isZeroCostReuse) {
                return (
                  <button
                    key={`span-${span.spanIndex}`}
                    type="button"
                    className="wb25-lens-op-reuse-marker"
                    data-op-span={span.spanIndex}
                    title={`${span.title}（0 ms 复用索引）`}
                    aria-label={`${span.title}，零耗时复用`}
                    onClick={() =>
                      setExpandedSpanIdx((cur) => (cur === span.spanIndex ? null : span.spanIndex))
                    }
                    style={{ left: `${leftPct}%` }}
                  />
                );
              }

              return (
                <button
                  key={`span-${span.spanIndex}`}
                  type="button"
                  className="wb25-lens-op-seg"
                  data-op-span={span.spanIndex}
                  data-family={span.family}
                  data-active={isSelected ? "true" : "false"}
                  title={`${span.title} · ${formatDurationSmartV25(span.durationMs)} (${span.shareOfLayerPct.toFixed(1)}%) · 含 ${span.children.length} 个子算子`}
                  aria-label={`${span.title}，耗时 ${formatDurationSmartV25(span.durationMs)}，占比 ${span.shareOfLayerPct.toFixed(1)}%，点击展开 ${span.children.length} 个子算子`}
                  onClick={() =>
                    setExpandedSpanIdx((cur) => (cur === span.spanIndex ? null : span.spanIndex))
                  }
                  style={{
                    left: `${leftPct}%`,
                    width: `${widthPct}%`,
                    backgroundColor: opSpanColor(span.family),
                  }}
                >
                  {widthPct >= 14
                    ? `${span.title} ${formatDurationSmartV25(span.durationMs)} (${span.shareOfLayerPct.toFixed(0)}%)`
                    : ""}
                </button>
              );
            })}
          </section>

          {/* Concise wrap-friendly callout pills for every span so tiny spans are 100% clickable & auditable */}
          <div className="wb25-lens-op-legend">
            {opSpans.map((span) => {
              const isSelected = expandedSpanIdx === span.spanIndex;
              return (
                <button
                  key={`legend-${span.spanIndex}`}
                  type="button"
                  className="wb25-lens-op-pill wb25-mono"
                  data-testid={`v25-lens-span-pill-${span.spanIndex}`}
                  data-active={isSelected ? "true" : "false"}
                  onClick={() =>
                    setExpandedSpanIdx((cur) => (cur === span.spanIndex ? null : span.spanIndex))
                  }
                >
                  <span
                    className="wb25-lens-op-dot"
                    aria-hidden="true"
                    style={{ backgroundColor: opSpanColor(span.family) }}
                  />
                  <span>
                    {span.isZeroCostReuse
                      ? `${span.title} · 0 ms 复用`
                      : `${span.title} ${formatDurationSmartV25(span.durationMs)} (${span.shareOfLayerPct.toFixed(1)}%${span.children.length > 1 ? ` · ${span.children.length}算子` : ""})`}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Layer-2 on-demand sub-operator audit drawer (audits all raw CompiledStepOperations) */}
          {expandedSpan && (
            <div className="wb25-lens-span-detail" data-testid="v25-lens-span-detail">
              <div className="wb25-lens-span-detail-head wb25-mono">
                <span>
                  {expandedSpan.isZeroCostReuse
                    ? `${expandedSpan.title}（零耗时复用 L${expandedSpan.reusedIndexFrom} 索引结果）`
                    : `${expandedSpan.title} · 原始子算子明细（${expandedSpan.children.length} 项 · 合计 ${formatDurationSmartV25(expandedSpan.durationMs)}）`}
                </span>
                <button type="button" className="wb25-req-chip" onClick={() => setExpandedSpanIdx(null)}>
                  收起
                </button>
              </div>
              {expandedSpan.children.length > 0 && (
                <ul className="wb25-lens-subop-list">
                  {expandedSpan.children.map((op) => (
                    <li key={op.opIndex} className="wb25-lens-subop-item wb25-mono">
                      <span>{`#${op.opIndex} ${op.title} (${op.operator})`}</span>
                      <span>
                        {`${formatDurationSmartV25(op.durationMs)} · ${op.shareOfLayerPct.toFixed(2)}%${op.dims.length > 0 ? ` · [${op.dims.join("×")}]` : ""}`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
