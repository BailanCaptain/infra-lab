import { useState } from "react";
import { AISBENCH_STATS, STAT_METRICS, WINDOW_METRICS } from "../../../../../sim/pareto/a3/aisBenchMetrics";
import type {
  AisBenchPerfReport,
  Cell,
  MetricQuery,
  Missing,
  SampleRef,
  Stat,
  StatMetric,
  WindowMetric,
} from "../../../../../sim/pareto/a3/aisBenchTypes";
import { getCellEvidence, pickPrimaryContributor } from "../../../../../sim/pareto/a3/metricEvidence";
import type { TelemetryAdapterMetadata } from "../../../../../sim/pareto/a3/telemetryAdapters";
import type { Side } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import { TelemetrySplitStrip } from "../../v2/runtime/TelemetrySplitStrip";

export type ReportSubView = "samples" | "window";

export interface AisBenchReportTableProps {
  readonly report: AisBenchPerfReport | null;
  readonly telemetryMeta?: TelemetryAdapterMetadata | null | undefined;
  readonly activeSide?: Side | undefined;
  readonly hasSideB?: boolean | undefined;
  readonly isPending?: boolean | undefined;
  readonly activeSubView?: ReportSubView | undefined;
  readonly activeQuery?: MetricQuery | null | undefined;
  readonly reverseHighlight?:
    | {
        readonly metric: StatMetric;
        readonly stats: readonly Stat[];
      }
    | null
    | undefined;
  readonly onChangeSide?: ((side: Side) => void) | undefined;
  readonly onChangeSubView?: ((subView: ReportSubView) => void) | undefined;
  readonly onPreviewCell?: ((query: MetricQuery | null) => void) | undefined;
  readonly onSelectCell?:
    | ((query: MetricQuery, primaryContributor: SampleRef | null, directJump: boolean) => void)
    | undefined;
}

const STAT_METRIC_LABELS: Readonly<Record<StatMetric, { readonly title: string; readonly scope: string }>> =
  Object.freeze({
    TTFT: { title: "TTFT", scope: "首词延迟 · 逐请求" },
    TPOT: { title: "TPOT", scope: "首词后每词 · O>1 请求" },
    ITL: { title: "ITL", scope: "相邻输出间隔 · 展平" },
    E2EL: { title: "E2EL", scope: "端到端延迟 · 逐请求" },
    InputTokens: { title: "InputTokens", scope: "输入长度 · 逐请求" },
    OutputTokens: { title: "OutputTokens", scope: "输出长度 · 逐请求" },
    OutputTokenThroughput: { title: "OutputTokenThroughput", scope: "单请求输出速率 · 派生" },
    PrefillTokenThroughput: { title: "PrefillTokenThroughput", scope: "单请求预填充速率 · 派生" },
  });

const WINDOW_METRIC_LABELS: Readonly<
  Record<WindowMetric, { readonly title: string; readonly denominator: string }>
> = Object.freeze({
  Goodput: { title: "Goodput（联合达标吞吐）", denominator: "联合达标条数 / 窗口时长 T" },
  OutputTokenThroughput: { title: "OutputTokenThroughput（整窗）", denominator: "成功请求 ΣO / T" },
  TotalTokenThroughput: { title: "TotalTokenThroughput（整窗）", denominator: "成功请求 Σ(I+O) / T" },
  InputTokenThroughput: { title: "InputTokenThroughput（整窗）", denominator: "成功请求 ΣI / T" },
  RequestThroughput: { title: "RequestThroughput（整窗）", denominator: "成功条数 |S| / T" },
  PrefillTokenThroughput: {
    title: "PrefillTokenThroughput（整窗）",
    denominator: "独立计算器契约（非输入吞吐）",
  },
  Success: { title: "Success（成功请求）", denominator: "互斥状态计数" },
  SuccessRate: { title: "SuccessRate（成功率）", denominator: "成功条数 / 总请求数" },
  Truncation: { title: "Truncation（截断请求）", denominator: "成功且 finish_reason=length" },
  TruncationRate: { title: "TruncationRate（截断率）", denominator: "截断条数 / 已知 finish_reason 条数" },
  Preemptions: { title: "Preemptions（抢占事件）", denominator: "抢占事件求和" },
  PreemptedRequests: { title: "PreemptedRequests（受影响请求）", denominator: "发生抢占的去重请求数" },
  Failed: { title: "Failed（失败请求）", denominator: "互斥状态计数" },
  Timeout: { title: "Timeout（超时请求）", denominator: "互斥状态计数" },
  Unfinished: { title: "Unfinished（未完成请求）", denominator: "窗口末未结束请求" },
  TotalInputTokens: { title: "TotalInputTokens", denominator: "成功请求输入 token 总和" },
  TotalGeneratedTokens: { title: "TotalGeneratedTokens", denominator: "成功请求输出 token 总和" },
  Duration: { title: "Duration（窗口时长）", denominator: "最早实际发送至最晚结束" },
  MeanConcurrency: { title: "MeanConcurrency（实际并发）", denominator: "在途时间交集求和 / T" },
});

