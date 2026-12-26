import { useMemo, useState } from "react";
import {
  buildGoodputMigrationAuditMembers,
  type GoodputMigrationAuditMember,
} from "../../../../../sim/pareto/a3/aisBenchMetrics";
import type { AisBenchPerfReport, GoodputMigrationSummary } from "../../../../../sim/pareto/a3/aisBenchTypes";
import type { RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import type { Slo } from "../../../../../sim/pareto/a3/workbenchV25Contracts";

export interface GoodputMigrationPanelProps {
  readonly migration: GoodputMigrationSummary;
  readonly reportA?: AisBenchPerfReport | null | undefined;
  readonly reportB?: AisBenchPerfReport | null | undefined;
  readonly slo?: Slo | null | undefined;
  readonly selectedReqId?: RequestId | null | undefined;
  readonly maxChipsPerGroup?: number | undefined;
  readonly initialExpanded?: boolean | undefined;
  readonly onSelectRequest?:
    | ((reqId: RequestId, kind: "lost" | "gained", member?: GoodputMigrationAuditMember) => void)
    | undefined;
}

export function formatRequestLabel(reqId: RequestId): string {
  return `#${String(reqId + 1).padStart(2, "0")}`;
}

export function GoodputMigrationPanel({
  migration,
  reportA = null,
  reportB = null,
  slo = null,
  selectedReqId = null,
  maxChipsPerGroup = 6,
  initialExpanded = false,
  onSelectRequest,
}: GoodputMigrationPanelProps) {
  const [expanded, setExpanded] = useState(initialExpanded);
  const [activeTab, setActiveTab] = useState<"lost" | "gained">(
    migration.lostReqIds.length > 0 ? "lost" : "gained",
  );

  const audit = useMemo(
    () => buildGoodputMigrationAuditMembers({ migration, reportA, reportB, slo }),
    [migration, reportA, reportB, slo],
  );

  const lostPreview = audit.lost.slice(0, maxChipsPerGroup);
  const gainedPreview = audit.gained.slice(0, maxChipsPerGroup);
  const netSign = migration.netDelta > 0 ? "+" : migration.netDelta < 0 ? "−" : "";
  const netAbs = Math.abs(migration.netDelta);

  const hiddenLostCount = Math.max(0, audit.lost.length - lostPreview.length);
  const hiddenGainedCount = Math.max(0, audit.gained.length - gainedPreview.length);
  const hasExpandable = audit.lost.length > 0 || audit.gained.length > 0;
  const activeList = activeTab === "lost" ? audit.lost : audit.gained;

  return (
    <div className="wb25-perf-migration-wrap" data-testid="wb25-goodput-migration">
      <div className="wb25-perf-migration">
        <span className="wb25-perf-legend-item" data-testid="wb25-migration-summary">
          联合达标：{migration.baselinePassedCount} → {migration.candidatePassedCount}（净 {netSign}
          {netAbs}，保留 {migration.retainedReqIds.length}）
        </span>

        {!migration.cohortMatched && (
          <span className="wb25-perf-chip" data-kind="lost">
            样本集不完全配对
          </span>
        )}

        <span className="wb25-perf-legend-item" data-testid="wb25-migration-lost-count">
          流失 A\B：{audit.lost.length} 条
        </span>
        {lostPreview.map((member) => (
          <button
            key={`lost-${member.sourceKey}-${member.targetReqId}`}
            type="button"
            className="wb25-perf-chip"
            data-kind="lost"
            data-active={selectedReqId === member.targetReqId ? "true" : "false"}
            data-testid={`wb25-migration-lost-${member.targetReqId}`}
            title={
              member.violations.length > 0
                ? `${formatRequestLabel(member.targetReqId)} · ${member.violations.map((v) => v.label).join(" · ")}`
                : undefined
            }
            onClick={() => onSelectRequest?.(member.targetReqId, "lost", member)}
            aria-label={`定位流失请求 ${formatRequestLabel(member.targetReqId)}`}
          >
            {formatRequestLabel(member.targetReqId)} 流失
          </button>
        ))}
        {hiddenLostCount > 0 && (
          <button
            type="button"
            className="wb25-perf-link-btn"
            data-testid="wb25-migration-expand-lost"
            aria-expanded={expanded && activeTab === "lost"}
            onClick={() => {
              if (expanded && activeTab === "lost") {
                setExpanded(false);
              } else {
                setActiveTab("lost");
                setExpanded(true);
              }
            }}
          >
            {expanded && activeTab === "lost" ? "收起名单" : `+${hiddenLostCount} 条`}
          </button>
        )}

        <span className="wb25-perf-legend-item" data-testid="wb25-migration-gained-count">
          新增 B\A：{audit.gained.length} 条
        </span>
        {gainedPreview.map((member) => (
          <button
            key={`gained-${member.sourceKey}-${member.targetReqId}`}
            type="button"
            className="wb25-perf-chip"
            data-kind="gained"
            data-active={selectedReqId === member.targetReqId ? "true" : "false"}
            data-testid={`wb25-migration-gained-${member.targetReqId}`}
            title={
              member.violations.length > 0
                ? `${formatRequestLabel(member.targetReqId)} · A 侧越线 ${member.violations.map((v) => v.label).join(" · ")}`
                : undefined
            }
            onClick={() => onSelectRequest?.(member.targetReqId, "gained", member)}
            aria-label={`定位新增达标请求 ${formatRequestLabel(member.targetReqId)}`}
          >
            {formatRequestLabel(member.targetReqId)} 新增
          </button>
        ))}
        {hiddenGainedCount > 0 && (
          <button
            type="button"
            className="wb25-perf-link-btn"
            data-testid="wb25-migration-expand-gained"
            aria-expanded={expanded && activeTab === "gained"}
            onClick={() => {
              if (expanded && activeTab === "gained") {
                setExpanded(false);
              } else {
                setActiveTab("gained");
                setExpanded(true);
              }
            }}
          >
            {expanded && activeTab === "gained" ? "收起名单" : `+${hiddenGainedCount} 条`}
          </button>
        )}

        {hasExpandable && (
          <button
            type="button"
            className="wb25-perf-link-btn"
            data-testid="wb25-migration-toggle-all"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "收起全名单" : `展开全部 ${audit.lost.length} 条流失 / ${audit.gained.length} 条新增`}
          </button>
        )}
      </div>

      {expanded && (
        <section
          className="wb25-perf-migration-drawer"
          data-testid="wb25-migration-audit-list"
          aria-label="Goodput 达标迁移完整审计名单"
        >
          <div className="wb25-perf-migration-drawer-head">
            <div className="wb25-perf-legend-group">
              <button
                type="button"
                className="wb25-perf-seg-btn"
                aria-pressed={activeTab === "lost"}
                data-testid="wb25-migration-tab-lost"
                onClick={() => setActiveTab("lost")}
              >
                流失 A\B（{audit.lost.length} 条）
              </button>
              <button
                type="button"
                className="wb25-perf-seg-btn"
                aria-pressed={activeTab === "gained"}
                data-testid="wb25-migration-tab-gained"
                onClick={() => setActiveTab("gained")}
              >
                新增 B\A（{audit.gained.length} 条）
              </button>
            </div>
            <button type="button" className="wb25-perf-link-btn" onClick={() => setExpanded(false)}>
              关闭
            </button>
          </div>

          <ul className="wb25-perf-migration-rows">
            {activeList.map((member) => {
              const lenLabel =
                member.inputTokens !== null && member.outputTokens !== null
                  ? `(${member.inputTokens}/${member.outputTokens})`
                  : "";
              const violText =
                member.violations.length > 0
                  ? member.violations.map((v) => v.label).join(" · ")
                  : member.kind === "lost"
                    ? `B 侧未达标 · 主定位 ${member.primaryMetric}`
                    : `A 侧未达标 → B 侧转达标 · 主定位 ${member.primaryMetric}`;
              return (
                <li
                  key={`${member.kind}-${member.sourceKey}-${member.targetReqId}`}
                  className="wb25-perf-migration-row"
                >
                  <button
                    type="button"
                    className="wb25-perf-migration-row-btn"
                    data-testid={`wb25-migration-audit-${member.kind}-${member.targetReqId}`}
                    data-active={selectedReqId === member.targetReqId ? "true" : "false"}
                    onClick={() => onSelectRequest?.(member.targetReqId, member.kind, member)}
                  >
                    <span className="wb25-perf-migration-row-id">
                      {formatRequestLabel(member.targetReqId)} {lenLabel}
                    </span>
                    <span className="wb25-perf-migration-row-detail">{violText}</span>
                    <span className="wb25-perf-migration-row-cta">追踪 {member.primaryMetric} →</span>
                  </button>
                </li>
              );
            })}
            {activeList.length === 0 && <li className="wb25-perf-legend-item">当前分类无样本</li>}
          </ul>
        </section>
      )}
    </div>
  );
}
