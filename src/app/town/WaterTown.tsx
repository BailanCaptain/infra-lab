import { BookOpen, Compass, Crosshair, Gamepad2, Map as MapIcon, Moon, Pause, Play, Sun } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router";
import { siteAt } from "../../content/town/catalogue";
import { acts, chapterAt, chapters } from "../../content/town/course";
import { courtName } from "../../content/town/courts";
import { challenges } from "../../content/town/games";
import { guildSlotForPage } from "../../content/town/guildPavilions";
import { lessonNames, lessonSites } from "../../content/town/lessons";
import { resolvePageId } from "../../content/wiki";
import { getTheme, subscribeTheme, toggleTheme } from "../../design/theme";
import type { HeroTelemetry, WaypointTarget } from "../../sim/town/districts";
import { type GuildPavilionId, pavilionById, pavilionForAct } from "../../sim/town/pavilions";
import type { WaypointId } from "../../sim/town/waypoints";
import { east, type Point, parkLandings, parkViews, south, spawn } from "../../sim/town/world";
import type { View } from "../../viz2d/town/camera";
import type { TownStage, TownStatus } from "../../viz2d/town/stage";

import { pavilionProjectedCenter } from "../../viz2d/town/villageProps";
import { ArcadeHud } from "./ArcadeHud";
import { DistrictBanner, type DistrictBannerEvent } from "./DistrictBanner";
import { Docks } from "./Docks";
import { type ActiveFerryCruise, FerryOverlay } from "./FerryOverlay";
import { Film } from "./Film";
import { GuildPavilionDrawer } from "./GuildPavilionDrawer";
import { MinimapHud } from "./MinimapHud";
import { loadTownArt, openTown } from "./mount";
import { remember, restore } from "./progress";
import { SignpostBubble } from "./SignpostBubble";
import { StageOverlay } from "./StageOverlay";
import { hasFilm, isPlaying, Tour } from "./tour";
import { WaypointIndicator } from "./WaypointIndicator";
import { WorldMapModal } from "./WorldMapModal";
import "../../design/town/hud.css";
import "../../design/town/teaching.css";
import "../../design/town/cinema.css";
import "../../design/town/games.css";
import "../../design/town/navigation.css";
import "../../design/town/pavilion.css";
import "../../design/town/stagecraft.css";
import "../../design/town/arcade.css";

function nearestChapterAt(worldPoint: Point): number {
  let best = 18;
  let bestDist = Infinity;
  for (let ch = 1; ch <= 40; ch++) {
    const landing = parkLandings[ch];
    if (!landing) continue;
    const d = Math.hypot(landing.x - worldPoint.x, landing.y - worldPoint.y);
    if (d < bestDist) {
      bestDist = d;
      best = ch;
    }
  }
  return best;
}

export default function WaterTown() {
  const [attempt, setAttempt] = useState(0);
  return <TownScene key={attempt} retry={() => setAttempt((n) => n + 1)} />;
}

