import { ChevronLeft, SlidersHorizontal } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { Link } from "react-router";
import type { PoolRole, RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import type { Side, Stage } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import type { ToolsBackTarget } from "../../../workbenchHandoffStore";
import type { PerformanceViewMode } from "../perf";
import type { PerfAxisKindV25, PerfWorkloadPresetV25 } from "./urlCodecV25";

export interface WorkbenchBarProps {
  readonly backTarget?: ToolsBackTarget;
  readonly stage: Stage;
  readonly side: Side;
  readonly hasSideB: boolean;
  readonly modelShortLabel: string;
  readonly topologySummary: string;
  readonly isPdTopology: boolean;
  readonly selectedPool: PoolRole;
  readonly liveMode: "fleet" | "follow" | "isolatedCompare";
  readonly focusedReqId: RequestId | null;
  readonly totalRequests: number;
  readonly liveTabDisabled?: boolean;
  readonly liveTabDisabledReason?: string | null;
  readonly isConditionalSim?: boolean;
  readonly perfAxisKind: PerfAxisKindV25;
  readonly perfWorkloadPreset: PerfWorkloadPresetV25;
  readonly perfViewMode: PerformanceViewMode;
  readonly settingsOpen: boolean;
  readonly paramsButtonRef?: React.RefObject<HTMLButtonElement | null>;
  readonly onSelectStage: (stage: Stage) => void;
  readonly onSelectSide: (side: Side) => void;
  readonly onRevertB: () => void;
  readonly onPromoteBToBaseline: () => void;
  readonly onSelectPool: (pool: PoolRole) => void;
  readonly onChangeLiveMode: (mode: "fleet" | "follow" | "isolatedCompare") => void;
  readonly onSearchRequest: (reqId: RequestId | null) => void;
  readonly onChangePerfAxisKind: (axis: PerfAxisKindV25) => void;
  readonly onChangePerfWorkloadPreset: (preset: PerfWorkloadPresetV25) => void;
  readonly onChangePerfViewMode: (view: PerformanceViewMode) => void;
  readonly onOpenSettings: () => void;
}

const STAGE_TABS: readonly { readonly id: Stage; readonly label: string }[] = [
  { id: "deploy", label: "01 物理部署" },
  { id: "live", label: "02 运行与性能" },
];

export function WorkbenchBar({
  backTarget,
  stage,
  side,
  hasSideB,
  modelShortLabel,
  topologySummary,
  isPdTopology,
  selectedPool,
  liveMode,
  focusedReqId,
  totalRequests,
  liveTabDisabled = false,
  liveTabDisabledReason = null,
  isConditionalSim = false,
  perfAxisKind,
  perfWorkloadPreset,
  perfViewMode,
  settingsOpen,
  paramsButtonRef,
  onSelectStage,
  onSelectSide,
  onRevertB,
  onPromoteBToBaseline,
  onSelectPool,
  onChangeLiveMode,
  onSearchRequest,
  onChangePerfAxisKind,
  onChangePerfWorkloadPreset,
  onChangePerfViewMode,
  onOpenSettings,
}: WorkbenchBarProps): React.ReactElement {
  const [reqQuery, setReqQuery] = useState<string>("");

  const handleReqSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = reqQuery.trim().replace(/^#/, "");
    if (!cleaned) {
      onSearchRequest(null);
      return;
    }
    const oneBased = Number.parseInt(cleaned, 10);
    if (Number.isSafeInteger(oneBased) && oneBased >= 1) {
      const clamped = totalRequests > 0 ? Math.min(totalRequests, oneBased) : oneBased;
      onSearchRequest(clamped - 1);
      setReqQuery("");
    }
  };

  return (
    <header className="wb25-bar" data-testid="wb25-workbench-bar">
      <div className="wb25-bar-inner">
        {backTarget?.fromPage && (
          <Link
            className="wb25-bar-model-btn"
            to={{ pathname: backTarget.pathname, hash: backTarget.hash }}
            aria-label="返回章节"
            title={`返回 ${backTarget.fromPage}`}
            data-testid="wb2-back-to-wiki"
            style={{ textDecoration: "none", gap: 4 }}
          >
            <ChevronLeft size={14} />
            <span>返回章节</span>
          </Link>
        )}
        {/* 1. Model short badge (opens SettingsDrawer for full revision & config) */}
        <button
          type="button"
          className="wb25-bar-model-btn"
          data-testid="wb25-model-badge"
          title="点击打开模型与参数抽屉"
          onClick={onOpenSettings}
        >
          <span className="wb25-bar-model-name">{modelShortLabel}</span>
        </button>

        <nav className="wb25-stage-tabs" aria-label="工作台视图" data-testid="wb25-stage-tabs">
          {STAGE_TABS.map((tab) => {
            const active = stage === tab.id || (stage === "perf" && tab.id === "live");
            const disabled = tab.id === "live" && liveTabDisabled;
            return (
              <button
                key={tab.id}
                type="button"
                className={`wb25-stage-tab is-${tab.id}${active ? " is-active" : ""}`}
                disabled={disabled}
                title={disabled && liveTabDisabledReason ? liveTabDisabledReason : undefined}
                aria-current={active ? "page" : undefined}
                data-testid={`wb25-tab-${tab.id}`}
                onClick={() => onSelectStage(tab.id)}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
        {stage !== "deploy" && (
          <button
            type="button"
            className="wb25-quiet-btn"
            data-testid="wb25-tab-perf"
            onClick={() => onSelectStage(stage === "perf" ? "live" : "perf")}
            disabled={stage === "perf" && liveTabDisabled}
          >
            {stage === "perf" ? "返回运行" : "展开完整压测表"}
          </button>
        )}

        {isConditionalSim && (
          <span
            className="wb25-conditional-tag wb25-mono"
            data-testid="wb25-conditional-sim-badge"
            title="已确认紧预算风险假设，按点估可用 KV 块执行条件仿真"
          >
            条件仿真
          </span>
        )}

        <div className="wb25-bar-spacer" aria-hidden="true" />

        {/* 3. Contextual local controls for the active stage */}
        <div className="wb25-bar-context" data-testid="wb25-bar-context">
          {stage === "deploy" &&
            (isPdTopology ? (
              <fieldset className="wb25-seg" aria-label="P/D 本地 HBM 池切换">
                <button
                  type="button"
                  className="wb25-seg-btn"
                  aria-pressed={selectedPool === "prefill"}
                  data-testid="wb25-pool-prefill"
                  onClick={() => onSelectPool("prefill")}
                >
                  P 池
                </button>
                <button
                  type="button"
                  className="wb25-seg-btn"
                  aria-pressed={selectedPool === "decode"}
                  data-testid="wb25-pool-decode"
                  onClick={() => onSelectPool("decode")}
                >
                  D 池
                </button>
              </fieldset>
            ) : (
              <span className="wb25-bar-topo-tag wb25-mono" data-testid="wb25-bar-topo-tag">
                {topologySummary}
              </span>
            ))}

          {stage === "live" && (
            <div className="wb25-bar-live-tools">
              <fieldset className="wb25-seg" aria-label="请求视角切换">
                <button
                  type="button"
                  className="wb25-seg-btn"
                  aria-pressed={liveMode === "fleet"}
                  data-testid="wb25-mode-fleet"
                  onClick={() => onChangeLiveMode("fleet")}
                >
                  N Reqs
                </button>
                <button
                  type="button"
                  className="wb25-seg-btn"
                  aria-pressed={liveMode === "follow"}
                  data-testid="wb25-mode-follow"
                  onClick={() => onChangeLiveMode("follow")}
                >
                  1 Req
                </button>
                {(liveMode !== "fleet" || focusedReqId !== null) && (
                  <button
                    type="button"
                    className="wb25-seg-btn"
                    aria-pressed={liveMode === "isolatedCompare"}
                    data-testid="wb25-mode-isolated"
                    onClick={() =>
                      onChangeLiveMode(liveMode === "isolatedCompare" ? "follow" : "isolatedCompare")
                    }
                  >
                    独占对照
                  </button>
                )}
              </fieldset>

              <form className="wb25-req-search" onSubmit={handleReqSubmit}>
                <input
                  type="text"
                  inputMode="numeric"
                  className="wb25-req-input wb25-mono"
                  aria-label="按请求编号搜索"
                  data-testid="wb25-req-search-input"
                  placeholder={
                    focusedReqId !== null ? `#${String(focusedReqId + 1).padStart(2, "0")}` : "#17"
                  }
                  value={reqQuery}
                  onChange={(e) => setReqQuery(e.target.value)}
                />
              </form>
            </div>
          )}

          {stage === "perf" && (
            <div className="wb25-bar-perf-tools">
              <select
                className="wb25-select"
                aria-label="负载轴类型"
                data-testid="wb25-perf-axis-select"
                value={perfAxisKind}
                onChange={(e) => onChangePerfAxisKind(e.target.value as PerfAxisKindV25)}
              >
                <option value="closed">闭环并发 C</option>
                <option value="open">开环到达率 λ</option>
                <option value="trace">固定轨迹</option>
              </select>

              {perfAxisKind !== "trace" && (
                <button
                  type="button"
                  className="wb25-quiet-btn wb25-mono"
                  data-testid="wb25-perf-workload-toggle"
                  onClick={() =>
                    onChangePerfWorkloadPreset(perfWorkloadPreset === "sweep144" ? "trace36" : "sweep144")
                  }
                >
                  {perfWorkloadPreset === "sweep144" ? "144条" : "36条"}
                </button>
              )}

              <fieldset className="wb25-seg" aria-label="性能视图模式">
                <button
                  type="button"
                  className="wb25-seg-btn"
                  aria-pressed={perfViewMode === "curves"}
                  data-testid="wb25-bar-perf-curves"
                  onClick={() => onChangePerfViewMode("curves")}
                >
                  曲线
                </button>
                <button
                  type="button"
                  className="wb25-seg-btn"
                  aria-pressed={perfViewMode === "report"}
                  data-testid="wb25-bar-perf-report"
                  onClick={() => onChangePerfViewMode("report")}
                >
                  报表
                </button>
              </fieldset>
            </div>
          )}
        </div>

        {/* 4. A / B Experiment side controls (A: dashed circle, B: solid square) */}
        <div className="wb25-bar-ab" data-testid="wb25-ab-controls">
          {hasSideB ? (
            <>
              <fieldset className="wb25-seg" aria-label="A/B 实验侧切换" data-testid="wb25-ab-switch">
                <button
                  type="button"
                  className="wb25-seg-btn wb25-ab-btn"
                  aria-pressed={side === "A"}
                  data-testid="wb25-side-a"
                  onClick={() => onSelectSide("A")}
                >
                  <svg
                    className="wb25-ab-glyph"
                    width="16"
                    height="10"
                    viewBox="0 0 16 10"
                    aria-hidden="true"
                  >
                    <line
                      x1="0"
                      y1="5"
                      x2="16"
                      y2="5"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeDasharray="4 2"
                    />
                    <circle
                      cx="8"
                      cy="5"
                      r="2.5"
                      fill="var(--color-canvas)"
                      stroke="currentColor"
                      strokeWidth="1.5"
                    />
                  </svg>
                  A
                </button>
                <button
                  type="button"
                  className="wb25-seg-btn wb25-ab-btn"
                  aria-pressed={side === "B"}
                  data-testid="wb25-side-b"
                  onClick={() => onSelectSide("B")}
                >
                  <svg
                    className="wb25-ab-glyph"
                    width="16"
                    height="10"
                    viewBox="0 0 16 10"
                    aria-hidden="true"
                  >
                    <line x1="0" y1="5" x2="16" y2="5" stroke="var(--color-kv)" strokeWidth="2" />
                    <rect x="5.5" y="2.5" width="5" height="5" fill="var(--color-kv)" />
                  </svg>
                  B
                </button>
              </fieldset>
              <button
                type="button"
                className="wb25-quiet-btn"
                data-testid="wb25-revert-b"
                onClick={onRevertB}
              >
                还原
              </button>
              <button
                type="button"
                className="wb25-quiet-btn"
                data-testid="wb25-promote-b"
                onClick={onPromoteBToBaseline}
              >
                设为基线
              </button>
            </>
          ) : (
            <span className="wb25-ab-single-tag" data-testid="wb25-side-a-only">
              <svg className="wb25-ab-glyph" width="14" height="10" viewBox="0 0 14 10" aria-hidden="true">
                <line
                  x1="0"
                  y1="5"
                  x2="14"
                  y2="5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeDasharray="4 2"
                />
                <circle
                  cx="7"
                  cy="5"
                  r="2.2"
                  fill="var(--color-canvas)"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
              </svg>
              A 基线
            </span>
          )}
        </div>

        {/* 5. Settings Drawer Trigger (88px) */}
        <button
          ref={paramsButtonRef}
          type="button"
          className={`wb25-params-btn${settingsOpen ? " is-open" : ""}`}
          aria-expanded={settingsOpen}
          aria-controls="wb25-settings-drawer"
          data-testid="wb25-open-settings"
          onClick={onOpenSettings}
        >
          <SlidersHorizontal size={14} aria-hidden="true" />
          <span>参数</span>
        </button>
      </div>
    </header>
  );
}