const MISSING_LABELS: Readonly<Record<Missing, string>> = Object.freeze({
  "not-collected": "未采集",
  "not-applicable": "不适用",
  empty: "无样本",
  incompatible: "口径冲突",
  "insufficient-detail": "明细不足",
  "unverified-clock": "时钟未校准",
  "zero-window": "零窗口",
});

function formatCellValue(cell: Cell, unit: string): string {
  if (cell.value === null) {
    return cell.missing ? MISSING_LABELS[cell.missing] : "—";
  }
  const v = cell.value;
  if (unit === "ratio") return `${(v * 100).toFixed(1)}%`;
  if (unit === "req" || unit === "event" || unit === "token") {
    return Number.isInteger(v) ? String(v) : v.toFixed(1);
  }
  if (unit === "req/s") return v.toFixed(3);
  if (Math.abs(v) >= 1000) return v.toFixed(1);
  if (Math.abs(v) >= 10) return v.toFixed(2);
  return v.toFixed(3);
}

function isSameQuery(a: MetricQuery | null | undefined, b: MetricQuery): boolean {
  if (!a) return false;
  return (
    a.pointId === b.pointId &&
    a.runId === b.runId &&
    a.cell.scope === b.cell.scope &&
    a.cell.metric === b.cell.metric &&
    a.cell.stat === b.cell.stat
  );
}

