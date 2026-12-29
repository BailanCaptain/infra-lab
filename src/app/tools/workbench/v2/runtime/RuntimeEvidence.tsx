import { useEffect, useMemo, useRef, useState } from "react";
import type { MetricQuery, SampleRef, StatMetric, WindowMetric } from "@/sim/pareto/a3/aisBenchTypes";
import { reverseLocate } from "@/sim/pareto/a3/metricEvidence";
import type { Focus, LoadPoint, Side } from "@/sim/pareto/a3/workbenchV25Contracts";
import { PerformanceStageV25, type PerformanceViewMode } from "../../v25/perf/PerformanceStageV25";
import { resolvePrimaryViolatingMetric } from "../../v25/shell/urlSnapshotResolver";
import type { WorkbenchControllerResult } from "../../v25/shell/useWorkbenchController";
import { useWorkbenchV25Live } from "../../v25/shell/useWorkbenchV25Live";
import { useWorkbenchV25Sweep } from "../../v25/shell/useWorkbenchV25Sweep";
import { defaultAxisXForKind, extractXSlotForAxis } from "../../v25/shell/workbenchV25State";
import { contributorFocus } from "./MetricEvidence";
import { RequestTimeline } from "./RequestTimeline";
import { RuntimeHeader } from "./RuntimeHeader";

