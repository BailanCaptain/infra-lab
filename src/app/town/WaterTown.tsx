import {
  BookOpen,
  Compass,
  Crosshair,
  Footprints,
  Lock,
  Map as MapIcon,
  Moon,
  Pause,
  Play,
  Sparkles,
  Sun,
  Unlock,
  X,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useLocation } from "react-router";
import { siteAt } from "../../content/town/catalogue";
import { acts, chapterAt, chapters } from "../../content/town/course";
import { courtName } from "../../content/town/courts";
import { guildSlotForPage } from "../../content/town/guildPavilions";
import { lessonNames, lessonSites } from "../../content/town/lessons";
import { resolvePageId } from "../../content/wiki";
import { getTheme, subscribeTheme, toggleTheme } from "../../design/theme";
import type { HeroTelemetry, WaypointTarget } from "../../sim/town/districts";
import { type GuildPavilionId, pavilionById, pavilionForAct } from "../../sim/town/pavilions";
import { isActUnlocked, isChapterUnlocked, TOTAL_CHAPTERS, unlockedActFor } from "../../sim/town/progression";
import type { WaypointId } from "../../sim/town/waypoints";
import { east, type Point, parkLandings, parkViews, south, spawn } from "../../sim/town/world";
import type { View } from "../../viz2d/town/camera";
import type { TownStage, TownStatus } from "../../viz2d/town/stage";
import { pavilionProjectedCenter } from "../../viz2d/town/villageProps";
import { DistrictBanner, type DistrictBannerEvent } from "./DistrictBanner";
import { type ActiveFerryCruise, FerryOverlay } from "./FerryOverlay";
import { MinimapHud } from "./MinimapHud";
import { loadTownArt, openTown } from "./mount";
import { remember, restore } from "./progress";
import { SignpostBubble } from "./SignpostBubble";
import { StageOverlay } from "./StageOverlay";
import { hasFilm, isPlaying, Tour } from "./tour";
import { WaypointIndicator } from "./WaypointIndicator";
import "../../design/town/hud.css";
import "../../design/town/teaching.css";
import "../../design/town/cinema.css";
import "../../design/town/navigation.css";
import "../../design/town/pavilion.css";
import "../../design/town/stagecraft.css";

const LazyWorldMapModal = lazy(() => import("./WorldMapModal").then((m) => ({ default: m.WorldMapModal })));
const LazyGuildPavilionDrawer = lazy(() =>
  import("./GuildPavilionDrawer").then((m) => ({ default: m.GuildPavilionDrawer })),
);
const LazyFilm = lazy(() => import("./Film").then((m) => ({ default: m.Film })));
const LazyDocks = lazy(() => import("./Docks").then((m) => ({ default: m.Docks })));

