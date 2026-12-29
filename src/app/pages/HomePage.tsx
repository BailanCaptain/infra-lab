import {
  revision as homeMetaRevision,
  pages as rawHomeDirectoryPages,
  skippedIds as rawHomeSkippedIds,
} from "virtual:wiki-home-directory-meta";
import { ArrowDown, ArrowRight, Network, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Link, useLocation, useNavigationType } from "react-router";
import { pageShortTitle } from "../../content/wiki/param-display";
import { getBootstrapReaderMeta, subscribeBootstrapReaderMeta } from "../../content/wiki/reader-bootstrap";
import { resolveCanonicalPageId } from "../../content/wiki/refs";
import { buildToc, type TocPart } from "../../content/wiki/toc";
import city from "../intro/city.json";
import type { CityScene, LandmarkProjection } from "../intro/cityScene";
import { type LedgerMode, type LedgerPageEntry, MonographLedger } from "../intro/MonographLedger";
import { prewarmWikiArticle } from "../routePreload";
import { FIRST_PAGE_ID, useLastReadPageId } from "../wiki/readingProgressStore";
import "../../design/home.css";

const HOME_DIRECTORY_PAGES: readonly LedgerPageEntry[] = rawHomeDirectoryPages.map((p) => ({
  ...p,
  chapters: [],
}));
const HOME_DIRECTORY_TOC = buildToc([...HOME_DIRECTORY_PAGES]);
const HOME_SKIPPED_IDS: ReadonlySet<string> = new Set(rawHomeSkippedIds);

interface LandmarkBookLink {
  readonly actId: string;
  readonly actLabel: string;
  readonly pageId: string;
  readonly pageLabel: string;
}

const LANDMARK_ORDER = ["scheduler", "engine", "cache", "gpu", "npu", "fabric"] as const;

const LANDMARK_BOOK_MAP: Readonly<Record<string, LandmarkBookLink>> = {
  scheduler: {
    actId: "act-2-inference",
    actLabel: "第二幕 · 推理系统",
    pageId: "continuous-batching",
    pageLabel: "连续批处理调度",
  },
  engine: {
    actId: "act-2-inference",
    actLabel: "第二幕 · 推理系统",
    pageId: "request-overview",
    pageLabel: "一条请求的完整旅程",
  },
  cache: {
    actId: "act-2-inference",
    actLabel: "第二幕 · 推理系统",
    pageId: "kv-cache-memory-profiling",
    pageLabel: "KV Cache 显存预算",
  },
  gpu: {
    actId: "act-1-model",
    actLabel: "第一幕 · 穿过模型",
    pageId: "attention-qkv",
    pageLabel: "Attention 与矩阵计算",
  },
  npu: {
    actId: "act-3-scale",
    actLabel: "第三幕 · 突破单卡",
    pageId: "hardware-devices",
    pageLabel: "昇腾硬件与 AI Core",
  },
  fabric: {
    actId: "act-3-scale",
    actLabel: "第三幕 · 突破单卡",
    pageId: "collective-communication",
    pageLabel: "HCCL 与多卡并行",
  },
};

const ORDERED_LANDMARKS = LANDMARK_ORDER.map((id) => city.landmarks.find((l) => l.id === id)).filter(
  (l): l is (typeof city.landmarks)[number] => Boolean(l),
);

interface CoverActCard {
  readonly num: string;
  readonly title: string;
  readonly scope: string;
  readonly to: string;
  readonly prefetchId?: string | undefined;
  readonly testId: string;
}

const COVER_ACT_INDEX: readonly CoverActCard[] = [
  {
    num: "I",
    title: "穿过模型",
    scope: "Token · GQA / MLA · MoE",
    to: "/wiki/attention-qkv",
    prefetchId: "attention-qkv",
    testId: "home-act-card-1",
  },
  {
    num: "II",
    title: "推理引擎",
    scope: "PagedAttention · 批调度 · 显存账",
    to: "/wiki/kv-cache-memory-profiling",
    prefetchId: "kv-cache-memory-profiling",
    testId: "home-act-card-2",
  },
  {
    num: "III",
    title: "昇腾并行",
    scope: "AI Core · HCCL · TP / EP / PD",
    to: "/wiki/tensor-parallel",
    prefetchId: "tensor-parallel",
    testId: "home-act-card-3",
  },
  {
    num: "IV",
    title: "推理部署",
    scope: "量化 · 昇腾拓扑 · 性能分析",
    to: "/tools",
    testId: "home-act-card-4",
  },
];

