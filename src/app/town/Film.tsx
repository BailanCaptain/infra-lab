import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Columns2,
  Film as FilmIcon,
  ListFilter,
  ListRestart,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { ACT_FLAGSHIPS } from "../../content/town/actFlagships";
import {
  actAt,
  actPhaseAt,
  actPrimaryTrials,
  actProgressAtTime,
  acts,
  atTime,
  chapterAt,
  contrast,
  trialsAt,
} from "../../content/town/course";
import { experiment, lessons } from "../../content/town/lessons";
import { shotSeconds } from "../../sim/town/demonstration";
import type { ActId } from "../../sim/town/districts";
import { isActUnlocked } from "../../sim/town/progression";
import { formatMathMinus } from "../../sim/town/rpgStation";
import { canToggleFilm, clockOf, duration, type Guided, hasFilm, isPlaying } from "./tour";

const BEAT_NUMS = ["①", "②", "③"] as const;

function useReportBarHeight(ref: RefObject<HTMLElement | null>, onHeightChange?: (heightPx: number) => void) {
  useLayoutEffect(() => {
    if (!onHeightChange) return;
    const el = ref.current;
    if (!el) {
      onHeightChange(0);
      return;
    }
    const report = () => onHeightChange(el.offsetHeight);
    report();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(report) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      onHeightChange(0);
    };
  }, [onHeightChange, ref]);
}

