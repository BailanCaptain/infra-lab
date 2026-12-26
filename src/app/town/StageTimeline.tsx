import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Columns2,
  ListFilter,
  Pause,
  Play,
  RotateCcw,
  Table2,
  X,
} from "lucide-react";
import { useRef } from "react";
import { actAt, atTime, chapterAt, contrast } from "../../content/town/course";
import { experiment } from "../../content/town/lessons";
import {
  BEAT_METAS,
  evaluateStage,
  resolveLessonStageScript,
  resolveStageScript,
} from "../../content/town/stageScripts";
import { shotSeconds } from "../../sim/town/demonstration";
import { clockOf, duration, isPlaying, studies, type Tour, type TourState } from "./tour";

export interface StageTimelineProps {
  readonly tour: Tour;
  readonly s: TourState;
  readonly ledgerOpen: boolean;
  readonly onToggleLedger: () => void;
  readonly stepSeconds?: number;
}

function StagePlayhead({
  tour,
  s,
  label,
}: {
  readonly tour: Tour;
  readonly s: TourState;
  readonly label: string;
}) {
  const resume = useRef(false);
  const clock = clockOf(s);
  const stop = () => {
    if (!resume.current) return;
    resume.current = false;
    const state = tour.get();
    if (clockOf(state).time < duration(state)) tour.toggle();
  };
  return (
    <input
      type="range"
      min={0}
      max={duration(s)}
      step={0.001}
      aria-label={label}
      value={clock.time}
      aria-valuetext={`${clock.time.toFixed(2)} 秒`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        resume.current = isPlaying(s);
        if (resume.current) tour.seek(clock.time);
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerUp={stop}
      onLostPointerCapture={stop}
      onPointerCancel={stop}
      onChange={(e) => tour.seek(e.currentTarget.valueAsNumber)}
    />
  );
}

/**
 * 三拍戏剧节拍器时间轴（StageTimeline）：
 * 彻底移除「原版动画」旧 2D 弹窗入口，将每步划分为
 * 「① 痛点阻塞 ── ② 机关破局 ── ③ 顺畅收益」三段可点击节拍，
 * 搭配人话故事横幅、单枚直觉 KPI 胶囊与按需展开的「核验账本」开关。
 */
export function StageTimeline({
  tour,
  s,
  ledgerOpen,
  onToggleLedger,
  stepSeconds = shotSeconds,
}: StageTimelineProps) {
  const a = actAt(chapterAt(s.chapter).act);
  const lesson = s.mode === "lesson" ? experiment(s.lesson, s.inputs) : null;
  const phases = lesson?.phases ?? a.steps;
  const clock = clockOf(s);
  const max = duration(s);
  const { phase } = atTime(clock.time, phases.length);
  const step = phases[phase]!;

  const study = studies(s)[0];
  const script = lesson
    ? resolveLessonStageScript(s.lesson, s.inputs, phase)
    : resolveStageScript(a.act, phase);
  const stage = study ? evaluateStage(study, script) : undefined;
  const activeBeat = stage?.beat ?? script.beats[0];
  const activeBeatMeta = BEAT_METAS[stage?.beatIndex ?? 0];

  const storyText = s.trial ? contrast(s.trial.test).caption : activeBeat.story;
  const running = isPlaying(s);
  const atEnd = clock.time >= max;
  const canBackAct = !lesson && phase === 0 && a.act > 1;
  const canForwardAct = !lesson && phase === phases.length - 1 && a.act < 8;

  function seekStep(delta: number) {
    const crossAct = delta === 1 ? canForwardAct : canBackAct;
    if (!crossAct) {
      tour.seek((phase + delta) * stepSeconds);
      return;
    }
    const next = actAt(a.act + delta);
    tour.visitStep(next.act, delta > 0 ? 0 : next.steps.length - 1, running);
  }

  function seekBeat(beatIdx: 0 | 1 | 2) {
    const targetBeat = script.beats[beatIdx];
    const targetTime = (phase + targetBeat.range[0] + 0.002) * stepSeconds;
    tour.seek(Math.min(max, targetTime));
  }

  return (
    <section className="town-stage-timeline" aria-label="三幕戏剧推演台">
      <div className="town-story-banner">
        <div className="town-story-main">
          {!s.trial && (
            <span className="town-beat-pill" data-beat={activeBeat.kind}>
              {activeBeatMeta.iconLabel}
            </span>
          )}
          <p className="town-story-text" title={storyText}>
            {storyText}
          </p>
        </div>
        {!s.trial && (
          <div className="town-stage-kpi" data-tone={activeBeat.kpi.tone}>
            <span>{activeBeat.kpi.label}</span>
            <b>{activeBeat.kpi.value}</b>
          </div>
        )}
      </div>

      {!s.trial && (
        <fieldset className="town-beat-segments" aria-label="三幕戏剧节拍跳转">
          {script.beats.map((b, idx) => {
            const meta = BEAT_METAS[idx as 0 | 1 | 2]!;
            const isCurrent = (stage?.beatIndex ?? 0) === idx;
            return (
              <button
                key={b.kind}
                type="button"
                aria-label={`${meta.ariaLabel}：${b.chip}`}
                aria-current={isCurrent ? "step" : undefined}
                onClick={() => seekBeat(idx as 0 | 1 | 2)}
              >
                <span>{meta.iconLabel}</span>
                <strong>{b.chip}</strong>
              </button>
            );
          })}
        </fieldset>
      )}

      <div className="town-hud town-transport">
        <button
          type="button"
          onClick={tour.toggle}
          aria-label={running ? "暂停推演" : atEnd ? "重播推演" : "播放推演"}
          title="播放 / 暂停 · P"
        >
          {running ? <Pause size={15} /> : atEnd ? <RotateCcw size={15} /> : <Play size={15} />}
          <kbd>P</kbd>
        </button>

        {!s.trial && (
          <>
            <button
              type="button"
              aria-label={canBackAct ? "上一幕" : "上一步"}
              title={canBackAct ? "回到上一幕最后一步" : "上一步"}
              disabled={!canBackAct && phase === 0}
              onClick={() => seekStep(-1)}
            >
              <ChevronLeft size={16} />
            </button>
            <span className="town-step">
              {lesson ? "专题" : `第 ${a.act} 幕`} · 第 {phase + 1}/{phases.length} 步　{step.label}
            </span>
            <button
              type="button"
              aria-label={canForwardAct ? "下一幕" : "下一步"}
              title={canForwardAct ? "接着进入下一幕" : "下一步"}
              disabled={!canForwardAct && phase === phases.length - 1}
              onClick={() => seekStep(1)}
            >
              {canForwardAct && atEnd ? "下一幕" : null}
              <ChevronRight size={16} />
            </button>
          </>
        )}

        <StagePlayhead tour={tour} s={s} label="推演进度" />
        <time>
          {clock.time.toFixed(1)} / {max.toFixed(1)} s
        </time>

        {lesson ? (
          <button
            type="button"
            onClick={() => tour.panel("experiment")}
            aria-pressed={s.panel === "experiment"}
          >
            <ListFilter size={15} />
            参数
          </button>
        ) : (
          <button type="button" onClick={() => tour.compare()} aria-pressed={!!s.trial}>
            <Columns2 size={15} />
            对照 <kbd>C</kbd>
          </button>
        )}

        <button
          type="button"
          onClick={onToggleLedger}
          aria-pressed={ledgerOpen}
          title="按需展开/收起硬核核验账本（也可按住 Shift 速览）"
        >
          <Table2 size={15} />
          核验账本
        </button>

        <button type="button" onClick={() => tour.panel("details")} aria-pressed={s.panel === "details"}>
          <BookOpen size={15} />
          详解
        </button>

        <button
          type="button"
          aria-label={s.trial ? "关闭对照" : lesson ? "返回主线" : "收起推演"}
          onClick={() => {
            if (s.trial) tour.compare();
            else if (lesson) tour.resume();
            else {
              tour.roam();
              tour.stage?.invalidate();
            }
          }}
        >
          <X size={15} />
        </button>
      </div>
    </section>
  );
}
