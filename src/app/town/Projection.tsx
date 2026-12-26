import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Columns2,
  ListFilter,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import { signs, siteOf } from "../../content/town/catalogue";
import { actAt, atTime, chapterAt, contrast, trialsAt } from "../../content/town/course";
import { courtName } from "../../content/town/courts";
import { experiment } from "../../content/town/lessons";
import { inspectReading } from "../../content/town/probes";
import { type Row, readings } from "../../content/town/readings";
import { pageDisplayTitle } from "../../content/wiki/param-display";
import { type Study, shotSeconds } from "../../sim/town/demonstration";
import { UNIT } from "../../sim/town/world";
import { towers } from "../../viz2d/town/probe";
import { Citations, sourceFor } from "./Library";
import {
  clockOf,
  duration,
  hasFilm,
  isPlaying,
  screenPoint,
  studies,
  type Tour,
  type TourState,
  targetPoint,
} from "./tour";

export interface Guided {
  tour: Tour;
  s: TourState;
}
export function Matrix({ rows }: { rows: Row[] }) {
  return (
    <div className="town-matrix">
      {rows.map((r, n) => (
        <div
          key={r.name + (rows[n - 1]?.name === r.name ? "-next" : "")}
          data-channel={r.tone}
          className="town-row"
        >
          <span>{r.name}</span>
          {r.values.map((v, j) => (
            <b key={r.name + String(j)} data-live={j === r.active}>
              {String(v).replace(/-(?=\d)/g, "−")}
            </b>
          ))}
        </div>
      ))}
    </div>
  );
}
function ExperimentSide({ study }: { study: Study }) {
  const branch = study.branch!;
  return (
    <section data-side={branch.side}>
      <h3>
        <b>{branch.side ? "B" : "A"}</b>
        {contrast(branch.test).cases[branch.side]}
      </h3>
      <div className="town-counter">
        {branch.ms.toFixed(2)} ms　·　
        {branch.test === "long" || branch.test === "stream" || branch.test === "reuse" ? "Token" : "事件"}{" "}
        {branch.token}
      </div>
      <Matrix rows={readings(study)} />
    </section>
  );
}
function Duel({ tour, s }: Guided) {
  const trial = s.trial!;
  const [left, right] = studies(s);
  const tests = trialsAt(trial.origin.act, trial.origin.phase);
  return (
    <div className="town-duel" data-testid="comparison">
      <ExperimentSide study={left!} />
      <ExperimentSide study={right!} />
      <div className="town-hud town-align">
        {tests.length > 1 && (
          <select
            aria-label="对照条件"
            value={trial.test}
            onChange={(e) => tour.compare(tests.find((t) => t === e.currentTarget.value))}
          >
            {tests.map((t) => (
              <option key={t} value={t}>
                {contrast(t).name}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          aria-pressed={trial.sync === "ms"}
          onClick={() => trial.sync !== "ms" && tour.align()}
        >
          物理时间 · ms
        </button>
        <button
          type="button"
          aria-pressed={trial.sync === "token"}
          onClick={() => trial.sync !== "token" && tour.align()}
        >
          词序 · Token Index
        </button>
        <button type="button" aria-label="退出对照" onClick={() => tour.compare()}>
          <X size={15} />
          <kbd>C</kbd>
        </button>
      </div>
    </div>
  );
}
export function Projection({ tour, s, expanded }: { tour: Tour; s: TourState; expanded: boolean }) {
  const lineId = useId();
  const overlay = useRef<HTMLDivElement>(null);
  const leader = useRef<SVGPathElement>(null);
  const target = useRef<SVGCircleElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const pin = s.pin ?? s.hover;
  const show = !!pin || s.mode === "main";
  useLayoutEffect(() => {
    if (!show || s.trial) return;
    let lastX = -1,
      lastY = -1,
      lastW = 0,
      lastH = 0;
    const position = () => {
      const proj = tour.projection,
        box = overlay.current;
      if (!proj || !box || !note.current) return;
      const p = targetPoint(s, proj);
      const { w, h } = proj.view;
      if (!p || p.x < 0 || p.x > w || p.y < 0 || p.y > h) {
        box.hidden = true;
        return;
      }
      if (!box.hidden && lastX === p.x && lastY === p.y && lastW === w && lastH === h) return;
      lastX = p.x;
      lastY = p.y;
      lastW = w;
      lastH = h;
      box.hidden = false;
      // Measure only the projected target. Anchor the note by its inner edge
      // so a first hover or a new matrix never forces a document layout.
      if (s.hover) {
        const meter = proj.view.z * UNIT;
        // Protect the selected object, and all four lenses during the
        // multi-rank investigation. Choose an outside edge if there is room.
        const tower = s.hover.kind === "tower";
        const x0 = tower ? screenPoint(towers[0]!, proj.view).x : p.x;
        const x1 = tower ? screenPoint(towers[3]!, proj.view).x : p.x;
        const r = meter * (tower ? 0.78 : s.hover.kind === "crystal" ? 0.35 : 0.59) + 14;
        const width = Math.min(0.43 * w, 330);
        let left = x0 - r - width,
          end = x1 + r;
        const free = end + width < w - 12 || left > 12;
        if (!free) {
          left = p.x - width - 18;
          end = p.x + 18;
        }
        const after = end + width < w - 12 && (left < 12 || p.x >= w * 0.5);
        const px = Math.max(8, Math.min(w - width - 8, after ? end : left));
        const y = Math.max(
          expanded ? 0.43 * h : 132,
          Math.min(h - (expanded ? 0.4 * h : 130), p.y - (tower && !free ? h * 0.209 : 0)),
        );
        note.current.style.transform = `translate(${px}px,${y}px) translateY(-50%)`;
        note.current.dataset.edge = after ? "left" : "right";
        return;
      }
      if (!target.current || !leader.current) return;
      delete note.current.dataset.edge;
      const pct = w < 775 ? 0.429 : 0.3;
      const edge = w * 0.027 + Math.min(w * pct, pin ? 330 : 461);
      // Compare with the CSS width cap. On wide screens even the outer
      // clock and the first beacon leave room for a note to their left.
      const right = p.x < edge + 10;
      const anchor = right ? w - edge : edge;
      const y = Math.max((expanded ? 0.37 : 0.22) * h, Math.min(0.57 * h, p.y - 0.12 * h));
      note.current.style.transform = `translate(${anchor}px,${y}px) translate(${right ? 0 : -100}%,-50%)`;
      note.current.style.justifyItems = right ? "start" : "end";
      const dx = right ? 1 : -1;
      target.current.setAttribute("cx", String(p.x));
      target.current.setAttribute("cy", String(p.y));
      leader.current.setAttribute(
        "d",
        `M${p.x + dx * 6} ${p.y} L${p.x + dx * Math.min(w * 0.085, Math.abs(anchor - p.x) * 0.65)} ${y} H${anchor}`,
      );
    };
    tour.onProject = position;
    position();
    return () => {
      tour.onProject = null;
    };
  }, [s, tour, show, pin, expanded]);
  if (s.trial) return <Duel tour={tour} s={s} />;
  if (!show) return null;
  const study = studies(s)[0];
  const page = pin?.kind === "anchor" ? sourceFor(pin) : null;
  const prompt = s.game
    ? pin?.kind === "tower"
      ? "单击选择该卡"
      : (pin?.kind === "side" && s.game.settings.id === 2) ||
          (pin?.chapter === 21 && s.game.settings.id === 3 && pin.kind === "court") ||
          (pin?.chapter === 35 && pin.index === 1 && s.game.settings.id === 4)
        ? "单击切换"
        : "单击追踪此处"
    : "点击钉住";
  const spot =
    pin && page
      ? { label: signs[siteOf(pin).kind], value: pageDisplayTitle(page), formula: page.summary }
      : pin
        ? inspectReading(pin, tour.projection?.time ?? 0, study, s.game?.result?.logs)
        : null;
  return (
    <div ref={overlay} className="town-guide" data-testid={spot ? "probe" : "in-situ"}>
      {!s.hover && (
        <svg width="100%" height="100%" aria-hidden="true">
          <defs>
            <g id={lineId} fill="none" strokeLinejoin="round">
              <path ref={leader} />
              <circle ref={target} r="5" />
            </g>
          </defs>
          <use href={`#${lineId}`} stroke="#281c16" strokeOpacity=".72" strokeWidth="3.5" />
          <use href={`#${lineId}`} stroke="currentColor" strokeWidth="1.5" />
        </svg>
      )}
      <div className="town-note" ref={note}>
        {spot ? (
          <div className="town-reading">
            <strong>{spot.label}</strong>
            <b>{spot.value}</b>
            {!s.pin && <span>{prompt}　·　按住 Shift 查看依据</span>}
            {!s.pin && expanded && (
              <div className="town-evidence">
                {spot.formula}
                {s.game && pin?.kind === "tower" ? (
                  <code>CASE-01 · 原始启动日志</code>
                ) : (
                  pin && <Citations id={siteOf(pin).id} mini />
                )}
              </div>
            )}
          </div>
        ) : (
          study && (
            <>
              <h3>
                <span>#{study.chapter}</span>
                {courtName(study.chapter)}
              </h3>
              <Matrix rows={readings(study)} />
            </>
          )
        )}
      </div>
    </div>
  );
}

// Scrubbing freezes the single scene clock. On release only a running
// clock resumes; manual stepping and a paused drag stay at the chosen frame.
export function Playhead({
  tour,
  s,
  label,
  disabled = false,
}: Guided & { label: string; disabled?: boolean }) {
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
      disabled={disabled}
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

export function Timeline({ tour, s }: Guided) {
  const a = actAt(chapterAt(s.chapter).act);
  const lesson = s.mode === "lesson" ? experiment(s.lesson, s.inputs) : null;
  const phases = lesson?.phases ?? a.steps;
  const clock = clockOf(s),
    max = duration(s);
  const { phase } = atTime(clock.time, phases.length);
  const step = phases[phase]!;
  const text = s.trial ? contrast(s.trial.test).caption : step.caption;
  const running = isPlaying(s);
  const atEnd = clock.time >= max;
  const back = !lesson && phase === 0 && a.act > 1;
  const forward = !lesson && phase === phases.length - 1 && a.act < 8;
  function seekStep(delta: number) {
    const adjacent = delta === 1 ? forward : back;
    if (!adjacent) {
      tour.seek((phase + delta) * shotSeconds);
      return;
    }
    const next = actAt(a.act + delta);
    tour.visitStep(next.act, delta > 0 ? 0 : next.steps.length - 1, running);
  }
  return (
    <section className="town-timeline" aria-label="推演时间轴">
      <div className="town-subtitle" title={text}>
        {text}
      </div>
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
              aria-label={back ? "上一幕" : "上一步"}
              title={back ? "回到上一幕最后一步" : "上一步"}
              disabled={!back && phase === 0}
              onClick={() => seekStep(-1)}
            >
              <ChevronLeft size={16} />
            </button>
            <span className="town-step">
              {lesson ? "专题" : `第 ${a.act} 幕`} · 第 {phase + 1}/{phases.length} 步　{step.label}
            </span>
            <button
              type="button"
              aria-label={forward ? "下一幕" : "下一步"}
              title={forward ? "接着进入下一幕" : "下一步"}
              disabled={!forward && phase === phases.length - 1}
              onClick={() => seekStep(1)}
            >
              {forward && atEnd ? "下一幕" : null}
              <ChevronRight size={16} />
            </button>
          </>
        )}
        <Playhead tour={tour} s={s} label="推演进度" />
        <time>
          {clock.time.toFixed(1)} / {max.toFixed(1)} s
        </time>
        {hasFilm(s) && (
          <button type="button" aria-pressed={s.film} onClick={tour.toggleFilm}>
            <Clapperboard size={15} />
            {s.trial ? "原版图解" : "原版动画"}
          </button>
        )}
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
