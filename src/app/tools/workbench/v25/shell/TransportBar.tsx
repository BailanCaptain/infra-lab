import { ArrowLeft, Pause, Play } from "lucide-react";
import type React from "react";
import type {
  CapabilityTierV25,
  DeploymentCapabilityV25,
  DeploymentPrescriptionV25,
  LoadPoint,
  ScoreMetricsSoFarV25,
  Slo,
  Stage,
} from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import type { OriginCellContextV25 } from "./workbenchV25State";

export interface TransportBarProps {
  readonly stage: Stage;
  /* Stage 01 props */
  readonly prescriptions: readonly DeploymentPrescriptionV25[];
  readonly activePrescriptionId: string | null;
  readonly deployCapabilityTier: CapabilityTierV25;
  readonly deployCapability?: DeploymentCapabilityV25 | undefined;
  readonly deployDeficitLabel: string | null;
  readonly hasSideB: boolean;
  readonly isOpeningLive: boolean;
  readonly onSelectPrescription: (rx: DeploymentPrescriptionV25) => void;
  readonly onAcceptTightBudgetRisk?: (() => void) | undefined;
  readonly onEnterLiveFromDeploy: () => void;
  readonly onEnterPerfFromDeploy: () => void;
  /* Stage 02 props */
  readonly clockMs: number;
  readonly durationMs: number;
  readonly playing: boolean;
  readonly playbackDisabled?: boolean;
  readonly playbackSpeed: 0.25 | 0.5 | 1 | 2;
  readonly metricsSoFar: ScoreMetricsSoFarV25 | null;
  readonly originContext: OriginCellContextV25 | null;
  readonly onTogglePlay: () => void;
  readonly onScrubStart: () => void;
  readonly onScrubChange: (nextMs: number) => void;
  readonly onScrubEnd: (finalMs: number) => void;
  readonly onChangeSpeed: (speed: 0.25 | 0.5 | 1 | 2) => void;
  readonly onJumpToPerfMetric: (metricHint: string) => void;
  readonly onReturnToOriginCell: () => void;
  /* Stage 03 props */
  readonly activeLoadPoint: LoadPoint | null;
  readonly perfDeltaSummary: string;
  readonly slo: Slo;
  readonly canJumpLiveFromPerf: boolean;
  readonly perfJumpDisabledReason: string | null;
  readonly onJumpToLiveFromPerf: () => void;
}

const SPEED_OPTIONS: readonly (0.25 | 0.5 | 1 | 2)[] = [0.25, 0.5, 1, 2];

function formatClockSec(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  return `${(safe / 1000).toFixed(3)} s`;
}

