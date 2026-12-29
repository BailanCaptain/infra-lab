import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MetricQuery, StatMetric } from "@/sim/pareto/a3/aisBenchTypes";
import type { WorkbenchPlayableSource } from "@/sim/pareto/a3/workbenchV2Query";
import type { Focus, ScoreLayerLensTargetV25, TimeRange } from "@/sim/pareto/a3/workbenchV25Contracts";
import { queryScoreAt } from "@/sim/pareto/a3/workbenchV25Selectors";
import { isInteractiveOrEditableTarget } from "../../keyboard";
import { createPlaybackClockStore, usePlaybackClock } from "../../playbackClockStore";
import { ScoreStageV25 } from "../../v25/live/ScoreStageV25";
import type { ParsedV25UrlState } from "../../v25/shell/urlCodecV25";
import { findStepInPlayableSource } from "../../v25/shell/urlSnapshotResolver";
import type { WorkbenchControllerResult } from "../../v25/shell/useWorkbenchController";
import type { useWorkbenchV25Sweep } from "../../v25/shell/useWorkbenchV25Sweep";
import {
  collectEventClockAnchors,
  collectStepClockAnchors,
  resolveDefaultLiveAnchorV25,
  stepClockToNeighbor,
} from "../../v25/shell/workbenchV25State";
import { RuntimeHeader, RuntimeHeaderTransport } from "./RuntimeHeader";

export function restoreTimeline(source: WorkbenchPlayableSource, anchor: ParsedV25UrlState) {
  const { reqId, runId, stepIndex, lane, rangeMs, intervalIndex, opIndex, layer } = anchor;
  if (runId && source.identity.runId !== runId)
    return { code: "RUN_ID_MISMATCH", reason: `链接指向的运行身份 ${runId} 与当前重建结果不一致。` };
  if (reqId !== null && !source.requests.some((r) => r.id === reqId))
    return { code: "INVALID_REQ_ID", reason: `当前运行中不存在请求 #${reqId + 1}。` };
  const step = stepIndex !== null ? findStepInPlayableSource(source, stepIndex, lane, reqId) : null;
  if (stepIndex !== null && !step)
    return { code: "INVALID_STEP_INDEX", reason: `当前运行中不存在计算步 Step ${stepIndex}。` };
  const initial = resolveDefaultLiveAnchorV25(source, {
    reqId,
    clockMs: anchor.clockMs ?? (step ? (step.startMs + step.frameEndMs) / 2 : null),
  });
  const range: TimeRange = rangeMs ?? [0, Math.max(1, source.playbackEndMs)];
  let lens: ScoreLayerLensTargetV25 | null = null;
  if (step && (layer !== null || !anchor.eventId)) {
    const duration = Math.max(1e-6, step.frameEndMs - step.startMs);
    lens = {
      runId: source.identity.runId,
      stepIndex: step.stepIndex,
      lane: step.lane,
      stepRangeMs: [step.startMs, step.frameEndMs],
      parentRangeMs: range,
      zoomScale: duration < 1 ? "us" : duration < 1000 ? "ms" : "s",
      zoomFactor: Math.max(1, (range[1] - range[0]) / duration),
      layerIndex: layer ?? 33,
      opIndex,
      reqId,
      intervalIndex,
    };
  }
  return { ...initial, range, lens };
}

type Props = {
  source: WorkbenchPlayableSource;
  wb: WorkbenchControllerResult;
  sweep: ReturnType<typeof useWorkbenchV25Sweep>;
  plans: ReactNode;
  origin: MetricQuery | null;
  onDeploy: () => void;
  showReport: (focus: Focus, metric: StatMetric, returnToOrigin?: boolean) => void;
};
export function RequestTimeline(props: Props) {
  const {
    wb: { anchor, setRestoreState },
    source,
  } = props;
  const [initial] = useState(() => restoreTimeline(source, anchor));
  useEffect(() => {
    if (initial.code !== undefined) setRestoreState({ kind: "unrecoverable", ...initial });
  }, [initial, setRestoreState]);
  if (initial.code !== undefined) return null;
  return <Playback {...props} initial={initial} />;
}