export function RuntimeEvidence({ wb, onDeploy }: { wb: WorkbenchControllerResult; onDeploy: () => void }) {
  const {
    anchor,
    modelInput,
    scriptText,
    revision,
    customJobs,
    acceptTightBudgetRisk,
    reportA,
    reportB,
    effectiveSide,
    effectiveOverridesA: overridesA,
    effectiveOverridesB: overridesB,
    perfWorkloadPreset,
    experimentId,
    slo,
    rawTrafficCsv,
    importedAisBench,
    viewport,
    navigateRuntime,
    setRestoreState,
  } = wb;
  // A raw import may have no derived B report even when the deployment has two plans.
  const side = importedAisBench && !importedAisBench.derivedReport ? "A" : effectiveSide;
  const perf = wb.panel === "perf";
  const axis = anchor.axisKind ?? (perf ? "closed" : "trace");
  const [viewMode, setMode] = useState<PerformanceViewMode>(
    importedAisBench || axis === "trace" ? "report" : "curves",
  );
  const [origin, setOrigin] = useState<{ query: MetricQuery; side: Side } | null>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const common = {
    revision,
    modelInput,
    scriptText,
    customJobs,
    overridesA,
    overridesB,
    acceptTightBudgetRisk,
  };
  const live = useWorkbenchV25Live({
    ...common,
    side,
    reportA,
    reportB,
    disabled: axis !== "trace" || !!importedAisBench,
  });
  const sweep = useWorkbenchV25Sweep({
    ...common,
    activeSide: side,
    experimentId,
    rawTrafficCsv,
    slo,
    conditionalA: !!(wb.projectionA.capability?.kind === "sim" && wb.projectionA.capability.conditional),
    conditionalB: !!(wb.projectionB?.capability?.kind === "sim" && wb.projectionB.capability.conditional),
    perfAxisKind: axis,
    perfWorkloadPreset,
    initialAxisX: anchor.axisX,
    liveSourceA: live.liveSourceA,
    liveSourceB: live.liveSourceB,
    importedAisBench,
  });
  const source = side === "B" ? sweep.activeSourceB : sweep.activeSourceA;
  const report = side === "B" ? sweep.reportB : sweep.reportA;
  const point = sweep.activeLoadPoint;
  const error = sweep.failure ?? live.liveError;
  const [reverse, setReverse] = useState<{ focus: Focus; metric: StatMetric } | null>(null);
  const highlight = useMemo(() => {
    if (!reverse || !report || reverse.focus.runId !== report.runId) return null;
    const hit = reverseLocate(reverse.focus, reverse.metric, report);
    return { metric: hit.metric, stats: hit.contributingStats };
  }, [report, reverse]);

  useEffect(() => {
    if (perf) {
      if (returnTo.current?.isConnected) returnTo.current.focus();
      returnTo.current = null;
      return;
    }
    if (source) return;
    if (
      error ||
      (axis === "trace" && !wb.activeReport.canSimulateLive) ||
      (point && point.evidence.kind !== "sim") ||
      (axis !== "trace" && !sweep.isSweeping && !point)
    ) {
      setRestoreState({
        kind: "unrecoverable",
        code: point ? "POINT_NOT_SIMULATABLE" : "POINT_REBUILD_FAILED",
        reason: error || wb.activeReport.blockerHeadline || "无法按配方重建该负载点的逐事件运行现场。",
      });
    }
  }, [perf, error, source, point, axis, sweep.isSweeping, wb.activeReport, setRestoreState]);

  function locate(ref: SampleRef, metric: StatMetric | WindowMetric, query: MetricQuery | null) {
    const b = sweep.reportB?.runId === ref.runId;
    const target = b ? sweep.activeSourceB : sweep.activeSourceA;
    const targetReport = b ? sweep.reportB : sweep.reportA;
    if (!target || !targetReport || (query && query.pointId !== targetReport.pointId)) return;
    const focus = contributorFocus(targetReport, target, metric, ref);
    if (!focus) return;
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOrigin(query ? { query, side } : null);
    if (query?.cell.scope === "samples") setReverse({ focus, metric: query.cell.metric });
    navigateRuntime("timeline", { side: b ? "B" : "A", focus, axisKind: axis, axisX: sweep.selectedXValue });
  }
  function selectPoint(pt: LoadPoint, play = false) {
    if (play && pt.evidence.kind !== "sim") return;
    setOrigin(null);
    setReverse(null);
    const x = extractXSlotForAxis(pt.axis);
    sweep.setSelectedXValue(x);
    navigateRuntime(
      play ? "timeline" : "perf",
      { side: pt.side, point: pt, axisKind: axis, axisX: x },
      play ? "push" : "replace",
    );
  }
  function changeSide(next: Side) {
    navigateRuntime(
      wb.panel === "timeline" ? "timeline" : "perf",
      { side: next, axisKind: axis, axisX: sweep.selectedXValue },
      "replace",
    );
  }
  function migration(reqId: number, kind: "lost" | "gained") {
    const target = kind === "lost" ? sweep.activeSourceB : sweep.activeSourceA;
    const rep = kind === "lost" ? sweep.reportB : sweep.reportA;
    const req = target?.requests.find((r) => r.id === reqId);
    if (!rep || !req) return;
    const metric = resolvePrimaryViolatingMetric(req, slo);
    const ref = rep.sampleRows[metric].cells.Avg.links?.contributors.find((r) => r.reqId === reqId);
    if (ref)
      locate(ref, metric, {
        pointId: rep.pointId,
        runId: rep.runId,
        cell: { scope: "samples", metric, stat: "Avg" },
      });
  }
  const showReport = (focus: Focus, metric: StatMetric) => {
    if (!origin) {
      setReverse({ focus, metric });
      setMode("report");
    }
    navigateRuntime("perf", { side: origin?.side ?? side, axisKind: axis, axisX: sweep.selectedXValue });
    setOrigin(null);
  };
  const plans =
    wb.hasSideB && !importedAisBench ? (
      <>
        <select
          aria-label="运行方案"
          value={side}
          onChange={(e) => changeSide(e.target.value === "B" ? "B" : "A")}
        >
          <option value="A">A 基线</option>
          <option value="B">B 实验</option>
        </select>
        <button type="button" onClick={wb.handleRevertB}>
          撤销 B
        </button>
        <button type="button" onClick={wb.handlePromoteBToBaseline}>
          B 转基线
        </button>
      </>
    ) : null;
  return (
    <section
      className="wb2 wb2-live"
      data-testid="wb2-runtime"
      data-night={viewport.theme === "basalt"}
      data-panel={wb.panel}
      data-topology={wb.activeReport.effectiveConfig.topology}
      data-run={source?.identity.runId}
    >
      {perf ? (
        <>
          <RuntimeHeader wb={wb} onDeploy={onDeploy} pause={() => {}}>
            <button
              type="button"
              className="wb2-plain"
              onClick={() => wb.navigateRuntime(null, { recipe: null })}
            >
              返回运行总览
            </button>
          </RuntimeHeader>
          <div className="wb2-summary wb2-live-tools">
            {plans}
            <select
              aria-label="性能负载轴"
              value={importedAisBench ? "import" : axis}
              onChange={(e) => {
                const axisKind =
                  e.target.value === "open" ? "open" : e.target.value === "closed" ? "closed" : "trace";
                wb.setImportedAisBench(null);
                navigateRuntime(
                  "perf",
                  { axisKind, axisX: defaultAxisXForKind(axisKind), recipe: null },
                  "replace",
                );
              }}
            >
              {importedAisBench && <option value="import">导入实测</option>}
              <option value="closed">闭环并发</option>
              <option value="open">开环 QPS</option>
              <option value="trace">固定轨迹</option>
            </select>
            {!importedAisBench && axis !== "trace" && (
              <select
                aria-label="请求样本"
                value={perfWorkloadPreset}
                onChange={(e) =>
                  navigateRuntime(
                    "perf",
                    {
                      workloadPreset: e.target.value === "trace36" ? "trace36" : "sweep144",
                      recipe: null,
                      axisKind: axis,
                      axisX: sweep.selectedXValue,
                    },
                    "replace",
                  )
                }
              >
                <option value="trace36">原始请求 × 1</option>
                <option value="sweep144">原始请求 × 4</option>
              </select>
            )}
            <span>
              TTFT ≤ {slo.ttftMs ?? "—"} ms · TPOT ≤ {slo.tpotMs ?? "—"} ms
            </span>
            {error && <span role="alert">{error}</span>}
            <button
              type="button"
              className="wb2-plain"
              disabled={!point || point.evidence.kind !== "sim"}
              onClick={() => point && selectPoint(point, true)}
            >
              回放当前负载点
            </button>
          </div>
        </>
      ) : source ? (
        <RequestTimeline
          key={source.identity.runId}
          origin={origin?.query ?? null}
          {...{ source, wb, onDeploy, sweep, plans, showReport }}
        />
      ) : (
        <RuntimeHeader wb={wb} pause={() => {}} onDeploy={onDeploy}>
          <span role="status">正在重建请求时间线…</span>
        </RuntimeHeader>
      )}
      {/* Keep the exact report, scroll offset, subview and contributor selection for the return trip. */}
      {(perf || origin) && (
        <div className="wb25-perf-wrapper" hidden={!perf}>
          <PerformanceStageV25
            seriesA={importedAisBench ? [] : sweep.seriesA}
            seriesB={importedAisBench ? [] : sweep.seriesB}
            allAxisSlots={sweep.allAxisSlots}
            slo={slo}
            activeLoadPoint={point}
            activeSide={side}
            hasSideB={importedAisBench ? !!importedAisBench.derivedReport : wb.hasSideB}
            isReportPending={sweep.isReportPending}
            reportA={sweep.reportA}
            reportB={sweep.reportB}
            importedTelemetryMeta={wb.importedTelemetryMeta}
            migration={sweep.migration}
            viewMode={importedAisBench ? "report" : viewMode}
            reverseHighlight={highlight}
            viewportWidth={viewport.width}
            viewportContentHeight={viewport.layoutSpec.contentHeight}
            onChangeSide={changeSide}
            onChangeViewMode={setMode}
            onSelectLoadPoint={(pt) => selectPoint(pt)}
            onLocateContributor={locate}
            onSelectMigrationReq={migration}
            onJumpToLivePoint={(pt) => selectPoint(pt, true)}
          />
        </div>
      )}
    </section>
  );
}
