import { BookOpen, Pause, Play, RotateCcw, X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { signs, siteOf } from "../../content/town/catalogue";
import { contrast, trialsAt } from "../../content/town/course";
import { courtName } from "../../content/town/courts";
import { inspectReading } from "../../content/town/probes";
import { pageDisplayTitle } from "../../content/wiki/param-display";
import { UNIT } from "../../sim/town/world";
import type { View } from "../../viz2d/town/camera";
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

export interface StageOverlayProps {
  readonly tour: Tour;
  readonly s: TourState;
  readonly expanded: boolean;
}

function StageDuelHeader({ tour, s }: { readonly tour: Tour; readonly s: TourState }) {
  const trial = s.trial!;
  const [left, right] = studies(s);
  const tests = trialsAt(trial.origin.act, trial.origin.phase);
  const comp = contrast(trial.test);
  const running = isPlaying(s);

  return (
    <>
      <div className="town-stage-duel-bar" data-testid="stage-comparison">
        {left?.branch && (
          <div className="town-duel-card" data-side="0">
            <b>A 基线</b>
            {comp.cases[0]} · {left.branch.ms.toFixed(1)} ms · #{left.branch.token}
          </div>
        )}
        {right?.branch && (
          <div className="town-duel-card" data-side="1">
            <b>B 新机制</b>
            {comp.cases[1]} · {right.branch.ms.toFixed(1)} ms · #{right.branch.token}
          </div>
        )}
      </div>
      <div className="town-hud town-align">
        <button type="button" aria-label={running ? "暂停对照" : "继续对照"} onClick={tour.toggle}>
          {running ? <Pause size={14} /> : <Play size={14} />}
        </button>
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
    </>
  );
}

function DuelTransportBar({ tour, s }: { readonly tour: Tour; readonly s: TourState }) {
  const resume = useRef(false);
  const trial = s.trial!;
  const comp = contrast(trial.test);
  const clock = clockOf(s);
  const max = duration(s);
  const running = isPlaying(s);
  const atEnd = clock.time >= max - 0.01;

  const stopDrag = () => {
    if (!resume.current) return;
    resume.current = false;
    const state = tour.get();
    if (clockOf(state).time < duration(state)) tour.toggle();
  };

  return (
    <section className="town-duel-transport" aria-label="同屏对照进度控制" data-testid="duel-transport">
      <p className="town-film-subtitle" title={comp.caption}>
        {comp.caption}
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
        <input
          type="range"
          min={0}
          max={max}
          step={0.001}
          aria-label="对照播放进度"
          value={clock.time}
          aria-valuetext={`${clock.time.toFixed(1)} 秒`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            resume.current = isPlaying(s);
            if (resume.current) tour.seek(clock.time);
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerUp={stopDrag}
          onLostPointerCapture={stopDrag}
          onPointerCancel={stopDrag}
          onChange={(e) => tour.seek(e.currentTarget.valueAsNumber)}
        />
        <span className="town-film-time">
          {clock.time.toFixed(1)}s / {max.toFixed(0)}s
        </span>
        <button
          type="button"
          className="town-film-pill"
          aria-pressed={s.panel === "details"}
          onClick={() => tour.panel("details")}
        >
          <BookOpen size={14} />
          详解
        </button>
        <button type="button" className="town-film-pill" onClick={() => tour.compare()}>
          <X size={14} />
          退出对照
        </button>
      </div>
    </section>
  );
}

/**
 * Clean courtyard hover/pin probe card and split-screen comparison header.
 * Floating 3D-stage badges/bubbles/plaques are disabled so the world stays uncluttered
 * while original 2D mechanism animations play inside the Integrated Workshop Theater Frame.
 */
export function StageOverlay({ tour, s, expanded }: StageOverlayProps) {
  const probeBox = useRef<HTMLDivElement>(null);
  const activeStudies = studies(s);
  const study = activeStudies[0];
  const pin = s.pin ?? s.hover;

  useLayoutEffect(() => {
    const placeProbe = (view: View) => {
      const { w, h } = view;
      if (w <= 0 || h <= 0) return;
      if (pin && probeBox.current && tour.projection) {
        const p = targetPoint(s, tour.projection);
        if (!p || p.x < 0 || p.x > w || p.y < 0 || p.y > h) {
          probeBox.current.hidden = true;
          return;
        }
        probeBox.current.hidden = false;
        const meter = view.z * UNIT;
        const isTower = pin.kind === "tower";
        const x0 = isTower ? screenPoint(towers[0]!, view).x : p.x;
        const x1 = isTower ? screenPoint(towers[3]!, view).x : p.x;
        const r = meter * (isTower ? 0.78 : pin.kind === "crystal" ? 0.35 : 0.59) + 14;
        const cardW = Math.min(0.43 * w, 330);
        const left = x0 - r - cardW;
        const end = x1 + r;
        const after = end + cardW < w - 12 && (left < 12 || p.x >= w * 0.5);
        const px = Math.max(8, Math.min(w - cardW - 8, after ? end : Math.max(8, left)));
        const py = Math.max(128, Math.min(h - 148, p.y));
        probeBox.current.style.transform = `translate3d(${Math.round(px)}px, ${Math.round(py)}px, 0) translateY(-50%)`;
      }
    };
    return tour.attach(placeProbe);
  }, [tour, s, pin]);

  const page = pin?.kind === "anchor" ? sourceFor(pin) : null;
  const spot =
    pin && page
      ? { label: signs[siteOf(pin).kind], value: pageDisplayTitle(page), formula: page.summary }
      : pin
        ? inspectReading(pin, tour.projection?.time ?? 0, study, s.game?.result?.logs)
        : null;
  const sealChapter = pin ? `#${String(pin.chapter).padStart(2, "0")} ${courtName(pin.chapter)}` : "";

  return (
    <div className="town-stage-overlay" data-testid="stage-overlay">
      {s.trial && <StageDuelHeader tour={tour} s={s} />}
      {s.trial && !hasFilm(s) && <DuelTransportBar tour={tour} s={s} />}

      {spot && pin && !s.trial && !s.pin && (
        <div ref={probeBox} className="town-note town-hover-plaque" data-edge="left" data-testid="probe">
          <div className="town-reading">
            <div className="town-plaque-seal">
              <span className="town-plaque-badge">{sealChapter}</span>
              <strong>{spot.label}</strong>
            </div>
            <b className="town-plaque-value">{spot.value}</b>
            <span className="town-plaque-hint">点击展开手账 · 按住 Shift 速览公式</span>
            {expanded && (
              <div className="town-evidence">
                {spot.formula}
                <Citations id={siteOf(pin).id} mini />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