function nearestChapterAt(worldPoint: Point): number {
  let best = 1;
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
    bannerSeq = useRef(0),
    toastSeq = useRef(0);
  const [tour] = useState(() => new Tour(restore()));
  const initialSnapshot = useMemo(() => tour.get(), [tour]);
  const initialSpawnPoint = parkLandings[initialSnapshot.chapter] ?? parkLandings[1] ?? spawn;
  const initialAct = chapterAt(initialSnapshot.chapter).act as HeroTelemetry["act"];
  const spawnOriginRef = useRef<Point>(initialSpawnPoint);
  const hasMovedRef = useRef(false);

  const s = useSyncExternalStore(tour.subscribe, tour.get, tour.get);
  const activeSite = s.pin?.chapter ?? (s.mode === "lesson" ? lessonSites[s.lesson] : s.chapter);
  const { pathname, search, key } = useLocation();
  const isDevHarness = pathname === "/dev/water-town";
  const [ready, setReady] = useState(false);
  const [expanded, shift] = useState(false);
  const [liveView, setLiveView] = useState<View | null>(null);
  const [heroPath, setHeroPath] = useState<readonly Point[]>([]);
  const [telemetry, setTelemetry] = useState<HeroTelemetry>(() => ({
    x: east(initialSpawnPoint),
    z: south(initialSpawnPoint),
    worldPoint: initialSpawnPoint,
    face: "down",
    walking: false,
    act: initialAct,
    nearPierId: null,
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
  const [unlockToast, setUnlockToast] = useState<{
    id: number;
    completed: number;
    next: number | null;
  } | null>(null);
  const [lockedNotice, setLockedNotice] = useState<{
    id: number;
    blockedAct: number;
  } | null>(null);
  const [pavilionDrawer, setPavilionDrawer] = useState<{
    open: boolean;
    pavilionId: GuildPavilionId;
    pageId: string | null;
  }>({
    open: false,
    pavilionId: pavilionForAct(initialAct).id,
    pageId: null,
  });
  const openPierRef = useRef<WaypointId | null>(null);
  openPierRef.current = openPierId;
  const pavilionOpenRef = useRef(false);
  pavilionOpenRef.current = pavilionDrawer.open;

  useLayoutEffect(() => remember(tour), [tour]);

  useEffect(() => {
    if (!unlockToast) return;
    const timer = window.setTimeout(() => setUnlockToast(null), 4600);
    return () => window.clearTimeout(timer);
  }, [unlockToast]);

  useEffect(() => {
    if (!lockedNotice) return;
    const timer = window.setTimeout(() => setLockedNotice(null), 5800);
    return () => window.clearTimeout(timer);
  }, [lockedNotice]);

  // Idle-prefetch lazy modal & drawer chunks after canvas is ready so first paint stays minimal
  // without scheduling any active setTimeout timers during idle sleep.
  useEffect(() => {
    if (!ready || typeof window.requestIdleCallback !== "function") return;
    const idleId = window.requestIdleCallback(
      () => {
        void import("./WorldMapModal");
        void import("./GuildPavilionDrawer");
        void import("./Film");
        void import("./Docks");
      },
      { timeout: 2500 },
    );
    return () => {
      if (typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleId);
      }
    };
  }, [ready]);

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
    tour.onLockedBoundary = (blockedAct) => {
      setLockedNotice({ id: ++toastSeq.current, blockedAct });
    };
    tour.onChapterUnlocked = (completed, next) => {
      setLockedNotice(null);
      setUnlockToast({ id: ++toastSeq.current, completed, next });
    };
    tour.onTelemetry = (next, path) => {
      setTelemetry(next);
      setHeroPath((prev) => (prev.length === 0 && path.length === 0 ? prev : [...path]));
      if (next.walking) {
        hasMovedRef.current = true;
        setFastTravelChapter(null);
      } else if (
        !hasMovedRef.current &&
        Math.hypot(next.x - east(spawnOriginRef.current), next.z - south(spawnOriginRef.current)) > 0.45
      ) {
        hasMovedRef.current = true;
      }
      if (next.walking && !next.nearSignpostId) {
        setPinnedSignpostId(null);
      }
      if (hasMovedRef.current) {
        tour.markActSeen(next.act);
      }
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
    const playNow = params.get("play") === "1";

    if (params.get("free") === "1") {
      tour.setFreeRoam(true);
    }
    if (params.get("map") === "1") {
      setWorldMap({ open: true, focusSearch: false });
      return;
    }
    if (slot && (slot.originKind === "wiki_lectern" || slot.originKind === "param_valve")) {
      tour.unlockForDeepLink(slot.chapter);
      tour.roam();
      const pav = pavilionById(slot.pavilionId);
      stage.current?.select("focus", pavilionProjectedCenter(pav));
      setPavilionDrawer({ open: true, pavilionId: slot.pavilionId, pageId: slot.pageId });
    } else if (targetSite) {
      tour.unlockForDeepLink(targetSite.chapter);
      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
      tour.fly(targetSite);
    } else if (chapter) {
      tour.unlockForDeepLink(chapter.num);
      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
      tour.visit(chapter.num, playNow);
    } else if (requestedAct) {
      tour.unlockForDeepLink(requestedAct.stops[0]?.num);
      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
      tour.visitStep(requestedAct.act, Number(params.get("step")) - 1, playNow);
    } else if (lesson) {
      tour.unlockForDeepLink(lessonSites[lesson]);
      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
      tour.openLesson(lesson);
    } else if (rawId || params.has("index")) {
      tour.unlockForDeepLink();
      const currentAct = stage.current?.getTelemetry().act ?? 1;
      setPavilionDrawer({ open: true, pavilionId: pavilionForAct(currentAct).id, pageId: null });
    } else if (params.has("film")) {
      tour.unlockForDeepLink(1);
      tour.visitStep(1, 0, playNow);
    } else {
      tour.roam();
    }
  }, [key, ready, search, tour]);

  const inStage = s.mode !== "walk" || !!s.trial;
  const showFilm = hasFilm(s);
  const running = inStage;
  const stopped = !isPlaying(s);
  const [status, setStatus] = useState<TownStatus>({ mode: "stroll", paused: false, hz: 0, tier: "L0" });
  const [error, setError] = useState(false);
  const night = useSyncExternalStore(subscribeTheme, getTheme, getTheme) === "basalt";
  const dockSide = s.panel === "contents" || s.panel === "index" ? "left" : s.panel ? "right" : undefined;

  useLayoutEffect(() => {
    if (!ready || isDevHarness) return;
    stage.current?.setProgression?.(unlockedActFor(s.progression), s.progression.freeRoam);
  }, [isDevHarness, ready, s.progression]);

  // Keep the WebGL canvas full-bleed (zero ResizeObserver FBO reallocation!) and shift the
  // camera's visual center smoothly away from floating panels / bottom theater frame.
  useLayoutEffect(() => {
    if (!ready) return;
    const narrow = typeof window !== "undefined" && window.innerWidth <= 700;
    const left = !narrow && dockSide === "left" ? 416 : 0;
    const right = !narrow ? (pavilionDrawer.open ? 464 : dockSide === "right" ? 416 : 0) : 0;
    const bottom = showFilm ? 304 : 0;
    stage.current?.setSafeInsets?.({ left, right, bottom });
  }, [ready, dockSide, pavilionDrawer.open, showFilm]);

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

  const mainTargetChapter = s.progression.unlockedChapter;
  const mainTargetLanding = parkLandings[mainTargetChapter];
  const mainGuideWaypoint = useMemo<WaypointTarget | null>(() => {
    if (s.progression.freeRoam || !mainTargetLanding) return null;
    return {
      kind: "court",
      id: `mainline-${mainTargetChapter}`,
      act: chapterAt(mainTargetChapter).act as HeroTelemetry["act"],
      chapter: mainTargetChapter,
      label: `主线 #${String(mainTargetChapter).padStart(2, "0")} ${courtName(mainTargetChapter)}`,
      point: mainTargetLanding,
    };
  }, [mainTargetChapter, mainTargetLanding, s.progression.freeRoam]);

  const activeWaypoint = waypoint ?? mainGuideWaypoint;

  const handleFastTravel = useCallback(
    (target: WaypointTarget) => {
      const prog = tour.get().progression;
      const locked =
        target.chapter !== undefined
          ? !prog.freeRoam && target.chapter > prog.unlockedChapter
          : !isActUnlocked(prog, target.act);
      if (locked) {
        setLockedNotice({ id: ++toastSeq.current, blockedAct: target.act });
        return;
      }
      setOpenPierId(null);
      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
      setWaypoint((prev) => (prev?.id === target.id ? null : prev));
      setFastTravelChapter(target.chapter ?? null);
      tour.roam();
      stage.current?.teleportHero(target.point, { cameraMode: "stroll" });
    },
    [tour],
  );

  const handleGuideMainChapter = useCallback(() => {
    setLockedNotice(null);
    const ch = tour.get().progression.unlockedChapter;
    const landing = parkLandings[ch];
    if (!landing) return;
    const currentPos = stage.current?.getTelemetry().worldPoint ?? telemetry.worldPoint;
    const dist = Math.hypot(east(currentPos) - east(landing), south(currentPos) - south(landing));
    if (dist <= 3.8) {
      tour.visit(ch, true);
      return;
    }
    tour.roam();
    stage.current?.locate();
    const routed = stage.current?.walkTo(landing);
    if (!routed) {
      setFastTravelChapter(ch);
      stage.current?.teleportHero(landing, { cameraMode: "stroll" });
    }
  }, [telemetry.worldPoint, tour]);

  const handleSelectChapterBadge = useCallback(
    (chapter: number) => {
      const landing = parkLandings[chapter];
      const site = siteAt(chapterAt(chapter).id);
      if (!landing) return;
      setLockedNotice(null);
      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
      const currentPos = stage.current?.getTelemetry().worldPoint ?? telemetry.worldPoint;
      const dist = Math.hypot(east(currentPos) - east(landing), south(currentPos) - south(landing));
      if (dist <= 3.8) {
        if (site) tour.fly(site);
        else tour.visit(chapter, true);
        return;
      }
      if (site) {
        tour.fly(site);
        stage.current?.walkTo(landing);
      } else {
        tour.roam();
        if (!stage.current?.walkTo(landing)) {
          tour.visit(chapter, true);
        }
      }
    },
    [telemetry.worldPoint, tour],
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
          const snap = tour.get();
          const startPoint = parkLandings[snap.chapter] ?? parkLandings[1] ?? spawn;
          spawnOriginRef.current = isDevHarness ? spawn : startPoint;
          tour.stage = stage.current = openTown(
            host.current,
            image,
            setStatus,
            tour,
            isDevHarness
              ? {
                  visitedActs: snap.seen,
                  initialUnlockedAct: 8,
                  initialFreeRoam: true,
                }
              : {
                  visitedActs: snap.seen,
                  initialSpawn: startPoint,
                  initialUnlockedAct: unlockedActFor(snap.progression),
                  initialFreeRoam: snap.progression.freeRoam,
                },
          );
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
  }, [isDevHarness, tour]);

  const completedCount = s.progression.completedChapters.length;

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
      data-dock={dockSide}
      data-pavilion-open={pavilionDrawer.open || undefined}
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
          {!error && (
            <>
              <StageOverlay
                tour={tour}
                s={s}
                expanded={expanded}
                cameraMode={status.mode}
                suppressed={worldMap.open || !!ridingRoute || pavilionDrawer.open}
                onSelectChapter={handleSelectChapterBadge}
                onOpenPavilion={(id) => {
                  tour.close();
                  setPavilionDrawer({ open: true, pavilionId: id, pageId: null });
                }}
              />
              <SignpostBubble
                signpostId={pinnedSignpostId}
                hoveredSignpostId={hoveredSignpostId}
                view={liveView}
                world={stage.current?.world ?? null}
                heroPoint={telemetry.worldPoint}
                activeWaypoint={activeWaypoint}
                mainlineChapter={!s.progression.freeRoam ? mainTargetChapter : undefined}
                maxUnlockedAct={!s.progression.freeRoam ? unlockedActFor(s.progression) : undefined}
                suppressed={inStage || worldMap.open || !!ridingRoute}
                onSelectArm={(target, walkNow) => {
                  setWaypoint(target);
                  setPinnedSignpostId(null);
                  if (walkNow) {
                    tour.roam();
                    stage.current?.walkTo(target.point);
                  }
                }}
                onClose={() => setPinnedSignpostId(null)}
              />
              {!inStage && (
                <WaypointIndicator
                  waypoint={waypoint}
                  view={liveView}
                  world={stage.current?.world ?? null}
                  heroPoint={telemetry.worldPoint}
                  maxUnlockedAct={!s.progression.freeRoam ? unlockedActFor(s.progression) : undefined}
                  {...(dockSide ? { dockSide } : {})}
                  onFastTravel={handleFastTravel}
                  onClear={() => setWaypoint(null)}
                />
              )}
              <DistrictBanner banner={banner} visitedActs={s.seen} suppressed={inStage || worldMap.open} />
              {unlockToast && (
                <div
                  key={unlockToast.id}
                  className="town-progression-toast"
                  data-kind="unlock"
                  role="status"
                  data-testid="chapter-unlock-toast"
                >
                  <Sparkles size={15} />
                  <span>
                    已点亮 #{String(unlockToast.completed).padStart(2, "0")}{" "}
                    {courtName(unlockToast.completed)}
                    {unlockToast.next
                      ? ` · 下一站解锁：#${String(unlockToast.next).padStart(2, "0")} ${courtName(unlockToast.next)}`
                      : completedCount >= TOTAL_CHAPTERS
                        ? " · 全园 40 院已全部点亮！"
                        : ` · 已点亮 ${completedCount}/${TOTAL_CHAPTERS} 院`}
                  </span>
                </div>
              )}
              {lockedNotice && (
                <div
                  key={lockedNotice.id}
                  className="town-progression-toast"
                  data-kind="locked"
                  role="status"
                  data-testid="locked-boundary-toast"
                >
                  <Lock size={15} />
                  <span>
                    前方为第 {lockedNotice.blockedAct} 幕，请先顺流前往 #
                    {String(mainTargetChapter).padStart(2, "0")} {courtName(mainTargetChapter)}
                    （或点右上开启自由探索）
                  </span>
                  <button
                    type="button"
                    className="town-progression-cta"
                    data-testid="locked-auto-guide"
                    onClick={handleGuideMainChapter}
                  >
                    <Footprints size={13} />
                    自动带路
                  </button>
                  <button
                    type="button"
                    className="town-progression-close"
                    aria-label="关闭提示"
                    onClick={() => setLockedNotice(null)}
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
            </>
          )}
          {!error && !inStage && (
            <FerryOverlay
              telemetry={telemetry}
              openPierId={openPierId}
              ridingRoute={ridingRoute}
              progression={s.progression}
              onLockedTarget={(act) => setLockedNotice({ id: ++toastSeq.current, blockedAct: act })}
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
        </div>
        {!s.trial && (
          <MinimapHud
            world={stage.current?.world ?? null}
            telemetry={minimapTelemetry}
            view={liveView}
            night={night}
            activeChapter={activeSite}
            heroPath={inStage ? [] : heroPath}
            visitedActs={s.seen}
            waypoint={activeWaypoint}
            onOpenWorldMap={(focusSearch = false) => setWorldMap({ open: true, focusSearch })}
            onSetWaypoint={setWaypoint}
            onWalkTo={(pt) => {
              tour.roam();
              stage.current?.walkTo(pt);
            }}
          />
        )}
        {!inStage &&
          !s.panel &&
          (() => {
            const focusMeta = chapterAt(nearbyChapter);
            return (
              <nav className="town-hud town-start" aria-label="当前站导览卡">
                <div className="town-guide-copy">
                  <div className="town-guide-head">
                    <span className="town-guide-act">
                      第 {focusMeta.act} 幕 · {nearbyChapter}/{TOTAL_CHAPTERS}
                    </span>
                    <span className="town-guide-badge">
                      #{String(nearbyChapter).padStart(2, "0")} {courtName(nearbyChapter)} · {focusMeta.title}
                    </span>
                  </div>
                  <span className="town-guide-insight" title={focusMeta.oneLineInsight}>
                    {focusMeta.oneLineInsight}
                  </span>
                </div>
                <div className="town-guide-actions">
                  <button
                    type="button"
                    className="town-guide-play"
                    data-testid="play-nearby-film-btn"
                    onClick={() => tour.visit(nearbyChapter, true)}
                  >
                    <Play size={14} />
                    看本章动画
                  </button>
                  <button
                    type="button"
                    className="town-guide-secondary"
                    aria-label="行会藏书亭"
                    title="打开当前幕行会藏书亭（202 篇词条与参数阀）"
                    onClick={() => {
                      tour.close();
                      setPavilionDrawer({
                        open: true,
                        pavilionId: pavilionForAct(telemetry.act).id,
                        pageId: null,
                      });
                    }}
                  >
                    <BookOpen size={15} />
                    藏书亭
                  </button>
                  {!s.progression.freeRoam && (
                    <button
                      type="button"
                      className="town-start-mainline"
                      data-testid="mainline-guide-btn"
                      title={`顺流探索主线：前往 #${String(mainTargetChapter).padStart(2, "0")} ${courtName(mainTargetChapter)}`}
                      onClick={handleGuideMainChapter}
                    >
                      <Compass size={14} />
                      下一站 #{String(mainTargetChapter).padStart(2, "0")} {courtName(mainTargetChapter)} →
                    </button>
                  )}
                  <button
                    type="button"
                    className="town-guide-secondary"
                    aria-label="导览"
                    title="八幕顺读目录与四门专题实验课"
                    onClick={() => {
                      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
                      tour.panel("contents");
                    }}
                  >
                    <MapIcon size={15} />
                    导览
                  </button>
                </div>
              </nav>
            );
          })()}
        {!error && showFilm && (
          <Suspense fallback={null}>
            <LazyFilm tour={tour} s={s} night={night} />
          </Suspense>
        )}
      </div>
      {!ready && (
        <div className="town-load" role="status">
          {error ? (
            <div className="town-load-card">
              <p role="alert">
                画面未能载入{" "}
                <button type="button" onClick={retry}>
                  重试
                </button>
              </p>
            </div>
          ) : (
            <div className="town-load-card">
              <span className="town-load-seal">溪谷科技园 · AI 推理工坊</span>
              <strong>正在铺展水岸地图与八幕院落…</strong>
              <div className="town-load-bar" aria-hidden="true">
                <span />
              </div>
              <small>40 座机制庭院 · 202 篇知识藏书 · 晴昼 / 月夜双境</small>
            </div>
          )}
        </div>
      )}
      {s.panel && (
        <Suspense fallback={null}>
          <LazyDocks s={s} tour={tour} />
        </Suspense>
      )}
      {pavilionDrawer.open && (
        <Suspense fallback={null}>
          <LazyGuildPavilionDrawer
            open={pavilionDrawer.open}
            pavilionId={pavilionDrawer.pavilionId}
            initialPageId={pavilionDrawer.pageId}
            onSelectPavilion={(id) => {
              setPavilionDrawer((p) => ({ ...p, pavilionId: id, pageId: null }));
              stage.current?.select("focus", pavilionProjectedCenter(pavilionById(id)));
            }}
            onLocateCourt={(chapter) => {
              const prog = tour.get().progression;
              if (!prog.freeRoam && !isChapterUnlocked(prog, chapter)) {
                setPavilionDrawer((p) => ({ ...p, open: false }));
                setLockedNotice({ id: ++toastSeq.current, blockedAct: chapterAt(chapter).act });
                return;
              }
              setPavilionDrawer((p) => ({ ...p, open: false }));
              tour.visit(chapter, false);
            }}
            onWalkToPavilion={(id) => {
              const pav = pavilionById(id);
              const prog = tour.get().progression;
              if (!prog.freeRoam && !isActUnlocked(prog, pav.act)) {
                setPavilionDrawer((p) => ({ ...p, open: false }));
                setLockedNotice({ id: ++toastSeq.current, blockedAct: pav.act });
                return;
              }
              setPavilionDrawer((p) => ({ ...p, open: false }));
              tour.roam();
              stage.current?.locate();
              if (!stage.current?.walkTo(pav.landing)) {
                stage.current?.teleportHero(pav.landing, { cameraMode: "stroll" });
              }
            }}
            onClose={() => setPavilionDrawer((p) => ({ ...p, open: false }))}
          />
        </Suspense>
      )}
      {worldMap.open && (
        <Suspense fallback={null}>
          <LazyWorldMapModal
            open={worldMap.open}
            night={night}
            world={stage.current?.world ?? null}
            telemetry={telemetry}
            activeChapter={inStage ? activeSite : nearbyChapter}
            visitedActs={s.seen}
            progression={s.progression}
            waypoint={activeWaypoint}
            initialFocusSearch={worldMap.focusSearch}
            onClose={() => setWorldMap((w) => ({ ...w, open: false }))}
            onFastTravel={handleFastTravel}
            onToggleWaypoint={setWaypoint}
            onToggleFreeRoam={() => {
              setLockedNotice(null);
              tour.toggleFreeRoam();
            }}
            onResetProgress={() => {
              hasMovedRef.current = false;
              spawnOriginRef.current = parkLandings[1]!;
              setFastTravelChapter(null);
              setUnlockToast(null);
              setLockedNotice(null);
              setBanner(null);
              setWaypoint(null);
              tour.resetProgression();
              stage.current?.teleportHero(parkLandings[1]!, {
                cameraMode: "stroll",
                suppressBanner: true,
              });
              setWorldMap({ open: false, focusSearch: false });
            }}
            onLockedTarget={(act) => setLockedNotice({ id: ++toastSeq.current, blockedAct: act })}
            onStartStage={(chapter) => tour.visit(chapter, true)}
            onOpenWikiSite={handleOpenWikiSite}
          />
        </Suspense>
      )}
      <div className="town-hud town-time" data-hz={status.hz.toFixed(1)}>
        <button
          type="button"
          className="town-roam-toggle"
          data-free-roam={s.progression.freeRoam || undefined}
          data-testid="hud-free-roam-toggle"
          aria-pressed={s.progression.freeRoam}
          title={
            s.progression.freeRoam
              ? "已开启自由探索（全 8 幕畅行），点击切回循序主线模式"
              : "当前循序主线模式，点击一键解锁全 8 幕自由探索"
          }
          onClick={() => {
            setLockedNotice(null);
            tour.toggleFreeRoam();
          }}
        >
          {s.progression.freeRoam ? <Unlock size={14} /> : <Compass size={14} />}
          <span>
            {s.progression.freeRoam ? "自由探索" : `循序主线 (${completedCount}/${TOTAL_CHAPTERS})`}
          </span>
        </button>
        <button
          type="button"
          className="town-time-atlas"
          aria-label="八幕目录"
          title="打开八幕 1:1 实景总览大地图 · M"
          onClick={() => setWorldMap((w) => ({ open: !w.open, focusSearch: false }))}
        >
          <BookOpen size={14} />
          <span>八幕目录</span>
        </button>
        {isDevHarness && (
          <output
            title={`${status.tier} · ${status.paused ? "暂停" : status.hz ? "活动" : "休眠"}`}
            aria-live="off"
          >
            <span data-awake={status.hz > 0} />
            {status.hz.toFixed(1)} Hz
          </output>
        )}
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
          className="town-theme-pill"
          aria-pressed={night}
          aria-label={night ? "切换晴昼" : "切换月夜"}
          title={night ? "切换晴昼" : "切换月夜"}
          onClick={() => toggleTheme()}
        >
          {night ? <Moon size={15} /> : <Sun size={15} />}
          <span>{night ? "月夜" : "晴昼"}</span>
        </button>
      </div>
      {!s.trial && (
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