function formatMsOrSec(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${ms.toFixed(1)} ms`;
}

function formatSloLine(slo: Slo): string {
  const parts: string[] = [];
  if (slo.ttftMs !== null) parts.push(`TTFT≤${(slo.ttftMs / 1000).toFixed(0)}s`);
  if (slo.tpotMs !== null) parts.push(`TPOT≤${slo.tpotMs}ms`);
  if (slo.e2elMs !== null) parts.push(`E2EL≤${(slo.e2elMs / 1000).toFixed(0)}s`);
  return parts.length > 0 ? `SLO ${parts.join(" · ")}` : "未设 SLO 阈值";
}

export function TransportBar({
  stage,
  prescriptions,
  activePrescriptionId,
  deployCapabilityTier,
  deployCapability,
  deployDeficitLabel,
  hasSideB,
  isOpeningLive,
  onSelectPrescription,
  onAcceptTightBudgetRisk,
  onEnterLiveFromDeploy,
  onEnterPerfFromDeploy,
  clockMs,
  durationMs,
  playing,
  playbackDisabled = false,
  playbackSpeed,
  metricsSoFar,
  originContext,
  onTogglePlay,
  onScrubStart,
  onScrubChange,
  onScrubEnd,
  onChangeSpeed,
  onJumpToPerfMetric,
  onReturnToOriginCell,
  activeLoadPoint,
  perfDeltaSummary,
  slo,
  canJumpLiveFromPerf,
  perfJumpDisabledReason,
  onJumpToLiveFromPerf,
}: TransportBarProps): React.ReactElement {
  return (
    <footer className="wb25-transport" data-testid="wb25-transport-bar" data-stage={stage}>
      <div className="wb25-transport-inner">
        {stage === "deploy" && (
          <div className="wb25-transport-deploy" data-testid="wb25-deploy-footer">
            <fieldset className="wb25-rx-group" aria-label="意图处方">
              {prescriptions.map((rx) => {
                const isActive = activePrescriptionId === rx.id && hasSideB;
                const compactHint = rx.enabled ? rx.changeSummary : null;
                return (
                  <button
                    key={rx.id}
                    type="button"
                    className={`wb25-rx-btn${isActive ? " is-active" : ""}`}
                    disabled={!rx.enabled}
                    aria-pressed={isActive}
                    title={rx.enabled ? `${rx.changeSummary} · ${rx.tradeOff}` : (rx.disabledReason ?? "")}
                    data-testid={`wb25-rx-${rx.id}`}
                    onClick={() => onSelectPrescription(rx)}
                  >
                    <span>{rx.label}</span>
                    {compactHint && <span className="wb25-rx-summary wb25-mono">{compactHint}</span>}
                    {rx.changeCount >= 2 && <span className="wb25-rx-badge">两项修改</span>}
                  </button>
                );
              })}
            </fieldset>

            <div className="wb25-deploy-cta-wrap">
              {deployCapability?.kind === "requiresConsent" ? (
                <button
                  type="button"
                  className="wb25-primary-btn is-tight"
                  data-testid="wb25-accept-tight-budget-btn"
                  title={deployCapability.assumptions.join("；")}
                  onClick={onAcceptTightBudgetRisk}
                >
                  确认紧预算假设并继续条件仿真
                </button>
              ) : deployCapability?.kind === "blocked" ||
                (!deployCapability && deployCapabilityTier === "blocked") ? (
                <button
                  type="button"
                  className="wb25-primary-btn is-blocked"
                  disabled
                  data-testid="wb25-enter-live-btn"
                >
                  {deployDeficitLabel ? `启动阻断 · ${deployDeficitLabel}` : "启动阻断 · 请先应用处方"}
                </button>
              ) : deployCapability?.kind === "physics" ||
                (!deployCapability && deployCapabilityTier === "physics") ? (
                <button
                  type="button"
                  className="wb25-primary-btn"
                  data-testid="wb25-enter-physics-btn"
                  onClick={onEnterPerfFromDeploy}
                >
                  进入 03 模型估算视图 →
                </button>
              ) : (
                <button
                  type="button"
                  className="wb25-primary-btn"
                  disabled={isOpeningLive}
                  data-testid="wb25-enter-live-btn"
                  onClick={onEnterLiveFromDeploy}
                >
                  {isOpeningLive
                    ? "正在准备运行现场…"
                    : deployCapability?.kind === "sim" && deployCapability.conditional
                      ? "进入 02 条件仿真现场 →"
                      : "进入 02 运行现场 →"}
                </button>
              )}
            </div>
          </div>
        )}

        {stage === "live" && (
          <div className="wb25-transport-live" data-testid="wb25-live-player">
            {originContext && (
              <button
                type="button"
                className="wb25-return-origin-btn"
                data-testid="wb25-return-to-03"
                onClick={onReturnToOriginCell}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                <span>返回 03</span>
              </button>
            )}

            <button
              type="button"
              className="wb25-play-btn"
              disabled={playbackDisabled}
              aria-label={playing ? "暂停回放" : "开始回放"}
              aria-pressed={playing}
              data-testid="wb25-play-toggle"
              onClick={onTogglePlay}
            >
              {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
            </button>

            <output
              className="wb25-clock-readout wb25-mono"
              data-testid="wb25-clock-readout"
              aria-label="当前仿真时刻"
            >
              {formatClockSec(clockMs)}
            </output>

            <input
              type="range"
              className="wb25-scrubber"
              disabled={playbackDisabled}
              aria-label="仿真时间进度条"
              data-testid="wb25-scrubber"
              min={0}
              max={Math.max(1, durationMs)}
              step={0.001}
              value={Math.min(Math.max(0, clockMs), Math.max(1, durationMs))}
              onPointerDown={onScrubStart}
              onMouseDown={onScrubStart}
              onChange={(e) => onScrubChange(Number(e.target.value))}
              onPointerUp={(e) => onScrubEnd(Number((e.target as HTMLInputElement).value))}
              onMouseUp={(e) => onScrubEnd(Number((e.target as HTMLInputElement).value))}
            />

            <select
              className="wb25-speed-select wb25-mono"
              disabled={playbackDisabled}
              aria-label="回放倍率"
              data-testid="wb25-speed-select"
              value={playbackSpeed}
              onChange={(e) => onChangeSpeed(Number(e.target.value) as 0.25 | 0.5 | 1 | 2)}
            >
              {SPEED_OPTIONS.map((sp) => (
                <option key={sp} value={sp}>
                  {sp}×
                </option>
              ))}
            </select>

            {/* Right 4 equal-width live monospace telemetry readouts (576px group @ 1280) */}
            <div className="wb25-live-readouts" data-testid="wb25-live-readouts">
              <button
                type="button"
                className="wb25-readout-cell"
                data-testid="wb25-readout-tps"
                title="点击携带当前负载点进入 03 性能报表"
                onClick={() => onJumpToPerfMetric("OutputTokenThroughput")}
              >
                <span className="wb25-readout-label">输出 tok/s</span>
                <span className="wb25-readout-val wb25-mono">
                  {metricsSoFar && metricsSoFar.outputTokPerSec !== null
                    ? metricsSoFar.outputTokPerSec.toFixed(1)
                    : "—"}
                </span>
              </button>

              <button
                type="button"
                className="wb25-readout-cell"
                data-testid="wb25-readout-completed"
                title="点击查看完成请求统计"
                onClick={() => onJumpToPerfMetric("Success")}
              >
                <span className="wb25-readout-label">完成</span>
                <span className="wb25-readout-val wb25-mono">
                  {metricsSoFar ? `${metricsSoFar.completedCount}/${metricsSoFar.totalRequests}` : "—"}
                </span>
              </button>

              <button
                type="button"
                className="wb25-readout-cell"
                data-testid="wb25-readout-inflight"
                title="点击查看实际并发统计"
                onClick={() => onJumpToPerfMetric("MeanConcurrency")}
              >
                <span className="wb25-readout-label">在途</span>
                <span className="wb25-readout-val wb25-mono">
                  {metricsSoFar ? String(metricsSoFar.inFlightCount) : "—"}
                </span>
              </button>

              <button
                type="button"
                className="wb25-readout-cell"
                data-testid="wb25-readout-focus"
                title="点击查看 TTFT / ITL 分布"
                onClick={() =>
                  onJumpToPerfMetric(
                    metricsSoFar?.focusedCurrentItlMs !== null &&
                      metricsSoFar?.focusedCurrentItlMs !== undefined
                      ? "ITL"
                      : "TTFT",
                  )
                }
              >
                <span className="wb25-readout-label">
                  {metricsSoFar?.focusedCurrentItlMs !== null &&
                  metricsSoFar?.focusedCurrentItlMs !== undefined
                    ? "当前 ITL"
                    : "焦点 TTFT"}
                </span>
                <span className="wb25-readout-val wb25-mono">
                  {metricsSoFar?.focusedCurrentItlMs !== null &&
                  metricsSoFar?.focusedCurrentItlMs !== undefined
                    ? formatMsOrSec(metricsSoFar.focusedCurrentItlMs)
                    : formatMsOrSec(metricsSoFar?.focusedTtftMs ?? null)}
                </span>
              </button>
            </div>
          </div>
        )}

        {stage === "perf" && (
          <div className="wb25-transport-perf" data-testid="wb25-perf-footer">
            <div className="wb25-perf-footer-info">
              <span className="wb25-perf-delta wb25-mono" data-testid="wb25-perf-delta-summary">
                {perfDeltaSummary}
              </span>
              <span className="wb25-perf-slo-tag wb25-mono" data-testid="wb25-perf-slo-tag">
                {formatSloLine(slo)}
              </span>
            </div>

            <button
              type="button"
              className={`wb25-primary-btn${canJumpLiveFromPerf ? "" : " is-disabled"}`}
              disabled={!canJumpLiveFromPerf || !activeLoadPoint}
              title={
                canJumpLiveFromPerf ? "切换到 02 查看该负载点逐事件现场" : (perfJumpDisabledReason ?? "")
              }
              data-testid="wb25-perf-jump-live"
              onClick={onJumpToLiveFromPerf}
            >
              {canJumpLiveFromPerf
                ? "进入 02 查看该负载点现场 →"
                : (perfJumpDisabledReason ?? "该负载点无逐事件现场")}
            </button>
          </div>
        )}
      </div>
    </footer>
  );
}
