import type React from "react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GoodputMigrationAuditMember } from "../../../../../sim/pareto/a3/aisBenchMetrics";
import type {
  MetricQuery,
  SampleRef,
  StatMetric,
  WindowMetric,
} from "../../../../../sim/pareto/a3/aisBenchTypes";
import { locateContributor } from "../../../../../sim/pareto/a3/metricEvidence";
import type { RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import { computeWorkloadIdentityKey } from "../../../../../sim/pareto/a3/workbenchV2Deployment";
import type { WorkbenchPlayableSource } from "../../../../../sim/pareto/a3/workbenchV2Query";
import type { Focus, LoadPoint, Side, TimeRange } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import { queryScoreAt } from "../../../../../sim/pareto/a3/workbenchV25Selectors";
import { computeSweepConfigKey } from "../../../../../sim/pareto/a3/workloadSweepEngine";
import { isInteractiveOrEditableTarget } from "../../keyboard";
import {
  createPlaybackClockStore,
  type PlaybackClockStore,
  usePlaybackClock,
} from "../../playbackClockStore";
import type { EnterStepLensPayloadV25 } from "../live/ScoreStageV25";
import { TransportBar } from "./TransportBar";
import { findStepInPlayableSource, resolvePrimaryViolatingMetric } from "./urlSnapshotResolver";
import type { LegacyV25HostBridge, WorkbenchControllerResult } from "./useWorkbenchController";
import { useWorkbenchV25Live } from "./useWorkbenchV25Live";
import { useWorkbenchV25Sweep } from "./useWorkbenchV25Sweep";
import { WorkbenchBar } from "./WorkbenchBar";
import {
  collectEventClockAnchors,
  collectStepClockAnchors,
  type OriginCellContextV25,
  resolveDefaultLiveAnchorV25,
  stepClockToNeighbor,
} from "./workbenchV25State";

const loadScoreStageV25 = () => import("../live/ScoreStageV25").then((m) => ({ default: m.ScoreStageV25 }));
const loadPerformanceStageV25 = () =>
  import("../perf/PerformanceStageV25").then((m) => ({ default: m.PerformanceStageV25 }));

const LazyScoreStageV25 = lazy(loadScoreStageV25);
const LazyPerformanceStageV25 = lazy(loadPerformanceStageV25);

let EagerScoreStageV25: typeof import("../live/ScoreStageV25").ScoreStageV25 | null = null;
let EagerPerformanceStageV25: typeof import("../perf/PerformanceStageV25").PerformanceStageV25 | null = null;

if (import.meta.env.MODE === "test") {
  const [scoreMod, perfMod] = await Promise.all([
    import("../live/ScoreStageV25"),
    import("../perf/PerformanceStageV25"),
  ]);
  EagerScoreStageV25 = scoreMod.ScoreStageV25;
  EagerPerformanceStageV25 = perfMod.PerformanceStageV25;
}

/**
 * Clock-subscribed leaf for V25 Stage 02 (`ScoreStageV25` + `TransportBar`).
 * Using `useSyncExternalStore` ensures 60fps playback updates ONLY this leaf —
 * `InferenceWorkbench`, `WorkbenchBar`, and `SettingsDrawer` perform 0 renders per frame.
 */
function LegacyV25LivePlaybackBody({
  wb,
  clockStore,
  activeLiveSource,
  validDrilledLiveSource,
  comparisonLiveSource,
  isolatedBaselineSource,
  live,
  sweep,
  liveMode,
  displayFocusedReqId,
  originContext,
  perfDeltaSummary,
  canJumpLiveFromPerf,
  perfJumpDisabledReason,
  onChangeLiveMode,
  onEnterStepLens,
  onRequestIsolatedRerun,
  onReturnToOriginCell,
  onJumpToLivePoint,
}: {
  wb: WorkbenchControllerResult;
  clockStore: PlaybackClockStore;
  activeLiveSource: WorkbenchPlayableSource | null;
  validDrilledLiveSource: WorkbenchPlayableSource | null;
  comparisonLiveSource: WorkbenchPlayableSource | null;
  isolatedBaselineSource: WorkbenchPlayableSource | null;
  live: ReturnType<typeof useWorkbenchV25Live>;
  sweep: ReturnType<typeof useWorkbenchV25Sweep>;
  liveMode: "fleet" | "follow" | "isolatedCompare";
  displayFocusedReqId: RequestId | null;
  originContext: OriginCellContextV25 | null;
  perfDeltaSummary: string;
  canJumpLiveFromPerf: boolean;
  perfJumpDisabledReason: string | null;
  onChangeLiveMode: (mode: "fleet" | "follow" | "isolatedCompare") => void;
  onEnterStepLens: (payload: EnterStepLensPayloadV25) => void;
  onRequestIsolatedRerun: (reqId: RequestId) => void;
  onReturnToOriginCell: () => void;
  onJumpToLivePoint: (pt: LoadPoint) => void;
}) {
  const ResolvedScoreStageV25 = EagerScoreStageV25 ?? LazyScoreStageV25;
  const clockSnap = usePlaybackClock(clockStore);
  const displayClockMs = clockSnap.clockMs;
  const durationMs = clockSnap.durationMs;

  const liveSnapshot = useMemo(() => {
    if (wb.stage !== "live" || !activeLiveSource || wb.restoreState.kind === "unrecoverable") return null;
    const effectiveRange: TimeRange = wb.viewRangeMs ?? [0, durationMs];
    const spanMs = Math.max(1e-6, effectiveRange[1] - effectiveRange[0]);
    const subPixelThresholdMs = (spanMs * 1.5) / Math.max(1, wb.viewport.layoutSpec.timeWidth);
    return queryScoreAt(activeLiveSource, displayClockMs, {
      ...(sweep.activeLoadPoint?.id ? { pointId: sweep.activeLoadPoint.id } : {}),
      mode: liveMode,
      focusedReqId: displayFocusedReqId,
      focusedInstanceId: wb.focusedInstanceId,
      viewRangeMs: effectiveRange,
      layerLensTarget: wb.layerLensTarget,
      isolatedBaselineSource,
      subPixelThresholdMs,
    });
  }, [
    wb.stage,
    activeLiveSource,
    wb.restoreState.kind,
    displayClockMs,
    sweep.activeLoadPoint?.id,
    liveMode,
    displayFocusedReqId,
    wb.focusedInstanceId,
    wb.viewRangeMs,
    durationMs,
    wb.viewport.layoutSpec.timeWidth,
    wb.layerLensTarget,
    isolatedBaselineSource,
  ]);

  return (
    <>
      <div
        className="wb25-stage-body"
        data-testid="wb25-stage-body"
        data-restore-state={wb.restoreState.kind}
      >
        <Suspense
          fallback={
            <div className="wb2-pending" role="status">
              正在加载运行总览…
            </div>
          }
        >
          <ResolvedScoreStageV25
            source={activeLiveSource}
            clockMs={displayClockMs}
            width={wb.viewport.width}
            height={wb.viewport.height}
            siteNavHeight={wb.viewport.siteNavRawHeight}
            layoutSpec={wb.viewport.layoutSpec}
            theme={wb.viewport.theme}
            activeSide={wb.effectiveSide}
            sourceA={validDrilledLiveSource ? null : live.liveSourceA}
            sourceB={validDrilledLiveSource ? null : live.liveSourceB}
            mode={liveMode}
            focusedReqId={displayFocusedReqId}
            focusedInstanceId={wb.focusedInstanceId}
            {...(wb.viewRangeMs ? { viewRangeMs: wb.viewRangeMs } : {})}
            isolatedBaselineSource={isolatedBaselineSource}
            isolatedStatus={sweep.isolatedStatus}
            comparisonSourceB={comparisonLiveSource}
            precomputedSnapshot={liveSnapshot}
            layerLensTarget={wb.layerLensTarget}
            reducedMotion={wb.viewport.reducedMotion}
            onChangeMode={onChangeLiveMode}
            onChangeFocusedReqId={wb.setFocusedReqId}
            onChangeFocusedInstanceId={wb.setFocusedInstanceId}
            onChangeViewRangeMs={wb.setViewRangeMs}
            onChangeLayerLensTarget={wb.setLayerLensTarget}
            onEnterStepLens={onEnterStepLens}
            onSeekClock={(nextMs) => {
              clockStore.seek(nextMs);
            }}
            onToggleGatewayPolicy={wb.handleToggleGatewayPolicy}
            onRequestIsolatedRerun={onRequestIsolatedRerun}
          />
        </Suspense>
      </div>
      <TransportBar
        stage="live"
        prescriptions={wb.activeProjection.prescriptions}
        activePrescriptionId={wb.activePrescriptionId}
        deployCapabilityTier={wb.activeProjection.capabilityTier}
        deployCapability={wb.activeProjection.capability}
        deployDeficitLabel={wb.deployDeficitLabel}
        hasSideB={wb.hasSideB}
        isOpeningLive={live.isOpeningLive}
        onSelectPrescription={wb.handleSelectPrescription}
        onAcceptTightBudgetRisk={wb.handleAcceptTightBudgetRisk}
        onEnterLiveFromDeploy={() => wb.handleSelectStage("live")}
        onEnterPerfFromDeploy={() => wb.handleSelectStage("perf")}
        clockMs={displayClockMs}
        durationMs={durationMs}
        playing={clockSnap.playing}
        playbackDisabled={wb.restoreState.kind !== "ready" || !activeLiveSource}
        playbackSpeed={clockSnap.speed as 0.25 | 0.5 | 1 | 2}
        metricsSoFar={liveSnapshot?.metricsSoFar ?? null}
        originContext={originContext}
        onTogglePlay={() => clockStore.togglePlay()}
        onScrubStart={() => clockStore.setPlaying(false)}
        onScrubChange={(nextMs) => clockStore.seek(nextMs)}
        onScrubEnd={(finalMs) => {
          clockStore.seek(finalMs);
          wb.syncUrl({ stage: "live", clockMs: finalMs }, "replace");
        }}
        onChangeSpeed={(spd) => clockStore.setSpeed(spd)}
        onJumpToPerfMetric={() => {
          clockStore.setPlaying(false);
          wb.setPerfViewMode("report");
          wb.setStage("perf");
          wb.syncUrl({ stage: "perf" }, "push");
        }}
        onReturnToOriginCell={onReturnToOriginCell}
        activeLoadPoint={sweep.activeLoadPoint}
        perfDeltaSummary={perfDeltaSummary}
        slo={wb.slo}
        canJumpLiveFromPerf={canJumpLiveFromPerf}
        perfJumpDisabledReason={perfJumpDisabledReason}
        onJumpToLiveFromPerf={() => {
          if (sweep.activeLoadPoint) onJumpToLivePoint(sweep.activeLoadPoint);
        }}
      />
    </>
  );
}

export function LegacyV25StageHost({ wb }: { wb: WorkbenchControllerResult }): React.ReactElement {
  const ResolvedPerformanceStageV25 = EagerPerformanceStageV25 ?? LazyPerformanceStageV25;
  const [liveMode, setLiveMode] = useState<"fleet" | "follow" | "isolatedCompare">("fleet");
  const [drilledLiveState, setDrilledLiveState] = useState<{
    readonly source: WorkbenchPlayableSource;
    readonly contextSig: string;
  } | null>(null);
  const [drilledFocus, setDrilledFocus] = useState<Focus | null>(null);
  const [originContext, setOriginContext] = useState<OriginCellContextV25 | null>(null);

  const pendingRestoreScrollTopRef = useRef<number | null>(null);
  const preIsolatedRestoreRef = useRef<{
    readonly clockMs: number;
    readonly viewRangeMs: TimeRange | undefined;
  } | null>(null);
  const isolatedTriggeredKeyRef = useRef<string | null>(null);
  const coldTraceVerifiedRef = useRef<boolean>(false);
  const coldRestoreSawSweepRef = useRef<boolean>(false);

  const [clockStore] = useState(() =>
    createPlaybackClockStore({
      initialClockMs: wb.pendingClockMsRef.current,
      durationMs: 1,
      initialSpeed: 1,
      minFrameIntervalMs: 0,
      maxDeltaMs: 100,
    }),
  );

  useEffect(() => {
    return () => {
      clockStore.dispose();
    };
  }, [clockStore]);

  const clearDrillState = useCallback(() => {
    setDrilledLiveState(null);
    setDrilledFocus(null);
    setOriginContext(null);
  }, []);

  const initialParsed = wb.initialParsed;
  const coldRestoreTarget = useMemo(() => {
    if (!wb.coldRestoreActive || wb.restoreState.kind === "unrecoverable") return null;
    if (initialParsed.axisKind !== "closed" && initialParsed.axisKind !== "open") return null;
    if (initialParsed.axisX === null) return null;
    return {
      side: initialParsed.side,
      axisKind: initialParsed.axisKind,
      xValue: initialParsed.axisX,
    } as const;
  }, [
    wb.coldRestoreActive,
    wb.restoreState.kind,
    initialParsed.side,
    initialParsed.axisKind,
    initialParsed.axisX,
  ]);

  const live = useWorkbenchV25Live({
    stage: wb.stage,
    side: wb.effectiveSide,
    revision: wb.revision,
    modelInput: wb.modelInput,
    scriptText: wb.scriptText,
    customJobs: wb.customJobs,
    overridesA: wb.effectiveOverridesA,
    overridesB: wb.effectiveOverridesB,
    reportA: wb.reportA,
    reportB: wb.reportB,
    acceptTightBudgetRisk: wb.acceptTightBudgetRisk,
    disabled: wb.runtime || wb.restoreState.kind === "unrecoverable" || coldRestoreTarget !== null,
  });

  const sweep = useWorkbenchV25Sweep({
    stage: wb.stage,
    activeSide: wb.effectiveSide,
    onChangeSide: (nextSide) => {
      clockStore.setPlaying(false);
      wb.setSide(nextSide);
    },
    experimentId: wb.experimentId,
    revision: wb.revision,
    modelInput: wb.modelInput,
    scriptText: wb.scriptText,
    rawTrafficCsv: wb.rawTrafficCsv,
    customJobs: wb.customJobs,
    overridesA: wb.effectiveOverridesA,
    overridesB: wb.effectiveOverridesB,
    acceptTightBudgetRisk: wb.acceptTightBudgetRisk,
    conditionalA: Boolean(wb.projectionA.capability?.kind === "sim" && wb.projectionA.capability.conditional),
    conditionalB: Boolean(
      wb.projectionB?.capability?.kind === "sim" && wb.projectionB.capability.conditional,
    ),
    slo: wb.slo,
    perfAxisKind: wb.perfAxisKind,
    perfWorkloadPreset: wb.perfWorkloadPreset,
    initialAxisX: wb.selectedAxisX,
    liveSourceA: live.liveSourceA,
    liveSourceB: live.liveSourceB,
    importedAisBench: wb.importedAisBench,
    coldRestoreTarget,
    keepPinnedPointId: drilledFocus?.pointId ?? null,
    disabled: wb.restoreState.kind === "unrecoverable",
  });

  useEffect(() => {
    if (wb.selectedAxisX !== null && wb.selectedAxisX !== sweep.selectedXValue) {
      sweep.setSelectedXValue(wb.selectedAxisX);
    }
  }, [wb.selectedAxisX, sweep]);

  const drillWorkloadSig = useMemo(
    () => (wb.customJobs ? computeWorkloadIdentityKey(wb.customJobs) : `csv:${wb.rawTrafficCsv.length}`),
    [wb.customJobs, wb.rawTrafficCsv],
  );
  const activeDrillContextSig = useMemo(
    () => `${computeSweepConfigKey(wb.activeReport)}|${drillWorkloadSig}`,
    [wb.activeReport, drillWorkloadSig],
  );
  const validDrilledLiveSource: WorkbenchPlayableSource | null = useMemo(() => {
    if (!drilledLiveState) return null;
    if (!wb.activeReport.canSimulateLive) return null;
    if (drilledLiveState.contextSig !== activeDrillContextSig) return null;
    return drilledLiveState.source;
  }, [drilledLiveState, wb.activeReport.canSimulateLive, activeDrillContextSig]);

  const activeLiveSource: WorkbenchPlayableSource | null = useMemo(() => {
    if (validDrilledLiveSource) return validDrilledLiveSource;
    return wb.effectiveSide === "B" ? live.liveSourceB : live.liveSourceA;
  }, [validDrilledLiveSource, wb.effectiveSide, live.liveSourceA, live.liveSourceB]);

  const comparisonLiveSource: WorkbenchPlayableSource | null = useMemo(() => {
    if (validDrilledLiveSource) return null;
    if (!live.liveSourceA || !live.liveSourceB) return null;
    return wb.effectiveSide === "A" ? live.liveSourceB : live.liveSourceA;
  }, [validDrilledLiveSource, wb.effectiveSide, live.liveSourceA, live.liveSourceB]);

  const durationMs = Math.max(1, activeLiveSource?.playbackEndMs ?? 1);
  useEffect(() => {
    clockStore.setDuration(durationMs);
  }, [clockStore, durationMs]);

  useEffect(() => {
    if (wb.stage !== "live" || !activeLiveSource || wb.restoreState.kind !== "ready") {
      clockStore.setPlaying(false);
    }
  }, [clockStore, wb.stage, activeLiveSource, wb.restoreState.kind]);

  useEffect(() => {
    if (!coldRestoreTarget || wb.restoreState.kind === "unrecoverable") return;
    if (sweep.isSweeping) coldRestoreSawSweepRef.current = true;
    const targetEntry = coldRestoreTarget.side === "B" ? sweep.activeEntryB : sweep.activeEntryA;
    const targetSource = coldRestoreTarget.side === "B" ? sweep.activeSourceB : sweep.activeSourceA;
    if (!targetEntry) {
      if (coldRestoreSawSweepRef.current && !sweep.isSweeping) {
        wb.setColdRestoreActive(false);
        wb.setRestoreState({
          kind: "unrecoverable",
          code: "POINT_REBUILD_FAILED",
          reason: `无法按配方重建目标负载档位（${coldRestoreTarget.side} · ${coldRestoreTarget.axisKind}=${coldRestoreTarget.xValue}）。`,
        });
      }
      return;
    }
    if (targetEntry.point.evidence.kind !== "sim") {
      wb.setColdRestoreActive(false);
      wb.setRestoreState({
        kind: "unrecoverable",
        code: "POINT_NOT_SIMULATABLE",
        reason: "该负载点无逐事件离散仿真现场，无法恢复运行现场。",
      });
      return;
    }
    if (!targetSource) return;

    if (initialParsed.runId && initialParsed.runId !== targetSource.identity.runId) {
      wb.setColdRestoreActive(false);
      wb.setRestoreState({
        kind: "unrecoverable",
        code: "RUN_ID_MISMATCH",
        reason: `重建运行身份不匹配（期望 ${initialParsed.runId}，实际 ${targetSource.identity.runId}）。`,
      });
      return;
    }
    if (initialParsed.reqId !== null && !targetSource.requests.some((r) => r.id === initialParsed.reqId)) {
      wb.setColdRestoreActive(false);
      wb.setRestoreState({
        kind: "unrecoverable",
        code: "INVALID_REQ_ID",
        reason: `目标运行中不存在请求编号 #${initialParsed.reqId + 1}。`,
      });
      return;
    }

    const matchedStep =
      initialParsed.stepIndex !== null
        ? findStepInPlayableSource(
            targetSource,
            initialParsed.stepIndex,
            initialParsed.lane,
            initialParsed.reqId,
          )
        : null;
    if (initialParsed.stepIndex !== null && !matchedStep) {
      wb.setColdRestoreActive(false);
      wb.setRestoreState({
        kind: "unrecoverable",
        code: "INVALID_STEP_INDEX",
        reason: `目标运行中不存在计算步 Step ${initialParsed.stepIndex}。`,
      });
      return;
    }

    const fallbackAnchor = resolveDefaultLiveAnchorV25(targetSource, {
      reqId: initialParsed.reqId,
      clockMs: initialParsed.clockMs,
    });
    const exactClockMs =
      initialParsed.clockMs !== null
        ? Math.max(0, Math.min(targetSource.playbackEndMs, initialParsed.clockMs))
        : matchedStep
          ? matchedStep.startMs + (matchedStep.frameEndMs - matchedStep.startMs) / 2
          : fallbackAnchor.clockMs;
    const restoredRange: TimeRange = initialParsed.rangeMs ?? [0, Math.max(1, targetSource.playbackEndMs)];
    const restoredFocus: Focus = {
      pointId: targetEntry.point.id,
      runId: targetSource.identity.runId,
      reqId: initialParsed.reqId ?? fallbackAnchor.reqId,
      eventId: initialParsed.eventId,
      intervalIndex: initialParsed.intervalIndex,
      lane: matchedStep?.lane ?? initialParsed.lane,
      stepIndex: matchedStep?.stepIndex ?? null,
      rank: null,
      layer: matchedStep ? (initialParsed.layer ?? 33) : initialParsed.layer,
      opIndex: initialParsed.opIndex,
      clockMs: exactClockMs,
      rangeMs: restoredRange,
    };

    wb.anchoredRunIdRef.current = targetSource.identity.runId;
    const restoredDep = coldRestoreTarget.side === "B" && wb.reportB ? wb.reportB : wb.reportA;
    setDrilledLiveState({
      source: targetSource,
      contextSig: `${computeSweepConfigKey(restoredDep)}|${drillWorkloadSig}`,
    });
    setDrilledFocus(restoredFocus);
    wb.setSide(coldRestoreTarget.side);
    clockStore.reset(exactClockMs, { playing: false, durationMs: Math.max(1, targetSource.playbackEndMs) });
    wb.setFocusedReqId(restoredFocus.reqId);
    wb.setViewRangeMs(initialParsed.rangeMs ?? undefined);
    wb.setActiveFocusEventId(initialParsed.eventId);

    if (matchedStep) {
      const dur = Math.max(1e-6, matchedStep.frameEndMs - matchedStep.startMs);
      const parentSpan = Math.max(1e-6, restoredRange[1] - restoredRange[0]);
      wb.setLayerLensTarget(
        Object.freeze({
          runId: targetSource.identity.runId,
          lane: matchedStep.lane,
          stepIndex: matchedStep.stepIndex,
          stepRangeMs: [matchedStep.startMs, matchedStep.frameEndMs] as const,
          parentRangeMs: restoredRange,
          zoomScale: dur < 1 ? "us" : dur < 1000 ? "ms" : "s",
          zoomFactor: Math.max(1, parentSpan / dur),
          layerIndex: initialParsed.layer ?? 33,
          opIndex: initialParsed.opIndex,
          reqId: restoredFocus.reqId,
          intervalIndex: initialParsed.intervalIndex,
        }),
      );
    }

    wb.setColdRestoreActive(false);
    wb.setRestoreState({ kind: "ready", focus: restoredFocus });
  }, [
    coldRestoreTarget,
    wb,
    sweep.activeEntryA,
    sweep.activeEntryB,
    sweep.activeSourceA,
    sweep.activeSourceB,
    sweep.isSweeping,
    initialParsed,
    drillWorkloadSig,
    clockStore,
  ]);

  useEffect(() => {
    if (
      coldTraceVerifiedRef.current ||
      coldRestoreTarget !== null ||
      wb.restoreState.kind === "unrecoverable" ||
      !initialParsed.isV25DeepLink ||
      initialParsed.stage !== "live" ||
      !activeLiveSource
    ) {
      return;
    }
    coldTraceVerifiedRef.current = true;
    if (initialParsed.runId && initialParsed.runId !== activeLiveSource.identity.runId) {
      wb.setRestoreState({
        kind: "unrecoverable",
        code: "RUN_ID_MISMATCH",
        reason: `链接指向的运行身份 ${initialParsed.runId} 与当前重建结果不一致。`,
      });
      return;
    }
    if (
      initialParsed.reqId !== null &&
      !activeLiveSource.requests.some((r) => r.id === initialParsed.reqId)
    ) {
      wb.setRestoreState({
        kind: "unrecoverable",
        code: "INVALID_REQ_ID",
        reason: `当前运行中不存在请求 #${initialParsed.reqId + 1}。`,
      });
      return;
    }
    if (initialParsed.stepIndex !== null) {
      const matched = findStepInPlayableSource(
        activeLiveSource,
        initialParsed.stepIndex,
        initialParsed.lane,
        initialParsed.reqId,
      );
      if (!matched) {
        wb.setRestoreState({
          kind: "unrecoverable",
          code: "INVALID_STEP_INDEX",
          reason: `当前运行中不存在计算步 Step ${initialParsed.stepIndex}。`,
        });
        return;
      }
      const range: TimeRange = initialParsed.rangeMs ?? [0, Math.max(1, activeLiveSource.playbackEndMs)];
      const dur = Math.max(1e-6, matched.frameEndMs - matched.startMs);
      wb.setLayerLensTarget(
        Object.freeze({
          runId: activeLiveSource.identity.runId,
          lane: matched.lane,
          stepIndex: matched.stepIndex,
          stepRangeMs: [matched.startMs, matched.frameEndMs] as const,
          parentRangeMs: range,
          zoomScale: dur < 1 ? "us" : dur < 1000 ? "ms" : "s",
          zoomFactor: Math.max(1, (range[1] - range[0]) / dur),
          layerIndex: initialParsed.layer ?? 33,
          opIndex: initialParsed.opIndex,
          reqId: initialParsed.reqId,
          intervalIndex: initialParsed.intervalIndex,
        }),
      );
    }
  }, [coldRestoreTarget, wb, initialParsed, activeLiveSource]);

  useEffect(() => {
    if (!activeLiveSource) return;
    if (wb.anchoredRunIdRef.current === activeLiveSource.identity.runId) return;
    wb.anchoredRunIdRef.current = activeLiveSource.identity.runId;
    const dur = Math.max(1, activeLiveSource.playbackEndMs);
    if (drilledFocus && drilledFocus.runId === activeLiveSource.identity.runId) {
      clockStore.reset(drilledFocus.clockMs, { playing: false, durationMs: dur });
      wb.setFocusedReqId(drilledFocus.reqId);
      wb.setViewRangeMs(drilledFocus.rangeMs);
      return;
    }
    const anchorCfg = wb.parsedAnchorRef.current;
    const anchor = resolveDefaultLiveAnchorV25(activeLiveSource, {
      reqId: anchorCfg.reqId,
      clockMs: anchorCfg.clockMs,
    });
    clockStore.reset(anchor.clockMs, { playing: false, durationMs: dur });
    wb.setFocusedReqId(anchor.reqId);
    wb.setViewRangeMs(anchorCfg.rangeMs ?? undefined);
  }, [activeLiveSource, drilledFocus, clockStore, wb]);

  const displayFocusedReqId = useMemo(() => {
    if (!activeLiveSource) return wb.focusedReqId;
    if (wb.anchoredRunIdRef.current === activeLiveSource.identity.runId) {
      return wb.focusedReqId;
    }
    if (drilledFocus && drilledFocus.runId === activeLiveSource.identity.runId) {
      return drilledFocus.reqId;
    }
    const anchorCfg = wb.parsedAnchorRef.current;
    return resolveDefaultLiveAnchorV25(activeLiveSource, {
      reqId: anchorCfg.reqId,
      clockMs: anchorCfg.clockMs,
    }).reqId;
  }, [activeLiveSource, wb.focusedReqId, drilledFocus, wb.anchoredRunIdRef, wb.parsedAnchorRef]);

  const isolatedBaselineSource = useMemo(() => {
    if (!activeLiveSource || displayFocusedReqId === null) return null;
    return sweep.isolatedCache[`${activeLiveSource.identity.runId}:${displayFocusedReqId}`] ?? null;
  }, [activeLiveSource, displayFocusedReqId, sweep.isolatedCache]);

  const handleRequestIsolatedRerun = useCallback(
    (reqId: RequestId) => {
      if (!activeLiveSource) return;
      const sideOv =
        wb.effectiveSide === "B" && wb.effectiveOverridesB ? wb.effectiveOverridesB : wb.effectiveOverridesA;
      isolatedTriggeredKeyRef.current = `${activeLiveSource.identity.runId}:${reqId}`;
      void sweep.runIsolatedSingleRequest(activeLiveSource, reqId, wb.effectiveSide, sideOv);
    },
    [activeLiveSource, wb.effectiveSide, wb.effectiveOverridesA, wb.effectiveOverridesB, sweep],
  );

  useEffect(() => {
    if (
      wb.stage !== "live" ||
      liveMode !== "isolatedCompare" ||
      !activeLiveSource ||
      displayFocusedReqId === null ||
      isolatedBaselineSource !== null
    ) {
      return;
    }
    const key = `${activeLiveSource.identity.runId}:${displayFocusedReqId}`;
    if (isolatedTriggeredKeyRef.current === key) return;
    isolatedTriggeredKeyRef.current = key;
    const sideOv =
      wb.effectiveSide === "B" && wb.effectiveOverridesB ? wb.effectiveOverridesB : wb.effectiveOverridesA;
    void sweep.runIsolatedSingleRequest(activeLiveSource, displayFocusedReqId, wb.effectiveSide, sideOv);
  }, [
    wb.stage,
    liveMode,
    activeLiveSource,
    displayFocusedReqId,
    isolatedBaselineSource,
    wb.effectiveSide,
    wb.effectiveOverridesA,
    wb.effectiveOverridesB,
    sweep,
  ]);

  const handleChangeLiveMode = useCallback(
    (nextMode: "fleet" | "follow" | "isolatedCompare") => {
      setLiveMode((prevMode) => {
        if (nextMode === "isolatedCompare" && prevMode !== "isolatedCompare") {
          preIsolatedRestoreRef.current = {
            clockMs: clockStore.getSnapshot().clockMs,
            viewRangeMs: wb.viewRangeMs,
          };
        } else if (prevMode === "isolatedCompare" && nextMode !== "isolatedCompare") {
          const saved = preIsolatedRestoreRef.current;
          preIsolatedRestoreRef.current = null;
          if (saved) {
            clockStore.setClock(saved.clockMs);
            wb.setViewRangeMs(saved.viewRangeMs);
          }
        }
        return nextMode;
      });
      if (nextMode === "isolatedCompare" && displayFocusedReqId !== null && !isolatedBaselineSource) {
        handleRequestIsolatedRerun(displayFocusedReqId);
      }
    },
    [clockStore, wb, displayFocusedReqId, isolatedBaselineSource, handleRequestIsolatedRerun],
  );

  const eventAnchors = useMemo(() => collectEventClockAnchors(activeLiveSource), [activeLiveSource]);
  const stepAnchors = useMemo(() => collectStepClockAnchors(activeLiveSource), [activeLiveSource]);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      wb.runtime ||
      wb.stage !== "live" ||
      wb.settingsOpen ||
      wb.restoreState.kind !== "ready" ||
      !activeLiveSource
    ) {
      return;
    }
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (isInteractiveOrEditableTarget(ev.target)) return;
      if (ev.code === "Space") {
        ev.preventDefault();
        clockStore.togglePlay();
      } else if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
        ev.preventDefault();
        const dir: -1 | 1 = ev.key === "ArrowRight" ? 1 : -1;
        const anchors = ev.shiftKey ? stepAnchors : eventAnchors;
        clockStore.seek(stepClockToNeighbor(anchors, clockStore.getSnapshot().clockMs, dir));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    wb.runtime,
    wb.stage,
    wb.settingsOpen,
    wb.restoreState.kind,
    activeLiveSource,
    eventAnchors,
    stepAnchors,
    clockStore,
  ]);

  useEffect(() => {
    if (wb.stage !== "perf" || pendingRestoreScrollTopRef.current === null || typeof window === "undefined") {
      return;
    }
    const targetTop = pendingRestoreScrollTopRef.current;
    pendingRestoreScrollTopRef.current = null;
    window.requestAnimationFrame(() => {
      const scrollEl =
        document.querySelector<HTMLElement>(".wb25-ais-scroll") ??
        document.querySelector<HTMLElement>(".wb25-perf-stage");
      if (scrollEl) scrollEl.scrollTop = targetTop;
    });
  }, [wb.stage]);

  // Register imperative bridge so `useWorkbenchController` & `syncUrl` read live V25 state without coupling to 60fps clock renders.
  const bridgeRef = useRef<LegacyV25HostBridge>({
    pause: () => clockStore.setPlaying(false),
    setClockMs: (ms) => clockStore.setClock(ms),
    clearDrill: clearDrillState,
    setSelectedXValue: (x) => sweep.setSelectedXValue(x),
    hasValidDrilledSource: () => Boolean(validDrilledLiveSource),
    getUrlMeta: () => ({
      activeLoadPoint: sweep.activeLoadPoint,
      selectedXValue: sweep.selectedXValue,
      activeLiveSourceRunId: activeLiveSource?.identity.runId ?? null,
      activeLiveSourceDurationMs: durationMs,
      clockMs: clockStore.getSnapshot().clockMs,
      focusedReqId: displayFocusedReqId,
      drilledFocus,
    }),
  });
  bridgeRef.current = {
    pause: () => clockStore.setPlaying(false),
    setClockMs: (ms) => clockStore.setClock(ms),
    clearDrill: clearDrillState,
    setSelectedXValue: (x) => sweep.setSelectedXValue(x),
    hasValidDrilledSource: () => Boolean(validDrilledLiveSource),
    getUrlMeta: () => ({
      activeLoadPoint: sweep.activeLoadPoint,
      selectedXValue: sweep.selectedXValue,
      activeLiveSourceRunId: activeLiveSource?.identity.runId ?? null,
      activeLiveSourceDurationMs: durationMs,
      clockMs: clockStore.getSnapshot().clockMs,
      focusedReqId: displayFocusedReqId,
      drilledFocus,
    }),
  };

  useEffect(() => {
    const proxy: LegacyV25HostBridge = {
      pause: () => bridgeRef.current.pause(),
      setClockMs: (ms) => bridgeRef.current.setClockMs(ms),
      clearDrill: () => bridgeRef.current.clearDrill(),
      setSelectedXValue: (x) => bridgeRef.current.setSelectedXValue(x),
      hasValidDrilledSource: () => bridgeRef.current.hasValidDrilledSource(),
      getUrlMeta: () => bridgeRef.current.getUrlMeta(),
    };
    wb.v25BridgeRef.current = proxy;
    return () => {
      if (wb.v25BridgeRef.current === proxy) {
        wb.v25BridgeRef.current = null;
      }
    };
  }, [wb.v25BridgeRef]);

  const capturePerfScrollTop = useCallback((): number => {
    if (typeof document === "undefined") return 0;
    const scrollEl =
      document.querySelector<HTMLElement>(".wb25-ais-scroll") ??
      document.querySelector<HTMLElement>(".wb25-perf-stage");
    return scrollEl ? scrollEl.scrollTop : 0;
  }, []);

  const handleLocateFromPerf = useCallback(
    (ref: SampleRef, metric: StatMetric | WindowMetric, query: MetricQuery | null) => {
      let targetSide: Side = wb.effectiveSide;
      if (sweep.reportB && (ref.runId === sweep.reportB.runId || query?.runId === sweep.reportB.runId)) {
        targetSide = "B";
      } else if (
        sweep.reportA &&
        (ref.runId === sweep.reportA.runId || query?.runId === sweep.reportA.runId)
      ) {
        targetSide = "A";
      }
      const targetSource = targetSide === "B" ? sweep.activeSourceB : sweep.activeSourceA;
      const targetReport = targetSide === "B" ? sweep.reportB : sweep.reportA;
      if (!targetSource || !targetReport) return;

      const located = locateContributor(ref, metric, {
        pointId: targetReport.pointId,
        runId: targetReport.runId,
        evidence: targetReport.evidence,
        runBoundsMs: [0, targetSource.playbackEndMs],
        playableSource: targetSource,
      });
      if (!located) return;

      clockStore.setPlaying(false);
      wb.setLayerLensTarget(null);
      setOriginContext({
        pointId: targetReport.pointId,
        metric,
        column: query?.cell.stat ?? "value",
        scrollTop: capturePerfScrollTop(),
        perfViewMode: wb.perfViewMode,
        reportSubView: wb.reportSubView,
        axisKind: wb.perfAxisKind,
        side: targetSide,
        selectedXValue: sweep.selectedXValue,
      });
      const targetDepReport = targetSide === "B" && wb.reportB ? wb.reportB : wb.reportA;
      setDrilledLiveState({
        source: targetSource,
        contextSig: `${computeSweepConfigKey(targetDepReport)}|${drillWorkloadSig}`,
      });
      setDrilledFocus(located.focus);
      wb.setActiveFocusEventId(located.focus.eventId);
      wb.setSide(targetSide);
      wb.setFocusedReqId(located.focus.reqId);
      clockStore.reset(located.focus.clockMs, {
        playing: false,
        durationMs: Math.max(1, targetSource.playbackEndMs),
      });
      wb.setViewRangeMs(located.focus.rangeMs);
      wb.anchoredRunIdRef.current = targetSource.identity.runId;
      wb.setView({ surface: "v25", stage: "live" });
      wb.syncUrl(
        {
          stage: "live",
          modern: false,
          side: targetSide,
          focus: located.focus,
          clockMs: located.focus.clockMs,
          reqId: located.focus.reqId,
          rangeMs: located.focus.rangeMs,
        },
        "push",
      );
    },
    [sweep, wb, capturePerfScrollTop, drillWorkloadSig, clockStore],
  );

  const handleSelectMigrationReq = useCallback(
    (reqId: RequestId, kind: "lost" | "gained", member?: GoodputMigrationAuditMember) => {
      if (member?.targetRef && member.targetPointId && member.targetRunId) {
        handleLocateFromPerf(member.targetRef, member.primaryMetric, {
          pointId: member.targetPointId,
          runId: member.targetRunId,
          cell: { scope: "samples", metric: member.primaryMetric, stat: "Avg" },
        });
        return;
      }
      const targetSide: Side = kind === "lost" ? "B" : "A";
      const targetSource = targetSide === "B" ? sweep.activeSourceB : sweep.activeSourceA;
      const targetReport = targetSide === "B" ? sweep.reportB : sweep.reportA;
      if (!targetSource || !targetReport) return;
      const lc = targetSource.requests.find((r) => r.id === reqId);
      if (!lc) return;
      const primaryMetric = resolvePrimaryViolatingMetric(lc, wb.slo);
      handleLocateFromPerf(
        {
          runId: targetReport.runId,
          reqId: lc.id,
          sourceKey: member?.sourceKey ?? `req:${lc.id}`,
          intervalIndex: null,
          eventId: null,
          lane: null,
          stepIndex: null,
          rangeMs: null,
          value: 0,
          weight: 1,
        },
        primaryMetric,
        {
          pointId: targetReport.pointId,
          runId: targetReport.runId,
          cell: { scope: "samples", metric: primaryMetric, stat: "Avg" },
        },
      );
    },
    [sweep, wb.slo, handleLocateFromPerf],
  );

  const handleJumpToLivePoint = useCallback(
    async (point: LoadPoint) => {
      if (point.evidence.kind !== "sim") return;
      let targetSource: WorkbenchPlayableSource | null =
        point.side === "B" ? sweep.activeSourceB : sweep.activeSourceA;
      if (!targetSource) {
        const entry = point.side === "B" ? sweep.activeEntryB : sweep.activeEntryA;
        if (entry) targetSource = await sweep.hydrateEntry(entry);
      }
      if (!targetSource) return;
      const anchor = resolveDefaultLiveAnchorV25(targetSource);
      clockStore.setPlaying(false);
      wb.setLayerLensTarget(null);
      wb.setActiveFocusEventId(null);
      setOriginContext({
        pointId: point.id,
        metric: "Goodput",
        column: "value",
        scrollTop: capturePerfScrollTop(),
        perfViewMode: wb.perfViewMode,
        reportSubView: wb.reportSubView,
        axisKind: wb.perfAxisKind,
        side: point.side,
        selectedXValue: sweep.selectedXValue,
      });
      const targetDepReport = point.side === "B" && wb.reportB ? wb.reportB : wb.reportA;
      setDrilledLiveState({
        source: targetSource,
        contextSig: `${computeSweepConfigKey(targetDepReport)}|${drillWorkloadSig}`,
      });
      setDrilledFocus(null);
      wb.setSide(point.side);
      clockStore.reset(anchor.clockMs, {
        playing: false,
        durationMs: Math.max(1, targetSource.playbackEndMs),
      });
      wb.setFocusedReqId(anchor.reqId);
      wb.setViewRangeMs(undefined);
      wb.anchoredRunIdRef.current = targetSource.identity.runId;
      wb.setView({ surface: "v25", stage: "live" });
      wb.syncUrl(
        {
          stage: "live",
          modern: false,
          side: point.side,
          point,
          clockMs: anchor.clockMs,
          reqId: anchor.reqId,
        },
        "push",
      );
    },
    [sweep, wb, capturePerfScrollTop, drillWorkloadSig, clockStore],
  );

  const handleReturnToOriginCell = useCallback(() => {
    clockStore.setPlaying(false);
    wb.setLayerLensTarget(null);
    const savedOrigin = originContext;
    clearDrillState();
    if (savedOrigin) {
      wb.setPerfViewMode(savedOrigin.perfViewMode);
      wb.setReportSubView(savedOrigin.reportSubView);
      wb.setPerfAxisKind(savedOrigin.axisKind);
      wb.setSide(savedOrigin.side);
      if (savedOrigin.selectedXValue !== null) {
        sweep.setSelectedXValue(savedOrigin.selectedXValue);
      }
      pendingRestoreScrollTopRef.current = savedOrigin.scrollTop;
    }
    wb.setView({ surface: "v25", stage: "perf" });
    wb.syncUrl(
      {
        stage: "perf",
        modern: false,
        ...(savedOrigin ? { side: savedOrigin.side } : {}),
      },
      "push",
    );
  }, [originContext, sweep, wb, clearDrillState, clockStore]);

  const handleEnterStepLens = useCallback(
    (payload: EnterStepLensPayloadV25) => {
      clockStore.seek(payload.clockMs);
      wb.setFocusedReqId(payload.reqId);
      const runId = activeLiveSource?.identity.runId ?? sweep.activeLoadPoint?.runId ?? null;
      if (runId) {
        const nextFocus: Focus = {
          pointId: sweep.activeLoadPoint?.id ?? drilledFocus?.pointId ?? `live-${wb.effectiveSide}`,
          runId,
          reqId: payload.reqId,
          eventId: wb.activeFocusEventId,
          intervalIndex: payload.intervalIndex,
          lane: payload.lane,
          stepIndex: payload.stepIndex,
          rank: null,
          layer: payload.layerIndex,
          opIndex: null,
          clockMs: payload.clockMs,
          rangeMs: payload.parentRangeMs,
        };
        wb.syncUrl(
          {
            stage: "live",
            clockMs: payload.clockMs,
            reqId: payload.reqId,
            focus: nextFocus,
          },
          "replace",
        );
      }
    },
    [activeLiveSource, sweep.activeLoadPoint, drilledFocus, wb, clockStore],
  );

  const canJumpLiveFromPerf = Boolean(sweep.activeLoadPoint && sweep.activeLoadPoint.evidence.kind === "sim");
  const perfJumpDisabledReason = useMemo(() => {
    const ev = sweep.activeLoadPoint?.evidence;
    if (!ev) return "请先选择有效负载点";
    if (ev.kind === "physics") return "模型估算 · 无逐事件运行现场";
    if (ev.kind === "measured" && ev.detail === "summary") return "仅汇总导入 · 无逐请求事件明细";
    if (ev.kind === "blocked" || ev.kind === "unsupported") return "当前配置不可仿真";
    if (ev.kind === "interpolation") return "插值点 · 无逐事件现场";
    return null;
  }, [sweep.activeLoadPoint]);

  const perfDeltaSummary = useMemo(() => {
    if (wb.importedAisBench) {
      return `已导入实测：${wb.importedAisBench.importedReport.tool.sourceKey}`;
    }
    if (sweep.isSweeping && sweep.seriesA.length === 0) {
      return "正在后台 Worker 扫描负载档位…";
    }
    const ptA = sweep.seriesA.find((p) => p.xValue === sweep.selectedXValue) ?? null;
    const ptB = sweep.seriesB.find((p) => p.xValue === sweep.selectedXValue) ?? null;
    if (ptA && ptB && ptA.summary.outputTokPerSec !== null && ptB.summary.outputTokPerSec !== null) {
      const gpA = ptA.summary.goodputReqPerSec;
      const gpB = ptB.summary.goodputReqPerSec;
      const gpPart =
        gpA !== null && gpB !== null ? ` · Goodput ${gpA.toFixed(3)}→${gpB.toFixed(3)} req/s` : "";
      return `A→B 输出 ${ptA.summary.outputTokPerSec.toFixed(1)}→${ptB.summary.outputTokPerSec.toFixed(1)} tok/s${gpPart}`;
    }
    const singlePt = wb.effectiveSide === "B" ? ptB : ptA;
    if (singlePt && singlePt.summary.outputTokPerSec !== null) {
      return `输出 ${singlePt.summary.outputTokPerSec.toFixed(1)} tok/s${
        singlePt.summary.goodputReqPerSec !== null
          ? ` · Goodput ${singlePt.summary.goodputReqPerSec.toFixed(3)} req/s`
          : ""
      }`;
    }
    return "03 性能与 AISBench 统计对账";
  }, [
    wb.importedAisBench,
    sweep.isSweeping,
    sweep.seriesA,
    sweep.seriesB,
    sweep.selectedXValue,
    wb.effectiveSide,
  ]);

  return (
    <>
      <WorkbenchBar
        {...(wb.backTarget.fromPage ? { backTarget: wb.backTarget } : {})}
        stage={wb.stage}
        side={wb.effectiveSide}
        hasSideB={wb.hasSideB}
        modelShortLabel={wb.modelShortLabel}
        topologySummary={wb.topologySummary}
        isPdTopology={wb.activeReport.effectiveConfig.topology === "pd"}
        selectedPool={wb.selectedPool}
        liveMode={liveMode}
        focusedReqId={displayFocusedReqId}
        totalRequests={activeLiveSource?.requests.length ?? 0}
        liveTabDisabled={!wb.canEnterLiveFromDeploy && !validDrilledLiveSource}
        liveTabDisabledReason={wb.activeProjection.capabilityReason}
        isConditionalSim={wb.isConditionalSim}
        perfAxisKind={wb.perfAxisKind}
        perfWorkloadPreset={wb.perfWorkloadPreset}
        perfViewMode={wb.perfViewMode}
        settingsOpen={wb.settingsOpen}
        paramsButtonRef={wb.paramsButtonRef}
        onSelectStage={wb.handleSelectStage}
        onSelectSide={(nextSide) => {
          clockStore.setPlaying(false);
          clearDrillState();
          wb.setLayerLensTarget(null);
          wb.setSide(nextSide);
        }}
        onRevertB={wb.handleRevertB}
        onPromoteBToBaseline={wb.handlePromoteBToBaseline}
        onSelectPool={wb.setSelectedPool}
        onChangeLiveMode={handleChangeLiveMode}
        onSearchRequest={(id) => {
          wb.setFocusedReqId(id);
          if (id !== null && activeLiveSource) {
            const lc = activeLiveSource.requests.find((r) => r.id === id);
            if (lc) clockStore.seek(Number.isFinite(lc.prefillEndMs) ? lc.prefillEndMs : lc.arrivalMs);
          }
        }}
        onChangePerfAxisKind={(axis) => {
          wb.setImportedAisBench(null);
          wb.setPerfAxisKind(axis);
        }}
        onChangePerfWorkloadPreset={(preset) => {
          wb.setImportedAisBench(null);
          wb.setPerfWorkloadPreset(preset);
        }}
        onChangePerfViewMode={wb.setPerfViewMode}
        onOpenSettings={() => {
          clockStore.setPlaying(false);
          wb.setSettingsInitialTab("model");
          wb.setSettingsOpen(true);
        }}
      />

      {wb.restoreState.kind === "unrecoverable" ? (
        <div
          className="wb25-stage-body"
          data-testid="wb25-stage-body"
          data-restore-state={wb.restoreState.kind}
        >
          <section className="wb25-unrecoverable-stage" data-testid="wb25-unrecoverable-state" role="alert">
            <h2 className="wb25-unrecoverable-title">现场不可复原</h2>
            <p className="wb25-unrecoverable-reason" data-testid="wb25-unrecoverable-reason">
              {wb.restoreState.reason}
            </p>
            <button
              type="button"
              className="wb25-primary-btn"
              data-testid="wb25-unrecoverable-reset"
              onClick={wb.handleResetFromUnrecoverable}
            >
              返回 01 默认工作台
            </button>
          </section>
        </div>
      ) : wb.stage === "live" ? (
        <LegacyV25LivePlaybackBody
          wb={wb}
          clockStore={clockStore}
          activeLiveSource={activeLiveSource}
          validDrilledLiveSource={validDrilledLiveSource}
          comparisonLiveSource={comparisonLiveSource}
          isolatedBaselineSource={isolatedBaselineSource}
          live={live}
          sweep={sweep}
          liveMode={liveMode}
          displayFocusedReqId={displayFocusedReqId}
          originContext={originContext}
          perfDeltaSummary={perfDeltaSummary}
          canJumpLiveFromPerf={canJumpLiveFromPerf}
          perfJumpDisabledReason={perfJumpDisabledReason}
          onChangeLiveMode={handleChangeLiveMode}
          onEnterStepLens={handleEnterStepLens}
          onRequestIsolatedRerun={handleRequestIsolatedRerun}
          onReturnToOriginCell={handleReturnToOriginCell}
          onJumpToLivePoint={(pt) => {
            void handleJumpToLivePoint(pt);
          }}
        />
      ) : (
        <>
          <div
            className="wb25-stage-body"
            data-testid="wb25-stage-body"
            data-restore-state={wb.restoreState.kind}
          >
            <div className="wb25-perf-wrapper" data-testid="wb25-perf-wrapper">
              <Suspense
                fallback={
                  <div className="wb2-pending" role="status">
                    正在加载性能曲线与压测报表…
                  </div>
                }
              >
                <ResolvedPerformanceStageV25
                  seriesA={sweep.seriesA}
                  seriesB={sweep.seriesB}
                  allAxisSlots={sweep.allAxisSlots}
                  slo={wb.slo}
                  activeLoadPoint={sweep.activeLoadPoint}
                  activeSide={wb.effectiveSide}
                  hasSideB={wb.hasSideB}
                  isReportPending={sweep.isReportPending}
                  reportA={sweep.reportA}
                  reportB={sweep.reportB}
                  importedTelemetryMeta={wb.importedTelemetryMeta}
                  migration={sweep.migration}
                  viewMode={wb.perfViewMode}
                  reportSubView={wb.reportSubView}
                  viewportWidth={wb.viewport.width}
                  viewportContentHeight={wb.viewport.layoutSpec.contentHeight}
                  onChangeSide={(nextSide) => {
                    clockStore.setPlaying(false);
                    wb.setSide(nextSide);
                  }}
                  onChangeViewMode={wb.setPerfViewMode}
                  onChangeReportSubView={wb.setReportSubView}
                  onSelectLoadPoint={sweep.selectLoadPoint}
                  onLocateContributor={handleLocateFromPerf}
                  onSelectMigrationReq={handleSelectMigrationReq}
                  onJumpToLivePoint={(pt) => {
                    void handleJumpToLivePoint(pt);
                  }}
                />
              </Suspense>
            </div>
          </div>
          <TransportBar
            stage="perf"
            prescriptions={wb.activeProjection.prescriptions}
            activePrescriptionId={wb.activePrescriptionId}
            deployCapabilityTier={wb.activeProjection.capabilityTier}
            deployCapability={wb.activeProjection.capability}
            deployDeficitLabel={wb.deployDeficitLabel}
            hasSideB={wb.hasSideB}
            isOpeningLive={live.isOpeningLive}
            onSelectPrescription={wb.handleSelectPrescription}
            onAcceptTightBudgetRisk={wb.handleAcceptTightBudgetRisk}
            onEnterLiveFromDeploy={() => wb.handleSelectStage("live")}
            onEnterPerfFromDeploy={() => wb.handleSelectStage("perf")}
            clockMs={0}
            durationMs={1}
            playing={false}
            playbackDisabled={true}
            playbackSpeed={1}
            metricsSoFar={null}
            originContext={originContext}
            onTogglePlay={() => {}}
            onScrubStart={() => {}}
            onScrubChange={() => {}}
            onScrubEnd={() => {}}
            onChangeSpeed={() => {}}
            onJumpToPerfMetric={() => {}}
            onReturnToOriginCell={handleReturnToOriginCell}
            activeLoadPoint={sweep.activeLoadPoint}
            perfDeltaSummary={perfDeltaSummary}
            slo={wb.slo}
            canJumpLiveFromPerf={canJumpLiveFromPerf}
            perfJumpDisabledReason={perfJumpDisabledReason}
            onJumpToLiveFromPerf={() => {
              if (sweep.activeLoadPoint) void handleJumpToLivePoint(sweep.activeLoadPoint);
            }}
          />
        </>
      )}
    </>
  );
}
