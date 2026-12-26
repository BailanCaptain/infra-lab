import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Columns2,
  ListFilter,
  ListRestart,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { actAt, acts, atTime, chapterAt, contrast, trialsAt } from "../../content/town/course";
import { experiment, lessons } from "../../content/town/lessons";
import { shotSeconds } from "../../sim/town/demonstration";
import type { Guided } from "./Projection";
import { clockOf, duration, isPlaying } from "./tour";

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

export function Film({ tour, s, night }: Guided & { night: boolean }) {
  const screen = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, retry] = useState(0);
  const a = actAt(chapterAt(s.trial?.origin.chapter ?? s.chapter).act);
  const course = s.mode === "lesson" ? lessons[s.lesson] : null;
  const lessonData = s.mode === "lesson" ? experiment(s.lesson, s.inputs) : null;
  const phases = lessonData?.phases ?? a.steps;
  const clock = clockOf(s);
  const max = duration(s);
  const { phase } = atTime(clock.time, phases.length);
  const currentStep = phases[phase]!;
  const title = s.trial ? contrast(s.trial.test).title : currentStep.title;
  const subtitle = s.trial ? contrast(s.trial.test).caption : currentStep.subtitle;
  const label = s.trial ? "同屏对照图解" : "工坊机制动画";
  const running = isPlaying(s);
  const atEnd = clock.time >= max - 0.01;
  const canBackAct = !course && !s.trial && phase === 0 && a.act > 1;
  const canForwardAct = !course && !s.trial && phase === phases.length - 1 && a.act < 8;
  const canCompare = !course && !s.trial && trialsAt(a.act, phase).length > 0;

  function stepBy(delta: number) {
    const crossAct = delta === 1 ? canForwardAct : canBackAct;
    if (!crossAct) {
      tour.seek((phase + delta) * shotSeconds);
      return;
    }
    const next = actAt(a.act + delta);
    tour.visitStep(next.act, delta > 0 ? 0 : next.steps.length - 1, running);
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
        const film = mountFilm(canvas, night ? "basalt" : "porcelain", tour.filmStudy);
        tour.onFilm = film.draw;
        dispose = film.dispose;
        setReady("ready");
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
      <section className="town-film" aria-label={label}>
        <header className="town-film-head">
          <Clapperboard size={16} />
          {course || s.trial ? (
            <span className="town-film-tag">{course?.title ?? a.shortName}</span>
          ) : (
            <select
              aria-label="选择动画幕"
              value={a.act}
              onChange={(e) => tour.playAct(Number(e.currentTarget.value))}
            >
              {acts.map((item) => (
                <option key={item.act} value={item.act}>
                  第 {item.act} 幕 · {item.shortName}
                </option>
              ))}
            </select>
          )}
          <h2>{title}</h2>
          {!course && !s.trial && (
            <div className="town-playlist">
              <button type="button" onClick={() => tour.playAct(1)} title="从第一幕第一步开始">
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
            <FilmPlayhead tour={tour} s={s} label="动画播放进度" />
            <span className="town-film-time">
              {clock.time.toFixed(1)}s / {max.toFixed(0)}s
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
