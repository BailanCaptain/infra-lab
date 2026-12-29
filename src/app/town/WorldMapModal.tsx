import {
  Anchor,
  BookOpen,
  Compass,
  Lock,
  Navigation,
  Play,
  Search,
  Unlock,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  type AtlasFilter,
  COURTYARD_PINS,
  DISTRICT_ATLAS,
  FERRY_SVG_PATHS,
  GUILD_PAVILION_PINS,
  searchAtlasNodes,
  WAYPOINT_PINS,
  WORLD_MAP_HEIGHT,
  WORLD_MAP_WIDTH,
  worldMapAssetUrl,
  worldToMapUv,
} from "../../content/town/atlasMap";
import { signs, sites } from "../../content/town/catalogue";
import { getReaderState, subscribeReader } from "../../content/wiki";
import type { ActId, HeroTelemetry, WaypointTarget } from "../../sim/town/districts";
import { ACT_ENCLAVES } from "../../sim/town/enclaves";
import {
  INITIAL_PROGRESSION,
  isActUnlocked,
  isChapterCompleted,
  isChapterUnlocked,
  type ProgressionState,
  TOTAL_CHAPTERS,
  unlockedActFor,
} from "../../sim/town/progression";
import { walkDistanceMetres } from "../../sim/town/signposts";
import type { World } from "../../sim/town/world";
import { cachedWalkDistanceMetres, type TownLiveStore } from "./liveStore";

const noopSubscribe = () => () => {};
const emptyCell = () => "";

export interface WorldMapModalProps {
  open: boolean;
  night: boolean;
  world?: World | null;
  liveStore?: TownLiveStore;
  telemetry: HeroTelemetry;
  activeChapter: number;
  visitedActs: readonly number[];
  progression?: ProgressionState;
  waypoint: WaypointTarget | null;
  initialFocusSearch?: boolean;
  onClose: () => void;
  onFastTravel: (target: WaypointTarget) => void;
  onToggleWaypoint: (target: WaypointTarget | null) => void;
  onToggleFreeRoam?: () => void;
  onResetProgress?: () => void;
  onLockedTarget?: (act: number) => void;
  onStartStage?: (chapter: number) => void;
  onOpenWikiSite?: (siteId: string) => void;
}

interface SelectedPin {
  id: string;
  act: ActId;
  kicker: string;
  title: string;
  description: string;
  uv: readonly [number, number];
  target: WaypointTarget;
  chapter?: number;
  siteId?: string;
  guildAct?: ActId;
}

function defaultSelectionForChapter(chapter: number): SelectedPin {
  const court = COURTYARD_PINS[(chapter >= 1 && chapter <= 40 ? chapter : 1) - 1]!;
  return {
    id: `court-${court.chapter}`,
    act: court.act,
    kicker: `第 ${court.act} 幕 · 第 ${court.chapter} 章`,
    title: `#${String(court.chapter).padStart(2, "0")} ${court.courtTitle}`,
    description: court.oneLineInsight,
    uv: court.uv,
    chapter: court.chapter,
    siteId: court.pageId,
    target: {
      kind: "court",
      id: `court-${court.chapter}`,
      act: court.act,
      chapter: court.chapter,
      label: `#${court.chapter} ${court.courtTitle}`,
      point: court.worldPoint,
    },
  };
}

const FILTERS: readonly { key: AtlasFilter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "courts", label: "八幕主院 40" },
  { key: "piers", label: "渡口驿站 9" },
  { key: "guilds", label: `行会藏书 ${sites.length}` },
];

