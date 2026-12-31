import {
  BookOpen,
  Check,
  Film as FilmIcon,
  Lock,
  MessageSquare,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import { lazy, Suspense, useLayoutEffect, useRef } from "react";
import { ACT_FLAGSHIPS } from "../../content/town/actFlagships";
import { actCenterpieceChapter, actPhaseAt, acts, contrast, trialsAt } from "../../content/town/course";
import { courtName } from "../../content/town/courts";
import { GUILD_PAVILION_LORE } from "../../content/town/guildPavilions";
import {
  anchorById,
  NPC_ANCHORS,
  type NpcAnchorMeta,
  resolveNpcWorldCoord,
  toNpcVisualAnchor,
} from "../../content/town/npcAnchors";
import type { ActId } from "../../sim/town/districts";
import { ACT_ENCLAVES } from "../../sim/town/enclaves";
import { plotAt } from "../../sim/town/park";
import { GUILD_PAVILIONS, type GuildPavilionId, type GuildPavilionNode } from "../../sim/town/pavilions";
import { isActUnlocked, isChapterCompleted } from "../../sim/town/progression";
import { formatMathMinus } from "../../sim/town/rpgStation";
import type { ShibaCompanionFrame } from "../../sim/town/shibaCompanion";
import { cos, height, type Point, point, pool, projected, sin, UNIT } from "../../sim/town/world";
import { type Distance, type View, zooms } from "../../viz2d/town/camera";
import { npcScreenAnchor, SHIBA_STATION_ID } from "../../viz2d/town/npcStations";
import { guidePoint, towers } from "../../viz2d/town/probe";
import { NPC_INTERACT_RADIUS_M, resolveInteractTarget } from "../../viz2d/town/stage";
import { pavilionProjectedCenter, pavilionScreenAnchor } from "../../viz2d/town/villageProps";
import { TownLazyBoundary } from "./TownLazyBoundary";
import {
  canToggleFilm,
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

const LazyProbeHoverCard = lazy(() =>
  import("./ProbeHoverCard").then((m) => ({ default: m.ProbeHoverCard })),
);

export interface StageOverlayProps {
  readonly tour: Tour;
  readonly s: TourState;
  readonly expanded: boolean;
  readonly suppressed?: boolean;
  readonly cameraMode?: Distance;
  readonly hoveredNpcId?: string | null;
  readonly heroPosition?: { readonly x: number; readonly z: number } | null;
  readonly onOpenPavilion?: (id: GuildPavilionId) => void;
  readonly onOpenNpc?: (stationId: string) => void;
  readonly onDuelBarHeightChange?: ((heightPx: number) => void) | undefined;
}

const ACT_CN = ["第一幕", "第二幕", "第三幕", "第四幕", "第五幕", "第六幕", "第七幕", "第八幕"] as const;

export { NPC_INTERACT_RADIUS_M };

export const BOOKHOUSE_BADGE_TITLES: Record<GuildPavilionId, string> = {
  G1: GUILD_PAVILION_LORE.G1.title,
  G2: GUILD_PAVILION_LORE.G2.title,
  G3: GUILD_PAVILION_LORE.G3.title,
  G4: GUILD_PAVILION_LORE.G4.title,
  G5: GUILD_PAVILION_LORE.G5.title,
  G6: GUILD_PAVILION_LORE.G6.title,
  G7: GUILD_PAVILION_LORE.G7.title,
  G8: GUILD_PAVILION_LORE.G8.title,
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

function centerpieceBadgeAnchor(chapter: number): Point {
  if (chapter === 18) {
    return point(pool.x, (pool.z - 1.65) * sin - 0.85 * cos);
  }
  const plot = plotAt(chapter);
  if (plot) {
    const y = height(plot.x, plot.z);
    return point(plot.x, plot.z * sin - (y + 1.68) * cos);
  }
  return guidePoint(chapter);
}

const CENTERPIECE_ANCHORS: readonly {
  act: ActId;
  chapter: number;
  name: string;
  point: Point;
}[] = acts.map((a) => {
  const act = a.act as ActId;
  const chapter = actCenterpieceChapter(act);
  return {
    act,
    chapter,
    name: courtName(chapter),
    point: centerpieceBadgeAnchor(chapter),
  };
});

const PAVILION_ANCHORS: readonly {
  id: GuildPavilionId;
  act: ActId;
  label: string;
  node: GuildPavilionNode;
  point: Point;
}[] = GUILD_PAVILIONS.map((pav) => ({
  id: pav.id,
  act: pav.act,
  label: BOOKHOUSE_BADGE_TITLES[pav.id],
  node: pav,
  point: pavilionProjectedCenter(pav),
}));

const OVERVIEW_DISTRICT_ANCHORS: readonly {
  act: ActId;
  shortName: string;
  first: number;
  last: number;
  chapters: readonly number[];
  anchor: Point;
  spanX: number;
  spanZ: number;
  bounds: readonly [number, number, number, number];
  elevation: number;
}[] = ACT_ENCLAVES.map((enclave) => {
  const actId = enclave.act as ActId;
  const a = acts[actId - 1]!;
  const chNums = a.stops.map((stop) => stop.num);
  const [x0, z0, x1, z1] = enclave.plazaBounds;
  return {
    act: actId,
    shortName: enclave.name,
    first: chNums[0]!,
    last: chNums.at(-1)!,
    chapters: chNums,
    anchor: enclave.cameraFocusPoint,
    spanX: x1 - x0,
    spanZ: z1 - z0,
    bounds: enclave.plazaBounds,
    elevation: enclave.elevation,
  };
});

function resolveNpcPromptCoord(
  npc: NpcAnchorMeta,
  shiba?: ShibaCompanionFrame | null,
): { readonly x: number; readonly z: number } {
  if (npc.id === SHIBA_STATION_ID && shiba) {
    return { x: shiba.x, z: shiba.z };
  }
  return resolveNpcWorldCoord(npc);
}

export function resolvePromptNpc(
  hoveredNpcId: string | null | undefined,
  heroPos: { readonly x: number; readonly z: number } | null | undefined,
  shiba?: ShibaCompanionFrame | null,
): NpcAnchorMeta | null {
  if (hoveredNpcId) {
    const hovered = anchorById(hoveredNpcId);
    if (hovered) return hovered;
  }
  if (!heroPos) return null;
  let best: NpcAnchorMeta | null = null;
  let bestDist = NPC_INTERACT_RADIUS_M;
  for (const st of NPC_ANCHORS) {
    const coord = resolveNpcPromptCoord(st, shiba);
    const d = Math.hypot(coord.x - heroPos.x, coord.z - heroPos.z);
    if (d <= bestDist) {
      bestDist = d;
      best = st;
    }
  }
  return best;
}

function isNpcWithinKeyRange(
  npc: NpcAnchorMeta,
  heroPos: { readonly x: number; readonly z: number } | null | undefined,
  shiba?: ShibaCompanionFrame | null,
): boolean {
  if (!heroPos) return false;
  const coord = resolveNpcPromptCoord(npc, shiba);
  return Math.hypot(coord.x - heroPos.x, coord.z - heroPos.z) <= NPC_INTERACT_RADIUS_M;
}

function formatNpcChapterTag(station: NpcAnchorMeta): string {
  if (!station.spineChapters.length) return `0${station.act}幕`;
  return station.spineChapters.map((n) => `#${String(n).padStart(2, "0")}`).join("·");
}

function buildSequentialRibbonPath(pts: readonly { x: number; y: number }[]): string {
  if (pts.length < 2) return "";
  const segs: string[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i]!;
    const p1 = pts[i + 1]!;
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy);
    if (len < 28) continue;
    const padStart = Math.min(46, len * 0.24);
    const padEnd = Math.min(52, len * 0.28);
    const sx = p0.x + (dx / len) * padStart;
    const sy = p0.y + (dy / len) * padStart;
    const ex = p1.x - (dx / len) * padEnd;
    const ey = p1.y - (dy / len) * padEnd;
    segs.push(`M ${Math.round(sx)} ${Math.round(sy)} L ${Math.round(ex)} ${Math.round(ey)}`);
  }
  return segs.join(" ");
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

function DuelTransportBar({
  tour,
  s,
  onHeightChange,
}: {
  readonly tour: Tour;
  readonly s: TourState;
  readonly onHeightChange?: ((heightPx: number) => void) | undefined;
}) {
  const barRef = useRef<HTMLElement>(null);
  const resume = useRef(false);
  useLayoutEffect(() => {
    if (!onHeightChange) return;
    const el = barRef.current;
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
  }, [onHeightChange]);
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
    <section
      ref={barRef}
      className="town-duel-transport"
      aria-label="同屏对照进度控制"
      data-testid="duel-transport"
    >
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
          {clock.time.toFixed(1)}s / {max.toFixed(1)}s
        </span>
        {canToggleFilm(s) && (
          <button
            type="button"
            className="town-film-pill"
            data-testid="duel-toggle-2d-btn"
            aria-pressed={s.film}
            title="展开并排 2D 对照原理图解"
            onClick={tour.toggleFilm}
          >
            <FilmIcon size={14} />
            2D 对照图解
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
        <button type="button" className="town-film-pill" onClick={() => tour.compare()}>
          <X size={14} />
          退出对照
        </button>
      </div>
    </section>
  );
}

/**
 * Anti-clutter in-world overlay:
 * - Overview (`1` or wheel zoomed out): 8 Enclave Medallions (`01..08`) + projected SVG `01 -> 08` flow ribbon.
 * - Stroll / Focus (`2/3`): at most 2 persistent badges per Enclave (1 Centerpiece `[▶ 播放本幕动画]` + 1 Rear `G1..G8` Bookhouse Crest),
 *   plus at most 1 dynamic `#XX · 角色名 [E 互动]` prompt for the single nearest (`<= 3.0m`) or hovered NPC.
 */
export function StageOverlay({
  tour,
  s,
  expanded,
  suppressed = false,
  cameraMode,
  hoveredNpcId = null,
  heroPosition = null,
  onOpenPavilion,
  onOpenNpc,
  onDuelBarHeightChange,
}: StageOverlayProps) {
  const probeBox = useRef<HTMLDivElement>(null);
  const calloutRef = useRef<HTMLDivElement>(null);
  const centerpieceRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const pavilionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const overviewRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const ribbonSvgRef = useRef<SVGSVGElement>(null);
  const ribbonHaloRef = useRef<SVGPathElement>(null);
  const ribbonPathRef = useRef<SVGPathElement>(null);
  const npcPromptRef = useRef<HTMLButtonElement>(null);
  const npcPromptLabelRef = useRef<HTMLSpanElement>(null);
  const npcPromptKeyRef = useRef<HTMLSpanElement>(null);
  const activeNpcTargetRef = useRef<string | null>(null);
  const lastPlaceKeyRef = useRef<string>("");

  const activeStudies = studies(s);
  const study = activeStudies[0];
  const projectedStudy = tour.projection?.study as (typeof study & { actProgress?: number }) | undefined;
  const displayedStudy = projectedStudy && study && projectedStudy.act === study.act ? projectedStudy : study;
  const pin = s.pin ?? s.hover;
  const showWorldBadges = s.mode === "walk" && !s.trial && !hasFilm(s) && !s.activeNpcId && !suppressed;
  const centerpiece =
    s.mode === "main" && !s.trial && !hasFilm(s) && !suppressed && displayedStudy
      ? CENTERPIECE_ANCHORS[displayedStudy.act - 1]
      : undefined;
  const beat =
    centerpiece && displayedStudy?.actProgress !== undefined
      ? ACT_FLAGSHIPS[centerpiece.act].beats[
          actPhaseAt(centerpiece.act, displayedStudy.actProgress).beatIndex
        ]
      : undefined;
  const mainlineAct = !s.progression.freeRoam
    ? (acts.find((a) => a.stops.some((st) => st.num === s.progression.unlockedChapter))?.act ?? 1)
    : -1;

  const initialShiba = tour.stage?.getShibaPose?.() ?? null;
  const initialPromptNpc = !s.activeNpcId ? resolvePromptNpc(hoveredNpcId, heroPosition, initialShiba) : null;
  if (initialPromptNpc) {
    activeNpcTargetRef.current = initialPromptNpc.id;
  } else if (s.activeNpcId) {
    activeNpcTargetRef.current = null;
  }

  useLayoutEffect(() => {
    const hideDetailWorld = () => {
      for (const el of centerpieceRefs.current) if (el) el.hidden = true;
      for (const el of pavilionRefs.current) if (el) el.hidden = true;
      if (npcPromptRef.current) npcPromptRef.current.hidden = true;
    };
    const hideOverviewWorld = () => {
      for (const el of overviewRefs.current) if (el) el.hidden = true;
      if (ribbonSvgRef.current) ribbonSvgRef.current.style.display = "none";
    };
    const hideAllWorld = () => {
      hideDetailWorld();
      hideOverviewWorld();
    };

    lastPlaceKeyRef.current = "";
    const placeAll = (view: View) => {
      const { w, h } = view;
      if (w <= 0 || h <= 0) return;

      const heroTelemetry = tour.stage?.getTelemetry();
      const liveShiba = tour.stage?.getShibaPose?.() ?? null;
      const liveHeroPos = heroPosition ?? (heroTelemetry ? { x: heroTelemetry.x, z: heroTelemetry.z } : null);
      const nearNpcFromTelemetry =
        (heroTelemetry as { nearNpcId?: string | null } | undefined)?.nearNpcId ?? "";
      const nearPierFromTelemetry = heroTelemetry?.nearPierId ?? null;
      const shibaKey =
        liveShiba &&
        (hoveredNpcId === SHIBA_STATION_ID ||
          nearNpcFromTelemetry === SHIBA_STATION_ID ||
          activeNpcTargetRef.current === SHIBA_STATION_ID)
          ? `${Math.round(liveShiba.x * 20)},${Math.round(liveShiba.z * 20)}`
          : "";
      const pinKey = pin
        ? `${pin.kind}:${pin.chapter}:${pin.kind === "anchor" ? pin.index : ""}:${Math.round((tour.projection?.time ?? 0) * 10)}`
        : "";
      const dirtyKey = `${Math.round(view.x * 2)},${Math.round(view.y * 2)},${view.z.toFixed(4)},${w},${h}|${liveHeroPos ? `${Math.round(liveHeroPos.x * 20)},${Math.round(liveHeroPos.z * 20)}` : ""}|${hoveredNpcId ?? ""}|${nearNpcFromTelemetry}|${nearPierFromTelemetry ?? ""}|${shibaKey}|${pinKey}|${showWorldBadges ? 1 : 0}|${cameraMode ?? ""}`;
      if (dirtyKey === lastPlaceKeyRef.current) return;
      lastPlaceKeyRef.current = dirtyKey;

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

      if (centerpiece && calloutRef.current) {
        const el = calloutRef.current;
        const pt = screenPoint(centerpiece.point, view);
        const halfW = Math.min(160, w / 2 - 12);
        const x = Math.max(halfW + 12, Math.min(w - halfW - 12, pt.x));
        const y = pt.y - Math.max(12, view.z * UNIT * 0.35);
        const rect = { x0: x - halfW, x1: x + halfW, y0: y - 54, y1: y };
        el.hidden =
          pt.x < 0 ||
          pt.x > w ||
          !insideHudSafeZone(rect, w, h) ||
          (probeRect !== null && overlaps(rect, probeRect));
        if (!el.hidden) {
          el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) translate(-50%, -100%)`;
        }
      }

      if (!showWorldBadges) {
        hideAllWorld();
        return;
      }

      const viewSpanMetres = view.z > 0 ? w / (view.z * UNIT) : 999;
      const stops = zooms(w, h);
      const isOverview = cameraMode === "overview" || view.z <= stops.overview * 1.15 || viewSpanMetres > 52;
      const placed: ScreenRect[] = [];
      if (probeRect) placed.push(probeRect);

      if (isOverview) {
        hideDetailWorld();
        const projectedCenters = OVERVIEW_DISTRICT_ANCHORS.map((d) => screenPoint(d.anchor, view));
        if (ribbonSvgRef.current && ribbonPathRef.current && ribbonHaloRef.current) {
          ribbonSvgRef.current.style.display = "block";
          ribbonSvgRef.current.setAttribute("viewBox", `0 0 ${Math.round(w)} ${Math.round(h)}`);
          const dStr = buildSequentialRibbonPath(projectedCenters);
          ribbonHaloRef.current.setAttribute("d", dStr);
          ribbonPathRef.current.setAttribute("d", dStr);
        }
        for (let i = 0; i < OVERVIEW_DISTRICT_ANCHORS.length; i++) {
          const el = overviewRefs.current[i] ?? null;
          if (!el) continue;
          const pt = projectedCenters[i]!;
          const halfW = 88;
          const halfH = 26;
          const candidates: readonly (readonly [number, number])[] = [
            [pt.x, pt.y],
            [pt.x, pt.y - 34],
            [pt.x, pt.y + 34],
            [pt.x + 56, pt.y],
            [pt.x - 56, pt.y],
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
      const subjectGuards: ScreenRect[] = [];
      if (heroTelemetry) {
        const hp = screenPoint(projected(heroTelemetry.worldPoint), view);
        subjectGuards.push({ x0: hp.x - 22, y0: hp.y - 54, x1: hp.x + 22, y1: hp.y + 8 });
      }
      for (const pav of PAVILION_ANCHORS) {
        const pp = screenPoint(pav.point, view);
        if (pp.x < -160 || pp.x > w + 160 || pp.y < -160 || pp.y > h + 160) continue;
        const bw = (pav.act === 8 ? 0.85 : 1.45) * pxPerMetre;
        const bhTop = (pav.act === 8 ? 1.5 : 0.75) * pxPerMetre;
        const bhBot = 0.85 * pxPerMetre;
        subjectGuards.push({ x0: pp.x - bw, y0: pp.y - bhTop, x1: pp.x + bw, y1: pp.y + bhBot });
      }

      const tryPlace = (
        el: HTMLElement | null,
        cx: number,
        cy: number,
        halfW: number,
        halfH: number,
        extraGuards: readonly ScreenRect[] = [],
      ) => {
        if (!el) return;
        for (const yTry of [cy, cy - 26, cy + 22, cy - 48]) {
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

      // Priority 0: Single nearest (<= 3.0m) or hovered NPC prompt (`#XX · 角色名 [E 互动 / 点击互动]`)
      const nearestNpc = !s.activeNpcId
        ? resolvePromptNpc(nearNpcFromTelemetry || null, liveHeroPos, liveShiba)
        : null;
      const promptNpc = !s.activeNpcId
        ? resolvePromptNpc(hoveredNpcId ?? (nearNpcFromTelemetry || null), liveHeroPos, liveShiba)
        : null;
      if (promptNpc && npcPromptRef.current && npcPromptLabelRef.current) {
        activeNpcTargetRef.current = promptNpc.id;
        npcPromptLabelRef.current.textContent = `${formatNpcChapterTag(promptNpc)} · ${promptNpc.name}`;
        if (npcPromptKeyRef.current) {
          // Mirror stage.ts KeyE resolution 1:1 so "E 互动" only appears when pressing E
          // will actually open THIS NPC (and yields to active W6/W7 pier boarding prompts).
          const hoveredInRangeId =
            hoveredNpcId === promptNpc.id && isNpcWithinKeyRange(promptNpc, liveHeroPos, liveShiba)
              ? promptNpc.id
              : null;
          const fallbackNearNpcId =
            nearNpcFromTelemetry ||
            (nearestNpc && isNpcWithinKeyRange(nearestNpc, liveHeroPos, liveShiba) ? nearestNpc.id : null);
          const resolvedTarget = resolveInteractTarget({
            hoveredNpcInRange: hoveredInRangeId,
            nearPierId: nearPierFromTelemetry,
            nearNpcId: fallbackNearNpcId,
          });
          const keyMatchesPrompt = resolvedTarget?.kind === "npc" && resolvedTarget.id === promptNpc.id;
          npcPromptKeyRef.current.textContent = keyMatchesPrompt ? "E 互动" : "点击互动";
        }
        const anchor = npcScreenAnchor(toNpcVisualAnchor(promptNpc), view, liveShiba);
        if (anchor.visible) {
          tryPlace(npcPromptRef.current, anchor.x, anchor.y - 36, 98, 17);
        } else {
          npcPromptRef.current.hidden = true;
        }
      } else if (npcPromptRef.current) {
        activeNpcTargetRef.current = null;
        npcPromptRef.current.hidden = true;
      }

      // Keep the workshop plaque clear of the resident and nearby controls.
      for (let i = 0; i < CENTERPIECE_ANCHORS.length; i++) {
        const item = CENTERPIECE_ANCHORS[i]!;
        const pt = screenPoint(item.point, view);
        const estHalfW = Math.min(144, 78 + item.name.length * 7.2);
        tryPlace(centerpieceRefs.current[i] ?? null, pt.x, pt.y, estHalfW, 18, subjectGuards);
      }

      // Priority 2: At most 1 Rear G1..G8 Bookhouse Crest per Enclave anchored at front eaves/signboard
      for (let i = 0; i < PAVILION_ANCHORS.length; i++) {
        const pav = PAVILION_ANCHORS[i]!;
        const anchor = pavilionScreenAnchor(pav.node, view);
        if (!anchor.visible) {
          const el = pavilionRefs.current[i];
          if (el) el.hidden = true;
          continue;
        }
        const estHalfW = Math.min(104, 28 + pav.label.length * 7.0);
        tryPlace(pavilionRefs.current[i] ?? null, anchor.x, anchor.y, estHalfW, 17);
      }
    };

    const detach = tour.attach(placeAll);
    if (!showWorldBadges) hideAllWorld();
    return detach;
  }, [tour, s, pin, centerpiece, showWorldBadges, cameraMode, hoveredNpcId, heroPosition]);
  const sealChapter = pin ? `#${String(pin.chapter).padStart(2, "0")} ${courtName(pin.chapter)}` : "";

  return (
    <div className="town-stage-overlay" data-testid="stage-overlay">
      {centerpiece && beat && (
        <div
          ref={calloutRef}
          hidden
          className="town-stage-beat-callout"
          data-testid="stage-beat-callout"
          data-act={centerpiece.act}
          data-chapter={centerpiece.chapter}
          data-beat={beat.kind}
          role="status"
        >
          <b>{beat.chip}</b> · {formatMathMinus(beat.kpi.value)}
        </div>
      )}
      {showWorldBadges && (
        <section className="town-world-labels" aria-label="场景主装置、书阁与匠人互动铭牌">
          <svg
            ref={ribbonSvgRef}
            className="town-overview-ribbon"
            data-testid="overview-flow-ribbon"
            style={{ display: cameraMode === "overview" ? "block" : "none" }}
            aria-hidden="true"
          >
            <defs>
              <marker
                id="town-flow-arrow"
                viewBox="0 0 10 10"
                refX="7.5"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#f6cb6d" />
              </marker>
            </defs>
            <path ref={ribbonHaloRef} className="town-overview-ribbon-halo" d="" />
            <path
              ref={ribbonPathRef}
              className="town-overview-ribbon-path"
              d=""
              markerEnd="url(#town-flow-arrow)"
              markerMid="url(#town-flow-arrow)"
            />
          </svg>

          {CENTERPIECE_ANCHORS.map((item, idx) => {
            const completed = isChapterCompleted(s.progression, item.chapter);
            const actLocked = !isActUnlocked(s.progression, item.act);
            const isMain = item.act === mainlineAct;
            return (
              <button
                key={item.act}
                ref={(el) => {
                  centerpieceRefs.current[idx] = el;
                }}
                type="button"
                hidden
                className="town-scene-seal town-scene-seal--chapter town-scene-seal--centerpiece"
                data-testid={`world-centerpiece-badge-${item.act}`}
                data-act={item.act}
                data-chapter={item.chapter}
                data-completed={completed || undefined}
                data-locked={actLocked || undefined}
                data-main-target={isMain || undefined}
                title={
                  actLocked
                    ? `${ACT_CN[item.act - 1]} · 主装置 #${String(item.chapter).padStart(2, "0")} ${item.name}（待解锁）`
                    : `${ACT_CN[item.act - 1]} · #${String(item.chapter).padStart(2, "0")} ${item.name} · 查看工坊、匠人和实验`
                }
                onClick={() => tour.showBuilding(item.chapter)}
              >
                <span className="town-scene-seal-num">
                  0{item.act} · #{String(item.chapter).padStart(2, "0")}
                </span>
                <span className="town-scene-seal-name">{item.name}</span>
                <span className="town-scene-seal-cta">
                  {actLocked ? <Lock size={12} /> : <BookOpen size={12} />}
                  查看工坊
                </span>
                {completed && (
                  <span className="town-scene-seal-check" aria-hidden="true">
                    <Check size={11} strokeWidth={3} />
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

          <button
            ref={npcPromptRef}
            type="button"
            hidden={!initialPromptNpc}
            className="town-npc-prompt"
            data-testid="world-npc-prompt"
            onClick={() => {
              const targetId = activeNpcTargetRef.current;
              if (!targetId) return;
              if (onOpenNpc) onOpenNpc(targetId);
              else tour.openNpc(targetId);
            }}
          >
            <MessageSquare size={12} />
            <span ref={npcPromptLabelRef}>
              {initialPromptNpc ? `${formatNpcChapterTag(initialPromptNpc)} · ${initialPromptNpc.name}` : ""}
            </span>
            <span ref={npcPromptKeyRef} className="town-npc-prompt-key">
              {initialPromptNpc && isNpcWithinKeyRange(initialPromptNpc, heroPosition, initialShiba)
                ? "E 互动"
                : "点击互动"}
            </span>
          </button>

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
                title={`点击推镜进入 0${d.act} · ${d.shortName}（${rangeText}）聚落视角`}
                onClick={() => {
                  tour.roam();
                  if (tour.stage?.frameEnclave) {
                    tour.stage.frameEnclave({
                      center: d.anchor,
                      spanX: d.spanX,
                      spanZ: d.spanZ,
                      bounds: d.bounds,
                      elevation: d.elevation,
                    });
                  } else {
                    tour.stage?.select("stroll", d.anchor);
                  }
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
      {s.trial && !hasFilm(s) && (
        <DuelTransportBar tour={tour} s={s} onHeightChange={onDuelBarHeightChange} />
      )}

      {pin && !suppressed && !s.trial && !s.pin && (
        <div ref={probeBox} className="town-note town-hover-plaque" data-edge="left" data-testid="probe">
          <TownLazyBoundary resetKey={`${pin.kind}:${pin.chapter}`}>
            <Suspense fallback={null}>
              <LazyProbeHoverCard
                pin={pin}
                sealChapter={sealChapter}
                time={tour.projection?.time ?? 0}
                study={study}
                expanded={expanded}
              />
            </Suspense>
          </TownLazyBoundary>
        </div>
      )}
    </div>
  );
}
