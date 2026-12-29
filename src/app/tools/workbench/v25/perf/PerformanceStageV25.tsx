import "../../../../../design/workbench-v25-perf.css";
import { useEffect, useMemo, useState } from "react";
import type { GoodputMigrationAuditMember } from "../../../../../sim/pareto/a3/aisBenchMetrics";
import type {
  AisBenchPerfReport,
  GoodputMigrationSummary,
  MetricQuery,
  SampleRef,
  Stat,
  StatMetric,
  WindowMetric,
} from "../../../../../sim/pareto/a3/aisBenchTypes";
import { getCellEvidence } from "../../../../../sim/pareto/a3/metricEvidence";
import type { TelemetryAdapterMetadata } from "../../../../../sim/pareto/a3/telemetryAdapters";
import type { RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import type { LoadPoint, Side, Slo } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import { axisNumericValue, type SweepCurvePoint } from "../../../../../viz2d/workbench/perf/sweepPlotMath";
import { AisBenchReportTable, type ReportSubView } from "./AisBenchReportTable";
import { SampleEvidenceStrip } from "./SampleEvidenceStrip";
import { SweepQuadPlots } from "./SweepQuadPlots";

export type PerformanceViewMode = "curves" | "report";

export interface PerformanceStageV25Props {
  readonly seriesA: readonly SweepCurvePoint[];
  readonly seriesB?: readonly SweepCurvePoint[] | undefined;
  readonly allAxisSlots?: readonly number[] | undefined;
  readonly slo: Slo | null;
  readonly activeLoadPoint: LoadPoint | null;
  readonly activeSide?: Side | undefined;
  readonly hasSideB?: boolean | undefined;
  readonly isReportPending?: boolean | undefined;
  readonly reportA?: AisBenchPerfReport | null | undefined;
  readonly reportB?: AisBenchPerfReport | null | undefined;
  readonly importedTelemetryMeta?: TelemetryAdapterMetadata | null | undefined;
  readonly migration?: GoodputMigrationSummary | null | undefined;
  readonly headlineOverride?: string | null | undefined;
  readonly viewMode?: PerformanceViewMode | undefined;
  readonly reportSubView?: ReportSubView | undefined;
  readonly labelA?: string | undefined;
  readonly labelB?: string | undefined;
  readonly viewportWidth?: number | undefined;
  readonly viewportContentHeight?: number | undefined;
  readonly reverseHighlight?:
    | {
        readonly metric: StatMetric;
        readonly stats: readonly Stat[];
      }
    | null
    | undefined;
  readonly onChangeSide?: ((side: Side) => void) | undefined;
  readonly onChangeViewMode?: ((mode: PerformanceViewMode) => void) | undefined;
  readonly onChangeReportSubView?: ((subView: ReportSubView) => void) | undefined;
  readonly onSelectLoadPoint: (point: LoadPoint) => void;
  readonly onLocateContributor?:
    | ((ref: SampleRef, metric: StatMetric | WindowMetric, query: MetricQuery | null) => void)
    | undefined;
  readonly onSelectMigrationReq?: ((reqId: RequestId, kind: "lost" | "gained") => void) | undefined;
  readonly onJumpToLivePoint?: ((point: LoadPoint) => void) | undefined;
}

function formatAxisTitle(point: LoadPoint | null): string {
  if (!point) return "性能与 AISBench";
  if (point.axis.kind === "closed") return `并发 ${point.axis.concurrency}`;
  if (point.axis.kind === "open") return `到达率 ${point.axis.rate} req/s`;
  if (point.axis.kind === "isolatedSingleReq") return `单请求独占 #${point.axis.sourceReqId + 1}`;
  return `轨迹 ${point.axis.traceKey}`;
}

function formatSignedPct(deltaPct: number): string {
  const abs = Math.abs(deltaPct).toFixed(1);
  if (deltaPct > 0) return `+${abs}%`;
  if (deltaPct < 0) return `−${abs}%`;
  return "0.0%";
}

function buildHeadlineConclusion(params: {
  activeLoadPoint: LoadPoint | null;
  pointA: SweepCurvePoint | null;
  pointB: SweepCurvePoint | null;
  migration: GoodputMigrationSummary | null;
  report: AisBenchPerfReport | null;
}): { readonly main: string; readonly sub: string } {
  const { activeLoadPoint, pointA, pointB, migration, report } = params;
  const prefix = formatAxisTitle(activeLoadPoint);

  if (report?.evidence.kind === "physics") {
    return {
      main: `${prefix}：模型估算 · 无分位与逐事件现场`,
      sub: report.evidence.reason,
    };
  }

  if (report?.evidence.kind === "measured" && report.evidence.detail === "summary") {
    const ttftP95 = report.sampleRows.TTFT.cells.P95.value;
    const tpotP95 = report.sampleRows.TPOT.cells.P95.value;
    return {
      main: `外部 AISBench 汇总导入（${report.tool.sourceKey}）`,
      sub: `TTFT P95 ${ttftP95 !== null ? `${ttftP95.toFixed(1)} ms` : "未采集"} · TPOT P95 ${tpotP95 !== null ? `${tpotP95.toFixed(2)} ms` : "未采集"} · 无逐请求明细`,
    };
  }

  if (pointA && pointB) {
    const outA = pointA.summary.outputTokPerSec;
    const outB = pointB.summary.outputTokPerSec;
    const gpA = pointA.summary.goodputReqPerSec;
    const gpB = pointB.summary.goodputReqPerSec;

    if (outA !== null && outB !== null && outA > 0 && gpA !== null && gpB !== null && gpA > 0) {
      const outPct = ((outB - outA) / outA) * 100;
      const gpPct = ((gpB - gpA) / gpA) * 100;
      const opposite = (outPct > 0 && gpPct < 0) || (outPct < 0 && gpPct > 0);
      const migSuffix = migration
        ? `（${migration.lostReqIds.length} 条流失 / ${migration.gainedReqIds.length} 条新增）`
        : "";
      return {
        main: `${prefix}：输出吞吐 ${formatSignedPct(outPct)}，${opposite ? "但" : ""}联合达标 Goodput ${formatSignedPct(gpPct)}${migSuffix}`,
        sub: `Output ${outA.toFixed(1)} → ${outB.toFixed(1)} tok/s · Goodput ${gpA.toFixed(3)} → ${gpB.toFixed(3)} req/s`,
      };
    }
  }

  const single = pointB ?? pointA;
  if (single && single.summary.outputTokPerSec !== null) {
    const gpText =
      single.summary.goodputReqPerSec !== null
        ? ` · Goodput ${single.summary.goodputReqPerSec.toFixed(3)} req/s`
        : "";
    return {
      main: `${prefix}：输出吞吐 ${single.summary.outputTokPerSec.toFixed(1)} tok/s${gpText}`,
      sub: `TTFT P95 ${single.summary.ttftP95Ms !== null ? `${(single.summary.ttftP95Ms / 1000).toFixed(2)} s` : "—"} · TPOT P95 ${single.summary.tpotP95Ms !== null ? `${single.summary.tpotP95Ms.toFixed(1)} ms` : "—"}`,
    };
  }

  return {
    main: `${prefix}：等待负载仿真或导入 AISBench 报表`,
    sub: "点击曲线点或报表分位单元格可追踪贡献样本与阻塞事件",
  };
}

export function PerformanceStageV25({
  seriesA,
  seriesB = [],
  allAxisSlots,
  slo,
  activeLoadPoint,
  activeSide,
  hasSideB,
  isReportPending = false,
  reportA = null,
  reportB = null,
  importedTelemetryMeta = null,
  migration = null,
  headlineOverride = null,
  viewMode,
  reportSubView,
  labelA = "A 基线",
  labelB = "B 实验",
  viewportWidth = 1280,
  viewportContentHeight = 652,
  reverseHighlight = null,
  onChangeSide,
  onChangeViewMode,
  onChangeReportSubView,
  onSelectLoadPoint,
  onLocateContributor,
  onSelectMigrationReq,
  onJumpToLivePoint,
}: PerformanceStageV25Props) {
  const [internalMode, setInternalMode] = useState<PerformanceViewMode>("curves");
  const [manualSide, setManualSide] = useState<Side | null>(null);
  const [previewQuery, setPreviewQuery] = useState<MetricQuery | null>(null);
  const [selectedQuery, setSelectedQuery] = useState<MetricQuery | null>(null);
  const [contributorIdx, setContributorIdx] = useState<number>(0);
  const [selectedMigrationReqId, setSelectedMigrationReqId] = useState<RequestId | null>(null);

  // Keep uncontrolled side strictly synced whenever activeLoadPoint.side changes (P1-03)
  const loadPointSide = activeLoadPoint?.side ?? null;
  useEffect(() => {
    if (loadPointSide !== null) {
      setManualSide(null);
    }
  }, [loadPointSide]);

  const effectiveSide: Side = activeSide ?? manualSide ?? loadPointSide ?? (reportB !== null ? "B" : "A");

  const effectiveHasSideB = Boolean(hasSideB || seriesB.length > 0 || reportB !== null);

  const mode = viewMode ?? internalMode;
  const setMode = (next: PerformanceViewMode) => {
    setInternalMode(next);
    onChangeViewMode?.(next);
  };

  const activeXValue = activeLoadPoint ? axisNumericValue(activeLoadPoint.axis) : null;

  const matchedPointA = useMemo(() => {
    if (activeXValue === null) return seriesA[0] ?? null;
    return seriesA.find((p) => p.xValue === activeXValue) ?? null;
  }, [seriesA, activeXValue]);

  const matchedPointB = useMemo(() => {
    if (activeXValue === null) return seriesB[0] ?? null;
    return seriesB.find((p) => p.xValue === activeXValue) ?? null;
  }, [seriesB, activeXValue]);

  // Strict side identity: NEVER silently substitute Side A's 64 numbers when Side B is selected & pending (P1-03)
  const activeReport = useMemo(() => {
    return effectiveSide === "B" ? reportB : reportA;
  }, [effectiveSide, reportA, reportB]);

  const reportPendingForSide =
    activeReport === null &&
    (isReportPending ||
      (effectiveSide === "B" && (matchedPointB !== null || activeLoadPoint?.side === "B")) ||
      (effectiveSide === "A" && (matchedPointA !== null || activeLoadPoint?.side === "A")));

  const handleMigrationSelect = (
    reqId: RequestId,
    kind: "lost" | "gained",
    member?: GoodputMigrationAuditMember,
  ) => {
    setSelectedMigrationReqId(reqId);
    if (member?.targetRef && member.targetPointId && member.targetRunId && onLocateContributor) {
      const q: MetricQuery = {
        pointId: member.targetPointId,
        runId: member.targetRunId,
        cell: { scope: "samples", metric: member.primaryMetric, stat: "Avg" },
      };
      onLocateContributor(member.targetRef, member.primaryMetric, q);
      return;
    }
    onSelectMigrationReq?.(reqId, kind);
  };

  const effectiveQuery = previewQuery ?? selectedQuery;
  const activeCellEvidence = useMemo(() => {
    if (!activeReport || !effectiveQuery) return null;
    if (effectiveQuery.runId !== activeReport.runId || effectiveQuery.pointId !== activeReport.pointId) {
      return null;
    }
    return getCellEvidence(activeReport, effectiveQuery);
  }, [activeReport, effectiveQuery]);

  const headline = useMemo(
    () =>
      headlineOverride
        ? { main: headlineOverride, sub: "" }
        : buildHeadlineConclusion({
            activeLoadPoint,
            pointA: matchedPointA,
            pointB: matchedPointB,
            migration,
            report: activeReport,
          }),
    [headlineOverride, activeLoadPoint, matchedPointA, matchedPointB, migration, activeReport],
  );

  return (
    <div data-workbench="v25">
      <div className="wb25-perf-stage" data-testid="wb25-perf-stage">
        {/* Band 1: y=0..72 Headline Conclusion */}
        <header className="wb25-perf-headline" data-testid="wb25-perf-headline">
          <div>
            <h2 className="wb25-perf-headline-text" data-testid="wb25-perf-headline-text">
              {headline.main}
            </h2>
            {headline.sub && (
              <p className="wb25-perf-headline-sub" data-testid="wb25-perf-headline-sub">
                {headline.sub}
              </p>
            )}
          </div>

          {activeLoadPoint?.configKey !== "imported" && (
            <div className="wb25-perf-controls">
              <fieldset className="wb25-perf-seg" aria-label="性能视图切换">
                <button
                  type="button"
                  className="wb25-perf-seg-btn"
                  aria-pressed={mode === "curves"}
                  onClick={() => setMode("curves")}
                  data-testid="wb25-perf-mode-curves"
                >
                  2×2 性能曲线
                </button>
                <button
                  type="button"
                  className="wb25-perf-seg-btn"
                  aria-pressed={mode === "report"}
                  onClick={() => setMode("report")}
                  data-testid="wb25-perf-mode-report"
                >
                  AISBench 报表
                </button>
              </fieldset>
            </div>
          )}
        </header>

        {/* Band 2: y=72..536 2x2 Sweep Plots OR In-place AISBench Report Table */}
        <main className="wb25-perf-main">
          {mode === "curves" ? (
            <SweepQuadPlots
              seriesA={seriesA}
              seriesB={seriesB}
              allAxisSlots={allAxisSlots}
              slo={slo}
              activePointId={activeLoadPoint?.id ?? null}
              activeXValue={activeXValue}
              labelA={labelA}
              labelB={labelB}
              viewportWidth={viewportWidth}
              viewportContentHeight={viewportContentHeight}
              onSelectLoadPoint={onSelectLoadPoint}
              onJumpToLive={onJumpToLivePoint}
            />
          ) : (
            <AisBenchReportTable
              report={activeReport}
              telemetryMeta={importedTelemetryMeta}
              activeSide={effectiveSide}
              hasSideB={effectiveHasSideB}
              isPending={reportPendingForSide}
              activeSubView={reportSubView}
              activeQuery={effectiveQuery}
              reverseHighlight={reverseHighlight}
              onChangeSide={(side) => {
                if (activeSide === undefined) setManualSide(side);
                onChangeSide?.(side);
                setPreviewQuery(null);
                setSelectedQuery(null);
              }}
              onChangeSubView={onChangeReportSubView}
              onPreviewCell={(q) => setPreviewQuery(q)}
              onSelectCell={(q, primary, directJump) => {
                setSelectedQuery(q);
                setPreviewQuery(null);
                setContributorIdx(0);
                if (directJump && primary && onLocateContributor) {
                  onLocateContributor(primary, q.cell.metric, q);
                }
              }}
            />
          )}
        </main>

        {/* Band 3: y=536..652 Selected Load Point Evidence & Migration Strip */}
        <SampleEvidenceStrip
          activeLoadPoint={activeLoadPoint}
          activeEvidence={activeReport?.evidence ?? activeLoadPoint?.evidence ?? null}
          activeCellEvidence={activeCellEvidence}
          activeContributorIndex={contributorIdx}
          migration={migration}
          reportA={reportA}
          reportB={reportB}
          slo={slo}
          selectedMigrationReqId={selectedMigrationReqId}
          onSelectContributorIndex={setContributorIdx}
          onJumpContributor={onLocateContributor}
          onSelectMigrationReq={handleMigrationSelect}
          onJumpToLivePoint={onJumpToLivePoint}
        />
      </div>
    </div>
  );
}