export function AisBenchReportTable({
  report,
  telemetryMeta = null,
  activeSide = "B",
  hasSideB = false,
  isPending = false,
  activeSubView,
  activeQuery = null,
  reverseHighlight = null,
  onChangeSide,
  onChangeSubView,
  onPreviewCell,
  onSelectCell,
}: AisBenchReportTableProps) {
  const [internalSubView, setInternalSubView] = useState<ReportSubView>("samples");
  const subView = activeSubView ?? internalSubView;

  const setSubView = (next: ReportSubView) => {
    setInternalSubView(next);
    onChangeSubView?.(next);
  };

  if (!report) {
    const sideName = activeSide === "B" ? "B 实验" : "A 基线";
    return (
      <div className="wb25-ais-wrap" data-testid="wb25-ais-report-empty" data-side={activeSide}>
        {hasSideB && onChangeSide && (
          <div className="wb25-ais-meta">
            <div className="wb25-ais-meta-facts">
              <span>当前侧：{sideName}</span>
            </div>
            <div className="wb25-perf-controls">
              <fieldset className="wb25-perf-seg" aria-label="报表侧别切换">
                <button
                  type="button"
                  className="wb25-perf-seg-btn"
                  aria-pressed={activeSide === "A"}
                  onClick={() => onChangeSide("A")}
                  data-testid="wb25-ais-side-A"
                >
                  A 基线
                </button>
                <button
                  type="button"
                  className="wb25-perf-seg-btn"
                  aria-pressed={activeSide === "B"}
                  onClick={() => onChangeSide("B")}
                  data-testid="wb25-ais-side-B"
                >
                  B 实验
                </button>
              </fieldset>
            </div>
          </div>
        )}
        <div className="wb25-ais-banner" data-testid="wb25-ais-pending-banner">
          {isPending
            ? `正在生成 ${sideName} 侧 AISBench 报表…`
            : `当前负载点尚无 ${sideName} 侧 AISBench 报表，请先选择已计算的负载档。`}
        </div>
      </div>
    );
  }

  const isPhysics = report.evidence.kind === "physics";
  const isSummaryOnly = report.evidence.kind === "measured" && report.evidence.detail === "summary";
  const isBlocked = report.evidence.kind === "blocked" || report.evidence.kind === "unsupported";

  const durationSecText =
    report.window.durationMs !== null ? `${(report.window.durationMs / 1000).toFixed(3)} s` : "—";

  const handleCellClick = (query: MetricQuery, isQuantileCell: boolean) => {
    const ev = getCellEvidence(report, query);
    const primary = pickPrimaryContributor(ev.links);
    // §5.3 Rule 2: clicking a quantile jumps directly via highest-weight contributor;
    // Avg, tied extremes, or window totals list members first before jumping.
    const isTiedExtreme =
      query.cell.scope === "samples" &&
      (query.cell.stat === "Min" || query.cell.stat === "Max") &&
      (ev.links?.contributors.length ?? 0) > 1;
    const directJump =
      ev.canLocateLive &&
      isQuantileCell &&
      !isTiedExtreme &&
      primary !== null &&
      query.cell.scope === "samples";
    onSelectCell?.(query, primary, directJump);
  };

  return (
    <div className="wb25-ais-wrap" data-testid="wb25-ais-report-table">
      <div className="wb25-ais-meta">
        <div className="wb25-ais-meta-facts">
          <span>
            工具：{report.tool.name} {report.tool.version} ({report.tool.calculator})
          </span>
          <span>阶段：{report.stage}</span>
          <span>
            窗口：{report.window.kind} · {durationSecText}
          </span>
          <span>边界：{report.boundary}</span>
          <span>分位：{report.quantile}</span>
          {report.requestCount !== null && <span>请求 N={report.requestCount}</span>}
          {report.itlIntervalCount !== null && (
            <span>
              ITL 间隔={report.itlIntervalCount}（{report.itlRequestCount ?? "—"} 请求）
            </span>
          )}
        </div>

        <div className="wb25-perf-controls">
          {hasSideB && onChangeSide && (
            <fieldset className="wb25-perf-seg" aria-label="报表侧别切换">
              <button
                type="button"
                className="wb25-perf-seg-btn"
                aria-pressed={activeSide === "A"}
                onClick={() => onChangeSide("A")}
                data-testid="wb25-ais-side-A"
              >
                A 基线
              </button>
              <button
                type="button"
                className="wb25-perf-seg-btn"
                aria-pressed={activeSide === "B"}
                onClick={() => onChangeSide("B")}
                data-testid="wb25-ais-side-B"
              >
                B 实验
              </button>
            </fieldset>
          )}

          <fieldset className="wb25-perf-seg" aria-label="报表视图切换">
            <button
              type="button"
              className="wb25-perf-seg-btn"
              aria-pressed={subView === "samples"}
              onClick={() => setSubView("samples")}
              data-testid="wb25-ais-tab-samples"
            >
              分布统计 (8×8)
            </button>
            <button
              type="button"
              className="wb25-perf-seg-btn"
              aria-pressed={subView === "window"}
              onClick={() => setSubView("window")}
              data-testid="wb25-ais-tab-window"
            >
              整窗汇总 (19)
            </button>
          </fieldset>
        </div>
      </div>

      {isPhysics && (
        <div className="wb25-ais-banner" data-testid="wb25-ais-physics-notice">
          [模型估算 · 无分位与逐事件现场] 当前点为物理模型估算（
          {report.evidence.kind === "physics" ? report.evidence.reason : ""}），不生成假 P95/P99
          分位或硬件事件跳转。
        </div>
      )}

      {isSummaryOnly && (
        <div className="wb25-ais-banner" data-testid="wb25-ais-summary-notice">
          [仅汇总导入 · 无逐请求明细] 来源：{report.tool.sourceKey}。保留原始统计口径与
          N，已禁用跳转运行现场。
        </div>
      )}

      {report.evidence.kind === "measured" && telemetryMeta && (
        <TelemetrySplitStrip meta={telemetryMeta} boundary={report.boundary} />
      )}

      {isBlocked && (
        <div className="wb25-ais-banner" data-testid="wb25-ais-blocked-notice">
          [不可仿真] 当前配置存在阻断条件，无性能统计报表。
        </div>
      )}

      <div className="wb25-ais-scroll">
        {subView === "samples" ? (
          <table className="wb25-ais-table" data-testid="wb25-ais-samples-grid">
            <thead>
              <tr>
                <th style={{ width: 216 }}>指标与作用域</th>
                <th style={{ width: 64 }}>单位</th>
                <th style={{ width: 72 }}>N</th>
                {AISBENCH_STATS.map((stat) => (
                  <th key={stat} style={{ width: 110 }}>
                    {stat}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {STAT_METRICS.map((metric) => {
                const row = report.sampleRows[metric];
                const meta = STAT_METRIC_LABELS[metric];
                const nText =
                  metric === "ITL"
                    ? row.sampleCount !== null
                      ? `${row.sampleCount} (${row.requestCount ?? "—"}r)`
                      : row.sourceN !== null
                        ? `${row.sourceN}*`
                        : "—"
                    : row.sampleCount !== null
                      ? String(row.sampleCount)
                      : row.sourceN !== null
                        ? String(row.sourceN)
                        : "—";

                return (
                  <tr key={metric} data-testid={`wb25-ais-row-${metric}`}>
                    <td>
                      <span className="wb25-ais-metric-name">{meta.title}</span>
                      <span className="wb25-ais-metric-sub">{meta.scope}</span>
                    </td>
                    <td>{row.unit}</td>
                    <td data-testid={`wb25-ais-n-${metric}`}>{nText}</td>
                    {AISBENCH_STATS.map((stat) => {
                      const cell = row.cells[stat];
                      const query: MetricQuery = {
                        pointId: report.pointId,
                        runId: report.runId,
                        cell: { scope: "samples", metric, stat },
                      };
                      const isQuantile = stat !== "Avg" && stat !== "Min" && stat !== "Max";
                      const isActive = isSameQuery(activeQuery, query);
                      const isRevHit =
                        reverseHighlight?.metric === metric && reverseHighlight.stats.includes(stat);

                      return (
                        <td key={stat}>
                          {cell.value === null ? (
                            <span
                              className="wb25-ais-cell-missing"
                              data-testid={`wb25-ais-cell-${metric}-${stat}`}
                            >
                              {formatCellValue(cell, row.unit)}
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="wb25-ais-cell-btn"
                              data-testid={`wb25-ais-cell-${metric}-${stat}`}
                              data-active={isActive || isRevHit ? "true" : "false"}
                              data-reverse-hit={isRevHit ? "true" : "false"}
                              onMouseEnter={() => onPreviewCell?.(query)}
                              onFocus={() => onPreviewCell?.(query)}
                              onClick={() => handleCellClick(query, isQuantile)}
                              aria-label={`${meta.title} ${stat} ${formatCellValue(cell, row.unit)} ${row.unit}`}
                            >
                              {formatCellValue(cell, row.unit)}
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="wb25-ais-table" data-testid="wb25-ais-window-grid">
            <thead>
              <tr>
                <th style={{ width: 260 }}>整窗汇总指标</th>
                <th style={{ width: 140 }}>值</th>
                <th style={{ width: 260 }}>分母与口径</th>
                <th style={{ width: 120 }}>来源</th>
                <th>重复运行分布（跨 run）</th>
              </tr>
            </thead>
            <tbody>
              {WINDOW_METRICS.map((metric) => {
                const row = report.totals[metric];
                const meta = WINDOW_METRIC_LABELS[metric];
                const query: MetricQuery = {
                  pointId: report.pointId,
                  runId: report.runId,
                  cell: { scope: "window", metric, stat: "value" },
                };
                const isActive = isSameQuery(activeQuery, query);
                const originLabel =
                  row.scalar.origin === "simulated"
                    ? "仿真"
                    : row.scalar.origin === "imported"
                      ? "导入"
                      : row.scalar.origin === "derived"
                        ? "派生"
                        : "—";

                const repText = row.repetitions
                  ? `N=${row.repetitions.sampleCount ?? 0} run · P50 ${formatCellValue(row.repetitions.cells.P50, row.unit)} · P95 ${formatCellValue(row.repetitions.cells.P95, row.unit)}`
                  : "单次运行（无重复分位）";

                return (
                  <tr key={metric} data-testid={`wb25-ais-win-row-${metric}`}>
                    <td>
                      <span className="wb25-ais-metric-name">{meta.title}</span>
                    </td>
                    <td>
                      {row.scalar.value === null ? (
                        <span className="wb25-ais-cell-missing" data-testid={`wb25-ais-win-val-${metric}`}>
                          {formatCellValue(row.scalar, row.unit)}
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="wb25-ais-cell-btn"
                          data-testid={`wb25-ais-win-val-${metric}`}
                          data-active={isActive ? "true" : "false"}
                          onMouseEnter={() => onPreviewCell?.(query)}
                          onFocus={() => onPreviewCell?.(query)}
                          onClick={() => handleCellClick(query, false)}
                        >
                          {formatCellValue(row.scalar, row.unit)} {row.unit === "ratio" ? "" : row.unit}
                        </button>
                      )}
                    </td>
                    <td style={{ textAlign: "left", fontFamily: "var(--font-sans)" }}>{meta.denominator}</td>
                    <td>{originLabel}</td>
                    <td data-testid={`wb25-ais-win-rep-${metric}`}>{repText}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
