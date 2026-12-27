import { Anchor, BookOpen, Check, Lock, Pause, Play, RotateCcw, X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { WAYPOINT_PINS } from "../../content/town/atlasMap";
import { signs, siteOf } from "../../content/town/catalogue";
import { acts, chapters, contrast, trialsAt } from "../../content/town/course";
import { actNames, courtName } from "../../content/town/courts";
import { inspectReading } from "../../content/town/probes";
import { pageDisplayTitle } from "../../content/wiki/param-display";
import type { ActId } from "../../sim/town/districts";
import { plotAt, waterLine } from "../../sim/town/park";
import { COURTYARD_GATES, GUILD_PAVILIONS, type GuildPavilionId } from "../../sim/town/pavilions";
import { isActUnlocked, isChapterCompleted } from "../../sim/town/progression";
import { MOORED_TOUR_BOATS } from "../../sim/town/storybookWorld";
import type { WaypointId } from "../../sim/town/waypoints";
import {
  cos,
  height,
  lotus,
  meadowHeight,
  type Point,
  point,
  pool,
  projected,
  sin,
  UNIT,
  wheel,
} from "../../sim/town/world";
import { type Distance, type View, zooms } from "../../viz2d/town/camera";
import { guidePoint, towers } from "../../viz2d/town/probe";
import { pavilionProjectedCenter } from "../../viz2d/town/villageProps";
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
  readonly suppressed?: boolean;
  readonly cameraMode?: Distance;
  readonly onSelectChapter?: (chapter: number) => void;
  readonly onOpenPavilion?: (id: GuildPavilionId) => void;
}

const ACT_CN = ["第一幕", "第二幕", "第三幕", "第四幕", "第五幕", "第六幕", "第七幕", "第八幕"] as const;
const ACT_SHORT_CN = ["一幕", "二幕", "三幕", "四幕", "五幕", "六幕", "七幕", "八幕"] as const;

export const BOOKHOUSE_BADGE_TITLES: Record<GuildPavilionId, string> = {
  G1: "北林原木活字书阁",
  G2: "镜湖琉璃星盘书房",
  G3: "浅滩翠竹茶香书斋",
  G4: "上埠双钟书船亭",
  G5: "西岸暖砖钟楼书屋",
  G6: "东坡铜轮齿轮档案馆",
  G7: "环洲廊桥古籍阁",
  G8: "南湾灯塔观星书塔",
};

interface ScreenRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function overlaps(a: ScreenRect, b: ScreenRect): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

function insideHudSafeZone(rect: ScreenRect, w: number, h: number): boolean {
  // Keep clear of viewport edges, top-left minimap (300px on 2K), top-right HUD, and bottom guide/lens bar
  const is2k = w >= 1800;
  const bottomClear = is2k ? 134 : 126;
  const minimapW = is2k ? 330 : 248;
  const minimapH = is2k ? 244 : 186;
  const topRightW = is2k ? 410 : 340;
  const topRightH = is2k ? 84 : 76;
  if (rect.x0 < 12 || rect.x1 > w - 12 || rect.y0 < 12 || rect.y1 > h - bottomClear) return false;
  if (overlaps(rect, { x0: 0, y0: 0, x1: minimapW, y1: minimapH })) return false;
  if (overlaps(rect, { x0: w - topRightW, y0: 0, x1: w, y1: topRightH })) return false;
  return true;
}

function chapterBadgeAnchor(chapter: number): Point {
  const plot = plotAt(chapter);
  if (plot) {
    const y = height(plot.x, plot.z);
    return point(plot.x, plot.z * sin - (y + 1.55) * cos);
  }
  switch (chapter) {
    case 17:
      return point(-17.93, -2.74 * sin - 1.55 * cos);
    case 18:
      return point(pool.x, (pool.z - 1.65) * sin - 0.85 * cos);
    case 19:
      return point(6.58, 4.99 * sin - 1.75 * cos);
    case 20:
      return point(wheel.x, wheel.z * sin - (wheel.y + 1.45) * cos);
    case 21:
      return point(lotus.x, lotus.z * sin - 1.65 * cos);
    case 22:
      return point(17.1, 9.73 * sin - 1.85 * cos);
    default:
      return guidePoint(chapter);
  }
}

const CHAPTER_ANCHORS: readonly {
  num: number;
  act: ActId;
  name: string;
  point: Point;
}[] = chapters.map((ch) => ({
  num: ch.num,
  act: ch.act as ActId,
  name: courtName(ch.num),
  point: chapterBadgeAnchor(ch.num),
}));

