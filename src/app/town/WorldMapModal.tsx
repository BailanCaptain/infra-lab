import {
  Anchor,
  BookOpen,
  Compass,
  Gamepad2,
  Navigation,
  Play,
  Search,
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
  GAME_ARENA_PINS,
  GUILD_PAVILION_PINS,
  searchAtlasNodes,
  WAYPOINT_PINS,
  WORLD_MAP_HEIGHT,
  WORLD_MAP_WIDTH,
  worldMapAssetUrl,
  worldToMapUv,
} from "../../content/town/atlasMap";
import { signs } from "../../content/town/catalogue";
import { getReaderState, subscribeReader } from "../../content/wiki";
import type { ActId, HeroTelemetry, WaypointTarget } from "../../sim/town/districts";
import type { GameId } from "../../sim/town/replay";
import { walkDistanceMetres } from "../../sim/town/signposts";
import type { World } from "../../sim/town/world";

export interface WorldMapModalProps {
  open: boolean;
  night: boolean;
  world?: World | null;
  telemetry: HeroTelemetry;
  activeChapter: number;
  visitedActs: readonly number[];
  gameStars?: Partial<Record<GameId, 0 | 1 | 2 | 3>>;
  completedGames: readonly GameId[];
  waypoint: WaypointTarget | null;
  initialFocusSearch?: boolean;
  onClose: () => void;
  onFastTravel: (target: WaypointTarget) => void;
  onToggleWaypoint: (target: WaypointTarget | null) => void;
  onStartStage?: (chapter: number) => void;
  onStartGame?: (gameId: GameId) => void;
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
  gameId?: GameId;
  siteId?: string;
  guildAct?: ActId;
}

function formatStars(stars: number): string {
  const clamped = Math.max(0, Math.min(3, stars));
  return "★".repeat(clamped) + "☆".repeat(3 - clamped);
}