function Playback({
  wb,
  source,
  sweep,
  plans,
  origin,
  onDeploy,
  showReport,
  initial,
}: Props & {
  initial: { reqId: number | null; clockMs: number; range: TimeRange; lens: ScoreLayerLensTargetV25 | null };
}) {
  const { viewport, settingsOpen, effectiveSide: side, anchor } = wb;
  const [clock] = useState(() =>
    createPlaybackClockStore({ initialClockMs: initial.clockMs, durationMs: source.playbackEndMs }),
  );
  const { clockMs } = usePlaybackClock(clock);
  const [req, setReq] = useState(initial.reqId);
  const [range, setRange] = useState(initial.range);
  const [lens, setLens] = useState(initial.lens);
  const [mode, setMode] = useState<"fleet" | "follow" | "isolatedCompare">("fleet");
  const [instance, setInstance] = useState<string | null>(null);
  const beforeIsolation = useRef<{ time: number; range: TimeRange } | null>(null);
  const steps = useMemo(() => collectStepClockAnchors(source), [source]);
  const events = useMemo(() => collectEventClockAnchors(source), [source]);
  const runId = source.identity.runId;
  const point = sweep.activeLoadPoint;
  const isolated = req !== null ? (sweep.isolatedCache[`${runId}:${req}`] ?? null) : null;
  const overrides = side === "B" && wb.effectiveOverridesB ? wb.effectiveOverridesB : wb.effectiveOverridesA;
  const rerun = sweep.runIsolatedSingleRequest;
  useEffect(() => {
    if (mode === "isolatedCompare" && req !== null && !isolated) void rerun(source, req, side, overrides);
  }, [mode, req, isolated, source, side, overrides, rerun]);
  useEffect(() => {
    if (settingsOpen) clock.setPlaying(false);
    const handle = (event: KeyboardEvent) => {
      if (
        settingsOpen ||
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        isInteractiveOrEditableTarget(event.target)
      )
        return;
      if (event.code === "Space") {
        if (!event.repeat) clock.togglePlay();
      } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        clock.seek(
          stepClockToNeighbor(
            event.shiftKey ? steps : events,
            clock.getSnapshot().clockMs,
            event.key === "ArrowRight" ? 1 : -1,
          ),
        );
      } else return;
      event.preventDefault();
    };
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, [clock, events, steps, settingsOpen]);
  useEffect(() => () => clock.stop(), [clock]);

  const snapshot = queryScoreAt(source, clockMs, {
    ...(point ? { pointId: point.id } : {}),
    mode,
    focusedReqId: req,
    focusedInstanceId: instance,
    viewRangeMs: range,
    layerLensTarget: lens,
    isolatedBaselineSource: isolated,
    subPixelThresholdMs: ((range[1] - range[0]) * 1.5) / Math.max(1, viewport.layoutSpec.timeWidth),
  });
  const metrics = snapshot.metricsSoFar;
  const focus: Focus = {
    pointId: point?.id ?? `live-${side}`,
    runId,
    reqId: req,
    clockMs,
    rangeMs: range,
    eventId: anchor.eventId,
    intervalIndex: anchor.intervalIndex,
    lane: lens?.lane ?? (anchor.eventId ? anchor.lane : null),
    stepIndex: lens?.stepIndex ?? (anchor.eventId ? anchor.stepIndex : null),
    rank: null,
    layer: lens?.layerIndex ?? null,
    opIndex: lens?.opIndex ?? null,
  };
  const save = useCallback(
    (next: Focus) => {
      wb.navigateRuntime("timeline", { point, focus: next }, "replace");
    },
    [wb, point],
  );
  const savePosition = useCallback(
    (reqId: number | null) => {
      setLens(null);
      save({
        pointId: point?.id ?? `live-${side}`,
        runId,
        reqId,
        clockMs: clock.getSnapshot().clockMs,
        rangeMs: range,
        eventId: null,
        intervalIndex: null,
        lane: null,
        stepIndex: null,
        rank: null,
        layer: null,
        opIndex: null,
      });
    },
    [clock, point, runId, side, save, range],
  );
  // Keep the menu out of the playback loop and commit a scrub only when the gesture ends.
  const header = useMemo(
    () => (
      <RuntimeHeader wb={wb} pause={() => clock.setPlaying(false)} onDeploy={onDeploy}>
        <RuntimeHeaderTransport
          clockStore={clock}
          hasSource
          steps={steps}
          onSeek={clock.seek}
          onSeekEnd={() => savePosition(req)}
        />
      </RuntimeHeader>
    ),
    [wb, clock, onDeploy, steps, req, savePosition],
  );
  return (
    <>
      {header}
      {wb.urlNotice && (
        <div className="wb2-foot" data-warn="true" role="status" data-testid="wb2-url-notice-banner">
          <span>{wb.urlNotice}</span>
          <button type="button" onClick={() => wb.setUrlNotice(null)}>
            知道了
          </button>
        </div>
      )}
      <div
        className="wb2-summary wb2-live-tools"
        data-testid="wb2-timeline"
        data-clock={clockMs}
        data-focus={req}
        data-step={focus.stepIndex}
      >
        {plans}
        <select
          aria-label="定位请求"
          value={req ?? ""}
          onChange={(e) => {
            const item = source.requests.find((r) => String(r.id) === e.target.value);
            setReq(item?.id ?? null);
            if (item) clock.seek(Number.isFinite(item.prefillEndMs) ? item.prefillEndMs : item.arrivalMs);
            savePosition(item?.id ?? null);
          }}
        >
          <option value="">全部请求</option>
          {source.requests.map((r) => (
            <option key={r.id} value={r.id}>
              请求 #{String(r.id + 1).padStart(2, "0")}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => showReport(focus, "TTFT")}>
          输出 {metrics.outputTokPerSec?.toFixed(1) ?? "—"} tok/s · 完成 {metrics.completedCount}/
          {metrics.totalRequests} · 在途 {metrics.inFlightCount}
        </button>
        <button
          type="button"
          onClick={() => {
            const count = snapshot.focusedRequestPath?.outputEvents.length ?? 0;
            if (metrics.focusedCurrentItlMs === null || count < 2) showReport(focus, "TTFT");
            else showReport({ ...focus, intervalIndex: count - 2 }, "ITL");
          }}
        >
          {metrics.focusedCurrentItlMs === null ? "TTFT" : "ITL"}{" "}
          {(metrics.focusedCurrentItlMs ?? metrics.focusedTtftMs)?.toFixed(2) ?? "—"} ms
        </button>
        <button
          type="button"
          className="wb2-plain"
          onClick={() =>
            showReport(focus, origin?.cell.scope === "samples" ? origin.cell.metric : "TTFT", Boolean(origin))
          }
        >
          {origin ? `← 返回 ${origin.cell.metric} ${origin.cell.stat}` : "查看性能证据"}
        </button>
      </div>
      <div className="wb2-score">
        <ScoreStageV25
          source={source}
          sourceA={sweep.activeSourceA}
          sourceB={sweep.activeSourceB}
          comparisonSourceB={side === "A" ? sweep.activeSourceB : sweep.activeSourceA}
          width={viewport.width}
          height={viewport.height}
          layoutSpec={viewport.layoutSpec}
          theme={viewport.theme}
          reducedMotion={viewport.reducedMotion}
          activeSide={side}
          precomputedSnapshot={snapshot}
          clockMs={clockMs}
          focusedReqId={req}
          focusedInstanceId={instance}
          viewRangeMs={range}
          layerLensTarget={lens}
          mode={mode}
          isolatedBaselineSource={isolated}
          isolatedStatus={sweep.isolatedStatus}
          onChangeFocusedReqId={(id) => {
            setReq(id);
            savePosition(id);
          }}
          onChangeFocusedInstanceId={setInstance}
          onChangeViewRangeMs={setRange}
          onChangeLayerLensTarget={(nextLens) => {
            setLens(nextLens);
            if (nextLens) {
              save({
                pointId: point?.id ?? `live-${side}`,
                runId,
                reqId: nextLens.reqId ?? req,
                clockMs: clock.getSnapshot().clockMs,
                rangeMs: nextLens.parentRangeMs,
                eventId: null,
                intervalIndex: nextLens.intervalIndex,
                lane: nextLens.lane,
                stepIndex: nextLens.stepIndex,
                rank: null,
                layer: nextLens.layerIndex,
                opIndex: nextLens.opIndex,
              });
            }
          }}
          onExitStepLens={(saved) => {
            const nextClock = saved ? saved.clockMs : clock.getSnapshot().clockMs;
            const nextRange = saved ? saved.viewRangeMs : range;
            const nextReq = saved ? saved.focusedReqId : req;
            setLens(null);
            setRange(nextRange);
            setReq(nextReq);
            save({
              pointId: point?.id ?? `live-${side}`,
              runId,
              reqId: nextReq,
              clockMs: nextClock,
              rangeMs: nextRange,
              eventId: null,
              intervalIndex: null,
              lane: null,
              stepIndex: null,
              rank: null,
              layer: null,
              opIndex: null,
            });
          }}
          onSeekClock={clock.seek}
          onToggleGatewayPolicy={wb.handleToggleGatewayPolicy}
          onChangeMode={(next) => {
            if (next === "isolatedCompare" && mode !== next)
              beforeIsolation.current = { time: clockMs, range };
            if (next !== "isolatedCompare" && beforeIsolation.current) {
              clock.seek(beforeIsolation.current.time);
              setRange(beforeIsolation.current.range);
              beforeIsolation.current = null;
            }
            setMode(next);
          }}
          onEnterStepLens={(payload) => {
            clock.seek(payload.clockMs);
            setReq(payload.reqId);
            save({
              ...focus,
              clockMs: payload.clockMs,
              eventId: null,
              reqId: payload.reqId,
              stepIndex: payload.stepIndex,
              lane: payload.lane,
              layer: payload.layerIndex,
              rangeMs: payload.parentRangeMs,
              intervalIndex: payload.intervalIndex,
            });
          }}
        />
      </div>
    </>
  );
}