const PAVILION_ANCHORS: readonly {
  id: GuildPavilionId;
  act: ActId;
  label: string;
  point: Point;
}[] = GUILD_PAVILIONS.map((pav) => ({
  id: pav.id,
  act: pav.act,
  label: BOOKHOUSE_BADGE_TITLES[pav.id],
  point: pavilionProjectedCenter(pav),
}));

const GATE_ANCHORS: readonly {
  id: string;
  act: ActId;
  label: string;
  point: Point;
}[] = COURTYARD_GATES.map((gate) => {
  const y = meadowHeight(gate.x, gate.z);
  return {
    id: gate.id,
    act: gate.act,
    label: gate.label || `${ACT_CN[gate.act - 1]} · ${actNames[gate.act - 1]}`,
    point: point(gate.x, gate.z * sin - (y + 2.85) * cos),
  };
});

const PIER_NAME_BY_ID = new Map<WaypointId, string>(WAYPOINT_PINS.map((w) => [w.id, w.name]));

const BOAT_ANCHORS: readonly {
  id: string;
  pierId: WaypointId;
  act: ActId;
  label: string;
  point: Point;
}[] = MOORED_TOUR_BOATS.map((boat) => {
  const wy = waterLine(boat.x, boat.z);
  const pierName = PIER_NAME_BY_ID.get(boat.pierId) ?? boat.pierId;
  const canopyScreenLift = boat.spriteOrientation === "horizontal" ? 1.82 : 2.32;
  return {
    id: boat.id,
    pierId: boat.pierId,
    act: boat.act,
    label: pierName,
    point: point(boat.x, boat.z * sin - wy * cos - canopyScreenLift),
  };
});

const OVERVIEW_DISTRICT_ANCHORS: readonly {
  act: ActId;
  shortName: string;
  first: number;
  last: number;
  chapters: readonly number[];
  anchor: Point;
}[] = acts.map((a) => {
  const actId = a.act as ActId;
  const chNums = a.stops.map((stop) => stop.num);
  const pts: Point[] = chNums.map((n) => guidePoint(n));
  const pav = GUILD_PAVILIONS.find((p) => p.act === actId);
  if (pav) pts.push(pavilionProjectedCenter(pav));
  let sx = 0;
  let sy = 0;
  for (const p of pts) {
    sx += p.x;
    sy += p.y;
  }
  const n = Math.max(1, pts.length);
  return {
    act: actId,
    shortName: actNames[actId - 1]!,
    first: chNums[0]!,
    last: chNums.at(-1)!,
    chapters: chNums,
    anchor: { x: sx / n, y: sy / n },
  };
});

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
 * In-world walnut-brass chapter badges (01..40), custom bookhouse plaques (8),
 * welcome courtyard arch plaques, hover probe card, and split-screen comparison header.
 * All camera-coupled positioning mutates DOM refs inside tour.attach with zero React setState.
 */
