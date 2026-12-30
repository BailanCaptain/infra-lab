import { Box, ChevronLeft, Pause, Play, Settings2 } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { nextStepAt } from "@/sim/pareto/a3/workbenchRuntime";
import { type PlaybackClockStore, usePlaybackClock } from "../../playbackClockStore";
import { GOLDEN_RECIPE_CONFIGS_V25, isGoldenRecipeId } from "../../v25/shell/urlCodecV25";
import type { WorkbenchControllerResult } from "../../v25/shell/useWorkbenchController";
import { type ExperimentActions, ExperimentMenu } from "../ExperimentMenu";

export function RuntimeHeader({
  wb,
  experiment,
  onDeploy,
  pause,
  children,
}: {
  wb: WorkbenchControllerResult;
  experiment?: ExperimentActions;
  onDeploy: () => void;
  pause: () => void;
  children: ReactNode;
}) {
  return (
    <header className="wb2-bar" data-testid="wb25-workbench-bar">
      <div className="wb2-brand">
        {wb.backTarget?.fromPage && (
          <Link
            className="wb2-back-link"
            to={{ pathname: wb.backTarget.pathname, hash: wb.backTarget.hash }}
            aria-label="返回章节"
            title={`返回 ${wb.backTarget.fromPage}`}
            data-testid="wb2-back-to-wiki"
          >
            <ChevronLeft size={15} />
            <span>返回章节</span>
          </Link>
        )}
        <Box size={23} strokeWidth={1.45} />
        <span className="wb2-runtime-brand">推理工作台</span>
        <ExperimentMenu
          live
          actions={experiment ?? wb.experiment}
          label={wb.activeReport.model.displayName}
          pause={pause}
        />
        <small>{wb.isConditionalSim ? "条件仿真" : "推演估算"}</small>
        <select
          aria-label="运行视图与实验配方"
          className="wb2-runtime-picker"
          value={wb.panel ?? "flow"}
          onChange={(event) => {
            const value = event.target.value;
            pause();
            if (value === "flow" || value === "timeline" || value === "perf" || value === "compare") {
              wb.setImportedAisBench(null);
              wb.navigateRuntime(value === "flow" ? null : value, {
                recipe: null,
                axisKind: value === "timeline" ? "trace" : "closed",
                axisX: value === "perf" ? 24 : null,
              });
            } else if (isGoldenRecipeId(value)) wb.handleLoadGoldenRecipe(value);
          }}
        >
          <option value="flow">运行总览</option>
          <option value="timeline">请求时间线</option>
          <option value="perf">性能与证据</option>
          <option value="compare">A/B 对比</option>
          <optgroup label="实验配方">
            {Object.entries(GOLDEN_RECIPE_CONFIGS_V25).map(([id, recipe]) => (
              <option key={id} value={id}>
                {recipe.label}
              </option>
            ))}
          </optgroup>
        </select>
        <button
          type="button"
          className="wb2-tool"
          data-testid="wb25-open-settings"
          aria-label="参数设置"
          aria-haspopup="dialog"
          aria-expanded={wb.settingsOpen}
          title="参数设置"
          ref={wb.paramsButtonRef}
          onClick={() => {
            pause();
            wb.setSettingsInitialTab("model");
            wb.setSettingsOpen(true);
          }}
        >
          <Settings2 size={16} />
          <span>参数</span>
        </button>
      </div>
      <nav data-testid="wb25-stage-tabs" aria-label="工作台视图">
        <button type="button" data-testid="wb25-tab-deploy" onClick={onDeploy}>
          01 物理部署
        </button>
        <button type="button" data-testid="wb25-tab-live" aria-current="page">
          02 运行与性能
        </button>
      </nav>
      {children}
    </header>
  );
}

export function RuntimeHeaderTransport({
  clockStore,
  hasSource,
  steps,
  onSeek,
  onSeekEnd,
}: {
  clockStore: PlaybackClockStore;
  hasSource: boolean;
  steps: readonly number[];
  onSeek: (ms: number) => void;
  onSeekEnd?: () => void;
}) {
  const { clockMs, durationMs, playing, speed } = usePlaybackClock(clockStore);
  return (
    <div className="wb2-transport">
      <button
        type="button"
        className="wb2-primary"
        data-testid="wb2-play"
        aria-label={playing ? "暂停" : "播放"}
        disabled={!hasSource}
        onClick={() => clockStore.togglePlay()}
      >
        {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </button>
      <output>{(clockMs / 1000).toFixed(2)}s</output>
      <input
        aria-label="回放时钟"
        data-testid="wb2-scrub"
        type="range"
        min={0}
        max={durationMs}
        step="any"
        value={clockMs}
        disabled={!hasSource}
        onPointerDown={() => clockStore.setPlaying(false)}
        onChange={(e) => onSeek(Number(e.target.value))}
        onPointerUp={onSeekEnd}
        onKeyUp={onSeekEnd}
      />
      <button
        type="button"
        className="wb2-tool"
        disabled={!hasSource || clockMs >= durationMs}
        onClick={() => {
          onSeek(nextStepAt(steps, clockMs));
          onSeekEnd?.();
        }}
      >
        单步
      </button>
      <button
        type="button"
        className="wb2-tool"
        aria-label="播放倍速"
        onClick={() => clockStore.setSpeed((cur) => (cur === 4 ? 0.25 : cur * 2))}
      >
        {speed}×
      </button>
    </div>
  );
}
