import "../../../../../design/workbench-v25-live.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatDurationSmartV25,
  LIVE_SCORE_COPY_V25,
  SCORE_MODE_LABELS_V25,
} from "../../../../../content/workbench/v25";
import type { PdGatewayPolicy } from "../../../../../sim/pareto/a3/pdEvents";
import type { InstanceId, LaneKey, RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import type { WorkbenchPlayableSource } from "../../../../../sim/pareto/a3/workbenchV2Query";
import {
  type IsolatedCompareStateV25,
  resolveScoreLayoutSpecV25,
  type ScoreLayerLensTargetV25,
  type ScoreLayoutSpecV25,
  type ScoreSnapshotV25,
  type Side,
  type TimeRange,
} from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import {
  computeSubPixelZoomRange,
  findFirstGatewayRoutingDivergence,
  findStepForItlInterval,
  queryScoreAt,
} from "../../../../../sim/pareto/a3/workbenchV25Selectors";
import {
  layoutScore,
  type ScoreLayoutSegmentV25,
  type ScoreThemeModeV25,
} from "../../../../../viz2d/workbench/score";
import { InPlaceLayerLens } from "./InPlaceLayerLens";
import { InstancePresenceAnchor } from "./InstancePresenceAnchor";
import { RequestLifecycleRuler } from "./RequestLifecycleRuler";
import { ScoreDetailPopover, type ScoreDetailPopoverStateV25 } from "./ScoreDetailPopover";
import { SharedScoreCanvas } from "./SharedScoreCanvas";

export interface EnterStepLensPayloadV25 {
  readonly clockMs: number;
  readonly reqId: RequestId | null;
  readonly lane: LaneKey;
  readonly stepIndex: number;
  readonly intervalIndex: number | null;
  readonly parentRangeMs: TimeRange;
  readonly layerIndex: number;
}

export interface ScoreStageV25Props {
  readonly source: WorkbenchPlayableSource | null;
  readonly clockMs: number;
  readonly width?: number;
  readonly height?: number;
  readonly siteNavHeight?: number;
  readonly layoutSpec?: ScoreLayoutSpecV25;
  readonly theme?: ScoreThemeModeV25;
  readonly pointId?: string;
  readonly activeSide?: Side | undefined;
  readonly sourceA?: WorkbenchPlayableSource | null | undefined;
  readonly sourceB?: WorkbenchPlayableSource | null | undefined;
  readonly mode?: "fleet" | "follow" | "isolatedCompare";
  readonly focusedReqId?: RequestId | null;
  readonly focusedInstanceId?: InstanceId | null;
  readonly selectedRank?: number | null;
  readonly viewRangeMs?: TimeRange;
  readonly isolatedBaselineSource?: WorkbenchPlayableSource | null;
  readonly isolatedStatus?: IsolatedCompareStateV25 | undefined;
  readonly comparisonSourceB?: WorkbenchPlayableSource | null;
  readonly precomputedSnapshot?: ScoreSnapshotV25 | null | undefined;
  readonly layerLensTarget?: ScoreLayerLensTargetV25 | null | undefined;
  readonly reducedMotion?: boolean;
  readonly onChangeMode?: (mode: "fleet" | "follow" | "isolatedCompare") => void;
  readonly onChangeFocusedReqId?: (reqId: RequestId | null) => void;
  readonly onChangeFocusedInstanceId?: (instanceId: InstanceId | null) => void;
  readonly onChangeViewRangeMs?: (range: TimeRange) => void;
  readonly onSeekClock?: (clockMs: number) => void;
  readonly onEnterStepLens?: ((payload: EnterStepLensPayloadV25) => void) | undefined;
  readonly onChangeLayerLensTarget?: ((target: ScoreLayerLensTargetV25 | null) => void) | undefined;
  readonly onExitStepLens?:
    | ((
        restored: {
          readonly clockMs: number;
          readonly viewRangeMs: TimeRange;
          readonly focusedReqId: RequestId | null;
        } | null,
      ) => void)
    | undefined;
  readonly onToggleGatewayPolicy?: (nextPolicy: PdGatewayPolicy) => void;
  readonly onRequestIsolatedRerun?: (reqId: RequestId) => void;
}

export function ScoreStageV25(props: ScoreStageV25Props) {
  const {
    source,
    clockMs,
    width = 1280,
    height = 800,
    siteNavHeight,
    theme = "porcelain",
    pointId,
    isolatedBaselineSource = null,
    comparisonSourceB = null,
    reducedMotion = false,
  } = props;

  const [internalMode, setInternalMode] = useState<"fleet" | "follow" | "isolatedCompare">("fleet");
  const [internalReqId, setInternalReqId] = useState<RequestId | null>(null);
  const [internalInstanceId, setInternalInstanceId] = useState<InstanceId | null>(null);
  const [internalRange, setInternalRange] = useState<TimeRange | null>(null);
  const [rangeStack, setRangeStack] = useState<readonly TimeRange[]>([]);
  const [internalLayerLensTarget, setInternalLayerLensTarget] = useState<ScoreLayerLensTargetV25 | null>(
    null,
  );
  const [expandedLensSpanIdx, setExpandedLensSpanIdx] = useState<number | null>(null);
  const layerLensTarget =
    props.layerLensTarget !== undefined ? props.layerLensTarget : internalLayerLensTarget;
  const setLayerLensTarget = useCallback(
    (
      next:
        | ScoreLayerLensTargetV25
        | null
        | ((prev: ScoreLayerLensTargetV25 | null) => ScoreLayerLensTargetV25 | null),
    ) => {
      const resolved = typeof next === "function" ? next(layerLensTarget) : next;
      if (props.onChangeLayerLensTarget) props.onChangeLayerLensTarget(resolved);
      if (props.layerLensTarget === undefined) setInternalLayerLensTarget(resolved);
      if (resolved === null) setExpandedLensSpanIdx(null);
    },
    [layerLensTarget, props],
  );
  const [lensClockOverrideMs, setLensClockOverrideMs] = useState<number | null>(null);
  const preLensRestoreRef = useRef<{
    readonly clockMs: number;
    readonly viewRangeMs: TimeRange;
    readonly focusedReqId: RequestId | null;
  } | null>(null);
  const [selectedItlIndex, setSelectedItlIndex] = useState<number | null>(null);
  const [detailPopover, setDetailPopover] = useState<ScoreDetailPopoverStateV25 | null>(null);
  const [subPixelCandidateMenu, setSubPixelCandidateMenu] = useState<{
    readonly anchorX: number;
    readonly anchorY: number;
    readonly candidates: readonly ScoreLayoutSegmentV25[];
  } | null>(null);

  const effectiveClockMs = props.onSeekClock ? clockMs : (lensClockOverrideMs ?? clockMs);

  const mode = props.mode ?? internalMode;
  const focusedReqId = props.focusedReqId !== undefined ? props.focusedReqId : internalReqId;
  const focusedInstanceId =
    props.focusedInstanceId !== undefined ? props.focusedInstanceId : internalInstanceId;

  const fullRangeMs: TimeRange = useMemo(
    () => [0, Math.max(1, source?.playbackEndMs ?? 1)],
    [source?.playbackEndMs],
  );
  const viewRangeMs = props.viewRangeMs ?? internalRange ?? fullRangeMs;

  const setMode = useCallback(
    (next: "fleet" | "follow" | "isolatedCompare") => {
      if (props.onChangeMode) props.onChangeMode(next);
      else setInternalMode(next);
      if (next === "isolatedCompare" && focusedReqId !== null && !isolatedBaselineSource) {
        props.onRequestIsolatedRerun?.(focusedReqId);
      }
    },
    [props, focusedReqId, isolatedBaselineSource],
  );

  const setFocusedReqId = useCallback(
    (next: RequestId | null) => {
      if (props.onChangeFocusedReqId) props.onChangeFocusedReqId(next);
      else setInternalReqId(next);
      setSelectedItlIndex(null);
    },
    [props],
  );

  const setFocusedInstanceId = useCallback(
    (next: InstanceId | null) => {
      if (props.onChangeFocusedInstanceId) props.onChangeFocusedInstanceId(next);
      else setInternalInstanceId(next);
    },
    [props],
  );

  const setViewRange = useCallback(
    (next: TimeRange) => {
      if (props.onChangeViewRangeMs) props.onChangeViewRangeMs(next);
      else setInternalRange(next);
    },
    [props],
  );

  const spec = useMemo(
    () => props.layoutSpec ?? resolveScoreLayoutSpecV25(width, height, siteNavHeight),
    [props.layoutSpec, width, height, siteNavHeight],
  );

  const closeLayerLens = useCallback(() => {
    setExpandedLensSpanIdx(null);
    setLayerLensTarget(null);
    setSelectedItlIndex(null);
    setLensClockOverrideMs(null);
    const saved = preLensRestoreRef.current;
    if (saved) {
      preLensRestoreRef.current = null;
      props.onSeekClock?.(saved.clockMs);
      setViewRange(saved.viewRangeMs);
      setFocusedReqId(saved.focusedReqId);
    }
    props.onExitStepLens?.(saved);
  }, [props, setLayerLensTarget, setViewRange, setFocusedReqId]);

  // Esc layered retreat: SubPixelMenu -> DetailPopover -> SubOpExpand -> LayerLens -> ZoomStack -> Pinned Request (§1.2 & §1.3)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (subPixelCandidateMenu) {
        setSubPixelCandidateMenu(null);
        return;
      }
      if (detailPopover) {
        setDetailPopover(null);
        return;
      }
      if (expandedLensSpanIdx !== null) {
        setExpandedLensSpanIdx(null);
        return;
      }
      if (layerLensTarget) {
        closeLayerLens();
        return;
      }
      if (rangeStack.length > 0) {
        const prev = rangeStack[rangeStack.length - 1]!;
        setRangeStack((s) => s.slice(0, -1));
        setViewRange(prev);
        return;
      }
      if (focusedReqId !== null) {
        setFocusedReqId(null);
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    }
    return undefined;
  }, [
    subPixelCandidateMenu,
    expandedLensSpanIdx,
    layerLensTarget,
    detailPopover,
    rangeStack,
    focusedReqId,
    closeLayerLens,
    setFocusedReqId,
    setViewRange,
  ]);

  const snapshot = useMemo(() => {
    if (props.precomputedSnapshot !== undefined) return props.precomputedSnapshot;
    if (!source) return null;
    const spanMs = Math.max(1e-6, viewRangeMs[1] - viewRangeMs[0]);
    const subPixelThresholdMs = (spanMs * 1.5) / Math.max(1, spec.timeWidth);
    return queryScoreAt(source, effectiveClockMs, {
      ...(pointId !== undefined ? { pointId } : {}),
      mode,
      viewRangeMs,
      focusedReqId,
      focusedInstanceId,
      selectedRank: props.selectedRank ?? null,
      layerLensTarget,
      isolatedBaselineSource,
      subPixelThresholdMs,
    });
  }, [
    props.precomputedSnapshot,
    source,
    effectiveClockMs,
    pointId,
    mode,
    viewRangeMs,
    focusedReqId,
    focusedInstanceId,
    props.selectedRank,
    layerLensTarget,
    isolatedBaselineSource,
    spec.timeWidth,
  ]);

  const layout = useMemo(() => {
    if (!snapshot) return null;
    return layoutScore(spec, snapshot, {
      mode,
      showLayerLens: layerLensTarget !== null,
    });
  }, [spec, snapshot, mode, layerLensTarget]);

  // Fixed A -> B comparison direction regardless of which side is currently viewed (P1-12)
  const firstDivergence = useMemo(() => {
    const fixedA =
      props.sourceA !== undefined
        ? props.sourceA
        : props.activeSide === "B"
          ? comparisonSourceB
          : source?.pdGateway?.config.policy === "motor-kv-aware" &&
              comparisonSourceB?.pdGateway?.config.policy === "round-robin-proxy"
            ? comparisonSourceB
            : source;
    const fixedB =
      props.sourceB !== undefined
        ? props.sourceB
        : props.activeSide === "B"
          ? source
          : source?.pdGateway?.config.policy === "motor-kv-aware" &&
              comparisonSourceB?.pdGateway?.config.policy === "round-robin-proxy"
            ? source
            : comparisonSourceB;
    if (!fixedA || !fixedB) return null;
    return findFirstGatewayRoutingDivergence(fixedA, fixedB);
  }, [props.sourceA, props.sourceB, props.activeSide, source, comparisonSourceB]);

  const applySubPixelZoom = useCallback(
    (segment: ScoreLayoutSegmentV25, explicitRangeMs?: TimeRange) => {
      const zoomRangeMs =
        explicitRangeMs ?? computeSubPixelZoomRange(segment.startMs, segment.endMs, viewRangeMs, 1);
      setSubPixelCandidateMenu(null);
      setRangeStack((s) => [...s, viewRangeMs]);
      setViewRange(zoomRangeMs);
      if (segment.reqId !== null) setFocusedReqId(segment.reqId);
      const mid = (segment.startMs + segment.endMs) / 2;
      props.onSeekClock?.(mid);
    },
    [viewRangeMs, setViewRange, setFocusedReqId, props],
  );

  const handleZoomSubPixel = useCallback(
    (
      segment: ScoreLayoutSegmentV25,
      candidates: readonly ScoreLayoutSegmentV25[],
      zoomRangeMs: TimeRange,
    ) => {
      if (candidates.length > 1) {
        const sorted = [...candidates].sort(
          (a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.eventId.localeCompare(b.eventId),
        );
        const anchorX = segment.diamondCenter?.x ?? segment.x0;
        const anchorY = segment.diamondCenter?.y ?? segment.centerY;
        setSubPixelCandidateMenu({ anchorX, anchorY, candidates: sorted });
        return;
      }
      applySubPixelZoom(segment, zoomRangeMs);
    },
    [applySubPixelZoom],
  );

  const handleZoomBack = useCallback(() => {
    if (rangeStack.length === 0) {
      setViewRange(fullRangeMs);
      return;
    }
    const prev = rangeStack[rangeStack.length - 1]!;
    setRangeStack((s) => s.slice(0, -1));
    setViewRange(prev);
  }, [rangeStack, setViewRange, fullRangeMs]);

  const handleOpenStepLens = useCallback(
    (lane: LaneKey, stepIndex: number, startMs: number, endMs: number) => {
      if (!source) return;
      const dur = Math.max(1e-6, endMs - startMs);
      const parentSpan = Math.max(1e-6, viewRangeMs[1] - viewRangeMs[0]);
      const stepMidpointMs = startMs + (endMs - startMs) / 2;
      if (!layerLensTarget) {
        preLensRestoreRef.current = {
          clockMs: effectiveClockMs,
          viewRangeMs,
          focusedReqId,
        };
      }
      setLayerLensTarget(
        Object.freeze({
          runId: source.identity.runId,
          lane,
          stepIndex,
          stepRangeMs: [startMs, endMs] as const,
          parentRangeMs: viewRangeMs,
          zoomScale: dur < 1 ? "us" : dur < 1000 ? "ms" : "s",
          zoomFactor: Math.max(1, parentSpan / dur),
          layerIndex: 33,
          opIndex: null,
          reqId: focusedReqId,
          intervalIndex: selectedItlIndex,
        }),
      );
      if (props.onSeekClock) props.onSeekClock(stepMidpointMs);
      else setLensClockOverrideMs(stepMidpointMs);
      props.onEnterStepLens?.({
        clockMs: stepMidpointMs,
        reqId: focusedReqId,
        lane,
        stepIndex,
        intervalIndex: selectedItlIndex,
        parentRangeMs: viewRangeMs,
        layerIndex: 33,
      });
    },
    [
      source,
      viewRangeMs,
      focusedReqId,
      selectedItlIndex,
      layerLensTarget,
      effectiveClockMs,
      props,
      setLayerLensTarget,
    ],
  );

  const handleSelectItlGap = useCallback(
    (reqId: RequestId, intervalIndex: number, startMs: number, endMs: number) => {
      setSelectedItlIndex(intervalIndex);
      setFocusedReqId(reqId);
      if (!source) return;
      const step = findStepForItlInterval(source, reqId, intervalIndex);
      if (step) {
        const dur = Math.max(1e-6, step.frameEndMs - step.startMs);
        const parentSpan = Math.max(1e-6, viewRangeMs[1] - viewRangeMs[0]);
        // Atomic clock sync to step midpoint (Step 1 = 2358.964 ms) so headline, anchors & lens match 100% (P1-08)
        const stepMidpointMs = step.startMs + (step.frameEndMs - step.startMs) / 2;
        if (!layerLensTarget) {
          preLensRestoreRef.current = {
            clockMs: effectiveClockMs,
            viewRangeMs,
            focusedReqId,
          };
        }
        setLayerLensTarget(
          Object.freeze({
            runId: source.identity.runId,
            lane: step.lane,
            stepIndex: step.stepIndex,
            stepRangeMs: [step.startMs, step.frameEndMs] as const,
            parentRangeMs: viewRangeMs,
            zoomScale: dur < 1 ? "us" : dur < 1000 ? "ms" : "s",
            zoomFactor: Math.max(1, parentSpan / dur),
            layerIndex: 33,
            opIndex: null,
            reqId,
            intervalIndex,
          }),
        );
        if (props.onSeekClock) props.onSeekClock(stepMidpointMs);
        else setLensClockOverrideMs(stepMidpointMs);
        props.onEnterStepLens?.({
          clockMs: stepMidpointMs,
          reqId,
          lane: step.lane,
          stepIndex: step.stepIndex,
          intervalIndex,
          parentRangeMs: viewRangeMs,
          layerIndex: 33,
        });
      } else {
        const mid = (startMs + endMs) / 2;
        if (props.onSeekClock) props.onSeekClock(mid);
        else setLensClockOverrideMs(mid);
      }
    },
    [
      source,
      viewRangeMs,
      setFocusedReqId,
      layerLensTarget,
      effectiveClockMs,
      focusedReqId,
      props,
      setLayerLensTarget,
    ],
  );

  if (!source || !snapshot || !layout) {
    return (
      <section
        className="wb25-live-stage"
        data-testid="v25-score-stage-empty"
        style={{ height: `${spec.contentHeight}px`, padding: "24px" }}
      >
        <h2 className="wb25-live-headline-title">{LIVE_SCORE_COPY_V25.emptyNoRunTitle}</h2>
        <p style={{ marginTop: "8px", color: "var(--color-ink-muted, #4e555e)" }}>
          {LIVE_SCORE_COPY_V25.emptyNoRunHint}
        </p>
      </section>
    );
  }

  const isZoomed = rangeStack.length > 0;
  const gatewayPolicy =
    source.topology === "pd" ? (source.pdGateway?.config.policy ?? "legacy-greedy") : null;

  return (
    <section
      className="wb25-live-stage"
      data-testid="v25-score-stage"
      data-compact-scroll={spec.isCompactScroll ? "true" : "false"}
      data-width-tier={spec.widthTier}
      data-height-tier={spec.heightTier}
      data-mode={mode}
      aria-label={LIVE_SCORE_COPY_V25.stageTitle}
      style={{
        width: `${layout.width}px`,
        height: `${layout.contentHeight}px`,
      }}
    >
      {/* 1. Headline band (single-sentence primary contradiction + live readings + mode toggle) */}
      <header
        className="wb25-live-headline"
        data-testid="v25-score-headline"
        style={{
          left: `${layout.headlineRect.x}px`,
          top: `${layout.headlineRect.y}px`,
          width: `${layout.headlineRect.width}px`,
          height: `${layout.headlineRect.height}px`,
        }}
      >
        <div className="wb25-live-headline-main">
          <h2 className="wb25-live-headline-title" data-testid="v25-headline-text">
            {snapshot.headline}
          </h2>
          <span className="wb25-live-headline-readings wb25-mono" data-testid="v25-headline-readings">
            {snapshot.headlineReadings}
          </span>
        </div>

        <div className="wb25-live-headline-actions">
          {isZoomed && (
            <button
              type="button"
              className="wb25-live-btn"
              data-testid="v25-zoom-back-btn"
              onClick={handleZoomBack}
            >
              返回父视窗 (Esc)
            </button>
          )}
          {firstDivergence && (
            <>
              <button
                type="button"
                className="wb25-live-btn wb25-mono"
                data-testid="v25-first-divergence-btn"
                onClick={() => {
                  setFocusedReqId(firstDivergence.reqId);
                  props.onSeekClock?.(firstDivergence.timeMs);
                }}
              >
                {`首个分歧 ${firstDivergence.reqLabel} @ ${firstDivergence.timeMs}ms (${firstDivergence.prefillInstanceA}→${firstDivergence.prefillInstanceB})`}
              </button>
              {firstDivergence.decodeDivergence && (
                <button
                  type="button"
                  className="wb25-live-btn wb25-mono"
                  data-testid="v25-decode-divergence-btn"
                  title={`A 侧 D 决策 @ ${formatDurationSmartV25(firstDivergence.decodeDivergence.timeMsA)} · B 侧 D 决策 @ ${formatDurationSmartV25(firstDivergence.decodeDivergence.timeMsB)}`}
                  onClick={() => {
                    const dd = firstDivergence.decodeDivergence!;
                    const targetTime =
                      props.activeSide === "B" || source.pdGateway?.config.policy === "motor-kv-aware"
                        ? dd.timeMsB
                        : dd.timeMsA;
                    setFocusedReqId(dd.reqId);
                    props.onSeekClock?.(targetTime);
                  }}
                >
                  {`D 选路 ${firstDivergence.decodeDivergence.decodeInstanceA}→${firstDivergence.decodeDivergence.decodeInstanceB}`}
                </button>
              )}
            </>
          )}
          <fieldset className="wb25-live-seg" aria-label="追踪模式切换">
            <button
              type="button"
              className="wb25-live-seg-btn"
              aria-pressed={mode === "fleet"}
              onClick={() => setMode("fleet")}
            >
              {SCORE_MODE_LABELS_V25.fleet}
            </button>
            <button
              type="button"
              className="wb25-live-seg-btn"
              aria-pressed={mode === "follow"}
              onClick={() => setMode("follow")}
            >
              {SCORE_MODE_LABELS_V25.follow}
            </button>
            <button
              type="button"
              className="wb25-live-seg-btn"
              aria-pressed={mode === "isolatedCompare"}
              onClick={() => setMode("isolatedCompare")}
            >
              {SCORE_MODE_LABELS_V25.isolatedCompare}
            </button>
          </fieldset>
        </div>
      </header>

      {/* 2. Right Shared Timeline Canvas + SVG Overlay (single vertical coordinate system) */}
      <SharedScoreCanvas
        layout={layout}
        snapshot={snapshot}
        theme={theme}
        pinnedReqId={focusedReqId}
        reducedMotion={reducedMotion}
        onSeekClock={props.onSeekClock}
        onPinRequest={(id) => setFocusedReqId(id)}
        onZoomSubPixel={handleZoomSubPixel}
        onOpenStepLens={handleOpenStepLens}
        onSelectItlGap={handleSelectItlGap}
      />

      {/* 3. Left Hardware Presence Anchor Column */}
      <InstancePresenceAnchor
        layout={layout}
        snapshot={snapshot}
        pinnedReqId={focusedReqId}
        gatewayPolicy={gatewayPolicy}
        onToggleGatewayPolicy={props.onToggleGatewayPolicy}
        onFocusInstance={(id) => setFocusedInstanceId(id === focusedInstanceId ? null : id)}
        onOpenSlotLeases={(instanceId) => setDetailPopover({ kind: "slots", instanceId })}
        onOpenPhysicalBlocks={(instanceId) => setDetailPopover({ kind: "kv-blocks", instanceId })}
        onOpenQueueSearch={(queueKind) => setDetailPopover({ kind: "queue", queueKind })}
        onPinRequest={(id) => setFocusedReqId(id)}
      />

      {/* 4. On-Demand In-Place Layer & Operator Lens (§1.3: zero permanent 6-card grid) */}
      {layerLensTarget && layout.layerLensRect && (
        <InPlaceLayerLens
          source={source}
          target={layerLensTarget}
          rect={layout.layerLensRect}
          expandedSpanIdx={expandedLensSpanIdx}
          onChangeExpandedSpanIdx={setExpandedLensSpanIdx}
          onSelectLayer={(layerIndex) => {
            setExpandedLensSpanIdx(null);
            setLayerLensTarget((prev) => (prev ? { ...prev, layerIndex, opIndex: null } : null));
          }}
          onPinRequest={(id) => setFocusedReqId(id)}
          onClose={closeLayerLens}
        />
      )}

      {/* 5. Bottom Request Lifecycle Ruler (§1.3) */}
      <RequestLifecycleRuler
        layout={layout}
        snapshot={snapshot}
        theme={theme}
        selectedItlIndex={selectedItlIndex}
        isolatedStatus={mode === "isolatedCompare" ? props.isolatedStatus : undefined}
        onSelectItlGap={handleSelectItlGap}
      />

      {/* 5b. Overlapping Sub-Pixel Diamond Candidate Picker (P2-04) */}
      {subPixelCandidateMenu && (
        <div
          className="wb25-subpixel-menu"
          data-testid="v25-subpixel-candidate-menu"
          role="dialog"
          aria-label="选择重叠事件以原位缩放"
          style={{
            left: `${Math.max(16, Math.min(layout.width - 296, subPixelCandidateMenu.anchorX - 120))}px`,
            top: `${Math.max(72, Math.min(layout.contentHeight - 180, subPixelCandidateMenu.anchorY + 14))}px`,
          }}
        >
          <div className="wb25-detail-header" style={{ marginBottom: "6px" }}>
            <span className="wb25-mono" style={{ fontWeight: 700 }}>
              {`重叠事件（${subPixelCandidateMenu.candidates.length}）· 点击缩放 ±25%`}
            </span>
            <button type="button" className="wb25-req-chip" onClick={() => setSubPixelCandidateMenu(null)}>
              关闭
            </button>
          </div>
          <ul className="wb25-detail-list">
            {subPixelCandidateMenu.candidates.map((cand) => (
              <li key={cand.eventId}>
                <button
                  type="button"
                  className="wb25-subpixel-menu-item wb25-mono"
                  data-testid={`v25-subpixel-candidate-${cand.eventId}`}
                  onClick={() => applySubPixelZoom(cand)}
                >
                  <span>{cand.label ?? cand.eventId}</span>
                  <span>{`@ ${formatDurationSmartV25(cand.startMs)}`}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 6. On-Demand Queue Search / Slot Leases / Physical Block Range Popover */}
      {detailPopover && (
        <ScoreDetailPopover
          source={source}
          snapshot={snapshot}
          detail={detailPopover}
          onPinRequest={(id) => setFocusedReqId(id)}
          onClose={() => setDetailPopover(null)}
        />
      )}
    </section>
  );
}