export function StageOverlay({
  tour,
  s,
  expanded,
  suppressed = false,
  cameraMode,
  onSelectChapter,
  onOpenPavilion,
}: StageOverlayProps) {
  const probeBox = useRef<HTMLDivElement>(null);
  const chapterRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const pavilionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const gateRefs = useRef<(HTMLDivElement | null)[]>([]);
  const boatRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const overviewRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const activeStudies = studies(s);
  const study = activeStudies[0];
  const pin = s.pin ?? s.hover;
  const showWorldBadges = s.mode === "walk" && !s.trial && !hasFilm(s) && !suppressed;
  const mainlineTarget = !s.progression.freeRoam ? s.progression.unlockedChapter : -1;

  useLayoutEffect(() => {
    const hideDetailWorld = () => {
      for (const el of chapterRefs.current) if (el) el.hidden = true;
      for (const el of pavilionRefs.current) if (el) el.hidden = true;
      for (const el of gateRefs.current) if (el) el.hidden = true;
      for (const el of boatRefs.current) if (el) el.hidden = true;
    };
    const hideOverviewWorld = () => {
      for (const el of overviewRefs.current) if (el) el.hidden = true;
    };
    const hideAllWorld = () => {
      hideDetailWorld();
      hideOverviewWorld();
    };

    const placeAll = (view: View) => {
      const { w, h } = view;
      if (w <= 0 || h <= 0) return;

      let probeRect: ScreenRect | null = null;
      if (pin && probeBox.current && tour.projection) {
        const p = targetPoint(s, tour.projection);
        if (!p || p.x < 0 || p.x > w || p.y < 0 || p.y > h) {
          probeBox.current.hidden = true;
        } else {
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
          probeRect = { x0: px - 8, y0: py - 96, x1: px + cardW + 8, y1: py + 96 };
        }
      }

      if (!showWorldBadges) {
        hideAllWorld();
        return;
      }

      const viewSpanMetres = view.z > 0 ? w / (view.z * UNIT) : 999;
      const stops = zooms(w, h);
      const isOverview = cameraMode === "overview" || view.z <= stops.overview * 1.12 || viewSpanMetres > 52;
      const placed: ScreenRect[] = [];
      if (probeRect) placed.push(probeRect);

      const tryPlace = (
        el: HTMLElement | null,
        cx: number,
        cy: number,
        halfW: number,
        halfH: number,
        allowNudge = true,
        extraGuards: readonly ScreenRect[] = [],
      ) => {
        if (!el) return;
        const candidates = allowNudge ? [cy, cy - 26, cy + 22, cy - 48] : [cy];
        for (const yTry of candidates) {
          const rect: ScreenRect = {
            x0: cx - halfW,
            y0: yTry - halfH,
            x1: cx + halfW,
            y1: yTry + halfH,
          };
          if (!insideHudSafeZone(rect, w, h)) continue;
          if (placed.some((p) => overlaps(rect, p))) continue;
          if (extraGuards.some((g) => overlaps(rect, g))) continue;
          placed.push(rect);
          el.hidden = false;
          el.style.transform = `translate3d(${Math.round(cx)}px, ${Math.round(yTry)}px, 0) translate(-50%, -50%)`;
          return;
        }
        el.hidden = true;
      };

      // Bird's-eye overview (cameraMode === "overview" or > 52m span): show 8 clickable Act plaques
      if (isOverview) {
        hideDetailWorld();
        for (let i = 0; i < OVERVIEW_DISTRICT_ANCHORS.length; i++) {
          const d = OVERVIEW_DISTRICT_ANCHORS[i]!;
          const el = overviewRefs.current[i] ?? null;
          if (!el) continue;
          const pt = screenPoint(d.anchor, view);
          const halfW = 88;
          const halfH = 26;
          const candidates: readonly (readonly [number, number])[] = [
            [pt.x, pt.y],
            [pt.x, pt.y - 34],
            [pt.x, pt.y + 34],
            [pt.x + 56, pt.y],
            [pt.x - 56, pt.y],
            [pt.x + 64, pt.y + 38],
            [pt.x - 64, pt.y - 38],
          ];
          let placedOne = false;
          for (const [xTry, yTry] of candidates) {
            const rect: ScreenRect = {
              x0: xTry - halfW,
              y0: yTry - halfH,
              x1: xTry + halfW,
              y1: yTry + halfH,
            };
            if (!insideHudSafeZone(rect, w, h)) continue;
            if (placed.some((p) => overlaps(rect, p))) continue;
            placed.push(rect);
            el.hidden = false;
            el.style.transform = `translate3d(${Math.round(xTry)}px, ${Math.round(yTry)}px, 0) translate(-50%, -50%)`;
            placedOne = true;
            break;
          }
          if (!placedOne) el.hidden = true;
        }
        return;
      }

      hideOverviewWorld();
      const pxPerMetre = view.z * UNIT;

      // Protect protagonist sprite and bookhouse facades from floating badge overlap
      const subjectGuards: ScreenRect[] = [];
      const heroTelemetry = tour.stage?.getTelemetry();
      if (heroTelemetry) {
        const hp = screenPoint(projected(heroTelemetry.worldPoint), view);
        subjectGuards.push({
          x0: hp.x - 22,
          y0: hp.y - 54,
          x1: hp.x + 22,
          y1: hp.y + 8,
        });
      }
      for (const pav of PAVILION_ANCHORS) {
        const pp = screenPoint(pav.point, view);
        if (pp.x < -160 || pp.x > w + 160 || pp.y < -160 || pp.y > h + 160) continue;
        const bw = (pav.act === 8 ? 0.85 : 1.45) * pxPerMetre;
        const bhTop = (pav.act === 8 ? 1.5 : 0.75) * pxPerMetre;
        const bhBot = 0.85 * pxPerMetre;
        subjectGuards.push({
          x0: pp.x - bw,
          y0: pp.y - bhTop,
          x1: pp.x + bw,
          y1: pp.y + bhBot,
        });
      }

      // Priority 1: All visible chapter badges anchored directly at each apparatus top beam
      const unlockedOrder: number[] = [];
      const lockedOrder: number[] = [];
      for (let i = 0; i < CHAPTER_ANCHORS.length; i++) {
        const anchor = CHAPTER_ANCHORS[i]!;
        if (anchor.num === mainlineTarget) unlockedOrder.unshift(i);
        else if (isActUnlocked(s.progression, anchor.act)) unlockedOrder.push(i);
        else lockedOrder.push(i);
      }
      for (const idx of [...unlockedOrder, ...lockedOrder]) {
        const anchor = CHAPTER_ANCHORS[idx]!;
        const el = chapterRefs.current[idx] ?? null;
        if (!el) continue;
        const pt = screenPoint(anchor.point, view);
        const estHalfW = Math.min(118, 48 + anchor.name.length * 7.2);
        tryPlace(el, pt.x, pt.y, estHalfW, 17, true, subjectGuards);
      }

      // Priority 2: Courtyard arch gate wooden plaques
      for (let i = 0; i < GATE_ANCHORS.length; i++) {
        const gate = GATE_ANCHORS[i]!;
        const el = gateRefs.current[i] ?? null;
        if (!el) continue;
        const pt = screenPoint(gate.point, view);
        const estHalfW = Math.min(108, 28 + gate.label.length * 7.0);
        tryPlace(el, pt.x, pt.y, estHalfW, 17, false);
      }

      // Priority 3: 8 Custom bookhouse plaques lifted cleanly above each roof ridge / lighthouse cupola
      for (let i = 0; i < PAVILION_ANCHORS.length; i++) {
        const pav = PAVILION_ANCHORS[i]!;
        const el = pavilionRefs.current[i] ?? null;
        if (!el) continue;
        const pavLift = (pav.act === 8 ? 4.75 : 3.95) * cos * pxPerMetre;
        const pt = screenPoint(pav.point, view);
        const estHalfW = Math.min(104, 28 + pav.label.length * 7.0);
        tryPlace(el, pt.x, pt.y - pavLift, estHalfW, 17, true);
      }

      // Priority 4: 9 Moored tour boat berth plaques floating cleanly above striped canopies
      for (let i = 0; i < BOAT_ANCHORS.length; i++) {
        const boat = BOAT_ANCHORS[i]!;
        const el = boatRefs.current[i] ?? null;
        if (!el) continue;
        const pt = screenPoint(boat.point, view);
        const estHalfW = Math.min(92, 26 + boat.label.length * 6.5);
        tryPlace(el, pt.x, pt.y, estHalfW, 15, true, subjectGuards);
      }
    };

    const detach = tour.attach(placeAll);
    if (!showWorldBadges) hideAllWorld();
    return detach;
  }, [tour, s, pin, showWorldBadges, mainlineTarget, cameraMode]);

  const page = pin?.kind === "anchor" ? sourceFor(pin) : null;
  const spot =
    pin && page
      ? { label: signs[siteOf(pin).kind], value: pageDisplayTitle(page), formula: page.summary }
      : pin
        ? inspectReading(pin, tour.projection?.time ?? 0, study)
        : null;
  const sealChapter = pin ? `#${String(pin.chapter).padStart(2, "0")} ${courtName(pin.chapter)}` : "";

  return (
    <div className="town-stage-overlay" data-testid="stage-overlay">
      {showWorldBadges && (
        <section className="town-world-labels" aria-label="场景机关与书屋铭牌">
          {CHAPTER_ANCHORS.map((ch, idx) => {
            const completed = isChapterCompleted(s.progression, ch.num);
            const actLocked = !isActUnlocked(s.progression, ch.act);
            const isMain = ch.num === mainlineTarget;
            return (
              <button
                key={ch.num}
                ref={(el) => {
                  chapterRefs.current[idx] = el;
                }}
                type="button"
                hidden
                className="town-scene-seal town-scene-seal--chapter"
                data-testid={`world-chapter-badge-${ch.num}`}
                data-act={ch.act}
                data-completed={completed || undefined}
                data-locked={actLocked || undefined}
                data-main-target={isMain || undefined}
                title={
                  actLocked
                    ? `${ACT_CN[ch.act - 1]} · #${String(ch.num).padStart(2, "0")} ${ch.name}（待解锁，点击提示主线或切换自由探索）`
                    : `点击前往 ${ACT_CN[ch.act - 1]} · #${String(ch.num).padStart(2, "0")} ${ch.name} 并打开机关手账`
                }
                onClick={() => {
                  if (actLocked) {
                    tour.onLockedBoundary?.(ch.act);
                    return;
                  }
                  onSelectChapter?.(ch.num);
                }}
              >
                <span className="town-scene-seal-num">
                  {ACT_SHORT_CN[ch.act - 1]} · {String(ch.num).padStart(2, "0")}
                </span>
                <span className="town-scene-seal-name">{ch.name}</span>
                {completed && (
                  <span className="town-scene-seal-check" aria-hidden="true">
                    <Check size={11} strokeWidth={3} />
                  </span>
                )}
                {!completed && actLocked && (
                  <span className="town-scene-seal-lock" aria-hidden="true">
                    <Lock size={11} strokeWidth={2.4} />
                  </span>
                )}
              </button>
            );
          })}
          {PAVILION_ANCHORS.map((pav, idx) => (
            <button
              key={pav.id}
              ref={(el) => {
                pavilionRefs.current[idx] = el;
              }}
              type="button"
              hidden
              className="town-scene-seal town-scene-seal--pavilion"
              data-testid={`world-pavilion-badge-${pav.id}`}
              title={`打开 ${pav.label}（本幕藏书与参数阀）`}
              onClick={() => onOpenPavilion?.(pav.id)}
            >
              <BookOpen size={12} />
              <span className="town-scene-seal-name">{pav.label}</span>
            </button>
          ))}
          {GATE_ANCHORS.map((gate, idx) => {
            const locked = !isActUnlocked(s.progression, gate.act);
            return (
              <div
                key={gate.id}
                ref={(el) => {
                  gateRefs.current[idx] = el;
                }}
                hidden
                className="town-world-gate"
                data-testid={`world-gate-plaque-${gate.id}`}
                data-locked={locked || undefined}
                aria-hidden="true"
              >
                {locked ? (
                  <>
                    <Lock size={11} />
                    <span>{gate.label}</span>
                  </>
                ) : (
                  <>
                    <span className="town-gate-rivet" />
                    <span>{gate.label}</span>
                    <span className="town-gate-rivet" />
                  </>
                )}
              </div>
            );
          })}
          {BOAT_ANCHORS.map((boat, idx) => (
            <button
              key={boat.id}
              ref={(el) => {
                boatRefs.current[idx] = el;
              }}
              type="button"
              hidden
              className="town-scene-seal town-scene-seal--boat"
              data-testid={`world-boat-badge-${boat.pierId}`}
              title={`点击登上 ${boat.label} 游船顺流摆渡`}
              onClick={() => tour.onPickPier?.(boat.pierId)}
            >
              <Anchor size={11} />
              <span className="town-scene-seal-name">{boat.label}</span>
            </button>
          ))}
          {OVERVIEW_DISTRICT_ANCHORS.map((d, idx) => {
            const actLocked = !isActUnlocked(s.progression, d.act);
            const completedInAct = d.chapters.filter((ch) => isChapterCompleted(s.progression, ch)).length;
            const rangeText = `#${String(d.first).padStart(2, "0")}–#${String(d.last).padStart(2, "0")}`;
            return (
              <button
                key={`overview-${d.act}`}
                ref={(el) => {
                  overviewRefs.current[idx] = el;
                }}
                type="button"
                hidden
                className="town-overview-district"
                data-testid={`overview-district-badge-${d.act}`}
                data-locked={actLocked || undefined}
                title={`点击推镜进入 0${d.act} · ${d.shortName}（${rangeText}）漫游视角`}
                onClick={() => {
                  tour.roam();
                  tour.stage?.select("stroll", d.anchor);
                }}
              >
                <span className="town-overview-title">
                  <span className="town-overview-num">0{d.act}</span>
                  <span className="town-overview-name">{d.shortName}</span>
                  {actLocked ? (
                    <Lock size={12} aria-hidden="true" />
                  ) : (
                    <span className="town-overview-prog">
                      {completedInAct}/{d.chapters.length}
                    </span>
                  )}
                </span>
                <span className="town-overview-range">{rangeText} · 点击入园</span>
              </button>
            );
          })}
        </section>
      )}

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
