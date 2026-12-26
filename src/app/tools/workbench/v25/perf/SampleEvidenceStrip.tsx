import { useState } from "react";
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
import type { CellEvidenceResult } from "../../../../../sim/pareto/a3/metricEvidence";
import type { RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import type { Evidence, LoadPoint, Slo } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import { formatRequestLabel, GoodputMigrationPanel } from "./GoodputMigrationPanel";

export interface SampleEvidenceStripProps {
  readonly activeLoadPoint: LoadPoint | null;
  readonly activeEvidence: Evidence | null;
  readonly activeCellEvidence: CellEvidenceResult | null;
  readonly activeContributorIndex: number;
  readonly migration: GoodputMigrationSummary | null;
  readonly reportA?: AisBenchPerfReport | null | undefined;
  readonly reportB?: AisBenchPerfReport | null | undefined;
  readonly slo?: Slo | null | undefined;
  readonly selectedMigrationReqId?: RequestId | null | undefined;
  readonly onSelectContributorIndex?: ((index: number) => void) | undefined;
  readonly onJumpContributor?:
    | ((ref: SampleRef, metric: StatMetric | WindowMetric, query: MetricQuery | null) => void)
    | undefined;
  readonly onSelectMigrationReq?:
    | ((reqId: RequestId, kind: "lost" | "gained", member?: GoodputMigrationAuditMember) => void)
    | undefined;
  readonly onJumpToLivePoint?: ((point: LoadPoint) => void) | undefined;
}

function formatWeight(weight: number): string {
  return `${Math.round(weight * 1000) / 1000}`;
}

function formatMetricValue(val: number): string {
  if (Math.abs(val) >= 1000) return val.toFixed(1);
  if (Math.abs(val) >= 10) return val.toFixed(2);
  return val.toFixed(3);
}

function resolveDisabledReason(evidence: Evidence | null, cellEv: CellEvidenceResult | null): string | null {
  if (cellEv && !cellEv.canLocateLive) {
    return cellEv.disabledReason ?? "无逐样本事件明细";
  }
  if (!evidence) return "请先选择负载点";
  if (evidence.kind === "physics") return "模型估算 · 无分位与逐事件现场";
  if (evidence.kind === "interpolation") return "插值估算 · 无逐事件现场";
  if (evidence.kind === "blocked" || evidence.kind === "unsupported") return "当前配置不可仿真";
  if (evidence.kind === "measured" && evidence.detail === "summary") {
    return "仅汇总导入 · 禁用跳转运行现场";
  }
  return null;
}

function formatHumanPointTitle(point: LoadPoint): string {
  const sideLabel = point.side === "B" ? "B 实验" : "A 基线";
  let axisText: string;
  if (point.axis.kind === "closed") {
    axisText = `闭环并发 C = ${point.axis.concurrency}`;
  } else if (point.axis.kind === "open") {
    axisText = `开环到达率 λ = ${point.axis.rate} req/s`;
  } else if (point.axis.kind === "isolatedSingleReq") {
    axisText = `单请求独占 #${point.axis.sourceReqId + 1}`;
  } else {
    axisText = `轨迹 ${point.axis.traceKey}`;
  }

  const sampleText =
    point.n !== null
      ? point.tier === "preview"
        ? `${point.n} 条预览样本`
        : `${point.n} 条全量样本`
      : point.tier === "preview"
        ? "预览档"
        : "全量档";

  let evidenceText: string;
  if (point.evidence.kind === "sim") {
    evidenceText = point.evidence.conditional ? "条件仿真" : "确定性仿真";
  } else if (point.evidence.kind === "physics") {
    evidenceText = "模型估算 · 无分位与逐事件现场";
  } else if (point.evidence.kind === "measured") {
    evidenceText = point.evidence.detail === "summary" ? "仅汇总导入 · 无逐事件现场" : "实测明细导入";
  } else {
    evidenceText = "不可仿真";
  }

  return `当前选点：${sideLabel} · ${axisText} · ${sampleText}（${evidenceText}）`;
}

export function SampleEvidenceStrip({
  activeLoadPoint,
  activeEvidence,
  activeCellEvidence,
  activeContributorIndex,
  migration,
  reportA = null,
  reportB = null,
  slo = null,
  selectedMigrationReqId = null,
  onSelectContributorIndex,
  onJumpContributor,
  onSelectMigrationReq,
}: SampleEvidenceStripProps) {
  const [copiedId, setCopiedId] = useState(false);

  const evidence = activeEvidence ?? activeLoadPoint?.evidence ?? null;
  const disabledReason = resolveDisabledReason(evidence, activeCellEvidence);

  const contributors = activeCellEvidence?.page?.contributors ?? [];
  const safeIdx =
    contributors.length > 0 ? Math.min(Math.max(0, activeContributorIndex), contributors.length - 1) : 0;
  const activeContributor = contributors[safeIdx] ?? null;

  const cellMetric: StatMetric | WindowMetric | null = activeCellEvidence
    ? activeCellEvidence.query.cell.metric
    : null;
  const cellStat: Stat | "value" | null = activeCellEvidence ? activeCellEvidence.query.cell.stat : null;

  const canJumpContributor =
    disabledReason === null &&
    activeContributor !== null &&
    cellMetric !== null &&
    onJumpContributor !== undefined;

  const handleCopyPointId = () => {
    if (!activeLoadPoint) return;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(activeLoadPoint.id);
    }
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 1500);
  };

  return (
    <section
      className="wb25-perf-evidence"
      aria-label="当前点样本证据与迁移审计"
      data-testid="wb25-sample-evidence-strip"
    >
      <div className="wb25-perf-evidence-body">
        {activeCellEvidence && cellMetric && cellStat ? (
          <>
            <div className="wb25-perf-evidence-head">
              <div className="wb25-perf-evidence-title" data-testid="wb25-evidence-cell-title">
                {cellMetric} · {cellStat}
                {activeCellEvidence.cell.value !== null
                  ? ` = ${formatMetricValue(activeCellEvidence.cell.value)}`
                  : `（${activeCellEvidence.cell.missing ?? "缺失"}）`}
                {activeCellEvidence.page && (
                  <span>
                    {" "}
                    · 贡献样本 {activeCellEvidence.page.totalContributors} · 同值{" "}
                    {activeCellEvidence.page.totalTied} · 严格超分位{" "}
                    {activeCellEvidence.page.totalAboveThreshold}
                  </span>
                )}
              </div>

              {canJumpContributor && activeContributor && cellMetric && (
                <button
                  type="button"
                  className="wb25-perf-link-btn"
                  data-testid="wb25-jump-contributor-link"
                  onClick={() => onJumpContributor(activeContributor, cellMetric, activeCellEvidence.query)}
                >
                  追踪{" "}
                  {activeContributor.reqId !== null
                    ? formatRequestLabel(activeContributor.reqId)
                    : activeContributor.runId}{" "}
                  →
                </button>
              )}
            </div>

            <div className="wb25-perf-chips" data-testid="wb25-evidence-contributors">
              {contributors.slice(0, 8).map((ref, idx) => (
                <button
                  key={`${ref.runId}-${ref.reqId ?? "run"}-${ref.sourceKey ?? ""}-${ref.intervalIndex ?? "req"}-${ref.eventId ?? ""}-${ref.value}`}
                  type="button"
                  className="wb25-perf-chip"
                  data-active={idx === safeIdx ? "true" : "false"}
                  data-testid={`wb25-contributor-chip-${idx}`}
                  onClick={() => {
                    onSelectContributorIndex?.(idx);
                    if (disabledReason === null && onJumpContributor && cellMetric) {
                      onJumpContributor(ref, cellMetric, activeCellEvidence.query);
                    }
                  }}
                >
                  <span>
                    {contributors.length === 2 ? `贡献 ${idx + 1}/2：` : ""}
                    {ref.reqId !== null ? formatRequestLabel(ref.reqId) : ref.runId}
                    {ref.intervalIndex !== null ? ` · 间隔 #${ref.intervalIndex}` : ""}
                  </span>
                  <span>值 {formatMetricValue(ref.value)}</span>
                  <span>权重 {formatWeight(ref.weight)}</span>
                </button>
              ))}
              {disabledReason && (
                <span className="wb25-perf-legend-item" data-testid="wb25-evidence-disabled-reason">
                  不可跳转：{disabledReason}
                </span>
              )}
            </div>
          </>
        ) : (
          <div className="wb25-perf-evidence-head">
            <div className="wb25-perf-evidence-title" data-testid="wb25-evidence-point-title">
              {activeLoadPoint
                ? formatHumanPointTitle(activeLoadPoint)
                : "点击任意曲线点或报表单元格查看贡献样本"}
            </div>
            <div className="wb25-perf-legend-group">
              {disabledReason && (
                <span className="wb25-perf-legend-item" data-testid="wb25-evidence-disabled-reason">
                  不可跳转：{disabledReason}
                </span>
              )}
              {activeLoadPoint && (
                <button
                  type="button"
                  className="wb25-perf-link-btn"
                  data-testid="wb25-copy-point-id"
                  title={`复制内部点 ID：${activeLoadPoint.id}`}
                  aria-label="复制点 ID"
                  onClick={handleCopyPointId}
                >
                  {copiedId ? "已复制点 ID" : "复制点 ID"}
                </button>
              )}
            </div>
          </div>
        )}

        {migration && (
          <GoodputMigrationPanel
            migration={migration}
            reportA={reportA}
            reportB={reportB}
            slo={slo}
            selectedReqId={selectedMigrationReqId}
            onSelectRequest={onSelectMigrationReq}
          />
        )}
      </div>
    </section>
  );
}