/** Keep HomePage decoupled from the heavy 235-entry simulator catalog chunk; parity-checked in MonographLedger.test.tsx. */
const UNIFIED_CATALOG_PARAM_COUNT = 235;
const HERO_INTERSECTION_THRESHOLD = 0.05;

/**
 * Require both `isIntersecting` AND `intersectionRatio >= 0.05` so initial `/?section=toc` scroll
 * (which leaves an 8px = ~0.93% margin sliver above `#book-directory`) never activates the offscreen 3D hero.
 */
export function isHeroEntryVisible(
  entry:
    | (Pick<IntersectionObserverEntry, "isIntersecting"> & { readonly intersectionRatio?: number })
    | undefined,
): boolean {
  if (!entry?.isIntersecting) return false;
  const ratio = typeof entry.intersectionRatio === "number" ? entry.intersectionRatio : 1;
  return ratio >= HERO_INTERSECTION_THRESHOLD;
}

/** Track visited Home location keys so browser Back (POP) preserves ScrollRestoration. */
const visitedHomeLocationKeys = new Set<string>();

export function HomePage() {
  const heroRef = useRef<HTMLElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const entranceRef = useRef<HTMLAnchorElement>(null);
  const directorySectionRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<CityScene | undefined>(undefined);
  const heroVisibleRef = useRef(true);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [sceneStatus, setSceneStatus] = useState<"loading" | "ready" | "error">("loading");
  const [heroActivated, setHeroActivated] = useState(false);
  const [touring, setTouring] = useState(false);
  const [activeLandmarkId, setActiveLandmarkId] = useState<string | null>(null);
  const [pinnedLandmarkId, setPinnedLandmarkId] = useState<string | null>(null);
  const [placardVisibleId, setPlacardVisibleId] = useState<string | null>(null);
  const [ledgerModeRequest, setLedgerModeRequest] = useState<{
    readonly mode: LedgerMode;
    readonly nonce: number;
  } | null>(null);
  const projectionRef = useRef<LandmarkProjection | null>(null);
  const placardAnchorRef = useRef<HTMLDivElement | null>(null);
  const placardCardRef = useRef<HTMLElement | null>(null);
  const activeLandmarkRef = useRef<string | null>(null);
  activeLandmarkRef.current = activeLandmarkId;
  const pinnedRef = useRef<string | null>(null);
  pinnedRef.current = pinnedLandmarkId;

  const location = useLocation();
  const navigationType = useNavigationType();
  const bootstrapMeta = useSyncExternalStore(
    subscribeBootstrapReaderMeta,
    getBootstrapReaderMeta,
    getBootstrapReaderMeta,
  );
  const [liveDirectory, setLiveDirectory] = useState<{
    readonly pages: readonly LedgerPageEntry[];
    readonly toc: readonly TocPart<LedgerPageEntry>[];
    readonly skipped: ReadonlySet<string>;
  } | null>(null);
  const [devWikiChangeEpoch, setDevWikiChangeEpoch] = useState(0);

  useEffect(() => {
    const hot = import.meta.hot;
    if (!hot) return;
    const onChanged = () => setDevWikiChangeEpoch((n) => n + 1);
    hot.on("wiki:changed", onChanged);
    return () => {
      hot.off("wiki:changed", onChanged);
    };
  }, []);

  const needsLiveDirectory =
    bootstrapMeta.mode === "local" || bootstrapMeta.revision !== homeMetaRevision || devWikiChangeEpoch > 0;

  useEffect(() => {
    if (!needsLiveDirectory) return;
    let alive = true;
    let unsubscribe: (() => void) | undefined;
    void import("../../content/wiki/index")
      .then((mod) => {
        if (!alive) return;
        const syncFromReader = () => {
          const state = mod.getReaderState();
          const dirPages = state.directoryPages;
          setLiveDirectory({
            pages: dirPages,
            toc: buildToc([...dirPages]),
            skipped: state.skipped,
          });
        };
        syncFromReader();
        unsubscribe = mod.subscribeReader(syncFromReader);
      })
      .catch(() => {});
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [needsLiveDirectory]);

  const pages = liveDirectory?.pages ?? HOME_DIRECTORY_PAGES;
  const toc = liveDirectory?.toc ?? HOME_DIRECTORY_TOC;
  const skipped = liveDirectory?.skipped ?? HOME_SKIPPED_IDS;
  const rawLastReadId = useLastReadPageId();
  const catalogParamCount = UNIFIED_CATALOG_PARAM_COUNT;

  const resumeEntry = useMemo(() => {
    if (!rawLastReadId) return undefined;
    const canonical = resolveCanonicalPageId(pages, rawLastReadId, skipped);
    if (!canonical) return undefined;
    return pages.find((p) => p.id === canonical);
  }, [rawLastReadId, pages, skipped]);

  const primaryTargetId = resumeEntry?.id ?? FIRST_PAGE_ID;
  const primaryLabel = resumeEntry ? `继续阅读 · ${pageShortTitle(resumeEntry)}` : "从第 01 篇开始读";

  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const sectionParam = searchParams.get("section");
  const rawMode = searchParams.get("mode");
  const modeParam: LedgerMode | undefined =
    rawMode === "spine-40" || rawMode === "all" || rawMode === "params" ? rawMode : undefined;

  const prefetchPage = useCallback((targetId: string | undefined) => {
    prewarmWikiArticle(targetId);
  }, []);

  const cachedStageGeometryRef = useRef<{ stageWidth: number; hostLeft: number; innerWidth: number } | null>(
    null,
  );

  const invalidateStageGeometry = useCallback(() => {
    cachedStageGeometryRef.current = null;
  }, []);

  useEffect(() => {
    const hostEl = hostRef.current;
    if (!hostEl) return;
    const updateGeometry = () => {
      const rect = hostEl.getBoundingClientRect();
      cachedStageGeometryRef.current = {
        stageWidth: rect.width || 1000,
        hostLeft: rect.left,
        innerWidth: window.innerWidth,
      };
    };
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(updateGeometry) : null;
    ro?.observe(hostEl);
    window.addEventListener("resize", invalidateStageGeometry);
    window.addEventListener("scroll", invalidateStageGeometry, { passive: true });
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", invalidateStageGeometry);
      window.removeEventListener("scroll", invalidateStageGeometry);
    };
  }, [invalidateStageGeometry]);

  const applyPlacardTransform = useCallback((proj: LandmarkProjection | null) => {
    const anchorEl = placardAnchorRef.current;
    if (!anchorEl || !proj) return;
    let geom = cachedStageGeometryRef.current;
    if (!geom) {
      const hostEl = hostRef.current;
      if (hostEl) {
        const rect = hostEl.getBoundingClientRect();
        geom = {
          stageWidth: proj.stageWidth ?? (rect.width || 1000),
          hostLeft: rect.left,
          innerWidth: window.innerWidth,
        };
        cachedStageGeometryRef.current = geom;
      }
    }
    const stageWidth = proj.stageWidth ?? geom?.stageWidth ?? 1000;
    const visibleRightEdge = geom ? Math.min(stageWidth, geom.innerWidth - geom.hostLeft) : stageWidth;
    const alignRight = proj.x > visibleRightEdge - 284;
    const placeBelow = proj.y < 218;
    anchorEl.style.transform = `translate3d(${Math.round(proj.x)}px, ${Math.round(proj.y)}px, 0)`;
    anchorEl.classList.toggle("is-below", placeBelow);
    const cardEl = placardCardRef.current;
    if (cardEl) {
      cardEl.classList.toggle("is-align-right", alignRight);
      cardEl.classList.toggle("is-below", placeBelow);
    }
  }, []);

  const syncSceneSuspend = useCallback(() => {
    const hoverOrFocus = Boolean(entranceRef.current?.matches(":hover, :focus"));
    sceneRef.current?.suspend(!heroVisibleRef.current || hoverOrFocus);
  }, []);

  const clearTimers = useCallback(() => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  const clearLandmark = useCallback(() => {
    clearTimers();
    projectionRef.current = null;
    setPinnedLandmarkId(null);
    setActiveLandmarkId(null);
    setPlacardVisibleId(null);
    sceneRef.current?.focusLandmark(null);
  }, [clearTimers]);

  const focusLandmarkId = useCallback(
    (id: string, pin: boolean) => {
      clearTimers();
      setActiveLandmarkId(id);
      if (pin) setPinnedLandmarkId(id);
      sceneRef.current?.focusLandmark(id);
    },
    [clearTimers],
  );

  const handleLegendEnter = useCallback((id: string) => {
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    if (pinnedRef.current) return;
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(() => {
      hoverTimerRef.current = null;
      setActiveLandmarkId(id);
      sceneRef.current?.focusLandmark(id);
    }, 90);
  }, []);

  const handleLegendLeave = useCallback(() => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (pinnedRef.current) return;
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = null;
      if (!pinnedRef.current) {
        projectionRef.current = null;
        setActiveLandmarkId(null);
        setPlacardVisibleId(null);
        sceneRef.current?.focusLandmark(null);
      }
    }, 150);
  }, []);

  const scrollToElement = useCallback((element: HTMLElement | null, behavior: ScrollBehavior = "smooth") => {
    if (!element) return;
    const header = document.querySelector<HTMLElement>(".reader-header");
    const headerHeight = header ? header.getBoundingClientRect().height : 44;
    const top = Math.max(0, window.scrollY + element.getBoundingClientRect().top - headerHeight - 8);
    window.scrollTo({ top, behavior });
  }, []);

  useEffect(() => {
    document.title = "infra-lab · 大模型推理之旅";
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], dialog[open], [aria-modal="true"]')) return;
      clearTimers();
      projectionRef.current = null;
      setPinnedLandmarkId(null);
      setActiveLandmarkId(null);
      setPlacardVisibleId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clearTimers]);

  useLayoutEffect(() => {
    const isRestoredPop = navigationType === "POP" && visitedHomeLocationKeys.has(location.key);
    visitedHomeLocationKeys.add(location.key);
    const scrollDirectoryIntoView = () => {
      const target = document.getElementById("book-directory") ?? directorySectionRef.current;
      scrollToElement(target, "auto");
    };
    if (sectionParam === "toc" && !isRestoredPop) {
      scrollDirectoryIntoView();
    }

    const heroEl = heroRef.current;
    if (!heroEl) return;
    if (typeof IntersectionObserver === "undefined") {
      if (sectionParam !== "toc") setHeroActivated(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        const isVisible = isHeroEntryVisible(entry);
        heroVisibleRef.current = isVisible;
        if (isVisible) {
          setHeroActivated(true);
        }
        syncSceneSuspend();
      },
      { rootMargin: "-44px 0px 0px 0px", threshold: HERO_INTERSECTION_THRESHOLD },
    );
    if (sectionParam === "toc") {
      heroVisibleRef.current = false;
      const frame = requestAnimationFrame(() => {
        if (!isRestoredPop) {
          scrollDirectoryIntoView();
        }
        observer.observe(heroEl);
      });
      return () => {
        cancelAnimationFrame(frame);
        observer.disconnect();
      };
    }
    observer.observe(heroEl);
    return () => observer.disconnect();
  }, [sectionParam, navigationType, location.key, scrollToElement, syncSceneSuspend]);

  useLayoutEffect(() => {
    if (!heroActivated) return;
    let cancelled = false;
    let interacted = false;
    let scene: CityScene | undefined;

    import("../intro/cityScene")
      .then(({ createCityScene }) => {
        if (cancelled || !hostRef.current || !hostRef.current.isConnected) return;
        scene = createCityScene(hostRef.current, {
          onLoad: () => {
            if (cancelled) return;
            setSceneStatus("ready");
            if (!interacted) setTouring(scene?.tour(true) ?? false);
          },
          onProgress: () => {},
          onError: () => {
            if (!cancelled) setSceneStatus("error");
          },
          onInteract: () => {
            interacted = true;
            if (!cancelled) setTouring(false);
          },
          onLandmarkSelect: (id) => {
            if (cancelled) return;
            clearTimers();
            if (id) {
              setActiveLandmarkId(id);
              setPinnedLandmarkId(id);
              scene?.focusLandmark(id);
            } else if (activeLandmarkRef.current !== null) {
              projectionRef.current = null;
              setActiveLandmarkId(null);
              setPinnedLandmarkId(null);
              setPlacardVisibleId(null);
              scene?.focusLandmark(null);
            }
          },
          onLandmarkProject: (proj) => {
            if (cancelled) return;
            projectionRef.current = proj;
            const nextVisibleId = proj?.visible ? proj.id : null;
            setPlacardVisibleId((prev) => (prev === nextVisibleId ? prev : nextVisibleId));
            applyPlacardTransform(proj);
          },
        });
        sceneRef.current = scene;
        syncSceneSuspend();
      })
      .catch(() => {
        if (!cancelled) setSceneStatus("error");
      });

    return () => {
      cancelled = true;
      clearTimers();
      scene?.dispose();
      sceneRef.current = undefined;
    };
  }, [heroActivated, syncSceneSuspend, clearTimers, applyPlacardTransform]);

  const handleJumpDirectory = () => {
    const target = document.getElementById("book-directory") ?? directorySectionRef.current;
    const reduced =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    scrollToElement(target, reduced ? "auto" : "smooth");
  };

  const activeLandmark = activeLandmarkId
    ? ORDERED_LANDMARKS.find((item) => item.id === activeLandmarkId)
    : undefined;
  const activeBookLink = activeLandmark ? LANDMARK_BOOK_MAP[activeLandmark.id] : undefined;
  const showPlacard = Boolean(activeLandmark && activeBookLink && placardVisibleId === activeLandmark.id);

  useLayoutEffect(() => {
    if (showPlacard && placardVisibleId && projectionRef.current) {
      applyPlacardTransform(projectionRef.current);
    }
  }, [showPlacard, placardVisibleId, applyPlacardTransform]);

  return (
    <main className="home-monograph" id="main-content" tabIndex={-1} aria-label="大模型推理之旅首页与目录">
      <section className="city-cover-hero" ref={heroRef} aria-label="大模型推理之旅三维算力之城封面">
        <div className="city-stage" ref={hostRef} data-testid="city-scene" />
        <div className="city-atmosphere" aria-hidden="true" />

        {showPlacard && activeLandmark && activeBookLink && (
          <div className="city-placard-layer" aria-live="polite">
            <div ref={placardAnchorRef} className="city-placard-anchor">
              <span className="city-placard-dot" aria-hidden="true" />
              <span className="city-placard-plumb" aria-hidden="true" />
              <aside
                ref={placardCardRef}
                className="city-placard-card"
                data-testid={`city-placard-${activeLandmark.id}`}
                aria-label={`${activeLandmark.title}展签`}
                onMouseEnter={() => {
                  if (leaveTimerRef.current) {
                    clearTimeout(leaveTimerRef.current);
                    leaveTimerRef.current = null;
                  }
                }}
                onMouseLeave={handleLegendLeave}
              >
                <div className="city-placard-head">
                  <span className="city-placard-eyebrow">
                    {activeLandmark.brand} · {activeLandmark.english}
                  </span>
                  <button
                    type="button"
                    className="city-placard-close"
                    aria-label="收起地标展签"
                    onClick={clearLandmark}
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                </div>
                <h2 className="city-placard-title">{activeLandmark.title}</h2>
                <p className="city-placard-desc">{activeLandmark.description}</p>
                <div className="city-placard-actions">
                  <Link
                    className="city-placard-link"
                    to={`/wiki/${activeBookLink.pageId}`}
                    onMouseEnter={() => prefetchPage(activeBookLink.pageId)}
                    onFocus={() => prefetchPage(activeBookLink.pageId)}
                  >
                    <span>查看对应篇章</span>
                    <ArrowRight size={12} aria-hidden="true" />
                  </Link>
                  <button
                    type="button"
                    className="city-placard-act-btn"
                    onClick={() => {
                      const targetActId = activeBookLink.actId;
                      clearLandmark();
                      setLedgerModeRequest((prev) => ({
                        mode: "all",
                        nonce: (prev?.nonce ?? 0) + 1,
                      }));
                      requestAnimationFrame(() => {
                        requestAnimationFrame(() => {
                          const actEl = document.getElementById(`home-${targetActId}`);
                          scrollToElement(actEl ?? directorySectionRef.current);
                        });
                      });
                    }}
                  >
                    {activeBookLink.actLabel}
                  </button>
                </div>
              </aside>
            </div>
          </div>
        )}

        <header className="city-intro">
          <p className="home-cover-kicker">INFRA-LAB · VLLM &amp; VLLM-ASCEND · v0.34 → main</p>
          <h1 className="home-cover-title">
            <span className="home-cover-title-line">大模型</span>
            <span className="home-cover-title-line">推理之旅</span>
            <span className="home-cover-subtitle">从一次矩阵乘加，走进昇腾多卡推理的真实世界</span>
          </h1>
          <p className="home-cover-thesis">
            顺着一条请求穿过分词、PagedAttention 块表、达芬奇矩阵核与 HCCL
            跨卡通信——每处机制都可对照源码、动手拆解与验算。
          </p>

          <div className="home-cover-actions">
            <div className="home-cover-actions-row">
              <Link
                className="home-btn-primary wiki-start-link"
                to={`/wiki/${primaryTargetId}`}
                data-testid="wiki-start-link"
                ref={entranceRef}
                onMouseEnter={() => {
                  syncSceneSuspend();
                  prefetchPage(primaryTargetId);
                }}
                onMouseLeave={syncSceneSuspend}
                onFocus={() => {
                  syncSceneSuspend();
                  prefetchPage(primaryTargetId);
                }}
                onBlur={syncSceneSuspend}
              >
                <span>{primaryLabel}</span>
                <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
              </Link>
              <button
                type="button"
                className="home-btn-hairline"
                data-testid="home-jump-directory"
                onClick={handleJumpDirectory}
              >
                <span>浏览目录</span>
                <ArrowDown size={13} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
            <div className="home-cover-actions-row is-secondary">
              <Link
                className="home-btn-ghost home-btn-graph"
                to="/wiki?view=graph"
                data-testid="home-open-causal-graph"
              >
                <Network size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>导览星图</span>
              </Link>
              <span className="home-action-sep" aria-hidden="true">
                ·
              </span>
              <Link className="home-btn-ghost" to="/tools">
                打开推理工作台 →
              </Link>
            </div>
          </div>

          <nav className="home-cover-acts" aria-label="四幕架构导览索引">
            {COVER_ACT_INDEX.map((act) => (
              <Link
                key={act.num}
                className="home-act-card"
                to={act.to}
                data-testid={act.testId}
                onMouseEnter={() => prefetchPage(act.prefetchId)}
                onFocus={() => prefetchPage(act.prefetchId)}
              >
                <span className="home-act-head">
                  <span className="home-act-num">{act.num}</span>
                  <strong className="home-act-title">{act.title}</strong>
                  <ArrowRight className="home-act-arrow" size={12} strokeWidth={1.75} aria-hidden="true" />
                </span>
                <span className="home-act-scope">{act.scope}</span>
              </Link>
            ))}
          </nav>
        </header>

        <div className="city-footer-bar">
          <nav className="city-landmark-legend" aria-label="算力之城六大地标图例">
            <span className="city-legend-prefix">LANDMARKS</span>
            {ORDERED_LANDMARKS.map((landmark, idx) => {
              const isActive = activeLandmarkId === landmark.id;
              return (
                <span key={landmark.id} className="city-legend-item">
                  {idx > 0 && (
                    <span className="city-legend-dot" aria-hidden="true">
                      ·
                    </span>
                  )}
                  <button
                    type="button"
                    className="city-legend-btn"
                    aria-pressed={isActive}
                    data-testid={`city-legend-${landmark.id}`}
                    onMouseEnter={() => handleLegendEnter(landmark.id)}
                    onMouseLeave={handleLegendLeave}
                    onFocus={() => handleLegendEnter(landmark.id)}
                    onBlur={handleLegendLeave}
                    onClick={() => {
                      if (pinnedLandmarkId === landmark.id) {
                        clearLandmark();
                      } else {
                        focusLandmarkId(landmark.id, true);
                      }
                    }}
                  >
                    {landmark.title}
                  </button>
                </span>
              );
            })}
          </nav>

          <div className="city-footer">
            <span className="home-metric-lbl">
              四幕两馆 · {toc.length} 章 · {pages.length} 篇 · {catalogParamCount} 项昇腾参数 · v0.34.0 → main
            </span>
            {sceneStatus === "ready" ? (
              <span className="city-interaction-hint">
                {touring ? "拖动旋转沙盘 · 点选地标看展签" : "拖动换个角度 · Esc 复位全景"}
              </span>
            ) : (
              <span role="status">
                {sceneStatus === "loading" ? "正在展开算力之城…" : "场景暂未载入，仍可开始阅读"}
              </span>
            )}
          </div>
        </div>
      </section>

      <div className="home-cover-wrap">
        <div id="home-directory-section" ref={directorySectionRef} data-testid="home-directory-section">
          <MonographLedger
            pages={pages}
            toc={toc}
            initialMode={modeParam}
            externalModeRequest={ledgerModeRequest}
            locationKey={location.key}
            restoreSavedMode={navigationType === "POP"}
            onPrefetchPage={prefetchPage}
          />
        </div>
      </div>
    </main>
  );
}