export function WorldMapModal({
  open,
  night,
  world,
  liveStore,
  telemetry,
  activeChapter,
  visitedActs,
  progression = INITIAL_PROGRESSION,
  waypoint,
  initialFocusSearch = false,
  onClose,
  onFastTravel,
  onToggleWaypoint,
  onToggleFreeRoam,
  onResetProgress,
  onLockedTarget,
  onStartStage,
  onOpenWikiSite,
}: WorldMapModalProps) {
  const { pages } = useSyncExternalStore(subscribeReader, getReaderState, getReaderState);
  const liveCellKey = useSyncExternalStore(
    open && liveStore ? liveStore.subscribeCell : noopSubscribe,
    open && liveStore ? liveStore.getHeroCellKey : emptyCell,
    emptyCell,
  );
  void liveCellKey;
  const searchRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<AtlasFilter>("all");
  const [zoomed, setZoomed] = useState(false);
  const [focusUv, setFocusUv] = useState<readonly [number, number]>([0.5, 0.5]);
  const [hoveredAct, setHoveredAct] = useState<ActId | null>(null);
  const [selected, setSelected] = useState<SelectedPin>(() => defaultSelectionForChapter(activeChapter));

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      typeof document !== "undefined" && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setSelected(defaultSelectionForChapter(activeChapter));
    let focusTimer: number | undefined;
    if (initialFocusSearch) {
      focusTimer = window.setTimeout(() => searchRef.current?.focus(), 20);
    } else {
      focusTimer = window.setTimeout(() => dialogRef.current?.focus(), 20);
    }
    return () => {
      if (focusTimer !== undefined) window.clearTimeout(focusTimer);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) prev.focus();
    };
  }, [activeChapter, initialFocusSearch, open]);

  const searchHits = useMemo(
    () => (open ? searchAtlasNodes(query, filter, pages) : []),
    [filter, open, pages, query],
  );
  const matchedIds = useMemo(
    () => (query.trim() ? new Set(searchHits.map((h) => h.id)) : null),
    [query, searchHits],
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const inInput =
        e.target instanceof HTMLElement && e.target.matches("input,textarea,[contenteditable=true]");
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (query) setQuery("");
        else onClose();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyF") {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (!inInput && e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (!inInput && e.code === "KeyT") {
        e.preventDefault();
        const isSame = waypoint?.id === selected.target.id;
        onToggleWaypoint(isSame ? null : selected.target);
        return;
      }
      if (!inInput && (e.code === "KeyM" || e.key === "1")) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, onToggleWaypoint, open, query, selected, waypoint]);

  if (!open) return null;

  const liveTelemetry = liveStore ? liveStore.getTelemetry() : telemetry;
  const heroUv = worldToMapUv(liveTelemetry.x, liveTelemetry.z);
  const distToSelected = (liveStore ? cachedWalkDistanceMetres : walkDistanceMetres)(
    world,
    liveTelemetry.worldPoint,
    selected.target.point,
    !progression.freeRoam ? unlockedActFor(progression) : undefined,
  );
  const isPinned = waypoint?.id === selected.target.id;
  const activeGuild =
    selected.guildAct !== undefined ? GUILD_PAVILION_PINS[selected.guildAct - 1] : undefined;

  const panX = zoomed ? (0.5 - focusUv[0]) * 42 : 0;
  const panY = zoomed ? (0.5 - focusUv[1]) * 42 : 0;

  const isPinLocked = (pin: SelectedPin) =>
    pin.chapter !== undefined
      ? !isChapterUnlocked(progression, pin.chapter)
      : !isActUnlocked(progression, pin.act);

  const selectedLocked = isPinLocked(selected);

  function choosePin(pin: SelectedPin, instantTravel = false) {
    setSelected(pin);
    setFocusUv(pin.uv);
    if (instantTravel) {
      if (isPinLocked(pin)) {
        onLockedTarget?.(pin.act);
        return;
      }
      onFastTravel(pin.target);
      onClose();
    }
  }

  return (
    <div
      className="town-worldmap-backdrop"
      data-theme={night ? "basalt" : "porcelain"}
      role="dialog"
      aria-modal="true"
      aria-label="溪谷科技园八大聚落手绘全景地图"
      data-testid="world-map-modal"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={dialogRef} tabIndex={-1} className="town-worldmap-dialog">
        <header className="town-worldmap-header">
          <div className="town-worldmap-title">
            <h2>溪谷科技园 · 全园八幕 1:1 实景总览</h2>
            <span>
              已点亮 {progression.completedChapters.length}/{TOTAL_CHAPTERS} 院 · 已踏足 {visitedActs.length}
              /8 幕
            </span>
          </div>
          <label className="town-worldmap-search">
            <Search size={14} />
            <input
              ref={searchRef}
              type="search"
              value={query}
              placeholder={`搜章号、院名或 ${sites.length} 篇藏书…`}
              aria-label="搜索大地图地标与知识节点"
              onChange={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && searchHits[0]) {
                  const top = searchHits[0];
                  choosePin({
                    id: top.id,
                    act: top.act,
                    kicker: `第 ${top.act} 幕`,
                    title: top.title,
                    description: top.subtitle,
                    uv: top.uv,
                    target: top.target,
                    ...(top.chapter !== undefined ? { chapter: top.chapter } : {}),
                    ...(top.siteId !== undefined ? { siteId: top.siteId } : {}),
                  });
                }
              }}
            />
          </label>
          <nav className="town-worldmap-filters" aria-label="地图图层筛选">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)}
              >
                {f.label}
              </button>
            ))}
          </nav>
          <div className="town-worldmap-tools">
            {onToggleFreeRoam && (
              <button
                type="button"
                className="town-worldmap-roam-btn"
                data-free-roam={progression.freeRoam || undefined}
                data-testid="worldmap-free-roam-toggle"
                aria-pressed={progression.freeRoam}
                onClick={onToggleFreeRoam}
                title={
                  progression.freeRoam
                    ? "已开启自由探索（全 8 幕畅行），点击切回循序主线模式"
                    : "当前为循序主线模式，点击立即解锁全 8 幕自由探索"
                }
              >
                {progression.freeRoam ? <Unlock size={13} /> : <Compass size={13} />}
                <span>
                  {progression.freeRoam
                    ? "自由探索"
                    : `循序主线 (${progression.completedChapters.length}/${TOTAL_CHAPTERS})`}
                </span>
              </button>
            )}
            {onResetProgress &&
              (progression.unlockedChapter > 1 ||
                progression.completedChapters.length > 0 ||
                progression.freeRoam) && (
                <button
                  type="button"
                  data-testid="world-map-reset-progress"
                  title="重置循序进度并回到 #01 源流递信台重新出发"
                  onClick={onResetProgress}
                >
                  ↺ 重回 #01
                </button>
              )}
            <button
              type="button"
              onClick={() => {
                setFocusUv(selected.uv);
                setZoomed((z) => !z);
              }}
              title="切换全园总览与聚落放大视图"
            >
              {zoomed ? <ZoomOut size={14} /> : <ZoomIn size={14} />}
              {zoomed ? "1.0×" : "1.6×"}
            </button>
            <button type="button" aria-label="关闭大地图" onClick={onClose}>
              <X size={15} />
              <kbd>Esc</kbd>
            </button>
          </div>
        </header>

        <div className="town-worldmap-stage-wrap">
          <div className="town-worldmap-viewport">
            <div
              className="town-worldmap-canvas"
              style={{
                transform: zoomed
                  ? `scale(1.62) translate(${panX.toFixed(1)}%, ${panY.toFixed(1)}%)`
                  : "none",
              }}
            >
              <img
                className="town-worldmap-illust"
                src={worldMapAssetUrl()}
                alt="溪谷科技园八大聚落手绘像素插画地图"
                draggable={false}
              />
              <svg
                className="town-worldmap-svg"
                viewBox={`0 0 ${WORLD_MAP_WIDTH} ${WORLD_MAP_HEIGHT}`}
                aria-hidden="true"
              >
                <defs>
                  <marker
                    id="worldmap-spine-arrow"
                    viewBox="0 0 10 10"
                    refX="7.5"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#f7c865" />
                  </marker>
                </defs>
                {DISTRICT_ATLAS.map((d) => (
                  <polygon
                    key={d.act}
                    className="town-worldmap-region"
                    data-active={hoveredAct === d.act || selected.act === d.act || undefined}
                    points={d.polygonUv
                      .map(
                        ([u, v]) => `${Math.round(u * WORLD_MAP_WIDTH)},${Math.round(v * WORLD_MAP_HEIGHT)}`,
                      )
                      .join(" ")}
                  />
                ))}
                {FERRY_SVG_PATHS.map((line) => (
                  <path
                    key={line.id}
                    d={line.d}
                    fill="none"
                    stroke="#fff3c4"
                    strokeOpacity="0.46"
                    strokeWidth="2.1"
                    strokeDasharray="6 6"
                  />
                ))}
                <g className="town-worldmap-spine" data-testid="world-map-spine-ribbon">
                  {ACT_ENCLAVES.slice(0, -1).map((fromEnclave, idx) => {
                    const toEnclave = ACT_ENCLAVES[idx + 1]!;
                    const p0 = worldToMapUv(fromEnclave.center[0], fromEnclave.center[1]);
                    const p1 = worldToMapUv(toEnclave.center[0], toEnclave.center[1]);
                    const x0 = p0.u * WORLD_MAP_WIDTH;
                    const y0 = p0.v * WORLD_MAP_HEIGHT;
                    const x1 = p1.u * WORLD_MAP_WIDTH;
                    const y1 = p1.v * WORLD_MAP_HEIGHT;
                    const dx = x1 - x0;
                    const dy = y1 - y0;
                    const len = Math.max(1, Math.hypot(dx, dy));
                    const pad0 = Math.min(54, len * 0.22);
                    const pad1 = Math.min(62, len * 0.25);
                    const sx = Math.round(x0 + (dx / len) * pad0);
                    const sy = Math.round(y0 + (dy / len) * pad0);
                    const ex = Math.round(x1 - (dx / len) * pad1);
                    const ey = Math.round(y1 - (dy / len) * pad1);
                    return (
                      <g key={`spine-${fromEnclave.act}-${toEnclave.act}`}>
                        <line
                          x1={sx}
                          y1={sy}
                          x2={ex}
                          y2={ey}
                          stroke="#22150b"
                          strokeOpacity="0.52"
                          strokeWidth="7"
                          strokeLinecap="round"
                        />
                        <line
                          x1={sx}
                          y1={sy}
                          x2={ex}
                          y2={ey}
                          stroke="#f7c865"
                          strokeOpacity="0.95"
                          strokeWidth="3.4"
                          strokeDasharray="10 7"
                          strokeLinecap="round"
                          markerEnd="url(#worldmap-spine-arrow)"
                        />
                      </g>
                    );
                  })}
                </g>
              </svg>

              {DISTRICT_ATLAS.map((d) => {
                const enclave = ACT_ENCLAVES[d.act - 1]!;
                const enclaveUv = worldToMapUv(enclave.center[0], enclave.center[1]);
                const labelTuple: readonly [number, number] = [enclaveUv.u, enclaveUv.v];
                const actLocked = !isActUnlocked(progression, d.act);
                const actCompleted = d.chapters.filter((ch) => isChapterCompleted(progression, ch)).length;
                const isActive = (hoveredAct ?? selected.act) === d.act;
                return (
                  <button
                    key={`label-${d.act}`}
                    type="button"
                    className="town-worldmap-district-tag"
                    data-testid={`world-map-enclave-${d.act}`}
                    data-locked={actLocked || undefined}
                    data-active={isActive || undefined}
                    style={{
                      left: `${(labelTuple[0] * 100).toFixed(2)}%`,
                      top: `${(labelTuple[1] * 100).toFixed(2)}%`,
                    }}
                    onMouseEnter={() => setHoveredAct(d.act)}
                    onMouseLeave={() => setHoveredAct(null)}
                    onClick={() => {
                      setFocusUv(labelTuple);
                      choosePin(defaultSelectionForChapter(d.chapters[0]!));
                    }}
                  >
                    <span className="town-district-tag-title">
                      {actLocked ? "☁️🔒 " : "✦ "}0{d.act} · {enclave.name}
                      {!actLocked && (
                        <small className="town-district-progress">
                          {actCompleted}/{d.chapters.length}
                        </small>
                      )}
                    </span>
                    <span className="town-district-tag-sub">{d.biomeFlavor}</span>
                  </button>
                );
              })}

              {(filter === "courts" || (filter === "all" && (zoomed || matchedIds !== null))) &&
                COURTYARD_PINS.map((c) => {
                  const pinId = `court-${c.chapter}`;
                  const isSelected = selected.id === pinId;
                  const isMatch = matchedIds?.has(pinId) ?? false;
                  const locked = !isChapterUnlocked(progression, c.chapter);
                  const completed = isChapterCompleted(progression, c.chapter);
                  const isMainTarget = !progression.freeRoam && progression.unlockedChapter === c.chapter;
                  const focusAct = hoveredAct ?? selected.act;
                  const expandedPin = matchedIds
                    ? isMatch
                    : filter !== "all" || zoomed || c.act === focusAct || isSelected || isMainTarget;
                  if (!expandedPin && !completed) return null;
                  if (!expandedPin && completed) {
                    return (
                      <button
                        key={pinId}
                        type="button"
                        className="town-map-dot"
                        data-completed="true"
                        aria-label={`#${c.chapter} ${c.courtTitle}（已点亮）`}
                        title={`#${c.chapter} ${c.courtTitle}（已点亮）`}
                        style={{
                          left: `${(c.uv[0] * 100).toFixed(2)}%`,
                          top: `${(c.uv[1] * 100).toFixed(2)}%`,
                        }}
                        onClick={() => choosePin(defaultSelectionForChapter(c.chapter))}
                        onDoubleClick={() => choosePin(defaultSelectionForChapter(c.chapter), true)}
                      />
                    );
                  }
                  return (
                    <button
                      key={pinId}
                      type="button"
                      className="town-map-pin"
                      data-kind="court"
                      data-visited={visitedActs.includes(c.act) || undefined}
                      data-completed={completed || undefined}
                      data-main-target={isMainTarget || undefined}
                      data-locked={locked || undefined}
                      data-selected={isSelected || undefined}
                      data-matched={isMatch || undefined}
                      title={
                        locked
                          ? `#${c.chapter} ${c.courtTitle}（☁️🔒 待解锁）`
                          : `#${c.chapter} ${c.courtTitle}（双击驿站快传）`
                      }
                      style={{
                        left: `${(c.uv[0] * 100).toFixed(2)}%`,
                        top: `${(c.uv[1] * 100).toFixed(2)}%`,
                      }}
                      onClick={() => choosePin(defaultSelectionForChapter(c.chapter))}
                      onDoubleClick={() => choosePin(defaultSelectionForChapter(c.chapter), true)}
                    >
                      {locked ? "🔒" : completed ? "✅" : isMainTarget ? "🎯" : ""}#
                      {String(c.chapter).padStart(2, "0")}
                      {(zoomed || isSelected || isMatch || isMainTarget) && <span>{c.courtTitle}</span>}
                    </button>
                  );
                })}

              {(filter === "piers" || (filter === "all" && (zoomed || matchedIds !== null))) &&
                WAYPOINT_PINS.map((w) => {
                  const isSelected = selected.id === w.id;
                  const isMatch = matchedIds?.has(w.id) ?? false;
                  const focusAct = hoveredAct ?? selected.act;
                  const showPier = matchedIds
                    ? isMatch
                    : filter !== "all" || zoomed || w.act === focusAct || isSelected;
                  if (!showPier) return null;
                  const locked = !isActUnlocked(progression, w.act);
                  const pin: SelectedPin = {
                    id: w.id,
                    act: w.act,
                    kicker: `第 ${w.act} 幕 · 溪流渡口驿站`,
                    title: w.name,
                    description: w.hint,
                    uv: w.uv,
                    target: {
                      kind: "pier",
                      id: w.id,
                      act: w.act,
                      label: w.name,
                      point: w.node.landing,
                    },
                  };
                  return (
                    <button
                      key={w.id}
                      type="button"
                      className="town-map-pin"
                      data-kind="pier"
                      data-locked={locked || undefined}
                      data-selected={isSelected || undefined}
                      data-matched={isMatch || undefined}
                      title={locked ? `${w.name}（☁️🔒 待解锁）` : `${w.name}（双击驿站快传）`}
                      style={{
                        left: `${(w.uv[0] * 100).toFixed(2)}%`,
                        top: `${(w.uv[1] * 100).toFixed(2)}%`,
                      }}
                      onClick={() => choosePin(pin)}
                      onDoubleClick={() => choosePin(pin, true)}
                    >
                      {locked ? <Lock size={11} /> : <Anchor size={11} />}
                      <span>{zoomed || isSelected ? w.name : w.id}</span>
                    </button>
                  );
                })}

              {(filter === "guilds" || (filter === "all" && (zoomed || matchedIds !== null))) &&
                GUILD_PAVILION_PINS.map((guild) => {
                  const isSelected = selected.id === guild.id;
                  const focusAct = hoveredAct ?? selected.act;
                  const isGuildMatch = matchedIds
                    ? searchHits.some((h) => h.kind === "guild" && h.act === guild.act)
                    : false;
                  const showGuild = matchedIds
                    ? isGuildMatch
                    : filter !== "all" || zoomed || guild.act === focusAct || isSelected;
                  if (!showGuild) return null;
                  const locked = !isActUnlocked(progression, guild.act);
                  const pin: SelectedPin = {
                    id: guild.id,
                    act: guild.act,
                    kicker: `第 ${guild.act} 幕 · 工匠行会藏书屋`,
                    title: guild.name,
                    description: `收纳本幕共 ${guild.counts.total} 篇知识节点（主院 ${guild.counts.courts} · 延伸 ${guild.counts.lecterns} · 参数阀 ${guild.counts.valves} · 档案 ${guild.counts.archives}）`,
                    uv: guild.uv,
                    guildAct: guild.act,
                    target: {
                      kind: "guild",
                      id: guild.id,
                      act: guild.act,
                      label: guild.name,
                      point: guild.worldPoint,
                    },
                  };
                  return (
                    <button
                      key={guild.id}
                      type="button"
                      className="town-map-pin"
                      data-kind="guild"
                      data-matched={isGuildMatch || undefined}
                      data-locked={locked || undefined}
                      data-selected={isSelected || undefined}
                      title={locked ? `${guild.name}（☁️🔒 待解锁）` : guild.name}
                      style={{
                        // Keep the valve counts clickable above the overlapping district labels.
                        zIndex: filter === "guilds" ? 5 : undefined,
                        left: `${(guild.uv[0] * 100).toFixed(2)}%`,
                        top: `${(guild.uv[1] * 100).toFixed(2)}%`,
                      }}
                      onClick={() => choosePin(pin)}
                      onDoubleClick={() => choosePin(pin, true)}
                    >
                      {locked ? <Lock size={11} /> : <BookOpen size={11} />}
                      <span>{guild.counts.total}</span>
                    </button>
                  );
                })}

              {(() => {
                const nearEnclave = ACT_ENCLAVES.some((enc) => {
                  const eUv = worldToMapUv(enc.center[0], enc.center[1]);
                  return Math.hypot(heroUv.u - eUv.u, heroUv.v - eUv.v) < 0.065;
                });
                return (
                  <div
                    className="town-map-hero"
                    data-testid="world-map-hero-marker"
                    data-near-enclave={nearEnclave || undefined}
                    style={{
                      left: `${(heroUv.u * 100).toFixed(2)}%`,
                      top: `${(heroUv.v * 100).toFixed(2)}%`,
                      ...(nearEnclave ? { transform: "translate(-50%, 12px)" } : {}),
                    }}
                  >
                    <Compass size={12} />
                    创客
                  </div>
                );
              })()}
            </div>
          </div>

          <aside className="town-worldmap-card" aria-label="选中地标操作卡" data-testid="world-map-card">
            {query.trim().length > 0 && (
              <section className="town-worldmap-results" aria-label="地图搜索匹配结果">
                {searchHits.map((hit) => (
                  <button
                    key={hit.id}
                    type="button"
                    onClick={() =>
                      choosePin({
                        id: hit.id,
                        act: hit.act,
                        kicker: `第 ${hit.act} 幕`,
                        title: hit.title,
                        description: hit.subtitle,
                        uv: hit.uv,
                        target: hit.target,
                        ...(hit.chapter !== undefined ? { chapter: hit.chapter } : {}),
                        ...(hit.siteId !== undefined ? { siteId: hit.siteId } : {}),
                      })
                    }
                  >
                    <span>{hit.title}</span>
                    <small>0{hit.act} 幕</small>
                  </button>
                ))}
                {searchHits.length === 0 && (
                  <div style={{ padding: "8px 10px", fontSize: 12 }}>未找到匹配节点</div>
                )}
              </section>
            )}

            <div className="town-worldmap-card-kicker">
              <span>{selected.kicker}</span>
              <span>距此 {distToSelected}m</span>
            </div>
            <h3>{selected.title}</h3>
            {selectedLocked && (
              <p className="town-worldmap-locked-note" data-testid="world-map-locked-note">
                ☁️🔒 待解锁：循序模式下请先点亮前序主院，或点右上「自由探索」即刻畅行全园。
              </p>
            )}
            <p>{selected.description}</p>

            {!activeGuild && (
              <section className="town-worldmap-act-chapters" aria-label={`第 ${selected.act} 幕章节清单`}>
                {DISTRICT_ATLAS[selected.act - 1]!.chapters.map((chNum) => {
                  const pin = COURTYARD_PINS[chNum - 1]!;
                  const chCompleted = isChapterCompleted(progression, chNum);
                  const chLocked = !isChapterUnlocked(progression, chNum);
                  const chMain = !progression.freeRoam && progression.unlockedChapter === chNum;
                  const chSelected = selected.id === `court-${chNum}`;
                  return (
                    <button
                      key={chNum}
                      type="button"
                      className="town-worldmap-chapter-row"
                      data-selected={chSelected || undefined}
                      data-main-target={chMain || undefined}
                      data-completed={chCompleted || undefined}
                      data-locked={chLocked || undefined}
                      onClick={() => choosePin(defaultSelectionForChapter(chNum))}
                      onDoubleClick={() => choosePin(defaultSelectionForChapter(chNum), true)}
                    >
                      <span className="town-worldmap-chapter-name">
                        #{String(chNum).padStart(2, "0")} {pin.courtTitle}
                      </span>
                      <span className="town-worldmap-chapter-state">
                        {chCompleted
                          ? "✓ 已点亮"
                          : chMain
                            ? "🎯 当前主线"
                            : chLocked
                              ? "🔒 待解锁"
                              : "待点亮"}
                      </span>
                    </button>
                  );
                })}
              </section>
            )}

            {activeGuild && (
              <section
                className="town-worldmap-results town-worldmap-guild-list"
                aria-label={`${activeGuild.name}收录清单`}
              >
                {activeGuild.sites.map((site) => (
                  <button
                    key={site.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenWikiSite?.(site.id);
                    }}
                  >
                    <span>{site.id}</span>
                    <small>{signs[site.kind]}</small>
                  </button>
                ))}
              </section>
            )}

            <div className="town-worldmap-actions">
              {selectedLocked ? (
                onToggleFreeRoam ? (
                  <button
                    type="button"
                    data-primary="true"
                    data-testid="world-map-unlock-free-roam"
                    onClick={onToggleFreeRoam}
                  >
                    <Unlock size={13} />
                    开启自由探索解锁
                  </button>
                ) : (
                  <button type="button" disabled data-testid="world-map-fast-travel">
                    <Lock size={13} />
                    ☁️🔒 待解锁
                  </button>
                )
              ) : (
                <button
                  type="button"
                  data-primary="true"
                  data-testid="world-map-fast-travel"
                  onClick={() => {
                    onFastTravel(selected.target);
                    onClose();
                  }}
                >
                  <Zap size={13} />
                  驿站快传
                </button>
              )}
              <button
                type="button"
                aria-pressed={isPinned}
                onClick={() => {
                  onToggleWaypoint(isPinned ? null : selected.target);
                  if (!isPinned) onClose();
                }}
              >
                <Navigation size={13} />
                {isPinned ? "取消路标" : "设为路标"}
              </button>
              {!selectedLocked && selected.chapter !== undefined && onStartStage && (
                <button
                  type="button"
                  onClick={() => {
                    onStartStage(selected.chapter!);
                    onClose();
                  }}
                >
                  <Play size={13} />
                  现场推演
                </button>
              )}
              {selected.siteId !== undefined && onOpenWikiSite && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenWikiSite(selected.siteId!);
                    onClose();
                  }}
                >
                  <BookOpen size={13} />
                  查看详情
                </button>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