function defaultSelectionForChapter(chapter: number): SelectedPin {
  const court = COURTYARD_PINS[(chapter >= 1 && chapter <= 40 ? chapter : 18) - 1]!;
  return {
    id: `court-${court.chapter}`,
    act: court.act,
    kicker: `第 ${court.act} 幕 · 第 ${court.chapter} 章`,
    title: `#${String(court.chapter).padStart(2, "0")} ${court.courtTitle}`,
    description: court.oneLineInsight,
    uv: court.uv,
    chapter: court.chapter,
    siteId: court.pageId,
    ...(court.gameId !== undefined ? { gameId: court.gameId } : {}),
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
  { key: "games", label: "游乐场 5" },
  { key: "guilds", label: "行会藏书 206" },
];

export function WorldMapModal({
  open,
  night,
  world,
  telemetry,
  activeChapter,
  visitedActs,
  gameStars,
  completedGames,
  waypoint,
  initialFocusSearch = false,
  onClose,
  onFastTravel,
  onToggleWaypoint,
  onStartStage,
  onStartGame,
  onOpenWikiSite,
}: WorldMapModalProps) {
  const { pages } = useSyncExternalStore(subscribeReader, getReaderState, getReaderState);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<AtlasFilter>("all");
  const [zoomed, setZoomed] = useState(false);
  const [focusUv, setFocusUv] = useState<readonly [number, number]>([0.5, 0.5]);
  const [hoveredAct, setHoveredAct] = useState<ActId | null>(null);
  const [selected, setSelected] = useState<SelectedPin>(() => defaultSelectionForChapter(activeChapter));

  useEffect(() => {
    if (!open) return;
    setSelected(defaultSelectionForChapter(activeChapter));
    if (initialFocusSearch) {
      window.setTimeout(() => searchRef.current?.focus(), 20);
    }
  }, [activeChapter, initialFocusSearch, open]);

  const starsOf = (id: GameId): number => {
    const explicit = gameStars?.[id];
    if (explicit !== undefined) return explicit;
    return completedGames.includes(id) ? 3 : 0;
  };

  const totalStars = GAME_ARENA_PINS.reduce((sum, g) => sum + starsOf(g.gameId), 0);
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

  const heroUv = worldToMapUv(telemetry.x, telemetry.z);
  const distToSelected = walkDistanceMetres(world, telemetry.worldPoint, selected.target.point);
  const isPinned = waypoint?.id === selected.target.id;
  const activeGuild =
    selected.guildAct !== undefined ? GUILD_PAVILION_PINS[selected.guildAct - 1] : undefined;

  const panX = zoomed ? (0.5 - focusUv[0]) * 42 : 0;
  const panY = zoomed ? (0.5 - focusUv[1]) * 42 : 0;

  function choosePin(pin: SelectedPin, instantTravel = false) {
    setSelected(pin);
    setFocusUv(pin.uv);
    if (instantTravel) {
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
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="town-worldmap-dialog">
        <header className="town-worldmap-header">
          <div className="town-worldmap-title">
            <h2>溪谷科技园 · 八幕全景手绘图</h2>
            <span>
              已踏足 {visitedActs.length}/8 幕 · 闯关 {totalStars}/15★
            </span>
          </div>
          <label className="town-worldmap-search">
            <Search size={14} />
            <input
              ref={searchRef}
              type="search"
              value={query}
              placeholder="搜章号 #18、院名、参数或 206 篇藏书…"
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
                    ...(top.gameId !== undefined ? { gameId: top.gameId } : {}),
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
            <button
              type="button"
              onClick={() => {
                setFocusUv(selected.uv);
                setZoomed((z) => !z);
              }}
              title="切换全园总览与聚落放大视图"
            >
              {zoomed ? <ZoomOut size={14} /> : <ZoomIn size={14} />}
              {zoomed ? "1.0× 全园" : "1.6× 细览"}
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
                    strokeOpacity="0.62"
                    strokeWidth="2.4"
                    strokeDasharray="6 6"
                  />
                ))}
              </svg>

              {DISTRICT_ATLAS.map((d) => (
                <button
                  key={`label-${d.act}`}
                  type="button"
                  className="town-worldmap-district-tag"
                  style={{
                    left: `${(d.labelUv[0] * 100).toFixed(2)}%`,
                    top: `${(d.labelUv[1] * 100).toFixed(2)}%`,
                  }}
                  onMouseEnter={() => setHoveredAct(d.act)}
                  onMouseLeave={() => setHoveredAct(null)}
                  onClick={() => {
                    setFocusUv(d.labelUv);
                    choosePin(defaultSelectionForChapter(d.chapters[0]!));
                  }}
                >
                  0{d.act} · {d.shortName}
                </button>
              ))}

              {(filter === "all" || filter === "courts") &&
                COURTYARD_PINS.map((c) => {
                  const pinId = `court-${c.chapter}`;
                  const isSelected = selected.id === pinId;
                  const isMatch = matchedIds?.has(pinId) ?? false;
                  return (
                    <button
                      key={pinId}
                      type="button"
                      className="town-map-pin"
                      data-kind="court"
                      data-visited={visitedActs.includes(c.act) || undefined}
                      data-selected={isSelected || undefined}
                      data-matched={isMatch || undefined}
                      title={`#${c.chapter} ${c.courtTitle}（双击驿站快传）`}
                      style={{
                        left: `${(c.uv[0] * 100).toFixed(2)}%`,
                        top: `${(c.uv[1] * 100).toFixed(2)}%`,
                      }}
                      onClick={() => choosePin(defaultSelectionForChapter(c.chapter))}
                      onDoubleClick={() => choosePin(defaultSelectionForChapter(c.chapter), true)}
                    >
                      #{String(c.chapter).padStart(2, "0")}
                      {(zoomed || isSelected || isMatch) && <span>{c.courtTitle}</span>}
                    </button>
                  );
                })}

              {(filter === "all" || filter === "piers") &&
                WAYPOINT_PINS.map((w) => {
                  const isSelected = selected.id === w.id;
                  const isMatch = matchedIds?.has(w.id) ?? false;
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
                      data-selected={isSelected || undefined}
                      data-matched={isMatch || undefined}
                      title={`${w.name}（双击驿站快传）`}
                      style={{
                        left: `${(w.uv[0] * 100).toFixed(2)}%`,
                        top: `${(w.uv[1] * 100).toFixed(2)}%`,
                      }}
                      onClick={() => choosePin(pin)}
                      onDoubleClick={() => choosePin(pin, true)}
                    >
                      <Anchor size={11} />
                      <span>{zoomed || isSelected ? w.name : w.id}</span>
                    </button>
                  );
                })}

              {(filter === "all" || filter === "games") &&
                GAME_ARENA_PINS.map((g) => {
                  const pinId = `game-${g.gameId}`;
                  const stars = starsOf(g.gameId);
                  const isSelected = selected.id === pinId;
                  const pin: SelectedPin = {
                    id: pinId,
                    act: g.act,
                    kicker: `游乐场关卡 ${g.gameId}/5 · ${g.tag}`,
                    title: g.title,
                    description: g.goal,
                    uv: g.uv,
                    chapter: g.chapter,
                    gameId: g.gameId,
                    target: {
                      kind: "game",
                      id: pinId,
                      act: g.act,
                      chapter: g.chapter,
                      label: g.title,
                      point: g.worldPoint,
                    },
                  };
                  return (
                    <button
                      key={pinId}
                      type="button"
                      className="town-map-pin"
                      data-kind="game"
                      data-selected={isSelected || undefined}
                      title={`${g.title} · ${formatStars(stars)}`}
                      style={{
                        left: `${(g.uv[0] * 100).toFixed(2)}%`,
                        top: `${(Math.max(0.05, g.uv[1] - 0.038) * 100).toFixed(2)}%`,
                      }}
                      onClick={() => choosePin(pin)}
                      onDoubleClick={() => choosePin(pin, true)}
                    >
                      <Gamepad2 size={11} />
                      <span>{formatStars(stars)}</span>
                    </button>
                  );
                })}

              {(filter === "all" || filter === "guilds") &&
                GUILD_PAVILION_PINS.map((guild) => {
                  const isSelected = selected.id === guild.id;
                  const pin: SelectedPin = {
                    id: guild.id,
                    act: guild.act,
                    kicker: `第 ${guild.act} 幕 · 工匠行会藏书亭`,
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
                      data-selected={isSelected || undefined}
                      title={guild.name}
                      style={{
                        left: `${(guild.uv[0] * 100).toFixed(2)}%`,
                        top: `${(guild.uv[1] * 100).toFixed(2)}%`,
                      }}
                      onClick={() => choosePin(pin)}
                      onDoubleClick={() => choosePin(pin, true)}
                    >
                      <BookOpen size={11} />
                      <span>{guild.counts.total}</span>
                    </button>
                  );
                })}

              <div
                className="town-map-hero"
                data-testid="world-map-hero-marker"
                style={{ left: `${(heroUv.u * 100).toFixed(2)}%`, top: `${(heroUv.v * 100).toFixed(2)}%` }}
              >
                <Compass size={12} />
                创客
              </div>
            </div>
          </div>

          <aside className="town-worldmap-card" aria-label="选中地标操作卡" data-testid="world-map-card">
            {query.trim().length > 0 && (
              <section className="town-worldmap-results" aria-label="地图搜索匹配结果">
                {searchHits.slice(0, 8).map((hit) => (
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
                        ...(hit.gameId !== undefined ? { gameId: hit.gameId } : {}),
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
            <p>{selected.description}</p>

            {activeGuild && (
              <section className="town-worldmap-results" aria-label={`${activeGuild.name}收录清单`}>
                {activeGuild.sites.slice(0, 12).map((site) => (
                  <button
                    key={site.id}
                    type="button"
                    onClick={() => {
                      if (onOpenWikiSite) onOpenWikiSite(site.id);
                    }}
                  >
                    <span>{site.id}</span>
                    <small>{signs[site.kind]}</small>
                  </button>
                ))}
              </section>
            )}

            <div className="town-worldmap-actions">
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
              {selected.gameId !== undefined && onStartGame && (
                <button
                  type="button"
                  onClick={() => {
                    onStartGame(selected.gameId!);
                    onClose();
                  }}
                >
                  <Gamepad2 size={13} />
                  立即闯关
                </button>
              )}
              {selected.chapter !== undefined && onStartStage && (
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
