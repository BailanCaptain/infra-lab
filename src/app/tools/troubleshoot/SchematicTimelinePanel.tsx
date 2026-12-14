import { useEffect, useId, useMemo, useState } from "react";
import {
  getTimelineScenario,
  getTimelineSnapshot,
  TIMELINE_SCENARIOS,
  type TimelineScenarioId,
  type TimelineSpan,
} from "../../../sim/troubleshoot/timelineSandbox";
import { ToolDeepLinkById } from "../ToolDeepLinkChip";
import { copyTextToClipboard } from "../workbenchHandoff";
import { HighlightedCliCommand } from "./HighlightedCliCommand";
import type { OscilloscopeZoom } from "./oscilloscopeLayout";
import { SchematicSwimlaneSvg } from "./SchematicSwimlaneSvg";

export function SchematicTimelinePanel({
  scenarioId,
  step,
  ghostOverlay,
  zoom,
  onSelectScenario,
  onStepChange,
  onGhostOverlayChange,
  onZoomChange,
}: {
  scenarioId: TimelineScenarioId;
  step: number;
  ghostOverlay: boolean;
  zoom: OscilloscopeZoom;
  onSelectScenario: (nextId: TimelineScenarioId) => void;
  onStepChange: (nextStep: number) => void;
  onGhostOverlayChange: (next: boolean) => void;
  onZoomChange: (next: OscilloscopeZoom) => void;
}) {
  const idPrefix = useId();
  const counterfactualOn = step > 0;
  const [selectedSpan, setSelectedSpan] = useState<TimelineSpan | null>(null);
  const [hoveredSpan, setHoveredSpan] = useState<TimelineSpan | null>(null);
  const [cmdCopied, setCmdCopied] = useState<boolean>(false);

  const scenario = useMemo(() => getTimelineScenario(scenarioId), [scenarioId]);
  const snapshot = useMemo(
    () => getTimelineSnapshot(scenario.id, !ghostOverlay && counterfactualOn),
    [scenario.id, counterfactualOn, ghostOverlay],
  );
  const fixedSnapshot = useMemo(() => getTimelineSnapshot(scenario.id, true), [scenario.id]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Clear stale selected/hovered span whenever scenario or step changes via URL/Back/Forward.
  useEffect(() => {
    setSelectedSpan(null);
    setHoveredSpan(null);
    setCmdCopied(false);
  }, [scenario.id, counterfactualOn, ghostOverlay]);

  const handleSelectScenario = (nextId: TimelineScenarioId) => {
    onSelectScenario(nextId);
    onStepChange(0);
    setSelectedSpan(null);
    setHoveredSpan(null);
  };

  const handleCopyTimelineCmd = () => {
    void copyTextToClipboard(scenario.nextStepCmd).then((ok) => {
      if (ok) {
        setCmdCopied(true);
        setTimeout(() => setCmdCopied(false), 1600);
      }
    });
  };

  return (
    <div className="wt-section wt-ts-tl-root" data-testid="troubleshoot-panel-b">
      <div className="wt-ts-tl-top-bar">
        <div className="wt-ts-tl-scenarios">
          {TIMELINE_SCENARIOS.map((item) => {
            const isActive = item.id === scenario.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`wt-ts-chip ${isActive ? "is-active" : ""}`}
                data-testid={`timeline-scenario-${item.id}`}
                onClick={() => handleSelectScenario(item.id)}
              >
                {item.shortLabel}
              </button>
            );
          })}
        </div>

        <div className="wt-ts-tl-mode-controls">
          <button
            type="button"
            className={`wt-ts-chip ${ghostOverlay ? "is-active" : ""}`}
            data-testid="timeline-ghost-toggle"
            aria-pressed={ghostOverlay}
            onClick={() => onGhostOverlayChange(!ghostOverlay)}
          >
            {ghostOverlay ? "幽灵叠影对比：开" : "幽灵叠影对比"}
          </button>

          <label
            className={`wt-ts-tl-cf-switch ${counterfactualOn ? "is-on" : ""}`}
            htmlFor={`${idPrefix}-cf-toggle`}
          >
            <input
              id={`${idPrefix}-cf-toggle`}
              type="checkbox"
              data-testid="counterfactual-toggle"
              checked={counterfactualOn}
              onChange={(e) => {
                onStepChange(e.target.checked ? 1 : 0);
                if (e.target.checked) onGhostOverlayChange(false);
                setSelectedSpan(null);
                setHoveredSpan(null);
              }}
            />
            <span>
              {counterfactualOn
                ? `对策已开启 · ${scenario.counterfactualLabel}`
                : "开启对策验证（Counterfactual 对比）"}
            </span>
          </label>
        </div>
      </div>

      <SchematicSwimlaneSvg
        snapshot={snapshot}
        ghostSnapshot={fixedSnapshot}
        ghostOn={ghostOverlay}
        zoom={zoom}
        onZoomChange={onZoomChange}
        selectedSpanId={selectedSpan?.id ?? null}
        hoveredSpan={hoveredSpan}
        selectedSpan={selectedSpan}
        defaultCallout={
          ghostOverlay
            ? `叠印虚线绿块为「${scenario.counterfactualLabel}」后的对策态轨迹，直观对比空泡压缩差。`
            : counterfactualOn
              ? scenario.counterfactualSummary
              : snapshot.bottleneckCallout
        }
        counterfactualOn={counterfactualOn}
        onSelectSpan={setSelectedSpan}
        onHoverSpan={setHoveredSpan}
      />

      <div className="wt-ts-tl-details-grid">
        <section className="wt-card wt-ts-tl-card">
          <div className="wt-finding-head">
            <span className="wt-badge-evidence">教学示意 [I]</span>
            <h3 className="wt-finding-title">{scenario.title}</h3>
          </div>
          <p className="wt-finding-msg">{scenario.symptomSummary}</p>
          <p className="wt-insight-meta wt-ts-tl-callout">
            <strong>阶段边界问题：</strong>
            {scenario.boundaryQuestion}
          </p>
          <div>
            <strong className="wt-ts-eyebrow">真机排障的关键区分证据：</strong>
            <ul className="wt-ts-tl-evidence-list">
              {scenario.discriminatingEvidence.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        </section>

        <section className="wt-card wt-ts-tl-card">
          <div className="wt-ts-cmd-head">
            <strong>建议现场取证命令：</strong>
            <button
              type="button"
              className="wt-preset-btn wt-ts-cmd-copy-btn"
              data-testid="timeline-copy-cmd"
              onClick={handleCopyTimelineCmd}
            >
              {cmdCopied ? "已复制命令" : "复制命令"}
            </button>
          </div>
          <HighlightedCliCommand command={scenario.nextStepCmd} />
          <p className="wt-finding-remediation wt-ts-tl-callout">
            <strong>
              {counterfactualOn ? `对策机制 · ${scenario.counterfactualLabel}：` : "对策预告："}
            </strong>
            {scenario.counterfactualSummary}
          </p>
          <div className="wt-finding-footer">
            <div className="wt-deeplinks">
              {scenario.wikiPageIds.map((pageId) => (
                <ToolDeepLinkById key={`${scenario.id}-wiki-${pageId}`} pageId={pageId} />
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