function FilmPlayhead({ tour, s, label }: Guided & { label: string }) {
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
      aria-valuetext={`${clock.time.toFixed(1)} 秒`}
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

function StageTransportBar({
  tour,
  s,
  onHeightChange,
}: Guided & { onHeightChange?: ((heightPx: number) => void) | undefined }) {
  const barRef = useRef<HTMLElement>(null);
  useReportBarHeight(barRef, onHeightChange);
  const actId = chapterAt(s.chapter).act as ActId;
  const script = ACT_FLAGSHIPS[actId];
  const clock = clockOf(s);
  const max = duration(s);
  const u = actProgressAtTime(actId, clock.time);
  const { beatIndex } = actPhaseAt(actId, u);
  const beat = script.beats[beatIndex];
  const running = isPlaying(s);
  const atEnd = clock.time >= max - 0.01;
  const canCompare = actPrimaryTrials(actId).length > 0;

  return (
    <section
      ref={barRef}
      className="town-stage-transport"
      aria-label={`第 ${actId} 幕主装置推演控制`}
      data-testid="stage-transport-bar"
    >
      <div className="town-stage-transport-top">
        <select
          aria-label="选择动画幕"
          value={actId}
          onChange={(e) => {
            const nextAct = Number(e.currentTarget.value);
            if (!isActUnlocked(s.progression, nextAct)) {
              tour.onLockedBoundary?.(nextAct);
              return;
            }
            tour.playAct(nextAct, { play: true, film: false });
          }}
        >
          {acts.map((item) => {
            const unlocked = isActUnlocked(s.progression, item.act);
            return (
              <option key={item.act} value={item.act} disabled={!unlocked}>
                第 {item.act} 幕 · {item.shortName}
                {unlocked ? "" : "（待解锁）"}
              </option>
            );
          })}
        </select>
        <span className="town-stage-transport-tag">第 {actId} 幕 · 唯一主动画</span>
        <fieldset className="town-stage-beats" aria-label="三拍戏剧节拍">
          {script.beats.map((b, idx) => (
            <button
              key={b.chip}
              type="button"
              className="town-stage-beat-btn"
              data-beat={b.kind}
              aria-current={beatIndex === idx ? "step" : undefined}
              onClick={() => tour.seek(b.range[0] * max)}
            >
              {BEAT_NUMS[idx]} {b.chip}
            </button>
          ))}
        </fieldset>
        <p className="town-stage-transport-story" title={beat.story}>
          {formatMathMinus(beat.story)}
        </p>
        <code className="town-stage-transport-kpi" data-tone={beat.kpi.tone}>
          {formatMathMinus(beat.kpi.value)}
        </code>
      </div>

      <div className="town-film-controls">
        <button
          type="button"
          className="town-film-play"
          aria-label={running ? "暂停" : atEnd ? "重播" : "播放"}
          title="播放 / 暂停 · P"
          onClick={tour.toggle}
        >
          {running ? <Pause size={15} /> : atEnd ? <RotateCcw size={15} /> : <Play size={15} />}
        </button>
        <FilmPlayhead tour={tour} s={s} label="动画播放进度" />
        <span className="town-film-time">
          {clock.time.toFixed(1)}s / {max.toFixed(1)}s
        </span>
        <label className="town-stage-continuous" title="本幕播放结束后自动顺流进入下一幕">
          <input type="checkbox" checked={s.continuous} onChange={tour.toggleContinuous} />
          连播
        </label>
        <button
          type="button"
          className="town-film-pill"
          data-testid="toggle-2d-film-btn"
          aria-pressed={s.film}
          title="展开同步 2D 矢量原理画卷"
          onClick={tour.toggleFilm}
        >
          <FilmIcon size={14} />
          2D 原理画卷
        </button>
        {canCompare && (
          <button
            type="button"
            className="town-film-pill"
            title="同屏对比新旧机制 · C"
            onClick={() => tour.compare()}
          >
            <Columns2 size={14} />
            对照 C
          </button>
        )}
        <button
          type="button"
          className="town-film-pill"
          aria-pressed={s.panel === "details"}
          onClick={() => tour.panel("details")}
        >
          <BookOpen size={14} />
          详解
        </button>
        <button
          type="button"
          className="town-film-close"
          aria-label="收起动画"
          title="结束主动画，继续漫游 · Esc"
          onClick={tour.roam}
        >
          <X size={15} />
        </button>
      </div>
    </section>
  );
}

function FilmProjector({
  tour,
  s,
  night,
  onHeightChange,
}: Guided & { night: boolean; onHeightChange?: ((heightPx: number) => void) | undefined }) {
  const filmRef = useRef<HTMLElement>(null);
  useReportBarHeight(filmRef, onHeightChange);
  const screen = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, retry] = useState(0);
  const actId = chapterAt(s.trial?.origin.chapter ?? s.chapter).act as ActId;
  const a = actAt(actId);
  const script = ACT_FLAGSHIPS[actId];
  const course = s.mode === "lesson" ? lessons[s.lesson] : null;
  const lessonData = s.mode === "lesson" ? experiment(s.lesson, s.inputs) : null;
  const phases = lessonData?.phases ?? a.steps;
  const clock = clockOf(s);
  const max = duration(s);
  const u = actProgressAtTime(actId, clock.time);
  const { phase: actSubPhase, beatIndex } = actPhaseAt(actId, u);
  const phase = course ? atTime(clock.time, phases.length).phase : actSubPhase;
  const currentStep = phases[phase]!;
  const beat = script.beats[beatIndex];
  const title = s.trial ? contrast(s.trial.test).title : currentStep.title;
  const subtitle = s.trial
    ? contrast(s.trial.test).caption
    : course
      ? currentStep.subtitle
      : `${BEAT_NUMS[beatIndex]} ${beat.chip} · ${formatMathMinus(beat.story)}`;
  const label = s.trial ? "同屏对照图解" : "2D 原理画卷";
  const running = isPlaying(s);
  const atEnd = clock.time >= max - 0.01;
  const canBackAct =
    !course && !s.trial && phase === 0 && a.act > 1 && isActUnlocked(s.progression, a.act - 1);
  const canForwardAct =
    !course &&
    !s.trial &&
    phase === phases.length - 1 &&
    a.act < 8 &&
    isActUnlocked(s.progression, a.act + 1);
  const canCompare = !course && !s.trial && trialsAt(a.act, phase).length > 0;

  function stepBy(delta: number) {
    const crossAct = delta === 1 ? canForwardAct : canBackAct;
    if (!crossAct) {
      tour.seek((phase + delta) * shotSeconds);
      return;
    }
    const next = actAt(a.act + delta);
    tour.playAct(next.act, {
      play: running,
      film: true,
      progress: delta > 0 ? 0 : (next.steps.length - 1) / next.steps.length,
    });
  }

  useLayoutEffect(() => {
    const canvas = screen.current;
    if (!canvas) return;
    if (attempt > 0) setReady("loading");
    let closed = false;
    let dispose: (() => void) | undefined;
    void import("../../viz2d/town/cinema")
      .then(({ mountFilm }) => {
        if (closed) return;
        const film = mountFilm(canvas, night ? "basalt" : "porcelain", tour.filmStudy, {
          onState: (next) => {
            if (!closed) setReady(next);
          },
        });
        tour.onFilm = film.draw;
        dispose = film.dispose;
        tour.stage?.invalidate();
      })
      .catch((error) => {
        if (!closed) {
          console.error(error);
          setReady("error");
        }
      });
    return () => {
      closed = true;
      tour.onFilm = null;
      dispose?.();
    };
  }, [tour, night, attempt]);

  return (
    <div className="town-film-wrap" data-testid="workshop-theater">
      <section ref={filmRef} className="town-film" aria-label={label}>
        <header className="town-film-head">
          <Clapperboard size={16} />
          {course || s.trial ? (
            <span className="town-film-tag">{course?.title ?? a.shortName}</span>
          ) : (
            <select
              aria-label="选择动画幕"
              value={a.act}
              onChange={(e) => {
                const nextAct = Number(e.currentTarget.value);
                if (!isActUnlocked(s.progression, nextAct)) {
                  tour.onLockedBoundary?.(nextAct);
                  return;
                }
                tour.playAct(nextAct, { play: true, film: true });
              }}
            >
              {acts.map((item) => {
                const unlocked = isActUnlocked(s.progression, item.act);
                return (
                  <option key={item.act} value={item.act} disabled={!unlocked}>
                    第 {item.act} 幕 · {item.shortName}
                    {unlocked ? "" : "（待解锁）"}
                  </option>
                );
              })}
            </select>
          )}
          <h2>{title}</h2>
          {!course && !s.trial && (
            <div className="town-playlist">
              <button
                type="button"
                onClick={() => tour.playAct(1, { play: true, film: true })}
                title="从第一幕开头重新播放"
              >
                <ListRestart size={14} /> 从头
              </button>
              <label title="本幕播放结束后自动进入下一幕">
                <input type="checkbox" checked={s.continuous} onChange={tour.toggleContinuous} />
                连播
              </label>
            </div>
          )}
          {!s.trial && (
            <fieldset className="town-shots" aria-label="跳到本幕指定步骤">
              {phases.map((p, i) => (
                <button
                  type="button"
                  key={p.label}
                  title={p.label}
                  aria-label={`跳到第 ${i + 1} 步 ${p.label}`}
                  aria-current={phase === i ? "step" : undefined}
                  onClick={() => tour.seek(i * shotSeconds)}
                >
                  {String(i + 1).padStart(2, "0")}
                </button>
              ))}
            </fieldset>
          )}
          {!course && canToggleFilm(s) && (
            <button
              type="button"
              className="town-film-pill"
              data-testid="collapse-2d-film-btn"
              title="收起 2D 画卷，继续观看 3D 实景舞台"
              onClick={tour.toggleFilm}
            >
              <FilmIcon size={13} />
              仅看 3D
            </button>
          )}
          <button
            type="button"
            className="town-film-close"
            aria-label="收起动画"
            title="关闭画卷，继续逛园子 · Esc"
            onClick={() => (s.trial ? tour.compare() : tour.roam())}
          >
            <X size={16} />
          </button>
        </header>

        <div className="town-projector">
          <canvas ref={screen} role="img" aria-label={title} data-ready={ready === "ready" || undefined} />
          {ready === "loading" && <span role="status">正在载入{label}…</span>}
          {ready === "error" && (
            <span role="alert">
              未能载入{label}
              <button type="button" onClick={() => retry((n) => n + 1)}>
                重试
              </button>
            </span>
          )}
        </div>

        <footer className="town-film-foot">
          <p className="town-film-subtitle" title={subtitle}>
            {subtitle}
          </p>
          <div className="town-film-controls">
            <button
              type="button"
              className="town-film-play"
              aria-label={running ? "暂停" : atEnd ? "重播" : "播放"}
              title="播放 / 暂停 · P"
              onClick={tour.toggle}
            >
              {running ? <Pause size={15} /> : atEnd ? <RotateCcw size={15} /> : <Play size={15} />}
            </button>
            {!s.trial && (
              <>
                <button
                  type="button"
                  aria-label="上一步"
                  disabled={phase === 0 && !canBackAct}
                  onClick={() => stepBy(-1)}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  aria-label="下一步"
                  disabled={phase === phases.length - 1 && !canForwardAct}
                  onClick={() => stepBy(1)}
                >
                  <ChevronRight size={16} />
                </button>
              </>
            )}
            {s.trial ? (
              <span
                className="town-film-tag"
                title="上方为静态并排公式对照；滑块用于同步控制下方双 3D 视口进度"
              >
                静态并排图解
              </span>
            ) : null}
            <FilmPlayhead
              tour={tour}
              s={s}
              label={s.trial ? "3D 同屏对照进度" : "动画播放进度"}
            />
            <span className="town-film-time">
              {clock.time.toFixed(1)}s / {max.toFixed(1)}s
            </span>
            {canCompare && (
              <button
                type="button"
                className="town-film-pill"
                title="同屏对比新旧机制 · C"
                onClick={() => tour.compare()}
              >
                <Columns2 size={14} />
                对照
              </button>
            )}
            {course && (
              <button
                type="button"
                className="town-film-pill"
                aria-pressed={s.panel === "experiment"}
                onClick={() => tour.panel("experiment")}
              >
                <ListFilter size={14} />
                参数
              </button>
            )}
            <button
              type="button"
              className="town-film-pill"
              aria-pressed={s.panel === "details"}
              onClick={() => tour.panel("details")}
            >
              <BookOpen size={14} />
              详解
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}

export function Film({
  tour,
  s,
  night,
  onHeightChange,
}: Guided & { night: boolean; onHeightChange?: ((heightPx: number) => void) | undefined }) {
  if (hasFilm(s)) {
    return <FilmProjector tour={tour} s={s} night={night} onHeightChange={onHeightChange} />;
  }
  if (s.mode === "main" && !s.trial) {
    return <StageTransportBar tour={tour} s={s} onHeightChange={onHeightChange} />;
  }
  return null;
}