function TownScene({ retry }: { retry: () => void }) {
  const host = useRef<HTMLDivElement>(null),
    stage = useRef<TownStage | null>(null),
    bannerSeq = useRef(0);
  const [tour] = useState(() => new Tour(restore()));
  const s = useSyncExternalStore(tour.subscribe, tour.get, tour.get);
  const activeSite =
    s.game?.site ?? s.pin?.chapter ?? (s.mode === "lesson" ? lessonSites[s.lesson] : s.chapter);
  const { search, key } = useLocation();
  const [ready, setReady] = useState(false);
  const [expanded, shift] = useState(false);
  const [liveView, setLiveView] = useState<View | null>(null);
  const [heroPath, setHeroPath] = useState<readonly Point[]>([]);
  const [telemetry, setTelemetry] = useState<HeroTelemetry>(() => ({
    x: -3.5,
    z: 3.5,
    worldPoint: spawn,
    face: "up",
    walking: false,
    act: 5,
    nearPierId: "W5",
    nearSignpostId: null,
  }));
  const [worldMap, setWorldMap] = useState<{ open: boolean; focusSearch: boolean }>({
    open: false,
    focusSearch: false,
  });
  const [waypoint, setWaypoint] = useState<WaypointTarget | null>(null);
  const [openPierId, setOpenPierId] = useState<WaypointId | null>(null);
  const [ridingRoute, setRidingRoute] = useState<ActiveFerryCruise | null>(null);
  const [hoveredSignpostId, setHoveredSignpostId] = useState<string | null>(null);
  const [pinnedSignpostId, setPinnedSignpostId] = useState<string | null>(null);
  const [fastTravelChapter, setFastTravelChapter] = useState<number | null>(null);
  const [banner, setBanner] = useState<DistrictBannerEvent | null>(null);
  const [pavilionDrawer, setPavilionDrawer] = useState<{
    open: boolean;
    pavilionId: GuildPavilionId;
    pageId: string | null;
  }>({
    open: false,
    pavilionId: "G5",
    pageId: null,
  });
  const openPierRef = useRef<WaypointId | null>(null);
  openPierRef.current = openPierId;
  const pavilionOpenRef = useRef(false);
  pavilionOpenRef.current = pavilionDrawer.open;

  useLayoutEffect(() => remember(tour), [tour]);

  useLayoutEffect(() => {
    return tour.attach((v) => {
      setLiveView((prev) =>
        prev &&
        Math.abs(prev.x - v.x) < 0.5 &&
        Math.abs(prev.y - v.y) < 0.5 &&
        prev.w === v.w &&
        prev.h === v.h &&
        Math.abs(prev.z - v.z) < 0.002
          ? prev
          : { ...v },
      );
    });
  }, [tour]);

  useLayoutEffect(() => {
    tour.toggleWorldMap = () => setWorldMap((prev) => ({ open: !prev.open, focusSearch: false }));
    tour.interactPier = () =>
      setOpenPierId((prev) => (prev ? null : (stage.current?.getTelemetry().nearPierId ?? null)));
    tour.onPickPavilion = (id) => {
      tour.close();
      setPavilionDrawer({ open: true, pavilionId: id, pageId: null });
    };
    tour.onPickPier = (id) => {
      tour.roam();
      setOpenPierId(id);
    };
    tour.onPickSignpost = (id) => {
      setPinnedSignpostId((prev) => (prev === id ? null : id));
    };
    tour.onHoverSignpost = (id) => setHoveredSignpostId(id);
    tour.onTelemetry = (next, path) => {
      setTelemetry(next);
      setHeroPath((prev) => (prev.length === 0 && path.length === 0 ? prev : [...path]));
      if (next.walking) {
        setFastTravelChapter(null);
      }
      if (next.walking && !next.nearSignpostId) {
        setPinnedSignpostId(null);
      }
      tour.markActSeen(next.act);
    };
    tour.onDistrictBanner = (sig) => {
      tour.markActSeen(sig.act);
      setBanner({ act: sig.act, firstVisit: sig.firstVisit, key: ++bannerSeq.current });
    };
    tour.onFerryPose = (pose) => {
      setRidingRoute(
        pose ? { from: pose.from, to: pose.to, mode: pose.mode, progress: pose.progress } : null,
      );
    };
  }, [tour]);

  useLayoutEffect(() => {
    if (!ready || !key) return;
    const params = new URLSearchParams(search);
    const rawId = params.get("node") ?? params.get("id");
    const resolvedId = rawId ? (resolvePageId(rawId) ?? rawId) : null;
    const slot = resolvedId ? guildSlotForPage(resolvedId) : undefined;
    const targetSite = resolvedId ? siteAt(resolvedId) : undefined;
    const stop = params.get("chapter");
    const chapter = chapters.find((c) => c.id === stop || c.num === Number(stop));
    const requestedAct = acts.find((a) => a.act === Number(params.get("act")));
    const lesson = lessonNames.find((k) => k === params.get("lesson"));
    const game = challenges.find((g) => g.id === Number(params.get("game")));
    const playNow = params.get("play") === "1";

    if (params.get("map") === "1") {
      setWorldMap({ open: true, focusSearch: false });
      return;
    }
    if (slot && (slot.originKind === "wiki_lectern" || slot.originKind === "param_valve")) {
      tour.roam();
      const pav = pavilionById(slot.pavilionId);
      stage.current?.select("focus", pavilionProjectedCenter(pav));
      setPavilionDrawer({ open: true, pavilionId: slot.pavilionId, pageId: slot.pageId });
    } else if (targetSite) {
      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
      tour.fly(targetSite);
    } else if (chapter) {
      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
      tour.visit(chapter.num, playNow);
    } else if (requestedAct) {
      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
      tour.visitStep(requestedAct.act, Number(params.get("step")) - 1, playNow);
    } else if (game) {
      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
      tour.openGame(game.id);
    } else if (lesson) {
      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
      tour.openLesson(lesson);
    } else if (rawId || params.has("index")) {
      const currentAct = stage.current?.getTelemetry().act ?? 5;
      setPavilionDrawer({ open: true, pavilionId: pavilionForAct(currentAct).id, pageId: null });
    } else if (params.has("film")) {
      tour.visitStep(1, 0, playNow);
    } else {
      tour.roam();
    }
  }, [key, ready, search, tour]);

  const inArcade = s.mode === "game" && !!s.game;
  const inStage = !inArcade && (s.mode !== "walk" || !!s.trial);
  const showFilm = !inArcade && hasFilm(s);
  const running = inArcade || inStage;
  const stopped = !isPlaying(s);
  const autoStartArcade = new URLSearchParams(search).get("play") === "1";
  const [status, setStatus] = useState<TownStatus>({ mode: "stroll", paused: false, hz: 0, tier: "L0" });
  const [error, setError] = useState(false);
  const dark = useSyncExternalStore(subscribeTheme, getTheme, getTheme) === "basalt";
  const localNight = s.game?.settings.id === 5;
  const night = localNight ? s.game!.night : dark;
  const dockSide =
    s.panel === "contents" || s.panel === "index" || s.panel === "games"
      ? "left"
      : s.panel
        ? "right"
        : undefined;

  // Keep the WebGL canvas full-bleed (zero ResizeObserver FBO reallocation!) and shift the
  // camera's visual center smoothly away from floating panels / bottom theater frame.
  useLayoutEffect(() => {
    if (!ready) return;
    const narrow = typeof window !== "undefined" && window.innerWidth <= 700;
    const left = !inArcade && !narrow && dockSide === "left" ? 416 : 0;
    const right = !inArcade && !narrow ? (pavilionDrawer.open ? 464 : dockSide === "right" ? 416 : 0) : 0;
    const bottom = !inArcade && showFilm ? 304 : 0;
    stage.current?.setSafeInsets?.({ left, right, bottom });
  }, [ready, inArcade, dockSide, pavilionDrawer.open, showFilm]);
  const stageLanding = parkLandings[activeSite];
  const minimapTelemetry: HeroTelemetry =
    inStage && stageLanding
      ? {
          ...telemetry,
          x: east(stageLanding),
          z: south(stageLanding),
          worldPoint: stageLanding,
          act: chapterAt(activeSite).act as HeroTelemetry["act"],
          walking: false,
        }
      : telemetry;

  const nearbyChapter = useMemo(
    () => fastTravelChapter ?? nearestChapterAt(telemetry.worldPoint),
    [fastTravelChapter, telemetry.worldPoint],
  );

  const handleFastTravel = useCallback(
    (target: WaypointTarget) => {
      setOpenPierId(null);
      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
      setWaypoint((prev) => (prev?.id === target.id ? null : prev));
      setFastTravelChapter(target.chapter ?? null);
      tour.roam();
      stage.current?.teleportHero(target.point, { cameraMode: "stroll" });
    },
    [tour],
  );

  const handleOpenWikiSite = useCallback(
    (siteId: string) => {
      const slot = guildSlotForPage(siteId);
      const found = siteAt(siteId);
      if (slot) {
        tour.roam();
        const focusPt =
          slot.originKind === "court"
            ? parkViews[slot.chapter]
            : pavilionProjectedCenter(pavilionById(slot.pavilionId));
        if (focusPt) stage.current?.select("focus", focusPt);
        setPavilionDrawer({ open: true, pavilionId: slot.pavilionId, pageId: slot.pageId });
      } else if (found) {
        tour.fly(found);
      }
    },
    [tour],
  );

  useLayoutEffect(() => {
    let closed = false;
    function registerKeys(signal: AbortSignal) {
      window.addEventListener(
        "keydown",
        (e) => {
          if (e.key === "Shift") shift(true);
          if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
          if (e.altKey || e.ctrlKey || e.metaKey || e.repeat || e.isComposing || e.defaultPrevented) return;
          if (
            e.target instanceof Element &&
            e.target.closest("input:not([type=range],[type=checkbox]),textarea,[contenteditable=true]")
          )
            return;
          if (tour.isArcadeActive()) return;
          if (e.code === "KeyC") {
            e.preventDefault();
            tour.compare();
          } else if (e.code === "Escape") {
            if (openPierRef.current) {
              setOpenPierId(null);
            } else if (pavilionOpenRef.current) {
              setPavilionDrawer((drawer) => ({ ...drawer, open: false }));
            } else {
              tour.escape();
            }
          }
        },
        { signal },
      );
      window.addEventListener(
        "keyup",
        (e) => {
          if (e.key === "Shift") shift(false);
        },
        { signal },
      );
      window.addEventListener("blur", () => shift(false), { signal });
    }
    void loadTownArt()
      .then((image) => {
        if (!closed && host.current) {
          tour.stage = stage.current = openTown(host.current, image, setStatus, tour, tour.get().seen);
          setLiveView(stage.current.getView());
          setTelemetry(stage.current.getTelemetry());
          registerKeys(stage.current.signal);
          setReady(true);
        }
      })
      .catch((reason) => {
        if (!closed) {
          console.error(reason);
          setError(true);
        }
      });
    return () => {
      closed = true;
      tour.dispose();
      tour.stage = null;
      stage.current?.dispose();
      stage.current = null;
    };
  }, [tour]);
  return (
    <main
      data-theme={night ? "basalt" : "porcelain"}
      data-shift={expanded || undefined}
      id="main-content"
      tabIndex={-1}
      className="town"
      data-testid="pixel-journey-host"
      data-ready={ready || undefined}
      aria-label="溪谷推理工坊"
      data-dock={!inArcade ? dockSide : undefined}
      data-pavilion-open={(!inArcade && pavilionDrawer.open) || undefined}
      data-running={running}
    >
      <div className="town-viewport">
        <div className="town-field">
          <div
            ref={host}
            className="town-world"
            tabIndex={-1}
            role="application"
            aria-label="森林溪流漫游。方向键或 WASD 行走，点击地面寻路，中键拖动，滚轮变焦，M 展开手绘大地图，P 暂停。"
          />
          {!error && !inArcade && (
            <>
              <StageOverlay tour={tour} s={s} expanded={expanded} />
              <SignpostBubble
                signpostId={pinnedSignpostId ?? telemetry.nearSignpostId}
                hoveredSignpostId={hoveredSignpostId}
                view={liveView}
                world={stage.current?.world ?? null}
                heroPoint={telemetry.worldPoint}
                activeWaypoint={waypoint}
                suppressed={inStage || worldMap.open || !!ridingRoute}
                onSelectArm={(target, walkNow) => {
                  setWaypoint(target);
                  setPinnedSignpostId(null);
                  if (walkNow) {
                    tour.roam();
                    stage.current?.walkTo(target.point);
                  }
                }}
              />
              {!inStage && (
                <WaypointIndicator
                  waypoint={waypoint}
                  view={liveView}
                  world={stage.current?.world ?? null}
                  heroPoint={telemetry.worldPoint}
                  {...(dockSide ? { dockSide } : {})}
                  onFastTravel={handleFastTravel}
                  onClear={() => setWaypoint(null)}
                />
              )}
              <DistrictBanner banner={banner} visitedActs={s.seen} suppressed={inStage || worldMap.open} />
            </>
          )}
          {!error && !inArcade && !inStage && (
            <FerryOverlay
              telemetry={telemetry}
              openPierId={openPierId}
              ridingRoute={ridingRoute}
              onOpenPier={setOpenPierId}
              onDepart={(fromId, toId) => {
                setOpenPierId(null);
                tour.roam();
                stage.current?.startFerry(fromId, toId);
              }}
              onSkipRide={() => stage.current?.skipFerry()}
              onOpenWorldMap={() => setWorldMap({ open: true, focusSearch: false })}
            />
          )}
          {!error && inArcade && s.game && (
            <ArcadeHud
              levelId={s.game.settings.id}
              {...(liveView ? { view: liveView } : {})}
              night={night}
              autoStart={autoStartArcade}
              onComplete={(lvl, stars) => tour.recordArcadeVictory(lvl, stars)}
              onSelectLevel={(lvl) => tour.openGame(lvl)}
              onExit={tour.exitGame}
            />
          )}
        </div>
        {!inArcade && !s.trial && (
          <MinimapHud
            world={stage.current?.world ?? null}
            telemetry={minimapTelemetry}
            view={liveView}
            night={night}
            activeChapter={activeSite}
            heroPath={inStage ? [] : heroPath}
            visitedActs={s.seen}
            completedGames={s.completed}
            waypoint={waypoint}
            onOpenWorldMap={(focusSearch = false) => setWorldMap({ open: true, focusSearch })}
            onSetWaypoint={setWaypoint}
            onWalkTo={(pt) => {
              tour.roam();
              stage.current?.walkTo(pt);
            }}
          />
        )}
        {!inStage && !inArcade && !s.panel && (
          <nav className="town-hud town-start" aria-label="开始探索">
            <button type="button" onClick={() => tour.visit(nearbyChapter, true)}>
              <Play size={15} />
              播放 #{String(nearbyChapter).padStart(2, "0")} {courtName(nearbyChapter)} 动画
            </button>
            <button
              type="button"
              aria-label="闯关"
              title={`60Hz 实时街机挑战 · 已通关 ${s.completed.length} / 5 关`}
              onClick={() => {
                const nextLevel = ([1, 2, 3, 4, 5] as const).find((id) => !s.completed.includes(id)) ?? 1;
                tour.openGame(nextLevel);
              }}
            >
              <Gamepad2 size={17} />
              闯关
              <kbd>{s.completed.length}/5</kbd>
            </button>
            <button
              type="button"
              aria-label="行会藏书亭"
              title="打开当前幕行会藏书亭（206 篇词条与参数阀）"
              onClick={() => {
                tour.close();
                setPavilionDrawer({
                  open: true,
                  pavilionId: pavilionForAct(telemetry.act).id,
                  pageId: null,
                });
              }}
            >
              <BookOpen size={16} />
              藏书亭
            </button>
            <button
              type="button"
              aria-label="导览"
              title="八幕顺读目录与四门专题实验课"
              onClick={() => {
                setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
                tour.panel("contents");
              }}
            >
              <MapIcon size={16} />
              导览
            </button>
          </nav>
        )}
        {!error && showFilm && <Film tour={tour} s={s} night={night} />}
      </div>
      {!ready && (
        <div className="town-load" role="status">
          {error ? (
            <p role="alert">
              画面未能载入{" "}
              <button type="button" onClick={retry}>
                重试
              </button>
            </p>
          ) : (
            <p>正在载入溪谷工坊…</p>
          )}
        </div>
      )}
      {!inArcade && <Docks s={s} tour={tour} />}
      <GuildPavilionDrawer
        open={pavilionDrawer.open}
        pavilionId={pavilionDrawer.pavilionId}
        initialPageId={pavilionDrawer.pageId}
        onSelectPavilion={(id) => {
          setPavilionDrawer((p) => ({ ...p, pavilionId: id, pageId: null }));
          stage.current?.select("focus", pavilionProjectedCenter(pavilionById(id)));
        }}
        onLocateCourt={(chapter) => {
          setPavilionDrawer((p) => ({ ...p, open: false }));
          tour.visit(chapter, false);
        }}
        onWalkToPavilion={(id) => {
          const pav = pavilionById(id);
          setPavilionDrawer((p) => ({ ...p, open: false }));
          tour.roam();
          stage.current?.locate();
          if (!stage.current?.walkTo(pav.landing)) {
            stage.current?.teleportHero(pav.landing, { cameraMode: "stroll" });
          }
        }}
        onClose={() => setPavilionDrawer((p) => ({ ...p, open: false }))}
      />
      <WorldMapModal
        open={worldMap.open}
        night={night}
        world={stage.current?.world ?? null}
        telemetry={telemetry}
        activeChapter={activeSite}
        visitedActs={s.seen}
        gameStars={s.gameStars}
        completedGames={s.completed}
        waypoint={waypoint}
        initialFocusSearch={worldMap.focusSearch}
        onClose={() => setWorldMap((w) => ({ ...w, open: false }))}
        onFastTravel={handleFastTravel}
        onToggleWaypoint={setWaypoint}
        onStartStage={(chapter) => tour.visit(chapter, true)}
        onStartGame={(gameId) => tour.openGame(gameId)}
        onOpenWikiSite={handleOpenWikiSite}
      />
      {!inArcade && (
        <div className="town-hud town-time">
          <output
            title={`${status.tier} · ${status.paused ? "暂停" : status.hz ? "活动" : "休眠"}`}
            aria-live="off"
          >
            <span data-awake={status.hz > 0} />
            {status.hz.toFixed(1)} Hz
          </output>
          <button
            type="button"
            aria-label={
              inStage ? (stopped ? "播放当前演示" : "暂停当前演示") : stopped ? "继续漫游" : "暂停漫游"
            }
            title="暂停 / 继续 · P"
            aria-pressed={stopped}
            onClick={tour.toggle}
          >
            {stopped ? <Play size={15} /> : <Pause size={15} />}
          </button>
          <button
            type="button"
            aria-pressed={night}
            aria-label={night ? "切换晴昼" : "切换月夜"}
            title={night ? "切换晴昼" : "切换月夜"}
            onClick={() => (localNight ? tour.flipLight() : toggleTheme())}
          >
            {night ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>
      )}
      {!inArcade && !s.trial && (
        <nav className="town-hud town-lens" aria-label="视角与地图控制">
          <Compass size={16} />
          <button
            type="button"
            title="3D 全八幕溪谷鸟瞰全景 · 1"
            aria-pressed={status.mode === "overview"}
            onClick={() => {
              tour.roam();
              stage.current?.select("overview");
            }}
          >
            <kbd>1</kbd>
            鸟瞰
          </button>
          <button
            type="button"
            title="高清像素漫游视角 · 2"
            aria-pressed={status.mode === "stroll" || status.mode === "neighborhood"}
            onClick={() => {
              tour.roam();
              stage.current?.select("stroll");
            }}
          >
            <kbd>2</kbd>
            漫游
          </button>
          <button
            type="button"
            title="近景驻足细赏 · 3"
            aria-pressed={status.mode === "focus"}
            onClick={() => {
              tour.roam();
              stage.current?.select("focus");
            }}
          >
            <kbd>3</kbd>
            驻足
          </button>
          <button
            type="button"
            aria-label="回到创客"
            title="镜头回到创客主角"
            onClick={() => {
              tour.roam();
              stage.current?.locate();
            }}
          >
            <Crosshair size={16} />
          </button>
          <button
            type="button"
            aria-label="打开手绘大地图"
            title="展开八大园区手绘大地图 · M"
            aria-pressed={worldMap.open}
            onClick={() => setWorldMap((w) => ({ open: !w.open, focusSearch: false }))}
          >
            <kbd>M</kbd>
            地图
          </button>
        </nav>
      )}
    </main>
  );
}
