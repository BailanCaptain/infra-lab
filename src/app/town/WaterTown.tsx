import {
  BookOpen,
  Compass,
  Crosshair,
  Footprints,
  Lock,
  Map as MapIcon,
  MessageSquare,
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
import { mainSite, siteAt, sites } from "../../content/town/catalogue";
import {
  actCenterpieceChapter,
  actStepStartProgress,
  acts,
  chapterAt,
  chapterStep,
  chapters,
} from "../../content/town/course";
import { courtName } from "../../content/town/courts";
import { GUILD_PAVILION_LORE, guildSlotForPage } from "../../content/town/guildPavilions";
import { lessonNames, lessonSites } from "../../content/town/lessons";
import {
  anchorForChapter,
  anchorForGameAlias,
  NPC_ANCHORS,
  resolveNpcStandCoord,
  toNpcVisualAnchor,
} from "../../content/town/npcAnchors";
import {
  type LabLearningIntentV1,
  parseLearningIntent,
  takeLearningIntent,
} from "../../content/wiki/labLearningIntent";
import { getTheme, subscribeTheme, toggleTheme } from "../../design/theme";
import type { ActId, HeroTelemetry, WaypointTarget } from "../../sim/town/districts";
import { enclaveForAct } from "../../sim/town/enclaves";
import { type GuildPavilionId, pavilionById, pavilionForAct } from "../../sim/town/pavilions";
import { isActUnlocked, TOTAL_CHAPTERS, unlockedActFor } from "../../sim/town/progression";
import type { WaypointId } from "../../sim/town/waypoints";
import {
  east,
  instrumentViews,
  type Point,
  parkLandings,
  parkViews,
  point,
  south,
  spawn,
} from "../../sim/town/world";
import { playbackChunk } from "../../viz2d/town/clock";
import type { TownStage, TownStatus } from "../../viz2d/town/stage";
import { pavilionProjectedCenter } from "../../viz2d/town/villageProps";
import { DistrictBanner, type DistrictBannerEvent } from "./DistrictBanner";
import { type ActiveFerryCruise, FerryOverlay, type FerryOverlayProps } from "./FerryOverlay";
import { createTownLiveStore, type TownLiveStore } from "./liveStore";
import { MinimapHud } from "./MinimapHud";
import { loadTownArt, openTown } from "./mount";
import { installTownPicking } from "./picking";
import { remember, restore } from "./progress";
import { SignpostBubble } from "./SignpostBubble";
import { StageOverlay } from "./StageOverlay";
import { TownLazyBoundary } from "./TownLazyBoundary";
import { hasFilm, isPlaying, loadCinema, Tour } from "./tour";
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
const loadFilm = playbackChunk("Film", () => import("./Film"));
const LazyFilm = lazy(() =>
  loadFilm()
    .catch(loadFilm)
    .then((m) => ({ default: m.Film })),
);
const LazyDocks = lazy(() => import("./Docks").then((m) => ({ default: m.Docks })));
const LazyRpgDialogueHud = lazy(() =>
  import("./RpgDialogueHud").then((m) => ({ default: m.RpgDialogueHud })),
);

function createPrefetch(loader: () => Promise<unknown>) {
  let inFlight = false;
  let loaded = false;
  return () => {
    if (loaded || inFlight) return;
    inFlight = true;
    void loader().then(
      () => {
        loaded = true;
        inFlight = false;
      },
      () => {
        inFlight = false;
      },
    );
  };
}

const prefetchWorldMap = createPrefetch(() => import("./WorldMapModal"));
const prefetchPavilion = createPrefetch(() => import("./GuildPavilionDrawer"));
const prefetchDocks = createPrefetch(() => import("./Docks"));
const prefetchFilmControls = createPrefetch(loadFilm);
const prefetchRpgDialogue = createPrefetch(() => import("./RpgDialogueHud"));
const prefetchStageScripts = createPrefetch(() => import("../../content/town/stageScripts"));

function prefetchFilm(act: number) {
  prefetchFilmControls();
  prefetchStageScripts();
  // The two act groups load independently. A failed warm-up can retry on click.
  void loadCinema()
    .then(({ prefetchActCinema }) => prefetchActCinema(act))
    .catch(() => {});
}

function isSaveDataEnabled(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return Boolean(conn?.saveData);
}

function describeLearningIntent(intent: LabLearningIntentV1): string {
  const origin = intent.caseId ? "工作台异常档案" : "Wiki 工坊定位";
  const slot = guildSlotForPage(intent.pageId);
  const targetLabel = slot
    ? slot.originKind === "court"
      ? `#${String(slot.chapter).padStart(2, "0")} ${chapterAt(slot.chapter).shortTitle ?? courtName(slot.chapter)}`
      : `${GUILD_PAVILION_LORE[slot.pavilionId].title} · #${String(slot.chapter).padStart(2, "0")} ${courtName(slot.chapter)}`
    : intent.pageId;
  const anchorPart = intent.anchor ? ` · 小节「${intent.anchor}」` : "";
  return `${origin} · ${targetLabel}${anchorPart} · 版本 ${intent.targetVersion}`;
}

const NPC_VISUAL_ANCHORS = NPC_ANCHORS.map((st) =>
  toNpcVisualAnchor(st, undefined, st.id === "npc-a5-operator" || st.id === "npc-a5-cat"),
);

function LiveFerryOverlay({
  liveStore,
  ...rest
}: Omit<FerryOverlayProps, "telemetry" | "nearPierId"> & { liveStore: TownLiveStore }) {
  const discrete = useSyncExternalStore(
    liveStore.subscribeDiscrete,
    liveStore.getDiscrete,
    liveStore.getDiscrete,
  );
  return <FerryOverlay {...rest} nearPierId={discrete.nearPierId} />;
}

function DevHzOutput({ liveStore, status }: { liveStore: TownLiveStore; status: TownStatus }) {
  const hzText = useSyncExternalStore(liveStore.subscribeHz, liveStore.getHzText, liveStore.getHzText);
  const awake = Number(hzText) > 0;
  return (
    <output title={`${status.tier} · ${status.paused ? "暂停" : awake ? "活动" : "休眠"}`} aria-live="off">
      <span data-awake={awake} />
      {hzText} Hz
    </output>
  );
}

function LiveGuideCard({
  liveStore,
  freeRoam,
  mainTargetChapter,
  onPlayActFlagship,
  onOpenNpc,
  onOpenPavilion,
  onGuideMainline,
  onOpenContents,
}: {
  liveStore: TownLiveStore;
  freeRoam: boolean;
  mainTargetChapter: number;
  onPlayActFlagship: (act: ActId) => void;
  onOpenNpc: (stationId: string, requestedChapter?: number) => void;
  onOpenPavilion: (pavilionId: GuildPavilionId) => void;
  onGuideMainline: () => void;
  onOpenContents: () => void;
}) {
  const discrete = useSyncExternalStore(
    liveStore.subscribeDiscrete,
    liveStore.getDiscrete,
    liveStore.getDiscrete,
  );
  const focusMeta = chapterAt(discrete.nearbyChapter);
  const nearbyNpc = anchorForChapter(discrete.nearbyChapter);
  const mainNum = String(mainTargetChapter).padStart(2, "0");
  const mainCourt = courtName(mainTargetChapter);
  const atMainline = discrete.nearMainTarget;
  const mainAct = chapterAt(mainTargetChapter).act;
  const warmMainline =
    mainTargetChapter === actCenterpieceChapter(mainAct) ? () => prefetchFilm(mainAct) : prefetchRpgDialogue;

  return (
    <nav className="town-hud town-start" aria-label="当前站导览卡">
      <div className="town-guide-copy">
        <div className="town-guide-head">
          <span className="town-guide-act">
            第 {focusMeta.act} 幕 · {discrete.nearbyChapter}/{TOTAL_CHAPTERS}
          </span>
          <span className="town-guide-badge">
            #{String(discrete.nearbyChapter).padStart(2, "0")} {courtName(discrete.nearbyChapter)} ·{" "}
            {focusMeta.title}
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
          onPointerEnter={() => prefetchFilm(focusMeta.act)}
          onFocus={() => prefetchFilm(focusMeta.act)}
          onClick={() => onPlayActFlagship(focusMeta.act as ActId)}
        >
          <Play size={14} />
          播放本幕主动画
        </button>
        <button
          type="button"
          className="town-guide-secondary"
          data-testid="talk-nearby-npc-btn"
          title={`与 ${nearbyNpc.roleTitle} ${nearbyNpc.name} 原地互动`}
          onPointerEnter={prefetchRpgDialogue}
          onFocus={prefetchRpgDialogue}
          onClick={() => onOpenNpc(nearbyNpc.id, discrete.nearbyChapter)}
        >
          <MessageSquare size={14} />
          对话{nearbyNpc.name}
        </button>
        <button
          type="button"
          className="town-guide-secondary"
          aria-label="行会藏书亭"
          title={`打开当前幕行会藏书亭（${sites.length} 篇词条与参数阀）`}
          onPointerEnter={prefetchPavilion}
          onFocus={prefetchPavilion}
          onClick={() => onOpenPavilion(pavilionForAct(discrete.act).id)}
        >
          <BookOpen size={15} />
          藏书亭
        </button>
        {!freeRoam && (
          <button
            type="button"
            className="town-start-mainline"
            data-testid="mainline-guide-btn"
            data-at-landing={atMainline || undefined}
            title={
              atMainline
                ? `已抵达当前主线站，点击开启 #${mainNum} ${mainCourt}`
                : `顺流探索主线：前往 #${mainNum} ${mainCourt}`
            }
            onPointerEnter={atMainline ? warmMainline : undefined}
            onFocus={atMainline ? warmMainline : undefined}
            onClick={onGuideMainline}
          >
            {atMainline ? <Play size={14} /> : <Compass size={14} />}
            {atMainline ? `开启本站 #${mainNum} ${mainCourt}` : `前往下一站 #${mainNum} ${mainCourt} →`}
          </button>
        )}
        <button
          type="button"
          className="town-guide-secondary"
          aria-label="导览"
          title="八幕顺读目录与四门专题实验课"
          onPointerEnter={prefetchDocks}
          onFocus={prefetchDocks}
          onClick={onOpenContents}
        >
          <MapIcon size={15} />
          导览
        </button>
      </div>
    </nav>
  );
}

export default function WaterTown() {
  const [attempt, setAttempt] = useState(0);
  return <TownScene key={attempt} retry={() => setAttempt((n) => n + 1)} />;
}

function TownScene({ retry }: { retry: () => void }) {
  const host = useRef<HTMLDivElement>(null),
    timeHudRef = useRef<HTMLDivElement>(null),
    stage = useRef<TownStage | null>(null),
    bannerSeq = useRef(0),
    toastSeq = useRef(0);
  const [tour] = useState(() => new Tour(restore()));
  const initialSnapshot = useMemo(() => tour.get(), [tour]);
  const initialSpawnPoint = parkLandings[initialSnapshot.chapter] ?? parkLandings[1] ?? spawn;
  const initialAct = chapterAt(initialSnapshot.chapter).act as HeroTelemetry["act"];
  const [liveStore] = useState(() =>
    createTownLiveStore(
      {
        x: east(initialSpawnPoint),
        z: south(initialSpawnPoint),
        worldPoint: initialSpawnPoint,
        face: "down",
        walking: false,
        act: initialAct,
        nearPierId: null,
        nearSignpostId: null,
      },
      initialSnapshot.progression.unlockedChapter,
    ),
  );
  const spawnOriginRef = useRef<Point>(initialSpawnPoint);
  const hasMovedRef = useRef(false);

  const s = useSyncExternalStore(tour.subscribe, tour.get, tour.get);
  const activeSite = s.pin?.chapter ?? (s.mode === "lesson" ? lessonSites[s.lesson] : s.chapter);
  const { pathname, search, key, state } = useLocation();
  const [activeIntent, setActiveIntent] = useState<LabLearningIntentV1 | null>(null);
  const [learningNotice, setLearningNotice] = useState("");
  useEffect(() => {
    const nodeParam = new URLSearchParams(search).get("node");
    const fromState = parseLearningIntent(state?.labLearningIntent);
    const intent = fromState ?? (nodeParam ? takeLearningIntent() : null);
    if (!intent || !nodeParam || intent.pageId !== nodeParam) {
      setActiveIntent(null);
      setLearningNotice("");
      return;
    }
    setActiveIntent(intent);
    setLearningNotice(describeLearningIntent(intent));
    const timer = window.setTimeout(() => setLearningNotice(""), 4600);
    return () => window.clearTimeout(timer);
  }, [state, search]);
  const isDevHarness = pathname === "/dev/water-town";
  const [ready, setReady] = useState(false);
  const [expanded, shift] = useState(false);
  const [worldMap, setWorldMap] = useState<{ open: boolean; focusSearch: boolean }>({
    open: false,
    focusSearch: false,
  });
  const [waypoint, setWaypoint] = useState<WaypointTarget | null>(null);
  const [openPierId, setOpenPierId] = useState<WaypointId | null>(null);
  const [ridingRoute, setRidingRoute] = useState<ActiveFerryCruise | null>(null);
  const [hoveredSignpostId, setHoveredSignpostId] = useState<string | null>(null);
  const [pinnedSignpost, setPinnedSignpost] = useState<{
    id: string;
    heroX: number;
    heroZ: number;
  } | null>(null);
  const pinnedSignpostId = pinnedSignpost?.id ?? null;
  const [hoveredNpcId, setHoveredNpcId] = useState<string | null>(null);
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
  const worldMapOpenRef = useRef(false);
  worldMapOpenRef.current = worldMap.open;
  const ridingRouteRef = useRef(false);
  ridingRouteRef.current = Boolean(ridingRoute);
  const pinnedSignpostRef = useRef<{ id: string; heroX: number; heroZ: number } | null>(null);
  pinnedSignpostRef.current = pinnedSignpost;
  const rawHoveredSignpostRef = useRef<string | null>(null);
  const dismissedHoverSignpostRef = useRef<string | null>(null);
  const signpostBubbleHoverRef = useRef(false);
  const signpostHoverTimerRef = useRef<number | null>(null);

  const clearSignpostHoverTimer = useCallback(() => {
    if (signpostHoverTimerRef.current !== null) {
      window.clearTimeout(signpostHoverTimerRef.current);
      signpostHoverTimerRef.current = null;
    }
  }, []);

  const dismissSignpost = useCallback(
    (suppressCurrentHover = true) => {
      clearSignpostHoverTimer();
      signpostBubbleHoverRef.current = false;
      if (suppressCurrentHover && rawHoveredSignpostRef.current) {
        dismissedHoverSignpostRef.current = rawHoveredSignpostRef.current;
      }
      setPinnedSignpost(null);
      setHoveredSignpostId(null);
    },
    [clearSignpostHoverTimer],
  );

  const handleSignpostBubbleHover = useCallback(
    (hovering: boolean) => {
      signpostBubbleHoverRef.current = hovering;
      clearSignpostHoverTimer();
      if (!hovering && !rawHoveredSignpostRef.current) {
        setHoveredSignpostId(null);
      }
    },
    [clearSignpostHoverTimer],
  );

  useLayoutEffect(() => () => clearSignpostHoverTimer(), [clearSignpostHoverTimer]);

  useLayoutEffect(() => remember(tour), [tour]);

  useEffect(() => {
    liveStore.setMainTargetChapter(s.progression.unlockedChapter);
  }, [liveStore, s.progression.unlockedChapter]);

  // Keep `.town-time[data-hz]` synchronized without triggering root React re-renders.
  useLayoutEffect(() => {
    const syncHzAttr = () => {
      if (timeHudRef.current) timeHudRef.current.dataset.hz = liveStore.getHzText();
    };
    syncHzAttr();
    return liveStore.subscribeHz(syncHzAttr);
  }, [liveStore]);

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

  useLayoutEffect(() => {
    return tour.attach((v) => {
      liveStore.setView(v);
    });
  }, [liveStore, tour]);

  const frameActEnclaveOnce = useCallback(
    (actId: ActId, standCoord?: { readonly x: number; readonly z: number }) => {
      const enclave = enclaveForAct(actId);
      const [x0, z0, x1, z1] = enclave.plazaBounds;
      if (standCoord) {
        liveStore.setFastTravelChapter(null);
        stage.current?.teleportHero(point(standCoord.x, standCoord.z), {
          cameraMode: "stroll",
          suppressBanner: true,
        });
      }
      if (stage.current?.frameEnclave) {
        stage.current.frameEnclave({
          center: enclave.cameraFocusPoint,
          spanX: x1 - x0,
          spanZ: z1 - z0,
          bounds: enclave.plazaBounds,
          elevation: enclave.elevation,
        });
      } else {
        stage.current?.select("stroll", enclave.cameraFocusPoint);
      }
    },
    [liveStore],
  );

  useLayoutEffect(() => {
    tour.toggleWorldMap = () => setWorldMap((prev) => ({ open: !prev.open, focusSearch: false }));
    tour.interactPier = () => {
      const pierId = stage.current?.getTelemetry().nearPierId;
      if (openPierRef.current) setOpenPierId(null);
      else if (pierId) tour.onPickPier?.(pierId);
    };
    tour.onPickPavilion = (id) => {
      dismissSignpost(false);
      setOpenPierId(null);
      tour.roam();
      setPavilionDrawer({ open: true, pavilionId: id, pageId: null });
    };
    tour.onPickPier = (id) => {
      dismissSignpost(false);
      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
      tour.roam();
      setOpenPierId(id);
    };
    const isSignpostModalBlocked = () => {
      const snapNow = tour.get();
      return (
        snapNow.mode !== "walk" ||
        snapNow.trial !== null ||
        snapNow.activeNpcId !== null ||
        worldMapOpenRef.current ||
        pavilionOpenRef.current ||
        openPierRef.current !== null ||
        ridingRouteRef.current
      );
    };
    tour.onPickSignpost = (id) => {
      clearSignpostHoverTimer();
      if (isSignpostModalBlocked()) {
        dismissSignpost(false);
        return;
      }
      if (tour.get().panel !== null) {
        tour.close();
      }
      if (pinnedSignpostRef.current?.id === id) {
        dismissSignpost(true);
        return;
      }
      dismissedHoverSignpostRef.current = null;
      const tel = stage.current?.getTelemetry() ?? liveStore.getTelemetry();
      setPinnedSignpost({ id, heroX: tel.x, heroZ: tel.z });
    };
    tour.onHoverSignpost = (id) => {
      rawHoveredSignpostRef.current = id;
      clearSignpostHoverTimer();
      if (isSignpostModalBlocked() || tour.get().panel !== null) {
        setHoveredSignpostId(null);
        return;
      }
      if (id !== dismissedHoverSignpostRef.current) {
        dismissedHoverSignpostRef.current = null;
      }
      if (id) {
        if (id === dismissedHoverSignpostRef.current) return;
        setHoveredSignpostId(id);
        return;
      }
      if (signpostBubbleHoverRef.current) return;
      signpostHoverTimerRef.current = window.setTimeout(() => {
        signpostHoverTimerRef.current = null;
        if (!signpostBubbleHoverRef.current && !rawHoveredSignpostRef.current) {
          setHoveredSignpostId(null);
        }
      }, 170);
    };
    tour.onDismissSignpost = () => {
      dismissSignpost(false);
    };
    tour.onPickNpc = (stationId) => {
      dismissSignpost(false);
      setOpenPierId(null);
      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
      tour.openNpc(stationId);
    };
    tour.onHoverNpc = (stationId) => setHoveredNpcId(stationId);
    tour.onInteractNearby = tour.onPickNpc;
    tour.onLockedBoundary = (blockedAct) => {
      setLockedNotice({ id: ++toastSeq.current, blockedAct });
    };
    tour.onChapterUnlocked = (completed, next) => {
      setLockedNotice(null);
      setUnlockToast({ id: ++toastSeq.current, completed, next });
    };
    tour.onTelemetry = (next, path) => {
      liveStore.setTelemetry(next, path);
      if (next.walking) {
        hasMovedRef.current = true;
      } else if (
        !hasMovedRef.current &&
        Math.hypot(next.x - east(spawnOriginRef.current), next.z - south(spawnOriginRef.current)) > 0.45
      ) {
        hasMovedRef.current = true;
      }
      const pinned = pinnedSignpostRef.current;
      if (pinned !== null && Math.hypot(next.x - pinned.heroX, next.z - pinned.heroZ) > 3.6) {
        setPinnedSignpost(null);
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
      if (pose) liveStore.setFastTravelChapter(null);
      setRidingRoute((prev) => {
        if (!pose) return prev === null ? prev : null;
        if (prev && prev.mode === pose.mode && prev.to.id === pose.to.id && prev.from?.id === pose.from?.id) {
          return prev;
        }
        return { from: pose.from, to: pose.to, mode: pose.mode };
      });
    };
  }, [clearSignpostHoverTimer, dismissSignpost, liveStore, tour]);

  const userActionGenRef = useRef(0);
  const prevUiSigRef = useRef("");
  const uiSig = `${worldMap.open ? 1 : 0}|${pavilionDrawer.open ? 1 : 0}|${s.panel ?? ""}|${s.activeNpcId ?? ""}|${s.trial ? 1 : 0}`;
  useEffect(() => {
    if (prevUiSigRef.current && prevUiSigRef.current !== uiSig) {
      userActionGenRef.current += 1;
    }
    prevUiSigRef.current = uiSig;
  }, [uiSig]);

  useLayoutEffect(() => {
    if (!ready || !key) return;
    let cancelled = false;
    const startActionGen = userActionGenRef.current;
    const params = new URLSearchParams(search);
    const rawId = params.get("node") ?? params.get("id");

    const applyRoute = (resolvedId: string | null, isAsync = false) => {
      if (cancelled) return;
      if (isAsync && userActionGenRef.current !== startActionGen) return;
      const slot = resolvedId ? guildSlotForPage(resolvedId) : undefined;
      const targetSite = resolvedId ? siteAt(resolvedId) : undefined;
      const stop = params.get("chapter");
      const chapter = chapters.find((c) => c.id === stop || c.num === Number(stop));
      const requestedAct = acts.find((a) => a.act === Number(params.get("act")));
      const lesson = lessonNames.find((k) => k === params.get("lesson"));
      const gameParam = params.has("game") ? Number(params.get("game")) : Number.NaN;
      const gameStation = Number.isInteger(gameParam) ? anchorForGameAlias(gameParam) : undefined;
      const playNow = params.get("play") === "1";
      const filmParam = params.get("film");
      const wantFilm = filmParam !== null && filmParam !== "0";

      if (params.get("free") === "1") {
        tour.setFreeRoam(true);
      }
      if (params.get("map") === "1") {
        setOpenPierId(null);
        setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
        setWorldMap({ open: true, focusSearch: false });
        return;
      }
      // Clear stale overlays on in-place route transitions when not requested by the new URL
      setWorldMap((w) => (w.open ? { open: false, focusSearch: false } : w));
      setOpenPierId(null);

      if (gameStation) {
        tour.unlockForDeepLink(gameStation.primaryChapter);
        setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
        frameActEnclaveOnce(gameStation.act, resolveNpcStandCoord(gameStation));
        tour.openNpc(gameStation.id);
      } else if (slot && (slot.originKind === "wiki_lectern" || slot.originKind === "param_valve")) {
        tour.unlockForDeepLink(slot.chapter);
        tour.roam();
        const pav = pavilionById(slot.pavilionId);
        liveStore.setFastTravelChapter(null);
        stage.current?.teleportHero(pav.landing, { cameraMode: "focus", suppressBanner: true });
        stage.current?.select("focus", pavilionProjectedCenter(pav));
        setPavilionDrawer({ open: true, pavilionId: slot.pavilionId, pageId: slot.pageId });
      } else if (targetSite) {
        tour.unlockForDeepLink(targetSite.chapter);
        setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
        const heroTarget =
          targetSite.kind === "court"
            ? (() => {
                const stand = resolveNpcStandCoord(anchorForChapter(targetSite.chapter));
                return point(stand.x, stand.z);
              })()
            : targetSite.landing;
        liveStore.setFastTravelChapter(targetSite.chapter);
        stage.current?.teleportHero(heroTarget, { cameraMode: "focus", suppressBanner: true });
        tour.fly(targetSite);
      } else if (chapter) {
        const actId = chapter.act as ActId;
        tour.unlockForDeepLink(chapter.num);
        setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
        if (requestedAct || wantFilm || playNow || chapter.num === actCenterpieceChapter(actId)) {
          const startU =
            chapter.num === actCenterpieceChapter(actId)
              ? 0
              : actStepStartProgress(actId, Math.max(1, chapterStep(chapter.num) + 1));
          tour.playAct(actId, { play: playNow, film: wantFilm, progress: startU });
        } else {
          const npc = anchorForChapter(chapter.num);
          frameActEnclaveOnce(actId, resolveNpcStandCoord(npc));
          tour.openNpc(npc.id, chapter.num);
        }
      } else if (requestedAct) {
        tour.unlockForDeepLink(requestedAct.stops[0]?.num);
        setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
        const stepNum = params.has("step") ? Number(params.get("step")) : 1;
        const startU = actStepStartProgress(requestedAct.act, stepNum);
        tour.playAct(requestedAct.act, { play: playNow, film: wantFilm, progress: startU });
      } else if (lesson) {
        tour.unlockForDeepLink(lessonSites[lesson]);
        setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
        tour.openLesson(lesson);
      } else if (rawId || params.has("index")) {
        tour.unlockForDeepLink();
        tour.roam();
        const currentAct = stage.current?.getTelemetry().act ?? 1;
        setPavilionDrawer({ open: true, pavilionId: pavilionForAct(currentAct).id, pageId: null });
      } else if (wantFilm) {
        setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
        tour.unlockForDeepLink(1);
        tour.playAct(1, { play: playNow, film: true, progress: 0 });
      } else {
        setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
        if (params.get("free") !== "1") {
          tour.exitDeepLinkScope();
          const restoredSnap = tour.get();
          const currentAct = stage.current?.getTelemetry().act;
          if (currentAct !== undefined && !isActUnlocked(restoredSnap.progression, currentAct)) {
            const safePt = parkLandings[restoredSnap.chapter] ?? parkLandings[1] ?? spawn;
            liveStore.setFastTravelChapter(null);
            stage.current?.teleportHero(safePt, { cameraMode: "stroll", suppressBanner: true });
          }
        }
        if (filmParam === "0") tour.setFilm(false);
        tour.roam();
      }
    };

    if (!rawId) {
      applyRoute(null);
      return;
    }
    // Fast-path canonical IDs without pulling the 256 KiB wiki-snapshot chunk;
    // dynamically import `resolvePageId` only for legacy aliases not already in town catalogue.
    if (guildSlotForPage(rawId) || siteAt(rawId)) {
      applyRoute(rawId);
      return;
    }
    void import("../../content/wiki")
      .then(({ resolvePageId }) => applyRoute(resolvePageId(rawId) ?? rawId, true))
      .catch(() => applyRoute(rawId, true));
    return () => {
      cancelled = true;
    };
  }, [frameActEnclaveOnce, key, liveStore, ready, search, tour]);

  // Enforce strict mutual exclusivity between right-side GuildPavilionDrawer / SignpostBubble and Docks / stage / C-duel / RPG HUD.
  useEffect(() => {
    if (s.panel !== null || s.trial !== null || s.activeNpcId !== null || s.mode !== "walk") {
      setOpenPierId(null);
      setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
      dismissSignpost(false);
    }
  }, [dismissSignpost, s.panel, s.trial, s.activeNpcId, s.mode]);

  const inStage = s.mode !== "walk" || !!s.trial;
  const showFilm = hasFilm(s);
  const showStageBar = !showFilm && ((s.mode === "main" && !s.trial) || !!s.trial);
  const hasActiveNpc = s.activeNpcId !== null;
  const running = inStage;
  const stopped = !isPlaying(s);
  const [status, setStatus] = useState<TownStatus>({ mode: "stroll", paused: false, hz: 0, tier: "L0" });
  const [filmBarHeight, setFilmBarHeight] = useState(0);
  const [duelBarHeight, setDuelBarHeight] = useState(0);
  const [error, setError] = useState(false);
  const night = useSyncExternalStore(subscribeTheme, getTheme, getTheme) === "basalt";
  const dockSide = s.panel === "contents" || s.panel === "index" ? "left" : s.panel ? "right" : undefined;

  useLayoutEffect(() => {
    if (!ready || isDevHarness) return;
    stage.current?.setProgression?.(unlockedActFor(s.progression), s.progression.freeRoam);
  }, [isDevHarness, ready, s.progression]);

  // Keep the WebGL canvas full-bleed (zero ResizeObserver FBO reallocation!) and shift the
  // camera's visual center smoothly away from floating panels / bottom theater frame.
  // RPG dialogue cards leave SafeInsets at {0,0,0} -> 0.0px camera shift!
  useLayoutEffect(() => {
    if (!ready) return;
    const syncSafeInsets = () => {
      const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
      const side = Math.round(Math.max(348, Math.min(408, vw * 0.26))) + 16;
      const left = dockSide === "left" ? side : 0;
      const right = pavilionDrawer.open ? 464 : dockSide === "right" ? side : 0;
      const activeBarHeight = showFilm ? filmBarHeight : s.trial ? duelBarHeight : filmBarHeight;
      const measuredBottom = activeBarHeight > 0 ? activeBarHeight + (showFilm ? 22 : 28) : 0;
      const bottom = showFilm
        ? Math.max(256, measuredBottom)
        : showStageBar
          ? Math.max(84, measuredBottom)
          : 0;
      // Both layouts use the compact transport's footprint for zoom, including
      // the render before ResizeObserver reports the newly mounted bar.
      const singleStage = !s.trial && (showFilm || showStageBar);
      stage.current?.setSafeInsets?.({ left, right, bottom, ...(singleStage && { fitBottom: 108 }) });
    };
    syncSafeInsets();
    window.addEventListener("resize", syncSafeInsets);
    return () => {
      window.removeEventListener("resize", syncSafeInsets);
    };
  }, [ready, dockSide, pavilionDrawer.open, showFilm, showStageBar, s.trial, filmBarHeight, duelBarHeight]);

  const stageLanding = parkLandings[activeSite];
  const minimapOverride = useMemo(
    () =>
      inStage && stageLanding
        ? {
            x: east(stageLanding),
            z: south(stageLanding),
            act: chapterAt(activeSite).act as HeroTelemetry["act"],
          }
        : null,
    [activeSite, inStage, stageLanding],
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
      liveStore.setFastTravelChapter(target.chapter ?? null);
      tour.roam();
      stage.current?.teleportHero(target.point, { cameraMode: "stroll" });
    },
    [liveStore, tour],
  );

  const handleGuideMainChapter = useCallback(() => {
    setLockedNotice(null);
    const ch = tour.get().progression.unlockedChapter;
    const actId = chapterAt(ch).act as ActId;
    const landing = parkLandings[ch];
    if (!landing) return;
    const currentPos = stage.current?.getTelemetry().worldPoint ?? liveStore.getTelemetry().worldPoint;
    const dist = Math.hypot(east(currentPos) - east(landing), south(currentPos) - south(landing));
    if (dist <= 3.8) {
      if (ch === actCenterpieceChapter(actId)) {
        tour.playFlagship(actId);
      } else {
        tour.openNpc(anchorForChapter(ch).id, ch);
      }
      return;
    }
    tour.roam();
    stage.current?.locate();
    const routed = stage.current?.walkTo(landing);
    if (!routed) {
      liveStore.setFastTravelChapter(ch);
      stage.current?.teleportHero(landing, { cameraMode: "stroll" });
    }
  }, [liveStore, tour]);

  const handleOpenWikiSite = useCallback(
    (siteId: string) => {
      const slot = guildSlotForPage(siteId);
      const found = siteAt(siteId);
      if (slot) {
        tour.roam();
        const focusPt =
          slot.originKind === "court"
            ? (instrumentViews[slot.chapter] ?? parkViews[slot.chapter])
            : pavilionProjectedCenter(pavilionById(slot.pavilionId));
        if (focusPt) stage.current?.select("focus", focusPt);
        setPavilionDrawer({ open: true, pavilionId: slot.pavilionId, pageId: slot.pageId });
      } else if (found) {
        tour.fly(found);
      }
    },
    [tour],
  );

  const handleToggleFreeRoam = useCallback(() => {
    setLockedNotice(null);
    const wasFree = tour.get().progression.freeRoam;
    if (wasFree) {
      // Cancel any in-progress ferry BEFORE checking hero act so a mid-river voyage
      // bound for a newly locked district cannot keep sailing and land past barriers.
      stage.current?.cancelFerry?.(true);
    }
    tour.toggleFreeRoam();
    if (wasFree) {
      const nextSnap = tour.get();
      setPavilionDrawer((prev) =>
        prev.open && !isActUnlocked(nextSnap.progression, pavilionById(prev.pavilionId).act)
          ? { ...prev, open: false }
          : prev,
      );
      const curAct = stage.current?.getTelemetry().act;
      if (curAct !== undefined && !isActUnlocked(nextSnap.progression, curAct)) {
        const safeCh = nextSnap.progression.unlockedChapter;
        const safePt = parkLandings[safeCh] ?? parkLandings[1] ?? spawn;
        liveStore.setFastTravelChapter(null);
        stage.current?.teleportHero(safePt, { cameraMode: "stroll", suppressBanner: true });
      }
    }
  }, [liveStore, tour]);

  useLayoutEffect(() => {
    let closed = false;
    let idleId: number | null = null;
    let rafId: number | null = null;
    let unsubIdlePrefetch: (() => void) | null = null;
    let prefetchScheduled = false;
    function armIdlePrefetch() {
      if (closed || isSaveDataEnabled() || typeof window.requestIdleCallback !== "function") return;
      const schedule = () => {
        if (closed || prefetchScheduled) return;
        prefetchScheduled = true;
        idleId = window.requestIdleCallback(() => {
          idleId = null;
          if (closed) return;
          prefetchWorldMap();
          prefetchPavilion();
          prefetchDocks();
          prefetchRpgDialogue();
          prefetchStageScripts();
        });
      };
      if (
        liveStore.getClockState() === "idle" ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          if (!closed) schedule();
        });
        return;
      }
      unsubIdlePrefetch = liveStore.subscribeHz(() => {
        if (liveStore.getClockState() === "idle") {
          unsubIdlePrefetch?.();
          unsubIdlePrefetch = null;
          schedule();
        }
      });
    }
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
            const snapNow = tour.get();
            if (snapNow.activeNpcId) return;
            e.preventDefault();
            setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
            tour.compare(
              undefined,
              snapNow.mode === "walk" && !snapNow.pin ? liveStore.getDiscrete().nearbyChapter : undefined,
            );
          } else if (
            e.code === "Space" &&
            !(
              e.target instanceof Element &&
              e.target.closest("input,textarea,select,button,a,[contenteditable=true]")
            )
          ) {
            const snapNow = tour.get();
            if (!snapNow.activeNpcId && (snapNow.mode !== "walk" || snapNow.trial !== null)) {
              e.preventDefault();
              tour.toggle();
            }
          } else if (e.code === "Escape") {
            if (openPierRef.current) {
              setOpenPierId(null);
            } else if (pavilionOpenRef.current) {
              setPavilionDrawer((drawer) => ({ ...drawer, open: false }));
            } else if (pinnedSignpostRef.current) {
              dismissSignpost(true);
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
            (next) => {
              liveStore.setHz(next.hz);
              setStatus((prev) =>
                prev.mode === next.mode && prev.paused === next.paused && prev.tier === next.tier
                  ? prev
                  : { ...next, hz: 0 },
              );
            },
            tour,
            isDevHarness
              ? {
                  visitedActs: snap.seen,
                  initialUnlockedAct: 8,
                  initialFreeRoam: true,
                  npcAnchors: NPC_VISUAL_ANCHORS,
                  onFallbackError: () => {
                    if (!closed) {
                      setError(true);
                      setReady(false);
                    }
                  },
                }
              : {
                  visitedActs: snap.seen,
                  initialSpawn: startPoint,
                  initialUnlockedAct: unlockedActFor(snap.progression),
                  initialFreeRoam: snap.progression.freeRoam,
                  npcAnchors: NPC_VISUAL_ANCHORS,
                  onFallbackError: () => {
                    if (!closed) {
                      setError(true);
                      setReady(false);
                    }
                  },
                },
          );
          liveStore.setView(stage.current.getView());
          liveStore.setTelemetry(stage.current.getTelemetry(), []);
          registerKeys(stage.current.signal);
          installTownPicking(host.current, stage.current, tour, NPC_VISUAL_ANCHORS, {
            disabled: () => ridingRouteRef.current || worldMapOpenRef.current,
            onClear: () => {
              openPierRef.current = null;
              pavilionOpenRef.current = false;
              setOpenPierId(null);
              setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
            },
          });
          armIdlePrefetch();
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
      unsubIdlePrefetch?.();
      unsubIdlePrefetch = null;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (idleId !== null && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleId);
        idleId = null;
      }
      tour.dispose();
      tour.stage = null;
      stage.current?.dispose();
      stage.current = null;
    };
  }, [dismissSignpost, isDevHarness, liveStore, tour]);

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
      data-stage-bar={showStageBar ? "compact" : undefined}
      data-film-open={showFilm || undefined}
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
                hoveredNpcId={hoveredNpcId}
                suppressed={
                  !!s.panel ||
                  worldMap.open ||
                  !!ridingRoute ||
                  !!openPierId ||
                  pavilionDrawer.open ||
                  !!pinnedSignpost
                }
                onOpenNpc={(id) => tour.onPickNpc?.(id)}
                onOpenPavilion={(id) => tour.onPickPavilion?.(id)}
                onDuelBarHeightChange={setDuelBarHeight}
              />
              <SignpostBubble
                signpostId={pinnedSignpostId}
                hoveredSignpostId={hoveredSignpostId}
                tour={tour}
                liveStore={liveStore}
                world={stage.current?.world ?? null}
                activeWaypoint={activeWaypoint}
                mainlineChapter={!s.progression.freeRoam ? mainTargetChapter : undefined}
                maxUnlockedAct={!s.progression.freeRoam ? unlockedActFor(s.progression) : undefined}
                freeRoam={s.progression.freeRoam}
                suppressed={
                  inStage ||
                  Boolean(s.panel) ||
                  worldMap.open ||
                  !!ridingRoute ||
                  !!openPierId ||
                  hasActiveNpc ||
                  pavilionDrawer.open
                }
                onSelectArm={(target, walkNow) => {
                  const prog = tour.get().progression;
                  const locked = !isActUnlocked(prog, target.act);
                  if (locked) {
                    setLockedNotice({ id: ++toastSeq.current, blockedAct: target.act });
                    return;
                  }
                  tour.roam();
                  if (walkNow) {
                    const cur =
                      stage.current?.getTelemetry().worldPoint ?? liveStore.getTelemetry().worldPoint;
                    const alreadyThere =
                      Math.hypot(east(cur) - east(target.point), south(cur) - south(target.point)) <= 0.85;
                    const routed = Boolean(stage.current?.walkTo(target.point));
                    if (!routed) {
                      if (!alreadyThere) return;
                      stage.current?.stopWalk?.();
                    }
                  }
                  setWaypoint(target);
                  dismissSignpost(true);
                }}
                onLockedArm={(blockedAct) => {
                  setLockedNotice({ id: ++toastSeq.current, blockedAct });
                }}
                onBubbleHoverChange={handleSignpostBubbleHover}
                onClose={() => dismissSignpost(true)}
              />
              {!inStage && (
                <WaypointIndicator
                  waypoint={waypoint}
                  tour={tour}
                  liveStore={liveStore}
                  world={stage.current?.world ?? null}
                  maxUnlockedAct={!s.progression.freeRoam ? unlockedActFor(s.progression) : undefined}
                  {...(dockSide ? { dockSide } : {})}
                  onFastTravel={handleFastTravel}
                  onClear={() => setWaypoint(null)}
                />
              )}
              <DistrictBanner banner={banner} visitedActs={s.seen} suppressed={inStage || worldMap.open} />
              {learningNotice && !unlockToast && !lockedNotice && (
                <div className="town-progression-toast" role="status">
                  {learningNotice}
                </div>
              )}
              {unlockToast && !pavilionDrawer.open && (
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
          {!error && !inStage && !hasActiveNpc && !pavilionDrawer.open && !s.panel && !pinnedSignpost && (
            <LiveFerryOverlay
              liveStore={liveStore}
              openPierId={openPierId}
              ridingRoute={ridingRoute}
              progression={s.progression}
              onLockedTarget={(act) => setLockedNotice({ id: ++toastSeq.current, blockedAct: act })}
              onOpenPier={(id) => (id ? tour.onPickPier?.(id) : setOpenPierId(null))}
              onDepart={(fromId, toId) => {
                setOpenPierId(null);
                liveStore.setFastTravelChapter(null);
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
            liveStore={liveStore}
            overridePosition={minimapOverride}
            night={night}
            activeChapter={activeSite}
            visitedActs={s.seen}
            waypoint={activeWaypoint}
            onOpenWorldMap={(focusSearch = false) => setWorldMap({ open: true, focusSearch })}
            onPrefetchWorldMap={prefetchWorldMap}
            onSetWaypoint={setWaypoint}
            onWalkTo={(pt) => {
              tour.roam();
              stage.current?.walkTo(pt);
            }}
          />
        )}
        {!inStage && !s.panel && !hasActiveNpc && !pavilionDrawer.open && !openPierId && !ridingRoute && (
          <LiveGuideCard
            liveStore={liveStore}
            freeRoam={s.progression.freeRoam}
            mainTargetChapter={mainTargetChapter}
            onPlayActFlagship={(actId) => {
              setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
              tour.playFlagship(actId);
            }}
            onOpenNpc={(stationId, ch) => tour.openNpc(stationId, ch)}
            onOpenPavilion={(id) => tour.onPickPavilion?.(id)}
            onGuideMainline={handleGuideMainChapter}
            onOpenContents={() => {
              setPavilionDrawer((p) => (p.open ? { ...p, open: false } : p));
              tour.panel("contents");
            }}
          />
        )}
        {!error && hasActiveNpc && !worldMap.open && !pavilionDrawer.open && (
          <TownLazyBoundary resetKey={s.activeNpcId} onError={tour.closeNpc}>
            <Suspense fallback={null}>
              <LazyRpgDialogueHud
                stationId={s.activeNpcId}
                chapter={s.chapter}
                learningIntent={activeIntent}
                tour={tour}
                onPlayActFlagship={(actId) => {
                  tour.closeNpc();
                  tour.playFlagship(actId);
                }}
                onOpenLesson={(lessonKey) => {
                  tour.closeNpc();
                  tour.openLesson(lessonKey);
                }}
                onOpenPavilion={(pavilionId, pageId) => {
                  tour.closeNpc();
                  setPavilionDrawer({ open: true, pavilionId, pageId: pageId ?? null });
                }}
                onClose={tour.closeNpc}
              />
            </Suspense>
          </TownLazyBoundary>
        )}
        {!error && (showFilm || (s.mode === "main" && !s.trial)) && (
          <TownLazyBoundary
            resetKey={`${s.mode}:${s.chapter}:${showFilm ? 1 : 0}`}
            onError={() => tour.setFilmLoading(false)}
          >
            <Suspense fallback={null}>
              <LazyFilm tour={tour} s={s} night={night} onHeightChange={setFilmBarHeight} />
            </Suspense>
          </TownLazyBoundary>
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
              <small>40 座机制庭院 · {sites.length} 篇知识藏书 · 晴昼 / 月夜双境</small>
            </div>
          )}
        </div>
      )}
      {s.panel && (
        <TownLazyBoundary resetKey={s.panel}>
          <Suspense fallback={null}>
            <LazyDocks s={s} tour={tour} learningIntent={activeIntent} />
          </Suspense>
        </TownLazyBoundary>
      )}
      {pavilionDrawer.open && (
        <TownLazyBoundary resetKey={pavilionDrawer.pavilionId}>
          <Suspense fallback={null}>
            <LazyGuildPavilionDrawer
              open={pavilionDrawer.open}
              pavilionId={pavilionDrawer.pavilionId}
              initialPageId={pavilionDrawer.pageId}
              learningIntent={activeIntent}
              onSelectPavilion={(id, pageId) => {
                setPavilionDrawer((p) => ({ ...p, pavilionId: id, pageId: pageId ?? null }));
                stage.current?.select("focus", pavilionProjectedCenter(pavilionById(id)));
              }}
              onOpenNpc={(stationId, chapter) => {
                setPavilionDrawer((p) => ({ ...p, open: false }));
                tour.openNpc(stationId, chapter);
              }}
              onLocateCourt={(chapter) => {
                const prog = tour.get().progression;
                if (!isActUnlocked(prog, chapterAt(chapter).act)) {
                  setPavilionDrawer((p) => ({ ...p, open: false }));
                  setLockedNotice({ id: ++toastSeq.current, blockedAct: chapterAt(chapter).act });
                  return;
                }
                setPavilionDrawer((p) => ({ ...p, open: false }));
                tour.fly(mainSite(chapter));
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
                  liveStore.setFastTravelChapter(null);
                  stage.current?.teleportHero(pav.landing, { cameraMode: "stroll" });
                }
              }}
              onClose={() => setPavilionDrawer((p) => ({ ...p, open: false }))}
            />
          </Suspense>
        </TownLazyBoundary>
      )}
      {worldMap.open && (
        <TownLazyBoundary resetKey={worldMap.open ? 1 : 0}>
          <Suspense fallback={null}>
            <LazyWorldMapModal
              open={worldMap.open}
              night={night}
              world={stage.current?.world ?? null}
              liveStore={liveStore}
              telemetry={liveStore.getTelemetry()}
              activeChapter={inStage ? activeSite : liveStore.getDiscrete().nearbyChapter}
              visitedActs={s.seen}
              progression={s.progression}
              waypoint={activeWaypoint}
              initialFocusSearch={worldMap.focusSearch}
              onClose={() => setWorldMap((w) => ({ ...w, open: false }))}
              onFastTravel={handleFastTravel}
              onToggleWaypoint={setWaypoint}
              onToggleFreeRoam={handleToggleFreeRoam}
              onResetProgress={() => {
                hasMovedRef.current = false;
                spawnOriginRef.current = parkLandings[1]!;
                liveStore.setFastTravelChapter(null);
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
              onStartStage={(chapter) => {
                const actId = chapterAt(chapter).act as ActId;
                if (chapter === actCenterpieceChapter(actId)) {
                  tour.playFlagship(actId);
                } else {
                  const npc = anchorForChapter(chapter);
                  frameActEnclaveOnce(actId, resolveNpcStandCoord(npc));
                  tour.openNpc(npc.id, chapter);
                }
              }}
              onOpenWikiSite={handleOpenWikiSite}
            />
          </Suspense>
        </TownLazyBoundary>
      )}
      <div ref={timeHudRef} className="town-hud town-time" data-hz={liveStore.getHzText()}>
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
          onClick={handleToggleFreeRoam}
        >
          {s.progression.freeRoam ? <Unlock size={14} /> : <Compass size={14} />}
          <span>
            {s.progression.freeRoam ? "自由探索" : `循序主线 (${completedCount}/${TOTAL_CHAPTERS})`}
          </span>
        </button>
        {isDevHarness && <DevHzOutput liveStore={liveStore} status={status} />}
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
        {isDevHarness && (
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
        )}
      </div>
      {!s.trial && !showFilm && (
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
            onPointerEnter={prefetchWorldMap}
            onFocus={prefetchWorldMap}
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
